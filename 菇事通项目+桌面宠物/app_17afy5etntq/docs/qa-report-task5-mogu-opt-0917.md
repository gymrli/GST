# QA 测试报告：菇事通生产办公系统 · task5（双孢菇/鹿茸菇功能优化）

| 项目 | 内容 |
| --- | --- |
| 测试对象 | task5 迭代全部改动（新增 3 个文件 + 修改 5 个文件，见工程师改动清单） |
| 需求/设计依据 | docs/prd-task5-mogu-opt-0917.md（§4.4 绩效核算、§4.2 仓房关联、§4.5 导出改造、§5 默认假设、§6 验收摘要）、docs/arch-task5-mogu-opt-0917.md |
| 测试脚本 | docs/qa-task5-test1-round1.cjs（esbuild 现打包 src + 静态源码断言，运行日志 logs/qa-task5-round1-fix2.log） |
| 测试轮次 | 2 轮额度；实际第 1 轮内自修复测试脚本后全部通过，未消耗第 2 轮 |
| 结论 | **全部通过（IS_PASS: YES）** · 路由判定：NoOne（未发现源码 Bug） |

---

## 1. 测试结果摘要

- **动态 + 静态断言用例：95 通过 / 0 失败（100%）**
- `npx tsc -p tsconfig.app.json --noEmit`：**通过（exit 0，无错误）**
- `npx eslint src`：**3 errors = 基线**（app.tsx:132、dingtalkAuth.ts:69、AboutDialog.tsx:5），无新增错误
- 覆盖方式说明：纯函数逻辑用 esbuild 从 src 实时打包为 CJS 后在 Node 下执行（与 docs/qa-task4-*.cjs 同套路）；UI/导出层以源码级结构断言锁定关键实现点（单表 4 列、overflow-y-auto、9 列表头与 PRD 逐字比对、冻结首行等）。

---

## 2. 用例清单（按模块）

### A1. performanceCalc — PRD §4.4.6 示例自检（8 例，全过）
入职 2026-09-12、P1=60、P2=70、结算月 2026-09（today 注入 2026-12-01）：

| 区间 | 断言 | 结果 |
| --- | --- | --- |
| ① 9/12~9/30 | 出勤 15 天（19 天中 4 天 rest/leave/absent）× 60 = **900**；attendanceDays=15 | ✅ |
| ② 10/1~10/11 | 出勤 11 天 × 60 = **660** | ✅ |
| ③ 10/12~10/31 | 18 全勤 + 2 半天 = 19 天 × 70 = **1330** | ✅ |
| ④ 11/1~11/11 | 出勤 11 天 × 70 = **770** | ✅ |
| isPartial | today=12/1 → false；today=11/1（区间④未完整）→ true | ✅ |
| 干扰项 | 入职前（9/11）与区间④外（11/12）考勤不计入 | ✅ |

### A2. performanceCalc — 边界用例（20 例，全过）
| # | 场景 | 断言结果 |
| --- | --- | --- |
| A2-1 | 跨年：12/15 入职、结算 12 月 | ①17×10=170 / ②14×10=140 / ③17×20=340 / ④14×20=280 ✅ |
| A2-2 | 大日号溢出：1/31 入职 | 满月日 2026→2/28、闰年 2024→2/29；区间①仅 1/31、②2/1~2/27、③仅 2/28、④3/1~3/30，金额全对 ✅ |
| A2-3 | d=1 入职（9/1） | 区间②=0、区间④=0，①30×10=300、③31×20=620 ✅ |
| A2-4 | half 口径 | 1 full + 5 half = 3.5（1 位小数）；ATTENDANCE_DAY_WEIGHT=full1/half0.5/其余0 ✅ |
| A2-5 | 主管/班长/组长排除 | 车间主管/一班班长/采收一组组长/副组长（代）均排除（计数 4，子串匹配），组员保留；空 position 安全 ✅ |
| A2-6 | 入职晚于结算月 | 跳过计数=1；hireDate 为空串的员工不纳入也不计数 ✅ |
| A2-7 | 满月老员工 | 仅结算月出勤×P1（30×60=1800），三个补充/第二月列=0，isPartial=false；次月考勤不影响 ✅ |
| A2-8 | 防重叠钳制：8/20 入职结算 9 月 | 满月日 9/20 落在结算月内 → ①[9/1,9/19]=19×60=1140、③[9/20,9/30]=11×70=770，不重复计薪；8 月考勤不计入 ✅ |
| A2-8b | 区间③延伸至次月月末 | 补 10 月全勤后 ③=(11+31)×70=2940 ✅ |
| A2-9 | 工具函数 | monthRange 平年/闰年/12 月、getFullMonthDate 跨年（12/15→1/15）、8/31→9/30、非法日期原样返回 ✅ |
| A2-10 | 排序 | 入职日期升序、同日按姓名 zh-CN 次序 ✅ |
| A2-11 | 金额精度 | half×60.5=30.25 两位小数 ✅ |

