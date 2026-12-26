/**
 * QA：HRM 员工列表「按部门自动排序」+ 自定义部门顺序 + 自定义人员名单顺序（2026-10-17）
 *
 * 校验方式（与项目既有 QA 规范一致）：
 *   1) esbuild JS API 打包**真实实现**（hrmService + hrmSort），在 node 里跑真实排序逻辑；
 *   2) Grep 源码核验落盘（页面接入、三个存储 key 的三处登记、唯一顺序出口）。
 *
 * 运行：node docs/qa-1017-hrm-sort.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017sort-'));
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
  HRM_DEPT_ORDER_KEY,
  loadDeptOrder,
  saveDeptOrder,
  applyDeptOrder,
  getDepartmentList,
  saveEmployees,
  loadEmployees,
  normalizeDeptName,
  filterEmployees,
  UNASSIGNED_DEPARTMENT,
} from '@/data/hrmService';
export {
  HRM_DEPT_MEMBER_ORDER_KEY,
  loadMemberOrder,
  saveMemberOrder,
  saveDeptMemberOrder,
  clearDeptMemberOrder,
  sortHrmEmployees,
  listEmployeesOfDepartment,
} from '@/data/hrmSort';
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

/** 找到某个业务 key 在 localStorage 中的真实键（user scope 可能带前缀） */
function rawKey(name) {
  for (const k of memStore.keys()) {
    if (k === name || k.endsWith(name) || k.includes(name)) return k;
  }
  return name;
}

function reset() {
  memStore.clear();
}

// ============ 1. 部门顺序（hrmService） ============
reset();

assertEq(
  'A1',
  '默认顺序 = 内置默认部门的原始顺序',
  mod.applyDeptOrder(mod.EMPLOYEE_DEPARTMENTS),
  mod.EMPLOYEE_DEPARTMENTS
);

mod.saveDeptOrder(['销售部', '生产部']);
const orderedList = mod.getDepartmentList();
assertEq('A2a', '自定义顺序排在前面', orderedList.slice(0, 2), ['销售部', '生产部']);
assert(
  'A2b',
  '未在顺序表中的部门按原顺序追加',
  orderedList.slice(2).join(',') === '仓储部,质检部,财务部,人事部,行政部',
  `实际 ${orderedList.slice(2).join(',')}`
);

assertEq(
  'A3',
  '顺序表中的失效部门被忽略',
  mod.applyDeptOrder(['甲', '乙'], ['不存在的部门', '乙', '甲']),
  ['乙', '甲']
);

assertEq(
  'A4',
  '不在顺序表中的部门追加到末尾',
  mod.applyDeptOrder(['甲', '乙', '丙'], ['丙']),
  ['丙', '甲', '乙']
);

mod.saveDeptOrder(['  销售部 ', '销售部', '', '生产部', '\u3000财务部 ', null]);
assertEq(
  'A5',
  '保存时归一/去重/去空（含全角空格）',
  mod.loadDeptOrder(),
  ['销售部', '生产部', '财务部']
);

memStore.set(rawKey(mod.HRM_DEPT_ORDER_KEY), 'not-a-json{');
assertEq('A6', '坏数据回退为空顺序（不抛错）', mod.loadDeptOrder(), []);

const inputArr = ['甲', '乙'];
mod.applyDeptOrder(inputArr, ['乙']);
assertEq('A7', 'applyDeptOrder 不修改入参', inputArr, ['甲', '乙']);

// ============ 2. 人员排序（hrmSort） ============
reset();

const emps = [
  { id: 'e1', name: '张三', department: '包装部', position: '包装工' },
  { id: 'e2', name: '李四', department: '生产部', position: '操作工' },
  { id: 'e3', name: '王五', department: '包装部', position: '包装工' },
  { id: 'e4', name: '赵六', department: '仓储部', position: '仓管' },
  { id: 'e5', name: '钱七', department: '', position: '' },
];
mod.saveEmployees(emps);

const namesOf = (list) => list.map((e) => e.name);

assertEq(
  'B1',
  '按部门自动分组（部门顺序取自定义部门顺序，未分配排最后）',
  namesOf(mod.sortHrmEmployees(mod.loadEmployees())),
  ['李四', '赵六', '张三', '王五', '钱七']
);

mod.saveDeptMemberOrder('包装部', ['e3', 'e1']);
assertEq(
  'B2',
  '部门内按自定义人员名单顺序',
  namesOf(mod.sortHrmEmployees(mod.loadEmployees())),
  ['李四', '赵六', '王五', '张三', '钱七']
);

// 新增一个包装部员工（不在自定义名单里）→ 追加到该部门末尾
mod.saveEmployees([...emps, { id: 'e6', name: '孙八', department: '包装部', position: '包装工' }]);
assertEq(
  'B3',
  '名单外新员工追加在本科室末尾',
  namesOf(mod.sortHrmEmployees(mod.loadEmployees())),
  ['李四', '赵六', '王五', '张三', '孙八', '钱七']
);

