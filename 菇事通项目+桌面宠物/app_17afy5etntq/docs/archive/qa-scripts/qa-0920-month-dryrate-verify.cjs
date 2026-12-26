/**
 * QA 独立验证脚本：当月综合烘干率 + 每日生产新增两列 + 生产计划配色（2026-09-20，task #21）
 *
 * 由 QA（严过关）独立编写：不采信工程师自测脚本的期望值，全部由 QA 从原始快照
 * （.workbuddy/tmp_snapshot.json，curl /api/data/latest?user_id=1）自行聚合复算，
 * 并用【真实实现】（esbuild 打包产物）跑一遍证明「实现」与「口径」一致。
 *
 * 打包命令（真实实现，非镜像重写）：
 *   node_modules/.bin/esbuild src/data/stagePiecework.ts  --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa_stagePiecework.cjs
 *   node_modules/.bin/esbuild src/services/monitorStats.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa_monitorStats.cjs
 *   node_modules/.bin/esbuild src/services/planChain.ts    --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa_planChain.cjs
 * 运行：node docs/qa-0920-month-dryrate-verify.cjs
 * 退出码：0 = 全部通过；1 = 有断言失败。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');
const SNAP = process.env.SNAPSHOT_PATH || path.join(WB, 'tmp_snapshot.json');

// ---- localStorage 垫片（供 stagePiecework 的 load/save 走真实实现） ----
const __ls = {};
global.localStorage = {
  getItem: (k) => (k in __ls ? __ls[k] : null),
  setItem: (k, v) => { __ls[k] = String(v); },
  removeItem: (k) => { delete __ls[k]; },
  clear: () => { for (const k of Object.keys(__ls)) delete __ls[k]; },
};

const stage = require(path.join(WB, 'qa_stagePiecework.cjs'));
const monitor = require(path.join(WB, 'qa_monitorStats.cjs'));
const plan = require(path.join(WB, 'qa_planChain.cjs'));
const {
  getMonthDryingRate, getStoredMonthDryingRate, DEFAULT_DRYING_RATE_PERCENT,
  makeDryingRateKey, loadDryingRates, saveDryingRates, STAGE_DRYING_RATES_KEY,
} = stage;
const { calcMonitorProductionStats } = monitor;
const { calcDailyProductionRows, buildHarvestDailyValue } = plan;

// ---- 原始快照独立解析 ----
const parseMaybe = (x) => (typeof x === 'string' ? JSON.parse(x) : x);
const raw = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
const dataRows = Array.isArray(raw.data) ? raw.data : raw;
const pick = (t) => { const h = dataRows.find((r) => r && r.data_type === t); return h ? parseMaybe(h.payload) : undefined; };
const records = pick('stage_piecework_records') || [];
const qtyMap = pick('stage_piecework_default_quantities') || {};
const dryingRates = pick('stage_drying_rates') || {};
const snapshot = { stagePieceworkRecords: records, defaultQuantities: qtyMap, dryingRates, roomCards: {} };
console.log(`[快照] records=${records.length} 行, defaultQuantities=${Object.keys(qtyMap).length} 键, dryingRates=${JSON.stringify(dryingRates)}`);

// ================= QA 独立镜像聚合（自写口径，不复用实现内部逻辑） =================
// 鲜菇采收：stageKey='harvest'，按 groupId|年-月-日 去重取一条，批次一+批次二
function qaHarvestByDay() {
  const seen = new Set();
  const byDay = new Map();
  for (const r of records) {
    if (r.stageKey !== 'harvest') continue;
    const k = `${r.groupId}|${r.year}-${r.month}-${r.day}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const key = `${r.year}-${String(r.month).padStart(2, '0')}-${String(r.day).padStart(2, '0')}`;
    byDay.set(key, (byDay.get(key) || 0) + (r.batchPrimaryTotalYield || 0) + (r.batchSecondaryTotalYield || 0));
  }
  return byDay;
}
const qaByDay = qaHarvestByDay();
function qaMonthHarvest(y, m) {
  let s = 0;
  const pre = `${y}-${String(m).padStart(2, '0')}-`;
  for (const [k, v] of qaByDay) if (k.startsWith(pre)) s += v;
  return Number(s.toFixed(2));
}
console.log(`[QA镜像] 采收按日 value #2026-09-18=${qaByDay.get('2026-09-18')}, #2026-09-01=${qaByDay.get('2026-09-01')}`);
console.log(`[QA镜像] 采收月合计 08=${qaMonthHarvest(2026, 8)} 09=${qaMonthHarvest(2026, 9)} 05/06/07=${qaMonthHarvest(2026, 5)}/${qaMonthHarvest(2026, 6)}/${qaMonthHarvest(2026, 7)}`);

const results = [];
const observations = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); }
  catch (e) { results.push({ name, pass: false, err: e.message }); }
}
/** 观察项：不参与通过/失败计数，仅记录实测行为（用于健壮性缺口的定性报告） */
function observe(name, fn) {
  try { fn(); observations.push({ name, note: 'OK' }); }
  catch (e) { observations.push({ name, note: e.message }); }
}
const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;

