"""菇事通云端 OCR 微服务（Linux / systemd）。

与 Windows 生产实例（D:\\ocr-service）保持同一份 HTTP 契约：
``GET /health`` / ``POST /ocr`` / ``POST /ocr/raw``。
"""

__version__ = "1.0.0"
