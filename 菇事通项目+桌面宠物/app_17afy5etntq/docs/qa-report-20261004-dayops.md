# QA 独立验证报告 — 生成口径严格化 + 预览 + 按当日考勤清理

- 项目：菇事通（`G:\工作台源码\app_17afy5etntq`）
- 验证人：QA 工程师 严过关（Edward）
- 验证日期：2026-10-04 ｜ 轮次：**第 1 轮（一次运行）**
- 依据：`docs/增量规格-生成口径严格化与考勤清理-20261004.md`（§7 验收清单）、`docs/逻辑检测-鲜菇采收一键生成未出勤跳过-20261004.md`、`docs/qa-report-20261004-wage-stage.md`
- 脚本：`docs/qa-20261004-dayops.cjs`（esbuild JS API `buildSync` 打包真实模块 → 临时 CJS 驱动）
- 命令：`node docs/qa-20261004-dayops.cjs`

> ⚠️ **本文档为两轮合一：§1–§9 为第 1 轮（历史，保留原貌）；第 2 轮复验见文末 §10–§15。**
> **最终结论（第 2 轮）：全通过（R1 脚本 137 PASS / 0 FAIL / 0 WARN，R2 脚本 61 PASS / 0 FAIL / 0 WARN，tsc 0 错误）→ 智能路由 NoOne。**

---

## 1. 计数表（PASS / FAIL / WARN）

| 项 | 命令 | 结果 |
|---|---|---|
| 主验证（A/B/源码结构/回归专项/防打扰） | `node docs/qa-20261004-dayops.cjs` | **PASS 134 / FAIL 0 / WARN 2** |
| 类型检查 | `npx tsc -p tsconfig.app.json --noEmit` | **EXIT 0（0 行输出）** |
| 旧 bundle 对照（改造前证据） | 读 `dist/assets/js/HarvestPieceworkTable-DR39ADwS.js` | 用于 item5(a) 回归取证 |

> 说明：脚本首轮曾出现 3 处 FAIL，逐条定位**均为本测试脚本自身的正则/计数假设错误**（非源码缺陷、非环境问题），已按「测试脚本问题 → QA 自修」修正后全绿（见 §7）。

**智能路由判定：Engineer（1 项功能回归建议修复）**，另 1 项为口径冲突需主理人裁决。
（若主理人认定 item5(a) 为「按设计如此」，则全部功能口径通过，路由降级为 **NoOne**。）

---

## 2. 验证方法（不照搬工程师自测）

- **打包真实实现交叉验证**：用 esbuild **JS API `buildSync`**（未调用 `node_modules/.bin/esbuild`）把真实 TS/TSX 模块（`personnel` / `stageDayGeneration` / `stageDayCleanup` / `StageDayPreviewDialog` / `stagePiecework`）打成临时 CJS，用**真实记录对象形状**驱动；**先手算期望值再与实现逐值比对**。
- **组件层（React 无法在 Node 渲染）**：源码结构断言（函数体边界截取 + 正则）+ **真实判定函数复现场景**，并以**改造前 dist bundle** 作行为对照。
- 未修改任何业务源码；未升版/部署/打包；未触碰 `D:\nginx\html\mogu`；临时探测文件已清理。

---

## 3. A 线 · 严格口径逐项证据

### A1 判定真源（`personnel.ts`）— PASS
6 种状态半开验证（`resolveDayPresence` / `isEmployeePresentStrictOn` / **对照** `isEmployeePresentOn`）：

| 状态 | resolveDayPresence | strict | **isEmployeePresentOn（未变）** |
|---|---|---|---|
| full | `full` | true | true |
| half | `half` | true | true |
| rest | `rest` | false | false |
| leave | `leave` | false | false |
| absent | `absent` | false | false |
| **无记录** | `none` | **false** | **true（保持原行为）** |

- 日期补零：`resolveDayPresence(2026,1,5)` 命中记录日期 `2026-01-05` → PASS。
- `strict ≡ (status∈{full,half})` 恒成立 → PASS。
- **对照证明**：`isEmployeePresentOn` 对无记录仍返回 `true`；且全仓检索（`grep -rn isEmployeePresentOn src`）**src 内除定义外零调用方**（仅历史 QA 脚本引用），故「其它调用方不受影响」成立。

