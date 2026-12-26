# QA 报告：绩效核算独立功能页拆分回归

- 测试人：Edward（QA Engineer）
- 日期：2026-09-17
- 测试轮次：第 1 轮（共允许 2 轮）
- 被测变更：
  1. 新增 `src/pages/PieceworkPage/sections/PerformanceAudit.tsx`（左侧 w-80 设置面板 + 右侧 flex-1 滚动预览表）
  2. `src/pages/PieceworkPage/sections/DataVerification.tsx` 还原为纯数据核对页
  3. `src/pages/PieceworkPage/PieceworkPage.tsx` 新增 performance 页签（verify 之后）

## 执行环境与脚本

- 功能/静态断言脚本：`docs/qa-perfpage-test1-round1.cjs`（esbuild 现打包 src，无陈旧产物）
  - 运行日志：`logs/qa-perfpage-round1.log`
- 全局检查：
  - `npx tsc -p tsconfig.app.json --noEmit` → 日志 `logs/qa-perfpage-tsc.log`
  - `npx eslint src --ext .ts,.tsx` → 日志 `logs/qa-perfpage-eslint.log`

## 用例清单与结果

### A. 动态回归 — performanceCalc.ts 纯函数（15 用例，全过）

| 用例 | 内容 | 结果 |
| --- | --- | --- |
| A1-1 | §4.4.6 场景纳入 1 人、无跳过/排除 | PASS |
| A1-2 | 区间① 9/12~9/30 出勤 15 天 × P1=60 → 900 | PASS |
| A1-3 | 区间② 10/1~10/11 出勤 11 天 → 660 | PASS |
| A1-4 | 区间③ 10/12~10/31 出勤 19 天（含 2 个 half）× P2=70 → 1330 | PASS |
| A1-5 | 区间④ 11/1~11/11 出勤 11 天 → 770 | PASS |
| A1-6 / A1-8 | isPartial 边界（today=12/1 → false；today=11/1 → true） | PASS |
| A1-7 | settlementMonth 字段 = '2026-09' | PASS |
| A2-1a/b | 大日号溢出：getFullMonthDate(01-31) = 02-28（平年）/ 02-29（闰年） | PASS |
| A2-1c | 1/31 入职四段金额 10/270/20/600（区间④止于 3/30，3/31 为干扰） | PASS |
| A2-2 | half=0.5 口径：1 full + 5 half = 3.5 天（1 位小数） | PASS |
| A2-3 | 主管/班长/组长排除：4 名管理岗排除、组员入表（子串匹配，副组长命中） | PASS |
| A2-4 | 满月老员工：仅结算月出勤 × P1=300，②③④=0，isPartial=false | PASS |
| A2-5 | 入职晚于结算月：skippedHiredAfter=1，不入表 | PASS |

> 结论：函数层未被改动，抽测证明 §4.4.6 示例与全部边界行为无回归。

### B. 静态拆分完整性断言（62 用例，全过）

| 组 | 断言 | 结果 |
| --- | --- | --- |
| B1（15） | DataVerification.tsx 不残留 performanceCalc / performanceExport / MonthPicker / perfMonth / priceFirst / priceSecond / perfResult / mainTab / 绩效审核预览 / PERFORMANCE_DETAIL_HEADERS / performance_calc_settings；保留单 table 4 列、整行高亮（bg-yellow-200/50 作用于 tr）、根容器 overflow-y-auto、runVerification 核对流程 | 15/15 PASS |
| B2（24） | PerformanceAudit.tsx 含 MonthPicker、calcPerformance、exportPerformanceDetail、PERFORMANCE_DETAIL_HEADERS.map 渲染 9 列、isPartial + bg-amber 琥珀底、未完整徽标、开始核算、导出明细表、排除主管/班长/组长、getUserScopedKey('performance_calc_settings') 读写、导出按钮 disabled 守卫、汇总 toast 含 skippedHiredAfter/excludedManagers | 24/24 PASS |
| B3（5） | PieceworkPage.tsx：TABS 顺序 verify → performance（label='绩效核算'）、TAB_COMPONENTS.performance=PerformanceAudit、mountedTabs 惰性挂载逻辑未破坏、8 页签齐全 | 5/5 PASS |
| B4（14） | performanceExport.ts：9 列表头与 PRD §4.4.2 逐字一致且顺序正确、文件名 `绩效审核明细表_YYYYMM.xlsx`、冻结首行、首行为表头 | 14/14 PASS |
| B5（4） | userScopedStorage.ts USER_SCOPED_KEYS 与 userDataBackup.ts BACKUP_ITEMS 均仍登记 performance_calc_settings（localStorageScope:user），标签「绩效核算设置」未误改 | 4/4 PASS |

### C. 全局检查

| 检查 | 期望 | 实际 | 结果 |
| --- | --- | --- | --- |
| tsc -p tsconfig.app.json --noEmit | 0 错误 | 0 错误 | PASS |
| eslint src --ext .ts,.tsx | 仅 3 个基线错误 | 恰好 3 个基线错误：app.tsx:132（no-restricted-syntax）、dingtalkAuth.ts:69（no-restricted-syntax）、AboutDialog.tsx:5（ban-ts-comment），无新增 | PASS |

## 汇总

- **总用例：77 + 2 项全局检查**
- **通过率：100%（77/77 断言通过；tsc、eslint 均符合基线）**
- **路由判定：NoOne（无源码 Bug、无测试脚本 Bug，第 1 轮即全部通过，无需第 2 轮）**

## 备注

1. 任务要求「PerformanceAudit.tsx 含 MANAGEMENT_POSITION_KEYWORDS 或 isManagementPosition」按实现架构判定为满足：排除逻辑位于 performanceCalc.ts 函数层（isManagementPosition / MANAGEMENT_POSITION_KEYWORDS），PerformanceAudit 通过调用 calcPerformance 委托执行，且页面说明文案含「主管/班长/组长」；动态用例 A2-3 已证明排除行为生效。
2. 遗留风险（非阻塞）：
   - 绩效设置持久化以 try/catch 吞掉 localStorage 异常（持久化失败静默），属设计内行为，极端存储受限环境下次打开不回填设置。
   - 导出依赖 XLSX 样式库（downloadStyledExcel），本轮按任务范围做静态断言，未做真实文件生成 E2E（该导出函数层未改动，此前轮次已验证）。

## 产物

- 测试脚本：`docs/qa-perfpage-test1-round1.cjs`
- 运行日志：`logs/qa-perfpage-round1.log`、`logs/qa-perfpage-tsc.log`、`logs/qa-perfpage-eslint.log`