// ================= A. 改动三 · 独立数值回归（最高优先级） =================
console.log('\n=== A. 当月综合烘干率数值回归（QA复算 vs 真实实现） ===');
const m9Harvest = qaMonthHarvest(2026, 9);
const m8Harvest = qaMonthHarvest(2026, 8);
const expM9 = Number((m9Harvest * DEFAULT_DRYING_RATE_PERCENT / 100).toFixed(2));
const expM8 = Number((m8Harvest * DEFAULT_DRYING_RATE_PERCENT / 100).toFixed(2));
const expD18 = Number((qaByDay.get('2026-09-18') * DEFAULT_DRYING_RATE_PERCENT / 100).toFixed(2));
const expD1 = Number((qaByDay.get('2026-09-01') * DEFAULT_DRYING_RATE_PERCENT / 100).toFixed(2));
console.log(`  QA复算：9月采收=${m9Harvest} → lrDry=${expM9}；8月采收=${m8Harvest} → lrDry=${expM8}`);
console.log(`  QA复算：9/18 lrDry=${expD18}；9/1 lrDry=${expD1}`);

const s9 = calcMonitorProductionStats({ year: 2026, month: 9, snapshot });
const s8 = calcMonitorProductionStats({ year: 2026, month: 8, snapshot });
const d18 = calcMonitorProductionStats({ year: 2026, month: 9, day: 18, snapshot });
const d1 = calcMonitorProductionStats({ year: 2026, month: 9, day: 1, snapshot });
console.log(`  真实实现：9月 lrHarvest=${s9.lrHarvest} lrDry=${s9.lrDry}；8月 lrDry=${s8.lrDry}；9/18 lrDry=${d18.lrDry}；9/1 lrDry=${d1.lrDry}`);

check('A1 2026-09 月模式 lrDry = 392800.20×11.29% = 44347.14 (±0.5)', () => assert.ok(near(s9.lrDry, 44347.14), `实际 ${s9.lrDry}`));
check('A1b 实现 lrDry == QA复算(44347.14)', () => assert.ok(near(s9.lrDry, expM9), `实现 ${s9.lrDry} vs QA ${expM9}`));
check('A2 2026-09-18 日模式 lrDry = 10984.2×11.29% = 1240.12 (±0.5)', () => assert.ok(near(d18.lrDry, 1240.12), `实际 ${d18.lrDry}`));
check('A2b 日模式实现 == QA复算', () => assert.ok(near(d18.lrDry, expD18), `实现 ${d18.lrDry} vs QA ${expD18}`));
check('A3 2026-08 月模式 lrDry = 150314×11.29% = 16970.45 (±0.5)', () => assert.ok(near(s8.lrDry, 16970.45), `实际 ${s8.lrDry}`));
check('A3b 8月实现 == QA复算', () => assert.ok(near(s8.lrDry, expM8), `实现 ${s8.lrDry} vs QA ${expM8}`));

