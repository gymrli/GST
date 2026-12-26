# 菇事通 生产办公系统 — 增量架构设计 v0.1.989 → v0.1.990

| 项目 | 内容 |
|---|---|
| 基线版本 | 0.1.989（Electron + React 19 + Vite + TS + Tailwind + xlsx/exceljs） |
| 目标版本 | **0.1.990** |
| 上游文档 | `docs/increment-prd-v0.1.990.md`（许清楚） |
| 编写 | 架构师 高见远（Bob） |
| 说明 | 本文档全部落点函数与行号均已对照源码复核（2025 现场勘察） |

---

## 1. 实现方案总览（技术选型与关键决策）

### 1.1 B1 — 阶段计件日期卡顿：防抖 + 空闲时序化持久化

**根因复核**：`src/pages/StageProductionPage/StageProductionPage.tsx:55`
```ts
useEffect(() => { saveStagePieceworkRecordsV2(records); }, [records]);
```
`saveStagePieceworkRecordsV2`（`src/data/stagePiecework.ts:630-634`）在每次 records 变化时**同步** `JSON.stringify` 整个 V2 混合大数组并写 localStorage，阻塞日期切换的主线程。

**方案**（最小变更，不迁移存储介质）：
1. 新增通用工具 `src/utils/debouncedPersist.ts`：`createDebouncedPersist(fn, {delay=500})`，返回 `{ schedule, flush, cancel }`；内部用 `setTimeout(500)` 合并写入，真正执行时用 `requestIdleCallback`（降级 `setTimeout(0)`）把 stringify 排出交互帧。
2. `StageProductionPage.tsx:55` 改为 `persistRecords.schedule(records)`；组件卸载/`beforeunload` 时 `flush()`。
3. 附带修复：`:59-65` 的 `commonRecords`/`harvestRecords` 用 `useCallback(()=>{...})()` 立即执行，每次渲染都重新 filter——改为 `useMemo`（ SHOULD 项，属同一交互路径的渲染优化）。
4. 月度汇总 `calcMonthlySummary` / `MonthlySummaryTable` 已有 useMemo 链路，核对入参稳定性即可，不额外重构。

> 决策说明：**不**将计件 records 迁入 IndexedDB。PRD 的 MUST 是"不在交互路径同步序列化 + 防抖"，防抖 + idle 写已满足验收（200ms 切换、无 >100ms 长任务）；迁移介质属于 B2 范式推广，PRD 第 5 节明确"不外溢至其他数据域"。

### 1.2 B2 — 考勤数据 SSOT 化

**现状复核**（`src/components/Layout.tsx`）：
- `:215` `ATTENDANCE_STORAGE_KEY='personnel_attendance_data'`；`:480-484` 启动先读 localStorage setState；`:550-564` `reloadFromStorage` 异步用 IDB 覆盖 state（覆盖窗口）；
- `:829-832` 防抖写 IDB；`:870-879` `beforeunload` flush；平时**从不写** localStorage（陈旧）；
- `:729/:789/:927/:932` 为清空数据路径（同样写 localStorage）。

**方案（权威源切换的迁移策略，回应 PRD Q5）**：
1. **SSOT**：`attendance_records` 以 IndexedDB（storageAdapter → `indexedDB.ts`）为唯一事实源。
2. **加载门闩（loading gate）**：新增 context 状态 `attendanceReady: boolean`。启动只走 `reloadFromStorage(['attendance_records'])`；**删除** `:480-484` 的 localStorage 先行 setState（`loadFromLocalStorage` 中该段保留但仅在 `IDB 不可用` 的降级分支 `:814` 执行）。`attendanceReady=false` 期间：考勤页显示骨架屏并禁用编辑入口（写入函数入口处 guard + toast"数据加载中"）。
3. **镜像写**：`debouncedSave('attendance_records', ...)` 成功后，在**同一次 flush 内**同步写 localStorage 镜像（与 IDB 写共用一次 stringify，防抖 ≤2s）。这样镜像永不陈旧，降级路径/崩溃恢复可靠。→ 对 Q5 的结论：**保留镜像**（写而不读），废弃读取路径。
4. **flush 增强**：`beforeunload` 保留；新增每 30s 的兜底 `flushStorage()` 定时器（防抖窗口 ≤2s + 周期 flush，覆盖 Electron 强杀场景）；`flushStorage` 中先同步写 localStorage 镜像再触发 IDB 写（localStorage 写是同步的，强杀前最后一刻也能落地）。
5. **IDB 写失败告警**：storageAdapter 写入 catch 后经回调抛出，Layout 弹 toast"本地数据保存失败，请勿关闭程序并联系管理员"，**不**回读 localStorage 旧值展示。
6. **导入按日期粒度合并**（`AttendancePage.tsx:2053-2093`）：`handleImportOverwrite` 改为按 `${employeeId}|${date}` 键删除→替换（仅覆盖导入文件实际包含的 日期+员工），`handleImportAppend` 本身已是日期粒度，保留。
7. **服务器同步冲突提示**：同步链路（`incrementalSyncService` / `dataSyncService`，已有 `conflictDetector.ts`）在写 `attendance_records` 前逐条比对，同键不同值时**不静默覆盖**，收集冲突进入新组件 `AttendanceConflictDialog`（列出 员工/日期/本地值/服务器值，支持"全部保留本地/全部采用服务器/逐条选择"），用户确认后继续。

