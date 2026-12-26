/**
 * QA：HRM 表头设置持久化 + 绩效考核表单录入（2026-10-17）
 *
 * 校验方式（与项目既有 QA 规范一致）：
 *   1) 用 esbuild JS API 打包**真实实现**（hrmColumns / perfDeduction），
 *      在 node 里跑真实读写与累积逻辑；
 *   2) Grep 源码核验落盘（页面接入点、备份登记、UI 分支存在）。
 *
 * 运行：node docs/qa-1017-hrm-cols-perf-form.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017b-'));
const results = [];

function ok(id, name, extra) {
  results.push({ id, name, pass: true, extra });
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

// ============ 0. 环境准备 ============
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
  HRM_EMPLOYEE_COLUMNS_KEY,
  HRM_TALENT_COLUMNS_KEY,
  getDefaultHrmColumns,
  loadHrmColumns,
  saveHrmColumns,
  resetHrmColumns,
} from '@/data/hrmColumns';
export {
  isValidIsoDate,
  dateToMonthKey,
  matchNameSuggestions,
  buildManualDeductionLines,
  summarizeManualDeductions,
  applyParsedDeductions,
  parseDeductionText,
  parseDeductionLine,
  loadPerfDeductions,
  savePerfDeductions,
  getPerfDeduction,
} from '@/services/perfDeduction';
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

// ============================================================
// A. HRM 表头设置持久化
// ============================================================
const EMP_DEFAULTS = [
  { key: 'index', label: '序号', required: false, visible: true, disabled: true },
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'gender', label: '性别', required: false, visible: true },
  { key: 'phone', label: '联系电话', required: true, visible: true },
];
const TALENT_DEFAULTS = [
  { key: 'index', label: '序号', required: false, visible: true, disabled: true },
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'idCard', label: '身份证号码', required: true, visible: true },
];

// A1：无存储 → 默认
memStore.clear();
assertEq('A1', '无存储时返回默认配置（4 列）', mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS).length, 4);

// A2：保存顺序 → 重新加载保持顺序
const reordered = [
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'gender', label: '性别', required: false, visible: true },
  { key: 'index', label: '序号', required: false, visible: true, disabled: true },
  { key: 'phone', label: '联系电话', required: true, visible: true },
];
mod.saveHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, reordered);
assertEq(
  'A2',
  '拖动后的顺序持久化',
  mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS).map((c) => c.key),
  ['name', 'gender', 'index', 'phone']
);

// A3：改名持久化
const renamed = reordered.map((c) => (c.key === 'phone' ? { ...c, label: '手机号' } : c));
mod.saveHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, renamed);
assertEq(
  'A3',
  '列名修改持久化',
  mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS).find((c) => c.key === 'phone').label,
  '手机号'
);

// A4：显隐持久化（required 列允许隐藏，dialog 只锁 disabled）
const hidden = renamed.map((c) => (c.key === 'gender' ? { ...c, visible: false } : c));
mod.saveHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, hidden);
assertEq(
  'A4',
  '隐藏列持久化',
  mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS).find((c) => c.key === 'gender').visible,
  false
);

// A5：disabled 列（序号）强制可见
const hideIndex = hidden.map((c) => (c.key === 'index' ? { ...c, visible: false } : c));
mod.saveHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, hideIndex);
assertEq(
  'A5',
  '序号列（disabled）强制可见',
  mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS).find((c) => c.key === 'index').visible,
  true
);
const rawSaved = JSON.parse(memStore.get(mod.HRM_EMPLOYEE_COLUMNS_KEY));
assertEq('A5b', '落库时 disabled 列已归一为 visible=true', rawSaved.find((c) => c.key === 'index').visible, true);

// A6：坏数据回退默认
memStore.set(mod.HRM_EMPLOYEE_COLUMNS_KEY, '{ not json');
assertEq(
  'A6',
  '坏数据回退默认',
  mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS).map((c) => c.key),
  ['index', 'name', 'gender', 'phone']
);
memStore.set(mod.HRM_EMPLOYEE_COLUMNS_KEY, '{"a":1}');
assertEq(
  'A6b',
  '非数组回退默认',
  mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS).map((c) => c.key),
  ['index', 'name', 'gender', 'phone']
);

// A7：未知 key 丢弃 / 自定义列保留
memStore.set(
  mod.HRM_EMPLOYEE_COLUMNS_KEY,
  JSON.stringify([
    { key: 'name', label: '姓名', visible: true },
    { key: 'ghostColumn', label: '幽灵列', visible: true },
    { key: 'custom_1', label: '自定义列', visible: true, isCustom: true },
  ])
);
const loaded7 = mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS);
assert(
  'A7',
  '未知列丢弃',
  !loaded7.some((c) => c.key === 'ghostColumn'),
  `实际：${loaded7.map((c) => c.key).join(',')}`
);
assert('A7b', '自定义列保留', loaded7.some((c) => c.key === 'custom_1' && c.isCustom), '自定义列丢失');
assertEq('A7c', '自定义列排在最前（保留用户顺序）', loaded7[0].key, 'name');

// A8：新增默认列追加到末尾
const loaded8 = mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS);
assertEq(
  'A8',
  '缺失的默认列补到末尾',
  loaded8.map((c) => c.key),
  ['name', 'custom_1', 'index', 'gender', 'phone']
);

// A9：两个页面互不干扰
memStore.clear();
mod.saveHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, [EMP_DEFAULTS[1]]);
assertEq(
  'A9',
  '员工配置不影响人才库配置',
  mod.loadHrmColumns(mod.HRM_TALENT_COLUMNS_KEY, TALENT_DEFAULTS).map((c) => c.key),
  ['index', 'name', 'idCard']
);
assert('A9b', '两个 key 不同', mod.HRM_EMPLOYEE_COLUMNS_KEY !== mod.HRM_TALENT_COLUMNS_KEY, 'key 相同');

// A10：reset 清空存储
mod.resetHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS);
assert(
  'A10',
  '重置清空存储并回默认',
  memStore.get(mod.HRM_EMPLOYEE_COLUMNS_KEY) == null &&
    mod.loadHrmColumns(mod.HRM_EMPLOYEE_COLUMNS_KEY, EMP_DEFAULTS).every((c) => c.visible),
  '重置后仍有存储或未恢复默认'
);

// ============================================================
// B. 绩效考核表单录入
// ============================================================
assert('B1', '合法日期', mod.isValidIsoDate('2026-10-14'), '误判为非法');
assert('B1b', '2 月 30 日非法', !mod.isValidIsoDate('2026-02-30'), '误判为合法');
assert('B1c', '月份 13 非法', !mod.isValidIsoDate('2026-13-01'), '误判为合法');
assert('B1d', '格式不合法', !mod.isValidIsoDate('2026/10/14'), '误判为合法');
assert('B1e', '闰年 2 月 29 合法', mod.isValidIsoDate('2024-02-29'), '误判为非法');

assertEq('B2', '日期→月键', mod.dateToMonthKey('2026-01-05'), '2026-1');
assertEq('B2b', '日期→月键（10 月）', mod.dateToMonthKey('2026-10-31'), '2026-10');
assertEq('B2c', '非法日期→空月键', mod.dateToMonthKey('x'), '');

// B3：2 日期 × 2 人 = 2 行 × 2 项
const lines3 = mod.buildManualDeductionLines(
  ['2026-10-15', '2026-10-14'],
  [
    { name: '张三', amount: 50 },
    { name: '李四', amount: 30 },
  ]
);
assertEq('B3', '多日期生成多行', lines3.length, 2);
assertEq('B3b', '每行包含全部人员', lines3[0].items.length, 2);
assertEq('B3c', '日期升序', lines3.map((l) => l.date), ['2026-10-14', '2026-10-15']);
assertEq('B3d', '月键正确', lines3.map((l) => l.monthKey), ['2026-10', '2026-10']);

// B4：非法日期忽略
const lines4 = mod.buildManualDeductionLines(
  ['2026-10-14', '2026-02-30', '', 'abc', '2026-10-14'],
  [{ name: '张三', amount: 50 }]
);
assertEq('B4', '非法/重复日期被过滤', lines4.length, 1);

// B5：金额 ≤0 / 空姓名忽略
const lines5 = mod.buildManualDeductionLines(
  ['2026-10-14'],
  [
    { name: '张三', amount: 50 },
    { name: '李四', amount: 0 },
    { name: '  ', amount: 10 },
    { name: '王五', amount: -5 },
  ]
);
assertEq('B5', '非法金额/空姓名被过滤', lines5[0].items.length, 1);
assertEq('B5b', '保留合法人员', lines5[0].items[0].name, '张三');

// B6：同名重复求和
const lines6 = mod.buildManualDeductionLines(
  ['2026-10-14'],
  [
    { name: '张三', amount: 50 },
    { name: '张三 ', amount: 25 },
  ]
);
assertEq('B6', '同名重复行金额求和', lines6[0].items.length, 1);
assertEq('B6b', '求和结果', lines6[0].items[0].amount, 75);

// B7：空输入
assertEq('B7', '无日期→空', mod.buildManualDeductionLines([], [{ name: '张三', amount: 10 }]).length, 0);
assertEq('B7b', '无人员→空', mod.buildManualDeductionLines(['2026-10-14'], []).length, 0);

// B8：汇总
const sum8 = mod.summarizeManualDeductions(
  ['2026-10-14', '2026-10-15', '2026-10-16'],
  [
    { name: '张三', amount: 50 },
    { name: '李四', amount: 30 },
  ]
);
assertEq(
  'B8',
  '汇总 2 人 × 3 天',
  sum8,
  { personCount: 2, dayCount: 3, entryCount: 6, totalAmount: 240 }
);

// B9：端到端累积（表单 → 累积 → 落库）
memStore.clear();
const store0 = {};
const applied = mod.applyParsedDeductions(store0, lines3);
mod.savePerfDeductions(applied.store);
const reloaded = mod.loadPerfDeductions();
assertEq('B9', '端到端累积人次', applied.deltas.length, 2);
assertEq('B9b', '张三累积 = 2 天 × 50', mod.getPerfDeduction(reloaded, '2026-10', '张三'), 100);
assertEq('B9c', '李四累积 = 2 天 × 30', mod.getPerfDeduction(reloaded, '2026-10', '李四'), 60);
const zsEntries = reloaded['2026-10']['张三'].entries;
assertEq('B9d', '明细按日期各一条', zsEntries.map((e) => e.date), ['2026-10-14', '2026-10-15']);

// B10：再录一次是累积而非覆盖（保持原口径）
const applied2 = mod.applyParsedDeductions(reloaded, lines3);
assertEq('B10', '重复录入为累积', mod.getPerfDeduction(applied2.store, '2026-10', '张三'), 200);

// B11：姓名模糊搜索（双向包含 + 去重 + limit）
const NAMES = ['张三', '张三丰', '李四', '王张三', '赵六', '张三', ''];
assertEq('B11', '模糊搜索命中', mod.matchNameSuggestions(NAMES, '张三'), ['张三', '张三丰', '王张三']);
assertEq('B11b', '空关键字不返回建议', mod.matchNameSuggestions(NAMES, '  '), []);
assertEq('B11c', 'limit 生效', mod.matchNameSuggestions(NAMES, '张三', 2).length, 2);
assertEq('B11d', '无匹配返回空', mod.matchNameSuggestions(NAMES, '钱七'), []);

// B12：文字识别模板仍然可用（保留功能）
const txt = '2026/10/14；张三、李四；扣除绩效50元/人\n2026/10/15；赵六扣除绩效30元';
const tLines = mod.parseDeductionText(txt);
assertEq('B12', '模板解析行数', tLines.length, 2);
assert(
  'B12b',
  '模板解析无错误',
  tLines.every((l) => !l.error),
  tLines.map((l) => `${l.raw}：${l.error}`).join(' | ')
);
assertEq('B12c', '按人均金额解析', tLines[0].items.map((i) => `${i.name}:${i.amount}`), ['张三:50', '李四:50']);
assertEq('B12d', '单人金额解析', tLines[1].items.map((i) => `${i.name}:${i.amount}`), ['赵六:30']);

// ============================================================
// C. 落盘核验（源码接入点）
// ============================================================
function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}
function has(id, name, rel, re) {
  const src = read(rel);
  assert(id, name, re.test(src), `${rel} 未匹配 ${re}`);
}

has('C1', '员工管理接入持久化加载', 'src/pages/HRMPage/EmployeeManagement.tsx', /loadHrmColumns\(HRM_EMPLOYEE_COLUMNS_KEY/);
has('C1b', '员工管理接入持久化保存', 'src/pages/HRMPage/EmployeeManagement.tsx', /saveHrmColumns\(HRM_EMPLOYEE_COLUMNS_KEY/);
has('C1c', '员工管理 onSave 走 handleSaveColumns', 'src/pages/HRMPage/EmployeeManagement.tsx', /onSave=\{handleSaveColumns\}/);
assert(
  'C1d',
  '员工管理无旧的不持久化 onSave',
  !/onSave=\{setColumnConfigs\}/.test(read('src/pages/HRMPage/EmployeeManagement.tsx')),
  '仍有 onSave={setColumnConfigs}'
);

has('C2', '人才库接入持久化加载', 'src/pages/HRMPage/TalentPool.tsx', /loadHrmColumns\(HRM_TALENT_COLUMNS_KEY/);
has('C2b', '人才库接入持久化保存', 'src/pages/HRMPage/TalentPool.tsx', /saveHrmColumns\(HRM_TALENT_COLUMNS_KEY/);
assert(
  'C2c',
  '人才库无旧的不持久化 onSave',
  !/onSave=\{setColumnConfigs\}/.test(read('src/pages/HRMPage/TalentPool.tsx')),
  '仍有 onSave={setColumnConfigs}'
);

has('C3', 'userScopedStorage 登记员工表头 key', 'src/services/userScopedStorage.ts', /'hrm_employee_columns'/);
has('C3b', 'userScopedStorage 登记人才表头 key', 'src/services/userScopedStorage.ts', /'hrm_talent_columns'/);

const backupSrc = read('src/services/userDataBackup.ts');
assert('C4', '备份清单登记员工表头', /dataType: 'hrm_employee_columns'/.test(backupSrc), '未登记');
assert('C4b', '备份清单登记人才表头', /dataType: 'hrm_talent_columns'/.test(backupSrc), '未登记');
assert(
  'C4c',
  '两处显示名映射都齐全（各 2 次）',
  (backupSrc.match(/hrm_employee_columns: '/g) || []).length === 2 &&
    (backupSrc.match(/hrm_talent_columns: '/g) || []).length === 2,
  `employee ${(backupSrc.match(/hrm_employee_columns: '/g) || []).length} 次 / talent ${(backupSrc.match(/hrm_talent_columns: '/g) || []).length} 次`
);

const dialogSrc = read('src/pages/TotalWagePage/PerfDeductionDialog.tsx');
assert('C5', '绩效考核弹窗保留文字识别页签', /value="text"/.test(dialogSrc) && /文字识别/.test(dialogSrc), '未找到文字识别页签');
assert('C5b', '绩效考核弹窗新增表单录入页签', /value="form"/.test(dialogSrc) && /表单录入/.test(dialogSrc), '未找到表单录入页签');
assert('C5c', '表单接入日期多选', /addDate/.test(dialogSrc) && /dates\.map/.test(dialogSrc), '未找到日期多选');
assert('C5d', '表单接入模糊搜索加人', /matchNameSuggestions/.test(dialogSrc), '未找到模糊搜索');
assert('C5e', '表单接入金额/统一金额', /applyBulkAmount/.test(dialogSrc), '未找到统一金额');
assert(
  'C5f',
  '两种方式共用同一累积入口',
  /buildManualDeductionLines/.test(dialogSrc) && dialogSrc.indexOf('applyParsedDeductions') > 0,
  '未接入'
);
assert('C5g', '确认按钮文案随模式变化', /确认录入/.test(dialogSrc), '未找到确认录入');

const perfSrc = read('src/services/perfDeduction.ts');
assert('C6', 'perfDeduction 导出表单构造器', /export function buildManualDeductionLines/.test(perfSrc), '未导出');
assert('C6b', 'perfDeduction 导出模糊匹配', /export function matchNameSuggestions/.test(perfSrc), '未导出');
assert('C6c', 'perfDeduction 导出汇总', /export function summarizeManualDeductions/.test(perfSrc), '未导出');
assert('C6d', 'perfDeduction 导出日期校验', /export function isValidIsoDate/.test(perfSrc), '未导出');

const totalWageSrc = read('src/pages/TotalWagePage/TotalWagePage.tsx');
assert(
  'C7',
  '总工资核算页按钮提示已更新',
  /选日期 → 模糊搜索加人 → 填金额 → 确认/.test(totalWageSrc),
  '按钮 title 未更新'
);

// ============ 输出 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
for (const r of failed) {
  console.log(`  FAIL ${r.id} ${r.name} :: ${r.detail || ''}`);
}
console.log(`\n${passed}/${results.length} 通过`);
if (failed.length > 0) process.exitCode = 1;
