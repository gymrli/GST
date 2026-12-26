# 菇事通 增量架构设计与任务分解（2026-09-18 优化迭代）

> 基线：v0.1.997（Electron 32 + React 19 + Vite 6 + TS + Tailwind + shadcn/ui + sonner）
> 对应增量 PRD：`docs/prd-2026-09-18-优化迭代.md`
> 撰写：高见远（架构师）　日期：2026-09-18
> 硬约束：**不改服务端**（D:\app-server\routes\auth.js 不可动）；最小变更；全部改动通过 `npm run typecheck` / `npm run lint`。

---

## Part A 实现方案

### 1. 实现方案总览

#### 1.1 核心技术难点与对策

| 难点 | 对策 |
|---|---|
| ① 权限 fail-closed：未知角色/无 permissions 时生产管理分组仍显示 | 改造 `rolePermissions.ts`：permissions 非空时成为**唯一**判定源；未知角色无 permissions 时仅保留基础分组（analysis / production_monitor）；新增静态只读角色 key；页面级 edit 判定新增 `hasAreaEditPermission` |
| ② 只读模式无统一禁用机制（NFR-1 要求"禁止按角色名硬编码放行"） | 新增 `hooks/usePermission.ts` + `components/ReadOnlyGate.tsx`：所有页面编辑入口统一经 `canEdit(areaKey)` 判定，视图层用 `<ReadOnlyGate>` 包裹 |
| ③ 跨用户只读数据（服务端不可改） | 新建 `services/readonlyDataBridge.ts`，双适配器设计：方案A（服务器聚合接口，**预留**）→ 方案B'（复用现有按 user_id 取快照的下载接口，**本期主路径**，需联调验证服务端是否校验归属）→ 方案B（文员端上传快照，**兜底**）。数据落 `ro_cache_*` 独立命名空间 |
| ④ 计划四级推算（周定义复杂：周一起始、自然月切分、4-6周、跨月截断） | 纯函数服务 `services/harvestPlan.ts`，周切分独立可测；展示值四舍五入、累计用未舍入原值（函数返回 raw + rounded 双值） |
| ⑤ 补贴核算与 calcPerformance 并存、互不影响 | 独立服务 `services/subsidyCalc.ts`（纯函数、不触碰存储），UI 作为 PerformanceAudit 独立子区块，独立设置 key `subsidy_calc_settings` |
| ⑥ 生育室卡 36 间 × 3 批次 + 采收日推算 + 只读分发 | `services/roomCards.ts`（幂等初始化 + 解析器）+ `RoomCardsSection.tsx`；只读数据经 bridge 快照携带 `roomCards` 字段分发 |
| ⑦ 监测看板统计口径需同时吃"本地数据"与"只读快照"两路数据源 | 抽取 `services/monitorStats.ts`：输入统一的 `IStagePieceworkSnapshot`，本地/桥接两路同口径计算（烘干修复 R3-3 一并在此收敛） |

#### 1.2 框架选择（零新增依赖）

- UI：沿用现有 React 19 + Tailwind + shadcn/ui 原语（card/table/dialog/select/calendar）+ lucide-react 图标；36 间卡片网格用 `grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6`（6×6）。
- 日期选择：RoomCard 入库日期用原生 `<input type="date">`（监测看板顶部月份选择已是此风格，避免引入 date-fns/radix Calendar 的额外适配）。
- 导出：xlsx（已有）；导出能力沿用 PerformanceAudit 现有导出工具。
- toast：sonner（已有，app.tsx 根部已挂载 Toaster）。
- 图表：双孢菇数据分析的成本趋势沿用 DashboardPage 现有图表手段（AnnualBarChart / 简单 div 柱状），不引 recharts 新能力。

#### 1.3 架构模式

保持现有分层：`pages`（视图）→ `hooks`（会话/权限）→ `services`（纯函数 + 存储封装）→ `data`（静态模型）。本次全部为增量，不引入新状态管理库；只读桥接用 window 事件（`mogu-ro-cache-change`，仿照现有 `mogu-capacity-data-change`）做跨组件失效通知。

### 2. 文件清单（绝对路径）

#### 2.1 修改文件

| # | 文件 | 职责变更 |
|---|---|---|
| M1 | `G:\工作台源码\app_17afy5etntq\src\services\rolePermissions.ts` | fail-closed 改造；新增静态只读角色 `lr_manager`/`bsm_manager`；新增 `hasAreaEditPermission`、`isAdminRole`、基础分组兜底常量 |
| M2 | `G:\工作台源码\app_17afy5etntq\src\services\userScopedStorage.ts` | USER_SCOPED_KEYS 登记 6 个新 key；注释标注 `ro_cache_*` 排除在备份/恢复/重置链路外 |
| M3 | `G:\工作台源码\app_17afy5etntq\src\components\Layout.tsx` | ① NAV_GROUPS：analysis 组"看板分析"→"双孢菇数据分析"；② 导航渲染 L1183-1255：`isGroupAllowed` 时无权限项直接隐藏（替代灰显 opacity-40，见 §3.3）；③ 下载数据对话框：只读角色/Boos-OA 分流至 readonlyDataBridge；④ Boos-OA 网页端挂载 `useReadonlyBridgeAutoFetch` |
| M4 | `G:\工作台源码\app_17afy5etntq\src\pages\DashboardPage\DashboardPage.tsx` | 更名页头；删 AttendanceStatsPanel/StageCapacityPanel 引用；部门下拉数据源仅 bsmEmployees；新增三面板挂载；Boos-OA 视图（刷新控件+数据截至+隐藏上传/编辑入口） |
| M5 | `G:\工作台源码\app_17afy5etntq\src\pages\ProductionMonitorPage\ProductionMonitorPage.tsx` | 人员变动移至考勤下方；删双孢菇采收卡；烘干口径修复（改调 monitorStats）；Boos-OA 条件裁剪；计划区块+生育室卡挂载；刷新控件+数据截至 |
| M6 | `G:\工作台源码\app_17afy5etntq\src\pages\PieceworkPage\sections\PerformanceAudit.tsx` | 新增"产能补贴核算"子 Tab 入口 |
| M7 | `G:\工作台源码\app_17afy5etntq\src\pages\PieceworkPage\PieceworkPage.tsx` | 产能数据页新增"年度采收计划"录入位（挂 HarvestPlanSettings） |
| M8 | `G:\工作台源码\app_17afy5etntq\src\pages\StageProductionPage\StageProductionPage.tsx` | 阶段计件页新增"年度计划"录入位（装袋/搔菌/采收三项） |
| M9 | `G:\工作台源码\app_17afy5etntq\src\services\userDataBackup.ts` | 新增 `fetchReadonlyDataForRole()`（只走 bridge，不触碰自身备份链路）；确认 `ro_cache_*` 不在备份/恢复 key 枚举中 |
| M10 | `G:\工作台源码\app_17afy5etntq\src\services\userDataReset.ts` | 确认 switchUserReset/数据重置不清理 `ro_cache_*`（NFR-2；若现有通配清理逻辑会命中则显式排除） |

