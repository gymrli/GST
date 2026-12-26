# -*- coding: utf-8 -*-
"""
Excel 工具箱 —— 在线安装程序（单文件 exe，目标电脑无需 Python / 无需浏览器发布页）

它做的事（全程自动）：
  1. 校验公网加载项地址可读（ribbon.xml 必须以 <customUI 开头）
  2. 拉起 WPS 的本地安装服务（58890，走 ksoWPSCloudSvr 协议）
  3. 调 POST /deployaddons/runParams，让「WPS 客户端自己」以**在线模式**登记加载项
        url    = https://cqjxsc.tailf71302.ts.net/excel-toolbox/1.0.3/
        online = "true"   （在线模式：WPS 下次启动时自己去该地址取资源并加载）
  4. 用 WPS 的 /redirect/runParams 代理接口做自校验，确认它真能读到该地址

与「离线安装器」的区别：
  · 离线版便携安装器内嵌 ExcelToolbox.7z，用 file:// 注册，完全离线、约 8MB；
  · 本在线版**不内嵌任何资源**（体积仅几百 KB），加载项从公网地址实时拉取，
    服务器更新加载项后，客户端重启 WPS 即取到新版本（配合版本号递增）。

为什么不让 WPS 直接读浏览器发布页：
  发布页需要用户手动点【允许】【安装】；本 exe 把这几步自动化，双击即可。

用法：
  双击运行                                 -> 交互菜单
  ExcelToolboxOnline.exe --install         -> 静默安装
  ExcelToolboxOnline.exe --uninstall       -> 卸载
  ExcelToolboxOnline.exe --probe           -> 只检测环境，不改动
  ExcelToolboxOnline.exe --url <地址>      -> 指定自定义在线地址
"""
import argparse
import base64
import http.client
import json
import os
import socket
import ssl
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

APP_ID = "ExcelToolbox"
ADDON_TYPE = "et"
VERSION = "1.0.3"
RELAY_HOST = "127.0.0.1"
RELAY_PORT = 58890

# 公网在线加载项地址（Tailscale Funnel 443 -> 本机 nginx:80）
# 可用 --url 覆盖；tailnet 备选： https://cqjxsc.tailf71302.ts.net:8001/excel-toolbox/1.0.3/
ADDON_URL = "https://cqjxsc.tailf71302.ts.net/excel-toolbox/%s/" % VERSION

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


# --------------------------------------------------------------------------- #
# 输出
# --------------------------------------------------------------------------- #
def LOG(msg="", tag=""):
    prefix = {"ok": "[OK] ", "warn": "[!]  ", "err": "[ERR] ", "step": "·    "}.get(tag, "     ")
    try:
        print(prefix + msg, flush=True)
    except Exception:
        try:
            print((prefix + msg).encode("ascii", "replace").decode("ascii"), flush=True)
        except Exception:
            pass


def banner():
    print()
    print("=" * 64)
    print("            Excel 工具箱  ·  在线安装程序  v%s" % VERSION)
    print("  一键合并表格 / 工资条 / 多表导航目录 / 隔行插入空行")
    print("=" * 64)
    print()


# --------------------------------------------------------------------------- #
# WPS 本地服务（58890）
# --------------------------------------------------------------------------- #
def _post(path, body, ctype="text/plain;charset=UTF-8", timeout=180):
    try:
        c = http.client.HTTPConnection(RELAY_HOST, RELAY_PORT, timeout=timeout)
        c.request("POST", path, body=body, headers={"Content-Type": ctype})
        r = c.getresponse()
        return r.status, r.read().decode("utf-8", "replace")
    except Exception as e:
        return None, "%s: %s" % (type(e).__name__, e)


def _redirect_get(url, timeout=20):
    """/redirect/runParams 返回非标准状态行（'HTTP/1.1 0'），标准客户端会拒绝解析 → 裸 socket 读"""
    body = base64.b64encode(json.dumps(
        {"method": "get", "url": url, "data": ""}, ensure_ascii=False).encode()).decode()
    try:
        s = socket.create_connection((RELAY_HOST, RELAY_PORT), timeout=timeout)
        req = ("POST /redirect/runParams HTTP/1.1\r\n"
               "Host: 127.0.0.1:%d\r\n"
               "Content-Type: text/plain;charset=UTF-8\r\n"
               "Content-Length: %d\r\nConnection: close\r\n\r\n" % (RELAY_PORT, len(body)))
        s.sendall(req.encode() + body.encode())
        data = b""
        while True:
            try:
                chunk = s.recv(65536)
            except Exception:
                break
            if not chunk:
                break
            data += chunk
        s.close()
        sep = data.find(b"\r\n\r\n")
        return data[sep + 4:] if sep >= 0 else data
    except Exception as e:
        return b"__ERR__%s: %s" % (type(e).__name__, str(e).encode())


