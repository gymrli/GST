# 架构方案：产能数据三页「表头自定义设置」（arch-task2）

> 依据 `docs/prd-task2-table-header-settings.md`，基于源码实读（RoomProduction/EmployeePiecework/ProductionAnalysis/userDataBackup/useDataRestoreListener/userScopedStorage）。

## 1. 配置数据模型

### 1.1 data_type 命名（4 个，全部 localStorage / scope:'user' / isSettings:true）

| data_type | localStorageKey | 归属 |
|---|---|---|
| `piecework_col_visibility` | `piecework_col_visibility` | EmployeePiecework |
| `production_analysis_col_visibility` | `production_analysis_col_visibility` | ProductionAnalysis（主表+班次表共用） |
| `room_production_col_visibility` | `room_production_col_visibility` | RoomProduction 9 开关（沿用现有键名） |
| `room_production_custom_columns` | `room_production_custom_columns` | RoomProduction 自定义列定义（沿用现有键名） |

理由：三页配置语义独立、互相不影响（EmployeePiecework 隐藏工资列不应连带产能集成页），分 data_type 是 userDataBackup 现有最小成本接入方式（一项=一键）；`*_col_visibility` 后缀自解释，避免 `piecework_columns` 这类含义模糊命名。ProductionAnalysis 不复用 piecework 的键——两页列集合不同（占比组是独有），强行共用需要键位翻译，得不偿失。

### 1.2 JSON 结构

```jsonc
// piecework_col_visibility（缺键=显示，读取时与默认值合并，未来加列零迁移）
{ "department": true, "shift": true, "roomNumber": true, "mushrooms": true, "output": true, "wage": true }

// production_analysis_col_visibility（菇类产量/占比两组独立开关，PRD §3.3 建议）
{ "factory": true, "totalOutput": true, "mushroomsKg": true, "mushroomsPct": true }

// room_production_col_visibility：维持现有 9 键不变（roomNumber/harvestDate/totalOutput/dayTotal/dayMushrooms/dayExtra/nightTotal/nightMushrooms/nightExtra）
// room_production_custom_columns：维持现有 CustomColumn[]（{id,name,shift,visible}）不变
```

**菇类鲁棒性**：菇类一律存「组开关」（`mushrooms` / `mushroomsKg` / `mushroomsPct` / `dayMushrooms` / `nightMushrooms`），绝不逐菇类存键；菇类增删只影响渲染层的 `mushroomTypes.map`，配置永不漂移。RoomProduction `roomNumber` 虽存于配置但**不出现在设置面板**（锁定列），默认恒 true。

## 2. 读写与同步链路

### 2.1 新建 `src/services/pieceworkColSettings.ts`（三页共用唯一模块）

```ts
export type ColVisibility = Record<string, boolean>;
export const PIECEWORK_DEFAULT_VISIBILITY / ANALYSIS_DEFAULT_VISIBILITY / ROOM_DEFAULT_VISIBILITY: ColVisibility;
export interface CustomColumn { id: string; name: string; shift: 'day'|'night'|'base'; visible: boolean }

export function loadColVisibility(dataType: string, defaults: ColVisibility): ColVisibility
  // 1) key = getUserScopedKey(dataType)（复用 userScopedStorage，未登录自动落到裸键）
  // 2) 读不到时回退读裸键（存量用户迁移，见 §4），命中则顺手写回 scoped 键
  // 3) 返回 { ...defaults, ...parsed }，非法 JSON 静默返回 defaults
export function saveColVisibility(dataType: string, value: ColVisibility): void
export function loadCustomColumns(): CustomColumn[]   // 同样带裸键回退
export function saveCustomColumns(cols: CustomColumn[]): void
```

### 2.2 新建 `src/hooks/useColSettings.ts`

