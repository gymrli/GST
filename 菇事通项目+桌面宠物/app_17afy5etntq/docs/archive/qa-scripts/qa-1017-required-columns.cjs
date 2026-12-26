/**
 * QA：HRM 表头设置「自行勾选必填项」（2026-10-17）
 *
 * 需求：表头设置里由用户自行勾选哪些列必填；勾选后新增/编辑该资料时必须填写才能保存。
 *
 * 校验方式：
 *   1) esbuild 打包**真实实现**（hrmColumns / requiredFields），跑持久化与校验断言；
 *   2) Grep 源码核验落盘（弹窗勾选入口、动态星号、动态校验、页面接线）。
 *
 * 运行：node docs/qa-1017-required-columns.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017req-'));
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
export { loadHrmColumns, saveHrmColumns, getDefaultHrmColumns, HRM_EMPLOYEE_COLUMNS_KEY } from '@/data/hrmColumns';
export {
  getRequiredColumns,
  findMissingRequiredColumn,
  getColumnValue,
  isValueFilled,
} from '@/components/hrm/requiredFields';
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
const KEY = mod.HRM_EMPLOYEE_COLUMNS_KEY;

/** 员工页默认列（与 EmployeeManagement.DEFAULT_COLUMNS 同口径） */
const DEFAULT_COLUMNS = [
  { key: 'index', label: '序号', required: false, visible: true, disabled: true },
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'gender', label: '性别', required: false, visible: true },
  { key: 'department', label: '部门', required: true, visible: true },
  { key: 'position', label: '职位/岗位', required: true, visible: true },
  { key: 'phone', label: '联系电话', required: true, visible: true },
  { key: 'idCard', label: '身份证号码', required: true, visible: true },
  { key: 'hireDate', label: '入职日期', required: true, visible: true },
  { key: 'bankAccount', label: '银行账号', required: false, visible: true },
  { key: 'remarks', label: '备注', required: false, visible: true },
];

const clone = (arr) => arr.map((c) => ({ ...c }));
/** 无会话时 user 作用域 key 即原始 key（getUserScopedKey 的行为） */
const stored = () => JSON.parse(localStorage.getItem(KEY) || 'null');

// ============ A. 持久化：required 差分写入 + 读回 ============
memStore.clear();

mod.saveHrmColumns(KEY, clone(DEFAULT_COLUMNS), DEFAULT_COLUMNS);
assert(
  'A1',
  '一列都没改时，存储里不落 required（保留以后随默认升级的能力）',
  stored().every((c) => !('required' in c)),
  `实际写入 ${JSON.stringify(stored())}`
);

const cancelPhone = clone(DEFAULT_COLUMNS).map((c) =>
  c.key === 'phone' ? { ...c, required: false } : c
);
mod.saveHrmColumns(KEY, cancelPhone, DEFAULT_COLUMNS);
assert(
  'A2',
  '用户取消某列的必填 → 该列写入 required:false',
  stored().find((c) => c.key === 'phone')?.required === false,
  `实际 ${JSON.stringify(stored().find((c) => c.key === 'phone'))}`
);

const setBank = clone(DEFAULT_COLUMNS).map((c) =>
  c.key === 'bankAccount' ? { ...c, required: true } : c
);
mod.saveHrmColumns(KEY, setBank, DEFAULT_COLUMNS);
assert(
  'A3',
  '用户勾选某列为必填 → 该列写入 required:true',
  stored().find((c) => c.key === 'bankAccount')?.required === true,
  `实际 ${JSON.stringify(stored().find((c) => c.key === 'bankAccount'))}`
);

mod.saveHrmColumns(KEY, setBank, DEFAULT_COLUMNS);
assertEq(
  'A4',
  '读回：用户改过的列以存储为准，未改过的列取默认',
  mod.loadHrmColumns(KEY, DEFAULT_COLUMNS).map((c) => [c.key, c.required]),
  [
    ['index', false],
    ['name', true],
    ['gender', false],
    ['department', true],
    ['position', true],
    ['phone', true],
    ['idCard', true],
    ['hireDate', true],
    ['bankAccount', true],
    ['remarks', false],
  ]
);