#### 2.2 新增文件

| # | 文件 | 职责 |
|---|---|---|
| N1 | `src\hooks\usePermission.ts` | `usePermission()`：读取 currentUser → `{ role, canView(areaKey), canEdit(areaKey), canViewGroup(groupId), isReadOnlyMode }` |
| N2 | `src\components\ReadOnlyGate.tsx` | `<ReadOnlyGate areaKey>`：edit 权限时渲染 children，否则渲染 fallback（默认 null） |
| N3 | `src\services\readonlyDataBridge.ts` | 只读数据桥接：fetch（A→B'→B 适配器降级）、ro_cache 读写、fetchedAt、`mogu-ro-cache-change` 事件、`useReadonlyBridge(kind)` hook |
| N4 | `src\services\harvestPlan.ts` | 年度计划存取（4 个 key）+ 四级推算纯函数 + 自然周切分工具 |
| N5 | `src\services\subsidyCalc.ts` | 补贴核算纯函数 + 设置存取（subsidy_calc_settings）+ 默认梯次常量 |
| N6 | `src\services\roomCards.ts` | 生育室卡存取（production_room_cards）+ 幂等 36 间初始化 + 接种日期解析 + 采收日推算（+28 天 → MM-dd） |
| N7 | `src\services\monitorStats.ts` | 监测看板生产数据统计抽取（输入 IStagePieceworkSnapshot，含烘干口径修复） |
| N8 | `src\pages\DashboardPage\sections\HarvestPlanPanel.tsx` | 采收计划面板（年度+四级推算展示；edit 权限给年度计划编辑入口） |
| N9 | `src\pages\DashboardPage\sections\HarvestCostPanel.tsx` | 采收成本面板（日/周/月/年） |
| N10 | `src\pages\DashboardPage\sections\ActualHarvestPanel.tsx` | 实际采收面板（日/周1-4/月/季1-4/年 + 计划完成率） |
| N11 | `src\pages\ProductionMonitorPage\sections\PlanSection.tsx` | 装袋/搔菌/采收三组计划区块（计划 vs 实际） |
| N12 | `src\pages\ProductionMonitorPage\sections\RoomCardsSection.tsx` | 生育室管理卡（6×6 网格、3 批次槽位） |
| N13 | `src\pages\PieceworkPage\sections\HarvestPlanSettings.tsx` | 双孢菇年度采收计划录入位 |
| N14 | `src\pages\StageProductionPage\sections\StageAnnualPlanSettings.tsx` | 鹿茸菇三项年度计划录入位 |
| N15 | `src\pages\PieceworkPage\sections\SubsidyAudit.tsx` | 补贴核算预览表单 + 梯次设置弹窗 + 导出 |

### 3. 数据结构与接口

#### 3.1 权限（M1 + N1/N2）

```ts
// rolePermissions.ts 增量
export type UserRole =
  | 'admin' | 'sub_admin' | 'user' | 'lr_clerk' | 'sp_clerk' | 'hr_dept' | 'labor_dept'
  | 'lr_manager'      // 新增：鹿茸菇生产管理（只读）—— Q3 技术定夺：新增静态 key
  | 'bsm_manager';    // 新增：双孢菇生产管理（只读）

export const ROLE_PERMISSIONS: Record<UserRole, NavGroupId[]> = {
  // ...原有不变...
  lr_manager: ['lr_production'/*组可见*/, 'analysis', 'production_monitor'],
  bsm_manager: ['bsm_production'/*组可见*/, 'analysis', 'production_monitor'],
};
// 注意：lr_manager/bsm_manager 对生产管理组仅 view（可看监测与分析），组内页面编辑一律 deny（静态表无 edit 概念，由 hasAreaEditPermission 控制）

/** 未知角色且无服务器 permissions 时的兜底可见分组（fail-closed 基线） */
export const FALLBACK_BASE_GROUPS: NavGroupId[] = ['analysis', 'production_monitor'];

export function isAdminRole(role: string | undefined | null): boolean;

/** 单页面 edit 判定：desktop.edit 优先，缺省回退 web.edit；admin=true；
 *  permissions 未配置该页面 → 仅静态管理角色（admin/sub_admin）为 true，其余 false（fail-closed） */
export function hasAreaEditPermission(
  role: string | undefined | null,
  areaKey: string,
  permissions?: RolePermissionMap | null,
): boolean;

// hasGroupPermission 的行为变更（核心 fail-closed 语义）：
// 1) canonical === admin/sub_admin → true（不变）
// 2) permissions 非空对象 → 唯一判定源：
//    - 分组内任一 area 已配置且 desktopViewAllowed !== false → 可见
//    - 分组内 area 全部未配置 → false（不再回退静态表）——这是"后台关了、前端还在"的根治点
//    - area 已配置但 view 未指定 → 保持放行（兼容老配置）
// 3) permissions 未下发/为空：
//    - 静态表命中 → includes(groupId)
//    - 静态表未命中（未知角色）→ FALLBACK_BASE_GROUPS.includes(groupId)（生产管理类分组隐藏）
```

