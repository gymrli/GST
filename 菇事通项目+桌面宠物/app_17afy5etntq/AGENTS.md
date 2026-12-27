# 壹朵蘑菇 办公系统（菇事通）· AI 项目入口

> **这是给 AI 助手 / 新会话的唯一入口文档。新会话请先读完本文，再按需读 `AI_HANDOVER.md` 与 `docs/` 下对应文档。**
> 最后更新：2026-12-27（对应源码版本 0.3.166）· 维护人：小李
> 旧的「岗位评定流程图」原型文档已归档到 `docs/archive/`，与当前项目无关，不要参考。

---

## 0. 三句话认识项目

1. **是什么**：食用菌（鹿茸菇 / 双孢菇）生产管理工作台 —— 智能考勤、阶段计件、鲜菇采收、总工资核算、满勤评优、人员档案、生产监测看板、生产申购、AI 助手、企业通知等。
2. **形态**：一套前端代码（React 19 + Vite 6 + TypeScript + Tailwind + shadcn/ui），同时产出 **Electron 桌面客户端** 与 **网页端**；仓库内另有 **微信小程序**（原生）、**云端 OCR 微服务**、**Excel 工具插件**、**桌面宠物**（独立目录、独立规范）。
3. **后端**：云端阿里云 ECS 上的 Express + MySQL（`https://api.liyuancan.cn`，`/opt/app-server`）。客户端业务数据以「按 `data_type` 反复上传全量快照」的方式存在 `client_data` 表（只追加，不更新不删除）；另有 NestJS 移动后端 `/opt/mogu-api`（`/mapi/`）。仓库内 `update-server/` 只是本地/轻量更新分发 + 简化数据 API（默认不启用数据 API）。

对外名称固定为 **壹朵蘑菇 办公系统**（中间一个空格）；客户端安装包名 `MushroomTool-V{x.y.z}.exe`（旧文档里的 `菇事通V{x.y.z}.exe` 已过时）。

---

## 1. 文件在哪（"我要 X 去哪里找"速查表）

### 1.1 仓库与源码

本仓库（git，`main`）根目录结构：

| 内容 | 路径（相对仓库根） | 说明 |
|---|---|---|
| **桌面端 + 网页端（主工程）** | `菇事通项目+桌面宠物/app_17afy5etntq/` | Electron + Vite + React + TS；下文 `src/`、`electron/`、`scripts/`、`docs/` 均相对此目录 |
| 微信小程序（原生） | `菇事通项目+桌面宠物/菇事通-小程序项目/` | 公共模块在 `utils/`，项目档案见 `小程序项目档案.md` |
| 云端 OCR 微服务 | `菇事通项目+桌面宠物/cloud-ocr/` | Ubuntu / systemd 版（RapidOCR），部署在 ECS `8.160.172.34`，细节见该目录 `README.md` |
| Excel 工具源码 | `菇事通项目+桌面宠物/excel-sql-工具源码/` | VBA/Python 插件，与主工程无关 |
| 桌面宠物（核灵 / 菌灵） | `菇事通项目+桌面宠物/内核源码/` | 独立项目、独立规范，**动前先读该目录自己的 `AGENTS.md`**；0.3.152 起已不进客户端安装包 |
| 优化结果报告 | `菇事通项目+桌面宠物/2026年12月26日优化结果报告.md` | 最近一次只读排查 + 定点修复记录（更新服务器安全/数据库/交互） |

> 原始开发机上的工作目录可能是 `E:\工作台源码\app_17afy5etntq` 或 `G:\工作台源码\app_17afy5etntq`，以**当前仓库根**为准。

### 1.2 主工程目录结构（`app_17afy5etntq/`）

