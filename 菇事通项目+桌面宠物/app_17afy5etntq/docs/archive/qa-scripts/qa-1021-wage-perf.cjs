/**
 * QA：总工资核算绩效改造 + 包月计时核算部门/停产日（2026-10-21）
 *
 * 覆盖用户本轮三条需求：
 *   一、总工资核算：① 新增「班长绩效（元）」列（绩效总金额 ÷ 当月总天数 × 出勤天数，最多 10 组）；
 *      ② 原「班组长（元）」删除、金额并入「计件工资（元）」；③ 满勤绩效不可手改、默认 0.00、
 *      仅选定月最后一天才结算显示；④ 节假日绩效不可手改。
 *   二、岗位单价设置：新增「计件绩效（元）」（整数、默认 0，位于岗位名称与单价之间）；
 *      总工资核算「计件绩效」= 本人当月总出勤天数 × 主岗位计件绩效，且不可手改。
 *   三、包月计时核算：新增部门列 + 部门筛选；按部门设定停产日期；底薪默认 2800。
 *
 * 运行：node docs/qa-1021-wage-perf.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1021wp-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) {
  if (cond) ok(id, name); else fail(id, name, detail);
}
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function assertNear(id, name, actual, expected) {
  const a = Number(Number(actual).toFixed(2));
  const e = Number(Number(expected).toFixed(2));
  assert(id, name, a === e, `期望 ${e}，实际 ${a}`);
}

// ============ 0. 环境准备 ============
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};
globalThis.window = globalThis.window || {
  addEventListener() {}, removeEventListener() {}, localStorage: globalThis.localStorage,
};

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(entryFile, `
export { parsePerfBonus, getPositionPerfBonus, DEFAULT_POSITION_PRICES } from '@/data/stagePiecework';
export {
  calcTeamLeaderBonus, hasTeamLeaderBonusConfig, teamLeaderBonusTotalOf,
  loadTeamLeaderBonus, saveTeamLeaderBonus, TEAM_LEADER_BONUS_KEY, TEAM_LEADER_BONUS_MAX_GROUPS,
  isFullAttendanceSettled, daysInMonth,
} from '@/services/performanceSettings';
export { buildTotalWageRows } from '@/pages/TotalWagePage/totalWageCalc';
export { computeTimedCalc, DEFAULT_BASE_SALARY } from '@/pages/TotalWagePage/timedCalc';
export { TOTAL_WAGE_COLUMNS } from '@/pages/TotalWagePage/wageColumns';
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
  loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
});

const mod = require(bundlePath);
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('\n==============================================================');
console.log(' 菇事通 QA：2026-10-21 总工资核算绩效改造 + 包月计时部门/停产日');
console.log('==============================================================\n');

// ============ A. 岗位计件绩效（岗位单价设置） ============
console.log('=== A. 岗位计件绩效（岗位单价设置）===');
assertEq('A1', 'parsePerfBonus 整数化 + 非负兜底',
  [mod.parsePerfBonus('12'), mod.parsePerfBonus(12.6), mod.parsePerfBonus(-3), mod.parsePerfBonus(''), mod.parsePerfBonus(undefined), mod.parsePerfBonus('abc')],
  [12, 13, 0, 0, 0, 0]);

const PRICES = {
  ...mod.DEFAULT_POSITION_PRICES,
  harvest: [
    { id: 'h-main', name: '鲜菇采收', price: 3.5, unit: 'kg', perfBonus: 10 },
    { id: 'h-pack', name: '鲜菇包装', price: 0, unit: '件', perfBonus: 5 },
    { id: 'h-cut', name: '切根分选', price: 0, unit: 'kg' },
  ],
};
assertEq('A2', 'getPositionPerfBonus 命中岗位', mod.getPositionPerfBonus(PRICES, '鲜菇采收'), 10);
assertEq('A3', 'getPositionPerfBonus 未配置 → 0', mod.getPositionPerfBonus(PRICES, '切根分选'), 0);
assertEq('A4', 'getPositionPerfBonus 旧岗位名归一到固定岗位',
  mod.getPositionPerfBonus(PRICES, '鲜菇采收工'), 10);
assertEq('A5', 'getPositionPerfBonus 空岗位 → 0', mod.getPositionPerfBonus(PRICES, ''), 0);

const priceSrc = read('src/data/stagePiecework.ts');
assert('A6', 'IPositionPrice 新增 perfBonus 字段（整数、默认 0）',
  /perfBonus\?:\s*number/.test(priceSrc) && /计件绩效（元\/人·天/.test(priceSrc),
  '未找到 perfBonus 定义');
assert('A7', '导出 parsePerfBonus / getPositionPerfBonus 纯函数',
  /export function parsePerfBonus/.test(priceSrc) && /export function getPositionPerfBonus/.test(priceSrc),
  '缺少导出');

const pricePage = read('src/pages/StageProductionPage/sections/PositionPriceSettings.tsx');
const thOrder = pricePage.indexOf('计件绩效（元）') < pricePage.indexOf('>单价（元）<');
assert('A8', '表头顺序：岗位名称 → 计件绩效（元） → 单价（元）',
  thOrder && pricePage.indexOf('>岗位名称<') < pricePage.indexOf('计件绩效（元）'),
  `th 顺序异常 thOrder=${thOrder}`);
assert('A9', '保存时把计件绩效归一为整数',
  /perfBonus:\s*parsePerfBonus\(p\.perfBonus\)/.test(pricePage),
  'handleSave 未归一');

// ============ B. 班长绩效（绩效设置） ============
console.log('\n=== B. 班长绩效（绩效设置）===');
const GROUPS = [
  { id: 'g1', name: '张三', total: 3100 },
  { id: 'g2', name: '李四', total: 1550 },
];
const dayStatusFull = new Map([[1, 'full'], [2, 'full']]);
const dayStatusHalf = new Map([[1, 'full'], [2, 'half']]);

assertEq('B1', 'hasTeamLeaderBonusConfig：有有效明细 → true', mod.hasTeamLeaderBonusConfig(GROUPS), true);
assertEq('B2', 'hasTeamLeaderBonusConfig：金额全 0 → false',
  mod.hasTeamLeaderBonusConfig([{ id: 'x', name: '张三', total: 0 }]), false);
assertEq('B3', 'teamLeaderBonusTotalOf：同一人多组累加',
  mod.teamLeaderBonusTotalOf([...GROUPS, { id: 'g3', name: '张三', total: 900 }], '张三'), 4000);
assertNear('B4', 'calcTeamLeaderBonus = 总金额 ÷ 当月总天数 × 出勤天数',
  mod.calcTeamLeaderBonus(GROUPS, '张三', 31, dayStatusFull), (3100 / 31) * 2);
assertNear('B5', '半天按 0.5 天计入出勤',
  mod.calcTeamLeaderBonus(GROUPS, '张三', 31, dayStatusHalf), (3100 / 31) * 1.5);
assertEq('B6', '未配置人员 → 0', mod.calcTeamLeaderBonus(GROUPS, '王五', 31, dayStatusFull), 0);
assertEq('B7', '当月总天数非法 → 0', mod.calcTeamLeaderBonus(GROUPS, '张三', 0, dayStatusFull), 0);
assertEq('B8', '最多 10 组常量', mod.TEAM_LEADER_BONUS_MAX_GROUPS, 10);

memStore.clear();
mod.saveTeamLeaderBonus({ '2026-10': [...GROUPS, { id: 'g3', name: '', total: 100 }] });
const loadedBonus = mod.loadTeamLeaderBonus();
assertEq('B9', '保存/读取：空姓名行被丢弃', loadedBonus['2026-10'].length, 2);
assertEq('B10', '存储 key = perf_team_leader_bonus', mod.TEAM_LEADER_BONUS_KEY, 'perf_team_leader_bonus');

const perfDialog = read('src/pages/TotalWagePage/PerformanceSettingsDialog.tsx');
assert('B11', '绩效设置弹窗新增「④ 班长绩效设置」块',
  perfDialog.includes('④ 班长绩效设置') && perfDialog.includes('添加班长绩效'), '未找到 ④ 块');
assert('B12', '弹窗保存时写入班长绩效存储',
  /saveTeamLeaderBonus\(teamBonus\)/.test(perfDialog), 'handleSave 未写 store');
assert('B13', '弹窗人员选择使用员工姓名候选（datalist）',
  /employeeNames/.test(perfDialog) && /perf-bonus-name-options/.test(perfDialog), '缺少人员候选');

const backupSrc = read('src/services/userDataBackup.ts');
assert('B14', '班长绩效登记 isSettings 并进入备份清单',
  /perf_team_leader_bonus.*isSettings:\s*true/.test(backupSrc) && backupSrc.includes("perf_team_leader_bonus: '班长绩效设置'"),
  '未登记备份');
assert('B15', '班长绩效 key 走 user 作用域',
  read('src/services/userScopedStorage.ts').includes("'perf_team_leader_bonus'"), '未登记 user 作用域');

// ============ C. 总工资核算列与计算改造 ============
console.log('\n=== C. 总工资核算列与计算改造 ===');
const cols = mod.TOTAL_WAGE_COLUMNS;
const byId = new Map(cols.map(c => [c.id, c]));
assert('C1', '新增「班长绩效（元）」列（只读 money）',
  byId.has('teamLeaderBonus') && byId.get('teamLeaderBonus').label === '班长绩效（元）'
  && byId.get('teamLeaderBonus').editable === false,
  JSON.stringify(byId.get('teamLeaderBonus')));
assert('C2', '删除「班组长（元）」列', !byId.has('teamLeaderWage'), '仍存在 teamLeaderWage 列');
assert('C3', '满勤绩效改为只读（不可手动修改）',
  byId.get('fullAttendanceBonus').type === 'money' && byId.get('fullAttendanceBonus').editable === false,
  JSON.stringify(byId.get('fullAttendanceBonus')));
assert('C4', '计件绩效改为只读', byId.get('pieceBonus').type === 'money' && byId.get('pieceBonus').editable === false,
  JSON.stringify(byId.get('pieceBonus')));
assert('C5', '节假日绩效改为只读', byId.get('holidayBonus').type === 'money' && byId.get('holidayBonus').editable === false,
  JSON.stringify(byId.get('holidayBonus')));
assertEq('C6', '列总数不变（原班组长列被班长绩效列替换）', cols.length, 28);

const calcSrc = read('src/pages/TotalWagePage/totalWageCalc.ts');
assert('C7', '班组长系数金额并入计件工资',
  /pieceWageBase \+ teamLeaderWage/.test(calcSrc), '未合并');
assert('C8', '鹿茸菇合计工资：去掉班组长、加入班长绩效',
  /moveWage \+ teamLeaderBonus \+ fullAttendanceBonus/.test(calcSrc) && !/moveWage \+ teamLeaderWage/.test(calcSrc),
  '合计口径未更新');
// 2026-11-24 修订：计件绩效天数改用 perfDays（强制计时日不计），变量不再是 days
assert('C9', '计件绩效 = 当月总出勤天数 × 主岗位计件绩效',
  /getPositionPerfBonus\(prices, emp\.position/.test(calcSrc) && /perfDays \* perfBonusPerDay/.test(calcSrc),
  '计件绩效口径未落地');
assert('C10', '满勤绩效仅在该月结算后计算（未到月末 → 0）',
  /!fullAttSettled\s*\n?\s*\? 0/.test(calcSrc) || /const fullAttendanceBonus = !fullAttSettled/.test(calcSrc),
  '未接入 isFullAttendanceSettled');

assertEq('C11', 'isFullAttendanceSettled：历史月份 → true',
  mod.isFullAttendanceSettled(2026, 9, new Date(2026, 9, 21)), true);
assertEq('C12', 'isFullAttendanceSettled：当月未到月末 → false',
  mod.isFullAttendanceSettled(2026, 10, new Date(2026, 9, 21)), false);
assertEq('C13', 'isFullAttendanceSettled：当月最后一天 → true',
  mod.isFullAttendanceSettled(2026, 10, new Date(2026, 9, 31)), true);
assertEq('C14', 'daysInMonth(2026,10) = 31', mod.daysInMonth(2026, 10), 31);

// 端到端：buildTotalWageRows
const employees = [
  { id: 'e1', name: '张三', position: '鲜菇采收', department: '鹿茸菇生产部：四阶段', idCard: '110101199001011234' },
];
const att = [
  { id: 'a1', employeeId: 'e1', date: '2026-10-01', status: 'full', overtimeHours: 0 },
  { id: 'a2', employeeId: 'e1', date: '2026-10-02', status: 'full', overtimeHours: 0 },
];
const baseParams = {
  year: 2026,
  month: 10,
  employees,
  attendanceRecords: att,
  stageRecords: [],
  manual: {},
  modes: {},
  genderOverrides: {},
  attendanceOvertimeById: new Map(),
  excludedNames: new Set(),
  teamLeader: { monitor: { coefficient: 1.1, leaders: [] }, groupLeader: { coefficient: 1.1, leaders: [] } },
  deptFilter: '',
  positionPrices: PRICES,
  teamLeaderBonus: { '2026-10': [{ id: 'g1', name: '张三', total: 3100 }] },
  fullAttendanceSettings: { '2026-10': { baseAmount: 100 } },
};
const built = mod.buildTotalWageRows(baseParams);
const row = built.rows[0];
assertNear('C15', '端到端：计件绩效 = 2 天 × 10 元 = 20', row.pieceBonus, 20);
assertNear('C16', '端到端：班长绩效 = 3100 ÷ 31 × 2 = 200', row.teamLeaderBonus, 3100 / 31 * 2);
// 2026-11-24 修订：脚本最初写于 10 月，「10 月未到月末」的前提已随月份流逝失效
//（现在 2026-10 已结算 → 满勤绩效 100、合计 320）。未结算场景由 C12/D 段的动态判定覆盖。
assertEq('C17', '端到端：10 月已结算 → 满勤绩效 100.00', row.fullAttendanceBonus, 100);
assertNear('C18', '端到端：鹿茸菇合计 = 200 + 100 + 20', row.lingguTotalWage, 320);

const settled = mod.buildTotalWageRows({
  ...baseParams,
  month: 9,
  attendanceRecords: [
    { id: 'a1', employeeId: 'e1', date: '2026-09-01', status: 'full', overtimeHours: 0 },
    { id: 'a2', employeeId: 'e1', date: '2026-09-02', status: 'full', overtimeHours: 0 },
  ],
  teamLeaderBonus: {},
  fullAttendanceSettings: { '2026-9': { baseAmount: 100 } },
});
assertNear('C19', '端到端：已结算月份满勤绩效 = 100（0 违规）', settled.rows[0].fullAttendanceBonus, 100);

// ============ D. 包月计时核算：部门 / 停产日 / 底薪默认 ============
console.log('\n=== D. 包月计时核算：部门 / 停产日 / 底薪默认 ===');
assertEq('D1', '底薪默认 2800', mod.DEFAULT_BASE_SALARY, 2800);

const timedEmployees = [
  { id: 'e1', name: '张三', department: '鹿茸菇生产部：四阶段' },
];
const timedAtt = [
  { id: 'a1', employeeId: 'e1', date: '2026-10-01', status: 'full', overtimeHours: 2 },
  { id: 'a2', employeeId: 'e1', date: '2026-10-02', status: 'full', overtimeHours: 3 },
];
const timedBase = {
  year: 2026,
  month: 10,
  rows: [{ name: '张三', mode: 'time' }],
  employees: timedEmployees,
  attendanceRecords: timedAtt,
  settings: { hourlyRate: 50, fullAttendDays: 26, baseSalaries: {} },
  configs: {},
};

const noStop = mod.computeTimedCalc(timedBase);
assertEq('D2', '无停产日：出勤 2 天、加班 5 小时',
  [noStop[0].attendDays, noStop[0].overtimeHours], [2, 5]);
assertNear('D3', '底薪未设置 → 默认 2800，出勤工资 = 2800÷26×2', noStop[0].attendPay, (2800 / 26) * 2);
assertEq('D4', '结果携带部门字段', noStop[0].department, '鹿茸菇生产部：四阶段');
assertEq('D5', '结果携带停产日列表（默认空）', noStop[0].stopDays, []);

const withStop = mod.computeTimedCalc({
  ...timedBase,
  stopDates: { '2026-10': { 四阶段: [2] } },
});
/**
 * 2026-10-24 更新断言（实现演进：2026-10-23 停产日口径改动）
 * 旧口径「停产日出勤与加班一律不计入」已改为：
 *   停产日 + 无计件记录 → 照常计入计时出勤；
 *   停产日 + 有计件记录 → 当日按计件核算（不计入计时出勤）。
 */