### 1.3 F1 — 前段 phase2 继承 phase1 昨日产能

**落点**：`src/pages/StageProductionPage/sections/StagePieceworkTable.tsx:233`
```ts
const effectiveDefaultQuantity = defaultQuantity > 0 ? defaultQuantity : autoHarvestDefault;
```
**方案**：
1. `src/data/stagePiecework.ts` 新增纯函数：
   ```ts
   getPrevDay(y, m, d): {year, month, day}            // Date 对象自然跨月/跨年
   getInheritedPhase2Default(map, y, m, d): number | undefined
   // = map[makeDefaultQuantityKey('phase1', prevDay)] ；值为正数才返回，否则 undefined
   ```
2. `StagePieceworkTable.tsx` 中 phase2 分支接入：
   `effectiveDefaultQuantity = 手动值 > 手动值 : (stageKey==='phase2' ? 昨日phase1值 ?? 0 : autoHarvestDefault)`。
   phase1 自身无上游继承、只存手动值，直接读 `defaultQuantityMap` 即为"生效产能"。
3. **取值细节（本设计结论）**：
   - phase1 昨日**无记录或值为 0** → 继承值视为空，phase2 默认产量为空、允许手动输入，输入框 placeholder 显示"无第一阶段昨日数据"；
   - **读取即计算、不做快照固化**（每次 render 由 map 派生），昨日补录/修改天然自动刷新——满足 PRD MUST；
   - 手动设置 phase2 后 `defaultQuantityMap['phase2|...']` 有值（>0），永远优先——与现有"手动优先"一致；
   - 单位问题：默认产量无单位元数据，phase1→phase2 沿用数值直传，不做袋/框换算（与 drying→harvest 联动口径一致）。
4. 来源标记（P2）：继承生效时在输入框包裹 `title="继承自第一阶段 YYYY-MM-DD（可手动覆盖）"`。

### 1.4 F2 — 一岗多人：共用产量 + 工资公式切换（含生效范围开关）

**公式变更**（`src/data/stagePiecework.ts:270-287` `calcPositionModeWage`）：
```
旧：单人单价 = 岗位单价 × multiHeadcount ÷ 当日出勤人数
新：单人单价 = 岗位单价 ÷ 当日出勤人数        // 去掉配置人数因子，总额守恒
```
保留签名，改为 `calcPositionModeWage(params & { formula?: 'v1' | 'v2' })`，缺省 `v2`；`formula:'v1'` 时走旧公式。

**生效范围（PRD Q1 未决，本设计默认 + 开关）**：
- 新增 localStorage key `stage_wage_v2_since`（值 `YYYY-MM-DD`）。升级后首次运行时若不存在则写入**当天**。
- 重算 useEffect（`StagePieceworkTable.tsx:162-201`）中：记录日期 ≥ `v2_since` → v2 公式；记录日期 < `v2_since` → **保持 v1 旧公式重算**（历史结果不变）。
- `PositionPriceSettings.tsx` 新增"工资公式"设置区：显示切换日期，提供单选【仅新日期生效（默认）/ 全量重算历史（选此则清空 v2_since，全部走 v2）】，供 Q1 拍板后一键切换；两个模式各自幂等。

**产量共用**：multiHeadcount 岗位同日多行共用同一默认产量，**改一处三行同步**——`StagePieceworkTable.tsx` 行内产量 onChange 处：若该行岗位 `isMultiHeadcountPosition`，则把产量同时写入同 `日期+岗位` 的所有非调休行，并分别按各自单位换算重算工资；默认产量输入框 `handleApplyDefaultToAll`（:236-254）已全行覆盖，行为不变。

### 1.5 F3 — 考勤月度明细 Excel 风格表格

**方案**：新组件 `src/components/ExcelStyleTable.tsx`（可复用、纯展示层）：
- Props：`columns`、`rows`（二维单元格渲染函数）、`stickyFirstCol?`、`showExcelHeaders?`、`emptyText?`；数据源仍是 `attendanceRecords` 派生的 `recordMap`，**不改任何取数/编辑/导出逻辑**。
- 视觉：单元格 1px `border-border` 网格（`border-collapse`）、表头 `bg-muted font-medium`、Excel 风格列标（A/B/C…）与行号列（可开关，默认开）、行 hover 高亮、点击选中描边。
- 性能：原生 `<table>` + `position:sticky` 表头/首列 + 对非可视行加 `content-visibility:auto`（CSS 层防 31天×全员 渲染回退）；**不引入虚拟滚动库**（月度维度规模 ≤ 数千单元格，够用；PRD 的虚拟滚动为 SHOULD，若实测不达标再补，避免新增依赖）。
- 替换点：`AttendancePage.tsx` 月度出勤/加班明细预览表（:3039 附近的原生 table）；筛选、编辑、导出、核对表入口原样保留。
- 单元格框选复制（PRD COULD/P2）：本版本不做，接口预留 `onCellMouseDown/Over` 扩展位。

