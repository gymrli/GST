/**
 * QA：鲜菇采收「月度计件预览总表」每日产量口径（2026-10-20）
 *
 * 用户反馈：预览总表 / 导出文件的每日产量展示错乱，要求口径改为
 *   个人每日产量 = 个人产能 + 单人鲜菇包装(件)数 × 规格(kg/件)
 *   个人产能     = 批次一总产能 ÷ 组人数 +（未请假）批次二总产能 ÷ 未请假人数
 *   单人件数     = 组级共享件数 ÷ 参与分摊人数（取消「影响个人工资」的人不参与）
 *
 * 运行：node docs/qa-1020-harvest-yield.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1020hy-'));
const results = [];

function ok(id, name) {
  results.push({ id, name, pass: true });
}
function fail(id, name, detail) {
  results.push({ id, name, pass: false, detail });
}
function assert(id, name, cond, detail) {
  if (cond) ok(id, name);
  else fail(id, name, detail);
}
function assertEq(id, name, actual, expected) {
  assert(
    id,
    name,
    JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`
  );
}
/** 浮点近似比较（保留 2 位） */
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
globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {}, localStorage: globalThis.localStorage };

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(entryFile, `export { computeHarvestSummary } from '@/pages/StageProductionPage/sections/MonthlySummaryTable';`, 'utf8');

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

const { computeHarvestSummary } = require(bundlePath);

const YEAR = 2026;
const MONTH = 10;

/** 造一行采收记录（默认在岗、计入包装工资） */
function row(name, day, groupId, extra = {}) {
  return {
    id: `r_${groupId}_${day}_${name}`,
    stageKey: 'harvest',
    year: YEAR,
    month: MONTH,
    day,
    groupId,
    seq: 1,
    name,
    position: '鲜菇采收',
    unit: 'kg',
    hasLeave: false,
    isOnLeave: false,
    baseGroupYield: 0,
    personalYield: 0,
    overtimeTotalYield: 0,
    batchPrimaryTotalYield: 0,
    batchSecondaryTotalYield: 0,
    freshPackPieces: 0,
    freshPackAffectsWage: true,
    dailyWage: 0,
    ...extra,
  };
}

/** 组内每人一行，组级共享值写到每一行 */
function group(names, day, groupId, shared = {}, perRow = {}) {
  return names.map((n) =>
    row(n, day, groupId, { ...shared, ...(perRow[n] || {}) })
  );
}

/** 鲜菇包装岗位（harvest 阶段），带规格 */
function pricesWithSpec(spec) {
  return {
    harvest: [
      { id: 'h-main', name: '鲜菇采收', price: 0.25, unit: 'kg' },
      { id: 'h-pack', name: '鲜菇包装', price: 1.25, unit: '件', specKgPerPiece: spec },
    ],
  };
}

const byName = (rows, name) => rows.find((r) => r.name === name);
const dayOf = (rows, name, d) => byName(rows, name)?.dailyYield.get(d) ?? 0;
const totalOf = (rows, name) =>
  Array.from(byName(rows, name)?.dailyYield.values() ?? []).reduce((s, v) => s + v, 0);

// ============ A. 个人产能（不含包装） ============
{
  // 3 人组，批一 300kg，无批二、无包装
  const recs = group(['甲', '乙', '丙'], 5, 'g1', { batchPrimaryTotalYield: 300 });
  const rows = computeHarvestSummary(recs, pricesWithSpec(5), YEAR, MONTH);
  assertEq('A1', '组内每人各一行', rows.length, 3);
  assertNear('A2', '个人产能 = 批一 ÷ 组人数（300÷3）', dayOf(rows, '甲', 5), 100);
  assertNear('A3', '个人产能对组内所有人一致', dayOf(rows, '丙', 5), 100);
  assertNear('A4', '无件数时个人产量 = 个人产能（无包装折算）', totalOf(rows, '甲'), 100);
}