### A2/A3 四类跳过原因互斥且计数正确 — PASS
`classifyStageDayWorker` 半开：无记录→`no-record`、请假→`absent-explicit`、离职→`resigned`、已存在→`existing`、无档案→`undetermined`、离职优先于考勤（离职+leave 仍 `resigned`）。
构造单一岗位默认人员覆盖四类（A2 add / L1 absent / N1 no-record / RE1 resigned / EX1 existing）：
`addedCount=1, skippedResigned=1, skippedNotPresent=1, skippedNoRecord=1, skippedExisting=1`，**合计=5 不重不漏**。
`buildStageDaySkipText` 文案顺序正确：`，跳过 1 人已离职、1 人当日调休/请假/缺勤、1 人当日无考勤记录、1 人已存在`。

### A3 六入口全覆盖（行号即证据）— PASS

| # | 入口 | 位置 | 实际调用 |
|---|---|---|---|
| 1 | 鲜菇采收 · 生成本组当日记录 | `HarvestPieceworkTable.tsx:454` | `classifyStageDayWorker(` |
| 2 | 鲜菇采收 · 一键生成当日记录 | `HarvestPieceworkTable.tsx:566` | `classifyStageDayWorker(` |
| 3 | `handleAddDefaultWorkers` | `StagePieceworkTable.tsx:897` | `classifyStageDayWorker(` |
| 4 | `handleOneClickAdd` | `StagePieceworkTable.tsx:972` | `classifyStageDayWorker(` |
| 5 | `handleOneClickGenerateDay` | `StagePieceworkTable.tsx:1041` | `buildStageDayAdditions(` |
| 6 | A3 自动生成（写入即生成 / 进页卡兜底） | `StagePieceworkTable.tsx:394 / 431` | `buildStageDayAdditions(` |

场景（A1/A2/A3 同组默认人员）：A1 当日**无记录** → `additions=[A2,A3]`（`skippedNoRecord=1`）；A1 `leave` → 同（`skippedNotPresent=1`）；A1 已离职 → 同（`skippedResigned=1`）；A1 **不在档案 → 保留** `[A1,A2,A3]`（`undetermined=true`）。全部 PASS。
两组件源码内**均无 `isEmployeePresentOn` 残留**（已改用严格口径单一真源）。

### A4 A3 幂等 — PASS
- `buildStageDayAdditions` 纯函数两次调用互不影响、无内部累加（`addedCount` 恒 1）。
- 复现 `handleSetDefaultQuantity` 的 `prev` 守卫：双写后仅 1 行；再次写入**不覆盖**人工改过的行（`quantity` 仍 99）。
- `hasStageDayRecords` 阶段区分正确。

---

## 4. B 线 · 预览与清理逐项证据

### B6 `stageDayCleanup.ts` 纯函数 — PASS
- `scanDayCleanupCandidates`：候选集合精确 `{r1,r2,r3}`；原因 `rest-or-leave-or-absent/no-record/resigned` 正确；`hasData` = `quantity>0||dailyWage>0`（r1=false，r2=true）；`dataLabel='产量 12 袋 / 工资 96.00 元'`；**无档案 / 人工调休(isOnLeave) / 顶岗(isSubstitute) 均不产生候选**。
- **`applyDayCleanup` 幂等（`===` 原引用断言）**：
  - `applyDayCleanup(rows, [])` **=== prev**（原引用）；`applyDayCleanup(rows, ['zzz'])` **=== prev**；PASS。
  - `applyDayCleanup(rows,['r1'])` 返回**新数组**且删除 1 行、**保序（seq 不重排）**；`['r1','zzz']` 命中 1 行。

### B7 鲜菇采收特例（组内人数）— PASS + ⚠️口径冲突
- 组内唯一行（g1，1 行）→ **禁止清理**（进入 `blocked`，预览灰显「组内仅剩 1 人，不可清理」）。
- 组内 3 行、1 行待清理（g3）→ **允许**。
- 鲜菇 `hasData` 恒 `false`；无档案 / 人工调休行不产生候选。

### B-RECALC 清理后重算（数值级，item 12）— PASS
鲜菇采收（批次一总产量 300、单价 1 元/kg）：
- 清理前 3 人各 **100**；`applyDayCleanup` 清理 1 人后剩余 2 人各 **150**；被清理行无工资；**序号不重排（2,3）**。
- 接线（源码）：清理由 `confirmCleanup` 内 `applyDayCleanup` 后调用 `recalcFrontDayRows`/`recalcBackDayRows`（前/后段）/ `recalcHarvestWages`（鲜菇），`applyDayCleanup` **全文件仅 1 处调用**。

