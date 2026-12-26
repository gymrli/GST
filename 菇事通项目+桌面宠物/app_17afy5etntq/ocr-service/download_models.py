#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
PaddleOCR 模型下载脚本

下载 PaddleOCR 3.x + PP-Structure 所需的模型文件，支持中文手写识别和版面分析。
所有模型保存到 ./models/ 目录，供 ocr_server.py 使用。

使用方式：
    python download_models.py              # 下载全部模型
    python download_models.py --det        # 仅下载检测模型
    python download_models.py --rec        # 仅下载识别模型（手写）
    python download_models.py --cls        # 仅下载方向分类模型
    python download_models.py --layout     # 仅下载版面分析模型
    python download_models.py --table      # 仅下载表格结构模型
    python download_models.py --all       # 下载全部（默认）

国内网络下载较慢时，可手动设置镜像源：
    set PADDLEOCR_MIRROR=https://paddleocr.bj.bcebos.com
"""

import argparse
import os
import sys
import time
import hashlib
import json
from pathlib import Path
from urllib.request import urlretrieve, Request, urlopen
from urllib.error import URLError, HTTPError

# ==================== 配置 ====================

# 模型保存目录
SCRIPT_DIR = Path(__file__).resolve().parent
MODELS_DIR = SCRIPT_DIR / "models"

# PaddleOCR 模型版本
# PP-OCRv4 是当前稳定版本，支持中文手写识别
MODEL_CONFIG = {
    "det": {
        "name": "en_PP-OCRv4_det",
        "url": "https://paddleocr.bj.bcebos.com/PP-OCRv4/english/en_PP-OCRv4_det_infer.tar",
        "description": "文字检测模型（英文，通用）",
        "dir": "en_PP-OCRv4_det_infer",
    },
    "rec": {
        "name": "ch_PP-OCRv4_rec_handwritten",
        "url": "https://paddleocr.bj.bcebos.com/PP-OCRv4/chinese/ch_PP-OCRv4_rec_handwritten_infer.tar",
        "description": "中文手写识别模型",
        "dir": "ch_PP-OCRv4_rec_handwritten_infer",
    },
    "cls": {
        "name": "ch_ppocr_mobile_v2.0_cls",
        "url": "https://paddleocr.bj.bcebos.com/dygraph_v2.0/ch/ch_ppocr_mobile_v2.0_cls_infer.tar",
        "description": "方向分类模型",
        "dir": "ch_ppocr_mobile_v2.0_cls_infer",
    },
    "layout": {
        "name": "PP-StructureV3_layout",
        "url": "https://paddleocr.bj.bcebos.com/PP-StructureV3/layout/ppyoloe_layout_infer.tar",
        "description": "版面分析模型（PP-StructureV3）",
        "dir": "ppyoloe_layout_infer",
    },
    "table": {
        "name": "PP-StructureV3_table",
        "url": "https://paddleocr.bj.bcebos.com/PP-StructureV3/table/table_rec_infer.tar",
        "description": "表格结构识别模型",
        "dir": "table_rec_infer",
    },
}

# 国内镜像源列表（备用）
MIRROR_URLS = [
    "https://paddleocr.bj.bcebos.com",
    "https://paddle-ocr-files.cdn.bcebos.com",
    "https://paddlehub.bj.bcebos.com",
]


def get_mirror_url() -> str:
    """获取可用的镜像源"""
    env_mirror = os.environ.get("PADDLEOCR_MIRROR", "").strip()
    if env_mirror:
        return env_mirror.rstrip("/")

    for mirror in MIRROR_URLS:
        try:
            req = Request(mirror, method="HEAD")
            urlopen(req, timeout=5)
            return mirror
        except Exception:
            continue
    return MIRROR_URLS[0]


def get_model_url(model_key: str) -> str:
    """获取模型下载 URL（含镜像源）"""
    mirror = get_mirror_url()
    raw_url = MODEL_CONFIG[model_key]["url"]

    # 将默认 URL 中的域名替换为镜像源
    for default_domain in ["https://paddleocr.bj.bcebos.com",
                           "https://paddle-ocr-files.cdn.bcebos.com",
                           "https://paddlehub.bj.bcebos.com"]:
        if raw_url.startswith(default_domain):
            path = raw_url[len(default_domain):]
            return f"{mirror}/{path.lstrip('/')}"

    return raw_url


def download_file(url: str, save_path: Path, desc: str = "") -> bool:
    """
    下载文件，支持进度显示和断点续传

    Args:
        url: 下载 URL
        save_path: 保存路径
        desc: 描述信息

    Returns:
        是否下载成功
    """
    if save_path.exists():
        print(f"  [跳过] 文件已存在: {save_path.name}")
        return True

    save_path.parent.mkdir(parents=True, exist_ok=True)

    # 临时文件路径（用于下载中）
    temp_path = save_path.with_suffix(save_path.suffix + ".downloading")

    # 检查是否有未完成的下载
    resume_byte = 0
    if temp_path.exists():
        resume_byte = temp_path.stat().st_size
        print(f"  [续传] 发现未完成下载，已有 {resume_byte} 字节")

    print(f"  [下载] {desc}")
    print(f"         URL: {url}")
    print(f"         保存: {save_path}")

    try:
        # 构造带断点续传的请求
        headers = {}
        if resume_byte > 0:
            headers["Range"] = f"bytes={resume_byte}-"

        req = Request(url, headers=headers)
        response = urlopen(req, timeout=30)

        # 获取文件大小
        total_size = int(response.headers.get("Content-Length", 0))
        if response.status == 206:
            # 断点续传：Content-Length 是剩余部分大小
            total_size = resume_byte + int(response.headers.get("Content-Length", 0))

        downloaded = resume_byte
        chunk_size = 8192 * 1024  # 8MB

        with open(temp_path, "ab" if resume_byte > 0 else "wb") as f:
            while True:
                chunk = response.read(chunk_size)
                if not chunk:
                    break
                f.write(chunk)
                downloaded += len(chunk)

                if total_size > 0:
                    percent = downloaded * 100 // total_size
                    mb_downloaded = downloaded / (1024 * 1024)
                    mb_total = total_size / (1024 * 1024)
                    print(f"\r         进度: {percent:3d}% ({mb_downloaded:.1f}/{mb_total:.1f} MB)",
                          end="", flush=True)
                else:
                    mb_downloaded = downloaded / (1024 * 1024)
                    print(f"\r         已下载: {mb_downloaded:.1f} MB", end="", flush=True)

        print()  # 换行

        # 下载完成，重命名
        temp_path.rename(save_path)
        size_mb = save_path.stat().st_size / (1024 * 1024)
        print(f"  [完成] 大小: {size_mb:.1f} MB")
        return True

    except HTTPError as e:
        print(f"  [失败] HTTP 错误 {e.code}: {e.reason}")
        if temp_path.exists():
            temp_path.unlink()
        return False
    except URLError as e:
        print(f"  [失败] 网络错误: {e.reason}")
        if temp_path.exists():
            temp_path.unlink()
        return False
    except Exception as e:
        print(f"  [失败] {type(e).__name__}: {e}")
        if temp_path.exists():
            temp_path.unlink()
        return False


def extract_tar(tar_path: Path, target_dir: Path) -> bool:
    """
    解压 tar 文件

    Args:
        tar_path: tar 文件路径
        target_dir: 解压目标目录

    Returns:
        是否解压成功
    """
    import tarfile

    try:
        target_dir.mkdir(parents=True, exist_ok=True)
        print(f"  [解压] {tar_path.name} -> {target_dir.name}")

        with tarfile.open(tar_path, "r:*") as tar:
            # 检查解压后是否有嵌套目录
            members = tar.getnames()
            if members and members[0].startswith("./"):
                # 去掉 ./ 前缀
                tar.extractall(target_dir)
            else:
                # 直接解压
                tar.extractall(target_dir)

        # 删除压缩包
        tar_path.unlink()
        print(f"  [清理] 已删除压缩包: {tar_path.name}")
        return True

    except tarfile.TarError as e:
        print(f"  [失败] 解压错误: {e}")
        return False
    except Exception as e:
        print(f"  [失败] {type(e).__name__}: {e}")
        return False


def download_model(model_key: str) -> bool:
    """
    下载并解压单个模型

    Args:
        model_key: 模型键名（det/rec/cls/layout/table）

    Returns:
        是否成功
    """
    if model_key not in MODEL_CONFIG:
        print(f"  [错误] 未知模型类型: {model_key}")
        return False

    config = MODEL_CONFIG[model_key]
    model_dir = MODELS_DIR / config["dir"]

    # 检查是否已解压
    if model_dir.exists() and any(model_dir.iterdir()):
        print(f"  [跳过] 模型已存在: {config['name']}")
        return True

    # 如果已有压缩包，直接解压
    tar_path = MODELS_DIR / f"{config['dir']}.tar"
    if tar_path.exists():
        return extract_tar(tar_path, model_dir)

    # 下载
    url = get_model_url(model_key)
    success = download_file(url, tar_path, config["description"])
    if not success:
        return False

    # 解压
    return extract_tar(tar_path, model_dir)


def verify_models():
    """验证所有模型是否就位"""
    print("\n" + "=" * 60)
    print("模型验证")
    print("=" * 60)

    all_ok = True
    for key, config in MODEL_CONFIG.items():
        model_dir = MODELS_DIR / config["dir"]
        if model_dir.exists() and any(model_dir.iterdir()):
            files = list(model_dir.iterdir())
            print(f"  [OK]  {config['name']} ({len(files)} 个文件)")
        else:
            print(f"  [缺失] {config['name']}")
            all_ok = False

    return all_ok


def print_status():
    """打印当前状态"""
    print("=" * 60)
    print("PaddleOCR 模型下载器")
    print("=" * 60)
    print(f"  保存目录: {MODELS_DIR}")
    print(f"  镜像源: {get_mirror_url()}")
    print()
    print("  模型列表:")
    for key, config in MODEL_CONFIG.items():
        print(f"    [{key:7s}] {config['description']}")
    print()


def main():
    parser = argparse.ArgumentParser(
        description="下载 PaddleOCR + PP-Structure 所需模型",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
示例:
  python download_models.py              下载全部模型
  python download_models.py --det --rec  仅下载检测和识别模型
  python download_models.py --verify     仅验证模型状态
  python download_models.py --clean      清理所有已下载模型
        """,
    )

    parser.add_argument("--all", action="store_true", help="下载全部模型")
    parser.add_argument("--det", action="store_true", help="下载检测模型")
    parser.add_argument("--rec", action="store_true", help="下载识别模型（手写）")
    parser.add_argument("--cls", action="store_true", help="下载方向分类模型")
    parser.add_argument("--layout", action="store_true", help="下载版面分析模型")
    parser.add_argument("--table", action="store_true", help="下载表格结构模型")
    parser.add_argument("--verify", action="store_true", help="仅验证模型状态，不下载")
    parser.add_argument("--clean", action="store_true", help="清理所有已下载模型")

    args = parser.parse_args()

    if args.clean:
        import shutil
        if MODELS_DIR.exists():
            shutil.rmtree(MODELS_DIR)
            print(f"已清理: {MODELS_DIR}")
        else:
            print("模型目录不存在，无需清理")
        return

    if args.verify:
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        verify_models()
        return

    # 确定要下载的模型
    targets = set()
    if args.all or (not any([args.det, args.rec, args.cls, args.layout, args.table])):
        targets = set(MODEL_CONFIG.keys())
    else:
        if args.det:
            targets.add("det")
        if args.rec:
            targets.add("rec")
        if args.cls:
            targets.add("cls")
        if args.layout:
            targets.add("layout")
        if args.table:
            targets.add("table")

    if not targets:
        print("未选择任何模型类型，退出。")
        print("使用 --help 查看帮助。")
        return

    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    print_status()

    print(f"\n开始下载 {len(targets)} 个模型...\n")

    success_count = 0
    fail_count = 0

    for key in sorted(targets):
        print(f"\n--- [{key}] {MODEL_CONFIG[key]['description']} ---")
        if download_model(key):
            success_count += 1
        else:
            fail_count += 1
            print(f"\n  [提示] 下载失败的模型可稍后重试，或手动下载后解压到 {MODELS_DIR}")

    print(f"\n{'=' * 60}")
    print(f"下载完成: 成功 {success_count} 个, 失败 {fail_count} 个")
    print(f"模型目录: {MODELS_DIR}")
    print(f"{'=' * 60}")

    # 验证
    if success_count > 0:
        verify_models()

    if fail_count > 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
