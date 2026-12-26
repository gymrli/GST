# -*- coding: utf-8 -*-
"""
make_icons.py —— 生成 WPS ribbon 用的 32x32 图标（PNG），并输出 js/icons.js（base64 内联）

不依赖任何第三方库：自己用 zlib 写 PNG。
用法： python installer/make_icons.py
"""
import base64
import json
import os
import struct
import zlib

W = H = 32
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'addon')


# --------------------------------------------------------------------------- #
# 画布
# --------------------------------------------------------------------------- #
class Canvas(object):
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.px = bytearray(w * h * 4)  # RGBA

    def set(self, x, y, color):
        if 0 <= x < self.w and 0 <= y < self.h:
            i = (y * self.w + x) * 4
            self.px[i:i + 4] = bytes(color)

    def rect(self, x0, y0, x1, y1, color):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.set(x, y, color)

    def round_rect(self, x0, y0, x1, y1, r, color):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                dx = 0
                if x < x0 + r:
                    dx = (x0 + r) - x
                elif x > x1 - r:
                    dx = x - (x1 - r)
                dy = 0
                if y < y0 + r:
                    dy = (y0 + r) - y
                elif y > y1 - r:
                    dy = y - (y1 - r)
                if dx * dx + dy * dy <= r * r:
                    self.set(x, y, color)

    def disc(self, cx, cy, r, color):
        for y in range(cy - r, cy + r + 1):
            for x in range(cx - r, cx + r + 1):
                if (x - cx) ** 2 + (y - cy) ** 2 <= r * r:
                    self.set(x, y, color)

    def hline(self, y, x0, x1, t, color):
        self.rect(x0, y, x1, y + t - 1, color)

    def vline(self, x, y0, y1, t, color):
        self.rect(x, y0, x + t - 1, y1, color)

    def triangle_down(self, cx, cy, half_w, hgt, color):
        for i in range(hgt):
            w = half_w * (hgt - i) // hgt
            self.rect(cx - w, cy + i, cx + w, cy + i, color)

    def triangle_right(self, cx, cy, half_h, wid, color):
        for i in range(wid):
            h = half_h * (wid - i) // wid
            self.vline(cx + i, cy - h, cy + h, 1, color)

    def png(self):
        raw = bytearray()
        for y in range(self.h):
            raw.append(0)
            raw += self.px[y * self.w * 4:(y + 1) * self.w * 4]

        def chunk(tag, data):
            c = struct.pack('>I', len(data)) + tag + data
            return c + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)

        ihdr = struct.pack('>IIBBBBB', self.w, self.h, 8, 6, 0, 0, 0)
        return (b'\x89PNG\r\n\x1a\n'
                + chunk(b'IHDR', ihdr)
                + chunk(b'IDAT', zlib.compress(bytes(raw), 9))
                + chunk(b'IEND', b''))


W_ = (255, 255, 255, 255)
CLEAR = (0, 0, 0, 0)


def hexc(s, a=255):
    s = s.lstrip('#')
    return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)


# --------------------------------------------------------------------------- #
# 六个图标
# --------------------------------------------------------------------------- #
def icon_console(bg):
    c = Canvas(W, H)
    c.round_rect(1, 1, 30, 30, 7, hexc(bg))
    # 面板：白色圆角框
    c.round_rect(7, 7, 24, 24, 3, W_)
    # 顶部标题条
    c.rect(7, 7, 24, 11, (255, 255, 255, 255))
    # 内部三行控件（用底色画在白色面板上）
    col = hexc(bg)
    c.rect(10, 14, 21, 15, col)
    c.rect(10, 18, 17, 19, col)
    c.rect(10, 22, 21, 23, col)
    return c


def icon_merge(bg):
    c = Canvas(W, H)
    c.round_rect(1, 1, 30, 30, 7, hexc(bg))
    # 上方两块并排
    c.round_rect(6, 7, 15, 12, 2, W_)
    c.round_rect(17, 7, 26, 12, 2, W_)
    # 中间箭头
    c.triangle_down(16, 14, 5, 5, W_)
    c.rect(15, 14, 16, 16, W_)
    # 下方合并成一条
    c.round_rect(6, 21, 26, 26, 2, W_)
    return c