### 1.6 F4 — 考勤 Excel 导入导出统一

**现状复核**：导出 `handleExportExcel`（:1446-1534）产出双行表头（第 1 行 `X月X日(周X)` + 第 2 行 `出勤/加班`，sheet 名"考勤表"）；导入 `handleImportFile`（:1908-2050）只认 `^(\d{4}-\d{2}-\d{2})_出勤$`。两者不匹配。

**方案（格式自动判别 + 隐藏元数据页）**：
1. **导出加标识（不动可见格式，满足"不变更范围 #4"）**：`handleExportExcel` 在工作簿追加隐藏 sheet `__mogu_meta__`（`!hidden:true`）：
   `{ type: 'mogu-attendance-export', version: 1, year, month, exportedAt }`。
2. **导入自动判别**（`handleImportFile` 重构出 `parseWorkbook(rows, workbook)`）：
   - 有 `__mogu_meta__` 且 type 匹配 → **系统格式**：从 meta 取 year/month，把第 1 行 `M月D日(周X)` + 第 2 行 `出勤/加班` 还原成完整日期列；符号映射直接复用现有 `statusInputMap`（导出用的 `● 出勤`/`◐ 半天`… 导入侧 :1900-1905 已有同名映射，天然闭环）；
   - 无 meta 但表头命中 `YYYY-MM-DD_出勤` 正则 → **旧模板格式**（原逻辑不动，向后兼容）；
   - 两者皆否 → toast 明确报错并展示两种期望表头示例，不产生任何数据变更。
3. **回写粒度**：`handleImportOverwrite/Append` 均按 B2 的 `employeeId|date` 粒度（见 1.2.6）。
4. **差异预览（SHOULD）**：解析完成后在导入模式对话框顶部显示"共 N 条：新增 X 条 / 覆盖 Y 条 / 员工未匹配 Z 人"，利用已有 `pendingImportRecords` 与现有记录求交即可，成本极低。
5. 抽公共常量/解析到 `src/utils/attendanceExcelFormat.ts`（新文件：sheet 名、meta 结构、表头判定、日期块解析），供导出与导入共用，避免 3886 行页面内再散落。

### 1.7 F5 — OCR 收归服务器

**方案（默认保留 tesseract.js 离线兜底，Q2 如拍板移除另出独立提交）**：
1. **统一入口改路由，不改调用点签名**：`src/services/ocrService.ts` 的 `recognizeImage()` 重写调度：
   ```
   recognizeImage(image, onProgress)
     → 远程优先：dispatchCompute('ocr_image', { image }, { timeout: 15000 })
        失败自动重试 1 次（computeDispatcher 已含"远程失败→本地回退"骨架）
     → 远程不可用：toast 提示"OCR 服务器不可用，已切换离线识别（精度可能下降）"
        → 本地 tesseract.js 兜底（保留现有 initOCR/preprocess 链路）
   ```
   这样 `MixingSterilization.tsx`（:146/:243）与 `hrmOcrService.ts`（:158）**调用代码基本不动**，仅状态展示函数适配：
   - `getOCREngineType()` 返回值扩展 `'remote' | 'local' | 'tesseract' | 'none'`；
   - `checkLocalOCRService` 保留（兜底健康检查）；新增 `checkRemoteOcrHealth()`（走 `serverApi.checkServerHealth` + `/compute` 健康探测）；
   - `recognizeStructure()` 全局无调用点（已 grep 验证）→ 标记 `@deprecated`，远程不可用时直接抛错。
2. **服务器端前置条件**：服务器计算服务需提供 `ocr_image` 任务（PaddleOCR，模型与客户端现用一致）；上线前用 Tailscale 连通性 + 试识别验证。客户端 `remoteComputeApi.computeSync` 超时从 30s 收敛为 OCR 场景 15s + 重试 1 次（dispatchCompute options 传入）。
3. **客户端拆除本地 PaddleOCR**：
   - `electron/main.ts`：删除 `startOCRService` 及 pythonPath 解析（:1096-1300）、IPC `ocr-service-start/stop/status`（:1670-1680）、启动调用（:2647）、退出清理（:2705-2715、:2743）、`local-asset` 协议中 tessdata/tesseract-core/tesseract-worker/ocr-service 分支（:2567-2590，保留协议本身若有其他用途——核查后仅 OCR 使用则整段删）；
   - `electron/preload.ts:35-37`：删除三个 OCR IPC 暴露；
   - `package.json build.extraResources`：移除 `tesseract`、`public/tessdata`、`ocr-service` 三项（预计减重 ~450MB）；
   - 兜底 tessdata 来源变为 CDN（`initOCR` 已有 CDN 回退分支），首次离线兜底需联网一次，文档注明。
4. `ServerManageDialog.tsx`：本版本前 grep 未发现其引用 OCR；如实现中存在 OCR 状态展示，一律改为 `checkRemoteOcrHealth()` 展示"远程 OCR：可用/不可用"。