```ts
// hooks/usePermission.ts
export interface IPermissionContext {
  role: string;
  isReadOnlyMode: boolean;                 // 已登录但 canEdit 全局受限（用于页面级提示"只读"徽标）
  canView: (areaKey: string) => boolean;   // hasAreaPermission
  canEdit: (areaKey: string) => boolean;   // hasAreaEditPermission
  canViewGroup: (groupId: NavGroupId) => boolean;
}
export function usePermission(): IPermissionContext;
// 内部 useSyncExternalStore 订阅 authService 会话变更（refreshSessionUser 30s/聚焦刷新后自动重渲染）

// components/ReadOnlyGate.tsx
export function ReadOnlyGate(props: {
  areaKey: string;
  children: React.ReactNode;
  fallback?: React.ReactNode;   // 默认 null（隐藏）；传 'disabled' 时渲染禁用态占位
}): JSX.Element | null;
```

#### 3.2 计划推算（N4，对应 PRD §4 契约）

```ts
// services/harvestPlan.ts —— 复用 PRD §4 的 IAnnualPlanEntry
export const PLAN_KEYS = {
  bsmHarvest: 'shuangbaogu_harvest_plan',
  lrBagging: 'lr_bagging_plan',
  lrSojun: 'lr_sojun_plan',
  lrHarvest: 'lr_harvest_plan',
} as const;

export function loadAnnualPlan(key: string): IAnnualPlanEntry[];
export function saveAnnualPlan(key: string, entries: IAnnualPlanEntry[]): void; // 经 getUserScopedKey
export function getAnnualTotalKg(key: string, year: number): number;            // 无录入 → 0

/** 四级推算：raw 用于累计/完成率（不舍入），displayed 用于展示（kg 2 位） */
export interface IPlanBreakdown {
  annual: number;
  quarter: { value: number; raw: number };                 // 年度/4
  month:   { value: number; raw: number };                 // 年度/12
  week:    { value: number; raw: number; weeksInMonth: number }; // 月度/当月周数
  day:     { value: number; raw: number };                 // 月度/当月天数
}
export function calcPlanBreakdown(annualTotalKg: number, year: number, month: number): IPlanBreakdown;

/** 自然周切分：周一起始、按自然月切分、跨月截断；返回该月实际周数（4-6）与每段 [start,end] 'YYYY-MM-DD' */
export function getMonthWeeks(year: number, month: number): { start: string; end: string }[];
/** 实际采收周归属（Q9）：当月第 5/6 个截断周的数据归入第 4 周 */
export function resolveActualWeekIndex(year: number, month: number, dateStr: string): number; // 1-4
```

#### 3.3 补贴核算（N5，对应 PRD §4 契约）

```ts
// services/subsidyCalc.ts —— ISubsidyTier / ISubsidySettings / ISubsidyRow 按 PRD §4 原样落地
export const DEFAULT_SUBSIDY_TIERS: ISubsidyTier[] = [
  { minTon: 0,   maxTon: 300, pricePerTon: 0.5 },
  { minTon: 300, maxTon: 350, pricePerTon: 0.3 },   // 300.001-350：边界用 (minTon, maxTon] 语义，tier 匹配函数内部处理 300.001 实现为 ton > minTon
  { minTon: 350, maxTon: 400, pricePerTon: 0.2 },
  { minTon: 400, maxTon: 450, pricePerTon: 0.1 },
  { minTon: 450, maxTon: null, pricePerTon: 0 },
];
export const DEFAULT_SUBSIDY_SETTINGS: ISubsidySettings = {
  tiers: DEFAULT_SUBSIDY_TIERS, phase1PricePerTon: 0.2, phase1Days: 30, phase2Days: 31,
};

export function loadSubsidySettings(): ISubsidySettings;   // key: subsidy_calc_settings（user scope，isSettings）
export function saveSubsidySettings(s: ISubsidySettings): void;

export interface ISubsidyInputRow { employeeId: string; name: string; hireDate: string; monthOutputKg: number; }
export interface ISubsidyCalcResult {
  rows: ISubsidyRow[];             // 仅当月有产量者；seq 由 UI 生成
  phase1Count: number; phase2Count: number;   // toast 用
}
/** 纯函数：一期/二期互斥判定 = hireDate + 31天 ≤ 核算月首日 → 二期，否则一期（Q7：全额，不折算） */
export function calcSubsidy(inputs: ISubsidyInputRow[], settings: ISubsidySettings, year: number, month: number): ISubsidyCalcResult;
export function matchTierPrice(ton: number, tiers: ISubsidyTier[]): number;
```

#### 3.4 生育室管理卡（N6，对应 PRD §4 契约）

```ts
// services/roomCards.ts —— IRoomCardBatch / IRoomCard / IRoomCardsData 按 PRD §4 原样落地
export const ROOM_CARDS_KEY = 'production_room_cards';
export const ROOM_COUNT = 36;
export const INCUBATION_DAYS = 28;

/** 幂等：无数据/ rooms.length !== 36 时生成 36 张空卡（roomNo 默认 '1号'..'36号'）；已有数据不覆盖 */
export function ensureDefaultRoomCards(): IRoomCardsData;
export function loadRoomCards(): IRoomCardsData;                 // 经 getUserScopedKey
export function saveRoomCards(data: IRoomCardsData): void;       // 仅 edit 权限入口可调（UI 层 ReadOnlyGate 把关）

/** '6/11' | '6-11' | '6.11' → 当年 {month:6, day:11}；非法返回 null（UI 行内提示但不阻断） */
export function parseInoculationDate(raw: string): { month: number; day: number } | null;
/** 采收日 = 入库日 + 28 天；返回 'MM-dd'（跨年时仍按 +28 自然日，年份段不显示） */
export function calcHarvestDateLabel(inStockDate: string | null): string; // '' 当无入库日期
```

#### 3.5 只读数据桥接（N3）

