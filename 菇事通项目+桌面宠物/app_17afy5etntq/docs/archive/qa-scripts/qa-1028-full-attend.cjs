/**
 * QA：包月计时核算 —— 满勤核算功能键（2026-10-28）
 *
 * 用户定案口径：
 *   满勤差 = 计时出勤天数 − 满勤天数（负数 = 缺口，正数 = 超出）
 *   ① 缺口 → 用加班小时抵扣：抵扣 = min(加班小时, 缺口×8)，按 0.5 天（4 小时）向下取整，
 *      不足半天的小时保留（例：加班 15h、缺 2 天需 16h → 只抵 1.5 天 = 12h，剩 3h）
 *   ② 超出 → 超出天数 × 8 追加进计时小时
 *   ③ 计时（小时）= (加班 − 抵扣) + max(0, 满勤差) × 8
 *   ④ 出勤工资封顶在满勤天数（避免超额出勤与计时小时重复给钱）
 *   ⑤ 混合人员用「已扣除计件日」的计时出勤判定满勤差
 *   ⑥ 功能键默认核算上月（次月 1 日核算上月）
 *
 * 运行：node docs/qa-1028-full-attend.cjs
 */

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const bundlePath = path.join(root, `.qa-tmp-1028-${process.pid}.cjs`);
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) { if (cond) ok(id, name); else fail(id, name, detail); }
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function assertNear(id, name, actual, expected, eps = 0.01) {
  assert(id, name, Math.abs(Number(actual) - expected) <= eps,
    `期望 ${expected}，实际 ${actual}`);
}

const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};

const esbuild = require('esbuild');
const entryFile = path.join(root, '.qa-entry-1028.ts');
fs.writeFileSync(entryFile, `
export {
  computeTimedCalc,
  loadTimedSettings,
  daysInMonth,
  prevMonthOf,
  HOURS_PER_DAY,
  DEFAULT_TIMED_SETTINGS,
  DEFAULT_BASE_SALARY,
} from '@/pages/TotalWagePage/timedCalc';
export { buildTimedCalcSheet } from '@/pages/TotalWagePage/wageDetailExport';
`, 'utf8');