```ts
export function useColSettings(dataType: string, defaults: ColVisibility): {
  visibility: ColVisibility; toggle: (key: string) => void; reset: () => void;
}
```
- useState 惰性初始化 `loadColVisibility`；toggle/reset 后立即 `saveColVisibility`（同步 localStorage，无防抖必要——体积极小）。
- `useDataRestoreListener(() => setVisibility(loadColVisibility(dataType, defaults)))` 实现「还原后即时重读」（同 StagePieceworkTable 模式，storage 合成事件 + LOCAL_DATA_RESTORED_EVENT 都被该 hook 覆盖）。

### 2.3 上报（零新代码路径）

`uploadAllUserData` 走 `collectBusinessData` 遍历 BACKUP_ITEMS，**只需注册**：`userDataBackup.ts` 的 BACKUP_ITEMS 追加 4 项（参照 v0.1.997 的 stage_position_prices 写法）：

```ts
{ dataType: 'piecework_col_visibility',           storage: 'localstorage', localStorageKey: 'piecework_col_visibility',           localStorageScope: 'user', isSettings: true },
{ dataType: 'production_analysis_col_visibility', storage: 'localstorage', localStorageKey: 'production_analysis_col_visibility', localStorageScope: 'user', isSettings: true },
{ dataType: 'room_production_col_visibility',     storage: 'localstorage', localStorageKey: 'room_production_col_visibility',     localStorageScope: 'user', isSettings: true },
{ dataType: 'room_production_custom_columns',     storage: 'localstorage', localStorageKey: 'room_production_custom_columns',     localStorageScope: 'user', isSettings: true },
```
- 注意：这 4 项均**不是** `localStorageRaw`（值都是 JSON 对象/数组，裸字符串分支不适用）。
- `DATA_TYPE_LABELS` 增：员工计件表头设置 / 产能集成表头设置 / 厂房产能表头设置 / 厂房产能自定义列；`RESTORE_LABELS` 同步增（用于还原提示）。
- `isSettings: true` 的效果：`formatRestoredSettings` 会把它们列入「设置已同步：…」文案，且不出「N 条」条数——自动生效，无需改 formatRestoredSettings。
- 下传还原复用现有 `resolveLocalKey`（scope:'user' → `mogu_u{userId}_*`）与「服务器空快照不覆盖非空本地」保护（isEmptyishPayload 分支），无改。

### 2.4 还原后三页即时重读

- 三页统一用 `useDataRestoreListener`（见 2.2，hook 内已订阅）。
- `useDataRestoreListener.ts` 的 `RESTORE_KEY_HINTS` 追加 4 个键名片段：`'col_visibility'`、`'room_production_custom_columns'`（跨标签页 storage 事件命中用；同标签页由 LOCAL_DATA_RESTORED_EVENT 直接触发）。

### 2.5 降级策略

未登录：`getUserScopedKey` 返回裸键 → 读写 localStorage 原键，行为与现状完全一致；上传按钮本身要求登录，同步失败仅 toast 报失败项，本地配置不受影响。**不新增任何降级代码**。

## 3. UI 组件方案

### 3.1 新建 `src/components/ColumnSettingsPopover.tsx`（通用组件，三页接入）

```ts
export interface ColSettingItem { key: string; label: string; hint?: string }
export interface ColSettingGroup { title: string; items: ColSettingItem[] }
export function ColumnSettingsPopover(props: {
  groups: ColSettingGroup[];
  value: Record<string, boolean>;
  onToggle: (key: string) => void;
  onReset: () => void;
  children?: React.ReactNode;   // 面板附加区块（RoomProduction 放自定义列管理）
}): JSX.Element
```
交互完全对齐 RoomProduction 现状（Popover + PopoverContent align="end" w-72、Settings2 图标按钮「表头设置」、按组渲染 Checkbox、右上角「重置」、max-h-48 overflow-y-auto）。锁定列由各页**不放入 groups** 实现，组件不感知锁定概念。

### 3.2 三页接入点