// 默认升级：把 remarks 的默认必填改成 true，用户没动过 → 应自动跟随
const upgradedDefaults = clone(DEFAULT_COLUMNS).map((c) =>
  c.key === 'remarks' ? { ...c, required: true } : c
);
assertEq(
  'A5',
  '用户没改过的列跟随默认值升级（remarks 默认改必填后立刻生效）',
  mod.loadHrmColumns(KEY, upgradedDefaults).find((c) => c.key === 'remarks').required,
  true
);
mod.saveHrmColumns(KEY, setBank, DEFAULT_COLUMNS);

// 自定义列的必填也要能持久化
const withCustom = [
  ...clone(DEFAULT_COLUMNS),
  { key: 'custom_1', label: '技能证书', required: true, visible: true, isCustom: true },
];
mod.saveHrmColumns(KEY, withCustom, DEFAULT_COLUMNS);
const loadedCustom = mod.loadHrmColumns(KEY, DEFAULT_COLUMNS);
assert(
  'A6',
  '自定义列（isCustom）的必填同样持久化并能读回',
  loadedCustom.some((c) => c.key === 'custom_1' && c.required === true && c.isCustom === true),
  `实际 ${JSON.stringify(loadedCustom.filter((c) => c.isCustom))}`
);

mod.saveHrmColumns(KEY, clone(DEFAULT_COLUMNS));
assert(
  'A7',
  '不传 defaults（旧调用方）时仍全量写 required，行为不变',
  stored().every((c) => 'required' in c),
  '旧行为被破坏'
);

// ============ B. 校验纯函数 ============
const cols = [
  { key: 'index', label: '序号', required: true, visible: true, disabled: true },
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'phone', label: '联系电话', required: true, visible: true },
  { key: 'address', label: '通讯地址', required: true, visible: true },
  { key: 'bankAccount', label: '银行账号', required: true, visible: false }, // 已隐藏
  { key: 'education', label: '学历', required: false, visible: true },
  { key: 'custom_1', label: '技能证书', required: true, visible: true, isCustom: true },
];

assertEq(
  'B1',
  '必填候选剔除「序号」(disabled) 与已隐藏列',
  mod.getRequiredColumns(cols).map((c) => c.key),
  ['name', 'phone', 'address', 'custom_1']
);

assertEq(
  'B2',
  '内置字段缺失时返回第一个缺失列的中文名',
  mod.findMissingRequiredColumn(
    { name: '', phone: '13800000000', address: '', customValues: { custom_1: '焊工证' } },
    cols
  ),
  '姓名'
);

assertEq(
  'B3',
  '自定义列未填时同样被检出（值来自 customValues）',
  mod.findMissingRequiredColumn(
    { name: '张三', phone: '13800000000', address: '北京', customValues: {} },
    cols
  ),
  '技能证书'
);

assertEq(
  'B4',
  '全部填写（含自定义列）→ 通过',
  mod.findMissingRequiredColumn(
    { name: '张三', phone: '13800000000', address: '北京', customValues: { custom_1: '焊工证' } },
    cols
  ),
  null
);

assertEq(
  'B5',
  '纯空白视为未填',
  mod.findMissingRequiredColumn(
    { name: '   ', phone: '13800000000', address: '北京', customValues: { custom_1: 'x' } },
    cols
  ),
  '姓名'
);

assertEq(
  'B6',
  '布尔 false / 数字 0 视为有值（开关类字段不会卡住保存）',
  [mod.isValueFilled(false), mod.isValueFilled(0), mod.isValueFilled('0')],
  [true, true, true]
);

assertEq(
  'B7',
  'undefined / null / 空串视为未填',
  [mod.isValueFilled(undefined), mod.isValueFilled(null), mod.isValueFilled('')],
  [false, false, false]
);

assertEq(
  'B8',
  '取值：自定义列读 customValues，内置列读同名字段',
  [
    mod.getColumnValue({ name: '李四', customValues: { custom_1: 'A' } }, 'name', false),
    mod.getColumnValue({ name: '李四', customValues: { custom_1: 'A' } }, 'custom_1', true),
  ],
  ['李四', 'A']
);

assertEq(
  'B9',
  '没有任何必填列时不拦截（未开启勾选的页面保持旧行为）',
  mod.findMissingRequiredColumn({ name: '' }, []),
  null
);

