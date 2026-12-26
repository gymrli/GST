/**
 * QA：HRM 部门可自定义/新增（含导入自动新增）+ 独立模块「实验室」更名（2026-10-17）
 *
 * 校验方式（与项目既有 QA 规范一致）：
 *   1) esbuild JS API 打包**真实实现**（hrmService），在 node 里跑真实增删/合并逻辑；
 *   2) Grep 源码与后台权限页核验落盘（导航更名、后台菜单结构、备份登记）。
 *
 * 运行：node docs/qa-1017-dept-lab.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017c-'));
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
  EMPLOYEE_DEPARTMENTS,
  HRM_DEPARTMENTS_KEY,
  loadCustomDepartments,
  saveCustomDepartments,
  addDepartments,
  removeCustomDepartment,
  collectDepartmentsFromEmployees,
  getDepartmentList,
  saveEmployees,
  loadEmployees,
  loadHiddenDepts,
} from '@/data/hrmService';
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
// A. 部门：默认 / 自定义 / 自动登记
// ============================================================
memStore.clear();

// A1：默认候选 = 内置 7 个
assertEq('A1', '无自定义时等于内置默认 7 个', mod.getDepartmentList(), mod.EMPLOYEE_DEPARTMENTS);

// A2：新增自定义部门
assertEq('A2', '新增返回真正新增项', mod.addDepartments(['包装部']), ['包装部']);
assert('A2b', '新增后出现在候选中', mod.getDepartmentList().includes('包装部'), '未出现');
assertEq('A2c', '落库内容', mod.loadCustomDepartments(), ['包装部']);

// A3：幂等（重复新增不报错、不重复）
assertEq('A3', '重复新增返回空', mod.addDepartments(['包装部']), []);
assertEq('A3b', '内置部门不重复登记', mod.addDepartments(['生产部']), []);

// A4：名称归一（去空格、去重、忽略空）
assertEq('A4', '带空格的名字不重复登记', mod.addDepartments([' 包装 部 ']), []);
assertEq('A4b', '空名被忽略', mod.addDepartments(['', '   ']), []);

// A5：导入/新增员工写入时自动登记部门
mod.saveEmployees([
  { id: 'e1', name: '张三', department: '包装部' },
  { id: 'e2', name: '李四', department: ' 烘干车间 ' },
  { id: 'e3', name: '王五', department: '' },
]);
const custom5 = mod.loadCustomDepartments();
assert('A5', '导入表内新部门自动登记', custom5.includes('烘干车间'), `实际：${custom5.join(',')}`);
assertEq('A5b', '空部门不登记', custom5.includes(''), false);

// A6：候选顺序 = 内置 → 自定义 → 员工档案中出现的
const list6 = mod.getDepartmentList();
assertEq('A6', '内置部门排在最前', list6.slice(0, 7), mod.EMPLOYEE_DEPARTMENTS);
assertEq('A6b', '自定义追加在内置之后', list6.slice(7, 9), ['包装部', '烘干车间']);

// A7：collectDepartmentsFromEmployees 去重保序
assertEq(
  'A7',
  '从员工记录提取部门（去重保序）',
  mod.collectDepartmentsFromEmployees([
    { department: 'A' },
    { department: 'B' },
    { department: ' A ' },
    { department: '' },
  ]),
  ['A', 'B']
);

// A8：删除自定义部门（先把员工档案里对该部门的引用去掉）
mod.saveEmployees([{ id: 'x', name: '无关人员', department: '生产部' }]);
assert('A8', '删除自定义部门成功', mod.removeCustomDepartment('烘干车间'), '删除失败');
assert('A8b', '删除后不在候选（无员工归属时）', !mod.getDepartmentList().includes('烘干车间'), '仍存在');
// 2026-10-20：内置部门语义已从「不可删除」改为「加入隐藏列表」（常量不删，导入同名员工时自动恢复）
assert('A8c', '内置默认部门删除 = 加入隐藏列表（不删常量）',
  mod.removeCustomDepartment('生产部') === true && mod.loadHiddenDepts().includes('生产部'),
  '未按隐藏语义处理');

// A9：被员工使用的自定义部门删除后仍从员工档案派生（避免下拉丢项）
mod.saveEmployees([{ id: 'e1', name: '张三', department: '包装部' }]);
assertEq('A9', '删除在用自定义部门', mod.removeCustomDepartment('包装部'), true);
assert('A9b', '仍在候选中（由员工档案派生）', mod.getDepartmentList().includes('包装部'), '候选中丢失');

// A10：坏数据容错
memStore.set(mod.HRM_DEPARTMENTS_KEY, '{oops');
assertEq('A10', '坏数据返回空自定义', mod.loadCustomDepartments(), []);
memStore.set(mod.HRM_DEPARTMENTS_KEY, '{"a":1}');
assertEq('A10b', '非数组返回空自定义', mod.loadCustomDepartments(), []);
memStore.set(mod.HRM_DEPARTMENTS_KEY, JSON.stringify(['甲', '甲', '  ', 123, '乙']));
assertEq('A10c', '脏数组归一', mod.loadCustomDepartments(), ['甲', '123', '乙']);

// A11：saveCustomDepartments 去重
mod.saveCustomDepartments(['A', 'B', 'A', ' ']);
assertEq('A11', '保存时去重去空', mod.loadCustomDepartments(), ['A', 'B']);

// ============================================================
// B. 导航更名：独立模块「实验室」
// ============================================================
function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

const layoutSrc = read('src/components/Layout.tsx');
const labBlock = /groupId: 'lab',\s*\n\s*label: '([^']+)'/.exec(layoutSrc);
assert('B1', 'Layout 中 lab 组存在', !!labBlock, '未找到 lab 组');
assertEq('B1b', 'lab 组显示名为「实验室」', labBlock && labBlock[1], '实验室');
assert(
  'B1c',
  'lab 组仍包含项目实验室 + 表格函数',
  /label: '实验室'[\s\S]{0,400}key: 'project-lab'[\s\S]{0,200}key: 'excel-functions'/.test(layoutSrc),
  'lab 组项顺序/内容不符'
);
assert(
  'B2',
  '「实验室」组 = 项目实验室 + 表格函数（原「综合分析」组已不存在）',
  /label: '实验室',[\s\S]{0,240}project-lab[\s\S]{0,120}excel-functions/.test(layoutSrc) &&
    !/label: '综合分析'/.test(layoutSrc),
  '导航分组不符'
);

const helpSrc = read('src/components/HelpDialog.tsx');
assert('B3', '帮助弹窗分组名为「实验室」', /group: '实验室'/.test(helpSrc), '未更新');
assert(
  'B3b',
  '帮助弹窗无旧的「项目实验室」分组名',
  !/group: '项目实验室'/.test(helpSrc),
  '仍有旧分组名'
);

// 后台权限管理页（服务器上的 reg-codes.html 本地副本）
const regPath = 'E:/网页前端后端文件/nginx/html/reg-codes.html';
const regExists = fs.existsSync(regPath);
assert('B4', '后台权限页文件存在', regExists, regPath);
if (regExists) {
  const regSrc = fs.readFileSync(regPath, 'utf8');
  assertEq('B4b', 'web + desktop 两处 lab 组', (regSrc.match(/groupId: 'lab', name: '实验室'/g) || []).length, 2);
  assert(
    'B4c',
    '后台 lab 组含 project-lab + excel-functions',
    (regSrc.match(/key: 'project-lab'/g) || []).length === 2 &&
      (regSrc.match(/key: 'excel-functions'/g) || []).length === 2,
    `project-lab ${(regSrc.match(/key: 'project-lab'/g) || []).length} 次 / excel-functions ${(regSrc.match(/key: 'excel-functions'/g) || []).length} 次`
  );
  assert(
    'B4d',
    '后台综合分析组已不含表格函数',
    !/name: '综合分析', items: \[[\s\S]{0,200}excel-functions/.test(regSrc),
    '仍挂在综合分析下'
  );
}

// ============================================================
// C. 落盘核验（接入点 + 存储登记）
// ============================================================
const empPageSrc = read('src/pages/HRMPage/EmployeeManagement.tsx');
assert('C1', '员工管理页接入部门管理弹窗', /DepartmentManageDialog/.test(empPageSrc), '未接入');
assert('C1b', '导入完成后刷新部门候选', /refreshDepartments\(\)/.test(empPageSrc), '未刷新');
assert('C1c', '部门候选可刷新（非一次性初始化）', /setDepartments\(getDepartmentList\(\)\)/.test(empPageSrc), '仍是一次性 state');

const editSrc = read('src/components/hrm/EmployeeEditDialog.tsx');
assert('C2', '员工编辑弹窗支持新增部门', /handleAddDepartment/.test(editSrc) && /新增部门/.test(editSrc), '未接入');
assert('C2b', '员工编辑弹窗回显不在候选中的历史部门', /deptOptions/.test(editSrc), '缺少回显兜底');

const svcSrc = read('src/data/hrmService.ts');
assert('C3', 'saveEmployees 自动登记部门', /addDepartments\(used\)/.test(svcSrc), '未接入');
assert('C3b', 'getDepartmentList 合并三类来源', /loadCustomDepartments\(\)\.forEach\(push\)/.test(svcSrc), '未合并');

const scopedSrc = read('src/services/userScopedStorage.ts');
assert('C4', 'userScopedStorage 登记 hrm_departments', /'hrm_departments'/.test(scopedSrc), '未登记');

const backupSrc = read('src/services/userDataBackup.ts');
assert('C4b', '备份清单登记 hrm_departments', /dataType: 'hrm_departments'/.test(backupSrc), '未登记');
assertEq(
  'C4c',
  '显示名映射两处齐全',
  (backupSrc.match(/hrm_departments: '/g) || []).length,
  2
);

// ============ 输出 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
for (const r of failed) console.log(`  FAIL ${r.id} ${r.name} :: ${r.detail || ''}`);
console.log(`\n${passed}/${results.length} 通过`);
if (failed.length > 0) process.exitCode = 1;
