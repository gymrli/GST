# 架构设计文档：菇事通生产办公系统 · 增量需求 task5（mogu_opt_0917）

| 项目 | 内容 |
| --- | --- |
| 基线 | v0.1.999（增量迭代，不破坏既有数据结构） |
| 技术栈 | Electron 32 + React 19 + Vite 6 + TypeScript + Tailwind CSS 4 |
| 上游文档 | docs/prd-task5-mogu-opt-0917.md |
| 设计原则 | 不引入新重依赖、复用现有服务层与导出工具、纯函数核算逻辑可独立验证 |

---

## 1. 实现方案与框架选型

### 1.1 核心技术难点分析

| 难点 | 分析与对策 |
| --- | --- |
| 双孢菇导入/识别对齐（P0-1） | 双部门复用同一 `PersonnelPage`/`AttendancePage` 组件（经 `BsmDataProvider` 注入 `bsm_employees`/`bsm_attendance_records`），差异只可能来自 `department === 'bsm'` 条件分支或个别入口在 bsm 上下文的行为缺失。**以勘察比对为主、代码改动为辅**：逐入口（人员智能导入/识别添加、考勤 Excel 导入、OCR 识别、文字识别、加班识别）比对，发现分支即消除，仅数据 key 不同；无差异则回归验证收口。 |
| 仓房数字关联（P0-4） | `resolveRoomToWarehouse` 现仅精确 `pairs` 匹配。新增优先级 2：正则 `/\d+/` 提取首个数字序列，`parseInt` 后按数字值相等匹配（`12号仓`≠`2#生育室`，`01室`=1）。注意**首个数字序列**口径：如 `3-1号仓` 取 3。该函数是映射唯一入口（`aggregatePieceworkByWarehouse`、看板异常统计共用），改一处全局生效。 |
| 显示错乱 + 滚动（P0-2/P0-3） | 错乱根因：卡片内左右两个独立 `<table>` 各自 map，无共同行网格，任一侧行高差异即错行。修复：**合并为单个 `<table>`、每字段一行 4 格（项目/左值/项目/右值）**，行对齐由表格天然保证。滚动根因：`ScrollArea className="flex-1"` 依赖父链 `h-full`，外层未形成有效高度。修复：根容器 `flex h-full min-h-0`，结果区改 `overflow-y-auto` 显式滚动。 |
| 新员工绩效四段式拆分（P0-5/P0-6） | 涉及跨月/跨年区间、大日号溢出（1月31日入职→满月日取 2月末日）、d=1 空区间等边界。对策：**全部下放为纯函数**（`services/performanceCalc.ts`），输入员工+考勤+设置、输出行数组，无 React/存储依赖，可用 §4.4.6 示例逐例验证；UI 仅消费结果。 |
| 月度一键导出（P0-7） | `handleExportDetail` 现为单日+组小计+批次二附加行。重写为遍历选定月全部日期，复用现有 `downloadStyledExcel`（exceljs），单 sheet、7 列、全月连续序号，按日期升序→组别次序排列。 |
| 持久化设置 | 核算设置（月份+单价）记忆走 `localStorage`，必须经 `getUserScopedKey` 用户隔离，并在 `userDataBackup.ts BACKUP_ITEMS` 登记（本表是备份上报真相源）。 |

### 1.2 框架/库选型（全部为现有依赖，零新增）

| 用途 | 选型 | 说明 |
| --- | --- | --- |
| Excel 导出 | `exceljs@^4.4.0` + 现有 `utils/styledStageExport.ts downloadStyledExcel` | 复用表头底色/冻结/列宽样式，两处导出（绩效明细、鹿茸菇月度明细）均走此函数 |
| 月选择器 | 自研轻量 `MonthPicker`（Radix `Popover` + 年份 `Select` + 12 宫格） | react-day-picker v9 的月选择模式受限，自研约 110 行更可控；不新增依赖 |
| UI 组件 | 现有 shadcn/ui（`Popover/Select/Input/Button/Table/ScrollArea`）+ `sonner` toast | 与页面现状一致 |
| 计算 | 原生 Date / 手写日期工具（补 `date-fns` 已在依赖中，但纯函数自足优先，仅在必要时用于月末计算） | 边界规则显式实现，避免库语义歧义 |
| 数字提取 | 原生正则 `/\d+/` | 无需库 |

### 1.3 架构模式

