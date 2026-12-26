# -*- coding: utf-8 -*-
"""
把 Excel 工具箱加载项部署到本机 HTTP 根目录，并生成 WPS 官方「发布页」。

背景（为什么不是简单拷进 jsaddons）：
  WPS 个人版 >= 12.1.0.16910 起禁用了「手工把文件放进 jsaddons」的加载方式，
  手工部署会触发「主资源内容校验失败」。官方要求加载项托管在 HTTP 上，
  用户通过 publish.html 让 WPS 客户端自己安装（走 WPS 本地服务 58890）。

用法：
  python deploy_http.py                      # 默认 host=http://127.0.0.1  根目录 D:/nginx/html
  python deploy_http.py --host http://127.0.0.1 --root D:/nginx/html --subdir excel-toolbox
"""
import argparse
import json
import shutil
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
ADDON = REPO / "addon"

# 与 installer_app.py 保持一致
APP_ID = "ExcelToolbox"
VERSION = "1.0.3"
ADDON_TYPE = "et"

PAYLOAD_FILES = [
    "index.html",
    "ribbon.xml",
    "console.html",
    "js/api.js",
    "js/core.js",
    "js/ribbon.js",
    "js/icons.js",
    "js/console.js",
    "icons/console.png",
    "icons/merge.png",
    "icons/salary.png",
    "icons/nav.png",
    "icons/blankrows.png",
    "icons/about.png",
]

# 官方发布页模板（来自 npm 包 wpsjs 的 src/lib/res/publish.html）
TEMPLATE = REPO / "build" / "wpsjs" / "package" / "src" / "lib" / "res" / "publish.html"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="http://127.0.0.1", help="WPS 访问加载项用的主机地址")
    ap.add_argument("--root", default="D:/nginx/html", help="HTTP 服务根目录")
    ap.add_argument("--subdir", default="excel-toolbox", help="根目录下的子目录名")
    ap.add_argument("--online", default="true", choices=["true", "false"],
                    help="在线(true, url 指向目录) / 离线(false, url 指向 .7z)")
    ap.add_argument("--zip-url", default="", help="离线模式下 .7z 的完整地址")
    args = ap.parse_args()

    root = Path(args.root)
    site = root / args.subdir
    ver_dir = site / VERSION

    missing = [f for f in PAYLOAD_FILES if not (ADDON / f).exists()]
    if missing:
        print("[ERR] 源文件缺失: %s" % ", ".join(missing))
        return 2

    # 1) 部署加载项（带版本号的目录，规避 nginx 的 js/css 30 天强缓存）
    #    只清本版本目录，保留旧版本 —— 其他电脑上仍注册着旧版本号，删了会 404
    shutil.rmtree(ver_dir, ignore_errors=True)
    ver_dir.mkdir(parents=True, exist_ok=True)
    n = 0
    for rel in PAYLOAD_FILES:
        dst = ver_dir / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(ADDON / rel, dst)
        n += 1
    print("[OK] 已部署 %d 个文件 -> %s" % (n, ver_dir))

    # 2) 生成发布页
    addon_url = args.host.rstrip("/") + "/" + args.subdir + "/" + VERSION + "/"
    entry = {
        "name": APP_ID,
        "addonType": ADDON_TYPE,
        "online": args.online,
        "multiUser": "false",
        "customDomain": "",
        "url": addon_url if args.online == "true" else args.zip_url,
    }
    if args.online == "false":
        entry["version"] = VERSION

    if not TEMPLATE.exists():
        print("[ERR] 找不到官方发布页模板: %s" % TEMPLATE)
        print("      先执行: npm pack wpsjs 并解包到 build/wpsjs/package/")
        return 2

    html = TEMPLATE.read_text(encoding="utf-8")
    html = html.replace("PUBLISH_REPLACE_STRING", json.dumps([entry], ensure_ascii=False))
    html = html.replace("SERVERID_REPLEASE_STRING", "undefined")
    pub = site / "publish.html"
    pub.write_text(html, encoding="utf-8")
    print("[OK] 已生成发布页 -> %s" % pub)

    print()
    print("=" * 62)
    print("下一步（按顺序做）：")
    print("  1. 关闭 WPS（含托盘图标）")
    print("  2. 用浏览器打开： %s/%s/publish.html" % (args.host.rstrip("/"), args.subdir))
    print("  3. 页面若提示允许打开 WPS，点【允许】（会拉起 WPS 的本地安装服务 58890）")
    print("  4. 在页面里点该加载项右侧的【安装】")
    print("  5. 重新打开表格文件，菜单栏应出现「Excel工具箱」")
    print()
    print("加载项地址（可先用浏览器验证）：")
    print("  %sribbon.xml   （应以 <customUI 开头）" % addon_url)
    print("=" * 62)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