```
src/                      前端（React 19 + TS）
├── app.tsx               路由表：MAIN_PAGES（模块级常量）+ 独立窗口 float/* 路由 + 钉钉回调
├── index.tsx             入口（Provider 层级 + 样式，勿改）
├── pages/                页面模块（21 个目录/文件，见 2.1）
├── components/           通用组件（Layout / ConfirmDialog / ui(shadcn) / ai / ops / hrm / float / layout / skeletons）
├── services/             业务逻辑与数据层（100+ 文件，按职责分组见 2.3）
├── data/                 静态数据与纯函数（人员、HRM 列、阶段计件、申购、协议等）
├── hooks/                自定义 Hooks（页面状态、列设置、权限、刷新、会话、预加载…）
├── context/              AppDataContext / PersonnelContext / ProductionContext / BsmContext
├── utils/                工具（日期解析、后台计算、表格导航、样式化导出、性能指标…）
├── lib/                  基础库（cn、platform、deviceDetect、dateFormat、formFieldGuard）
└── config/               dingtalk.ts 等配置
electron/                 Electron 主进程（TS → electron-dist/）
├── main.ts               窗口/菜单/托盘/自动更新/本地服务/文件与 Excel/备份/钉钉/浮窗/IPC
├── preload.ts            contextBridge 暴露 window.electronAPI（白名单）
├── aiProxy.ts            AI 助手流式对话代理（ai-chat-start / abort / event）
├── authApi.ts            主进程取 Token（net.fetch 优先，避开代理/证书问题）
├── dingtalk.ts           钉钉 OAuth / 通讯录 / 考勤 IPC
├── secrets.ts            启动口令（敏感，勿外传、勿写进文档）
├── webPatch.ts           网页资源热更新补丁
└── seed-data/            首次启动种子数据（历史 localStorage）
update-server/            本地/轻量更新分发服务器（Node http + better-sqlite3 可选）
├── server.mjs            静态更新文件（:8000）+ /api/* 懒加载 + Range/缓存/安全
├── api.mjs               数据上传/日志/注册/启动口令等简化 API
├── db.mjs                SQLite（client_data / edit_module_record / user_account 等）
└── auth.mjs / test-auth.mjs / publish.mjs
ocr-service/              本地 OCR 微服务参考实现（FastAPI + PaddleOCR；线上云端用 cloud-ocr）
shared/                   共享层（mogubak-contract.ts 备份包契约、capabilities、static）
migrations/               云端 MySQL 增量 SQL（带回滚注释）
scripts/                  开发/构建/发版脚本（dev.mjs、electron-build.mjs、release.mjs、ui-audit.mjs、win/ 等）
docs/                     架构 / PRD / 方案 / 报告 / 历史 QA 脚本（见第 5 节）
gushitong-user-guide/     独立帮助文档静态页；应用内帮助在 src/components/HelpDialog.tsx
dev-login.html            UI 走查免登录辅助页（开发用）
```

### 1.3 线上运行时（云端阿里云 ECS，单机）

| 内容 | 位置 / 说明 |
|---|---|
| 云服务器 | 阿里云 ECS `8.160.172.34`，Tailscale `100.71.118.3` |
| 公网静态 / 下载 / 更新 | `https://liyuancan.cn`（nginx 静态根 `/opt/nginx/html`：`/mogu/` 网页端、`/updates/` 安装包与 `latest.yml`、`/downloads/`、`/manifest/`、`/app-mobile/`） |
| 数据接口 | `https://api.liyuancan.cn`（nginx 按 Host 分发：`/api/` → 3000、`/mapi/` → 3100） |
| 桌面后端 | `/opt/app-server`（Express，127.0.0.1:3000，systemd `app-server`） |
| 移动后端 | `/opt/mogu-api`（NestJS + Prisma，127.0.0.1:3100，systemd `mogu-api`） |
| OCR 微服务 | `mogu-ocr`（systemd，127.0.0.1:8100，仅回环），由 app-server 运算链路调用 |
| 数据库 | MySQL `client_service`，业务运行账号 `mogu_app` |
| 环境变量 | `/etc/app-server.env`（600，root）：`DB_*`、`API_KEY`、`DATA_API_KEY`、`DATA_API_AUTH`、`FIELD_ENC_KEY` 等 |
| nginx 配置 | `/etc/nginx/sites-enabled/mogu` |
| SSH | 仅密钥登录（命令见 `AI_HANDOVER.md` §0） |

> 旧的 Windows 本机部署（`D:\app-server`、`D:\nginx`、`D:\mysql`、`D:\ocr-service`、`http://127.0.0.1:3000`）是**迁移前的历史环境**。`scripts/release.mjs` 的 `deploy` / `web` 仍写 `D:/nginx`，云端生产不要直接用它。

### 1.4 "我想…" 速查

