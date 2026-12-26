/**
 * QA 独立验证脚本（任务#19）：前段单袋成本分母（Q）同步按日兜底
 *
 * 独立复算：QA 自写镜像 + 真实实现（esbuild 打包）交叉比对；另做全仓取数面排查。
 * 输出重定向到文件（本会话 stdout 未回显）：node docs/qa-0920-frontcost-verify.cjs > .workbuddy/qa19.out 2>&1
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');
const SNAP = path.join(WB, 'tmp_snapshot.json');
const BAGS_PER_BASKET = 12;

const { sumStageQtyMonth } = require(path.join(WB, 'qa_stageQtySource.cjs'));
const { calcFrontUnitCost } = require(path.join(WB, 'qa_frontCost.cjs'));

const raw = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
const rows = Array.isArray(raw.data) ? raw.data : raw;
const pick = (t) => { const h = rows.find((r) => r && r.data_type === t); if (!h) return undefined; return typeof h.payload === 'string' ? JSON.parse(h.payload) : h.payload; };
const qtyMap = pick('stage_piecework_default_quantities') || {};
const records = pick('stage_piecework_records') || [];
const snapshot = { stagePieceworkRecords: records, defaultQuantities: qtyMap, dryingRates: {}, roomCards: {} };

const results = [];
function check(name, fn) { try { fn(); results.push({ name, pass: true }); } catch (e) { results.push({ name, pass: false, err: e.message }); } }
const log = (...a) => console.log(...a);

// ---------- QA 独立镜像 ----------
function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
function normBags(r) { const q = Number(r.quantity) || 0; if (q <= 0) return 0; if (r.unit === '袋') return q; if (r.unit === '框') return q * BAGS_PER_BASKET; return 0; }
function qaMonthQty(stage, y, m) {
  const dayMax = new Map();
  for (const r of records) { if (r.stageKey !== stage || r.year !== y || r.month !== m || r.isOnLeave === true) continue; const v = normBags(r); if (v > (dayMax.get(r.day) || 0)) dayMax.set(r.day, v); }
  let s = 0; const D = daysInMonth(y, m);
  for (let d = 1; d <= D; d++) { const def = qtyMap[`${stage}|${y}-${m}-${d}`]; s += (typeof def === 'number' && def > 0) ? def : (dayMax.get(d) || 0); }
  return s;
}
function directDefaultSum(stage, y, m) { // 修复前旧口径：仅默认产量逐日求和
  let s = 0; const D = daysInMonth(y, m);
  for (let d = 1; d <= D; d++) s += qtyMap[`${stage}|${y}-${m}-${d}`] || 0;
  return s;
}
function addDays(y, m, d, n) { const t = new Date(y, m - 1, d); t.setDate(t.getDate() + n); return { year: t.getFullYear(), month: t.getMonth() + 1, day: t.getDate() }; }
function qaPrimeMonth(y, m) { // 独立实现 M′：装袋量加权众数月，并列取最早
  const w = new Map(); const D = daysInMonth(y, m);
  for (let d = 1; d <= D; d++) { const q = qtyMap[`phase1|${y}-${m}-${d}`] || 0; if (q <= 0) continue; const t = addDays(y, m, d, 74); const mk = `${t.year}-${String(t.month).padStart(2, '0')}`; w.set(mk, (w.get(mk) || 0) + q); }
  let best = -1, pm = null;
  for (const mk of Array.from(w.keys()).sort()) { const v = w.get(mk); if (v > best) { best = v; pm = mk; } }
  return pm;
}
function stageWage(stage, y, m) { let s = 0; for (const r of records) { if (r.stageKey === stage && r.year === y && r.month === m) s += r.dailyWage || 0; } return Number(s.toFixed(2)); }

// ================= A. Q 逐月取值（真实实现 calcFrontUnitCost） =================
log('=== A. Q 逐月（真实 calcFrontUnitCost） ===');
const EXP = {
  5: { q1: 385080, q2: 385080, mprime: '2026-08', q3: 926510 },
  6: { q1: 964071, q2: 925473, mprime: '2026-08', q3: 926510 },
  7: { q1: 846696, q2: 846456, mprime: '2026-09', q3: 403311 },
  8: { q1: 822310, q2: 835882, mprime: '2026-10', q3: 0 },
  9: { q1: 679392, q2: 704928, mprime: '2026-11', q3: 0 },
};
log('月 | Q1 | Q2 | M′ | Q3 | (Q1旧/Q2旧)');
for (const m of [5, 6, 7, 8, 9]) {
  const r = calcFrontUnitCost(snapshot, { year: 2026, month: m });
  const it = r.items;
  log(`${m}月 | ${it[0].qty} | ${it[1].qty} | ${r.primeMonth} | ${it[2].qty} | (旧 ${directDefaultSum('phase1', 2026, m)}/${directDefaultSum('phase2', 2026, m)})`);
  check(`A Q1 ${m}月 = ${EXP[m].q1}`, () => assert.strictEqual(it[0].qty, EXP[m].q1, `实际 ${it[0].qty}`));
  check(`A Q2 ${m}月 = ${EXP[m].q2}`, () => assert.strictEqual(it[1].qty, EXP[m].q2, `实际 ${it[1].qty}`));
  check(`A M′ ${m}月 = ${EXP[m].mprime}`, () => assert.strictEqual(r.primeMonth, EXP[m].mprime, `实际 ${r.primeMonth}`));
  check(`A Q3 ${m}月(M′=${EXP[m].mprime}) = ${EXP[m].q3}`, () => assert.strictEqual(it[2].qty, EXP[m].q3, `实际 ${it[2].qty}`));
  // 镜像一致
  check(`A镜像 Q1/Q2 ${m}月 实现=镜像`, () => { assert.strictEqual(it[0].qty, qaMonthQty('phase1', 2026, m)); assert.strictEqual(it[1].qty, qaMonthQty('phase2', 2026, m)); });
  check(`A镜像 M′ ${m}月 实现=镜像`, () => assert.strictEqual(r.primeMonth, qaPrimeMonth(2026, m), `实现 ${r.primeMonth} 镜像 ${qaPrimeMonth(2026, m)}`));
  check(`A镜像 Q3 ${m}月 实现=镜像`, () => { const [py, pm] = r.primeMonth.split('-').map(Number); assert.strictEqual(it[2].qty, qaMonthQty('phase3', py, pm)); });
}
// A 红线：Q1 与修复前（仅默认产量）完全一致
for (const m of [5, 6, 7, 8, 9]) {
  check(`A红线 Q1 ${m}月 与修复前(仅默认产量)一致`, () => assert.strictEqual(sumStageQtyMonth({ qtyMap, records, stage: 'phase1', year: 2026, month: m }), directDefaultSum('phase1', 2026, m)));
}
// A 预期改善：Q2 5-8 修复前为 0
for (const m of [5, 6, 7, 8]) check(`A改善 Q2 ${m}月 修复前=0`, () => assert.strictEqual(directDefaultSum('phase2', 2026, m), 0));
check('A改善 Q2 9月 修复前=40368', () => assert.strictEqual(directDefaultSum('phase2', 2026, 9), 40368));

// ================= B. 9 月单袋成本专项 =================
log('\n=== B. 9月单袋成本专项（真实 M′ 口径） ===');
const r9 = calcFrontUnitCost(snapshot, { year: 2026, month: 9 });
const W1 = stageWage('phase1', 2026, 9), W2 = stageWage('phase2', 2026, 9);
log(`  M′ = ${r9.primeMonth}（期望 2026-11）`);
log(`  item1 装袋: W1=${W1} Q1=${r9.items[0].qty} W/Q=${r9.items[0].value}`);
log(`  item2 接种: W2=${W2} Q2=${r9.items[1].qty} W/Q=${r9.items[1].value}`);
log(`  item3 搔菌: M′=${r9.items[2].takeMonth} W3=${r9.items[2].wage} Q3=${r9.items[2].qty} W/Q=${r9.items[2].value} missing=${r9.items[2].missing}`);
log(`  合计 total = ${r9.total}（工程师报 0.04）`);
check('B M′=2026-11', () => assert.strictEqual(r9.primeMonth, '2026-11', `实际 ${r9.primeMonth}`));
check('B item1=0.03 (W1=17136.13,Q1=679392)', () => { assert.strictEqual(r9.items[0].value, 0.03, `实际 ${r9.items[0].value}`); assert.strictEqual(r9.items[0].qty, 679392); assert.strictEqual(W1, 17136.13, `W1 实际 ${W1}`); });
check('B item2=0.01 (W2=8345.25,Q2=704928)', () => { assert.strictEqual(r9.items[1].value, 0.01, `实际 ${r9.items[1].value}`); assert.strictEqual(W2, 8345.25, `W2 实际 ${W2}`); });
check('B item3=0 且 missing', () => { assert.strictEqual(r9.items[2].value, 0); assert.strictEqual(r9.items[2].qty, 0); assert.strictEqual(r9.items[2].missing, true); });
check('B 合计=0.04', () => assert.strictEqual(r9.total, 0.04, `实际 ${r9.total}`));
// 修复前（Q 仅默认产量）合计
const preTotal = Number((W1 / directDefaultSum('phase1', 2026, 9) + W2 / directDefaultSum('phase2', 2026, 9) + r9.items[2].wage / (directDefaultSum('phase3', 2026, 11) || 1)).toFixed(2));
log(`  修复前合计（Q 仅默认产量）= ${preTotal}（工程师报 0.24）`);
// 0.08 替代口径：若第三项取 9 月 phase3（M′=2026-09）
const W3_9 = stageWage('phase3', 2026, 9);
const Q3_9 = sumStageQtyMonth({ qtyMap, records, stage: 'phase3', year: 2026, month: 9 });
const altTotal = Number((r9.items[0].value + r9.items[1].value + (Q3_9 > 0 ? W3_9 / Q3_9 : 0)).toFixed(2));
log(`  若第三项改取 9 月 phase3（M′=2026-09）: W3=${W3_9} Q3=${Q3_9} → item3=${Q3_9 > 0 ? (W3_9 / Q3_9).toFixed(4) : 0}, 合计≈${altTotal}`);
log(`  → 0.08 需 M′ 口径改为「搔菌取所选月(9月)」才成立，与现实现「装袋+74加权众数月(11月)」不同`);

// ================= C. 全仓取数面排查 =================
log('\n=== C. 直读 defaultQuantities 的月份分歧扫描（旧口径 vs 按日兜底） ===');
const ymSet = new Set();
for (const r of records) ymSet.add(`${r.year}-${r.month}`);
for (const k of Object.keys(qtyMap)) { const p = k.split('|')[1].split('-'); ymSet.add(`${p[0]}-${p[1]}`); }
const div = { phase1: [], phase2: [], phase3: [] };
for (const ym of Array.from(ymSet).sort()) {
  const [y, m] = ym.split('-').map(Number);
  for (const st of ['phase1', 'phase2', 'phase3']) {
    const oldV = directDefaultSum(st, y, m);
    const newV = sumStageQtyMonth({ qtyMap, records, stage: st, year: y, month: m });
    if (oldV !== newV) div[st].push(`${y}-${String(m).padStart(2, '0')}:${oldV}->${newV}`);
  }
}
log(`  phase1 分歧月份数 = ${div.phase1.length} ${div.phase1.join(' ') || '(无 → phase1直读安全)'}`);
log(`  phase2 分歧月份数 = ${div.phase2.length} ${div.phase2.join(' ')}`);
log(`  phase3 分歧月份数 = ${div.phase3.length} ${div.phase3.join(' ')}`);

// ================= D. 静态与回归 =================
log('\n=== D. sumStageRecordsOfDay 去 export 复核 ===');
const qExports = Object.keys(require(path.join(WB, 'qa_stageQtySource.cjs')));
log(`  stageQtySource 导出 = ${qExports.join(', ')}`);
check('D sumStageRecordsOfDay 不再导出', () => assert.ok(!qExports.includes('sumStageRecordsOfDay')));
check('D resolveStageDayQty/sumStageQtyMonth 仍导出', () => { assert.ok(qExports.includes('resolveStageDayQty')); assert.ok(qExports.includes('sumStageQtyMonth')); });

const failed = results.filter((r) => !r.pass);
log(`\n===== 结果：${results.length - failed.length}/${results.length} 通过 =====`);
for (const f of failed) log(`  FAIL ${f.name}: ${f.err}`);
process.exit(failed.length ? 1 : 0);
