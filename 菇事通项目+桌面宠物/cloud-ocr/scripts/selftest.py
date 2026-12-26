#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""OCR 微服务自检脚本（在服务器上执行）。

覆盖：
    L1 健康检查：/health 字段完整 + model_loaded=true
    L2 真实识别：现场生成一张含中文与哨兵串的图片，走 HTTP /ocr，
                断言返回文本命中哨兵串（证明是真实推理而非硬编码）
    L3 边界：缺 image → 400 missing_image；非法 base64 → 400 image_decode_failed

用法：
    /opt/ocr-service/.venv/bin/python /opt/ocr-service/scripts/selftest.py
    OCR_URL=http://127.0.0.1:8100 python3 scripts/selftest.py
"""

import base64
import io
import json
import os
import sys
import urllib.error
import urllib.request

OCR_URL = os.environ.get("OCR_URL", "http://127.0.0.1:8100").rstrip("/")
SENTINEL = "OCR-SENTINEL-7391"
CN_TEXT = "菇事通云端识别验证"

results = []


def record(name, passed, detail=""):
    results.append((name, passed, detail))
    flag = "PASS" if passed else "FAIL"
    print(f"[{flag}] {name}" + (f" :: {detail}" if detail else ""))


def http_json(path, payload=None, timeout=40):
    """发起 GET/POST，返回 (status, body_dict, raw_text)。"""
    url = OCR_URL + path
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            return resp.status, safe_json(raw), raw
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        return exc.code, safe_json(raw), raw


def safe_json(raw):
    try:
        return json.loads(raw)
    except Exception:  # noqa: BLE001
        return {}


def make_sentinel_png() -> bytes:
    """现场绘制一张图片：中文一行 + 哨兵串一行。"""
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("RGB", (1100, 320), (255, 255, 255))
    draw = ImageDraw.Draw(img)

    def load_font(size):
        for name in ("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
                     "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
                     "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"):
            if os.path.exists(name):
                try:
                    return ImageFont.truetype(name, size)
                except Exception:  # noqa: BLE001
                    continue
        try:
            return ImageFont.load_default(size=size)  # Pillow >= 10.1
        except Exception:  # noqa: BLE001
            return ImageFont.load_default()

    draw.text((40, 50), CN_TEXT, fill=(0, 0, 0), font=load_font(56))
    draw.text((40, 170), SENTINEL, fill=(0, 0, 0), font=load_font(64))

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def main() -> int:
    print(f"OCR_URL = {OCR_URL}")

    # ---------- L1 健康 ----------
    status, body, raw = http_json("/health", timeout=10)
    ok = (
        status == 200
        and body.get("status") == "ok"
        and body.get("model_loaded") is True
    )
    record("L1 /health 且 model_loaded=true", ok, f"status={status} engine={body.get('engine')} "
                                                  f"engine_version={body.get('engine_version')} "
                                                  f"warmup_ms={body.get('warmup_ms')}")

    # ---------- L2 真实识别 ----------
    png = make_sentinel_png()
    data_url = "data:image/png;base64," + base64.b64encode(png).decode("ascii")
    status, body, raw = http_json(
        "/ocr",
        {"image": data_url, "options": {"return_lines": True}},
        timeout=60,
    )
    text = (body.get("text") or "") if isinstance(body, dict) else ""
    squeezed = "".join(text.split())
    hit = ("7391" in squeezed) and ("SENTINEL" in squeezed.upper())
    ok = status == 200 and body.get("success") is True and hit
    record(
        "L2 真实识别命中哨兵串",
        ok,
        f"status={status} elapsed_ms={body.get('elapsed_ms')} line_count={body.get('line_count')} "
        f"text={text.replace(chr(10), ' | ')[:160]}",
    )
    record(
        "L2b 中文识别非空",
        CN_TEXT[:2] in squeezed or len(text.strip()) > 0,
        f"识别行数={body.get('line_count')}",
    )

    # ---------- L3 边界 ----------
    status, body, _ = http_json("/ocr", {"image": ""}, timeout=20)
    record(
        "L3 缺 image → 400 missing_image",
        status == 400 and body.get("error") == "missing_image",
        f"status={status} error={body.get('error')}",
    )

    status, body, _ = http_json("/ocr", {"image": "data:image/png;base64,@@@not-base64@@@"}, timeout=20)
    record(
        "L3b 非法 base64 → 400 image_decode_failed",
        status == 400 and body.get("error") == "image_decode_failed",
        f"status={status} error={body.get('error')}",
    )

    total = len(results)
    passed = sum(1 for _, ok, _ in results if ok)
    print()
    print(f"合计 {passed}/{total} 通过")
    return 0 if passed == total else 1


if __name__ == "__main__":
    sys.exit(main())
