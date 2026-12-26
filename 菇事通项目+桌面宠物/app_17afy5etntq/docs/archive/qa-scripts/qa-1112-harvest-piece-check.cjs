/**
 * QA：鲜菇采收计件「检测计件」口径修复（2026-11-12）
 *
 * 用户口径：
 *   ① 已出勤但无产量 —— 智能考勤中岗位为切根分选工的当日出勤人员，
 *      在采收计件中未取到当日工资金额（= 未取到当日计件产量）；
 *   ② 未出勤但有产量 —— 调休/请假/缺勤/无考勤记录，却参与了当日工资金额。
 *
 * 本次修复的两个核心点：
 *   - 旧实现 ② 带 `!isOnLeave` 条件 → 请假当天仍按批次一拿到产量的人**永远检不出来**；
 *   - 旧实现 ① 用「组级切根产量 > 0」间接判断 → 本人明细 qty=0 时误判为有产量。
 *
 * 运行：node docs/qa-1112-harvest-piece-check.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1112hp-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) { if (cond) ok(id, name); else fail(id, name, detail); }
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

// ============ 0. 环境准备 ============
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};
globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {}, localStorage: globalThis.localStorage };

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(
  entryFile,
  `export { checkHarvestPiecework, isCutRootPosition } from '@/services/harvestPieceCheck';`,
  'utf8',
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
  loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
});
const { checkHarvestPiecework, isCutRootPosition } = require(bundlePath);

const YEAR = 2026, MONTH = 11, DAY = 11;
const DATE = '2026-11-11';

/** 造一行采收记录 */
function row(name, groupId, extra = {}) {
  return {
    id: `r_${groupId}_${name}`,
    stageKey: 'harvest',
    year: YEAR, month: MONTH, day: DAY,
    groupId, seq: 1, name,
    position: '鲜菇采收',
    unit: 'kg',
    hasLeave: false,
    isOnLeave: false,
    baseGroupYield: 0,
    personalYield: 0,
    overtimeTotalYield: 0,
    batchPrimaryTotalYield: 0,
    batchSecondaryTotalYield: 0,
    freshPackPieces: 0,
    freshPackAffectsWage: true,
    dailyWage: 0,
    ...extra,
  };
}

/** 岗位明细：只带需要判定的字段 */
function detail(map) {
  const out = {};
  for (const [pos, v] of Object.entries(map)) out[pos] = { yield: v.yield ?? 0, qty: v.qty ?? 0, wage: v.wage ?? 0 };
  return out;
}

/** 造员工档案 */
function emp(id, name, position, hireDate = '2025-01-01', resignationDate = undefined) {
  return { id, name, position, hireDate, department: '鹿茸菇生产部', resignationDate };
}

const employees = [
  emp('E1', '张三', '切根分选工', '2025-01-01'),
  emp('E2', '李四', '切根分选', '2025-02-01'),
  emp('E3', '王五', '鲜菇采收工', '2025-03-01'),
  emp('E4', '赵六', '切根分选工', '2025-04-01', '2026-10-01'), // 已离职
  emp('E5', '周九', '切根分选工', '2025-05-01'),
  emp('E6', '吴十', '鲜菇采收工', '2025-06-01'),
];

const attendanceRecords = [
  { employeeId: 'E1', date: DATE, status: 'full', overtimeHours: 0 },   // 张三 出勤
  { employeeId: 'E2', date: DATE, status: 'rest', overtimeHours: 0 },   // 李四 调休
  { employeeId: 'E3', date: DATE, status: 'full', overtimeHours: 0 },   // 王五 出勤
  { employeeId: 'E5', date: DATE, status: 'full', overtimeHours: 0 },   // 周九 出勤
  { employeeId: 'E6', date: DATE, status: 'leave', overtimeHours: 0 },  // 吴十 请假
  // 孙八（无档案）无考勤记录；赵六离职无考勤记录
];

