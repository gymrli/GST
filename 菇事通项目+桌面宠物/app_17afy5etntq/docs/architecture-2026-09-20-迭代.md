# 菇事通 增量架构设计 — 2026-09-20 迭代（生产监测 × 阶段计件联动）

- 基线版本：v0.2.6（Electron 32 + React 19 + Vite 6 + TS + Tailwind）
- 上游输入：`docs/prd-2026-09-20-迭代.md`（R0-R7）+ 用户已拍板决策 Q3/Q4/Q5/Q8
- 撰写：架构师 高见远（Bob）
- 设计原则：最小变更、复用现有服务（monitorStats/harvestPlan/roomCards/readonlyDataBridge）、不动 rolePermissions 夹逼语义、全部新增 UI 遵循浅色专业风格与 ReadOnlyGate/usePermission 权限出口

---

## 1. 实现方案（逐条 R0-R7）

### R0 阶段计件新增单位「架、箱」

**改动点（单点扩散，类型驱动）**：
- `src/data/stagePiecework.ts`：`PieceworkUnit` 联合类型追加 `'架' | '箱'`；`UNIT_OPTIONS` / `UNIT_VALUES` 追加两项。`convertQuantity` 现有兜底逻辑（无定义换算直接返回原值）天然满足 Q8「不换算」要求，**零修改**。
- 录入整数校验：`StagePieceworkTable.tsx` 中对「袋」单位数量取整的分支扩展为 `unit === '袋' || unit === '架' || unit === '箱'`（架/箱与袋一致：非负整数）。
- 下游影响面均为 `unit` 字符串透传，无逻辑分支：岗位单价下拉（PositionPriceSettings 用 `UNIT_VALUES.map`，自动获得新选项）、统计汇总按单位分组（MonthlySummaryTable 按 `unit` 分组键天然隔离，不与「袋」合并）、导出（styledStageExport 单位列直接显示字符串）、绩效/补贴审核（只消费 `dailyWage`，不受影响）。
- **袋口径防护**：本期新增的所有「袋数」统计（每日生产行、计划实际值、单袋成本分母）一律从 `defaultQuantities`（默认产量 map，仅前段袋数场景使用）或 `unit === '袋'` 过滤取数，架/箱记录永不混入。工资口径（前段总成本）按 `dailyWage` 求和、不限单位。

### R1 时间选择器 月/日双粒度

**状态模型**（`ProductionMonitorPage.tsx` 改造）：

```ts
// 现状: selectedMonth: string ('YYYY-MM')
// 改为:
interface SelectedPeriod {
  granularity: 'month' | 'day';
  month: string;          // 'YYYY-MM'，两种粒度共用（日粒度下 = 所选日所在月）
  day: string | null;     // 'YYYY-MM-DD'，仅 granularity==='day' 时非空
}
```

- 头部新增 `月 | 日` Segmented 切换（两个按钮的轻量实现，不引依赖）+ 现有 `<input type="month">`（月粒度）/ 新组件 `CalendarPeriodPicker`（日粒度：自研月视图日历弹层，周一起始、选中日 primary 高亮，复用 harvestPlan.getMonthWeeks 的周语义不必——纯展示网格即可）。
- 粒度记忆：新 key `monitor_period_granularity`（普通 key，非 user scope，不入备份——见 §7 共享知识）。
- 统计分流：`monitorStats.calcMonitorProductionStats` 的入参 `IMonitorStatsInput` 增加可选 `day?: number`（1..31）。**同一函数双模式**：
  - 月模式（day 缺省）：行为与 v0.2.6 逐字节一致（AC-1-2 无回归）；
  - 日模式：`sumStageDefault` 只累加该日；`lrInoculation`（日模式）= 该日 phase1 默认产量（日口径下不存在"末日扣除"）；`lrHarvest = dailyHarvestQty[day]`；`lrDry` 只算该日；`fruitingWindow` = 该日 +102 天的单点区间（start=end）；`dailyHarvestQty` **仍返回全月数组**（PlanSection 采收卡"日实际"与月内周段聚合依赖它）。
- 考勤/招聘/离职统计：日粒度下按 `r.date === selectedPeriod.day` 过滤；出勤率单日无意义 → 日粒度隐藏出勤率卡（其余 4 卡保留）。Boos-OA 裁剪规则不变。
- 只读角色：桥接快照数据形状不变，`day` 仅是计算入参，ro_cache 链路自动生效（AC-1-3）。