沿用现有分层：`data/`（类型与常量）→ `services/`（纯逻辑服务）→ `pages/sections/`（UI）。新增代码遵循同一模式，**绩效核算逻辑与 UI 完全解耦**：

```
UI（DataVerification.tsx 右侧面板）
  └─ services/performanceCalc.ts   纯函数：人员过滤 + 日期区间 + 出勤口径 + 四段金额
  └─ utils/performanceExport.ts    纯函数：行数组 → downloadStyledExcel
数据源：useAppData()（bsm 路由下经 BsmDataProvider 已注入 bsmEmployees/bsmAttendanceRecords，无需新增取数代码）
```

---

## 2. 文件列表及相对路径（新增 / 修改分开，含预估改动量）

### 2.1 新增

| 文件 | 内容 | 预估量 |
| --- | --- | --- |
| `src/services/performanceCalc.ts` | 绩效核算纯函数服务：类型定义、排除关键词常量、出勤口径、满月日/区间计算、四段金额核算 | ~230 行 |
| `src/utils/performanceExport.ts` | 绩效审核明细导出：9 列表头 + 样式参数 → `downloadStyledExcel` | ~90 行 |
| `src/components/MonthPicker.tsx` | 日历式仅选年-月控件（Popover + 年份下拉 + 12 宫格），受控组件 | ~110 行 |
| `docs/arch-task5-mogu-opt-0917.md` | 本文档 | — |

### 2.2 修改

| 文件 | 改动点 | 预估量 |
| --- | --- | --- |
| `src/services/dataVerification.ts` | `resolveRoomToWarehouse` 增加"数字相同即关联"兜底；新增 `extractLeadingRoomNumber` 导出（供 P1-4 复用） | +35 行 |
| `src/pages/PieceworkPage/sections/DataVerification.tsx` | **大改**：① 布局重构为「左侧核对区（flex-1）+ 右侧固定功能面板（w-80 border-l）」；② `VerificationCard` 左右两表合并为单表 4 列行对齐修复；③ 结果区滚动修复（`min-h-0` + `overflow-y-auto`）；④ 新增绩效核算预览表区块（主区域内 tab 或折叠区） | 292 行 → ~680 行 |
| `src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx` | `handleExportDetail` 重写为选定月整月导出：按日遍历、去小计行、去批次二附加行、7 列、全月连续序号、`YYYY-MM-DD` 所属日期列 | -55 / +75 行 |
| `src/services/userScopedStorage.ts` | `USER_SCOPED_KEYS` 数组登记 `performance_calc_settings` | +1 行 |
| `src/services/userDataBackup.ts` | `BACKUP_ITEMS` 登记 `{ dataType: 'performance_calc_settings', storage: 'localstorage', isSettings: true }`（字段名以现有 localstorage 设置类条目为准对齐） | +1 行 |
| `src/pages/PersonnelPage/sections/EmployeeDetail.tsx` / `src/pages/AttendancePage/AttendancePage.tsx`（S1 消差，按勘察结果） | 仅当发现 `department==='bsm'` 分支差异时移除分支；无差异则 0 改动 | 0 ~ ±60 行 |

> 不改动：`Layout.tsx`（BsmDataProvider 注入已满足双孢菇取数）、`data/personnel.ts`（`IAttendanceRecord`/`IEmployee` 结构不变）、`package.json`（零新依赖）。

---

## 3. 数据结构和接口

### 3.1 绩效核算类型（`src/services/performanceCalc.ts`）

