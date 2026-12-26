/**
 * QA 交叉验证：2026-10-14 鹿茸菇生产部优化迭代（绩效设置 / 班组长 / 自定义列 / 绩效考核扣除）
 *
 * 覆盖需求：
 *   1、节假日绩效（按天累计，节假日期间出勤即得）；
 *   2、满勤判定（集体停产日不计违规；非停产日请假/调休/半天/缺勤每次 −50 元，>2 次归 0）；
 *   3③、班/组长（前提当日出勤/半天；工资 = 本部门当日计件员工平均日工资 × 系数，不含本人）；
 *   4①、月度预览总表班组长行与总工资核算同源；
 *   4②、自定义列（默认不计入合计，勾选后参与加减）；
 *   4③、绩效考核文字识别（模板解析 + 可累积 + 备忘录幂等条目）。
 *
 * 方法：esbuild 打包真实实现做交叉验证（buildSync，Windows 下不调 node_modules/.bin）
 *       + 关键接线点 Grep 落盘核验。
 */
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const entry = path.join(__dirname, 'qa-1014-perf-iteration-entry.ts');
const outfile = path.join(__dirname, 'qa-1014-perf-iteration-bundle.cjs');

esbuild.buildSync({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(__dirname, '..', 'src') },
  logLevel: 'silent',
});

const {
  calcHolidayBonus, calcFullAttendance, hasHolidayConfig, hasFullAttendanceConfig,
  holidayDaySet, productionStageOf,
  FULL_ATTENDANCE_DEFAULT_BASE, FULL_ATTENDANCE_DEDUCT_PER_TIME, FULL_ATTENDANCE_MAX_VIOLATIONS,
  VIOLATION_STATUSES,
  parseDeductionLine, parseDeductionText, applyParsedDeductions, getPerfDeduction, deductionMemoContent,
  sumIncludedCustomColumns, getWageCustomValue, setWageCustomValue,
  calcLeaderWageMonthly,
  TEAM_LEADER_CHANGED_EVENT, DEFAULT_GROUP_LEADER_COEFFICIENT,
} = require(outfile);

let pass = 0, fail = 0;
function assert(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { pass++; console.log(`  ✓ ${name}  (actual=${JSON.stringify(actual)})`); }
  else { fail++; console.error(`  ✗ ${name}  expected=${JSON.stringify(expected)} actual=${JSON.stringify(actual)}`); }
}
function assertTrue(name, cond) { assert(name, !!cond, true); }
const src = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

// ============================================================
console.log('\n[A] 节假日绩效（按天累计：节假日期间出勤即得）');
const holiday1 = { ranges: [{ start: 1, end: 3 }], amountPerDay: 100 };
// 1 号 full、2 号 half、3 号调休 → 计 2 天
const dayStatusA = new Map([[1, 'full'], [2, 'half'], [3, 'rest'], [4, 'full']]);
assert('A1 节假日区间 1~3/金额 100：出勤 full+half 计 2 天 = 200', calcHolidayBonus(holiday1, dayStatusA), 200);
assert('A2 holidayDaySet 展开 1~3', Array.from(holidayDaySet(holiday1).values()).sort((a, b) => a - b), [1, 2, 3]);
assert('A3 非节假日（4 号）出勤不计入', calcHolidayBonus({ ranges: [{ start: 1, end: 3 }], amountPerDay: 100 }, new Map([[4, 'full']])), 0);
assert('A4 多段区间 [1,2]+[5,5] 金额 50：1/2/5 全出勤 = 150',
  calcHolidayBonus({ ranges: [{ start: 1, end: 2 }, { start: 5, end: 5 }], amountPerDay: 50 },
    new Map([[1, 'full'], [2, 'full'], [5, 'full']])), 150);
assert('A5 未配置节假日 → hasHolidayConfig=false', hasHolidayConfig(undefined), false);
assert('A6 区间有但金额 0 → hasHolidayConfig=false（回退手填值）', hasHolidayConfig({ ranges: [{ start: 1, end: 3 }], amountPerDay: 0 }), false);
assert('A7 无配置时计算值恒为 0', calcHolidayBonus(undefined, new Map([[1, 'full']])), 0);

// ============================================================
console.log('\n[B] 满勤判定（集体停产日不计违规；每次 −50；>2 次归 0）');
assert('B1 常量口径：基准 100 / 每次 50 / 上限 2',
  [FULL_ATTENDANCE_DEFAULT_BASE, FULL_ATTENDANCE_DEDUCT_PER_TIME, FULL_ATTENDANCE_MAX_VIOLATIONS], [100, 50, 2]);
