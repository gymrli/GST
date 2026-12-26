/**
 * QA · 2026-11-24 预览总表：页面恢复单列 + 班组长行去重 + 尾列与每日之和一致
 *
 * 用户需求：
 *   1) 每日「金额」列**只保留在导出文件**里，页面恢复上一版（每日一行一列/每岗位一列）；
 *   2) 小组长范占波在表里出现两次（明细行 + 表尾角色行）→ 明细区残留的零产量行让位；
 *   3) 小组长「每日工资之和」与尾列「计件工资」差异大 → 尾列改为每日格子金额之和。
 *
 * 运行：node docs/qa-1124-page-single-column.cjs
 * 真实备份回归（可选）：MOGUBAK_DATA=<解压后的 data.json 路径> node docs/qa-1124-page-single-column.cjs
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');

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
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}
function bundleOne(rel, name) {
  const out = path.join(os.tmpdir(), `qa-1124psc-${name}.cjs`);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, rel)],
    bundle: true,
    outfile: out,
    platform: 'node',
    format: 'cjs',
    alias: { '@': path.join(ROOT, 'src') },
    loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
    logLevel: 'error',
  });
  return require(out);
}
if (typeof globalThis.localStorage === 'undefined') {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
    clear: () => mem.clear(),
    key: (i) => Array.from(mem.keys())[i] ?? null,
    get length() { return mem.size; },
  };
}

const MONTHLY_SRC = read('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
const DD = bundleOne('src/services/dutyDisplay.ts', 'dutydisplay');
const MS = bundleOne('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx', 'monthly');

// ============ A. 页面恢复单列，金额列只在导出 ============
console.log('\n===== A. 页面单列 / 导出双列 =====');
/** 页面两张表的表头（从组件定义到 <TableBody> 之间） */
function pageHeaderOf(fnName) {
  const start = MONTHLY_SRC.indexOf(`function ${fnName}(`);
  const end = MONTHLY_SRC.indexOf('<TableBody>', start);
  return MONTHLY_SRC.slice(start, end);
}
const stageHead = pageHeaderOf('StageCrossTable');
const harvestHead = pageHeaderOf('HarvestTable');

assertTrue('A1', '阶段表页面表头不再出现「金额」列', !stageHead.includes('金额</TableHead>'));
assertTrue('A2', '阶段表页面表头只剩一行（无产量/金额子表头）', !stageHead.includes('>产量</TableHead>'));
assertTrue('A3', '采收表页面表头不再出现「岗位金额」列', !harvestHead.includes('金额</TableHead>'));
assertTrue('A4', '采收表页面日期仍是 N 列（colSpan={posCount}）', harvestHead.includes('colSpan={posCount}'));
assertTrue('A5', '采收表页面已无 colSpan={posCount * 2}', !harvestHead.includes('posCount * 2'));

const stageSheetSrc = MONTHLY_SRC.slice(
  MONTHLY_SRC.indexOf('export function buildStageSheet('),
  MONTHLY_SRC.indexOf('export function buildHarvestSheet('),
);
const harvestSheetSrc = MONTHLY_SRC.slice(MONTHLY_SRC.indexOf('export function buildHarvestSheet('));
assertTrue('A6', '导出-阶段表仍是「产量 / 金额」两列', stageSheetSrc.includes("headerRow2.push('产量', '金额')"));
assertTrue('A7', '导出-采收表仍是 N 个岗位 + N 个「岗位金额」',
  harvestSheetSrc.includes('headerRow2.push(`${pos}金额`)'));
assertTrue('A8', '页面明细行改用 resolveDutyCell（单格）', stageHead.includes('resolveDutyCell(') || MONTHLY_SRC.includes('const cell = resolveDutyCell({'));

// ============ B. 明细行去重（班组长同名残留行） ============
console.log('\n===== B. 小组长同名重复行 =====');
const leaderRows = [
  { name: '范占波', role: '小组长', dailyWage: new Map(), totalWage: 0 },
  { name: '刘春梅', role: '小组长', dailyWage: new Map(), totalWage: 162.56 },
];
const rows = [
  { name: '范占波', totalWage: 0, qty: 0 },      // 11/04 残留空记录
  { name: '范占波', totalWage: 88, qty: 352 },   // 若真有产量 → 保留
  { name: '刘春梅', totalWage: 0, qty: 0 },      // 零产量但已是小组长 → 剔除
  { name: '姜小林', totalWage: 162.56, qty: 650 },
];
const kept = MS.dropLeaderGhostRows(rows, leaderRows, r => r.qty);
assertEq('B1', '零产量零工资且已是组长的明细行被剔除，其余保留',
  kept.map(r => `${r.name}:${r.totalWage}`), ['范占波:88', '姜小林:162.56']);
