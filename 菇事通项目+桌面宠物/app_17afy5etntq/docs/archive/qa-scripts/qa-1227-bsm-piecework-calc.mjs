import {
  toYmd, resolvePhaseBoundaries, resolveMonthlyFactor, resolveFullAttendBonus,
  resolveTotalTons, calcWorkerWageRow, calcAttendDays, summarizeHarvest,
  calcWarehouseDiff, sumWageTotals, monthDays, buildWageRows,
} from '../../../src/services/bsmPieceworkCalc.ts';

let pass = 0, fail = 0;
const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  FAIL ' + name + ' ' + extra); }
}

const PARAMS = {
  phase1AttendAllowance: 70,
  phase2AttendAllowance: 35,
  phase1YieldRatio: 0.2,
  fullAttendTiers: [{ minPhase2Days: 26, bonus: 100 }, { minPhase2Days: 28, bonus: 150 }],
};
const TIERS = [
  { maxTons: 400, factor: 0.5 }, { maxTons: 450, factor: 0.4 }, { maxTons: 500, factor: 0.3 },
  { maxTons: 550, factor: 0.2 }, { maxTons: 600, factor: 0.1 }, { maxTons: 9999999, factor: 0 },
];

console.log('== A. 日期工具 ==');
check('toYmd(46303) = 2026-10-08', toYmd(46303) === '2026-10-08', toYmd(46303));
check('toYmd("2026/11/6") = 2026-11-06', toYmd('2026/11/6') === '2026-11-06', toYmd('2026/11/6'));
check('toYmd("2026年11月6日") = 2026-11-06', toYmd('2026年11月6日') === '2026-11-06', toYmd('2026年11月6日'));
const b = resolvePhaseBoundaries('2026-10-08');
check('一期截止 = 入职+29 → 2026-11-06', b.phase1End === '2026-11-06', b.phase1End);
check('二期起算 = 入职+30 → 2026-11-07', b.phase2Start === '2026-11-07', b.phase2Start);
check('monthDays("2026-11").length = 30', monthDays('2026-11').length === 30);

console.log('== B. 阶梯系数 / 全勤奖 ==');
const f = (t) => resolveMonthlyFactor(t, TIERS);
check('400t → 0.5', f(400) === 0.5);
check('425.19t → 0.4', f(425.19) === 0.4);
check('450t → 0.4', f(450) === 0.4);
check('466.18t → 0.3', f(466.18) === 0.3);
check('600t → 0.1', f(600) === 0.1);
check('600.1t → 0', f(600.1) === 0);
check('全勤 K=25 → 0', resolveFullAttendBonus(25, PARAMS.fullAttendTiers) === 0);
check('全勤 K=26 → 100', resolveFullAttendBonus(26, PARAMS.fullAttendTiers) === 100);
check('全勤 K=28 → 150', resolveFullAttendBonus(28, PARAMS.fullAttendTiers) === 150);

console.log('== C. 总产量口径（方案 Q1）==');
check('入库口径 425190.23kg → 425.19023t', near(resolveTotalTons({ source: 'warehouse', warehouseKg: 425190.23, harvestKg: 466183.08 }), 425.19023, 1e-6));
check('采收口径 → 466.18308t', near(resolveTotalTons({ source: 'harvest', warehouseKg: 425190.23, harvestKg: 466183.08 }), 466.18308, 1e-6));
check('手工口径 425 → 425', resolveTotalTons({ source: 'manual', warehouseKg: 0, harvestKg: 0, manualTons: 425 }) === 425);
check('入库为空回退采收', near(resolveTotalTons({ source: 'warehouse', warehouseKg: 0, harvestKg: 466183.08 }), 466.18308, 1e-6));

