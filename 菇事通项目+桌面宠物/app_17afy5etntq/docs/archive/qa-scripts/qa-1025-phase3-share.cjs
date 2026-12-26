/**
 * QA：第三阶段共享产量口径（2026-10-25，含当日 14:49 修订）
 *
 * 用户需求原文：
 *   ①「修复第三阶段小组产量为共享产量，其他未分配的产量为单人产量，不进行共享计算。」
 *   ②「第三阶段「上架机操作工」配了 3 人、单价 0.2 元/袋，保留共享计算；
 *      因为岗位/单价设置中已经设置了岗位单价。」
 *
 * 最终口径：
 *   - 第三阶段（phase3）的「共享」有两种：
 *     a) **小组产量**：组产量在小组卡片录入 → 组内按该岗位非调休人数均分 → 工资 = 个人产量 × 单价；
 *     b) **岗位级共享**：岗位单价设置里配了「一岗多人」（配置人数 2~10）或「元/架」硬共享的岗位，
 *        按当日在岗人数均分（`isPhase3SharedPosition()`）。
 *   - 其余「未分组记录」= **单人产量**，不参与任何共享（不均分、不跨行同步）。
 *   - 第一/第二阶段共享口径保持不变（回归项）。
 *
 * 运行：node docs/qa-1025-phase3-share.cjs
 */

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) {
  if (cond) ok(id, name); else fail(id, name, detail);
}
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function assertNear(id, name, actual, expected) {
  const a = Number(Number(actual).toFixed(2));
  const e = Number(Number(expected).toFixed(2));
  assert(id, name, a === e, `期望 ${e}，实际 ${a}`);
}

// ============ 0. 环境准备 ============
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};
globalThis.window = globalThis.window || {
  addEventListener() {}, removeEventListener() {}, localStorage: globalThis.localStorage,
};

const esbuild = require('esbuild');
const bundlePath = path.join(root, `.qa-tmp-1025-${process.pid}.cjs`);
const entryFile = path.join(root, `.qa-tmp-1025-entry-${process.pid}.ts`);
fs.writeFileSync(entryFile, `
export {
  calcDailyWage, calcFrontRowWage, calcFrontRecordWage,
  calcPositionModeWage, calcHardShareWage,
  isPhase3SharedPosition,
  DEFAULT_POSITION_PRICES,
} from '@/data/stagePiecework';
`, 'utf8');

esbuild.buildSync({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  alias: { '@': path.join(root, 'src') },
  logLevel: 'silent',
  loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
});

const mod = require(bundlePath);
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('\n==============================================================');
console.log(' 菇事通 QA：2026-10-25 第三阶段共享产量口径');
console.log('==============================================================\n');

// ============ A. calcFrontRecordWage 口径 ============
console.log('=== A. 前段单行工资：共享岗位保留均分、单人岗位不共享 ===');

const PRICES = {
  ...mod.DEFAULT_POSITION_PRICES,
  phase1: [
    { id: 'p1-a', name: '装袋工', price: 0.3, unit: '袋', multiHeadcount: 3 },
  ],
  phase2: [
    { id: 'p2-a', name: '接种工', price: 1, unit: '架' },
  ],
  phase3: [
    { id: 'p3-a', name: '搔菌操作工', price: 0.5, unit: '袋' },
    { id: 'p3-b', name: '上架机操作工', price: 0.2, unit: '袋', multiHeadcount: 3 },
    { id: 'p3-c', name: '转运工', price: 1, unit: '架' },
    { id: 'p3-d', name: '处理老菌皮', price: 0.1, unit: '袋', excludePieceWage: true },
  ],
};

// A1：一岗多人岗位（配置 3 人）→ 保留共享：300 ÷ 3 × 0.2 = 20（用户 14:49 明确要求）
assertNear('A1', '第三阶段一岗多人岗位保留共享：300 ÷ 3 人 × 0.2 = 20',
  mod.calcFrontRecordWage({
    quantity: 300, positionName: '上架机操作工', stageKey: 'phase3',
    prices: PRICES, recordUnit: '袋', attendCount: 3,
  }), 20);

