# AGENTS.md · 内核源码 AI 协作规则

> 适用范围：本目录（`内核源码`）及放在它下面的所有子项目。
>
> 这些条款不是模板套话，全部从真实源码里归纳：
> `桌面宠物/`（核灵 · nuclei-pet，1.0.0）与 `菇事通宠物/`（菌灵 · mogu-pet，1.2.0）。
> 两个项目的骨架、命名、注释、存档、IPC、文案是同一套写法，改代码时按同一套来。

---

## 0. 先认清这是什么项目

- 两个都是**单机桌面宠物**：Electron 透明置顶小窗（核灵 360×340；菌灵 160×220 悬浮 / 全屏桌面层两种形态）。
- **没有前端框架**（无 Vue/React）、**没有构建步骤**（无 webpack/vite/tsc）。改完直接 `npm start` 生效。
- **没有运行时依赖**：`dependencies` 为空，`devDependencies` 只有 `electron: 32.3.3`。服务端（`server/server.js`）也只允许 Node 内置模块。
- 渲染是 **Canvas2D** 手绘（核灵完全无图片素材；菌灵用 `renderer/assets/actions/*_sheet.png` 序列帧）。`pet3d/` 里的 three.js 是独立原型，别混进主链路。
- 语言：**JavaScript（CommonJS）+ 原生 HTML/CSS**，不是 TypeScript。别新增 `.ts`、别引入打包器。

结论：新增功能默认**零依赖、零构建、纯手写**。真想引依赖，先问用户。

---

## 1. 目录与分层（照抄现有结构）

```
bootstrap.js        唯一入口：环境自愈（清 ELECTRON_RUN_AS_NODE、补 --no-sandbox）后 require('./main/index.js')
preload.js          唯一的主进程出口：contextBridge 暴露 window.petAPI（白名单方法）
main/               主进程
  index.js          窗口 / 托盘 / 拖拽 / 调度 / IPC（唯一的大文件，1000+ 行）
  store.js          存档（单例 + DEFAULTS + 原子写）
  growth.js         成长数值（唯一权威）
  jobs.js           调本机脚本领积分（泵子进程 + 超时 + 解析 JSON）
  motion.js         窗口缓动（漫游 / 绕圈 / 归位）
  foreground.js     前台窗口追踪（常驻 PowerShell 子进程）
  trouble.js        捣蛋模式（移走桌面快捷方式，可完整还原）
  panel.js / work.js 纯函数几何 / 工时计算（专为单测抽出）
  cloud.js / sync.js 云同步（字段白名单 / 账号与离线队列）
renderer/           渲染进程
  index.html        单页两用：正常 = 宠物窗，?view=panel = 设置窗
  pet.js            角色绘制与动画（Canvas2D）
  main.js           交互层：串气泡 / HUD / 面板 / 菜单 / 事件绑定
  cloud-sync.js     云接口封装（IIFE 挂 window.CloudSync）
  style.css         深色玻璃卡片样式（:root 变量）
tools/              自检脚本、测试、图标生成、PowerShell 辅助
server/             独立同步后端（http 内置模块 + 单 JSON 文件）
assets/             图标等静态资源
```

规则：

1. **主进程管数值，渲染进程只管画和交互意图**。经验、等级、亲密度、积分、库存一律在主进程算完，渲染层只接收结果。
2. 渲染层拿不到 Node：不许写 `require()`、不许 `nodeIntegration`。所有能力都加到 `preload.js` 的白名单里。
3. 新功能按职责落文件，别把逻辑继续堆进 `main/index.js`；能写成**纯函数**的（时间、几何、算法）单独成文件放 `main/`，并在 `tools/` 配一个测试。
4. 脚本按依赖顺序用 `<script>` 引入（`cloud-sync.js` → `pet.js` → `main.js`），靠 `window.Pet` / `window.PetConst` / `window.CloudSync` 交接，不上 ESM。

---

## 2. 代码风格（逐条对齐现有源码）

- 每个 `.js` **第一行** `'use strict';`（渲染层脚本同样如此）。
- 缩进 **2 空格**；语句结尾**带分号**；字符串用**单引号**（需要插值才用反引号）；对象/数组尾逗号尽量保留。
- 变量：`const` 优先，确实要变才 `let`，不用 `var`。
- 命名：
  - 函数/变量 `camelCase`（`persistBounds`、`lastInteractAt`）
  - 模块级常量 `UPPER_SNAKE`（`WIN_W`、`PANEL_H`、`DEFAULT_START`、`TOKEN_TTL_DAYS`）
  - 类 `PascalCase`（`Motion`、`Foreground`、`Pet`、`PetSync`）
  - 私有成员/内部函数用 `_` 前缀（`this._last`、`_load()`、`_raf`）
  - 事件频道 `域:动作`（见第 4 节）