### R2.1 数字化一览·生育室管理（迁移 + 一键清除）

- `RoomCardsSection` 整体从看板主流程迁入新区块 `DigitalOverviewSection` 页签①；`ProductionMonitorPage.tsx` 中原挂载点（L337-338）删除，避免双份展示（AC-2-1）。组件数据逻辑、ro_cache 快照取数、`mogu-room-cards-change` / `mogu-ro-cache-change` 事件监听全部原样保留。
- 页签①不接收 `selectedPeriod` props → 天然满足 AC-2-3。
- 一键清除：
  - `roomCards.ts` 新增纯函数 `clearRoomData(data, roomIndex): IRoomCardsData`：置 `inStockDate=null`、全部批次 `inStockQtyBags=null / inoculationDateRaw=''`，保留 `roomNo`，刷新 `updatedAt`；
  - 卡片右上角新增 Eraser 图标按钮（仅 `editable` 可见，权限口径 `canEdit('production-monitor') || canEdit('stage-production')` 原样传递）；点击弹受控确认小弹层（复用项目现有 Dialog 组件，文案：「将清空 X 号室的入库日期、入库数量、接种日期，不可撤销」）；确认后走 `saveRoomCards` → 既有事件广播刷新（AC-2-2）。

### R2.2 数字化一览·每日生产（只读明细）

- 新组件 `DailyProductionSection`（纯展示，无任何编辑控件，只读角色可见）。
- 数据源新服务函数 `planChain.calcDailyProductionRows(snapshot, year, month)`（见 §4 伪代码 A）：行 = 接种日（装袋日+1）落在所选月份的批次；按 Q4 决策**只走装袋+1 推算，不读第二阶段实际记录**；袋数仅取 phase1 默认产量（Q8：不涉及架/箱）。
- 跟随 `selectedPeriod` 的 month 变化（日粒度下仍按其所在月展示整月）；空态「当月无接种数据」；底部合计行（接种数量、预计采收 kg 求和）。

### R2.3 数字化一览·人工成本（手动录入月度总工资）

- 新组件 `LaborCostSection`：月度列表（月份 / 人员总工资（元，2 位小数）/ 备注 / 录入时间）+ 录入/修改表单。编辑权 = `canEdit('production-monitor') || canEdit('stage-production')`；只读角色输入置灰（经 ReadOnlyGate）。
- 存储：新 key `monitor_labor_cost_monthly`，结构 `Record<'YYYY-MM', ILaborCostEntry>`。**三处登记**（见 §7）：
  1. `userScopedStorage.USER_SCOPED_KEYS` 登记 → 用户隔离；
  2. `userDataBackup.ts` 登记为 user scope 设置项（dataType `monitor_labor_cost_monthly`）→ 随「上传数据/下载数据」走服务器快照分发；
  3. `IStagePieceworkSnapshot` 增加 `laborCostMonthly` 字段 + `readonlyDataBridge.buildStagePieceworkPayload` 增加 `data_type='monitor_labor_cost_monthly'` 取数 → 只读角色经 ro_cache 只读可见（与 roomCards 完全同一条分发链）。
- 展示：手动值与自动核算的前段总成本（R3-a，同月）并列对照，互不覆盖（Q7）。
- **兼容说明**：快照 payload 增加字段为向后兼容追加；只读端缺字段 → 按空对象处理显示"未同步"，提示文员重新上传一次数据。

### R3 前段总成本 / 前段单袋成本

- 新服务 `src/services/frontCost.ts`（纯函数，输入统一为 `IStagePieceworkSnapshot`，本地/快照同口径）：
  - `calcFrontTotalCost(records, {year, month, day?})`：Σ `dailyWage`，`stageKey ∈ {phase1, phase2, phase3}`（由 `STAGE_PIECEWORK_CONFIGS.filter(c => c.section==='front')` 动态取，不硬编码），不限计件单位；日模式只算当日（AC-3-1/3-2）。
  - `calcFrontUnitCost(snapshot, year, month | day)`：三分项 W1/Q1、W2/Q2、W3/Q3 + M′ 众数月推算（见 §4 伪代码 C）。分母为 0 → 该项 value=0 且 `missing: true`（UI 显示 ⚠，不出 NaN/Infinity，AC-3-4）；结果 2 位小数（元/袋）。