```ts
import type { IEmployee, IAttendanceRecord } from '@/data/personnel';

/** 排除职位关键词（P1-1 预留：后续扩展岗位名只需改此常量） */
export const MANAGEMENT_POSITION_KEYWORDS = ['主管', '班长', '组长'] as const;

/** 出勤天数口径（§4.4.5）：full=1、half=0.5、rest/leave/absent=0 */
export const ATTENDANCE_DAY_WEIGHT: Record<'full' | 'half' | 'rest' | 'leave' | 'absent', number> = {
  full: 1, half: 0.5, rest: 0, leave: 0, absent: 0,
};

/** 用户可设置的核算参数 */
export interface IPerformanceSettings {
  settlementYear: number;   // 结算年份
  settlementMonth: number;  // 结算月份 1-12
  priceFirst: number;       // 第一个月绩效金额（元/天）
  priceSecond: number;      // 第二个月绩效金额（元/天）
}

/** 预览表单行（固定 9 列的数据载体） */
export interface IPerformanceRow {
  employeeId: string;
  name: string;
  hireDate: string;                       // 'YYYY-MM-DD'
  settlementMonth: string;                // 'YYYY-MM'
  attendanceDays: number;                 // 结算月份出勤天数（区间①）
  firstMonthAmount: number;               // 第一个月绩效金额   = 区间①出勤 × priceFirst
  firstMonthSupplement: number;           // 第一个月绩效补充金额 = 区间②出勤 × priceFirst
  secondMonthAmount: number;              // 第二个月绩效金额   = 区间③出勤 × priceSecond
  secondMonthSupplement: number;          // 第二个月绩效补充金额 = 区间④出勤 × priceSecond
  isPartial: boolean;                     // 区间④（或后续区间）晚于当前日期 → 未来数据未完整
}

export interface IPerformanceCalcResult {
  rows: IPerformanceRow[];                // 按入职日期升序、姓名次序排列
  skippedHiredAfter: number;              // 入职晚于结算月末、被跳过的人数（toast 用）
  excludedManagers: number;               // 主管/班长/组长被排除人数（toast 用）
}

// ---------- 核心函数签名 ----------

/** 提取房间号字符串首个数字序列（dataVerification.ts 中实现，此处不重复） */

/** 满月日：入职 d 日 → 次月 d 日；d 在次月不存在时取次月最后一天；返回 'YYYY-MM-DD' */
export function getFullMonthDate(hireDate: string): string;

/** 构造某年某月的日期区间 [start, end]（含端点，'YYYY-MM-DD' 字符串比较） */
export function monthRange(year: number, month: number): { start: string; end: string };

/** 出勤天数：员工在 [start, end] 内的考勤按口径加权求和，保留 1 位小数 */
export function calcAttendanceDays(
  records: IAttendanceRecord[], employeeId: string, start: string, end: string,
): number;

/** 一站式核算（纯函数，不触碰存储） */
export function calcPerformance(
  employees: IEmployee[],
  attendanceRecords: IAttendanceRecord[],
  settings: IPerformanceSettings,
  today?: string,                          // 默认取当天，便于测试注入
): IPerformanceCalcResult;
```

**四段区间算法（`calcPerformance` 内部，对每个候选人）**：

```
D = 入职日（日号 d），M = 结算月，M1 = 次月，M2 = 次次月（年份进位）
满月日 F = getFullMonthDate(D)（跨年/大日号溢出已处理）

区间① = [max(D, M月初1日), M月最后一天]        → firstMonthAmount      = 出勤① × priceFirst
区间② = [M1月1日, F前一日]（d=1 或 F 在 M1 月1日前 → 区间②为空，结果 0）
区间③ = [F, M1月最后一天]
区间④ = [M2月1日, M2月(d-1)日]（d=1 → 为空；d 溢出 M2 时取 M2 最后一天）

候选人过滤：
  - position 含 MANAGEMENT_POSITION_KEYWORDS 任一子串 → 排除并计数
  - 入职日期 > M月最后一天 → 跳过并计数
  - 入职日期 ≤ M月最后一天 → 纳入（含结算月内入职的"未满月"人员；满月老员工同一张表，
    其区间②在 M 之前出勤为 0 → 补充列自然为 0，符合 Q6）
金额保留两位小数；isPartial = 区间④ end > today（仅标注，不拦截）。
```

### 3.2 仓房数字关联（`src/services/dataVerification.ts` 增量）

```ts
/** 提取字符串首个数字序列的数值；无数字返回 null。'1号仓'→1、'01室'→1、'12号仓'→12、'3-1号仓'→3 */
export function extractLeadingRoomNumber(s: string): number | null;

/**
 * resolveRoomToWarehouse（改造后优先级）：
 *   1. 原样命中（warehouseNumbers / singleRooms 包含）
 *   2. pairs 精确映射（现有逻辑，保持兼容）
 *   3. 数字兜底：房号与候选库房号/关联对库房号的首数字相同即返回该库房号
 *   4. 均未命中：原样返回（现状兼容；P1-4 再标注"未建立关联"）
 */
```

### 3.3 localStorage key 设计与备份登记

| key（基础名） | 实际存储 | 结构 | 说明 |
| --- | --- | --- | --- |
| `performance_calc_settings` | `getUserScopedKey('performance_calc_settings')`，登录即 `mogu_u{userId}_performance_calc_settings` | `IPerformanceSettings` JSON | 读写通过既有 `userScopedStorage` 约定；同时在 `USER_SCOPED_KEYS`（迁移白名单）与 `userDataBackup.ts BACKUP_ITEMS`（`storage:'localstorage'`、`isSettings:true`，字段与现有设置类条目对齐）双登记 |