- 文件头必须有块注释，**说清职责和"为什么这么写"**，不是复述代码：

```js
'use strict';
/**
 * 存档（store）
 * 职责单一：读写 %APPDATA%/nuclei-pet/state.json，原子写入（tmp + rename），
 * 不改任何外部文件。损坏时回退默认值并备份原文件，绝不静默丢档。
 */
```

- 文件内部用**中文分节线**分隔，节名后可以带一句解释：

```js
// ---------- 拖拽（主进程跟随鼠标，比 IPC 每帧更稳） ----------
```

- 难懂的地方写**"为什么"**的中文注释，尤其是踩过的坑（rAF 被遮挡、GPU 崩溃、公共桌面没写权限、C# here-string 不能带中文）。禁止英文注释，禁止"// 设置变量"这种废话注释。
- 对外函数写 JSDoc 只写关键项（参数类型、返回结构），不写 `@author`：

```js
/**
 * 吃掉 = 移出桌面
 * @returns {{ok:boolean, stored?:string, name?:string, size?:number, error?:string}}
 */
```

- 单行工具函数写成箭头常量，能用一行就不展开：

```js
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pctText = ...
```

- 合并对象用 `Object.assign({}, a, b)` 或展开（两个项目都在用），但**别为了"更现代"把老写法批量改写**。
- 不用 ESLint/Prettier/编辑器配置（仓库里没有），靠上面的规则保持一致；不要新增这些配置文件。

---

## 3. 状态与持久化（最容易写错的部分）

- 存档只有一处：`main/store.js`，落在 `%APPDATA%/<产品>/state.json`。**别自己再开一个 JSON 当存档**。
- 新增字段必须同时做三件事：
  1. 加进 `DEFAULTS` 并给合理初值；
  2. 用 `store.patch({ 分组: { 字段 } })` 增量写（`patch` 内部 `deepMerge` + 落盘并返回最新 cache）；
  3. 判断是否属于"设备本地配置"——窗口位置、体型、脚本路径、自动领取规则、功能开关**永远不同步**；只有成长/统计类进白名单（`main/cloud.js` 的 `SYNC_FIELDS`）。
- 写盘一律**原子**：先写 `xxx.tmp` 再 `renameSync`。这条对存档、会话文件、上报状态文件都适用。
- 存档损坏：备份成 `state.json.broken-<时间戳>` 再用默认值，**不许静默丢档**。
- 关键写盘失败要**回滚内存状态**并记日志（参考 `eatOneShortcut()`：清单没落盘就把文件放回桌面）。
- 高频写盘必须节流（窗口位置 600ms 防抖；云推送 8s 防抖）或合并（`server/server.js` 的 `persist()` 用 `setImmediate` 合并一轮写）。

---

## 4. 主进程 ↔ 渲染进程（IPC）

- 频道名统一 `域:动作`：`app:init` `app:set` `pet:interact` `jobs:claim` `sync:payload` `trouble:eat` `win:hover` `win:drag-start` `ui:panel` `tray:icon` `state:changed` `pet:moving` `cursor:pos`。
- 有返回值用 `ipcMain.handle`（渲染层 `invoke`）；单向动作用 `ipcMain.on`（渲染层 `send`）。
- `preload.js` 暴露的方法**必须是显式清单**，并分组注释；订阅类统一走 `on(channel)` 工厂，返回取消订阅函数：

```js
const on = (channel) => (cb) => {
  if (typeof cb !== 'function') return () => {};
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};
```

- 状态变更后同时通知两个窗口，用现成的 `broadcast(channel, payload)`，别只发给 `win`。
- 广播/事件回调要**幂等**：渲染层用 `busy`、`manual` 之类标记避免重复弹窗。
- 返回结构统一"可判断 + 可展示"：

```js
{ source: 'workbuddy', ok: false, status: 'missing', credits: 0, detail: '未找到积分脚本：' + script }
```

`status` 用固定的英文枚举（`ok / missing / timeout / parse / busy / unverified / conflict`），`detail` 是给人看的中文一句话。