assertEq('B2', '不在组长名单里的零产量行不受影响',
  MS.dropLeaderGhostRows([{ name: '路人', totalWage: 0, qty: 0 }], leaderRows, r => r.qty).length, 1);
assertEq('B3', '没有组长行时原样返回', MS.dropLeaderGhostRows(rows, [], r => r.qty).length, rows.length);
assertEq('B4', '零产量但有工资的行保留',
  MS.dropLeaderGhostRows([{ name: '范占波', totalWage: 12, qty: 0 }], leaderRows, r => r.qty).length, 1);

// ============ C. 尾列 = 每日金额之和 ============
console.log('\n===== C. 班组长尾列口径 =====');
const infoMixed = {
  range: { timedFrom: 1, timedTo: 13, leaderFrom: 14, leaderTo: 30 },
  deptMatched: true,
  attended: new Set([2, 3, 14, 15]),
  leaderAmount: new Map([[14, 100], [15, 110]]),
  timedAmount: new Map([[2, 90], [3, 95]]),
};
assertEq('C1', '有强制设定：尾列 = 计时日 90+95 + 班组长日 100+110（忽略旧合计 999）',
  DD.leaderMonthTotalOf({ info: infoMixed, daysInMonth: 30, fallbackTotal: 999 }), 395);

const infoLeaderOnly = {
  range: { leaderFrom: 14, leaderTo: 30 },
  deptMatched: true,
  attended: new Set([1, 14]),
  leaderAmount: new Map([[14, 120]]),
  timedAmount: new Map(),
};
assertEq('C2', '只设班组长段：未落段的日子回退原每日金额（1 号 50）+ 14 号 120',
  DD.leaderMonthTotalOf({
    info: infoLeaderOnly, daysInMonth: 30, fallbackTotal: 999,
    leaderDaily: new Map([[1, 50], [14, 120]]),
  }), 170);

assertEq('C3', '无强制设定：沿用原合计',
  DD.leaderMonthTotalOf({ info: { range: undefined, deptMatched: true, attended: new Set(), leaderAmount: new Map(), timedAmount: new Map() }, daysInMonth: 30, fallbackTotal: 162.56 }), 162.56);
assertEq('C4', '无 dutyInfo：沿用原合计',
  DD.leaderMonthTotalOf({ info: undefined, daysInMonth: 30, fallbackTotal: 195.07 }), 195.07);
assertEq('C5', '未出勤的计时日不计金额（12 号未出勤）',
  DD.leaderMonthTotalOf({
    info: { ...infoMixed, attended: new Set([14, 15]) }, daysInMonth: 30, fallbackTotal: 0,
  }), 210);

assertTrue('C6', '页面 LeaderRowCells 用 leaderMonthTotalOf', MONTHLY_SRC.includes('leaderMonthTotalOf({'));
assertTrue('C7', '导出 leader 行尾列同口径（buildStageSheet）', stageSheetSrc.includes('const lrTotal = leaderMonthTotalOf('));
assertTrue('C8', '导出 leader 行尾列同口径（buildHarvestSheet）', harvestSheetSrc.includes('const lrTotal = leaderMonthTotalOf('));