// ============ B. 批次二仅未请假人员参与 ============
{
  // 3 人组：批一 300、批二 60，丙请假
  const recs = group(['甲', '乙', '丙'], 6, 'g1', {
    hasLeave: true,
    batchPrimaryTotalYield: 300,
    batchSecondaryTotalYield: 60,
  }, { 丙: { isOnLeave: true } });
  const rows = computeHarvestSummary(recs, pricesWithSpec(0), YEAR, MONTH);
  assertNear('B1', '未请假：100 + 60÷2', dayOf(rows, '甲', 6), 130);
  assertNear('B2', '请假：只有批一均分（300÷3）', dayOf(rows, '丙', 6), 100);
}

// ============ C. 鲜菇包装折算（核心需求） ============
{
  // 4 人组：批一 400（人均 100）、包装 40 件、规格 5kg/件
  const recs = group(['甲', '乙', '丙', '丁'], 7, 'g1', {
    batchPrimaryTotalYield: 400,
    freshPackPieces: 40,
  });
  const rows = computeHarvestSummary(recs, pricesWithSpec(5), YEAR, MONTH);
  // 单人件数 = 40÷4 = 10，折算 10×5 = 50kg
  assertNear('C1', '个人每日产量 = 产能 100 + 单人件数 10×规格 5', dayOf(rows, '甲', 7), 150);
  assertNear('C2', '总产量按日累计（仅 1 天）', totalOf(rows, '乙'), 150);
  assertNear('C3', '合计不重复计入：4 人均 150', rows.reduce((s, r) => s + totalOf(rows, r.name), 0), 600);
}

// ============ D. 取消「影响个人工资」的人不参与分摊 ============
{
  // 4 人组，其中丁取消勾选 → 参与分摊 M = 3
  const recs = group(['甲', '乙', '丙', '丁'], 8, 'g1', {
    batchPrimaryTotalYield: 400,
    freshPackPieces: 30,
  }, { 丁: { freshPackAffectsWage: false } });
  const rows = computeHarvestSummary(recs, pricesWithSpec(5), YEAR, MONTH);
  // 参与分摊 3 人：30÷3 = 10 件 → 50kg；产能 100 → 150
  assertNear('D1', '取消勾选者不计入分摊分母（30÷3×5）', dayOf(rows, '甲', 8), 150);
  assertNear('D2', '取消勾选者只拿产能，不拿包装折算', dayOf(rows, '丁', 8), 100);
}

// ============ E. 规格未配置 ============
{
  const recs = group(['甲', '乙'], 9, 'g1', { batchPrimaryTotalYield: 200, freshPackPieces: 20 });
  const noSpec = computeHarvestSummary(recs, pricesWithSpec(0), YEAR, MONTH);
  assertNear('E1', '规格为 0 → 包装不折算进产量', dayOf(noSpec, '甲', 9), 100);
  const undef = computeHarvestSummary(recs, {
    harvest: [{ id: 'h-main', name: '鲜菇采收', price: 0.25, unit: 'kg' }],
  }, YEAR, MONTH);
  assertNear('E2', '岗位表里没有「鲜菇包装」→ 不折算', dayOf(undef, '甲', 9), 100);
  const nan = computeHarvestSummary(recs, pricesWithSpec(NaN), YEAR, MONTH);
  assertNear('E3', '规格为 NaN → 不折算', dayOf(nan, '甲', 9), 100);
  const neg = computeHarvestSummary(recs, pricesWithSpec(-5), YEAR, MONTH);
  assertNear('E4', '规格为负 → 不折算', dayOf(neg, '甲', 9), 100);
}

// ============ F. 多组 / 多日累计 ============
{
  const recs = [
    ...group(['甲', '乙'], 1, 'g1', { batchPrimaryTotalYield: 200, freshPackPieces: 10 }),
    ...group(['甲', '乙'], 2, 'g2', { batchPrimaryTotalYield: 400, freshPackPieces: 20 }),
  ];
  const rows = computeHarvestSummary(recs, pricesWithSpec(2), YEAR, MONTH);
  // 1 号：100 + 5×2 = 110；2 号：200 + 10×2 = 220
  assertNear('F1', '1 号（组1）：100 + 5件×2kg', dayOf(rows, '甲', 1), 110);
  assertNear('F2', '2 号（组2）：200 + 10件×2kg', dayOf(rows, '甲', 2), 220);
  assertNear('F3', '跨组按日累加到同一人', totalOf(rows, '甲'), 330);
  assertEq('F4', '同一人只出一行（按姓名+岗位聚合）', rows.filter((r) => r.name === '甲').length, 1);
  assertEq('F5', '同一天没有记录时该日不写值', byName(rows, '甲').dailyYield.has(3), false);
}