// getMonthDryingRate 四类用例
const g1 = getMonthDryingRate({ '2026-9-19': 11.29 }, 2026, 9);
const g2 = getMonthDryingRate({ '2026-7-5': 12 }, 2026, 9);   // 跨月追溯
const g3 = getMonthDryingRate({}, 2026, 8);                    // 默认
const g4 = getMonthDryingRate({ '2026-9-3': 10, '2026-9-19': 11.29 }, 2026, 9); // 同月最大 day
check('A4 同月最大 day → 11.29', () => assert.strictEqual(g1, 11.29));
check('A5 跨月向前追溯(2026-7-5=12) → 12', () => assert.strictEqual(g2, 12));
check('A6 空 map → 默认 11.29', () => assert.strictEqual(g3, 11.29));
check('A7 同月多 key 取最大 day → 11.29', () => assert.strictEqual(g4, 11.29));
check('A8 DEFAULT_DRYING_RATE_PERCENT === 11.29', () => assert.strictEqual(DEFAULT_DRYING_RATE_PERCENT, 11.29));

// ================= B. 改动三 · 边界与鲁棒性 =================
console.log('\n=== B. 边界与鲁棒性（QA 自设计挖坑） ===');
// B1 键格式健壮性：月份补零的 key 'YYYY-MM-DD'
const b1a = getStoredMonthDryingRate({ '2026-09-19': 13.5 }, 2026, 9);
const b1b = getMonthDryingRate({ '2026-09-19': 13.5 }, 2026, 9);
console.log(`  B1 补零 key {'2026-09-19':13.5}: getStored=${b1a}, getMonth=${b1b}`);
// B1：收口后应能容忍补零 key（'YYYY-MM-DD'）
check('B1 非规范补零 key 被识别（getStored=13.5）', () => assert.strictEqual(b1a, 13.5));
check('B1b 非规范补零 key 影响 getMonth（=13.5）', () => assert.strictEqual(b1b, 13.5));

// B2 跨 24 个月边界
// 2026-09 向前追溯窗口 = [2024-09(i=24), 2026-09(i=0)]
const b2_24 = getMonthDryingRate({ '2024-9-15': 15 }, 2026, 9);  // 恰好 24 月前
const b2_25 = getMonthDryingRate({ '2024-8-15': 15 }, 2026, 9);  // 25 月前
const b2_26 = getMonthDryingRate({ '2024-7-15': 15 }, 2026, 9);  // 26 月前
console.log(`  B2 24月前=${b2_24}（期望 15）；25月前=${b2_25}（期望 11.29）；26月前=${b2_26}（期望 11.29）`);
check('B2 恰好 24 月前有值 → 取 15', () => assert.strictEqual(b2_24, 15));
check('B2b 25 月前有值 → 超上限回退默认 11.29', () => assert.strictEqual(b2_25, 11.29));
check('B2c 26 月前有值 → 回退默认 11.29', () => assert.strictEqual(b2_26, 11.29));

// B3 rate = 0 语义
const b3s = getStoredMonthDryingRate({ '2026-9-1': 0 }, 2026, 9);
const b3m = getMonthDryingRate({ '2026-9-1': 0 }, 2026, 9);
const s0 = calcMonitorProductionStats({ year: 2026, month: 9, snapshot: { ...snapshot, dryingRates: { '2026-9-1': 0 } } });
console.log(`  B3 rate=0: getStored=${b3s}, getMonth=${b3m}, 月模式 lrDry=${s0.lrDry}`);
check('B3 rate=0 视为有效填写（getStored=0 非 undefined）', () => assert.strictEqual(b3s, 0));
check('B3b getMonth(rate=0)=0', () => assert.strictEqual(b3m, 0));
check('B3c rate=0 → 月模式 lrDry=0（未回退 11.29）', () => assert.strictEqual(s0.lrDry, 0));

// B4 同月多 key 取最大 day（顺序无关）
const b4a = getStoredMonthDryingRate({ '2026-9-3': 10, '2026-9-19': 11.29 }, 2026, 9);
const b4b = getStoredMonthDryingRate({ '2026-9-19': 11.29, '2026-9-3': 10 }, 2026, 9);
check('B4 同月多 key 取最大 day → 11.29（顺序1）', () => assert.strictEqual(b4a, 11.29));
check('B4b 同月多 key 取最大 day → 11.29（顺序2）', () => assert.strictEqual(b4b, 11.29));

// B5 跨年追溯：2026-01 无值、2025-12 有值
const b5 = getMonthDryingRate({ '2025-12-5': 13 }, 2026, 1);
check('B5 跨年追溯(2025-12=13) → 13', () => assert.strictEqual(b5, 13));

