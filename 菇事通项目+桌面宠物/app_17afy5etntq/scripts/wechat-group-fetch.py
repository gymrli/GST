#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""从本机微信窗口只读抓取指定群聊的当天消息（供「加班批量识别 → 从微信群获取」使用）

设计原则
--------
- 只读：只截取微信窗口画面 + 向窗口投递滚轮消息；不发送消息、不点击按钮、不改任何数据。
- 一次性：进程用完即退，不常驻、不监听端口、不留任何密钥。
- 依赖本机已有的 OCR 微服务（默认 127.0.0.1:8100），不新增网络出口。

为什么不用 wxauto / UI 自动化
---------------------------
微信 4.x（实测 4.2.1.53）主窗口是 Qt 5.15 自绘，UIA 无障碍树只有一个空壳窗口
（GetChildren 恒为 0），wxauto 这类基于 UIA 的库只能用于微信 3.9.x，对 4.x 无效。
 所以改用「PrintWindow 抓窗口像素 + 本机 OCR」，窗口被遮挡也能抓到，不打扰用户。

输出
----
stdout 打印单行 JSON：
  成功 {"ok": true, "group": "...", "messages": [{"time":"20:34","sender":"...","text":"..."}]}
  失败 {"ok": false, "error": "...", "detail": "..."}

用法
----
  python wechat-group-fetch.py --group "黔江菌厂早会群(生产招聘)" --count 10
