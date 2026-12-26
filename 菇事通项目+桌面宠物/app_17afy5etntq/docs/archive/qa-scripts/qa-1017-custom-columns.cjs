/**
 * QA：自定义表头（isCustom 列）在编辑弹窗可填写、能落库、表格能显示（2026-10-17）
 *
 * 背景 bug：表头设置里「新增表头」后，员工编辑弹窗没有对应输入区，该列永远空白。
 *
 * 校验方式：
 *   1) esbuild 打包**真实实现**（hrmService），验证 customValues 能随员工记录增改查；
 *   2) Grep 源码核验落盘（编辑弹窗输入区、页面取值、类型定义、两端一致性）。
 *
 * 运行：node docs/qa-1017-custom-columns.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017cc-'));
const results = [];

function ok(id, name) {
  results.push({ id, name, pass: true });
}
function fail(id, name, detail) {
  results.push({ id, name, pass: false, detail });
}
function assert(id, name, cond, detail) {
  if (cond) ok(id, name);
  else fail(id, name, detail);
}
function assertEq(id, name, actual, expected) {
  assert(
    id,
    name,
    JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`
  );
}

const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(
  entryFile,
  `
export {
  loadEmployees,
  saveEmployees,
  addEmployee,
  updateEmployee,
} from '@/data/hrmService';
export { loadHrmColumns, saveHrmColumns, getDefaultHrmColumns, HRM_EMPLOYEE_COLUMNS_KEY } from '@/data/hrmColumns';
`,
  'utf8'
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

const baseEmployee = {
  name: '张三',
  gender: '男',
  phone: '13800000000',
  idCard: '110101199001010011',
  age: 35,
  department: '生产部',
  position: '操作工',
  supervisor: '',
  hireDate: '2026-01-01',
  education: '高中',
  address: '',
  householdAddress: '',
  bankAccount: '',
  bankName: '',
  emergencyContact: '',
  emergencyPhone: '',
  isRegularEmployee: false,
  regularizationDate: '',
  resignationProcessStatus: '未办理',
  attendanceMachineStatus: '未录入',
  clockInStart: '08:00',
  clockInEnd: '16:00',
  remarks: '',
};

// ============ A. 数据层：customValues 能随员工记录存取 ============
memStore.clear();

const created = mod.addEmployee({ ...baseEmployee, customValues: { custom_a: '焊工证' } });
assertEq(
  'A1',
  '新增员工时 customValues 一并落库',
  mod.loadEmployees()[0].customValues,
  { custom_a: '焊工证' }
);

mod.updateEmployee(created.id, { customValues: { custom_a: '焊工证', custom_b: '2027-05' } });
assertEq(
  'A2',
  '编辑保存后 customValues 更新（多列）',
  mod.loadEmployees()[0].customValues,
  { custom_a: '焊工证', custom_b: '2027-05' }
);

mod.updateEmployee(created.id, { name: '张三丰' });
assertEq(
  'A3',
  '只改普通字段（未传 customValues）时，已填自定义值不被冲掉',
  mod.loadEmployees()[0].customValues,
  { custom_a: '焊工证', custom_b: '2027-05' }
);

mod.updateEmployee(created.id, { customValues: { custom_a: '焊工证' } });
assertEq(
  'A4',
  '显式清空某列（只传剩下的一列）时以传入为准',
  mod.loadEmployees()[0].customValues,
  { custom_a: '焊工证' }
);

memStore.clear();
mod.saveEmployees([
  { ...baseEmployee, id: 'e1', name: '甲', customValues: { custom_a: 'A' } },
  { ...baseEmployee, id: 'e2', name: '乙' },
]);
const loaded = mod.loadEmployees();
assertEq('A5', '旧数据（无 customValues 字段）读取不报错', loaded[1].customValues, undefined);
assertEq('A6', '有自定义值的记录原样读回（JSON 往返）', loaded[0].customValues, { custom_a: 'A' });

// 列配置：isCustom 必须持久化，否则刷新后编辑弹窗就找不到要渲染的输入区
const withCustom = [
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'custom_a', label: '技能证书', required: false, visible: true, isCustom: true },
];
mod.saveHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, withCustom);
const reloaded = mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, withCustom);
assert(
  'A7',
  '自定义列 isCustom 持久化后仍可识别（刷新不丢）',
  reloaded.some((c) => c.key === 'custom_a' && c.isCustom === true),
  `实际 ${JSON.stringify(reloaded)}`
);
assert(
  'A8',
  '自定义列改名后仍保留 isCustom（key 不变）',
  (() => {
    const renamed = withCustom.map((c) =>
      c.key === 'custom_a' ? { ...c, label: '证书名称' } : c
    );
    mod.saveHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, renamed);
    const r = mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, renamed);
    return r.some((c) => c.key === 'custom_a' && c.label === '证书名称' && c.isCustom === true);
  })(),
  '改名后 isCustom 丢失'
);

// ============ B. 源码落盘核验 ============
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const empDialog = read('src/components/hrm/EmployeeEditDialog.tsx');
const talentDialog = read('src/components/hrm/TalentEditDialog.tsx');
const empPage = read('src/pages/HRMPage/EmployeeManagement.tsx');
const talentPage = read('src/pages/HRMPage/TalentPool.tsx');
const personnelType = read('src/data/personnel.ts');
const talentType = read('src/data/hrm.ts');

assert(
  'B1',
  'IEmployee 增加 customValues 字段',
  /customValues\?: Record<string, string>/.test(personnelType),
  '类型缺失'
);
assert(
  'B2',
  'ITalent 增加 customValues 字段',
  /customValues\?: Record<string, string>/.test(talentType),
  '类型缺失'
);
assert(
  'B3',
  '员工编辑弹窗接收列配置并渲染自定义列输入框',
  // 2026-10-17 晚：传参由 customColumns 改为 columnConfigs（同时承载必填配置），
  // 自定义列来源变成其中的 isCustom 列；渲染与写入逻辑不变。
  /columnConfigs\?: ColumnConfig\[\]/.test(empDialog) &&
    /effectiveCustomColumns\.map\(\(col\)/.test(empDialog) &&
    /updateCustomValue\(col\.key, e\.target\.value\)/.test(empDialog),
  '没有填写区'
);
assert(
  'B4',
  '员工编辑弹窗打开时带入已有 customValues（编辑不丢值）',
  /customValues: \{ \.\.\.\(employee\.customValues \|\| \{\}\) \}/.test(empDialog),
  '未回填'
);
assert(
  'B5',
  '员工管理页把列配置（含自定义列）传给弹窗',
  /columnConfigs=\{columnConfigs\}/.test(empPage) &&
    /columnConfigs\.filter\(\(c\) => c\.isCustom\)/.test(empPage),
  '未传 prop'
);
assert(
  'B6',
  '员工表格默认分支读取 customValues（自定义列不再永远空白）',
  /customValues \|\| \{\}\)\[key\]/.test(empPage),
  '未取值'
);
assert(
  'B7',
  '意向人才库编辑弹窗同样有自定义填写区',
  /columnConfigs\?: ColumnConfig\[\]/.test(talentDialog) &&
    /effectiveCustomColumns\.map\(\(col\)/.test(talentDialog) &&
    /talent\.customValues \|\| \{\}/.test(talentDialog),
  '人才侧未修'
);
assert(
  'B8',
  '意向人才库页面传参并读取 customValues（两处渲染函数）',
  /columnConfigs=\{columnConfigs\}/.test(talentPage) &&
    (talentPage.match(/talent\.customValues \|\| \{\}\)\[key\]/g) || []).length >= 2,
  '人才侧渲染未覆盖'
);
assert(
  'B9',
  '旧写法 (talent as any)[key] 已清除（避免自定义列读到错误属性）',
  !/\(talent as any\)\[key\]/.test(talentPage),
  '仍存在旧取值'
);

// ============ 汇总 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log('');
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id}  ${r.name}${r.pass ? '' : ` —— ${r.detail}`}`);
}
console.log('');
console.log(`通过 ${passed}/${results.length}`);
if (failed.length > 0) {
  console.log('失败项：' + failed.map((f) => f.id).join(', '));
  process.exitCode = 1;
}
