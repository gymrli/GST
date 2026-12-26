# -*- coding: utf-8 -*-
"""
installer_app.py —— Excel工具箱（WPS 加载项）安装器
------------------------------------------------------------------
把打包进 exe 的加载项文件部署到 WPS 的 jsaddons 目录，并写入
publish.xml 清单，使 WPS 表格菜单栏出现「Excel工具箱」选项卡。
（WPS 12.1.0.16910 起 jsplugins.xml 模式已被限制，本安装器不再写入；
  同时会清理 WPS 侧陈旧的加载项校验缓存。）

用法：
  ExcelToolboxSetup.exe                 # 交互式菜单
  ExcelToolboxSetup.exe --silent        # 静默安装（不询问）
  ExcelToolboxSetup.exe --uninstall     # 卸载
  ExcelToolboxSetup.exe --root <目录>   # 指定 jsaddons 根目录（测试 / 自定义）
  ExcelToolboxSetup.exe --log <文件>    # 同时把日志写到文件
"""
import argparse
import glob
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

# 中文 Windows 控制台通常是 GBK，遇到 emoji 等字符会直接抛异常导致安装器崩溃。
# 这里做两层保护：1) 把不可编码字符替换成 ?；2) 输出层再兜底。
try:
    for _s in (sys.stdout, sys.stderr):
        if hasattr(_s, "reconfigure"):
            _s.reconfigure(errors="replace")
except Exception:
    pass


def _safe_print(msg):
    try:
        print(msg, flush=True)
    except Exception:
        try:
            import sys as _s2
            enc = getattr(_s2.stdout, "encoding", None) or "gbk"
            _s2.stdout.write(msg.encode(enc, "replace").decode(enc) + "\n")
            _s2.stdout.flush()
        except Exception:
            pass

# --------------------------------------------------------------------------- #
# 常量
# --------------------------------------------------------------------------- #
APP_ID = "ExcelToolbox"
APP_TITLE = "Excel 工具箱"
VERSION = "1.0.1"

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

PLUGIN_ENTRY_TMPL = (
    '<jsplugin name="{name}" type="et" url="{folder}" version="{ver}" '
    'enable="{enable}" install="null" customDomain="" debug=""/>'
)


def load_enable_mode():
    """清单里 enable 属性的取值。enable_dev 是 wpsjs 官方离线部署样例的写法；
    个别 WPS 版本只认普通 enable，可通过菜单 [5] 一键切换。"""
    try:
        v = _mode_file().read_text(encoding="utf-8").strip()
        if v in ("enable_dev", "enable"):
            return v
    except Exception:
        pass
    return "enable_dev"


def _mode_file():
    d = Path(os.environ.get("LOCALAPPDATA", "")) / APP_ID
    try:
        d.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    return d / "enable_mode.txt"


def save_enable_mode(m):
    try:
        _mode_file().write_text(m, encoding="utf-8")
    except Exception:
        pass


def plugin_entry():
    return PLUGIN_ENTRY_TMPL.format(
        name=APP_ID, folder="%s_%s" % (APP_ID, VERSION), ver=VERSION,
        enable=load_enable_mode())


# --------------------------------------------------------------------------- #
# 日志
# --------------------------------------------------------------------------- #
class Log(object):
    def __init__(self, logfile=None, quiet=False):
        self.logfile = logfile
        self.quiet = quiet
        if logfile:
            d = os.path.dirname(os.path.abspath(logfile))
            if d and not os.path.isdir(d):
                os.makedirs(d, exist_ok=True)
            with open(logfile, "w", encoding="utf-8") as f:
                f.write("Excel工具箱安装日志  %s\n\n" % time.strftime("%Y-%m-%d %H:%M:%S"))

    def __call__(self, msg="", level=""):
        tag = {"ok": "[OK] ", "warn": "[警告] ", "err": "[错误] ", "step": "[..] "}.get(level, "")
        line = "%s%s" % (tag, msg)
        if not self.quiet:
            _safe_print(line)
        if self.logfile:
            try:
                with open(self.logfile, "a", encoding="utf-8") as f:
                    f.write(line + "\n")
            except Exception:
                pass


