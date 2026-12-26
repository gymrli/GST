/**
 * Task5 QA 测试脚本（第 1 轮）— 双孢菇/鹿茸菇功能优化
 *
 * 运行方式：node docs/qa-task5-test1-round1.cjs
 *
 * 测试内容：
 *   A. 动态（esbuild 现打包 src，即刻使用，无陈旧产物）：
 *      A1. performanceCalc.ts — PRD §4.4.6 示例逐区间断言（入职9月12日、P1=60、P2=70、结算9月）
 *      A2. performanceCalc.ts — 边界：跨年(12月入职)、1月31日入职大日号溢出、d=1、
 *          half=0.5 口径、主管/班长/组长排除、入职晚于结算月跳过、满月老员工、
 *          8月20日入职结算9月防重叠钳制、monthRange/getFullMonthDate/calcAttendanceDays
 *      A3. dataVerification.ts — extractLeadingRoomNumber + resolveRoomToWarehouse
 *          数字兜底 4 级优先级（原样→pairs精确→首数字序列数值相等→原样返回）
 *      A4. userScopedStorage.ts — performance_calc_settings 已登记 USER_SCOPED_KEYS
 *      A5. userDataBackup.ts — BUSINESS_STORES 含 performance_calc_settings（BACKUP_ITEMS 真相源派生）
 *   B. 静态源码级断言（字符串断言，锁定关键实现点）：
 *      B1. DataVerification.tsx — 单 table 4 列 / overflow-y-auto / 9 列预览 /
 *          MonthPicker 接线 / 持久化读写 / isPartial 琥珀底 / 金额两位小数
 *      B2. MonthPicker.tsx — 受控组件 value/onChange 'YYYY-MM'、12 宫格、年份 Select
 *      B3. performanceExport.ts — 9 列表头与 PRD §4.4.2 一字不差、freeze ySplit:1、文件名
 *      B4. HarvestPieceworkTable.tsx — 7 列、无小计行/无批次二附加行、连续序号、
 *          人均产能公式、文件名、handleExportMonthly 未动
 *      B5. userDataBackup.ts — BACKUP_ITEMS 条目字段 + DATA_TYPE_LABELS/RESTORE_LABELS
 */
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUTDIR = path.join(__dirname, '.qa-task5-tmp');
if (!fs.existsSync(OUTDIR)) fs.mkdirSync(OUTDIR, { recursive: true });

