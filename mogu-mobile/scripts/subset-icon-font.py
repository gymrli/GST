#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Ionicons 字体瘦身：只保留业务代码里实际用到的图标字形。

背景
----
`@expo/vector-icons` 的 Ionicons.ttf 包含 1357 个图标，原始体积 389 KB。
Expo web 端由 expo-font 通过 document.fonts.load() 加载，硬编码 12 秒超时
（node_modules/expo-font/build/ExpoFontLoader.web.js: FONT_LOAD_TIMEOUT_MS）。
手机走 Tailscale Funnel 时实测带宽约 20 KB/s，完整字体要下 19 秒，
必然触发 “Fetching the font family "ionicons" timed out after 12000ms”。

做法
----
扫描 apps/app 下所有 <Ionicons name="xxx" /> 的图标名 -> 查 glyphmap 得到码位
-> pyftsubset 只保留这些字形 -> 覆盖 dist 里同名的 .ttf（保持 TTF 格式，
不引入 woff2，避免 @font-face 的 format 推断问题）。

用法
----
    python scripts/subset-icon-font.py            # 处理 apps/app/dist
    python scripts/subset-icon-font.py --dry-run  # 只看会用哪些图标、不落盘

每次 expo export 之后跑一遍。新增图标后重跑即可自动纳入。
"""

import argparse
import glob
import json
import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "apps", "app")
DIST = os.path.join(APP, "dist")

GLYPHMAP = os.path.join(
    APP,
    "node_modules",
    "@expo",
    "vector-icons",
    "build",
    "vendor",
    "react-native-vector-icons",
    "glyphmaps",
    "Ionicons.json",
)

# <Ionicons ... name="speedometer-outline" ... />
IONICON_RE = re.compile(r"<Ionicons\b[^>]*?\bname=\"([A-Za-z0-9-]+)\"", re.S)

SOURCE_DIRS = [os.path.join(APP, "app"), os.path.join(APP, "src")]


def collect_icon_names():
    names = set()
    for base in SOURCE_DIRS:
        for dirpath, _dirnames, filenames in os.walk(base):
            for fn in filenames:
                if not fn.endswith((".tsx", ".ts", ".jsx", ".js")):
                    continue
                path = os.path.join(dirpath, fn)
                try:
                    with open(path, encoding="utf-8") as f:
                        text = f.read()
                except OSError:
                    continue
                names.update(IONICON_RE.findall(text))
    return names


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--extra", default="", help="额外保留的图标名，逗号分隔")
    args = ap.parse_args()

    if not os.path.isfile(GLYPHMAP):
        sys.exit(f"找不到 glyphmap：{GLYPHMAP}\n请先在 apps/app 下执行 npm install")

    with open(GLYPHMAP, encoding="utf-8") as f:
        glyphmap = json.load(f)

    names = collect_icon_names()
    if args.extra:
        names.update(n.strip() for n in args.extra.split(",") if n.strip())

    known, unknown = [], []
    for n in sorted(names):
        (known if n in glyphmap else unknown).append(n)

    if unknown:
        print(f"[warn] 这些名字不在 Ionicons 表里，已跳过：{', '.join(unknown)}")
    if not known:
        sys.exit("[error] 一个图标都没扫到，检查 SOURCE_DIRS 路径")

    codepoints = sorted({glyphmap[n] for n in known})
    unicode_arg = ",".join(f"U+{cp:04X}" for cp in codepoints)

    print(f"[info] 保留 {len(known)} 个图标 -> {len(codepoints)} 个码位")
    print(f"       {', '.join(known)}")

    fonts = glob.glob(os.path.join(DIST, "**", "Ionicons*.ttf"), recursive=True)
    if not fonts:
        sys.exit(f"[error] dist 里没找到 Ionicons*.ttf，先跑 expo export：{DIST}")

    for font in fonts:
        before = os.path.getsize(font)
        print(f"\n[font] {os.path.relpath(font, ROOT)}  {before:,} 字节")
        if args.dry_run:
            continue

        tmp = font + ".subset.tmp"
        cmd = [
            sys.executable,
            "-m",
            "fontTools.subset",
            font,
            f"--unicodes={unicode_arg}",
            "--layout-features=",
            "--no-hinting",
            "--desubroutinize",
            f"--output-file={tmp}",
        ]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode != 0:
            if os.path.exists(tmp):
                os.remove(tmp)
            print(res.stdout)
            print(res.stderr)
            sys.exit(f"[error] 子集化失败：{font}")

        after = os.path.getsize(tmp)
        # 本机环境禁止覆盖已存在的 .ttf（Permission denied），但允许重命名。
        # 先把原文件改名留档，再把子集字体改名到位。
        backup = font + ".orig"
        if os.path.exists(backup):
            os.remove(backup)
        os.rename(font, backup)
        os.rename(tmp, font)
        print(f"[ok]   {after:,} 字节（-{100 - after * 100 / before:.1f}%）")
        print(f"[note] 原字体重命名为 {os.path.basename(backup)}，部署前请确认不要一起上传")

    if not args.dry_run:
        print("\n完成。记得部署 dist 后清理浏览器/客户端缓存。")


if __name__ == "__main__":
    main()
