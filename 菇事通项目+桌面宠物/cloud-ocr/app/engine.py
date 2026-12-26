"""RapidOCR 引擎封装（Linux 云端实例）。

设计要点：
* 单例：进程内仅一个 RapidOCR 实例，模型只加载一次；
* 线程安全：``_lock`` 保护 inflight 计数；推理在 executor 线程池执行，
  由 ``main`` 层的 ``asyncio.Semaphore`` 控制并发；
* 不落盘：输入图片仅在内存中解码 / 缩放 / 推理，处理完即释放；
* 预热：启动时跑一次空白图推理，消除首次调用冷启动惩罚；
* 错误契约：统一抛出 :class:`OcrError`，由 ``main`` 层映射为标准 HTTP 错误码。

模型来源：``rapidocr-onnxruntime`` 包内置 PP-OCRv4 ONNX（det / cls / rec），
安装后无需联网下载，适合内网 / 弱网服务器。
"""

import io
import logging
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

from .config import Settings

logger = logging.getLogger("ocr.engine")


def _resolve_engine_version() -> str:
    """解析 rapidocr-onnxruntime 版本号（包未暴露 ``__version__``，回退到元数据）。"""
    try:
        import rapidocr_onnxruntime as pkg

        version = getattr(pkg, "__version__", None)
        if version:
            return str(version)
    except Exception:  # noqa: BLE001
        pass
    try:
        from importlib.metadata import version as _pkg_version

        return str(_pkg_version("rapidocr-onnxruntime"))
    except Exception:  # noqa: BLE001
        return "unknown"


class OcrError(Exception):
    """业务错误，携带标准错误码 / 详情 / HTTP 状态。"""

    def __init__(self, error: str, detail: str = "", http_status: int = 500) -> None:
        super().__init__(detail or error)
        self.error: str = error
        self.detail: str = detail or ""
        self.http_status: int = http_status


def decode_image(raw: bytes) -> Image.Image:
    """将原始字节解码为 PIL 图像，失败抛 ``image_decode_failed``(400)。"""
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()  # 强制解码，捕获截断/损坏
    except Exception as exc:  # noqa: BLE001 - 任意解码异常统一处理
        raise OcrError(
            "image_decode_failed",
            f"unsupported or corrupted image data: {exc}",
            400,
        ) from exc
    return img


def _to_plain_box(box: Any) -> List[List[float]]:
    """把 numpy 坐标框转换为纯 Python 嵌套列表。"""
    try:
        arr = np.asarray(box, dtype=float)
        return [[float(x), float(y)] for x, y in arr.reshape(-1, 2)]
    except Exception:  # noqa: BLE001 - 坐标异常时降级为空框，不影响文本
        return []