### 1.8 F6 — 依赖移除清单（架构师验证结论）

| 依赖 | 验证结果（grep 全量） | 结论 |
|---|---|---|
| `better-sqlite3` | src/electron 均零 import | **移除**：package.json dependencies + `build.files` 中 4 条排除项 + `asarUnpack` 一并删除。安装包直接减重 ~27MB |
| `@lark-apaas/client-toolkit-lite` | src 零引用 | **移除**（devDep，影响 node_modules/安装耗时） |
| `@lark-apaas/coding-presets-react` / `coding-preset-vite-react` | **被工具链引用**：`tsconfig.app.json:2` extends、`eslint.config.mjs:2` import | **本版本保留**（移除需重写 tsconfig/eslint 预设，收益为零——它们是 devDep，不进安装包）。列入"后续优化" |
| `echarts` + `echarts-for-react` | 仅 `DashboardPage/AnnualBarChart.tsx:1` 使用 | **迁移后移除**：AnnualBarChart 改用 recharts 重写（单文件，图表形态保持），删除两依赖 |
| `recharts` | `StageCapacityPanel`、`ProductionStatsPanel` 在用；`components/ui/chart.tsx` 引用 recharts 但 **ui/chart.tsx 全局无 importer（死代码）** | **保留 recharts 为唯一图表库**；删除死文件 `ui/chart.tsx` |
| `tesseract.js` | 仅 `ocrService.ts:24` | 默认**保留**（F5 兜底）；若 Q2 拍板"彻底移除"，独立提交：删依赖 + ocrService 本地分支 + `local-asset` 残留 |

> 体积结论：安装包减重主体 = F5 extraResources（~450MB）+ better-sqlite3（~27MB），达标 PRD ≥400MB；devDep 清理不进安装包，只改善开发环境。`release/` 3.0GB 历史包由运维清理，不阻塞。

### 1.9 D1 — 编译→Web 部署→人工测试→打包 的发布门禁

**现状**：`scripts/release.mjs` 已有 `doDeploy()`（:206-246，dist→app-extracted→mogu→deploy-mogu.ps1→验证）。发布主流程（publish/package）目前不经过 deploy。

**方案**：
1. `release.mjs` 新增命令 `web`：`npm run typecheck && vite build && doDeploy()`（纯前端，不触发 electron-builder），完成后输出测试地址（`http://127.0.0.1/mogu/index.html`、局域网地址）+ 部署时间戳。
2. 打包门禁：`publish`/`package` 路径在打包前检查标记文件 `D:/nginx/html/mogu/.test-passed`（含本次构建版本号与时间戳，由测试人员通过页面/脚本或手工放置）；不存在则阻断并提示，紧急旁路开关 `--skip-test-gate`（打印醒目 WARN）。
3. `package.json` scripts 增加 `"deploy:web": "node scripts/release.mjs web"`；文档（docs/release-checklist.md，见 T01）给出人工测试清单模板（Q6 待业务方签署）。

---

## 2. 文件改动清单

> 标注：【改】修改 /【新】新增 /【删】删除。相对路径基于仓库根。

### 基础设施与发布（T01）
| 文件 | 改动 |
|---|---|
| 【改】`package.json` | version 0.1.989→0.1.990；新增 script `deploy:web`；（依赖增删见 §6，在 T01/T05 分步落地） |
| 【改】`scripts/release.mjs` | 新增 `web` 命令；publish/package 加测试门禁检查 + `--skip-test-gate` |
| 【新】`docs/release-checklist.md` | 人工测试清单模板（核心页面遍历 + 考勤/计件/OCR 回归项，Q6 待签署） |

### 计件数据层（T02：B1 + F1 + F2）
| 文件 | 改动 |
|---|---|
| 【新】`src/utils/debouncedPersist.ts` | 通用防抖持久化工具（schedule/flush/cancel，idle 序列化） |
| 【改】`src/data/stagePiecework.ts` | ① `saveStagePieceworkRecordsV2` 保持同步实现但页面侧改防抖调用；② 新增 `getPrevDay`、`getInheritedPhase2Default`；③ `calcPositionModeWage` 支持 `formula:'v1'|'v2'`；④ 新增 `STAGE_WAGE_V2_SINCE_KEY`、`loadWageV2Since()`（首次调用自动落当天）、`saveWageV2Since()` |
| 【改】`src/pages/StageProductionPage/StageProductionPage.tsx` | :55 改防抖持久化 + 卸载/beforeunload flush；:59-65 commonRecords/harvestRecords 改 useMemo |
| 【改】`src/pages/StageProductionPage/sections/StagePieceworkTable.tsx` | ① `effectiveDefaultQuantity`(:233) 接入 phase2 昨日继承分支 + 来源 title 提示；② 重算 useEffect(:162-201) 按记录日期选择 v1/v2 公式；③ multiHeadcount 岗位行内产量修改三行同步 |
| 【改】`src/pages/StageProductionPage/sections/PositionPriceSettings.tsx` | 新增"工资公式生效范围"设置区（v2_since 展示 / 全量重算开关） |

