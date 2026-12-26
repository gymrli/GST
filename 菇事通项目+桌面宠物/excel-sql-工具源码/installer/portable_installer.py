# -*- coding: utf-8 -*-
"""
Excel 工具箱 —— 便携安装器（单文件 exe，目标电脑无需 Python、无需 nginx、无需联网）

它做的事（全程自动）：
  1. 取出内嵌的 ExcelToolbox.7z，释放到本机固定目录
        %LOCALAPPDATA%\\ExcelToolbox\\ExcelToolbox.7z
  2. 拉起 WPS 的本地安装服务（58890，走 ksoWPSCloudSvr 协议）
  3. 调 POST /deployaddons/runParams，让「WPS 客户端自己」登记加载项
        url = file:///C:/Users/xxx/AppData/Local/ExcelToolbox/ExcelToolbox.7z
        online = false   （离线模式：WPS 取到 .7z 后本地解压加载）
  4. 用 WPS 的 /redirect/runParams 代理接口做自校验，确认它真能读到该 .7z

为什么这样设计：
  · 不能直接把文件拷进 jsaddons —— WPS 个人版 >= 12.1.0.16910 已禁用该方式，
    会报「Main resource content verification failed」。
  · 不能用「临时 HTTP 服务」—— 实测 WPS **只在启动时**才去取 .7z，
    安装阶段不取；临时服务届时早已关闭。
  · 用 file:// 指向本地文件，则**任何时候 WPS 启动都能取到**，且不依赖网络。

用法：
  双击运行                                  -> 交互菜单
  ExcelToolboxSetup.exe --install           -> 静默安装
  ExcelToolboxSetup.exe --uninstall         -> 卸载
  ExcelToolboxSetup.exe --probe             -> 只检测环境，不改动
"""
import argparse
import base64
import http.client
import json
import os
import shutil
import socket
import sys
import time
from pathlib import Path

APP_ID = "ExcelToolbox"
ADDON_TYPE = "et"
VERSION = "1.0.3"
RELAY_HOST = "127.0.0.1"
RELAY_PORT = 58890
RELEASE_DIR = "ExcelToolbox"          # %LOCALAPPDATA%\ExcelToolbox\

# 中文 Windows 控制台默认 GBK；避免任何非 GBK 字符导致崩溃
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
    print("            Excel 工具箱  ·  安装程序  v%s" % VERSION)
    print("  一键合并表格 / 工资条 / 多表导航目录 / 隔行插入空行")
    print("=" * 64)
    print()


# --------------------------------------------------------------------------- #
# 资源定位
# --------------------------------------------------------------------------- #
def find_payload():
    """定位内嵌的 ExcelToolbox.7z（打包后 / 开发时两种情形）"""
    cands = []
    if getattr(sys, "frozen", False):
        base = getattr(sys, "_MEIPASS", None)
        if base:
            cands.append(Path(base) / "payload")
    here = Path(__file__).resolve().parent
    cands.append(here / "payload")                   # 与脚本同级的 payload/
    cands.append(here.parent / "build" / "offline")  # 开发时
    for c in cands:
        p = c / (APP_ID + ".7z")
        if p.is_file():
            return p
    return None


def release_target():
    """加载项 .7z 在本机的固定落点"""
    base = os.environ.get("LOCALAPPDATA")
    if not base:
        base = str(Path.home() / "AppData" / "Local")
    return Path(base) / RELEASE_DIR / (APP_ID + ".7z")


def to_file_url(p):
    return "file:///" + str(p).replace("\\", "/")


# --------------------------------------------------------------------------- #
# WPS 本地服务（58890）
# --------------------------------------------------------------------------- #
def _post(path, body, ctype="text/plain;charset=UTF-8", timeout=180):
    """标准请求（/version、/publishlist、/deployaddons 都返回正常 HTTP 状态）"""
    try:
        c = http.client.HTTPConnection(RELAY_HOST, RELAY_PORT, timeout=timeout)
        c.request("POST", path, body=body, headers={"Content-Type": ctype})
        r = c.getresponse()
        return r.status, r.read().decode("utf-8", "replace")
    except Exception as e:
        return None, "%s: %s" % (type(e).__name__, e)