// A2：元/架硬共享岗位 → 保留共享：55 ÷ 2 × 1 = 27.5
assertNear('A2', '第三阶段元/架岗位保留硬共享：55 ÷ 2 人 × 1 = 27.5',
  mod.calcFrontRecordWage({
    quantity: 55, positionName: '转运工', stageKey: 'phase3',
    prices: PRICES, recordUnit: '架', attendCount: 2,
  }), 27.5);

// A3：普通单人岗位 → 不共享
assertNear('A3', '第三阶段普通单人岗位：300 × 0.5 = 150',
  mod.calcFrontRecordWage({
    quantity: 300, positionName: '搔菌操作工', stageKey: 'phase3',
    prices: PRICES, recordUnit: '袋', attendCount: 4,
  }), 150);

// A4：共享岗位随在岗人数变化（1 人 → 60，5 人 → 12）
const a4a = mod.calcFrontRecordWage({
  quantity: 300, positionName: '上架机操作工', stageKey: 'phase3',
  prices: PRICES, recordUnit: '袋', attendCount: 1,
});
const a4b = mod.calcFrontRecordWage({
  quantity: 300, positionName: '上架机操作工', stageKey: 'phase3',
  prices: PRICES, recordUnit: '袋', attendCount: 5,
});
assertEq('A4', '共享岗位随在岗人数均分（1 人 → 60，5 人 → 12）', [a4a, a4b], [60, 12]);

// A4b：单人岗位与在岗人数无关（1 人 vs 5 人结果一致）
const a4c = mod.calcFrontRecordWage({
  quantity: 300, positionName: '搔菌操作工', stageKey: 'phase3',
  prices: PRICES, recordUnit: '袋', attendCount: 1,
});
const a4d = mod.calcFrontRecordWage({
  quantity: 300, positionName: '搔菌操作工', stageKey: 'phase3',
  prices: PRICES, recordUnit: '袋', attendCount: 5,
});
assertEq('A4b', '单人岗位与在岗人数完全无关（1 人 / 5 人 均 150）', [a4c, a4d], [150, 150]);

// A5：②不参与本人计件工资 仍然归零
assertEq('A5', '第三阶段②勾选岗位仍归零（排除口径不被破坏）',
  mod.calcFrontRecordWage({
    quantity: 300, positionName: '处理老菌皮', stageKey: 'phase3',
    prices: PRICES, recordUnit: '袋', attendCount: 2,
  }), 0);

// A6：单人岗位与 calcDailyWage 完全等价
assertNear('A6', '单人岗位等价于 calcDailyWage（不二次分摊）',
  mod.calcFrontRecordWage({
    quantity: 123, positionName: '搔菌操作工', stageKey: 'phase3',
    prices: PRICES, recordUnit: '袋', attendCount: 3,
  }),
  mod.calcDailyWage(123, '搔菌操作工', 'phase3', PRICES, '袋'));

// A6b：共享岗位与 calcFrontRowWage 完全等价（第一/二阶段老口径）
assertNear('A6b', '共享岗位等价于 calcFrontRowWage（与第一/二阶段同口径）',
  mod.calcFrontRecordWage({
    quantity: 300, positionName: '上架机操作工', stageKey: 'phase3',
    prices: PRICES, recordUnit: '袋', attendCount: 3,
  }),
  mod.calcFrontRowWage({
    quantity: 300, positionName: '上架机操作工', stageKey: 'phase3',
    prices: PRICES, recordUnit: '袋', attendCount: 3,
  }));

// A7/A8：第一、二阶段共享口径回归（不得被改动）
assertNear('A7', '第一阶段一岗多人仍按在岗人数均分：300 × (0.3 ÷ 3) = 30',
  mod.calcFrontRecordWage({
    quantity: 300, positionName: '装袋工', stageKey: 'phase1',
    prices: PRICES, recordUnit: '袋', attendCount: 3,
  }), 30);