> P0 不强依赖此持久化（P2-1），但注册成本极低且避免后续补登记遗漏，故随 S7 一次做齐。

### 3.4 鹿茸菇月度导出行结构（不新增文件，重写 `handleExportDetail`）

```ts
// 列固定 7 列；每员工每日一行；无组小计行、无批次二附加行
type DetailRow = [number, string, '是' | '否', string, number, number, string];
//                序号  组别  是否提前下班      姓名  人均产能(kg) 当日工资(元) 所属日期'YYYY-MM-DD'
// 排序：日期升序 → groups 数组次序 → r.seq；序号全月连续
// 人均产能 = primaryTotal / 该组当日 rows.length（沿用批次一口径 primaryPerCapita）
// 文件名：鲜菇采收每日明细_YYYYMM.xlsx；sheetName：鲜菇采收每日明细
// 样式：downloadStyledExcel({ headerRowIndices:[0], freeze:{xSplit:0,ySplit:1}, titleRowIndices:[] })
```

---

## 4. 核心调用流程：绩效核算「开始核算」→ 预览表 → 导出明细表

以双孢菇数据核对页（`piecework` 路由，经 `BsmDataProvider` 上下文）为例：

1. **初始化**：`DataVerification` 挂载 → `useAppData()` 取得 `bsmEmployees`（以 `employees` 名义注入）、`bsmAttendanceRecords`（以 `attendanceRecords` 名义注入）→ 读取 `performance_calc_settings` 回填月份/单价（有记忆则回填，无则默认当前年月、单价 0）。
2. **用户输入**：右侧面板选择结算月份（`MonthPicker`，仅年-月）、输入第一/第二个月单价。
3. **点击「开始核算」**：前端校验（月份已选、单价 ≥ 0 且为数字）→ 调 `calcPerformance(employees, attendanceRecords, settings)`。
4. **纯函数核算**（`services/performanceCalc.ts`）：
   a. 过滤：剔除 `position` 含 主管/班长/组长 的人员；剔除入职晚于结算月末的人员（计数）；
   b. 对每人计算满月日 F 与区间①②③④；
   c. `calcAttendanceDays` 按 `ATTENDANCE_DAY_WEIGHT` 加权累计各区间出勤；
   d. 金额 = 出勤 × 单价，保留两位小数；标注 `isPartial`；
   e. 返回 `{ rows, skippedHiredAfter, excludedManagers }`。
5. **结果展示**：主区域渲染 9 列预览表（`Table` 组件，固定列头，金额右对齐）；toast 汇总：纳入 N 人、排除主管/班长/组长 X 人、跳过 Y 人、存在未完整区间 Z 人；同时 `saveUserScoped(performance_calc_settings, settings)` 记忆。
6. **点击「导出明细表」**：调 `exportPerformanceDetail(rows, settings)`（`utils/performanceExport.ts`）→ 组装 `[['序号','姓名','入职日期','结算月份','结算月份出勤天数','第一个月绩效金额','第一个月绩效补充金额','第二个月绩效金额','第二个月绩效补充金额'], ...rows]` → `downloadStyledExcel({ fileName: '绩效审核明细表_YYYYMM.xlsx', sheetName: '绩效审核', headerRowIndices:[0], freeze:{xSplit:0,ySplit:1} })` → 浏览器下载 xlsx（首行含表头）→ toast 成功。
7. **异常路径**：核算无结果（0 人纳入）→ toast.info 提示检查人员入职日期/考勤数据；导出前置校验 rows 非空。

---

## 5. 任务列表（有序、含依赖，按实现顺序）

> 约定：S1 为勘察消差任务（可能零代码改动）；S2~S7 每项含实现 + 自验。任务间仅 S5 依赖 S2/S4，其余互相独立可并行。