LOG = Log()


# --------------------------------------------------------------------------- #
# 资源定位
# --------------------------------------------------------------------------- #
def payload_dir() -> Path:
    """打包后的加载项文件所在目录（兼容源码运行与 PyInstaller 运行）"""
    if getattr(sys, "frozen", False):
        base = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
        cand = base / "payload" / "addon"
        if cand.is_dir():
            return cand
        if (base / "ribbon.xml").exists():
            return base
        raise RuntimeError("未找到内置的加载项资源：" + str(base))
    # 源码运行：installer/installer_app.py -> ../addon
    return Path(__file__).resolve().parent.parent / "addon"


# --------------------------------------------------------------------------- #
# 环境探测
# --------------------------------------------------------------------------- #
def _appdata_dirs():
    """返回 (Roaming, Local)。个别机器上 APPDATA 环境变量可能缺失，因此从
    USERPROFILE 推导兜底。"""
    home = os.path.expanduser("~")
    roaming = os.environ.get("APPDATA") or os.path.join(home, "AppData", "Roaming")
    local = os.environ.get("LOCALAPPDATA") or os.path.join(home, "AppData", "Local")
    return Path(roaming), Path(local)


def jsaddons_candidates():
    roaming, local = _appdata_dirs()
    return [
        roaming / "kingsoft" / "wps" / "jsaddons",
        roaming / "kingsoft" / "office6" / "jsaddons",
        local / "kingsoft" / "wps" / "jsaddons",
        local / "Kingsoft" / "WPS Office" / "jsaddons",
    ]


def resolve_jsaddons(root_override=None):
    """返回 (主目标目录, 是否已存在)。仅用于显示。"""
    targets = resolve_jsaddons_targets(root_override)
    return targets[0], targets[0].exists()


def resolve_jsaddons_targets(root_override=None):
    """返回需要部署的全部 jsaddons 目录。

    WPS 不同版本读取的位置略有差异，因此采取「已存在的目录全部部署」策略：
      1) %APPDATA%\\kingsoft\\wps\\jsaddons        （WPS 2019+ / 12.x 标准位置）
      2) %APPDATA%\\kingsoft\\office6\\jsaddons    （旧版兼容）
      3) %LOCALAPPDATA%\\kingsoft\\wps\\jsaddons   （部分版本）
      4) %LOCALAPPDATA%\\Kingsoft\\WPS Office\\jsaddons
    一个都不存在时，若标准位置的父目录已存在（说明确实是 WPS 用户数据根）也创建；
    否则回落到标准位置。
    """
    if root_override:
        return [Path(root_override)]
    cands = [c for c in jsaddons_candidates() if c]
    out = [c for c in cands if c.exists()]
    # 标准位置（候选 1）的父目录存在，说明确实是 WPS 用户数据根 → 始终部署
    if cands and cands[0].parent.exists() and cands[0] not in out:
        out.insert(0, cands[0])
    return out or [cands[0]]