mod.saveDeptOrder(['仓储部']);
assertEq(
  'B4',
  '部门顺序改为仓储部优先后，整个部门前置（部门内顺序不受影响）',
  namesOf(mod.sortHrmEmployees(mod.loadEmployees())),
  ['赵六', '李四', '王五', '张三', '孙八', '钱七']
);

mod.saveDeptMemberOrder('仓储部', ['e4']);
assert(
  'B5',
  '保存某部门顺序不影响其他部门已有序名单',
  JSON.stringify(mod.loadMemberOrder()['包装部']) === JSON.stringify(['e3', 'e1']),
  `实际 ${JSON.stringify(mod.loadMemberOrder())}`
);

mod.clearDeptMemberOrder('包装部');
assertEq(
  'B6',
  '恢复默认后按录入原顺序（张三在前）',
  namesOf(mod.sortHrmEmployees(mod.loadEmployees())).slice(2),
  ['张三', '王五', '孙八', '钱七']
);

mod.saveDeptMemberOrder('包装部', ['e3', 'e1']);
const renamed = mod.loadEmployees().map((e) => (e.id === 'e1' ? { ...e, name: '张三丰' } : e));
assertEq(
  'B7',
  '人员按 id 存排序：改名后顺序不丢',
  namesOf(mod.sortHrmEmployees(renamed)).slice(2),
  ['王五', '张三丰', '孙八', '钱七']
);

mod.saveDeptMemberOrder('包装部', ['e3', '已删除的人', 'e1']);
assertEq(
  'B8',
  '名单里的失效 id 不影响排序',
  namesOf(mod.sortHrmEmployees(mod.loadEmployees())).slice(2),
  ['王五', '张三', '孙八', '钱七']
);

assertEq(
  'B9',
  '显式传入配置时完全不读 localStorage',
  namesOf(mod.sortHrmEmployees(mod.loadEmployees(), { deptOrder: ['生产部'], memberOrder: {} })).slice(0, 2),
  ['李四', '赵六']
);

// 坏数据容错
memStore.set(rawKey(mod.HRM_DEPT_MEMBER_ORDER_KEY), '{"包装部":"不是数组","仓储部":["e4","e4",""]}');
assertEq(
  'B10',
  '坏数据容错：非数组丢弃、重复 id 去重、空串剔除',
  mod.loadMemberOrder(),
  { 仓储部: ['e4'] }
);

reset();
mod.saveEmployees(emps);
assertEq(
  'B11',
  '清空配置后回到「部门顺序 + 录入顺序」的默认行为',
  namesOf(mod.sortHrmEmployees(mod.loadEmployees())),
  ['李四', '赵六', '张三', '王五', '钱七']
);

assertEq(
  'B12',
  'listEmployeesOfDepartment 按部门取人（部门名归一）',
  namesOf(mod.listEmployeesOfDepartment(mod.loadEmployees(), ' 包装部 ')),
  ['张三', '王五']
);

assertEq('B13', '空列表安全返回空数组', mod.sortHrmEmployees([]), []);

// ============ 2b. 部门分布点击筛选（filterEmployees） ============
reset();
mod.saveEmployees([
  { id: 'f1', name: '甲', department: '生产部', position: '' },
  { id: 'f2', name: '乙', department: '生产部 ', position: '' }, // 导入带尾空格
  { id: 'f3', name: '丙', department: '仓储部', position: '' },
  { id: 'f4', name: '丁', department: '', position: '' },
  { id: 'f5', name: '戊', department: '   ', position: '' },
]);

const filterNames = (list) => list.map((e) => e.name);

assertEq(
  'D1',
  '筛「未分配」只返回部门为空/空格的员工',
  filterNames(mod.filterEmployees(mod.loadEmployees(), { department: mod.UNASSIGNED_DEPARTMENT })),
  ['丁', '戊']
);
assertEq(
  'D2',
  '部门名归一比较：带尾空格的部门也能被筛到',
  filterNames(mod.filterEmployees(mod.loadEmployees(), { department: '生产部' })),
  ['甲', '乙']
);
assertEq(
  'D3',
  'department=all 不筛选',
  filterNames(mod.filterEmployees(mod.loadEmployees(), { department: 'all' })).length,
  5
);