| 我想… | 去哪 |
|---|---|
| 改页面 / 交互 | `src/pages/<模块>/`；侧边栏分组在 `src/components/Layout.tsx`，路由在 `src/app.tsx` |
| 改业务计算 / 口径 | `src/services/`（计算类见 2.3）+ `src/data/`；改前先读 `AI_HANDOVER.md` 里的历史口径 |
| 改接口 / 后端 | 云端 `/opt/app-server`（不在本仓库）；本地轻量后端在 `update-server/` |
| 改桌面端能力 / IPC | `electron/main.ts` + `electron/preload.ts`（两边必须成对加） |
| 改更新 / 发布 | `scripts/release.mjs`（`build` / `cloud` / `publish`）、`update-server/publish.mjs`，流程见 4.3 |
| 改 OCR | 客户端 `src/services/ocr*.ts`、`remoteComputeApi.ts`；服务端 `菇事通项目+桌面宠物/cloud-ocr/`（线上）或 `ocr-service/`（参考实现） |
| 改小程序 | `菇事通项目+桌面宠物/菇事通-小程序项目/` |
| 改桌面宠物 | `菇事通项目+桌面宠物/内核源码/`（先读该目录 `AGENTS.md`） |
| 看历史业务口径 | `AI_HANDOVER.md`（权威交接，逐轮追加） |
| 看最近一次优化 | `菇事通项目+桌面宠物/2026年12月26日优化结果报告.md` |
| 看部署方案 | `docs/双服务器主备部署方案.md`（**历史方案，当前已暂停**，见第 3 节） |

---

## 2. 源码结构与分层（按现有代码）

### 2.1 路由与页面

- `src/app.tsx` 的 `MAIN_PAGES`（**必须模块级**）由 `KeepAliveRoutes` 统一挂载（`maxCached={20}`），切页只切显示、不卸载；页面元素都包在 `SafeRoute`（`RouteErrorBoundary` + `Suspense`）里。
- 独立窗口路由（无 Layout 外壳）：`float/attendance-query`、`float/task-memo`、`float/bsm-attendance-query`、`float/bsm-task-memo`、`float/ai-assistant`；钉钉回调 `callback/dingtalk`（一次性，离开即卸载）。
- 页面目录：`AttendancePage`（智能考勤 + 加班/微信群解析）、`StageProductionPage`（阶段计件，`sections/` 下 12 个区块）、`TotalWagePage`（工资核算，含 `PayslipDialog`、`MonthlyTimedCalcPage`、`totalWageCalc.ts`、`wageColumns.ts` 等）、`PieceworkPage`、`PersonnelPage`、`DashboardPage`、`ProductionMonitorPage`、`DigitalManagementPage`、`AttendanceRewardPage`（满勤评优）、`PurchasePage`（申购计划）、`CompanyNoticePage`、`OpinionBoxPage`、`HRMPage`（`TalentPool` / `EmployeeManagement`）、`ProjectLabPage`、`ExcelFunctionsPage`、`AiAssistantPage`、`SettingsPage`、`MaintenancePage`、`FloatWindowPage`、`NotFoundPage`、`DingTalkCallbackPage`。

### 2.2 侧边栏分组（`src/components/Layout.tsx` 的 `NAV_GROUPS`）

| 分组（groupId） | 条目 |
|---|---|
| 鹿茸菇生产部（`lr_production`） | 人员信息、智能考勤、阶段计件、工资核算、满勤评优、出勤查询（独立窗口）、任务记录（独立窗口）、生产监测（监测看板 / 数字化管理）、企业通知（通知管理 / 意见管理）、生产申购计划（申购计划） |
| 双孢菇生产部（`bsm_production`） | 人员信息、智能考勤、出勤查询（独立窗口）、任务记录（独立窗口）、产能数据、数据分析（看板分析） |
| HRM管理（`hrm`） | 意向人才库、员工管理 |
| 功能试验室（`lab`） | 项目实验室、表格函数 |
| 固定入口 | AI 助手（HRM管理 下方，页面 `/ai-assistant`，权限 area `ai-assistant`） |

- 权限按 area / group 判定（`src/services/rolePermissions.ts`）；**显示层级与权限分组可以不同**（如意见管理挂在鹿茸菇生产部下，权限仍按 `company_notice` 组判定）。
- 双孢菇数据与鹿茸菇完全隔离（`bsm_*` 存储键 + `BsmContext` / `BsmDataProvider`）。