- 新组件 `FrontCostSection`（两张卡片，位于 PlanSection 下方）：总成本大字金额随月/日联动；单袋成本大字 + 三分项小字（含各自取数月份标注，如「第三阶段 7 月：…」）。
- 工资取 `stagePieceworkRecords`（经快照），产量取 `defaultQuantities`（复用 `makeDefaultQuantityKey`，与 monitorStats.sumStageDefault 同构）。

### R4 装袋计划：整数 + 五粒度「计划 vs 实际」

- `PlanSection.tsx` 装袋卡改造：五档（年度/季度/月度/周/日）每格显示「计划 X / 实际 Y」。
- 计划值：`harvestPlan.calcPlanBreakdown` 公式不动，展示层 `Math.round` 取整；年度录入值校验取整（PlanSection 内联编辑与 StageAnnualPlanSettings 双入口均加 `Math.round`）；完成率仍用 raw 未取整值。
- 实际值：新服务 `planChain.calcPlanActuals(...)`（见 §4 伪代码 D）：年=12 个月 phase1 默认产量和、季=该季 3 个月和、月=当月和（= lrBagging 同源，AC-4-3）、周=所选月第 n 周段内日和（复用 `getMonthWeeks`）、日=当日值（月粒度下日档 = 当月日均；日粒度下锚定所选日）。

### R5 搔菌计划：取消自定义 + 工艺链推算

- **移除自定义入口**：
  - `PlanSection.tsx` 搔菌卡：删除 Pencil 编辑按钮与内联编辑分支；卡片角标注「按装袋 +74 天自动推算」；
  - `StageAnnualPlanSettings.tsx`：`PLAN_ITEMS` 移除 `lrSojun` / `lrHarvest` 条目（仅保留装袋），表格列/编辑按钮/删除逻辑同步收窄为单列；**历史 key `lr_sojun_plan` / `lr_harvest_plan` 数据不删除、不读取（忽略）**（Q3 决策），`userScopedStorage`/`userDataBackup` 登记不动（本地数据保留）。
- 计划值（推算）：`planChain.calcSojunPlanByChain(snapshot, period)`：`Σ phase1 默认产量(d)`，其中 `d + 74 天 ∈ P`（P ∈ 年/季/月/周/日）。`DefaultQuantityMap` 是全量 map（key 含全日期），**按日期 key 直接取数，无需回溯窗口**——天然支持装袋日在上月/更早的跨月取数。
- 实际值：期间 P 内 phase3 默认产量之和（与 lrScratch 同源，AC-5-3）。
- 五档双值、整数显示；月完成率徽标保留（基于推算计划 raw 值）。

### R6 采收计划：取消自定义 + 动态推算 + 四项内容

- 与 R5 同步移除编辑入口与年度计划条目；卡片角标注「按搔菌入库 +28 天自动推算」。
- 推算：`planChain.calcHarvestPlanByChain`：预计采收袋数 = `Σ phase3 默认产量(s)`，`s + 28 ∈ P`（复用常量 `INCUBATION_DAYS=28` 语义，常量从 roomCards 导入或本地声明同值并注释同源）；预计鲜菇 kg = 袋数 × `KG_PER_BAG_EXPECTED`(0.793，Q6 沿用不配置化)。
- 四项显示：① 预计采收袋数（整数）② 预计采收鲜菇 kg（2 位小数）③ 本月实际采收 kg = `lrHarvest`（月粒度；日粒度 = 所选日当日值）④ 日实际采收 kg：**Q5 决策——月粒度 = 系统今天的实时采收值**（今天不在所选月时显示 0），日粒度 = 所选日值。数据源 `dailyHarvestQty`（monitorStats 同源，AC-6-3）。
- 五档「计划 vs 实际」：计划 = 预计袋数/kg 双行，实际 = 期间内实际采收 kg（年/季=各月和、周=周段和、日=当日/所选日）。

### R7 Web 部署人工检测

纯流程，不改代码。交付时附 AC 核对清单（PRD 各 AC 编号 + 本设计 §6 一致性审查点）。走既有「发布为应用」流程，人工检测通过后排期 v0.2.7 桌面发版（不在本期）。

### 架构模式说明