console.log('== D. 出勤天数（√=1 / ◎=0.5）==');
const att = [
  { employeeId: 'e1', date: '2026-11-01', status: 'full', overtimeHours: 0 },
  { employeeId: 'e1', date: '2026-11-02', status: 'half', overtimeHours: 0 },
  { employeeId: 'e1', date: '2026-11-03', status: 'leave', overtimeHours: 0 },
  { employeeId: 'e1', date: '2026-11-04', status: 'rest', overtimeHours: 0 },
  { employeeId: 'e1', date: '2026-11-05', status: 'absent', overtimeHours: 0 },
  { employeeId: 'e2', date: '2026-11-01', status: 'full', overtimeHours: 0 },
];
check('一期(11-01~11-03) = 1 + 0.5 = 1.5', calcAttendDays(att, 'e1', '2026-11', '2026-11-01', '2026-11-03') === 1.5);
check('请假/调休/旷工 不计', calcAttendDays(att, 'e1', '2026-11', '2026-11-04', '2026-11-05') === 0);
check('入职前不计（下界 11-02）', calcAttendDays(att, 'e1', '2026-11', '2026-11-02', '2026-11-30') === 0.5);

console.log('== E. Excel 抽样① 王海琼（11 月表 行4）==');
const r1 = calcWorkerWageRow({
  employeeId: 'w1', name: '王海琼', groupNo: '101', hireDate: '2026-10-08',
  pieceAmount: 1817.404, phase1Days: 6, phase2Days: 20, factor: 0.4, params: PARAMS, hasHarvestRecord: true,
});
check('G 计件 = 1817.404', near(r1.pieceAmount, 1817.404));
check('I 一期出勤补贴 = 420', near(r1.phase1AttendPay, 420));
check('J 一期产量补贴 = 83.8802', near(r1.phase1YieldPay, 83.8801846153846, 1e-6), String(r1.phase1YieldPay));
check('L 二期出勤补贴 = 700', near(r1.phase2AttendPay, 700));
check('M 二期产量补贴 = 559.2012', near(r1.phase2YieldPay, 559.201230769231, 1e-6), String(r1.phase2YieldPay));
check('N 全勤 = 0', r1.fullAttendBonus === 0);
check('O 总出勤 = 26', r1.totalDays === 26);
check('P 出勤补贴合计 = 1120', near(r1.attendPayTotal, 1120));
check('U 合计 = 3580.4854', near(r1.total, 3580.48541538462, 1e-6), String(r1.total));

console.log('== F. Excel 抽样② 邹超群（11 月表 行5）==');
const r2 = calcWorkerWageRow({
  employeeId: 'w2', name: '邹超群', groupNo: '101', hireDate: toYmd(46208),
  pieceAmount: 2947.798, phase1Days: 0, phase2Days: 28, factor: 0.4, params: PARAMS, hasHarvestRecord: true,
});
check('L = 980', near(r2.phase2AttendPay, 980));
check('M = 1179.1192', near(r2.phase2YieldPay, 1179.1192, 1e-6), String(r2.phase2YieldPay));
check('N = 150', r2.fullAttendBonus === 150);
check('P = 1130', near(r2.attendPayTotal, 1130));
check('U = 5256.9172', near(r2.total, 5256.9172, 1e-6), String(r2.total));

console.log('== G. 边界：入职日期为空 / 零出勤 / 无采收记录 ==');
const r3 = calcWorkerWageRow({ employeeId: 'w3', name: '无入职日', pieceAmount: 100, phase1Days: 3, phase2Days: 5, factor: 0.4, params: PARAMS, hasHarvestRecord: true });
check('无入职日：补贴全 0，合计=计件', r3.phase1AttendPay === 0 && r3.phase2AttendPay === 0 && r3.total === 100);
const r4 = calcWorkerWageRow({ employeeId: 'w4', name: '零出勤', hireDate: '2026-01-01', pieceAmount: 500, phase1Days: 0, phase2Days: 0, factor: 0.4, params: PARAMS, hasHarvestRecord: false });
check('零出勤：产量补贴 0（防除零）', r4.phase1YieldPay === 0 && r4.phase2YieldPay === 0);
check('无采收记录 → ⚠采收表无此人', r4.warning === '⚠采收表无此人', r4.warning);