def relay_version():
    st, txt = _post("/version", "{}", "application/json", timeout=4)
    return (st, txt) if st == 200 else (None, txt)


def launch_relay():
    try:
        os.startfile("ksoWPSCloudSvr://start=RelayHttpServer")
        return True
    except Exception as e:
        LOG("触发协议失败：%s" % e, "warn")
        return False


def ensure_relay(seconds=90):
    st, txt = relay_version()
    if st == 200:
        LOG("WPS 本地服务已就绪（版本 %s）" % (txt or "").strip()[:20], "ok")
        return True

    LOG("WPS 本地服务未启动，正在拉起（首次可能弹安全提示，请点【允许】）", "step")
    if not launch_relay():
        return False

    t0 = time.time()
    while time.time() - t0 < seconds:
        st, txt = relay_version()
        if st == 200:
            LOG("WPS 本地服务已就绪（版本 %s）" % (txt or "").strip()[:20], "ok")
            return True
        time.sleep(2)
        sys.stdout.write(".")
        sys.stdout.flush()
    print()
    LOG("等待 WPS 本地服务超时", "err")
    LOG("请确认：① 已安装 WPS；② 先打开一次 WPS 再重试；③ 弹窗中点了【允许】", "warn")
    return False


# --------------------------------------------------------------------------- #
# 在线地址可用性
# --------------------------------------------------------------------------- #
def _http_read(url, timeout=10):
    """直连读取在线地址（自动信任尾数证书不自签场景）"""
    ctx = None
    if url.lower().startswith("https"):
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    req = urllib.request.Request(url, headers={"User-Agent": "ExcelToolboxOnline/installer"})
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as r:
        return r.status, r.read().decode("utf-8", "replace")


def check_online_url(base_url=None):
    """确认在线地址上的 ribbon.xml 可读且合法（必须以 <customUI 开头）"""
    base = (base_url or ADDON_URL).rstrip("/")
    url = base + "/ribbon.xml"
    try:
        st, body = _http_read(url)
        ok = st == 200 and body.lstrip().startswith("<customUI")
        LOG("在线地址校验：%s %s %s" % (st, url, "OK" if ok else "内容异常"),
            "ok" if ok else "err")
        return ok
    except Exception as e:
        LOG("在线地址校验失败：%s: %s" % (type(e).__name__, e), "err")
        LOG("  （地址：%s）" % url)
        return False


# --------------------------------------------------------------------------- #
# 安装 / 卸载
# --------------------------------------------------------------------------- #
def _deploy(cmd, url):
    payload = {
        "cmd": cmd,                 # enable / disable
        "name": APP_ID,
        "url": url,
        "addonType": ADDON_TYPE,
        "online": "true",           # 在线模式
        "version": VERSION,
        "customDomain": "",
    }
    body = base64.b64encode(json.dumps(payload, ensure_ascii=False).encode("utf-8")).decode()
    return _post("/deployaddons/runParams", body)


def _registered():
    try:
        body = base64.b64encode(b"{}").decode("ascii")
        st, txt = _post("/publishlist", body, timeout=10)
        if st != 200:
            return None
        data = json.loads(txt)
        if not isinstance(data, list):
            return None
        for it in data:
            if isinstance(it, dict) and it.get("name") == APP_ID:
                return it
        return False
    except Exception:
        return None


def _verify_via_wps(url):
    """让 WPS 自己去读该地址，确认它能取到合法 ribbon.xml"""
    raw = _redirect_get(url.rstrip("/") + "/ribbon.xml")
    if raw.startswith(b"__ERR__"):
        return False, raw.decode("utf-8", "replace")
    head = raw.lstrip()
    if head[:9].lower().startswith(b"<customui"):
        return True, "WPS 已成功读取在线 ribbon.xml"
    return False, "WPS 读回的头部异常：%r" % raw[:24]