---

## 5. 错误处理与失败姿态

- 会失败的操作**一律由函数返回结果对象**，不靠抛异常跨层；只有"真的不该发生"才 `throw`。
- 允许吞异常，但必须留痕，写法固定：

```js
try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
```

  吞掉时注释说明为什么无所谓（"日志失败不能影响主流程"/"目录已存在"）。
- 文件/网络/子进程都要有**超时和兜底**：`jobs.run()` 90s~180s 超时后 `SIGKILL` 并返回 `timedOut`；`fetch` 用 `AbortController` 15s；网络"连接层失败"重试一次、业务错误（4xx/5xx）**不重试**，避免重复写。
- 错误文案必须**是人话 + 下一步动作**：`未找到签到脚本，点「选择」指定 main.py 的位置`、`F5 被别的程序占用了，可以到设置里点按钮吐回`。
- 上游可能返回整页 HTML（网关拦截页），界面层必须**折叠成一句话 + 限长**（`fold()` / `errText()` / `showBubble()` 都有这道防线），绝不把 HTML 灌进 DOM。
- 窗口/托盘/快捷键这类"可能没有"的东西，每次用前判 `win && !win.isDestroyed()`。

---

## 6. 安全与不可逆操作

- **不读取、不打印、不保存**任何 token / 密码 / 登录凭据。需要登录态时只调本机已有脚本。
- 破坏性/可见性操作必须**可逆 + 有清单 + 有确认**：
  - 只动桌面根目录的 `.lnk` / `.url`，子目录和其他文件不碰；
  - 是"移走"不是"删除"，落在 `<userData>/eaten`，记录原名/原路径/仓管路径/大小/时间；
  - 操作前探测目录可写，吐不回来的目录直接跳过；
  - 还原时若原位置被占用，改名 `xxx (2).lnk`，**绝不覆盖**；
  - 开关默认关闭，打开前弹一次 `confirm()` 把边界讲清楚。
- 窗口层安全基线（不要改）：
  - `contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`（本机必须关沙箱，理由见 `bootstrap.js` 注释）；
  - `setWindowOpenHandler` 一律 `{ action: 'deny' }`，外链只走 `shell.openExternal` 且校验 `^https?:`；
  - `session.setPermissionRequestHandler` 直接 `cb(false)`；
  - `index.html` 的 CSP 只放 `'self'` + 数据图标 + 云服务域名，新增域名要同步改 CSP。

---

## 7. UI、文案与视觉

- 文案全中文、**口语化拟人**，宠物用第一人称说话（"别熬夜，核会过热。"、"好，以后叫核灵。"）；提示语结尾不加感叹号堆叠，不用网络烂梗。
- 气泡只有一句话，长度上限 120 字（`showBubble` 会自动截断），状态用第三参数传类型：`''`（普通）/ `'ok'`（成功，青色）/ `'err'`（失败，红色），时长 1800~7000ms 按内容长度选。
- 失败提示要给**出口**（去哪点、剩多少、文件在哪），成功提示给**结果数字**（`已吐回 3 个图标`、`签到 +10（连续 5 天）`）。
- 进度/时间文案固定口径：百分比保留一位小数（`62.3%`），满值写 `100%`；时长写成 `2 小时 15 分` / `45 分`。
- 样式改 `renderer/style.css`：颜色用 `:root` 变量（`--cy` `--violet` `--gold` `--glass` `--line` `--txt` `--txt-dim` `--danger` `--r`），字体走 `--font` / `--mono`，不要写死十六进制。
- CSS 同样用 `/* ---------- 区块 ---------- */` 分节；一条属性一行，别压成一整行（除非是 `* { margin: 0; ... }` 这类）。
- 面板是**独立窗口**（`index.html?view=panel`），不要再把宠物窗口搬来搬去；`428×612`、贴工作区右下角、四周留 16px，用 `main/panel.js` 的纯函数算，别写魔法数。
- 窗口参数沿用现有组合：`frame: false`、`transparent: true`、`backgroundColor: '#00000000'`、`resizable: false`、`skipTaskbar: true`、`alwaysOnTop` + `'screen-saver'`、`backgroundThrottling: false`。

---

## 8. 动画与渲染

