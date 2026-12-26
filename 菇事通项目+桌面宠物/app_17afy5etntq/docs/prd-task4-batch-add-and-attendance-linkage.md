# PRD：Task4 — 批量新增改造（按部门/按班长 + 班次）与未出勤行联动

| 项 | 内容 |
|---|---|
| 项目 | 菇事通生产办公系统（G:\工作台源码\app_17afy5etntq，Electron 32 + React 19 + Vite 6 + TS + Tailwind） |
| PRD 类型 | 增量 PRD（简单档） |
| 模块 | 双孢菇生产部 → 产能数据（PieceworkPage/EmployeePiecework） |
| PRD 编写 | 许清楚（产品经理） |
| 关联代码 | `src/pages/PieceworkPage/sections/EmployeePiecework.tsx`、`src/data/personnel.ts`、`src/pages/PieceworkPage/sections/ProductionAnalysis.tsx` |

## 1. 原始需求复述

用户（双孢菇生产部）原话：

1. 批量新增：选择部门；直接按照部门设置班次（动态获取下拉选择班次关联项：厂房育室产能中的白班/夜班）。
2. 选择按部门或者按班长姓名等进行批量新增人员。
3. 员工产能计件列表中：对应日期未出勤 → 显示红色字体；对应行内容框变灰色且不可编辑；在未出勤的人员名字右侧显示对应日的考勤图列（符号）。

### 已与用户确认的口径（必须遵守）

- **班次落地方式**：批量新增时选定班次后，系统自动为选中员工的**当日（页面当前选择日期）计件记录**写入班次备注（remark 含"白班"/"夜班"），使厂房生育室产能（RoomProduction）与产能数据分析（ProductionAnalysis `getShiftFromRemark`）的白班/夜班分组随之生效。不破坏 remark 中已有其他备注内容（合并策略由架构决定，本 PRD 写明诉求）。
- **未出勤口径**：考勤状态 ∈ {调休 rest、请假 leave、缺勤 absent} 触发联动；半天（half）与出勤（full）正常编辑，不联动。

## 2. 现状（已核实代码坐标）

- **批量新增对话框**（EmployeePiecework.tsx L1353-1435）：标题"批量新增（按部门）"，仅支持 部门下拉（L1367-1376）+ 员工勾选列表。状态 `batchDept/batchSelected`（L490-496），候选人 `batchCandidates/batchDepartments`（L499-522，按 `e.department` 过滤在职员工）。
- **确认动作** `batchAddToIncluded`（L540-554）：仅把人加入 `includedEmployeeIds`（显示列表），**不创建计件记录、不写 remark**。
- **班次**（personnel.ts L487-513）：`ShiftType = '白班'|'夜班'`；`IShiftEntry{leaderId, leaderName, date, shift}`、`IShiftConfig`（班长×日期→班次的既有配置）。
- **按班长维度数据源**：`IEmployee.supervisor`（personnel.ts L112）。
- **考勤**：`IAttendanceRecord{employeeId, date: YYYY-MM-DD, status: 'full'|'half'|'rest'|'leave'|'absent'}`（personnel.ts L138-143）；显示配置 `ATTENDANCE_STATUS_CONFIG`（L146-155：√◎☒×○ + 颜色）。数据经 `useAppData()` 的 `attendanceRecords` 获取（AttendancePage、StagePieceworkTable 均此用法）。
- **班次↔remark 既有关系**：`ProductionAnalysis.tsx` L68 `getShiftFromRemark(remark)` 从 remark 字符串包含"夜班/白班"解析班次；厂房生育室产能依赖 remark 中的班次信息分组。
- **计件记录** `IPieceworkRecord`：含 `employeeId/date/mushrooms/roomOutputs/roomNumber/remark?`。写入通道为 `setPieceworkRecords`（useAppData 提供，EmployeePiecework.tsx L454 已解构）。

## 3. 产品目标（3 个，正交）

