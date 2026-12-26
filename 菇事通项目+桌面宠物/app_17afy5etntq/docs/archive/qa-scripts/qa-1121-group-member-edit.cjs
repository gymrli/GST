/**
 * QA · 小组配置「添加组员」失效修复（2026-11-21）
 *
 * 问题：第三阶段计件 / 自定义分区计件 → 小组配置 → 「+ 添加组员」→ 点名字后
 *      组员 chips 不出现，点「保存」后组员仍然为空（“无法自定义添加小组成员”）。
 *
 * 根因：小组配置弹窗编辑的是临时副本 p3EditGroups（点保存才提交），
 *      而「添加组员」写进了外层已保存配置 p3Groups：
 *        ① 弹窗 chips 渲染 p3EditGroups → 界面毫无变化；
 *        ② 保存时 setP3Groups(p3EditGroups) 把刚加的人覆盖掉 → 彻底丢失。
 *
 * 本次修复：组员增删抽成纯函数 addMemberToGroup / removeMemberFromGroup，
 *          组件内对 p3EditGroups 与 p3Groups **双写**，弹窗候选以编辑副本为准。
 *
 * 运行：node docs/qa-1121-group-member-edit.cjs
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
const bundle = path.join(os.tmpdir(), 'qa-1121-groupMemberEdit.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/data/stagePhase3Groups.ts')],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'error',
});
const M = require(bundle);

const G = (id, members = [], name = id) => ({ id, name, members });
const base = () => [G('g1', ['张三']), G('g2', ['李四', '王五'])];

console.log('\n===== A. 正常加入 =====');
assertTrue('A1', '导出 addMemberToGroup', typeof M.addMemberToGroup === 'function');
const r1 = M.addMemberToGroup(base(), 'g1', '赵六');
assertEq('A2', 'changed = true', r1.changed, true);
assertEq('A3', '目标组末尾追加', r1.groups.find(g => g.id === 'g1').members, ['张三', '赵六']);
assertEq('A4', '其它小组不受影响', r1.groups.find(g => g.id === 'g2').members, ['李四', '王五']);
assertEq('A5', '数组长度不变（只改组员）', r1.groups.length, 2);

console.log('\n===== B. 姓名首尾空格自动裁剪 =====');
const r2 = M.addMemberToGroup(base(), 'g1', '  孙七  ');
assertEq('B1', '存入的是 trim 后的姓名', r2.groups.find(g => g.id === 'g1').members, ['张三', '孙七']);

console.log('\n===== C. 重复组员拦截 =====');
const src = base();
const r3 = M.addMemberToGroup(src, 'g1', '张三');
assertEq('C1', 'changed = false', r3.changed, false);
assertEq('C2', 'reason = duplicate', r3.reason, 'duplicate');
assertTrue('C3', '原数组引用不变（React 可判等跳过重渲）', r3.groups === src);
assertEq('C4', '带空格的重复名也识别', M.addMemberToGroup(src, 'g1', ' 张三 ').reason, 'duplicate');

console.log('\n===== D. 人数上限 =====');
const full = [G('g1', ['A', 'B', 'C', 'D'])];
const r4 = M.addMemberToGroup(full, 'g1', 'E');
assertEq('D1', '满 4 人拒绝', r4.reason, 'limit');
assertEq('D2', '仍是 4 人', r4.groups[0].members.length, 4);
const r4b = M.addMemberToGroup([G('g1', ['A', 'B'])], 'g1', 'C', 3);
assertEq('D3', 'max 可自定义（3 人上限）', M.addMemberToGroup(r4b.groups, 'g1', 'D', 3).reason, 'limit');
assertEq('D4', '默认上限 = P3_MAX_MEMBERS = 4', M.P3_MAX_MEMBERS, 4);

console.log('\n===== E. 异常入参 =====');
assertEq('E1', '空姓名 → empty', M.addMemberToGroup(base(), 'g1', '   ').reason, 'empty');
assertEq('E2', '组不存在 → missing', M.addMemberToGroup(base(), 'nope', '张三').reason, 'missing');
const r5 = M.addMemberToGroup([], 'g1', '张三');
assertEq('E3', '空小组列表 → missing 且不崩', r5.reason, 'missing');

console.log('\n===== F. 不可变性（不得改入参） =====');
const frozen = base();
const snapshot = JSON.stringify(frozen);
M.addMemberToGroup(frozen, 'g1', '赵六');
assertEq('F1', '入参数组内容未被就地修改', JSON.stringify(frozen), snapshot);

console.log('\n===== G. 移除组员 =====');
assertTrue('G1', '导出 removeMemberFromGroup', typeof M.removeMemberFromGroup === 'function');
const r6 = M.removeMemberFromGroup(base(), 'g2', '李四');
assertEq('G2', '移除指定人', r6.find(g => g.id === 'g2').members, ['王五']);
const src2 = base();
assertTrue('G3', '移除不存在的人 → 返回原引用', M.removeMemberFromGroup(src2, 'g2', '不存在') === src2);
assertTrue('G4', '移除空名 → 返回原引用', M.removeMemberFromGroup(src2, 'g2', '  ') === src2);
assertTrue('G5', '组不存在 → 返回原引用', M.removeMemberFromGroup(src2, 'nope', '李四') === src2);

console.log('\n===== H. 源码接线（防回归：双写 + 渲染取编辑副本） =====');
const tablePath = path.join(ROOT, 'src/pages/StageProductionPage/sections/StagePieceworkTable.tsx');
const tableSrc = fs.readFileSync(tablePath, 'utf8');
const groupsSrc = fs.readFileSync(path.join(ROOT, 'src/data/stagePhase3Groups.ts'), 'utf8');

assertTrue('H1', '组件引用纯函数 addMemberToGroup', /addMemberToGroup,/.test(tableSrc));
assertTrue('H2', '组件引用纯函数 removeMemberFromGroup', /removeMemberFromGroup,/.test(tableSrc));
assertTrue('H3', '添加组员双写编辑副本', /setP3EditGroups\(prev => addMemberToGroup\(prev, gid, nm\)\.groups\)/.test(tableSrc));
assertTrue('H4', '添加组员双写已保存配置', /setP3Groups\(prev => addMemberToGroup\(prev, gid, nm\)\.groups\)/.test(tableSrc));
assertTrue('H5', '移除组员双写编辑副本', /setP3EditGroups\(prev => removeMemberFromGroup\(prev, groupId, name\)\)/.test(tableSrc));
assertTrue('H6', '移除组员双写已保存配置', /setP3Groups\(prev => removeMemberFromGroup\(prev, groupId, name\)\)/.test(tableSrc));
// 弹窗候选必须读编辑副本，否则刚加的人仍留在候选里可重复点
assertTrue('H7', '候选以 p3EditGroups 为准（回落 p3Groups）', /const editing = p3EditGroups\.find\(g => g\.id === p3AddMemberGroupId\)\s*\r?\n?\s*\?\? p3Groups\.find/.test(tableSrc));
assertTrue('H8', 'chips 渲染的是编辑副本 g.members', /\{g\.members\.map\(m => \(/.test(tableSrc));
// 保存仍以编辑副本为准，双写保证此时副本已含新成员
assertTrue('H9', '保存用 p3EditGroups 覆盖（双写后不丢人）', /const next = p3EditGroups\.map\(g => \(\{ \.\.\.g, name: g\.name\.trim\(\) \|\| '未命名小组' \}\)\);/.test(tableSrc));
assertTrue('H10', '候选为空时提示人员档案无在职人员', /人员档案里没有在职人员/.test(tableSrc));
assertTrue('H11', '弹窗标题显示当前小组与已选人数', /已选 \$\{g\.members\.length\}\/\$\{P3_MAX_MEMBERS\}/.test(tableSrc));
assertEq('H12', '纯函数导出齐全', ['addMemberToGroup', 'removeMemberFromGroup', 'P3_MAX_MEMBERS'].every(k => groupsSrc.includes(`export `) && groupsSrc.includes(k)), true);

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  fails.forEach(f => console.log(`\n✗ ${f}`));
  process.exit(1);
}
