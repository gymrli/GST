#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一键构建脚本 —— OCR 服务打包

功能：
1. 创建/重建 venv 虚拟环境
2. 安装所有 PaddleOCR 依赖
3. 下载/验证模型文件
4. 运行完整性测试
5. 生成 Electron 打包所需的完整资源

使用方式：
  python build_ocr.py              # 完整构建
  python build_ocr.py --skip-deps  # 跳过依赖安装（使用已有 venv）
  python build_ocr.py --skip-models # 跳过模型下载（使用已有模型）
  python build_ocr.py --verify-only # 仅验证完整性
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

# ==================== 路径配置 ====================
SCRIPT_DIR = Path(__file__).resolve().parent
VENV_DIR = SCRIPT_DIR / "venv"
REQUIREMENTS_FILE = SCRIPT_DIR / "requirements.txt"
MODELS_BUNDLE_DIR = SCRIPT_DIR / "models" / "bundle"
MODELS_CACHE_DIR = SCRIPT_DIR / "models" / "cache"

# PaddleOCR 模型缓存使用的英文路径
SAFE_CACHE_DIR = Path("C:/PaddleOCR_Models") / "build_cache"

VENV_PYTHON = VENV_DIR / "Scripts" / "python.exe"


def log_step(step: int, total: int, message: str):
    print(f"\n{'='*60}")
    print(f"[{step}/{total}] {message}")
    print(f"{'='*60}")


def log_ok(message: str):
    print(f"  ✅ {message}")


def log_warn(message: str):
    print(f"  ⚠️  {message}")


def log_err(message: str):
    print(f"  ❌ {message}")


def log_info(message: str):
    print(f"  ℹ️  {message}")


# ==================== 步骤 1：创建 venv ====================

def step_create_venv(force: bool = False):
    """创建 Python 虚拟环境"""
    if VENV_PYTHON.exists() and not force:
        log_info(f"venv 已存在: {VENV_DIR}")
        return True

    if force and VENV_DIR.exists():
        log_info(f"删除旧 venv: {VENV_DIR}")
        shutil.rmtree(VENV_DIR, ignore_errors=True)

    print(f"  创建虚拟环境: {VENV_DIR}")
    result = subprocess.run(
        [sys.executable, "-m", "venv", str(VENV_DIR)],
        capture_output=True,
        text=True,
    )

    if result.returncode != 0:
        log_err(f"venv 创建失败: {result.stderr}")
        return False

    log_ok(f"venv 创建成功: {VENV_PYTHON}")
    return True


# ==================== 步骤 2：安装依赖 ====================

def step_install_deps():
    """安装 PaddleOCR 及所有依赖"""
    if not VENV_PYTHON.exists():
        log_err("venv 不存在，请先创建")
        return False

    # 升级 pip
    print("  升级 pip...")
    subprocess.run(
        [str(VENV_PYTHON), "-m", "pip", "install", "--upgrade", "pip"],
        capture_output=True,
        text=True,
    )

    # 安装依赖（使用国内镜像加速）
    print("  安装 PaddleOCR 依赖（可能需要几分钟）...")
    result = subprocess.run(
        [
            str(VENV_PYTHON), "-m", "pip", "install",
            "-r", str(REQUIREMENTS_FILE),
            "-i", "https://pypi.tuna.tsinghua.edu.cn/simple",
            "--trusted-host", "pypi.tuna.tsinghua.edu.cn",
        ],
        capture_output=False,
        text=True,
    )

    if result.returncode != 0:
        # 回退到 PaddlePaddle 官方源
        print("  主源失败，尝试 PaddlePaddle 官方源...")
        result2 = subprocess.run(
            [
                str(VENV_PYTHON), "-m", "pip", "install",
                "-r", str(REQUIREMENTS_FILE),
                "-i", "https://www.paddlepaddle.org.cn/packages/stable/cpu/",
            ],
            capture_output=False,
            text=True,
        )
        if result2.returncode != 0:
            log_err("依赖安装失败")
            return False

    log_ok("依赖安装完成")
    return True


# ==================== 步骤 3：下载/验证模型 ====================

