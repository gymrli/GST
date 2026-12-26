/**
 * 修复校验脚本：当月综合烘干率 + 每日生产表新增两列（2026-09-20 修订）
 *
 * 目的：用【真实实现】（esbuild 打包产物，非镜像重写）+ 线上真实快照，验证：
 *   A) 当月综合烘干率 getMonthDryingRate：
 *      同月取最大 day；当月无 → 逐月向前追溯（上限 24 月）；均无 → 默认 11.29%。
 *   B) calcMonitorProductionStats：lrDry = 采收量 × 当月综合烘干率。
 *      2026-09 月模式 ≈ 44,347.14；2026-09-18 日模式 ≈ 1,240.11；8 月 = 8 月采收合计 × 11.29%。
 *   C) calcDailyProductionRows(2026,9)：15 行不增减；新增字段 scratchQty / actualHarvestKg
 *      有值；合计行 = 行和。
 *
 * 运行（WorkBuddy 内置 node）：
 *   1) 抓快照：
 *      curl -s "http://127.0.0.1/api/data/latest?user_id=1" -o .workbuddy/tmp_snapshot.json
 *   2) 用 esbuild 打包真实实现（不重写镜像）：
 *      node_modules/.bin/esbuild src/data/stagePiecework.ts --bundle --format=cjs \
 *        --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/tmp_stagePiecework.cjs
 *      node_modules/.bin/esbuild src/services/monitorStats.ts --bundle --format=cjs \
 *        --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/tmp_monitorStats.cjs
 *      node_modules/.bin/esbuild src/services/planChain.ts --bundle --format=cjs \
 *        --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/tmp_planChain.cjs
 *   3) 运行本脚本：
 *      node docs/bugfix-0920-dry-rate-and-cols-check.cjs
 *
 * 退出码：0 = 全部命中；1 = 有断言失败。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SNAPSHOT_PATH = process.env.SNAPSHOT_PATH || path.join(ROOT, '.workbuddy', 'tmp_snapshot.json');
const B_STAGE = process.env.B_STAGE || path.join(ROOT, '.workbuddy', 'tmp_stagePiecework.cjs');
const B_STATS = process.env.B_STATS || path.join(ROOT, '.workbuddy', 'tmp_monitorStats.cjs');
const B_CHAIN = process.env.B_CHAIN || path.join(ROOT, '.workbuddy', 'tmp_planChain.cjs');

// ---- 加载真实实现（esbuild 打包产物，非镜像重写） ----
for (const [p, label] of [[B_STAGE, 'stagePiecework'], [B_STATS, 'monitorStats'], [B_CHAIN, 'planChain']]) {
  if (!fs.existsSync(p)) {
    console.error(`[FATAL] 缺少真实实现打包产物（${label}）：${p}`);
    process.exit(1);
  }
}
const stage = require(B_STAGE);
const statsSvc = require(B_STATS);
const chain = require(B_CHAIN);
const { getMonthDryingRate, getStoredMonthDryingRate, DEFAULT_DRYING_RATE_PERCENT } = stage;
const { calcMonitorProductionStats } = statsSvc;
const { calcDailyProductionRows } = chain;
for (const [fn, name] of [
  [getMonthDryingRate, 'getMonthDryingRate'],
  [getStoredMonthDryingRate, 'getStoredMonthDryingRate'],
  [calcMonitorProductionStats, 'calcMonitorProductionStats'],
  [calcDailyProductionRows, 'calcDailyProductionRows'],
]) {
  if (typeof fn !== 'function') {
    console.error(`[FATAL] 打包产物缺少导出：${name}`);
    process.exit(1);
  }
}

// ---- 加载真实快照 ----
if (!fs.existsSync(SNAPSHOT_PATH)) {
  console.error(`[FATAL] 缺少快照：${SNAPSHOT_PATH}`);
  process.exit(1);
}
const snapRaw = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
const snapRows = Array.isArray(snapRaw.data) ? snapRaw.data : snapRaw;
const pick = (type) => {
  const hit = snapRows.find((r) => r && r.data_type === type);
  return hit ? hit.payload : undefined;
};
const snapshot = {
  stagePieceworkRecords: pick('stage_piecework_records') || [],
  defaultQuantities: pick('stage_piecework_default_quantities') || {},
  dryingRates: pick('stage_drying_rates') || {},
};
console.log(`快照：records=${snapshot.stagePieceworkRecords.length} 行，defaultQuantities=${Object.keys(snapshot.defaultQuantities).length} 键，dryingRates=${JSON.stringify(snapshot.dryingRates)}`);

let failed = 0;
const results = [];
function check(name, cond, actual, expected) {
  const ok = !!cond;
  if (!ok) failed++;
  results.push({ name, ok, actual, expected });
}
function approx(a, b, tol) { return Math.abs(a - b) <= tol; }

console.log(`\nDEFAULT_DRYING_RATE_PERCENT = ${DEFAULT_DRYING_RATE_PERCENT}`);

// ---- A) 当月综合烘干率 ----
const a1 = getMonthDryingRate({ '2026-9-19': 11.29 }, 2026, 9);
check('A1 getMonthDryingRate({2026-9-19:11.29}, 2026,9) = 11.29', Math.abs(a1 - 11.29) < 1e-9, a1, 11.29);
const a2 = getMonthDryingRate({}, 2026, 8);
check('A2 getMonthDryingRate({}, 2026,8) = 11.29（默认）', Math.abs(a2 - 11.29) < 1e-9, a2, 11.29);
const a3 = getMonthDryingRate({ '2026-7-5': 12 }, 2026, 9);
check('A3 getMonthDryingRate({2026-7-5:12}, 2026,9) = 12（跨月向前追溯）', Math.abs(a3 - 12) < 1e-9, a3, 12);
const a4 = getMonthDryingRate({ '2026-9-3': 10, '2026-9-19': 11.29 }, 2026, 9);
check('A4 getMonthDryingRate({9-3:10,9-19:11.29}, 2026,9) = 11.29（同月取最大 day）', Math.abs(a4 - 11.29) < 1e-9, a4, 11.29);
const a5 = getStoredMonthDryingRate({ '2026-9-3': 10, '2026-9-19': 11.29 }, 2026, 9);
check('A5 getStoredMonthDryingRate({9-3:10,9-19:11.29}, 2026,9) = 11.29', Math.abs(a5 - 11.29) < 1e-9, a5, 11.29);
const a6 = getStoredMonthDryingRate({}, 2026, 8);
check('A6 getStoredMonthDryingRate({}, 2026,8) = undefined（无追溯/无默认）', a6 === undefined, String(a6), 'undefined');
const a7 = getStoredMonthDryingRate({ '2026-09-19': 11.29 }, 2026, 9);
check('A7 getStoredMonthDryingRate({2026-09-19:11.29}, 2026,9) = 11.29（补零 key 容忍）', Math.abs(a7 - 11.29) < 1e-9, a7, 11.29);
const a8 = getMonthDryingRate({ '2026-09-19': 11.29 }, 2026, 9);
check('A8 getMonthDryingRate({2026-09-19:11.29}, 2026,9) = 11.29（补零 key 容忍）', Math.abs(a8 - 11.29) < 1e-9, a8, 11.29);
const a9 = getStoredMonthDryingRate({ '2026-10-5': 9 }, 2026, 1);
check('A9 getStoredMonthDryingRate({2026-10-5:9}, 2026,1) = undefined（不误配 10 月）', a9 === undefined, String(a9), 'undefined');

// ---- B) lrDry 验收基准 ----
const monthStats = calcMonitorProductionStats({ year: 2026, month: 9, snapshot });
check('B1 2026-09 月模式 lrDry ≈ 44,347.14（±0.5）', approx(monthStats.lrDry, 44347.14, 0.5), monthStats.lrDry, 44347.14);
console.log(`  ↳ 2026-09 月模式：lrHarvest=${monthStats.lrHarvest} kg，lrDry=${monthStats.lrDry} kg（= 采收 × 11.29%）`);

const dayStats = calcMonitorProductionStats({ year: 2026, month: 9, day: 18, snapshot });
check('B2 2026-09-18 日模式 lrDry ≈ 1,240.11（±0.5）', approx(dayStats.lrDry, 1240.11, 0.5), dayStats.lrDry, 1240.11);
console.log(`  ↳ 2026-09-18 日模式：lrHarvest=${dayStats.lrHarvest} kg，lrDry=${dayStats.lrDry} kg（= 当日采收 × 11.29%）`);

const augStats = calcMonitorProductionStats({ year: 2026, month: 8, snapshot });
const augExpected = Number((augStats.lrHarvest * 0.1129).toFixed(2));
check('B3 2026-08 月模式 lrDry = 8 月采收合计 × 11.29%', approx(augStats.lrDry, augExpected, 0.01), augStats.lrDry, augExpected);
console.log(`  ↳ 2026-08 月模式：lrHarvest=${augStats.lrHarvest} kg，lrDry=${augStats.lrDry} kg（期望 ${augExpected}）`);

// ---- C) 每日生产表新增两列 ----
const dp = calcDailyProductionRows(snapshot, 2026, 9);
check('C1 calcDailyProductionRows(2026,9) 15 行不增减', dp.rows.length === 15, dp.rows.length, 15);

let sumScratch = 0;
let sumActual = 0;
let scratchNonZeroRows = 0;
let actualNonZeroRows = 0;
let fieldsOk = true;
for (const r of dp.rows) {
  if (typeof r.scratchQty !== 'number' || typeof r.actualHarvestKg !== 'number') fieldsOk = false;
  sumScratch += r.scratchQty || 0;
  sumActual += r.actualHarvestKg || 0;
  if ((r.scratchQty || 0) > 0) scratchNonZeroRows++;
  if ((r.actualHarvestKg || 0) > 0) actualNonZeroRows++;
}
check('C2 每行 scratchQty / actualHarvestKg 均为 number 字段', fieldsOk, fieldsOk, true);
check('C3 totalScratchQty = Σ 行 scratchQty', dp.totalScratchQty === sumScratch, dp.totalScratchQty, sumScratch);
check(
  'C4 totalActualHarvestKg = Σ 行 actualHarvestKg（2 位小数）',
  Math.abs(dp.totalActualHarvestKg - Number(sumActual.toFixed(2))) < 1e-9,
  dp.totalActualHarvestKg,
  Number(sumActual.toFixed(2)),
);
console.log(`  ↳ 9 月 15 行：totalScratchQty=${dp.totalScratchQty}（${scratchNonZeroRows} 行 >0），totalActualHarvestKg=${dp.totalActualHarvestKg}（${actualNonZeroRows} 行 >0）`);

// ---- D) 合成数据：验证 scratchQty / actualHarvestKg 在【有数据】时正确填充（9 月搔菌/采菇日多在 10-12 月，快照无数据故实测 0） ----
const probe = calcDailyProductionRows(
  { defaultQuantities: { 'phase2|2026-9-1': 1000 }, stagePieceworkRecords: [], dryingRates: {} },
  2026, 9,
);
const row0 = probe.rows[0];
const toKey = (dateStr) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${y}-${m}-${d}`; // 与 makeDefaultQuantityKey 的 `${stageKey}|${y}-${m}-${d}`（不补零）同构
};
const hDate = row0.harvestDate.split('-').map(Number); // [y, m, d]
const synth = {
  defaultQuantities: { 'phase2|2026-9-1': 1000, [`phase3|${toKey(row0.scratchDate)}`]: 555 },
  stagePieceworkRecords: [
    { stageKey: 'harvest', groupId: 'g1', year: hDate[0], month: hDate[1], day: hDate[2], batchPrimaryTotalYield: 100, batchSecondaryTotalYield: 23.5 },
    { stageKey: 'harvest', groupId: 'g1', year: hDate[0], month: hDate[1], day: hDate[2], batchPrimaryTotalYield: 100, batchSecondaryTotalYield: 23.5 }, // 同组重复行应被去重
  ],
  dryingRates: {},
};
const dpSynth = calcDailyProductionRows(synth, 2026, 9);
check('D1 合成：scratchQty 命中搔菌日 phase3 默认产量 = 555', dpSynth.rows[0].scratchQty === 555, dpSynth.rows[0].scratchQty, 555);
check('D2 合成：actualHarvestKg = 采菇日采收记录合计（同组去重）= 123.5', Math.abs(dpSynth.rows[0].actualHarvestKg - 123.5) < 1e-9, dpSynth.rows[0].actualHarvestKg, 123.5);
console.log(`  ↳ 合成行：scratchDate=${row0.scratchDate} harvestDate=${row0.harvestDate} → scratchQty=${dpSynth.rows[0].scratchQty}，actualHarvestKg=${dpSynth.rows[0].actualHarvestKg}`);

// ---- 输出 ----
console.log('\n================ 校验结果 ================');
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  → 实测=${r.actual}`);
}
console.log(`\n合计：${results.length - failed}/${results.length} 通过`);
process.exit(failed === 0 ? 0 : 1);
