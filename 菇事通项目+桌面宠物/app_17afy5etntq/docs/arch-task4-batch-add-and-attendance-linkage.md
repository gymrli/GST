# 架构设计：Task4 — 批量新增改造（按部门/按班长 + 班次）与未出勤行联动

| 项 | 内容 |
|---|---|
| 架构师 | 高见远（Bob） |
| 对应 PRD | `docs/prd-task4-batch-add-and-attendance-linkage.md` |
| 类型 | 增量设计（不新建页面/路由，仅改 EmployeePiecework.tsx + personnel.ts + 1 个新工具文件） |
| 技术栈 | 沿用既有：Electron 32 + React 19 + Vite 6 + TS + Tailwind + shadcn/ui（Dialog/Select/Checkbox/Combobox） |

---

## Part A：系统设计

### 1. 实现方案

#### 1.1 核心技术难点与对策

| 难点 | 对策 |
|---|---|
| **remark 班次歧义**：`getShiftFromRemark`（ProductionAnalysis.tsx L80-85）先查 `includes('夜班')` 再查 `includes('白班')`，remark 同时含两个班次词时结果不确定 | 合并策略：**先剥离旧班次词，再追加新班次**。写入前 `remark.replaceAll('白班','').replaceAll('夜班','')`，清理残缺分隔符后以 `；` 追加班次词。保证任意时刻 remark 中最多只有一个班次词，解析链路（getShiftFromRemark + RoomProduction 分组）零改动兼容 |
| **批量 upsert 状态一致性**：对 N 个选中员工逐个 `setPieceworkRecords` 会产生 N 次 updater 排队，且存在/不存在两种路径 | **单次 `setPieceworkRecords(prev => ...)` 批量处理**：一次遍历 prev 数组，命中的 map 替换 remark，未命中的在末尾 push 当日空记录（mushrooms 全 0 + remark=班次），复用 `handleCellChange`（L701-723）既有键规则 `${employeeId}_${dateStr}` 与 id 规则 `pw${Date.now()}_${employeeId}` |
| **行级禁编辑传导**：日模式每行有 菇类产量输入框×N + 生育室子行（Combobox + 数字输入框×N + 删除按钮）+ 添加生育室按钮 + 自定义列输入框 | **行级计算一次 `locked` 布尔 + 统一 `dis` 样式对象**，在每个输入元素上 spread `{...dis}`。不引入 Context/包装组件（改动最小，行渲染函数内部自洽）；Combobox 若不支持 disabled prop，则用 `<div className={locked ? 'pointer-events-none opacity-50' : ''}>` 包裹 |
| **未出勤判定** | 复用扩展 `personnel.ts` 既有模式（L253 `isEmployeePresentOn`），新增按 dateStr 的 `getAttendanceStatusOn`，组件侧用 memo 建一次 Map 避免逐行 find |
| **月模式隔离** | 所有联动逻辑以 `!isMonthlyMode` 为前置条件（与 roomNumber 列"仅日模式显示"同模式）；月模式分支（L1630-1697）完全不动 |

#### 1.2 关键设计决策（含 PRD Q1-Q5 回答）

1. **remark 合并格式（Q1）**：`[剥离旧班次词后的原文本]；白班`（无原文本则仅 `白班`）。不使用前缀/结构化字段，理由：getShiftFromRemark 与 RoomProduction 是纯子串匹配，任何含"白班/夜班"的文本都能解析，保持最小侵入；分隔符用 `；` 与导出拼接逻辑（L1067）一致。
   已知代价：若用户备注正文本身含"白班/夜班"字样（如"夜班补贴"），剥离会移除它——在 P1-1 冲突确认弹窗文案中说明，可接受。
