# Excel 工具箱（WPS 加载项）

一个装到 **WPS 表格**里的效率工具，在菜单栏增加「Excel工具箱」选项卡，提供四个一键功能：

| 功能 | 说明 |
|---|---|
| **一键合并表格** | 把表头相同的多张子工作表合并成一个新表；表头用「多数表决」判定，自动跳过不一致/空表/隐藏表，可选追加「来源工作表」列；**身份证等长数字列按文本输出、日期列按 `yyyy-mm-dd` 输出**，金额等数值列保持数值 |
| **一键生成工资条** | 以 A1 行为表头，从第 3 行上方开始，往下每条数据上方插入一次表头，得到 `表头/数据/表头/数据…`；可选每条之间加空行 |
| **一键生成导航目录** | 新建/刷新「目录」表，点表名或「→ 进入」即可跳转；可反向在各表插入「返回目录」 |
| **隔行插入空行** | 选区或整表，每隔 N 行插入 M 行，可跳过表头；附带「删除空行」 |

另有「操作台」面板集中调参数，「关于/自检」看运行状态。破坏性操作默认先把原表备份为 `_备份_表名_时分秒`。

---

## 一、怎么分发给别人（重点）

**拷一个 exe 过去、双击即装**，二选一：

| 安装程序 | 适用场景 | 联网 |
|---|---|---|
| `dist/Excel工具箱安装程序.exe` | **离线版**：加载项随 exe 携带，任何电脑都能装 | **不需要** |
| `dist/Excel工具箱-在线安装程序.exe` | **在线版**：加载项从服务器实时拉取，服务器一更新客户端即生效 | 需要（能访问公网地址） |

### 1.1 离线安装程序（`Excel工具箱安装程序.exe`）

| 目标电脑需要什么 | 需要 / 不需要 |
|---|---|
| WPS Office（表格） | **需要**（建议 2019 及以上 / 12.1 版本） |
| Python 环境 | **不需要** —— exe 已把 Python 运行时和加载项全部打包在内 |
| 联网 | **不需要** —— 加载项以离线包形式随 exe 携带 |
| nginx 或其他 HTTP 服务 | **不需要** |
| 管理员权限 | 通常不需要（写入的是当前用户目录） |

安装完成后，加载项**不依赖任何后台服务**，WPS 每次启动从本机文件加载。

> exe 大小约 8 MB，含 Python 运行时；首次运行可能被 Windows SmartScreen 或杀毒软件拦一下，选「仍要运行 / 允许」即可。

### 命令行用法（可选，离线版）

```
Excel工具箱安装程序.exe                 交互菜单（双击时就是它）
Excel工具箱安装程序.exe --install       静默安装
Excel工具箱安装程序.exe --uninstall     卸载
Excel工具箱安装程序.exe --probe         只检测环境，不做改动
```

卸载除了删登记，也会清掉 `%LOCALAPPDATA%\ExcelToolbox\` 下的加载项文件。

### 1.2 在线安装程序（`Excel工具箱-在线安装程序.exe`）

双击即自动完成：**校验在线地址 → 拉起 WPS 服务 → 在线注册加载项**，无需再打开浏览器发布页。

| 目标电脑需要什么 | 需要 / 不需要 |
|---|---|
| WPS Office（表格） | **需要** |
| Python 环境 | **不需要** —— 已打包 Python 运行时 |
| 联网 | **需要** —— 加载项在 WPS 下次启动时从服务器地址拉取 |
| 管理员权限 | 通常不需要 |

- 默认在线地址：`https://cqjxsc.tailf71302.ts.net/excel-toolbox/1.0.3/`（公网 443，见一·五）。
- 交互菜单与离线版一致；命令行加 `--url <地址>` 可指向自定义地址（如 tailnet `:8001`）。
- 首次运行可能被 SmartScreen/杀毒拦一下，选「仍要运行 / 允许」即可。

