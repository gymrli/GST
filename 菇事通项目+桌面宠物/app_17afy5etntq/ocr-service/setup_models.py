#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
PaddleOCR 模型下载与打包脚本

功能：
1. 下载 PaddleOCR 所需的所有模型到指定目录
2. 验证模型完整性
3. 生成模型校验信息

使用方式：
  python setup_models.py [--output-dir ./models]

模型清单（PaddleOCR 3.7.0 默认自动下载）：
  - PP-OCRv6_medium_det   (文本检测模型)
  - PP-OCRv6_medium_rec   (文本识别模型)
"""

import argparse
import hashlib
import json
import os
import shutil
import sys
import time
from pathlib import Path

# 尝试导入 PaddleOCR（如果可用）
HAS_PADDLEOCR = False
try:
    import paddleocr
    HAS_PADDLEOCR = True
except ImportError:
    pass


def get_models_from_paddleocr(cache_dir: str):
    """
    通过初始化 PaddleOCR 触发模型下载。

    PaddleOCR 3.7.0 首次初始化时会自动下载模型到 PADDLE_PDX_CACHE_HOME。
    我们利用这个机制来获取所有必要的模型。
    """
    os.environ["PADDLE_PDX_CACHE_HOME"] = cache_dir

    print(f"[INFO] 模型缓存目录: {cache_dir}")
    print(f"[INFO] 正在初始化 PaddleOCR 引擎以触发模型下载...")

    try:
        from paddleocr import PaddleOCR

        start_time = time.time()
        ocr = PaddleOCR(
            lang="ch",
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_textline_orientation=False,
        )
        elapsed = time.time() - start_time
        print(f"[OK] PaddleOCR 引擎初始化完成（耗时 {elapsed:.1f}s）")
        return True, ocr
    except Exception as e:
        print(f"[ERROR] PaddleOCR 初始化失败: {e}")
        return False, None


def verify_models(cache_dir: str):
    """验证缓存目录中的模型文件"""
    official_dir = os.path.join(cache_dir, "official_models")
    if not os.path.isdir(official_dir):
        print(f"[ERROR] 模型目录不存在: {official_dir}")
        return False

    print(f"\n[INFO] 扫描模型目录: {official_dir}")
    model_dirs = []
    for root, dirs, files in os.walk(official_dir):
        for d in dirs:
            if d not in model_dirs:
                full_path = os.path.join(root, d)
                model_dirs.append(full_path)

        if root == official_dir:
            continue

        # 检查模型文件
        model_files = [f for f in files if f.endswith('.pdmodel')]
        if model_files:
            rel_path = os.path.relpath(root, cache_dir)
            print(f"  [MODEL] {rel_path} ({len(model_files)} 个 pdmodel 文件)")

    # 验证
    required_models = [
        "PP-OCRv6_medium_det",
        "PP-OCRv6_medium_rec",
    ]

    all_ok = True
    for model_name in required_models:
        model_path = os.path.join(official_dir, model_name)
        if os.path.isdir(model_path):
            pdmodel_files = list(Path(model_path).glob("**/*.pdmodel"))
            if pdmodel_files:
                print(f"  [OK] {model_name}: {len(pdmodel_files)} 个模型文件")
            else:
                print(f"  [WARN] {model_name}: 目录存在但无 pdmodel 文件")
                all_ok = False
        else:
            print(f"  [FAIL] {model_name}: 目录不存在")
            all_ok = False

    return all_ok


def get_model_info(cache_dir: str):
    """获取模型信息摘要"""
    info = {
        "cache_dir": cache_dir,
        "models": {},
        "total_size": 0,
    }

    official_dir = os.path.join(cache_dir, "official_models")
    if not os.path.isdir(official_dir):
        return info

    for item in os.listdir(official_dir):
        item_path = os.path.join(official_dir, item)
        if not os.path.isdir(item_path):
            continue

        size = get_dir_size(item_path)
        file_count = count_files(item_path)
        rel_path = os.path.relpath(item_path, cache_dir)
        info["models"][item] = {
            "path": rel_path,
            "size_mb": round(size / (1024 * 1024), 2),
            "file_count": file_count,
        }
        info["total_size"] += size

    info["total_size_mb"] = round(info["total_size"] / (1024 * 1024), 2)
    del info["total_size"]
    return info


def get_dir_size(path: str) -> int:
    total = 0
    for dirpath, dirnames, filenames in os.walk(path):
        for f in filenames:
            fp = os.path.join(dirpath, f)
            if os.path.isfile(fp):
                total += os.path.getsize(fp)
    return total


def count_files(path: str) -> int:
    count = 0
    for dirpath, dirnames, filenames in os.walk(path):
        count += len(filenames)
    return count


def copy_models_to_bundle(cache_dir: str, bundle_dir: str):
    """
    将模型从缓存目录复制到打包目录。

    PaddleOCR 在运行时会在 PADDLE_PDX_CACHE_HOME/official_models/ 下查找模型。
    打包时需要确保 official_models 目录完整存在。
    """
    src_official = os.path.join(cache_dir, "official_models")
    dst_official = os.path.join(bundle_dir, "official_models")

    if not os.path.isdir(src_official):
        print(f"[ERROR] 源模型目录不存在: {src_official}")
        return False

    if os.path.exists(dst_official):
        print(f"[INFO] 清理已有打包目录: {dst_official}")
        shutil.rmtree(dst_official)

    print(f"[INFO] 复制模型文件: {src_official} -> {dst_official}")
    print(f"[INFO] (这可能需要一些时间，取决于模型大小...)")

    try:
        shutil.copytree(src_official, dst_official)
        size = get_dir_size(dst_official)
        print(f"[OK] 模型复制完成，共 {size / (1024 * 1024):.2f} MB")
        return True
    except Exception as e:
        print(f"[ERROR] 模型复制失败: {e}")
        return False


def main():
    parser = argparse.ArgumentParser(description="PaddleOCR 模型下载与打包")
    parser.add_argument(
        "--cache-dir",
        type=str,
        default=None,
        help="模型缓存目录（默认: 项目目录下 models/cache）",
    )
    parser.add_argument(
        "--bundle-dir",
        type=str,
        default=None,
        help="打包输出目录（默认: 项目目录下 models/bundle）",
    )
    parser.add_argument(
        "--skip-download",
        action="store_true",
        help="跳过下载，仅执行验证和打包",
    )
    parser.add_argument(
        "--skip-bundle",
        action="store_true",
        help="跳过打包，仅执行下载和验证",
    )
    parser.add_argument(
        "--info-only",
        action="store_true",
        help="仅显示当前模型信息",
    )
    args = parser.parse_args()

    # 确定路径
    script_dir = Path(__file__).resolve().parent
    project_dir = script_dir.parent

    if args.cache_dir:
        cache_dir = args.cache_dir
    else:
        cache_dir = os.path.join(script_dir, "models", "cache")

    if args.bundle_dir:
        bundle_dir = args.bundle_dir
    else:
        bundle_dir = os.path.join(script_dir, "models", "bundle")

    cache_dir = os.path.abspath(cache_dir)
    bundle_dir = os.path.abspath(bundle_dir)

    os.makedirs(cache_dir, exist_ok=True)
    os.makedirs(bundle_dir, exist_ok=True)

    print("=" * 60)
    print("PaddleOCR 模型管理脚本")
    print("=" * 60)
    print(f"  缓存目录: {cache_dir}")
    print(f"  打包目录: {bundle_dir}")

    if args.info_only:
        info = get_model_info(cache_dir)
        print(f"\n模型信息:")
        print(json.dumps(info, indent=2, ensure_ascii=False))
        return

    # 步骤 1：下载模型
    if not args.skip_download:
        if not HAS_PADDLEOCR:
            print("[ERROR] PaddleOCR 未安装。请先运行: pip install paddleocr paddlepaddle")
            sys.exit(1)

        print("\n" + "-" * 40)
        print("步骤 1: 下载/触发模型缓存")
        print("-" * 40)

        success, engine = get_models_from_paddleocr(cache_dir)
        if not success:
            print("[ERROR] 模型下载失败")
            sys.exit(1)

        # 再次验证模型缓存目录
        verify_models(cache_dir)
    else:
        print("\n[INFO] 跳过下载步骤")
        verify_models(cache_dir)

    # 步骤 2：打包模型
    if not args.skip_bundle:
        print("\n" + "-" * 40)
        print("步骤 2: 打包模型到发布目录")
        print("-" * 40)

        success = copy_models_to_bundle(cache_dir, bundle_dir)
        if success:
            info = get_model_info(bundle_dir)
            print(f"\n打包模型信息:")
            print(json.dumps(info, indent=2, ensure_ascii=False))
        else:
            sys.exit(1)
    else:
        print("\n[INFO] 跳过打包步骤")

    # 总结
    print("\n" + "=" * 60)
    print("完成！")
    print("=" * 60)
    print(f"\n客户端集成说明:")
    print(f"  1. 将 {bundle_dir} 整个目录复制到 Electron 应用的 resources 目录")
    print(f"  2. 启动时设置环境变量: PADDLE_PDX_CACHE_HOME=<bundle_dir>")
    print(f"  3. ocr_server.py 会自动从该目录加载模型，无需额外下载")


if __name__ == "__main__":
    main()