2. **当日无记录（Q2）**：新建当日空记录 `mushrooms` 全 0 + remark 直接写班次，与 PRD 默认假设一致。
3. **班次冲突（Q3）**：确认前用 recordMap 扫描选中员工当日 remark，含相反班次者列入冲突清单；有冲突时 `window.confirm`（Electron 环境同步可用，项目已有先例风格）列出员工姓名，确认后统一覆盖班次标记（保留其他文本），取消则终止本次确认。
4. **月模式（Q4）**：批量新增对话框在月模式仍可切换维度加人（P0-1/P0-2 不受影响），但**班次下拉禁用并提示"切换到日模式可写入班次"**（dateStr 为空串，无法落库）；未出勤行联动仅日模式。
5. **无考勤记录（Q5）**：`getAttendanceStatusOn` 返回 `null` → 正常编辑，与 `isEmployeePresentOn` 既有语义一致。
6. **班次下拉数据源**：从 `personnel.ts` 导出 `SHIFT_TYPES: ShiftType[]`（`['白班','夜班']`），对话框渲染 `['不设置', ...SHIFT_TYPES]`，不硬编码班次字面量（约束 7.1）。
7. **备份 data_type**：**不新增**。理由：班次随 `pieceworkRecords.remark` 落库，计件记录已在既有备份同步范围；考勤数据仅**只读消费**（attendanceRecords 已是既有 data 项），无新数据类型、无新存储键（includedEmployeeIds 沿用 localStorage 既有键）。

#### 1.3 架构模式

沿用现状：单文件 feature 组件 + Context 全局状态（useAppData）+ 纯函数工具层（personnel.ts 模式）。不引入新抽象层；仅抽 1 个纯函数工具文件承载 remark 合并逻辑（独立于 UI，可测）。

### 2. 文件清单

| 路径 | 新建/修改 | 说明 |
|---|---|---|
| `src/pages/PieceworkPage/utils/remarkShift.ts` | 新建 | 纯函数：`mergeShiftIntoRemark` / `detectShiftConflict` / `SHIFT_TYPE_OPTIONS` |
| `src/data/personnel.ts` | 修改 | 新增 `getAttendanceStatusOn(records, employeeId, dateStr)`、`NOT_PRESENT_STATUSES`、`SHIFT_TYPES` 导出 |
| `src/pages/PieceworkPage/sections/EmployeePiecework.tsx` | 修改 | 批量新增对话框改造（状态/候选 memo/确认函数/UI）+ 未出勤行联动（主行 + 生育室子行） |
| `src/pages/PieceworkPage/sections/ProductionAnalysis.tsx` | 只读回归 | 验证 getShiftFromRemark 分组，无代码改动（如有兼容性问题才修） |
| `src/pages/PieceworkPage/sections/RoomProduction.tsx` | 只读回归 | 验证 remark 班次分组，无代码改动 |

### 3. 数据结构与接口

（本任务无新数据模型，均为函数级扩展；类图描述组件状态与纯函数）

```mermaid
classDiagram
    class personnel_ts {
        <<module src/data/personnel.ts>>
        +NOT_PRESENT_STATUSES: AttendanceStatus[] = ['rest','leave','absent']
        +SHIFT_TYPES: ShiftType[] = ['白班','夜班']
        +getAttendanceStatusOn(records: IAttendanceRecord[], employeeId: string, dateStr: string) AttendanceStatus | null
        +isEmployeePresentOn(emp, records, y, m, d) boolean 「既有 L253，不动」
    }

    class remarkShift_ts {
        <<module src/pages/PieceworkPage/utils/remarkShift.ts>>
        +mergeShiftIntoRemark(remark: string | undefined, shift: ShiftType) string
        +detectShiftConflict(remark: string | undefined, shift: ShiftType) boolean
        -stripShiftTokens(text: string) string
    }

    class EmployeePiecework {
        <<React component>>
        +batchDim: 'department' | 'supervisor' 「新」
        +batchSupervisor: string 「新」
        +batchShift: ShiftType | '' 「新，''=不设置」
        +batchDept: string 「既有」
        +batchSelected: Set~string~ 「既有」
        +attendanceRecords: IAttendanceRecord[] 「新增自 useAppData 解构」
        -batchSupervisors: string[] 「memo：候选员工 supervisor 去重排序」
        -batchCandidates: IEmployee[] 「memo：按维度过滤」
        -attendanceMap: Map~string, AttendanceStatus~ 「memo：`${empId}_${date}` → status」
        -handleBatchAddConfirm() void 「替代 batchAddToIncluded」
    }

    personnel_ts ..> remarkShift_ts : 无依赖（各自独立纯函数）
    EmployeePiecework --> personnel_ts : getAttendanceStatusOn / SHIFT_TYPES / NOT_PRESENT_STATUSES
    EmployeePiecework --> remarkShift_ts : mergeShiftIntoRemark / detectShiftConflict
    EmployeePiecework ..> IAttendanceRecord : 只读消费（useAppData）
```