### 2.3 `src/services/` 职责分组（100+ 文件）

| 类别 | 代表文件 |
|---|---|
| 服务器 / 同步 / 网络 | `serverApi.ts`（通道与基础地址）、`netStatus.ts`、`dataSyncService.ts`、`incrementalSyncService.ts`、`changeAutoUpload.ts`、`idleAutoSync.ts`、`conflictDetector.ts`、`dataMerge.ts`、`dataRevision.ts`、`dataVerification.ts`、`consolidatedData.ts`、`appKey.ts`、`clientIdentity.ts` |
| 本地存储 / 备份 | `indexedDB.ts`、`localJsonStorage.ts`（压缩 + LRU）、`storageAdapter.ts`、`userScopedStorage.ts`、`userStorageManager.ts`、`userSessionStore.ts`、`sessionKey.ts`、`userDataBackup.ts`、`fullBackup.ts`、`mogubak.ts`、`userDataReset.ts`、`readonlyDataBridge.ts` |
| 权限 / 只读 / 会话 | `authService.ts`、`rolePermissions.ts`、`readonlyMode.ts`、`readonlyEnforcer.ts`、`settingsService.ts` |
| 考勤 / 计件 / 工资计算 | `subsidyCalc.ts`、`stageWagePerHour.ts`、`performanceSettings.ts`、`attendanceReward.ts`、`frontCost.ts`、`perfDeduction.ts`、`laborCost.ts`、`totalWageCalc.ts`、`stageLaborCost.ts`、`averageYield.ts`、`baggingDailyPlan.ts`、`harvestPlan.ts`、`teamLeaderWage.ts`、`performanceCalc.ts`、`dryOutput.ts`、`stageDayGeneration.ts`、`stageDayCleanup.ts`、`stageDataService.ts`、`stagePieceCheck.ts`、`harvestPieceCheck.ts`、`harvestAbSplit.ts`、`temporaryLeader.ts`、`leaderBaseExclusions.ts`、`leaderRoleResolve.ts`、`absenceRule.ts`、`noOutputTimed.ts`、`dutyDisplay.ts`、`dutyInfoBuild.ts`、`dutyRanges.ts`、`lendingRecords.ts`、`payslip.ts`、`monthPlanManual.ts`、`planChain.ts` |
| Excel / 导入导出 | `attendanceExcelFormat.ts`、`employeeReportExport.ts`、`excelHistory.ts`、`excelPreserve.ts`、`excelSync.ts`、`hrmExcelService.ts`、`personBatchParser.ts`、`personStatusParser.ts`、`personRegisterService.ts`、`batchEmployeeEdit.ts`、`groupDuplicates.ts` |
| AI 助手 | `aiAssistant.ts`（模型配置/校验/`testAiModel` 连通性测试/流式与工具调用）、`aiTools.ts`（只读本机工具）、`aiLearning.ts`（学习记忆） |
| OCR / 远程计算 | `ocrService.ts`、`hrmOcrService.ts`、`roomOcr.ts`、`ocrComputeBridge.ts`、`computeDispatcher.ts`、`remoteComputeApi.ts`（`/api/compute/sync`） |
| 其它 | `appInit.ts`、`themeService.ts`、`versionCheck.ts`、`logCollector.ts`、`operationLog.ts`、`taskMemo.ts`、`floatWindowBridge.ts`、`companyNotices.ts`、`opinionBox.ts`、`dingtalkAuth.ts`、`dingtalkMapping.ts`、`panelCatalog.ts` / `panelCatalogMerge.ts`、`navOrder.ts`、`pieceworkColSettings.ts`、`totalWageCustomColumns.ts`、`projectLabStore.ts`（+ `projectLab/`）、`opsApi.ts` / `opsDataViewer.ts` / `opsView.ts`、`roomCards.ts`、`monitorSnapshot.ts`、`monitorStats.ts`、`multiYearFileService.ts`、`capacityCache.ts`、`positionNameOptions.ts`、`positionBackfill.ts`、`stagePieceworkNames.ts`、`stageQtySource.ts` |

### 2.4 Electron 主进程（`electron/`）