| 页面 | 按钮位置 | groups | 锁定列 |
|---|---|---|---|
| EmployeePiecework | 工具栏末尾「导出数据」按钮之后 | 基础列：department/shift/roomNumber(仅日模式渲染，hint 标注)；菇类产量：mushrooms(组)；汇总列：output/wage | 序号、姓名（不入面板） |
| RoomProduction | 替换现有 741 行附近 Popover 的显隐清单部分为 `<ColumnSettingsPopover>`，**自定义列管理 JSX 原样作为 children** | 基础：harvestDate/totalOutput；白班：dayTotal/dayMushrooms/dayExtra；夜班：nightTotal/nightMushrooms/nightExtra | roomNumber（不入面板） |
| ProductionAnalysis | 工具栏「产量数据分析」按钮之前 | 基础：factory/totalOutput；菇类产量(kg)：mushroomsKg(组)；菇类占比(%)：mushroomsPct(组) | 日期（不入面板） |

渲染层改法（统一模式）：用 `visibility.xxx` 条件渲染表头/数据/合计单元格（照抄 RoomProduction 的 `showRoomNumber` 模式）；空白态 colSpan 改为动态计算。EmployeePiecework 的 `colCount`（1006 行）改为：`2 + (department?1:0)+(shift?1:0)+(isMonthlyMode?0:(visibility.roomNumber?1:0)) + (visibility.mushrooms? mushroomTypes.length:0) + (visibility.output?1:0)+(visibility.wage?1:0)`；展开子行（roomOutputs 行、添加生育室行）同步按显隐隐藏对应 `<TableCell>`，colSpan 用同一 colCount。ProductionAnalysis 的 `colCount`（344 行）= `1 + factory + totalOutput + (mushroomsKg?N:0) + (mushroomsPct?N:0)`，ShiftTable 再 +1（「班次」列固定显示，为该视图分组标识，不入面板）。RoomProduction 现有 totalVisibleColSpan/harvestDateStickyLeft 逻辑已正确处理，仅把状态来源换成 useColSettings。

## 4. 兼容与迁移

1. **RoomProduction 旧键读取兼容**：现有裸键 `room_production_col_visibility` / `room_production_custom_columns`（130-153 行）的数据在登录态下会读不到（scoped 键为空）。处理：`loadColVisibility`/`loadCustomColumns` 内置裸键回退——scoped 键缺失且裸键有值时，以裸键内容为初始值并**顺手写入 scoped 键**（幂等）。
2. **登录迁移兜底**：`userScopedStorage.ts` 的 `USER_SCOPED_KEYS` 追加 4 个键名，使 `migrateLegacyKeysForUser` 在登录时一并迁移（覆盖「先登录后升级」与「升级后才登录」两种时序，与 1 的回退互补）。
3. **首次上传不丢**：升级后首次 `uploadAllUserData` 时，collectBusinessData 读到的就是迁移后的 scoped 键内容（含旧用户已有显隐配置），正常上报；哈希机制保证后续无变化不上传。
4. **已有用户升级路径**：老版本未登录用户 → 无感知（裸键行为不变）；已登录用户 → 首次进入页面时完成裸键→scoped 键复制；换设备 → 下载还原走 /api/data/latest 新 data_type，自动还原。
5. **customColValues / extraValues / extraColName（数值与列名）**：维持裸键本地存储不入库（PRD §6.1 明确本期仅同步列定义；需向主理人再次确认此边界）。

## 5. 风险清单