**关键函数签名**：

```ts
// personnel.ts 新增
export const NOT_PRESENT_STATUSES: AttendanceStatus[] = ['rest', 'leave', 'absent'];
export const SHIFT_TYPES: ShiftType[] = ['白班', '夜班'];
export function getAttendanceStatusOn(
  records: IAttendanceRecord[], employeeId: string, dateStr: string
): AttendanceStatus | null;   // 无记录返回 null

// utils/remarkShift.ts 新建
export function mergeShiftIntoRemark(remark: string | undefined, shift: ShiftType): string;
// 规则：strip 两班次词 → 清理边缘/连续分隔符 → 原文本非空则 `${cleaned}；${shift}`，否则 `${shift}`
export function detectShiftConflict(remark: string | undefined, shift: ShiftType): boolean;
// remark 含与 shift 相反的班次词 → true
```

### 4. 程序调用流程

**流程 1：批量新增确认（班次写入 + 冲突处理）**

```mermaid
sequenceDiagram
    participant U as 统计员
    participant D as 批量新增对话框
    participant H as handleBatchAddConfirm
    participant RS as utils/remarkShift
    participant S as setPieceworkRecords
    participant L as includedEmployeeIds

    U->>D: 切换维度(部门/班长) → 选下拉 → 选班次 → 勾选员工
    U->>D: 点击「添加选中(N)」
    D->>H: 调用（闭包：batchSelected/batchShift/dateStr/recordMap）
    H->>RS: detectShiftConflict(各选中员工当日 remark, shift)
    alt 存在冲突员工
        H->>U: window.confirm 列出冲突姓名（覆盖班次标记/保留其他文本）
        U-->>H: 确认 / 取消
    end
    H->>S: 单次 setPieceworkRecords(prev => prev.map/push)
    Note over S: 命中 `${empId}_${dateStr}`：{...r, remark: mergeShiftIntoRemark(r.remark, shift)}<br/>未命中：push {id: pw${Date.now()}_${empId}, mushrooms 全0, remark: shift}
    S->>RS: mergeShiftIntoRemark（剥离旧班次词→追加新班次）
    H->>L: setIncludedEmployeeIds（并入选中，既有逻辑）
    H->>U: toast 汇总（P1-2：已添加 N 人，写入班次 M 人，新建记录 K 人）→ 关闭对话框
```

**流程 2：日模式未出勤行联动（渲染期，无写入）**

```mermaid
sequenceDiagram
    participant R as 行渲染 flatMap
    participant P as personnel.ts
    participant UI as TableRow

    Note over R: memo 阶段：attendanceMap = Map(`${empId}_${date}` → status)
    R->>P: getAttendanceStatusOn(attendanceRecords, emp.id, dateStr)「仅日模式」
    P-->>R: status ∈ {rest,leave,absent} → locked=true；null/half/full → locked=false
    R->>UI: locked=true → 姓名 span.text-[#dc2626] + 符号徽标(ATTENDANCE_STATUS_CONFIG.symbol/color/bgColor)
    R->>UI: 所有输入 spread {...dis}（disabled + bg-muted + cursor-not-allowed）
    R->>UI: 生育室 Combobox/删除按钮/添加生育室按钮 disabled={locked}
    Note over UI: 数据零改动：mushrooms/roomOutputs/remark 原样展示（P0-6）
```

### 5. 待明确事项（UNCLEAR）

