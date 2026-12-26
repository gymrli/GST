/**
 * QA：HRM 批量能力与月度统计（2026-10-19）
 *
 * 需求：
 *   二.1 月度选择 → 自动计算月度离职率 / 月度入职率
 *       （离职率 = 当月离职 ÷ 平均在职，平均在职 = (期初 + 期末)/2；入职率 = 当月入职 ÷ 期末在职）
 *   二.2 意向人才库：全选（全部筛选结果）、批量删除
 *   二.3 智能批量新增人员（两页）：模板「部门：姓名 电话 身份证 …」，识别后自动归档到对应部门
 *
 * 校验方式：esbuild 打包**真实实现**（personBatchParser / hrmMonthlyStats / personStatusParser）
 *           跑断言 + Grep 源码落盘核验。
 *
 * 运行：node docs/qa-1019-batch-add.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1019ba-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) { if (cond) ok(id, name); else fail(id, name, detail); }
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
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
fs.writeFileSync(entryFile, `
export {
  parsePersonInfoLine,
  parsePersonInfoText,
  matchDepartment,
  parseDepartmentBatchText,
  isIdCardToken,
  isPhoneToken,
  isNameToken,
} from '@/services/personBatchParser';
export {
  computeMonthlyStats,
  formatRate,
  currentMonth,
  recentMonths,
} from '@/data/hrmMonthlyStats';
export { buildStatusUpdates, PLACEHOLDER_PHONE, PLACEHOLDER_ID_CARD } from '@/services/personStatusParser';
`, 'utf8');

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

// ============ A. 单行人员信息解析（「姓名 电话 身份证」） ============
assertEq('A1', '三元组解析（空格分隔）',
  mod.parsePersonInfoLine('邬菊平 15025751826 513523197302156147'),
  { name: '邬菊平', phone: '15025751826', idCard: '513523197302156147' });

assertEq('A2', '二元组解析（姓名 电话）',
  mod.parsePersonInfoLine('邬菊平 15025751826'),
  { name: '邬菊平', phone: '15025751826', idCard: '' });

assertEq('A3', 'Tab 分隔同样识别',
  mod.parsePersonInfoLine('邬菊平\t15025751826\t513523197302156147'),
  { name: '邬菊平', phone: '15025751826', idCard: '513523197302156147' });

assertEq('A4', '身份证末位 X 也识别',
  mod.parsePersonInfoLine('张三 13800138000 11010119900101123X').idCard,
  '11010119900101123X');

assertEq('A5', '顺序颠倒（身份证在前）仍归位',
  mod.parsePersonInfoLine('110101199001011234 张三 13800138000'),
  { name: '张三', phone: '13800138000', idCard: '110101199001011234' });

assert('A6', '空行 / 无效行返回 null',
  mod.parsePersonInfoLine('') === null && mod.parsePersonInfoLine('   ') === null,
  '空行应返回 null');

assertEq('A7', '多行文本解析（parsePersonInfoText）',
  mod.parsePersonInfoText('张三 13800138000\n李四 13900139000 110101199002022345').length, 2);

assert('A8', 'token 判定：18 位=身份证、1 开头 11 位=电话、2-4 中文=姓名',
  mod.isIdCardToken('513523197302156147') === true &&
  mod.isPhoneToken('15025751826') === true &&
  mod.isNameToken('邬菊平') === true &&
  mod.isNameToken('生产部') === false,
  'token 判定口径不符');

// ============ B. 部门批量模板解析 ============
const CANDIDATES = ['双孢菇生产部', '鹿茸菇生产部', '生产部', '仓储部', '质检部'];

const tpl =
  '双孢菇：张三 13800138000 110101199001011234 李四 13900139000 110101199002022345\n' +
  '鹿茸菇：王五 13700137000 110101199003033456 赵六 13600136000';

const parsed = mod.parseDepartmentBatchText(tpl, CANDIDATES);

assertEq('B1', '模板解析出 4 人', parsed.length, 4);

assertEq('B2', '「双孢菇」简称归一到正式部门名「双孢菇生产部」',
  parsed.slice(0, 2).map((p) => p.department),
  ['双孢菇生产部', '双孢菇生产部']);

assertEq('B3', '「鹿茸菇」简称归一到「鹿茸菇生产部」',
  parsed.slice(2).map((p) => p.department),
  ['鹿茸菇生产部', '鹿茸菇生产部']);

assertEq('B4', '四人信息完整（缺身份证的赵六也收尾）',
  parsed.map((p) => `${p.name}/${p.phone}/${p.idCard}`),
  [
    '张三/13800138000/110101199001011234',
    '李四/13900139000/110101199002022345',
    '王五/13700137000/110101199003033456',
    '赵六/13600136000/',
  ]);

assertEq('B5', '英文冒号「:」同样切分部门',
  mod.parseDepartmentBatchText('鹿茸菇:王五 13700137000', CANDIDATES)[0].department,
  '鹿茸菇生产部');

assertEq('B6', '分号分隔的两种写法（；在一个部门行内）也能拆出多人',
  mod.parseDepartmentBatchText(
    '双孢菇：张三 13800138000 110101199001011234；李四 13900139000 110101199002022345',
    CANDIDATES
  ).length, 2);

assertEq('B7', '完全相等优先于包含匹配（「生产部」不被「双孢菇生产部」抢走）',
  mod.matchDepartment('生产部', CANDIDATES), '生产部');

assertEq('B8', '未知部门原样返回（由调用方登记）',
  mod.matchDepartment('新部门A', CANDIDATES), '新部门A');

assertEq('B9', '无候选部门时也返回原值（不吞掉部门名）',
  mod.matchDepartment('双孢菇', []), '双孢菇');

assert('B10', '空文本返回空数组',
  mod.parseDepartmentBatchText('', CANDIDATES).length === 0 &&
  mod.parseDepartmentBatchText('\n\n  \n', CANDIDATES).length === 0,
  '空文本应返回空数组');

assertEq('B11', '不带冒号、首 token 命中已知部门时也能作为部门',
  mod.parseDepartmentBatchText('仓储部 孙七 13500135000', CANDIDATES)[0].department, '仓储部');

// ============ C. 月度离职率 / 入职率 ============
// 2026-10：月初 2026-10-01，月末 2026-10-31
const staff = [
  { hireDate: '2026-01-05' },                                   // 老员工，全月在职
  { hireDate: '2026-01-06' },                                   // 老员工，全月在职
  { hireDate: '2026-03-01', resignationDate: '2026-10-15' },     // 10 月离职
  { hireDate: '2026-10-10' },                                   // 10 月入职
  { hireDate: '2026-10-20', resignationDate: '2026-10-25' },     // 10 月入职又离职
  { hireDate: '2025-12-01', resignationDate: '2026-09-30' },     // 9 月已离职，不计入
];
const s = mod.computeMonthlyStats(staff, '2026-10');

assertEq('C1', '期初在职 = 3（两名老员工 + 10-15 离职者在月首仍在）', s.startHeadcount, 3);
assertEq('C2', '期末在职 = 3（两名老员工 + 10-10 入职者）', s.endHeadcount, 3);
assertEq('C3', '平均在职 = (3+3)/2 = 3', s.avgHeadcount, 3);
assertEq('C4', '当月离职 = 2（10-15 与 10-25）', s.departures, 2);
assertEq('C5', '当月入职 = 2（10-10 与 10-20）', s.hires, 2);
assertEq('C6', '离职率 = 2/3 = 66.7%', Number(s.turnoverRate.toFixed(1)), 66.7);
assertEq('C7', '入职率 = 2/3 = 66.7%', Number(s.hireRate.toFixed(1)), 66.7);

const empty = mod.computeMonthlyStats([], '2026-10');
assert('C8', '空名单 → 两个率都是 null（不是 NaN）',
  empty.turnoverRate === null && empty.hireRate === null,
  `实际 turnover=${empty.turnoverRate} hire=${empty.hireRate}`);

assertEq('C9', 'formatRate：null → 「-」，数值保留 1 位小数',
  [mod.formatRate(null), mod.formatRate(12.345), mod.formatRate(0)],
  ['-', '12.3%', '0.0%']);

assertEq('C10', '月末日取当月最后一天（2026-02 为 28 天）',
  mod.computeMonthlyStats([], '2026-02').monthEnd, '2026-02-28');

// 口径：期初 = 月首「开始时」在册（离职日期 ≥ 月首 即计入）；期末 = 月末「结束时」在册（离职日期 > 月末 才计入）
assertEq('C11', '离职日期恰为月末当天 → 不计入期末在职（离职当天已不在册）',
  mod.computeMonthlyStats([{ hireDate: '2026-01-01', resignationDate: '2026-10-31' }], '2026-10').endHeadcount, 0);

assertEq('C12', '离职日期恰为月初当天 → 仍计入期初在职（月首开始时仍在册）',
  mod.computeMonthlyStats([{ hireDate: '2026-01-01', resignationDate: '2026-10-01' }], '2026-10').startHeadcount, 1);

assert('C13', 'currentMonth / recentMonths 返回 yyyy-mm',
  /^\d{4}-\d{2}$/.test(mod.currentMonth()) &&
  mod.recentMonths(3).length === 3 &&
  mod.recentMonths(3).every((m) => /^\d{4}-\d{2}$/.test(m)),
  '月份格式不符');

// ============ D. 状态识别（脱岗按离职写离职日期 / 查无此人可新增） ============
const emps = [{ id: 'e1', name: '张三' }];
// 日报文本需先经 parseStatusReport 解析（buildStatusUpdates 接收的是事件列表）
const empPageText =
  '2026年10月15日 双孢菇人员日报\n' +
  '📌离职 & 异动\n' +
  '脱岗：张三\n' +
  '📌2026.10.16新入职\n' +
  '采收岗：李四\n';
fs.writeFileSync(path.join(tmpDir, 'entry2.ts'), `
export { parseStatusReport, parsePersonStatusText } from '@/services/personStatusParser';
`, 'utf8');
esbuild.buildSync({
  entryPoints: [path.join(tmpDir, 'entry2.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(tmpDir, 'bundle2.cjs'),
  alias: { '@': path.join(root, 'src') },
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const parserMod = require(path.join(tmpDir, 'bundle2.cjs'));
const updates = mod.buildStatusUpdates(parserMod.parsePersonStatusText(empPageText), emps);

assert('D1', '脱岗也写入离职日期（用户口径：脱岗按离职处理）',
  updates.some(
    (u) =>
      u.name === '张三' &&
      u.status === '脱岗' &&
      u.date === '2026-10-15' &&
      u.action.includes('写入离职日期')
  ),
  JSON.stringify(updates));

assert('D2', '档案中查无此人 + 入职 → 标记 canCreate（可勾选新增）',
  updates.some((u) => u.name === '李四' && u.canCreate === true),
  JSON.stringify(updates));

assertEq('D3', '占位电话为 11 个 *', mod.PLACEHOLDER_PHONE, '*'.repeat(11));
assertEq('D4', '占位身份证为 18 个 *', mod.PLACEHOLDER_ID_CARD, '*'.repeat(18));

// ============ E. 源码落盘核验 ============
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const talentPage = read('src/pages/HRMPage/TalentPool.tsx');
const empPage = read('src/pages/HRMPage/EmployeeManagement.tsx');
const dialog = read('src/components/hrm/SmartBatchAddDialog.tsx');

assert('E1', '意向人才库接入智能批量新增（按钮 + 弹窗）',
  /智能批量新增/.test(talentPage) && /SmartBatchAddDialog/.test(talentPage),
  '人才库未接入');

assert('E2', '员工管理接入智能批量新增（按钮 + 弹窗）',
  /智能批量新增/.test(empPage) && /SmartBatchAddDialog/.test(empPage),
  '员工管理未接入');

assert('E3', '批量新增走 parseDepartmentBatchText（部门模板解析）',
  /parseDepartmentBatchText\(text, candidates\)/.test(dialog),
  '未走部门模板解析');

assert('E4', '模板里的新部门自动登记（addDepartments）',
  /addDepartments\(payload\.newDepartments\)/.test(empPage) &&
  /addDepartments\(payload\.newDepartments\)/.test(talentPage),
  '新部门未自动登记');

assert('E5', '新增人员归档到解析出的部门',
  /department: item\.department/.test(empPage) && /department: item\.department/.test(talentPage),
  '未按部门归档');

// 2026-10-20：口径升级 —— 空 **或占位星号** 才补，真实号码一律不覆盖
assert('E6', '已有人员只补空字段（空或占位星号才补，不覆盖真实值）',
  /isBlankOrPlaceholder\(emp\.phone\)/.test(empPage) &&
  /isBlankOrPlaceholder\(t\.phone\)/.test(talentPage),
  '补空字段口径不符');

assert('E7', '人才库表头全选改为「全部筛选结果（跨页）」',
  /toggleSelectAllFiltered/.test(talentPage) &&
  /aria-label="全选全部筛选结果"/.test(talentPage) &&
  /filteredData\.every\(\(t\) => selectedIds\.has\(t\.id\)\)/.test(talentPage),
  '全选口径未改为全部筛选结果');

assert('E8', '人才库保留「全选当前页」入口',
  /toggleSelectCurrentPage/.test(talentPage) && /aria-label="全选当前页"/.test(talentPage),
  '缺少全选当前页');

assert('E9', '人才库新增批量删除（确认弹窗 + 循环删除）',
  /confirmBatchDelete/.test(talentPage) &&
  /targets\.forEach\(\(t\) => deleteTalent\(t\.id\)\)/.test(talentPage) &&
  /确认批量删除/.test(talentPage),
  '批量删除未落地');

assert('E10', '人才库「取消选择」入口',
  /取消选择/.test(talentPage) && /setSelectedIds\(new Set\(\)\)/.test(talentPage),
  '缺少取消选择');

assert('E11', '员工管理已有批量删除（回归，未被改坏）',
  /批量删除 \(\{selectedIds\.size\}\)/.test(empPage),
  '员工管理批量删除丢失');

assert('E12', '月度统计面板接入员工管理页',
  /computeMonthlyStats\(/.test(empPage) &&
  /type="month"/.test(empPage) &&
  /离职率/.test(empPage) &&
  /入职率/.test(empPage),
  '月度面板未接入');

// ============ 汇总 ============
console.log('');
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id}  ${r.name}${r.pass ? '' : ` —— ${r.detail}`}`);
}
const pass = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).map((r) => r.id);
console.log(`\n===== 结果：${pass} 通过 / ${failed.length} 失败 =====`);
if (failed.length > 0) console.log(`失败项：${failed.join(', ')}`);
process.exit(failed.length > 0 ? 1 : 0);
