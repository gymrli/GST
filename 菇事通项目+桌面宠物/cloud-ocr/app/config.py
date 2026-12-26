"""配置模块（Linux 云端实例）。

所有配置项均可通过环境变量覆盖，便于 systemd 单元或运维临时调整：

================================  ==============================  =============
环境变量                          含义                            默认值
================================  ==============================  =============
``OCR_HOST``                      监听地址（仅本机，不对外暴露）   127.0.0.1
``OCR_PORT``                      监听端口                         8100
``OCR_CONCURRENCY``               并发信号量（防 CPU 打满）        2
``OCR_MAX_SIDE``                  图片长边上限（超限等比缩放）     2560
``OCR_MAX_BODY_MB``               base64 解码后单图大小上限(MB)    20
``OCR_INFER_TIMEOUT_S``           单次推理超时（秒），超时→504     30
``OMP_NUM_THREADS``               onnxruntime 线程数（避免吃满核） 2
``OCR_LOG_DIR``                   日志目录                         <service>/logs
================================  ==============================  =============
"""

import os
from typing import Any, Dict

# 服务根目录（默认 /opt/ocr-service，可通过 OCR_SERVICE_ROOT 覆盖）
SERVICE_ROOT: str = os.environ.get(
    "OCR_SERVICE_ROOT",
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
)

# 引擎名称（跨版本稳定契约的一部分，客户端不解析，仅用于排障与健康检查）
ENGINE_NAME: str = "rapidocr-onnxruntime"


def _get_int(name: str, default: int) -> int:
    """读取整型环境变量，非法值回退到默认值。"""
    raw = os.environ.get(name)
    if raw is None or str(raw).strip() == "":
        return default
    try:
        return int(str(raw).strip())
    except (TypeError, ValueError):
        return default


def _get_float(name: str, default: float) -> float:
    """读取浮点环境变量，非法值回退到默认值。"""
    raw = os.environ.get(name)
    if raw is None or str(raw).strip() == "":
        return default
    try:
        return float(str(raw).strip())
    except (TypeError, ValueError):
        return default


class Settings:
    """服务运行配置（进程启动时初始化一次，只读使用）。"""

    def __init__(self) -> None:
        self.host: str = os.environ.get("OCR_HOST", "127.0.0.1")
        self.port: int = _get_int("OCR_PORT", 8100)

        # 并发保护：默认 2，避免 OCR 推理把 ECS 的 CPU 打满影响 app-server / mogu-api
        self.concurrency: int = max(1, _get_int("OCR_CONCURRENCY", 2))

        # 图片长边上限：超过则等比缩放后再识别（加速 + 降低内存）
        self.max_side: int = max(64, _get_int("OCR_MAX_SIDE", 2560))

        # 单图大小上限（base64 解码后的字节数）
        self.max_body_mb: int = max(1, _get_int("OCR_MAX_BODY_MB", 20))

        # 单次推理超时
        self.infer_timeout_s: float = max(1.0, _get_float("OCR_INFER_TIMEOUT_S", 30.0))

        # onnxruntime 线程数
        self.omp_num_threads: int = max(1, _get_int("OMP_NUM_THREADS", 2))

        # 日志
        self.log_dir: str = os.environ.get("OCR_LOG_DIR", os.path.join(SERVICE_ROOT, "logs"))
        self.log_file: str = os.path.join(self.log_dir, "ocr-service.log")
        self.log_max_bytes: int = 10 * 1024 * 1024  # 单文件 10MB
        self.log_backup_count: int = 7             # 保留 7 个滚动文件

        # 引擎名（固定契约）
        self.engine_name: str = ENGINE_NAME

    @property
    def max_body_bytes(self) -> int:
        """单图大小上限（字节）。"""
        return self.max_body_mb * 1024 * 1024

    def public_config(self) -> Dict[str, Any]:
        """对外暴露的配置（用于 /health）。"""
        return {
            "max_side": self.max_side,
            "max_body_mb": self.max_body_mb,
            "concurrency": self.concurrency,
        }


# 进程级单例
settings = Settings()
