/**
 * QA 独立验证脚本：监测看板 9 月接种取数修复（2026-09-20 sept-inoc）
 *
 * 由 QA（严过关）独立编写，不复用工程师自测脚本口径：
 *   - A 部分：从原始快照出发，用【QA 自写镜像聚合】独立复算各月取值，并与真实
 *     stageQtySource 实现（esbuild 打包产物）交叉比对；
 *   - B 部分：反向防回归（5-8 月一致 / phase3 5-6 月为 0 / 9 月不再被逐行相加污染 /
 *     日模式 / planChain 行数）；
 *   - C 部分：边界与鲁棒性（合成数据，QA 自行设计）；
 *   - E 部分：frontCost 只读核查（9 月 phase2 分母与虚高倍数）。
 *
 * 运行：
 *   node_modules/.bin/esbuild src/services/stageQtySource.ts --bundle --format=cjs \
 *     --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa_stageQtySource.cjs
 *   node_modules/.bin/esbuild src/services/monitorStats.ts   ... --outfile=.workbuddy/qa_monitorStats.cjs
 *   node_modules/.bin/esbuild src/services/planChain.ts      ... --outfile=.workbuddy/qa_planChain.cjs
 *   node_modules/.bin/esbuild src/services/frontCost.ts      ... --outfile=.workbuddy/qa_frontCost.cjs
 *   "C:/Users/Administrator/.workbuddy/binaries/node/versions/22.22.2-2/node.exe" docs/qa-0920-sept-inoc-verify.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');
const SNAP = process.env.SNAPSHOT_PATH || path.join(WB, 'tmp_snapshot.json');

const B = {
  qtySource: require(path.join(WB, 'qa_stageQtySource.cjs')),
  monitor: require(path.join(WB, 'qa_monitorStats.cjs')),
  plan: require(path.join(WB, 'qa_planChain.cjs')),
  front: require(path.join(WB, 'qa_frontCost.cjs')),
};
const { sumStageQtyMonth, sumStageRecordsOfDay, resolveStageDayQty } = B.qtySource;
const { calcMonitorProductionStats } = B.monitor;
const { calcDailyProductionRows } = B.plan;
const { calcFrontUnitCost } = B.front;

const YEAR = 2026;
const STAGES = ['phase1', 'phase2', 'phase3'];
const BAGS_PER_BASKET = 12;

// ---------- 快照加载（独立解析，容忍 string payload） ----------
function parseMaybe(x) { return typeof x === 'string' ? JSON.parse(x) : x; }
const raw = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
const rows = Array.isArray(raw.data) ? raw.data : raw;
const pick = (t) => { const h = rows.find((r) => r && r.data_type === t); return h ? parseMaybe(h.payload) : undefined; };
const qtyMap = pick('stage_piecework_default_quantities') || {};
const records = pick('stage_piecework_records') || [];
console.log(`[快照] records=${records.length} 行, defaultQuantities=${Object.keys(qtyMap).length} 键`);

// ================= QA 独立镜像聚合（与实现风格不同的自写口径） =================
function qaDaysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
function qaNormBags(r) {
  const q = Number(r.quantity) || 0;
  if (q <= 0) return 0;
  if (r.unit === '袋') return q;
  if (r.unit === '框') return q * BAGS_PER_BASKET;
  return 0;
}
// 按 (stage,y,m) 预分组 → 每天取 max（去重取一条）
function qaMonthQty(stage, y, m) {
  const dayMax = new Map();
  for (const r of records) {
    if (r.stageKey !== stage || r.year !== y || r.month !== m) continue;
    if (r.isOnLeave === true) continue;
    const v = qaNormBags(r);
    if (v > (dayMax.get(r.day) || 0)) dayMax.set(r.day, v);
  }
  let sum = 0;
  const D = qaDaysInMonth(y, m);
  for (let d = 1; d <= D; d++) {
    const def = qtyMap[`${stage}|${y}-${m}-${d}`];
    sum += (typeof def === 'number' && def > 0) ? def : (dayMax.get(d) || 0);
  }
  return sum;
}
// 旧口径（逐行相加 + 整月判定），用于污染证据
function qaLegacyMonthQty(stage, y, m) {
  const D = qaDaysInMonth(y, m);
  let hasDef = false;
  for (let d = 1; d <= D; d++) { const v = qtyMap[`${stage}|${y}-${m}-${d}`]; if (typeof v === 'number' && v > 0) { hasDef = true; break; } }
  if (hasDef) { let s = 0; for (let d = 1; d <= D; d++) s += qtyMap[`${stage}|${y}-${m}-${d}`] || 0; return s; }
  let s = 0;
  for (const r of records) {
    if (r.stageKey !== stage || r.year !== y || r.month !== m || r.isOnLeave === true) continue;
    s += qaNormBags(r); // 逐行相加（膨胀源）
  }
  return s;
}
function qaRowSum(stage, y, m) { // 纯逐行相加（不看默认产量）
  let s = 0;
  for (const r of records) {
    if (r.stageKey !== stage || r.year !== y || r.month !== m || r.isOnLeave === true) continue;
    s += qaNormBags(r);
  }
  return s;
}

const EXPECTED = {
  5: { phase1: 385080, phase2: 385080, phase3: 0 },
  6: { phase1: 964071, phase2: 925473, phase3: 0 },
  7: { phase1: 846696, phase2: 846456, phase3: 113196 },
  8: { phase1: 822310, phase2: 835882, phase3: 926510 },
  9: { phase1: 679392, phase2: 704928, phase3: 403311 },
};

const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); }
  catch (e) { results.push({ name, pass: false, err: e.message }); }
}

// ================= A. 独立数值回归 =================
console.log('\n=== A. 各月三阶段取值（QA镜像 vs 真实实现 vs 期望） ===');
console.log('月份 | phase1 | phase2 | phase3 | 旧口径(整月判定/逐行)');
const implTable = {}, mirrorTable = {};
for (const m of [5, 6, 7, 8, 9]) {
  implTable[m] = {}; mirrorTable[m] = {};
  for (const st of STAGES) {
    implTable[m][st] = sumStageQtyMonth({ qtyMap, records, stage: st, year: YEAR, month: m });
    mirrorTable[m][st] = qaMonthQty(st, YEAR, m);
  }
  const lg = STAGES.map((st) => qaLegacyMonthQty(st, YEAR, m)).join('/');
  console.log(`${m}月 | ${implTable[m].phase1} | ${implTable[m].phase2} | ${implTable[m].phase3} | 旧: ${lg}`);
}
for (const m of [5, 6, 7, 8, 9]) for (const st of STAGES) {
  check(`A1 ${m}月${st} 真实实现=${EXPECTED[m][st]}`, () => assert.strictEqual(implTable[m][st], EXPECTED[m][st], `实际 ${implTable[m][st]}`));
  check(`A2 ${m}月${st} QA镜像=真实实现`, () => assert.strictEqual(mirrorTable[m][st], implTable[m][st], `镜像 ${mirrorTable[m][st]} vs 实现 ${implTable[m][st]}`));
}

console.log('\n=== A3 9月接种逐日拆解（真实 resolveStageDayQty） ===');
const SEPT = { 1: 25536, 2: 38664, 3: 52464, 4: 52272, 8: 40368, 9: 39120, 10: 52464, 11: 52356, 12: 51888, 13: 52512, 14: 52368, 15: 51816, 16: 52200, 17: 52536, 19: 38364 };
const dayVals = {};
let daySum = 0;
const detail = [];
for (let d = 1; d <= 31; d++) {
  const v = resolveStageDayQty({ qtyMap, records, stage: 'phase2', year: YEAR, month: 9, day: d });
  dayVals[d] = v; daySum += v;
  if (v > 0) detail.push(`9/${d}=${v}`);
}
console.log('  ' + detail.join('、'));
console.log(`  逐日合计 = ${daySum}`);
for (const [d, exp] of Object.entries(SEPT)) {
  check(`A3 9/${d} phase2=${exp}`, () => assert.strictEqual(dayVals[d], exp, `实际 ${dayVals[d]}`));
}
check('A3 9月 phase2 逐日合计=704928 且有效天数=15', () => {
  assert.strictEqual(daySum, 704928, `合计 ${daySum}`);
  assert.strictEqual(detail.length, 15, `有效天数 ${detail.length}`);
});

// ================= B. 反向防回归 =================
console.log('\n=== B. 反向防回归 ===');
// B1 5-8 月三阶段与期望（=修复前值）一致
for (const m of [5, 6, 7, 8]) for (const st of STAGES) {
  check(`B1 ${m}月${st} 与修复前一致(${EXPECTED[m][st]})`, () => assert.strictEqual(implTable[m][st], EXPECTED[m][st], `实际 ${implTable[m][st]}`));
}
// B2 phase1 各月不受影响（与旧口径一致，因默认产量齐全）
for (const m of [5, 6, 7, 8, 9]) {
  check(`B2 ${m}月 phase1 新旧口径一致`, () => assert.strictEqual(implTable[m].phase1, qaLegacyMonthQty('phase1', YEAR, m), `新 ${implTable[m].phase1} 旧 ${qaLegacyMonthQty('phase1', YEAR, m)}`));
}
// B3 phase3 5-6 月为 0
for (const m of [5, 6]) {
  check(`B3 ${m}月 phase3=0`, () => assert.strictEqual(implTable[m].phase3, 0, `实际 ${implTable[m].phase3}`));
}
// B4 9月防污染：逐行相加值、新值、旧值
const rowSum9p2 = qaRowSum('phase2', YEAR, 9);
const legacy9p2 = qaLegacyMonthQty('phase2', YEAR, 9);
console.log(`  9月 phase2 逐行相加=${rowSum9p2} / 旧口径=${legacy9p2} / 新口径=${implTable[9].phase2}`);
check('B4 9月 phase2 逐行相加值=3545400（污染源）', () => assert.strictEqual(rowSum9p2, 3545400, `实际 ${rowSum9p2}`));
check('B4 9月 phase2 新口径≠逐行相加（未被污染）', () => assert.notStrictEqual(implTable[9].phase2, rowSum9p2));
check('B4 9月 phase2 新口径=704928', () => assert.strictEqual(implTable[9].phase2, 704928));
// B5 日模式
const snapForMonitor = { stagePieceworkRecords: records, defaultQuantities: qtyMap, dryingRates: {}, roomCards: {} };
const d8 = calcMonitorProductionStats({ year: YEAR, month: 9, day: 8, snapshot: snapForMonitor });
const d1 = calcMonitorProductionStats({ year: YEAR, month: 9, day: 1, snapshot: snapForMonitor });
const m9 = calcMonitorProductionStats({ year: YEAR, month: 9, snapshot: snapForMonitor });
console.log(`  日模式 9/8 lrInoculation=${d8.lrInoculation} (默认产量) ; 9/1=${d1.lrInoculation} (记录) ; 月模式=${m9.lrInoculation}`);
check('B5 日模式 9/8 接种=40368', () => assert.strictEqual(d8.lrInoculation, 40368, `实际 ${d8.lrInoculation}`));
check('B5 日模式 9/1 接种=25536', () => assert.strictEqual(d1.lrInoculation, 25536, `实际 ${d1.lrInoculation}`));
check('B5 月模式 9月接种=704928', () => assert.strictEqual(m9.lrInoculation, 704928, `实际 ${m9.lrInoculation}`));
// B6 planChain
const plan9 = calcDailyProductionRows(snapForMonitor, YEAR, 9);
console.log(`  calcDailyProductionRows(2026,9): rows=${plan9.rows.length}, totalBags=${plan9.totalBags}`);
check('B6 planChain 9月行数=15', () => assert.strictEqual(plan9.rows.length, 15, `实际 ${plan9.rows.length}`));
check('B6 planChain 9月 totalBags=704928', () => assert.strictEqual(plan9.totalBags, 704928, `实际 ${plan9.totalBags}`));

// ================= C. 边界与鲁棒性（合成数据） =================
console.log('\n=== C. 边界与鲁棒性（合成） ===');
const mkRec = (o) => Object.assign({ stageKey: 'phase2', year: 2026, month: 3, day: 1, quantity: 0, unit: '袋', dailyWage: 0 }, o);
// C1 同日多行不同值 → 取最大
check('C1 同日多行不同值→取max', () => {
  const recs = [mkRec({ day: 1, quantity: 100 }), mkRec({ day: 1, quantity: 300 }), mkRec({ day: 1, quantity: 200 })];
  assert.strictEqual(sumStageRecordsOfDay(recs, 'phase2', 2026, 3, 1), 300);
});
// C2 unit='框' ×12
check('C2 框×12 归一', () => {
  const recs = [mkRec({ day: 2, quantity: 10, unit: '框' })];
  assert.strictEqual(sumStageRecordsOfDay(recs, 'phase2', 2026, 3, 2), 120);
});
// C3 其它单位跳过
check('C3 吨/kg/计时/架/箱 跳过', () => {
  const recs = ['吨', 'kg', '计时', '架', '箱'].map((u, i) => mkRec({ day: 3, quantity: 999, unit: u, seq: i }));
  assert.strictEqual(sumStageRecordsOfDay(recs, 'phase2', 2026, 3, 3), 0);
});
// C4 quantity<=0
check('C4 quantity<=0 跳过', () => {
  const recs = [mkRec({ day: 4, quantity: 0 }), mkRec({ day: 4, quantity: -5 })];
  assert.strictEqual(sumStageRecordsOfDay(recs, 'phase2', 2026, 3, 4), 0);
});
// C5 isOnLeave 跳过
check('C5 isOnLeave 跳过', () => {
  const recs = [mkRec({ day: 5, quantity: 500, isOnLeave: true }), mkRec({ day: 5, quantity: 400, isOnLeave: false })];
  assert.strictEqual(sumStageRecordsOfDay(recs, 'phase2', 2026, 3, 5), 400);
});
// C6 默认产量优先于记录；且默认产量为负/0 时回退记录
check('C6 默认产量优先、0/负值回退记录', () => {
  const q = { 'phase2|2026-3-6': 777 };
  const recs = [mkRec({ day: 6, quantity: 200 })];
  assert.strictEqual(resolveStageDayQty({ qtyMap: q, records: recs, stage: 'phase2', year: 2026, month: 3, day: 6 }), 777);
  const q2 = { 'phase2|2026-3-6': 0, 'phase2|2026-3-7': -9 };
  assert.strictEqual(resolveStageDayQty({ qtyMap: q2, records: recs, stage: 'phase2', year: 2026, month: 3, day: 6 }), 200);
  assert.strictEqual(resolveStageDayQty({ qtyMap: q2, records: [mkRec({ day: 7, quantity: 50 })], stage: 'phase2', year: 2026, month: 3, day: 7 }), 50);
});
// C7 空月 / 两路皆无 → 0
check('C7 空月→0', () => {
  assert.strictEqual(sumStageQtyMonth({ qtyMap: {}, records: [], stage: 'phase2', year: 2026, month: 3 }), 0);
});
// C8 不存在日期/异常日期不崩溃
check('C8 非法日期(2月30日)不崩溃', () => {
  const v = sumStageRecordsOfDay([], 'phase2', 2026, 2, 30);
  assert.strictEqual(v, 0);
  const v2 = resolveStageDayQty({ qtyMap: {}, records: [], stage: 'phase2', year: 2026, month: 2, day: 30 });
  assert.strictEqual(v2, 0);
});
// C9 闰年 2028-02 迭代 29 天：默认产量挂 2/29 应计入
check('C9 闰年 2028-02 计 29 天', () => {
  const q = { 'phase2|2028-2-29': 12345 };
  assert.strictEqual(sumStageQtyMonth({ qtyMap: q, records: [], stage: 'phase2', year: 2028, month: 2 }), 12345);
  // 非闰年 2027-02 无 29 日 → 0
  assert.strictEqual(sumStageQtyMonth({ qtyMap: { 'phase2|2027-2-29': 999 }, records: [], stage: 'phase2', year: 2027, month: 2 }), 0);
});
// C10 性能：单次遍历（插桩计数 records 迭代次数）
check('C10 sumStageQtyMonth 单次遍历 O(N+D)，非逐日 filter', () => {
  let iterCount = 0;
  const N = 2000;
  const real = Array.from({ length: N }, (_, i) => mkRec({ day: (i % 28) + 1, quantity: 10 }));
  const counting = { [Symbol.iterator]() { let i = 0; return { next() { iterCount++; return i < N ? { value: real[i++], done: false } : { value: undefined, done: true }; } }; } };
  const sum = sumStageQtyMonth({ qtyMap: {}, records: counting, stage: 'phase2', year: 2026, month: 3 });
  // 单次遍历：iterator.next 调用 N+1 次（含末尾 done）；若 O(N×D) 则约为 N×31
  assert.ok(iterCount <= N + 2, `迭代次数 ${iterCount} 超过单次遍历阈值 ${N + 2}（疑似 O(N×D)）`);
  assert.strictEqual(sum, 28 * 10, `值 ${sum}`);
});

// ================= E. frontCost 只读核查 =================
console.log('\n=== E. frontCost 9月第二阶段分母核查（只读） ===');
const fc9 = calcFrontUnitCost(snapForMonitor, { year: YEAR, month: 9 });
const item2 = fc9.items.find((it) => it.label === '第二阶段');
// 手算 W2 = 9月 phase2 dailyWage 之和
let W2 = 0;
for (const r of records) { if (r.stageKey === 'phase2' && r.year === YEAR && r.month === 9) W2 += r.dailyWage || 0; }
const Q2 = item2.qty;
const inflation = Q2 > 0 ? 704928 / Q2 : null;
console.log(`  frontCost 9月 第二阶段: Q2(默认产量和)=${Q2}, W2=${W2}, W/Q=${item2.value} 元/袋, takeMonth=${item2.takeMonth}`);
console.log(`  该阶段若按看板口径 Q=704928 → W/Q=${W2 > 0 ? (W2 / 704928).toFixed(6) : 0} 元/袋`);
console.log(`  虚高倍数 = 704928/${Q2} = ${inflation}`);
check('E1 frontCost 9月 phase2 分母=40368（口径不一致，仅默认产量）', () => assert.strictEqual(Q2, 40368, `实际 ${Q2}`));
check('E2 frontCost 不消费 stageQtySource（分母仅默认产量和）', () => {
  // 若消费按日兜底，Q2 应为 704928；实测 40368 证明独立实现
  assert.notStrictEqual(Q2, 704928);
});

// ================= 汇总 =================
const failed = results.filter((r) => !r.pass);
console.log(`\n===== 结果：${results.length - failed.length}/${results.length} 通过 =====`);
if (failed.length) { console.log('失败项：'); for (const f of failed) console.log(`  FAIL ${f.name}: ${f.err}`); }
process.exit(failed.length ? 1 : 0);
