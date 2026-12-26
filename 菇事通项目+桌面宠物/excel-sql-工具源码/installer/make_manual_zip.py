# -*- coding: utf-8 -*-
"""
生成「Excel工具箱-离线包.zip」：内嵌加载项 .7z + 手动安装说明。

用途：安装器 exe 被安全软件拦截、或需要离线分发时的兜底方案。
"""
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
SEVEN_ZIP = REPO / "build" / "offline" / "ExcelToolbox.7z"
OUT = REPO / "dist" / "Excel工具箱-离线包.zip"

NOTE = """Excel 工具箱 —— 手动安装说明（不需要安装器时）
================================================================

【推荐】直接双击「Excel工具箱安装程序.exe」，按菜单提示操作即可，无需看本文。

若安装器无法使用（被杀软拦截等），按下面手动做：

第 1 步  把同目录的 ExcelToolbox.7z 放到这个位置（目录不存在就自己新建）：
         %LOCALAPPDATA%\\ExcelToolbox\\
         也就是：C:\\Users\\<你的用户名>\\AppData\\Local\\ExcelToolbox\\ExcelToolbox.7z
         （在资源管理器地址栏输入 %LOCALAPPDATA% 回车即可定位）

第 2 步  打开 %APPDATA%\\kingsoft\\wps\\jsaddons\\publish.xml
         （同上，地址栏输入 %APPDATA% 回车 → kingsoft → wps → jsaddons）
         在 <jsplugins> 和 </jsplugins> 之间加入下面这一行：

  <jsplugin url="file:///C:/Users/<你的用户名>/AppData/Local/ExcelToolbox/ExcelToolbox.7z" customDomain="" versionUrl="" version="1.0.3" install="" enable="enable_dev" name="ExcelToolbox" type="et"/>

         ★ 把 <你的用户名> 换成你的实际 Windows 用户名（路径里不能有中文尖括号）。

第 3 步  完全退出 WPS（右下角托盘图标也要退干净），再重新打开任意表格文件。
         菜单栏应出现「Excel工具箱」选项卡；若 WPS 弹「是否信任/允许」，点【允许】。

----------------------------------------------------------------
说明
  · 加载项以「离线模式」工作：WPS 从上面的 file:// 地址取一次 .7z，
    解压到本地缓存后加载，之后不再依赖网络或任何后台服务。
  · 卸载：删除 %LOCALAPPDATA%\\ExcelToolbox\\ 目录，
    并把 publish.xml 里那一行的 enable="enable_dev" 改成 enable="false"（或整行删掉）。
  · 为什么不能直接把文件拷进 jsaddons：WPS 个人版 >= 12.1.0.16910 出于安全
    原因禁用了该方式，会报「Main resource content verification failed」。
"""


def main():
    if not SEVEN_ZIP.is_file():
        print("[ERR] 找不到 %s，请先运行 make_offline_7z.py" % SEVEN_ZIP)
        return 2
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        z.write(SEVEN_ZIP, "ExcelToolbox.7z")
        z.writestr("手动安装说明.txt", NOTE)
    print("[OK] 已生成: %s（%d 字节）" % (OUT, OUT.stat().st_size))
    with zipfile.ZipFile(OUT, "r") as z:
        for n in z.namelist():
            print("     - %s" % n)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
