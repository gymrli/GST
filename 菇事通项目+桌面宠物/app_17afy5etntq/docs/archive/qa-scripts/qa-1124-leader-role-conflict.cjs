/**
 * QA · 2026-11-24 班/组长角色冲突（一人只能一个角色）
 *
 * 用户报障：
 *   1. 阶段计件 - 月度计件预览总表里出现**两个「范占波」**；
 *   2. 总工资核算里范占波**金额偏大**。
 *
 * 根因：范占波同时进了「班长」和「小组长」两个名单。
 *   - 预览表按两个角色各生成一行（两系数默认都是 1.1 → 两行金额一模一样，看起来是重复数据）；
 *   - 总工资 `teamLeaderWage = 班长金额 + 小组长金额` → 叠加两份。
 *
 * 定案（用户选择）：彻底互斥，一人只能一个角色；归属按人员档案岗位判定
 *   （档案岗位含「班长」→ 保留班长，否则保留小组长）。
 *
 * 运行：node docs/qa-1124-leader-role-conflict.cjs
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
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}
function bundleOne(rel, name) {
  const out = path.join(os.tmpdir(), `qa-1124-${name}.cjs`);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, rel)],
    bundle: true,
    outfile: out,
    platform: 'node',
    format: 'cjs',
    alias: { '@': path.join(ROOT, 'src') },
    loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
    logLevel: 'error',
  });
  return require(out);
}
if (typeof globalThis.localStorage === 'undefined') {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
    clear: () => mem.clear(),
    key: (i) => Array.from(mem.keys())[i] ?? null,
    get length() { return mem.size; },
  };
}

const R = bundleOne('src/services/leaderRoleResolve.ts', 'resolve');
const MS = bundleOne('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx', 'monthly');

const mkSettings = (monitorNames, groupNames, mc = 1.1, gc = 1.1) => ({
  monitor: { coefficient: mc, leaders: monitorNames },
  groupLeader: { coefficient: gc, leaders: groupNames },
});
const emp = (name, position, dept = '鹿茸菇生产部：一阶段') => ({
  id: `id-${name}`, name, position, department: dept,
  gender: '女', phone: '', idCard: '', age: 30, supervisor: '',
  hireDate: '2024-01-01', education: '', address: '', householdAddress: '',
  bankAccount: '', bankName: '',
});
const att = (name, day) => ({ employeeId: `id-${name}`, date: `2026-11-${String(day).padStart(2, '0')}`, status: 'full' });
const rec = (name, day, wage) => ({
  year: 2026, month: 11, day, name, stageKey: 'phase1', position: '搔菌操作工',
  quantity: 100, dailyWage: wage, isOnLeave: false, isOutsourced: false,
});

// ============ A. 冲突归一的归属规则 ============
console.log('\n===== A. resolveLeaderRoleConflicts =====');

{
  const res = R.resolveLeaderRoleConflicts(
    mkSettings(['范占波'], ['范占波']),
    [emp('范占波', '搔菌操作工')],
  );
  assertEq('A1', '非班长岗位 → 保留小组长（范占波案例）',
    [res.settings.monitor.leaders, res.settings.groupLeader.leaders], [[], ['范占波']]);
  assertEq('A2', '冲突条目给出保留角色与依据',
    res.conflicts.map(c => [c.name, c.kept, c.dropped]), [['范占波', 'groupLeader', 'monitor']]);
  assertTrue('A3', '依据文案含档案岗位', res.conflicts[0].reason.includes('搔菌操作工'));
}
{
  const res = R.resolveLeaderRoleConflicts(
    mkSettings(['张班长'], ['张班长']),
    [emp('张班长', '班长')],
  );
  assertEq('A4', '档案岗位为「班长」→ 保留班长',
    [res.settings.monitor.leaders, res.settings.groupLeader.leaders], [['张班长'], []]);
}
{
  const res = R.resolveLeaderRoleConflicts(
    mkSettings(['张班长'], ['张班长']),
    [emp('张班长', '生产班长')],
  );
  assertEq('A5', '「生产班长」也算班长岗位', res.settings.monitor.leaders, ['张班长']);
}
{
  const res = R.resolveLeaderRoleConflicts(mkSettings(['范占波'], ['范占波']), []);
  assertEq('A6', '档案缺失时默认保留小组长', res.settings.groupLeader.leaders, ['范占波']);
}
{
  const s = mkSettings(['甲'], ['乙'], 1.3, 1.15);
  const res = R.resolveLeaderRoleConflicts(s, [emp('甲', '班长'), emp('乙', '搔菌操作工')]);
  assertEq('A7', '无交集 → 原样返回、无冲突', [res.conflicts.length, res.settings.monitor.leaders, res.settings.groupLeader.leaders], [0, ['甲'], ['乙']]);
  assertEq('A8', '系数不受归一影响', [res.settings.monitor.coefficient, res.settings.groupLeader.coefficient], [1.3, 1.15]);
}
{
  const res = R.resolveLeaderRoleConflicts(
    mkSettings(['范占波', '甲'], ['范占波', '乙']),
    [emp('范占波', '搔菌操作工'), emp('甲', '班长'), emp('乙', '普工')],
  );
  assertEq('A9', '只处理冲突者，其它人不动',
    [res.settings.monitor.leaders, res.settings.groupLeader.leaders], [['甲'], ['范占波', '乙']]);
  assertEq('A10', '归一时中两者交集为空',
    res.settings.monitor.leaders.filter(n => res.settings.groupLeader.leaders.includes(n)), []);
}

// ============ B. 互斥写入 ============
console.log('\n===== B. applyExclusiveRoleChange =====');
{
  const r1 = R.applyExclusiveRoleChange(mkSettings(['甲'], ['范占波']), 'monitor', ['甲', '范占波']);
  assertEq('B1', '加进班长 → 自动从小组长移除', r1.settings.groupLeader.leaders, []);
  assertEq('B2', '返回被移除的人员', r1.removedFromOther, ['范占波']);
  assertEq('B3', '班长名单已包含', r1.settings.monitor.leaders, ['甲', '范占波']);
}
{
  const r2 = R.applyExclusiveRoleChange(mkSettings(['甲'], []), 'groupLeader', ['乙']);
  assertEq('B4', '无重叠时不误删', [r2.settings.monitor.leaders, r2.removedFromOther], [['甲'], []]);
}
{
  const r3 = R.applyExclusiveRoleChange(mkSettings([], []), 'monitor', [' 甲 ', '甲', '']);
  assertEq('B5', '写入时去重 + 去空白', r3.settings.monitor.leaders, ['甲']);
}
{
  const r4 = R.applyExclusiveRoleChange(mkSettings(['乙'], ['甲']), 'groupLeader', ['甲', '乙']);
  assertEq('B6', '反向：加进小组长 → 从班长移除', [r4.settings.monitor.leaders, r4.removedFromOther], [[], ['乙']]);
}

// ============ C. 有效角色判定 ============
console.log('\n===== C. effectiveLeaderRoleOf =====');
{
  const s = mkSettings(['范占波'], ['范占波']);
  const emps = [emp('范占波', '搔菌操作工')];
  assertEq('C1', '冲突者按档案判为小组长', R.effectiveLeaderRoleOf(s, emps, '范占波'), 'groupLeader');
  assertEq('C2', '未在名单中 → null', R.effectiveLeaderRoleOf(s, emps, '路人'), null);
  assertEq('C3', '档案班长 → monitor', R.effectiveLeaderRoleOf(mkSettings(['张'], ['张']), [emp('张', '班长')], '张'), 'monitor');
}

// ============ D. 预览表只生成一行 ============
console.log('\n===== D. computeLeaderRows 实测 =====');
{
  const employees = [
    emp('范占波', '搔菌操作工'),
    emp('张三', '搔菌操作工'),
    emp('李四', '搔菌操作工'),
  ];
  const attendanceRecords = [att('范占波', 1), att('张三', 1), att('李四', 1)];
  const records = [rec('张三', 1, 100), rec('李四', 1, 200)];

  const rows = MS.computeLeaderRows({
    stageKey: 'phase1',
    year: 2026, month: 11,
    employees, attendanceRecords, records,
    teamLeader: mkSettings(['范占波'], ['范占波']),
  });

  assertEq('D1', '冲突配置下只出一行（不再两行同名）',
    rows.filter(r => r.name === '范占波').length, 1);
  assertEq('D2', '保留的角色是小组长', rows[0]?.role, '小组长');
  // 基数 = (100+200)/2 = 150；系数 1.1 → 165
  assertEq('D3', '金额按一份系数算（不叠加）', rows[0]?.totalWage, 165);
}
{
  const employees = [emp('张班长', '班长'), emp('张三', '搔菌操作工')];
  const attendanceRecords = [att('张班长', 1), att('张三', 1)];
  const records = [rec('张三', 1, 300)];
  const rows = MS.computeLeaderRows({
    stageKey: 'phase1', year: 2026, month: 11,
    employees, attendanceRecords, records,
    teamLeader: mkSettings(['张班长'], ['张班长']),
  });
  assertEq('D4', '档案班长冲突 → 单行且角色为班长', rows.map(r => r.role), ['班长']);
}
{
  const employees = [emp('甲', '班长'), emp('乙', '搔菌操作工')];
  const attendanceRecords = [att('甲', 1), att('乙', 1)];
  const records = [rec('乙', 1, 200)];
  const rows = MS.computeLeaderRows({
    stageKey: 'phase1', year: 2026, month: 11,
    employees, attendanceRecords, records,
    teamLeader: mkSettings(['甲'], ['乙']),
  });
  assertEq('D5', '正常配置（无冲突）两人各一行', rows.map(r => r.name).sort(), ['乙', '甲'].sort());
}

// ============ E. 源码接线 ============
console.log('\n===== E. 三处接线 =====');
const monthSrc = read('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
const wageSrc = read('src/pages/TotalWagePage/totalWageCalc.ts');
const setSrc = read('src/pages/StageProductionPage/sections/PositionPriceSettings.tsx');

assertTrue('E1', '预览表 computeLeaderRows 先归一名单',
  monthSrc.includes('resolveLeaderRoleConflicts(args.teamLeader, args.employees)'));
assertTrue('E2', '预览表 roles 用归一后的名单',
  monthSrc.includes('leaders: resolvedLeader.monitor.leaders') && monthSrc.includes('leaders: resolvedLeader.groupLeader.leaders'));
assertTrue('E3', '总工资核算先归一 teamLeader',
  wageSrc.includes('resolveLeaderRoleConflicts(teamLeader, employees).settings'));
assertTrue('E4', '总工资班长/小组长判定改用归一后名单',
  wageSrc.includes('teamLeaderResolved.monitor.leaders.includes(name)') &&
  wageSrc.includes('teamLeaderResolved.groupLeader.leaders.includes(name)'));
assertTrue('E5', '设置页写入走互斥函数', setSrc.includes('applyExclusiveRoleChange(leaderSettings, role, v)'));
assertTrue('E6', '设置页提示被移除的角色', setSrc.includes('已从「${otherLabel}」名单移除'));
assertTrue('E7', '设置页有冲突提示与一键修正',
  setSrc.includes('检测到角色冲突（一人只能担任一个角色）') && setSrc.includes('按建议修正名单'));
assertTrue('E8', '归一不写回存储（只读归一，避免静默改配置）',
  !read('src/services/leaderRoleResolve.ts').includes('localStorage.setItem'));
// 2026-11-24 修订：班组长金额改为「取每日明细 + 剔除强制设定日」后相加，
// 仍是两段加和（由归一保证同一人最多命中一段）。
assertTrue('E9', '总工资里两份金额的加和逻辑保留（由归一保证最多命中一个）',
  wageSrc.includes('defaultDaysOnly(monitorDaily) + defaultDaysOnly(groupLeaderDaily)')
    || wageSrc.includes('const teamLeaderWage = r2(monitorWage + groupLeaderWage);'));

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  console.log('\n失败明细：');
  fails.forEach(f => console.log(' - ' + f));
  process.exit(1);
}