```ts
export type ReadonlyKind = 'stage_piecework' | 'capacity_data';
export interface IStagePieceworkSnapshot {
  stagePieceworkRecords: AnyStagePieceworkRecord[];
  defaultQuantities: DefaultQuantityMap;
  dryingRates: DryingRateMap;
  roomCards: IRoomCardsData;            // 生育室卡随阶段计件快照分发（只读者由此获取）
}
export interface ICapacityDataSnapshot {
  pieceworkRecords: IPieceworkRecord[];         // 产能数据全量
  bsmEmployees: IEmployee[];                    // 部门清单/在职判定
  finishedProductStorage: unknown[];            // finished_product_storage_data（实际采收口径）
}

export interface IReadonlyDataSnapshot<T = unknown> {  // PRD §4 契约
  role: 'lr_view' | 'bsm_view' | 'boos_oa';
  kind: ReadonlyKind | 'both';
  fetchedAt: string;                    // 数据截至时间 ISO
  source: 'server_api' | 'clerk_snapshot';
  payload: T;
}

export function fetchReadonlySnapshot(kind: ReadonlyKind | 'both'): Promise<{
  ok: boolean; failedKinds: ReadonlyKind[];
}>;
// 适配器链（fetchReadonlySnapshot 内部）：
//  A) server_api：GET {PUBLIC_SERVER_BASE_URL}/api/data/query-aggregate?kind=...  ←【待服务端支持】预留位，
//     404/未实现时静默降级 B'，不 toast
//  B') clerk_snapshot（本期主路径）：复用现有下载接口按目标文员 user_id 取最新业务快照
//     （userDataBackup.ts 已存在 GET /api/...?user_id=<id>&limit=... 形态的按用户读取端点），
//     文员 user_id 从设置项 ro_bridge_source_ids（key：'lr_clerk'/'sp_clerk' 两个 id，管理员可配）读取
//     ——若服务端校验"只能读本人"则 B' 失效，自动落到 B
//  B) clerk_snapshot-publish（兜底）：读取文员端定时上传的公共快照
//     GET {PUBLIC_SERVER_BASE_URL}/api/operation/log?user_id=<文员id>&data_type=ro_snapshot_stage_piecework|ro_snapshot_capacity_data
//     （文员端"上传数据"时把两份快照作为附加 data_type 随现有备份接口一并 POST，纯前端改动）

export function readReadonlyCache(kind: ReadonlyKind): IReadonlyDataSnapshot | null; // localStorage ro_cache_<kind>，非 user scope
export function useReadonlyBridge(kind: ReadonlyKind): { snapshot: IReadonlyDataSnapshot | null; refresh: () => Promise<void>; loading: boolean };
// 事件：写入缓存后 dispatch window 事件 'mogu-ro-cache-change'（detail: {kind}），消费组件监听重算
export function isReadonlyRole(): boolean;  // lr_manager / bsm_manager / boos_oa（动态 permissions 为空的只读情形由 usePermission 补充判定）
export function shouldUseBridgeData(kind: ReadonlyKind): boolean; // 只读角色或 Boos-OA → true（页面取数开关）
```

**ro_cache 约定**：key 字面 `ro_cache_stage_piecework` / `ro_cache_capacity_data`，**不做** getUserScopedKey（内容本身即跨用户只读快照）；不进 USER_SCOPED_KEYS、不进备份/恢复/重置枚举（M9/M10 显式核对）。

#### 3.6 监测统计抽取（N7）

```ts
export interface IMonitorStatsInput {
  year: number; month: number;
  snapshot: IStagePieceworkSnapshot;   // 本地数据打包或 ro_cache 快照，同一形状
}
export interface IMonitorProductionStats {
  lrBagging: number; lrInoculation: number; lrScratch: number;
  lrHarvest: number; lrDry: number;    // R3-3：lrDry = Σ dailyHarvestQty[d] × getEffectiveDryingRate(...d)/100，与 lrHarvest 同源
  lrRoomOutbound: number; lrExpected: number; fruitingWindow: ...;
  dailyHarvestQty: number[];           // 供计划区块"计划 vs 实际"复用
}
export function calcMonitorProductionStats(input: IMonitorStatsInput): IMonitorProductionStats;
```

> R3-3 说明：现 `ProductionMonitorPage.tsx` L78-196 的逐日计算公式本身已是"每日采收 × 当日综合烘干率"，与 AC-7 一致；本次改造将这段逻辑迁入 `monitorStats.ts` 并以**同一份 dailyHarvestQty 驱动采收卡与烘干卡**（双卡同源），消除两卡各自取数的漂移可能；验收按 AC-7 抽 5 个日期回归。

### 4. 权限改造详细方案

#### 4.1 rolePermissions.ts 修改点（M1）

1. `UserRole` 联合类型与 `ROLE_PERMISSIONS` 增补 `lr_manager` / `bsm_manager`（静态可见组如 §3.1）。
2. `hasGroupPermission`：按 §3.1 的三层语义重写 L89-103 分支。关键 diff：`permissions` 非空时删除"分组内页面均未配置 → 回退静态映射"的兜底，改为对**未知角色**返回 false（静态角色仍可回退静态表，保证 admin/sub_admin 与内置角色不受服务器漏配影响）。
3. `hasAreaPermission` 同理：permissions 非空且未配置该 area → 未知角色 false。
4. 新增 `hasAreaEditPermission`（新函数，供 usePermission / ReadOnlyGate 使用）：`desktop.edit` → `web.edit` 回退；无配置时仅 admin/sub_admin 为 true。
5. 新增 `FALLBACK_BASE_GROUPS` 与 `isAdminRole`。

#### 4.2 Layout.tsx 修改点（M3）

- L1186 `isGroupAllowed` 计算不变（hasGroupPermission 内部已 fail-closed）；但渲染策略调整：`!isGroupAllowed` 时**整组不渲染**（删除 opacity-40 灰显占位），满足 AC-1"分组从菜单消失"。L381-387 的无权限跳转兜底逻辑无需改动（新语义下自动生效）。
- NAV_GROUPS L193 文案 `看板分析` → `双孢菇数据分析`。
- 下载数据对话框（dataBackupDialog）：`onConfirm('download')` 前置分流——`isReadonlyRole()` 为 true 时改调 `fetchReadonlySnapshot(kind)`（lr_manager→stage_piecework；bsm_manager→capacity_data；boos_oa→both），进度文案改为"正在获取查阅数据…"，完成后 toast `数据截至 HH:mm`；不再调用 `downloadAllUserData()`。
- Boos-OA 网页端静默获取：在 Layout 登录态就绪后（currentUser 变化处）调用一次 `useReadonlyBridgeAutoFetch()`（N3 内置 hook：web 端登录后/每次 window focus 时若 `ro_cache` 缺失或超过 30 分钟则静默 fetch both，失败静默、首次失败轻 toast）。

