# 架构方案：产能数据三页「表头重命名 + 自定义列补齐」（arch-task3）

> 依据 `docs/prd-task3-header-rename-and-custom-columns.md`，基于源码实读（pieceworkColSettings.ts / useColSettings.ts / ColumnSettingsPopover.tsx / EmployeePiecework.tsx / ProductionAnalysis.tsx / RoomProduction.tsx / userDataBackup.ts / userScopedStorage.ts / useDataRestoreListener.ts）。
> 前提：v0.1.998 的显隐体系（task2）已上线且结构不动，本迭代纯增量叠加「改名层 + 两页自定义列层」。

---

## 0. 关键决策总览（含与 PRD 的冲突裁决）

| # | 决策 | 理由 |
|---|---|---|
| D1 | **导出全列 + 自定义名**（不跟随显隐）。**本决策覆盖 PRD P0-3 中「被隐藏的列不导出」** | task2 复审时用户明确选择"导出全列"（arch-task2 §5 风险1：导出函数一行不改是交付承诺）；PRD P0-3 与此冲突，以用户已确认口径为准。本迭代导出改动仅限"表头字符串换成显示名 + 表尾追加自定义列" |
| D2 | 重命名存储为**双层结构** `{columns, mushrooms}`：固定列扁平键、菇类列「组→typeId」两层 | PRD §4.1 防漂移硬约束：菇类以 id 为主键，增删菇类后孤儿条目无害，配置不串列 |
| D3 | 自定义名是**整串替换**（含单位后缀）：如 `香菇(kg)` 的自定义名 `香菇重量` 导出/显示均为 `香菇重量` | 避免"自定义名+单位"拼接导致的歧义；用户对导出表头有完全控制权 |
| D4 | EmployeePiecework / ProductionAnalysis 自定义列结构 **`{id,name,visible}` 不含 shift**；**列定义日/月模式共用一套，数值行键按模式区分** | 两页无班次列概念（PRD §6.2 倾向按页最简）；"加班补助"这类列在两种模式下语义一致，拆两套定义会让面板出现重复项；行键含日期粒度（`yyyy-MM-dd` vs `yyyy-MM`）天然隔离两套数值 |
| D5 | RoomProduction **不迁移删除 extraColName**：改名优先级 `renames.dayExtra/nightExtra > extraColName > 默认名`；表头行内改名入口收敛到面板 ✎，extraColName 键与其备份项原样保留 | 零迁移（PRD §4.4）；旧备份/降级兼容；避免写数据迁移代码 |
| D6 | data_type 命名：`piecework_col_renames` / **`production_analysis_col_renames`** / `room_production_col_renames` + 4 个自定义列键 | 与主理人建议的唯一偏差：用 `production_analysis_col_renames` 而非 `analysis_col_renames`，与既有 `production_analysis_col_visibility` 前缀严格一致，降低备份清单认知成本（见 §8 待明确 5） |
| D7 | 显示名统一解析 `getDisplayName(defaultName, renames, colKey, mushroomTypeId?)`，落位在 pieceworkColSettings.ts | 表头渲染、面板 label、导出表头三处调用同一函数，天然一致（PRD 验收 1） |

---

## 1. 数据模型与存储结构

### 1.1 新增 data_type 一览（7 个，全部 localStorage / scope:'user' / isSettings:true / JSON，非 raw）

| data_type | localStorage 键 | 归属 | 内容 |
|---|---|---|---|
| `piecework_col_renames` | 同名 | EmployeePiecework | 列名映射 ColRenames |
| `piecework_custom_columns` | 同名 | EmployeePiecework | SimpleCustomColumn[] |
| `piecework_custom_col_values` | 同名 | EmployeePiecework | Record<行键, number> |
| `production_analysis_col_renames` | 同名 | ProductionAnalysis | ColRenames |
| `production_analysis_custom_columns` | 同名 | ProductionAnalysis | SimpleCustomColumn[] |
| `production_analysis_custom_col_values` | 同名 | ProductionAnalysis | Record<行键, number> |
| `room_production_col_renames` | 同名 | RoomProduction | ColRenames |

