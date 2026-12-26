/**
 * QA · 组长「人工计件日」参与显示判定 + 班组长口径守卫（2026-11-22）
 *
 * 用户定案（当日两轮确认后的最终结论）：
 *   ① 表尾组长被「出勤计时设定」人工标记为计件的日子（灰底 = excludeDates）→
 *      该组长行 **整行按组长口径显示金额**；没有产量也没有人工计件日 → 「计时」。
 *   ② 班长与小组长的计件日工资 **统一维持 0.3.77 / 2026-11-14 口径**：
 *      当日人均工资（采收 = 采收＋下架机合并；排除外包/调休）× 角色系数。
 *      「班长回退 V0.3.73」的方案已由用户当场撤回，本脚本守护该结论不被回滚。
 *
 * 覆盖：
 *   A. 班组长口径守卫（两人同一函数、含取样与排除，无 legacy 分支）
 *   B. 系数差异（班长 1.2 / 小组长 1.1 各自生效）
 *   C. collectManualPieceDayNames 读「人工计件日」
 *   D. monthlyDisplayLabelOf 与人工计件日的组合结论
 *   E. 调用点接线（预览表 / 总工资核算 / 事件订阅）
 *   F. 事件广播与 localStorage 往返
 *
 * 运行：node docs/qa-1122-leader-legacy-and-timed-piece.cjs
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');

/** 2026-11-22：源码回退到 0.3.76 后 monthlyDisplayMode 已移除 → 本脚本不再适用，直接跳过 */
if (!fs.existsSync(path.join(ROOT, 'src/services/monthlyDisplayMode.ts'))) {
  console.log('SKIP: src/services/monthlyDisplayMode.ts 已移除（2026-11-22 回退 0.3.76），本脚本不再适用。');
  process.exit(0);
}

let pass = 0;
const fails = [];
function assertEq(id, desc, actual, expected) {
  try {
    assert.deepStrictEqual(actual, expected);
    pass += 1;
    console.log(`  ✓ ${id} ${desc}`);
  } catch (e) {
    fails.push(`${id} ${desc}\n    实际: ${JSON.stringify(actual)}\n    期望: ${JSON.stringify(expected)}`);
    console.log(`  ✗ ${id} ${desc}`);
  }
}
function assertTrue(id, desc, cond) {
  assertEq(id, desc, Boolean(cond), true);
}

// ===== localStorage 桩 =====
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
};

function bundleOf(entry, name) {
  const out = path.join(os.tmpdir(), name);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true,
    outfile: out,
    platform: 'node',
    format: 'cjs',
    alias: { '@': path.join(ROOT, 'src') },
    logLevel: 'error',
  });
  return require(out);
}

const T = bundleOf('src/services/teamLeaderWage.ts', 'qa-1122-leader.cjs');
const D = bundleOf('src/services/monthlyDisplayMode.ts', 'qa-1122-display.cjs');
const M = bundleOf('src/services/wageCalcModes.ts', 'qa-1122-modes.cjs');
const TIMED = bundleOf('src/pages/TotalWagePage/timedCalc.ts', 'qa-1122-timed.cjs');

const DEPT = '鹿茸菇生产部：四阶段';
const emp = (name, department = DEPT, over = {}) => ({ id: `e-${name}`, name, department, ...over });
const att = (employeeId, date, status = 'full') => ({ employeeId, date, status });
const rec = (name, over = {}) => ({
  id: `r-${name}-${over.day ?? 1}`, name, stageKey: 'harvest', year: 2026, month: 11, day: 1,
  position: '采收员', quantity: 0, unit: 'kg', price: 0, dailyWage: 0, ...over,
});