1. **效率**：批量新增支持"按部门"与"按班长"两种维度，10 秒内完成一组人员的批量加入。
2. **联动**：批量新增时选定班次即可一次性把班次写入选中员工当日计件记录 remark，白班/夜班产能分组无需逐条手工备注。
3. **防错**：未出勤员工行自动红名 + 灰行禁编辑 + 考勤符号提示，杜绝为未出勤人员误录产能。

## 4. 用户故事（4-6 条）

1. As a 车间统计员, I want 在批量新增对话框中切换"部门/班长"两种维度筛选人员 so that 不用逐个搜索就能把一个班组的人全部加入当日计件列表。
2. As a 车间统计员, I want 批量新增时选一个班次（白班/夜班）下拉项 so that 确认后系统自动给选中员工当日记录写上班次备注，厂房育室产能和产能分析自动按白/夜班分组。
3. As a 车间统计员, I want 候选列表中已出勤/未出勤状态可见 so that 我勾选时就知道哪些人当天没出勤。
4. As a 车间统计员, I want 未出勤员工的行显示红色姓名、灰底禁编辑、姓名右侧带考勤符号 so that 我不会误把产量录到请假/缺勤人员名下。
5. As a 车间统计员, I want remark 合并时不覆盖我已写的其他备注 so that 多次操作不丢历史信息。
6. As a 班长, I want 按我的姓名（supervisor）一键拉出我班组的人 so that 班组级录入更快。

## 5. 需求池（P0 / P1 / P2）

### P0（Must have）

| # | 需求 | 验收标准 |
|---|---|---|
| P0-1 | 批量新增对话框支持维度切换：**按部门 / 按班长** | 维度切换（Segmented/Tab 或下拉）；选"班长"时选项来自候选员工的 `supervisor` 去重集合，候选列表按 `e.supervisor === 所选班长` 过滤；选"部门"沿用现有 `batchCandidates` 逻辑 |
| P0-2 | 班次下拉（动态获取） | 下拉选项必须动态取自 `ShiftType`（白班/夜班，与厂房育室产能既有班次同源），**不得硬编码第三种班次**；班次为可选可不选 |
| P0-3 | 确认时写班次备注 | 点击"添加选中"后：对每个选中员工，在其**当日（页面当前选择日期 dateStr）**的计件记录 remark 中写入所选班次（含"白班"或"夜班"字样，保证 `getShiftFromRemark` 可解析）；当日尚无记录的员工应创建当日空记录（mushrooms 置 0/空表）并写 remark；已加入 `includedEmployeeIds` 的逻辑保留 |
| P0-4 | remark 合并不破坏既有内容 | 已有 remark 时合并写入班次标记、不得覆盖/删除用户已有备注文本（具体合并格式——如"原文本 白班"或前缀标记——由架构定，需保证 `getShiftFromRemark` 与 RoomProduction 分组兼容；若既有 remark 已含相反班次字样，走 P1-1 提示） |
| P0-5 | 未出勤行联动（仅日模式） | 考勤状态 ∈ {rest, leave, absent} 时：①姓名显示红色字体；②该行所有输入框/可编辑内容灰底（disabled/grey）且不可编辑；③姓名右侧显示当日考勤符号，样式**复用 `ATTENDANCE_STATUS_CONFIG`**（符号+颜色），不新造样式 |
| P0-6 | 未出勤锁定不改数据 | 禁编辑仅锁定 UI，**不得清空或修改该员工已有计件数据**；half/full 状态行正常编辑 |

### P1（Should have）

| # | 需求 |
|---|---|
| P1-1 | remark 合并冲突提示：当日 remark 已含相反班次字样（如已有"夜班"本次选"白班"）时，弹确认或 toast 提示，由用户决定是否覆盖班次标记 |
| P1-2 | 批量新增确认后 toast 汇总：如"已添加 N 人，其中 M 人写入白班备注，K 人当日无记录已新建" |
| P1-3 | 候选列表每行显示当日考勤状态符号（复用 ATTENDANCE_STATUS_CONFIG），帮助勾选前预判 |
| P1-4 | 对话框文案与标题随维度变化（"批量新增（按部门）/（按班长）"） |

### P2（Nice to have）