### B1 预览弹窗语义（`buildGeneratePreviewItems` 纯函数）— PASS
`items=3`、`defaultChecked=可勾选全部`；`undetermined` 归入「无法判定（保留）」且**仍可勾选**；跳过行 `selectable=false`、按原因分组。
弹窗组件源码：分组渲染+每组人数、`selectable=false` 行 `opacity-50` 灰显且 `—` 占位不参与执行、`hasData` 行橙色 `bg-orange-50` + 「含数据：…」高亮、全选/全不选仅作用可勾选行、`checkedCount===0` 时确认按钮 `disabled`、内容区 `max-h-[70vh] overflow-y-auto`——均命中。

### B2 生成入口「预览→确认→执行」— PASS（含 1 条边缘 WARN）
- Stage 三个手动入口 `handleAddDefaultWorkers` / `handleOneClickAdd` / `handleOneClickGenerateDay`：体内 **`setRecords` 出现 0 次**、`openGeneratePreview` 出现——**确认前零写入**。
- Harvest `generateAllGroupRows`：体内 `setRecords` **0 次**；`confirmGenerate` 才写入。
- **取消 = 零写入**：`handlePreviewOpenChange(false)` 清空 `pendingGenRef`/`pendingCleanupRef`（两文件均命中）。
- ⚠️ WARN（边缘）：Harvest `ensureGroupRows` 的**「未配置组员」分支**直接 `setRecords` 写入 3 行空行（该分支无名单可预览）。属遗留直写路径，非缺陷，但与 item 11「4 个手动入口确认前不得写入」字面不一致，特此标注。

### B4/B8 防打扰幂等（最高风险，item 8）— PASS
- **签名**：`openCleanupPreview` 记录 `${stageKey|harvest}|${y}-${m}-${d}|${候选 rowId 排序 join(',')}`；`confirmCleanup` 写入**剩余候选**签名。
- **effect 依赖与写入路径（静态分析）**：
  - 依赖数组含 `dayRecords(dayRecordsByGroup)` / `employees` / `attendanceRecords` / `stageKey` / 年月日 / `openCleanupPreview`；
  - **依赖不含、体内不引用**其自身 `setState` 的弹窗态（`previewOpen/previewItems/previewMode/previewDefaultChecked`）→ **不会自触发**；
  - 体内**只** `openCleanupPreview`（弹窗），**绝不** `setRecords` / 写考勤。
  - `dayRecords` / `recordsByDate` 均为 `useMemo`（`[records]` / `[recordsByDate,stageKey,ymd]`），`employees`/`attendanceRecords` 来自 Context state（引用稳定）→ **不存在无限渲染循环**。
- **取消不重弹**：`handlePreviewOpenChange` 不重置签名 → 取消后同签名不再自动弹出。
- **签名语义镜像**（与实现同构）：首次候选→弹；同签名重复→跳过；取消后再触发→跳过；清理后剩余候选→跳过；无候选→早退。全部 PASS。

### B9 绝不静默删除 — PASS
`applyDayCleanup(` 两文件各**仅 1 处调用**，且均位于 `confirmCleanup` 内；`confirmCleanup` 仅作为预览弹窗 `onConfirm`（`previewMode==='generate'?confirmGenerate:confirmCleanup`）接线。**不存在任何自动调用后直接 `setRecords` 的路径**。

### B5 手动清理按钮 — PASS
`HarvestPieceworkTable.tsx:1111`、`StagePieceworkTable.tsx:1650` 各有 `Eraser 按考勤清理当日记录`；`handleManualCleanup` 点击即扫描弹窗、无候选给 toast、不受签名限制。

---

## 5. 回归与红线

| # | 项 | 结果 | 证据 |
|---|---|---|---|
| R1 | Q3 分母不回退 | PASS | `groupRows.length > 0 ? groupRows.length : (group.members.length \|\| 3)`（Harvest）|
| R2 | `isEmployeePresentOn` 其它调用方未受影响 | PASS | src 内除定义外零调用方 |
| R2 | 总工资核算/表头自定义/导出导入/智能考勤页 | PASS | `TotalWagePage` / `AttendancePage` / `userDataBackup.ts` 均**不引用**新模块；mtime 早于本轮改动（AttendancePage 09-29，userDataBackup 10-04 22:19 < 本轮 23:06+） |
| R3 | `tsc --noEmit` | PASS | EXIT 0（0 行） |
| R4 | 无新增第三方依赖 | PASS | `package.json` mtime 09-30 未变；新文件仅引用既有模块 |
| R4 | 无新增 CSS 文件 | PASS | `find src -name '*.css'` = 既有 3 个 |
| R4 | 无新增 localStorage key | PASS | 新文件（cleanup/dialog/gen）**零** `localStorage` |
| R4 | userDataBackup 合并口径未改 | PASS | 未被本轮改动、无新模块引用 |

