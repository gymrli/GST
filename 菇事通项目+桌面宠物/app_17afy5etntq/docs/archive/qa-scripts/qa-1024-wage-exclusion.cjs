/**
 * QA：岗位/后段组别「不参与工资核算」+ 包月计时男工/女工底薪（2026-10-24）
 *
 * 覆盖用户本轮两条需求：
 *   一、阶段计件（岗位单价设置 / 后段组别配置）新增两项勾选：
 *      ① 不参与班组长每日平均值工资计算 → 该岗位/组别人员当日工资不计入平均值（分子与分母都排除）；
 *      ② 不参与本人计件工资计算 → 本人计件工资恒为 0，产量与记录照常展示。
 *      可单选/多选；岗位勾选 ∪ 组别勾选（任一即生效）。
 *   二、总工资核算-包月计时核算：新增男工底薪 / 女工底薪；
 *      未手填的人员按性别自动填入默认底薪，人员底薪仍可手动调整（清空 = 恢复默认）。
 *
 * 运行：node docs/qa-1024-wage-exclusion.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1024we-'));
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
export {
  isPositionExcludedFromLeaderAvg, isPositionExcludedFromPieceWage,
  isGroupExcludedFromLeaderAvg, isGroupExcludedFromPieceWage,
  isRecordExcludedFromLeaderAvg, isRecordExcludedFromPieceWage,
  findPositionConfigForRecord,
  calcDailyWage, calcPositionModeWage, calcHardShareWage, calcFrontRowWage,
  calcHarvestGroupWageDetail,
  DEFAULT_POSITION_PRICES,
} from '@/data/stagePiecework';
export { calcLeaderWageMonthly } from '@/services/teamLeaderWage';
export { buildTotalWageRows } from '@/pages/TotalWagePage/totalWageCalc';
export {
  computeTimedCalc, maleBaseOf, femaleBaseOf, genderBaseOf, hasGenderBaseConfigured,
  loadTimedSettings, DEFAULT_BASE_SALARY,
} from '@/pages/TotalWagePage/timedCalc';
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
console.log(' 菇事通 QA：2026-10-24 不参与工资核算 + 性别底薪');
console.log('==============================================================\n');

// ============ A. 岗位级判定与工资短路 ============
console.log('=== A. 岗位级：①平均值 / ②计件工资 ===');

const PRICES = {
  ...mod.DEFAULT_POSITION_PRICES,
  harvest: [
    { id: 'h-main', name: '鲜菇采收', price: 3.5, unit: 'kg' },
    { id: 'h-pack', name: '鲜菇包装', price: 2, unit: '件', excludePieceWage: true },
    { id: 'h-cut', name: '切根分选', price: 1, unit: 'kg', excludeLeaderAvg: true },
  ],
  freshPack: [
    { id: 'fp-pack', name: '鲜菇包装', price: 0.05, unit: '件' },
    { id: 'fp-move', name: '移库转运', price: 1, unit: '架', excludePieceWage: true },
  ],
  phase1: [
    { id: 'p1-a', name: '装袋操作工', price: 0.03, unit: '袋', multiHeadcount: 3 },
    { id: 'p1-b', name: '接种工', price: 0.02, unit: '袋', excludePieceWage: true },
  ],
};

assertEq('A1', '岗位①判定（勾选/未勾选）',
  [mod.isPositionExcludedFromLeaderAvg({ excludeLeaderAvg: true }), mod.isPositionExcludedFromLeaderAvg({}), mod.isPositionExcludedFromLeaderAvg(undefined)],
  [true, false, false]);
assertEq('A2', '岗位②判定（勾选/未勾选）',
  [mod.isPositionExcludedFromPieceWage({ excludePieceWage: true }), mod.isPositionExcludedFromPieceWage({}), mod.isPositionExcludedFromPieceWage(undefined)],
  [true, false, false]);

assertNear('A3', 'calcDailyWage：普通岗位照常（100kg × 3.5）',
  mod.calcDailyWage(100, '鲜菇采收', 'harvest', PRICES), 350);
assertEq('A4', 'calcDailyWage：②勾选 → 0（产量仍可记录）',
  mod.calcDailyWage(100, '鲜菇包装', 'harvest', PRICES), 0);
assertEq('A5', 'calcPositionModeWage：②勾选 → 0',
  mod.calcPositionModeWage({ quantity: 1000, positionName: '接种工', stageKey: 'phase1', prices: PRICES, attendCount: 2 }), 0);
assertEq('A6', 'calcHardShareWage：②勾选 → 0（元/架岗位）',
  mod.calcHardShareWage({ quantity: 55, positionName: '移库转运', stageKey: 'freshPack', prices: PRICES, attendCount: 2 }), 0);
assertEq('A7', 'calcFrontRowWage：②勾选 → 0',
  mod.calcFrontRowWage({ quantity: 1000, positionName: '接种工', stageKey: 'phase1', prices: PRICES, attendCount: 2 }), 0);
assertNear('A8', 'calcFrontRowWage：①勾选不影响本人工资（切根分选照常）',
  mod.calcFrontRowWage({ quantity: 10, positionName: '切根分选', stageKey: 'harvest', prices: PRICES, attendCount: 1 }), 10);

assertEq('A9', '旧岗位名归一：「鲜菇采收工」命中「鲜菇采收」配置',
  mod.findPositionConfigForRecord({ stageKey: 'harvest', position: '鲜菇采收工' }, PRICES)?.name, '鲜菇采收');
assertEq('A10', '旧岗位名归一：「鲜菇包装工」②生效',
  mod.findPositionConfigForRecord({ stageKey: 'harvest', position: '鲜菇包装工' }, PRICES)?.excludePieceWage, true);

// ============ B. 组级判定 + 鲜菇采收组内分摊 ============
console.log('\n=== B. 后段组别：组级勾选 ===');

const GROUPS = [
  { id: 'g1', name: '采收一组', members: ['张三', '李四'] },
  { id: 'g2', name: '采收二组', members: ['王五'], excludePieceWage: true },
  { id: 'g3', name: '采收三组', members: ['赵六'], excludeLeaderAvg: true },
];
assertEq('B1', '组级①判定', [mod.isGroupExcludedFromLeaderAvg(GROUPS[2]), mod.isGroupExcludedFromLeaderAvg(GROUPS[0])], [true, false]);
assertEq('B2', '组级②判定', [mod.isGroupExcludedFromPieceWage(GROUPS[1]), mod.isGroupExcludedFromPieceWage(GROUPS[0])], [true, false]);

const mkHarvest = (over) => ({
  id: 'r1', stageKey: 'harvest', year: 2026, month: 10, day: 1,
  groupId: 'g1', seq: 1, name: '张三', position: '鲜菇采收', unit: 'kg',
  hasLeave: false, isOnLeave: false,
  baseGroupYield: 0, personalYield: 0, overtimeTotalYield: 0,
  batchPrimaryTotalYield: 100, batchSecondaryTotalYield: 0,
  dailyWage: 0,
  ...over,
});
const dayRows = [
  mkHarvest({ id: 'r1', name: '张三' }),
  mkHarvest({ id: 'r2', name: '李四' }),
];
const normalDetail = mod.calcHarvestGroupWageDetail(dayRows, 3.5, { prices: PRICES.harvest });
assertNear('B3', '正常组：每人 100/2 × 3.5 = 175', normalDetail.get('r1').total, 175);
assertNear('B4', '正常组：个人产量保留（50kg）', normalDetail.get('r1').detail['鲜菇采收'].qty, 50);

const offDetail = mod.calcHarvestGroupWageDetail(dayRows, 3.5, {
  prices: PRICES.harvest,
  group: { id: 'g1', name: '采收一组', members: [], excludePieceWage: true },
});
assertEq('B5', '组②勾选 → 组内工资全为 0', [offDetail.get('r1').total, offDetail.get('r2').total], [0, 0]);
assertNear('B6', '组②勾选 → 个人产量仍保留（记录/监测照常展示）', offDetail.get('r1').detail['鲜菇采收'].qty, 50);
assertEq('B7', '组②勾选 → positionDetail 产量字段未被清零',
  offDetail.get('r1').detail['鲜菇采收'].yield, 100);

// 岗位②（鲜菇包装）只影响该岗位
const packRows = [
  mkHarvest({ id: 'p1', name: '张三', freshPackPieces: 10 }),
  mkHarvest({ id: 'p2', name: '李四', freshPackPieces: 10 }),
];
const packDetail = mod.calcHarvestGroupWageDetail(packRows, 3.5, { prices: PRICES.harvest });
assertNear('B8', '岗位②：鲜菇包装工资 0（10 件 ÷ 2 人 × 2 元）', packDetail.get('p1').detail['鲜菇包装'].wage, 0);
assertNear('B9', '岗位②：同组其他岗位（鲜菇采收）工资不受影响',
  packDetail.get('p1').detail['鲜菇采收'].wage, 175);

// 记录级判定（岗位 ∪ 组别）
assertEq('B10', '记录级①：组勾选即排除',
  mod.isRecordExcludedFromLeaderAvg(mkHarvest({ groupId: 'g3' }), PRICES, GROUPS), true);
assertEq('B11', '记录级②：组勾选即排除',
  mod.isRecordExcludedFromPieceWage(mkHarvest({ groupId: 'g2' }), PRICES, GROUPS), true);
assertEq('B12', '记录级②：岗位勾选同样排除',
  mod.isRecordExcludedFromPieceWage(mkHarvest({ position: '鲜菇包装' }), PRICES, GROUPS), true);
assertEq('B13', '记录级②：都未勾选 → 不排除',
  mod.isRecordExcludedFromPieceWage(mkHarvest({}), PRICES, GROUPS), false);

// ============ C. 班组长每日平均值：①排除 = 分子分母都排除 ============
console.log('\n=== C. 班组长每日平均值 ===');

const employees = [
  { id: 'e1', name: '张三', position: '鲜菇采收', department: '鹿茸菇生产部：四阶段', gender: '男', idCard: '110101199001011234' },
  { id: 'e2', name: '李四', position: '鲜菇采收', department: '鹿茸菇生产部：四阶段', gender: '女', idCard: '110101199001011235' },
  { id: 'e3', name: '王五', position: '鲜菇采收', department: '鹿茸菇生产部：四阶段', gender: '男', idCard: '110101199001011236' },
];
const att = [
  { id: 'a1', employeeId: 'e1', date: '2026-10-01', status: 'full', overtimeHours: 0 },
  { id: 'a2', employeeId: 'e2', date: '2026-10-01', status: 'full', overtimeHours: 0 },
  { id: 'a3', employeeId: 'e3', date: '2026-10-01', status: 'full', overtimeHours: 0 },
];
const leaderRecords = [
  mkHarvest({ id: 'lr1', name: '李四', dailyWage: 200 }),
  mkHarvest({ id: 'lr2', name: '王五', dailyWage: 400 }),
];
const leaderArgs = {
  leaderName: '张三',
  department: '鹿茸菇生产部：四阶段',
  year: 2026, month: 10,
  stageRecords: leaderRecords,
  employees,
  attendanceRecords: att,
  coefficient: 1.5,
};
const leaderNormal = mod.calcLeaderWageMonthly(leaderArgs);
assertNear('C1', '不排除：平均值 = (200+400)/2 × 1.5 = 450', leaderNormal.total, 450);

const leaderExcluded = mod.calcLeaderWageMonthly({
  ...leaderArgs,
  isExcludedFromAvg: (r) => r.name === '王五',
});
assertNear('C2', '①排除王五：平均值 = 200/1 × 1.5 = 300（分子分母同时排除）', leaderExcluded.total, 300);

const leaderAllOff = mod.calcLeaderWageMonthly({
  ...leaderArgs,
  isExcludedFromAvg: () => true,
});
assertEq('C3', '①排除全部：无计件员工 → 当日 0', leaderAllOff.total, 0);

// ============ D. 总工资核算端到端 ============
console.log('\n=== D. 总工资核算端到端 ===');

const baseParams = {
  year: 2026, month: 10,
  employees,
  attendanceRecords: att,
  stageRecords: [],
  manual: {},
  // 计件/混合核算方式才会显示计件列（与页面一致）
  modes: { 张三: 'piece', 李四: 'piece', 王五: 'piece' },
  genderOverrides: {},
  attendanceOvertimeById: new Map(),
  excludedNames: new Set(),
  teamLeader: { monitor: { coefficient: 1.1, leaders: ['张三'] }, groupLeader: { coefficient: 1.1, leaders: [] } },
  deptFilter: '',
  positionPrices: PRICES,
  harvestGroups: GROUPS,
  teamLeaderBonus: {},
  fullAttendanceSettings: {},
};

// D1：班长绩效链路 —— 王五（组 g3 ①勾选）不计入平均值
const built1 = mod.buildTotalWageRows({
  ...baseParams,
  stageRecords: [
    mkHarvest({ id: 'x1', name: '李四', groupId: 'g1', dailyWage: 200 }),
    mkHarvest({ id: 'x2', name: '王五', groupId: 'g3', dailyWage: 400 }),
  ],
});
const boss = built1.rows.find(r => r.name === '张三');
assertNear('D1', '组①人员被排除 → 班长计件工资 = 200×1.1 = 220', boss.pieceWage, 220);

// D2：组②整组不计件工资，但产量仍进入「本月计件总产量」
// 注：采收记录的「个人产量」按组内分摊（批一 ÷ 组人数），需 position = 切根分选工（个人产量岗位口径）
const built2 = mod.buildTotalWageRows({
  ...baseParams,
  teamLeader: { monitor: { coefficient: 1.1, leaders: [] }, groupLeader: { coefficient: 1.1, leaders: [] } },
  stageRecords: [
    mkHarvest({ id: 'y1', name: '李四', groupId: 'g2', position: '切根分选工', dailyWage: 500 }),
  ],
});
const li = built2.rows.find(r => r.name === '李四');
assertEq('D2', '组②勾选 → 计件工资 0', li.pieceWage, 0);
/**
 * 2026-10-25 口径更新（并发改动）：②排除的记录在**总工资核算**中不展示产量
 * （产量只保留在数据记录 / 数据监测模块），故此处期望 0。
 */