1. **Combobox 是否支持 disabled prop**：`src/components/ui/Combobox`（自定义组件）需复核；设计已给出 fallback（pointer-events-none 包裹），不阻塞。
2. **备注列编辑入口**：日模式 remark 仅展示（L1722/1738，无输入框），remark 修改只能经批量新增/导入——意味着用户无法手改班次标记，属现状约束，本期不动。
3. **window.confirm 在 Electron 的观感**：项目若已统一用 toast/自建 Dialog，可替换为对话框内二次确认条；实现时按项目惯例二选一，行为语义不变。
4. **假设**：考勤数据（attendanceRecords）已在既有备份 data 列表中（智能考勤为已上线功能）；实现时由工程师在 backup 模块 grep 确认一次即可，不预期有变。

---

## Part B：任务分解

### 6. 依赖包

无新增第三方依赖。全部复用既有：react、tailwindcss、shadcn/ui（Dialog/Select/Checkbox/Button）、lucide-react、自研 Combobox、toast。

### 7. 任务列表（按依赖排序）

#### S1：工具与数据层扩展（纯函数，无 UI）
- **文件**：
  - `src/pages/PieceworkPage/utils/remarkShift.ts`（新建）：`mergeShiftIntoRemark`（strip 白班/夜班 → 清理分隔符 → `；` 追加）、`detectShiftConflict`、`stripShiftTokens` 私有函数；含 JSDoc 写明与 getShiftFromRemark 的兼容契约
  - `src/data/personnel.ts`：新增并导出 `getAttendanceStatusOn`（复用 L261 的 find 模式）、`NOT_PRESENT_STATUSES`、`SHIFT_TYPES`
  - `src/pages/PieceworkPage/utils/index.ts`（新建，barrel）：re-export remarkShift，供后续模块统一引入
- **依赖**：无
- **优先级**：P0
- **验收**：mergeShiftIntoRemark 对 `undefined / '白班' / '夜班；已清点' / '已清点；白班；损坏3盘'` 各用例输出不含双班次词且保留原文

#### S2：批量新增对话框改造（维度 + 班次 + 确认流程）
- **文件**：`src/pages/PieceworkPage/sections/EmployeePiecework.tsx`
  - 状态（L490-496 附近）：新增 `batchDim('department')/batchSupervisor('')/batchShift('' )`；维度切换时重置 `batchDept/batchSupervisor/batchSelected`
  - memo（L499-522 附近）：`batchSupervisors`（候选员工 `e.supervisor` 非空去重 sort）；`batchCandidates` 按 `batchDim` 分支（department 沿用 / supervisor 按 `e.supervisor === batchSupervisor`）
  - `batchAddToIncluded`（L540-554）重写为 `handleBatchAddConfirm`：班次冲突预检（detectShiftConflict + recordMap）→ window.confirm → **单次** `setPieceworkRecords` 批量 upsert（命中走 mergeShiftIntoRemark、未命中 push 当日全 0 空记录）→ 并入 includedEmployeeIds → toast 汇总（P1-2）→ 重置关闭；`batchShift === ''` 时跳过记录写入仅加列表
  - 对话框 UI（L1353-1435）：标题随维度变化（P1-4）；维度 Segmented（部门/班长两个按钮 + `batchDim` 高亮）；下拉数据源随维度切换；班次 Select（`['不设置', ...SHIFT_TYPES]`，月模式禁用 + 提示文案）；候选行右侧显示当日考勤符号（P1-3，读 attendanceMap，样式复用 ATTENDANCE_STATUS_CONFIG）
  - useAppData 解构（L454）追加 `attendanceRecords`
- **依赖**：S1
- **优先级**：P0（P1-1/2/3/4 同任务内完成）
- **验收**：PRD 用户故事 1/2/3/6；日模式选班次确认后 ProductionAnalysis 白/夜班分组即时生效；月模式班次下拉禁用