> **两者区别**：离线版把加载项**内嵌**进 exe（不联网也能装、版本固定）；
> 在线版**不内嵌**加载项，改用服务器地址注册（服务器更新加载项、版本号递增后，客户端重启 WPS 即取新版）。

### 1.3 兜底方案

若 exe 被安全软件拦截，用 `dist/Excel工具箱-离线包.zip` 手动安装，里面有 `.7z` 和图文步骤。

---

## 一·五、线上部署（可选：一台服务器给内网多台电脑供加载项）

不想逐台拷 exe 时，可以把加载项托管在本机 HTTP 上，**在线模式**让同事自己装。

```bat
python installer\deploy_online_8001.py
```

它做三件事（幂等，可反复跑）：

1. 用 **Tailscale Serve** 把 `https://<节点域名>:8001/` 映射到本机 nginx(`:80`)；
2. 把 `addon/` 部署到 `D:/nginx/html/excel-toolbox/<版本>/`，并生成官方发布页 `publish.html`；
3. 经 WPS 本地服务 `58890` 以在线模式注册（清单写成 `jspluginonline`）。

**当前线上地址**（Tailscale 节点 `cqjxsc`）：

| 用途 | 地址 |
|---|---|
| 发布页（同事打开后点「安装」） | `https://cqjxsc.tailf71302.ts.net:8001/excel-toolbox/publish.html` |
| 加载项根地址 | `https://cqjxsc.tailf71302.ts.net:8001/excel-toolbox/1.0.3/` |

> **为什么是 8001 而不是 8080**：Windows 上 8080 被 `http.sys`（IIS 的 Default Web Site）独占，
> 非管理员无法释放（`net stop W3SVC` / 改 `applicationHost.config` 均需提权）。
> 8001 空闲，用 Tailscale Serve 挂载即可，等价效果。
> 证书由 Tailscale 自动签发（Let's Encrypt），WPS 的 CEF 直接信任。

安装流程（同事侧）：浏览器打开上面的**发布页** → 页面提示是否允许拉起 WPS 时点【允许】
→ 点该加载项右侧【安装】→ 完全退出 WPS（含托盘）后重开表格文件，菜单栏出现「Excel工具箱」。

> 前提：同事电脑也在同一 Tailscale 网络内（8001 是 tailnet 内可达；节点 443 端口另有 Funnel 公网映射）。

---

## 二、目录结构

```
excel-sql/
├─ addon/                     加载项本体（部署到 WPS 的就是这些）
│  ├─ index.html              主资源：静态引入脚本，供 WPS 调用回调
│  ├─ ribbon.xml              菜单栏定义（onLoad/onAction/getImage）
│  ├─ console.html            「操作台」面板
│  ├─ js/
│  │  ├─ api.js               WPS JSAPI 适配层（窄接口，便于测试时替换）
│  │  ├─ core.js              ★ 四大功能算法（与 WPS API 完全解耦）
│  │  ├─ ribbon.js            ribbon 入口，把回调挂到全局 window
│  │  ├─ icons.js             图标映射
│  │  └─ console.js           操作台逻辑
│  └─ icons/*.png             ribbon 图标
├─ installer/
│  ├─ portable_installer.py   ★ 离线安装器（内嵌 .7z，file:// 注册，打包成 exe）
│  ├─ online_installer.py     ★ 在线安装器（从公网地址在线注册，打包成 exe）
│  ├─ make_offline_7z.py      把 addon 打成 ExcelToolbox.7z
│  ├─ make_manual_zip.py      生成离线包 zip
│  ├─ deploy_http.py          （备选）部署到本机 HTTP
│  ├─ install_via_wps.py      （备选）在线模式安装
│  └─ deploy_online.py        ★ 一键线上部署（Tailscale 443/8001 + 在线注册）
├─ test/
│  ├─ mock-host.js            WPS 宿主模拟器（真实行插入/位移语义）
│  ├─ run-tests.js            算法单测（33 项）
│  └─ run-globals-test.js     回归测试：回调必须在全局作用域
└─ dist/                      交付物
   ├─ Excel工具箱安装程序.exe       离线版安装程序（内嵌加载项）
   ├─ Excel工具箱-在线安装程序.exe   在线版安装程序（从服务器拉取）
   └─ Excel工具箱-离线包.zip        兜底：.7z + 手动说明
```

