/**
 * QA：计件「检测计件」全分区通用化（2026-11-13）
 *
 * 需求：该功能原先只有后段「鲜菇采收计件」有，要求每个计件模块都有。
 * 实现：新建与分区无关的纯函数 `checkStagePiecework`，由 StagePieceworkTable 接入，
 *       覆盖 第一/二/三阶段、烘干包装、鲜菇包装、自定义分区（采收保留专用实现）。
 *
 * D~N 组用 esbuild 打包**生产代码**实测，不复制业务逻辑。
 */
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');
const os = require('os');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const fails = [];

function assert(id, desc, ok, extra) {
  if (ok) { pass++; return; }
  fails.push(`${id} ${desc}${extra ? ` → ${extra}` : ''}`);
}
function assertEq(id, desc, actual, expected) {
  assert(id, `${desc}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`, actual === expected);
}

// ===== 生产函数装载 =====
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
global.window = global.window || { dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {} };

const bundle = path.join(os.tmpdir(), 'qa-1113-stage-check.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/services/stagePieceCheck.ts')],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'error',
});
const svc = require(bundle);

// ===== 造数据 =====
const emp = (id, name, position, extra = {}) => ({
  id, name, position, gender: '男', phone: '', idCard: '', age: 30,
  department: '生产部', supervisor: '', hireDate: '2026-01-01', education: '',
  address: '', householdAddress: '', bankAccount: '', bankName: '',
  emergencyContact: '', emergencyPhone: '', isRegularEmployee: true,
  resignationProcessStatus: '未办理', attendanceMachineStatus: '已录入',
  clockInStart: '', clockInEnd: '', remarks: '',
  ...extra,
});

const employees = [
  emp('e1', '张三', '装袋工'),
  emp('e2', '李四', '装袋操作工'),      // 与配置「装袋工」核心词匹配
  emp('e3', '王五', '铲车司机'),        // 与配置「铲车工」核心词匹配
  emp('e4', '赵六', '包装工'),
  emp('e5', '钱七', '装袋工', { resignationDate: '2026-10-01' }), // 已离职
  emp('e6', '孙八', '装袋工'),
  emp('e7', '周九', '装袋工'),
  emp('e8', '吴十', '装袋工'),
];

const att = (employeeId, status) => ({ employeeId, date: '2026-11-13', status, overtimeHours: 0 });
const attendanceRecords = [
  att('e1', 'full'),      // 出勤 + 有产量  → 正常
  att('e2', 'full'),      // 出勤 + 无产量  → ① 命中
  att('e3', 'full'),      // 出勤 + 无记录  → ① 命中
  att('e4', 'leave'),     // 请假 + 有产量  → ② 命中
  att('e6', 'rest'),      // 调休 + 有产量  → ② 命中
  att('e7', 'full'),      // 出勤 + 有产量  → 正常
  att('e8', 'half'),      // 半天 + 无记录  → ① 命中（半天也算出勤）
  // e5 已离职；「吴十」之外不加考勤记录者用于「无考勤记录」
];

const rec = (id, name, position, quantity, dailyWage, extra = {}) => ({
  id, stageKey: 'phase1', year: 2026, month: 11, day: 13, seq: 1,
  name, position, quantity, unit: '袋', dailyWage, ...extra,
});

const records = [
  rec('r1', '张三', '装袋工', 1200, 240),          // 有产量
  rec('r2', '李四', '装袋工', 0, 0),                // 有行无产量
  rec('r3', '王五', '铲车工', 0, 0),
  rec('r4', '赵六', '包装工', 500, 100),            // 请假却有产量
  rec('r5', '孙八', '装袋工', 300, 60),             // 调休却有产量
  rec('r6', '周九', '装袋工', 800, 160),
  rec('r7', '外协甲', '装袋工', 200, 40),           // 档案无此人
  rec('r8', '钱七', '装袋工', 100, 20),             // 已离职
  rec('r9', '', '装袋工', 99, 99),                  // 空名占位行 → 忽略
  rec('r10', '张三', '辅助工', 0, 0),               // 同人第二行（同为 0）
  // 其他分区记录：不应混入
  { ...rec('x1', '张三', '装袋工', 1, 1), stageKey: 'phase2' },
  { ...rec('x2', '张三', '装袋工', 1, 1), day: 12 },
];

const positions = [
  { id: 'p1', name: '装袋工', price: 0.2, unit: '袋', perfBonus: 0, defaultWorkers: ['吴十'] },
  { id: 'p2', name: '铲车工', price: 5, unit: '框', perfBonus: 0 },
  { id: 'p3', name: '包装工', price: 0.2, unit: '件', perfBonus: 0 },
];

