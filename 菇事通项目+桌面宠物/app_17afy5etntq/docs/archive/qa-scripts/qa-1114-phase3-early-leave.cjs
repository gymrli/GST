/**
 * QA · 第三阶段小组计件「提前下班」两批次均分（2026-11-14）
 *
 * 需求：组别人有人提前下班 → 卡组里要能标记，并且「下班后产量」只分给没提前下班的人
 *       （与后段鲜菇采收 2026-11-05 的批次一/批次二口径完全同构）。
 *
 * 覆盖：
 *   A. 无人提前下班 → 与升级前完全一致（整数商 + 余数，零迁移）
 *   B. 有人提前下班但没录下班后产量 → 仍然全员均分（老数据行为不变）
 *   C. 有人提前下班 + 下班后产量 → 批二零发给未提前下班的人，总量守恒
 *   D. 全员提前下班（M = 0）→ 批次二回落按 N 分摊，不静默吞掉已录产量
 *   E. 调休行不参与任何批次；全调休返回空
 *   F. 小数单位按「分」均分
 *   G. 源码接线（列、按钮、两处重算、字段回写）
 *
 * 运行：node docs/qa-1114-phase3-early-leave.cjs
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
const bundle = path.join(os.tmpdir(), 'qa-1114-phase3EarlyLeave.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/data/stagePiecework.ts')],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'error',
});
const M = require(bundle);

const split = (primary, secondary, rows, integerUnit = true) =>
  M.splitGroupYieldTwoBatch({ primary, secondary, rows, integerUnit });

console.log('\n===== A. 无人提前下班：与升级前完全一致 =====');
assertTrue('A1', '导出 splitGroupYieldTwoBatch', typeof M.splitGroupYieldTwoBatch === 'function');

const rows3 = [
  { id: 'a', seq: 1 },
  { id: 'b', seq: 2 },
  { id: 'c', seq: 3 },
];
const r0 = split(100, 0, rows3);
assertEq('A2', '100 袋 ÷ 3 人 = 商 33 + 余数给前 1 行', [r0.qtyById.get('a'), r0.qtyById.get('b'), r0.qtyById.get('c')], [34, 33, 33]);
assertEq('A3', '合计严格等于组产量', r0.qtyById.get('a') + r0.qtyById.get('b') + r0.qtyById.get('c'), 100);
assertEq('A4', '非调休人数', r0.presentCount, 3);
assertEq('A5', '未提前下班人数（无标记时 = 全员）', r0.stayCount, 3);
assertEq('A6', '提前下班人数 0', r0.earlyLeaveCount, 0);

const rNative = split(50688, 0, rows3);
assertEq('A7', '50688 ÷ 3 = 16896（截图里的真实场景）', rNative.qtyById.get('a'), 16896);

console.log('\n===== B. 标记提前下班但没录「下班后产量」=====');
const rowsEarly = [
  { id: 'a', seq: 1, earlyLeave: true },
  { id: 'b', seq: 2 },
  { id: 'c', seq: 3 },
];
const r1 = split(100, 0, rowsEarly);
assertEq('B1', '批二为 0 → 三人仍均分（老数据零迁移）', [r1.qtyById.get('a'), r1.qtyById.get('b'), r1.qtyById.get('c')], [34, 33, 33]);
assertEq('B2', '提前下班人数', r1.earlyLeaveCount, 1);
assertEq('B3', '未提前下班人数', r1.stayCount, 2);

console.log('\n===== C. 提前下班 + 下班后产量：只分给留下的人 =====');
const r2 = split(100, 60, rowsEarly);
assertEq('C1', '提前下班者只拿下班前那份 34', r2.qtyById.get('a'), 34);
assertEq('C2', '留下的人 = 33 + 30', r2.qtyById.get('b'), 63);
assertEq('C3', '留下的人 = 33 + 30', r2.qtyById.get('c'), 63);
assertEq('C4', '总量守恒 = 100 + 60', r2.qtyById.get('a') + r2.qtyById.get('b') + r2.qtyById.get('c'), 160);

const r2b = split(101, 61, rowsEarly);
assertEq('C5', '余数仍按各自批次顺序摊（批一余 2 给 a/b，批二余 1 给 b）', [r2b.qtyById.get('a'), r2b.qtyById.get('b'), r2b.qtyById.get('c')], [34, 65, 63]);
assertEq('C6', '总量守恒 = 101 + 61', r2b.qtyById.get('a') + r2b.qtyById.get('b') + r2b.qtyById.get('c'), 162);

const rowsTwoEarly = [
  { id: 'a', seq: 1, earlyLeave: true },
  { id: 'b', seq: 2, earlyLeave: true },
  { id: 'c', seq: 3 },
  { id: 'd', seq: 4 },
];
const r3 = split(100, 40, rowsTwoEarly);
assertEq('C7', '2 人提前下班：批一 25/25/25/25', [r3.qtyById.get('a'), r3.qtyById.get('b'), r3.qtyById.get('c'), r3.qtyById.get('d')], [25, 25, 45, 45]);

console.log('\n===== D. 全员提前下班（M = 0）=====');
const allEarly = [
  { id: 'a', seq: 1, earlyLeave: true },
  { id: 'b', seq: 2, earlyLeave: true },
];
const r4 = split(10, 6, allEarly);
assertEq('D1', '批二回落按 2 人分摊，不吞产量', [r4.qtyById.get('a'), r4.qtyById.get('b')], [8, 8]);
assertEq('D2', '合计 = 10 + 6', r4.qtyById.get('a') + r4.qtyById.get('b'), 16);
assertEq('D3', 'stayCount = 0（界面按 ≥1 显示分母）', r4.stayCount, 0);

console.log('\n===== E. 调休行不参与 =====');
const rowsLeave = [
  { id: 'a', seq: 1, earlyLeave: true },
  { id: 'b', seq: 2, isOnLeave: true },
  { id: 'c', seq: 3 },
];
const r5 = split(100, 20, rowsLeave);
assertTrue('E1', '调休行不在结果里', !r5.qtyById.has('b'));
assertEq('E2', '非调休人数 = 2', r5.presentCount, 2);
assertEq('E3', '批一 100 ÷ 2 = 50/50，批二 20 只给 c', [r5.qtyById.get('a'), r5.qtyById.get('c')], [50, 70]);

const r6 = split(100, 20, [{ id: 'x', seq: 1, isOnLeave: true }]);
assertEq('E4', '全调休 → 空结果、不抛错', r6.qtyById.size, 0);
assertEq('E5', '分母全 0', [r6.presentCount, r6.stayCount, r6.earlyLeaveCount], [0, 0, 0]);

console.log('\n===== F. 小数单位按「分」均分 =====');
const r7 = split(1, 0.3, rowsEarly, false);
assertEq('F1', '1 吨 ÷ 3', [r7.qtyById.get('a'), r7.qtyById.get('b'), r7.qtyById.get('c')], [0.34, 0.48, 0.48]);
assertEq('F2', '合计 = 1.3（无尾差）', Number((r7.qtyById.get('a') + r7.qtyById.get('b') + r7.qtyById.get('c')).toFixed(2)), 1.3);

console.log('\n===== G. 源码接线 =====');
const tableSrc = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/StagePieceworkTable.tsx'), 'utf8');
const dataSrc = fs.readFileSync(path.join(ROOT, 'src/data/stagePiecework.ts'), 'utf8');

assertTrue('G1', '数据模型有 groupSecondaryYield 字段', /groupSecondaryYield\?:\s*number/.test(dataSrc));
assertTrue('G2', '数据模型有 earlyLeave 字段', /earlyLeave\?:\s*boolean/.test(dataSrc));
assertTrue('G3', '表格引用 splitGroupYieldTwoBatch', /splitGroupYieldTwoBatch/.test(tableSrc));
assertEq('G4', '两处重算都走两批次（当日重算 + 月度后台重算）', (tableSrc.match(/splitGroupYieldTwoBatch\(/g) || []).length, 3);
assertTrue('G5', '组头出现「下班后」录入框', /下班后<\/span>/.test(tableSrc));
assertTrue('G6', '组头显示「X 人提前下班」徽章', /人提前下班/.test(tableSrc));
assertTrue('G7', '行内有「提前下班」列', /showEarlyLeave/.test(tableSrc));
assertTrue('G8', '可以按秒级回写 groupSecondaryYield', /groupYield:\s*primary,\s*groupSecondaryYield:\s*secondary/.test(tableSrc));
assertTrue('G9', '生成小组行时初始化两批次字段', /groupSecondaryYield:\s*0,\s*\r?\n\s*earlyLeave:\s*false/.test(tableSrc));
assertTrue('G10', '考勤半天可一键标记（不自动改工资）', /考勤半天\s*\{halfNotMarked\.length\}\s*人/.test(tableSrc));

console.log('\n===== H. 录入口径 = 袋 / 上架机默认取其他小组合计（2026-11-14 追加） =====');
assertTrue('H1', '组产量录入口径统一为袋（框只做展示换算）', /function groupEntryUnit\(unit: string \| undefined\): PieceworkUnit \{[\s\S]{0,220}?unit === '框' \? '袋'/.test(tableSrc));
assertTrue('H2', '小组行「计件单位」列按袋显示', /r\.groupId && r\.stageKey === 'phase3' \? groupEntryUnit\(r\.unit\) : r\.unit/.test(tableSrc));
assertTrue('H3', '派生岗位判定（上架机 / 共享产量岗位）', /function isDerivedGroupYieldPosition\(posName: string, posCfg\?: IPositionPrice\): boolean \{[\s\S]{0,200}?isPhase3SharedPosition\(posCfg\) \|\| \/上架\/\.test\(posName\)/.test(tableSrc));
assertTrue('H4', '未人工修正时组产量 = 其他小组当日合计（袋）', /otherGroupsBags\(bucketGroupId\)/.test(tableSrc) || /otherGroupsBags\(/.test(tableSrc));
assertTrue('H5', '派生岗位自身不计入合计（避免互相放大）', /if \(isDerivedGroupYieldPosition\(rows\[0\]\.position, cfg\)\) continue;/.test(tableSrc));
// 2026-11-21 同步：实现新增 preserveDerived（加人触发的重算不改跟随状态），断言放宽以匹配现状
assertTrue('H6', '人工改数字后固化（groupYieldManual）', /kind === 'primary' && !opts\?\.preserveDerived \? \{ groupYieldManual: true \}/.test(tableSrc));
assertTrue('H7', '数据模型有 groupYieldManual 字段', /groupYieldManual\?:\s*boolean/.test(dataSrc));
assertTrue('H8', '当日阶段总量不重复累计跟随型岗位', /derivedRows \+= 1;/.test(tableSrc) && /跟随型岗位未计入总产量/.test(tableSrc));
assertTrue('H9', '派生岗位组头有「跟随合计」标记', /跟随合计/.test(tableSrc));

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length > 0) {
  for (const f of fails) console.log(`  ✗ ${f}`);
  process.exit(1);
}