- 单实例锁 + `disable-gpu-sandbox`（见 `main.ts` 顶部注释，**勿改成 `no-sandbox`**）。
- `preload.ts` 通过 `window.electronAPI` 暴露白名单：本地文件/Excel 读写（`readExcelFile` / `writeExcelFile` / `writeExcelPreserveFormat` / `saveExcelAs`）、备份包（`saveBackupFile` / `importBackupFile` / `fullBackup*`）、自动更新（`checkForUpdates` / `installUpdate` / `onUpdateMessage`）、Token（`getAuthToken` / `refreshAuthToken` / `verifyStartupSecret`）、`httpProxy`（绕 CORS）、浮窗（`float-window-open` 等）、钉钉（`dingtalk.*`）、AI 流式（`ai-chat-start` / `ai-chat-abort` / `ai-chat-event`）、日志、系统通知、空闲秒数、下载客户端。
- 自动更新：`electron-updater`，默认更新源 `https://liyuancan.cn`（自动补 `/updates`，读 `latest.yml`）；`%APPDATA%\菇事通\updates` 是所有安装实例共享的更新目录（主进程内置 update-server 也用它，端口 8000）。
- 安全基线：`contextIsolation`、`nodeIntegration: false`；`httpProxy` 与 AI 代理有发送者白名单；**新增 IPC 必须同时改 `preload.ts` 并加发送者校验**。

### 2.5 数据与存储

| 数据 | 位置 |
|---|---|
| 主业务（人员/考勤/计件/配置） | IndexedDB `mogu_app_data[_u{uid}]` |
| 耗材申购 / 物资库 | 独立 IndexedDB `mogu_purchase_data[_u{uid}]`（store `items` / `catalog`） |
| 用户级 localStorage 键 | `userScopedStorage.ts` 的 `USER_SCOPED_KEYS`（新增键需同步 `BACKUP_ITEMS` 与 `readonlyDataBridge`） |
| 云端 | MySQL `client_service.client_data`（按 `data_type` 全量快照追加）+ `operation_log` / `data_access_audit` / `ai_learning_notes` 等（增量 SQL 在 `migrations/`） |
| 备份包 | `.mogubak`（zip，契约在 `shared/mogubak-contract.ts`）；全量备份默认目录 `文档\菇事通全量备份` |
| Electron 本地文件 | `app.getPath('userData')` 下：`auth-token.json`、`update-config.json`、`float-window-bounds.json`、`logs/`、`Local Storage/` |

> 新增大块数据请用**独立 IndexedDB**，不要往主库塞：主库升版本时若别的窗口持有旧连接，`openDB` upgrade 会 blocked（历史事故）。

---

## 3. 部署现状与服务端（2026-12 更新）

- **生产 = 阿里云 ECS 单机**（`8.160.172.34`）。客户端通道优先级（`src/services/serverApi.ts`）：
  1. `https://api.liyuancan.cn`（公网直连，首选）
  2. `http://100.71.118.3`（Tailscale，需登录 tailnet）
  3. `https://cqjxsc.tailf71302.ts.net`（旧 Funnel，限速兜底）
  可用通道记在 `localStorage: mogu_active_server_base_v1`，下次启动优先复用。
- 静态 / 下载 / 更新域名：`https://liyuancan.cn`。**主域只有静态文件、没有 `/api`**；主进程 `authApi.ts` 会自动把主域请求换成 `api.liyuancan.cn`。
- **办公室主机 `jianji1`（`100.66.112.90`）已暂停**：`MIRROR_UPLOAD_ENABLED = false`，客户端不再向它上传。`docs/双服务器主备部署方案.md` 是历史方案；恢复双机需重新评审并把开关改回 `true`。
- 安全加固已落地（详见 `AI_HANDOVER.md` §3）：SSH 仅密钥 + fail2ban、DB 最小权限 `mogu_app`、数据端点 `x-app-key`（`DATA_API_AUTH=soft`，切 `strict` 前要确认桌面/手机/小程序都已升级）、nginx 限流 + 真实 IP + 64m 上传上限、扫码登记手机号/身份证列级 AES 加密（`FIELD_ENC_KEY`，**丢钥不可恢复**）、全量下载审计。
- 本地 `update-server/`：更新分发 + 简化数据 API；**未设置 `MOGU_UPDATE_DATA_API=1` 时数据端点返回 503**，且注册响应/错误码契约与云端后端不一致（见 2026-12-26 报告 §2.1），不要把它当生产后端。