### 考勤数据链路（T03：B2）
| 文件 | 改动 |
|---|---|
| 【改】`src/components/Layout.tsx` | ① 删除启动 localStorage 先行 setState(:480-484)，仅保留 IDB 降级分支；② 新增 `attendanceReady` loading gate 并经 context 下发；③ 防抖写 IDB 成功后同步写 localStorage 镜像；④ 新增 30s 兜底 flush；⑤ IDB 写失败可见告警；⑥ 清空数据路径(:729/:789/:927/:932)同步维护镜像 |
| 【改】`src/services/storageAdapter.ts` | saveData 结果上抛（成功/失败回调或 reject），供 Layout 告警与镜像时机 |
| 【改】`src/pages/AttendancePage/AttendancePage.tsx` | ① 挂载/编辑入口接入 `attendanceReady` guard + 骨架屏；② `handleImportOverwrite`(:2053) 改 `employeeId|date` 粒度；③ `handleImportAppend`(:2074) 粒度核对（已符合，微调提示文案） |
| 【改】`src/services/conflictDetector.ts` | 补齐 attendance_records 同步冲突收集接口（同键不同值 → 冲突清单） |
| 【改】`src/services/incrementalSyncService.ts`（如同步写入点在此，`dataSyncService.ts` 同理核查） | 写考勤前走冲突检测，冲突时挂起并回调 UI |
| 【新】`src/components/AttendanceConflictDialog.tsx` | 冲突选择框（全部本地/全部服务器/逐条），中文文案 |

### 考勤 Excel（T04：F3 + F4）
| 文件 | 改动 |
|---|---|
| 【新】`src/components/ExcelStyleTable.tsx` | Excel 风格网格组件（网格线/列标/行号/表头样式/hover 选中/sticky/content-visibility） |
| 【新】`src/utils/attendanceExcelFormat.ts` | 系统导出格式常量 + meta sheet 读写 + 双格式表头判别 + 日期块解析（导出/导入共用） |
| 【改】`src/pages/AttendancePage/AttendancePage.tsx` | ① 月度明细预览表（:3039 等）替换为 ExcelStyleTable（纯展示，交互不变）；② `handleExportExcel`(:1446) 追加隐藏 `__mogu_meta__` sheet；③ `handleImportFile`(:1908) 重构为双格式自动判别 + 明确报错示例；④ 导入对话框增加差异预览（新增/覆盖/未匹配计数） |

### OCR 服务器化与瘦身（T05：F5 + F6 收尾）
| 文件 | 改动 |
|---|---|
| 【改】`src/services/ocrService.ts` | `recognizeImage` 改远程优先（15s 超时 + 重试 1 次）→ 失败提示 + tesseract 兜底；`getOCREngineType` 扩展 `remote`；新增 `checkRemoteOcrHealth`；`recognizeStructure` 标记 @deprecated |
| 【改】`src/services/ocrComputeBridge.ts` | `registerOcrLocalHandler` 的本地处理器与远程超时/重试参数对齐（不再作为默认入口，仅兜底注册） |
| 【改】`src/pages/StageProductionPage/sections/MixingSterilization.tsx` | 状态展示适配远程引擎类型；不可用文案"OCR 服务器不可用，请检查网络后重试" + 重试按钮 |
| 【改】`src/services/hrmOcrService.ts` | 无签名变化；错误文案适配（远程失败提示） |
| 【改】`electron/main.ts` | 删除 startOCRService(:1096-1300)、OCR IPC(:1670-1680)、启动调用(:2647)、退出清理(:2705-2715/:2743)、local-asset 的 tessdata/tesseract/ocr-service 分支(:2567-2590) |
| 【改】`electron/preload.ts` | 删除 :35-37 三个 OCR IPC 暴露 |
| 【改】`package.json` | extraResources 移除 tesseract/public/tessdata/ocr-service；dependencies 删 better-sqlite3；devDependencies 删 tesseract.js?（否——默认保留）、echarts、echarts-for-react、@lark-apaas/client-toolkit-lite；files 删 better-sqlite3 排除项；asarUnpack 删 better-sqlite3 |
| 【改】`src/pages/DashboardPage/AnnualBarChart.tsx` | echarts-for-react → recharts 重写（视觉/数据不变） |
| 【删】`src/components/ui/chart.tsx` | 死代码（recharts 包装，全局无引用） |
| 【删】目录（构建产物层面）：`ocr-service/`、`tesseract/`、`public/tessdata/` 不再随包分发（源目录本版本保留在仓库，仅退出打包；是否物理删除由主理人定） |

---

## 3. 数据结构与接口变更

