/**
 * 修复校验脚本：监测看板 9 月接种取数纠偏（2026-09-20 sept-inoc）
 *
 * 目的：用【真实的 stageQtySource 实现】跑线上真实快照，验证「按日判定 + 同日去重取一条」
 * 后各月三阶段取值命中验收基准；并对照修复前的「整月判定 + 逐行相加」旧口径展示膨胀。
 *
 * 运行（WorkBuddy 内置 node）：
 *   1) 抓快照：
 *      curl -s "http://127.0.0.1/api/data/latest?user_id=1" -o .workbuddy/tmp_snapshot.json
 *   2) 用 esbuild 把真实实现打包成 cjs（不重写镜像）：
 *      node_modules/.bin/esbuild src/services/stageQtySource.ts --bundle --format=cjs \
 *        --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/tmp_stageQtySource.cjs
 *   3) 运行本脚本：
 *      "C:/Users/Administrator/.workbuddy/binaries/node/versions/22.22.2-2/node.exe" \
 *        docs/bugfix-0920-sept-inoc-check.cjs
 *
 * 退出码：0 = 全部命中；1 = 有断言失败。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SNAPSHOT_PATH = process.env.SNAPSHOT_PATH || path.join(ROOT, '.workbuddy', 'tmp_snapshot.json');
const BUNDLE_PATH = process.env.BUNDLE_PATH || path.join(ROOT, '.workbuddy', 'tmp_stageQtySource.cjs');

// ---- 加载真实实现（esbuild 打包产物，非镜像重写） ----
if (!fs.existsSync(BUNDLE_PATH)) {
  console.error(`[FATAL] 缺少真实实现打包产物：${BUNDLE_PATH}`);
  console.error('请先执行：node_modules/.bin/esbuild src/services/stageQtySource.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/tmp_stageQtySource.cjs');
  process.exit(1);
}
const qtySource = require(BUNDLE_PATH);
const { sumStageQtyMonth, resolveStageDayQty } = qtySource;
if (typeof sumStageQtyMonth !== 'function' || typeof resolveStageDayQty !== 'function') {
  console.error('[FATAL] 打包产物缺少 sumStageQtyMonth / resolveStageDayQty 导出');
  process.exit(1);
}

// ---- 加载真实 frontCost 实现（esbuild 打包产物） ----
const FRONTCOST_BUNDLE_PATH = process.env.FRONTCOST_BUNDLE_PATH || path.join(ROOT, '.workbuddy', 'tmp_frontCost.cjs');
if (!fs.existsSync(FRONTCOST_BUNDLE_PATH)) {
  console.error(`[FATAL] 缺少 frontCost 打包产物：${FRONTCOST_BUNDLE_PATH}`);
  console.error('请先执行：node_modules/.bin/esbuild src/services/frontCost.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/tmp_frontCost.cjs');
  process.exit(1);
}
const frontCost = require(FRONTCOST_BUNDLE_PATH);
const { calcFrontUnitCost } = frontCost;
if (typeof calcFrontUnitCost !== 'function') {
  console.error('[FATAL] frontCost 打包产物缺少 calcFrontUnitCost 导出');
  process.exit(1);
}

// ---- 加载真实快照 ----
if (!fs.existsSync(SNAPSHOT_PATH)) {
  console.error(`[FATAL] 缺少快照：${SNAPSHOT_PATH}`);
  process.exit(1);
}
const snapRaw = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
const rows = Array.isArray(snapRaw.data) ? snapRaw.data : snapRaw;
const pick = (type) => {
  const hit = rows.find((r) => r && r.data_type === type);
  return hit ? hit.payload : undefined;
};
const defaultQuantities = pick('stage_piecework_default_quantities') || {};
const records = pick('stage_piecework_records') || [];
console.log(`快照：records=${records.length} 行，defaultQuantities=${Object.keys(defaultQuantities).length} 键`);

// ---- 验收基准（单位：袋） ----
const EXPECTED = {
  5: { phase1: 385080, phase2: 385080, phase3: 0 },
  6: { phase1: 964071, phase2: 925473, phase3: 0 },
  7: { phase1: 846696, phase2: 846456, phase3: 113196 },
  8: { phase1: 822310, phase2: 835882, phase3: 926510 },
  9: { phase1: 679392, phase2: 704928, phase3: 403311 },
};
const STAGES = ['phase1', 'phase2', 'phase3'];
const YEAR = 2026;

// ---- 修复前旧口径（整月判定 + 逐行相加），仅用于对照展示 ----
function getDaysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
function legacyRecordQtyInBags(r) {
  const qty = Number(r && r.quantity) || 0;
  if (qty <= 0) return 0;
  if (r.unit === '袋') return qty;
  if (r.unit === '框') return qty * 12;
  return 0;
}
function legacyHasMonthDefaults(stage, y, m) {
  for (let d = 1; d <= getDaysInMonth(y, m); d++) {
    const v = defaultQuantities[`${stage}|${y}-${m}-${d}`];
    if (typeof v === 'number' && v > 0) return true;
  }
  return false;
}
function legacyMonthQty(stage, y, m) {
  if (legacyHasMonthDefaults(stage, y, m)) {
    let s = 0;
    for (let d = 1; d <= getDaysInMonth(y, m); d++) s += defaultQuantities[`${stage}|${y}-${m}-${d}`] || 0;
    return s;
  }
  let s = 0; // 逐行相加（旧实现，会膨胀）
  for (const r of records) {
    if (r.stageKey !== stage || r.year !== y || r.month !== m || r.isOnLeave === true) continue;
    s += legacyRecordQtyInBags(r);
  }
  return s;
}

// ---- 断言工具 ----
const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); console.log(`  PASS  ${name}`); }
  catch (e) { results.push({ name, pass: false, err: e.message }); console.log(`  FAIL  ${name}\n        ${e.message}`); }
}
const assert = require('assert');

console.log('\n=== 1. 各月三阶段取值（真实实现 sumStageQtyMonth） ===');
const actualTable = {};
console.log('月份 | 装袋phase1 | 接种phase2 | 搔菌phase3 | (修复前旧口径对照 phase1/phase2/phase3)');
for (const m of [5, 6, 7, 8, 9]) {
  const cur = {};
  const legacy = {};
  for (const st of STAGES) {
    cur[st] = sumStageQtyMonth({ qtyMap: defaultQuantities, records, stage: st, year: YEAR, month: m });
    legacy[st] = legacyMonthQty(st, YEAR, m);
  }
  actualTable[m] = cur;
  console.log(
    `${m} 月 | ${cur.phase1} | ${cur.phase2} | ${cur.phase3} | (旧: ${legacy.phase1}/${legacy.phase2}/${legacy.phase3})`,
  );
}

for (const m of [5, 6, 7, 8, 9]) {
  for (const st of STAGES) {
    check(`${m} 月 ${st} = ${EXPECTED[m][st]}`, () => {
      assert.strictEqual(actualTable[m][st], EXPECTED[m][st], `实际 ${actualTable[m][st]}`);
    });
  }
}

console.log('\n=== 2. 核心纠偏点：9 月接种逐日拆解（真实实现 resolveStageDayQty） ===');
const SEPT_PHASE2_DAYS = {
  1: 25536, 2: 38664, 3: 52464, 4: 52272, 8: 40368, 9: 39120, 10: 52464,
  11: 52356, 12: 51888, 13: 52512, 14: 52368, 15: 51816, 16: 52200, 17: 52536, 19: 38364,
};
let daySum = 0;
const dayDetail = [];
for (let d = 1; d <= 31; d++) {
  const v = resolveStageDayQty({ qtyMap: defaultQuantities, records, stage: 'phase2', year: YEAR, month: 9, day: d });
  if (v > 0) { dayDetail.push(`9/${d}=${v}`); }
  daySum += v;
}
console.log('  ' + dayDetail.join('、'));
console.log(`  逐日合计 = ${daySum}（应 = 704928）`);
for (const [d, exp] of Object.entries(SEPT_PHASE2_DAYS)) {
  check(`9/${d} phase2 = ${exp}`, () => {
    const v = resolveStageDayQty({ qtyMap: defaultQuantities, records, stage: 'phase2', year: YEAR, month: 9, day: +d });
    assert.strictEqual(v, exp, `实际 ${v}`);
  });
}
check('9 月 phase2 逐日取值为 15 天（默认产量仅 9/8，其余回退记录日总量）', () => {
  assert.strictEqual(dayDetail.length, 15, `实际有值天数 ${dayDetail.length}`);
});
check('9 月 phase2 逐日合计 = 704928（月模式与逐日一致）', () => {
  assert.strictEqual(daySum, 704928, `实际 ${daySum}`);
});

console.log('\n=== 3. 证据：285 个有记录的天，无一天存在两个不同 quantity 值 ===');
const perDayValues = new Map(); // key stage|y-m-d -> Set(归一值，含 0)
for (const r of records) {
  if (r.stageKey !== 'phase1' && r.stageKey !== 'phase2' && r.stageKey !== 'phase3') continue;
  if (r.isOnLeave === true) continue;
  const bags = legacyRecordQtyInBags(r);
  const k = `${r.stageKey}|${r.year}-${r.month}-${r.day}`;
  if (!perDayValues.has(k)) perDayValues.set(k, new Set());
  perDayValues.get(k).add(bags);
}
let multiValuedDays = 0;
for (const set of perDayValues.values()) if (set.size > 1) multiValuedDays++;
console.log(`  有记录的天数 = ${perDayValues.size}，存在多值的天数 = ${multiValuedDays}`);
check('有记录的天数 = 285', () => {
  assert.strictEqual(perDayValues.size, 285, `实际 ${perDayValues.size}`);
});
check('同日多行恒为「同一日总量重复」（无一天存在多值）', () => {
  assert.strictEqual(multiValuedDays, 0, `存在多值的天数 = ${multiValuedDays}`);
});

console.log('\n=== 4. 回归红线：5-8 月三阶段与修复前旧口径一致 ===');
for (const m of [5, 6, 7, 8]) {
  for (const st of STAGES) {
    check(`${m} 月 ${st} 新旧口径一致（= ${EXPECTED[m][st]}）`, () => {
      const nw = actualTable[m][st];
      const old = legacyMonthQty(st, YEAR, m);
      assert.strictEqual(nw, old, `新 ${nw} vs 旧 ${old}`);
    });
  }
}
check('9 月接种纠偏：旧口径 40368 → 新口径 704928（+664560）', () => {
  assert.strictEqual(legacyMonthQty('phase2', YEAR, 9), 40368, '旧口径应为 40368');
  assert.strictEqual(actualTable[9].phase2, 704928, '新口径应为 704928');
});

// ---- 5. 前段单袋成本分母 Q（真实 frontCost，按日兜底） ----
console.log('\n=== 5. 前段单袋成本分母 Q（真实 frontCost，按日兜底） ===');
const snapshot = { defaultQuantities, stagePieceworkRecords: records, dryingRates: {}, roomCards: {} };
/** 修复前口径：某阶段某月仅「每日默认产量」逐日求和（frontCost 旧 stageMonthQty） */
function legacyStageMonthQty(stage, y, m) {
  let s = 0;
  for (let d = 1; d <= getDaysInMonth(y, m); d++) s += defaultQuantities[`${stage}|${y}-${m}-${d}`] || 0;
  return s;
}
const frontTable = {};
console.log('月份 | Q1(装袋,M) | Q2(接种,M) | M′ | Q3(M′) | 旧Q2(仅默认产量) | 单袋成本合计');
for (const m of [5, 6, 7, 8, 9]) {
  const r = calcFrontUnitCost(snapshot, { year: YEAR, month: m });
  const [it1, it2, it3] = r.items;
  frontTable[m] = { q1: it1.qty, q2: it2.qty, q3: it3.qty, q3missing: it3.missing, take3: it3.takeMonth, total: r.total, primeMonth: r.primeMonth, items: r.items };
  console.log(`  ${m} 月 | ${it1.qty} | ${it2.qty} | ${r.primeMonth} | ${it3.qty}${it3.missing ? '(缺失⚠)' : ''} | ${legacyStageMonthQty('phase2', YEAR, m)} | ${r.total}`);
}