- 逻辑坐标系写死成常量并在文件头声明（核灵 `W=360 H=340 CX=180 CY=226`；菌灵 `W=160 H=220`）。新增元素以 `CX/CY` 为基准算偏移，不写绝对像素。
- 高分屏：`dpr = Math.min(devicePixelRatio || 1, 2)`，`ctx.setTransform(dpr,0,0,dpr,0,0)`，上限锁 2 防性能崩。
- 绘制顺序即图层顺序，`draw()` 里按"影子 → 光环 → 主体部件 → 粒子/特效"排列，每个部件一个 `drawXxx(c, ...)` 方法并写一行中文说明。
- 补间用自写弹簧/缓动（`easeInOut`、`swayV` 临界阻尼），不引动画库。
- 窗口被挂到桌面层、`requestAnimationFrame` 会被遮挡计算停掉时，改 `setInterval(33)` 手动 `update/draw`，并保留 `--disable-features=CalculateNativeWinOcclusion` 等三个启动参数。
- 调试入口沿用参数开关：`--dev`（透传 renderer 日志到控制台）、`--shot=<png>` 截图退出、`--mood=<状态>` 定格状态、`--page=<html>` 指到调试页、`--eat-now` / `--release-now` / `--float` / `--layer`。新增调试能力也按这套参数加，别写隐藏按钮。

---

## 9. 测试与自检

- 纯逻辑（时间、几何、换算）必须有 `tools/*-test.js`，零框架、直接 `node tools/xxx-test.js` 跑。
- 断言格式固定，输出 `PASS | 用例` / `FAIL | 用例 | 附值`，最后一行 `合计 N 通过 / M 失败`，并 `process.exit(fail ? 1 : 0)`。
- 端到端自检脚本（`tools/cloud-node-test.js`、`tools/panel-bounds-test.js`、`server/smoke.js`）同样可直接跑，不需要装依赖。
- 改完至少做一次：`node tools/<相关>-test.js`；涉及界面就 `npm start` 亲眼看一眼，或 `npm start -- --shot=<path> --mood=<状态>` 截图核对。

---

## 10. 交互方式（AI 怎么和用户配合）

1. **用大白话说**：解释和结论都用中文口语，少堆专业名词；要说清"改了什么、为什么、怎么验证"。
2. **先给原因再动手**：像源码注释那样，先说清问题根因（例如"公共桌面只有移出权限，所以吐不回来"），再改代码。
3. **改动最小化**：只动和需求直接相关的文件与行；不顺手重构、不换写法、不重排代码、不加"顺便优化"。
4. **不自作主张加东西**：不引入依赖、不升级 Electron、不新建 `.md` 文档、不加抽象层/配置开关、不新增 `package.json` 脚本（除非用户明确要）。
5. **模糊需求先问**：涉及"要不要动桌面文件""要不要动云端存档""要不要改数值规则"这类有代价的操作，先确认边界再写。
6. **改配置/协议要两边一起改**：`preload.js` 加方法 → `main/index.js` 加 handler → 渲染层调用，三处齐活；`SYNC_FIELDS` 改白名单 → 服务端 `MAX_SAVE` 与字段校验一起看。
7. **保留原因注释**：修 bug 时把"为什么之前错、现在为什么对"写进注释或提交说明（现有代码里大量这种记录，例如弃用 `attrib +h`、弃用 WorkBuddy 云 SDK 的原因）。
8. **提交前自检**：
   - 每文件首行 `'use strict';`，2 空格、单引号、分号齐全；
   - 注释是中文且解释"为什么"；
   - 新增字段已进 `DEFAULTS` 且明确是否需要同步；
   - 失败路径有中文提示和兜底，没有静默丢数据；
   - 没有新增依赖、没有残留调试 `console.log`（要留就走 `logLine(tag, msg)`）；
   - 跑过对应测试或启动验证过。

---

## 11. 明确的禁区

- 不把 `--no-sandbox`、关硬件加速、`contextIsolation` 这些启动/安全开关"优化"掉——它们是本机能跑起来的前提（原因见 `bootstrap.js`、`main/index.js` 顶部注释）。
- 不用 `attrib +h` 之类"看起来隐藏了"的手段代替真实移动/还原。
- 不把宠物窗口当成设置面板（历史上导致"宠物跳到右下角"，已改独立窗口）。
- 不静默丢存档、不覆盖用户文件、不在未确认时操作桌面或删除任何东西。
- 不引入 TypeScript、打包器、UI 框架、状态管理库、动画库、ORM；服务端不引入数据库。
- 不在注释、日志、界面里出现 token、密码、完整路径以外的隐私信息。
