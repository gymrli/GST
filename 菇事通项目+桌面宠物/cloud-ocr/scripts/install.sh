#!/usr/bin/env bash
# 菇事通云端 OCR 微服务 —— 一键安装脚本（Ubuntu 22.04 / 24.04 / 26.04）
#
# 用法（在服务器上、解压后的目录内执行）：
#   sudo bash scripts/install.sh
#
# 可选环境变量：
#   INSTALL_DIR=/opt/ocr-service   安装目录
#   PIP_INDEX=https://pypi.tuna.tsinghua.edu.cn/simple    pip 镜像
#   OCR_PORT=8100                  监听端口（仅回环）
#   OCR_CONCURRENCY=1              并发推理数（2 vCPU 机器建议 1）
#   PYTHON_BIN=/usr/bin/python3.12 强制指定解释器（默认自动选择）
#
# 解释器策略（重要）：
#   rapidocr-onnxruntime 1.4.4 仅支持 Python < 3.13，而 Ubuntu 26.04 自带的
#   python3 是 3.14。脚本会自动检测：若系统 python3 >= 3.13，则用 uv 安装
#   一个托管的 Python 3.12 到 ${INSTALL_DIR}/.pythons，再用它建 venv，
#   完全不改动系统 Python。
#
# 幂等：可重复执行（升级代码 / 重装依赖 / 重建单元）。

set -euo pipefail

INSTALL_DIR="${INSTALL_DIR:-/opt/ocr-service}"
PIP_INDEX="${PIP_INDEX:-https://pypi.tuna.tsinghua.edu.cn/simple}"
OCR_PORT="${OCR_PORT:-8100}"
OCR_CONCURRENCY="${OCR_CONCURRENCY:-1}"
SERVICE_NAME="mogu-ocr"
UNIT_PATH="/etc/systemd/system/${SERVICE_NAME}.service"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cyan() { printf '\033[36m%s\033[0m\n' "$*"; }
red()  { printf '\033[31m%s\033[0m\n' "$*"; }

if [ "$(id -u)" -ne 0 ]; then
  red "请用 root 执行（sudo bash scripts/install.sh）"
  exit 1
fi

cyan "==> 1/8 检查系统依赖（python3 / venv / pip）"
if ! command -v python3 >/dev/null 2>&1; then
  red "未找到 python3，请先安装：apt-get update && apt-get install -y python3"
  exit 1
fi
python3 --version

if ! python3 -m ensurepip --version >/dev/null 2>&1; then
  cyan "    ensurepip 不可用，安装 python3-venv / python3-pip"
  DEBIAN_FRONTEND=noninteractive apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-venv python3-pip >/dev/null
fi

cyan "==> 2/8 选择 Python 解释器（需 < 3.13）"
PY_MINOR="$(python3 -c 'import sys; print(sys.version_info[1])')"
PY_MAJOR="$(python3 -c 'import sys; print(sys.version_info[0])')"
PY_LAUNCHER=""

if [ -n "${PYTHON_BIN:-}" ]; then
  PY_LAUNCHER="${PYTHON_BIN}"
  cyan "    使用指定解释器：${PY_LAUNCHER}"
elif [ "${PY_MAJOR}" -eq 3 ] && [ "${PY_MINOR}" -lt 13 ]; then
  PY_LAUNCHER="$(command -v python3)"
  cyan "    系统 python3 ${PY_MAJOR}.${PY_MINOR} 满足要求"
else
  cyan "    系统 python3 ${PY_MAJOR}.${PY_MINOR} 过新（需 <3.13），启用托管 Python 3.12"
  PY_LAUNCHER="$(ls -d "${INSTALL_DIR}"/.pythons/cpython-3.12*/bin/python3.12 2>/dev/null | head -1 || true)"
  if [ -z "${PY_LAUNCHER}" ]; then
    if ! command -v uv >/dev/null 2>&1; then
      cyan "    安装 uv（仅用于下载独立 Python，不参与运行）"
      python3 -m pip install -q uv -i "${PIP_INDEX}" || python3 -m pip install -q uv
      export PATH="/root/.local/bin:${PATH}"
    fi
    cyan "    下载 Python 3.12 到 ${INSTALL_DIR}/.pythons（约 33MB，仅首次）"
    uv python install 3.12 --install-dir "${INSTALL_DIR}/.pythons"
    PY_LAUNCHER="$(ls -d "${INSTALL_DIR}"/.pythons/cpython-3.12*/bin/python3.12 | head -1)"
  fi
  cyan "    使用托管解释器：${PY_LAUNCHER}"
fi
"${PY_LAUNCHER}" --version

