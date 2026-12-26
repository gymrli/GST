/**
 * QA · 2026-11-24 月度计件预览总表「每日金额列」+「采收多岗位单价列」
 *
 * 需求一（鲜菇采收表）：
 *   单价区按岗位各出一列 —— 原「单价」改为「鲜菇采收单价」，
 *   其后依次「鲜菇包装单价」「切根包装单价」…（顺序 = 组别已显示岗位 ∪ 岗位单价设置，新增岗位自动多列）；
 *   每日区 = N 个岗位产量 + N 个岗位金额。
 *
 * 需求二（第一~三阶段）：
 *   每日拆成「产量 / 金额」两列（金额 = 当日该行计件工资，与「计件工资(元)」列同源）。
 *
 * 运行：node docs/qa-1124-daily-amount-columns.cjs
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');
const os = require('os');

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
  const out = path.join(os.tmpdir(), `qa-1124amt-${name}.cjs`);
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

const D = bundleOne('src/services/dutyDisplay.ts', 'duty');
const MS = bundleOne('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx', 'monthly');

const info = (over) => ({
  range: undefined,
  deptMatched: true,
  attended: new Set([1, 2, 3]),
  leaderAmount: new Map([[2, 111.11], [3, 111.11]]),
  timedAmount: new Map([[2, 107.69]]),
  ...over,
});

// ============ A. 双列判定 ============
console.log('\n===== A. resolveDutyPair =====');
{
  const p = D.resolveDutyPair({ info: info(), day: 1, isLeaderRow: false, qty: 50, wage: 10 });
  assertEq('A1', '有产量 → 产量列 50 / 金额列 10', [p.qty, p.money], [{ kind: 'qty', value: 50 }, { kind: 'money', value: 10 }]);
}
{
  const p = D.resolveDutyPair({ info: info(), day: 1, isLeaderRow: false, qty: 50, wage: 0 });
  assertEq('A2', '有产量但工资被归零 → 金额列留空', [p.qty.kind, p.money.kind], ['qty', 'empty']);
}
{
  const p = D.resolveDutyPair({ info: info({ range: { timedFrom: 2, timedTo: 2 } }), day: 2, isLeaderRow: false, qty: undefined });
  assertEq('A3', '计时日 → 产量列「计时」/ 金额列计时金额',
    [p.qty, p.money], [{ kind: 'text', text: '计时' }, { kind: 'money', value: 107.69 }]);
}
{
  const p = D.resolveDutyPair({ info: info({ range: { leaderFrom: 3, leaderTo: 3 } }), day: 3, isLeaderRow: false });
  assertEq('A4', '班组长日 → 产量列空 / 金额列系数金额',
    [p.qty.kind, p.money], ['empty', { kind: 'money', value: 111.11 }]);
}
{
  const p = D.resolveDutyPair({ info: info({ attended: new Set() }), day: 5, isLeaderRow: false, qty: undefined });
  assertEq('A5', '未出勤 → 产量列「/」/ 金额列空', [p.qty.kind, p.money.kind], ['slash', 'empty']);
}
{
  const p = D.resolveDutyPair({ info: info(), day: 1, isLeaderRow: false, qty: undefined });
  assertEq('A6', '出勤无产量 → 产量列「计时」/ 金额列空', [p.qty, p.money.kind], [{ kind: 'text', text: '计时' }, 'empty']);
}
{
  const p = D.resolveDutyPair({ info: info({ deptMatched: false }), day: 1, isLeaderRow: false, qty: 50, wage: 10 });
  assertEq('A7', '非本部门 → 两列都空', [p.qty.kind, p.money.kind], ['empty', 'empty']);
}
{
  const p = D.resolveDutyPair({ info: info(), day: 1, isLeaderRow: true, leaderWage: 250 });
  assertEq('A8', '班组长行 → 产量空 / 金额 250', [p.qty.kind, p.money], ['empty', { kind: 'money', value: 250 }]);
}
assertEq('A9', '导出取值：金额/产量输出数字', [
  D.dutyCellExportValue({ kind: 'money', value: 12.5 }),
  D.dutyCellExportValue({ kind: 'qty', value: 30 }),
  D.dutyCellExportValue({ kind: 'slash' }),
  D.dutyCellExportValue({ kind: 'text', text: '计时' }),
  D.dutyCellExportValue({ kind: 'empty' }),
], [12.5, 30, '/', '计时', '']);

// ============ B. 阶段汇总带每日金额 ============
console.log('\n===== B. computeStageSummary.dailyWage =====');
const stageRecord = (over) => ({
  id: `r-${Math.random()}`, year: 2026, month: 11, day: 1, name: '张三',
  stageKey: 'phase1', position: '装袋操作工', quantity: 100, dailyWage: 20,
  isOnLeave: false, isOutsourced: false, ...over,
});
{
  const rows = MS.computeStageSummary(
    [stageRecord({ day: 1, quantity: 100, dailyWage: 20 }), stageRecord({ day: 2, quantity: 50, dailyWage: 10 })],
    { phase1: [{ name: '装袋操作工', price: 0.2, unit: '袋', perfBonus: 0, wageFormula: 'perPiece' }] },
    'phase1', 2026, 11, 'person',
  );
  assertEq('B1', '同一人两天的每日金额分开记', Array.from(rows[0].dailyWage.entries()), [[1, 20], [2, 10]]);
  assertEq('B2', '每日金额之和 = 计件工资', rows[0].totalWage, 30);
}
{
  const rows = MS.computeStageSummary(
    [stageRecord({ day: 1, position: '装袋操作工', dailyWage: 20 }), stageRecord({ day: 1, position: '移库转运', dailyWage: 5, quantity: 1 })],
    { phase1: [{ name: '装袋操作工', price: 0.2, unit: '袋', perfBonus: 0, wageFormula: 'perPiece' }, { name: '移库转运', price: 5, unit: '架', perfBonus: 0, wageFormula: 'perPiece' }] },
    'phase1', 2026, 11, 'person',
  );
  const bag = rows.find(r => r.position === '装袋操作工');
  assertEq('B3', '多岗位各自成行、各自带金额', bag.dailyWage.get(1), 20);
}

// ============ C. 采收汇总带逐岗位金额 ============
console.log('\n===== C. computeHarvestSummary.positionWage =====');
{
  const prices = {
    harvest: [
      { name: '鲜菇采收', price: 2, unit: 'kg', perfBonus: 0, wageFormula: 'perPiece' },
      { name: '鲜菇包装', price: 0.5, unit: '件', specKgPerPiece: 5, perfBonus: 0, wageFormula: 'perPiece' },
      { name: '切根包装', price: 1, unit: 'kg', perfBonus: 0, wageFormula: 'perPiece' },
    ],
  };
  const groups = [{ id: 'g1', name: '采收一组', enabledPositions: ['鲜菇采收', '鲜菇包装', '切根包装'], members: [] }];
  const base = {
    year: 2026, month: 11, day: 1, groupId: 'g1', stageKey: 'harvest',
    batchPrimaryTotalYield: 100, batchSecondaryTotalYield: 0,
    freshPackPieces: 0, freshPackSecondaryPieces: 0,
    positionYields: { 切根包装: 20 }, positionSecondaryYields: {},
    isOnLeave: false, dailyWage: 0,
  };
  const recs = [
    { ...base, id: 'h1', name: '张三', position: '鲜菇采收' },
    { ...base, id: 'h2', name: '李四', position: '鲜菇采收' },
  ];
  const rows = MS.computeHarvestSummary(recs, prices, 2026, 11, groups);
  const zs = rows.find(r => r.name === '张三');
  assertEq('C1', '鲜菇采收 50kg × 2元 = 100 元', zs.positionWage.get(1)['鲜菇采收'], 100);
  assertEq('C2', '切根包装 10kg × 1元 = 10 元', zs.positionWage.get(1)['切根包装'], 10);
  assertEq('C3', '产量与金额同源（鲜菇采收 50）', zs.positionQty.get(1)['鲜菇采收'], 50);
}

// ============ D. 阶段表导出结构 ============
console.log('\n===== D. buildStageSheet 两行表头 + 双列 =====');
{
  const rows = [{
    name: '张三', position: '装袋操作工', price: 0.2, unit: '袋',
    dailyQuantity: new Map([[1, 100], [2, 50]]),
    dailyWage: new Map([[1, 20], [2, 10]]),
    totalQuantity: 150, totalWage: 30,
  }];
  const sheet = MS.buildStageSheet('phase1', rows, 2026, 11, new Map([['张三', true]]), '第一阶段', []);
  assertEq('D1', '表头第 1 行日期 + 第 2 行「产量/金额」',
    [sheet.data[0][6], sheet.data[1][6], sheet.data[1][7]], ['1号', '产量', '金额']);
  assertEq('D2', '表头日期跨 2 列合并', sheet.merges.some(m => m.startRow === 0 && m.startCol === 6 && m.endCol === 7), true);
  assertEq('D3', '固定 6 列跨两行合并', sheet.merges.filter(m => m.endRow === 1).length >= 7, true);
  const r = sheet.data[2];
  assertEq('D4', '1号：产量 100 / 金额 20', [r[6], r[7]], [100, 20]);
  assertEq('D5', '2号：产量 50 / 金额 10', [r[8], r[9]], [50, 10]);
  assertEq('D6', '末列仍是计件工资 30', r[r.length - 1], 30);
  assertEq('D7', '冻结前 6 列 + 2 行表头', sheet.freeze, { xSplit: 6, ySplit: 2 });
  assertEq('D8', '表头行索引 [0,1]', sheet.headerRowIndices, [0, 1]);
  const total = sheet.data[sheet.data.length - 1];
  assertEq('D9', '合计行每日产量/金额成对', [total[6], total[7], total[8], total[9]], [100, 20, 50, 10]);
}

// ============ E. 采收表导出结构 ============
console.log('\n===== E. buildHarvestSheet 多岗位单价 + 双列 =====');
{
  const positions = ['鲜菇采收', '鲜菇包装', '切根包装'];
  const positionInfos = [
    { name: '鲜菇采收', price: 2, unit: 'kg' },
    { name: '鲜菇包装', price: 0.5, unit: '件' },
    { name: '切根包装', price: 1, unit: 'kg' },
  ];
  const rows = [{
    name: '张三', position: '鲜菇采收', price: 2,
    dailyYield: new Map([[1, 55]]),
    positionQty: new Map([[1, { 鲜菇采收: 50, 鲜菇包装: 1, 切根包装: 10 }]]),
    positionWage: new Map([[1, { 鲜菇采收: 100, 鲜菇包装: 0.5, 切根包装: 10 }]]),
    totalWage: 110.5,
  }];
  const sheet = MS.buildHarvestSheet(rows, 2026, 11, [], [], positions, undefined, positionInfos);
  // 固定区 = 序号/姓名/岗位 + 3 单价 + 个人总产量 = 7 列（索引 0..6）
  assertEq('E1', '单价区三列表头（原单价改名鲜菇采收单价）',
    [sheet.data[0][3], sheet.data[0][4], sheet.data[0][5]],
    ['鲜菇采收单价(元/kg)', '鲜菇包装单价(元/件)', '切根包装单价(元/kg)']);
  assertEq('E2', '第 3 列仍是个人当月总产量', sheet.data[0][6], '个人当月总产量(kg)');
  assertEq('E3', '日期第 1 行在前 7 列之后 + 第 2 行 3 产量 + 3 金额',
    [sheet.data[0][7], sheet.data[1][7], sheet.data[1][8], sheet.data[1][9], sheet.data[1][10], sheet.data[1][12]],
    ['1号', '鲜菇采收', '鲜菇包装', '切根包装', '鲜菇采收金额', '切根包装金额']);
  assertEq('E4', '每日跨 6 列合并', sheet.merges.some(m => m.startRow === 0 && m.startCol === 7 && m.endCol === 12), true);
  const r = sheet.data[2];
  assertEq('E5', '行内 1 号：三岗位产量', [r[7], r[8], r[9]], [50, 1, 10]);
  assertEq('E6', '行内 1 号：三岗位金额', [r[10], r[11], r[12]], [100, 0.5, 10]);
  assertEq('E7', '冻结前 7 列 + 2 行表头', sheet.freeze, { xSplit: 7, ySplit: 2 });
}
{
  // 新增岗位 → 自动多一列
  const positions = ['鲜菇采收', '鲜菇包装', '切根包装', '新品包装'];
  const infos = [
    { name: '鲜菇采收', price: 2, unit: 'kg' },
    { name: '鲜菇包装', price: 0.5, unit: '件' },
    { name: '切根包装', price: 1, unit: 'kg' },
    { name: '新品包装', price: 3, unit: '箱' },
  ];
  const sheet = MS.buildHarvestSheet([], 2026, 11, [], [], positions, undefined, infos);
  assertEq('E8', '新增岗位自动追加单价列', sheet.data[0][6], '新品包装单价(元/箱)');
  // 4 岗位 → 固定区 3+4+1 = 8 列，每日从第 9 列（索引 8）开始，共 8 列
  assertEq('E9', '每日 4 岗位 → 8 列（4 产量 + 4 金额）',
    [sheet.data[1][8], sheet.data[1][11], sheet.data[1][12], sheet.data[1][15]],
    ['鲜菇采收', '新品包装', '鲜菇采收金额', '新品包装金额']);
}

// ============ F. 页面接线 ============
// 2026-11-24 修订：用户回访确认「金额列只放导出文件、页面恢复上一版单列」，
// F1/F2/F4/F5/F7 改为断言「页面单列 + 导出双列」，页面结构细节见 qa-1124-page-single-column.cjs。
console.log('\n===== F. 页面结构 =====');
const src = read('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
const harvestSrc = read('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');
assertTrue('F1', '阶段表页面恢复单列（resolveDutyCell）',
  src.includes('const cell = resolveDutyCell({') && src.includes('qty: r.dailyQuantity.get(day),'));
assertTrue('F2', '阶段表页面表头单行（无 产量/金额 子表头）',
  !src.includes('>产量</TableHead>') && src.includes('className="w-16 text-center border-l border-border">{d + 1}号</TableHead>'));
assertTrue('F3', '采收表单价区按岗位渲染',
  src.includes('{p.name}单价(元/{p.unit})') && src.includes('positions.map(p => ('));
assertTrue('F4', '采收表页面每日 N 列（仅岗位产量），金额列只在导出',
  src.includes('colSpan={posCount} className="text-center border-l border-border"')
    && !src.includes('colSpan={posCount * 2}')
    && src.includes('headerRow2.push(`${pos}金额`)'));
assertTrue('F5', '采收表岗位金额仍取 positionWage（供导出）',
  src.includes('const dayWage = r.positionWage?.get(d);')
    && src.includes('positionWage: positionWageByKey.get('));
assertTrue('F6', '采收汇总必须传 harvestGroups',
  src.includes('computeHarvestSummary(records, prices, year, month, harvestGroups)'));
assertTrue('F7', '班组长行固定占位列随岗位数扩展（fixedDash）',
  src.includes('length: 2 + fixedDash') && src.includes('fixedDash={posCount}'));
assertTrue('F8', '总工资核算明细导出也传岗位单价元信息',
  read('src/pages/TotalWagePage/wageDetailExport.ts').includes('harvestPositionInfos,'));
assertTrue('F9', '采收页原有「岗位产量汇总」小表保留', src.includes('岗位产量汇总（日，组级合计）'));

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  console.log('\n失败明细：');
  fails.forEach(f => console.log(' - ' + f));
  process.exit(1);
}