"""

import argparse
import base64
import ctypes
import io
import json
import os
import re
import sys
import time
import urllib.request
from ctypes import wintypes

OCR_URL = os.environ.get('MOGU_OCR_URL', 'http://127.0.0.1:8100').rstrip('/')

# 聊天区在窗口内的相对位置（微信 4.x 默认布局：左侧会话列表 ~352px，标题 ~85px，
# 底部输入框从 ~818px 开始）。找不到自己窗口位置时按比例兜底。
LEFT_PANEL_W = 352
CHAT_TOP = 85
CHAT_BOTTOM_RATIO = 0.858

POLL_SEC = 3.0          # 每屏之间的等待（任务要求轮询间隔 ≥3 秒）
MAX_ROUNDS = 60

TIME_RE = re.compile(r'^\d{1,2}:\d{2}$')
DAY_RE = re.compile(r'^(昨天|前天|\d{4}年\d{1,2}月\d{1,2}日|\d{1,2}月\d{1,2}日)\s*(\d{1,2}:\d{2})?$')


def out(payload, code=0):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + '\n')
    sys.stdout.flush()
    sys.exit(code)


def fail(error, detail=''):
    out({'ok': False, 'error': error, 'detail': detail}, 1)


# ---------------------------------------------------------------- 截图

class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ('biSize', wintypes.DWORD), ('biWidth', wintypes.LONG), ('biHeight', wintypes.LONG),
        ('biPlanes', wintypes.WORD), ('biBitCount', wintypes.WORD), ('biCompression', wintypes.DWORD),
        ('biSizeImage', wintypes.DWORD), ('biXPelsPerMeter', wintypes.LONG),
        ('biYPelsPerMeter', wintypes.LONG), ('biClrUsed', wintypes.DWORD), ('biClrImportant', wintypes.DWORD),
    ]


def _setup_win32():
    user32 = ctypes.windll.user32
    gdi32 = ctypes.windll.gdi32
    user32.GetDC.restype = wintypes.HDC
    user32.GetDC.argtypes = [wintypes.HWND]
    gdi32.CreateCompatibleDC.restype = wintypes.HDC
    gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
    gdi32.CreateCompatibleBitmap.restype = wintypes.HBITMAP
    gdi32.CreateCompatibleBitmap.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int]
    gdi32.SelectObject.restype = wintypes.HGDIOBJ
    gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
    gdi32.GetDIBits.argtypes = [wintypes.HDC, wintypes.HBITMAP, wintypes.UINT, wintypes.UINT,
                                ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT]
    gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
    gdi32.DeleteDC.argtypes = [wintypes.HDC]
    user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
    user32.PrintWindow.argtypes = [wintypes.HWND, wintypes.HDC, wintypes.UINT]
    user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.IsIconic.argtypes = [wintypes.HWND]
    return user32, gdi32


def grab_window(user32, gdi32, hwnd, w, h):
    """PrintWindow 抓窗口自身画面：窗口被别的程序遮挡也能抓到，不用抢前台"""
    from PIL import Image
    hdc_screen = user32.GetDC(None)
    hdc_mem = gdi32.CreateCompatibleDC(hdc_screen)
    hbm = gdi32.CreateCompatibleBitmap(hdc_screen, w, h)
    gdi32.SelectObject(hdc_mem, hbm)
    user32.PrintWindow(hwnd, hdc_mem, 2)  # PW_RENDERFULLCONTENT
    bi = BITMAPINFOHEADER()
    bi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    bi.biWidth = w
    bi.biHeight = -h
    bi.biPlanes = 1
    bi.biBitCount = 32
    bi.biCompression = 0
    buf = ctypes.create_string_buffer(w * h * 4)
    gdi32.GetDIBits(hdc_mem, hbm, 0, h, buf, ctypes.byref(bi), 0)
    img = Image.frombuffer('RGBA', (w, h), buf.raw, 'raw', 'BGRA', 0, 1).convert('RGB')
    gdi32.DeleteObject(hbm)
    gdi32.DeleteDC(hdc_mem)
    user32.ReleaseDC(None, hdc_screen)
    return img


def ocr_lines(img, scale=1.5):
    """调用本机 OCR 服务，返回按 y 排序的文本行（坐标已换算回原图像素）"""
    from PIL import Image
    big = img.resize((int(img.width * scale), int(img.height * scale)), Image.LANCZOS)
    buf = io.BytesIO()
    big.save(buf, 'PNG')
    body = json.dumps({
        'image': base64.b64encode(buf.getvalue()).decode(),
        'options': {'return_lines': True},
    }).encode()
    req = urllib.request.Request(OCR_URL + '/ocr', data=body,
                                 headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=180) as resp:
        data = json.loads(resp.read().decode())
    rows = []
    for ln in data.get('lines') or []:
        text = (ln.get('text') or '').strip()
        if not text:
            continue
        ys = [p[1] for p in ln['box']]
        xs = [p[0] for p in ln['box']]
        rows.append({
            't': text,
            'y': min(ys) / scale,
            'x': min(xs) / scale,
            'h': (max(ys) - min(ys)) / scale,
            'w': (max(xs) - min(xs)) / scale,
        })
    rows.sort(key=lambda r: (r['y'], r['x']))
    return rows


# ---------------------------------------------------------------- 窗口 & 滚动

def find_wechat_window(user32):
    """找微信主窗口。4.x 进程名 Weixin.exe，窗口类 Qt5xxxxQWindowIcon，标题「微信」"""
    found = []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def cb(hwnd, _):
        if not user32.IsWindowVisible(hwnd):
            return True
        title = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(hwnd, title, 256)
        cls = ctypes.create_unicode_buffer(256)
        user32.GetClassNameW(hwnd, cls, 256)
        if title.value == '微信' and cls.value.startswith('Qt'):
            found.append(hwnd)
        return True

    user32.EnumWindows(cb, 0)
    return found[0] if found else None


def window_rect(user32, hwnd):
    class RECT(ctypes.Structure):
        _fields_ = [('left', ctypes.c_long), ('top', ctypes.c_long),
                    ('right', ctypes.c_long), ('bottom', ctypes.c_long)]
    r = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    return r.left, r.top, r.right, r.bottom


def wheel(user32, hwnd, rect, up=True, ticks=1):
    """向聊天区投递滚轮消息（只滚动查看，不点击任何东西）"""
    WM_MOUSEWHEEL = 0x020A
    left, top, right, bottom = rect
    w, h = right - left, bottom - top
    cx = int(left + w * 0.72)
    cy = int(top + h * 0.42)
    lp = ctypes.c_long((cy << 16) | (cx & 0xFFFF)).value
    delta = 120 if up else -120
    for _ in range(ticks):
        user32.PostMessageW(wintypes.HWND(hwnd), WM_MOUSEWHEEL,
                            wintypes.WPARAM((delta << 16) & 0xFFFFFFFF), wintypes.LPARAM(lp))
        time.sleep(0.25)


# ---------------------------------------------------------------- 解析一屏

def parse_screen(img):
    """把一屏 OCR 结果重组成消息块：时间行 / 发送人行 / 正文行"""
    chat = img.crop((LEFT_PANEL_W, CHAT_TOP, img.width, int(img.height * CHAT_BOTTOM_RATIO)))
    rows = ocr_lines(chat, 1.5)
    chat_h = chat.height
    center = chat.width / 2.0
    blocks, cur, last_y = [], None, None
    day_marks = []

    def close(block, end_y):
        if block and block['lines']:
            block['end_y'] = end_y
            block['complete'] = block['y'] > 10 and end_y < chat_h - 8
            blocks.append(block)

    for r in rows:
        cx = r['x'] + r['w'] / 2.0
        if TIME_RE.match(r['t']) and abs(cx - center) < 60:
            close(cur, last_y)
            cur = {'time': r['t'], 'sender': '', 'lines': [], 'y': r['y']}
            last_y = r['y']
            continue
        if DAY_RE.match(r['t']) and abs(cx - center) < 90:
            close(cur, last_y)
            cur = None
            day_marks.append(r['t'])
            last_y = r['y']
            continue
        if cur is None:
            continue
        if not cur['lines'] and r['x'] < 78 and r['h'] <= 21:
            cur['sender'] = r['t']          # 气泡左上角的发送人昵称
        else:
            if cur['lines'] and last_y is not None and r['y'] - last_y > 28:
                cur['lines'].append('')      # 段内空行
            cur['lines'].append(r['t'])
        last_y = r['y']
    close(cur, last_y)

    for b in blocks:
        b['text'] = '\n'.join(b['lines']).strip()
    return [b for b in blocks if b['text']], day_marks


def msg_key(block):
    """同一条消息在不同屏里可能长短不一，用「时间 + 去标点后的开头」做身份"""
    text = re.sub(r'[“"”]?[^，。\n]{0,40}?[“"”]?撤回了一条消息', '', block['text'])
    text = re.sub(r'[“"”\s，。、,.：:]', '', text)
    return block['time'] + '|' + text[:12]


# 滚动时屏边常切出残片：只剩半行、或只剩「XX撤回了一条消息」，
# 这类不算一条完整消息，直接丢。
def is_fragment(block):
    text = block['text'].strip()
    if len(text) < 6:
        return True
    if re.fullmatch(r'[“"”]?[^，。\n]{0,40}?[“"”]?撤回了一条消息', text):
        return True
    return False


def read_title(user32, gdi32, hwnd, rect):
    """读窗口标题区（微信 4.x 群聊会显示「群备注 + 原群名」两行）"""
    full = grab_window(user32, gdi32, hwnd, rect[2] - rect[0], rect[3] - rect[1])
    head = full.crop((LEFT_PANEL_W, 4, full.width, CHAT_TOP - 1))
    rows = ocr_lines(head, 2.0)
    return ' '.join(r['t'] for r in rows if r['h'] > 12)


def norm_group(name):
    return name.replace('（', '(').replace('）', ')').replace(' ', '').replace('\u3000', '')


# ---------------------------------------------------------------- 主流程

def main():
    if sys.platform != 'win32':
        fail('unsupported_platform', '该功能仅支持 Windows 桌面端')

    parser = argparse.ArgumentParser()
    parser.add_argument('--group', default='黔江菌厂早会群(生产招聘)')
    parser.add_argument('--count', type=int, default=10)
    parser.add_argument('--today-only', type=int, default=1, help='1=只取当天消息')
    args = parser.parse_args()

    try:
        import uiautomation  # noqa: F401
        from PIL import Image  # noqa: F401
    except ImportError as e:
        fail('missing_dependency', f'{e}；请先安装 uiautomation 与 pillow')

    try:
        with urllib.request.urlopen(OCR_URL + '/health', timeout=5) as resp:
            if json.loads(resp.read().decode()).get('status') != 'ok':
                fail('ocr_unavailable', '本机 OCR 服务状态异常')
    except Exception as e:
        fail('ocr_unavailable', f'连不上本机 OCR 服务 {OCR_URL}：{e}')

    user32, gdi32 = _setup_win32()
    hwnd = find_wechat_window(user32)
    if not hwnd:
        fail('no_wechat_window', '没有找到微信主窗口，请先登录微信并保持窗口可见')

    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, 4)  # SW_SHOWNOACTIVATE：恢复但不抢焦点
        time.sleep(1.2)

    rect = window_rect(user32, hwnd)
    w, h = rect[2] - rect[0], rect[3] - rect[1]
    if w <= 0 or h <= 0:
        fail('window_hidden', '微信窗口处于最小化状态，无法读取画面')

    title = read_title(user32, gdi32, hwnd, rect)
    if norm_group(args.group) not in norm_group(title):
        out({
            'ok': False,
            'error': 'group_mismatch',
            'detail': f'当前打开的会话不是目标群。检测到标题：{title}',
            'title': title,
        }, 2)

    # 1) 先滚到底部（确保从最新消息开始）
    stable = 0
    last_sig = None
    for _ in range(40):
        wheel(user32, hwnd, rect, up=False, ticks=3)
        time.sleep(0.5)
        img = grab_window(user32, gdi32, hwnd, w, h)
        sig = img.crop((LEFT_PANEL_W, CHAT_TOP, w, int(h * CHAT_BOTTOM_RATIO))).resize((48, 72)).tobytes()
        if sig == last_sig:
            stable += 1
            if stable >= 2:
                break
        else:
            stable = 0
        last_sig = sig
    time.sleep(POLL_SEC)

    # 2) 逐屏向上翻，收集当天消息
    ordered, index = [], {}
    hit_day_mark = False
    idle = 0
    for _ in range(MAX_ROUNDS):
        img = grab_window(user32, gdi32, hwnd, w, h)
        blocks, day_marks = parse_screen(img)
        if day_marks:
            hit_day_mark = True
        gained = 0
        for b in reversed(blocks):      # 屏内 y 越大越新
            if not b['complete'] or is_fragment(b):
                continue
            key = msg_key(b)
            if key in index:
                old = index[key]
                if len(b['text']) > len(old['text']):
                    old['text'] = b['text']
                if len(b['sender']) > len(old['sender']):
                    old['sender'] = b['sender']
                continue
            index[key] = b
            ordered.append(b)
            gained += 1
        if len(ordered) >= args.count:
            break
        if args.today_only and hit_day_mark:
            break
        if gained == 0:
            idle += 1
            if idle >= 16:      # 连续多屏没有新消息，认为已经翻到顶
                break
        else:
            idle = 0
        wheel(user32, hwnd, rect, up=True, ticks=2)
        time.sleep(POLL_SEC)

    # 3) 读回底部，不改变用户原来看到的画面
    wheel(user32, hwnd, rect, up=False, ticks=40)
    time.sleep(0.4)

    picked = ordered[:args.count]
    out({
        'ok': True,
        'group': args.group,
        'title': title,
        'count': len(picked),
        'messages': [
            {'time': m['time'], 'sender': m['sender'], 'text': m['text']}
            for m in picked
        ],
    })


if __name__ == '__main__':
    try:
        main()
    except SystemExit:
        raise
    except Exception as exc:  # 兜底：任何异常都返回结构化 JSON，避免前端拿到空输出
        fail('unexpected', str(exc))