assertNear('A8', '第二阶段元/架仍按硬共享均分：55 ÷ 2 × 1 = 27.5',
  mod.calcFrontRecordWage({
    quantity: 55, positionName: '接种工', stageKey: 'phase2',
    prices: PRICES, recordUnit: '架', attendCount: 2,
  }), 27.5);

// A9：共享判定函数
assertEq('A9', 'isPhase3SharedPosition：一岗多人 / 元·架 = 共享，普通岗位 = 不共享',
  [
    mod.isPhase3SharedPosition(PRICES.phase3[0]),
    mod.isPhase3SharedPosition(PRICES.phase3[1]),
    mod.isPhase3SharedPosition(PRICES.phase3[2]),
    mod.isPhase3SharedPosition(undefined),
  ],
  [false, true, true, false]);

// A10：行级单价覆盖仍然生效（单人岗位）
assertNear('A10', '第三阶段单人岗位支持行级单价覆盖：300 × 0.4 = 120',
  mod.calcFrontRecordWage({
    quantity: 300, positionName: '搔菌操作工', stageKey: 'phase3',
    prices: PRICES, recordUnit: '袋', attendCount: 2, overridePrice: 0.4,
  }), 120);

// ============ B. 源码接线 ============
console.log('\n=== B. 源码接线 ===');

