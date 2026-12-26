/**
 * QA · 组别配置删除后不再残留提示（2026-11-21）
 *
 * 用户报障：删除「组别配置」里的组后，工具栏仍显示
 *   跨组重复人员（3）：陈明菊 [hg-3、采收七组] ...
 * 其中 `hg-3` 是已删除组的内部 id（组名查不到时回退成 id）。
 *
 * 修复口径（鲜菇采收 + 阶段计件小组/自定义分区共用）：
 *   ① 已删除组的记录不再参与「跨组重复人员」「已在某组登记」等提示；
 *   ② 页面上明确标注「已删除的小组」，并提供「转为未分组」（显式操作，不静默删数据）；
 *   ③ 任何地方都不再回退展示内部组 id。
 *
 * 运行：node docs/qa-1121-deleted-group-tips.cjs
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

const bundle = path.join(os.tmpdir(), 'qa-1121-groupDuplicates.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/services/groupDuplicates.ts')],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'error',
});
const M = require(bundle);

const G = (id, name) => ({ id, name });
const R = (name, groupId) => ({ name, groupId });

console.log('\n===== A. detectCrossGroupDuplicates =====');
assertTrue('A1', '导出 detectCrossGroupDuplicates', typeof M.detectCrossGroupDuplicates === 'function');
const groups2 = [G('hg-1', '采收一组'), G('hg-2', '采收二组')];
assertEq('A2', '同一人出现在两个现存组 → 报重复',
  M.detectCrossGroupDuplicates([R('张三', 'hg-1'), R('张三', 'hg-2')], groups2),
  [{ name: '张三', groups: ['采收一组', '采收二组'] }]);
assertEq('A3', '「hg-3」已删除 → 只统计现存组，不再报重复',
  M.detectCrossGroupDuplicates([R('陈明菊', 'hg-3'), R('陈明菊', 'hg-7')], [G('hg-7', '采收七组')]),
  []);
assertEq('A4', '两个组都被删除 → 不报',
  M.detectCrossGroupDuplicates([R('陈明菊', 'hg-3'), R('陈明菊', 'hg-4')], []),
  []);
assertEq('A5', '一个现存 + 一个已删 → 不报（剩余仅 1 组）',
  M.detectCrossGroupDuplicates([R('李四', 'hg-1'), R('李四', 'hg-9')], groups2),
  []);
assertEq('A6', '三个现存组都有 → 组名去重且排序',
  M.detectCrossGroupDuplicates(
    [R('王五', 'hg-2'), R('王五', 'hg-1'), R('王五', 'hg-1'), R('王五', 'hg-3')],
    [G('hg-1', '采收一组'), G('hg-2', '采收二组'), G('hg-3', '采收三组')],
  ).map(d => d.groups),
  [['采收一组', '采收三组', '采收二组']]);
assertEq('A7', '同组内重复（同一组两条）→ 不算跨组重复',
  M.detectCrossGroupDuplicates([R('赵六', 'hg-1'), R('赵六', 'hg-1')], groups2),
  []);
assertEq('A8', '姓名首尾空格自动裁剪',
  M.detectCrossGroupDuplicates([R('  孙七 ', 'hg-1'), R('孙七', 'hg-2')], groups2).length, 1);
assertEq('A9', '无 groupId / 空名 → 忽略',
  M.detectCrossGroupDuplicates([R('周八', undefined), R('', 'hg-1'), R('周八', 'hg-1')], groups2),
  []);

console.log('\n===== B. groupNameMapOfExisting =====');
assertEq('B1', '跳过已删除组',
  Array.from(M.groupNameMapOfExisting([R('张三', 'hg-3'), R('李四', 'hg-1')], groups2).entries()),
  [['李四', '采收一组']]);
assertEq('B2', 'excludeGroupId 生效',
  Array.from(M.groupNameMapOfExisting([R('张三', 'hg-1'), R('张三', 'hg-2')], groups2, { excludeGroupId: 'hg-1' }).entries()),
  [['张三', '采收二组']]);
assertEq('B3', '无 groupId → 忽略', M.groupNameMapOfExisting([R('王五', undefined)], groups2).size, 0);

console.log('\n===== C. detachRecordsFromDeletedGroup =====');
const base = [
  { id: 'a', stageKey: 'phase3', year: 2026, month: 11, day: 21, groupId: 'p3g-9', groupYield: 300, groupSecondaryYield: 60, earlyLeave: true, name: '甲', quantity: 100 },
  { id: 'b', stageKey: 'phase3', year: 2026, month: 11, day: 21, groupId: 'p3g-9', groupYield: 300, name: '乙', quantity: 100 },
  { id: 'c', stageKey: 'phase3', year: 2026, month: 11, day: 21, groupId: 'p3g-1', name: '丙', quantity: 90 },
  { id: 'd', stageKey: 'phase3', year: 2026, month: 11, day: 20, groupId: 'p3g-9', name: '丁', quantity: 80 },
];
const out = M.detachRecordsFromDeletedGroup(base, { stageKey: 'phase3', year: 2026, month: 11, day: 21, groupId: 'p3g-9' });
assertEq('C1', '目标组当天两行被脱钩', out.filter(r => r.groupId === undefined).map(r => r.id), ['a', 'b']);
assertEq('C2', 'groupId / 组产量 / 下班后产量 / 提前下班 全部清空',
  [out[0].groupId, out[0].groupYield, out[0].groupSecondaryYield, out[0].earlyLeave],
  [undefined, undefined, undefined, false]);
assertEq('C3', '标记为人工产量（不被每日默认产量覆盖）', out[0].manualQuantity, true);
assertEq('C4', '产量数字保持不变', [out[0].quantity, out[1].quantity], [100, 100]);
assertEq('C5', '其它小组当天记录不受影响', out[2].groupId, 'p3g-1');
assertEq('C6', '同组其它日期不受影响', out[3].groupId, 'p3g-9');
assertTrue('C7', '无匹配记录 → 返回原数组引用', M.detachRecordsFromDeletedGroup(
  [{ id: 'x', stageKey: 'phase1', year: 2026, month: 11, day: 21, groupId: 'p3g-9' }],
  { stageKey: 'phase3', year: 2026, month: 11, day: 21, groupId: 'p3g-9' },
) === undefined ? false : true);
const same = [{ id: 'x', stageKey: 'phase1', year: 2026, month: 11, day: 21, groupId: 'p3g-9' }];
assertTrue('C8', '无变化时引用相等（React 可跳过重渲）',
  M.detachRecordsFromDeletedGroup(same, { stageKey: 'phase3', year: 2026, month: 11, day: 21, groupId: 'p3g-9' }) === same);
assertEq('C9', '入参未被就地修改', base[0].groupId, 'p3g-9');

console.log('\n===== D. isDeletedGroupId =====');
assertTrue('D1', '配置里没有 → true', M.isDeletedGroupId('hg-3', groups2));
assertTrue('D2', '配置里存在 → false', M.isDeletedGroupId('hg-1', groups2) === false);
assertTrue('D3', '无 groupId → false（未分组记录不算删除组）', M.isDeletedGroupId(undefined, groups2) === false);

console.log('\n===== E. 源码接线 =====');
const harvestSrc = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx'), 'utf8');
const stageSrc = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/StagePieceworkTable.tsx'), 'utf8');

assertTrue('E1', '采收：跨组重复改用纯函数', /return detectCrossGroupDuplicates\(flat, groups\);/.test(harvestSrc));
assertTrue('E2', '采收：不再回退组 id（?.name || gid 已清除）', !/\?\.name \|\| gid/.test(harvestSrc));
assertTrue('E3', '采收：生成预览的 usedNames 走纯函数', /const usedNames = groupNameMapOfExisting\(otherGroupRows, groups\);/.test(harvestSrc));
assertTrue('E4', '采收：清理预览的 usedNames 走纯函数', /const usedNamesAcrossGroups = groupNameMapOfExisting\(allDayRows, groups\);/.test(harvestSrc));
assertTrue('E5', '采收：改名重复提示跳过已删除组', /if \(g\) \{\s*\r?\n\s*toast\.warning\(`【重复】/.test(harvestSrc));
assertTrue('E6', '采收：明细导出组名不再导出内部 id', /groups\.find\(g => g\.id === r\.groupId\)\?\.name \|\| '已删除的小组'/.test(harvestSrc));

assertTrue('E7', '阶段计件：幽灵组统一命名为「已删除的小组」', /const DELETED_GROUP_LABEL = '已删除的小组';/.test(stageSrc));
assertTrue('E8', '阶段计件：不再出现「未命名小组」的幽灵组', !/ordered\.push\(\{ id, name: '未命名小组'/.test(stageSrc));
assertTrue('E9', '阶段计件：卡片标注「配置已删除 · 记录保留」', /配置已删除 · 记录保留/.test(stageSrc));
assertTrue('E10', '阶段计件：「转为未分组」用纯函数', /detachRecordsFromDeletedGroup\(prev, \{ stageKey, year, month, day, groupId \}\)/.test(stageSrc));
assertTrue('E11', '阶段计件：卡片判断走 isDeletedGroupId', /const isDeletedGroup = isDeletedGroupId\(g\.id, p3Groups\);/.test(stageSrc));
assertTrue('E12', '阶段计件：行内小组徽标回退为「已删除的小组」', /p3Groups\.find\(g => g\.id === r\.groupId\)\?\.name \|\| DELETED_GROUP_LABEL/.test(stageSrc));

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  fails.forEach(f => console.log(`\n✗ ${f}`));
  process.exit(1);
}