// B6 设置页 persistRate 语义：仅清除同月历史 key，不误删其它月；写入后同月仅 1 key
//  —— 用源码中 persistRate 的键清除逻辑（逐行 verbatim）驱动【真实底层函数】load/save/makeKey
function persistRateProbe(map, monthStr, raw) {
  global.localStorage.setItem(STAGE_DRYING_RATES_KEY, JSON.stringify(map));
  const [y, m] = monthStr.split('-').map(Number);
  if (!y || !m) return loadDryingRates();
  const next = { ...loadDryingRates() };
  const prefix = `${y}-${m}-`;
  for (const k of Object.keys(next)) if (k.startsWith(prefix)) delete next[k];
  const trimmed = String(raw).trim();
  if (trimmed !== '') {
    const num = Number(trimmed);
    if (!isFinite(num) || num < 0) return loadDryingRates();
    next[makeDryingRateKey(y, m, 1)] = Number(num.toFixed(2));
  }
  saveDryingRates(next);
  return loadDryingRates();
}
const b6 = persistRateProbe({ '2026-8-15': 12, '2026-9-19': 11.29 }, '2026-09', '13.5');
console.log(`  B6 persistRate(2026-09,'13.5') 结果：${JSON.stringify(b6)}`);
check('B6 只删 9 月 key、保留 8 月 key(2026-8-15=12)', () => assert.strictEqual(b6['2026-8-15'], 12));
check('B6b 9 月旧 key(2026-9-19) 已清除', () => assert.strictEqual(b6['2026-9-19'], undefined));
check('B6c 写入后同月仅剩 1 key 且=13.5', () => {
  const nine = Object.keys(b6).filter((k) => k.startsWith('2026-9-'));
  assert.strictEqual(nine.length, 1, `9月key=${JSON.stringify(nine)}`);
  assert.strictEqual(b6['2026-9-1'], 13.5);
});
check('B6d 写入 10 月不误删 9 月', () => {
  const r = persistRateProbe({ '2026-9-19': 11.29 }, '2026-10', '9');
  assert.strictEqual(r['2026-9-19'], 11.29, '9月被误删');
  assert.strictEqual(r['2026-10-1'], 9);
});

// B7 日模式
check('B7 日模式 9/18 lrDry = 当日采收×当月率 ≈ 1240.12', () => assert.ok(near(d18.lrDry, 1240.12), `实际 ${d18.lrDry}`));
check('B7b 日模式 9/1 lrDry = 24675×11.29% ≈ 2785.81', () => assert.ok(near(d1.lrDry, 2785.81), `实际 ${d1.lrDry}`));

// B8 键格式健壮性（收口后：split('-') 三段纯数字 + 逐段 Number 比较）
console.log('\n=== B8 键格式健壮性（收口后） ===');
check('B8a 补零 key {2026-09-19:11.29} → getStored=11.29', () => assert.strictEqual(getStoredMonthDryingRate({ '2026-09-19': 11.29 }, 2026, 9), 11.29));
check('B8b 补零 key {2026-09-19:11.29} → getMonth=11.29', () => assert.strictEqual(getMonthDryingRate({ '2026-09-19': 11.29 }, 2026, 9), 11.29));
check('B8c {2026-10-5:9} 查 2026/1 → undefined（不误配 month=1）', () => assert.strictEqual(getStoredMonthDryingRate({ '2026-10-5': 9 }, 2026, 1), undefined));
check('B8d {2026-9-19:11.29, 2026-10-5:9} 查 2026/10 → 9', () => assert.strictEqual(getStoredMonthDryingRate({ '2026-9-19': 11.29, '2026-10-5': 9 }, 2026, 10), 9));
check('B8e 同月最大 day → 11.29', () => assert.strictEqual(getStoredMonthDryingRate({ '2026-9-3': 10, '2026-9-19': 11.29 }, 2026, 9), 11.29));
// QA 自设计边界
check('B8f 非法 day=0 被排除 → undefined', () => assert.strictEqual(getStoredMonthDryingRate({ '2026-9-0': 5 }, 2026, 9), undefined));
check('B8g 非法 day=99 被排除 → undefined', () => assert.strictEqual(getStoredMonthDryingRate({ '2026-9-99': 7 }, 2026, 9), undefined));
check('B8h 混入含 | 的 phase2 默认产量 key 不误配 → 11.29', () => assert.strictEqual(getStoredMonthDryingRate({ 'phase2|2026-9-1': 12345, '2026-9-19': 11.29 }, 2026, 9), 11.29));
check('B8i 仅含 | 的默认产量 key → undefined', () => assert.strictEqual(getStoredMonthDryingRate({ 'phase2|2026-9-1': 12345 }, 2026, 9), undefined));
check('B8j 月日双补零 {2026-09-05:8} → 8', () => assert.strictEqual(getStoredMonthDryingRate({ '2026-09-05': 8 }, 2026, 9), 8));
check('B8k 负值被排除 → undefined', () => assert.strictEqual(getStoredMonthDryingRate({ '2026-9-1': -1 }, 2026, 9), undefined));
check('B8l 非数字 value 被排除 → undefined', () => assert.strictEqual(getStoredMonthDryingRate({ '2026-9-1': '11' }, 2026, 9), undefined));