---

## 6. 专项结论（主理人特别关注两项）

### ⚠️ 第 5 项 · 鲜菇采收「空行占位」回归风险
| 场景 | 实际行数 | 界面表现 | 判定 |
|---|---|---|---|
| **(b) 某组完全未配置默认人员（members 为空）** | **生成 3 行空行占位**（`Math.max(3,Math.min(4,0\|\|3))`）→ 用户**可**录入 | 「生成本组当日记录」→ 3 行空行 | **PASS**（未退化） |
| **(a) 某组已配置组员但当日全部未出勤/无记录** | **0 行**（`adds.length===0` → toast + return） | 0 行时卡片**仅有「生成本组当日记录」按钮，无「加人」按钮** → 用户**无法**为该组手工录入 | **⚠️ 行为回归** |

**最小复现**：采收一组默认组员 = A1/A2/A3；智能考勤把 A1/A2/A3 当日全部设为请假（或缺考勤）→ 点「生成本组当日记录」→ 该组 **0 行**；此时卡片无「加人」入口，无法录入当日数据。
**改造前对照**：旧 dist bundle `dist/assets/js/HarvestPieceworkTable-DR39ADwS.js` 中 `ensureGroupRows` 为
`const l=Math.max(3,Math.min(4,r.length||3)), n=d.length>0?d.slice(0,l):Array(l).fill("")` —— **组员全被过滤时填充空名占位行**。改造后该兜底被移除。
**建议**：恢复「已配置组员但全被过滤」时的空行兜底，或在该空态补「加人」按钮。→ 派 Engineer 最小修复。

### ✅ 第 8 项 · 防打扰幂等
结论：**PASS（无重复弹窗、无死循环、无反复重写）**。证据见 §4/B4/B8：签名守卫在、取消不重置签名、清理写剩余签名、effect 依赖不含自身弹窗态、体内只弹窗不写 records、`useMemo` 引用稳定 → 不存在自触发循环。签名语义镜像 5 个断言全 PASS。

---

## 7. 首轮 3 处 FAIL 的定位（均为测试脚本自身问题 → QA 自修）

| 失败断言 | 根因 | 修正 |
|---|---|---|
| `Stage openGeneratePreview…setPreviewOpen` | 正则窗口 600 字符过小（实际 ~700） | 放宽至 1000 |
| `Harvest applyDayCleanup 出现 2 次` | import 行不含 `(`，实际调用仅 1 处 | 期望值改为 1（调用） |
| `Stage applyDayCleanup 出现 2 次` | 同上 | 同上 |

---

## 8. 遗留 WARN / 需裁决

1. **item5(a) 回归**（见 §6）→ 建议派 Engineer 修复（若主理人认定按设计如此，则降级为 WARN）。
2. **item7 口径冲突**：实现为「组内唯一行（删后 0 行）才禁止清理」，与规格 §B3 一致；但任务书 item 7 示例「组内 2 行、1 行待清理 → 必须禁止」与实现不符（实测：2 行组允许清理，分母=剩余 1 行 ≠ 0，**无除零风险**）。请主理人裁决以规格为准还是以示例为准。
3. （轻微）Harvest「未配置组员」分支直接写空行、无预览（§4/B2）。
4. （轻微）`dataLabel` 数值为原值（如 `产量 12 袋`）而非规格示例的 `12.0`（`toFixed(1)`）；数值正确，仅格式示例差异。

---

## 9. 交付物

- 测试脚本：`docs/qa-20261004-dayops.cjs`
- 本报告：`docs/qa-report-20261004-dayops.md`
- 复跑命令：`node docs/qa-20261004-dayops.cjs`（输出末尾打印 `{"PASS":134,"FAIL":0,"WARN":2}`）

---
---

# 第 2 轮 · 聚焦复验（占位行恢复 + 伪姓名绝不落库 + 回归保护）