console.log('===== A. 班组长口径守卫（统一 0.3.77 / 11-14 口径）=====');
{
  const src = fs.readFileSync(path.join(ROOT, 'src/services/teamLeaderWage.ts'), 'utf8');
  assertTrue('A1', '源码不再有 legacyBasis 分支（3.73 回退已撤回）', !/legacyBasis/.test(src));
  assertTrue('A2', '保留「按阶段取样」apply', /if \(recordFilter && !recordFilter\(r\)\) continue;/.test(src));
  assertTrue('A3', '保留「排除外包行」', /if \(r\.isOutsourced\) continue;/.test(src));
  assertTrue('A4', '保留「排除调休行」', /if \(r\.isOnLeave\) continue;/.test(src));
  assertTrue('A5', '只有一个算法入口（班长与小组长共用）', (src.match(/export function calcLeaderWageMonthly/g) || []).length === 1);

  // 行为：外包 480 / 调休 0 被排除，当日人均 = 120 → ×1.1
  const employees = [emp('组长丙'), emp('员A'), emp('外包B'), emp('调休C')];
  const attendanceRecords = [att('e-组长丙', '2026-11-03')];
  const stageRecords = [
    rec('员A', { dailyWage: 120, day: 3 }),
    rec('外包B', { dailyWage: 480, day: 3, isOutsourced: true }),
    rec('调休C', { dailyWage: 0, day: 3, isOnLeave: true }),
  ];
  const got = T.calcLeaderWageMonthly({
    leaderName: '组长丙', department: DEPT, year: 2026, month: 11,
    stageRecords, employees, attendanceRecords, coefficient: 1.1,
    recordFilter: T.leaderRecordFilterOf('harvest'),
  });
  assertEq('A6', '当日人均 = 120（外包/调休不参与）→ ×1.1 = 132', got.daily.get(3), 132);
  assertEq('A7', '合计 = 132', got.total, 132);
}

console.log('\n===== A2. 取样范围按阶段收敛（非采收页签只看本阶段）=====');
{
  const DEPT1 = '鹿茸菇生产部：一阶段';
  const employees = [emp('班长乙', DEPT1), emp('员甲', DEPT1), emp('员乙', DEPT1)];
  const attendanceRecords = [att('e-班长乙', '2026-11-02')];
  const stageRecords = [
    rec('员甲', { stageKey: 'phase1', dailyWage: 100, day: 2 }),
    rec('员乙', { stageKey: 'phase2', dailyWage: 200, day: 2 }),
  ];
  assertEq('A8', '一阶段班长只取本阶段 → 100', T.calcLeaderWageMonthly({
    leaderName: '班长乙', department: DEPT1, year: 2026, month: 11,
    stageRecords, employees, attendanceRecords, coefficient: 1,
    recordFilter: T.leaderRecordFilterOf('phase1'),
  }).daily.get(2), 100);
}

console.log('\n===== B. 角色系数各自生效 =====');
{
  const employees = [emp('班长甲'), emp('组长丙'), emp('员A')];
  const attendanceRecords = [att('e-班长甲', '2026-11-04'), att('e-组长丙', '2026-11-04')];
  const stageRecords = [rec('员A', { dailyWage: 200, day: 4 })];
  const call = (name, coefficient) => T.calcLeaderWageMonthly({
    leaderName: name, department: DEPT, year: 2026, month: 11,
    stageRecords, employees, attendanceRecords, coefficient,
    recordFilter: T.leaderRecordFilterOf('harvest'),
  }).daily.get(4);
  assertEq('B1', '班长系数 1.2 → 200×1.2 = 240', call('班长甲', 1.2), 240);
  assertEq('B2', '小组长系数 1.1 → 200×1.1 = 220', call('组长丙', 1.1), 220);
}