#### 4.3 页面级只读统一机制（N1/N2）

- 每个含编辑入口的页面（DashboardPage 上传/管理数据表、PieceworkPage 各 section 的增删改导入、StageProductionPage 录入、RoomCards 编辑、PerformanceAudit 生成/设置）统一：
  1. `const { canEdit } = usePermission();`
  2. 编辑按钮/输入区包 `<ReadOnlyGate areaKey="piecework">…</ReadOnlyGate>`（各页面 areaKey 对照 NAV_GROUP_AREAS：`stage-production` / `piecework` / `production-monitor` / `dashboard`）。
- 消费 `ro_cache_*` 渲染的区块（Boos-OA/只读角色的监测看板与双孢菇数据分析）**无条件** ReadOnlyGate 包裹（D1-7/NFR-1），与权限判定叠加。
- 本期落地范围（最小变更）：新增的三面板/两录入位/生育室卡/补贴区块**必须**接入；存量页面的批量接入仅覆盖"只读角色会看到的页面"（dashboard、production-monitor、piecework、stage-production 的顶层编辑按钮），不做全量扫荡。

### 5. Boos-OA 视图裁剪实现方案（R1-4）

**选型：ProductionMonitorPage 采用"保留单文件骨架 + 新区块拆分为 sections 组件"**（而非全量拆分）。理由：L257-375 现有区块改动极小（搬移/删除/条件包裹），全量拆分收益低、diff 大；新增区块（计划、生育室卡）体量大且独立，必须拆文件。

ProductionMonitorPage 具体改动：
1. `const { role } = usePermission(); const isBoosOa = role === 'boos_oa';`
2. `isBoosOa` 时不渲染：部门数据上传监测（如存在）、考勤出勤统计 section（L257-269）、人员变动统计 section（L316-375）；其余角色不动（Q11）。
3. R3-1：人员变动 section 移动到考勤 section 之后（同一容器内上移）。
4. R3-2：productionCards 数组删除"双孢菇采收"项（L215）；`bsmHarvest` 计算与双孢菇相关代码仅在非 Boos-OA 时保留或直接删除（双孢菇采收卡删除后 bsmHarvest 无消费方 → 一并删除，注意 `pieceworkRecords` 依赖收敛）。
5. R3-3：生产统计计算改调 `calcMonitorProductionStats`，数据源 = `shouldUseBridgeData() ? readReadonlyCache('stage_piecework').payload : 本地打包 snapshot`；监听 `mogu-ro-cache-change` 与 `settingsTick` 重算。
6. Boos-OA 3.2：顶部工具栏追加"刷新"按钮（图标 RotateCw）+ `数据截至 HH:mm` 徽标；点击 = `useReadonlyBridge('stage_piecework').refresh()` → 事件驱动重算（D1-11：不改统计逻辑，仅换数据源）。
7. 新增挂载：`<PlanSection selectedMonth dailyHarvestQty snapshotSource />` 与 `<RoomCardsSection canEdit={canEdit('production-monitor')} snapshotSource />`（Boos-OA 与 lr_manager 只读）。
8. lr_manager（非 Boos-OA）访问监测看板：保留考勤/人员变动（Q11 不裁剪，裁剪仅 Boos-OA），同样经 bridge 取数（其本地无文员数据）。

DashboardPage 复用为 3.3（Q10 定夺：**复用，不建新页**）：
- 不改路由表（app.tsx 无需新增路由，`/dashboard` 已存在）；Boos-OA 经 fail-closed 基线分组 `analysis` 天然可见"双孢菇数据分析"菜单。
- DashboardPage 内 `const isBoosOa = usePermission().role === 'boos_oa'`：
  - 头部：`isBoosOa` 时标题显示"双孢菇生产数据监测"，追加刷新控件（`useReadonlyBridge('capacity_data')`）+ 数据截至徽标；
  - `isBoosOa` 或 `shouldUseBridgeData('capacity_data')` 时：部门下拉/考勤统计底数改用 snapshot.bsmEmployees；pieceworkRecords/库房入库改用 snapshot（只读渲染）；
  - ReadOnlyGate 包裹"管理数据表"按钮与三个新面板的年度计划编辑入口（`areaKey="dashboard"`）；
  - 上传数据弹窗 UploadDataDialog 对只读角色隐藏。
- 通用裁剪（R2-1/2，对所有角色）：删除 AttendanceStatsPanel / StageCapacityPanel 的 lazy import 与渲染（连同 sections 文件保留在仓库但不引用？——**决定：删除两个 section 文件**，避免死代码）；部门下拉数据源 `allEmployees` → `bsmEmployees`（L373-379）；页头文案改"双孢菇数据分析"。

### 6. 程序调用流程（时序图）

#### 6.1 跨用户只读数据桥接（下载数据 / Boos-OA 静默获取）

```mermaid
sequenceDiagram
    participant U as 用户(只读角色/Boos-OA)
    participant L as Layout(下载数据/自动获取hook)
    participant B as readonlyDataBridge
    participant S as 公网服务器(不可改)
    participant C as ro_cache_*(localStorage)
    participant P as ProductionMonitorPage/DashboardPage

    U->>L: 触发(按钮 / 网页端登录+focus)
    L->>B: fetchReadonlySnapshot('stage_piecework'|'capacity_data'|'both')
    B->>S: GET /api/data/query-aggregate?kind=... (方案A预留)
    alt 404/未实现
        B->>S: GET 业务快照?user_id=文员id (方案B': 现有按用户端点)
        alt 服务端拒绝跨用户
            B->>S: GET data_type=ro_snapshot_* (方案B: 文员端上传的公共快照)
        end
    end
    S-->>B: payload + upload_time
    B->>C: write ro_cache_<kind> {fetchedAt, source, payload}
    B-->>L: {ok, failedKinds}
    L->>U: toast "数据截至 HH:mm"(失败→failedKinds 轻提示)
    B-->>P: dispatch 'mogu-ro-cache-change' {kind}
    P->>C: readReadonlyCache(kind)
    P->>P: calcMonitorProductionStats / 面板重算(ReadOnlyGate 渲染)
    P->>U: 展示统计 + 数据截至徽标(无任何编辑控件)
```