def find_wps_exe():
    """定位 WPS 的 et.exe（表格主程序），找不到返回 None"""
    # 1) 注册表
    try:
        import winreg
        for root, paths in (
            (winreg.HKEY_LOCAL_MACHINE, [r"SOFTWARE\Kingsoft\Office\6.0\Common",
                                         r"SOFTWARE\WOW6432Node\Kingsoft\Office\6.0\Common"]),
            (winreg.HKEY_CURRENT_USER, [r"Software\Kingsoft\Office\6.0\Common"]),
        ):
            for p in paths:
                try:
                    with winreg.OpenKey(root, p) as k:
                        for vn in ("InstallRoot", "Path", "AppPath"):
                            try:
                                v, _t = winreg.QueryValueEx(k, vn)
                                cand = Path(str(v))
                                for tail in ("et.exe", "office6/et.exe"):
                                    pp = cand / tail if "\\" not in tail else cand / tail
                                    if pp.exists():
                                        return pp
                                if (cand / "office6" / "et.exe").exists():
                                    return cand / "office6" / "et.exe"
                            except OSError:
                                pass
                except OSError:
                    pass
    except Exception:
        pass

    # 2) 常见目录
    patterns = []
    for d in (os.environ.get("LOCALAPPDATA", ""), r"C:\Program Files (x86)", r"C:\Program Files"):
        if d:
            patterns += [os.path.join(d, "Kingsoft", "WPS Office", "*", "office6", "et.exe")]
    import string
    for drive in string.ascii_uppercase:
        patterns.append("%s:\\WPS Office\\*\\office6\\et.exe" % drive)
        patterns.append("%s:\\*\\WPS Office\\*\\office6\\et.exe" % drive)
        patterns.append("%s:\\Kingsoft\\WPS Office\\*\\office6\\et.exe" % drive)
    for pat in patterns:
        try:
            hits = glob.glob(pat)
        except Exception:
            hits = []
        if hits:
            return Path(hits[0])
    return None