assert('B2 违规状态集合 = 请假/调休/半天/缺勤',
  VIOLATION_STATUSES.slice().sort(), ['absent', 'half', 'leave', 'rest'].sort());
const fa = { baseAmount: 100 };
assert('B3 无违规 → 100', calcFullAttendance(fa, [], new Map([[1, 'full'], [2, 'full']])), { bonus: 100, violations: 0 });
assert('B4 违规 1 次（请假）→ 100−50 = 50', calcFullAttendance(fa, [], new Map([[1, 'leave'], [2, 'full']])), { bonus: 50, violations: 1 });
assert('B5 违规 2 次（调休+半天）→ 100−100 = 0', calcFullAttendance(fa, [], new Map([[1, 'rest'], [2, 'half']])), { bonus: 0, violations: 2 });
assert('B6 违规 3 次 → 超过 2 次，全勤奖励直接 0', calcFullAttendance(fa, [], new Map([[1, 'rest'], [2, 'half'], [3, 'absent']])), { bonus: 0, violations: 3 });
assert('B7 集体停产日的请假不计违规（10 号停产 = leave）→ 仍 100',
  calcFullAttendance(fa, [10], new Map([[10, 'leave'], [1, 'full']])), { bonus: 100, violations: 0 });
assert('B8 停产日不计 + 非停产日 2 次违规 → 0',
  calcFullAttendance(fa, [10], new Map([[10, 'leave'], [1, 'rest'], [2, 'half']])), { bonus: 0, violations: 2 });
assert('B9 全 0 场景：无任何考勤记录 → 违规 0（休息日不误判）', calcFullAttendance(fa, [], new Map()), { bonus: 100, violations: 0 });
assert('B10 未配置 baseAmount 时回退默认 100', calcFullAttendance(undefined, [], new Map([[1, 'full']])), { bonus: 100, violations: 0 });
assert('B11 hasFullAttendanceConfig(无设置, 无停产日)=false', hasFullAttendanceConfig(undefined, []), false);
assert('B12 hasFullAttendanceConfig(有设置)=true', hasFullAttendanceConfig(fa, []), true);
assert('B13 hasFullAttendanceConfig(无设置, 有停产日)=true', hasFullAttendanceConfig(undefined, [10]), true);

// ============================================================
console.log('\n[C] 阶段归口 productionStageOf（集体停产日期 / 班组长阶段匹配）');
assert('C1 「鹿茸菇生产部：四阶段」→「四阶段」', productionStageOf('鹿茸菇生产部：四阶段'), '四阶段');
assert('C2 无冒号部门原样返回', productionStageOf('鹿茸菇生产部'), '鹿茸菇生产部');
assert('C3 空部门 → 空串', productionStageOf(''), '');
assert('C4 冒号后为空 → 取冒号前', productionStageOf('鹿茸菇生产部：'), '鹿茸菇生产部');
assert('C5 双孢菇部门：一阶段 → 一阶段', productionStageOf('双孢菇生产部：一阶段'), '一阶段');

// ============================================================
console.log('\n[D] 绩效考核扣除（文字识别模板解析 + 可累积）');
const d1 = parseDeductionLine('2026/10/14；张三、李四、王五；扣除绩效50元/人');
assert('D1 模板①「元/人」 解析出 3 人 × 50',
  d1 && { date: d1.date, monthKey: d1.monthKey, items: d1.items },
  { date: '2026-10-14', monthKey: '2026-10', items: [{ name: '张三', amount: 50 }, { name: '李四', amount: 50 }, { name: '王五', amount: 50 }] });
const d2 = parseDeductionLine('2026/10/14；张三扣除绩效50元、李四扣除绩效30元、王五扣除绩效20元');
assert('D2 模板②「逐人金额」 解析正确', d2 && d2.items,
  [{ name: '张三', amount: 50 }, { name: '李四', amount: 30 }, { name: '王五', amount: 20 }]);
