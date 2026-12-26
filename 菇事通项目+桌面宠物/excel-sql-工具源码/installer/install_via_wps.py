# -*- coding: utf-8 -*-
"""
通过 WPS 官方接口安装「Excel 工具箱」加载项（走 HTTP 托管，不手工放 jsaddons）。

原理（与官方 wpsjs publish.html 完全一致）：
  WPS 客户端内置本地服务 JSPluginsLocalHttpServer，端点：
    POST http://127.0.0.1:58890/version                  -> 服务版本
    POST http://127.0.0.1:58890/publishlist              -> 已装加载项
    POST http://127.0.0.1:58890/deployaddons/runParams   -> 安装/卸载（body = base64(JSON)）
  该服务默认不监听，需要用自定义协议拉起：
    ksoWPSCloudSvr://start=RelayHttpServer

用法：
  python install_via_wps.py              # 探测 + 自动拉起 + 安装
  python install_via_wps.py --probe      # 只探测，不改动
  python install_via_wps.py --uninstall  # 卸载
"""
import argparse
import base64
import http.client
import json
import os
import sys
import time

HOST = "127.0.0.1"
PORT = 58890
APP_ID = "ExcelToolbox"
ADDON_TYPE = "et"
VERSION = "1.0.3"
# 线上托管地址（Tailscale Serve 把 :8001 映射到本机 nginx:80，root = D:/nginx/html）
# 用 --url 可覆盖，例如 --url http://100.119.187.110:8001/excel-toolbox/1.0.3/
ADDON_URL = "https://cqjxsc.tailf71302.ts.net:8001/excel-toolbox/%s/" % VERSION
# 校验加载项是否可读时使用的原始 HTTP 端点（默认与 ADDON_URL 一致）
CHECK_URL = ADDON_URL

# GBK 控制台安全
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


def _post(path, body, ctype="text/plain;charset=UTF-8", timeout=180):
    try:
        c = http.client.HTTPConnection(HOST, PORT, timeout=timeout)
        c.request("POST", path, body=body, headers={"Content-Type": ctype})
        r = c.getresponse()
        return r.status, r.read().decode("utf-8", "replace")
    except Exception as e:
        return None, "%s: %s" % (type(e).__name__, e)


def server_up():
    st, txt = _post("/version", "{}", "application/json", timeout=3)
    return st == 200, txt


def launch_relay():
    """触发 ksoWPSCloudSvr://start=RelayHttpServer 拉起本地服务"""
    print("· 本地服务未启动，正在触发协议 ksoWPSCloudSvr://start=RelayHttpServer")
    try:
        os.startfile("ksoWPSCloudSvr://start=RelayHttpServer")
        return True
    except Exception as e:
        print("  触发失败：%s" % e)
        print("  可手动在浏览器地址栏输入并回车： ksoWPSCloudSvr://start=RelayHttpServer")
        return False


def wait_up(seconds=60):
    t0 = time.time()
    while time.time() - t0 < seconds:
        ok, txt = server_up()
        if ok:
            print("· 本地服务已就绪：%s" % (txt or "(200)")[:60])
            return True
        time.sleep(2)
        sys.stdout.write(".")
        sys.stdout.flush()
    print()
    return False


def deploy(cmd):
    payload = {
        "cmd": cmd,                       # enable / disable / disableall
        "name": APP_ID,
        "url": ADDON_URL,
        "addonType": ADDON_TYPE,
        "online": "true",
        "version": VERSION,
        "customDomain": "",
    }
    raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    body = base64.b64encode(raw).decode("ascii")
    print("· 调用 /deployaddons/runParams  cmd=%s  url=%s" % (cmd, ADDON_URL))
    st, txt = _post("/deployaddons/runParams", body)
    print("  响应：%s  %s" % (st, txt[:200]))
    # 406 = WPS 对「重复 enable/disable」的幂等反馈（首次 200，再次 406）→ 视为成功
    if st == 406:
        print("  （406 = 之前已安装过同一加载项，幂等反馈，视为已生效）")
        return True
    return st == 200 and (txt.strip() in ("OK", ""))


def check_http():
    """确认加载项在托管地址上可达（在线模式要求 ribbon.xml 以 <customUI 开头）"""
    import ssl
    import urllib.parse
    import urllib.request
    u = urllib.parse.urlparse(CHECK_URL)
    path = u.path.rstrip("/") + "/ribbon.xml"
    scheme = u.scheme or "http"
    try:
        url = "%s://%s%s" % (scheme, u.netloc, path)
        ctx = None
        if scheme == "https":
            ctx = ssl.create_default_context()
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
        req = urllib.request.Request(url, headers={"User-Agent": "ExcelToolbox/installer"})
        with urllib.request.urlopen(req, timeout=8, context=ctx) as r:
            body = r.read().decode("utf-8", "replace")
            ok = r.status == 200 and body.lstrip().startswith("<customUI")
        print("· 加载项 HTTP 校验：%s %s %s" % (r.status, url, "OK" if ok else "内容异常"))
        return ok
    except Exception as e:
        print("· 加载项 HTTP 校验失败：%s: %s" % (type(e).__name__, e))
        print("  （地址：%s）" % url)
        return False


def main():
    global ADDON_URL, CHECK_URL
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="", help="加载项在线地址（默认用脚本内置的 8001 地址）")
    ap.add_argument("--probe", action="store_true", help="只探测，不改动")
    ap.add_argument("--uninstall", action="store_true")
    ap.add_argument("--no-launch", action="store_true", help="不自动触发协议拉起服务")
    args = ap.parse_args()

    if args.url:
        u = args.url.rstrip("/") + "/"
        ADDON_URL = u
        CHECK_URL = u

    print("=" * 62)
    print(" Excel 工具箱 —— WPS 官方接口安装")
    print("=" * 62)

    if not args.uninstall and not check_http():
        print("[ERR] 请先运行 deploy_http.py 把加载项部署到本机 HTTP")
        return 2

    ok, txt = server_up()
    if not ok:
        print("· 58890 未就绪（%s）" % txt[:80])
        if args.probe:
            print("[!] 探测结束：需要先拉起本地服务")
            return 1
        if args.no_launch or not launch_relay():
            print("[!] 请手动触发协议后再运行本脚本")
            return 1
        if not wait_up(60):
            print("[ERR] 等待 58890 超时。请确认 WPS 已安装并在弹窗中点「允许」。")
            return 1
    else:
        print("· 58890 已就绪：%s" % txt[:60])

    if args.probe:
        st, txt = _post("/publishlist", base64.b64encode(b"{}").decode(), timeout=6)
        print("· /publishlist -> %s %s" % (st, txt[:300]))
        return 0

    cmd = "disable" if args.uninstall else "enable"
    if not deploy(cmd):
        print("[ERR] %s 失败" % cmd)
        return 1

    print()
    if args.uninstall:
        print("[OK] 已卸载。重新打开 WPS 后「Excel工具箱」将不再显示。")
    else:
        print("[OK] 安装指令已被 WPS 接受。")
        print("     下一步：完全退出 WPS（含托盘）后重新打开表格文件，")
        print("     菜单栏应出现「Excel工具箱」选项卡。")
    print()
    print("     本地服务如需关闭，可在 WPS 设置里结束，或直接重启 WPS。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
