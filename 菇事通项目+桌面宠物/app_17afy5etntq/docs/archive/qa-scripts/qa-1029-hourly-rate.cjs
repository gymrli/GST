/**
 * QA：总工资核算「单小时金额」分子改口径（2026-10-29）
 *
 * 用户口径：单小时金额 = 鹿茸菇计件工资 ÷ 合计出勤（小时）
 * 旧口径（2026-10-04 起）：鹿茸菇合计工资 ÷ 合计出勤（小时），分子含移库/各项绩效/出勤/计时/自定义。
 *
 * 覆盖：
 *  A. 行级：hourlyRate = pieceWage ÷ (计件出勤×8 + 出勤超时)，且不受计件绩效等其它项影响
 *  B. 合计行：hourlyRateTotal = Σ计件工资 ÷ Σ合计出勤（加权限值），并输出 pieceWageSum
 *  C. 无计件（包月/计时）人员 → 出勤信息栏与单小时金额均为 0
 *  D. 源码/文案落盘断言
 *
 * 运行：node docs/qa-1029-hourly-rate.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1029hr-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) {
  if (cond) ok(id, name); else fail(id, name, detail);
}
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function assertNear(id, name, actual, expected) {
  const a = Number(Number(actual).toFixed(2));
  const e = Number(Number(expected).toFixed(2));
  assert(id, name, a === e, `期望 ${e}，实际 ${a}`);
}

// ============ 0. 环境准备 ============
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};
globalThis.window = globalThis.window || {
  addEventListener() {}, removeEventListener() {}, localStorage: globalThis.localStorage,
};

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(entryFile, `
export { DEFAULT_POSITION_PRICES } from '@/data/stagePiecework';
export { buildTotalWageRows } from '@/pages/TotalWagePage/totalWageCalc';
`, 'utf8');

const bundlePath = path.join(tmpDir, 'bundle.cjs');
esbuild.buildSync({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  alias: { '@': path.join(root, 'src') },
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
});

const mod = require(bundlePath);
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('\n==============================================================');
console.log(' 菇事通 QA：2026-10-29 单小时金额 = 计件工资 ÷ 合计出勤');
console.log('==============================================================\n');

// ============ 1. 数据准备 ============
const PRICES = {
  ...mod.DEFAULT_POSITION_PRICES,
  harvest: [
    // 单价 3.5 元/kg，计件绩效 10 元/天（用于让「鹿茸菇合计」≠「计件工资」）
    { id: 'h-main', name: '鲜菇采收', price: 3.5, unit: 'kg', perfBonus: 10 },
  ],
};

const employees = [
  { id: 'e1', name: '张三', position: '鲜菇采收', department: '鹿茸菇生产部：四阶段', idCard: '110101199001011234' },
  { id: 'e2', name: '李四', position: '鲜菇采收', department: '鹿茸菇生产部：四阶段', idCard: '110101199001011236' },
];

// 张三：10-01 出勤 + 3 小时加班、10-02 出勤（计件出勤 2 天，超时 3h → 合计出勤 19h）
// 李四：仅 10-01 出勤（计件出勤 1 天 → 合计出勤 8h）
const att = [
  { id: 'a1', employeeId: 'e1', date: '2026-10-01', status: 'full', overtimeHours: 3 },
  { id: 'a2', employeeId: 'e1', date: '2026-10-02', status: 'full', overtimeHours: 0 },
  { id: 'a3', employeeId: 'e2', date: '2026-10-01', status: 'full', overtimeHours: 0 },
];

const mkHarvest = (over) => ({
  id: 'r1', stageKey: 'harvest', year: 2026, month: 10, day: 1,
  groupId: 'g1', seq: 1, name: '张三', position: '鲜菇采收', unit: 'kg',
  hasLeave: false, isOnLeave: false,
  baseGroupYield: 0, personalYield: 0, overtimeTotalYield: 0,
  batchPrimaryTotalYield: 100, batchSecondaryTotalYield: 0,
  dailyWage: 0,
  ...over,
});

const GROUPS = [
  { id: 'g1', name: '采收一组', members: ['张三'] },
  { id: 'g2', name: '采收二组', members: ['李四'] },
];

const stageRecords = [
  // 张三 10-01：100kg × 3.5 = 350
  mkHarvest({ id: 'r1', name: '张三', day: 1, groupId: 'g1' }),
  // 李四 10-01：50kg × 3.5 = 175
  mkHarvest({ id: 'r2', name: '李四', day: 1, groupId: 'g2', batchPrimaryTotalYield: 50 }),
];

const baseParams = {
  year: 2026, month: 10,
  employees,
  attendanceRecords: att,
  stageRecords,
  manual: {},
  modes: { 张三: 'piece', 李四: 'piece' },
  genderOverrides: {},
  attendanceOvertimeById: new Map(),
  excludedNames: new Set(),
  teamLeader: { monitor: { coefficient: 1.1, leaders: [] }, groupLeader: { coefficient: 1.1, leaders: [] } },
  deptFilter: '',
  positionPrices: PRICES,
  harvestGroups: GROUPS,
  teamLeaderBonus: {},
  fullAttendanceSettings: {},
};

const built = mod.buildTotalWageRows(baseParams);
const zhang = built.rows.find(r => r.name === '张三');
const li = built.rows.find(r => r.name === '李四');

// ============ A. 行级口径 ============
console.log('=== A. 行级：hourlyRate = 计件工资 ÷ 合计出勤 ===');

assertNear('A1', '张三计件工资 = 100kg × 3.5 = 350', zhang.pieceWage, 350);
assertNear('A2', '张三计件绩效 = 2 天 × 10 = 20', zhang.pieceBonus, 20);
assertNear('A3', '张三鹿茸菇合计 = 350 + 20 = 370（分子不再取此值）', zhang.lingguTotalWage, 370);
assertNear('A4', '张三合计出勤 = 2 天 × 8 + 3h = 19', zhang.totalAttendHours, 19);
assertNear('A5', '张三单小时金额 = 350 ÷ 19 = 18.42', zhang.hourlyRate, 350 / 19);
assert('A6', '不再是旧口径 370 ÷ 19 = 19.47',
  Math.abs(zhang.hourlyRate - 370 / 19) > 0.01,
  `实际 ${zhang.hourlyRate}`);

assertNear('A7', '李四合计出勤 = 1 天 × 8 = 8', li.totalAttendHours, 8);
assertNear('A8', '李四单小时金额 = 175 ÷ 8 = 21.88', li.hourlyRate, 175 / 8);

// ============ B. 合计行 ============
console.log('\n=== B. 合计行：加权限值 ===');

assertNear('B1', 'totals.pieceWageSum = 350 + 175 = 525', built.totals.pieceWageSum, 525);
assertNear('B2', 'totals.totalAttendHoursSum = 19 + 8 = 27', built.totals.totalAttendHoursSum, 27);
assertNear('B3', 'totals.hourlyRateTotal = 525 ÷ 27 = 19.44', built.totals.hourlyRateTotal, 525 / 27);
assert('B4', '合计不再是旧口径「总鹿茸菇合计(555) ÷ 27 = 20.56」',
  Math.abs(built.totals.hourlyRateTotal - 555 / 27) > 0.01,
  `实际 ${built.totals.hourlyRateTotal}`);
assertNear('B5', 'totals.lingguTotalWageSum 仍保留（370 + 175 + 李四计件绩效 10 = 555）',
  built.totals.lingguTotalWageSum, 555);

// ============ C. 无计件人员 ============
console.log('\n=== C. 包月/计时人员 → 出勤信息栏与单小时金额为 0 ===');
const monthly = mod.buildTotalWageRows({ ...baseParams, modes: { 张三: 'monthly', 李四: 'monthly' } });
assertEq('C1', '包月：合计出勤为 0', monthly.rows.find(r => r.name === '张三').totalAttendHours, 0);
assertEq('C2', '包月：单小时金额为 0（分母 0 保护）', monthly.rows.find(r => r.name === '张三').hourlyRate, 0);
assertEq('C3', '包月：合计行单小时金额为 0', monthly.totals.hourlyRateTotal, 0);

// ============ D. 源码/文案 ============
console.log('\n=== D. 源码与文案落盘 ===');
const calcSrc = read('src/pages/TotalWagePage/totalWageCalc.ts');
const pageSrc = read('src/pages/TotalWagePage/TotalWagePage.tsx');

assert('D1', '行级：分子用 pieceWage',
  /hourlyRate = r2\(totalAttendHours > 0 \? pieceWage \/ totalAttendHours : 0\)/.test(calcSrc));
assert('D2', '合计行：分子用 pieceWageSum',
  /const hourlyRateTotal = r2\(totalAttendHoursSum > 0 \? pieceWageSum \/ totalAttendHoursSum : 0\)/.test(calcSrc));
assert('D3', 'totals 暴露 pieceWageSum',
  /pieceWageSum: number;/.test(calcSrc)
  && /lingguTotalWageSum, pieceWageSum, totalAttendHoursSum, hourlyRateTotal/.test(calcSrc));
assert('D4', '页面合计行按显示行重算（pieceWageSum）',
  /const pieceWageSum = Number\(displayRows\.reduce\(\(s, r\) => s \+ r\.pieceWage, 0\)\.toFixed\(2\)\)/.test(pageSrc)
  && /pieceWageSum \/ totalAttendHoursSum/.test(pageSrc));
assert('D5', '页面口径说明已更新为计件工资',
  /单小时金额 = 鹿茸菇计件工资（「计件工资（元）」列）÷ 合计出勤（小时）/.test(pageSrc));
assert('D6', '文件头注释已更新',
  /\*\*单小时金额\*\* = 鹿茸菇计件工资/.test(calcSrc));
assert('D7', '旧口径（鹿茸菇合计工资 ÷ 合计出勤）已无残留',
  !/单小时金额 = 鹿茸菇合计工资 ÷ 合计出勤/.test(calcSrc)
  && !/单小时金额 = 鹿茸菇合计工资 ÷ 合计出勤/.test(pageSrc));

// ============ 汇总 ============
const passed = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
console.log(`\n--------------------------------------------------------------`);
for (const r of failed) {
  console.log(`✗ ${r.id} ${r.name}${r.detail ? `\n    ${r.detail}` : ''}`);
}
console.log(`结果：${passed}/${results.length} 通过`);
console.log('--------------------------------------------------------------\n');

try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
process.exit(failed.length ? 1 : 0);