### A3. dataVerification — 仓房数字关联（16 例，全过）
- extractLeadingRoomNumber：`1号仓`=1、`01室`=1、`12号仓`=12、`3-1号仓`=3（首个序列口径）、无数字/空串=null ✅
- resolveRoomToWarehouse 四级优先级：
  1. 原样命中（库房号/独立生育室号原样返回）✅
  2. pairs 精确映射优先于数字兜底（`3号生育室`→东仓 而非 3号仓）✅；既有 pairs 行为不回归 ✅
  3. 数字兜底：`1#生育室`→1号仓、`1号生育室`→1号仓、`01室`→1号仓（前导零归一）、`12号生育室`→12号仓；`12号仓` ≠ `2#生育室`（按数值不匹配原样返回）；可命中 pairs 中的库房号（`5室`→5号仓）✅
  4. 均未命中原样返回；空串→空串 ✅

### A4/A5 + B5. performance_calc_settings 登记完整性（6 例，全过）
- `USER_SCOPED_KEYS` 含 `performance_calc_settings`（迁移白名单）✅
- `BUSINESS_STORES`（BACKUP_ITEMS 派生真相源）含 `performance_calc_settings` ✅
- BACKUP_ITEMS 条目字段完整：`storage:'localstorage'` + `localStorageKey` + `localStorageScope:'user'` + `isSettings:true` ✅
- DATA_TYPE_LABELS / RESTORE_LABELS 均含「绩效核算设置」✅

### B1. DataVerification.tsx 静态结构（16 例，全过）
- 根容器 `flex h-full min-h-0 … overflow-hidden`、主区 `flex-1 min-h-0 overflow-y-auto`（页面级滚动不依赖父链）✅
- VerificationCard 合并为**单个 `<table>`**（全局仅 1 处）、表头 4 列（项目|左值|项目|右值）、每字段一行 4 格 td、异常高亮 `bg-yellow-200/50` 作用于整行 tr ✅
- 预览表使用 `PERFORMANCE_DETAIL_HEADERS.map` 渲染 9 列列头；金额 4 处 `.toFixed(2)`；isPartial 行琥珀底 `bg-amber-50/40` ✅
- MonthPicker 以 `value={perfMonth} onChange={setPerfMonth}` 受控接线 ✅
- 持久化：读 `localStorage.getItem(getUserScopedKey(PERF_SETTINGS_KEY))`、核算成功后 `setItem` 记忆 ✅
- toast 汇总一条（纳入/排除/跳过/未完整）；页签「核对结果/绩效审核预览」；右侧 `w-80 border-l` 固定面板；parsePrice 校验空/负/非数字 ✅

### B2. MonthPicker.tsx（6 例，全过）
受控 props（value/onChange 'YYYY-MM'）、handlePick 回传 padStart 两位月份、12 宫格 grid-cols-4、年份 Select 下拉、Popover 结构、未选择显示 placeholder ✅

### B3. performanceExport.ts（6 例，全过）
- **9 列表头与 PRD §4.4.2 表格行逐字提取比对，一字不差**（脚本直接解析 PRD 原文行与代码常量做 JSON 相等断言）✅
- freeze `{xSplit:0, ySplit:1}` 冻结首行、`headerRowIndices:[0]`、文件名 `绩效审核明细表_${ym}.xlsx`、序号 idx+1 连续、走 `downloadStyledExcel` 统一导出 ✅