### 3.1 类型与函数签名
```ts
// stagePiecework.ts
type WageFormula = 'v1' | 'v2';
function calcPositionModeWage(params: {
  quantity: number; positionName: string; stageKey: StageKey;
  prices: StagePositionPrices; recordUnit?: PieceworkUnit;
  attendCount: number;
  formula?: WageFormula;            // 新增，缺省 'v2'
}): number;

function getPrevDay(y: number, m: number, d: number): { year: number; month: number; day: number };
function getInheritedPhase2Default(map: DefaultQuantityMap, y: number, m: number, d: number): number | undefined;
function loadWageV2Since(): string;   // 'YYYY-MM-DD'，首次调用自动写当天
function saveWageV2Since(date: string): void;

// debouncedPersist.ts
function createDebouncedPersist<T>(fn: (v: T) => void, opts?: { delay?: number }):
  { schedule(v: T): void; flush(): void; cancel(): void };

// ocrService.ts
type OCREngineType = 'remote' | 'local' | 'tesseract' | 'none';
async function checkRemoteOcrHealth(): Promise<boolean>;   // 新增
```

### 3.2 存储 key 变更与迁移
| 存储 | key | 变更 | 迁移策略 |
|---|---|---|---|
| localStorage | `stage_piecework_records` | 写入方式改防抖（结构不变） | 无需迁移 |
| localStorage | `stage_wage_v2_since` | **新增**，`YYYY-MM-DD` | 首次运行自动写当天（=部署日） |
| localStorage | `stage_piecework_default_quantities` | 结构不变，读取侧新增 phase2 继承派生 | 无需迁移 |
| IndexedDB | `attendance_records`（key `'all'`） | **确立为 SSOT** | 老用户升级：IDB 已是日常写入方，数据完整；仅补一次"localStorage 陈旧镜像以 IDB 覆盖刷新"的自愈（启动成功加载后立即回写镜像） |
| localStorage | `personnel_attendance_data` | 由"只读陈旧"改为"**每次 IDB 写成功后镜像写**"；**启动不再读**（仅 IDB 不可用降级分支读） | 自愈式迁移，无需用户操作 |
| Excel | sheet `__mogu_meta__` | **新增**隐藏元数据页 | 仅新增，老模板文件不受影响 |

### 3.3 IPC / 远程接口变更
| 接口 | 变更 |
|---|---|
| `ipcRenderer.invoke('ocr-service-start'/'-stop'/'-status')` | **删除**（main+preload 同步移除） |
| `remoteComputeApi.computeSync('ocr_image', { image })` | 成为 OCR 主通道；任务体与既有 `ocrComputeBridge` 约定一致（`{image: dataURL} → {text}`），服务器端需就绪 |
| 服务器同步（attendance_records） | 新增冲突确认交互；同步协议本身不变 |

---

## 4. 调用流程（关键时序）

### 4.1 启动加载考勤（B2，修复后）
```mermaid
sequenceDiagram
    participant App as Layout.tsx
    participant IDB as storageAdapter(IndexedDB)
    participant LS as localStorage镜像
    participant UI as 考勤页/编辑入口

    App->>App: attendanceReady=false（loading gate）
    App->>IDB: loadData('attendance_records','all')
    alt IDB 可用
        IDB-->>App: records
        App->>App: setAttendanceRecords(records)（唯一一次 setState）
        App->>LS: 回写新鲜镜像（自愈陈旧副本）
        App->>App: attendanceReady=true
    else IDB 不可用（降级）
        App->>LS: 读 personnel_attendance_data
        App->>App: setState + attendanceReady=true（警示条：本地降级模式）
    end
    UI->>UI: attendanceReady=false 期间骨架屏+禁写
```

### 4.2 考勤保存 / 导入合并（B2）
```mermaid
sequenceDiagram
    participant UI as AttendancePage
    participant ST as Layout(context)
    participant IDB as IndexedDB
    participant LS as localStorage镜像
    participant SRV as 服务器同步

    UI->>ST: setAttendanceRecords(next)
    ST->>ST: debouncedSave ≤2s 防抖
    ST->>IDB: saveData('attendance_records','all')
    alt 写成功
        ST->>LS: 同步镜像写（同一 flush 内）
    else 写失败
        ST->>UI: toast 错误告警（不回读旧镜像展示）
    end
    Note over ST: beforeunload / 30s 定时 / 卸载 → flushStorage()
    SRV->>ST: 同步拉取合并
    ST->>ST: conflictDetector 比对同键记录
    alt 存在冲突
        ST->>UI: AttendanceConflictDialog（不静默覆盖）
        UI-->>ST: 用户选择 → 应用结果
    end
    Note over UI: 导入：handleImportOverwrite 仅删除 文件包含的 employeeId|date 键再写入（日期粒度）
```

### 4.3 OCR 调用链（F5，改造后）
```mermaid
sequenceDiagram
    participant MS as MixingSterilization / hrmOcrService
    participant OS as ocrService.recognizeImage
    participant CD as computeDispatcher
    participant RC as remoteComputeApi
    participant SRV as 服务器 OCR(PaddleOCR)
    participant TS as tesseract.js 兜底

    MS->>OS: recognizeImage(dataURL)
    OS->>CD: dispatchCompute('ocr_image', {image}, {timeout:15000})
    CD->>RC: computeSync（失败自动重试 1 次）
    RC-->>CD: {text} （成功）
    CD-->>OS: result(source='remote')
    OS-->>MS: text
    Note over OS,SRV: 远程超时/不可达 →
    OS->>TS: toast"服务器不可用，已离线识别" + 本地 tesseract 识别
    OS-->>MS: text（引擎类型='tesseract'，UI 状态条同步）
```