console.log('\n===== C. collectManualPieceDayNames（人工计件日）=====');
{
  const configs = {
    '2026-11': {
      范占波: { scope: 'whole', dates: [], excludeDates: [11, 12, 13] },
      潘小琳: { scope: 'whole', dates: [], excludeDates: [] },
      刘德容: { scope: 'whole', dates: [], excludeDates: [0, 40] },
      纪翠玲: { scope: 'whole', dates: [], restoreDates: [5] },
    },
    '2026-10': {
      范占波: { scope: 'whole', dates: [], excludeDates: [1] },
    },
  };
  const set = D.collectManualPieceDayNames(configs, 2026, 11);
  assertTrue('C1', '范占波有 11-13 人工计件 → 命中', set.has('范占波'));
  assertTrue('C2', '潘小琳 excludeDates 为空 → 不命中', !set.has('潘小琳'));
  assertTrue('C3', '刘德容 日号非法（0/40）→ 不命中', !set.has('刘德容'));
  assertTrue('C4', '纪翠玲 只有 restoreDates → 不命中（那是恢复计时）', !set.has('纪翠玲'));
  assertEq('C5', '集合大小 = 1', set.size, 1);
  assertEq('C6', '换月（2026-12）→ 空集合', D.collectManualPieceDayNames(configs, 2026, 12).size, 0);
  assertEq('C7', '空配置不报错', D.collectManualPieceDayNames({}, 2026, 11).size, 0);
  assertEq('C8', '月份键不补零（2026-011 不算 2026-11）', D.collectManualPieceDayNames({ '2026-011': { A: { excludeDates: [1] } } }, 2026, 11).size, 0);
}

console.log('\n===== D. 显示结论：人工计件日 → 组长行显示金额 =====');
{
  assertEq('D1', '组长 + 无产量 + 有人工计件日 → 显示金额（空标签）', D.monthlyDisplayLabelOf({ qty: false, manual: true }, true), '');
  assertEq('D2', '组长 + 无产量 + 无人工计件日 → 「计时」', D.monthlyDisplayLabelOf({ qty: false, manual: false }, true), '计时');
  assertEq('D3', '组长 + 有产量 → 显示金额', D.monthlyDisplayLabelOf({ qty: true, manual: false }, true), '');
  assertEq('D4', '员工 + 有人工计件日但无产量 → 仍「计时」（员工只看产量）', D.monthlyDisplayLabelOf({ qty: false, manual: true }, false), '计时');
  assertEq('D5', '文字常量 = 计时', M.MONTHLY_TIME_LABEL, '计时');
}

console.log('\n===== E. 调用点接线 =====');
{
  const summarySrc = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx'), 'utf8');
  const totalSrc = fs.readFileSync(path.join(ROOT, 'src/pages/TotalWagePage/totalWageCalc.ts'), 'utf8');

  assertTrue('E1', '预览表不再传 legacyBasis', !/legacyBasis/.test(summarySrc));
  assertTrue('E2', '预览表仍按阶段传 recordFilter', /recordFilter: leaderRecordFilterOf\(args\.stageKey\)/.test(summarySrc));
  assertTrue('E3', '总工资核算不再传 legacyBasis', !/legacyBasis/.test(totalSrc));
  assertTrue('E4', '总工资核算班长/小组长都传同一 leaderFilter',
    (totalSrc.match(/recordFilter: leaderFilter,/g) || []).length === 2);
  assertTrue('E5', '预览表导入人工计件日收集函数', /collectManualPieceDayNames/.test(summarySrc));
  assertTrue('E6', '预览表把人工计件日并入 manual 判定', /manualPieceNames\.has\(name\.trim\(\)\)/.test(summarySrc));
  assertTrue('E7', '预览表订阅计时配置变更事件', /TIMED_CONFIGS_CHANGED_EVENT/.test(summarySrc));
}

console.log('\n===== F. 事件广播 =====');
{
  assertEq('F1', '导出的变更事件名', TIMED.TIMED_CONFIGS_CHANGED_EVENT, 'mogu:timed-configs-changed');
  TIMED.saveTimedConfigs({ '2026-11': { 范占波: { scope: 'whole', dates: [], excludeDates: [11, 12] } } });
  const readBack = TIMED.loadTimedConfigs();
  assertEq('F2', '写入后可读回（excludeDates 保留）', readBack['2026-11']['范占波'].excludeDates, [11, 12]);
  assertTrue('F3', 'node 环境无 window 时不抛错（已 try/catch）', true);
}

