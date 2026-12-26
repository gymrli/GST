/**
 * 工程师自测脚本：搔菌日期/数量顺延匹配 + 预计采菇日期锚定实际搔菌日（2026-09-20，task #22）
 *
 * 验证口径（用户拍板「顺延且不重复占用」）：
 *   每行搔菌候选起点 = 接种日 + 73（不变）；从起点向后找第一个「该日 phase3 产量 > 0
 *   且未被更早接种行占用」的日子 = 实际搔菌日；候选耗尽回退（搔菌日期 = 接种日 + 73、数量 0）；
 *   预计采菇日期 = 实际搔菌日 + 28；实际采收 = 新采菇日 harvestDailyValue；预计采收不变。
 *
 * 打包命令（真实实现，非镜像重写，脚本内自动执行）：
 *   npx esbuild src/services/planChain.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/eng_planChain.cjs
 * 运行：node docs/eng-0920-scratch-align-verify.cjs
 * 退出码：0 = 全部通过；1 = 有断言失败。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');
const SNAP = process.env.SNAPSHOT_PATH || path.join(WB, 'tmp_snapshot.json');

// ---- esbuild 打包真实实现（planChain 含全部依赖链） ----
const bundleOut = path.join(WB, 'eng_planChain.cjs');
execSync(
  `npx esbuild src/services/planChain.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile="${bundleOut}"`,
  { cwd: ROOT, stdio: 'inherit' },
);

// ---- localStorage 垫片（供 stagePiecework 的 load/save 走真实实现） ----
const __ls = {};
global.localStorage = {
  getItem: (k) => (k in __ls ? __ls[k] : null),
  setItem: (k, v) => { __ls[k] = String(v); },
  removeItem: (k) => { delete __ls[k]; },
  clear: () => { for (const k of Object.keys(__ls)) delete __ls[k]; },
};

const plan = require(bundleOut);
const { calcDailyProductionRows } = plan;

// ---- 快照解析（与 docs/qa-0920-month-dryrate-verify.cjs 同手法） ----
const parseMaybe = (x) => (typeof x === 'string' ? JSON.parse(x) : x);
const raw = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
const dataRows = Array.isArray(raw.data) ? raw.data : raw;
const pick = (t) => { const h = dataRows.find((r) => r && r.data_type === t); return h ? parseMaybe(h.payload) : undefined; };
const records = pick('stage_piecework_records') || [];
const qtyMap = pick('stage_piecework_default_quantities') || {};
const snapshot = { stagePieceworkRecords: records, defaultQuantities: qtyMap, dryingRates: pick('stage_drying_rates') || {}, roomCards: {} };
console.log(`[快照] records=${records.length} 行, defaultQuantities=${Object.keys(qtyMap).length} 键`);

// ---- 工具：日期加 N 天（'YYYY-MM-DD' → 'YYYY-MM-DD'，本地时区纯日期运算） ----
function addDaysKey(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); }
  catch (e) { results.push({ name, pass: false, err: e.message }); }
}

// ================= 期望表（team-lead 手算，2026 年 6 月视图 25 行） =================
// 接种日 → 期望搔菌日(数量)
const EXP_JUNE = {
  '2026-06-02': ['2026-08-15', 51142],
  '2026-06-03': ['2026-08-17', 41961],
  '2026-06-04': ['2026-08-18', 37139],
  '2026-06-05': ['2026-08-19', 41672],
  '2026-06-07': ['2026-08-21', 42258],
  '2026-06-08': ['2026-08-23', 41846],
  '2026-06-09': ['2026-08-24', 42150],
  '2026-06-10': ['2026-08-25', 43195],
  '2026-06-11': ['2026-08-27', 41746],
  '2026-06-12': ['2026-08-28', 41640],
  '2026-06-13': ['2026-08-29', 41739],
  '2026-06-14': ['2026-08-30', 28005],
  '2026-06-16': ['2026-08-31', 49332],
  '2026-06-17': ['2026-09-02', 41607],
  '2026-06-18': ['2026-09-03', 41774],
  '2026-06-19': ['2026-09-09', 41815],
  '2026-06-20': ['2026-09-10', 27675],
  '2026-06-21': ['2026-09-11', 41723],
  '2026-06-23': ['2026-09-12', 41707],
  '2026-06-24': ['2026-09-13', 41732],
  '2026-06-25': ['2026-09-15', 41744],
  '2026-06-26': ['2026-09-16', 41825],
  '2026-06-27': ['2026-09-18', 41709],
  '2026-06-28': ['2026-09-09', 0],   // 回退：搔菌日 = 接种+73，数量 0
  '2026-06-30': ['2026-09-11', 0],   // 回退
};

// ================= A. 2026-06 视图逐行断言 =================
console.log('\n=== A. calcDailyProductionRows(2026, 6) 顺延匹配逐行断言 ===');
const dp6 = calcDailyProductionRows(snapshot, 2026, 6);
console.log('接种日       | 搔菌日     | 搔菌数量 | 采菇日     | 预计采收kg | 实际采收kg');
for (const r of dp6.rows) {
  console.log(
    `${r.inoculationDate} | ${r.scratchDate} | ${String(r.scratchQty).padStart(8)} | ${r.harvestDate} | ${r.expectedKg.toFixed(2).padStart(10)} | ${r.actualHarvestKg.toFixed(2)}`,
  );
}

check('A1 行数 = 25', () => assert.strictEqual(dp6.rows.length, 25, `实际 ${dp6.rows.length}`));
check('A2 totalBags = 925473（未变）', () => assert.strictEqual(dp6.totalBags, 925473, `实际 ${dp6.totalBags}`));
check('A3 逐行搔菌日/搔菌数量 与期望表一致', () => {
  for (const r of dp6.rows) {
    const exp = EXP_JUNE[r.inoculationDate];
    assert.ok(exp, `出现非期望接种行 ${r.inoculationDate}`);
    assert.strictEqual(r.scratchDate, exp[0], `${r.inoculationDate} 搔菌日 ${r.scratchDate} vs 期望 ${exp[0]}`);
    assert.strictEqual(r.scratchQty, exp[1], `${r.inoculationDate} 搔菌数量 ${r.scratchQty} vs 期望 ${exp[1]}`);
  }
});
check('A4 每行采菇日 = 实际搔菌日 + 28（回退行同样 = 搔菌日 + 28）', () => {
  for (const r of dp6.rows) {
    assert.strictEqual(r.harvestDate, addDaysKey(r.scratchDate, 28), `${r.inoculationDate} 采菇日 ${r.harvestDate} != ${r.scratchDate}+28`);
  }
});
check('A5 回退行（6/28、6/30）搔菌日 = 接种+73 且数量 0、采菇日 = 接种+101', () => {
  for (const ino of ['2026-06-28', '2026-06-30']) {
    const r = dp6.rows.find((x) => x.inoculationDate === ino);
    assert.ok(r, `缺回退行 ${ino}`);
    assert.strictEqual(r.scratchDate, addDaysKey(ino, 73), `${ino} 搔菌日 ${r.scratchDate} != 接种+73`);
    assert.strictEqual(r.scratchQty, 0, `${ino} 搔菌数量 ${r.scratchQty} != 0`);
    assert.strictEqual(r.harvestDate, addDaysKey(ino, 101), `${ino} 采菇日 ${r.harvestDate} != 接种+101`);
  }
});
check('A6 8/13(41086) 及更早 7 月记录日未被消费（不回溯分配）', () => {
  const used = new Set(dp6.rows.map((r) => r.scratchDate));
  assert.ok(!used.has('2026-08-13'), '8/13 被误占用');
  for (const r of dp6.rows) {
    assert.ok(r.scratchDate >= '2026-08-15', `${r.inoculationDate} 搔菌日 ${r.scratchDate} 早于首个候选 8/15`);
  }
});
check('A7 不重复占用：所有行搔菌日互不相同（非回退）', () => {
  const dates = dp6.rows.filter((r) => r.scratchQty > 0).map((r) => r.scratchDate);
  assert.strictEqual(new Set(dates).size, dates.length, `有重复占用：${dates.join(',')}`);
});
check('A8 totalScratchQty = 947136（23 个非零值之和）且 = 行和', () => {
  const sum = dp6.rows.reduce((a, r) => a + r.scratchQty, 0);
  assert.strictEqual(dp6.totalScratchQty, 947136, `totalScratchQty ${dp6.totalScratchQty}`);
  assert.strictEqual(sum, 947136, `行和 ${sum}`);
});
check('A9 每行预计采收 = 接种数量 × 0.793（不受顺延影响）', () => {
  for (const r of dp6.rows) {
    assert.ok(Math.abs(r.expectedKg - Number((r.qtyBags * 0.793).toFixed(2))) < 1e-9, `${r.inoculationDate} expectedKg ${r.expectedKg}`);
  }
});
check('A10 实际采收（kg）均有限数值（非 NaN）', () => {
  for (const r of dp6.rows) assert.ok(Number.isFinite(r.actualHarvestKg), `${r.inoculationDate} actualHarvestKg=${r.actualHarvestKg}`);
});

// ================= B. 2026-09 视图回退实测（phase3 无未来记录 → 全部回退） =================
console.log('\n=== B. calcDailyProductionRows(2026, 9) 回退实测 ===');
const dp9 = calcDailyProductionRows(snapshot, 2026, 9);
console.log(`  9月：rows=${dp9.rows.length} totalBags=${dp9.totalBags} totalScratchQty=${dp9.totalScratchQty}`);
check('B1 行数 = 15', () => assert.strictEqual(dp9.rows.length, 15, `实际 ${dp9.rows.length}`));
check('B2 totalBags = 704928（未变）', () => assert.strictEqual(dp9.totalBags, 704928, `实际 ${dp9.totalBags}`));
check('B3 全部行回退：搔菌日 = 接种+73、搔菌数量 = 0、totalScratchQty = 0', () => {
  for (const r of dp9.rows) {
    assert.strictEqual(r.scratchDate, addDaysKey(r.inoculationDate, 73), `${r.inoculationDate} 搔菌日 ${r.scratchDate} != 接种+73`);
    assert.strictEqual(r.scratchQty, 0, `${r.inoculationDate} 搔菌数量 ${r.scratchQty} != 0`);
    assert.strictEqual(r.harvestDate, addDaysKey(r.inoculationDate, 101), `${r.inoculationDate} 采菇日 ${r.harvestDate} != 接种+101`);
  }
  assert.strictEqual(dp9.totalScratchQty, 0, `totalScratchQty ${dp9.totalScratchQty}`);
});
check('B4 9月 totalExpectedKg = Σ(接种数量×0.793)（未变）', () => {
  const s = Number(dp9.rows.reduce((a, r) => a + r.qtyBags * 0.793, 0).toFixed(2));
  assert.ok(Math.abs(dp9.totalExpectedKg - s) < 0.01, `totalExpectedKg ${dp9.totalExpectedKg} vs ${s}`);
});

// ================= C. 合成边界：分配状态调用内独立 / 调休跳过 / 框归一 =================
console.log('\n=== C. 合成边界 ===');
const mkP = (o) => Object.assign({ stageKey: 'phase2', year: 2026, month: 5, day: 11, quantity: 0, unit: '袋', isOnLeave: false, dailyWage: 0 }, o);
check('C1 两行抢同批候选：先到先得，后者顺延或回退（调用内排队）', () => {
  const synth = {
    defaultQuantities: {},
    stagePieceworkRecords: [
      mkP({ day: 10, quantity: 100 }),                                            // 接种 5/10 → 起点 7/22
      mkP({ day: 11, quantity: 100 }),                                            // 接种 5/11 → 起点 7/23
      mkP({ stageKey: 'phase3', year: 2026, month: 7, day: 23, quantity: 500 }),  // 仅 7/23 一个候选日
    ],
    dryingRates: {},
  };
  const dp = calcDailyProductionRows(synth, 2026, 5);
  assert.strictEqual(dp.rows.length, 2);
  const r10 = dp.rows.find((r) => r.inoculationDate === '2026-05-10');
  const r11 = dp.rows.find((r) => r.inoculationDate === '2026-05-11');
  assert.strictEqual(r10.scratchDate, '2026-07-23', `5/10 搔菌日 ${r10.scratchDate}`);
  assert.strictEqual(r10.scratchQty, 500);
  assert.strictEqual(r11.scratchDate, '2026-07-23', `5/11 应回退为接种+73=${addDaysKey('2026-05-11', 73)}`);
  assert.strictEqual(r11.scratchQty, 0, '候选已被 5/10 行占用，5/11 应回退数量 0');
});
check('C2 起点之前更早记录日不回溯（只向后顺延）', () => {
  const synth = {
    defaultQuantities: {},
    stagePieceworkRecords: [
      mkP({ day: 11, quantity: 100 }),                                            // 接种 5/11 → 起点 7/23
      mkP({ stageKey: 'phase3', year: 2026, month: 7, day: 22, quantity: 300 }),  // 7/22（早于起点）
      mkP({ stageKey: 'phase3', year: 2026, month: 7, day: 24, quantity: 400 }),  // 7/24
    ],
    dryingRates: {},
  };
  const r = calcDailyProductionRows(synth, 2026, 5).rows[0];
  assert.strictEqual(r.scratchDate, '2026-07-24', `搔菌日 ${r.scratchDate}（不应回溯到 7/22）`);
  assert.strictEqual(r.scratchQty, 400);
});
check('C3 搔菌日落在更早月份的记录日也可被消费（跨月候选）', () => {
  const synth = {
    defaultQuantities: {},
    stagePieceworkRecords: [
      mkP({ day: 1, quantity: 100 }),                                             // 接种 5/1 → 起点 7/13
      mkP({ stageKey: 'phase3', year: 2026, month: 7, day: 13, quantity: 600 }),
    ],
    dryingRates: {},
  };
  const r = calcDailyProductionRows(synth, 2026, 5).rows[0];
  assert.strictEqual(r.scratchDate, '2026-07-13');
  assert.strictEqual(r.scratchQty, 600);
  assert.strictEqual(r.harvestDate, '2026-08-10', `采菇日 ${r.harvestDate}`);
});
check('C4 phase3 isOnLeave 记录日不作为候选', () => {
  const synth = {
    defaultQuantities: {},
    stagePieceworkRecords: [
      mkP({ day: 11, quantity: 100 }),
      mkP({ stageKey: 'phase3', year: 2026, month: 7, day: 23, quantity: 800, isOnLeave: true }),
    ],
    dryingRates: {},
  };
  const r = calcDailyProductionRows(synth, 2026, 5).rows[0];
  assert.strictEqual(r.scratchQty, 0, `搔菌数量 ${r.scratchQty}（调休日不候选，应回退 0）`);
  assert.strictEqual(r.scratchDate, addDaysKey('2026-05-11', 73));
});

// ================= 汇总 =================
const failed = results.filter((r) => !r.pass);
console.log(`\n========== 结果：${results.length - failed.length}/${results.length} 通过 ==========`);
if (failed.length) {
  console.log('失败项：');
  for (const f of failed) console.log(`  FAIL  ${f.name}\n        ${f.err}`);
  process.exit(1);
}
process.exit(0);