const d3 = parseDeductionLine('张三扣除绩效50元');
assertTrue('D3 无日期 → error', d3 && d3.error && d3.error.includes('日期'));
const d4 = parseDeductionLine('2026/10/14；张三；扣除绩效0元');
assertTrue('D4 金额 0 → 不产生扣款项', d4 && d4.items.length === 0 && !!d4.error);
const dText = parseDeductionText('2026/10/14；张三、李四；扣除绩效50元/人\n\n乱写一行\n2026/10/15；王五扣除绩效20元');
assert('D5 多行文本：空行被跳过，不可解析行保留并带 error（供弹窗预览提示）',
  dText.map((l) => ({ date: l.date, hasError: !!l.error })),
  [{ date: '2026-10-14', hasError: false }, { date: '', hasError: true }, { date: '2026-10-15', hasError: false }]);
assert('D5b 不可解析行不计入应用（appliedLines=2）', applyParsedDeductions({}, dText).appliedLines, 2);

const r1 = applyParsedDeductions({}, dText);
assert('D6 首次应用：3 人 3 条明细，累积总额 120',
  [r1.appliedLines, r1.store['2026-10'].张三.total, r1.store['2026-10'].李四.total, r1.store['2026-10'].王五.total],
  [2, 50, 50, 20]);
const r2 = applyParsedDeductions(r1.store, dText);
assert('D7 二次累积（可累积扣除）：张三 50→100 / 王五 20→40',
  [r2.store['2026-10'].张三.total, r2.store['2026-10'].王五.total, r2.store['2026-10'].李四.entries.length],
  [100, 40, 2]);
assert('D8 累积增量 delta 正确（张三 +50）',
  r2.deltas.filter((d) => d.name === '张三').map((d) => [d.delta, d.total]), [[50, 100]]);
assert('D9 不可变：原 store 未被就地修改', r1.store['2026-10'].张三.total, 50);
assert('D10 getPerfDeduction 缺失归 0', getPerfDeduction(r2.store, '2026-11', '张三'), 0);
assert('D11 备忘录条目文案（幂等匹配用）', deductionMemoContent('2026-10', '张三'), '绩效考核累积扣除｜2026-10｜张三');

// ============================================================
console.log('\n[E] 总工资核算自定义列（默认不计入合计）');
const cols = [
  { id: 'c1', name: '补贴A', includeInTotal: true },
  { id: 'c2', name: '仅展示B', includeInTotal: false },
  { id: 'c3', name: '处罚C', includeInTotal: true, subtract: true },
];
const vStore = { '2026-10': { 张三: { c1: 100, c2: 999, c3: 30 } } };
assert('E1 仅「计入合计」的列参与求和，减项生效 → 100−30 = 70',
  sumIncludedCustomColumns(cols, vStore, '2026-10', '张三'), 70);
assert('E2 未勾选列（999）不计入', sumIncludedCustomColumns(cols, { '2026-10': { 张三: { c1: 0, c2: 999, c3: 0 } } }, '2026-10', '张三'), 0);
assert('E3 getWageCustomValue 缺失归 0', getWageCustomValue(vStore, '2026-10', '李四', 'c1'), 0);
const v2 = setWageCustomValue(vStore, '2026-10', '李四', 'c1', 12.5);
assert('E4 setWageCustomValue 不可变更新（原对象不变）', vStore['2026-10'].李四, undefined);
assert('E5 setWageCustomValue 新值写入', getWageCustomValue(v2, '2026-10', '李四', 'c1'), 12.5);

// ============================================================
console.log('\n[F] 班/组长工资（前提当日出勤/半天；本部门当日计件平均 × 系数，不含本人）');
const employees = [
  { id: 'e1', name: '赵班长', department: '鹿茸菇生产部：一阶段' },
  { id: 'e2', name: '张三', department: '鹿茸菇生产部：一阶段' },
  { id: 'e3', name: '李四', department: '鹿茸菇生产部：一阶段' },
  { id: 'e4', name: '王五', department: '鹿茸菇生产部：二阶段' },
];
const attendance = [
  { employeeId: 'e1', date: '2026-10-01', status: 'full' },
  { employeeId: 'e1', date: '2026-10-02', status: 'rest' },   // 调休 → 不算出勤，当日为 0
  { employeeId: 'e1', date: '2026-10-03', status: 'half' },   // 半天 → 满足前提
];
const rec = (day, name, dailyWage, stageKey) => ({ year: 2026, month: 10, day, name, dailyWage, stageKey, position: '装袋工' });
const stageRecords = [
  rec(1, '张三', 100, 'phase1'), rec(1, '李四', 100, 'phase1'),
  rec(1, '王五', 500, 'phase2'),                 // 他部门，不应计入
  rec(2, '张三', 200, 'phase1'),                 // 本人当日调休，不计
  rec(3, '张三', 300, 'phase1'), rec(3, '李四', 300, 'phase1'),
  rec(4, '张三', 400, 'phase1'),                 // 本人当日无考勤 → 不计
];
const lead = calcLeaderWageMonthly({
  leaderName: '赵班长', department: '鹿茸菇生产部：一阶段',
  year: 2026, month: 10, stageRecords, employees, attendanceRecords: attendance,
  coefficient: 1.1,
});
assert('F1 每日工资：1 号 (100+100)/2×1.1 = 110；3 号 (300+300)/2×1.1 = 330',
  Array.from(lead.daily.entries()).sort((a, b) => a[0] - b[0]), [[1, 110], [3, 330]]);