// ================= C. 改动二 · 每日生产新增两列 =================
console.log('\n=== C. 改动二 · calcDailyProductionRows 真实实现 ===');
const dp = calcDailyProductionRows(snapshot, 2026, 9);
console.log(`  9月：rows=${dp.rows.length} totalBags=${dp.totalBags} totalScratchQty=${dp.totalScratchQty} totalActualHarvestKg=${dp.totalActualHarvestKg}`);
check('C1 calcDailyProductionRows(2026,9) 行数=15', () => assert.strictEqual(dp.rows.length, 15));
check('C2 totalBags=704928（未变）', () => assert.strictEqual(dp.totalBags, 704928));
check('C3 totalScratchQty = Σ 行 scratchQty', () => {
  const s = dp.rows.reduce((a, r) => a + (r.scratchQty || 0), 0);
  assert.strictEqual(dp.totalScratchQty, s, `合计 ${dp.totalScratchQty} vs 行和 ${s}`);
});
check('C4 totalActualHarvestKg = Σ 行 actualHarvestKg（2位小数）', () => {
  const s = Number(dp.rows.reduce((a, r) => a + (r.actualHarvestKg || 0), 0).toFixed(2));
  assert.ok(Math.abs(dp.totalActualHarvestKg - s) < 1e-9, `合计 ${dp.totalActualHarvestKg} vs 行和 ${s}`);
});
check('C5 每行 scratchQty/actualHarvestKg 均为 number（非 NaN/undefined）', () => {
  for (const r of dp.rows) {
    assert.strictEqual(typeof r.scratchQty, 'number', `scratchQty ${r.scratchQty}`);
    assert.strictEqual(typeof r.actualHarvestKg, 'number', `actualHarvestKg ${r.actualHarvestKg}`);
    assert.ok(Number.isFinite(r.scratchQty) && Number.isFinite(r.actualHarvestKg), '出现 NaN/Infinity');
  }
});