def wps_running():
    """粗略判断 WPS 是否正在运行"""
    try:
        out = subprocess.run(
            ["tasklist", "/FI", "IMAGENAME eq wps.exe", "/NH"],
            capture_output=True, text=True, timeout=8,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout or ""
        if "wps.exe" in out.lower():
            return True
        out2 = subprocess.run(
            ["tasklist", "/FI", "IMAGENAME eq et.exe", "/NH"],
            capture_output=True, text=True, timeout=8,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout or ""
        return "et.exe" in out2.lower()
    except Exception:
        return False


# --------------------------------------------------------------------------- #
# 清单文件（publish.xml / jsplugins.xml）
# --------------------------------------------------------------------------- #
def _entry_name(line):
    s = line
    for key in ('name="', "name='"):
        i = s.find(key)
        if i >= 0:
            j = s.find(key[-1], i + len(key))
            if j > i:
                return s[i + len(key):j]
    return ""


def merge_manifest(path: Path, backup=True):
    """把本加载项写入清单；返回 (written, replaced, backup_path)"""
    tag_open = "<jsplugins>"
    tag_close = "</jsplugins>"

    if path.exists():
        raw = path.read_text(encoding="utf-8", errors="replace")
        backup_path = None
        if backup:
            backup_path = path.with_suffix(".xml.bak")
            try:
                shutil.copy2(path, backup_path)
            except Exception:
                backup_path = None

        # 移除旧的同类条目
        kept = []
        for line in raw.splitlines():
            if 'name="%s"' % APP_ID in line or "name='%s'" % APP_ID in line:
                continue
            kept.append(line)

        body = "\n".join(kept)
        entry = "  " + plugin_entry()
        if tag_close in body:
            body = body.replace(tag_close, entry + "\n" + tag_close)
        elif tag_open in body:
            body = body + "\n" + entry
        else:
            body = tag_open + "\n" + entry + "\n" + tag_close
        path.write_text(body + "\n", encoding="utf-8")
        return True, True, backup_path

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('<?xml version="1.0" encoding="utf-8"?>\n'
                    + tag_open + "\n  " + plugin_entry() + "\n" + tag_close + "\n",
                    encoding="utf-8")
    return True, False, None


def remove_from_manifest(path: Path):
    """从清单中移除本加载项；返回 True 表示文件被修改"""
    if not path.exists():
        return False
    raw = path.read_text(encoding="utf-8", errors="replace")
    kept = [l for l in raw.splitlines()
            if 'name="%s"' % APP_ID not in l and "name='%s'" % APP_ID not in l]
    if len(kept) == len(raw.splitlines()):
        return False
    body = "\n".join(kept)
    # 清掉空壳（注意：<jsplugins> 是根标签，不算插件条目）
    import re
    plugin_tags = re.findall(r"<jsplugin(?:online)?[\s>]", body)
    if "<jsplugins>" in body and not plugin_tags:
        try:
            path.unlink()
            return True
        except Exception:
            pass
    path.write_text(body + "\n", encoding="utf-8")
    return True


# --------------------------------------------------------------------------- #
# WPS 侧缓存 / 受限清单清理
# --------------------------------------------------------------------------- #
# WPS 会在 jsaddons 根目录维护这两个文件：
#   authaddin.json        —— 加载项注册表：路径、enable 状态 + 一个内容校验值(md5)
#   jsaddinblockhost.ini  —— 加载项资源主机黑名单
# 加载项内容更新后，陈旧的校验值会让 WPS 校验不通过，报
#   「Main resource content verification failed: .../index.html」
# 进而拒绝执行页面脚本，导致 OnAddinLoad / GetImage / OnAction 全部
#   「ReferenceError: xxx is not defined」（点按钮无反应）。
# 删掉它们后，WPS 下次启动会依据 publish.xml 重新登记并重算校验值。
CACHE_FILES = ("authaddin.json", "jsaddinblockhost.ini")


def clear_addin_cache(target_root: Path):
    n = 0
    for name in CACHE_FILES:
        p = target_root / name
        if not p.exists():
            continue
        try:
            p.unlink()
            LOG("· 已清除 WPS 陈旧缓存：%s（下次启动自动重建）" % name, "ok")
            n += 1
        except Exception as e:
            LOG("清除 %s 失败（不影响安装）：%s" % (name, e), "warn")
    return n


def drop_jsplugins_xml(target_root: Path):
    """清理残留的 jsplugins.xml。

    官方说明：jsplugins.xml 模式自 12.1.0.16910 起已被限制，仅适用于
    「二次打包」业务场景；本地加载项应使用 publish.xml 模式。残留的
    jsplugins.xml（尤其条目 tag 写错成 <jsplugin> 而非 <jspluginonline>）
    可能让 WPS 走受限校验路径而拒绝加载主资源。
    """
    p = target_root / "jsplugins.xml"
    if not p.exists():
        return
    try:
        before = p.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return
    if APP_ID in before:
        remove_from_manifest(p)          # 条目为空时该方法会直接删掉整份文件
    if not p.exists():
        LOG("· 已清理残留的 jsplugins.xml（WPS 12.1 起该模式受限）", "ok")
        return
    try:
        import re
        txt = p.read_text(encoding="utf-8", errors="replace")
        if not re.findall(r"<jsplugin(?:online)?[\s>]", txt):
            p.unlink()
            LOG("· 已删除空壳 jsplugins.xml", "ok")
        else:
            LOG("· jsplugins.xml 中保留了其它加载项的条目")
    except Exception:
        pass


# --------------------------------------------------------------------------- #
# 安装 / 卸载
# --------------------------------------------------------------------------- #
def _deploy_one(target_root: Path, payload: Path):
    """部署到单个 jsaddons 目录，返回 True=成功"""
    folder = target_root / ("%s_%s" % (APP_ID, VERSION))
    try:
        target_root.mkdir(parents=True, exist_ok=True)
    except Exception as e:
        LOG("无法创建加载项目录 %s：%s" % (target_root, e), "err")
        return False

    # 清理旧版本目录
    for old in target_root.glob("%s_*" % APP_ID):
        if old.is_dir() and old.name != folder.name:
            LOG("· 移除旧版本目录：%s" % old.name)
            shutil.rmtree(old, ignore_errors=True)
    if folder.exists():
        shutil.rmtree(folder, ignore_errors=True)

    LOG("· 复制加载项文件（%d 个）…" % len(PAYLOAD_FILES))
    folder.mkdir(parents=True, exist_ok=True)
    for rel in PAYLOAD_FILES:
        src = payload / rel
        dst = folder / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        LOG("    %s" % rel)

    ok1, replaced1, bak1 = merge_manifest(target_root / "publish.xml")
    LOG("· 写入 publish.xml    %s%s" % ("（已更新）" if replaced1 else "（新建）",
                                        "，原文件备份为 %s" % bak1.name if bak1 else ""))
    if not ok1:
        LOG("清单写入失败", "err")
        return False

    # 12.1.0.16910 起 jsplugins.xml 模式已被 WPS 限制，本地加载项走 publish.xml 模式
    drop_jsplugins_xml(target_root)

    # 清理 WPS 侧陈旧校验缓存（否则更新内容后可能报 main resource verification failed）
    clear_addin_cache(target_root)

    # 自校验
    errs = []
    for rel in PAYLOAD_FILES:
        if not (folder / rel).exists() or (folder / rel).stat().st_size == 0:
            errs.append(rel)
    txt = (target_root / "publish.xml").read_text(encoding="utf-8")
    if APP_ID not in txt:
        errs.append("publish.xml")
    if errs:
        LOG("安装自校验失败：%s" % ", ".join(errs), "err")
        return False
    LOG("· 自校验通过：%d 个文件 + publish.xml" % len(PAYLOAD_FILES), "ok")
    return True


def do_install(root_override=None, quiet_confirm=True):
    payload = payload_dir()
    LOG("· 加载项资源目录：%s" % payload)

    missing = [f for f in PAYLOAD_FILES if not (payload / f).exists()]
    if missing:
        LOG("内置资源不完整，缺少：%s" % ", ".join(missing), "err")
        return 2

    targets = resolve_jsaddons_targets(root_override)
    for t in targets:
        LOG("· WPS 加载项目录：%s%s" % (t, "" if t.exists() else "（将创建）"))

    ok = True
    for t in targets:
        if len(targets) > 1:
            LOG("")
            LOG("—— 部署到 %s ——" % t)
        ok = _deploy_one(t, payload) and ok

    if not ok:
        return 2

    register_uninstall(targets[0])
    LOG("· 已在「设置 → 应用」中登记卸载入口", "ok")

    LOG("")
    LOG("安装完成！", "ok")
    LOG("  下一步：完全退出 WPS（含右下角托盘图标）后重新打开任意表格文件，")
    LOG("  菜单栏会出现「Excel工具箱」选项卡。")
    LOG("  若未出现，请重新运行本安装器并选择 [5] 兼容模式切换。")
    return 0


def addon_folder(root_override=None):
    root, _ = resolve_jsaddons(root_override)
    return root / ("%s_%s" % (APP_ID, VERSION))


def register_uninstall(target_root: Path):
    try:
        import winreg
        key_path = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\%s" % APP_ID
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key_path) as k:
            self_exe = Path(sys.executable) if getattr(sys, "frozen", False) else None
            unst = None
            if self_exe and self_exe.suffix.lower() == ".exe":
                local_dir = Path(os.environ.get("LOCALAPPDATA", "")) / APP_ID
                try:
                    local_dir.mkdir(parents=True, exist_ok=True)
                    dst = local_dir / ("ExcelToolbox安装程序.exe")
                    if self_exe.resolve() != dst.resolve():
                        shutil.copy2(self_exe, dst)
                    unst = dst
                except Exception:
                    unst = self_exe
            winreg.SetValueEx(k, "DisplayName", 0, winreg.REG_SZ, "%s (WPS 加载项)" % APP_TITLE)
            winreg.SetValueEx(k, "DisplayVersion", 0, winreg.REG_SZ, VERSION)
            winreg.SetValueEx(k, "Publisher", 0, winreg.REG_SZ, APP_TITLE)
            winreg.SetValueEx(k, "InstallLocation", 0, winreg.REG_SZ, str(target_root))
            winreg.SetValueEx(k, "NoModify", 0, winreg.REG_DWORD, 1)
            winreg.SetValueEx(k, "NoRepair", 0, winreg.REG_DWORD, 1)
            if unst:
                winreg.SetValueEx(k, "UninstallString", 0, winreg.REG_SZ, '"%s" --uninstall' % unst)
                try:
                    winreg.SetValueEx(k, "DisplayIcon", 0, winreg.REG_SZ, str(unst))
                except Exception:
                    pass
    except Exception as e:
        LOG("登记卸载入口失败（不影响使用）：%s" % e, "warn")


def unregister_uninstall():
    try:
        import winreg
        key_path = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\%s" % APP_ID
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_READ) as k:
                try:
                    us, _t = winreg.QueryValueEx(k, "UninstallString")
                    p = us.strip().strip('"').split(" --uninstall")[0].strip('"')
                    if p.lower() != Path(sys.executable).resolve().as_uri().lower():
                        d = Path(os.environ.get("LOCALAPPDATA", "")) / APP_ID
                        if str(p).lower().startswith(str(d).lower()) and Path(p).exists():
                            try:
                                Path(p).unlink()
                            except Exception:
                                pass
                except OSError:
                    pass
        except OSError:
            pass
        winreg.DeleteKey(winreg.HKEY_CURRENT_USER, key_path)
        LOG("· 已移除卸载登记")
    except FileNotFoundError:
        LOG("· 未发现卸载登记")
    except Exception as e:
        LOG("移除卸载登记失败：%s" % e, "warn")