---

## 4. 常用命令

### 4.1 开发与校验

```bash
npm install                    # 会执行 prepare → 注册 .githooks pre-commit（跑 npm run lint）
npm run dev                    # Vite dev（scripts/dev.mjs，端口 8001，日志写 logs/）
npm run electron:dev           # 同时起 dev + Electron
npm run typecheck              # = tsc -p tsconfig.app.json（改完前端必跑）
npm run lint                   # typecheck + eslint src
npm run ui:audit               # scripts/ui-audit.mjs
```

- ⚠️ 根 `tsconfig.json` 是 references-only（`files: []`），`tsc -p tsconfig.json` 会空跑通过，**不能用它代替** `npm run typecheck`。
- ⚠️ pre-commit 钩子会跑 `npm run lint`；紧急绕过用 `SKIP_GIT_HOOKS=1` 或 `git commit --no-verify`。

### 4.2 构建与打包

```bash
npm run electron:build         # vite build → dist/ + tsc -p tsconfig.electron.json → electron-dist/
npm run electron:package       # electron:build + electron-builder（产物在 release/）
npm run package                # typecheck + electron:package
npm run build                  # = bash scripts/build.sh（平台模板构建，产出 dist/output*，非日常用）
```

- `electron-builder` 产物：`release/MushroomTool-V{x.y.z}.exe`（+ `.blockmap`、`latest.yml`）。
- 若出现 `emptyDir` 批量删除保护，先备份/移走旧的 `win-unpacked`（见 `AI_HANDOVER.md` §4）。
- 发版前看 `docs/release-checklist.md`（其中的 `D:/nginx` 与 `.test-passed` 门禁是**本机 Windows 历史流程**，云端发布不走它）。

### 4.3 发布 / 部署（云端流程，细节以 `AI_HANDOVER.md` §21 为准）

```bash
# 1) 版本号：改 package.json version（当前 0.3.166），typecheck 必过
npm run typecheck
# 2) 构建
npx vite build --outDir dist --emptyOutDir
npx tsc -p tsconfig.electron.json
# 3) 打包（或 npm run electron:package）
npx electron-builder
# 4) 发布安装包到云端（POST /api/admin/publish，不走 OSS；或 scp 到 /opt/nginx/html/updates/）
node scripts/release.mjs cloud --changelog "..."
```

- `node scripts/release.mjs <build|publish|cloud|oss|deploy|web|all>`：`build` 升 patch 并打包；`publish` 写本机 `D:/nginx/html/downloads` 与 `%APPDATA%/菇事通/updates`；`cloud` 直传云服务器；`deploy` / `web` 只写本机 `D:/nginx`（**迁移前流程**）。
- 云端网页端发布：把 `dist/` 覆盖到 `/opt/nginx/html/mogu`，并同步 `updates/web/latest.json`、`downloads/web/latest.json`、`manifest/latest.json` 与 `client_service.app_versions`（含备份/回滚步骤，见 `AI_HANDOVER.md` §21）。
- `scripts/release.mjs` 内含管理接口 Key 默认值（敏感，勿外传、勿复制到文档）。

### 4.4 本地更新服务器 / 鉴权测试

```bash
npm run update:server                          # node update-server/server.mjs（默认 :8000，可用 UPDATE_SERVER_PORT 覆盖）
MOGU_UPDATE_DATA_API=1 npm run update:server   # 开启内置数据 API（需自备 better-sqlite3）
node update-server/test-auth.mjs               # 更新服务器鉴权单测（25 项）
```

### 4.5 运维与查数据（云端）

```bash
curl -s https://api.liyuancan.cn/api/health            # 健康检查
ssh -i <key> root@8.160.172.34                         # 仅密钥登录（命令见 AI_HANDOVER.md §0）
systemctl status app-server mogu-api mogu-ocr nginx    # 服务状态
mysql -u mogu_app -p client_service -e "SELECT ..."    # 口令在 /etc/app-server.env
```

- 改云端 `/opt/app-server/routes/*.js` **必须重启 `app-server`** 才生效；纯前端改动不需要。
- 本机 curl 如有代理环境变量，需加 `--noproxy '*'`。

---

## 5. 文档索引（按需读，别全读）