def _redirect_get(url, timeout=20):
    """/redirect/runParams 返回的是非标准状态行（'HTTP/1.1 0'），
    标准客户端会拒绝解析，因此这里用裸 socket 读原始字节。"""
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
    """用自定义协议拉起 WPS 的本地服务（与官方发布页同一机制）"""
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
# 安装 / 卸载
# --------------------------------------------------------------------------- #
def _deploy(cmd, url):
    payload = {
        "cmd": cmd,                 # enable / disable
        "name": APP_ID,
        "url": url,
        "addonType": ADDON_TYPE,
        "online": "false",          # 离线模式：.7z 取到后本地加载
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


def _verify_readable(url):
    """让 WPS 自己去读这个 URL，确认它能取到合法 7z"""
    raw = _redirect_get(url)
    if raw.startswith(b"__ERR__"):
        return False, raw.decode("utf-8", "replace")
    if raw[:2] == b"7z":
        return True, "WPS 已成功读取，内容为合法 7z"
    return False, "WPS 读回的头部异常：%r" % raw[:16]


def do_install():
    p7z = find_payload()
    if not p7z:
        LOG("安装包内缺少加载项资源（%s.7z），无法安装" % APP_ID, "err")
        return 2
    LOG("加载项资源：%s（%d 字节）" % (p7z.name, p7z.stat().st_size), "step")

    dst = release_target()
    try:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p7z, dst)
    except Exception as e:
        LOG("释放加载项资源失败：%s" % e, "err")
        return 2
    LOG("已释放到：%s" % dst, "step")

    url = to_file_url(dst)
    LOG("注册地址：%s" % url, "step")

    if not ensure_relay():
        return 2

    LOG("正在让 WPS 登记加载项（离线模式）…", "step")
    st, txt = _deploy("enable", url)
    LOG("WPS 响应：%s %s" % (st, (txt or "").strip()[:80]))

    # 自校验：WPS 是否真能读到这个 file:// 
    ok, detail = _verify_readable(url)
    LOG("自校验：%s" % detail, "ok" if ok else "warn")

    got = _registered()
    if got:
        LOG("WPS 已登记：%s" % json.dumps(got, ensure_ascii=False)[:150], "ok")
    elif st == 200:
        LOG("WPS 已接受安装指令", "ok")
    else:
        LOG("安装未确认成功，请把上面的 WPS 响应反馈给开发者", "warn")

    LOG("")
    if ok:
        LOG("安装完成！", "ok")
    else:
        LOG("安装已下发，但自校验未通过（见上），请重启 WPS 后再看。", "warn")
    LOG("下一步：完全退出 WPS（含右下角托盘图标）后重新打开任意表格文件，")
    LOG("        菜单栏会出现「Excel工具箱」选项卡。")
    LOG("提示：加载项已随安装包放到本机 %s" % dst.parent)
    LOG("      若 WPS 弹「是否信任/允许」，点【允许】即可。")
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
    # 清理释放的本地资源
    dst = release_target()
    try:
        if dst.exists():
            dst.unlink()
            parent = dst.parent
            if parent.is_dir() and not any(parent.iterdir()):
                parent.rmdir()
            LOG("已清理本地资源：%s" % dst, "step")
    except Exception:
        pass
    return 0


def do_probe():
    p7z = find_payload()
    LOG("内嵌资源    ：%s" % (str(p7z) if p7z else "缺失"), "ok" if p7z else "err")
    dst = release_target()
    LOG("本机落点    ：%s%s" % (dst, "" if dst.exists() else "（尚未释放）"))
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
        if dst.exists():
            ok, detail = _verify_readable(to_file_url(dst))
            LOG("file:// 可读性：%s" % detail, "ok" if ok else "warn")
    return 0


# --------------------------------------------------------------------------- #
# 交互
# --------------------------------------------------------------------------- #
def interactive():
    banner()
    while True:
        print("  [1] 安装 Excel 工具箱")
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
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("--install", action="store_true")
    ap.add_argument("--uninstall", action="store_true")
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--silent", action="store_true")
    ap.add_argument("-h", "--help", action="store_true")
    args, _ = ap.parse_known_args()

    if args.help:
        banner()
        print("  --install     静默安装")
        print("  --uninstall   卸载")
        print("  --probe       只检测环境")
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
