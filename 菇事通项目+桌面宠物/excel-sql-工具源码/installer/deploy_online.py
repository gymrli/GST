# -*- coding: utf-8 -*-
"""
Excel 工具箱 —— 一键「线上部署」（Tailscale 托管 + WPS 官方在线注册）

两种模式（都代理到本机 nginx :80，根目录 D:/nginx/html）：

  public  （默认，公网可访问）
      tailscale funnel --bg --https=443 http://127.0.0.1:80
      访问地址： https://cqjxsc.tailf71302.ts.net/excel-toolbox/1.0.3/
      —— 任何联网设备都能打开（Tailscale Funnel 公网口）。

  tailnet （仅 tailnet 内可达，备用）
      tailscale serve --bg --https=8001 http://127.0.0.1:80
      访问地址： https://cqjxsc.tailf71302.ts.net:8001/excel-toolbox/1.0.3/
      —— 只有登入同一 tailnet 的设备能打开。

为什么不用 8080：
  Windows 上 8080 被 http.sys（IIS Default Web Site）独占，非管理员无法释放，
  任何进程 bind 8080 均 WinError 10013。故走 nginx :80 + Tailscale 端口映射。

它做三件事（幂等，可反复执行）：
  1. 确保 Tailscale 映射（funnel 443 或 serve 8001）-> http://127.0.0.1:80
  2. 把 addon/ 部署到 nginx 根目录的带版本子目录（D:/nginx/html/excel-toolbox/<ver>/）
     并生成官方发布页 publish.html
  3. 通过 WPS 本地服务 58890 以「在线模式」注册加载项（jspluginonline）

用法：
  python deploy_online.py                    # 默认 public（公网 443）全流程
  python deploy_online.py --mode tailnet     # 走 tailnet :8001
  python deploy_online.py --no-expose        # 跳过 Tailscale 映射步骤
  python deploy_online.py --probe            # 只部署 + 生成发布页，不注册
"""
import argparse
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

TS = r"C:\Program Files\Tailscale\tailscale.exe"
DOMAIN = "cqjxsc.tailf71302.ts.net"           # = tailscale status 里的节点名
VERSION = "1.0.3"
LOCAL_BACKEND = "http://127.0.0.1:80"         # 本机 nginx
ROOT = "D:/nginx/html"
SUBDIR = "excel-toolbox"

MODES = {
    # mode    : (监听端口(无=443), 是否公网 Funnel)
    "public":  (None, True),
    "tailnet": (8001, False),
}

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


def build_urls(mode):
    """返回 (base_host, addon_url) 。base_host 给 deploy_http.py，addon_url 给 WPS 注册。"""
    port, _ = MODES[mode]
    if port:
        base = "https://%s:%d" % (DOMAIN, port)
    else:
        base = "https://%s" % DOMAIN
    return base, "%s/%s/%s/" % (base, SUBDIR, VERSION)


def run(argv, **kw):
    print("  $ " + " ".join(argv))
    return subprocess.run(argv, **kw)


def ensure_expose(mode):
    port, funnel = MODES[mode]
    if funnel:
        print("[1/3] Tailscale Funnel :443 (public) -> %s" % LOCAL_BACKEND)
        p = run([TS, "funnel", "--bg", "--https=443", LOCAL_BACKEND],
                capture_output=True, text=True)
    else:
        print("[1/3] Tailscale Serve :%d (tailnet) -> %s" % (port, LOCAL_BACKEND))
        p = run([TS, "serve", "--bg", "--https=%d" % port, LOCAL_BACKEND],
                capture_output=True, text=True)
    out = (p.stdout or "") + (p.stderr or "")
    print("      " + out.strip().replace("\n", "\n      "))
    run([TS, "serve", "status"], capture_output=False)
    return p.returncode == 0


def deploy_files(base_host):
    print("[2/3] 部署加载项到 %s/%s/%s/" % (ROOT, SUBDIR, VERSION))
    p = run([sys.executable, str(HERE / "deploy_http.py"),
             "--host", base_host, "--root", ROOT, "--subdir", SUBDIR],
            capture_output=True, text=True)
    print("      " + (p.stdout or "").strip().replace("\n", "\n      "))
    return p.returncode == 0


def register_online(addon_url):
    print("[3/3] 以在线模式注册到 WPS（走本地服务 58890）")
    p = run([sys.executable, str(HERE / "install_via_wps.py"), "--url", addon_url],
            capture_output=False)
    return p.returncode == 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=list(MODES.keys()), default="public",
                    help="public=公网443(默认)；tailnet=仅内网8001")
    ap.add_argument("--no-expose", action="store_true", help="跳过 Tailscale 映射步骤")
    ap.add_argument("--probe", action="store_true", help="只部署+生成发布页，不注册")
    args = ap.parse_args()

    base_host, addon_url = build_urls(args.mode)

    print("=" * 62)
    print(" Excel 工具箱 —— 线上部署（mode=%s）" % args.mode)
    print(" 线上地址： %s" % addon_url)
    print("=" * 62)

    ok = True
    if not args.no_expose:
        ok = ensure_expose(args.mode) and ok
    ok = deploy_files(base_host) and ok

    if args.probe:
        print("\n[probe] 跳过注册。线上地址： %s" % addon_url)
        return 0 if ok else 1

    ok = register_online(addon_url) and ok

    print()
    print("=" * 62)
    if ok:
        print("[OK] 线上部署完成。")
        print("     发布页： %s/%s/publish.html" % (base_host, SUBDIR))
        print("     加载项： %s" % addon_url)
        print()
        print("     下一步：完全退出 WPS（含托盘）后重开表格文件，")
        print("     菜单栏应出现「Excel工具箱」选项卡。")
    else:
        print("[!] 有步骤未成功，请查看上面的输出。")
    print("=" * 62)
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