| 文档 | 讲什么 | 什么时候读 |
|---|---|---|
| **`AI_HANDOVER.md`** | 权威交接：功能清单、数据存储、安全加固、已知隐患、逐轮变更与发版/部署/回滚记录 | **动任何代码前先读相关章节**；每轮迭代末尾追加一节 |
| **`菇事通项目+桌面宠物/2026年12月26日优化结果报告.md`** | 更新服务器安全/数据库/交互优化与遗留风险 | 动 `update-server/`、确认交互、做性能优化时 |
| `docs/接口清单-本地更新服务器与线上后端-20261227.md` | 每个 `/api/*` 的归属服务器、契约差异与维护约定 | 改接口 / 联调 / 排查「本地服务器为什么不通」时 |
| `docs/双服务器主备部署方案.md` | 双机主备 + 内网加速方案（**历史，已暂停**） | 讨论恢复双机 / 网络拓扑时 |
| `docs/数据同步链路优化方案.md` | 大快照压缩 / 分模块实测结论 | 改上传下载链路时 |
| `docs/桌面端形态与计算架构评估.md` | 伪客户端 vs 打包客户端、本地算 vs 服务端算 | 讨论客户端形态时 |
| `docs/架构设计-OCR微服务-20260930.md`、`菇事通项目+桌面宠物/cloud-ocr/README.md` | OCR 微服务架构与部署 | 动识别功能时 |
| `docs/UI优化方案-交互与视觉-20261218.md` | 交互/视觉盘点与分期方案（仅方案） | 做 UI 迭代时 |
| `docs/PRD-v0329优化-20261018.md`、`docs/架构设计-v0329优化-20261018.md` | 实验室表格 / 表头 / HRM 等增量需求 | 查功能来由时 |
| `docs/PRD-阶段计件生成逻辑与总工资核算-增量-20261004.md`、`docs/增量规格-生成口径严格化与考勤清理-20261004.md` | 计件生成与工资核算口径 | 动计件 / 工资计算时 |
| `docs/release-checklist.md` | 发版人工测试清单（本机历史流程） | 发版前 |
| `README.md` | 前端脚手架约定（目录、导入别名、主题变量） | 新增页面/组件时 |
| `docs/archive/` | 历史归档；`docs/archive/qa-scripts/*.cjs` 是**静态源码断言脚本**（历史冒烟用，不是产品代码） | 一般不用，可参考回归思路 |

---

## 6. 不可改的标识

| 项 | 当前值（以 `package.json` / `electron/main.ts` 为准） |
|---|---|
| 对外名称 / productName | 壹朵蘑菇 办公系统 |
| 扫码 H5 名称 | 壹朵蘑菇入职登记表 |
| appId | `com.example.position-eval` |
| executableName | `MoguAdmin` |
| artifactName | `MushroomTool-V${version}.exe`（旧文档写的 `菇事通V${version}.exe` 已过时） |
| 自动更新源 | `https://liyuancan.cn/updates`（`build.publish.url`） |
| 共享更新目录 | `%APPDATA%\菇事通\updates`（`SHARED_DATA_DIR = appData/菇事通`） |
| 数据接口主域 | `https://api.liyuancan.cn`（`serverApi.ts`） |
| 静态 / 支付条主域 | `https://liyuancan.cn`（含 `/payslip/`） |

改了会导致自动更新断链、用户数据/更新目录丢失，或桌面/手机/小程序三端同步错位。

---

## 7. 高频坑（都是踩过的）

### 构建 / 部署 / 提交
- 类型检查只有 `npm run typecheck` 有效（见 4.1）；pre-commit 会跑 lint。
- 自动更新清单与安装包必须同名同版本；已发布版本号不要复用（运行期崩溃不能覆写同版本，必须发下一个 patch）。
- 云端主域 `liyuancan.cn` **没有 `/api`**，接口必须走 `api.liyuancan.cn`。
- 旧脚本里的 `NODE_OPTIONS=` 前缀、`D:/nginx` 路径、`.test-passed` 门禁都属于迁移前的本机流程，别照搬到云端。
- 发布后旧页面由 `versionCheck.ts` 提示刷新（`dist/version.json` 由 Vite 构建插件生成）。