#### S3：未出勤行联动（仅日模式，只锁 UI 不动数据）
- **文件**：`src/pages/PieceworkPage/sections/EmployeePiecework.tsx`
  - 组件级：`attendanceMap` memo（`Map<string, AttendanceStatus>`，key `${employeeId}_${date}`）
  - 行渲染 flatMap（L1708-1724）：`const attStatus = isMonthlyMode ? null : attendanceMap.get(`${emp.id}_${dateStr}`) ?? getAttendanceStatusOn(...)`；`const locked = attStatus !== null && NOT_PRESENT_STATUSES.includes(attStatus)`；统一 `const dis = locked ? { disabled: true, className: <含 bg-muted cursor-not-allowed opacity-70 的输入样式> } : { disabled: false, className: <既有样式> }`
  - 主行（L1725-1805）：姓名 span 条件 `text-[#dc2626]`；姓名右侧徽标 `ATTENDANCE_STATUS_CONFIG[attStatus].symbol/color/bgColor`（仅 locked 时）；菇类产量输入框（L1773-1781）、自定义列输入框（L1794-1802）spread `{...dis}`；主行 Combobox（L1756-1764）`disabled={locked}`（不支持则 pointer-events-none 包裹）；月模式分支（L1630-1697）不动
  - 生育室子行（L1809-1878）：子行 Combobox/数字输入框/删除按钮/「添加生育室」按钮均 `disabled={locked}` + 灰色样式；行点击展开保留（只读查看允许）
  - `handleCellChange/handleMainRoomNumberChange/handleRoomOutputCellChange/handleAddRoomOutput` **不改**（disabled 已在 UI 层阻断；数据零改动满足 P0-6）
- **依赖**：S1（与 S2 同文件，串行实施避免冲突）
- **优先级**：P0
- **验收**：PRD 用户故事 4/5；half/full/无记录行正常编辑；已有数据展示不变

#### S4：集成回归 + 收尾
- **文件**：`src/pages/PieceworkPage/sections/ProductionAnalysis.tsx`（只读回归：构造"批量新增→选白班→确认"数据，验证 shift 视图分组正确、remark 无双班次词）、`src/pages/PieceworkPage/sections/RoomProduction.tsx`（只读回归：班次分组/房间号展示）、`src/pages/PieceworkPage/sections/EmployeePiecework.tsx`（回归：表头自定义/列改名/自定义列数值/导出模板与导出数据语义不变——导出默认不标注未出勤（P2 不做）；月模式全功能回归；批量新增在月模式仅加人不写记录）
  - 同时在 backup 模块 grep 确认 attendanceRecords 已在备份 data 列表（UNCLEAR-4），无新增 data_type 则收尾
- **依赖**：S2、S3
- **优先级**：P1

**任务总数：4**

### 8. 共享知识（给工程师的跨任务约定）

- 记件记录键规则：`${employeeId}_${date}`（date 为 `YYYY-MM-DD`）；新记录 id：`pw${Date.now()}_${employeeId}`；新记录 mushrooms 必须按 `mushroomTypes` 全 0 初始化（对齐 handleCellChange L712-714）。
- 班次兼容契约：**任意时刻单条 remark 中"白班"/"夜班"最多出现一个**（S1 mergeShiftIntoRemark 保证）；解析端（getShiftFromRemark/RoomProduction）不改。
- 未出勤口径常量唯一来源：`personnel.ts NOT_PRESENT_STATUSES`；禁止在组件内硬编码 `['rest','leave','absent']`。
- 考勤符号样式唯一来源：`ATTENDANCE_STATUS_CONFIG`（symbol/color/bgColor），不新造色板。
- 班次选项唯一来源：`SHIFT_TYPES`，UI 追加的"不设置"仅是 `''` 空值占位，不进 ShiftType。
- 所有写操作走 `setPieceworkRecords` 函数式 updater，单次确认一次调用。
- 月模式（`isMonthlyMode === true`，dateStr === ''）为 S2/S3 全部联动的禁用边界。

### 9. 任务依赖图

```mermaid
graph LR
    S1[S1 工具与数据层<br/>personnel.ts + remarkShift.ts] --> S2[S2 批量新增对话框改造]
    S1 --> S3[S3 未出勤行联动]
    S2 --> S4[S4 集成回归]
    S3 --> S4
```
