"""FastAPI 应用入口（Linux 云端实例）。

职责：
    * 生命周期：启动时加载并预热 RapidOCR 模型，关闭时释放；
    * 日志：写 ``<service>/logs/ocr-service.log``，单文件 10MB 滚动、保留 7 个；
        同时输出到 stdout（systemd journal 可查）；
    * 路由：``GET /health`` / ``POST /ocr`` / ``POST /ocr/raw``；
    * 并发：``asyncio.Semaphore`` 限制同时推理数（默认 2）；
    * 错误：统一映射为标准错误码（400/413/503/504）。

运行（systemd 单元 mogu-ocr 即执行此命令）：
    /opt/ocr-service/.venv/bin/python -m uvicorn app.main:app \
        --host 127.0.0.1 --port 8100 --log-level info
"""

import asyncio
import base64
import logging
import os
import time
from contextlib import asynccontextmanager
from logging.handlers import RotatingFileHandler
from typing import Any, Dict, Optional, Tuple

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from .config import settings
from .engine import OcrEngine, OcrError
from .schemas import OcrLine, OcrRawRequest, OcrRequest

logger = logging.getLogger("ocr")
_logging_configured = False


def setup_logging() -> None:
    """配置滚动文件日志（单文件 10MB，保留 7 个）+ 控制台输出。"""
    global _logging_configured
    if _logging_configured:
        return
    os.makedirs(settings.log_dir, exist_ok=True)

    root = logging.getLogger("ocr")
    root.setLevel(logging.INFO)
    root.propagate = False

    formatter = logging.Formatter(
        fmt="%(asctime)s %(levelname)s [%(name)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    file_handler = RotatingFileHandler(
        settings.log_file,
        maxBytes=settings.log_max_bytes,
        backupCount=settings.log_backup_count,
        encoding="utf-8",
    )
    file_handler.setFormatter(formatter)
    root.addHandler(file_handler)

    console_handler = logging.StreamHandler()
    console_handler.setFormatter(formatter)
    root.addHandler(console_handler)

    _logging_configured = True


# 进程级引擎与并发信号量
engine = OcrEngine(settings)
_semaphore = asyncio.Semaphore(settings.concurrency)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """启动：加载 + 预热模型（失败不 crash）；关闭：释放。"""
    setup_logging()
    logger.info(
        "mogu-ocr 启动中 ... host=%s port=%s concurrency=%s max_side=%s max_body_mb=%s",
        settings.host,
        settings.port,
        settings.concurrency,
        settings.max_side,
        settings.max_body_mb,
    )
    loop = asyncio.get_running_loop()
    loaded = await loop.run_in_executor(None, engine.load)
    if loaded:
        await loop.run_in_executor(None, engine.warmup)
    logger.info(
        "启动完成 model_loaded=%s warmup_ms=%s engine_version=%s",
        engine.model_loaded,
        engine.warmup_ms,
        engine.engine_version,
    )
    try:
        yield
    finally:
        logger.info("mogu-ocr 关闭")


app = FastAPI(
    title="mogu-ocr",
    description="菇事通 OCR 识别微服务（RapidOCR / PP-OCRv4 ONNX，CPU）",
    version="1.0.0",
    lifespan=lifespan,
)


# ----------------------------------------------------------------------
# 工具函数
# ----------------------------------------------------------------------
def _extract_base64(image: str) -> Tuple[Optional[bytes], Optional[JSONResponse]]:
    """从 dataURL 或裸 base64 提取原始字节。

    Returns:
        ``(raw_bytes, error_response)``：成功时 error_response 为 None。
    """
    if not image or not isinstance(image, str):
        return None, _error_response("missing_image", "未提供 image", 400)

    payload = image.strip()
    if payload.startswith("data:"):
        # data:image/png;base64,xxxx
        if "," not in payload:
            return None, _error_response(
                "image_decode_failed", "malformed dataURL (missing comma)", 400
            )
        payload = payload.split(",", 1)[1]

    # 去除可能的空白/换行
    payload = "".join(payload.split())

    try:
        raw = base64.b64decode(payload, validate=True)
    except Exception as exc:  # noqa: BLE001
        return None, _error_response(
            "image_decode_failed", f"invalid base64 data: {exc}", 400
        )

    if not raw:
        return None, _error_response("image_decode_failed", "empty image data", 400)

    if len(raw) > settings.max_body_bytes:
        return None, _error_response(
            "image_too_large",
            f"image size {len(raw)} bytes exceeds limit {settings.max_body_bytes} bytes",
            413,
        )

    return raw, None