assertEq('D3', '组②勾选 → 本月计件总产量不展示（0；记录/监测仍保留）', li.monthlyPieceQty, 0);

// D4：岗位②（前段接种工）
const built3 = mod.buildTotalWageRows({
  ...baseParams,
  teamLeader: { monitor: { coefficient: 1.1, leaders: [] }, groupLeader: { coefficient: 1.1, leaders: [] } },
  stageRecords: [
    { id: 'z1', stageKey: 'phase1', year: 2026, month: 10, day: 2, name: '张三', position: '接种工', unit: '袋', quantity: 1000, dailyWage: 20, isOnLeave: false },
  ],
});
const zhang = built3.rows.find(r => r.name === '张三');
assertEq('D4', '岗位②勾选 → 前段计件工资 0', zhang.pieceWage, 0);
// 2026-10-25 口径更新：②排除的记录在总工资核算不展示产量（记录/监测仍保留）
assertEq('D5', '岗位②勾选 → 本月计件总产量不展示（0；记录/监测仍保留）', zhang.monthlyPieceQty, 0);

// D6：未勾选时口径不变（回归）
const built4 = mod.buildTotalWageRows({
  ...baseParams,
  teamLeader: { monitor: { coefficient: 1.1, leaders: [] }, groupLeader: { coefficient: 1.1, leaders: [] } },
  stageRecords: [
    { id: 'z2', stageKey: 'phase1', year: 2026, month: 10, day: 2, name: '张三', position: '装袋操作工', unit: '袋', quantity: 1000, dailyWage: 30, isOnLeave: false },
  ],
});
assertNear('D6', '未勾选 → 计件工资照常', built4.rows.find(r => r.name === '张三').pieceWage, 30);

