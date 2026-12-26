/**
 * QA 独立验证脚本：搔菌顺延匹配 + 采菇日期锚定实际搔菌日（2026-09-20，task #23，严过关）
 *
 * 与 docs/eng-0920-scratch-align-verify.cjs 的区别：本脚本的 6 月逐行期望值【不引用】
 * 工程师/主理人的任何中间产物——先从原始快照独立重算镜像分配（mirror），与
 * 主理人手算基准表逐行比对（第三方交叉验证），再用 esbuild 打包的真实实现跑同一输入，
 * 断言 镜像 ≡ 实现（逐字段全等）。
 *
 * 打包（脚本内自动执行）：
 *   npx esbuild src/services/planChain.ts --bundle --format=cjs --platform=node \
 *     --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa_scratch_planChain.cjs
 * 运行：node docs/qa-0920-scratch-align-verify.cjs   退出码 0=全过 / 1=有失败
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
const bundleOut = path.join(WB, 'qa_scratch_planChain.cjs');
execSync(
  `npx esbuild src/services/planChain.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile="${bundleOut}"`,
  { cwd: ROOT, stdio: 'inherit' },
);
// stageQtySource 单独打包（sumStageQtyMonth 供 D1 三卡抽查，planChain 未再导出）
const sqsOut = path.join(WB, 'qa_scratch_stageQtySource.cjs');
execSync(
  `npx esbuild src/services/stageQtySource.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile="${sqsOut}"`,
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
const { calcDailyProductionRows } = plan;
const { sumStageQtyMonth } = require(sqsOut);

// ---- 快照解析 ----
const parseMaybe = (x) => (typeof x === 'string' ? JSON.parse(x) : x);
const raw = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
const dataRows = Array.isArray(raw.data) ? raw.data : raw;
const pick = (t) => { const h = dataRows.find((r) => r && r.data_type === t); return h ? parseMaybe(h.payload) : undefined; };
const records = pick('stage_piecework_records') || [];
const qtyMap = pick('stage_piecework_default_quantities') || {};
const realSnapshot = { stagePieceworkRecords: records, defaultQuantities: qtyMap, dryingRates: pick('stage_drying_rates') || {}, roomCards: {} };
console.log(`[快照] records=${records.length}, defaultQuantities keys=${Object.keys(qtyMap).length}`);

// ====================================================================
// 第一部分：独立镜像（从原始快照自写聚合，不调用真实实现）
// ====================================================================

function addDaysKey(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}
const pad2 = (n) => String(n).padStart(2, '0');
const dayKey = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;

// 镜像版「按日兜底取数」：默认产量>0 优先；否则记录日总量（袋口径：袋=1、框×12、其它跳过、调休跳过、同日多行取最大）
const BAGS_PER_BASKET = 12; // 与 src/data/stagePiecework.ts BAGS_PER_BASKET 一致（快照数据抽样已复核）
function mirrorResolveDay(stage, y, m, d) {
  const def = qtyMap[`${stage}|${y}-${m}-${d}`]; // key 数字不补零（已对快照实际 key 抽样确认）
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

// 镜像版「每日生产行推算」（新口径：顺延且不重复占用，双指针语义独立重写）
function mirrorDailyProduction(snapshot, year, month) {
  const recs = snapshot.stagePieceworkRecords || [];
  const qm = snapshot.defaultQuantities || {};
  // 1) phase3 候选日：记录日（非调休）∪ 默认产量>0 日；报产量>0 才入候选
  const daySet = new Set();
  for (const r of recs) {
    if (r.stageKey === 'phase3' && r.isOnLeave !== true) daySet.add(dayKey(r.year, r.month, r.day));
  }
  for (const k of Object.keys(qm)) {
    const m1 = k.match(/^phase3\|(\d+)-(\d+)-(\d+)$/);
    if (m1 && qm[k] > 0) daySet.add(dayKey(+m1[1], +m1[2], +m1[3]));
  }
  const candidates = [];
  for (const k of daySet) {
    const [y, m, d] = k.split('-').map(Number);
    const qty = mirrorResolveDay('phase3', y, m, d);
    if (qty > 0) candidates.push({ key: k, y, m, d, qty });
  }
  candidates.sort((a, b) => a.key.localeCompare(b.key));
  // 2) 鲜菇采收每日 kg（组去重：groupId|日期 取一条，批次一+批次二）
  const harvestDaily = new Map();
  const seenG = new Set();
  for (const r of recs) {
    if (r.stageKey !== 'harvest') continue;
    const k = dayKey(r.year, r.month, r.day);
    const gk = `${r.groupId}|${k}`;
    if (seenG.has(gk)) continue;
    seenG.add(gk);
    harvestDaily.set(k, (harvestDaily.get(k) || 0) + (r.batchPrimaryTotalYield || 0) + (r.batchSecondaryTotalYield || 0));
  }
  // 3) 行生成：接种日升序，起点=接种+73，向后首个未占用候选；耗尽回退（+73、0）
  const daysInMonth = new Date(year, month, 0).getDate();
  const rows = [];
  let ci = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const qty = mirrorResolveDay('phase2', year, month, d);
    if (qty <= 0) continue;
    const ino = dayKey(year, month, d);
    const start = addDaysKey(ino, 73);
    while (ci < candidates.length && candidates[ci].key < start) ci++;
    let scratchDate, scratchQty, scratchKey;
    if (ci < candidates.length) {
      const c = candidates[ci]; ci++;
      scratchDate = c.key; scratchQty = c.qty; scratchKey = c;
    } else {
      scratchDate = start; scratchQty = 0; scratchKey = null;
    }
    const [sy, sm, sd] = scratchDate.split('-').map(Number);
    const harvestDate = addDaysKey(scratchDate, 28);
    rows.push({
      bagDate: addDaysKey(ino, -1),
      inoculationDate: ino,
      qtyBags: qty,
      scratchDate,
      harvestDate,
      expectedKg: Number((scratchQty * 0.793).toFixed(2)), // v0.3.4 新口径：基数=实际搔菌数量（task #25 QA 更新）
      scratchQty,
      actualHarvestKg: Number((harvestDaily.get(harvestDate) || 0).toFixed(2)),
    });
  }
  rows.sort((a, b) => a.inoculationDate.localeCompare(b.inoculationDate));
  return {
    rows: rows.map((r, i) => ({ ...r, seq: i + 1 })),
    totalBags: rows.reduce((s, r) => s + r.qtyBags, 0),
    totalScratchQty: rows.reduce((s, r) => s + r.scratchQty, 0),
    // 与实现同构：Σ 行级取整后的 expectedKg / actualHarvestKg，再整体取整
    totalExpectedKg: Number(rows.reduce((s, r) => s + Number((r.scratchQty * 0.793).toFixed(2)), 0).toFixed(2)),
    totalActualHarvestKg: Number(rows.reduce((s, r) => s + Number((harvestDaily.get(r.harvestDate) || 0).toFixed(2)), 0).toFixed(2)),
  };
}

// ---- 测试框架 ----
const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); }
  catch (e) { results.push({ name, pass: false, err: e.message }); }
}

// ====================================================================
// A. 独立镜像 vs 主理人手算基准（2026-06，25 行）
// ====================================================================
console.log('\n=== A. 独立镜像重算 2026-06 vs 手算基准 ===');
const t0 = Date.now();
const M6 = mirrorDailyProduction(realSnapshot, 2026, 6);
console.log(`镜像 6 月重算耗时 ${Date.now() - t0}ms, rows=${M6.rows.length}`);
const BASE_JUNE = {
  '2026-06-02': ['2026-08-15', 51142, '2026-09-12'],
  '2026-06-03': ['2026-08-17', 41961, '2026-09-14'],
  '2026-06-04': ['2026-08-18', 37139, '2026-09-15'],
  '2026-06-05': ['2026-08-19', 41672, '2026-09-16'],
  '2026-06-07': ['2026-08-21', 42258, '2026-09-18'],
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
  '2026-06-28': ['2026-09-09', 0],
  '2026-06-30': ['2026-09-11', 0],
};
const mirrorTable = M6.rows.map((r) => `${r.inoculationDate}→${r.scratchDate}(${String(r.scratchQty).padStart(6)})采菇${r.harvestDate}`).join('\n  ');
console.log('  ' + mirrorTable);

check('A1 镜像行数 = 25 且接种日集合与基准一致', () => {
  assert.strictEqual(M6.rows.length, 25, `实际 ${M6.rows.length}`);
  assert.deepStrictEqual(M6.rows.map((r) => r.inoculationDate), Object.keys(BASE_JUNE).sort());
});
check('A2 镜像逐行 搔菌日/数量 vs 基准表', () => {
  for (const r of M6.rows) {
    const exp = BASE_JUNE[r.inoculationDate];
    assert.ok(exp, `非期望接种行 ${r.inoculationDate}`);
    assert.strictEqual(r.scratchDate, exp[0], `${r.inoculationDate} 搔菌日 ${r.scratchDate}≠${exp[0]}`);
    assert.strictEqual(r.scratchQty, exp[1], `${r.inoculationDate} 搔菌数量 ${r.scratchQty}≠${exp[1]}`);
  }
});
check('A3 镜像采菇日：显式基准 5 行 + 全行 = 搔菌日+28', () => {
  for (const r of M6.rows) {
    assert.strictEqual(r.harvestDate, addDaysKey(r.scratchDate, 28), `${r.inoculationDate} 采菇日 ${r.harvestDate}≠搔菌+28`);
    const exp = BASE_JUNE[r.inoculationDate];
    if (exp[2]) assert.strictEqual(r.harvestDate, exp[2], `${r.inoculationDate} 采菇日 ${r.harvestDate}≠基准 ${exp[2]}`);
  }
});
check('A4 镜像回退行 6/28、6/30：搔菌=接种+73、数量 0、采菇=接种+101', () => {
  for (const ino of ['2026-06-28', '2026-06-30']) {
    const r = M6.rows.find((x) => x.inoculationDate === ino);
    assert.strictEqual(r.scratchDate, addDaysKey(ino, 73));
    assert.strictEqual(r.scratchQty, 0);
    assert.strictEqual(r.harvestDate, addDaysKey(ino, 101));
  }
});
check('A5 镜像不回溯：8/13(41086 袋，快照有记录) 未被占用，全部搔菌日 ≥ 8/15', () => {
  assert.strictEqual(mirrorResolveDay('phase3', 2026, 8, 13), 41086, '8/13 应有 41086 袋记录');
  for (const r of M6.rows) assert.ok(r.scratchDate >= '2026-08-15', `${r.inoculationDate} 占用了 ${r.scratchDate}`);
  assert.ok(!M6.rows.some((r) => r.scratchDate.startsWith('2026-07-')), '不应消费 7 月记录日');
});
check('A6 镜像不重复占用：非回退行搔菌日互不相同', () => {
  const ds = M6.rows.filter((r) => r.scratchQty > 0).map((r) => r.scratchDate);
  assert.strictEqual(new Set(ds).size, ds.length);
});
check('A7 镜像合计：totalBags=925473、totalScratchQty=947136', () => {
  assert.strictEqual(M6.totalBags, 925473, `totalBags ${M6.totalBags}`);
  assert.strictEqual(M6.totalScratchQty, 947136, `totalScratchQty ${M6.totalScratchQty}`);
  assert.strictEqual(M6.rows.reduce((s, r) => s + r.qtyBags, 0), 925473);
});
check('A8 镜像 totalExpectedKg = Σ搔菌数量×0.793（v0.3.4 新口径，task #25 QA 更新）', () => {
  const s = Number(M6.rows.reduce((a, r) => a + Number((r.scratchQty * 0.793).toFixed(2)), 0).toFixed(2));
  assert.strictEqual(M6.totalExpectedKg, s, `totalExpectedKg ${M6.totalExpectedKg} vs ${s}`);
});

// ====================================================================
// B. 真实实现 vs 镜像（同输入逐字段全等）+ 9 月视图
// ====================================================================
console.log('\n=== B. 真实实现 calcDailyProductionRows vs 镜像 ===');
const R6 = calcDailyProductionRows(realSnapshot, 2026, 6);
check('B1 6月：实现与镜像逐行逐字段全等（bagDate/接种/搔菌日/数量/采菇日/预计/实际采收）', () => {
  assert.strictEqual(R6.rows.length, M6.rows.length);
  for (let i = 0; i < R6.rows.length; i++) {
    const a = R6.rows[i], b = M6.rows[i];
    assert.strictEqual(a.seq, b.seq, `seq@${i}`);
    assert.strictEqual(a.bagDate, b.bagDate, `bagDate@${i}`);
    assert.strictEqual(a.inoculationDate, b.inoculationDate, `ino@${i}`);
    assert.strictEqual(a.qtyBags, b.qtyBags, `qty@${i}`);
    assert.strictEqual(a.scratchDate, b.scratchDate, `scratchDate@${i}`);
    assert.strictEqual(a.harvestDate, b.harvestDate, `harvestDate@${i}`);
    assert.strictEqual(a.expectedKg, b.expectedKg, `expectedKg@${i}`);
    assert.strictEqual(a.scratchQty, b.scratchQty, `scratchQty@${i}`);
    assert.strictEqual(a.actualHarvestKg, b.actualHarvestKg, `actualKg@${i}`);
  }
  assert.strictEqual(R6.totalBags, M6.totalBags);
  assert.strictEqual(R6.totalScratchQty, M6.totalScratchQty);
  assert.strictEqual(R6.totalExpectedKg, M6.totalExpectedKg);
});
const M9 = mirrorDailyProduction(realSnapshot, 2026, 9);
const R9 = calcDailyProductionRows(realSnapshot, 2026, 9);
check('B2 9月视图：15 行全部回退（搔菌=接种+73、数量 0）、totalBags=704928、totalScratchQty=0，且实现≡镜像', () => {
  assert.strictEqual(R9.rows.length, 15, `rows ${R9.rows.length}`);
  for (const r of R9.rows) {
    assert.strictEqual(r.scratchDate, addDaysKey(r.inoculationDate, 73), `${r.inoculationDate}`);
    assert.strictEqual(r.scratchQty, 0);
    assert.strictEqual(r.harvestDate, addDaysKey(r.inoculationDate, 101));
  }
  assert.strictEqual(R9.totalBags, 704928, `totalBags ${R9.totalBags}`);
  assert.strictEqual(R9.totalScratchQty, 0);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(R9)), JSON.parse(JSON.stringify(M9)), '实现≠镜像');
});
check('B3 其余月份抽查（2026-07/08/10）实现≡镜像', () => {
  for (const m of [7, 8, 10]) {
    const a = calcDailyProductionRows(realSnapshot, 2026, m);
    const b = mirrorDailyProduction(realSnapshot, 2026, m);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), `2026-${m} 实现≠镜像`);
  }
});
check('B4 实际采收抽检：6/2 行采菇 9/12 的实际采收 = 快照当日 harvest 组去重合计', () => {
  const r2 = R6.rows.find((r) => r.inoculationDate === '2026-06-02');
  const groups = new Set();
  let sum = 0;
  for (const h of records) {
    if (h.stageKey !== 'harvest' || h.year !== 2026 || h.month !== 9 || h.day !== 12) continue;
    if (groups.has(h.groupId)) continue;
    groups.add(h.groupId);
    sum += (h.batchPrimaryTotalYield || 0) + (h.batchSecondaryTotalYield || 0);
  }
  assert.strictEqual(r2.actualHarvestKg, Number(sum.toFixed(2)), `实现 ${r2.actualHarvestKg} vs 独立聚合 ${sum}`);
});

// ====================================================================
// C. 合成边界（QA 自主设计用例）
// ====================================================================
console.log('\n=== C. 合成边界 ===');
const mkP2 = (o) => Object.assign({ stageKey: 'phase2', year: 2026, month: 5, quantity: 0, unit: '袋', isOnLeave: false }, o);
const mkP3 = (o) => Object.assign({ stageKey: 'phase3', year: 2026, month: 7, quantity: 0, unit: '袋', isOnLeave: false }, o);
const snap = (recs, qm) => ({ stagePieceworkRecords: recs, defaultQuantities: qm || {}, dryingRates: {} });

check('C1 两行起点交错：先到先得，前者不夺后者候选、后者不占前者已用候选', () => {
  const dp = calcDailyProductionRows(snap([
    mkP2({ day: 10, quantity: 100 }),                                           // 起点 7/22
    mkP2({ day: 11, quantity: 100 }),                                           // 起点 7/23
    mkP3({ day: 22, quantity: 300 }), mkP3({ day: 23, quantity: 400 }),
  ]), 2026, 5);
  const r10 = dp.rows.find((r) => r.inoculationDate === '2026-05-10');
  const r11 = dp.rows.find((r) => r.inoculationDate === '2026-05-11');
  assert.strictEqual(r10.scratchDate, '2026-07-22'); assert.strictEqual(r10.scratchQty, 300);
  assert.strictEqual(r11.scratchDate, '2026-07-23'); assert.strictEqual(r11.scratchQty, 400);
});
check('C2 三行抢一候选：后两行回退（数量 0、搔菌日=各自接种+73）', () => {
  const dp = calcDailyProductionRows(snap([
    mkP2({ day: 10, quantity: 100 }), mkP2({ day: 11, quantity: 100 }), mkP2({ day: 12, quantity: 100 }),
    mkP3({ day: 22, quantity: 500 }),   // 仅一个候选 7/22
  ]), 2026, 5);
  assert.strictEqual(dp.rows.length, 3);
  assert.strictEqual(dp.rows[0].scratchQty, 500);
  assert.strictEqual(dp.rows[1].scratchQty, 0); assert.strictEqual(dp.rows[1].scratchDate, '2026-07-23');
  assert.strictEqual(dp.rows[2].scratchQty, 0); assert.strictEqual(dp.rows[2].scratchDate, '2026-07-24');
});
check('C3 被前行跳过的更早候选不被后行回溯（单调指针，跳过≠消费）', () => {
  const dp = calcDailyProductionRows(snap([
    mkP2({ day: 10, quantity: 100 }),   // 起点 7/22：7/21 早于起点被跳过（不消费），顺延取 7/23
    mkP2({ day: 11, quantity: 100 }),   // 起点 7/23：7/23 已被 5/10 占用 → 回退
    mkP3({ day: 21, quantity: 900 }), mkP3({ day: 23, quantity: 400 }),
  ]), 2026, 5);
  const r10 = dp.rows.find((r) => r.inoculationDate === '2026-05-10');
  const r11 = dp.rows.find((r) => r.inoculationDate === '2026-05-11');
  // 5/10：起点 7/22 当日无候选，向后顺延取 7/23（400）
  assert.strictEqual(r10.scratchDate, '2026-07-23'); assert.strictEqual(r10.scratchQty, 400);
  // 5/11：起点 7/23 起无可用候选 → 回退（搔菌日=接种+73=7/23、数量 0）；7/21 不回溯
  assert.strictEqual(r11.scratchQty, 0);
  assert.strictEqual(r11.scratchDate, '2026-07-23');
  assert.ok(dp.rows.every((r) => r.scratchQty === 0 || r.scratchDate !== '2026-07-21'), '不应回溯消费 7/21');
});
check('C4 phase3 默认产量优先：默认与记录并存取默认；默认缺失/0 取记录', () => {
  const qm = { 'phase3|2026-7-23': 777 };
  const dp = calcDailyProductionRows(snap([
    mkP2({ day: 11, quantity: 100 }),
    mkP3({ day: 23, quantity: 888 }),   // 与默认并存 → 取 777
  ], qm), 2026, 5);
  assert.strictEqual(dp.rows[0].scratchQty, 777);
  const dp2 = calcDailyProductionRows(snap([
    mkP2({ day: 11, quantity: 100 }),
    mkP3({ day: 23, quantity: 888 }),
  ], { 'phase3|2026-7-23': 0 }), 2026, 5); // 默认=0 → 取记录 888
  assert.strictEqual(dp2.rows[0].scratchQty, 888);
});
check('C5 单位口径：框×12、其它单位跳过、调休跳过（与接种列同构）', () => {
  const dp = calcDailyProductionRows(snap([
    mkP2({ day: 11, quantity: 100 }),
    mkP3({ day: 23, quantity: 100, unit: '框' }),                          // → 1200
  ]), 2026, 5);
  assert.strictEqual(dp.rows[0].scratchQty, 1200);
  const dp2 = calcDailyProductionRows(snap([
    mkP2({ day: 11, quantity: 100 }),
    mkP3({ day: 23, quantity: 500, unit: '架' }),                          // 非袋/框 → 跳过 → 回退
  ]), 2026, 5);
  assert.strictEqual(dp2.rows[0].scratchQty, 0);
  const dp3 = calcDailyProductionRows(snap([
    mkP2({ day: 11, quantity: 100 }),
    mkP3({ day: 23, quantity: 500, isOnLeave: true }),                     // 调休 → 跳过 → 回退
  ]), 2026, 5);
  assert.strictEqual(dp3.rows[0].scratchQty, 0);
});
check('C6 跨年顺延：接种 2026-11-01 → 搔菌 2027-01-13、采菇 2027-02-10；无候选则回退 2027-01-13/0', () => {
  const recs = [
    { stageKey: 'phase2', year: 2026, month: 11, day: 1, quantity: 100, unit: '袋', isOnLeave: false },
    { stageKey: 'phase3', year: 2027, month: 1, day: 13, quantity: 600, unit: '袋', isOnLeave: false },
  ];
  const dp = calcDailyProductionRows(snap(recs), 2026, 11);
  const r = dp.rows.find((x) => x.inoculationDate === '2026-11-01');
  assert.ok(r, '跨年行缺失');
  assert.strictEqual(r.scratchDate, '2027-01-13');
  assert.strictEqual(r.scratchQty, 600);
  assert.strictEqual(r.harvestDate, '2027-02-10');
  const dp2 = calcDailyProductionRows(snap([recs[0]]), 2026, 11);
  const r2 = dp2.rows.find((x) => x.inoculationDate === '2026-11-01');
  assert.strictEqual(r2.scratchDate, '2027-01-13'); assert.strictEqual(r2.scratchQty, 0);
  assert.strictEqual(r2.harvestDate, '2027-02-10');
});
check('C7 性能：真实快照 6/9 两视图各 < 200ms（候选表单次遍历+双指针，指针不回退）', () => {
  const t1 = Date.now();
  calcDailyProductionRows(realSnapshot, 2026, 6);
  calcDailyProductionRows(realSnapshot, 2026, 9);
  const cost = Date.now() - t1;
  console.log(`  [perf] 两次调用合计 ${cost}ms`);
  assert.ok(cost < 200, `耗时 ${cost}ms 过大`);
  // 结构性审读结论（人工复核 src/services/planChain.ts L234-301）：
  // 候选表构建 = O(records + keys)；行循环内 while 前进单调不减、命中即 ci++，全程指针不回退 → O(C + D)，无 O(N×M)。
});

// ====================================================================
// D. 消费面/红线：9 月三卡与常量链路
// ====================================================================
console.log('\n=== D. 消费面与红线 ===');
check('D1 9 月三阶段月度合计（装袋/接种/搔菌卡同源 sumStageQtyMonth）= 679392/704928/403311', () => {
  const p1 = sumStageQtyMonth({ qtyMap, records, stage: 'phase1', year: 2026, month: 9 });
  const p2 = sumStageQtyMonth({ qtyMap, records, stage: 'phase2', year: 2026, month: 9 });
  const p3 = sumStageQtyMonth({ qtyMap, records, stage: 'phase3', year: 2026, month: 9 });
  console.log(`  [sept] phase1=${p1} phase2=${p2} phase3=${p3}`);
  assert.deepStrictEqual([p1, p2, p3], [679392, 704928, 403311]);
});
check('D2 9 月计划链路未受影响：calcSojunPlanByChain(2026-09) 仍按 phase1+74 推算（语义抽查）', () => {
  const r = plan.calcSojunPlanByChain(realSnapshot, { start: '2026-09-01', end: '2026-09-30' });
  const manual = Object.entries(qtyMap).reduce((s, [k, v]) => {
    const m = k.match(/^phase1\|(\d+)-(\d+)-(\d+)$/);
    if (!m || !(v > 0)) return s;
    const t = addDaysKey(`${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`, 74);
    return (t >= '2026-09-01' && t <= '2026-09-30') ? s + v : s;
  }, 0);
  assert.strictEqual(r.value, manual, `calcSojunPlanByChain ${r.value} vs 手工 +74 推算 ${manual}`);
});
check('D3 红线：6 月 totalBags 不变；totalExpectedKg = Σ行级搔菌数量×0.793（v0.3.4 新口径，task #25 QA 更新；行级取整 vs 聚合口径容差 0.05）', () => {
  assert.strictEqual(R6.totalBags, 925473);
  assert.ok(Math.abs(R6.totalExpectedKg - Number((947136 * 0.793).toFixed(2))) < 0.05,
    `totalExpectedKg ${R6.totalExpectedKg} vs ${Number((947136 * 0.793).toFixed(2))}`);
});
check('D4 接种数量列不变：6 月各行 qtyBags 与独立镜像 phase2 兜底取数全等（A/B 已覆盖，此处断言非零行=25 且合计一致）', () => {
  assert.strictEqual(R6.rows.filter((r) => r.qtyBags > 0).length, 25);
  assert.strictEqual(R6.rows.reduce((s, r) => s + r.qtyBags, 0), 925473);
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