### 4.4 F1/F2 计件联动（读路径即计算）
```
render(StagePieceworkTable)
  ├─ defaultQuantity = map[`${stageKey}|y-m-d`]                 // 手动值
  ├─ stageKey==='phase2' 且未手动 → getInheritedPhase2Default(map, y,m,d)  // phase1 昨日
  ├─ stageKey==='drying' 且未手动 → harvestDayTotalYield         // 现状保留
  └─ effectiveDefaultQuantity → 显示 / 应用到所有行
useEffect(records, prices, wageCalcMode)
  └─ 重算工资：记录日期 ≥ stage_wage_v2_since → v2 公式（单价÷出勤人数）
               记录日期 <  v2_since → v1 公式（历史不变）
```

---

## 5. 任务列表（按实现顺序，可直接派发）

> 硬约束：≤5 个任务；T01 必含项目基础设施；每任务 ≥3 文件；每项依赖移除独立验证、独立提交（可回退）。

### T01 发布流程与版本基建（D1）
- **涉及文件**：`package.json`（版本 0.1.990、`deploy:web` script）、`scripts/release.mjs`（web 命令 + 测试门禁 + `--skip-test-gate`）、`docs/release-checklist.md`（新）
- **依赖**：无
- **优先级**：P1
- **完成标准**：`npm run deploy:web` 一键 编译→D 盘 Web 部署→输出测试地址+时间戳，不触发 exe 打包；未通过测试直接打包被阻断，`--skip-test-gate` 可旁路且打印 WARN；版本号显示 0.1.990。

### T02 计件数据层：B1 防抖 + F1 继承 + F2 公式
- **涉及文件**：`src/utils/debouncedPersist.ts`（新）、`src/data/stagePiecework.ts`、`src/pages/StageProductionPage/StageProductionPage.tsx`、`src/pages/StageProductionPage/sections/StagePieceworkTable.tsx`、`src/pages/StageProductionPage/sections/PositionPriceSettings.tsx`
- **依赖**：T01
- **优先级**：P0
- **完成标准**：
  - 连点 5 个日期每次切换 ≤200ms、Performance 无 >100ms 长任务；数据防抖后完整保留（含强关场景，flush 生效）；
  - PRD F1 四条 Given/Then 验收全过（继承、空回退、手动优先、昨日补录刷新）；
  - PRD F2 算例 A/B/C 全部吻合（1381.73 / 2072.60 / 4145.20，四舍五入到分，总额守恒）；
  - v2_since 默认生效：历史日期工资与 0.1.989 一致；"全量重算"开关切换后历史按新公式重算且可切回。

### T03 考勤 SSOT 与导入合并（B2）
- **涉及文件**：`src/components/Layout.tsx`、`src/services/storageAdapter.ts`、`src/pages/AttendancePage/AttendancePage.tsx`（数据链路部分）、`src/services/conflictDetector.ts`、`src/services/incrementalSyncService.ts`（或实际同步写入点）、`src/components/AttendanceConflictDialog.tsx`（新）
- **依赖**：T01（可并行 T02）
- **优先级**：P0
- **完成标准**：PRD B2 四条验收全过（3 秒强杀重启数据在、IDB 异常有告警不回退、导入仅覆盖文件包含日期、同步冲突弹窗）；启动期间考勤页无编辑覆盖窗口；`personnel_attendance_data` 升级后自动自愈为新鲜镜像。

### T04 考勤 Excel：F3 网格化 + F4 导入导出统一
- **涉及文件**：`src/components/ExcelStyleTable.tsx`（新）、`src/utils/attendanceExcelFormat.ts`（新）、`src/pages/AttendancePage/AttendancePage.tsx`（展示与 Excel 部分）
- **依赖**：T03（同文件顺序编辑，避免冲突；逻辑上可并行开发）
- **优先级**：F4=P0、F3=P1
- **完成标准**：系统导出文件（含隐藏 meta sheet）原样导入 100% 还原；旧模板仍可导入；乱格式文件报错并展示表头示例、零数据变更；导入预览显示新增/覆盖/未匹配计数；明细预览呈 Excel 网格且筛选/编辑/导出/核对表回归通过，切月 ≤500ms。