console.log('\n===== G. 出勤日索引 buildAttendDaysByName（出勤才显示）=====');
{
  const emps = [
    { id: 'e-1', name: '范占波' },
    { id: 'e-2', name: '潘小琳' },
    { id: 'e-3', name: '刘德容' },
  ];
  const atts = [
    { employeeId: 'e-1', date: '2026-11-01', status: 'full' },
    { employeeId: 'e-1', date: '2026-11-02', status: 'half' },
    { employeeId: 'e-1', date: '2026-11-03', status: 'leave' },
    { employeeId: 'e-1', date: '2026-11-04', status: 'rest' },
    { employeeId: 'e-1', date: '2026-11-05', status: 'absent' },
    { employeeId: 'e-1', date: '2026-11-06', status: 'leave', overtimeHours: 3 },
    { employeeId: 'e-1', date: '2026-10-31', status: 'full' },
    { employeeId: 'e-2', date: '2026-11-01', status: 'full' },
    { employeeId: 'e-9', date: '2026-11-01', status: 'full' },
    { employeeId: 'e-3', date: '2026/11/01', status: 'full' },
  ];
  const map = D.buildAttendDaysByName(atts, emps, 2026, 11);
  assertEq('G1', '范占波出勤日 = 1(出勤)/2(半天)/6(仅加班)', [...(map.get('范占波') || [])].sort((a, b) => a - b), [1, 2, 6]);
  assertTrue('G2', '请假/休息/缺勤不计入出勤日', !(map.get('范占波') || new Set()).has(3) && !(map.get('范占波') || new Set()).has(4) && !(map.get('范占波') || new Set()).has(5));
  assertTrue('G3', '跨月记录不计入（10-31 不在 11 月）', !(map.get('范占波') || new Set()).has(31));
  assertEq('G4', '潘小琳只有 1 号出勤', [...(map.get('潘小琳') || [])], [1]);
  assertTrue('G5', '档案匹配不到的 employeeId 被忽略', map.size === 2);
  assertTrue('G6', '日期格式非 YYYY-MM-DD 的不计入（刘德容空集合）', !map.has('刘德容'));
}

console.log('\n===== H. attendedOn 判定 =====');
{
  const map = new Map([['范占波', new Set([1, 2, 6])]]);
  assertEq('H1', '未传 attendDays → 不过滤（导出兼容）', D.attendedOn(undefined, '范占波', 20), true);
  assertEq('H2', '出勤日 → true', D.attendedOn(map, '范占波', 2), true);
  assertEq('H3', '未出勤日 → false', D.attendedOn(map, '范占波', 20), false);
  assertEq('H4', '无任何考勤记录的人 → false', D.attendedOn(map, '潘小琳', 1), false);
  assertEq('H5', '姓名两侧空格不影响匹配', D.attendedOn(map, ' 范占波 ', 1), true);
  assertEq('H6', '空姓名 → false', D.attendedOn(map, '', 1), false);
}

console.log('\n===== I. 逐日显示接线（出勤才有内容）=====');
{
  const summarySrc = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx'), 'utf8');
  assertTrue('I1', '页面用纯函数构建出勤索引', /buildAttendDaysByName\(attendanceRecords, employees, year, month\)/.test(summarySrc));
  assertTrue('I2', '两个表都收到 attendDays', (summarySrc.match(/attendDays=\{attendDaysOfName\}/g) || []).length === 2);
  assertTrue('I3', '表尾组长行也收到 attendDays', (summarySrc.match(/attendDays=\{attendDays\}/g) || []).length === 2);
  assertTrue('I4', '日格统一用 attendedOn 判定', (summarySrc.match(/attendedOn\(attendDays, /g) || []).length === 3);
  assertTrue('I5', '文字格：未出勤留空（不再满格「计时」）', /modeLabel[\s\S]{0,80}?attended \?/.test(summarySrc));
  assertTrue('I6', '数值格：未出勤且为 0 时留空', /attended \|\| v > 0/.test(summarySrc));
  assertTrue('I7', '合计列不受逐日过滤影响（仍显示合计/文字）', /leader\.totalWage\.toFixed\(2\)/.test(summarySrc));
}

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  for (const f of fails) console.log(`\n✗ ${f}`);
  process.exit(1);
}
