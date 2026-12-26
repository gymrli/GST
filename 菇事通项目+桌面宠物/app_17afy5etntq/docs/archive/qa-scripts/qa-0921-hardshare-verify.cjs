/**
 * QA 交叉验证：硬共享产量（2026-09-21）
 *
 * 需求：鹿茸菇生产部-阶段计件中【单价（元/架）】岗位，在不设置「一岗多人」的前提下
 * 硬共享产量——单人/单价不变：两人共转 55 架（两行均录 55）→ 55 架的钱均分，
 * 每人 = 55 × 单价 ÷ 2（总额守恒）。
 *
 * 方法：esbuild 打包 src/data/stagePiecework.ts 真实实现，验证纯函数；
 * 组件层接线（recalcBackDayRows / Effect A / 产量同步 / 提示）由 Grep 落盘核验（F 组）。
 */
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const entry = path.join(__dirname, 'qa-0921-hardshare-entry.ts');
const outfile = path.join(__dirname, 'qa-0921-hardshare-bundle.cjs');

fs.writeFileSync(entry, [
  "export {",
  "  calcHardShareWage, calcDailyWage, calcFrontRowWage, calcPositionModeWage,",
  "  isHardSharePosition, isMultiHeadcountPosition,",
  "} from '../src/data/stagePiecework';",
].join('\n'));

esbuild.buildSync({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(__dirname, '..', 'src') },
  logLevel: 'silent',
});

const {
  calcHardShareWage, calcDailyWage, calcFrontRowWage, calcPositionModeWage,
  isHardSharePosition, isMultiHeadcountPosition,
} = require(outfile);

let pass = 0, fail = 0;
function assert(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { pass++; console.log(`  ✓ ${name}  (actual=${JSON.stringify(actual)})`); }
  else { fail++; console.error(`  ✗ ${name}  expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`); }
}

const prices = {
  // 与需求同构：上架/转架岗位，单价 1.0 元/架，未配置一岗多人（multiHeadcount 缺省）
  phase3: [
    { id: 'p1', name: '转架工', price: 1.0, unit: '架' },
    // 对照：一岗多人岗位（已有机制，不应被硬共享改动）
    { id: 'p2', name: '一岗多人架工', price: 1.0, unit: '架', multiHeadcount: 3 },
    // 对照：非架单位岗位
    { id: 'p3', name: '装袋工', price: 0.1, unit: '袋' },
  ],
};
const base = { stageKey: 'phase3', prices };

console.log('\n[A] 硬共享核心口径');
assert('A1 isHardSharePosition(元/架) = true', isHardSharePosition(prices.phase3[0]), true);
assert('A2 isHardSharePosition(元/袋) = false', isHardSharePosition(prices.phase3[2]), false);
assert('A3 两人共享 55 架：每人 = 55×1.0÷2 = 27.5 元（单价不变）',
  calcHardShareWage({ ...base, quantity: 55, positionName: '转架工', attendCount: 2 }), 27.5);
assert('A4 三人共享 55 架：每人 = 55/3 ≈ 18.33 元',
  calcHardShareWage({ ...base, quantity: 55, positionName: '转架工', attendCount: 3 }), 18.33);
assert('A5 总额守恒：2 人各 27.5 = 55×1.0',
  calcHardShareWage({ ...base, quantity: 55, positionName: '转架工', attendCount: 2 }) * 2, 55);
assert('A6 单人出勤（attend=1）= 产量×单价（与旧口径一致）',
  calcHardShareWage({ ...base, quantity: 55, positionName: '转架工', attendCount: 1 }), 55);
assert('A7 attendCount=0 → 0（调用方兜底）',
  calcHardShareWage({ ...base, quantity: 55, positionName: '转架工', attendCount: 0 }), 0);

console.log('\n[B] 与既有机制边界');
assert('B1 calcDailyWage 行为不变（未接 attendCount 的调用点回归）',
  calcDailyWage(55, '转架工', 'phase3', prices, '架'), 55);
assert('B2 一岗多人岗位仍走 calcPositionModeWage v2（每人 = 55×1.0÷出勤2人）',
  calcPositionModeWage({ ...base, quantity: 55, positionName: '一岗多人架工', recordUnit: '架', attendCount: 2, formula: 'v2' }), 27.5);
assert('B3 isMultiHeadcountPosition 与 isHardSharePosition 正交',
  [isMultiHeadcountPosition(prices.phase3[0]), isMultiHeadcountPosition(prices.phase3[1])], [false, true]);

console.log('\n[C] 前段统一规则（calcFrontRowWage 架分支）');
assert('C1 前段 架 岗位 attend=2 → 均分（27.5）',
  calcFrontRowWage({ ...base, quantity: 55, positionName: '转架工', recordUnit: '架', attendCount: 2 }), 27.5);
assert('C2 前段 架 岗位 attend=1 → 产量×单价（55）',
  calcFrontRowWage({ ...base, quantity: 55, positionName: '转架工', recordUnit: '架', attendCount: 1 }), 55);
assert('C3 前段 一岗多人岗位仍走 v2（不变）',
  calcFrontRowWage({ ...base, quantity: 55, positionName: '一岗多人架工', recordUnit: '架', attendCount: 2 }), 27.5);
assert('C4 前段 非架岗位行为不变（0.1×100=10）',
  calcFrontRowWage({ ...base, quantity: 100, positionName: '装袋工', recordUnit: '袋', attendCount: 2 }), 10);

console.log('\n[F] 组件层接线 Grep 落盘核验（源码文本断言）');
const tableSrc = fs.readFileSync(path.join(__dirname, '..', 'src/pages/StageProductionPage/sections/StagePieceworkTable.tsx'), 'utf8');
assert('F1 recalcBackDayRows 含硬共享分支', tableSrc.includes('} else if (isHardSharePosition(posCfg)) {'), true);
assert('F2 Effect A 全量重算含硬共享分支（≥2 处 else-if）',
  tableSrc.split('} else if (isHardSharePosition(posCfg)) {').length - 1 >= 2, true);
assert('F3 产量同步块覆盖硬共享（isHardShareSync）', tableSrc.includes('const isHardShareSync'), true);
assert('F4 同步块内调用 calcHardShareWage', tableSrc.includes(': calcHardShareWage({'), true);
assert('F5 行内单价「共」标识（硬共享提示）',
  /title="共享产量岗位：产量按当日共同出勤人数均分，单价不变"/.test(tableSrc) && />\s*共\s*</.test(tableSrc), true);
assert('F6 导入 calcHardShareWage/isHardSharePosition',
  tableSrc.includes('calcHardShareWage,') && tableSrc.includes('isHardSharePosition,'), true);

console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail > 0 ? 1 : 0);