cyan "==> 3/8 部署代码到 ${INSTALL_DIR}"
mkdir -p "${INSTALL_DIR}"
# 只覆盖代码与依赖清单，保留 .venv / .pythons / logs
cp -a "${SRC_DIR}/app" "${INSTALL_DIR}/"
cp -a "${SRC_DIR}/requirements.txt" "${INSTALL_DIR}/"
cp -a "${SRC_DIR}/scripts" "${INSTALL_DIR}/"
cp -a "${SRC_DIR}/deploy" "${INSTALL_DIR}/"
cp -a "${SRC_DIR}/README.md" "${INSTALL_DIR}/" 2>/dev/null || true
mkdir -p "${INSTALL_DIR}/logs"

cyan "==> 4/8 创建 / 复用 Python 虚拟环境"
if [ -x "${INSTALL_DIR}/.venv/bin/python" ]; then
  VENV_VER="$("${INSTALL_DIR}/.venv/bin/python" -c 'import sys;print(f"{sys.version_info[0]}.{sys.version_info[1]}")')"
  if [ "${VENV_VER}" != "3.12" ] && [ "${PY_MINOR}" -ge 13 ]; then
    cyan "    旧 venv 解释器为 ${VENV_VER}，重建"
    rm -rf "${INSTALL_DIR}/.venv"
  fi
fi
if [ ! -x "${INSTALL_DIR}/.venv/bin/python" ]; then
  "${PY_LAUNCHER}" -m venv "${INSTALL_DIR}/.venv"
fi
"${INSTALL_DIR}/.venv/bin/python" -V

cyan "==> 5/8 安装 Python 依赖（首次约 100-200MB）"
"${INSTALL_DIR}/.venv/bin/python" -m pip install --upgrade pip -q -i "${PIP_INDEX}" || true
if ! "${INSTALL_DIR}/.venv/bin/pip" install -q -r "${INSTALL_DIR}/requirements.txt" -i "${PIP_INDEX}"; then
  red "镜像源安装失败，回退官方源重试"
  "${INSTALL_DIR}/.venv/bin/pip" install -q -r "${INSTALL_DIR}/requirements.txt"
fi

cyan "==> 6/8 校验引擎可加载（离线模型自检）"
"${INSTALL_DIR}/.venv/bin/python" - <<'PY'
import io
from PIL import Image
from rapidocr_onnxruntime import RapidOCR
eng = RapidOCR(intra_op_num_threads=1)
buf = io.BytesIO()
Image.new("RGB", (320, 120), (255, 255, 255)).save(buf, format="PNG")
out = eng(buf.getvalue())
print("RapidOCR 加载成功，空白图推理返回类型:", type(out).__name__)
PY

cyan "==> 7/8 安装 systemd 单元 ${SERVICE_NAME}"
sed -e "s/^Environment=OCR_PORT=.*/Environment=OCR_PORT=${OCR_PORT}/" \
    -e "s/^Environment=OCR_CONCURRENCY=.*/Environment=OCR_CONCURRENCY=${OCR_CONCURRENCY}/" \
    -e "s#/opt/ocr-service#${INSTALL_DIR}#g" \
    "${SRC_DIR}/deploy/mogu-ocr.service" > "${UNIT_PATH}"
systemctl daemon-reload
systemctl enable "${SERVICE_NAME}" >/dev/null 2>&1 || true
systemctl restart "${SERVICE_NAME}"

cyan "==> 8/8 等待服务就绪（模型加载 + 预热）"
HEALTH_URL="http://127.0.0.1:${OCR_PORT}/health"
for i in $(seq 1 40); do
  body="$(curl -s --max-time 2 "${HEALTH_URL}" || true)"
  if printf '%s' "${body}" | grep -q '"model_loaded": *true\|"model_loaded":true'; then
    cyan "    服务就绪：${body}"
    break
  fi
  sleep 1.5
  if [ "$i" -eq 40 ]; then
    red "    40 次探测仍未就绪，请查看：journalctl -u ${SERVICE_NAME} -n 80 --no-pager"
    curl -s --max-time 2 "${HEALTH_URL}" || true
    exit 1
  fi
done

echo
cyan "安装完成"
echo "  解释器: ${INSTALL_DIR}/.venv/bin/python ($("${INSTALL_DIR}/.venv/bin/python" -V 2>&1))"
echo "  单元:   systemctl status ${SERVICE_NAME}"
echo "  日志:   journalctl -u ${SERVICE_NAME} -f   或  ${INSTALL_DIR}/logs/ocr-service.log"
echo "  健康:   curl -s ${HEALTH_URL}"
echo "  自检:   ${INSTALL_DIR}/.venv/bin/python ${INSTALL_DIR}/scripts/selftest.py"