| # | 需求 |
|---|---|
| P2-1 | 月模式（视图模式为月）的未出勤处理。**默认假设：月模式不做红名/灰行联动，联动仅生效于日模式**，写明假设、不阻塞开发；如后续用户要求月联动再迭代 |
| P2-2 | 批量新增支持"同时勾选多班长/多部门"批量加入 |

## 6. UI 设计草案

### 6.1 批量新增对话框（改造后）

```
┌─ 批量新增 ────────────────────────────────┐
│ 维度： [按部门 | 按班长]      ← 分段切换   │
│ [部门/班长 下拉]   （随维度切换数据源）    │
│ 班次： [不设置 | 白班 | 夜班]  ← 动态取自   │
│        ShiftType，默认"不设置"             │
│ 部门/班组「x」共 N 位员工   [全选] [清空]   │
│ ┌──────────────────────────────────────┐ │
│ │ ☑ 张三   姓名   [当日考勤符号√] 已包含 │ │
│ │ ☑ 李四   姓名   [当日考勤符号×]        │ │
│ └──────────────────────────────────────┘ │
│                       [取消] [添加选中(N)] │
└──────────────────────────────────────────┘
```

- 布局顺序：维度切换 → 部门/班长下拉 → 班次下拉 → 候选勾选列表（沿用现有 Checkbox 列表结构与"已包含"徽标）。
- 班次下拉选项来自 `ShiftType`（白班/夜班）动态生成，不写死数组；厂房育室产能若未来扩展班次，此处自动跟随。

### 6.2 计件列表未出勤行

- 姓名单元格：红色字体（沿用列表既有红色语义，如 #dc2626，与 ATTENDANCE_STATUS_CONFIG 中 leave 色一致即可，不必新色板）。
- 姓名右侧：紧跟一个考勤符号徽标，直接渲染 `ATTENDANCE_STATUS_CONFIG[status].symbol` + `color` + `bgColor`（与智能考勤页 AttendancePage 同款观感）。
- 行内所有数值输入框（菇类产量、生育室分产量等）：灰底 + disabled，cursor-not-allowed；hover 不出现编辑态。
- 数据保持不变：已有 mushrooms/roomOutputs/remark 原样展示与保存。

## 7. 关键约束（必须遵守）

1. 班次下拉选项动态取自 `ShiftType`（白班/夜班），禁止硬编码第三种班次。
2. 考勤符号复用 `ATTENDANCE_STATUS_CONFIG`，不新造样式/色板。
3. 未出勤锁定只禁编辑、不改数据；已有数据不清空。
4. remark 合并不得覆盖用户已有备注文本（P0-4 / P1-1）。
5. 班次写入必须兼容既有解析链路：`getShiftFromRemark`（ProductionAnalysis）与 RoomProduction 的白/夜班分组。
6. 考勤数据经 `useAppData()`（`attendanceRecords`）获取，key 为 `employeeId + date(YYYY-MM-DD)`，与既有 `personnel.ts` 查找逻辑一致。

## 8. 待确认问题（附默认假设，不阻塞）

| # | 问题 | 默认假设 |
|---|---|---|
| Q1 | remark 班次合并的具体格式（追加 vs 前缀标记 vs 结构化字段） | 由架构定；PRD 仅约束"含白班/夜班字样 + 不覆盖原文" |
| Q2 | 当日无计件记录的员工，写班次备注时是否新建空记录 | 新建当日空记录（mushrooms 空表/0），便于 remark 落库与分组统计 |
| Q3 | 已加入列表但当日记录 remark 已含相反班次，是否自动覆盖 | 不自动覆盖，走 P1-1 确认提示 |
| Q4 | 月模式是否需要未出勤联动 | 不联动，仅日模式（P2-1 假设） |
| Q5 | 未出勤判定缺考勤记录（无当日 attendance 记录）时算不算未出勤 | 不算，视为正常可编辑（仅 rest/leave/absent 触发） |

## 9. 范围外

- 不改动智能考勤页、班长班次配置（PieceworkSettings）的既有功能。
- 不改动厂房生育室产能/产能分析的统计口径。
- 不做导入导出相关改动。