// ============ E. 包月计时：男工 / 女工底薪 ============
console.log('\n=== E. 包月计时：男工 / 女工底薪 ===');

assertEq('E1', '基础默认底薪仍为 2800', mod.DEFAULT_BASE_SALARY, 2800);
assertEq('E2', '未设置性别底薪 → 男/女均回退 2800',
  [mod.maleBaseOf({ hourlyRate: 0, fullAttendDays: 26, baseSalaries: {} }),
   mod.femaleBaseOf({ hourlyRate: 0, fullAttendDays: 26, baseSalaries: {} })],
  [2800, 2800]);
assertEq('E3', '已设置 → 按性别取值',
  [mod.maleBaseOf({ hourlyRate: 0, fullAttendDays: 26, baseSalaries: {}, maleBaseSalary: 3200, femaleBaseSalary: 2600 }),
   mod.femaleBaseOf({ hourlyRate: 0, fullAttendDays: 26, baseSalaries: {}, maleBaseSalary: 3200, femaleBaseSalary: 2600 })],
  [3200, 2600]);
assertEq('E4', 'genderBaseOf：女 → 女工底薪；男/未知 → 男工底薪',
  [mod.genderBaseOf({ hourlyRate: 0, fullAttendDays: 26, baseSalaries: {}, maleBaseSalary: 3200, femaleBaseSalary: 2600 }, '女'),
   mod.genderBaseOf({ hourlyRate: 0, fullAttendDays: 26, baseSalaries: {}, maleBaseSalary: 3200, femaleBaseSalary: 2600 }, '男'),
   mod.genderBaseOf({ hourlyRate: 0, fullAttendDays: 26, baseSalaries: {}, maleBaseSalary: 3200, femaleBaseSalary: 2600 }, '')],
  [2600, 3200, 3200]);