def do_uninstall(root_override=None):
    targets = resolve_jsaddons_targets(root_override)
    n = 0
    for root in targets:
        # 删除本加载项的所有版本目录（ExcelToolbox_*）
        for folder in sorted(root.glob("%s_*" % APP_ID)):
            if folder.is_dir():
                shutil.rmtree(folder, ignore_errors=True)
                LOG("· 已删除加载项目录：%s" % folder.name, "ok")
                n += 1
        p = root / "publish.xml"
        if p.exists() and remove_from_manifest(p):
            LOG("· 已从 publish.xml 移除本加载项", "ok")
            n += 1
        drop_jsplugins_xml(root)
        clear_addin_cache(root)
    if not any(list(t.glob("%s_*" % APP_ID)) for t in targets):
        LOG("· 未发现残留的加载项目录")

    unregister_uninstall()

    if n == 0:
        LOG("没有需要清理的内容。")
    else:
        LOG("")
        LOG("卸载完成。重新打开 WPS 后，「Excel工具箱」选项卡将不再显示。", "ok")
    return 0


# --------------------------------------------------------------------------- #
# 界面
# --------------------------------------------------------------------------- #
def banner():
    LOG("")
    LOG("  ┌─────────────────────────────────────────────────┐")
    LOG("  │        %s  安装程序  v%s          │" % (APP_TITLE.ljust(11), VERSION))
    LOG("  │        依附程序：WPS 表格（Excel 加载项）        │")
    LOG("  └─────────────────────────────────────────────────┘")
    LOG("")


