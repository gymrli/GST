/**
 * QA：HRM 导出表头选择 + 人员信息表头设置（2026-10-17）
 *
 * 校验方式（与项目既有 QA 规范一致）：
 *   1) 用 esbuild JS API 打包**真实实现**（hrmExcelService / employeeColumns），
 *      在 node 里跑真实导出（写 xlsx 到临时目录再读回断言表头与单元格）；
 *   2) Grep 源码核验落盘（原硬编码表头已消失、三个页面都接了导出弹窗、
 *      无旧签名残留）。
 *
 * 运行：node docs/qa-1017-export-columns.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017-'));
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

// ============ 0. 环境准备：localStorage mock + 打包真实实现 ============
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
export { exportToExcel, getAllColumnHeaders, getColumnDefs } from '@/services/hrmExcelService';
export {
  EMPLOYEE_TABLE_COLUMNS,
  EMPLOYEE_EXCEL_COLUMN_KEYS,
  EMPLOYEE_COLUMN_CONFIG_KEY,
  loadEmployeeColumns,
  saveEmployeeColumns,
  getDefaultEmployeeColumns,
  getVisibleEmployeeColumns,
  buildEmployeeGridTemplate,
} from '@/data/employeeColumns';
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
const XLSX = require(path.join(root, 'node_modules', 'xlsx'));

// ============ A. 列定义完整性 ============
const empHeaders = mod.getAllColumnHeaders('employee');
const talentHeaders = mod.getAllColumnHeaders('talent');

assertEq('A1', '员工列定义 24 列', empHeaders.length, 24);
assertEq('A2', '意向人才列定义 29 列', talentHeaders.length, 29);

const empDefs = mod.getColumnDefs('employee');
const talentDefs = mod.getColumnDefs('talent');
assert(
  'A3',
  '员工列 key 唯一',
  new Set(empDefs.map((d) => d.key)).size === empDefs.length,
  '存在重复 key'
);
assert(
  'A4',
  '意向人才列 key 唯一',
  new Set(talentDefs.map((d) => d.key)).size === talentDefs.length,
  '存在重复 key'
);

// 前端表格默认列（EmployeeManagement / TalentPool 的 DEFAULT_COLUMNS）必须都能映射到字段
const EMPLOYEE_PAGE_KEYS = [
  'index', 'name', 'gender', 'department', 'position', 'phone', 'idCard', 'age',
  'hireDate', 'supervisor', 'bankAccount', 'bankName', 'isRegularEmployee',
  'regularizationDate', 'resignationDate', 'resignationProcessStatus',
  'attendanceMachineStatus', 'clockInStart', 'clockInEnd',
];
const TALENT_PAGE_KEYS = [
  'index', 'name', 'gender', 'phone', 'idCard', 'age', 'registerDate', 'handler',
  'hireDate', 'address', 'householdAddress', 'emergencyContact', 'emergencyPhone',
  'attendanceMachineStatus', 'clockInStart', 'clockInEnd', 'remarks',
];
const empKeySet = new Set(empDefs.map((d) => d.key));
const talentKeySet = new Set(talentDefs.map((d) => d.key));
assert(
  'A5',
  '员工页默认 19 列全部有对应字段',
  EMPLOYEE_PAGE_KEYS.every((k) => empKeySet.has(k)),
  `缺失：${EMPLOYEE_PAGE_KEYS.filter((k) => !empKeySet.has(k)).join(',')}`
);
assert(
  'A6',
  '人才库页默认 17 列全部有对应字段',
  TALENT_PAGE_KEYS.every((k) => talentKeySet.has(k)),
  `缺失：${TALENT_PAGE_KEYS.filter((k) => !talentKeySet.has(k)).join(',')}`
);

// ============ B. 真实导出行为 ============
const SAMPLE_EMPLOYEES = [
  {
    id: 'e1', name: '张三', gender: '男', phone: '13800138000', idCard: '110101199001011234',
    age: 35, department: '鹿茸菇生产部', position: '切根分选工', supervisor: '李四',
    hireDate: '2024-01-15', education: '高中', address: '北京朝阳', householdAddress: '北京海淀',
    bankAccount: '6222021234567890123', bankName: '工商银行', emergencyContact: '张父',
    emergencyPhone: '13900139000', isRegularEmployee: true, regularizationDate: '2024-04-15',
    resignationDate: '', resignationProcessStatus: '未办理',
    attendanceMachineStatus: '已录入', clockInStart: '08:00', clockInEnd: '16:00', remarks: '',
  },
  {
    id: 'e2', name: '王五', gender: '女', phone: '13700137000', idCard: '110101199202022345',
    age: 34, department: '总经办', position: '文员', supervisor: '赵六',
    hireDate: '2023-05-01', education: '本科', address: '上海', householdAddress: '上海',
    bankAccount: '6222021234567890124', bankName: '建设银行', emergencyContact: '王母',
    emergencyPhone: '13900139001', isRegularEmployee: false, regularizationDate: '',
    resignationDate: '2025-01-10', resignationProcessStatus: '已办理',
    attendanceMachineStatus: '未录入', clockInStart: '', clockInEnd: '', remarks: '已离职',
  },
];

function readBack(filePath) {
  const wb = XLSX.readFile(filePath);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
}

const originalCwd = process.cwd();
const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017out-'));
process.chdir(exportDir);

try {
  // B1 全量导出（不传 columns）
  const r1 = mod.exportToExcel(SAMPLE_EMPLOYEES, 'employee', { useMasked: false });
  const files1 = fs.readdirSync(exportDir).filter((f) => f.endsWith('.xlsx'));
  const sheet1 = readBack(path.join(exportDir, files1[0]));
  assertEq('B1a', '全量导出列数 = 24', r1.columnCount, 24);
  assertEq('B1b', '全量表头与列定义一致', sheet1[0], empHeaders);
  assertEq('B1c', '全量导出数据行 = 2', sheet1.length - 1, 2);
  assert(
    'B1d',
    '序号列按行号生成',
    Number(sheet1[1][0]) === 1 && Number(sheet1[2][0]) === 2,
    `实际 ${sheet1[1][0]} / ${sheet1[2][0]}`
  );
  assert(
    'B1e',
    'useMasked=false 时身份证原样导出',
    String(sheet1[1][4]) === '110101199001011234',
    `实际 ${sheet1[1][4]}`
  );
  assert(
    'B1f',
    '未传 columns 时 skippedKeys 为空',
    r1.skippedKeys.length === 0,
    `实际 ${JSON.stringify(r1.skippedKeys)}`
  );

  // B2 指定列导出（模拟「导出当前展示表头」）+ 改名生效
  fs.readdirSync(exportDir).forEach((f) => f.endsWith('.xlsx') && fs.unlinkSync(path.join(exportDir, f)));
  const pickCols = [
    { key: 'index', label: '序号' },
    { key: 'name', label: '员工姓名' }, // 用户改名
    { key: 'department' },
    { key: 'attendanceMachineStatus' },
  ];
  const r2 = mod.exportToExcel(SAMPLE_EMPLOYEES, 'employee', { columns: pickCols, useMasked: true });
  const files2 = fs.readdirSync(exportDir).filter((f) => f.endsWith('.xlsx'));
  const sheet2 = readBack(path.join(exportDir, files2[0]));
  assertEq('B2a', '指定列导出列数 = 4', r2.columnCount, 4);
  assertEq('B2b', '表头按传入顺序 + 改名生效', sheet2[0], ['序号', '员工姓名', '部门', '考勤机录入']);
  assertEq('B2c', '第一行按列取值正确', sheet2[1], [1, '张三', '鹿茸菇生产部', '已录入']);
  assert(
    'B2d',
    '指定列导出不再包含被隐藏列（身份证/地址等）',
    sheet2[0].indexOf('身份证号码') === -1 && sheet2[0].indexOf('通讯地址') === -1,
    '仍出现被隐藏列'
  );

  // B3 自定义列（无内置字段）→ 按 customValues 取值导出（2026-10-17 起不再跳过）
  fs.readdirSync(exportDir).forEach((f) => f.endsWith('.xlsx') && fs.unlinkSync(path.join(exportDir, f)));
  const SAMPLE_WITH_CUSTOM = SAMPLE_EMPLOYEES.map((e, i) => ({
    ...e,
    customValues: { custom_1729: i === 0 ? '备注A' : '' },
  }));
  const r3 = mod.exportToExcel(SAMPLE_WITH_CUSTOM, 'employee', {
    columns: [{ key: 'name' }, { key: 'custom_1729', label: '自定义备注' }],
  });
  const files3 = fs.readdirSync(exportDir).filter((f) => f.endsWith('.xlsx'));
  const sheet3 = readBack(path.join(exportDir, files3[0]));
  assertEq('B3a', '自定义列参与导出（列数 2）', r3.columnCount, 2);
  assertEq('B3b', '自定义列不再进 skippedKeys', r3.skippedKeys, []);
  assertEq('B3c', '表头用自定义列名', sheet3[0], ['姓名', '自定义备注']);
  assertEq('B3d', '自定义列取 customValues 的值', sheet3[1][1], '备注A');
  assertEq('B3e', '无值的自定义单元格为空', sheet3[2][1], '');

  // B4 空数据报错
  let b4 = false;
  try {
    mod.exportToExcel([], 'employee', {});
  } catch (e) {
    b4 = /暂无数据可导出/.test(String(e && e.message));
  }
  assert('B4', '空数据导出抛「暂无数据可导出」', b4, '未按预期抛错');

  // B5 列 key 全部非法（空 key）时报错（不再产出空表）
  let b5 = false;
  try {
    mod.exportToExcel(SAMPLE_EMPLOYEES, 'employee', { columns: [{ key: '' }] });
  } catch (e) {
    b5 = /没有可导出的表头/.test(String(e && e.message));
  }
  assert('B5', '无有效列时抛「没有可导出的表头」', b5, '未按预期抛错');

  // B6 旧签名（第三参数传 boolean）仍兼容
  fs.readdirSync(exportDir).forEach((f) => f.endsWith('.xlsx') && fs.unlinkSync(path.join(exportDir, f)));
  const r6 = mod.exportToExcel(SAMPLE_EMPLOYEES, 'employee', true);
  const files6 = fs.readdirSync(exportDir).filter((f) => f.endsWith('.xlsx'));
  const sheet6 = readBack(path.join(exportDir, files6[0]));
  assertEq('B6a', 'boolean 旧签名仍导出全量 24 列', r6.columnCount, 24);
  assert(
    'B6b',
    'boolean true = 脱敏',
    String(sheet6[1][4]).indexOf('*') > -1,
    `实际 ${sheet6[1][4]}`
  );
} finally {
  process.chdir(originalCwd);
}

// ============ C. 人员信息表头配置 ============
// 2026-10-20：员工表列定义已扩到 24 列（转正/离职办理等 3 列改为默认可见），锁定当前默认口径
const EXPECTED_GRID =
  '40px 100px 70px 100px 100px 130px 180px 50px 110px 100px 160px 120px 90px 110px 110px 110px 100px 80px 80px 70px 160px 160px 100px 130px 120px';

memStore.clear();
const defaults = mod.loadEmployeeColumns();
assertEq('C1a', '默认可见列 = 24 列（全量可见）', defaults.filter((c) => c.visible).length, 24);
assertEq('C1b', '默认 grid 模板与列定义一致（含序号列 40px）', mod.buildEmployeeGridTemplate(defaults), EXPECTED_GRID);
assertEq('C1c', '默认可见列顺序稳定', mod.getVisibleEmployeeColumns(defaults).map((c) => c.key), [
  'name', 'gender', 'department', 'position', 'phone', 'idCard', 'age', 'hireDate',
  'supervisor', 'bankAccount', 'bankName', 'isRegularEmployee', 'regularizationDate',
  'resignationDate', 'resignationProcessStatus', 'attendanceMachineStatus',
  'clockInStart', 'clockInEnd', 'education', 'address', 'householdAddress',
  'emergencyContact', 'emergencyPhone', 'remarks',
]);
assertEq('C1d', '当前默认无隐藏列（原 3 个新增列已转正为默认可见）', mod.EMPLOYEE_TABLE_COLUMNS.filter((c) => !c.visible).map((c) => c.key), []);

// C2 保存 → 读回（显隐 + 改名 + 顺序）
const edited = mod.getDefaultEmployeeColumns();
edited.find((c) => c.key === 'education').visible = false;
edited.find((c) => c.key === 'name').label = '员工姓名';
const nameIdx = edited.findIndex((c) => c.key === 'name');
const deptIdx = edited.findIndex((c) => c.key === 'department');
[edited[nameIdx], edited[deptIdx]] = [edited[deptIdx], edited[nameIdx]];
mod.saveEmployeeColumns(edited);
const reloaded = mod.loadEmployeeColumns();
assertEq('C2a', '改名持久化', reloaded.find((c) => c.key === 'name').label, '员工姓名');
assertEq('C2b', '隐藏持久化', reloaded.find((c) => c.key === 'education').visible, false);
assertEq('C2c', '顺序持久化（部门移到姓名前）', reloaded[0].key, 'department');
assertEq('C2d', '读回仍保留宽度（供 grid 使用）', reloaded[0].width, 100);

// C3 存储含未知 key → 丢弃
memStore.set(
  'personnel_employee_columns',
  JSON.stringify([{ key: 'name', label: '姓名', visible: true }, { key: 'ghost', label: '鬼列', visible: true }])
);
const c3 = mod.loadEmployeeColumns();
assert('C3', '未知 key 被丢弃', !c3.some((c) => c.key === 'ghost'), '仍存在 ghost 列');
assert('C3b', '缺失的已知列自动补全', c3.length === mod.EMPLOYEE_TABLE_COLUMNS.length, `实际 ${c3.length}`);

// C4 姓名强制可见（存储里写 false 也还原）
memStore.set('personnel_employee_columns', JSON.stringify([{ key: 'name', label: '姓名', visible: false }]));
const c4 = mod.loadEmployeeColumns();
assertEq('C4', '姓名列强制可见（冻结列不可隐藏）', c4.find((c) => c.key === 'name').visible, true);

// C5 坏数据回退默认
memStore.set('personnel_employee_columns', '{not-json');
assertEq('C5', '坏 JSON 回退默认 24 列', mod.loadEmployeeColumns().length, 24);

// ============ D. 源码落盘核验 ============
function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
}

const detailSrc = read('src/pages/PersonnelPage/sections/EmployeeDetail.tsx');
const detailCode = stripComments(detailSrc);

assert(
  'D1',
  '人员信息页不再硬编码 <TableHead>性别</TableHead> 等 20 个固定表头',
  !/<TableHead[^>]*>\s*性别\s*<\/TableHead>/.test(detailCode),
  '仍存在硬编码表头'
);
assert(
  'D2',
  '人员信息页不再硬编码 21 列 gridTemplateColumns',
  detailCode.indexOf("'40px 100px 70px 130px 180px") === -1,
  '仍存在硬编码 grid 模板'
);
assert(
  'D3',
  '人员信息页表头/行均由 visibleColumns 渲染',
  (detailCode.match(/visibleColumns\.map/g) || []).length >= 2,
  '未找到 visibleColumns.map'
);
assert(
  'D4',
  '人员信息页已接入表头设置弹窗（且禁用自定义列）',
  /<ColumnConfigDialog/.test(detailCode) && /allowAddCustom=\{false\}/.test(detailCode),
  '缺少 ColumnConfigDialog / allowAddCustom'
);
assert('D5', '人员信息页已接入导出表头选择弹窗', /<ExportColumnsDialog/.test(detailCode), '缺少 ExportColumnsDialog');
assert('D6', '人员信息页新增「表头设置」按钮', /表头设置/.test(detailCode) && /setColConfigOpen\(true\)/.test(detailCode), '缺少按钮');

const empMgmt = stripComments(read('src/pages/HRMPage/EmployeeManagement.tsx'));
const talent = stripComments(read('src/pages/HRMPage/TalentPool.tsx'));
const hrmSvc = stripComments(read('src/services/hrmExcelService.ts'));

assert('D7', '员工管理页已接入导出表头选择', /<ExportColumnsDialog/.test(empMgmt), '缺少弹窗');
assert('D8', '人才库页已接入导出表头选择', /<ExportColumnsDialog/.test(talent), '缺少弹窗');
assert(
  'D9',
  '两页都按 visibleColumns 传列（导出展示表头）',
  /columns:\s*\n?\s*mode === 'visible'/.test(empMgmt) && /mode === 'visible'/.test(talent),
  '未按 visibleColumns 构造导出列'
);
assert(
  'D10',
  '导出服务不再有固定顺序的 talentToRow/employeeToRow',
  !/function talentToRow/.test(hrmSvc) && !/function employeeToRow/.test(hrmSvc),
  '旧固定数组仍在'
);
assert(
  'D11',
  '导出服务暴露列定义（HrmColumnDef / getColumnDefs）',
  /HrmColumnDef/.test(hrmSvc) && /export function getColumnDefs/.test(hrmSvc),
  '缺少列定义导出'
);

// 全 src 扫旧签名 exportToExcel(x, 'x', true)
const oldSigHits = [];
(function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(name)) {
      const code = stripComments(fs.readFileSync(p, 'utf8'));
      if (/exportToExcel\([^)]*,\s*(true|false)\s*\)/.test(code)) oldSigHits.push(path.relative(root, p));
    }
  }
})(path.join(root, 'src'));
assert('D12', '全 src 无旧的 exportToExcel(..., true) 调用', oldSigHits.length === 0, oldSigHits.join(','));

// 新增 localStorage key 已登记（用户隔离 + 备份）
const scoped = read('src/services/userScopedStorage.ts');
const backup = read('src/services/userDataBackup.ts');
assert('D13', '新 key 已登记 USER_SCOPED_KEYS', /'personnel_employee_columns'/.test(scoped), '未登记');
assert(
  'D14',
  '新 key 已登记 BACKUP_ITEMS（isSettings 配置项）',
  /dataType: 'personnel_employee_columns'[\s\S]{0,140}isSettings: true/.test(backup),
  '未登记备份项'
);
assert(
  'D15',
  '新 key 已加入两处显示名映射',
  (backup.match(/personnel_employee_columns: '人员信息表头设置'/g) || []).length >= 2,
  '显示名缺失'
);

// ============ 汇总 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log('\n================ QA: HRM 导出表头 + 人员信息表头设置 ================');
for (const r of results) {
  console.log(`${r.pass ? '  ✅' : '  ❌'} ${r.id}  ${r.name}${r.detail ? ' → ' + r.detail : ''}`);
}
console.log(`\n结果：${passed}/${results.length} 通过`);
if (failed.length > 0) {
  console.log('失败项：' + failed.map((f) => f.id).join(', '));
  process.exitCode = 1;
}