// C6 合成数据：接种 2026-5-11 → 搔菌 2026-07-23、采菇 2026-08-20
console.log('\n=== C6 合成数据填充（接种 2026-5-11 → 搔菌 7/23、采菇 8/20） ===');
const mkP = (o) => Object.assign({ stageKey: 'phase2', year: 2026, month: 5, day: 11, quantity: 0, unit: '袋', isOnLeave: false, dailyWage: 0 }, o);
const mkH = (o) => Object.assign({ stageKey: 'harvest', year: 2026, month: 8, day: 20, groupId: 'g1', unit: 'kg', batchPrimaryTotalYield: 0, batchSecondaryTotalYield: 0, isOnLeave: false }, o);
const synth = {
  defaultQuantities: {},
  stagePieceworkRecords: [
    mkP({ quantity: 1000 }),                                   // 接种 2026-5-11
    mkP({ stageKey: 'phase3', year: 2026, month: 7, day: 23, quantity: 1000 }), // 搔菌日 7/23
    mkH({ groupId: 'g1', batchPrimaryTotalYield: 100, batchSecondaryTotalYield: 23.5 }), // 采菇日 8/20
    mkH({ groupId: 'g1', batchPrimaryTotalYield: 100, batchSecondaryTotalYield: 23.5 }), // 同组重复 → 去重
  ],
  dryingRates: {},
};
const dpS = calcDailyProductionRows(synth, 2026, 5);
const rowS = dpS.rows.find((r) => r.inoculationDate === '2026-05-11');
console.log(`  合成行：inoculation=${rowS && rowS.inoculationDate} scratchDate=${rowS && rowS.scratchDate} harvestDate=${rowS && rowS.harvestDate} scratchQty=${rowS && rowS.scratchQty} actualHarvestKg=${rowS && rowS.actualHarvestKg}`);
check('C6a 接种日 2026-05-11 生成行', () => assert.ok(rowS, '未生成行'));
check('C6b 搔菌日 = 2026-07-23', () => assert.strictEqual(rowS.scratchDate, '2026-07-23'));
check('C6c 采菇日 = 2026-08-20', () => assert.strictEqual(rowS.harvestDate, '2026-08-20'));
check('C6d scratchQty = 搔菌日 phase3 日总量 = 1000', () => assert.strictEqual(rowS.scratchQty, 1000));
check('C6e actualHarvestKg = 采菇日采收合计(同组去重) = 123.5', () => assert.strictEqual(rowS.actualHarvestKg, 123.5));
check('C6f 合成场景 totalScratchQty/totalActualHarvestKg = Σ 各行', () => {
  const ss = dpS.rows.reduce((a, r) => a + r.scratchQty, 0);
  const sa = Number(dpS.rows.reduce((a, r) => a + r.actualHarvestKg, 0).toFixed(2));
  assert.strictEqual(dpS.totalScratchQty, ss, `scratch 合计 ${dpS.totalScratchQty} vs 行和 ${ss}`);
  assert.ok(Math.abs(dpS.totalActualHarvestKg - sa) < 1e-9, `actual 合计 ${dpS.totalActualHarvestKg} vs 行和 ${sa}`);
});

// C7 边界：unit='框'×12
const synthK = {
  defaultQuantities: {},
  stagePieceworkRecords: [
    mkP({ quantity: 1000 }),
    mkP({ stageKey: 'phase3', year: 2026, month: 7, day: 23, quantity: 3, unit: '框' }),
  ],
  dryingRates: {},
};
const rowK = calcDailyProductionRows(synthK, 2026, 5).rows.find((r) => r.inoculationDate === '2026-05-11');
check('C7 unit=框×12 → scratchQty=36', () => assert.strictEqual(rowK.scratchQty, 36, `实际 ${rowK.scratchQty}`));

// C8 边界：isOnLeave 跳过
const synthL = {
  defaultQuantities: {},
  stagePieceworkRecords: [
    mkP({ quantity: 1000 }),
    mkP({ stageKey: 'phase3', year: 2026, month: 7, day: 23, quantity: 800, isOnLeave: true }),
  ],
  dryingRates: {},
};
const rowL = calcDailyProductionRows(synthL, 2026, 5).rows.find((r) => r.inoculationDate === '2026-05-11');
check('C8 isOnLeave 记录跳过 → scratchQty=0', () => assert.strictEqual(rowL.scratchQty, 0, `实际 ${rowL.scratchQty}`));

// C9 边界：跨年搔菌日（2025-12 接种 → 2026 搔菌/采菇）
const synthY = {
  defaultQuantities: {},
  stagePieceworkRecords: [
    mkP({ year: 2025, month: 12, day: 25, quantity: 500 }),
    mkP({ stageKey: 'phase3', year: 2026, month: 3, day: 8, quantity: 700 }), // 2025-12-25 +73d
  ],
  dryingRates: {},
};
const dpY = calcDailyProductionRows(synthY, 2025, 12);
const rowY = dpY.rows.find((r) => r.inoculationDate === '2025-12-25');
console.log(`  跨年行：scratchDate=${rowY && rowY.scratchDate} harvestDate=${rowY && rowY.harvestDate}`);
check('C9 跨年搔菌日 = 2026-03-08', () => assert.strictEqual(rowY.scratchDate, '2026-03-08'));
check('C9b 跨年 scratchQty = 700', () => assert.strictEqual(rowY.scratchQty, 700));