def icon_salary(bg):
    c = Canvas(W, H)
    c.round_rect(1, 1, 30, 30, 7, hexc(bg))
    # 表头
    c.rect(6, 6, 26, 9, W_)
    # 数据
    c.rect(6, 11, 26, 13, W_)
    # 表头
    c.rect(6, 15, 26, 18, W_)
    # 数据
    c.rect(6, 20, 26, 22, W_)
    # 表头
    c.rect(6, 24, 26, 27, W_)
    return c


def icon_nav(bg):
    c = Canvas(W, H)
    c.round_rect(1, 1, 30, 30, 7, hexc(bg))
    for i, y in enumerate((7, 14, 21)):
        c.disc(8, y + 2, 2, W_)          # 圆点
        c.round_rect(12, y, 23, y + 4, 1, W_)  # 条目
    c.triangle_right(24, 26, 4, 5, W_)
    return c


def icon_blankrows(bg):
    c = Canvas(W, H)
    c.round_rect(1, 1, 30, 30, 7, hexc(bg))
    # 实线行 / 虚线空行 交替
    c.rect(6, 6, 26, 9, W_)
    for x in range(6, 27, 4):
        c.rect(x, 13, x + 2, 15, W_)
    c.rect(6, 19, 26, 22, W_)
    for x in range(6, 27, 4):
        c.rect(x, 25, x + 2, 27, W_)
    return c


def icon_about(bg):
    c = Canvas(W, H)
    c.round_rect(1, 1, 30, 30, 7, hexc(bg))
    c.disc(16, 16, 10, W_)
    col = hexc(bg)
    c.disc(16, 16, 8, hexc(bg))
    # 白色 "i"
    c.disc(16, 11, 2, W_)
    c.rect(14, 15, 17, 23, W_)
    return c


ICONS = {
    'console':   ('#2B7DE9', icon_console),
    'merge':     ('#17A2A2', icon_merge),
    'salary':    ('#E8833A', icon_salary),
    'nav':       ('#6E56CF', icon_nav),
    'blankrows': ('#3AA76D', icon_blankrows),
    'about':     ('#64748B', icon_about),
}


def main():
    icons_dir = os.path.join(OUT_DIR, 'icons')
    js_dir = os.path.join(OUT_DIR, 'js')
    for d in (icons_dir, js_dir):
        if not os.path.isdir(d):
            os.makedirs(d)

    b64 = {}
    for name, (bg, fn) in ICONS.items():
        canvas = fn(bg)
        data = canvas.png()
        with open(os.path.join(icons_dir, name + '.png'), 'wb') as f:
            f.write(data)
        b64[name] = base64.b64encode(data).decode('ascii')
        print('  %-10s %5d bytes -> %s.png' % (name, len(data), name))

    lines = [
        '/*',
        ' * icons.js —— ribbon 按钮图标（由 installer/make_icons.py 生成，请勿手工修改）',
        ' * WPS 的 getImage 回调需要返回 base64 字符串。',
        ' */',
        'var ETBOX = (typeof ETBOX !== \'undefined\' && ETBOX) ? ETBOX : {};',
        '',
        'ETBOX.ICONS = {',
    ]
    for name in ICONS:
        lines.append('  %s: \'%s\',' % (json.dumps(name), b64[name]))
    lines.append('};')
    lines.append('')
    lines.append('/** ribbon getImage 回调：按控件 id 返回对应图标 */')
    lines.append('ETBOX.getIconByControlId = function (controlId) {')
    lines.append('  var map = {')
    lines.append('    btnConsole: \'console\',')
    lines.append('    btnMergeSheets: \'merge\',')
    lines.append('    btnSalary: \'salary\',')
    lines.append('    btnNav: \'nav\',')
    lines.append('    btnBlankRows: \'blankrows\',')
    lines.append('    btnAbout: \'about\'')
    lines.append('  };')
    lines.append('  var key = map[controlId];')
    lines.append('  return key ? (ETBOX.ICONS[key] || \'\') : \'\';')
    lines.append('};')

    with open(os.path.join(js_dir, 'icons.js'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')
    print('  -> js/icons.js  (%d 个图标)' % len(ICONS))


if __name__ == '__main__':
    main()