def show_status():
    wps = find_wps_exe()
    running = wps_running()
    targets = resolve_jsaddons_targets(None)

    LOG("— 环境检测 —")
    if wps:
        LOG("  WPS 主程序   ：%s" % wps, "ok")
    else:
        LOG("  WPS 主程序   ：未检测到（仍可安装，请确认已安装 WPS）", "warn")
    LOG("  WPS 是否运行 ：%s" % ("是（安装后需重启 WPS）" if running else "否"))
    LOG("  兼容模式     ：enable=%s" % load_enable_mode())
    LOG("  加载项目录   ：")
    for i, t in enumerate(targets):
        mark = "[已存在]" if t.exists() else "[将创建]"
        LOG("    [%d] %s  %s" % (i + 1, t, mark))
    installed = [t / ("%s_%s" % (APP_ID, VERSION)) for t in targets]
    any_installed = any(p.exists() for p in installed)
    LOG("  已安装版本   ：%s" % (("v%s（已安装）" % VERSION) if any_installed else "未安装"))
    LOG("")


def do_toggle_mode():
    cur = load_enable_mode()
    new = "enable" if cur == "enable_dev" else "enable_dev"
    save_enable_mode(new)
    LOG("· 清单 enable 属性：%s → %s" % (cur, new))
    LOG("· 正在重新应用安装…")
    LOG("")
    return do_install()