// C10 边界：未来日期无数据 → 0（非 NaN/undefined）
const synthF = { defaultQuantities: {}, stagePieceworkRecords: [mkP({ year: 2099, month: 1, day: 3, quantity: 300 })], dryingRates: {} };
const rowF = calcDailyProductionRows(synthF, 2099, 1).rows[0];
check('C10 未来日期无采收/搔菌数据 → 0（非 NaN/undefined）', () => {
  assert.strictEqual(rowF.scratchQty, 0);
  assert.strictEqual(rowF.actualHarvestKg, 0);
});

// C11 表头/列数/合计 colSpan 与 8 列对齐（审读 DailyProductionSection 结构）
const secSrc = fs.readFileSync(path.join(ROOT, 'src/pages/ProductionMonitorPage/sections/DailyProductionSection.tsx'), 'utf8');
check('C11 表头 8 列且含「搔菌数量（袋）」「实际采收（kg）」「预计采菇日期」', () => {
  const ths = secSrc.match(/<th[\s\S]*?<\/th>/g) || [];
  assert.strictEqual(ths.length, 8, `th 数=${ths.length}`);
  assert.ok(secSrc.includes('搔菌数量（袋）'), '缺搔菌数量列');
  assert.ok(secSrc.includes('实际采收（kg）'), '缺实际采收列');
  assert.ok(secSrc.includes('预计采菇日期'), '采菇日期未改名');
});
check('C11b tfoot colSpan 合计 = 8', () => {
  const foot = secSrc.slice(secSrc.indexOf('<tfoot'));
  assert.ok(foot.includes('colSpan={2}'), '缺 colSpan={2}');
  const tds = foot.match(/<td/g) || [];
  assert.strictEqual(tds.length, 7, `tfoot td 数=${tds.length}`); // 2(colSpan)+1+1+1+1+1 = 7 个 td → 8 列
});

// ================= D. 改动一 · 配色静态核验（残留检查） =================
console.log('\n=== D. 改动一 · 生产计划配色静态核验 ===');
const planSrc = fs.readFileSync(path.join(ROOT, 'src/pages/ProductionMonitorPage/sections/PlanSection.tsx'), 'utf8');
function countOcc(hay, needle) { return hay.split(needle).length - 1; }
check('D1 计划值/预计值 text-purple-700 共 4 处（五档plan 1 + 采收卡预计 3）', () => assert.strictEqual(countOcc(planSrc, 'text-purple-700'), 4, `实际 ${countOcc(planSrc, 'text-purple-700')}`));
check('D1b 采收卡三处数字外层 div 不含 text-foreground', () => {
  assert.ok(planSrc.includes('<div className="font-bold mt-0.5">'), '未找到无 text-foreground 的 bold div');
  assert.strictEqual(countOcc(planSrc, '<div className="font-bold text-foreground mt-0.5">'), 0, '仍残留 text-foreground 包裹 div');
  assert.strictEqual(countOcc(planSrc, '<div className="font-bold mt-0.5">'), 3, '无 text-foreground 的 bold div 应为 3 处');
});
check('D2 实际值 text-green-500 存在（L245/L356/L367 共 3 处）', () => assert.strictEqual(countOcc(planSrc, 'text-green-500'), 3, `实际 ${countOcc(planSrc, 'text-green-500')}`));
check('D3 完成率 text-amber-500 代码处仅 1 处（plan>0 分支统一；另 1 处为注释）', () => assert.strictEqual(countOcc(planSrc, 'className="text-[10px] font-medium text-amber-500"'), 1, `代码处 ${countOcc(planSrc, 'className="text-[10px] font-medium text-amber-500"')}`));
check('D4 无残留 text-emerald-700 / text-green-600 / text-amber-600（计数 0）', () => {
  assert.strictEqual(countOcc(planSrc, 'text-emerald-700'), 0);
  assert.strictEqual(countOcc(planSrc, 'text-green-600'), 0);
  assert.strictEqual(countOcc(planSrc, 'text-amber-600'), 0);
});
check('D5 卡片背景/highlight 逻辑未误改（bg-primary/5 border-primary/30 仍在，2 处）', () => assert.strictEqual(countOcc(planSrc, 'bg-primary/5 border-primary/30'), 2));
check('D6 renderCompletionRate actual>0 分支为 muted「完成率 —」（非数字分支）', () => assert.ok(planSrc.includes('完成率 —')));