// ============ C. 源码落盘核验 ============
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const cfgDialog = read('src/components/hrm/ColumnConfigDialog.tsx');
const empDialog = read('src/components/hrm/EmployeeEditDialog.tsx');
const talentDialog = read('src/components/hrm/TalentEditDialog.tsx');
const empPage = read('src/pages/HRMPage/EmployeeManagement.tsx');
const talentPage = read('src/pages/HRMPage/TalentPool.tsx');
// 员工页默认列已抽到 src/data/standardEmployeeColumns.ts（页面只是引用），默认口径以该文件为准
const stdCols = read('src/data/standardEmployeeColumns.ts');

assert(
  'C1',
  '表头设置弹窗新增「必填勾选」开关与切换逻辑',
  /allowToggleRequired\?: boolean/.test(cfgDialog) && /const toggleRequired = useCallback/.test(cfgDialog),
  '缺少勾选入口或切换函数'
);

assert(
  'C2',
  '勾选必填时自动把该列设为可见（不可见的列填不了）',
  /visible: required \? true : target\.visible/.test(cfgDialog),
  '未联动可见性'
);

assert(
  'C3',
  '隐藏一列时自动取消它的必填（避免永远填不进去）',
  /required: !visible && allowToggleRequired \? false : target\.required/.test(cfgDialog),
  '未做联动'
);

assert(
  'C4',
  '员工管理 / 意向人才库两页都开启了必填勾选',
  /allowToggleRequired/.test(empPage) && /allowToggleRequired/.test(talentPage),
  '页面未开放该能力'
);

assert(
  'C5',
  '员工编辑弹窗改为动态必填校验 + 动态星号',
  /findMissingRequiredColumn\(form, effectiveColumns\)/.test(empDialog) &&
    /<FieldLabel text="联系电话" required=\{isRequired\('phone'\)\} \/>/.test(empDialog),
  '未接入动态校验或星号'
);

assert(
  'C6',
  '员工编辑弹窗不再硬编码「电话/身份证/部门/职位/入职日期」必填',
  !/if \(!form\.phone\.trim\(\)\) \{/.test(empDialog) &&
    !/if \(!form\.idCard\.trim\(\)\) \{/.test(empDialog) &&
    !/if \(!form\.department\) \{/.test(empDialog) &&
    !/if \(!form\.hireDate\) \{/.test(empDialog),
  '仍存在硬编码校验'
);

assert(
  'C7',
  '人才编辑弹窗同样改为动态必填校验',
  /findMissingRequiredColumn\(form, effectiveColumns\)/.test(talentDialog) &&
    /columnConfigs\?: ColumnConfig\[\]/.test(talentDialog),
  '人才侧未接入'
);

assert(
  'C8',
  '人才库「只有填了入职日期才显示」的区块，在相关字段被勾必填时无条件展开',
  /const showHiredSections =/.test(talentDialog) &&
    /HIRED_ONLY_KEYS\.some\(\(k\) => isRequired\(k\)\)/.test(talentDialog) &&
    /\{showHiredSections && \(/.test(talentDialog),
  '未处理条件区块'
);

assert(
  'C9',
  '员工页默认必填口径调整为「部门/职位/入职日期」必填（与旧代码行为一致）',
  /STANDARD_EMPLOYEE_COLUMNS/.test(empPage) &&
    /\{ key: 'department', label: '部门', required: true, visible: true \}/.test(stdCols) &&
    /\{ key: 'position', label: '职位\/岗位', required: true, visible: true \}/.test(stdCols) &&
    /\{ key: 'hireDate', label: '入职日期', required: true, visible: true \}/.test(stdCols),
  '默认口径未对齐'
);

assert(
  'C10',
  '两页保存时把 DEFAULT_COLUMNS 传给持久化层（required 差分写入）',
  /saveHrmColumns\(HRM_EMPLOYEE_COLUMNS_KEY, cols, DEFAULT_COLUMNS\)/.test(empPage) &&
    /saveHrmColumns\(HRM_TALENT_COLUMNS_KEY, cols, DEFAULT_COLUMNS\)/.test(talentPage),
  '未传默认列'
);

assert(
  'C11',
  '两页把完整列配置传给编辑弹窗',
  /columnConfigs=\{columnConfigs\}/.test(empPage) && /columnConfigs=\{columnConfigs\}/.test(talentPage),
  '未传列配置'
);

assert(
  'C12',
  '姓名保留为硬底线必填（档案主键，勾不勾都要填）',
  /姓名是员工档案的识别主键/.test(empDialog) && /姓名是人才档案的识别主键/.test(talentDialog),
  '底线丢失'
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