def step_download_models():
    """下载 PaddleOCR 模型并打包到 bundle 目录"""
    if not VENV_PYTHON.exists():
        log_err("venv 不存在，请先创建")
        return False

    # 检查是否已有 bundle 模型
    official_dir = MODELS_BUNDLE_DIR / "official_models"
    required_models = ["PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"]

    if official_dir.exists():
        existing = list(official_dir.iterdir()) if official_dir.is_dir() else []
        missing = [m for m in required_models if not (official_dir / m).is_dir()]
        if not missing:
            log_ok(f"bundle 模型已存在（{len(existing)} 个模型）")
            for d in existing:
                if d.is_dir():
                    size = get_dir_size(d) / (1024 * 1024)
                    log_info(f"    {d.name}: {size:.1f} MB")
            return True
        else:
            log_warn(f"缺少模型: {missing}")

    # 下载模型到安全路径
    log_info("下载 PaddleOCR 模型（首次可能需要下载约 130MB）...")

    SAFE_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    os.environ["PADDLE_PDX_CACHE_HOME"] = str(SAFE_CACHE_DIR)

    download_script = f'''
import os
os.environ["PADDLE_PDX_CACHE_HOME"] = r"{SAFE_CACHE_DIR}"
from paddleocr import PaddleOCR
ocr = PaddleOCR(
    lang="ch",
    use_doc_orientation_classify=False,
    use_doc_unwarping=False,
    use_textline_orientation=False,
)
print("MODEL_DOWNLOAD_OK")
'''

    result = subprocess.run(
        [str(VENV_PYTHON), "-c", download_script],
        capture_output=True,
        text=True,
        timeout=300,
    )

    if "MODEL_DOWNLOAD_OK" not in (result.stdout + result.stderr):
        log_err(f"模型下载失败: {result.stderr[-500:]}")
        return False

    log_ok("模型下载完成")

    # 复制到 bundle 目录
    safe_official = SAFE_CACHE_DIR / "official_models"
    if safe_official.exists():
        MODELS_BUNDLE_DIR.mkdir(parents=True, exist_ok=True)
        bundle_official = MODELS_BUNDLE_DIR / "official_models"

        if bundle_official.exists():
            shutil.rmtree(bundle_official)

        shutil.copytree(safe_official, bundle_official)
        total_size = get_dir_size(bundle_official) / (1024 * 1024)
        log_ok(f"模型已复制到 bundle（共 {total_size:.1f} MB）")
    else:
        log_err("模型下载后未找到 official_models 目录")
        return False

    return True


def get_dir_size(path: Path) -> int:
    total = 0
    if not path.exists():
        return 0
    for f in path.rglob("*"):
        if f.is_file():
            total += f.stat().st_size
    return total


# ==================== 步骤 4：完整性验证 ====================

def step_verify():
    """验证 OCR 服务完整性"""
    if not VENV_PYTHON.exists():
        log_err("venv 不存在")
        return False

    official_dir = MODELS_BUNDLE_DIR / "official_models"
    if not official_dir.exists():
        log_err("bundle 模型目录不存在")
        return False

    # 验证
    test_script = f'''
import os, shutil, hashlib
import pathlib

# ===== 中文路径自动处理（与 ocr_server.py 一致）=====
def has_non_ascii(path):
    return any(ord(c) > 127 for c in path)

def ensure_safe_model_path(models_dir):
    if not has_non_ascii(models_dir):
        return models_dir
    path_hash = hashlib.md5(models_dir.encode()).hexdigest()[:8]
    safe_base = "C:\\\\PaddleOCR_Models"
    safe_dir = os.path.join(safe_base, path_hash)
    official_src = os.path.join(models_dir, "official_models")
    official_dst = os.path.join(safe_dir, "official_models")
    if not os.path.exists(official_dst):
        print(f"COPYING_TO: {{safe_dir}}")
        os.makedirs(safe_base, exist_ok=True)
        if os.path.exists(official_src):
            shutil.copytree(official_src, official_dst)
            print("COPY_DONE")
    else:
        print(f"USING_CACHED: {{safe_dir}}")
    return safe_dir

original_bundle = r"{MODELS_BUNDLE_DIR}"
cache_dir = ensure_safe_model_path(original_bundle)
os.environ["PADDLE_PDX_CACHE_HOME"] = cache_dir

print(f"BUNDLE_PATH: {{original_bundle}}")
print(f"SAFE_PATH: {{cache_dir}}")
print(f"HAS_NON_ASCII_ORIGINAL: {{has_non_ascii(original_bundle)}}")

# 模型检查
official = pathlib.Path(cache_dir) / "official_models"
for d in official.iterdir():
    if d.is_dir():
        has_json = (d / "inference.json").exists()
        print(f"MODEL: {{d.name}} - json={{has_json}}")

# 加载测试
from paddleocr import PaddleOCR
import numpy as np
from PIL import Image, ImageDraw

ocr = PaddleOCR(
    lang="ch",
    use_doc_orientation_classify=False,
    use_doc_unwarping=False,
    use_textline_orientation=False,
)

# 简单测试
img = Image.new("RGB", (200, 60), "white")
draw = ImageDraw.Draw(img)
draw.text((10, 15), "Test", fill="black")
result = ocr.predict(np.array(img))
r = result[0]
data = r.json
res = data.get("res", data)
texts = res.get("rec_texts", [])
print(f"RECOGNIZED: {{texts}}")
print("VERIFY_OK")
'''

    result = subprocess.run(
        [str(VENV_PYTHON), "-c", test_script],
        capture_output=True,
        text=True,
        timeout=120,
    )

    output = result.stdout + result.stderr

    if "VERIFY_OK" in output:
        log_ok("OCR 服务完整性验证通过")
        # 显示关键信息
        for line in output.split("\n"):
            if any(k in line for k in ["BUNDLE_PATH", "HAS_NON_ASCII", "MODEL:", "RECOGNIZED:"]):
                log_info(f"  {line.strip()}")
        return True
    else:
        log_err(f"验证失败:\n{output[-800:]}")
        return False