esbuild.buildSync({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  alias: { '@': path.join(root, 'src') },
  loader: { '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'empty', '.css': 'empty' },
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
});

const mod = require(bundlePath);
fs.unlinkSync(entryFile);

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// ============ A. 常量 / 月份工具 ============
console.log('\n=== A. 常量与月份工具 ===');
assertEq('A1', `每日标准工时固定 ${mod.HOURS_PER_DAY} 小时`, mod.HOURS_PER_DAY, 8);
assertEq('A2', '满勤核算默认关闭（旧数据不受影响）', mod.DEFAULT_TIMED_SETTINGS.fullAttendMode, false);
assertEq('A3', '默认核算上月：2026-10 → 2026-09', mod.prevMonthOf(2026, 10), { year: 2026, month: 9 });
assertEq('A4', '跨年：2026-01 → 2025-12', mod.prevMonthOf(2026, 1), { year: 2025, month: 12 });
memStore.clear();
assertEq('A5', 'loadTimedSettings 未存过 → fullAttendMode 恒 false',
  mod.loadTimedSettings().fullAttendMode, false);

// ============ B. 包月：超出满勤 ============
console.log('\n=== B. 包月：出勤 27 天 > 满勤 26 天 ===');

const D = (d, m = 10) => `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** 构造某人若干天的全勤考勤；over = { 日号: 加班小时 } */
const mkAtt = (empId, days, over = {}) => days.map((d) => ({
  id: `${empId}-${d}`,
  employeeId: empId,
  date: D(d),
  status: 'full',
  overtimeHours: over[d] || 0,
}));
const range = (n, start = 1) => Array.from({ length: n }, (_, i) => start + i);

const emp = (id, name, gender = '男') => ({
  id, name, gender, department: '鹿茸菇生产部：四阶段', position: '计时工',
});
const settingsOn = { hourlyRate: 50, fullAttendDays: 26, baseSalaries: {}, fullAttendMode: true };
const settingsOff = { hourlyRate: 50, fullAttendDays: 26, baseSalaries: {}, fullAttendMode: false };

const calc = (row, atts, settings = settingsOn, configs = {}, employees = []) => mod.computeTimedCalc({
  year: 2026,
  month: 10,
  rows: [row],
  employees: employees.length > 0 ? employees : [emp('e1', row.name)],
  attendanceRecords: atts,
  settings,
  configs,
})[0];

const b = calc({ name: '张三', mode: 'monthly', employeeId: 'e1' },
  mkAtt('e1', range(27), { 1: 6 }), settingsOn, {}, [emp('e1', '张三')]);
assertEq('B1', '计时出勤 = 27 天', b.attendDays, 27);
assertEq('B2', '满勤差 = +1 天', b.fullAttendGap, 1);
assertEq('B3', '超出满勤 1 天，无缺口 → 抵扣 0 小时', b.offsetHours, 0);
assertEq('B4', '满勤折算 = 1 天 × 8 = 8 小时', b.fullAttendHours, 8);
assertEq('B5', '计时小时 = 加班 6 + 8 = 14 小时', b.totalHours, 14);
assertEq('B6', '剩余加班小时 = 15 − 抵扣 = 6', b.remainOvertimeHours, 6);
assertEq('B7', '出勤工资封顶：按 26 天计薪（不是 27 天）', b.payDays, 26);
assertNear('B8', '出勤工资 = 2800 ÷ 26 × 26 = 2800', b.attendPay, 2800);
assertNear('B9', '计时工资 = 14 × 50 = 700', b.timedPay, 700);

// ============ C. 用户原例：加班 15h、缺 2 天（需 16h）→ 只抵 12h，剩 3h ============
console.log('\n=== C. 加班不足以补齐：只抵整天，剩余保留 ===');
const c = calc({ name: '李四', mode: 'monthly', employeeId: 'e2' },
  mkAtt('e2', range(24), { 1: 15 }), settingsOn, {}, [emp('e2', '李四')]);
assertEq('C1', '计时出勤 = 24 天', c.attendDays, 24);
assertEq('C2', '满勤差 = −2 天（缺口 2 天 = 16 小时）', c.fullAttendGap, -2);
assertEq('C3', '加班 15h 不足以抵 16h → 按半天粒度只抵 1.5 天 = 12 小时', c.offsetHours, 12);
assertEq('C4', '剩余加班小时 = 15 − 12 = 3 小时（保留）', c.remainOvertimeHours, 3);
assertEq('C5', '缺口无满勤折算', c.fullAttendHours, 0);
assertEq('C6', '计时小时 = 剩余 3 小时', c.totalHours, 3);
assertNear('C7', '计时工资 = 3 × 50 = 150', c.timedPay, 150);
assertEq('C8', '缺口不满勤 → 出勤天数不封顶（按实际 24 天）', c.payDays, 24);
assertNear('C9', '出勤工资 = 2800 ÷ 26 × 24', c.attendPay, 2800 / 26 * 24);

const c2 = calc({ name: '李四2', mode: 'monthly', employeeId: 'e5' },
  mkAtt('e5', range(24), { 1: 20 }), settingsOn, {}, [emp('e5', '李四2')]);
assertEq('C10', '加班 20h ≥ 缺口 16h → 全额抵扣 16h', c2.offsetHours, 16);
assertEq('C11', '剩余加班小时 = 20 − 16 = 4', c2.remainOvertimeHours, 4);
assertEq('C12', '计时小时 = 4', c2.totalHours, 4);

// ============ D. 混合人员：用扣除计件日后的计时出勤判定 ============
console.log('\n=== D. 混合人员：计时出勤（已扣计件日）判定满勤差 ===');
const mixedCfg = { '2026-10': { 王五: { scope: 'whole', dates: [], excludeDates: [26, 27] } } };
const d = calc({ name: '王五', mode: 'mixed', employeeId: 'e3' },
  mkAtt('e3', range(27), { 1: 6 }), settingsOn, mixedCfg, [emp('e3', '王五')]);
assertEq('D1', '总出勤 27 天，计件 2 天 → 计时出勤 25 天', d.attendDays, 25);
assertEq('D2', '计件出勤 = 2 天', d.pieceAttendDays, 2);
assertEq('D3', '满勤差 = 25 − 26 = −1 天（用计时出勤判定，不是总出勤 27）', d.fullAttendGap, -1);
assertEq('D4', '缺口 1 天 = 8h，加班 6h → 按半天粒度抵 4h', d.offsetHours, 4);
assertEq('D5', '剩余加班 = 6 − 4 = 2 小时', d.remainOvertimeHours, 2);
assertEq('D6', '计时小时 = 2（不因总出勤 27 天而补 8h）', d.totalHours, 2);
assertNear('D7', '出勤工资 = 2800 ÷ 26 × 25', d.attendPay, 2800 / 26 * 25);

const mixedCfg2 = { '2026-10': { 赵六: { scope: 'whole', dates: [], excludeDates: [29, 30] } } };
const d2 = calc({ name: '赵六', mode: 'mixed', employeeId: 'e4' },
  mkAtt('e4', range(30), { 1: 6 }), settingsOn, mixedCfg2, [emp('e4', '赵六')]);
assertEq('D8', '总出勤 30 天，计件 2 天 → 计时出勤 28 天', d2.attendDays, 28);
assertEq('D9', '满勤差 = +2 天', d2.fullAttendGap, 2);
assertEq('D10', '满勤折算 = 2 × 8 = 16 小时', d2.fullAttendHours, 16);
assertEq('D11', '计时小时 = 6 + 16 = 22', d2.totalHours, 22);

const d3 = calc({ name: '孙九', mode: 'mixed', employeeId: 'e6' },
  mkAtt('e6', range(20), { 1: 0 }), settingsOn,
  { '2026-10': { 孙九: { scope: 'whole', dates: [], excludeDates: [19, 20] } } }, [emp('e6', '孙九')]);
assertEq('D12', '计时 18 天 vs 满勤 26 → 缺 8 天', d3.fullAttendGap, -8);
assertEq('D13', '无加班 → 抵扣 0（不会倒扣成负数）', d3.offsetHours, 0);
assertEq('D14', '计时小时 = 0', d3.totalHours, 0);

// ============ E. 不足半天不抵扣 ============
console.log('\n=== E. 不足半天（4 小时）不抵扣 ===');
const e1 = calc({ name: '周七', mode: 'monthly', employeeId: 'e7' },
  mkAtt('e7', range(18), { 1: 2 }), settingsOn, {}, [emp('e7', '周七')]);
assertEq('E1', '缺 8 天，加班仅 2h → 不足半天，抵扣 0', e1.offsetHours, 0);
assertEq('E2', '加班 2h 全保留', e1.totalHours, 2);

const e2 = calc({ name: '周八', mode: 'monthly', employeeId: 'e8' },
  mkAtt('e8', range(18), { 1: 5 }), settingsOn, {}, [emp('e8', '周八')]);
assertEq('E3', '缺 8 天，加班 5h → 只抵 4h（1 天），剩 1h', [e2.offsetHours, e2.totalHours], [4, 1]);

// ============ F. 半天出勤 ============
console.log('\n=== F. 半天出勤折算 ===');
const halfAtt = [...mkAtt('e9', range(26)), {
  id: 'e9-27', employeeId: 'e9', date: D(27), status: 'half', overtimeHours: 0,
}];
const f = calc({ name: '吴九', mode: 'monthly', employeeId: 'e9' }, halfAtt, settingsOn, {}, [emp('e9', '吴九')]);
assertEq('F1', '出勤 26 + 半天 = 26.5 天', f.attendDays, 26.5);
assertEq('F2', '满勤差 = +0.5 天', f.fullAttendGap, 0.5);
assertEq('F3', '满勤折算 = 0.5 × 8 = 4 小时', f.fullAttendHours, 4);
assertEq('F4', '计时小时 = 4', f.totalHours, 4);
assertEq('F5', '出勤工资封顶 26 天', f.payDays, 26);

// ============ G. 开关关闭 → 完全回落到旧口径 ============
console.log('\n=== G. 关闭满勤核算（旧口径回归）===');
const g = calc({ name: '张三', mode: 'monthly', employeeId: 'e1' },
  mkAtt('e1', range(27), { 1: 6 }), settingsOff, {}, [emp('e1', '张三')]);
assertEq('G1', '满勤差恒 0', g.fullAttendGap, 0);
assertEq('G2', '抵扣 0', g.offsetHours, 0);
assertEq('G3', '满勤折算 0', g.fullAttendHours, 0);
assertEq('G4', '计时小时 = 纯加班 6 小时（不含超出满勤折算）', g.totalHours, 6);
assertEq('G5', '出勤不封顶：27 天全计薪', g.payDays, 27);
assertNear('G6', '出勤工资 = 2800 ÷ 26 × 27', g.attendPay, 2800 / 26 * 27);
assertNear('G7', '计时工资 = 6 × 50 = 300', g.timedPay, 300);

// ============ H. 脱岗 / 满勤天数未设 ============
console.log('\n=== H. 边界 ===');
const h = calc({ name: '郑十', mode: 'monthly', employeeId: 'e10' },
  mkAtt('e10', range(27), { 1: 6 }), settingsOn, {},
  [{ id: 'e10', name: '郑十', gender: '女', department: '鹿茸菇生产部：四阶段', absenceDate: '2026-10-05', remarks: '脱岗' }]);
assertEq('H1', '脱岗 → 出勤 0 / 计时小时 0 / 满勤差 0',
  [h.attendDays, h.totalHours, h.fullAttendGap, h.offsetHours], [0, 0, 0, 0]);

const h2 = mod.computeTimedCalc({
  year: 2026, month: 10,
  rows: [{ name: '张三', mode: 'monthly', employeeId: 'e1' }],
  employees: [emp('e1', '张三')],
  attendanceRecords: mkAtt('e1', range(27), { 1: 6 }),
  settings: { hourlyRate: 50, fullAttendDays: 0, baseSalaries: {}, fullAttendMode: true },
  configs: {},
})[0];
assertEq('H2', '满勤天数 = 0 → 满勤核算不生效（避免除零）',
  [h2.fullAttendGap, h2.totalHours, h2.attendPay], [0, 6, 0]);

// ============ I. 导出表：满勤差 / 抵扣加班 / 满勤折算 ============
console.log('\n=== I. 导出表列（2026-10-28 新增三列）===');
const sheet = mod.buildTimedCalcSheet({ year: 2026, month: 10, results: [b, c, d] });
assertEq('I1', '表头 = 17 固定列 + 31 日列', sheet.data[0].length, 17 + 31);
assertEq('I2', '满勤核算三列位置正确', sheet.data[0].slice(7, 12),
  ['计时出勤（天）', '满勤差（天）', '抵扣加班（小时）', '满勤折算（小时）', '计时（小时）']);
assertEq('I3', '包月 27 天行：满勤差 +1 / 抵扣 0 / 折算 8 / 计时 14',
  sheet.data[1].slice(7, 12), [27, 1, '', 8, 14]);
assertEq('I4', '缺口行：满勤差 −2 / 抵扣 12 / 折算空 / 计时 3',
  sheet.data[2].slice(7, 12), [24, -2, 12, '', 3]);
assertEq('I5', '混合行：满勤差 −1 / 抵扣 4 / 计时 2', sheet.data[3].slice(7, 12), [25, -1, 4, '', 2]);
assertEq('I6', '合计行满勤差 = 1 + (−2) + (−1) = −2', sheet.data[4][8], -2);
assertEq('I7', '合计行抵扣加班 = 0 + 12 + 4 = 16', sheet.data[4][9], 16);
assertEq('I8', '合计行计时小时 = 14 + 3 + 2 = 19', sheet.data[4][11], 19);

// ============ J. 源码接线（UI / 总工资核算） ============
console.log('\n=== J. 源码接线 ===');
const pageSrc = read('src/pages/TotalWagePage/MonthlyTimedCalcPage.tsx');
const calcSrc = read('src/pages/TotalWagePage/timedCalc.ts');
const totalSrc = read('src/pages/TotalWagePage/totalWageCalc.ts');
const exportSrc = read('src/pages/TotalWagePage/wageDetailExport.ts');

assert('J1', '工具栏存在「满勤核算」功能键',
  /name="timed-full-attend-mode"/.test(pageSrc) && /满勤核算/.test(pageSrc), '功能键未接线');
assert('J2', '启用时自动切到上月（prevMonthOf + onMonthChange）',
  /prevMonthOf\(year, month\)/.test(pageSrc) && /onMonthChange\(prev\.year, prev\.month\)/.test(pageSrc),
  '默认上月未接线');
assert('J3', '开关持久化到设置（fullAttendMode）',
  /fullAttendMode: on/.test(pageSrc), '未持久化');
assert('J4', '源码含抵扣公式（按半天向下取整）',
  /Math\.floor\(usableHours \/ halfDayHours\) \* halfDayHours/.test(calcSrc), '抵扣公式缺失');
assert('J5', '抵扣以 HOURS_PER_DAY / 2 为粒度',
  /const halfDayHours = HOURS_PER_DAY \/ 2;/.test(calcSrc), '粒度未用常量');
assert('J6', '计时小时 = 剩余加班 + 满勤折算',
  /const totalHours = r1\(remainOvertimeHours \+ fullAttendHours\)/.test(calcSrc), 'totalHours 未合并');
assert('J7', '出勤工资封顶在满勤天数',
  /Math\.min\(attendDays, fullAttendDays\)/.test(calcSrc), '未封顶');
assert('J8', '总工资核算读 totalHours',
  /timed\.totalHours \?\? timed\.overtimeHours/.test(totalSrc), '总工资未读新口径');
assert('J9', '导出表含「抵扣加班（小时）」列',
  /'满勤差（天）', '抵扣加班（小时）', '满勤折算（小时）'/.test(exportSrc), '导出未加列');
assert('J10', '页面展示「缺 N 天 / 超 N 天」与「加班−抵扣+折算」明细',
  /缺 \$\{Math\.abs\(r\.fullAttendGap\)\} 天/.test(pageSrc)
  && /r\.offsetHours > 0 \? `−\$\{r\.offsetHours\}`/.test(pageSrc), '展示未接线');
assert('J11', '口径说明写明抵扣与封顶',
  /缺口用<b className="text-foreground">加班小时抵扣<\/b>/.test(pageSrc), '说明未更新');

// ============ 汇总 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log(`\n===== 结果：${passed} 通过 / ${failed.length} 失败 =====`);
if (failed.length > 0) {
  console.log('失败项：');
  for (const f2 of failed) console.log(`  ✗ ${f2.id}  ${f2.name} —— ${f2.detail || ''}`);
}

try { fs.unlinkSync(bundlePath); } catch { /* ignore */ }
process.exit(failed.length === 0 ? 0 : 1);
