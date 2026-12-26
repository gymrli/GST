#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
本地 OCR 加速服务 —— PaddleOCR 3.7.0 + PaddlePaddle 3.2.0

基于 PaddleOCR 3.7.0 实现中文识别、版面分析和表格结构识别。
通过 HTTP API 供 Electron 客户端调用，支持 CPU/GPU 推理。

API 端点：
  GET  /health          — 健康检查，返回引擎状态和版本信息
  POST /ocr             — 图片文字识别（multipart/form-data，字段名 image）
  POST /ocr/base64      — 图片文字识别（JSON，body: {"image": "base64"}）
  POST /ocr/structure   — 结构化识别：版面分析 + 表格识别（JSON）

模型缓存：
  通过环境变量 PADDLE_PDX_CACHE_HOME 指定模型缓存目录。
  默认使用 ~/.paddlex，可在启动时通过 --models-dir 或环境变量指定。

启动方式：
  python ocr_server.py --port 9888 [--device cpu|gpu] [--no-structure]
"""

import argparse
import base64
import io
import json
import logging
import os
import sys
import time
from pathlib import Path
from typing import Optional

import numpy as np
from fastapi import FastAPI, File, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from PIL import Image

# 日志配置
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("ocr-service")

# ==================== 路径与配置 ====================

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_MODELS_DIR = SCRIPT_DIR / "models"

# 全局引擎实例
_ocr_engine = None
_engine_loading = False
_config = {
    "device": "cpu",
    "enable_structure": True,
    "models_dir": None,
}


def _path_has_non_ascii(path: str) -> bool:
    """检查路径是否包含非 ASCII 字符（中文、日文等）"""
    return any(ord(c) > 127 for c in path)


def _ensure_safe_model_path(models_dir: str) -> str:
    """
    确保模型路径不含非 ASCII 字符。
    如果路径包含中文/非 ASCII 字符，自动复制到 C:\\PaddleOCR_Models\\ 下。
    """
    if not _path_has_non_ascii(models_dir):
        return models_dir

    import shutil
    import hashlib

    # 使用 C 盘根目录下的纯英文路径（保证不含非 ASCII 字符）
    path_hash = hashlib.md5(models_dir.encode()).hexdigest()[:8]
    safe_base = "C:\\PaddleOCR_Models"
    safe_dir = os.path.join(safe_base, path_hash)

    official_src = os.path.join(models_dir, "official_models")
    official_dst = os.path.join(safe_dir, "official_models")

    if not os.path.exists(official_dst):
        logger.info(f"路径含非 ASCII 字符，自动复制模型到安全路径: {safe_dir}")
        logger.info(f"  源: {models_dir}")
        try:
            os.makedirs(safe_base, exist_ok=True)
            if os.path.exists(official_src):
                shutil.copytree(official_src, official_dst)
                logger.info(f"  模型复制完成")
            else:
                logger.warning(f"  源模型目录不存在: {official_src}")
        except Exception as e:
            logger.error(f"  模型复制失败: {e}")
            logger.warning(f"  尝试使用原路径（可能因中文路径而失败）")
            return models_dir
    else:
        logger.info(f"使用已缓存的安全路径模型: {safe_dir}")

    return safe_dir


def get_device() -> str:
    return _config.get("device", "cpu")


def get_models_dir() -> str:
    models_dir = _config.get("models_dir")
    if models_dir:
        return models_dir
    return os.environ.get("PADDLE_PDX_CACHE_HOME", str(Path.home() / ".paddlex"))


def setup_model_cache():
    """配置模型缓存目录，自动处理中文路径问题"""
    models_dir = _config.get("models_dir")
    if models_dir:
        cache_home = models_dir
    else:
        cache_home = os.environ.get("PADDLE_PDX_CACHE_HOME", str(Path.home() / ".paddlex"))

    # 自动处理中文路径
    safe_home = _ensure_safe_model_path(cache_home)
    os.environ["PADDLE_PDX_CACHE_HOME"] = safe_home

    official_dir = os.path.join(safe_home, "official_models")
    os.makedirs(official_dir, exist_ok=True)
    logger.info(f"模型缓存目录: {safe_home} (原始: {cache_home})")


# ==================== OCR 引擎初始化 ====================

def get_ocr_engine():
    """初始化 OCR 引擎（单例模式）"""
    global _ocr_engine, _engine_loading

    if _ocr_engine is not None:
        return _ocr_engine

    if _engine_loading:
        while _engine_loading:
            time.sleep(0.1)
        return _ocr_engine

    _engine_loading = True
    try:
        from paddleocr import PaddleOCR

        device = get_device()
        logger.info(f"正在初始化 PaddleOCR 引擎（device={device}）...")
        start_time = time.time()

        _ocr_engine = PaddleOCR(
            lang="ch",
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_textline_orientation=False,
        )

        elapsed = time.time() - start_time
        logger.info(f"PaddleOCR 引擎初始化完成（耗时 {elapsed:.2f}s）")
    except ImportError as e:
        logger.error(f"PaddleOCR 未安装: {e}")
        logger.error("请运行: pip install paddleocr paddlepaddle")
        raise
    except Exception as e:
        logger.error(f"PaddleOCR 初始化失败: {e}")
        raise
    finally:
        _engine_loading = False

    return _ocr_engine


# ==================== 图片处理 ====================

def preprocess_image(image_bytes: bytes) -> np.ndarray:
    import cv2
    nparr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("无法解码图片，请检查图片格式")
    return img


def base64_to_image(b64_string: str) -> np.ndarray:
    if "," in b64_string:
        b64_string = b64_string.split(",", 1)[1]
    image_bytes = base64.b64decode(b64_string)
    return preprocess_image(image_bytes)


def pil_to_numpy(pil_image: Image.Image) -> np.ndarray:
    import cv2
    return cv2.cvtColor(np.array(pil_image), cv2.COLOR_RGB2BGR)


# ==================== OCR 结果解析 ====================

def parse_ocr_result(result_list) -> dict:
    """
    解析 PaddleOCR 3.7.0 predict() 结果。

    PaddleOCR 3.7.0 predict 返回 [OCRResult, ...]，每个 OCRResult 包含:
    - result.json: {'res': {'rec_texts': [...], 'rec_scores': [...], 'rec_polys': [...], 'rec_boxes': [...]}}
    """
    lines = []
    texts = []

    if not result_list or not isinstance(result_list, list):
        return {"text": "", "lines": []}

    for result in result_list:
        if not hasattr(result, 'json'):
            continue

        try:
            data = result.json
            if isinstance(data, dict) and 'res' in data:
                res = data['res']
            elif isinstance(data, dict) and 'rec_texts' in data:
                res = data
            else:
                # 尝试从 str 属性获取
                if hasattr(result, 'str'):
                    str_data = result.str
                    if isinstance(str_data, dict) and 'res' in str_data:
                        res = str_data['res']
                    else:
                        continue
                else:
                    continue

            rec_texts = res.get('rec_texts', [])
            rec_scores = res.get('rec_scores', [])
            rec_polys = res.get('rec_polys', [])
            rec_boxes = res.get('rec_boxes', [])

            for i, text in enumerate(rec_texts):
                confidence = float(rec_scores[i]) if i < len(rec_scores) else 0.0
                bbox = rec_polys[i] if i < len(rec_polys) else []

                # 计算中心
                center_x, center_y = 0, 0
                if bbox and len(bbox) >= 4:
                    xs = [p[0] for p in bbox]
                    ys = [p[1] for p in bbox]
                    center_x = sum(xs) / len(xs)
                    center_y = sum(ys) / len(ys)

                lines.append({
                    "text": text,
                    "confidence": round(confidence, 4),
                    "bbox": [[round(float(p[0]), 1), round(float(p[1]), 1)] for p in bbox] if bbox else [],
                    "center": [round(center_x, 1), round(center_y, 1)],
                })
                texts.append(text)

        except Exception as e:
            logger.warning(f"解析 OCR 结果出错: {e}")
            continue

    # 按垂直位置排序
    lines.sort(key=lambda l: l["center"][1])

    return {
        "text": "\n".join(texts),
        "lines": lines,
    }


# ==================== FastAPI 应用 ====================

app = FastAPI(
    title="PaddleOCR 本地加速服务",
    description="基于 PaddleOCR 3.7.0 的中文识别与版面分析服务",
    version="3.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class OCRRequest(BaseModel):
    image: str


class StructureRequest(BaseModel):
    image: str
    mode: str = "full"


@app.get("/health")
async def health_check():
    """健康检查"""
    return {
        "status": "ok",
        "engine": "paddleocr-3.7.0",
        "version": "3.0.0",
        "device": get_device(),
        "engine_ready": _ocr_engine is not None,
        "models_dir": get_models_dir(),
    }


@app.post("/ocr")
async def ocr_recognize(image: UploadFile = File(...)):
    """图片文字识别（multipart/form-data）"""
    if not image.content_type or not image.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="请上传图片文件")

    try:
        img_bytes = await image.read()
        img = preprocess_image(img_bytes)

        start_time = time.time()
        engine = get_ocr_engine()
        result = engine.predict(img)
        elapsed = time.time() - start_time

        parsed = parse_ocr_result(result)
        parsed["elapsed"] = round(elapsed, 3)

        return {
            "success": True,
            "text": parsed["text"],
            "lines": parsed["lines"],
            "elapsed": parsed["elapsed"],
            "engine": "paddleocr-3.7.0",
        }
    except Exception as e:
        logger.error(f"OCR 识别失败: {e}")
        return JSONResponse(status_code=500, content={"success": False, "error": str(e)})


@app.post("/ocr/base64")
async def ocr_recognize_base64(req: OCRRequest):
    """图片文字识别（base64 输入，主要接口）"""
    try:
        img = base64_to_image(req.image)

        start_time = time.time()
        engine = get_ocr_engine()
        result = engine.predict(img)
        elapsed = time.time() - start_time

        parsed = parse_ocr_result(result)
        parsed["elapsed"] = round(elapsed, 3)

        return {
            "success": True,
            "text": parsed["text"],
            "lines": parsed["lines"],
            "elapsed": parsed["elapsed"],
            "engine": "paddleocr-3.7.0",
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"OCR 识别失败: {e}")
        return JSONResponse(status_code=500, content={"success": False, "error": str(e)})


@app.post("/ocr/structure")
async def ocr_structure(req: StructureRequest):
    """结构化识别：版面分析 + 表格识别（预留接口）"""
    try:
        img = base64_to_image(req.image)

        start_time = time.time()
        engine = get_ocr_engine()

        if req.mode == "ocr_only":
            result = engine.predict(img)
            elapsed = time.time() - start_time
            parsed = parse_ocr_result(result)
            parsed["elapsed"] = round(elapsed, 3)
            parsed["engine"] = "paddleocr-3.7.0"
            parsed["elements"] = []
            parsed["tables"] = []
            return {"success": True, **parsed}

        # full 模式 —— 使用 PaddleOCR predict（当前版本先使用基础 OCR）
        result = engine.predict(img)
        elapsed = time.time() - start_time
        parsed = parse_ocr_result(result)
        parsed["elapsed"] = round(elapsed, 3)
        parsed["engine"] = "paddleocr-3.7.0"
        parsed["elements"] = []
        parsed["tables"] = []

        return {"success": True, **parsed}
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"结构化识别失败: {e}")
        return JSONResponse(status_code=500, content={"success": False, "error": str(e)})


@app.post("/ocr/init")
async def ocr_init():
    """预加载 OCR 引擎"""
    try:
        get_ocr_engine()
        return {"success": True, "message": "OCR 引擎已预加载"}
    except Exception as e:
        return JSONResponse(status_code=500, content={"success": False, "error": str(e)})


# ==================== 启动 ====================

def main():
    parser = argparse.ArgumentParser(description="PaddleOCR 本地加速服务 v3")
    parser.add_argument("--port", type=int, default=9888, help="服务端口")
    parser.add_argument("--device", type=str, default="cpu", choices=["cpu", "gpu"], help="计算设备")
    parser.add_argument("--no-structure", action="store_true", help="禁用结构化识别")
    parser.add_argument("--host", type=str, default="127.0.0.1", help="监听地址")
    parser.add_argument("--preload", action="store_true", help="启动时预加载引擎")
    parser.add_argument("--models-dir", type=str, default=None, help="模型缓存目录")
    args = parser.parse_args()

    _config["device"] = args.device
    _config["enable_structure"] = not args.no_structure
    if args.models_dir:
        _config["models_dir"] = args.models_dir
        os.environ["PADDLE_PDX_CACHE_HOME"] = args.models_dir

    setup_model_cache()

    logger.info("=" * 60)
    logger.info("PaddleOCR 本地加速服务 v3")
    logger.info("=" * 60)
    logger.info(f"  监听: {args.host}:{args.port}")
    logger.info(f"  设备: {args.device}")
    logger.info(f"  结构化识别: {'启用' if _config['enable_structure'] else '禁用'}")
    logger.info(f"  模型缓存: {get_models_dir()}")

    if args.preload:
        logger.info("预加载 OCR 引擎...")
        try:
            get_ocr_engine()
            logger.info("引擎预加载完成")
        except Exception as e:
            logger.error(f"引擎预加载失败: {e}")
            logger.info("服务仍会启动，引擎将在首次请求时懒加载")

    logger.info("服务启动中...")
    logger.info("=" * 60)

    import uvicorn
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