### 前端
- 路由切换**禁止"延迟换内容"过渡**（连点白屏）。
- chunk 加载失败走 `vite:preloadError` → 自动刷新（60s 冷却）；页面级异常由 `RouteErrorBoundary` 兜底。
- Keep-Alive：主页面收在单一 `<Route path="*">`，`MAIN_PAGES` 必须在 `app.tsx` **模块级**；`maxCached={20}`。
- `ui/label.tsx` 无 `htmlFor` 时渲染 `<span>`；原生 `<input>` 由 `formFieldGuard.ts` 补 id。
- sticky 冻结列以**滚动容器的 padding box** 为基准，容器有左内边距会穿透。
- 破坏性操作统一用 `confirmAction`（`src/components/ConfirmDialog.tsx`，宿主挂在 `Layout.tsx`），不要再用原生 `confirm` / `prompt`；2026-12-27 起部门删除、员工离职、生育室一键清除的直用 `AlertDialog` 也已收敛到 `confirmAction`（剩余直用只用于「选日期」这类输入型弹层）。
- 双孢菇与鹿茸菇数据完全隔离（`bsm_*` 键 / `BsmContext`），改共享组件时注意两套数据源。
- 新增用户级 localStorage 键要同步三处登记：`userScopedStorage.ts` 的 `USER_SCOPED_KEYS`、`BACKUP_ITEMS`、`readonlyDataBridge`。
- `localJsonStorage` 只压缩白名单键；解压缓存已改为 LRU（24 条 / 8M 字符），别再改回无界 Map。
- Tailwind 统一走 **v3**（`tailwindcss ^3.4.19` + `postcss.config.mjs` + `tailwind.config.js` + `tailwindcss-animate`）；2026-12-27 已移除未使用的 v4 包（`@tailwindcss/postcss`、`@tailwindcss/vite`、`tw-animate-css`、`lightningcss`），别再引回；`package-lock.json` 仍是旧版，需在有依赖的环境执行一次 `npm install --legacy-peer-deps` 刷新。

### 后端 / 网络
- 数据端点 App Key：`x-app-key`（`src/services/appKey.ts`）；`DATA_API_AUTH=soft` 切 `strict` 前必须确认桌面/手机/小程序都已升级。
- `client_data.upload_time` 是 varchar 存 ISO 字符串，SQL 做时间比较要 `CAST(REPLACE(SUBSTRING(t,1,19),'T',' ') AS DATETIME)`。
- `client_data.payload` 整包仍是明文 JSON（含身份证/手机号/工资），列级加密只覆盖扫码登记表；改加密要三端一起改。
- 本地 `update-server` 只是「更新分发 + 简化数据 API」，不是线上后端替代；登录/注册响应 2026-12-27 已与前端契约对齐，其余端点归属与缺口见 `docs/接口清单-本地更新服务器与线上后端-20261227.md`，联调先确认打的是哪个后端。
- 本机 curl **必须加 `--noproxy '*'`**（如有代理环境变量）。
- 钉钉 ClientSecret 等密钥在源码/配置里，注意不要外传；PC 首页配置在 `src/config/dingtalk.ts`。

### 工具环境（Windows）
- Git Bash 的 curl 读不了 `/tmp` 下 `--data @file`（会发空体）。
- PowerShell 常吞 stdout → 先 `Out-File` 再读。
- `sc.exe` 直调被沙箱拦；`tasklist` / `taskkill` 要用 `//FI` 双斜杠。
- `scripts/release.mjs` 的 robocopy 必须用全路径 `C:\Windows\System32\robocopy.exe`。

---

## 8. 给 AI 的工作约定

- **改动不自动 commit**，等用户确认。
- 先读 `AI_HANDOVER.md` 相关章节（业务口径、历史坑都在里面）再动手。
- 交付时给：改了什么、怎么验证、有没有风险。
- 数据类操作要有**备份 / 回滚方案**，并做回环验证。
- 说"已完成"前先实际跑一遍验证（至少 `npm run typecheck` / `npm run lint`；能跑脚本就真跑），不要凭推断。
- 涉及线上服务重启、发版、删文件，先说清楚影响再动手。
- 不新增第三方依赖（除用户明确同意）；不把密钥/口令写进文档或日志。
- 保持中文注释解释「为什么」，与现有代码风格一致（2 空格、单引号、分号）。