### S1 双孢菇导入识别对齐勘察与消差（P0-1）
- **涉及文件**：`src/pages/PersonnelPage/sections/EmployeeDetail.tsx`、`src/pages/AttendancePage/AttendancePage.tsx`、（如有差异分支）`src/components/Layout.tsx`
- **要点**：逐入口比对 5 个入口（人员智能导入/识别添加；考勤 Excel 导入、OCR 识别、文字识别、加班识别）在 `bsm-personnel`/`bsm-attendance` vs `personnel`/`attendance` 路由下的行为；搜 `department`、`bsm` 条件分支；发现差异 → 删除分支、统一走同一逻辑（仅数据 key 不同）；输出比对结论清单（无差异也要书面记录）。
- **验收**：同一份样例 Excel / 样例图片分别在两部门页面导入，识别结果、字段映射、未匹配提示一致；勘察结论记入本文件或交付说明。

### S2 生育室-库房数字关联（P0-4）
- **涉及文件**：`src/services/dataVerification.ts`（`resolveRoomToWarehouse` + `extractLeadingRoomNumber`）、`src/pages/PieceworkPage/sections/DataVerification.tsx`（只读消费，无需改动即生效）
- **依赖**：无（可与 S3 并行）
- **要点**：优先级 1 pairs 精确 → 优先级 2 数字兜底（首数字序列、按数值比较、前导零归一）；`12号仓` 与 `2#生育室` 必须不匹配。
- **验收**：未配置 pairs 时 `1号仓`↔`1#生育室`/`1号生育室`/`01室` 均关联；已配置 pairs 行为不变；既有看板异常统计不回归。

### S3 数据核对显示修复 + 滚动条（P0-2 / P0-3）
- **涉及文件**：`src/pages/PieceworkPage/sections/DataVerification.tsx`
- **依赖**：无（可与 S2 并行；注意与 S5 同文件，先完成 S3 再做 S5）
- **要点**：`VerificationCard` 左右两表合并为单 `<table>` 4 列（项目|左值|项目|右值），每字段一 `<tr>`，异常高亮作用于整行两侧；根容器 `flex flex-col h-full min-h-0`，结果区显式 `overflow-y-auto`（替换依赖高度链的 `ScrollArea flex-1`）。
- **验收**：任意数据量下左右栏逐行严格对齐、黄色高亮不错行；核对结果超过一屏可自由上下滚动；缩放窗口不丢滚动。

### S4 绩效核算服务层（P0-6 计算核心）
- **涉及文件**：`src/services/performanceCalc.ts`（新增）
- **依赖**：无（纯函数，可与 S2/S3 并行；S5 依赖本项）
- **要点**：按 §3.1 实现全部类型与函数；边界用例自测：① §4.4.6 示例（9月12入职、P1=60、P2=70、结算月9月）；② M=12 跨年；③ 1月31日入职大日号溢出；④ d=1 区间②为空；⑤ 入职晚于结算月跳过；⑥ half=0.5。
- **验收**：`npm run typecheck` 通过；示例自检数值全对（900 / N1×60 / N2×70 / N3×70）；主管/班长/组长被排除且计数正确。

### S5 数据核对 UI：右侧功能面板 + 预览表 + 导出（P0-5 / P0-6 UI）
- **涉及文件**：`src/pages/PieceworkPage/sections/DataVerification.tsx`（主体）、`src/components/MonthPicker.tsx`（新增）、`src/utils/performanceExport.ts`（新增）
- **依赖**：S3（同文件布局改造）、S4（消费核算服务）
- **要点**：右侧固定面板（月份/单价/开始核算/导出明细表）；预览表 9 列固定列头展示于主区域；toast 汇总纳入/排除/跳过/未完整；导出首行表头 + 冻结；设置写入 `performance_calc_settings`。
- **验收**：PRD §6.3 全项；预览表列头与顺序一字不差；导出文件可被 Excel 正常打开且首行为表头。

### S6 鹿茸菇后段导出改造（P0-7）
- **涉及文件**：`src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx`
- **依赖**：无（独立）
- **要点**：`handleExportDetail` 重写：选定月按日升序遍历 `records`（stageKey==='harvest'），每员工每日一行，7 列固定，全月连续序号，去组小计行与批次二附加行，所属日期 `YYYY-MM-DD`，人均产能沿用批次一口径；单 sheet；文件名 `鲜菇采收每日明细_YYYYMM.xlsx`；无记录日跳过。
- **验收**：PRD §6.4 全项；含请假组的日子每人仍仅一行；金额/产能数值与页面当日表一致。