新键均无旧裸键存量（存量用户缺键 = 默认名 + 无自定义列，零迁移）；读写统一 `getUserScopedKey(dataType)`，读取与空默认合并、非法 JSON 静默降级（沿用 pieceworkColSettings.ts 现有容错约定）。

### 1.2 列名映射 ColRenames

```jsonc
// piecework_col_renames 示例
{
  "columns": {                        // 固定列：扁平键 -> 自定义名（空串/缺键 = 默认名）
    "department": "车间",
    "output": "当月产量"              // output/wage 改名后日/月模式共用同一自定义名
  },
  "mushrooms": {                      // 菇类列：组 -> typeId -> 自定义名（防漂移核心）
    "mushrooms": { "mt_001": "香菇重量", "mt_002": "平菇重量" }
  }
}

// production_analysis_col_renames：mushrooms 组键为 mushroomsKg / mushroomsPct
{ "columns": { "factory": "大棚" }, "mushrooms": { "mushroomsKg": { "mt_001": "香菇(kg)" }, "mushroomsPct": { "mt_001": "香菇占比" } } }

// room_production_col_renames：columns 可用键 harvestDate/totalOutput/dayTotal/dayExtra/nightTotal/nightExtra；mushrooms 组键 dayMushrooms/nightMushrooms
{ "columns": { "dayExtra": "修脚重", "nightExtra": "修脚重" }, "mushrooms": { "dayMushrooms": { "mt_001": "香菇(kg)" } } }
```

**可改名键清单**（锁定列——序号/姓名/日期/生育室号/班次——不进面板、不可改名，与 task2 口径一致）：

| 页面 | columns 键 | mushrooms 组键 |
|---|---|---|
| EmployeePiecework | department、shift、roomNumber（仅日模式）、output、wage | mushrooms |
| ProductionAnalysis | factory、totalOutput | mushroomsKg、mushroomsPct |
| RoomProduction | harvestDate、totalOutput、dayTotal、dayExtra、nightTotal、nightExtra | dayMushrooms、nightMushrooms |

默认显示串（getDisplayName 的 defaultName 实参）：

| 键 | 默认显示串 |
|---|---|
| EmployeePiecework 菇类 | `` `${mt.name}(kg)` `` |
| output / wage | 日模式 `当日产量(kg)` / `当日工资(元)`，月模式 `` `${month}月产量(kg)` / `${month}月工资(元)` `` |
| ProductionAnalysis 菇类 | `` `${mt.name}(kg)` `` / `` `${mt.name}占比(%)` `` |
| RoomProduction dayExtra/nightExtra | `extraColName || '切根重量(kg)'`（优先级见 D5） |

### 1.3 自定义列定义

```ts
export interface SimpleCustomColumn { id: string; name: string; visible: boolean }
// id 生成对齐 RoomProduction genCustomColId()：cc_<timestamp>_<rand>，仅由稳定标识构成
// `[
  { "id": "cc_1753075200000_ab3x9f", "name": "加班补助", "visible": true },
  { "id": "cc_1753075300000_k2m8q1", "name": "水质记录", "visible": false }
]
```

### 1.4 数值表与行键规则表（PRD §4.3 硬约束：只由 id / 日期字符串构成）

| 页面 | data_type | 行键格式 | 日模式 | 月模式 | 备注 |
|---|---|---|---|---|---|
| EmployeePiecework | `piecework_custom_col_values` | `` `${empId}_${date}` `` | `${empId}_2026-07-15` | `${empId}_2026-07` | 同一自定义列在两种模式下是**两套独立数值**（键粒度天然隔离，无冲突）；导出取值规则见 §4.2 |
| ProductionAnalysis | `production_analysis_custom_col_values` | `${date}` | `2026-07-15` | `2026-07` | 月度/班次表行=日期维度；**同一日期多个厂房行共享同一值**（见 §8 待明确 2） |
| RoomProduction（现状不动） | `room_production_custom_col_values` | `${roomNumber}_${shift}_${colId}` | — | — | 另有切根 `${roomNumber}_${shift}` |

```jsonc
// piecework_custom_col_values 示例
{ "emp01_2026-07-15": 50, "emp01_2026-07": 1200, "emp02_2026-07": 800 }
```

---

## 2. 服务层扩展（pieceworkColSettings.ts，文件内追加，不动现有函数）

```ts
// ===== task3 新增 =====
export interface ColRenames {
  columns: Record<string, string>;                              // 固定列键 -> 自定义名
  mushrooms: Record<string, Record<string, string>>;            // 组键 -> typeId -> 自定义名
}
export const EMPTY_COL_RENAMES: ColRenames = { columns: {}, mushrooms: {} };

