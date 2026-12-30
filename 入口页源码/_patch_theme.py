# -*- coding: utf-8 -*-
"""登录页改浅色主题：卡片背景用 logo 图，页面底图用同图虚化"""
import base64, io, os

from PIL import Image

SRC = r'C:\Users\一朵蘑菇\.workbuddy\clipboard-images\clipboard-2026-12-11T07-21-36-556Z-9243b792.png'
PAGE = r'E:/工作台源码/入口页源码/index.html'

# ---- 1. 压图 ----
im = Image.open(SRC).convert('RGB')
print('原图 %s  %d KB' % (im.size, os.path.getsize(SRC) // 1024))

raw = None
for q in (82, 76, 70):
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=q, optimize=True, progressive=True)
    raw = buf.getvalue()
    print('  q=%d -> %d KB' % (q, len(raw) // 1024))
    if len(raw) < 80 * 1024:
        break

b64 = base64.b64encode(raw).decode('ascii')
print('base64 %d KB' % (len(b64) // 1024))

s = open(PAGE, encoding='utf-8').read()
orig_len = len(s)
done = []

# ---- 2. :root 换浅色 ----
old = """        :root {
            --bg: #0f1117;
            --card: #1a1d28;
            --border: #2a2d3a;
            --text: #e0e0e0;
            --text-dim: #888;
            --accent: #4f8cff;
            --green: #22c55e;
            --orange: #f59e0b;
            --red: #ef4444;
            --radius: 12px;
        }"""
new = """        :root {
            /* 2026-12-11：改浅色主题；卡片与页面底图都用 logo 图（卡片叠白纱、页面做虚化） */
            --bg: #eef1f6;
            --card: rgba(255, 255, 255, .74);
            --border: rgba(15, 23, 42, .10);
            --text: #14202e;
            --text-dim: #5b6b7c;
            --accent: #3b7cf6;
            --green: #16a34a;
            --orange: #d97706;
            --red: #dc2626;
            --radius: 12px;
            --page-art: url("data:image/jpeg;base64,%s");
        }""" % b64
if old in s:
    s = s.replace(old, new); done.append(':root 浅色')
else:
    print('WARN :root 未匹配')

# ---- 3. body + 虚化底图 ----
old = """        body {
            font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
            background: var(--bg);
            color: var(--text);
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
        }"""
new = """        body {
            font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
            background: var(--bg);
            color: var(--text);
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            position: relative;
            isolation: isolate;
        }
        /* 页面底图：同一张 logo 图放大 + 高斯虚化，作为整体背景氛围 */
        body::before {
            content: '';
            position: fixed;
            inset: -60px;                 /* 外扩，避免模糊后边缘露出底色 */
            background: var(--page-art) center / cover no-repeat;
            filter: blur(28px) saturate(.92) brightness(1.04);
            transform: scale(1.06);
            z-index: -1;
            pointer-events: none;
        }"""
if old in s:
    s = s.replace(old, new); done.append('body 虚化底图')
else:
    print('WARN body 未匹配')

# ---- 4. 卡片背景 + 白纱 ----
old = """        .card {
            background: var(--card);
            border: 1px solid var(--border);
            border-radius: 16px;
            overflow: hidden;
        }"""
new = """        .card {
            position: relative;
            background: var(--page-art) center top / cover no-repeat;
            border: 1px solid rgba(255, 255, 255, .7);
            border-radius: 16px;
            overflow: hidden;
            box-shadow: 0 24px 60px rgba(15, 23, 42, .18), 0 2px 8px rgba(15, 23, 42, .06);
        }
        /* 卡片上的半透明白纱：保留图案氛围，同时保证标题/输入框清晰可读 */
        .card::before {
            content: '';
            position: absolute;
            inset: 0;
            background: linear-gradient(180deg,
                rgba(255, 255, 255, .58) 0%,
                rgba(255, 255, 255, .80) 34%,
                rgba(255, 255, 255, .93) 68%,
                rgba(255, 255, 255, .96) 100%);
            pointer-events: none;
            z-index: 0;
        }
        .card > * { position: relative; z-index: 1; }"""
if old in s:
    s = s.replace(old, new); done.append('卡片背景 + 白纱')
else:
    print('WARN .card 未匹配')

# ---- 5. logo 阴影适配浅底 ----
old = """            /* 深色底上给白底图标一点浮起感 */
            box-shadow: 0 4px 14px rgba(0, 0, 0, .35);"""
new = """            /* 浅底上改用柔和投影，避免白底图标与背景粘在一起 */
            box-shadow: 0 6px 18px rgba(15, 23, 42, .13);"""
if old in s:
    s = s.replace(old, new); done.append('logo 阴影')

open(PAGE, 'w', encoding='utf-8', newline='\n').write(s)
print('已改: %s' % ', '.join(done))
print('页面 %d -> %d bytes (%.0f KB)' % (orig_len, len(s), len(s) / 1024))