### S7 备份登记与整线回归
- **涉及文件**：`src/services/userScopedStorage.ts`、`src/services/userDataBackup.ts`、（回归涉及 S1~S6 全部文件）
- **依赖**：S5（设置 key 已产生）、S6
- **要点**：`USER_SCOPED_KEYS` + `BACKUP_ITEMS` 双登记 `performance_calc_settings`（备份/还原走通，还原后面板回填）；`npm run typecheck` + `npm run lint:eslint` 全绿；按 PRD §6 验收摘要四条逐条回归；v0.1.999 既有数据（鹿茸菇/双孢菇考勤、计件、编号设置）无损。
- **验收**：备份列表出现"绩效核算设置"且还原生效；全量验收摘要通过；无控制台报错。

---

## 6. 依赖包列表

**零新增依赖。** 使用现有：

```
- exceljs@^4.4.0：xlsx 生成（经 utils/styledStageExport.ts 封装，不直接触碰）
- react@^19 / tailwindcss@^3.4（编译链）：UI
- lucide-react / sonner / @radix-ui/*（shadcn/ui 组件）：图标、toast、Popover/Select 等
```

---

## 7. 共享知识（跨文件约定）

1. **数据来源**：双孢菇页面一律通过 `useAppData()`（`bsm-*` 路由经 `BsmDataProvider` 注入）取数，**禁止**在组件内直接读 `bsm_employees`/`bsm_attendance_records` key。
2. **出勤口径唯一出处**：`services/performanceCalc.ts` 的 `ATTENDANCE_DAY_WEIGHT`（full=1、half=0.5、其余 0）；不得在组件内硬编码。另注意既有 `data/personnel.ts NOT_PRESENT_STATUSES` 语义（rest/leave/absent 为未出勤），两者不冲突。
3. **仓房映射唯一入口**：`services/dataVerification.ts resolveRoomToWarehouse`；任何"生育室→库房"换算必须经它，禁止散落正则。
4. **key 命名**：新增 localStorage 基础名用小写下划线（`performance_calc_settings`）；实际读写一律经 `getUserScopedKey`；新增 key 必须同步登记 `USER_SCOPED_KEYS`（迁移）+ `BACKUP_ITEMS`（备份真相源）。
5. **函数命名**：服务层纯函数 `camelCase` 动词开头（`calcXxx` / `getXxx` / `extractXxx`）；常量 `UPPER_SNAKE_CASE`；组件文件 PascalCase。
6. **导出约定**：所有 xlsx 导出走 `utils/styledStageExport.ts downloadStyledExcel`（`data` 2D 数组 + `headerRowIndices`/`freeze` 样式参数）；文件名含中文与 `YYYYMM` 日期；金额列保留两位小数、产能列 1 位小数。
7. **toast 约定**：批量操作结果用一条汇总 toast（沿用 `HarvestPieceworkTable.generateAllGroupRows` 风格），禁止循环逐条弹。
8. **日期约定**：所有日期字符串 `YYYY-MM-DD`、月份 `YYYY-MM`，比较用字符串序（等宽格式安全）；跨年/跨月一律经 `monthRange`/`getFullMonthDate`，不手写 `new Date(y, m, 0)` 散落各处。
9. **部门隔离红线**：不得新增 `department === 'bsm'` 分支逻辑（S1 的结论就是消除此类分支）；双部门行为差异只允许体现在数据源注入层。

---

## 8. 待明确事项

| # | 事项 | 默认处理（先行实现） |
| --- | --- | --- |
| 1 | Q1 显示错乱的具体复现形态 | 按 §4.2 假设实现"单表 4 列"结构后错位问题结构性消除；若用户反馈另有表现（如数值串行）再补充修复 |
| 2 | Q2 双孢菇导入差异点是否存在 | S1 勘察结论为准；无差异即书面记录并收口 |
| 3 | 绩效"未完整"标注的落点 | 预览表固定 9 列无备注列 → 默认仅 toast 提示未完整人数，不加第 10 列（PRD 4.4.4-5"备注列如有"） |
| 4 | 鹿茸菇导出是否保留原有单日导出入口 | 默认**替换** `handleExportDetail` 为月度导出（用户明确要求"改成"）；若评审要求保留单日入口再加下拉 |
| 5 | 首数字序列口径（`3-1号仓` 取 3） | 取首个 `/\d+/` 序列；如现场存在 `3-1号仓` 应匹配 3-1 组合房号的情况，需业务确认后调整 |
| 6 | 绩效预览表排序规则 | 默认入职日期升序、同名次序；如需按组别/工号排序待确认 |
| 7 | S1 勘察产物归属 | 比对结论清单由工程师附在交付说明中（本文档不预填结论） |
