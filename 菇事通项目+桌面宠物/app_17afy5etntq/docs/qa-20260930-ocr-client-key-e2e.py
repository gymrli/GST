# -*- coding: utf-8 -*-
"""端到端验证：客户端 key + Tailscale/本机路径 调用 ocr_image（模拟打包客户端行为）

用法: <venv-python> e2e_ocr_client_key.py [base_url]
"""
import base64
import io
import json
import sys
import time
import urllib.request

from PIL import Image, ImageDraw, ImageFont

API_KEY = 'tskey-api-k1wKs6viin11CNTRL-G8wyYHVF9FHCfbNh3pavEHtFS7R7GqV1'
BASE = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:3000'
FONT = r'C:\Windows\Fonts\msyh.ttc'
LINES = [
    '2026年09月30日鹿茸菇三阶段搔菌：',
    '总数量12000袋',
    '入102号生育室1200袋',
    '污染报废35袋',
]
EXPECT = ['2026', '12000', '102', '1200']


def make_image() -> bytes:
    img = Image.new('RGB', (1000, 260), 'white')
    d = ImageDraw.Draw(img)
    f = ImageFont.truetype(FONT, 38)
    y = 18
    for line in LINES:
        d.text((18, y), line, fill='black', font=f)
        y += 58
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    return buf.getvalue()


def main() -> int:
    png = make_image()
    data_url = 'data:image/png;base64,' + base64.b64encode(png).decode()
    body = json.dumps({'task_type': 'ocr_image', 'input_data': {'image': data_url}}).encode()

    req = urllib.request.Request(
        BASE + '/api/compute/sync',
        data=body,
        headers={'Content-Type': 'application/json', 'X-API-Key': API_KEY},
        method='POST',
    )
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            status = resp.status
            payload = json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        print(f'HTTP {e.code}: {e.read().decode()[:400]}')
        return 1
    dt = int((time.time() - t0) * 1000)

    print(f'--- POST {BASE}/api/compute/sync (X-API-Key=tskey-api-...) ---')
    print(f'HTTP {status}  往返 {dt}ms')
    print('success      :', payload.get('success'))
    result = payload.get('result') or {}
    text = result.get('text', '')
    print('text（原文） :', repr(text))
    print('line_count   :', result.get('line_count'), ' elapsed_ms:', result.get('elapsed_ms'))
    print('lines[0]     :', (result.get('lines') or [None])[0])

    hits = [k for k in EXPECT if k in text]
    miss = [k for k in EXPECT if k not in text]
    print(f'关键子串命中 : {hits}')
    print(f'关键子串缺失 : {miss}')
    ok = payload.get('success') is True and text.strip() and not miss
    print('RESULT       :', 'PASS' if ok else 'FAIL')
    return 0 if ok else 2


if __name__ == '__main__':
    sys.exit(main())
