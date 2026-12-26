# -*- coding: utf-8 -*-
"""
把 addon 目录打成 WPS「离线加载项包」 ExcelToolbox.7z。

结构（与官方 wpsjs build.js 的离线模式一致）：

    ExcelToolbox.7z
      └── ExcelToolbox_1.0.3/
            index.html
            ribbon.xml
            console.html
            js/...
            icons/...

为什么用离线包而不是在线目录：
  在线模式（online=true）每次打开 WPS 都要从 HTTP 服务拉取主资源，
  要求那个 HTTP 服务常驻；离线模式（online=false）由 WPS 下载 .7z 后
  解压到本地缓存再加载，**装完就不再依赖任何常驻服务**，最适合分发。
"""
import sys
from pathlib import Path

try:
    import py7zr
except ImportError:
    print("[ERR] 需要 py7zr，请先执行: pip install py7zr")
    raise SystemExit(2)

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
ADDON = REPO / "addon"

APP_ID = "ExcelToolbox"
VERSION = "1.0.3"
ARC_ROOT = "%s_%s" % (APP_ID, VERSION)
OUT = REPO / "build" / "offline" / (APP_ID + ".7z")


def main():
    if not ADDON.is_dir():
        print("[ERR] 找不到 addon 目录: %s" % ADDON)
        return 2

    files = sorted(p for p in ADDON.rglob("*") if p.is_file())
    if not files:
        print("[ERR] addon 目录为空")
        return 2

    OUT.parent.mkdir(parents=True, exist_ok=True)
    if OUT.exists():
        OUT.unlink()

    with py7zr.SevenZipFile(OUT, "w") as z:
        for p in files:
            rel = p.relative_to(ADDON).as_posix()
            z.write(p, "%s/%s" % (ARC_ROOT, rel))

    size = OUT.stat().st_size
    with py7zr.SevenZipFile(OUT, "r") as z:
        names = z.getnames()
    tops = sorted({n.split("/")[0] for n in names})

    print("[OK] 已生成: %s" % OUT)
    print("     文件 %d 个，归档条目 %d 个，压缩后 %d 字节" % (len(files), len(names), size))
    print("     顶层目录: %s" % ", ".join(tops))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
