/**
 * QA · 第三阶段计件「每小时人均产值」+「袋/框换算」（2026-11-14）
 *
 * 覆盖：
 *   A. aggregateWagePerHour 基本口径（工资和 / 小时和 / 人均 / 出勤人数）
 *   B. 未出勤排除（小时 0 不进分子分母）、半天 4h、加班叠加
 *   C. 袋 ↔ 框换算（12 袋 = 1 框、边界、异常入参）
 *   D. qtyToBags 单位归一（袋直取 / 框 ×12 / 其它单位 0 / 非正值 0）
 *   E. 源码接线（组头徽章、当日阶段总量条、第三阶段限定）
 *
 * 运行：node docs/qa-1114-phase3-hourly-wage.cjs
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');

let pass = 0;
const fails = [];
function assertEq(id, desc, actual, expected) {
  try {
    assert.deepStrictEqual(actual, expected);
    pass += 1;
    console.log(`  ✓ ${id} ${desc}`);
  } catch (e) {
    fails.push(`${id} ${desc}\n    实际: ${JSON.stringify(actual)}\n    期望: ${JSON.stringify(expected)}`);
    console.log(`  ✗ ${id} ${desc}`);
  }
}
function assertTrue(id, desc, cond) {
  assertEq(id, desc, Boolean(cond), true);
}

// ===== 打包生产代码（不复制逻辑） =====
const bundle = path.join(os.tmpdir(), 'qa-1114-stageWagePerHour.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/services/stageWagePerHour.ts')],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'error',
});
const M = require(bundle);

console.log('\n===== A. aggregateWagePerHour 基本口径 =====');
assertTrue('A1', '导出 aggregateWagePerHour', typeof M.aggregateWagePerHour === 'function');

const hoursMap = { 张三: 8, 李四: 8, 王五: 12, 赵六: 4, 孙七: 0 };
const hoursOf = (n) => hoursMap[n] || 0;

const r1 = M.aggregateWagePerHour(
  [
    { name: '张三', wage: 100 },
    { name: '李四', wage: 140 },
  ],
  hoursOf,
);
assertEq('A2', '工资合计', r1.wage, 240);
assertEq('A3', '小时合计', r1.hours, 16);
assertEq('A4', '每小时人均产值 = 240/16', r1.perHour, 15);
assertEq('A5', '出勤人数', r1.laborCount, 2);

const r2 = M.aggregateWagePerHour([{ name: '王五', wage: 180 }], hoursOf);
assertEq('B1', '加班 12 小时 → 人均 15', r2.perHour, 15);
assertEq('B2', '加班小时计入分母', r2.hours, 12);

const r3 = M.aggregateWagePerHour([{ name: '赵六', wage: 60 }], hoursOf);
assertEq('B3', '半天 4 小时 → 15', r3.perHour, 15);

console.log('\n===== B. 未出勤排除 =====');
const r4 = M.aggregateWagePerHour(
  [
    { name: '张三', wage: 80 },
    { name: '孙七', wage: 999 }, // 出勤 0 小时（请假/调休/缺勤）
  ],
  hoursOf,
);
assertEq('B4', '0 小时的人不进分子', r4.wage, 80);
assertEq('B5', '0 小时的人不进分母', r4.hours, 8);
assertEq('B6', '出勤人数只算真实出勤的', r4.laborCount, 1);
assertEq('B7', '人均不被 0 小时的人稀释', r4.perHour, 10);

const r5 = M.aggregateWagePerHour(
  [
    { name: '', wage: 50 },
    { name: undefined, wage: 50 },
  ],
  hoursOf,
);
assertEq('B8', '空姓名按 0 小时处理', r5.hours, 0);
assertEq('B9', '全员无工时 → perHour = 0（不除零）', r5.perHour, 0);

const r6 = M.aggregateWagePerHour([], hoursOf);
assertEq('B10', '空数组不抛错', [r6.wage, r6.hours, r6.perHour, r6.laborCount], [0, 0, 0, 0]);

const r7 = M.aggregateWagePerHour(
  [{ name: '张三', wage: NaN }, { name: '李四', wage: Infinity }, { name: '王五', wage: 'abc' }],
  hoursOf,
);
assertEq('B11', 'NaN/Infinity/字符串工资按 0 计', r7.wage, 0);

console.log('\n===== C. 袋 ↔ 框换算 =====');
assertTrue('C1', '导出 bagsToBaskets', typeof M.bagsToBaskets === 'function');
assertEq('C2', '12 袋 = 1 框', M.bagsToBaskets(12, 12), 1);
assertEq('C3', '120 袋 = 10 框', M.bagsToBaskets(120, 12), 10);
assertEq('C4', '6 袋 = 0.5 框', M.bagsToBaskets(6, 12), 0.5);
assertEq('C5', '13 袋 = 1.08 框（保留 2 位）', M.bagsToBaskets(13, 12), 1.08);
assertEq('C6', '0 袋 = 0 框', M.bagsToBaskets(0, 12), 0);
assertEq('C7', '负数 = 0 框', M.bagsToBaskets(-5, 12), 0);
assertEq('C8', '除数为 0 不抛错', M.bagsToBaskets(12, 0), 0);
assertEq('C9', 'formatBagBasket 组合文案', M.formatBagBasket(120, 12), '120 袋 ≈ 10 框');
assertEq('C10', '0 袋只显示袋数', M.formatBagBasket(0, 12), '0 袋');

console.log('\n===== D. 产量归一到袋 =====');
assertTrue('D1', '导出 qtyToBags', typeof M.qtyToBags === 'function');
assertEq('D2', '袋直取', M.qtyToBags(100, '袋', 12), 100);
assertEq('D3', '框 ×12', M.qtyToBags(10, '框', 12), 120);
assertEq('D4', '件不混入袋口径', M.qtyToBags(50, '件', 12), 0);
assertEq('D5', 'kg 不混入袋口径', M.qtyToBags(50, 'kg', 12), 0);
assertEq('D6', '架不混入袋口径', M.qtyToBags(5, '架', 12), 0);
assertEq('D7', 'unit 缺省', M.qtyToBags(50, undefined, 12), 0);
assertEq('D8', '负数产量归 0', M.qtyToBags(-3, '袋', 12), 0);
assertEq('D9', 'NaN 产量归 0', M.qtyToBags(NaN, '袋', 12), 0);

console.log('\n===== E. 源码接线 =====');
const tbl = fs.readFileSync(
  path.join(ROOT, 'src/pages/StageProductionPage/sections/StagePieceworkTable.tsx'),
  'utf8',
);
assertTrue('E1', '导入 aggregateWagePerHour / bagsToBaskets / qtyToBags',
  /import\s*\{[^}]*aggregateWagePerHour[^}]*\}\s*from\s*'@\/services\/stageWagePerHour'/.test(tbl));
assertTrue('E2', '导入 calcPersonAttendHours', /calcPersonAttendHours/.test(tbl));
assertTrue('E3', '组头按组聚合每小时人均产值', /const\s+groupPerHour\s*=\s*aggregateWagePerHour\(/.test(tbl));
assertTrue('E4', '组头渲染「元/小时·人」徽章', /元\/小时·人/.test(tbl));
assertTrue('E5', '当日阶段总量聚合存在', /const\s+p3StageDayTotal\s*=\s*useMemo\(/.test(tbl));
assertTrue('E6', '阶段总量条含「当日阶段总量」', /当日阶段总量/.test(tbl));
assertTrue('E7', '阶段总量条含「当日平均每小时产值」', /当日平均每小时产值/.test(tbl));
assertTrue('E8', '阶段总量仅第三阶段启用（isPhase3Stage 守卫）',
  /if\s*\(!isPhase3Stage\)\s*return\s*null;/.test(tbl));
assertTrue('E9', '组产量旁显示筐数换算', /≈\s*\{bagsToBaskets\(posBags,\s*BAGS_PER_BASKET\)\}/.test(tbl));
assertTrue('E10', '组产量提示说明 1 框 = 12 袋', /1 框 = \$\{BAGS_PER_BASKET\} 袋/.test(tbl));
assertTrue('E11', '非袋/框单位有提示（不混算）', /非袋\/框单位未计入总产量/.test(tbl));
assertTrue('E12', '出勤小时 = 8 + 加班（复用 calcPersonAttendHours）',
  /return calcPersonAttendHours\(rec\)/.test(tbl));

// 采收侧口径一致性守卫：两边都必须是「工资和 ÷ 出勤小时和」
const harvest = fs.readFileSync(
  path.join(ROOT, 'src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx'),
  'utf8',
);
assertTrue('E13', '采收侧也是 wage ÷ hours 且 0 小时跳过', /if\s*\(h\s*<=\s*0\)\s*continue;/.test(harvest));

console.log('\n==========================');
console.log(`通过 ${pass} 项，失败 ${fails.length} 项`);
if (fails.length > 0) {
  console.log('\n失败明细：');
  fails.forEach((f) => console.log(' - ' + f));
  process.exit(1);
}