延续现有分层：`src/data/*`（类型+常量+存储原语）→ `src/services/*`（纯函数统计/推算，本地与 ro_cache 快照同形状入参）→ `src/pages/*/sections/*`（展示组件）。本期不新增状态管理库，全部用现有 `useState/useMemo` + window 事件（`mogu-room-cards-change` / `mogu-ro-cache-change` / `mogu-annual-plan-change`）模式。

---

## 2. 文件清单

### 新增文件

| 文件 | 要点 |
|---|---|
| `src/services/planChain.ts` | 工艺链推算核心（唯一实现点）：`calcDailyProductionRows`（R2.2 每日生产行）、`calcSojunPlanByChain`（R5）、`calcHarvestPlanByChain`（R6）、`calcPlanActuals`（R4/R5/R6 五粒度实际值）、粒度期间工具 `resolvePeriodRange(period)`（年/季/月/周/日 → 日期区间）、日期±N 天（复用 `stagePiecework.addDays`，不重写） |
| `src/services/frontCost.ts` | `calcFrontTotalCost`（R3-a）、`calcFrontUnitCost` + `IFrontUnitCostResult`（R3-b，含 M′ 众数月推算） |
| `src/services/laborCost.ts` | `loadLaborCostMonthly / saveLaborCostMonthly / getLaborCostEntry`（key `monitor_labor_cost_monthly`，经 getUserScopedKey；保存时 dispatch `mogu-labor-cost-change`） |
| `src/pages/ProductionMonitorPage/sections/DigitalOverviewSection.tsx` | 数字化一览容器：三页签（生育室管理 / 每日生产 / 人工成本），Tab 状态内部管理；接收 `selectedPeriod`（页签②③用）与快照取数逻辑 |
| `src/pages/ProductionMonitorPage/sections/DailyProductionSection.tsx` | R2.2 只读明细表（6 列 + 合计行 + 空态） |
| `src/pages/ProductionMonitorPage/sections/LaborCostSection.tsx` | R2.3 月度录入列表 + 前段总成本对照行 |
| `src/pages/ProductionMonitorPage/sections/FrontCostSection.tsx` | R3 两卡片（总成本 + 单袋成本三分项） |
| `src/pages/ProductionMonitorPage/sections/CalendarPeriodPicker.tsx` | R1 日粒度日历弹层（月视图网格、周一起始、选中日 primary 高亮、前后月翻页） |

### 修改文件

| 文件 | 要点 |
|---|---|
| `src/data/stagePiecework.ts` | R0：`PieceworkUnit` + `'架'\|'箱'`；`UNIT_OPTIONS`/`UNIT_VALUES` 追加；注释声明不与袋换算 |
| `src/services/monitorStats.ts` | `IMonitorStatsInput` + `day?: number`；`calcMonitorProductionStats` 双模式；`IStagePieceworkSnapshot` + `laborCostMonthly?: Record<string, ILaborCostEntry>`；`loadLocalStagePieceworkSnapshot` 打包新字段 |
| `src/services/roomCards.ts` | 新增 `clearRoomData(data, roomIndex)` 纯函数 |
| `src/services/readonlyDataBridge.ts` | `buildStagePieceworkPayload` 取 `monitor_labor_cost_monthly` 最新快照入 payload（缺失 → `{}`） |
| `src/services/userScopedStorage.ts` | `USER_SCOPED_KEYS` 登记 `monitor_labor_cost_monthly` |
| `src/services/userDataBackup.ts` | 备份/恢复清单登记 `monitor_labor_cost_monthly`（user scope、isSettings: true，与 production_room_cards 同模式）+ 中文标签「人工成本月度录入」 |
| `src/pages/ProductionMonitorPage/ProductionMonitorPage.tsx` | `selectedPeriod` 状态模型 + Segmented 切换 + CalendarPeriodPicker；考勤/招聘/离职日模式过滤；productionStats 传 `day`；挂载 `DigitalOverviewSection` / `FrontCostSection`；移除原 RoomCardsSection 挂载；粒度记忆读写 |
| `src/pages/ProductionMonitorPage/sections/PlanSection.tsx` | 重写：装袋五档双值+取整；搔菌/采收推算卡（移除编辑）；采收四项；props 从 `selectedMonth` 扩为 `selectedPeriod`（month+day） |
| `src/pages/ProductionMonitorPage/sections/RoomCardsSection.tsx` | 迁入数字化一览；卡片加一键清除按钮 + 确认弹层；调用 `clearRoomData` |
| `src/pages/StageProductionPage/sections/StageAnnualPlanSettings.tsx` | `PLAN_ITEMS` 收窄为仅装袋；表格列/编辑/删除同步；录入值取整校验 |
| `src/pages/StageProductionPage/sections/StagePieceworkTable.tsx` | 架/箱单位整数校验（复用袋的取整分支）；单位下拉自动获得新选项（UNIT_VALUES 驱动，确认无硬编码） |
| `src/pages/StageProductionPage/sections/PositionPriceSettings.tsx` | 确认下拉由 UNIT_VALUES 驱动无硬编码（预期仅注释/校验级改动） |

