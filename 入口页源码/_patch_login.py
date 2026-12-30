# -*- coding: utf-8 -*-
"""改造入口页：标题文案 + LOGO 图片 + 页脚版权"""
import base64, io, os, sys

from PIL import Image

SRC_ICON = r'E:/工作台源码/菇事通-品牌资源/icon/icon-512.png'
PAGE = r'E:/工作台源码/入口页源码/index.html'

# ---- 1. 生成 112x112 PNG 并转 base64 ----
im = Image.open(SRC_ICON).convert('RGBA')
im = im.resize((112, 112), Image.LANCZOS)
buf = io.BytesIO()
im.save(buf, 'PNG', optimize=True)
raw = buf.getvalue()
b64 = base64.b64encode(raw).decode('ascii')
print('logo png: %d bytes -> base64 %d chars' % (len(raw), len(b64)))

s = open(PAGE, encoding='utf-8').read()
orig_len = len(s)
changes = []

# ---- 2. <title> ----
old = '<title>壹朵蘑菇 办公系统 用户中心</title>'
new = '<title>壹朵蘑菇·菇事通·用户中心</title>'
if old in s:
    s = s.replace(old, new)
    changes.append('title')

# ---- 3. header 标题 ----
old = '<h1 data-page-node-id="gHPVTH4EiQtMPwYmtGvTjQ">壹朵蘑菇 办公系统 用户中心</h1>'
new = '<h1 data-page-node-id="gHPVTH4EiQtMPwYmtGvTjQ">壹朵蘑菇·菇事通·用户中心</h1>'
if old in s:
    s = s.replace(old, new)
    changes.append('h1')

# ---- 4. 「菇」方块 -> LOGO 图片 ----
old = '<div class="logo" data-page-node-id="J1e5kllkacVnOtE99w9WgL">菇</div>'
new = ('<img class="logo" data-page-node-id="J1e5kllkacVnOtE99w9WgL" '
       'src="data:image/png;base64,%s" alt="菇事通" width="56" height="56">' % b64)
if old in s:
    s = s.replace(old, new)
    changes.append('logo-img')

# ---- 5. .logo 样式：方块 -> 图片 ----
old_css = """        .logo {
            width: 56px; height: 56px;
            background: linear-gradient(135deg, #4f8cff, #6366f1);
            border-radius: 12px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 24px;
            font-weight: bold;
            margin-bottom: 12px;
        }"""
new_css = """        .logo {
            width: 56px; height: 56px;
            border-radius: 12px;
            margin-bottom: 12px;
            display: block;
            margin-left: auto;
            margin-right: auto;
            object-fit: contain;
            /* 深色底上给白底图标一点浮起感 */
            box-shadow: 0 4px 14px rgba(0, 0, 0, .35);
        }"""
if old_css in s:
    s = s.replace(old_css, new_css)
    changes.append('logo-css')
else:
    print('WARN: .logo CSS 未精确匹配')

# ---- 6. 页脚版权 ----
old = '<div class="card-footer" data-page-node-id="RvnDgFbDY0nfsy6hnEFGqW">©2026 玖鲜生物</div>'
new = '<div class="card-footer" data-page-node-id="RvnDgFbDY0nfsy6hnEFGqW">李远灿©2026</div>'
if old in s:
    s = s.replace(old, new)
    changes.append('footer')

open(PAGE, 'w', encoding='utf-8', newline='\n').write(s)
print('改动项: %s' % ', '.join(changes))
print('页面大小: %d -> %d bytes' % (orig_len, len(s)))

# ---- 7. 残留检查 ----
for kw in ['玖鲜', '办公系统 用户中心', '>菇<']:
    n = s.count(kw)
    print('残留 %-16s : %d' % (kw, n))