assert('F2 合计 440（2 号调休 / 4 号无考勤均不计）', lead.total, 440);
assert('F3 他部门（二阶段 500 元）不计入平均', lead.daily.get(1), 110);
const noAttend = calcLeaderWageMonthly({
  leaderName: '张三', department: '鹿茸菇生产部：一阶段',
  year: 2026, month: 10, stageRecords, employees, attendanceRecords: [], coefficient: 1.1,
});
assert('F4 全月无出勤 → 0（前提不满足）', [noAttend.daily.size, noAttend.total], [0, 0]);
const noPiece = calcLeaderWageMonthly({
  leaderName: '赵班长', department: '鹿茸菇生产部：一阶段',
  year: 2026, month: 10, stageRecords: [], employees, attendanceRecords: attendance, coefficient: 1.1,
});
assert('F5 当日部门无计件员工 → 0（除零保护）', [noPiece.daily.size, noPiece.total], [0, 0]);
const selfOnly = calcLeaderWageMonthly({
  leaderName: '赵班长', department: '鹿茸菇生产部：一阶段',
  year: 2026, month: 10,
  stageRecords: [rec(1, '赵班长', 999, 'phase1')],   // 只有本人计件 → 不含本人 → 无平均
  employees, attendanceRecords: attendance, coefficient: 1.1,
});
assert('F6 排除本人：仅本人有计件时 → 0', selfOnly.total, 0);
assert('F7 小组长默认系数 1.1', DEFAULT_GROUP_LEADER_COEFFICIENT, 1.1);
assert('F8 班/组长设置变更事件名', TEAM_LEADER_CHANGED_EVENT, 'mogu-team-leader-change');