> 明确不动：`harvestPlan.ts`（公式唯一实现点保持）、`rolePermissions.ts`（夹逼语义）、`performanceCalc`/补贴审核、`convertQuantity`（兜底透传即满足 Q8）。

---

## 3. 数据结构与接口（新增/扩展）

```ts
// ===== stagePiecework.ts（扩展） =====
export type PieceworkUnit = '袋' | '框' | '吨' | 'kg' | '计时' | '架' | '箱';

// ===== laborCost.ts（新增） =====
/** 单月人工成本录入 */
export interface ILaborCostEntry {
  /** 人员总工资（元，2 位小数） */
  amount: number;
  /** 备注（P1，可空） */
  note?: string;
  /** 最后录入时间 ISO */
  updatedAt: string;
}
/** key: 'YYYY-MM' → 录入项 */
export type LaborCostMonthlyMap = Record<string, ILaborCostEntry>;
export const LABOR_COST_KEY = 'monitor_labor_cost_monthly';

// ===== monitorStats.ts（扩展） =====
export interface IMonitorStatsInput {
  year: number;
  month: number;
  /** 日粒度（1..31）；缺省 = 月模式（v0.2.6 行为） */
  day?: number;
  snapshot: IStagePieceworkSnapshot;
}
export interface IStagePieceworkSnapshot {
  // ...现有四字段不变
  /** 人工成本月度录入（R2.3；只读角色经快照分发） */
  laborCostMonthly?: LaborCostMonthlyMap;
}

// ===== planChain.ts（新增） =====
/** 看板时间选择状态（R1，ProductionMonitorPage 持有） */
export interface SelectedPeriod {
  granularity: 'month' | 'day';
  month: string;        // 'YYYY-MM'
  day: string | null;   // 'YYYY-MM-DD'（日粒度）
}
/** 计划推算期间档位 */
export type PlanGranularity = 'annual' | 'quarter' | 'month' | 'week' | 'day';
/** 期间区间（含端点） */
export interface IPeriodRange { start: string; end: string; } // 'YYYY-MM-DD'

/** R2.2 每日生产行（只读明细） */
export interface IDailyProductionRow {
  seq: number;                 // 按接种日期升序 1..n
  bagDate: string;             // 装袋日 'YYYY-MM-DD'（=接种日-1）
  inoculationDate: string;     // 接种日 = 装袋日 + 1
  qtyBags: number;             // 接种数量（袋）= 该装袋日 phase1 默认产量
  scratchDate: string;         // 搔菌日 = 装袋日 + 74
  harvestDate: string;         // 采菇日 = 搔菌日 + 28（= 装袋日 + 102）
  expectedKg: number;          // qtyBags × KG_PER_BAG_EXPECTED，2 位小数
}
export interface IDailyProductionResult {
  rows: IDailyProductionRow[];
  totalBags: number;
  totalExpectedKg: number;
}

/** R5/R6 链路推算计划 */
export interface IChainPlanResult {
  value: number;   // 期间内推算量（袋，未取整）
  display: number; // Math.round
}
export interface IHarvestChainResult {
  expectedBags: number;      // 预计采收袋数（raw）
  expectedBagsDisplay: number;
  expectedKg: number;        // × 0.793，2 位小数
}

/** R4/R5/R6 五粒度实际值 */
export interface IPlanActuals {
  annual: number; quarter: number; month: number;
  week: number; weekIndex: number;  // 周段序号（1..n，复用 getMonthWeeks）
  day: number;                      // 语义随粒度：日粒度=所选日；月粒度=当日实时（采收）/当月日均（装袋/搔菌）
}

// ===== frontCost.ts（新增） =====
export interface IFrontCostPeriod { year: number; month: number; day?: number; }
export interface IFrontUnitCostItem {
  label: string;          // '第一阶段' | '第二阶段' | '第三阶段'
  wage: number;           // W（元）
  qty: number;            // Q（袋）
  takeMonth: string;      // 取数月份 'YYYY-MM'（第三阶段 = M′）
  value: number;          // W/Q（元/袋，2 位小数）；分母 0 → 0
  missing: boolean;       // 分母为 0（当月无产量数据）→ UI 显示 ⚠
}
export interface IFrontUnitCostResult {
  items: IFrontUnitCostItem[];  // 固定 3 项
  total: number;                // 三项之和（元/袋，2 位小数）
  primeMonth: string | null;    // M′（众数月）；无装袋数据 → null
}
```