// ============ E. 总工资核算：班组长日不重复计 ============
console.log('\n===== E. 总工资核算金额不重复 =====');
const TW = bundleOne('src/pages/TotalWagePage/totalWageCalc.ts', 'totalwage');
const emps = [
  { id: 'e1', name: '范占波', department: '鹿茸菇生产部：四阶段', position: '切菇数据统计', idCard: '110101198001010020', gender: '女' },
  { id: 'e2', name: '采收甲', department: '鹿茸菇生产部：四阶段', position: '鲜菇采收', idCard: '110101198001010011', gender: '男' },
  { id: 'e3', name: '采收乙', department: '鹿茸菇生产部：四阶段', position: '鲜菇采收', idCard: '110101198001010022', gender: '女' },
];
const att = [];
for (const e of emps) for (const d of [1, 2]) att.push({ id: `a-${e.id}-${d}`, employeeId: e.id, date: `2026-11-0${d}`, status: 'full' });
const stageRecs = [];
for (const nm of ['采收甲', '采收乙']) for (const d of [1, 2]) {
  stageRecs.push({
    id: `r-${nm}-${d}`, stageKey: 'harvest', year: 2026, month: 11, day: d, seq: 1,
    name: nm, position: '鲜菇采收', unit: 'kg', quantity: 100, dailyWage: 100,
    isOnLeave: false, isOutsourced: false, groupId: 'g1',
    batchPrimaryTotalYield: 200, batchSecondaryTotalYield: 0, personalYield: 100,
  });
}
const teamLeaderCfg = { monitor: { coefficient: 1.2, leaders: [] }, groupLeader: { coefficient: 1, leaders: ['范占波'] } };
const baseArgs = {
  year: 2026, month: 11, employees: emps, attendanceRecords: att, stageRecords: stageRecs,
  manual: {}, modes: { 范占波: 'piece', 采收甲: 'piece', 采收乙: 'piece' },
  genderOverrides: {}, attendanceOvertimeById: new Map(), deptFilter: '',
  teamLeader: teamLeaderCfg, excludedNames: new Set(),
  positionPrices: { phase1: [], phase2: [], phase3: [], harvest: [{ name: '鲜菇采收', price: 0.25, unit: 'kg' }] },
  teamLeaderBonus: {}, fullAttendanceSettings: {},
  harvestGroups: [{ id: 'g1', name: 'G1', members: ['采收甲', '采收乙'], enabledPositions: ['鲜菇采收'] }],
};
const withDuty = TW.buildTotalWageRows({
  ...baseArgs,
  dutyRanges: { 范占波: { leaderFrom: 1, leaderTo: 2 } },
}).rows.find(r => r.name === '范占波');
const noDuty = TW.buildTotalWageRows({ ...baseArgs, dutyRanges: {} }).rows.find(r => r.name === '范占波');
assertEq('E1', '整月都在班组长段内 → 第 14 列（班组长）为 0，不再整月重复计', withDuty.teamLeaderWage, 0);
assertEq('E2', '班组长日金额 = 100 元/天 × 2 天（并入计件工资列）', withDuty.pieceWage, 200);
assertEq('E3', '没有强制设定时走原口径：班组长列 = 200', noDuty.teamLeaderWage, 200);
assertTrue('E4', '合计不重复：有设定时计件工资 200 = 无设定时 200',
  Math.abs(withDuty.pieceWage - noDuty.pieceWage) < 0.01);

