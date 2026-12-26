/**
 * QA 独立验证脚本：每日生产 v0.3.4 反馈改版（task #24，严过关）
 *
 * 覆盖三项改动：
 *   A. 预计采收换基数：expectedKg = 实际搔菌数量 × 0.793（回退行搔菌数量 0 → 0）；
 *      totalExpectedKg = Σ 行级 expectedKg（6/2 行 = 51,142 × 0.793 = 40,555.61）。
 *   B. 导出纯函数：buildDailyProductionExport(snapshot, ['2026-06','2026-09']) =
 *      40 行（6 月 25 + 9 月 15）、月份升序、月内接种日升序、数值列为 number 类型、
 *      逐行 预计采收 ≡ 搔菌数量×0.793、月合计与 calcDailyProductionRows 一致。
 *   C. 月份候选集合：listInoculationMonths = 快照 phase2 有接种数据的 distinct 年月（升序去重）；
 *      非法/重复月份输入被过滤。
 * （表格五列/实色表头为渲染层改动，由 tsc + eslint + 人工验收覆盖，脚本不涉 DOM。）
 *
 * 打包（脚本内自动执行）：
 *   npx esbuild src/services/planChain.ts --bundle --format=cjs --platform=node \
 *     --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa_export_planChain.cjs
 * 运行：node docs/qa-0920-daily-export-verify.cjs   退出码 0=全过 / 1=有失败
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');
const SNAP = path.join(WB, 'tmp_snapshot.json');

// ---- 打包真实实现 ----
const bundleOut = path.join(WB, 'qa_export_planChain.cjs');
execSync(
  `npx esbuild src/services/planChain.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile="${bundleOut}"`,
  { cwd: ROOT, stdio: 'inherit' },
);
const __ls = {};
global.localStorage = {
  getItem: (k) => (k in __ls ? __ls[k] : null),
  setItem: (k, v) => { __ls[k] = String(v); },
  removeItem: (k) => { delete __ls[k]; },
  clear: () => { for (const k of Object.keys(__ls)) delete __ls[k]; },
};
const plan = require(bundleOut);
const { calcDailyProductionRows, buildDailyProductionExport, listInoculationMonths } = plan;

// ---- 快照解析（与 qa-0920-scratch-align-verify.cjs 同构）----
const parseMaybe = (x) => (typeof x === 'string' ? JSON.parse(x) : x);
const raw = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
const dataRows = Array.isArray(raw.data) ? raw.data : raw;
const pick = (t) => { const h = dataRows.find((r) => r && r.data_type === t); return h ? parseMaybe(h.payload) : undefined; };
const records = pick('stage_piecework_records') || [];
const qtyMap = pick('stage_piecework_default_quantities') || {};
const realSnapshot = { stagePieceworkRecords: records, defaultQuantities: qtyMap, dryingRates: pick('stage_drying_rates') || {}, roomCards: {} };
console.log(`[快照] records=${records.length}, defaultQuantities keys=${Object.keys(qtyMap).length}`);

// ---- 测试框架 ----
const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); }
  catch (e) { results.push({ name, pass: false, err: e.message }); }
}

const KG = 0.793;
const round2 = (n) => Number(n.toFixed(2));

// ====================================================================
// A. 预计采收换基数（calcDailyProductionRows，2026-06）
// ====================================================================
console.log('\n=== A. 预计采收 = 实际搔菌数量 × 0.793 ===');
const R6 = calcDailyProductionRows(realSnapshot, 2026, 6);
const R9 = calcDailyProductionRows(realSnapshot, 2026, 9);

check('A1 6 月 25 行、9 月 15 行（行数回归不变）', () => {
  assert.strictEqual(R6.rows.length, 25, `6 月 ${R6.rows.length}`);
  assert.strictEqual(R9.rows.length, 15, `9 月 ${R9.rows.length}`);
});

check('A2 逐行 expectedKg ≡ scratchQty × 0.793（新基数，全月）', () => {
  for (const r of R6.rows) {
    assert.strictEqual(r.expectedKg, round2(r.scratchQty * KG),
      `${r.inoculationDate} expectedKg ${r.expectedKg} ≠ ${r.scratchQty}×0.793`);
  }
});

check('A3 6/2 行：搔菌数量 51,142 → expectedKg = 40,555.61（搔菌日 2026-08-15 不回归）', () => {
  const r2 = R6.rows.find((r) => r.inoculationDate === '2026-06-02');
  assert.ok(r2, '6/2 行缺失');
  assert.strictEqual(r2.scratchDate, '2026-08-15');
  assert.strictEqual(r2.scratchQty, 51142);
  assert.strictEqual(r2.expectedKg, round2(51142 * KG), `expectedKg ${r2.expectedKg} ≠ 40555.61`);
});

check('A4 搔菌匹配红线不回归：非回退行搔菌日互不相同、9 月 15 行全部回退（数量 0）', () => {
  const ds = R6.rows.filter((r) => r.scratchQty > 0).map((r) => r.scratchDate);
  assert.strictEqual(new Set(ds).size, ds.length, '搔菌日被重复占用');
  for (const r of R6.rows) assert.ok(r.scratchDate >= '2026-08-15', `${r.inoculationDate} 占用了更早候选日`);
  for (const r of R9.rows) {
    assert.strictEqual(r.scratchQty, 0, `${r.inoculationDate} 应回退`);
    assert.strictEqual(r.expectedKg, 0, `${r.inoculationDate} 回退行预计采收应为 0`);
  }
});

check('A5 totalExpectedKg = Σ 行级 expectedKg，且 ≈ totalScratchQty × 0.793（6 月 947,136 袋不回归）', () => {
  const sumRows = round2(R6.rows.reduce((s, r) => s + r.expectedKg, 0));
  assert.strictEqual(R6.totalExpectedKg, sumRows, `totalExpectedKg ${R6.totalExpectedKg} ≠ Σ行级 ${sumRows}`);
  assert.strictEqual(R6.totalScratchQty, 947136, `totalScratchQty ${R6.totalScratchQty} ≠ 947136`);
  assert.ok(Math.abs(R6.totalExpectedKg - R6.totalScratchQty * KG) < 0.05,
    `totalExpectedKg ${R6.totalExpectedKg} vs 947136×0.793=${round2(947136 * KG)}`);
  console.log(`  [6月] totalExpectedKg=${R6.totalExpectedKg}（旧口径 Σ接种×0.793=${round2(R6.totalBags * KG)}，已换基数）`);
});

check('A6 接种数量/totalBags 字段保留不动：6 月 totalBags = 925,473、ΣqtyBags 一致、与搔菌列解耦', () => {
  assert.strictEqual(R6.totalBags, 925473, `totalBags ${R6.totalBags}`);
  assert.strictEqual(R6.rows.reduce((s, r) => s + r.qtyBags, 0), 925473, 'Σ行级接种数量 ≠ totalBags');
  const r2 = R6.rows.find((r) => r.inoculationDate === '2026-06-02');
  assert.strictEqual(r2.qtyBags, 38742, '6/2 行接种数量（快照实测基准）');
  // 解耦验证：6/2 接种 38,742 ≠ 搔菌 51,142，且预计采收锚定搔菌数量（A3 已覆盖）
  assert.notStrictEqual(r2.qtyBags, r2.scratchQty, '6/2 行接种与搔菌数量不应相同');
});

// ====================================================================
// B. buildDailyProductionExport 多月份导出纯函数
// ====================================================================
console.log('\n=== B. buildDailyProductionExport(["2026-06","2026-09"]) ===');
const EXP = buildDailyProductionExport(realSnapshot, ['2026-06', '2026-09']);
const EXP_COLS = ['月份', '搔菌日期', '搔菌数量（袋）', '预计采菇日期', '预计采收（kg）', '实际采收（kg）'];

check('B1 总行数 40 = 6月25 + 9月15；列键与顺序正确', () => {
  assert.strictEqual(EXP.length, 40, `rows ${EXP.length}`);
  for (const row of EXP) assert.deepStrictEqual(Object.keys(row), EXP_COLS);
});

check('B2 月份升序分段：前 25 行 2026-06、后 15 行 2026-09', () => {
  assert.deepStrictEqual(EXP.slice(0, 25).map((r) => r.月份), Array(25).fill('2026-06'));
  assert.deepStrictEqual(EXP.slice(25).map((r) => r.月份), Array(15).fill('2026-09'));
});

check('B3 月内行序 = calcDailyProductionRows 行序（接种日升序），逐行六字段全等', () => {
  for (const [mm, res] of [['2026-06', R6], ['2026-09', R9]]) {
    const seg = EXP.filter((r) => r.月份 === mm);
    assert.strictEqual(seg.length, res.rows.length);
    for (let i = 0; i < seg.length; i++) {
      const e = seg[i], r = res.rows[i];
      assert.strictEqual(e.搔菌日期, r.scratchDate, `${mm}#${i} 搔菌日`);
      assert.strictEqual(e['搔菌数量（袋）'], r.scratchQty, `${mm}#${i} 搔菌数量`);
      assert.strictEqual(e.预计采菇日期, r.harvestDate, `${mm}#${i} 采菇日`);
      assert.strictEqual(e['预计采收（kg）'], r.expectedKg, `${mm}#${i} 预计采收`);
      assert.strictEqual(e['实际采收（kg）'], r.actualHarvestKg, `${mm}#${i} 实际采收`);
    }
  }
});

check('B4 数值类型：袋数为整数 number、kg 为 number（xlsx 数字单元格），日期为字符串', () => {
  for (const row of EXP) {
    assert.strictEqual(typeof row['搔菌数量（袋）'], 'number', '袋数应为 number');
    assert.ok(Number.isInteger(row['搔菌数量（袋）']), '袋数应为整数');
    assert.strictEqual(typeof row['预计采收（kg）'], 'number', '预计采收应为 number');
    assert.strictEqual(typeof row['实际采收（kg）'], 'number', '实际采收应为 number');
    assert.match(row.搔菌日期, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(row.预计采菇日期, /^\d{4}-\d{2}-\d{2}$/);
  }
});

check('B5 逐行 预计采收 ≡ 搔菌数量 × 0.793（导出面独立复算）；6/2 行 = 40,555.61', () => {
  for (const row of EXP) {
    assert.strictEqual(row['预计采收（kg）'], round2(row['搔菌数量（袋）'] * KG),
      `${row.月份} ${row.搔菌日期}`);
  }
  const r2 = EXP.find((r) => r.月份 === '2026-06' && r.搔菌日期 === '2026-08-15');
  assert.ok(r2 && r2['搔菌数量（袋）'] === 51142);
  assert.strictEqual(r2['预计采收（kg）'], 40555.61);
});

check('B6 月合计一致：导出面 Σ搔菌数量 = totalScratchQty（6 月 947,136 / 9 月 0）、Σ实际采收 = totalActualHarvestKg', () => {
  for (const [mm, res] of [['2026-06', R6], ['2026-09', R9]]) {
    const seg = EXP.filter((r) => r.月份 === mm);
    assert.strictEqual(seg.reduce((s, r) => s + r['搔菌数量（袋）'], 0), res.totalScratchQty, `${mm} 搔菌合计`);
    assert.strictEqual(round2(seg.reduce((s, r) => s + r['实际采收（kg）'], 0)), res.totalActualHarvestKg, `${mm} 实际采收合计`);
    assert.strictEqual(round2(seg.reduce((s, r) => s + r['预计采收（kg）'], 0)), res.totalExpectedKg, `${mm} 预计采收合计`);
  }
});

check('B7 入参健壮性：重复/乱序/非法月份被去重过滤，结果与规范入参全等', () => {
  const messy = buildDailyProductionExport(realSnapshot, ['2026-09', '2026-06', '2026-06', '2026-6', 'bad']);
  assert.deepStrictEqual(messy, EXP);
  assert.deepStrictEqual(buildDailyProductionExport(realSnapshot, []), []);
});

// ====================================================================
// C. listInoculationMonths 月份候选集合
// ====================================================================
console.log('\n=== C. listInoculationMonths（下载数据月份多选候选） ===');
const MONTHS = listInoculationMonths(realSnapshot);

check('C1 升序、去重、格式 YYYY-MM；包含 2026-06 与 2026-09', () => {
  for (const m of MONTHS) assert.match(m, /^\d{4}-\d{2}$/, `格式非法 ${m}`);
  assert.deepStrictEqual(MONTHS, [...new Set(MONTHS)].sort());
  assert.ok(MONTHS.includes('2026-06'), '缺 2026-06');
  assert.ok(MONTHS.includes('2026-09'), '缺 2026-09');
  console.log(`  [候选月份] ${MONTHS.join(', ')}`);
});

check('C2 与 phase2 计件记录年月集合一致（独立聚合交叉验证）', () => {
  const expect = new Set();
  for (const r of records) {
    if (r.stageKey !== 'phase2' || r.isOnLeave === true) continue;
    expect.add(`${r.year}-${String(r.month).padStart(2, '0')}`);
  }
  for (const [k, v] of Object.entries(qtyMap)) {
    const m = k.match(/^phase2\|(\d+)-(\d+)-(\d+)$/);
    if (m && v > 0) expect.add(`${m[1]}-${String(m[2]).padStart(2, '0')}`);
  }
  assert.deepStrictEqual(MONTHS, [...expect].sort());
});

check('C3 性能：两次导出全量月份调用 < 500ms（逐月 calc，纯函数无缓存依赖）', () => {
  const t = Date.now();
  buildDailyProductionExport(realSnapshot, MONTHS);
  const cost = Date.now() - t;
  console.log(`  [perf] 全月份导出 ${MONTHS.length} 个月耗时 ${cost}ms`);
  assert.ok(cost < 500, `耗时 ${cost}ms 过大`);
});

// ====================================================================
// 汇总
// ====================================================================
const failed = results.filter((r) => !r.pass);
console.log(`\n========== QA 验证结果：${results.length - failed.length}/${results.length} 通过 ==========`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL  ${f.name}\n        ${f.err}`);
  process.exit(1);
}
process.exit(0);