---

## 4. 关键算法伪代码

### A. 每日生产行推算（R2.2，Q4 决策：只走装袋+1，不读第二阶段实际记录）

```
calcDailyProductionRows(snapshot, year, month):
  rows = []
  // 只需扫当月每一天作为"接种日"，取其前一日装袋量
  for day in 1..daysInMonth(year, month):
    bag = snapshot.defaultQuantities[key('phase1', y, m, day-1 前一日)]   // addDays(-1)，跨月自动处理
    if bag > 0:
      inocDate = day 所在日
      scratch = addDays(y, m, day, 73)   // 接种+73 = 装袋+74
      harvest = addDays(y, m, day, 73+28)
      rows.push({ inocDate, qtyBags: bag, scratchDate, harvestDate,
                  expectedKg: round2(bag * KG_PER_BAG_EXPECTED) })
  sort rows by inocDate asc; seq = 1..n
  return { rows, totals }
```
> 口径自检（AC-2-4）：5/10 装袋 1000 → 接种 5/11、搔菌 5/11+73=7/23、采菇 7/23+28=8/20、793.00 kg ✅

### B. 工艺链日期常量（唯一规则，全部复用既有 addDays）

```
搔菌日 = 装袋日 + 1(接种) + 23(前培) + 50(后培入库) = 装袋日 + 74
采收日 = 搔菌日(搔菌入库) + 28(生育养护, INCUBATION_DAYS 同源) = 装袋日 + 102
导出常量: SOJUN_OFFSET_DAYS = 74; HARVEST_AFTER_SOJUN_DAYS = 28; （供 R5/R6/R2.2 引用，禁止散落字面量）
```

### C. 前段单袋成本（R3-b，M′ = 装袋量加权众数月，Q9 接受简化）

```
calcFrontUnitCost(snapshot, {year, month, day?}):
  W(stage, m) = Σ r.dailyWage  where r.stageKey==stage && r.year-month == m && (day? r.day==day)
  Q(stage, m) = Σ defaultQuantities[key(stage, m 的每一天)]          // 仅袋口径
  // M′ 推算：当月每个装袋日 d → 搔菌月 = monthOf(addDays(d, 74))，按袋数加权
  weights = Map<YYYY-MM, number>
  for d in 当月有 phase1 默认产量的日:
    weights[monthOf(addDays(d,74))] += qty(d)
  M′ = weights 中袋数最大的月份（并列取最早月）；weights 空 → M′=null

  i1 = { wage: W(phase1, M), qty: Q1(M) }         // M = 所选月
  i2 = { wage: W(phase2, M), qty: Q2(M) }
  i3 = { wage: W(phase3, M′), qty: Q3(M′) }       // M′ 无数据 → missing=true, value=0
  total = round2(Σ item.value)，每项 value = qty>0 ? round2(wage/qty) : 0
```
> 日粒度：M = 该日所在月、日工资只取当日；M′ = 该日+74 所在月。

### D. 五粒度实际值聚合（R4/R5/R6 共用）

```
calcPlanActuals(stageDailyOrHarvestSeries, period, selectedPeriod):
  // 输入为"每日值 map"：phase1/phase3 用 defaultQuantities；harvest 用 dailyHarvestQty（或跨月按 records 重建）
  sumRange(range) = Σ value(d) for d ∈ range
  annual  = sumRange(当年 01-01..12-31)
  quarter = sumRange(所选季 3 个月区间)
  month   = sumRange(所选月)
  week    = sumRange(getMonthWeeks(所选月)[weekIndex])   // 周一起始跨月截断，复用 harvestPlan
  day     = selectedPeriod.granularity=='day' ? value(所选日)
            : (装袋/搔菌: 当月日均 = month/daysInMonth；采收(Q5): 当天实时 value(今天)，今天不在所选月 → 0)
```