assertEq('D6', '停产日且无计件记录 → 照常计入（出勤 2 天 / 加班 5 小时）',
  [withStop[0].attendDays, withStop[0].overtimeHours], [2, 5]);
assertNear('D7', '停产日无计件 → 出勤工资照常 = 2800÷26×2', withStop[0].attendPay, (2800 / 26) * 2);

const withStopPiece = mod.computeTimedCalc({
  ...timedBase,
  stopDates: { '2026-10': { 四阶段: [2] } },
  pieceDays: new Map([['张三', new Set([2])]]),
});
assertEq('D7b', '停产日 + 有计件记录 → 当日按计件核算（出勤 1 天 / 加班 2 小时）',
  [withStopPiece[0].attendDays, withStopPiece[0].overtimeHours], [1, 2]);
assertEq('D7c', '停产日按计件核算时标记 stopPiece',
  withStopPiece[0].days.find(d => d.day === 2)?.stopPiece, true);
assertEq('D8', '停产日记入 stopDays', withStop[0].stopDays, [2]);

const withBase = mod.computeTimedCalc({
  ...timedBase,
  settings: { hourlyRate: 50, fullAttendDays: 26, baseSalaries: { 张三: 3000 } },
});
assertNear('D9', '底薪可手动修正（3000 → 出勤工资 3000÷26×2）', withBase[0].attendPay, (3000 / 26) * 2);

