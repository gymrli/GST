/**
 * QA：鲜菇采收「当日汇总」徽章（2026-10-20）
 *
 * 需求：把「当日鲜菇包装 / 当日鲜菇包装计件人工 / 当日合计采收人工」展示到
 *       工具栏「当日合计采菇」右侧。
 *
 * 这组数字原先只在**组头部**（组级），翻到工具栏看不到当日整体口径。
 * 新增 `computeHarvestDaySummary()` 纯函数做日级汇总，口径要点：
 *   ① 件数按组取第一条（`freshPackPieces` 是组级共享，逐行累加会翻倍）；
 *   ② 人工按姓名去重（当日可能有人跨组，工具栏本身就有「跨组重复人员」告警）；
 *   ③ 排除请假人员（与组头部「合计采收人工」的 !isOnLeave 一致）；
 *   ④ 未配置规格时重量按 0（界面显示「—」）。
 *
 * 运行：node docs/qa-1020-harvest-day-summary.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1020hs-'));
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

// ============ 0. 环境准备 ============
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(entryFile, `export { computeHarvestDaySummary } from '@/data/stagePiecework';`, 'utf8');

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

const { computeHarvestDaySummary } = require(bundlePath);

/** 造一行采收记录（默认在岗、计入包装工资） */
function row(name, extra = {}) {
  return {
    id: `r_${name}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    isOnLeave: false,
    freshPackAffectsWage: true,
    freshPackPieces: 0,
    ...extra,
  };
}
/** 造一个组：packPieces 写进每一行（模拟组级共享存储） */
function group(names, packPieces, opts = {}) {
  return names.map((n) =>
    row(n, { freshPackPieces: packPieces, ...(opts[n] || {}) })
  );
}

// ============ A. 基本口径 ============
const a1 = computeHarvestDaySummary([group(['张三', '李四'], 10)], 0.5);
assertEq('A1', '单组：件数取组级共享值', a1.pieces, 10);
assertEq('A2', '单组：重量 = 件数 × 规格', a1.packWeightKg, 5);
assertEq('A3', '单组：采收人工 = 在岗人数', a1.harvestLaborCount, 2);
assertEq('A4', '单组：包装计件人工 = 在岗人数', a1.packLaborCount, 2);

// ============ B. 组级共享不翻倍（关键） ============
const b1 = computeHarvestDaySummary([group(['甲', '乙', '丙'], 10)], 1);
assertEq('B1', '一组 3 行共享 10 件 → 仍算 10 件（不能累加成 30）', b1.pieces, 10);

// ============ C. 多组累加 ============
const c1 = computeHarvestDaySummary([group(['甲', '乙'], 10), group(['丙'], 5)], 2);
assertEq('C1', '多组件数相加', c1.pieces, 15);
assertEq('C2', '多组重量按总件数算', c1.packWeightKg, 30);
assertEq('C3', '多组采收人工相加', c1.harvestLaborCount, 3);

// ============ D. 跨组重复人员按姓名去重 ============
const d1 = computeHarvestDaySummary([group(['张三', '李四'], 4), group(['张三', '王五'], 6)], 1);
assertEq('D1', '张三跨两组 → 采收人工只算 1 人', d1.harvestLaborCount, 3);
assertEq('D2', '包装计件人工同样去重', d1.packLaborCount, 3);
assertEq('D3', '件数仍按组累加（4+6）', d1.pieces, 10);

// ============ E. 请假人员排除 ============
const e1 = computeHarvestDaySummary(
  [group(['张三', '李四', '王五'], 6, { 李四: { isOnLeave: true } })],
  1
);
assertEq('E1', '请假人员不计入采收人工', e1.harvestLaborCount, 2);
assertEq('E2', '请假人员不计入包装计件人工', e1.packLaborCount, 2);

// ============ F. 「影响个人工资」取消勾选 ============
const f1 = computeHarvestDaySummary(
  [group(['张三', '李四'], 8, { 李四: { freshPackAffectsWage: false } })],
  1
);
assertEq('F1', '不算包装工资的人 → 不计入包装计件人工', f1.packLaborCount, 1);
assertEq('F2', '但仍计入采收人工（人还在采收）', f1.harvestLaborCount, 2);
assertEq('F3', '件数不受影响', f1.pieces, 8);

// ============ G. 规格未配置 ============
const g1 = computeHarvestDaySummary([group(['张三'], 10)], 0);
assertEq('G1', '未配置规格 → 重量为 0（界面显示「—」）', g1.packWeightKg, 0);
assertEq('G2', '件数仍照算', g1.pieces, 10);
const g2 = computeHarvestDaySummary([group(['张三'], 10)], -1);
assertEq('G3', '负规格按 0 处理', g2.packWeightKg, 0);
const g3 = computeHarvestDaySummary([group(['张三'], 10)], NaN);
assertEq('G4', 'NaN 规格按 0 处理', g3.packWeightKg, 0);

// ============ H. 边界 ============
const h1 = computeHarvestDaySummary([], 1);
assertEq('H1', '空数据 → 全 0', [h1.pieces, h1.packWeightKg, h1.packLaborCount, h1.harvestLaborCount], [0, 0, 0, 0]);
const h2 = computeHarvestDaySummary([[]], 1);
assertEq('H2', '空组跳过（不取 rows[0]）', h2.pieces, 0);
const h3 = computeHarvestDaySummary([group(['', '  '], 5)], 1);
assertEq('H3', '空姓名不计数', h3.harvestLaborCount, 0);
assertEq('H4', '空姓名仍不影响到件数', h3.pieces, 5);
const h5 = computeHarvestDaySummary([group(['张三'], -3)], 1);
assertEq('H5', '负件数归零', h5.pieces, 0);
const h6 = computeHarvestDaySummary([group(['张三'], 3.7)], 1);
assertEq('H6', '小数件数向下取整', h6.pieces, 3);

// ============ I. 落盘核验（接入点） ============
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const table = read('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');
const data = read('src/data/stagePiecework.ts');

assert('I1', '纯函数已导出', /export function computeHarvestDaySummary\(/.test(data), '未找到');
assert('I2', '数据侧口径注释说明「按组取第一条」', /件数按组取第一条/.test(data), '缺少注释');
assert('I3', '表格页已引用纯函数', /computeHarvestDaySummary\(dayRecordsByGroup\.values\(\)/.test(table), '未接入');
const idxTotal = table.indexOf('当日合计采菇：');
const idxPack = table.indexOf('当日鲜菇包装：');
assert(
  'I4',
  '工具栏在「当日合计采菇」之后渲染三个徽章',
  idxTotal >= 0 && idxPack > idxTotal && idxPack - idxTotal < 2000,
  `位置异常：合计=${idxTotal}，包装=${idxPack}`
);
assert('I5', '显示「当日鲜菇包装计件人工」', /当日鲜菇包装计件人工：/.test(table), '未找到');
assert('I6', '显示「当日合计采收人工」', /当日合计采收人工：/.test(table), '未找到');
assert(
  'I7',
  '未配置规格时显示「—」',
  /packWeightKg > 0 \? `\$\{dailyHarvestSummary\.packWeightKg\.toFixed\(2\)\} kg` : '—'/.test(table),
  '未找到降级显示'
);
assert(
  'I8',
  '组头部三个徽章保留（组级明细不丢）',
  /当日鲜菇包装：\{packWeightKg > 0/.test(table),
  '组级徽章被误删'
);

// ============ 汇总 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id.padEnd(5)} ${r.name}${r.pass ? '' : ' —— ' + r.detail}`);
}
console.log(`\n通过 ${passed}/${results.length}`);
if (failed.length) {
  console.log(`失败项：${failed.map((f) => f.id).join(', ')}`);
  process.exitCode = 1;
}