// ============ G. 重复行去重（展示错乱防护） ============
{
  const base = group(['甲'], 4, 'g1', { batchPrimaryTotalYield: 100 });
  const recs = [...base, { ...base[0], id: 'dup-1' }]; // 同人同日同组重复一条
  const rows = computeHarvestSummary(recs, pricesWithSpec(0), YEAR, MONTH);
  assertNear('G1', '同人同日同组重复行不翻倍（仍为 100）', dayOf(rows, '甲', 4), 100);
}

// ============ H. 组级共享值取首行（不再被后续行覆盖） ============
{
  // 首行批二有值，末行批二为 0（请假态切换后的脏数据）
  const names = ['甲', '乙'];
  const recs = [
    row('甲', 10, 'g1', { batchPrimaryTotalYield: 200, batchSecondaryTotalYield: 40 }),
    row('乙', 10, 'g1', { batchPrimaryTotalYield: 200, batchSecondaryTotalYield: 0 }),
  ];
  const rows = computeHarvestSummary(recs, pricesWithSpec(0), YEAR, MONTH);
  assertNear('H1', '批二取首行共享值，不被末行 0 覆盖', dayOf(rows, '乙', 10), 120);
  assertEq('H2', '组内两人结果一致', dayOf(rows, '甲', 10), dayOf(rows, '乙', 10));
}

// ============ I. 请假人数影响包装分摊（M 含请假但勾选者） ============
{
  // 3 人组，甲请假但仍勾选「影响个人工资」→ M 仍为 3
  const recs = group(['甲', '乙', '丙'], 11, 'g1', {
    hasLeave: true,
    batchPrimaryTotalYield: 300,
    freshPackPieces: 30,
  }, { 甲: { isOnLeave: true } });
  const rows = computeHarvestSummary(recs, pricesWithSpec(1), YEAR, MONTH);
  // 甲：100 + 10×1 = 110；乙：100 + 110
  assertNear('I1', '请假但勾选「影响个人工资」仍参与包装分摊', dayOf(rows, '甲', 11), 110);
}

// ============ J. 空数据 / 边界 ============
{
  assertEq('J1', '无记录 → 空数组', computeHarvestSummary([], pricesWithSpec(5), YEAR, MONTH), []);
  assertEq('J2', '跨月记录被过滤', computeHarvestSummary(
    [row('甲', 1, 'g1', { month: 9, batchPrimaryTotalYield: 100 })],
    pricesWithSpec(5), YEAR, MONTH,
  ), []);
  const emptyName = computeHarvestSummary(
    [row('', 1, 'g1', { batchPrimaryTotalYield: 100 })],
    pricesWithSpec(5), YEAR, MONTH,
  );
  assertEq('J3', '无姓名的占位行被跳过', emptyName.length, 0);
  const zeroYield = computeHarvestSummary(
    group(['甲'], 12, 'g1', { batchPrimaryTotalYield: 0, freshPackPieces: 0 }),
    pricesWithSpec(5), YEAR, MONTH,
  );
  assertNear('J4', '产能与件数都为 0 → 日产量 0', dayOf(zeroYield, '甲', 12), 0);
}