#### 6.2 补贴核算流程

```mermaid
sequenceDiagram
    participant U as 用户(双孢菇文员/管理层)
    participant PA as PerformanceAudit.tsx
    participant SA as SubsidyAudit.tsx
    participant SC as subsidyCalc.ts
    participant LS as localStorage(user scope)
    participant X as xlsx导出

    U->>PA: 切到"产能补贴核算"子Tab
    PA->>SA: 挂载(月份选择器默认当月)
    SA->>LS: loadSubsidySettings()(无则落 DEFAULT_SUBSIDY_SETTINGS)
    SA->>SA: 按月汇总 pieceworkRecords → ISubsidyInputRow[](仅当月有产量的在职人员)
    U->>SA: 点击"生成预览"
    SA->>SC: calcSubsidy(inputs, settings, y, m)
    SC->>SC: 逐人判定一期(hireDate+30天内)/二期(hireDate+31天≤月首日, 套梯次), 互斥
    SC-->>SA: rows[](monthOutputTon 3位小数, 金额 2位)
    SA-->>U: 预览表(序号/姓名/吨/一期/二期) + toast 统计
    U->>SA: 设置弹窗改梯次/一期系数
    SA->>LS: saveSubsidySettings()
    U->>SA: 导出
    SA->>X: 沿用现有导出工具生成 xlsx
    Note over SC,LS: 与 calcPerformance 完全隔离: 独立key、独立纯函数、不读 performance_calc_settings
```

#### 6.3 生育室卡片保存流程

```mermaid
sequenceDiagram
    participant U as 用户(编辑者: lr_clerk / admin)
    participant MS as ProductionMonitorPage
    participant RC as RoomCardsSection.tsx
    participant RS as roomCards.ts
    participant LS as localStorage(production_room_cards, user scope)
    participant RG as ReadOnlyGate

    MS->>RC: 挂载(selectedMonth, canEdit)
    RC->>RS: loadRoomCards()
    RS->>RS: ensureDefaultRoomCards()(首次: 幂等生成36张空卡"1号".."36号")
    RS-->>RC: IRoomCardsData
    RC->>RC: 每卡渲染: roomNo / 3×(入库date, 数量kg, 接种文本)
    RC->>RC: 接种输入实时 parseInoculationDate()("6/11|6-11|6.11") 非法→行内提示(不阻断)
    RC->>RC: 采收日 = calcHarvestDateLabel(inStockDate)(入库+28天, "MM-dd", 只读展示)
    alt canEdit=true
        U->>RC: 修改字段
        RC->>RS: saveRoomCards(next)
        RS->>LS: setUserScopedKey 写入 + updatedAt
    else canEdit=false 或 数据来自ro_cache
        RG-->>RC: 编辑控件不渲染(fallback=null), 卡片纯展示
    end
    Note over RC,RS: 只读者(Boos-OA/lr_manager)的 roomCards 来自 IStagePieceworkSnapshot.roomCards(ro_cache), 不读本地key
```

### 7. Anything UNCLEAR / 技术定夺答复（PRD Q1-Q11）

| # | 答复 |
|---|---|
| Q1 | 方案A为最终态。服务端不在本次范围，前端已在 bridge 中预留 server_api 适配器（`/api/data/query-aggregate`），接口上线后零改动切换 |
| Q2 | **本期主路径采用方案B'**（复用现有"按 user_id 取最新记录"的下载端点 + 目标文员 id 配置项），理由：零服务端改动、零文员端改动；若联调发现服务端校验"仅本人可读"，则回落方案B（文员端上传数据时附带 2 个 ro_snapshot data_type，仍为纯前端改动）。**风险：B' 依赖服务端未校验跨用户归属，需工程师第一步联调验证**（见任务 T05） |
| Q3 | 新增静态角色 key `lr_manager` / `bsm_manager`（技术定夺）；服务器 custom_roles 若用同名 key 则静态表兜底命中，配合 permissions 优先语义不冲突 |
| Q4 | 按严格均分实现；`calcPlanBreakdown` 签名预留，后续加季节系数只改此函数 |
| Q5 | 接受"周一起始、自然月切分、4-6 周"；`getMonthWeeks` 为唯一实现点，实际采收周选择同用它（保证计划/实际同口径） |
| Q6 | 起算日取入库日（D3-6）；`IRoomCardBatch` 结构预留扩展字段位，新增"搔菌日期"仅加字段+改 calcHarvestDateLabel |
| Q7 | 按全额（D4-4）实现，不折算 |
| Q8 | 梯次边界实现为 `ton > minTon && ton <= maxTon`（含上界 minTon 为排他下限，与 300.001 起步的语义一致），`matchTierPrice` 单点实现+注释 |
| Q9 | 第 5/6 个截断周归入第 4 周（`resolveActualWeekIndex` 固定 clamp 到 1-4） |
| Q10 | 复用 DashboardPage，不新建页面、不加路由（Boos-OA 经 analysis 基线分组可见）；仅页内按 isBoosOa 切换标题与数据源 |
| Q11 | 是——裁剪逻辑全部以 `isBoosOa` 守卫，其他角色代码路径不变 |

