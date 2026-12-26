/**
 * QA task #25 独立回归验证（严过关，2026-09-20）
 * 输入快照 = API 实时拉取 .workbuddy/qa25_snapshot.json（与缓存 tmp_snapshot.json 逐字节一致已确认）。
 * 覆盖：A 新口径（预计采收=搔菌数量×0.793）/ B 搔菌匹配红线不回归 / C 导出纯函数与月份集合。
 * 全部期望值由本脚本镜像从原始快照独立复算，不引用工程师中间产物。
 * 运行：node docs/qa25-independent-verify.cjs   退出码 0=全过 / 1=有失败
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');
const SNAP = path.join(WB, 'qa25_snapshot.json');

// ---- 打包真实实现（仅作被测对象，镜像不引用它） ----
const bundleOut = path.join(WB, 'qa25_planChain.cjs');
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

// ---- 快照解析 ----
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
const pad2 = (n) => String(n).padStart(2, '0');
const dayKey = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
function addDaysKey(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}
const BAGS_PER_BASKET = 12;

// ====================================================================
// 独立镜像（QA 自写，从原始快照聚合；新口径 expectedKg = 搔菌数量×0.793）
// ====================================================================
function mirrorResolveDay(stage, y, m, d) {
  const def = qtyMap[`${stage}|${y}-${m}-${d}`];
  if (typeof def === 'number' && def > 0) return def;
  let max = 0;
  for (const r of records) {
    if (r.stageKey !== stage || r.year !== y || r.month !== m || r.day !== d) continue;
    if (r.isOnLeave === true) continue;
    const q = Number(r.quantity) || 0;
    if (q <= 0) continue;
    const bags = r.unit === '袋' ? q : r.unit === '框' ? q * BAGS_PER_BASKET : 0;
    if (bags > max) max = bags;
  }
  return max;
}
function mirrorDailyProduction(year, month) {
  const daySet = new Set();
  for (const r of records) {
    if (r.stageKey === 'phase3' && r.isOnLeave !== true) daySet.add(dayKey(r.year, r.month, r.day));
  }
  for (const k of Object.keys(qtyMap)) {
    const m1 = k.match(/^phase3\|(\d+)-(\d+)-(\d+)$/);
    if (m1 && qtyMap[k] > 0) daySet.add(dayKey(+m1[1], +m1[2], +m1[3]));
  }
  const candidates = [];
  for (const k of daySet) {
    const [y, m, d] = k.split('-').map(Number);
    const qty = mirrorResolveDay('phase3', y, m, d);
    if (qty > 0) candidates.push({ key: k, qty });
  }
  candidates.sort((a, b) => a.key.localeCompare(b.key));
  const harvestDaily = new Map();
  const seenG = new Set();
  for (const r of records) {
    if (r.stageKey !== 'harvest') continue;
    const k = dayKey(r.year, r.month, r.day);
    const gk = `${r.groupId}|${k}`;
    if (seenG.has(gk)) continue;
    seenG.add(gk);
    harvestDaily.set(k, (harvestDaily.get(k) || 0) + (r.batchPrimaryTotalYield || 0) + (r.batchSecondaryTotalYield || 0));
  }
  const daysInMonth = new Date(year, month, 0).getDate();
  const rows = [];
  let ci = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const qty = mirrorResolveDay('phase2', year, month, d);
    if (qty <= 0) continue;
    const ino = dayKey(year, month, d);
    const start = addDaysKey(ino, 73);
    while (ci < candidates.length && candidates[ci].key < start) ci++;
    let scratchDate, scratchQty;
    if (ci < candidates.length) { const c = candidates[ci]; ci++; scratchDate = c.key; scratchQty = c.qty; }
    else { scratchDate = start; scratchQty = 0; }
    const harvestDate = addDaysKey(scratchDate, 28);
    rows.push({
      bagDate: addDaysKey(ino, -1),
      inoculationDate: ino, qtyBags: qty, scratchDate, harvestDate,
      expectedKg: round2(scratchQty * KG), // 新口径
      scratchQty,
      actualHarvestKg: round2(harvestDaily.get(harvestDate) || 0),
    });
  }
  rows.sort((a, b) => a.inoculationDate.localeCompare(b.inoculationDate));
  return {
    rows: rows.map((r, i) => ({ ...r, seq: i + 1 })),
    totalBags: rows.reduce((s, r) => s + r.qtyBags, 0),
    totalScratchQty: rows.reduce((s, r) => s + r.scratchQty, 0),
    totalExpectedKg: round2(rows.reduce((s, r) => s + round2(r.scratchQty * KG), 0)),
    totalActualHarvestKg: round2(rows.reduce((s, r) => s + r.actualHarvestKg, 0)),
  };
}

// ====================================================================
// A. 新口径：预计采收 = 实际搔菌数量 × 0.793
// ====================================================================
console.log('\n=== A. 预计采收新口径（2026-06 独立复算） ===');
const M6 = mirrorDailyProduction(2026, 6);
const R6 = calcDailyProductionRows(realSnapshot, 2026, 6);
check('A1 镜像 25 行，逐行 expectedKg ≡ 搔菌数量×0.793（回退行=0）', () => {
  assert.strictEqual(M6.rows.length, 25);
  for (const r of M6.rows) {
    assert.strictEqual(r.expectedKg, round2(r.scratchQty * KG), `${r.inoculationDate}`);
    if (r.scratchQty === 0) assert.strictEqual(r.expectedKg, 0, `${r.inoculationDate} 回退行`);
  }
});
check('A2 spot：6/2 行 搔菌 51,142 → 40,555.61；镜像与真实实现逐行全等（新口径下）', () => {
  const r2 = M6.rows.find((r) => r.inoculationDate === '2026-06-02');
  assert.strictEqual(r2.scratchQty, 51142);
  assert.strictEqual(r2.expectedKg, 40555.61, `镜像 ${r2.expectedKg}`);
  const x2 = R6.rows.find((r) => r.inoculationDate === '2026-06-02');
  assert.strictEqual(x2.expectedKg, 40555.61, `实现 ${x2.expectedKg}`);
});
check('A3 6月 totalExpectedKg = Σ行级取整（镜像独立复算），与实现全等', () => {
  assert.strictEqual(M6.totalExpectedKg, R6.totalExpectedKg,
    `镜像 ${M6.totalExpectedKg} vs 实现 ${R6.totalExpectedKg}`);
  console.log(`  [6月] totalExpectedKg=${R6.totalExpectedKg}（工程师报 751078.87）`);
  console.log(`  [对照] 聚合口径 947136×0.793=${round2(947136 * KG)}（行级取整允许 ±0.13 内偏差）`);
});
check('A4 实现全月逐行逐字段 ≡ 镜像（防实现镜像同源错误）', () => {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(R6)), JSON.parse(JSON.stringify(M6)));
});
const R9 = calcDailyProductionRows(realSnapshot, 2026, 9);
check('A5 9月：15 行全回退 → 预计采收全 0；实现≡镜像', () => {
  const M9 = mirrorDailyProduction(2026, 9);
  assert.strictEqual(R9.rows.length, 15);
  for (const r of R9.rows) {
    assert.strictEqual(r.scratchQty, 0);
    assert.strictEqual(r.expectedKg, 0);
    assert.strictEqual(r.scratchDate, addDaysKey(r.inoculationDate, 73));
  }
  assert.strictEqual(R9.totalExpectedKg, 0);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(R9)), JSON.parse(JSON.stringify(M9)));
});

// ====================================================================
// B. 搔菌匹配红线：与上一轮（v0.3.4 基准表）逐行一致
// ====================================================================
console.log('\n=== B. 搔菌匹配红线（2026-06 基准表） ===');
const BASE_JUNE = {
  '2026-06-02': ['2026-08-15', 51142], '2026-06-03': ['2026-08-17', 41961],
  '2026-06-04': ['2026-08-18', 37139], '2026-06-05': ['2026-08-19', 41672],
  '2026-06-07': ['2026-08-21', 42258], '2026-06-08': ['2026-08-23', 41846],
  '2026-06-09': ['2026-08-24', 42150], '2026-06-10': ['2026-08-25', 43195],
  '2026-06-11': ['2026-08-27', 41746], '2026-06-12': ['2026-08-28', 41640],
  '2026-06-13': ['2026-08-29', 41739], '2026-06-14': ['2026-08-30', 28005],
  '2026-06-16': ['2026-08-31', 49332], '2026-06-17': ['2026-09-02', 41607],
  '2026-06-18': ['2026-09-03', 41774], '2026-06-19': ['2026-09-09', 41815],
  '2026-06-20': ['2026-09-10', 27675], '2026-06-21': ['2026-09-11', 41723],
  '2026-06-23': ['2026-09-12', 41707], '2026-06-24': ['2026-09-13', 41732],
  '2026-06-25': ['2026-09-15', 41744], '2026-06-26': ['2026-09-16', 41825],
  '2026-06-27': ['2026-09-18', 41709], '2026-06-28': ['2026-09-09', 0],
  '2026-06-30': ['2026-09-11', 0],
};
check('B1 实现逐行 搔菌日/搔菌数量 与上轮基准完全一致（顺延匹配未被误改）', () => {
  assert.strictEqual(R6.rows.length, 25);
  for (const r of R6.rows) {
    const exp = BASE_JUNE[r.inoculationDate];
    assert.ok(exp, `非期望接种行 ${r.inoculationDate}`);
    assert.strictEqual(r.scratchDate, exp[0], `${r.inoculationDate} 搔菌日 ${r.scratchDate}≠${exp[0]}`);
    assert.strictEqual(r.scratchQty, exp[1], `${r.inoculationDate} 搔菌数量 ${r.scratchQty}≠${exp[1]}`);
    assert.strictEqual(r.harvestDate, addDaysKey(r.scratchDate, 28));
  }
});
check('B2 合计红线：totalScratchQty=947136、totalBags=925473 不回归', () => {
  assert.strictEqual(R6.totalScratchQty, 947136);
  assert.strictEqual(R6.totalBags, 925473);
});
check('B3 6/2 行接种数量不变（qtyBags=38742 字段保留，仅不再展示）', () => {
  const r2 = R6.rows.find((r) => r.inoculationDate === '2026-06-02');
  assert.strictEqual(r2.qtyBags, 38742);
});

// ====================================================================
// C. 导出纯函数 + 月份候选集合
// ====================================================================
console.log('\n=== C. buildDailyProductionExport / listInoculationMonths ===');
const EXP_COLS = ['月份', '搔菌日期', '搔菌数量（袋）', '预计采菇日期', '预计采收（kg）', '实际采收（kg）'];
const EXP = buildDailyProductionExport(realSnapshot, ['2026-06', '2026-09']);
check('C1 40 行 = 25+15；列键与顺序精确为六列口径（无序号/接种列）', () => {
  assert.strictEqual(EXP.length, 40, `rows ${EXP.length}`);
  for (const row of EXP) assert.deepStrictEqual(Object.keys(row), EXP_COLS);
});
check('C2 月份升序分段；月内行序与镜像（接种日升序）逐行六字段全等', () => {
  assert.deepStrictEqual(EXP.slice(0, 25).map((r) => r.月份), Array(25).fill('2026-06'));
  assert.deepStrictEqual(EXP.slice(25).map((r) => r.月份), Array(15).fill('2026-09'));
  for (const [mm, mrows] of [['2026-06', M6.rows], ['2026-09', mirrorDailyProduction(2026, 9).rows]]) {
    const seg = EXP.filter((r) => r.月份 === mm);
    assert.strictEqual(seg.length, mrows.length);
    for (let i = 0; i < seg.length; i++) {
      const e = seg[i], r = mrows[i];
      assert.strictEqual(e.搔菌日期, r.scratchDate, `${mm}#${i}`);
      assert.strictEqual(e['搔菌数量（袋）'], r.scratchQty, `${mm}#${i}`);
      assert.strictEqual(e.预计采菇日期, r.harvestDate, `${mm}#${i}`);
      assert.strictEqual(e['预计采收（kg）'], r.expectedKg, `${mm}#${i}`);
      assert.strictEqual(e['实际采收（kg）'], r.actualHarvestKg, `${mm}#${i}`);
    }
  }
});
check('C3 数值类型：袋为整数 number、两个 kg 为 number、日期为 YYYY-MM-DD 字符串', () => {
  for (const row of EXP) {
    assert.strictEqual(typeof row['搔菌数量（袋）'], 'number');
    assert.ok(Number.isInteger(row['搔菌数量（袋）']));
    assert.strictEqual(typeof row['预计采收（kg）'], 'number');
    assert.strictEqual(typeof row['实际采收（kg）'], 'number');
    assert.match(row.搔菌日期, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(row.预计采菇日期, /^\d{4}-\d{2}-\d{2}$/);
  }
});
check('C4 入参健壮性：乱序/重复/非法月份（2026-6、bad）被过滤，≡规范入参；空数组→0 行不崩；无数据月（2025-01）→0 行', () => {
  const messy = buildDailyProductionExport(realSnapshot, ['2026-09', '2026-06', '2026-06', '2026-6', 'bad', '2025-01']);
  assert.deepStrictEqual(messy, EXP);
  assert.deepStrictEqual(buildDailyProductionExport(realSnapshot, []), []);
  assert.deepStrictEqual(buildDailyProductionExport(realSnapshot, ['2025-01']), []);
});
check('C5 listInoculationMonths = phase2 默认产量(>0) ∪ 记录日 distinct 年月，升序去重（独立聚合比对）', () => {
  const expect = new Set();
  for (const r of records) {
    if (r.stageKey !== 'phase2' || r.isOnLeave === true) continue;
    expect.add(`${r.year}-${pad2(r.month)}`);
  }
  for (const [k, v] of Object.entries(qtyMap)) {
    const m = k.match(/^phase2\|(\d+)-(\d+)-(\d+)$/);
    if (m && v > 0) expect.add(`${m[1]}-${pad2(m[2])}`);
  }
  const got = listInoculationMonths(realSnapshot);
  assert.deepStrictEqual(got, [...expect].sort());
  console.log(`  [候选月份] ${got.join(', ')}`);
});

// ====================================================================
// 汇总
// ====================================================================
const failed = results.filter((r) => !r.pass);
console.log(`\n========== QA25 独立验证：${results.length - failed.length}/${results.length} 通过 ==========`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL  ${f.name}\n        ${f.err}`);
  process.exit(1);
}
process.exit(0);