- 验证日期：2026-10-04 ｜ 验证人：QA 工程师 Edward ｜ 轮次：**第 2 轮（聚焦复验）**
- 触发：主理人对三处修复的裁决与复验要求（占位行恢复 / 伪姓名不落库 / 未配置组员走预览 / dataLabel 格式 / item7 期望修正 / 回归保护）
- 独立脚本：`docs/qa-20261004-dayops-r2.cjs`
- 方法：esbuild `buildSync` 打包真实模块；对组件内部逻辑（`ensureGroupRows` / `confirmGenerate`）做**逐行忠实镜像**（调用真实 `classifyStageDayWorker` / `buildGeneratePreviewItems` / `buildStageDaySkipText`）；对唯一落库路径做静态证明。

## 10. 第 2 轮计数表（PASS / FAIL / WARN）

| 项 | 命令 | 结果 |
|---|---|---|
| 第 2 轮聚焦脚本 | `node docs/qa-20261004-dayops-r2.cjs` | **PASS 61 / FAIL 0 / WARN 0** |
| 第 1 轮脚本（期望修正后复跑） | `node docs/qa-20261004-dayops.cjs` | **PASS 137 / FAIL 0 / WARN 0** |
| 类型检查 | `npx tsc -p tsconfig.app.json --noEmit` | **EXIT 0（0 行）** |

**最终路由判定：NoOne（全通过，两轮 WARN 全部闭环）。**

## 11. 修复验证逐项证据

| # | 验证点 | 结果 | 证据（关键数值/字段） |
|---|---|---|---|
| 1 | **空行占位恢复（生成本组入口）** | PASS | A1/A2/A3 全部 `leave` → `skips=3`、占位候选=3（`groupSize`）、占位名 `['（空行占位 1）','（空行占位 2）','（空行占位 3）']`；预览分组「空行占位（人工填写）」×3、默认勾选=3；**确认后落库 3 行，`name` 全为 `''`**。源码：`if (adds.length===0){ for(i<groupSize) push(name=\`${BLANK_ROW_NAME_PREFIX} ${i+1}）\`) }`（L454-463）。 |
| 1 | **空行占位恢复（一键生成入口）** | PASS | 单组同构（`if (groupAddCount===0)`，L576-587）；确认后 3 行、`name` 全 `''`；占位伪姓名用全局 `blankSeq` 保证跨组唯一。 |
| 2 | **⚠️ 伪姓名绝不落库（最高风险）** | **PASS** | ① 数值：落库行数=3、`name=['','','']`、**无任何以「（空行占位」开头的 name**；反证：不剥离则必残留（证明剥离必要）。② 字段级 + 静态：`pendingGenRef` 仅 2 处写入（两生成器）、仅 `confirmGenerate` 读取；`ensureGroupRows`/`generateAllGroupRows` 内 `setRecords` 调用 **= 0**；`confirmGenerate` 唯一剥离映射 `a.name.startsWith(BLANK_ROW_NAME_PREFIX) ? {...a, name:''} : a`（filter 后 map，无旁路）。③ 持久化：`BLANK_ROW_NAME_PREFIX` **不出现在** `stageDayCleanup`/`stageDayGeneration`/`stagePiecework`（持久化模块）；落库经 `saveStagePieceworkRecordsV2(records)`，records 内已无伪姓名 → localStorage/IndexedDB 均不含伪姓名。④ 空名占位行不被清理扫描误判（真实 `scanHarvestCleanupCandidates` 返回 0 候选/0 禁止）。 |
| 3 | **「未配置组员」分支走预览** | PASS | `groupMembers = members.length>0?members:[]` → 循环不执行 → `adds.length===0` → 占位 → `setPreviewOpen(true)`；`ensureGroupRows` 内 `setRecords` **= 0**（第 1 轮 WARN 1 消除）。取消时清空 `pendingGenRef` → 零写入。 |
| 4 | **占位行不污染跳过计数** | PASS | `skips` 中无占位伪姓名；`skips=3`（仅真实缺席）；`buildStageDaySkipText(skips)='，跳过 3 人当日调休/请假/缺勤'`（不含占位）；自洽：真实成员 3 = skips(3) + 真实候选(0)，占位 3 为独立兜底；混合四类场景 resigned/absent-explicit/no-record 各计 1、真实候选仅 A2（无占位）。 |
| 5 | **占位行勾选语义** | PASS | 全不勾选 → 落库 **0 行**（确认按钮 0 勾选禁用）；取消 1 个占位 → 落库 2 行且全空名。 |
| 6 | **序号连续性** | PASS | 占位行 `seq=[1,2,3]` 连续；真实候选 `seq=[1,2]` 连续；既有行不参与 additions（守卫不重排）。 |
| 7 | **dataLabel 格式（经真实函数）** | PASS | `架/天/小时` → `产量 2.0/3.0/4.0 …`（1 位小数）；`袋/kg/框/箱` → 原值（`12 袋`/`12.5 kg`/`5 框`/`7 箱`）；工资固定 2 位（`96.00`/`96.50`）。判定逻辑未变（请假→`rest-or-leave-or-absent`）。 |
| 8 | **item7 期望修正复跑** | PASS | 组内 2 行删 1 行 → 允许；3 行删 1 行 → 允许；组内 1 行 → 禁止（规格 §B3「删除后组内 0 行才禁止」）。 |
| 9–10 | **回归保护** | PASS | `applyDayCleanup([])===prev`、`(不存在id)===prev`（原引用）；A3 纯函数无累加 + 守卫幂等双写仅 1 行；签名防打扰：首次弹/同签名不重弹/取消后不重弹/清理后剩余不重弹。 |
| 11 | **tsc** | PASS | `npx tsc -p tsconfig.app.json --noEmit` EXIT 0（0 行）。 |
| 12 | **红线复核** | PASS | 无新增第三方依赖（cleanup 仅本地模块）；新文件无 `localStorage`；`userDataBackup`/`stagePiecework` 未引用本轮新模块、无伪姓名常量 → 总工资/导出导入/考勤页不受影响。 |