// ============ 3. 源码落盘核验 ============
const pageSrc = fs.readFileSync(path.join(root, 'src/pages/HRMPage/EmployeeManagement.tsx'), 'utf8');
const deptDialogSrc = fs.readFileSync(
  path.join(root, 'src/components/hrm/DepartmentManageDialog.tsx'),
  'utf8'
);
const sortDialogSrc = fs.readFileSync(
  path.join(root, 'src/components/hrm/EmployeeSortDialog.tsx'),
  'utf8'
);
const hrmServiceSrc = fs.readFileSync(path.join(root, 'src/data/hrmService.ts'), 'utf8');
const hrmSortSrc = fs.readFileSync(path.join(root, 'src/data/hrmSort.ts'), 'utf8');
const scopedSrc = fs.readFileSync(path.join(root, 'src/services/userScopedStorage.ts'), 'utf8');
const backupSrc = fs.readFileSync(path.join(root, 'src/services/userDataBackup.ts'), 'utf8');

assert(
  'C1',
  '员工管理页 filteredData = 筛选 → sortHrmEmployees',
  /filteredData[\s\S]{0,400}sortHrmEmployees/.test(pageSrc),
  '未接入排序'
);
assert('C2', '页面有「人员排序」入口并挂载弹窗', /人员排序/.test(pageSrc) && /<EmployeeSortDialog/.test(pageSrc), '未接入');
assert(
  'C3',
  '部门管理弹窗支持调整顺序并持久化',
  /saveDeptOrder/.test(deptDialogSrc) && /handleMove/.test(deptDialogSrc),
  '未接入'
);
assert(
  'C4',
  'getDepartmentList 是部门顺序的唯一出口（内部调用 applyDeptOrder）',
  /export function getDepartmentList[\s\S]{0,900}applyDeptOrder/.test(hrmServiceSrc),
  '顺序口径不统一'
);
assert(
  'C5',
  '人员顺序按员工 id 存储（非姓名）',
  /ids\.indexOf\(emp\.id\)/.test(hrmSortSrc) && /rows\.map\(\(r\) => r\.id\)/.test(sortDialogSrc),
  '未按 id 存'
);
assert(
  'C6',
  '两个新 key 已登记 userScopedStorage',
  /'hrm_department_order'/.test(scopedSrc) && /'hrm_department_member_order'/.test(scopedSrc),
  '未登记 USER_SCOPED_KEYS'
);
assert(
  'C7',
  '两个新 key 已登记备份清单且为配置项（isSettings: true）',
  /\{ dataType: 'hrm_department_order'[^}]*isSettings: true \}/.test(backupSrc) &&
    /\{ dataType: 'hrm_department_member_order'[^}]*isSettings: true \}/.test(backupSrc),
  '未登记 BACKUP_ITEMS'
);
assert(
  'C8',
  '两处 DATA_TYPE_LABELS 均有显示名',
  (backupSrc.match(/hrm_department_order: '部门排序'/g) || []).length >= 2 &&
    (backupSrc.match(/hrm_department_member_order: '部门内人员排序'/g) || []).length >= 2,
  '显示名缺失'
);
assert(
  'C9',
  '页面保存排序后触发重算（sortVersion 依赖）',
  /sortVersion/.test(pageSrc) && /bumpSortVersion/.test(pageSrc),
  '保存后不刷新'
);

// ============ 4. 部门分布展示完整 + 点击筛选 ============
assert(
  'C10',
  '部门分布不再截断（无 slice(0, 4) / "+N"）',
  !/departmentDistribution\.slice\(0,\s*4\)/.test(pageSrc) &&
    !/departmentDistribution\.length - 4/.test(pageSrc),
  '仍存在截断'
);
assert(
  'C11',
  '部门分布每个部门都是可点击按钮并绑定筛选',
  /departmentDistribution\.map\(\(\[dept, count\]\)[\s\S]{0,600}onClick=\{\(\) => handleDeptChipClick\(dept\)\}/.test(
    pageSrc
  ),
  '未绑定点击'
);
assert(
  'C12',
  '点击部门同时更新筛选下拉与已应用筛选（分页版还需回到第 1 页）',
  // 2026-10-20：员工管理已改为不分页全量渲染（无 page 状态），有分页时才校验 setPage(1)
  /handleDeptChipClick[\s\S]{0,700}setDepartmentFilter\(next\)[\s\S]{0,300}setFilters\(\(prev\) => \(\{ \.\.\.prev, department: next \}\)\)/.test(
    pageSrc
  ) &&
    (!/const \[page, setPage\]/.test(pageSrc) || /setPage\(1\)/.test(pageSrc)),
  '状态未同步'
);
assert(
  'C13',
  '再次点击同一部门 = 取消筛选',
  /filters\.department === dept \? 'all' : dept/.test(pageSrc),
  '无取消逻辑'
);
assert(
  'C14',
  '筛选下拉补上「未分配」选项（与分布卡片一致）',
  /UNASSIGNED_DEPARTMENT/.test(pageSrc) &&
    /<SelectItem value=\{UNASSIGNED_DEPARTMENT\}>/.test(pageSrc),
  '下拉缺未分配'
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