const records = [
  // ---- 组 g1：明细口径 ----
  // 张三：出勤，明细全 0 → ①
  row('张三', 'g1', { positionDetail: detail({ '鲜菇采收': { qty: 0, wage: 0 }, '切根分选': { qty: 0, wage: 0 } }) }),
  // 李四：调休但按批次一分到产量 → ②（旧逻辑因 isOnLeave 漏报）
  row('李四', 'g1', { isOnLeave: true, positionDetail: detail({ '鲜菇采收': { qty: 5, wage: 10 } }) }),
  // 王五：出勤有产量 → 正常
  row('王五', 'g1', { positionDetail: detail({ '鲜菇采收': { qty: 2, wage: 4 } }) }),
  // 孙八：档案查无此人，有产量 → ② + noArchive
  row('孙八', 'g1', { positionDetail: detail({ '鲜菇采收': { qty: 1, wage: 2 } }) }),
  // 赵六：已离职但有产量 → 跳过（skippedInactive）
  row('赵六', 'g1', { positionDetail: detail({ '鲜菇采收': { qty: 3, wage: 6 } }) }),

  // ---- 组 g2：老数据（无 positionDetail、无切根产量）→ 周九 ① fallback ----
  row('周九', 'g2', { batchPrimaryTotalYield: 100 }),

  // ---- 组 g3：老数据（无 positionDetail、切根产量 50）→ 吴十 ② fallback ----
  row('吴十', 'g3', { isOnLeave: true, positionYields: { '切根分选': 50 } }),
];

const groupNameById = new Map([['g1', '采收一组'], ['g2', '采收二组'], ['g3', '采收三组']]);

const res = checkHarvestPiecework({
  year: YEAR, month: MONTH, day: DAY,
  employees, attendanceRecords, records, groupNameById,
});

const namesOf = (arr) => arr.map((r) => r.name);
const hitOf = (arr, name) => arr.find((r) => r.name === name);

// ============ A. 岗位识别 ============
assert('A1', '档案「切根分选工」识别为切根岗位', isCutRootPosition('切根分选工'));
assert('A2', '档案「切根分选」识别为切根岗位', isCutRootPosition('切根分选'));
assert('A3', '「 切根 分选 」去空白后仍识别', isCutRootPosition(' 切根 分选 '));
assert('A4', '「鲜菇采收工」不算切根岗位', !isCutRootPosition('鲜菇采收工'));

// ============ B. ① 已出勤但无产量 ============
assertEq('B1', '① 检出：张三（出勤、明细产量与工资均为 0）', namesOf(res.attendedNoYield).sort(), ['张三', '周九'].sort());
const zhang = hitOf(res.attendedNoYield, '张三');
assert('B2', '① 张三备注说明「有计件行但未分到产量」', !!zhang && /有计件行/.test(zhang.note || ''), zhang && zhang.note);
assert('B3', '① 张三考勤文案 = 出勤', !!zhang && zhang.attendanceLabel === '出勤', zhang && zhang.attendanceLabel);
assert('B4', '① 张三带组别名（采收一组）', !!zhang && zhang.groupNames.join() === '采收一组', zhang && zhang.groupNames);
assert('B5', '① 周九走组级回退口径 judgedBy=fallback', !!hitOf(res.attendedNoYield, '周九') && hitOf(res.attendedNoYield, '周九').judgedBy === 'fallback');
assert('B6', '① 李四（调休）不进 ① 名单', !namesOf(res.attendedNoYield).includes('李四'));
assert('B7', '① 王五（出勤有产量）不进 ①', !namesOf(res.attendedNoYield).includes('王五'));
assert('B8', '① 赵六（离职）不进 ①', !namesOf(res.attendedNoYield).includes('赵六'));
assert('B9', '① 名单按入职日期升序', res.attendedNoYield.map((r) => r.hireDate).every((d, i, a) => i === 0 || a[i - 1] <= d),
  res.attendedNoYield.map((r) => r.hireDate));