## 12. 两轮差异清单（透明说明）

| 变更 | 第 1 轮脚本（首跑） | 第 2 轮复跑 | 原因 |
|---|---|---|---|
| 总数 | PASS 134 / FAIL 0 / WARN 2 | **PASS 137 / FAIL 0 / WARN 0** | 见下 |
| **A5 章节** | 断言旧行为（已配置组员全被过滤 → 0 行）+ 1 WARN | 改为断言新行为（占位兜底已恢复、走预览、无直接写库）6 PASS / 0 WARN | 工程师按裁决修复了 item5(a) 回归，**测试期望随行为修正**（非放宽标准：仍断言兜底存在、计数与走预览） |
| **B7 item7** | 5 PASS + 1 WARN（口径冲突） | 8 PASS / 0 WARN（2 行删 1 行允许 / 3 行允许 / 1 行禁止） | 按规格 §B3 修正**我的测试期望**（原期望来自主理人任务书示例，与规格不一致；主理人裁决以规格为准） |

> 差异来源均为「测试期望随已确认口径/已修复行为更新」，**无任何源码缺陷被掩盖**：A5 新增断言反而更强（要求兜底存在且走预览、`setRecords`=0）；item7 由 WARN 收敛为显式 PASS 断言。

## 13. 需裁决项收口

1. **item5(a) 回归** → ✅ **闭环**：占位兜底已恢复，两入口均生成 `groupSize` 条空名占位并纳入预览（默认勾选、可取消），确认时剥离为空名；不再出现「0 行无法录入」。
2. **item7 口径冲突** → ✅ **闭环**：以规格 §B3 为准（删除后组内 0 行才禁止）；测试期望已修正，实现与规格一致。
3. （第 1 轮轻微 WARN）Harvest「未配置组员」直接写空行 → ✅ 消除（改走预览）。
4. （第 1 轮轻微 WARN）dataLabel 数值格式 → ✅ 按主理人规则修正（架/天/小时 1 位小数、其余原值、工资 2 位）。

## 14. 复跑命令

- 第 2 轮：`node docs/qa-20261004-dayops-r2.cjs`（末尾 `{"PASS":61,"FAIL":0,"WARN":0}`）
- 第 1 轮（期望修正后）：`node docs/qa-20261004-dayops.cjs`（末尾 `{"PASS":137,"FAIL":0,"WARN":0}`）

## 15. 交付物（第 2 轮）

- `docs/qa-20261004-dayops.cjs`（第 1 轮脚本，含 item5/item7 期望修正）
- `docs/qa-20261004-dayops-r2.cjs`（第 2 轮聚焦脚本）
- `docs/qa-report-20261004-dayops.md`（本报告，两轮合一）