其他待明确：
- **ro_bridge_source_ids 配置入口**：文员账号 id 由管理员在哪配置？（本期先以 localStorage key `ro_bridge_source_ids` + 管理员可见的简易设置弹窗兜底，或直接由实施人员写死初始化值；待 PM 确认）
- B' 方案下"阶段计件全量"需打包 defaultQuantities/dryingRates/roomCards，文员端上传数据是否已覆盖这三项需工程师核对 userDataBackup 上传枚举（大概率已含前两项，roomCards 为新增 key 需追加进上传清单）。
- 双孢菇"产能数据全量"的完成品入库数据（finished_product_storage_data）是否在文员端上传范围内需核对（影响 ActualHarvestPanel 只读取数）。

---

## Part B 任务分解

### 8. 依赖包列表（零新增）

```
无新增第三方包。使用现有：react@19、react-router-dom、tailwindcss、shadcn/ui 原语、
lucide-react（图标）、sonner（toast）、xlsx（导出）。
```

### 9. 任务列表（按依赖排序）

#### T01 权限基础设施 + 存储契约（P0，复杂度：中）

- **涉及文件**：
  - 修改 `src\services\rolePermissions.ts`（fail-closed 三层语义、lr_manager/bsm_manager、hasAreaEditPermission、FALLBACK_BASE_GROUPS、isAdminRole）
  - 修改 `src\services\userScopedStorage.ts`（登记 shuangbaogu_harvest_plan、lr_bagging_plan、lr_sojun_plan、lr_harvest_plan、subsidy_calc_settings、production_room_cards）
  - 新增 `src\hooks\usePermission.ts`
  - 新增 `src\components\ReadOnlyGate.tsx`
  - 修改 `src\services\userDataReset.ts`（确认 ro_cache_* 不被重置清理；若通配清理需显式排除）
- **依赖**：无（首个任务）
- **验收**：① `npm run typecheck` / `npm run lint` 通过；② 手工矩阵：admin/sub_admin 全量可见；lr_clerk/sp_clerk 不变；模拟 boos_oa（permissions 空）→ 仅综合分析+生产监测可见；permissions 置某组 view=false → 该组消失；③ `hasAreaEditPermission` 对未配置页面对非管理角色返回 false；④ ReadOnlyGate 在权限=true/false 两态渲染正确。

#### T02 服务层：计划推算 / 补贴核算 / 生育室卡 / 监测统计（P0，复杂度：中高）

- **涉及文件**：
  - 新增 `src\services\harvestPlan.ts`（4 key 存取 + calcPlanBreakdown + getMonthWeeks + resolveActualWeekIndex）
  - 新增 `src\services\subsidyCalc.ts`（设置存取 + calcSubsidy + matchTierPrice，AC-8 四条用例自测）
  - 新增 `src\services\roomCards.ts`（幂等初始化 + parseInoculationDate + calcHarvestDateLabel）
  - 新增 `src\services\monitorStats.ts`（calcMonitorProductionStats，从 ProductionMonitorPage L78-196 迁移，R3-3 同源修复）
- **依赖**：T01（key 登记、getUserScopedKey）
- **验收**：① typecheck/lint；② AC-5：年度 120,000 → 季 30,000、月 10,000、周=月/当月周数、日=月/天数；12 个月计划之和=年度；③ AC-8 四条补贴用例数字精确命中；④ getMonthWeeks 对 2026-02（跨月截断）返回正确周段；⑤ calcHarvestDateLabel('2026-08-19')='09-16'。

#### T03 双孢菇数据分析改造（P0，复杂度：高）

- **涉及文件**：
  - 修改 `src\components\Layout.tsx`（菜单文案"双孢菇数据分析"；组隐藏替代灰显）
  - 修改 `src\pages\DashboardPage\DashboardPage.tsx`（删两面板引用、部门仅双孢菇、页头更名、Boos-OA 分支）
  - 删除 `src\pages\DashboardPage\sections\AttendanceStatsPanel.tsx`、`src\pages\DashboardPage\sections\StageCapacityPanel.tsx`
  - 新增 `src\pages\DashboardPage\sections\HarvestPlanPanel.tsx`、`HarvestCostPanel.tsx`、`ActualHarvestPanel.tsx`
  - 修改 `src\pages\PieceworkPage\PieceworkPage.tsx` + 新增 `src\pages\PieceworkPage\sections\HarvestPlanSettings.tsx`（年度采收计划录入位，ReadOnlyGate）
- **依赖**：T01、T02
- **验收**：① AC-4：菜单/页头为"双孢菇数据分析"，人员出勤与阶段产能面板不可见，部门下拉仅双孢菇部门；② 采收计划面板展示年度+四级推算且编辑入口仅 edit 权限可见；③ 周成本 UI 显示日期段提示；④ 实际采收日值=finished_product_storage_data 同日合计，完成率=整数百分比；⑤ typecheck/lint。

#### T04 监测看板改造（P0/P1，复杂度：高）

- **涉及文件**：
  - 修改 `src\pages\ProductionMonitorPage\ProductionMonitorPage.tsx`（R3-1 布局、R3-2 删卡、R3-3 改调 monitorStats、Boos-OA 裁剪、刷新控件+数据截至）
  - 新增 `src\pages\ProductionMonitorPage\sections\PlanSection.tsx`（R3-4 三组计划，计划 vs 实际）
  - 新增 `src\pages\ProductionMonitorPage\sections\RoomCardsSection.tsx`（R3-5，D3-5/6/7 全规则）
  - 修改 `src\pages\StageProductionPage\StageProductionPage.tsx` + 新增 `src\pages\StageProductionPage\sections\StageAnnualPlanSettings.tsx`（装袋/搔菌/采收年度计划录入位）
- **依赖**：T01、T02
- **验收**：① R3-1 人员变动紧随考勤；② 无"双孢菇采收"卡；③ AC-7：任选 5 日烘干=采收×当日综合烘干率（误差≤0.01）；④ 36 张卡幂等初始化、6×6 网格、采收日=入库+28 天 MM-dd、非法接种日期行内提示不阻断；⑤ Boos-OA 无考勤/人员变动/上传监测；⑥ 只读角色卡片无编辑控件；⑦ typecheck/lint。

#### T05 只读数据桥接 + 集成联调（P0，复杂度：高）