### E. 推算计划（R5/R6）

```
calcSojunPlanByChain(snapshot, P):   Σ phase1 默认产量(d)  where addDays(d,74) ∈ P
calcHarvestPlanByChain(snapshot, P): Σ phase3 默认产量(s)  where addDays(s,28) ∈ P
// DefaultQuantityMap 按全日期 key 取数，天然跨月；P 由 resolvePeriodRange(粒度, year, month, weekIndex, selectedDay) 给出
```

### F. 月/日双粒度状态流（R1）

```
ProductionMonitorPage:
  const [period, setPeriod] = useState<SelectedPeriod>(loadGranularityPref())
  effectiveMonth = period.granularity=='day' ? period.day.slice(0,7) : period.month
  productionStats = calcMonitorProductionStats({ year, month, day: period.granularity=='day' ? Number(day.slice(8)) : undefined, snapshot })
  // PlanSection / DailyProductionSection / LaborCostSection / FrontCostSection 均接收 { month: effectiveMonth, day, granularity }
```

---

## 5. 任务列表（有序，≤5）

| ID | 任务 | 涉及文件 | 实现要点 | 依赖 | 规模 |
|---|---|---|---|---|---|
| **T01** | 数据与类型基础层（R0 + 存储契约） | `data/stagePiecework.ts`、`services/monitorStats.ts`、`services/roomCards.ts`、`services/laborCost.ts`（新）、`services/userScopedStorage.ts`、`services/userDataBackup.ts`、`services/readonlyDataBridge.ts` | 单位+架/箱；monitorStats 双模式（day 入参）+ snapshot 加 laborCostMonthly；clearRoomData；laborCost 存取服务；三处存储登记（user scope / 备份 / 桥接 payload） | 无（起点） | 中 |
| **T02** | 工艺链与成本算法服务（纯函数层） | `services/planChain.ts`（新）、`services/frontCost.ts`（新） | §4 伪代码 A-E 全量实现：每日生产行、搔菌/采收链路推算计划、五粒度实际值、前段总成本/单袋成本+M′ 众数月；日期偏移常量唯一化（74/28/102） | T01（类型/常量） | 中偏大（算法核心，需按 AC-2-4/3-3/5-2/6-2 自测用例先行） |
| **T03** | 监测看板主体改造（R1 + R4/R5/R6 + R3 UI） | `pages/ProductionMonitorPage/ProductionMonitorPage.tsx`、`sections/PlanSection.tsx`（重写）、`sections/CalendarPeriodPicker.tsx`（新）、`sections/FrontCostSection.tsx`（新） | selectedPeriod 状态模型+Segmented+日历弹层+粒度记忆；考勤/招聘/离职日模式分流；PlanSection 五档双值+取整+推算+移除搔菌/采收编辑；FrontCostSection 两卡片 | T01、T02 | 大 |
| **T04** | 数字化一览区块（R2.1/R2.2/R2.3） | `sections/DigitalOverviewSection.tsx`（新）、`sections/DailyProductionSection.tsx`（新）、`sections/LaborCostSection.tsx`（新）、`sections/RoomCardsSection.tsx`（迁移+一键清除） | Tab 容器；RoomCardsSection 迁入（原挂载移除在 T03 侧）+一键清除+确认弹层；每日生产只读表；人工成本录入+对照行+ReadOnlyGate | T01、T02；与 T03 **可并行**（T04 不依赖 T03 的文件，仅最终在 T05 集成时确认挂载顺序） | 大 |
| **T05** | 阶段计件页适配 + 全局一致性审查 | `pages/StageProductionPage/sections/StageAnnualPlanSettings.tsx`、`sections/StagePieceworkTable.tsx`、`sections/PositionPriceSettings.tsx` + 全局回归核对 | 年度计划收窄为仅装袋（历史 key 保留不读）；架/箱整数校验；单位下拉硬编码排查；**全局一致性审查点**（见下） | T01-T04 | 中 |