### T05 OCR 服务器化 + 依赖瘦身（F5 + F6 收尾）
- **涉及文件**：`src/services/ocrService.ts`、`src/services/ocrComputeBridge.ts`、`src/pages/StageProductionPage/sections/MixingSterilization.tsx`、`src/services/hrmOcrService.ts`、`electron/main.ts`、`electron/preload.ts`、`package.json`（extraResources/依赖）、`src/pages/DashboardPage/AnnualBarChart.tsx`、删除 `src/components/ui/chart.tsx`
- **依赖**：T01（打包流程）；建议在 T02–T04 合入后进行（全量回归）
- **优先级**：F5=P0、F6=P1
- **完成标准**：
  - 全新安装目录无 ocr-service/tesseract/tessdata，本地 9888 无监听；安装包较 0.1.989 减重 ≥400MB；
  - 服务器正常时 OCR 走远程（网络面板可见）、结果与改造前一致；不可达时 15s 超时提示 + 离线兜底可用、不白屏；
  - 每项依赖移除独立提交：better-sqlite3（typecheck+构建+冒烟）、echarts→recharts 迁移（Dashboard 图表回归）、@lark-apaas/client-toolkit-lite、死文件 ui/chart.tsx；任一项异常即回退该项。

---

## 6. 依赖包列表变更（package.json）

**移除：**
```
dependencies:
  - better-sqlite3@^13.0.2                # src 零 import（已验证）；同时删 build.files 4 条排除 + asarUnpack

devDependencies:
  - echarts@~5.6.0                        # AnnualBarChart 迁移 recharts 后移除
  - echarts-for-react@~3.0.2              # 同上
  - @lark-apaas/client-toolkit-lite@^1.1.20  # src 零引用（已验证）
```
**保留（重要）：**
```
  tesseract.js@^5.1.1        # F5 离线兜底（Q2 默认决策保留；若拍板移除→独立提交）
  @lark-apaas/coding-presets-react / coding-preset-vite-react
                             # 被 tsconfig.app.json / eslint.config.mjs 引用；devDep 不进安装包，后续版本再处理
  xlsx@^0.18.5 / exceljs@^4.4.0   # 均有使用
```
**新增：无**（F3 用原生表格 + CSS，不引入虚拟滚动库；如 T04 实测不达标再评估 `react-window`，需主理人批准）。

## 7. 共享知识（跨文件约定）

- **存储 key 清单**（新增/语义变更）：`stage_wage_v2_since`（公式切换日）；`personnel_attendance_data`（只写镜像，不读）；`attendance_records`（IDB，SSOT）；`mogu_offline_compute_queue`（既有，勿动）。
- **工资公式入口收敛**：所有岗位模式工资一律经 `calcPositionModeWage(params & {formula})`，禁止在 UI 层散写公式；v1/v2 选择只由"记录日期 vs v2_since"决定。
- **默认产量读取约定**：`defaultQuantityMap` 为唯一来源；phase2/drying 的"继承值"是派生量，**永远不落库**（读取即计算，保证上游补录自动刷新）。
- **考勤写入路径约定**：任何新增考勤写入口必须走 Layout 的 setAttendanceRecords → 防抖 IDB + 镜像；禁止直接写 localStorage 或绕过 gate。
- **Excel 格式契约**：系统导出 = 可见"考勤表"sheet（格式不变）+ 隐藏 `__mogu_meta__`（type/version/year/month/exportedAt）；判别优先级 meta > 旧模板正则 > 报错。
- **OCR 调用约定**：业务代码只 import `@/services/ocrService` 的 `recognizeImage`；通道调度（远程/兜底/提示）全部封在该模块。
- **UI 语言**：全部新增文案中文；版本号 0.1.990。
- **提交纪律**：F6 每项移除独立 commit；T03/T04 同文件（AttendancePage）按任务先后合入。

## 8. 待明确事项（需用户/主理人拍板）

| # | 问题 | 本设计的默认处理 |
|---|---|---|
| Q1 | F2 公式切换生效范围：仅新日期 or 全量重算历史 | 按"**部署日起新日期生效，历史不重算**"实现，并在岗位设置中预留"全量重算"一键开关（切回可逆） |
| Q2 | F5 是否保留 tesseract.js 离线兜底 | **默认保留**：仅在远程不可用时提示并降级；不保留则安装包可再减（tesseract.js 本体 + CDN 依赖），出独立提交 |
| Q3 | F2 公式口径（用户是否真要去掉"配置人数"因子） | 按 PRD 结论实现新公式；如用户实际意图为维持现状，只需把 v2_since 永不启用（开关置"维持旧公式"），代码零回退 |
| Q4 | F6 依赖移除清单 | 已验证：better-sqlite3、client-toolkit-lite、echarts（迁移后）可移除；coding-presets 因 tsconfig/eslint 引用本版本保留 |
| Q5 | B2 localStorage 副本处置 | 保留为**只写镜像**（降级 + 崩溃恢复用），废弃启动读取；启动成功后自动自愈陈旧副本 |
| Q6 | D1 人工测试清单签署人 | T01 提供清单模板，请主理人/测试补充签署 |
| 新增 Q7 | F1 继承是否需要 袋↔框 单位换算 | 当前按数值直传（与 drying→harvest 口径一致）；如两阶段单位不同需换算，请告知换算规则 |
| 新增 Q8 | OCR 服务器端 `ocr_image` 任务的就绪时间与责任人 | 客户端改造完成后、发布前必须完成服务器联调（Tailscale 连通 + 试识别），请主理人确认服务器侧排期 |

---
*架构设计结束。任务列表可按 T01→T02/T03→T04→T05 派发。*