// ============================================================
console.log('\n[G] 备份登记与合并白名单（Grep 落盘核验）');
const bak = src('src/services/userDataBackup.ts');
assertTrue('G1 BACKUP_ITEMS 登记 perf_holiday_settings', bak.includes("dataType: 'perf_holiday_settings'"));
assertTrue('G2 BACKUP_ITEMS 登记 perf_full_attendance_settings', bak.includes("dataType: 'perf_full_attendance_settings'"));
assertTrue('G3 BACKUP_ITEMS 登记 perf_stop_dates', bak.includes("dataType: 'perf_stop_dates'"));
assertTrue('G4 BACKUP_ITEMS 登记 perf_deduction_records', bak.includes("dataType: 'perf_deduction_records'"));
assertTrue('G5 BACKUP_ITEMS 登记 total_wage_custom_columns', bak.includes("dataType: 'total_wage_custom_columns'"));
assertTrue('G6 BACKUP_ITEMS 登记 total_wage_custom_col_values', bak.includes("dataType: 'total_wage_custom_col_values'"));
assertTrue('G7 新增项全部为 localStorage / user 作用域',
  bak.split('\n').filter((l) => /dataType: '(perf_|total_wage_custom_)/.test(l)).every((l) => l.includes("storage: 'localstorage'") && l.includes("localStorageScope: 'user'") && l.includes('isSettings: true')));
const mergeableBlock = bak.slice(
  bak.indexOf('const MERGEABLE_RECORD_DATA_TYPES = new Set<string>(['),
  bak.indexOf(']);', bak.indexOf('const MERGEABLE_RECORD_DATA_TYPES = new Set<string>([')),
);
assertTrue('G8 白名单含 perf_deduction_records（用户录入数据本地优先合并）', mergeableBlock.includes("'perf_deduction_records'"));
assertTrue('G9 白名单含 total_wage_custom_col_values', mergeableBlock.includes("'total_wage_custom_col_values'"));
assertTrue('G10 白名单不含 perf_holiday_settings（纯配置以服务器为准）', !mergeableBlock.includes("'perf_holiday_settings'"));
assertTrue('G11 白名单不含 total_wage_custom_columns（列定义为配置）', !mergeableBlock.includes("'total_wage_custom_columns'"));
assertTrue('G12 DATA_TYPE_LABELS 有待完成任务备忘录中文标签', bak.includes("perf_deduction_records: '绩效考核扣除记录'"));
assertTrue('G13 RESTORE_LABELS 同步新增中文标签', (bak.match(/perf_holiday_settings: '节假日绩效设置'/g) || []).length >= 2);
const uss = src('src/services/userScopedStorage.ts');
assertTrue('G14 USER_SCOPED_KEYS 登记 6 个新键',
  ['perf_holiday_settings', 'perf_full_attendance_settings', 'perf_stop_dates', 'perf_deduction_records', 'total_wage_custom_columns', 'total_wage_custom_col_values']
    .every((k) => uss.includes(`'${k}'`)));

// ============================================================
console.log('\n[H] 组件层接线核验（Grep 落盘核验）');
const mst = src('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
assertTrue('H1 月度总表计算班/组长行（computeLeaderRows）', mst.includes('computeLeaderRows'));
assertTrue('H2 第一~三阶段与鲜菇采收页签均传入 leaderRows', (mst.match(/leaderRows=\{leaderRows\}/g) || []).length >= 2);
assertTrue('H3 表尾渲染班/组长行', (mst.match(/leaderRows\.map\(\(lr, i\)/g) || []).length >= 2);
assertTrue('H4 合计工资含班/组长工资', mst.includes('grandWage + leaderWageTotal'));
assertTrue('H5 导出同步追加班/组长行', (mst.match(/leaderRows\.forEach\(\(lr, i\)/g) || []).length >= 2);
assertTrue('H6 监听班/组长设置变更事件实时刷新', mst.includes("window.addEventListener(TEAM_LEADER_CHANGED_EVENT, reload)"));
assertTrue('H7 烘干包装/鲜菇包装不显示班/组长行（leaderStageOf 对其它阶段返回 \'\'）', mst.includes("default: return '';"));

const twc = src('src/pages/TotalWagePage/totalWageCalc.ts');
assertTrue('H8 鹿茸菇合计工资含自定义列并减绩效考核扣除', twc.includes('+ customIncluded - perfDeduction'));
assertTrue('H9 班组长列 = 班长 + 小组长两套名单两系数',
  twc.includes('teamLeader.monitor.leaders.includes(name)') && twc.includes('teamLeader.groupLeader.leaders.includes(name)'));
assertTrue('H10 个人产量口径仅「切根分选工」', twc.includes("const PERSONAL_QTY_POSITION = '切根分选工'"));
assertTrue('H11 有配置用自动值、无配置回退手填值',
  twc.includes('hasHolidayConfig(holidaySetting)') && twc.includes('hasFullAttendanceConfig(faSetting, stopDays)'));

const twp = src('src/pages/TotalWagePage/TotalWagePage.tsx');
assertTrue('H12 总工资核算页挂载三个新弹窗（绩效设置 / 绩效考核 / 备忘录）',
  twp.includes('<PerformanceSettingsDialog') && twp.includes('<PerfDeductionDialog') && twp.includes('<TaskMemoDialog'));
assertTrue('H13 列设置弹窗支持自定义列（受控 props + 页面持久化）',
  src('src/pages/TotalWagePage/ColumnSettingsDialog.tsx').includes('IWageCustomColumn') &&
  twp.includes('saveWageCustomColumns') && twp.includes('onCustomColumnsChange={handleCustomColumnsChange}'));

const sp = src('src/data/stagePiecework.ts');
assertTrue('H14 保存班/组长设置时广播变更事件', sp.includes('window.dispatchEvent(new CustomEvent(TEAM_LEADER_CHANGED_EVENT))'));
assertTrue('H15 班/组长设置为两套名单（monitor / groupLeader）', sp.includes('groupLeader: normalizeRoleSetting'));

const pps = src('src/pages/StageProductionPage/sections/PositionPriceSettings.tsx');
assertTrue('H16 岗位/单价设置页提供班长/小组长双栏设置',
  pps.includes("handleRoleCoefChange('monitor'") && pps.includes("handleRoleLeadersChange('groupLeader'"));

console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
process.exit(fail > 0 ? 1 : 0);