assertEq('E5', 'hasGenderBaseConfigured：未设置 false / 设置后 true',
  [mod.hasGenderBaseConfigured({ hourlyRate: 0, fullAttendDays: 26, baseSalaries: {} }),
   mod.hasGenderBaseConfigured({ hourlyRate: 0, fullAttendDays: 26, baseSalaries: {}, femaleBaseSalary: 2600 })],
  [false, true]);

const timedEmployees = [
  { id: 'e1', name: '张三', department: '鹿茸菇生产部：四阶段', gender: '男' },
  { id: 'e2', name: '李四', department: '鹿茸菇生产部：四阶段', gender: '女' },
];
const timedAtt = [
  { id: 'ta1', employeeId: 'e1', date: '2026-10-01', status: 'full', overtimeHours: 0 },
  { id: 'ta2', employeeId: 'e1', date: '2026-10-02', status: 'full', overtimeHours: 0 },
  { id: 'ta3', employeeId: 'e2', date: '2026-10-01', status: 'full', overtimeHours: 0 },
  { id: 'ta4', employeeId: 'e2', date: '2026-10-02', status: 'full', overtimeHours: 0 },
];
const timedRows = [{ name: '张三', mode: 'time' }, { name: '李四', mode: 'time' }];
const settingsGender = {
  hourlyRate: 0, fullAttendDays: 26, baseSalaries: {},
  maleBaseSalary: 3200, femaleBaseSalary: 2600,
};
const tr = mod.computeTimedCalc({
  year: 2026, month: 10, rows: timedRows, employees: timedEmployees,
  attendanceRecords: timedAtt, settings: settingsGender, configs: {},
});
const zs = tr.find(r => r.name === '张三');
const ls = tr.find(r => r.name === '李四');
assertEq('E6', '性别带入结果（供界面提示来源）', [zs.gender, ls.gender], ['男', '女']);
assertNear('E7', '男工自动底薪 3200', zs.baseSalary, 3200);
assertNear('E8', '女工自动底薪 2600', ls.baseSalary, 2600);
assertNear('E9', '出勤工资 = 3200 ÷ 26 × 2', zs.attendPay, (3200 / 26) * 2);
assertNear('E10', '出勤工资 = 2600 ÷ 26 × 2', ls.attendPay, (2600 / 26) * 2);