1. **导入/导出与显隐解耦**：EmployeePiecework `handleExportData/handleExportTemplate/executeSmartImport`、ProductionAnalysis `handleExport`、各 calc* **一行都不改**（导出全列是固定报表格式，PRD §4）；Review 时确认这些函数的依赖数组未引入 visibility。RoomProduction 导出**现状即跟随显隐**（handleExport 大量 if(colVisibility.x)），换状态源后行为不变，但导出列序/合并单元格（merges 基于 baseColIdx 累加）依赖「表头、数据、合计三处 if 条件完全一致」，回归测试须覆盖多种显隐组合。
2. **月/日模式共用配置**：`roomNumber` 列仅日模式渲染——月模式隐藏该键无任何效果，面板需 hint「仅日模式显示」防用户困惑；月模式「X月产量/X月工资」与日模式「当日产量/当日工资」共用 output/wage 开关，文案随 isMonthlyMode 切换即可。
3. **菇类配置漂移**：组开关方案下无漂移；但菇类**删光**时（mushroomTypes.length=0）若 mushrooms 组开着，列数比 colSpan 少——colSpan 计算用 `visibility.mushrooms ? mushroomTypes.length : 0` 天然正确，勿写死。
4. **colSpan/粘性列偏移**：EmployeePiecework「姓名」锁定保证 sticky `left-12` 恒有效；RoomProduction `harvestDateStickyLeft = showRoomNumber ? 96 : 0` 已存在，勿破坏；展开子行/「添加生育室」行的 colSpan 必须与主行同源（同一 colCount 常量），否则空行错位。
5. **全隐藏极端态**：用户可隐藏除锁定列外所有列，验收标准 8 要求表格仍可读——锁定列恒渲染即可，无需特殊处理，但需回归空白态（无数据行）colSpan≥1。
6. **还原竞态**：下载还原后 `useColSettings` 重读时机在 LOCAL_DATA_RESTORED_EVENT 之后（dispatch 在还原写盘完成之后，userDataBackup 1037 行），无竞态；但 Layout 全局 reload 与本 hook 重载并发无害（都只是 setState）。

## 6. 实施步骤清单（按依赖排序）

| # | 文件 | 改动 | 预估 |
|---|---|---|---|
| S1 | `src/services/pieceworkColSettings.ts` **新增** | 三个默认可见性常量、CustomColumn 类型、load/saveColVisibility（含裸键回退迁移）、load/saveCustomColumns | ~120 行 |
| S2 | `src/hooks/useColSettings.ts` **新增** | useColSettings hook（依赖 S1、useDataRestoreListener） | ~40 行 |
| S3 | `src/components/ColumnSettingsPopover.tsx` **新增** | 通用设置面板（依赖无） | ~90 行 |
| S4 | `src/services/userDataBackup.ts` 修改 | BACKUP_ITEMS 追加 4 项；DATA_TYPE_LABELS/RESTORE_LABELS 各加 4 条 | ~15 行 |
| S5 | `src/hooks/useDataRestoreListener.ts` 修改 | RESTORE_KEY_HINTS 加 `'col_visibility'`、`'room_production_custom_columns'` | ~2 行 |
| S6 | `src/services/userScopedStorage.ts` 修改 | USER_SCOPED_KEYS 追加 4 键 | ~4 行 |
| S7 | `src/pages/PieceworkPage/sections/EmployeePiecework.tsx` 修改 | 引入 useColSettings+ColumnSettingsPopover；colCount 动态化；表头/月模式行/日模式主行/展开子行/空态按 visibility 条件渲染；工具栏加按钮 | ~60 行（含删除） |
| S8 | `src/pages/PieceworkPage/sections/ProductionAnalysis.tsx` 修改 | 同上模式接入 MonthlyTable/ShiftTable；colCount 动态化；导出不动 | ~50 行 |
| S9 | `src/pages/PieceworkPage/sections/RoomProduction.tsx` 修改 | 删本地 COL_VISIBILITY_KEY/CUSTOM_COLS_KEY 读写（125-173 行）改用 S1/S2；显隐清单 JSX 换 ColumnSettingsPopover（自定义列区块作 children）；导出/表格渲染不动 | 净 ~-40 行 |
| S10 | 回归自测 | 三页显隐×月日模式×空白态×导入导出×还原同步（验收标准 1-8） | — |

S1-S3 相互独立可并行；S7-S9 依赖 S1-S6。