for (const m of [5, 6, 7, 8, 9]) {
  check(`${m} 月 Q1(装袋) == ${EXPECTED[m].phase1}（与看板同口径）`, () => {
    assert.strictEqual(frontTable[m].q1, EXPECTED[m].phase1, `实际 ${frontTable[m].q1}`);
  });
  check(`${m} 月 Q2(接种) == ${EXPECTED[m].phase2}（与看板同口径）`, () => {
    assert.strictEqual(frontTable[m].q2, EXPECTED[m].phase2, `实际 ${frontTable[m].q2}`);
  });
}
check('5-8 月 Q2 修复前（仅默认产量）= 0 → 修复后为真实值（分母不再为 0）', () => {
  for (const m of [5, 6, 7, 8]) {
    assert.strictEqual(legacyStageMonthQty('phase2', YEAR, m), 0, `${m} 月旧 Q2 应为 0`);
    assert.ok(frontTable[m].q2 > 0, `${m} 月新 Q2 应 > 0`);
    assert.strictEqual(frontTable[m].q2, EXPECTED[m].phase2, `${m} 月新 Q2 应 = 表值`);
  }
});
check('9 月接种 Q2：40368 → 704928', () => {
  assert.strictEqual(legacyStageMonthQty('phase2', YEAR, 9), 40368, '旧 Q2 应为 40368');
  assert.strictEqual(frontTable[9].q2, 704928, '新 Q2 应为 704928');
});
check('9 月 Q1(装袋) 不变 = 679392（phase1 各月默认产量齐全，按日兜底为等价 no-op）', () => {
  assert.strictEqual(frontTable[9].q1, 679392, '新 Q1 应为 679392');
  assert.strictEqual(legacyStageMonthQty('phase1', YEAR, 9), 679392, '旧 Q1 应为 679392');
});