export interface SimpleCustomColumn { id: string; name: string; visible: boolean }

// data_type 常量（§1.1 的 7 个），与 BACKUP_ITEMS 注册名一致
export const DATA_TYPE_PIECEWORK_COL_RENAMES = 'piecework_col_renames';
export const DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS = 'piecework_custom_columns';
export const DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES = 'piecework_custom_col_values';
export const DATA_TYPE_ANALYSIS_COL_RENAMES = 'production_analysis_col_renames';
export const DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS = 'production_analysis_custom_columns';
export const DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES = 'production_analysis_custom_col_values';
export const DATA_TYPE_ROOM_COL_RENAMES = 'room_production_col_renames';

/** 统一显示名解析：三处（表头/面板 label/导出表头）唯一取名入口 */
export function getDisplayName(
  defaultName: string,
  renames: ColRenames | null | undefined,
  colKey: string,
  mushroomTypeId?: string
): string {
  if (!renames) return defaultName;
  const raw = mushroomTypeId
    ? renames.mushrooms?.[colKey]?.[mushroomTypeId]
    : renames.columns?.[colKey];
  const trimmed = raw?.trim();
  return trimmed ? trimmed : defaultName;   // 清空或纯空白 = 恢复默认名
}

export function loadColRenames(dataType: string): ColRenames;      // getUserScopedKey + 非法 JSON 降级 + 与 EMPTY 合并
export function saveColRenames(dataType: string, r: ColRenames): void;
export function loadSimpleCustomColumns(dataType: string): SimpleCustomColumn[];  // 校验 id/name/visible 结构，非法返回 []
export function saveSimpleCustomColumns(dataType: string, cols: SimpleCustomColumn[]): void;
export function loadColValueMap(dataType: string): Record<string, number>;        // 复用现有 parseNumberMap
export function saveColValueMap(dataType: string, values: Record<string, number>): void;
```

注：现有私有 `loadNumberMap/saveNumberMap` 已具备「scoped 优先 + 回退 + 迁移」逻辑，`loadColValueMap/saveColValueMap` 直接复用（新键 legacy 参数传 dataType 本身即无回退负担）。

---

## 3. Hook 层扩展（useColSettings.ts 追加，不动现有 useColSettings）

```ts
/** 列名映射 hook：改名/清名/全量恢复，还原后重读 */
export function useColRenames(dataType: string): {
  renames: ColRenames;
  setRename: (colKey: string, name: string, mushroomTypeId?: string) => void;  // name 为空串 = 清除该条
  resetRenames: () => void;                                                    // 全量恢复默认名（PRD P1-2）
};

/** 自定义列定义 hook：增/改名/删/显隐，持久化即时生效 */
export function useCustomColumns(dataType: string): {
  columns: SimpleCustomColumn[];
  addColumn: (name: string) => SimpleCustomColumn | null;   // 空名 toast 拦截由页面做或此处返回 null
  renameColumn: (id: string, name: string) => void;
  removeColumn: (id: string) => void;
  toggleVisible: (id: string) => void;
};