---

## 三、工作原理（为什么这么设计）

WPS 个人版 **12.1.0.16910 起**收紧了加载项安全策略：**手工把文件放进 `jsaddons` 目录的方式已被禁用**，会报错：

```
Main resource content verification failed: file:///.../index.html
```

之后回调全部 `is not defined`（因为主资源根本没执行）。加载项必须经 **WPS 客户端自己的安装通道**注册，WPS 才信任它。

所以本安装器的做法是：

1. 把内嵌的 `ExcelToolbox.7z` 释放到 `%LOCALAPPDATA%\ExcelToolbox\`
2. 用自定义协议 `ksoWPSCloudSvr://start=RelayHttpServer` 拉起 WPS 本地服务（端口 58890）
3. 调 `POST /deployaddons/runParams`，让 WPS 自己登记：
   ```
   url    = file:///C:/Users/xxx/AppData/Local/ExcelToolbox/ExcelToolbox.7z
   online = false      （离线模式）
   ```
4. 再调 `POST /redirect/runParams` 做自校验，确认 WPS 真能读到这个 `.7z`

两个关键取舍（都经过实测）：

- **不用「临时 HTTP 服务」**：实测 WPS **只在启动时**才去取 `.7z`，安装阶段不取；临时服务届时早已关闭。用 `file://` 指向本地文件则任何时候都能取到。
- **用离线模式**：WPS 取到 `.7z` 后解压到本地缓存加载，装完不依赖常驻服务。

> 备选路线（`deploy_http.py` + `install_via_wps.py`）：把加载项托管在本机 nginx，
> 用在线模式 `online=true` + 目录 URL。适合「一台服务器给内网多台电脑供加载项」的场景。

---

## 四、从源码构建

需要 Python 3.10+（打包需 `pyinstaller`、`py7zr`）：

```bat
:: 1) 生成离线包
python installer\make_offline_7z.py

:: 2) 打包安装器 exe
pyinstaller --onefile --console --clean --noconfirm ^
  --name ExcelToolboxSetup ^
  --add-data "build\offline\ExcelToolbox.7z;payload" ^
  --distpath dist --workpath build\pyinstaller --specpath build ^
  installer\portable_installer.py

:: 3) 生成离线包 zip
python installer\make_manual_zip.py
```

算法自测（不需要 WPS）：

```bat
node test\run-tests.js          :: 33 项算法单测
node test\run-globals-test.js   :: 回调作用域回归测试
```

修改 `addon/` 下任何文件后，**必须重新执行上面 1→2 两步**，否则 exe 里还是旧的加载项。

---

## 五、排错

| 现象 | 处理 |
|---|---|
| 双击 exe 没反应 / 一闪而过 | 用命令行运行 `Excel工具箱安装程序.exe` 看输出；或看是否被杀软隔离 |
| 提示「等待 WPS 本地服务超时」 | 先打开一次 WPS 再装；弹窗中务必点【允许】 |
| 安装成功但菜单栏没有选项卡 | 彻底退出 WPS（**含右下角托盘图标**）再重开；仍无则运行 `--probe` 看登记状态 |
| 报 `Main resource content verification failed` | 说明加载项是用旧方式（手工拷 jsaddons）装的。先用 `--uninstall` 清干净，再用本 exe 装 |
| 点按钮无反应 | 运行 `--probe` 确认 `file://` 可读性；若异常，重跑 `--install` |
| 想彻底移除 | `Excel工具箱安装程序.exe --uninstall`，然后重启 WPS |
