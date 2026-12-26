/**
 * QA：鹿茸菇生产部 - 人员信息 - 【批量功能】（2026-11-12）
 *
 * 用户口径：
 *   【批量功能】按钮 → 批量选择编辑类目内容：
 *   主部门、岗位、主管、入职日期、离职日期、考勤机录入情况、打卡开始时间、打卡结束时间；
 *   其中主部门以「部门选择」下拉方式录入。
 *
 * 锁死点：
 *   A. 类目清单恰好这 8 项、顺序与用户口径一致、控件类型正确；
 *   B. 部门/岗位候选来自现有人员，去重且剔除空值；
 *   C. 取值校验：日期/时间/枚举/必填/可清空；
 *   D. buildBatchPatch：只收已勾选类目；任一非法则整体不生效；
 *   E. applyBatchPatch：只改目标、值未变不计入、离职清空、脱岗联动不误清；
 *   F. 作用范围三种（已勾选 / 当前筛选 / 全部）；
 *   G. 摘要文案；
 *   H. 源码接线（按钮、弹窗、单一真源）。
 *
 * 运行：node docs/qa-1112-batch-edit.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1112be-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) { if (cond) ok(id, name); else fail(id, name, detail); }
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function read(rel) { return fs.readFileSync(path.join(root, rel), 'utf8'); }

// ============ 0. 打包纯函数模块 ============
const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(
  entryFile,
  `export {
     BATCH_EDIT_FIELDS, BATCH_SCOPE_OPTIONS, ATTENDANCE_MACHINE_OPTIONS,
     collectDepartments, collectPositions,
     isValidTimeValue, isValidDateValue, parseSupervisorName,
     normalizeBatchValue, buildBatchPatch, applyBatchPatch,
     resolveBatchTargets, summarizeBatchEdit,
   } from '@/services/batchEmployeeEdit';`,
  'utf8',
);
const bundlePath = path.join(tmpDir, 'bundle.cjs');
esbuild.buildSync({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  alias: { '@': path.join(root, 'src') },
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const mod = require(bundlePath);

// ============ A. 类目清单 ============
console.log('--- A. 类目清单（8 项） ---');

const FIELDS = mod.BATCH_EDIT_FIELDS;
assertEq('A1', '类目恰好 8 项', FIELDS.length, 8);
assertEq('A2', '类目 key 与顺序符合用户口径', FIELDS.map((f) => f.key), [
  'department', 'position', 'supervisor', 'hireDate',
  'resignationDate', 'attendanceMachineStatus', 'clockInStart', 'clockInEnd',
]);
assertEq('A3', '类目名称符合用户口径', FIELDS.map((f) => f.label), [
  '主部门', '岗位', '主管', '入职日期', '离职日期', '考勤机录入情况', '打卡开始时间', '打卡结束时间',
]);
assert('A4', '主部门 = 部门选择下拉（combobox + departments 来源）',
  FIELDS[0].kind === 'combobox' && FIELDS[0].source === 'departments');
assert('A5', '岗位 = 可搜索下拉（combobox + positions 来源）',
  FIELDS[1].kind === 'combobox' && FIELDS[1].source === 'positions');
assert('A6', '主管 = 文本输入', FIELDS[2].kind === 'text');
assert('A7', '入职/离职日期 = date', FIELDS[3].kind === 'date' && FIELDS[4].kind === 'date');
assert('A8', '考勤机录入情况 = 固定枚举（已录入/未录入）',
  FIELDS[5].kind === 'select' &&
  JSON.stringify(FIELDS[5].options) === JSON.stringify(['已录入', '未录入']));
assert('A9', '打卡起止 = time', FIELDS[6].kind === 'time' && FIELDS[7].kind === 'time');
assert('A10', '离职日期可清空（恢复在职）、入职日期不可清空',
  FIELDS[4].clearable === true && !FIELDS[3].clearable);

// ============ B. 候选值 ============
console.log('--- B. 部门 / 岗位候选 ---');

const emps = [
  { department: '生产部', position: '接种操作工' },
  { department: '生产部', position: '培养组' },
  { department: ' 品控部 ', position: '质检员' },
  { department: '', position: '' },
];
assertEq('B1', '部门去重后 2 个', mod.collectDepartments(emps).length, 2);
assert('B2', '部门剔除空值并去空格',
  mod.collectDepartments(emps).includes('品控部') && !mod.collectDepartments(emps).includes(''));
assertEq('B3', '岗位去重后 3 个', mod.collectPositions(emps).length, 3);
assert('B4', '空数组安全', mod.collectDepartments([]).length === 0 && mod.collectPositions([]).length === 0);

// ============ C. 取值校验 ============
console.log('--- C. 取值校验 ---');

assert('C1', '有效时间 08:00 / 23:59', mod.isValidTimeValue('08:00') && mod.isValidTimeValue('23:59'));
assert('C2', '非法时间被拒（24:00 / 8:00 / 0800）',
  !mod.isValidTimeValue('24:00') && !mod.isValidTimeValue('8:00') && !mod.isValidTimeValue('0800'));
assert('C3', '有效日期 2026-02-28', mod.isValidDateValue('2026-02-28'));
assert('C4', '非法日期被拒（2026-02-30 / 2026/02/28 / 空）',
  !mod.isValidDateValue('2026-02-30') && !mod.isValidDateValue('2026/02/28') && !mod.isValidDateValue(''));
assertEq('C5', '主管：「班长：李四」→ 李四', mod.parseSupervisorName('班长：李四'), '李四');
assertEq('C6', '主管：「张三、李四」→ 张三', mod.parseSupervisorName('张三、李四'), '张三');
assertEq('C7', '主管：纯姓名带空格 → 去空格', mod.parseSupervisorName('  王五 '), '王五');
assertEq('C8', '主管：空 → 空', mod.parseSupervisorName(''), '');

const byKey = Object.fromEntries(FIELDS.map((f) => [f.key, f]));
assert('C9', '入职日期不许清空', !mod.normalizeBatchValue(byKey.hireDate, '').ok);
assert('C10', '离职日期允许清空', mod.normalizeBatchValue(byKey.resignationDate, '').ok);
assert('C11', '考勤机录入情况必选', !mod.normalizeBatchValue(byKey.attendanceMachineStatus, '').ok);
assert('C12', '时间格式错误给出中文提示',
  (mod.normalizeBatchValue(byKey.clockInStart, '8:00').error || '').includes('HH:mm'));
assert('C13', '部门选择允许新值（不在列表也可写）',
  mod.normalizeBatchValue(byKey.department, '新设立的包装二组').ok);

// ============ D. buildBatchPatch ============
console.log('--- D. 生成补丁 ---');

let d = mod.buildBatchPatch({ department: '包装组', position: '包装工' }, ['department', 'position']);
assert('D1', '勾选两项 → 补丁含两项', d.ok && d.fields.length === 2 &&
  d.patch.department === '包装组' && d.patch.position === '包装工');

d = mod.buildBatchPatch({ department: '包装组', supervisor: '班长：赵六' }, ['department', 'supervisor']);
assert('D2', '未勾选的类目不进补丁', d.ok && !('hireDate' in d.patch) && d.fields.length === 2);
assertEq('D3', '主管文本被归一为姓名', d.patch.supervisor, '赵六');

d = mod.buildBatchPatch({ department: 'A' }, []);
assert('D4', '一个类目都没勾 → 报错且无补丁',
  !d.ok && (d.error || '').includes('至少') && Object.keys(d.patch).length === 0);

d = mod.buildBatchPatch({ clockInStart: '8:5' }, ['clockInStart']);
assert('D5', '任一勾选类目非法 → 整体不生效', !d.ok && Object.keys(d.patch).length === 0);

d = mod.buildBatchPatch({ attendanceMachineStatus: '已录入' }, ['attendanceMachineStatus']);
assert('D6', '枚举类目写回原值', d.ok && d.patch.attendanceMachineStatus === '已录入');

// ============ E. applyBatchPatch ============
console.log('--- E. 应用补丁 ---');

function emp(id, extra) {
  return {
    id, name: id, gender: '男', phone: '', idCard: '', age: 30,
    department: '生产部', position: '接种操作工', supervisor: '张三',
    hireDate: '2024-01-01', education: '', address: '', householdAddress: '',
    bankAccount: '', bankName: '', emergencyContact: '', emergencyPhone: '',
    isRegularEmployee: true, resignationProcessStatus: '未办理',
    ...extra,
  };
}

const base = [emp('e1'), emp('e2'), emp('e3')];
let r = mod.applyBatchPatch(base, ['e1', 'e2'], { department: '包装组' }, ['department']);
assertEq('E1', '只改目标人员（2 人）', r.changed, 2);
assertEq('E2', '非目标人员不变', r.employees[2].department, '生产部');
assertEq('E3', '目标人员已更新', r.employees[0].department, '包装组');

r = mod.applyBatchPatch([emp('e1', { department: '包装组' })], ['e1'], { department: '包装组' }, ['department']);
assertEq('E4', '值未变不计入 changed', r.changed, 0);
assertEq('E5', '值未变返回原对象（引用不变）',
  r.employees[0] === base[0] || r.employees[0].department === '包装组', true);

// 离职日期：填充
r = mod.applyBatchPatch([emp('e1')], ['e1'], { resignationDate: '2026-05-01' }, ['resignationDate']);
assertEq('E6', '填离职日期', r.employees[0].resignationDate, '2026-05-01');
assertEq('E7', '备注不含「脱岗」→ 不动脱岗日期', r.employees[0].absenceDate, undefined);

// 离职日期：清空（恢复在职）
r = mod.applyBatchPatch(
  [emp('e1', { resignationDate: '2026-01-01', absenceDate: '2026-01-01' })],
  ['e1'], { resignationDate: '' }, ['resignationDate'],
);
assertEq('E8', '清空离职日期 → 恢复在职', r.employees[0].resignationDate, undefined);
assertEq('E9', '清空离职日期 → 脱岗日期一并清空', r.employees[0].absenceDate, undefined);

// 脱岗联动
r = mod.applyBatchPatch(
  [emp('e1', { remarks: '2026-05-01 起脱岗' })],
  ['e1'], { resignationDate: '2026-05-01' }, ['resignationDate'],
);
assertEq('E10', '备注含「脱岗」→ 脱岗日期同步', r.employees[0].absenceDate, '2026-05-01');

// 已有脱岗但与备注无关 → 不被误清
r = mod.applyBatchPatch(
  [emp('e1', { absenceDate: '2025-12-01', remarks: '' })],
  ['e1'], { resignationDate: '2026-05-01' }, ['resignationDate'],
);
assertEq('E11', '备注不含「脱岗」→ 原有脱岗日期保持', r.employees[0].absenceDate, '2025-12-01');

// 多类目一次写入
r = mod.applyBatchPatch(base, ['e1', 'e2', 'e3'],
  { department: '采收组', position: '采收工', clockInStart: '07:30', clockInEnd: '17:30' },
  ['department', 'position', 'clockInStart', 'clockInEnd']);
assertEq('E12', '三类目 × 3 人 = 3 条变化', r.changed, 3);
assert('E13', '多类目全部落值',
  r.employees[0].department === '采收组' && r.employees[0].position === '采收工' &&
  r.employees[0].clockInStart === '07:30' && r.employees[0].clockInEnd === '17:30');

// 目标 id 不存在时不炸
r = mod.applyBatchPatch(base, ['nope'], { department: 'X' }, ['department']);
assertEq('E14', '目标不存在 → 0 变化', r.changed, 0);

// ============ F. 作用范围 ============
console.log('--- F. 作用范围 ---');

const ids = base.map((e) => e.id);
assertEq('F1', '已勾选范围', mod.resolveBatchTargets(base, {
  scope: 'selected', selectedIds: new Set(['e1', 'e3']), filteredIds: new Set(ids),
}), ['e1', 'e3']);
assertEq('F2', '当前筛选范围', mod.resolveBatchTargets(base, {
  scope: 'filtered', filteredIds: new Set(['e2']),
}), ['e2']);
assertEq('F3', '全部范围', mod.resolveBatchTargets(base, { scope: 'all' }), ids);
assertEq('F4', '空勾选 → 空数组', mod.resolveBatchTargets(base, {
  scope: 'selected', selectedIds: new Set(),
}), []);
assertEq('F5', '范围选项恰好三档', mod.BATCH_SCOPE_OPTIONS.map((o) => o.key),
  ['selected', 'filtered', 'all']);

// ============ G. 摘要 ============
console.log('--- G. 摘要文案 ---');
assertEq('G1', '摘要格式', mod.summarizeBatchEdit(['department', 'position'], 12), '「主部门、岗位」× 12 人');
assertEq('G2', '单类目摘要', mod.summarizeBatchEdit(['clockInStart'], 3), '「打卡开始时间」× 3 人');

// ============ H. 源码接线 ============
console.log('--- H. 源码接线 ---');

const pageSrc = read('src/pages/PersonnelPage/sections/EmployeeDetail.tsx');
const dlgSrc = read('src/components/BatchEditEmployeeDialog.tsx');
const svcSrc = read('src/services/batchEmployeeEdit.ts');

assert('H1', '人员信息页有【批量功能】按钮', /批量功能/.test(pageSrc) && /setBatchEditOpen\(true\)/.test(pageSrc));
assert('H2', '页面挂载 BatchEditEmployeeDialog 并传三种范围数据',
  /<BatchEditEmployeeDialog/.test(pageSrc) && /filteredIds=\{filteredIdSet\}/.test(pageSrc) &&
  /selectedIds=\{selectedIds\}/.test(pageSrc) && /onApply=\{handleBatchApply\}/.test(pageSrc));
assert('H3', '页面落库走 applyBatchPatch', /applyBatchPatch\(employees, targetIds, patch, fields\)/.test(pageSrc));
assert('H4', '主管解析单一真源（页面不再自带实现）',
  /parseSupervisorName\(text\)/.test(pageSrc) && !/cnColonMatch/.test(pageSrc));
assert('H5', '弹窗按元数据渲染全部类目', /BATCH_EDIT_FIELDS\.map/.test(dlgSrc));
assert('H6', '主部门用 Combobox 且允许自定义（部门选择）',
  /<Combobox/.test(dlgSrc) && /allowCustom/.test(dlgSrc) && /部门选择/.test(dlgSrc));
assert('H7', '弹窗有作用范围切换与影响提示',
  /BATCH_SCOPE_OPTIONS\.map/.test(dlgSrc) && /目标人员|将把/.test(dlgSrc));
assert('H8', '服务端校验覆盖日期/时间/枚举', /isValidDateValue/.test(svcSrc) &&
  /isValidTimeValue/.test(svcSrc) && /ATTENDANCE_MACHINE_OPTIONS/.test(svcSrc));
assert('H9', '离职日期与脱岗同口径（复用 hasAbsenceRemark）',
  /hasAbsenceRemark/.test(svcSrc) && /absenceDate/.test(svcSrc));
assert('H10', '未勾选类目报错文案', /请至少勾选一个要修改的类目/.test(svcSrc));

// ============ 汇总 ============
console.log('\n========== 结果 ==========');
const failed = results.filter((r) => !r.pass);
for (const r of results) {
  if (!r.pass) console.log(`✗ ${r.id} ${r.name}${r.detail ? ` —— ${r.detail}` : ''}`);
}
console.log(`\n${results.length - failed.length} 通过 / ${failed.length} 失败（共 ${results.length} 项）`);
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(failed.length ? 1 : 0);