// ============ D. 真实备份回归（可选） ============
const dataPath = process.env.MOGUBAK_DATA;
console.log('\n===== D. 真实备份回归 =====');
if (!dataPath || !fs.existsSync(dataPath)) {
  console.log('  - SKIP（未提供 MOGUBAK_DATA，或文件不存在）');
} else {
  const DIB = bundleOne('src/services/dutyInfoBuild.ts', 'dutyinfobuild');
  const payloads = JSON.parse(fs.readFileSync(dataPath, 'utf8')).payloads;
  const employees = payloads.employees;
  const attendanceRecords = payloads.attendance_records;
  const records = payloads.stage_piecework_records;
  const prices = payloads.stage_position_prices;
  const harvestGroups = payloads.stage_harvest_groups;
  const teamLeader = payloads.stage_team_leader_settings;
  const dutyStore = payloads.linggu_duty_ranges['2026-11'];
  const year = 2026;
  const month = 11;
  const daysInMonth = 30;

  const harvest = MS.computeHarvestSummary(records, prices, year, month, harvestGroups);
  const leaders = MS.computeLeaderRows({
    stageKey: 'harvest', year, month, employees, attendanceRecords, records, teamLeader, prices, harvestGroups,
  });
  const keptRows = MS.dropLeaderGhostRows(
    harvest, leaders, r => Array.from(r.dailyYield.values()).reduce((s, v) => s + v, 0),
  );
  const dupOf = (name) => keptRows.filter(r => r.name === name).length;
  const leaderOf = (name) => leaders.filter(r => r.name === name);

  assertTrue('D1', '范占波在明细区不再出现（只保留表尾小组长行）', dupOf('范占波') === 0);
  assertEq('D2', '范占波表尾只有 1 行小组长',
    leaderOf('范占波').map(l => l.role), ['小组长']);
  assertTrue('D3', '明细行数 ≤ 原始行数（去重只减不增）', keptRows.length <= harvest.length);

  const info = DIB.buildDutyInfoMap({
    stageKey: 'harvest', year, month,
    names: leaders.map(l => l.name),
    dutyMonth: dutyStore,
    employees, attendanceRecords, records, prices, harvestGroups,
    groupLeaderCoefficient: teamLeader.groupLeader.coefficient,
    timedSettings: (() => {
      const T = bundleOne('src/pages/TotalWagePage/timedCalc.ts', 'timedcalc');
      return T.loadTimedSettings();
    })(),
  });
  const fan = leaderOf('范占波')[0];
  const fanInfo = info.get('范占波');
  const total = DD.leaderMonthTotalOf({
    info: fanInfo, daysInMonth, fallbackTotal: fan.totalWage, leaderDaily: fan.dailyWage,
  });
  let daySum = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const cell = DD.resolveDutyCell({ info: fanInfo, day: d, isLeaderRow: true, leaderWage: fan.dailyWage.get(d) });
    if (cell.kind === 'money') daySum += cell.value;
  }
  assertEq('D4', '范占波尾列 = 每日显示金额之和', Number(total.toFixed(2)), Number(daySum.toFixed(2)));
  assertTrue('D5', '范占波尾列已不同于旧口径合计（差异存在且被修正）',
    Math.abs(total - fan.totalWage) > 0.01 || Math.abs(fan.totalWage) < 0.01);
  console.log(`    范占波：旧合计 ${fan.totalWage.toFixed(2)} → 新尾列 ${total.toFixed(2)}（每日之和 ${daySum.toFixed(2)}）`);

  // ---- 导出文件结构（金额列只在这里出现） ----
  const positions = MS.resolveHarvestExportPositions(harvestGroups, prices);
  const posInfos = positions.map(name => {
    const meta = (prices.harvest || []).find(p2 => p2.name === name);
    return { name, price: meta?.price ?? 0, unit: meta?.unit || 'kg' };
  });
  const hSheet = MS.buildHarvestSheet(keptRows, year, month, leaders, [], positions, info, posInfos);
  const hHead1 = hSheet.data[0];
  const hHead2 = hSheet.data[1];
  const fixedCols = 3 + positions.length + 1;
  assertEq('D6', `采收导出表头列数 = 固定 ${fixedCols} + 每日 ${positions.length * 2} 列 × 30 天 + 尾列`,
    hHead1.length, fixedCols + positions.length * 2 * 30 + 1);
  assertEq('D7', '采收导出第 2 行 = N 个岗位 + N 个「岗位金额」',
    hHead2.slice(fixedCols, fixedCols + positions.length * 2),
    [...positions, ...positions.map(p => `${p}金额`)]);
  const fanCells = hSheet.data.filter(row => row[1] === '范占波');
  assertEq('D8', '导出里范占波只占一行（角色=小组长）', fanCells.map(r => r[2]), ['小组长']);

  const stageRows = MS.computeStageSummary(records, prices, 'phase1', year, month, MS.loadWageCalcModeForQA
    ? MS.loadWageCalcModeForQA() : undefined);
  const sSheet = MS.buildStageSheet('phase1', stageRows, year, month, new Map(), undefined, [], undefined);
  assertEq('D9', '阶段导出表头列数 = 6 + 每日 2 列 × 30 + 尾列',
    sSheet.data[0].length, 6 + 2 * 30 + 1);
  assertEq('D10', '阶段导出第 2 行前 6 格为空，之后是「产量 / 金额」交替',
    [sSheet.data[1].slice(0, 6).every(v => v === ''), sSheet.data[1].slice(6, 10)],
    [true, ['产量', '金额', '产量', '金额']]);
}

console.log(`\n结果：${pass} 通过，${fails.length} 失败`);
if (fails.length) {
  for (const f of fails) console.log(`  ✗ ${f}`);
  process.exit(1);
}