const trManual = mod.computeTimedCalc({
  year: 2026, month: 10, rows: timedRows, employees: timedEmployees,
  attendanceRecords: timedAtt,
  settings: { ...settingsGender, baseSalaries: { 张三: 4000, 李四: 0 } },
  configs: {},
});
assertNear('E11', '手动底薪优先于性别默认（张三 4000）', trManual.find(r => r.name === '张三').baseSalary, 4000);
assertNear('E12', '显式填 0 仍然生效（不回落默认）', trManual.find(r => r.name === '李四').baseSalary, 0);

const trNoGender = mod.computeTimedCalc({
  year: 2026, month: 10, rows: timedRows, employees: timedEmployees,
  attendanceRecords: timedAtt, settings: { hourlyRate: 0, fullAttendDays: 26, baseSalaries: {} }, configs: {},
});
assertNear('E13', '未设置性别底薪 → 仍回退 2800（旧口径不变）', trNoGender.find(r => r.name === '张三').baseSalary, 2800);

// loadTimedSettings：区分「未设置」与「显式 0」
memStore.clear();
assertEq('E14', 'loadTimedSettings：无性别底薪 → 字段为 undefined（不污染旧数据）',
  [mod.loadTimedSettings().maleBaseSalary, mod.loadTimedSettings().femaleBaseSalary],
  [undefined, undefined]);
assert('E15', 'loadTimedSettings 源码保留 undefined 语义（不把默认值写死进设置）',
  /maleBaseSalary: num\(raw\.maleBaseSalary\)/.test(read('src/pages/TotalWagePage/timedCalc.ts')),
  'loadTimedSettings 未区分未设置');

// ============ F. UI / 源码接线 ============
console.log('\n=== F. UI / 源码接线 ===');