/** 数值表 hook：setValue 即写 localStorage；removeWhere 供删除列后清理数值 */
export function useNumberMap(dataType: string): {
  values: Record<string, number>;
  setValue: (rowKey: string, colId: string, value: number) => void;  // 内部拼 `${rowKey}_${colId}`；value 为空串/NaN 时删除该键
  removeByColId: (colId: string) => void;                            // 删除自定义列时清理 `_${colId}` 结尾键（对齐 RoomProduction L237-243）
};
```

三个 hook 内部均订阅 `useDataRestoreListener` 实现下载还原/跨标签页后即时重读（与现有 useColSettings 同模式）。

---

## 4. 调用流程

### 4.1 改名 → 三处生效路径

```mermaid
sequenceDiagram
    participant U as 用户
    participant P as ColumnSettingsPopover
    participant H as useColRenames(dataType)
    participant S as pieceworkColSettings
    participant LS as localStorage(scoped)
    participant Page as 页面(EmployeePiecework等)
    participant X as Excel导出

    U->>P: 点击 label ✎ → 行内 input
    U->>P: 输入新名，失焦/回车
    P->>H: setRename(colKey, name, mushroomTypeId?)
    H->>H: setRenamves 更新内存态
    H->>S: saveColRenames(dataType, next)
    S->>LS: setUserScopedKey(dataType)=JSON
    H-->>Page: renames 状态更新（re-render）
    Page->>S: getDisplayName(默认串, renames, key, typeId?)
    Note over Page: ① 表格表头 th ② 面板 groups label —— 同源生效
    U->>Page: 点击导出
    Page->>S: getDisplayName(...)（读同一 renames 状态）
    Page->>X: 表头=显示名，导出全列（D1）
    Note over H,LS: 下载还原：useDataRestoreListener → H 重读 LS → 三处刷新