// ---- 6. 9 月单袋成本对照（W 不变，仅 Q 变） ----
console.log('\n=== 6. 9 月单袋成本对照（W 不变，仅 Q 变；第三项按接口取 M′） ===');
const r9 = calcFrontUnitCost(snapshot, { year: YEAR, month: 9 });
const [py9, pm9] = (r9.primeMonth || '').split('-').map(Number);
const legacyQ9 = [
  legacyStageMonthQty('phase1', YEAR, 9),
  legacyStageMonthQty('phase2', YEAR, 9),
  r9.primeMonth ? legacyStageMonthQty('phase3', py9, pm9) : 0,
];
const legacyVal9 = r9.items.map((it, i) => (legacyQ9[i] > 0 ? Number((it.wage / legacyQ9[i]).toFixed(2)) : 0));
const legacyTotal9 = Number(legacyVal9.reduce((s, v) => s + v, 0).toFixed(2));
console.log(`  9月 第二阶段(接种): 旧 Q=${legacyQ9[1]} v=${legacyVal9[1]} → 新 Q=${r9.items[1].qty} v=${r9.items[1].value}（W=${r9.items[1].wage} 不变）`);
console.log(`  9月 三项(旧): ${r9.items.map((it, i) => `${it.label}=${legacyQ9[i] > 0 ? legacyVal9[i] : '⚠'}`).join(' + ')} = ${legacyTotal9}`);
console.log(`  9月 三项(新): ${r9.items.map((it) => `${it.label}=${it.missing ? '⚠' : it.value}`).join(' + ')} = ${r9.total}`);
// 对照：若第三项按「所选月 M」取 phase3(9 月) 的假设口径（team-lead 预期 0.28→0.08 的来源）
let w3M9 = 0;
for (const rr of records) if (rr.stageKey === 'phase3' && rr.year === YEAR && rr.month === 9) w3M9 += rr.dailyWage || 0;
const q3M9 = sumStageQtyMonth({ qtyMap: defaultQuantities, records, stage: 'phase3', year: YEAR, month: 9 });
const mBasedNew = Number((r9.items[0].value + r9.items[1].value + (q3M9 > 0 ? Number((w3M9 / q3M9).toFixed(2)) : 0)).toFixed(2));
const mBasedLegacy = Number((legacyVal9[0] + legacyVal9[1] + (legacyStageMonthQty('phase3', YEAR, 9) > 0 ? Number((w3M9 / legacyStageMonthQty('phase3', YEAR, 9)).toFixed(2)) : 0)).toFixed(2));
console.log(`  〔对照〕若第三项改用「所选月 M」phase3(9月)(W=${w3M9}, Q=${q3M9}): 旧合计≈${mBasedLegacy} → 新合计≈${mBasedNew}（此为 team-lead 预期 0.28→0.08 的来源）`);
check('9 月第二阶段单袋成本：0.21 → 0.01（W=8345.25 不变）', () => {
  assert.strictEqual(legacyVal9[1], 0.21, `旧值 实际 ${legacyVal9[1]}`);
  assert.strictEqual(r9.items[1].value, 0.01, `新值 实际 ${r9.items[1].value}`);
  assert.strictEqual(r9.items[1].wage, 8345.25, `W 实际 ${r9.items[1].wage}`);
});
check('9 月第一阶段单袋成本不变（0.03）', () => {
  assert.strictEqual(legacyVal9[0], 0.03, `旧值 实际 ${legacyVal9[0]}`);
  assert.strictEqual(r9.items[0].value, 0.03, `新值 实际 ${r9.items[0].value}`);
});
check('9 月前段单袋成本合计（真实 M′ 口径）：旧 0.24 → 新 0.04', () => {
  assert.strictEqual(legacyTotal9, 0.24, `旧合计 实际 ${legacyTotal9}`);
  assert.strictEqual(r9.total, 0.04, `新合计 实际 ${r9.total}`);
});
check('〔对照说明〕9 月若第三项按「所选月 M」的 phase3 取值：旧 0.28 → 新 0.08（team-lead 预期 0.28→0.08 之来源；实际接口第三项取 M′）', () => {
  assert.strictEqual(mBasedLegacy, 0.28, `M 口径旧合计 实际 ${mBasedLegacy}`);
  assert.strictEqual(mBasedNew, 0.08, `M 口径新合计 实际 ${mBasedNew}`);
});

const failed = results.filter((r) => !r.pass);
console.log(`\n===== 结果：${results.length - failed.length}/${results.length} 通过 =====`);
process.exit(failed.length ? 1 : 0);