# ==================== 步骤 5：生成构建报告 ====================

def step_generate_report():
    """生成构建报告"""
    report = {
        "timestamp": time.strftime("%Y-%m-%d %H:%M:%S"),
        "python_version": sys.version,
        "venv_path": str(VENV_DIR),
        "models_bundle_path": str(MODELS_BUNDLE_DIR),
        "venv_exists": VENV_PYTHON.exists(),
        "models_exists": (MODELS_BUNDLE_DIR / "official_models").exists(),
        "models": [],
        "total_size_mb": 0,
    }

    official_dir = MODELS_BUNDLE_DIR / "official_models"
    if official_dir.exists():
        for d in official_dir.iterdir():
            if d.is_dir():
                size = get_dir_size(d)
                report["models"].append({
                    "name": d.name,
                    "size_mb": round(size / (1024 * 1024), 2),
                })
                report["total_size_mb"] += size

    report["total_size_mb"] = round(report["total_size_mb"] / (1024 * 1024), 2)

    report_path = SCRIPT_DIR / "build_report.json"
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)

    log_info(f"构建报告: {report_path}")
    print(json.dumps(report, indent=2, ensure_ascii=False))


# ==================== 主函数 ====================

def main():
    parser = argparse.ArgumentParser(description="OCR 服务一键构建脚本")
    parser.add_argument("--skip-deps", action="store_true", help="跳过依赖安装")
    parser.add_argument("--skip-models", action="store_true", help="跳过模型下载")
    parser.add_argument("--verify-only", action="store_true", help="仅验证完整性")
    parser.add_argument("--force-venv", action="store_true", help="强制重建 venv")
    parser.add_argument("--skip-report", action="store_true", help="跳过构建报告")
    args = parser.parse_args()

    total_steps = 5
    current_step = 0

    print("=" * 60)
    print("  PaddleOCR 服务构建脚本")
    print("  模型: PP-OCRv6_medium (检测+识别)")
    print("  框架: PaddleOCR 3.7.0 + PaddlePaddle 3.2.0")
    print("=" * 60)

    if args.verify_only:
        log_step(1, 1, "验证 OCR 服务完整性")
        success = step_verify()
        sys.exit(0 if success else 1)

    # 步骤 1：创建 venv
    if not args.skip_deps:
        current_step += 1
        log_step(current_step, total_steps, "创建 Python 虚拟环境")
        if not step_create_venv(force=args.force_venv):
            sys.exit(1)

    # 步骤 2：安装依赖
    if not args.skip_deps:
        current_step += 1
        log_step(current_step, total_steps, "安装 PaddleOCR 依赖")
        if not step_install_deps():
            sys.exit(1)

    # 步骤 3：下载模型
    if not args.skip_models:
        current_step += 1
        log_step(current_step, total_steps, "下载 PaddleOCR 模型")
        if not step_download_models():
            sys.exit(1)

    # 步骤 4：验证
    current_step += 1
    log_step(current_step, total_steps, "验证 OCR 服务完整性")
    if not step_verify():
        sys.exit(1)

    # 步骤 5：生成报告
    if not args.skip_report:
        current_step += 1
        log_step(current_step, total_steps, "生成构建报告")
        step_generate_report()

    print("\n" + "=" * 60)
    print("  ✨ 构建完成！")
    print("=" * 60)
    print(f"""
  集成到 Electron:
  1. package.json extraResources 已配置 ocr-service 目录
  2. 打包时 venv + 模型 + 脚本自动复制到 resources/ocr-service/
  3. Electron 启动时设置 PADDLE_PDX_CACHE_HOME
  4. ocr_server.py 自动处理中文路径问题
  5. 用户首次安装即可使用，无需额外下载

  手动测试:
    cd ocr-service
    venv\\Scripts\\python.exe ocr_server.py --preload
    然后访问 http://127.0.0.1:9888/health
""")


if __name__ == "__main__":
    main()