console.log('== H. 每日采收汇总 ==');
const rates = [
  { id: 'a_cut', name: 'A切', price: 0.9, enabled: true },
  { id: 'g230', name: '230g', price: 1.1, enabled: true },
  { id: 'c_cut', name: 'C切', price: 0.5, enabled: true },
  { id: 'root_c', name: '切根C菇', price: 0.3, enabled: true },
];
const recs = [
  { id: 'w1_2026-11-01', employeeId: 'w1', date: '2026-11-01', quantities: { g230: 82.17, c_cut: 148.88 } },
  { id: 'w1_2026-11-02', employeeId: 'w1', date: '2026-11-02', quantities: { g230: 10 } },
  { id: 'w1_2026-12-01', employeeId: 'w1', date: '2026-12-01', quantities: { g230: 999 } },
];
const sum = summarizeHarvest(recs, '2026-11', rates);
const s1 = sum.get('w1');
check('11 月只汇总当月（跨月不计）', near(s1.totalKg, 92.17 + 148.88, 1e-6), String(s1.totalKg));
check('金额 = 92.17*1.1 + 148.88*0.5', near(s1.amount, 92.17 * 1.1 + 148.88 * 0.5, 1e-6), String(s1.amount));

console.log('== I. 入库核对（11 月表口径：C切入库 = C切 + 切根C菇）==');
const wh = { itemMapping: { 'C切': ['c_cut', 'root_c'], '230g': ['g230'] }, quantities: { 'C切': 164473.8, '230g': 32572.83, 'A切': 152814 } };
const diff = calcWarehouseDiff({ c_cut: 144803.3, root_c: 19669.7, g230: 32572.83, a_cut: 169084 }, wh, rates);
const dC = diff.find((x) => x.item === 'C切');
const dA = diff.find((x) => x.item === 'A切');
check('C切 入库 164473.8 − 采收(144803.3+19669.7) = 0.8', near(dC.diff, 0.8, 1e-6), String(dC && dC.diff));
check('A切 未映射 → 同名匹配，相差 152814-169084 = -16270', dA && near(dA.diff, -16270, 1e-6), String(dA && dA.diff));

console.log('== J. 合计行（buildWageRows + sumWageTotals）==');
const emps = [
  { id: 'w1', name: '王海琼', hireDate: '2026-10-08', resignationDate: '' },
  { id: 'w2', name: '邹超群', hireDate: toYmd(46208), resignationDate: '' },
];
const rows = buildWageRows({
  employees: emps,
  attendance: [],
  harvestMap: new Map([
    ['w1', { byRate: {}, totalKg: 0, amount: 1817.404 }],
    ['w2', { byRate: {}, totalKg: 0, amount: 2947.798 }],
  ]),
  params: { ...PARAMS, rates: [], monthlyTiers: TIERS, totalTonsSource: 'warehouse' },
  factor: 0.4,
  month: '2026-11',
  groupByEmployee: { w1: '101', w2: '101' },
  manualByKey: {},
});
// 无考勤记录 → H/K=0 → 只剩计件（此处只验证合计行累加逻辑）
const totals = sumWageTotals(rows);
check('合计 计件 = 4765.202', near(totals.pieceAmount, 1817.404 + 2947.798, 1e-6), String(totals.pieceAmount));
check('合计 total = 计件（无出勤/无手工列）', near(totals.total, totals.pieceAmount, 1e-6), String(totals.total));
check('手工列参与合计（100+50+20+200=370）', (() => {
  const r = calcWorkerWageRow({ employeeId: 'x', name: 'x', hireDate: '2026-01-01', pieceAmount: 0, phase1Days: 0, phase2Days: 0, factor: 0.4, params: PARAMS, hasHarvestRecord: true, manual: { excellent: 100, teamQuality: 50, referral: 20, actingLeader: 200 } });
  return r.total === 370;
})());

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail === 0 ? 0 : 1);