### B4. HarvestPieceworkTable.tsx（14 例，全过）
- 导出段 7 列表头一字不差：`序号/组别/是否提前下班/姓名/人均产能(kg)/当日工资(元)/所属日期` ✅
- 导出段**无「小计」行、无批次二「自动识别」附加行** ✅
- 序号全月连续（serial += 1）；排序=日期升序→组别次序→seq ✅
- 人均产能 = `batchPrimaryTotalYield ÷ 当日该组行数`（批次一口径）✅
- 文件名 `鲜菇采收每日明细_${year}${pad(month)}.xlsx`、冻结首行、所属日期 `YYYY-MM-DD`、isOnLeave→是/否、单工作表（1 次 downloadStyledExcel）✅
- P1-3：toast 汇总导出天数与行数 + 无记录日期列表 ✅
- `handleExportMonthly`（月度汇总）未被移除、结构保留；两个导出按钮均在工具栏 ✅

---

## 3. 发现的问题与路由判定

| # | 现象 | 判定 | 处理 |
| --- | --- | --- | --- |
| 1 | 初跑 5 例失败：A1 区间①/③数值偏大（测试夹具在同一天重复造 full+rest/half 两条记录，calcAttendanceDays 正确地对全部记录求和） | **测试脚本 Bug**（非源码问题） | 第 1 轮内自修复夹具（无重复日期），修复后通过 |
| 2 | A2-8 失败（区间③取值 2940 vs 期望 770） | **测试脚本 Bug**：误将 10 月考勤当干扰项，而 PRD §4.4.4 区间③=满月日~次月最后一天，10 月考勤本就属于区间③；实现正确 | 拆分为 A2-8（不含 10 月）+ A2-8b（含 10 月全勤=2940），均通过 |
| 3 | A2-10 失败（丙排在甲前） | **测试脚本 Bug**：zh-CN 排序按拼音 丙(bǐng)<甲(jiǎ)，实现正确；换用拼音无歧义姓名后通过 | 已修复 |
| 4 | A3-9 失败（5室→原样返回） | **测试脚本 Bug**：夹具库房号「西仓」无数字，按 arch §3.2 数字兜底口径本就无从命中；改用「5号仓」夹具后通过 | 已修复 |

**源码 Bug：0 个 → 无需反馈工程师（Send To: NoOne）。**
第 1 轮内完成测试脚本自修复并复跑通过（95/95），未消耗第 2 轮回归额度。

---

## 4. 遗留风险与说明（不阻塞验收）

1. **动效/视觉类验证未覆盖**：Popover 展开、滚动条手感、缩放窗口不丢滚动（PRD S3 验收点）属运行时视觉行为，静态断言仅锁定结构（overflow-y-auto / min-h-0 链路），建议人工点验一次。
2. **首数字序列口径**（arch §8-5）：`3-1号仓` 按 `3` 匹配为既定默认假设；若现场存在「3-1 组合房号需整体匹配」的场景需业务确认后再调整。
3. **离职人员**按 PRD §4.4.4-6 默认假设不排除，仅按实际出勤计；`resignationDate` 晚于区间④的场景未做特殊断言（行为=按已有考勤数据计算，与默认假设一致）。
4. **Excel 实际文件校验**：导出列头/冻结/文件名以源码断言锁定（downloadStyledExcel 为既有已验证通道），未在 CI 内生成并解析真实 xlsx 文件。
5. 环境注意：本机 shell 直出输出不稳定，全部命令输出已重定向 logs/qa-task5-*.log 后读取（tsc/eslint/测试日志均在）。

---

## 5. 测试产物

| 文件 | 说明 |
| --- | --- |
| docs/qa-task5-test1-round1.cjs | 测试脚本（动态 bundle + 静态断言，95 用例） |
| logs/qa-task5-round1-fix2.log | 最终运行日志（95 通过 / 0 失败） |
| logs/qa-task5-round1.log / round1-fix.log | 初跑与中间修复过程日志（留档） |
| logs/qa-task5-tsc.log | tsc --noEmit 结果（exit 0） |
| logs/qa-task5-eslint.log | eslint 结果（3 errors = 基线） |
