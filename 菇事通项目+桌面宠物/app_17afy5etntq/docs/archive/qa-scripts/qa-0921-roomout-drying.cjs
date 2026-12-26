/**
 * QA 交叉验证：生育室出库口径 v3（2026-09-21 三次澄清定稿）
 *
 * 需求：监测看板「生育室出库」数据来源 = 阶段计件-后段-烘干包装计件中【单价（元/框）岗位】
 * （如 下架机操作员 0.12 元/框、一岗多人 3 人）的计件数据之和：
 *   - 录入按【袋数】录入并计件（工资经 convertQuantity 袋→框换算）；
 *   - 卡片单位 = 袋：袋录入直取，框录入 ×12 归一；
 *   - 月模式 = 当月逐日去重值之和；日模式 = 对应日期数据；
 *   - 同日多人共享计件（3 人共享 41425 → 3 行 quantity 均 = 41425）只取一个共享值。
 *
 * 方法：esbuild 打包 src/services/monitorStats.ts 真实实现（非复写逻辑）。
 */
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const entry = path.join(__dirname, 'qa-0921-roomout-entry.ts');
const outfile = path.join(__dirname, 'qa-0921-roomout-bundle.cjs');

fs.writeFileSync(entry, "export { calcMonitorProductionStats } from '../src/services/monitorStats';\n");

esbuild.buildSync({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(__dirname, '..', 'src') },
  logLevel: 'silent',
});

const { calcMonitorProductionStats } = require(outfile);

let pass = 0, fail = 0;
function assert(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { pass++; console.log(`  ✓ ${name}  (actual=${JSON.stringify(actual)})`); }
  else { fail++; console.error(`  ✗ ${name}  expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`); }
}

/** 构造一条非 harvest 计件记录 */
function rec(stageKey, y, m, d, quantity, unit, extra = {}) {
  return {
    id: `${stageKey}-${y}-${m}-${d}-${quantity}-${unit}-${Math.random().toString(36).slice(2)}`,
    stageKey, year: y, month: m, day: d, seq: 1,
    name: '测试工', position: '下架机操作员', quantity, unit, dailyWage: 0, ...extra,
  };
}

/** 与真实配置同构的岗位单价（下架机操作员 = 元/框；烘干包装工 = 元/kg） */
const positionPrices = {
  drying: [
    { id: 'p1', name: '下架机操作员', price: 0.12, unit: '框', multiHeadcount: 3 },
    { id: 'p2', name: '烘干包装工', price: 0.029, unit: 'kg', multiHeadcount: 8 },
  ],
};

const YEAR = 2026, MONTH = 9;

const records = [
  // 9/8：3 人共享 41425 袋（袋录入，3 行 quantity 均 = 41425）→ 只取一次
  rec('drying', YEAR, MONTH, 8, 41425, '袋'),
  rec('drying', YEAR, MONTH, 8, 41425, '袋'),
  rec('drying', YEAR, MONTH, 8, 41425, '袋'),
  // 9/9：单行 100 袋
  rec('drying', YEAR, MONTH, 9, 100, '袋'),
  // 9/10：烘干包装工(kg 岗位)袋 500（不混入）/ 调休 999 袋（跳过）/ phase1 框 888（跨阶段不混入）
  rec('drying', YEAR, MONTH, 10, 500, '袋', { position: '烘干包装工' }),
  rec('drying', YEAR, MONTH, 10, 999, '袋', { isOnLeave: true }),
  rec('phase1', YEAR, MONTH, 10, 888, '框'),
  // 8/31：5000 袋（跨月不混入）
  rec('drying', YEAR, 8, 31, 5000, '袋'),
  // 9/11：10.5 袋两行（共享小数去重）
  rec('drying', YEAR, MONTH, 11, 10.5, '袋'),
  rec('drying', YEAR, MONTH, 11, 10.5, '袋'),
  // 9/12：框录入 100 框 → 归一 1200 袋
  rec('drying', YEAR, MONTH, 12, 100, '框'),
];

const snapshot = {
  stagePieceworkRecords: records,
  defaultQuantities: { [`drying|${YEAR}-${MONTH}-8`]: 7777 }, // 干扰项：默认产量不参与
  dryingRates: {},
  roomCards: { rooms: [] },
  positionPrices,
};