```

清空 input = setRename(colKey, '') = 删除该条映射 = 恢复默认名（PRD P0-1/P1-1）；「恢复默认名」按钮 = resetRenames() 全量清空（PRD P1-2）。

### 4.2 各页生效落位

| 页面 | 表头渲染 | 面板 label | 导出表头 | 自定义列导出位置与取值 |
|---|---|---|---|---|
| EmployeePiecework | L1437-1448 菇类/output/wage 及 department/shift/roomNumber 的 th 换 getDisplayName | groups items label 换 getDisplayName | handleExportData L926-930 的 row2 各串换 getDisplayName；**固定表头（序号/姓名/部门/入职/离职日期/备注/班次信息）与 row1 日期分组不改**；handleExportTemplate **完全不动**（机器可读契约，PRD §6.3） | row2 末尾（班次信息之后）追加 `visibleCustomCols.map(c=>c.name)`；数据行对应取值：优先月行键 `${empId}_${yyyy-MM}`，缺失则取当月全部日行键值之和，仍无则空串（见 §8 待明确 3）；row1 对应列位补 null 占位，merges/remarkColIdx 偏移随 SUMMARY_COLS 之后的追加列数同步 +N |
| ProductionAnalysis | MonthlyTable/ShiftTable L513-528/L616-628 表头换 getDisplayName（pct 组 typeId 同键、组键不同） | 同上 | handleExport L274-276/L306-308 两 sheet 表头换 getDisplayName（班次列名「班次」不改）；导出全列 | 每 sheet 表尾追加自定义列（月度表在占比组后；班次表在「班次」列后）；数据行取 `${date}` 行键值（空则空串）；合计行对自定义列求和 |
| RoomProduction | 现有列 th 换 getDisplayName（dayExtra/nightExtra 的 defaultName = `extraColName || '切根重量(kg)'`，优先级 D5）；自定义列 th 仍用 c.name | groups items label 换 getDisplayName；自定义列区块照旧 | handleExport L293-314 的字面量表头换 getDisplayName（含 extraColName 回退链）；导出仍跟随显隐（现状行为不变）；自定义列表头已用 c.name 不动 | 数值/列位逻辑一行不改 |

---

## 5. UI 组件扩展（ColumnSettingsPopover.tsx，全部为可选 props，向后兼容）

```ts
export interface ColSettingItem {
  key: string;
  label: string;                    // 页面侧已用 getDisplayName 算好；改名编辑依据 renameKey
  hint?: string;
  renameKey?: string;               // 提供则该行渲染 ✎ 行内编辑（label 变 input）
  mushroomTypeId?: string;          // 菇类列改名时随 renameKey 传给 onRename
}
interface ColumnSettingsPopoverProps {
  // ...现有 props 不变（groups/value/onToggle/onReset/badgeCount/children）
  onRename?: (colKey: string, name: string, mushroomTypeId?: string) => void;  // 提供时才出现 ✎
  onResetNames?: () => void;        // 提供时在「重置」旁渲染「恢复默认名」（P1-2）
}
```

交互规格：

1. label 行渲染为「Checkbox + label 文本 + ✎(Pencil size-3 图标)」；点击 ✎（或双击 label）原位变 `<input>`（text-xs，宽度自适应 flex-1，autofocus），失焦或回车提交、Esc 取消；提交空串 = 清除该条映射（恢复默认名）。
2. 已改名的列 label 右侧加淡色小圆点/「自定义」10px 标识（判断：displayName !== 默认名，由页面在 item 上带 `renamed?: boolean` 或组件内对比传入的 `defaultLabel`——取**简单方案**：ColSettingItem 增加 `renamed?: boolean` 由页面计算）。
3. 不传 `onRename` 时组件渲染与 v0.1.998 完全一致（RoomProduction 未接入前的行为、以及无需改名的行均安全）。
4. 自定义列管理区块仍走 `children`（另两页复用 RoomProduction L699-772 的 JSX 模式，去掉 shift 选择器，仅 名称输入 + ➕ 按钮 + 列表行[Checkbox | input改名 | 🗑]）。

---

## 6. 备份同步注册清单（S4 全量）

### 6.1 userDataBackup.ts

BACKUP_ITEMS 追加 7 项（插在 v0.1.998 产能设置区块之后）：

```ts
// task3：三页列名映射 + 两页自定义列（含数值表）
{ dataType: 'piecework_col_renames',                    storage: 'localstorage', localStorageKey: 'piecework_col_renames',                    localStorageScope: 'user', isSettings: true },
{ dataType: 'piecework_custom_columns',                 storage: 'localstorage', localStorageKey: 'piecework_custom_columns',                 localStorageScope: 'user', isSettings: true },
{ dataType: 'piecework_custom_col_values',              storage: 'localstorage', localStorageKey: 'piecework_custom_col_values',              localStorageScope: 'user', isSettings: true },
{ dataType: 'production_analysis_col_renames',          storage: 'localstorage', localStorageKey: 'production_analysis_col_renames',          localStorageScope: 'user', isSettings: true },
{ dataType: 'production_analysis_custom_columns',       storage: 'localstorage', localStorageKey: 'production_analysis_custom_columns',       localStorageScope: 'user', isSettings: true },
{ dataType: 'production_analysis_custom_col_values',    storage: 'localstorage', localStorageKey: 'production_analysis_custom_col_values',    localStorageScope: 'user', isSettings: true },
{ dataType: 'room_production_col_renames',              storage: 'localstorage', localStorageKey: 'room_production_col_renames',              localStorageScope: 'user', isSettings: true },
```

均非 localStorageRaw（全部 JSON）。DATA_TYPE_LABELS 与 RESTORE_LABELS 各追加 7 条：

| data_type | 中文标签 |
|---|---|
| piecework_col_renames | 员工计件列名映射 |
| piecework_custom_columns | 员工计件自定义列 |
| piecework_custom_col_values | 员工计件自定义列数值 |
| production_analysis_col_renames | 产能集成列名映射 |
| production_analysis_custom_columns | 产能集成自定义列 |
| production_analysis_custom_col_values | 产能集成自定义列数值 |
| room_production_col_renames | 厂房产能列名映射 |

（`isSettings: true` 自动进入「设置已同步：…」文案分支，无需改 formatRestoredSettings。）

### 6.2 userScopedStorage.ts

USER_SCOPED_KEYS 追加上述 7 个键名（登录时 migrateLegacyKeysForUser 覆盖「先登录后升级」时序）。

### 6.3 useDataRestoreListener.ts

RESTORE_KEY_HINTS 追加 4 个片段（子串命中，最小集）：

```ts
'col_renames',        // 命中三个 *_col_renames 键
'custom_columns',     // 命中 piecework/production_analysis/room_production *_custom_columns
'custom_col_values',  // 命中两页 *_custom_col_values（顺带覆盖 room_production_custom_col_values）
'extra_col_name',     // 修复：v0.1.998 漏注册，切根列名跨标签页还原后不重读
```

---

## 7. 任务列表（按依赖排序，S1–S8）

| # | 任务名 | 源文件 | 改动要点（精确到函数/区块） | 依赖 | 优先级 |
|---|---|---|---|---|---|
| S1 | 数据层：改名映射 + 简化自定义列 + 数值表读写 | `src/services/pieceworkColSettings.ts` | 追加 ColRenames/EMPTY_COL_RENAMES/SimpleCustomColumn 类型；7 个 DATA_TYPE 常量；getDisplayName；loadColRenames/saveColRenames；loadSimpleCustomColumns/saveSimpleCustomColumns（结构校验对齐 parseCustomColumns 风格）；loadColValueMap/saveColValueMap（复用 loadNumberMap/saveNumberMap/parseNumberMap） | — | P0 |
| S2 | Hook 层：三个新 hook | `src/hooks/useColSettings.ts` | 追加 useColRenames / useCustomColumns / useNumberMap（含 useDataRestoreListener 重读、即时持久化、removeByColId 清理） | S1 | P0 |
| S3 | UI 层：面板改名能力 | `src/components/ColumnSettingsPopover.tsx` | ColSettingItem 加 renameKey/mushroomTypeId/renamed；props 加 onRename/onResetNames；✎ 行内编辑（失焦/回车提交、空串清名、Esc 取消）；不传新 props 时渲染与现状逐字节一致 | — | P0 |
| S4 | 备份同步注册 | `src/services/userDataBackup.ts`、`src/services/userScopedStorage.ts`、`src/hooks/useDataRestoreListener.ts` | BACKUP_ITEMS +7 项；DATA_TYPE_LABELS/RESTORE_LABELS 各 +7 条；USER_SCOPED_KEYS +7 键；RESTORE_KEY_HINTS +4 片段（含 extra_col_name 补漏） | S1（常量名对齐） | P0 |
| S5 | EmployeePiecework 接入 | `src/pages/PieceworkPage/sections/EmployeePiecework.tsx` | ①useColRenames+useCustomColumns+useNumberMap；②面板 groups label 换 getDisplayName + items 带 renameKey/typeId/renamed + onRename/onResetNames；children 渲染自定义列管理区块（无 shift 选择器）；③表头 L1428-1448 换显示名 + 追加自定义列 th；④日/月模式主行追加自定义列输入单元格（行键 §1.4，空值显示空串）；⑤colCount +visibleCustomCols.length；⑥handleExportData：row2 表头换显示名 + 表尾追加自定义列（row1 占位 null、取值 月键→日键求和→空串、merges/remarkColIdx 偏移修正）；handleExportTemplate/handleImport 不动 | S1-S4 | P0 |
| S6 | ProductionAnalysis 接入 | `src/pages/PieceworkPage/sections/ProductionAnalysis.tsx` | ①同 S5 的 hook/面板接入（groups 增设可改名项：factory/totalOutput/菇类两组逐菇类 item——面板需从「组单行」拆为逐菇类行以支持逐列改名，显隐仍用组开关键）；②MonthlyTable/ShiftTable 表头与数据行追加自定义列（行键 `${date}`）；③colCount 扩展（Monthly +N，Shift +N）；④handleExport：两 sheet 表头换显示名 + 表尾追加自定义列 + 合计行求和 | S1-S4 | P0 |
| S7 | RoomProduction 接入改名 | `src/pages/PieceworkPage/sections/RoomProduction.tsx` | ①useColRenames(DATA_TYPE_ROOM_COL_RENAMES)；②groups items label 换 getDisplayName（dayExtra/nightExtra defaultName = extraColName 回退链）+ renameKey + onRename/onResetNames；③现有列 th 换显示名；④handleExport L293-314 字面量表头换显示名（含回退链）；⑤表头处 extraColName 行内改名入口（startEditColName/confirmColName）移除，改由面板 ✎ 承担；customColValues/extraValues 数值逻辑一行不改 | S1-S4 | P0 |
| S8 | 回归自测 | — | 验收要点全量：三处一致性（表头/面板/导出）；菇类增删后改名不丢不错位；自定义列增删改+刷新持久+导出带值；改名+自定义列+数值随备份上传/下载还原；存量用户（无新键）升级零差异；日/月模式行键隔离；导出列位/merges 正确性（EmployeePiecework 追加列后 remarkColIdx 对齐） | S5-S7 | P0 |

S1/S3 相互独立可并行；S2 依赖 S1；S4 依赖 S1；S5-S7 依赖 S1-S4 且三者相互独立可并行。

---

## 8. 共享知识（跨文件约定）

1. **新增 7 个 data_type 一律**：localStorage / `localStorageScope:'user'` / `isSettings:true` / JSON 值（非 raw）；dataType 字符串 = localStorage 键名 = BACKUP_ITEMS 注册名，三处严格同名。
2. 所有读写走 `getUserScopedKey(dataType)`；读取与默认合并（renames 合并 EMPTY、columns 合并 []、values 合并 {}）；非法 JSON 静默降级，不抛错不阻塞渲染。
3. **改名只改显示名**：数据键（列键/菇类 typeId/自定义列 id）永不因改名变化；读写、统计、导入逻辑零感知。显示名仅作用于表头渲染、导出表头、面板 label 三处，且三处必须经 `getDisplayName` 取名，禁止散落三元表达式。
4. 自定义名 = 整串替换（含单位后缀）；空串/纯空白 = 恢复默认名。
5. 菇类改名一律「组键→typeId」两层，禁止逐菇类顶层键；菇类删除留下的孤儿条目无害，不做清理。
6. 自定义列 id 用 `cc_<ts>_<rand>` 稳定标识；删除列必须同时 `removeByColId` 清理数值表；数值行键只由 稳定id+日期字符串 构成（§1.4 表）。
7. 导出全列是既定口径（D1，覆盖 PRD P0-3 的隐藏列不导出）；导入模板（handleExportTemplate）与导入匹配（executeSmartImport）完全不动。
8. ColumnSettingsPopover 新 props 全部可选：不传 = v0.1.998 行为，RoomProduction 现有 children 用法不受影响。

## 9. 待明确事项（均附默认假设，不阻塞开发）

1. **导出全列 vs PRD P0-3 冲突**：已在 D1 裁决——导出全列 + 自定义名，覆盖 PRD 该点（task2 用户确认口径）。请主理人向产品同步此覆盖。
2. **ProductionAnalysis 行键 `${date}`**：同一日期多个厂房行共享同一自定义列值（编辑一处即同步）。若日后需「厂房+日期」粒度，扩展为 `${date}_${roomNumber}` 是向后兼容变更。默认按主理人指定的 `${date}`。
3. **EmployeePiecework 导出自定义列取值**：月行键优先 → 缺失则当月日行键求和 → 仍无则空串。默认假设：用户不会同时填两种粒度；如同时存在以月键为准。请评审确认该回退链是否接受（备选：仅取月键）。
4. **output/wage 改名后日/月模式共用一个自定义名**（不再按模式切换文案）。默认假设：改名即全局生效，符合"自定义名覆盖默认"直觉。
5. **data_type 用 `production_analysis_col_renames`**（偏离主理人建议的 `analysis_col_renames`）：理由见 D6。如坚持短名，S1/S4 两处常量与注册同步改即可。
6. **RoomProduction 面板「菇类」行需拆为逐菇类行**（DayMushrooms/nightMushrooms 组目前是单开关行）；拆行后显隐仍绑组开关（同 key），仅 label 逐列。三页口径统一：**凡需逐菇类改名的组，面板渲染逐菇类 item**（EmployeePiecework mushrooms 组同理）。
7. ProductionAnalysis 月度表存在 `${date}|${roomNumber}` 复合行，自定义列编辑入口放在每个数据行单元格（同日期多行显示同一值）；视觉上是否需要合并单元格，默认不合并（保持实现简单）。