// ================= E. 红线防回归 =================
console.log('\n=== E. 红线防回归（5-9 月其它指标与上轮一致） ===');
const EXPECT = {
  5: { lrBagging: 385080, lrInoculation: 385080, lrScratch: 0 },
  6: { lrBagging: 964071, lrInoculation: 925473, lrScratch: 0 },
  7: { lrBagging: 846696, lrInoculation: 846456, lrScratch: 113196 },
  8: { lrBagging: 822310, lrInoculation: 835882, lrScratch: 926510 },
  9: { lrBagging: 679392, lrInoculation: 704928, lrScratch: 403311 },
};
console.log('月份 | lrBagging | lrInoculation | lrScratch | lrHarvest | lrDry | lrRoomOutbound | lrExpected');
for (const m of [5, 6, 7, 8, 9]) {
  const st = calcMonitorProductionStats({ year: 2026, month: m, snapshot });
  console.log(`${m}月 | ${st.lrBagging} | ${st.lrInoculation} | ${st.lrScratch} | ${st.lrHarvest} | ${st.lrDry} | ${st.lrRoomOutbound} | ${st.lrExpected}`);
  check(`E ${m}月 lrBagging=${EXPECT[m].lrBagging}`, () => assert.strictEqual(st.lrBagging, EXPECT[m].lrBagging, `实际 ${st.lrBagging}`));
  check(`E ${m}月 lrInoculation=${EXPECT[m].lrInoculation}`, () => assert.strictEqual(st.lrInoculation, EXPECT[m].lrInoculation, `实际 ${st.lrInoculation}`));
  check(`E ${m}月 lrScratch=${EXPECT[m].lrScratch}`, () => assert.strictEqual(st.lrScratch, EXPECT[m].lrScratch, `实际 ${st.lrScratch}`));
  // lrDry 预期改善：各月采收 × 11.29%
  const expDry = Number((qaMonthHarvest(2026, m) * 11.29 / 100).toFixed(2));
  check(`E ${m}月 lrDry = 采收×11.29% = ${expDry}`, () => assert.ok(near(st.lrDry, expDry, 0.5), `实现 ${st.lrDry} vs 期望 ${expDry}`));
}
check('E 9月 lrHarvest=392800.20', () => assert.ok(near(s9.lrHarvest, 392800.2, 0.01), `实际 ${s9.lrHarvest}`));
// 2026-09-21 口径改版：lrRoomOutbound = 烘干包装计件（drying）中 unit='框' 的单数据之和
// （月模式逐日去重取一条，共享计件不逐人相加；原 round(lrHarvest/0.793) 预估口径已废弃）
const expRoomOut = (() => {
  const dayMap = new Map();
  for (const r of records) {
    if (r.stageKey !== 'drying' || r.year !== 2026 || r.month !== 9) continue;
    if (r.isOnLeave === true) continue;
    if (r.unit !== '框') continue;
    const q = Number(r.quantity) || 0;
    if (q > (dayMap.get(r.day) || 0)) dayMap.set(r.day, q);
  }
  return Number(Array.from(dayMap.values()).reduce((s, v) => s + v, 0).toFixed(2));
})();
check(`E lrRoomOutbound = 9月烘干包装计件框数据之和（同日去重）= ${expRoomOut}`, () => assert.strictEqual(s9.lrRoomOutbound, expRoomOut));
check('E lrExpected = lrInoculation×0.793', () => assert.ok(near(s9.lrExpected, Number((s9.lrInoculation * 0.793).toFixed(2)), 0.01)));

// ================= 汇总 =================
const failed = results.filter((r) => !r.pass);
console.log(`\n========== 结果：${results.length - failed.length}/${results.length} 通过 ==========`);
if (failed.length) {
  console.log('失败项：');
  for (const f of failed) console.log(`  FAIL  ${f.name}\n        ${f.err}`);
}
console.log(`\n----- 观察项（不参与通过/失败计数） -----`);
for (const o of observations) console.log(`  [观察] ${o.name} → ${o.note}`);
process.exit(failed.length ? 1 : 0);