const month = calcMonitorProductionStats({ year: YEAR, month: MONTH, snapshot });
const day8 = calcMonitorProductionStats({ year: YEAR, month: MONTH, day: 8, snapshot });

console.log('\n[A] 共享计件去重（核心需求，袋录入）');
assert('A1 月模式：9/8 三人共享 41425 袋只取一个共享值', month.lrRoomOutbound, 41425 + 100 + 10.5 + 100 * 12);
assert('A2 日模式：9/8 当日数据 = 41425 袋（不 ×3）', day8.lrRoomOutbound, 41425);

console.log('\n[B] 过滤口径');
const day10 = calcMonitorProductionStats({ year: YEAR, month: MONTH, day: 10, snapshot });
assert('B1 9/10：kg 岗位行 500 / 调休 999 / phase1 框 888 均不计入 → 0', day10.lrRoomOutbound, 0);
assert('B2 跨月（8/31 5000 袋）不计入所选月', month.lrRoomOutbound, 41425 + 100 + 10.5 + 100 * 12);

console.log('\n[C] 默认产量不参与 + 小数 + 框录入归一');
const day8nodedef = calcMonitorProductionStats({
  year: YEAR, month: MONTH, day: 8,
  snapshot: { ...snapshot, defaultQuantities: {} },
});
assert('C1 有/无默认产量结果一致', day8.lrRoomOutbound, day8nodedef.lrRoomOutbound);
const day11 = calcMonitorProductionStats({ year: YEAR, month: MONTH, day: 11, snapshot });
assert('C2 小数袋共享去重 = 10.5', day11.lrRoomOutbound, 10.5);
const day12 = calcMonitorProductionStats({ year: YEAR, month: MONTH, day: 12, snapshot });
assert('C3 框录入 100 框 → 归一 1200 袋（与工资换算同口径）', day12.lrRoomOutbound, 1200);

console.log('\n[D] 空数据边界');
const empty = calcMonitorProductionStats({
  year: YEAR, month: MONTH,
  snapshot: { stagePieceworkRecords: [], defaultQuantities: {}, dryingRates: {}, roomCards: { rooms: [] }, positionPrices },
});
assert('D1 无记录 → 0', empty.lrRoomOutbound, 0);
const kgOnly = calcMonitorProductionStats({
  year: YEAR, month: MONTH,
  snapshot: { stagePieceworkRecords: [rec('drying', YEAR, MONTH, 5, 300, 'kg', { position: '烘干包装工' })], defaultQuantities: {}, dryingRates: {}, roomCards: { rooms: [] }, positionPrices },
});
assert('D2 仅 kg 岗位行 → 0（非元/框岗位不混入）', kgOnly.lrRoomOutbound, 0);

console.log('\n[E] 旧桥接兼容（positionPrices 缺失 → 记录单位=框 回退判定）');
const legacySnap = {
  stagePieceworkRecords: [
    rec('drying', YEAR, MONTH, 15, 41425, '框'),
    rec('drying', YEAR, MONTH, 15, 41425, '框'),
    rec('drying', YEAR, MONTH, 15, 41425, '框'),
  ],
  defaultQuantities: {}, dryingRates: {}, roomCards: { rooms: [] },
};
const legacyMonth = calcMonitorProductionStats({ year: YEAR, month: MONTH, snapshot: legacySnap });
assert('E1 回退判定：3 人共享 41425 框 → 归一 497,100 袋（只计一次）', legacyMonth.lrRoomOutbound, 41425 * 12);
const legacyBag = calcMonitorProductionStats({
  year: YEAR, month: MONTH, day: 16,
  snapshot: { stagePieceworkRecords: [rec('drying', YEAR, MONTH, 16, 41425, '袋')], defaultQuantities: {}, dryingRates: {}, roomCards: { rooms: [] } },
});
assert('E2 已知限制：旧桥接 + 袋录入行无法识别元/框岗位 → 0（快照带 positionPrices 后恢复）', legacyBag.lrRoomOutbound, 0);

console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail > 0 ? 1 : 0);