class OcrEngine:
    """RapidOCR 单例封装。"""

    def __init__(self, cfg: Settings) -> None:
        self._cfg: Settings = cfg
        self._lock: threading.Lock = threading.Lock()
        self._engine: Optional[Any] = None
        self._model_loaded: bool = False
        self._warmup_ms: int = 0
        self._start_ts: float = time.time()
        self._inflight: int = 0
        self.engine_version: str = "unknown"

    # ------------------------------------------------------------------
    # 只读状态
    # ------------------------------------------------------------------
    @property
    def model_loaded(self) -> bool:
        """模型是否已就绪（预热完成）。"""
        return self._model_loaded

    @property
    def warmup_ms(self) -> int:
        """预热耗时（毫秒）。"""
        return self._warmup_ms

    @property
    def uptime_s(self) -> int:
        """服务运行时长（秒）。"""
        return int(time.time() - self._start_ts)

    @property
    def inflight(self) -> int:
        """当前进行中的推理请求数。"""
        with self._lock:
            return self._inflight

    # ------------------------------------------------------------------
    # 生命周期
    # ------------------------------------------------------------------
    def load(self) -> bool:
        """加载 RapidOCR 模型。失败返回 False（不抛错，由启动流程决定降级）。"""
        try:
            import rapidocr_onnxruntime  # noqa: F401

            self.engine_version = _resolve_engine_version()
            from rapidocr_onnxruntime import RapidOCR

            try:
                # 显式限制线程数，避免 onnxruntime 吃满 ECS 的 CPU
                self._engine = RapidOCR(intra_op_num_threads=self._cfg.omp_num_threads)
            except Exception:  # noqa: BLE001 - 参数不兼容时回退默认构造
                self._engine = RapidOCR()
            logger.info(
                "RapidOCR 已加载 version=%s intra_op_threads=%s",
                self.engine_version,
                self._cfg.omp_num_threads,
            )
            return True
        except Exception as exc:  # noqa: BLE001 - 加载失败降级
            logger.exception("RapidOCR 加载失败: %s", exc)
            self._engine = None
            self._model_loaded = False
            return False

    def warmup(self) -> None:
        """跑一次空白图推理预热。失败置 ``model_loaded=False``，不 crash。"""
        if self._engine is None:
            self._model_loaded = False
            self._warmup_ms = 0
            return
        t0 = time.perf_counter()
        try:
            blank = Image.new("RGB", (320, 320), (255, 255, 255))
            buf = io.BytesIO()
            blank.save(buf, format="PNG")
            self._engine(buf.getvalue())
            self._model_loaded = True
            logger.info("预热完成，耗时 %d ms", int((time.perf_counter() - t0) * 1000))
        except Exception as exc:  # noqa: BLE001 - 预热失败降级
            logger.exception("模型预热失败: %s", exc)
            self._model_loaded = False
        finally:
            self._warmup_ms = int((time.perf_counter() - t0) * 1000)

    # ------------------------------------------------------------------
    # 推理
    # ------------------------------------------------------------------
    def _prepare_bytes(self, raw: bytes, max_side: int) -> bytes:
        """解码校验；若长边超过 ``max_side`` 则等比缩放并重新编码为 PNG。"""
        img = decode_image(raw)
        width, height = img.size
        longest = max(width, height)
        if longest <= max_side:
            return raw
        ratio = max_side / float(longest)
        new_w = max(1, int(round(width * ratio)))
        new_h = max(1, int(round(height * ratio)))
        resized = img.convert("RGB").resize((new_w, new_h), Image.LANCZOS)
        buf = io.BytesIO()
        resized.save(buf, format="PNG")
        logger.debug("图片缩放 %dx%d -> %dx%d", width, height, new_w, new_h)
        return buf.getvalue()

    def _call(self, prepared: bytes) -> Tuple[Optional[List[Any]], Optional[List[float]]]:
        """调用 RapidOCR，返回 ``(result, elapse)``。"""
        if self._engine is None:
            raise OcrError("model_not_loaded", "OCR 模型尚未就绪", 503)
        out = self._engine(prepared)
        if isinstance(out, tuple) and len(out) == 2:
            result, elapse = out
        else:
            result, elapse = out, None
        elapse_list: Optional[List[float]] = None
        if elapse is not None:
            try:
                elapse_list = (
                    [float(x) for x in elapse]
                    if not isinstance(elapse, (int, float))
                    else [float(elapse)]
                )
            except Exception:  # noqa: BLE001
                elapse_list = None
        return result, elapse_list

    def infer(self, raw: bytes, max_side: int) -> Dict[str, Any]:
        """同步推理，返回 ``{lines, elapsed_ms}``。

        Raises:
            OcrError: ``model_not_loaded``(503) / ``image_decode_failed``(400)。
        """
        if not self._model_loaded or self._engine is None:
            raise OcrError("model_not_loaded", "OCR 模型尚未就绪", 503)

        t0 = time.perf_counter()
        with self._lock:
            self._inflight += 1
        try:
            prepared = self._prepare_bytes(raw, max_side)
            result, _elapse = self._call(prepared)
        finally:
            with self._lock:
                self._inflight -= 1

        lines: List[Dict[str, Any]] = []
        if result:
            for item in result:
                # RapidOCR 每项为 [box, text, score]
                try:
                    box, text, score = item[0], item[1], item[2]
                except (TypeError, IndexError):
                    continue
                lines.append(
                    {
                        "text": str(text),
                        "score": float(score),
                        "box": _to_plain_box(box),
                    }
                )
        elapsed_ms = int((time.perf_counter() - t0) * 1000)
        return {"lines": lines, "elapsed_ms": elapsed_ms}

    def infer_raw(self, raw: bytes, max_side: int) -> Dict[str, Any]:
        """调试用：返回 RapidOCR 原始三段输出（det/cls/rec 合并结果 + 各阶段耗时）。"""
        if not self._model_loaded or self._engine is None:
            raise OcrError("model_not_loaded", "OCR 模型尚未就绪", 503)

        t0 = time.perf_counter()
        with self._lock:
            self._inflight += 1
        try:
            prepared = self._prepare_bytes(raw, max_side)
            result, elapse = self._call(prepared)
        finally:
            with self._lock:
                self._inflight -= 1

        det_cls_rec: List[Any] = []
        if result:
            for item in result:
                try:
                    det_cls_rec.append(
                        {
                            "box": _to_plain_box(item[0]),
                            "text": str(item[1]),
                            "score": float(item[2]),
                        }
                    )
                except (TypeError, IndexError):
                    det_cls_rec.append({"raw": repr(item)})

        return {
            "det_cls_rec": det_cls_rec,
            "elapse": elapse,
            "elapsed_ms": int((time.perf_counter() - t0) * 1000),
        }