const stageSrc = read('src/data/stagePiecework.ts');
assert('F1', 'IPositionPrice 新增两个排除字段',
  /excludeLeaderAvg\?:\s*boolean/.test(stageSrc) && /excludePieceWage\?:\s*boolean/.test(stageSrc), '缺少字段');
assert('F2', 'IHarvestGroup 新增两个排除字段',
  /isException\?: boolean;[\s\S]{0,900}excludeLeaderAvg\?: boolean;[\s\S]{0,900}excludePieceWage\?: boolean/.test(stageSrc),
  '组别字段缺失');
assert('F3', 'calcHarvestGroupWageDetail 支持组级排除',
  /groupExcluded \|\| isPositionExcludedFromPieceWage/.test(stageSrc), '未接入组级排除');

const priceUi = read('src/pages/StageProductionPage/sections/PositionPriceSettings.tsx');
assert('F4', '岗位单价设置新增「①平均值 / ②计件工资」两列',
  priceUi.includes('①平均值') && priceUi.includes('②计件工资'), '表头缺失');
assert('F5', '岗位单价设置两列可单选（独立 Checkbox）',
  (priceUi.match(/excludeLeaderAvg/g) || []).length >= 2 && (priceUi.match(/excludePieceWage/g) || []).length >= 2,
  '勾选未接线');
assert('F6', '岗位单价设置补充口径说明',
  priceUi.includes('不参与工资核算（2026-10-24 新增'), '缺少说明');

const harvestUi = read('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');
assert('F7', '后段组别配置新增两项勾选',
  harvestUi.includes('① 不参与班组长每日平均值工资计算') && harvestUi.includes('② 不参与本人计件工资计算'),
  '组别勾选缺失');
assert('F8', '组头像显示「不参与工资核算」标记',
  harvestUi.includes('不参与工资核算') && harvestUi.includes('不参与计件工资'), '缺少标记');
assert('F9', '鲜菇采收页工资展示按排除口径归零',
  /displayWageOf/.test(harvestUi) && harvestUi.includes('isRecordExcludedFromPieceWage'), '未接线 displayWageOf');

const summarySrc = read('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
assert('F10', '月度计件预览总表：班组长行接入排除判定',
  /isExcludedFromAvg/.test(summarySrc) && summarySrc.includes('isRecordExcludedFromLeaderAvg'), '未接入');
assert('F11', '月度计件预览总表：②人员当日工资按 0 展示（产量保留）',
  /wageOfRecord/.test(summarySrc), '未接入 wageOfRecord');

const totalSrc = read('src/pages/TotalWagePage/totalWageCalc.ts');
// 2026-11-24 修订：班组长金额改为「先取每日明细、再剔除强制设定日」后求和，
// 调用点从 2 处变为 3 处（班长 / 小组长 / 班组长日），断言放宽为 ≥2。
assert('F12', '总工资核算：班组长计算传入排除判定',
  (totalSrc.match(/isExcludedFromAvg: excludedFromAvg/g) || []).length >= 2, '班长/小组长/班组长日 未全部接入');
assert('F13', '总工资核算：计件/移库金额按记录排除兜底',
  /const wageOff = excludedFromPieceWage\(r\)/.test(totalSrc) && /if \(!wageOff\) cur\.wage \+= n\(r\.dailyWage\)/.test(totalSrc),
  '汇总未兜底');

const timedUi = read('src/pages/TotalWagePage/MonthlyTimedCalcPage.tsx');
assert('F14', '包月计时页新增男工底薪 / 女工底薪输入',
  timedUi.includes('男工底薪') && timedUi.includes('女工底薪') && timedUi.includes('timed-male-base-salary'),
  '缺少输入框');
assert('F15', '底薪列按性别自动提示并可手动调整、清空恢复默认',
  timedUi.includes('resetBaseSalary') && timedUi.includes('genderBaseOf'), '未接线');
assert('F16', '接管判定包含性别底薪',
  timedUi.includes('hasGenderBaseConfigured') && read('src/pages/TotalWagePage/TotalWagePage.tsx').includes('hasGenderBaseConfigured'),
  '过滤条件未更新');

// ============ 结果 ============
const pass = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id.padEnd(4)} ${r.name}${r.pass ? '' : ` —— ${r.detail}`}`);
}
console.log(`\n===== 结果：${pass} 通过 / ${failed.length} 失败 =====`);
if (failed.length > 0) {
  console.log(`失败项：${failed.map((r) => r.id).join(', ')}`);
  process.exitCode = 1;
}