// ============ C. ② 未出勤但有产量（核心修复点） ============
assert('C1', '② 检出：李四（调休当天仍分到批次一产量）', namesOf(res.absentWithYield).includes('李四'));
const li = hitOf(res.absentWithYield, '李四');
assert('C2', '② 李四考勤文案 = 调休', !!li && li.attendanceLabel === '调休', li && li.attendanceLabel);
assert('C3', '② 李四产量/工资 = 5 / 10', !!li && li.totalQty === 5 && li.dailyWage === 10, li && `${li.totalQty}/${li.dailyWage}`);
assert('C4', '② 李四带岗位明细（鲜菇采收 5kg ¥10）', !!li && li.breakdown.length === 1 && li.breakdown[0].position === '鲜菇采收' && li.breakdown[0].qty === 5);
assert('C5', '② 检出：孙八（档案查无此人 + 无考勤记录）', namesOf(res.absentWithYield).includes('孙八'));
const sun = hitOf(res.absentWithYield, '孙八');
assert('C6', '② 孙八考勤文案 = 无考勤记录', !!sun && sun.attendanceLabel === '无考勤记录', sun && sun.attendanceLabel);
assert('C7', '② 孙八标注「人员档案中查无此姓名」', !!sun && /查无此姓名/.test(sun.note || ''));
assert('C8', '② 检出：吴十（请假 + 老数据回退切根产量 50）', namesOf(res.absentWithYield).includes('吴十'));
const wu = hitOf(res.absentWithYield, '吴十');
assert('C9', '② 吴十考勤文案 = 请假', !!wu && wu.attendanceLabel === '请假', wu && wu.attendanceLabel);
assert('C10', '② 吴十回退口径产量 = 50 且 judgedBy=fallback', !!wu && wu.totalQty === 50 && wu.judgedBy === 'fallback', wu && `${wu.totalQty}/${wu.judgedBy}`);
assert('C11', '② 王五（出勤有产量）不进 ②', !namesOf(res.absentWithYield).includes('王五'));
assert('C12', '② 张三（出勤无产量）不进 ②', !namesOf(res.absentWithYield).includes('张三'));
assert('C13', '② 赵六（离职）不混入 ②', !namesOf(res.absentWithYield).includes('赵六'));

// ============ D. 统计口径 ============
assertEq('D1', '比对人数 = 当日在职切根工 3 人（张三/李四/周九）', res.checkedWorkerCount, 3);
assertEq('D2', '计件参与人数 = 7 人（按姓名去重）', res.participantCount, 7);
assertEq('D3', '跳过「当日不在职」= 1 人（赵六）', res.skippedInactiveCount, 1);
assertEq('D4', '档案查无此人 = 1 人（孙八）', res.noArchiveCount, 1);
assertEq('D5', '回退口径人数 = 2（周九 ① + 吴十 ②）', res.fallbackCount, 2);
assertEq('D6', 'dateKey 正确', res.dateKey, DATE);

// ============ E. 源码落盘（防回滚到旧口径） ============
const SRC = fs.readFileSync(path.join(root, 'src/services/harvestPieceCheck.ts'), 'utf8');
const DIALOG = fs.readFileSync(path.join(root, 'src/pages/StageProductionPage/sections/HarvestPieceCheckDialog.tsx'), 'utf8');

assert('E1', '源文件从 positionDetail 读本人实际产量/工资', /positionDetail/.test(SRC) && /\.qty/.test(SRC) && /\.wage/.test(SRC));
assert('E2', '源文件不再用 isOnLeave 过滤「有产量」判定', !/!row\.isOnLeave\s*\)\s*return false/.test(SRC));
assert('E3', '源文件保留 ② 跳过「当日不在职」并计数', /skippedInactiveCount/.test(SRC) && /isEmployeeActiveOn/.test(SRC));
assert('E4', '源文件区分 detail / fallback 口径', /judgedBy:\s*'detail'/.test(SRC) && /judgedBy:\s*'fallback'/.test(SRC));
assert('E5', '弹窗展示本人当日产量/工资', /totalQty/.test(DIALOG) && /dailyWage/.test(DIALOG));
assert('E6', '弹窗提示无档案 / 不在职 / 回退口径', /noArchive/.test(DIALOG) && /skippedInactive/.test(DIALOG) && /fallback/.test(DIALOG));
assert('E7', '弹窗不再显示旧的「切根 kg」组级列', !/切根 \$\{r\.groupYieldKg\}/.test(DIALOG));

// ============ 输出 ============
const pass = results.filter((r) => r.pass).length;
const failList = results.filter((r) => !r.pass);
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id}  ${r.name}${r.pass ? '' : `  ← ${r.detail}`}`);
}
console.log(`\n结果：${pass} 通过 / ${failList.length} 失败（共 ${results.length}）`);

try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(failList.length === 0 ? 0 : 1);