let passed = 0, failed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push({ name, detail }); console.log(`  FAIL  ${name}\n        -> ${detail}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);

function bundleSrc(entry, outName) {
  esbuild.buildSync({
    entryPoints: [entry],
    outfile: path.join(OUTDIR, outName),
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'es2020',
    alias: { '@': SRC },
    logLevel: 'silent',
  });
  delete require.cache[path.join(OUTDIR, outName)];
  return require(path.join(OUTDIR, outName));
}

// ==================== 工具：构造考勤记录 ====================
/** 为员工在 [startDay, endDay]（同月）内生成 status 考勤；支持跨月用 {y,m,d} 三元组列表 */
function rec(empId, y, m, d, status) {
  return { employeeId: empId, date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, status, overtimeHours: 0 };
}
function recsRange(empId, y, m, d1, d2, status) {
  const out = [];
  for (let d = d1; d <= d2; d++) out.push(rec(empId, y, m, d, status));
  return out;
}

// ==================== A1/A2: performanceCalc ====================
const perf = bundleSrc(path.join(SRC, 'services/performanceCalc.ts'), 'perf.cjs');

section('A1. PRD §4.4.6 示例（入职9月12日、P1=60、P2=70、结算9月）');
{
  // 考勤：9/12~9/30 共 19 天，其中 4 天 rest/leave/absent → 出勤 15 天（无重复日期记录）
  const att = [
    ...recsRange('e1', 2026, 9, 12, 14, 'full'),                    // 9/12~9/14
    rec('e1', 2026, 9, 15, 'rest'), rec('e1', 2026, 9, 16, 'rest'), // 0 天
    ...recsRange('e1', 2026, 9, 17, 19, 'full'),
    rec('e1', 2026, 9, 20, 'leave'),                                // 0 天
    ...recsRange('e1', 2026, 9, 21, 24, 'full'),
    rec('e1', 2026, 9, 25, 'absent'),                               // 0 天
    ...recsRange('e1', 2026, 9, 26, 30, 'full'),                    // 合计 15 个 full
    // 10/1~10/11 全勤 11 天（N1）
    ...recsRange('e1', 2026, 10, 1, 11, 'full'),
    // 10/12~10/31 共 20 天：18 全勤 + 2 半天 = 19 天（N2）
    ...recsRange('e1', 2026, 10, 12, 19, 'full'),
    rec('e1', 2026, 10, 20, 'half'), rec('e1', 2026, 10, 21, 'half'),
    ...recsRange('e1', 2026, 10, 22, 31, 'full'),
    // 11/1~11/11 全勤 11 天（N3）
    ...recsRange('e1', 2026, 11, 1, 11, 'full'),
    // 干扰数据：11/12 之后（区间④外）与 9/11 之前（入职前）
    rec('e1', 2026, 11, 12, 'full'),
    rec('e1', 2026, 9, 11, 'full'),
  ];
  const r = perf.calcPerformance(
    [{ id: 'e1', name: '张三', position: '采菇工', hireDate: '2026-09-12' }],
    att,
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 60, priceSecond: 70 },
    '2026-12-01',
  );
  check('A1-1 纳入 1 人，无跳过/排除', r.rows.length === 1 && r.skippedHiredAfter === 0 && r.excludedManagers === 0,
    `rows=${r.rows.length} skip=${r.skippedHiredAfter} exc=${r.excludedManagers}`);
  const row = r.rows[0];
  check('A1-2 区间①：9/12~9/30 出勤 15 天 → 第一个月绩效 900', row.attendanceDays === 15 && row.firstMonthAmount === 900,
    `days=${row.attendanceDays} amount=${row.firstMonthAmount}`);
  check('A1-3 区间②：10/1~10/11 出勤 11 天 → 补充 660', row.firstMonthSupplement === 11 * 60,
    `supplement=${row.firstMonthSupplement}`);
  check('A1-4 区间③：10/12~10/31 出勤 19 天（含2半天）→ 第二个月绩效 1330', row.secondMonthAmount === 19 * 70,
    `second=${row.secondMonthAmount}`);
  check('A1-5 区间④：11/1~11/11 出勤 11 天 → 补充 770', row.secondMonthSupplement === 11 * 70,
    `secondSup=${row.secondMonthSupplement}`);
  check('A1-6 today=12/1 时 isPartial=false（区间④已过）', row.isPartial === false, `isPartial=${row.isPartial}`);
  check('A1-7 settlementMonth 字段 = YYYY-MM', row.settlementMonth === '2026-09', row.settlementMonth);

  // isPartial：区间④晚于 today
  const r2 = perf.calcPerformance(
    [{ id: 'e1', name: '张三', position: '采菇工', hireDate: '2026-09-12' }],
    att,
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 60, priceSecond: 70 },
    '2026-11-01',
  );
  check('A1-8 today=11/1（区间④未完整）isPartial=true', r2.rows[0].isPartial === true, `isPartial=${r2.rows[0].isPartial}`);
}

section('A2. 边界用例');
{
  // --- A2-1 跨年：12月入职 ---
  const att = [
    ...recsRange('e2', 2025, 12, 15, 31, 'full'),      // 区间① 17 天
    ...recsRange('e2', 2026, 1, 1, 14, 'full'),        // 区间② 14 天
    ...recsRange('e2', 2026, 1, 15, 31, 'full'),       // 区间③ 17 天
    ...recsRange('e2', 2026, 2, 1, 14, 'full'),        // 区间④ 14 天
  ];
  const r = perf.calcPerformance(
    [{ id: 'e2', name: '李四', position: '工人', hireDate: '2025-12-15' }],
    att, { settlementYear: 2025, settlementMonth: 12, priceFirst: 10, priceSecond: 20 }, '2026-12-01');
  const row = r.rows[0];
  check('A2-1 跨年(12月入职)：区间① 17×10=170 / ② 14×10=140 / ③ 17×20=340 / ④ 14×20=280',
    row.firstMonthAmount === 170 && row.firstMonthSupplement === 140
    && row.secondMonthAmount === 340 && row.secondMonthSupplement === 280,
    JSON.stringify({ f: row.firstMonthAmount, fs: row.firstMonthSupplement, s: row.secondMonthAmount, ss: row.secondMonthSupplement }));

  // --- A2-2 1月31日入职（大日号溢出，2026 年 2 月 28 天）---
  check('A2-2a getFullMonthDate(2026-01-31) = 2026-02-28', perf.getFullMonthDate('2026-01-31') === '2026-02-28',
    perf.getFullMonthDate('2026-01-31'));
  check('A2-2b getFullMonthDate(2024-01-31) = 2024-02-29（闰年）', perf.getFullMonthDate('2024-01-31') === '2024-02-29',
    perf.getFullMonthDate('2024-01-31'));
  const att31 = [
    rec('e3', 2026, 1, 31, 'full'),                    // 区间① 仅 1/31
    ...recsRange('e3', 2026, 2, 1, 27, 'full'),        // 区间② 2/1~2/27 共 27 天
    rec('e3', 2026, 2, 28, 'full'),                    // 区间③ 2/28（满月日）
    ...recsRange('e3', 2026, 3, 1, 30, 'full'),        // 区间④ 3/1~3/30 共 30 天
    rec('e3', 2026, 3, 31, 'full'),                    // 区间④外
  ];
  const r31 = perf.calcPerformance(
    [{ id: 'e3', name: '王五', position: '工人', hireDate: '2026-01-31' }],
    att31, { settlementYear: 2026, settlementMonth: 1, priceFirst: 10, priceSecond: 20 }, '2026-12-01');
  const row31 = r31.rows[0];
  check('A2-2c 大日号溢出：① 1×10=10 / ② 27×10=270 / ③ 1×20=20 / ④ 30×20=600',
    row31.attendanceDays === 1 && row31.firstMonthAmount === 10 && row31.firstMonthSupplement === 270
    && row31.secondMonthAmount === 20 && row31.secondMonthSupplement === 600,
    JSON.stringify(row31));

  // --- A2-3 d=1：区间②为空、区间④为空 ---
  const attD1 = [
    ...recsRange('e4', 2026, 9, 1, 30, 'full'),        // 区间① 30 天
    ...recsRange('e4', 2026, 10, 1, 31, 'full'),       // 区间③ 31 天
  ];
  const rD1 = perf.calcPerformance(
    [{ id: 'e4', name: '赵六', position: '工人', hireDate: '2026-09-01' }],
    attD1, { settlementYear: 2026, settlementMonth: 9, priceFirst: 10, priceSecond: 20 }, '2026-12-01');
  const rowD1 = rD1.rows[0];
  check('A2-3 d=1：① 30×10=300 / ② 0 / ③ 31×20=620 / ④ 0',
    rowD1.firstMonthAmount === 300 && rowD1.firstMonthSupplement === 0
    && rowD1.secondMonthAmount === 620 && rowD1.secondMonthSupplement === 0,
    JSON.stringify(rowD1));

  // --- A2-4 half=0.5 口径 ---
  const halfAtt = [
    rec('e5', 2026, 9, 1, 'full'), rec('e5', 2026, 9, 2, 'half'), rec('e5', 2026, 9, 3, 'half'),
    rec('e5', 2026, 9, 4, 'rest'), rec('e5', 2026, 9, 5, 'leave'), rec('e5', 2026, 9, 6, 'absent'),
    rec('e5', 2026, 9, 7, 'half'), rec('e5', 2026, 9, 8, 'half'), rec('e5', 2026, 9, 9, 'half'),
  ];
  check('A2-4a calcAttendanceDays：1 full + 5 half = 3.5（1位小数）',
    perf.calcAttendanceDays(halfAtt, 'e5', '2026-09-01', '2026-09-30') === 3.5,
    perf.calcAttendanceDays(halfAtt, 'e5', '2026-09-01', '2026-09-30'));
  check('A2-4b ATTENDANCE_DAY_WEIGHT 口径 full=1/half=0.5/其余=0',
    perf.ATTENDANCE_DAY_WEIGHT.full === 1 && perf.ATTENDANCE_DAY_WEIGHT.half === 0.5
    && perf.ATTENDANCE_DAY_WEIGHT.rest === 0 && perf.ATTENDANCE_DAY_WEIGHT.leave === 0
    && perf.ATTENDANCE_DAY_WEIGHT.absent === 0, JSON.stringify(perf.ATTENDANCE_DAY_WEIGHT));

  // --- A2-5 主管/班长/组长排除 ---
  const rMgr = perf.calcPerformance(
    [
      { id: 'm1', name: '甲', position: '车间主管', hireDate: '2026-09-01' },
      { id: 'm2', name: '乙', position: '一班班长', hireDate: '2026-09-01' },
      { id: 'm3', name: '丙', position: '采收一组组长', hireDate: '2026-09-01' },
      { id: 'm4', name: '丁', position: '副组长（代）', hireDate: '2026-09-01' },
      { id: 'm5', name: '戊', position: '组员', hireDate: '2026-09-01' },
    ],
    recsRange('m5', 2026, 9, 1, 30, 'full'),
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 10, priceSecond: 20 }, '2026-12-01');
  check('A2-5 主管/班长/组长（含子串）被排除且计数=4，组员保留',
    rMgr.excludedManagers === 4 && rMgr.rows.length === 1 && rMgr.rows[0].employeeId === 'm5',
    `exc=${rMgr.excludedManagers} rows=${rMgr.rows.length}`);
  check('A2-5b isManagementPosition 空值安全', perf.isManagementPosition('') === false && perf.isManagementPosition(undefined) === false, '-');

  // --- A2-6 入职晚于结算月跳过 ---
  const rSkip = perf.calcPerformance(
    [
      { id: 's1', name: '早的', position: '工人', hireDate: '2026-08-01' },
      { id: 's2', name: '晚的', position: '工人', hireDate: '2026-10-01' },
      { id: 's3', name: '无日期', position: '工人', hireDate: '' },
    ],
    [], { settlementYear: 2026, settlementMonth: 9, priceFirst: 10, priceSecond: 20 }, '2026-12-01');
  check('A2-6 入职晚于结算月跳过计数=1，非法入职日期不计数不纳入',
    rSkip.skippedHiredAfter === 1 && rSkip.rows.length === 1 && rSkip.rows[0].employeeId === 's1',
    `skip=${rSkip.skippedHiredAfter} rows=${rSkip.rows.length}`);

  // --- A2-7 满月老员工：仅结算月 × P1，其余列为 0 ---
  const attOld = [
    ...recsRange('o1', 2026, 9, 1, 30, 'full'),        // 结算月 30 天
    ...recsRange('o1', 2026, 10, 1, 31, 'full'),       // 干扰：次月考勤不应计入任何列
  ];
  const rOld = perf.calcPerformance(
    [{ id: 'o1', name: '老张', position: '工人', hireDate: '2024-03-10' }],
    attOld, { settlementYear: 2026, settlementMonth: 9, priceFirst: 60, priceSecond: 70 }, '2026-12-01');
  const rowOld = rOld.rows[0];
  check('A2-7 满月老员工：attendanceDays=30、第一月=1800、补充/第二月列全 0、isPartial=false',
    rowOld.attendanceDays === 30 && rowOld.firstMonthAmount === 1800
    && rowOld.firstMonthSupplement === 0 && rowOld.secondMonthAmount === 0
    && rowOld.secondMonthSupplement === 0 && rowOld.isPartial === false,
    JSON.stringify(rowOld));

  // --- A2-8 8月20日入职结算9月：防重叠钳制 ---
  const attClamp = [
    ...recsRange('c1', 2026, 8, 20, 31, 'full'),       // 8月考勤：结算月区间①起点为 9/1，不应计入
    ...recsRange('c1', 2026, 9, 1, 30, 'full'),        // 9月全勤：区间① [9/1,9/19]=19 天；9/20 起归区间③
    // 注：区间③ = 满月日(9/20) ~ 次月(10月)最后一天，此处不放 10 月考勤 → 区间③ 仅 9/20~9/30
  ];
  const rClamp = perf.calcPerformance(
    [{ id: 'c1', name: '小陈', position: '工人', hireDate: '2026-08-20' }],
    attClamp, { settlementYear: 2026, settlementMonth: 9, priceFirst: 60, priceSecond: 70 }, '2026-12-01');
  const rowC = rClamp.rows[0];
  check('A2-8 防重叠钳制：满月日 9/20 落在结算月内 → ① [9/1,9/19]=19 天 ×60=1140，③ [9/20,9/30]=11 天 ×70=770，不重复计薪',
    rowC.attendanceDays === 19 && rowC.firstMonthAmount === 1140
    && rowC.firstMonthSupplement === 0 && rowC.secondMonthAmount === 770,
    JSON.stringify(rowC));

  // A2-8b 区间③延伸至次月月末：补 10 月全勤 → ③ = 11 + 31 = 42 天 ×70 = 2940
  const rClamp2 = perf.calcPerformance(
    [{ id: 'c1', name: '小陈', position: '工人', hireDate: '2026-08-20' }],
    [...attClamp, ...recsRange('c1', 2026, 10, 1, 31, 'full')],
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 60, priceSecond: 70 }, '2026-12-01');
  check('A2-8b 区间③ = 满月日~次月最后一天：补 10 月全勤后 ③ = 42 天 ×70 = 2940',
    rClamp2.rows[0].secondMonthAmount === 2940 && rClamp2.rows[0].firstMonthAmount === 1140,
    JSON.stringify(rClamp2.rows[0]));

  // --- A2-9 monthRange / 工具函数 ---
  check('A2-9a monthRange(2026,2) end=2026-02-28', perf.monthRange(2026, 2).end === '2026-02-28', perf.monthRange(2026, 2).end);
  check('A2-9b monthRange(2024,2) end=2024-02-29（闰年）', perf.monthRange(2024, 2).end === '2024-02-29', perf.monthRange(2024, 2).end);
  check('A2-9c monthRange(2026,12) end=2026-12-31', perf.monthRange(2026, 12).end === '2026-12-31', perf.monthRange(2026, 12).end);
  check('A2-9d getFullMonthDate(2026-12-15) 跨年到 2027-01-15', perf.getFullMonthDate('2026-12-15') === '2027-01-15', perf.getFullMonthDate('2026-12-15'));
  check('A2-9e getFullMonthDate(2026-08-31) → 2026-09-30（9月无31日）', perf.getFullMonthDate('2026-08-31') === '2026-09-30', perf.getFullMonthDate('2026-08-31'));
  check('A2-9f 非法日期 getFullMonthDate 原样返回', perf.getFullMonthDate('not-a-date') === 'not-a-date', '-');

  // --- A2-10 排序：入职日期升序、姓名次序 ---
  const rSort = perf.calcPerformance(
    [
      { id: 'x2', name: '张三', position: '工人', hireDate: '2026-09-02' },
      { id: 'x1', name: '王五', position: '工人', hireDate: '2026-09-01' },
      { id: 'x0', name: '阿一', position: '工人', hireDate: '2026-09-01' },
    ],
    [], { settlementYear: 2026, settlementMonth: 9, priceFirst: 0, priceSecond: 0 }, '2026-12-01');
  check('A2-10 排序：入职日期升序、同名次序',
    rSort.rows.map((r) => r.employeeId).join(',') === 'x0,x1,x2',
    rSort.rows.map((r) => r.employeeId).join(','));

  // --- A2-11 金额两位小数 ---
  const rMoney = perf.calcPerformance(
    [{ id: 'y1', name: '钱七', position: '工人', hireDate: '2026-09-01' }],
    [rec('y1', 2026, 9, 1, 'half')],
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 60.5, priceSecond: 70 }, '2026-12-01');
  check('A2-11 half×60.5=30.25 保留两位小数', rMoney.rows[0].firstMonthAmount === 30.25, rMoney.rows[0].firstMonthAmount);
}

// ==================== A3: dataVerification ====================
const dv = bundleSrc(path.join(SRC, 'services/dataVerification.ts'), 'dv.cjs');

section('A3. dataVerification — extractLeadingRoomNumber / resolveRoomToWarehouse');
{
  const en = dv.extractLeadingRoomNumber;
  check('A3-0a extract 1号仓=1', en('1号仓') === 1, en('1号仓'));
  check('A3-0b extract 01室=1', en('01室') === 1, en('01室'));
  check('A3-0c extract 12号仓=12', en('12号仓') === 12, en('12号仓'));
  check('A3-0d extract 3-1号仓=3（首个序列）', en('3-1号仓') === 3, en('3-1号仓'));
  check('A3-0e extract 无编号=null', en('无编号') === null, '-');
  check('A3-0f extract 空串/null=null', en('') === null && en(null) === null, '-');

  const cfg = (warehouseNumbers, singleRooms, pairs) => ({ warehouseNumbers, singleRooms, pairs, manualWarehouseNumbers: [], roomNumbers: [] });

  // 优先级 3：数字兜底（未配置 pairs）
  const cfgNum = cfg(['1号仓', '12号仓'], [], []);
  check('A3-1 1#生育室 → 1号仓（数字相同即关联）', dv.resolveRoomToWarehouse('1#生育室', cfgNum) === '1号仓',
    dv.resolveRoomToWarehouse('1#生育室', cfgNum));
  check('A3-2 1号生育室 → 1号仓', dv.resolveRoomToWarehouse('1号生育室', cfgNum) === '1号仓', dv.resolveRoomToWarehouse('1号生育室', cfgNum));
  check('A3-3 01室 → 1号仓（前导零归一）', dv.resolveRoomToWarehouse('01室', cfgNum) === '1号仓', dv.resolveRoomToWarehouse('01室', cfgNum));
  check('A3-4 2#生育室 → 原样返回（12号仓≠2#，按数值不含）', dv.resolveRoomToWarehouse('2#生育室', cfgNum) === '2#生育室',
    dv.resolveRoomToWarehouse('2#生育室', cfgNum));
  check('A3-5 12号生育室 → 12号仓', dv.resolveRoomToWarehouse('12号生育室', cfgNum) === '12号仓', dv.resolveRoomToWarehouse('12号生育室', cfgNum));

  // 优先级 1：原样命中
  const cfgExact = cfg(['A仓'], ['B室'], []);
  check('A3-6 原样命中库房号原样返回', dv.resolveRoomToWarehouse('A仓', cfgExact) === 'A仓', '-');
  check('A3-7 原样命中独立生育室号原样返回', dv.resolveRoomToWarehouse('B室', cfgExact) === 'B室', '-');

  // 优先级 2：pairs 精确优先于数字兜底
  const cfgPairs = cfg(['3号仓'], [], [{ warehouseNumber: '东仓', roomNumber: '3号生育室' }]);
  check('A3-8 pairs 精确映射优先生效（3号生育室→东仓 而非数字兜底 3号仓）',
    dv.resolveRoomToWarehouse('3号生育室', cfgPairs) === '东仓', dv.resolveRoomToWarehouse('3号生育室', cfgPairs));

  // 优先级 3：数字兜底也可命中 pairs 中的库房号（库房号本身含数字）
  const cfgPairsNum = cfg([], [], [{ warehouseNumber: '5号仓', roomNumber: '东五棚' }]);
  check('A3-9 数字兜底可命中 pairs 关联的库房号（5室→5号仓）',
    dv.resolveRoomToWarehouse('5室', cfgPairsNum) === '5号仓', dv.resolveRoomToWarehouse('5室', cfgPairsNum));

  // 优先级 4：无数字/无匹配原样返回
  const cfgEmpty = cfg([], [], []);
  check('A3-10 无任何配置时原样返回', dv.resolveRoomToWarehouse('X厅', cfgEmpty) === 'X厅', '-');
  check('A3-11 空串返回空串', dv.resolveRoomToWarehouse('', cfgEmpty) === '', '-');

  // pairs 兼容回归：配置了 pairs 后行为不变
  const cfgCompat = cfg(['1号仓'], [], [{ warehouseNumber: '1号仓', roomNumber: '东一号棚' }]);
  check('A3-12 既有 pairs 行为不回归（东一号棚→1号仓）',
    dv.resolveRoomToWarehouse('东一号棚', cfgCompat) === '1号仓', dv.resolveRoomToWarehouse('东一号棚', cfgCompat));
}

// ==================== A4/A5: 登记完整性（动态） ====================
section('A4/A5. performance_calc_settings 登记完整性');
try {
  const uss = bundleSrc(path.join(SRC, 'services/userScopedStorage.ts'), 'uss.cjs');
  check('A4 USER_SCOPED_KEYS 含 performance_calc_settings', uss.USER_SCOPED_KEYS.includes('performance_calc_settings'), '-');
  check('A4b getUserScopedKey 登录用户带前缀', uss.getUserScopedKey('performance_calc_settings').indexOf('mogu_u') === 0
    || uss.getUserScopedKey('performance_calc_settings') === 'performance_calc_settings', uss.getUserScopedKey('performance_calc_settings'));
} catch (e) {
  check('A4 userScopedStorage 动态加载', false, e.message);
}
try {
  const udb = bundleSrc(path.join(SRC, 'services/userDataBackup.ts'), 'udb.cjs');
  check('A5 BUSINESS_STORES（BACKUP_ITEMS 派生）含 performance_calc_settings', udb.BUSINESS_STORES.includes('performance_calc_settings'), '-');
} catch (e) {
  // authService 依赖链在 node 下不可加载时，回退到 B5 静态断言（不判 FAIL）
  console.log(`  SKIP  A5 动态加载 userDataBackup 失败（${e.message.split('\n')[0]}），以 B5 静态断言兜底`);
}

// ==================== B: 静态源码级断言 ====================
const rd = (p) => fs.readFileSync(path.join(SRC, p), 'utf8');

section('B1. DataVerification.tsx');
const dvt = rd('pages/PieceworkPage/sections/DataVerification.tsx');
{
  check('B1-1 根容器 flex h-full min-h-0 overflow-hidden', /className="flex h-full min-h-0 bg-background overflow-hidden"/.test(dvt), 'regex 不匹配');
  check('B1-2 主区显式 overflow-y-auto（flex-1 min-h-0 overflow-y-auto）', /flex-1 min-h-0 overflow-y-auto/.test(dvt), 'regex 不匹配');
  // 单 table 4 列
  check('B1-3 VerificationCard 合并为单个 <table>', (dvt.match(/<table className="w-full text-xs border-collapse">/g) || []).length === 1, 'table 数量≠1');
  check('B1-4 表头 4 列（项目|左值|项目|右值）', (dvt.match(/<th className=/g) || []).length === 4, `th 数=${(dvt.match(/<th className=/g) || []).length}`);
  check('B1-5 每字段一行 4 格 td', /<td className=\{`py-1 pr-2 \$\{isAnomaly/.test(dvt) && /text-right py-1 pr-4 tabular-nums/.test(dvt) && /<td className=\{`text-right py-1 tabular-nums/.test(dvt), 'regex 不匹配');
  check('B1-6 异常高亮作用于整行 tr', /className=\{isAnomaly \? 'bg-yellow-200\/50' : ''\}/.test(dvt), 'regex 不匹配');
  // 9 列预览
  check('B1-7 预览表使用 PERFORMANCE_DETAIL_HEADERS 渲染列头', /PERFORMANCE_DETAIL_HEADERS\.map\(\(h\)/.test(dvt), 'regex 不匹配');
  check('B1-8 isPartial 行琥珀底', /r\.isPartial && 'bg-amber-50\/40'/.test(dvt), 'regex 不匹配');
  check('B1-9 金额两位小数 toFixed(2) ×4 处', (dvt.match(/\.toFixed\(2\)/g) || []).length >= 4, (dvt.match(/\.toFixed\(2\)/g) || []).length);
  // MonthPicker 接线
  check('B1-10 MonthPicker 导入并以 value/onChange 受控接线', /import MonthPicker from '@\/components\/MonthPicker'/.test(dvt)
    && /<MonthPicker value=\{perfMonth\} onChange=\{setPerfMonth\}/.test(dvt), 'regex 不匹配');
  // 持久化读写
  check('B1-11 持久化读取经 getUserScopedKey', /localStorage\.getItem\(getUserScopedKey\(PERF_SETTINGS_KEY\)\)/.test(dvt), 'regex 不匹配');
  check('B1-12 持久化写入经 getUserScopedKey（核算时记忆）', /localStorage\.setItem\(getUserScopedKey\(PERF_SETTINGS_KEY\), JSON\.stringify\(settings\)\)/.test(dvt), 'regex 不匹配');
  check('B1-13 toast 汇总（纳入/排除/跳过/未完整一条）', /绩效核算完成：纳入 /.test(dvt) && /excludedManagers > 0 \?/.test(dvt) && /skippedHiredAfter > 0 \?/.test(dvt) && /partialCount > 0 \?/.test(dvt), 'regex 不匹配');
  check('B1-14 页签：核对结果 / 绩效审核预览', /核对结果/.test(dvt) && /绩效审核预览/.test(dvt) && /mainTab === 'performance'/.test(dvt), 'regex 不匹配');
  check('B1-15 右侧固定面板 w-80 border-l', /className="w-80 shrink-0 border-l border-border bg-card flex flex-col overflow-y-auto"/.test(dvt), 'regex 不匹配');
  check('B1-16 单价校验：空/负数/非数字返回 null', /function parsePrice/.test(dvt) && /!isFinite\(n\) \|\| n < 0/.test(dvt), 'regex 不匹配');
}

section('B2. MonthPicker.tsx');
const mp = rd('components/MonthPicker.tsx');
{
  check('B2-1 受控 props：value + onChange', /value: string/.test(mp) && /onChange: \(ym: string\) => void/.test(mp), 'regex 不匹配');
  check('B2-2 handlePick 回传 YYYY-MM（padStart 两位）', /onChange\(`\$\{viewYear\}-\$\{String\(month\)\.padStart\(2, '0'\)\}`\)/.test(mp), 'regex 不匹配');
  check('B2-3 12 月宫格', /grid grid-cols-4 gap-1\.5/.test(mp) && /MONTH_LABELS\.map/.test(mp), 'regex 不匹配');
  check('B2-4 年份 Select 下拉', /<Select value=\{String\(viewYear\)\}/.test(mp) && /onValueChange=\{\(v\) => setViewYear\(Number\(v\)\)\}/.test(mp), 'regex 不匹配');
  check('B2-5 Popover 结构（PopoverTrigger + PopoverContent）', /<Popover open=\{open\} onOpenChange=\{setOpen\}>/.test(mp) && /<PopoverTrigger asChild>/.test(mp), 'regex 不匹配');
  check('B2-6 未选择时显示 placeholder', /\{value \? `\$\{selectedYear\}年\$\{selectedMonth\}月` : placeholder\}/.test(mp), 'regex 不匹配');
}

section('B3. performanceExport.ts');
const pe = rd('utils/performanceExport.ts');
const PRD = fs.readFileSync(path.join(ROOT, 'docs/prd-task5-mogu-opt-0917.md'), 'utf8');
{
  // PRD §4.4.2 九列原文（表格行）：| 序号 | 姓名 | ... | 提取比对 → 与代码常量一字不差
  const prdHeaderLine = PRD.split('\n').find((l) => l.includes('| 序号 | 姓名 | 入职日期 | 结算月份 |'));
  const prdHeaders = prdHeaderLine.split('|').map((s) => s.trim()).filter(Boolean);
  const codeHeaderMatch = pe.match(/export const PERFORMANCE_DETAIL_HEADERS = \[([\s\S]*?)\] as const/);
  const codeHeaders = codeHeaderMatch
    ? codeHeaderMatch[1].split(',').map((s) => (s.match(/'([^']+)'/) || [])[1]).filter(Boolean)
    : [];
  check('B3-1 9 列表头与 PRD §4.4.2 一字不差', JSON.stringify(codeHeaders) === JSON.stringify(prdHeaders),
    `PRD=${JSON.stringify(prdHeaders)}\n        CODE=${JSON.stringify(codeHeaders)}`);
  check('B3-2 freeze ySplit:1（冻结首行）', /freeze: \{ xSplit: 0, ySplit: 1 \}/.test(pe), 'regex 不匹配');
  check('B3-3 文件名 绩效审核明细表_YYYYMM.xlsx', /绩效审核明细表_\$\{ym\}\.xlsx/.test(pe), 'regex 不匹配');
  check('B3-4 headerRowIndices: [0]（首行含表头）', /headerRowIndices: \[0\]/.test(pe), 'regex 不匹配');
  check('B3-5 序号 idx+1 连续', /idx \+ 1/.test(pe), 'regex 不匹配');
  check('B3-6 走 downloadStyledExcel 统一导出', /import \{ downloadStyledExcel \} from '\.\/styledStageExport'/.test(pe), 'regex 不匹配');
}

section('B4. HarvestPieceworkTable.tsx（P0-7 导出改造）');
const hp = rd('pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');
{
  const exportFn = hp.slice(hp.indexOf('const handleExportDetail'), hp.indexOf('const handleExportMonthly'));
  check('B4-1 导出表头 7 列一字不差',
    exportFn.includes("['序号', '组别', '是否提前下班', '姓名', '人均产能(kg)', '当日工资(元)', '所属日期']"), '-');
  check('B4-2 无小组小计行（导出段不含「小计」）', !exportFn.includes('小计'), '导出段含 小计');
  check('B4-3 无批次二「自动识别」附加行（导出段不含「自动识别」）', !exportFn.includes('自动识别'), '导出段含 自动识别');
  check('B4-4 序号全月连续（serial += 1）', /serial \+= 1/.test(exportFn), 'regex 不匹配');
  check('B4-5 人均产能 = 当日组批次一总产量 ÷ 当日组行数',
    /const perCapita = n > 0 \? primaryTotal \/ n : 0;/.test(exportFn) && /batchPrimaryTotalYield \|\| 0/.test(exportFn), 'regex 不匹配');
  check('B4-6 排序：日期升序 → 组别次序 → seq', /a\.day - b\.day \|\|/.test(exportFn) && /a\.seq - b\.seq/.test(exportFn), 'regex 不匹配');
  check('B4-7 文件名 鲜菇采收每日明细_YYYYMM.xlsx', /鲜菇采收每日明细_\$\{year\}\$\{pad\(month\)\}\.xlsx/.test(exportFn), 'regex 不匹配');
  check('B4-8 冻结首行 ySplit:1 + headerRowIndices:[0]', /freeze: \{ xSplit: 0, ySplit: 1 \}/.test(exportFn) && /headerRowIndices: \[0\]/.test(exportFn), 'regex 不匹配');
  check('B4-9 所属日期 YYYY-MM-DD', /`\$\{year\}-\$\{pad\(month\)\}-\$\{pad\(r\.day\)\}`/.test(exportFn), 'regex 不匹配');
  check('B4-10 isOnLeave → 是/否', /r\.isOnLeave \? '是' : '否'/.test(exportFn), 'regex 不匹配');
  check('B4-11 单工作表（一次 downloadStyledExcel，仅明细导出段）', (exportFn.match(/downloadStyledExcel/g) || []).length === 1, 'regex 不匹配');
  check('B4-12 toast 汇总导出天数与行数 + 无记录日（P1-3）', /已导出 \$\{year\}年\$\{month\}月 每日明细/.test(hp) && /无记录日期：/.test(hp), 'regex 不匹配');
  // handleExportMonthly 未动（月度汇总表仍存在且保留原结构）
  const monthlyFn = hp.slice(hp.indexOf('const handleExportMonthly'));
  check('B4-13 handleExportMonthly（月度汇总）未被移除', monthlyFn.includes("data.push(['月度鲜菇采收计件汇总表'])"), 'regex 不匹配');
  check('B4-14 两个导出按钮均在工具栏', /onClick=\{handleExportDetail\}/.test(hp) && /onClick=\{handleExportMonthly\}/.test(hp), 'regex 不匹配');
}

section('B5. userDataBackup.ts 登记字段（静态）');
const udbSrc = rd('services/userDataBackup.ts');
{
  check('B5-1 BACKUP_ITEMS 条目：storage=localstorage + localStorageKey + scope=user + isSettings',
    /\{ dataType: 'performance_calc_settings', storage: 'localstorage', localStorageKey: 'performance_calc_settings', localStorageScope: 'user', isSettings: true \}/.test(udbSrc), 'regex 不匹配');
  check('B5-2 DATA_TYPE_LABELS 含「绩效核算设置」', /DATA_TYPE_LABELS[\s\S]{0,3000}performance_calc_settings: '绩效核算设置'/.test(udbSrc), 'regex 不匹配');
  check('B5-3 RESTORE_LABELS 含「绩效核算设置」', /RESTORE_LABELS[\s\S]{0,3000}performance_calc_settings: '绩效核算设置'/.test(udbSrc), 'regex 不匹配');
}

// ==================== 汇总 ====================
console.log(`\n======== Round1 结果：通过 ${passed} / 失败 ${failed} ========`);
if (failures.length > 0) {
  console.log('\n失败清单：');
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f.name}\n     -> ${String(f.detail).slice(0, 400)}`));
}
process.exit(failed > 0 ? 1 : 0);