def interactive():
    banner()
    show_status()
    while True:
        LOG("请选择操作：")
        LOG("  [1] 安装 %s 到本机 WPS" % APP_TITLE)
        LOG("  [2] 卸载")
        LOG("  [3] 打开加载项目录")
        LOG("  [4] 重新检测环境")
        LOG("  [5] 兼容模式切换（当前：%s）—— 菜单栏不显示「Excel工具箱」时使用" % load_enable_mode())
        LOG("  [0] 退出")
        try:
            c = input("  输入序号并回车 > ").strip()
        except (EOFError, KeyboardInterrupt):
            return 0
        LOG("")
        if c == "1":
            rc = do_install()
            if rc == 0 and not _ask_no("  是否现在启动 WPS 表格？"):
                launch_wps()
            if not _ask_no("  是否打开加载项目录？"):
                open_folder()
            LOG("")
        elif c == "2":
            if _ask_yes("  确定卸载 %s？[y/N] > " % APP_TITLE, default=False):
                do_uninstall()
            LOG("")
        elif c == "3":
            open_folder()
        elif c == "4":
            banner()
            show_status()
        elif c == "5":
            do_toggle_mode()
            LOG("")
        elif c == "0":
            return 0
        else:
            LOG("  无效输入，请重试。", "warn")


def _ask(prompt, default):
    try:
        v = input(prompt).strip().lower()
    except (EOFError, KeyboardInterrupt):
        return default
    if not v:
        return default
    return v in ("y", "yes", "1", "是")


def _ask_no(prompt):
    return not _ask(prompt, False)


def _ask_yes(prompt, default=False):
    return _ask(prompt, default)


def open_folder(root_override=None):
    root, _ = resolve_jsaddons(root_override)
    try:
        root.mkdir(parents=True, exist_ok=True)
        os.startfile(str(root))  # noqa
        LOG("已打开：%s" % root)
    except Exception as e:
        LOG("无法打开目录：%s" % e, "warn")


def launch_wps():
    exe = find_wps_exe()
    if not exe:
        LOG("未找到 WPS 主程序，请手动打开 WPS 表格。", "warn")
        return
    try:
        subprocess.Popen([str(exe)], close_fds=True,
                         creationflags=getattr(subprocess, "DETACHED_PROCESS", 0))
        LOG("已启动：%s" % exe)
    except Exception as e:
        LOG("启动 WPS 失败：%s" % e, "warn")


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #
def main():
    global LOG
    ap = argparse.ArgumentParser(description="%s 安装程序（WPS 加载项）" % APP_TITLE)
    ap.add_argument("--silent", action="store_true", help="静默安装")
    ap.add_argument("--uninstall", action="store_true", help="卸载")
    ap.add_argument("--root", help="指定 jsaddons 根目录（默认自动定位）")
    ap.add_argument("--log", help="把日志写入指定文件")
    ap.add_argument("--status", action="store_true", help="仅显示环境检测结果")
    args = ap.parse_args()

    LOG = Log(args.log, quiet=False)

    if args.status:
        banner()
        show_status()
        return 0

    if args.uninstall:
        banner()
        return do_uninstall(args.root)

    if args.silent:
        banner()
        rc = do_install(args.root)
        if args.log:
            LOG("日志已写入：%s" % os.path.abspath(args.log))
        return rc

    return interactive()


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SystemExit:
        raise
    except Exception as e:  # 兜底，避免一闪而过
        try:
            print("安装程序异常：%s" % e)
            if sys.stdin and not sys.stdin.isatty():
                pass
            input("按回车键退出…")
        except Exception:
            pass
        sys.exit(1)