def do_install():
    LOG("在线加载项地址：%s" % ADDON_URL, "step")

    if not check_online_url():
        LOG("在线地址不可用，请确认服务器已部署且网络可达。", "err")
        return 2

    if not ensure_relay():
        return 2

    LOG("正在让 WPS 登记加载项（在线模式）…", "step")
    st, txt = _deploy("enable", ADDON_URL)
    LOG("WPS 响应：%s %s" % (st, (txt or "").strip()[:80]))
    idem = (st == 406)
    if idem:
        LOG("（406 = 之前已在线安装过，幂等反馈，视为已生效）", "step")

    ok, detail = _verify_via_wps(ADDON_URL)
    LOG("自校验：%s" % detail, "ok" if ok else "warn")

    got = _registered()
    if got:
        LOG("WPS 已登记：%s" % json.dumps(got, ensure_ascii=False)[:150], "ok")
    elif st == 200 or idem:
        LOG("WPS 已接受安装指令", "ok")
    else:
        LOG("安装未确认成功，请把上面的 WPS 响应反馈给开发者", "warn")

    LOG("")
    if ok or got or st == 200 or idem:
        LOG("安装完成！", "ok")
    else:
        LOG("安装已下发，但自校验未通过（见上），请重启 WPS 后再看。", "warn")
    LOG("下一步：完全退出 WPS（含右下角托盘图标）后重新打开任意表格文件，")
    LOG("        菜单栏会出现「Excel工具箱」选项卡。")
    LOG("提示：若 WPS 弹「是否信任/允许」，点【允许】即可。")
    LOG("      加载项资源在 WPS 下次启动时自动从 %s 拉取。" % ADDON_URL)
    return 0


def do_uninstall():
    st, _ = relay_version()
    if st != 200 and not ensure_relay():
        return 2
    LOG("正在卸载加载项…", "step")
    st, txt = _deploy("disable", "")
    LOG("WPS 响应：%s %s" % (st, (txt or "").strip()[:80]))
    time.sleep(2)
    got = _registered()
    if got is False:
        LOG("已卸载。重新打开 WPS 后「Excel工具箱」将不再显示。", "ok")
    else:
        LOG("卸载指令已下发，请重启 WPS 确认。", "ok")
    return 0


def do_probe():
    LOG("在线地址    ：%s" % ADDON_URL)
    url_ok = check_online_url()
    st, txt = relay_version()
    LOG("WPS 本地服务：%s" % ("就绪（%s）" % (txt or "").strip()[:20] if st == 200 else "未启动"),
        "ok" if st == 200 else "warn")
    if st == 200:
        got = _registered()
        if got is False:
            LOG("当前登记状态：未安装")
        elif got:
            LOG("当前登记状态：已安装（%s）" % json.dumps(got, ensure_ascii=False)[:150])
        else:
            LOG("当前登记状态：查询失败")
        if url_ok:
            ok, detail = _verify_via_wps(ADDON_URL)
            LOG("WPS 可读性  ：%s" % detail, "ok" if ok else "warn")
    return 0


# --------------------------------------------------------------------------- #
# 交互
# --------------------------------------------------------------------------- #
def interactive():
    banner()
    while True:
        print("  [1] 安装 Excel 工具箱（在线）")
        print("  [2] 卸载 Excel 工具箱")
        print("  [3] 检测环境")
        print("  [0] 退出")
        print()
        try:
            c = input("请输入序号后回车: ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return 0
        print()
        if c == "1":
            return do_install()
        if c == "2":
            return do_uninstall()
        if c == "3":
            do_probe()
            print()
        elif c == "0":
            return 0
        else:
            LOG("无效输入", "warn")
            print()


def main():
    global ADDON_URL
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("--install", action="store_true")
    ap.add_argument("--uninstall", action="store_true")
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--silent", action="store_true")
    ap.add_argument("--url", default="")
    ap.add_argument("-h", "--help", action="store_true")
    args, _ = ap.parse_known_args()

    if args.url:
        ADDON_URL = args.url.rstrip("/") + "/"

    if args.help:
        banner()
        print("  --install     静默安装（在线模式）")
        print("  --uninstall   卸载")
        print("  --probe       只检测环境")
        print("  --url <地址>  指定在线地址（默认 %s）" % ADDON_URL)
        print("  不加参数      交互菜单")
        return 0
    if args.probe:
        banner()
        return do_probe()
    if args.uninstall:
        banner()
        return do_uninstall()
    if args.install or args.silent:
        banner()
        return do_install()
    return interactive()


if __name__ == "__main__":
    raise SystemExit(main())