- **涉及文件**：
  - 新增 `src\services\readonlyDataBridge.ts`（适配器链 A→B'→B、ro_cache 读写、事件、useReadonlyBridge/useReadonlyBridgeAutoFetch、isReadonlyRole/shouldUseBridgeData）
  - 修改 `src\services\userDataBackup.ts`（fetchReadonlyDataForRole 分流入口；核对上传清单补 production_room_cards；确认 ro_cache 不在备份/恢复枚举）
  - 修改 `src\components\Layout.tsx`（下载数据分流、Boos-OA 静默获取 hook 挂载）
  - 修改 `src\pages\DashboardPage\DashboardPage.tsx`、`src\pages\ProductionMonitorPage\ProductionMonitorPage.tsx`（接入 bridge 数据源开关——与 T03/T04 的挂载点对接）
  - 新增 `src\pages\PieceworkPage\sections\SubsidyAudit.tsx` + 修改 `src\pages\PieceworkPage\sections\PerformanceAudit.tsx`（补贴核算子 Tab）
- **依赖**：T01、T02、T03、T04
- **验收**：① AC-2：只读角色下载数据后监测/分析统计值与文员端汇总一致；本机业务 key（getUserScopedKey 作用域）下载前后不变；② AC-3：Boos-OA 网页端刷新一次获得两路数据、无原始数据表格、刷新 10 秒内生效、失败保留旧数据+截至时间；③ AC-8 回归 + 现有绩效核算结果不受影响；④ 切换用户后 ro_cache 保留、业务数据隔离（NFR-2）；⑤ typecheck/lint 全绿；⑥ **首项联调**：验证方案 B' 端点跨用户可读性，结论回填 §7 UNCLEAR。

### 10. 任务依赖图

```mermaid
graph TD
    T01["T01 权限基础设施+存储契约<br/>(rolePermissions/usePermission/ReadOnlyGate/userScopedStorage)"]
    T02["T02 服务层<br/>(harvestPlan/subsidyCalc/roomCards/monitorStats)"]
    T03["T03 双孢菇数据分析<br/>(DashboardPage+3面板+计划录入)"]
    T04["T04 监测看板<br/>(ProductionMonitorPage+Plan/RoomCards)"]
    T05["T05 只读桥接+集成联调<br/>(readonlyDataBridge/下载数据分流/SubsidyAudit)"]
    T01 --> T02
    T01 --> T03
    T02 --> T03
    T01 --> T04
    T02 --> T04
    T01 --> T05
    T02 --> T05
    T03 --> T05
    T04 --> T05
```

### 11. 共享知识（跨文件约定）

1. **用户隔离**：所有新业务 key（shuangbaogu_harvest_plan、lr_*_plan、subsidy_calc_settings、production_room_cards）读写必须经 `getUserScopedKey()`；`ro_cache_*` 例外——字面 key、非 user scope、禁止出现在 USER_SCOPED_KEYS / 备份 / 恢复 / 重置任何枚举中。
2. **权限判定唯一出口**：页面代码禁止直接读 `currentUser.role` 做分支放行（boos_oa 判断仅用于"视图裁剪"，不得用于"授权"）；授权一律走 `usePermission().canView/canEdit`；编辑控件一律包 `<ReadOnlyGate areaKey>`。
3. **areaKey 对照表**：鹿茸菇生产部页面 = `stage-production`/`personnel`/`attendance`；双孢菇 = `bsm-personnel`/`bsm-attendance`/`piecework`；分析 = `dashboard`/`excel-functions`；监测 = `production-monitor`（与 NAV_GROUP_AREAS 严格一致）。
4. **数值精度约定**：计划/采收 kg 展示 2 位小数（四舍五入）、累计与完成率用未舍入 raw 值；产量吨 3 位小数；金额 2 位小数（元）；完成率整数百分比。
5. **toast 约定**：成功 `toast.success`、可恢复异常 `toast.warning`、失败 `toast.error`（sonner，app.tsx 根部已挂载）；静默获取失败仅首次轻提示，之后只更新"数据截至"徽标。
6. **Tailwind 类约定**：沿用现有风格——卡片 `bg-card border border-border rounded-lg p-3/4`、辅助文案 `text-xs text-muted-foreground`、图标色块如 `text-amber-600 bg-amber-50`；不新增全局样式。
7. **数据变更事件**：localStorage 同页写入不触发 storage 事件，跨组件刷新统一用 window 事件（新桥接用 `mogu-ro-cache-change`，仿 `mogu-capacity-data-change`）。
8. **日期字符串**：一律 `YYYY-MM-DD` / `YYYY-MM` 宽字符串；周段/采收日展示 `MM-dd`；比较用字符串序（同 performanceCalc 约定）。

### 12. 风险清单

| 风险 | 等级 | 缓解 |
|---|---|---|
| 方案 B' 依赖服务端不校验跨 user_id 读取；若校验则 B' 失效，方案 B 需文员端配合上传快照 | 高 | T05 首项联调验证；bridge 适配器链已内置自动降级；接口契约（IReadonlyDataSnapshot）对三种来源完全一致，切换零成本 |
| 文员端上传清单可能缺 roomCodes / finished_product_storage_data，导致只读者部分面板空数据 | 中 | T05 核对 userDataBackup 上传枚举并补齐（纯前端追加 data_type） |
| hasGroupPermission fail-closed 收紧可能影响现有 custom_roles 老用户（历史上靠 fail-open 看到分组） | 中 | 上线说明中提示管理员为自定义角色补配 permissions；静态表兜底覆盖全部内置角色，admin/sub_admin 不受影响 |
| Layout.tsx / DashboardPage.tsx 均为千行级热点文件，多任务并行改易冲突 | 中 | 任务顺序串行执行（T03→T04→T05），Layout 改动集中在 T01/T03/T05 三个明确位置 |
| 删除 AttendanceStatsPanel/StageCapacityPanel 后如有他处引用会编译失败 | 低 | typecheck 兜底；引用仅存在于 DashboardPage（已核对） |
| 接种日期自由文本跨年歧义（"6/11"按当年解析） | 低 | 按 PRD D3-5 固定为"当年"，parseInoculationDate 单点实现 |