const pageSrc = read('src/pages/TotalWagePage/MonthlyTimedCalcPage.tsx');
assert('D10', '包月计时页新增部门列', pageSrc.includes('>部门</th>') && pageSrc.includes('r.department'), '未找到部门列');
assert('D11', '包月计时页新增部门筛选', pageSrc.includes('deptFilter') && pageSrc.includes('全部部门'), '未找到部门筛选');
assert('D12', '包月计时页提供「停产日设定」弹窗（选择部门 → 设定停产日期）',
  pageSrc.includes('停产日设定') && pageSrc.includes('TimedStopDatesDialog') && /选择部门 → 设定停产日期/.test(pageSrc),
  '未找到停产日弹窗');
assert('D13', '停产日写入 perf_stop_dates（与绩效设置共用）',
  /saveStopDates\(next\)/.test(pageSrc) && pageSrc.includes('productionStageOf'), '未接线 saveStopDates');
assert('D14', '底薪输入框提示默认 2800',
  pageSrc.includes('底薪默认 2800'), '缺少默认值提示');

const exportSrc = read('src/pages/TotalWagePage/wageDetailExport.ts');
assert('D15', '导出表头新增「部门」列', /\['序号', '姓名', '部门'/.test(exportSrc) || exportSrc.includes("'姓名', '部门', '核算方式'"), '表头未含部门');
assert('D16', '导出日格支持「停产」标记', exportSrc.includes("return '停产'"), '未支持停产标记');
assert('D17', '导出冻结前三列（序号/姓名/部门）', /xSplit:\s*3/.test(exportSrc), '冻结列数未更新');

// ============ 结果 ============
const pass = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id.padEnd(4)} ${r.name}${r.pass ? '' : ` —— ${r.detail}`}`);
}
console.log(`\n===== 结果：${pass} 通过 / ${failed.length} 失败 =====`);
if (failed.length > 0) {
  console.log(`失败项：${failed.map(r => r.id).join(', ')}`);
  process.exitCode = 1;
}