**全局一致性审查点（T05 必查清单）**：
1. 袋口径唯一性：所有「袋」统计只来自 phase1/phase3 默认产量或 `unit==='袋'` 记录，架/箱零混入（AC-0-4）；
2. 天数常量唯一：74/28/102 只在 planChain 声明，roomCards.INCUBATION_DAYS 与其注释互相引用不重复定义；
3. 双数据源同口径：每个新统计函数均以 `IStagePieceworkSnapshot` 为入参，本地打包与 ro_cache 快照走同一函数（含人工成本对照、每日生产行）；
4. 移除面回归：搔菌/采收编辑入口三处全清（PlanSection 铅笔、StageAnnualPlanSettings 条目、确认无其他 PLAN_KEYS.lrSojun/lrHarvest 消费方——StageProductionPage 懒加载引用保留但组件内已无该项）；
5. 月模式零回归：`day` 缺省时 monitorStats 输出与 v0.2.6 逐字段一致（AC-1-2）、PlanSection 装袋月实际 = lrBagging（AC-4-3）、旧数据（无架/箱、无 laborCost）加载/导出无回归（AC-0-3）；
6. 权限出口：一键清除/人工成本编辑均经 `canEdit('production-monitor') || canEdit('stage-production')`；只读角色全部经 ReadOnlyGate 置灰或隐藏。

---

## 6. 风险与待明确

1. **快照兼容窗口**（低）：`laborCostMonthly` 为快照追加字段，只读角色在文员**重新上传一次数据**前看不到人工成本录入值 → UI 按"未同步"空态提示，不报错。需在交付说明中提示运营顺序（文员先上传）。
2. **日粒度下「接种」卡口径**（低）：月口径 `lrInoculation = 装袋 − 末日`；日口径定义为"该日装袋量"。已在设计中固定，若产品复核有异议仅改 monitorStats 一处。
3. **周档跨粒度语义**（低）：年/季档下的"周"沿用所选月的周段合计（保持现有 getMonthWeeks 语义），不做年的 52 周切分（非目标 5 精神）。
4. **M′ 众数月并列**（极低）：跨 3 个搔菌月且并列时取最早月（已在伪代码固定，Q9 接受简化）。
5. **架/箱参与既有换算类 UI**（低）：MonthlySummaryTable 等若存在"框↔袋折算列"展示，需确认对架/箱显示"—"（不折算）；T05 排查点。

---

## 7. 共享知识（跨文件约定）

1. **新 localStorage key**：
   - `monitor_labor_cost_monthly`：user scope（USER_SCOPED_KEYS 登记）+ 备份/恢复（userDataBackup 登记，isSettings: true，标签「人工成本月度录入」）+ 桥接快照分发（buildStagePieceworkPayload，data_type 同名）；
   - `monitor_period_granularity`：纯 UI 偏好（'month'|'day'），**不隔离、不备份、不进快照**（与 ro_cache 同理的轻量偏好，避免污染备份清单）。
2. **权限 areaKey 建议**：数字化一览**不新增 areaKey**，纳入既有 `production-monitor`（NAV_GROUP_AREAS.production_monitor 已有，零权限系统改动）。理由：① 一键清除/人工成本编辑权口径现方案即为 `canEdit('production-monitor') || canEdit('stage-production')`，与生育室卡一致；② 新增 areaKey 需要服务器 custom_roles.permissions 配置联动与夹逼语义回归验证，成本远超收益。只读角色桥接影响：ro_cache 快照 payload 追加 `laborCostMonthly`，`StagePieceworkPayload` 形状向后兼容，`shouldUseBridgeData` 判定逻辑零改动。
3. **日期推算常量唯一化**：`SOJUN_OFFSET_DAYS=74`、`HARVEST_AFTER_SOJUN_DAYS=28`、装袋→采收 102（复用 `DAYS_BAGGING_TO_FRUIT`）统一从 planChain / stagePiecework 导入，禁止字面量散落；`INCUBATION_DAYS=28`（roomCards）与采收推算同口径，注释互相引用。
4. **数值精度约定**：金额与 kg 2 位小数（round2）；袋数展示四舍五入取整；完成率用未取整 raw 值。
5. **事件约定**：新增 `mogu-labor-cost-change`（laborCost 保存后 dispatch，LaborCostSection/FrontCostSection 监听）；复用 `mogu-room-cards-change`、`mogu-ro-cache-change`、`mogu-annual-plan-change` 不新增语义。
6. **单位语义**：`架`、`箱` 与袋/框无换算（convertQuantity 透传）；架/箱记录参与工资求和，不参与任何袋数口径。