const run = (over = {}) => svc.checkStagePiecework({
  stageKey: 'phase1',
  stageLabel: '第一阶段计件',
  year: 2026, month: 11, day: 13,
  employees, attendanceRecords, records, positions,
  ...over,
});

// ===== A. 导出与基本结构 =====
assert('A1', '导出 checkStagePiecework', typeof svc.checkStagePiecework === 'function');
assert('A2', '导出 matchesStagePosition', typeof svc.matchesStagePosition === 'function');

const base = run();
assert('A3', '返回结果含两份名单', Array.isArray(base.attendedNoYield) && Array.isArray(base.absentWithYield));
assertEq('A4', '日期回填', base.dateKey, '2026-11-13');
assertEq('A5', '分区名称回填', base.stageLabel, '第一阶段计件');
assertEq('A6', '参与人数（按姓名去重，忽略空名）', base.participantCount, 8);

// ===== B. ① 已出勤但无产量 =====
const noYieldNames = base.attendedNoYield.map((h) => h.name).sort();
assertEq('B1', '① 命中名单', noYieldNames.join(','), '吴十,李四,王五');
assert('B2', '① 不包含有产量的人', !base.attendedNoYield.some((h) => h.name === '张三' || h.name === '周九'));
assert('B3', '① 不包含未出勤的人（赵六请假、孙八调休）', !base.attendedNoYield.some((h) => h.name === '赵六' || h.name === '孙八'));
const li4 = base.attendedNoYield.find((h) => h.name === '李四');
assertEq('B4', '① 有行无产量 → 备注「有计件行」', li4.note, '当日有计件行，但产量与工资均为 0');
const wang5 = base.attendedNoYield.find((h) => h.name === '王五');
assertEq('B5', '① 有行但 0 产量 → 备注「有计件行」', wang5.note, '当日有计件行，但产量与工资均为 0');
const wu10a = base.attendedNoYield.find((h) => h.name === '吴十');
assertEq('B6', '① 半天算出勤', wu10a && wu10a.attendanceLabel, '半天');
assertEq('B7', '① 明细为空（无产量）', li4 && li4.breakdown.length, 0);
assertEq('B8', '① 产量工资为 0', li4 && (li4.totalQty + li4.dailyWage), 0);

// ===== C. ② 未出勤但有产量 =====
const withYieldNames = base.absentWithYield.map((h) => h.name).sort();
assertEq('C1', '② 命中名单', withYieldNames.join(','), '外协甲,孙八,赵六');
const zhao4 = base.absentWithYield.find((h) => h.name === '赵六');
assertEq('C2', '② 请假文案', zhao4 && zhao4.attendanceLabel, '请假');
assertEq('C3', '② 产量正确', zhao4 && zhao4.totalQty, 500);
assertEq('C4', '② 工资正确', zhao4 && zhao4.dailyWage, 100);
const sun8b = base.absentWithYield.find((h) => h.name === '孙八');
assertEq('C5', '② 调休文案', sun8b && sun8b.attendanceLabel, '调休');
assert('C6', '② 不包含出勤且有产量的人', !base.absentWithYield.some((h) => h.name === '张三' || h.name === '周九'));
assertEq('C7', '② 计件岗位回填', zhao4 && zhao4.positions.join(','), '包装工');

// ===== D. 档案缺失 / 不在职 =====
assertEq('D1', '档案查无此人计数', base.noArchiveCount, 1);
const wai = base.absentWithYield.find((h) => h.name === '外协甲');
assertEq('D2', '档案缺失走「无考勤记录」', wai && wai.attendanceLabel, '无考勤记录');
assertEq('D3', '档案缺失备注', wai && wai.note, '人员档案中查无此姓名');
assertEq('D4', '离职者计入 skipped', base.skippedInactiveCount, 1);
assert('D5', '离职者不进名单', !base.absentWithYield.some((h) => h.name === '钱七'));

// ===== E. 岗位匹配口径 =====
assert('E1', '精确匹配', svc.matchesStagePosition('装袋工', '装袋工'));
assert('E2', '核心词匹配：装袋工 ↔ 装袋操作工', svc.matchesStagePosition('装袋操作工', '装袋工'));
assert('E3', '核心词匹配：铲车司机 ↔ 铲车工', svc.matchesStagePosition('铲车司机', '铲车工'));
assert('E4', '包含匹配', svc.matchesStagePosition('鲜菇包装一组', '鲜菇包装'));
assert('E5', '无关岗位不匹配', !svc.matchesStagePosition('包装工', '装袋工'));
assertEq('E6', '空岗位不匹配', svc.matchesStagePosition('', '装袋工'), false);
// 吴十 档案岗位=装袋工 且在该岗位 defaultWorkers，应进入比对基数
const wu10 = base.attendedNoYield.find((h) => h.name === '吴十');
assertEq('E7', '默认人员名单内且半天出勤 → ① 命中', wu10 && wu10.attendanceLabel, '半天');
assert('E8', 'checkedWorkerCount 覆盖岗位在职人员', base.checkedWorkerCount >= 6, `实际 ${base.checkedWorkerCount}`);