const spSrc = read('src/data/stagePiecework.ts');
const tableSrc = read('src/pages/StageProductionPage/sections/StagePieceworkTable.tsx');
const sumSrc = read('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
const genSrc = read('src/services/stageDayGeneration.ts');

assert('B1', 'stagePiecework 导出 calcFrontRecordWage + isPhase3SharedPosition，phase3 仅单人岗位走 calcDailyWage',
  /export function calcFrontRecordWage/.test(spSrc)
  && /export function isPhase3SharedPosition/.test(spSrc)
  && /if \(stageKey === 'phase3'\) \{[\s\S]{0,200}?if \(!isPhase3SharedPosition\(pos\)\) \{[\s\S]{0,120}?return calcDailyWage/.test(spSrc),
  '未找到统一入口或 phase3 分支');

assert('B2', '阶段计件页使用统一入口（当日重算 + 全量重算）',
  (tableSrc.match(/calcFrontRecordWage\(\{/g) || []).length >= 2,
  '调用点不足 2 处');

assert('B3', '阶段计件月度汇总：第三阶段按「岗位是否共享」判定',
  /if \(stageKey === 'phase3'\) return isPhase3SharedPosition\(p\);/.test(tableSrc),
  'monthlySummary 未接入共享判定');

assert('B4', '月度汇总表 computeStageSummary：第三阶段按「岗位是否共享」判定',
  /if \(stageKey === 'phase3'\) return isPhase3SharedPosition\(p\);/.test(sumSrc),
  'computeStageSummary 未接入共享判定');

assert('B5', '小组行不二次均分（isShareRecord 排除 groupId）',
  /isShareRecord = \(r[\s\S]{0,120}?!!r\.groupId[\s\S]{0,80}?&& isSharePos\(r\.position\)/.test(tableSrc),
  '未排除小组行');

assert('B6', '行内改产量：第三阶段只对共享岗位跨行同步',
  /const shareable = [\s\S]{0,120}?!\(isPhase3Stage && !!target\.groupId\)/.test(tableSrc)
  && /isMultiHeadcountPosition\(posCfg\) &&\s*\n?\s*\(stageKey === 'phase3' \|\| wageCalcMode === 'position'\)/.test(tableSrc),
  '跨行同步条件未按岗位共享判定');

assert('B7', '单价列：仅第三阶段「单人岗位」隐藏「岗 / 共」徽标',
  /hideShareBadge=\{isPhase3Stage && !isPhase3SharedPosition\(findPriceCfg\(r\.position\)\)\}/.test(tableSrc)
  && /if \(!hideShareBadge && \(isFrontStage \|\| wageCalcMode === 'position'\)/.test(tableSrc)
  && /if \(!hideShareBadge && isHardSharePosition\(priceCfg\)\)/.test(tableSrc),
  '徽标条件未按岗位共享判定');

assert('B8', '一键套用默认产量：跳过小组行（小组产量独立）',
  /if \(r\.groupId\) return r; \/\/ 小组行：产量只跟随「小组产量」/.test(tableSrc),
  '未跳过小组行');

assert('B9', '一键生成当日记录：工资走统一入口',
  /dailyWage: calcFrontRecordWage\(\{/.test(genSrc), '未接入统一入口');

// ============ C. 小组产量仍为共享产量（回归） ============
console.log('\n=== C. 小组产量共享口径（回归） ===');

assert('C1', '小组产量按「组内该岗位非调休人数」均分',
  /const present = Math\.max\(1, rows\.filter\(r => !r\.isOnLeave\)\.length\);/.test(tableSrc)
  && /const perPerson = Number\(\(total \/ present\)\.toFixed\(2\)\);/.test(tableSrc),
  '组产量均分逻辑变更');

assert('C2', '小组行工资 = 个人产量 × 单价（不二次分摊）',
  /if \(r\.groupId\) \{[\s\S]{0,600}?calcDailyWage\(/.test(tableSrc),
  '小组行工资口径变更');

assert('C3', '小组行产量不被每日默认产量覆盖（当日重算分支）',
  /if \(r\.groupId\) \{[\s\S]{0,300}?toNonNegativeInt\(r\.groupYield/.test(tableSrc),
  '小组行产量来源变更');

// ============ D. 计算一致性 ============
console.log('\n=== D. 计算一致性 ===');

// 同一小组 3 人 + 未分组 1 人：组产量 900 → 每人 300；未分组单人 300
const groupPer = 900 / 3;
assertEq('D1', '组产量 900 ÷ 3 人 = 每人 300（共享）→ 300 × 0.5 = 150',
  [groupPer, mod.calcFrontRecordWage({
    quantity: groupPer, positionName: '搔菌操作工', stageKey: 'phase3',
    prices: PRICES, recordUnit: '袋', attendCount: 3,
  })], [300, 150]);

assertEq('D2', '未分组单人 300 件不因同岗位还有 3 人而被均分（仍 150 元）',
  mod.calcFrontRecordWage({
    quantity: 300, positionName: '搔菌操作工', stageKey: 'phase3',
    prices: PRICES, recordUnit: '袋', attendCount: 4,
  }), 150);

// D3：共享岗位总额守恒（3 人各 20 → 合计 60 = 300 × 0.2）
const perEach = mod.calcFrontRecordWage({
  quantity: 300, positionName: '上架机操作工', stageKey: 'phase3',
  prices: PRICES, recordUnit: '袋', attendCount: 3,
});
assertEq('D3', '一岗多人岗位总额守恒：3 人 × 20 = 60 = 300 × 0.2', [perEach, perEach * 3], [20, 60]);

// D4：元/架总额守恒（2 人各 27.5 → 55）
const perJia = mod.calcFrontRecordWage({
  quantity: 55, positionName: '转运工', stageKey: 'phase3',
  prices: PRICES, recordUnit: '架', attendCount: 2,
});
assertEq('D4', '元/架总额守恒：2 人 × 27.5 = 55', [perJia, perJia * 2], [27.5, 55]);

// ============ 结果 ============
try { fs.unlinkSync(bundlePath); } catch { /* ignore */ }
try { fs.unlinkSync(entryFile); } catch { /* ignore */ }

const pass = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id.padEnd(4)} ${r.name}${r.pass ? '' : ` —— ${r.detail}`}`);
}
console.log(`\n===== 结果：${pass} 通过 / ${failed.length} 失败 =====`);
if (failed.length > 0) {
  console.log(`失败项：${failed.map(r => r.id).join(', ')}`);
  process.exitCode = 1;
}