def _error_response(error: str, detail: str, http_status: int) -> JSONResponse:
    """构造统一失败响应体。"""
    return JSONResponse(
        status_code=http_status,
        content={"success": False, "error": error, "detail": detail},
    )


async def _run_inference(raw: bytes, max_side: int) -> Dict[str, Any]:
    """在信号量保护下执行推理，带超时（超时 → 504）。"""
    loop = asyncio.get_running_loop()
    async with _semaphore:
        try:
            return await asyncio.wait_for(
                loop.run_in_executor(None, engine.infer, raw, max_side),
                timeout=settings.infer_timeout_s,
            )
        except asyncio.TimeoutError as exc:
            raise OcrError(
                "inference_timeout",
                f"inference exceeded {settings.infer_timeout_s}s",
                504,
            ) from exc


async def _run_inference_raw(raw: bytes, max_side: int) -> Dict[str, Any]:
    """在信号量保护下执行原始推理，带超时。"""
    loop = asyncio.get_running_loop()
    async with _semaphore:
        try:
            return await asyncio.wait_for(
                loop.run_in_executor(None, engine.infer_raw, raw, max_side),
                timeout=settings.infer_timeout_s,
            )
        except asyncio.TimeoutError as exc:
            raise OcrError(
                "inference_timeout",
                f"inference exceeded {settings.infer_timeout_s}s",
                504,
            ) from exc


# ----------------------------------------------------------------------
# 路由
# ----------------------------------------------------------------------
@app.get("/health")
async def health() -> Dict[str, Any]:
    """健康检查：引擎 / 模型就绪 / 运行时长 / inflight / 配置。"""
    return {
        "status": "ok",
        "engine": settings.engine_name,
        "engine_version": engine.engine_version,
        "model_loaded": engine.model_loaded,
        "warmup_ms": engine.warmup_ms,
        "uptime_s": engine.uptime_s,
        "inflight": engine.inflight,
        "config": settings.public_config(),
    }


@app.post("/ocr")
async def ocr(req: OcrRequest):
    """通用文字识别：图片 → 文本 + 结构化行。"""
    t_start = time.perf_counter()
    try:
        raw, err = _extract_base64(req.image or "")
        if err is not None:
            return err

        options = req.options
        return_lines = options.return_lines if options else True
        join = options.join if options else "\n"
        max_side = (
            options.max_side
            if options and options.max_side and options.max_side > 0
            else settings.max_side
        )

        result = await _run_inference(raw, max_side)  # type: ignore[arg-type]

        all_lines = result["lines"]
        text = join.join(line["text"] for line in all_lines)

        lines = [OcrLine(**line) for line in all_lines] if return_lines else []

        logger.info(
            "识别完成 line_count=%d elapsed_ms=%d total_ms=%d",
            len(all_lines),
            result["elapsed_ms"],
            int((time.perf_counter() - t_start) * 1000),
        )

        return {
            "success": True,
            "text": text,
            "lines": [line.model_dump() for line in lines],
            "line_count": len(all_lines),
            "elapsed_ms": result["elapsed_ms"],
            "engine": settings.engine_name,
        }
    except OcrError as exc:
        logger.warning("识别失败 error=%s detail=%s", exc.error, exc.detail)
        return _error_response(exc.error, exc.detail, exc.http_status)
    except Exception as exc:  # noqa: BLE001 - 兜底，避免 500 裸崩
        logger.exception("识别异常: %s", exc)
        return _error_response("internal_error", str(exc), 500)


@app.post("/ocr/raw")
async def ocr_raw(req: OcrRawRequest):
    """调试接口：返回 RapidOCR 原始三段输出。"""
    try:
        raw, err = _extract_base64(req.image or "")
        if err is not None:
            return err

        max_side = req.max_side if req.max_side and req.max_side > 0 else settings.max_side
        result = await _run_inference_raw(raw, max_side)  # type: ignore[arg-type]

        return {
            "success": True,
            "det_cls_rec": result["det_cls_rec"],
            "elapse": result["elapse"],
            "elapsed_ms": result["elapsed_ms"],
            "engine": settings.engine_name,
        }
    except OcrError as exc:
        logger.warning("raw 识别失败 error=%s detail=%s", exc.error, exc.detail)
        return _error_response(exc.error, exc.detail, exc.http_status)
    except Exception as exc:  # noqa: BLE001
        logger.exception("raw 识别异常: %s", exc)
        return _error_response("internal_error", str(exc), 500)