// ===== F. 岗位未配置的兜底 =====
const noPos = run({ positions: [] });
assertEq('F1', '未配岗位时 scopeFromRows = true', noPos.scopeFromRows, true);
assert('F2', '未配岗位时范围取自当日记录岗位', noPos.scopePositions.includes('装袋工') && noPos.scopePositions.includes('包装工'));
assertEq('F3', '未配岗位仍能检出 ②', noPos.absentWithYield.length, 3);
assertEq('F4', '未配岗位时按记录岗位兜底仍能判断 ①', noPos.attendedNoYield.length, 3);

// ===== G. 分区隔离 =====
const phase2 = run({ stageKey: 'phase2', stageLabel: '第二阶段计件' });
assertEq('G1', 'phase2 只统计自己的记录', phase2.participantCount, 1);
const phase3 = run({ stageKey: 'phase3', stageLabel: '第三阶段计件' });
assertEq('G2', '无记录分区参与人数为 0', phase3.participantCount, 0);

// ===== H. 聚合与明细 =====
const aggRecs = [
  rec('a1', '张三', '装袋工', 100, 20),
  rec('a2', '张三', '辅助工', 50, 10),
];
const agg = run({ records: aggRecs, attendanceRecords: [] });
const zs = agg.absentWithYield.find((h) => h.name === '张三');
assertEq('H1', '多行产量累加', zs && zs.totalQty, 150);
assertEq('H2', '多行工资累加', zs && zs.dailyWage, 30);
assertEq('H3', '明细按岗位拆分', zs && zs.breakdown.length, 2);

// 小组行标记
const groupRecs = [rec('g1', '赵六', '包装工', 300, 60, { groupId: 'grp1' })];
const gres = run({ records: groupRecs });
const gz = gres.absentWithYield.find((h) => h.name === '赵六');
assertEq('H4', '小组行标记 hasGroupRow', gz && gz.hasGroupRow, true);

// 空名占位行忽略
assert('H5', '空名行不计入参与人数', !agg.absentWithYield.some((h) => !h.name));

// ===== I. 排序 =====
const sortRes = run({
  records: [
    rec('s1', '乙', '装袋工', 10, 1),
    rec('s2', '甲', '装袋工', 10, 1),
  ],
  employees: [emp('z1', '乙', '装袋工', { hireDate: '2026-03-01' }), emp('z2', '甲', '装袋工', { hireDate: '2026-01-01' })],
  attendanceRecords: [],
});
assertEq('I1', '按入职日期升序', sortRes.absentWithYield.map((h) => h.name).join(','), '甲,乙');

// ===== J. 源码接线 =====
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const tblSrc = read('src/pages/StageProductionPage/sections/StagePieceworkTable.tsx');
const dlgSrc = read('src/pages/StageProductionPage/sections/StagePieceCheckDialog.tsx');

assert('J1', '通用表引入 checkStagePiecework', /import \{ checkStagePiecework, type IStageCheckResult \} from '@\/services\/stagePieceCheck';/.test(tblSrc));
assert('J2', '通用表引入检测弹窗', /import StagePieceCheckDialog from '\.\/StagePieceCheckDialog';/.test(tblSrc));
assert('J3', '通用表有 handleCheckPiecework', /const handleCheckPiecework = useCallback\(\(\) => \{/.test(tblSrc));
assert('J4', '按钮文案为「检测计件」', /ClipboardCheck className="size-3\.5 mr-1" \/> 检测计件/.test(tblSrc));
assert('J5', '按钮传 stagePrices 作为范围', /positions: stagePrices,/.test(tblSrc));
assert('J6', '弹窗已挂载', /<StagePieceCheckDialog[\s\S]{0,160}result=\{checkResult\}/.test(tblSrc));
assert('J7', '采收页仍用自己的专用检测', /checkHarvestPiecework\(\{/.test(read('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx')));
assert('J8', '弹窗含两块名单标题', /① 已出勤但无产量/.test(dlgSrc) && /② 未出勤但有产量/.test(dlgSrc));
assert('J9', '弹窗标注不改数据', /不修改任何数据/.test(dlgSrc));

// ===== 结果 =====
console.log(`\n通过 ${pass} / 失败 ${fails.length}`);
if (fails.length) {
  console.log('\n失败项：');
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('全部通过');