// ============ L. 旧岗位名归一（防止同一个人被拆成两行） ============
{
  // 历史记录叫「鲜菇采收工」，当前岗位表只有「鲜菇采收」→ 合并成一行
  const recs = [
    row('甲', 13, 'g1', { batchPrimaryTotalYield: 200, position: '鲜菇采收工' }),
    row('甲', 14, 'g1', { batchPrimaryTotalYield: 200, position: '鲜菇采收' }),
  ];
  const rows = computeHarvestSummary(recs, pricesWithSpec(5), YEAR, MONTH);
  assertEq('L1', '旧岗位名「鲜菇采收工」并入「鲜菇采收」，同一人只一行', rows.filter((r) => r.name === '甲').length, 1);
  assertEq('L2', '合并后岗位列显示当前岗位名', byName(rows, '甲').position, '鲜菇采收');
  assertNear('L3', '合并后两天的产量都算进同一人（每天 200）', totalOf(rows, '甲'), 400);
}
{
  // 用户自定义岗位「鲜菇采收工」确实存在于价格表 → 不合并
  const custom = {
    harvest: [
      { id: 'h-main', name: '鲜菇采收', price: 0.25, unit: 'kg' },
      { id: 'h-old', name: '鲜菇采收工', price: 0.3, unit: 'kg' },
      { id: 'h-pack', name: '鲜菇包装', price: 1.25, unit: '件', specKgPerPiece: 5 },
    ],
  };
  const recs = [
    row('乙', 15, 'g1', { batchPrimaryTotalYield: 200, position: '鲜菇采收工' }),
    row('乙', 16, 'g1', { batchPrimaryTotalYield: 200, position: '鲜菇采收' }),
  ];
  const rows = computeHarvestSummary(recs, custom, YEAR, MONTH);
  assertEq('L4', '价格表里确有该岗位名时不合并（尊重自定义岗位）', rows.filter((r) => r.name === '乙').length, 2);
  assertEq('L5', '自定义岗位按自身单价显示', rows.find((r) => r.name === '乙' && r.position === '鲜菇采收工')?.price, 0.3);
}

// ============ K. 源码落盘核验 ============
{
  const src = fs.readFileSync(
    path.join(root, 'src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx'),
    'utf8'
  );
  assert('K1', '个人产量公式含「单人件数 × 规格」折算', /packPieces\s*\/\s*meta\.packCount\)\s*\*\s*packSpecKg/.test(src), '未找到包装折算');
  assert('K2', '规格取自「鲜菇包装」岗位的 specKgPerPiece', /HARVEST_PACK_POSITION\)[\s\S]{0,80}specKgPerPiece/.test(src), '未从岗位读取规格');
  assert('K3', '规格非法时兜底为 0', /Number\.isFinite\(packMeta\?\.specKgPerPiece\)/.test(src), '缺少规格合法性判定');
  assert('K4', '组级共享值取当日首行（不再被后续行覆盖）', /let m = dayMeta\.get\(k\);[\s\S]{0,600}dayMeta\.set\(k, m\)/.test(src), '共享值取行逻辑不符');
  assert('K4b', '组内「人-日」去重（重复行不摊薄组人数）', /countedOnce\.has\(personKey\)/.test(src), '缺少组内人去重');
  assert('K5', '重复行去重（防翻倍）', /const seen = new Set<string>\(\)/.test(src), '缺少去重保护');
  assert('K6', '取消「影响个人工资」者不参与分摊', /r\.freshPackAffectsWage !== false\) \{\s*kg \+=/.test(src), '未排除取消勾选者');
  assert('K7', '批次二仅未请假人员参与', /!r\.isOnLeave && meta\.presentCount > 0/.test(src), '批次二口径不符');
  assert('K8', '导出与页面共用同一份 dailyYield', /buildHarvestSheet\(computeHarvestSummary/.test(src), '导出未复用汇总函数');
}

// ============ 输出 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
for (const r of results) {
  if (!r.pass) console.log(`✗ ${r.id}  ${r.name} —— ${r.detail}`);
}
console.log(`\n通过 ${passed}/${results.length}` + (failed.length ? `，失败项：${failed.map((f) => f.id).join(', ')}` : ''));
try {
  fs.rmSync(tmpDir, { recursive: true, force: true });
} catch {
  /* ignore */
}
process.exit(failed.length ? 1 : 0);
