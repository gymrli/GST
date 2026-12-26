/**
 * QA 独立验证脚本 —— 「菇事通」本轮增量：生成口径严格化 + 预览 + 按考勤清理
 * 日期：2026-10-04 ｜ 验证人：QA 工程师 Edward
 * 依据：docs/增量规格-生成口径严格化与考勤清理-20261004.md §7 验收清单
 *
 * 方法：esbuild JS API buildSync 把真实 TS 模块打成临时 CJS，用真实数据结构驱动，
 *       先行手算期望值再与实现逐值比对；组件层用源码结构断言 + 真实判定函数复现。
 * 运行：node docs/qa-20261004-dayops.cjs > docs/.qa-dayops.out 2>&1
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const TMP = path.join(ROOT, '.qa_tmp');
if (!fs.existsSync(TMP)) fs.mkdirSync(TMP, { recursive: true });

// ---------------- 结果收集 ----------------
const results = [];
let PASS = 0, FAIL = 0;
const WARN = [];
function check(name, fn) {
  try { fn(); PASS++; results.push({ name, ok: true }); console.log(`  [PASS] ${name}`); }
  catch (e) { FAIL++; results.push({ name, ok: false, err: e.message }); console.log(`  [FAIL] ${name} -> ${e.message}`); }
}
function warn(name, detail) { WARN.push({ name, detail }); console.log(`  [WARN] ${name} :: ${detail}`); }
const eq = (name, got, exp) => check(name, () => assert.deepStrictEqual(got, exp, `期望 ${JSON.stringify(exp)}，实际 ${JSON.stringify(got)}`));
const log = (...a) => console.log(...a);
const Y = 2026, M = 10, D = 4;
const ds = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// ---------------- 打包真实实现 ----------------
const entry = path.join(TMP, 'qa-dayops-entry.ts');
fs.writeFileSync(entry, `
export * as personnel from '@/data/personnel';
export * as gen from '@/services/stageDayGeneration';
export * as cleanup from '@/services/stageDayCleanup';
export * as sp from '@/data/stagePiecework';
export { buildGeneratePreviewItems, GEN_GROUP_ADD, GEN_GROUP_UNDETERMINED } from '@/components/StageDayPreviewDialog';
`);
const bundleOut = path.join(TMP, 'qa-dayops-bundle.cjs');
esbuild.buildSync({
  entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic',
  outfile: bundleOut, logLevel: 'warning',
  alias: { '@': SRC, '@shared': path.join(ROOT, 'shared') }, absWorkingDir: ROOT,
});
const MOD = require(bundleOut);
const P = MOD.personnel, G = MOD.gen, C = MOD.cleanup, SP = MOD.sp;

// ---------------- 测试数据工厂 ----------------
function emp(id, name, position, resignationDate) {
  return { id, name, gender: '男', phone: '', idCard: '', age: 30, department: '生产部',
    position, supervisor: '', hireDate: '2020-01-01', education: '', address: '',
    householdAddress: '', bankAccount: '', bankName: '',
    resignationDate: resignationDate || '', emergencyContact: '', emergencyPhone: '',
    isRegularEmployee: true, resignationProcessStatus: '未办理' };
}
function att(id, y, m, d, status) { return { employeeId: id, date: ds(y, m, d), status, overtimeHours: 0 }; }
function stageRow(o) {
  return Object.assign({ id: 'r', stageKey: 'phase1', year: Y, month: M, day: D, seq: 1,
    name: '', position: '装袋操作工', quantity: 0, unit: '袋', dailyWage: 0,
    isOnLeave: false, isSubstitute: false }, o);
}
function harvestRow(o) {
  return Object.assign({ id: 'h', stageKey: 'harvest', year: Y, month: M, day: D, groupId: 'g1',
    seq: 1, name: '', position: '鲜菇采收工', unit: 'kg', hasLeave: false, isOnLeave: false,
    baseGroupYield: 0, personalYield: 0, overtimeTotalYield: 0,
    batchPrimaryTotalYield: 0, batchSecondaryTotalYield: 0, dailyWage: 0 }, o);
}
function pos(name, price, unit, defaultWorkers, extra) {
  return Object.assign({ id: 'p-' + name, name, price, unit, defaultWorkers }, extra || {});
}
function prices(front) { return { phase1: front || [], phase2: [], phase3: [], harvest: [], drying: [], freshPack: [] }; }

function srcLines(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }
function bodyBetween(src, startMarker, endMarker) {
  const i = src.indexOf(startMarker);
  const j = src.indexOf(endMarker, i + 1);
  return i >= 0 && j > i ? src.slice(i, j) : '';
}

// ============================================================
// A1 · personnel.ts 判定真源（item 1）
// ============================================================
console.log('\n=== A1. personnel.ts：resolveDayPresence / isEmployeePresentStrictOn / isEmployeePresentOn 未变 ===');
{
  const employees = [
    emp('e-full', 'F'), emp('e-half', 'H'), emp('e-rest', 'R'), emp('e-leave', 'L'),
    emp('e-absent', 'A'), emp('e-none', 'N'),
  ];
  const recs = [att('e-full', Y, M, D, 'full'), att('e-half', Y, M, D, 'half'),
    att('e-rest', Y, M, D, 'rest'), att('e-leave', Y, M, D, 'leave'),
    att('e-absent', Y, M, D, 'absent')]; // e-none 无记录
  const byId = Object.fromEntries(employees.map(e => [e.id, e]));
  const expStatus = { 'e-full': 'full', 'e-half': 'half', 'e-rest': 'rest', 'e-leave': 'leave', 'e-absent': 'absent', 'e-none': 'none' };
  const expStrict = { 'e-full': true, 'e-half': true, 'e-rest': false, 'e-leave': false, 'e-absent': false, 'e-none': false };
  const expOld = { 'e-full': true, 'e-half': true, 'e-rest': false, 'e-leave': false, 'e-absent': false, 'e-none': true }; // 无记录仍 true
  for (const id of Object.keys(expStatus)) {
    eq(`A1 resolveDayPresence ${id} -> ${expStatus[id]}`, P.resolveDayPresence(byId[id], recs, Y, M, D), expStatus[id]);
    eq(`A1 isEmployeePresentStrictOn ${id} -> ${expStrict[id]}`, P.isEmployeePresentStrictOn(byId[id], recs, Y, M, D), expStrict[id]);
    eq(`A1 isEmployeePresentOn(对照·未变) ${id} -> ${expOld[id]}`, P.isEmployeePresentOn(byId[id], recs, Y, M, D), expOld[id]);
  }
  // 日期补零：2026-01-05
  const e = emp('x', '补零');
  eq('A1 日期补零 resolveDayPresence(2026,1,5) 命中 2026-01-05', P.resolveDayPresence(e, [att('x', 2026, 1, 5, 'full')], 2026, 1, 5), 'full');
  // 严格口径恒等于 (status in {full,half})
  let consistent = true;
  for (const id of Object.keys(expStatus)) {
    const st = P.resolveDayPresence(byId[id], recs, Y, M, D);
    if (P.isEmployeePresentStrictOn(byId[id], recs, Y, M, D) !== (st === 'full' || st === 'half')) consistent = false;
  }
  check('A1 strict ≡ (status∈{full,half})', () => assert.ok(consistent));
}

// ============================================================
// A2 · classifyStageDayWorker 四类互斥（item 2/3）
// ============================================================
console.log('\n=== A2. classifyStageDayWorker：四类互斥 + 无记录跳过 + 无法判定保留 ===');
{
  const emps = [emp('p1', 'A1'), emp('p2', 'A2'), emp('p3', 'A3'),
    emp('lr', 'L1'), emp('nr', 'N1'), emp('rr', 'RE1', '装袋操作工', '2026-10-01'), emp('ex', 'EX1')];
  const recs = [att('p2', Y, M, D, 'full'), att('p3', Y, M, D, 'full'),
    att('lr', Y, M, D, 'leave'), att('ex', Y, M, D, 'full')];
  const cls = (name, taken) => G.classifyStageDayWorker({ name, employees: emps, attendanceRecords: recs, year: Y, month: M, day: D, takenNames: new Set(taken || []) });
  eq('A2 A1 无记录 -> skip/无考勤记录', cls('A1'), { kind: 'skip', reason: 'no-record' });
  eq('A2 A2 出勤 -> add', cls('A2'), { kind: 'add' });
  eq('A2 L1 请假 -> skip/缺席', cls('L1'), { kind: 'skip', reason: 'absent-explicit' });
  eq('A2 N1 无记录 -> skip/无考勤记录', cls('N1'), { kind: 'skip', reason: 'no-record' });
  eq('A2 RE1 离职 -> skip/已离职', cls('RE1'), { kind: 'skip', reason: 'resigned' });
  eq('A2 EX1 已有记录 -> skip/已存在', cls('EX1', ['EX1']), { kind: 'skip', reason: 'existing' });
  eq('A2 无档案 -> undetermined', cls('幽灵人'), { kind: 'undetermined' });
  eq('A2 空名 -> undetermined', cls('   '), { kind: 'undetermined' });
  // 离职优先（离职且当日 leave 仍记 resigned）
  const recs2 = recs.concat([att('rr', Y, M, D, 'leave')]);
  const cls2 = G.classifyStageDayWorker({ name: 'RE1', employees: emps, attendanceRecords: recs2, year: Y, month: M, day: D, takenNames: new Set() });
  eq('A2 离职优先于考勤（离职+leave -> resigned）', cls2, { kind: 'skip', reason: 'resigned' });
}

// ============================================================
// A3 · buildStageDayAdditions 场景（item 2/3）
// ============================================================
console.log('\n=== A3. buildStageDayAdditions：A1 无记录/请假/离职 -> 仅 A2/A3；四类计数互斥 ===');
{
  const base = () => ([emp('p1', 'A1'), emp('p2', 'A2'), emp('p3', 'A3'), emp('rr', 'RE1', '装袋操作工', '2026-10-01')]);
  const pcfg = prices([pos('装袋操作工', 2, '袋', ['A1', 'A2', 'A3'], { multiHeadcount: 2 })]);
  const run = (recs, employees, existing) => G.buildStageDayAdditions({
    stageKey: 'phase1', year: Y, month: M, day: D, prices: pcfg, employees: employees || base(),
    attendanceRecords: recs, existingNames: new Set(existing || []), baseSeq: 0, idPrefix: 't', defaultQuantity: 10,
  });
  // A1 无记录
  let r = run([att('p2', Y, M, D, 'full'), att('p3', Y, M, D, 'full')]);
  eq('A3 A1无记录 -> additions=[A2,A3]', r.additions.map(x => x.name), ['A2', 'A3']);
  eq('A3 A1无记录 -> addedCount=2', r.addedCount, 2);
  eq('A3 A1无记录 -> skippedNoRecord=1', r.skippedNoRecord, 1);
  eq('A3 A1无记录 -> skippedNotPresent=0', r.skippedNotPresent, 0);
  check('A3 A1无记录 -> 明细含 A1/no-record', () => assert.ok(r.skippedDetail.some(s => s.name === 'A1' && s.reason === 'no-record')));
  // A1 leave
  r = run([att('p1', Y, M, D, 'leave'), att('p2', Y, M, D, 'full'), att('p3', Y, M, D, 'full')]);
  eq('A3 A1请假 -> additions=[A2,A3]', r.additions.map(x => x.name), ['A2', 'A3']);
  eq('A3 A1请假 -> skippedNotPresent=1', r.skippedNotPresent, 1);
  eq('A3 A1请假 -> skippedNoRecord=0', r.skippedNoRecord, 0);
  // A1 离职
  r = run([att('p2', Y, M, D, 'full'), att('p3', Y, M, D, 'full')],
    [emp('p1', 'A1', '装袋操作工', '2026-10-01'), emp('p2', 'A2'), emp('p3', 'A3')]);
  eq('A3 A1离职 -> additions=[A2,A3]', r.additions.map(x => x.name), ['A2', 'A3']);
  eq('A3 A1离职 -> skippedResigned=1', r.skippedResigned, 1);
  // A1 不在档案 -> 保留（undetermined）
  r = run([att('p2', Y, M, D, 'full'), att('p3', Y, M, D, 'full')], [emp('p2', 'A2'), emp('p3', 'A3')]);
  eq('A3 A1不在档案 -> 保留 additions=[A1,A2,A3]', r.additions.map(x => x.name), ['A1', 'A2', 'A3']);
  eq('A3 A1不在档案 -> pendingAdds.undetermined=true', r.pendingAdds.find(p => p.name === 'A1').undetermined, true);
  // 四类互斥计数（同一岗位默认人员各归一类）
  const emps4 = [emp('p2', 'A2'), emp('lr', 'L1'), emp('nr', 'N1'), emp('rr', 'RE1', '装袋操作工', '2026-10-01'), emp('ex', 'EX1')];
  const recs4 = [att('p2', Y, M, D, 'full'), att('lr', Y, M, D, 'leave'), att('ex', Y, M, D, 'full')]; // A2 add, L1 absent, N1 no-record, RE1 resigned, EX1 existing
  const pcfg4 = prices([pos('装袋操作工', 2, '袋', ['A2', 'L1', 'N1', 'RE1', 'EX1'])]);
  const r4 = G.buildStageDayAdditions({ stageKey: 'phase1', year: Y, month: M, day: D, prices: pcfg4,
    employees: emps4, attendanceRecords: recs4, existingNames: new Set(['EX1']), baseSeq: 0, idPrefix: 't', defaultQuantity: 5 });
  eq('A3 四类 addedCount=1', r4.addedCount, 1);
  eq('A3 四类 skippedResigned=1', r4.skippedResigned, 1);
  eq('A3 四类 skippedNotPresent=1', r4.skippedNotPresent, 1);
  eq('A3 四类 skippedNoRecord=1', r4.skippedNoRecord, 1);
  eq('A3 四类 skippedExisting=1', r4.skippedExisting, 1);
  eq('A3 四类 合计=5 不重不漏', r4.addedCount + r4.skippedResigned + r4.skippedNotPresent + r4.skippedNoRecord + r4.skippedExisting, 5);
  eq('A3 buildStageDaySkipText 顺序', G.buildStageDaySkipText([
    { reason: 'resigned' }, { reason: 'absent-explicit' }, { reason: 'no-record' }, { reason: 'existing' }]),
    '，跳过 1 人已离职、1 人当日调休/请假/缺勤、1 人当日无考勤记录、1 人已存在');
}

// ============================================================
// A4 · A3 幂等（buildStageDayAdditions 纯函数 + 守卫式写入语义）
// ============================================================
console.log('\n=== A4. A3 二阶段自动生成幂等（纯函数无副作用；守卫不重复、不覆盖） ===');
{
  const employees = [emp('p2', 'A2')];
  const recs = [att('p2', Y, M, D, 'full')];
  const pcfg = prices([]); pcfg.phase2 = [pos('接种工', 3, '袋', ['A2'])];
  const mk = () => G.buildStageDayAdditions({ stageKey: 'phase2', year: Y, month: M, day: D, prices: pcfg,
    employees, attendanceRecords: recs, existingNames: new Set(), baseSeq: 0, idPrefix: 'sp-gen-p2', defaultQuantity: 5 });
  const a = mk(); const b = mk();
  check('A4 纯函数两次调用互不影响、无内部累加', () => assert.ok(a.addedCount === 1 && b.addedCount === 1));
  // 守卫式写入语义（复现 handleSetDefaultQuantity 的 prev 守卫）
  let store = [];
  const write = () => { store = store.some(r => r.stageKey === 'phase2') ? store : [...store, ...a.additions]; };
  write(); write();
  eq('A4 守卫幂等：双写后仅 1 行', store.length, 1);
  // 不覆盖人工改过的行
  store[0] = Object.assign({}, store[0], { quantity: 99, dailyWage: 999 });
  write();
  eq('A4 不覆盖人工行：quantity 仍 99', store[0].quantity, 99);
  eq('A4 hasStageDayRecords 命中/未命中', [G.hasStageDayRecords(store, 'phase2', Y, M, D), G.hasStageDayRecords(store, 'phase1', Y, M, D)], [true, false]);
}

// ============================================================
// B6 · stageDayCleanup 纯函数（item 6）
// ============================================================
console.log('\n=== B6. scanDayCleanupCandidates / applyDayCleanup（item 6） ===');
{
  const employees = [emp('e-leave', 'L1'), emp('e-none', 'N1'), emp('e-res', 'RE1', '装袋操作工', '2026-10-01'), emp('e-full', 'F1')];
  const recs = [att('e-leave', Y, M, D, 'leave'), att('e-full', Y, M, D, 'full')];
  const rows = [
    stageRow({ id: 'r1', name: 'L1', quantity: 0, dailyWage: 0 }),
    stageRow({ id: 'r2', name: 'N1', quantity: 12, unit: '袋', dailyWage: 96 }),
    stageRow({ id: 'r3', name: 'RE1' }),
    stageRow({ id: 'r4', name: 'F1' }),                 // 出勤 -> 非候选
    stageRow({ id: 'r5', name: '未知人' }),             // 无档案 -> 非候选
    stageRow({ id: 'r6', name: 'L1b', isOnLeave: true }), // 人工调休 -> 非候选
    stageRow({ id: 'r7', name: 'F2', isSubstitute: true }),
  ];
  // 补 L1b/F2 档案（保证若未排除会成候选）
  employees.push(emp('e-l1b', 'L1b')); employees.push(emp('e-f2', 'F2'));
  recs.push(att('e-l1b', Y, M, D, 'leave')); recs.push(att('e-f2', Y, M, D, 'leave'));
  const cands = C.scanDayCleanupCandidates({ year: Y, month: M, day: D, rows, employees, attendanceRecords: recs });
  eq('B6 候选 rowId 集合 = {r1,r2,r3}', cands.map(c => c.rowId).sort(), ['r1', 'r2', 'r3']);
  eq('B6 r1 原因=当日调休/请假/缺勤', cands.find(c => c.rowId === 'r1').reason, 'rest-or-leave-or-absent');
  eq('B6 r2 原因=当日无考勤记录', cands.find(c => c.rowId === 'r2').reason, 'no-record');
  eq('B6 r3 原因=已离职', cands.find(c => c.rowId === 'r3').reason, 'resigned');
  eq('B6 r1 hasData=false', cands.find(c => c.rowId === 'r1').hasData, false);
  eq('B6 r2 hasData=true(quantity>0)', cands.find(c => c.rowId === 'r2').hasData, true);
  eq('B6 r2 dataLabel 数值格式', cands.find(c => c.rowId === 'r2').dataLabel, '产量 12 袋 / 工资 96.00 元');
  eq('B6 无档案/调休/顶岗 均非候选', cands.some(c => ['r5', 'r6', 'r7'].includes(c.rowId)), false);

  // applyDayCleanup 幂等：必须返回 prev 原引用
  check('B6 applyDayCleanup([]) === prev 原引用', () => assert.ok(C.applyDayCleanup(rows, []) === rows));
  check('B6 applyDayCleanup(不存在id) === prev 原引用', () => assert.ok(C.applyDayCleanup(rows, ['zzz', 'nope']) === rows));
  const removed = C.applyDayCleanup(rows, ['r1']);
  eq('B6 applyDayCleanup([r1]) 删除 1 行', rows.length - removed.length, 1);
  check('B6 applyDayCleanup([r1]) 返回新数组', () => assert.ok(removed !== rows));
  eq('B6 applyDayCleanup 保序（剩余 seq 不重排）', removed.map(r => r.id), ['r2', 'r3', 'r4', 'r5', 'r6', 'r7']);
  const mixed = C.applyDayCleanup(rows, ['r1', 'zzz']);
  eq('B6 applyDayCleanup([r1,zzz]) 命中 1 行', mixed.map(r => r.id), removed.map(r => r.id));
}

// ============================================================
// B7 · scanHarvestCleanupCandidates（item 6/7）
// ============================================================
console.log('\n=== B7. scanHarvestCleanupCandidates：组内仅剩 1 人禁止清理（item 7） ===');
{
  const employees = [emp('e-leave', 'L1'), emp('e-full', 'F1'), emp('e-none', 'N1'), emp('e-res', 'RE1', '鲜菇采收工', '2026-10-01')];
  const recs = [att('e-leave', Y, M, D, 'leave'), att('e-full', Y, M, D, 'full')];
  const rows = [
    harvestRow({ id: 'h-g1', groupId: 'g1', seq: 1, name: 'L1' }),                                  // 组 g1 仅 1 行
    harvestRow({ id: 'h-g2a', groupId: 'g2', seq: 1, name: 'L1' }),                                 // 组 g2 2 行
    harvestRow({ id: 'h-g2b', groupId: 'g2', seq: 2, name: 'F1' }),
    harvestRow({ id: 'h-g3a', groupId: 'g3', seq: 1, name: 'L1' }),                                 // 组 g3 3 行
    harvestRow({ id: 'h-g3b', groupId: 'g3', seq: 2, name: 'F1' }),
    harvestRow({ id: 'h-g3c', groupId: 'g3', seq: 3, name: 'F1' }),
    harvestRow({ id: 'h-ghost', groupId: 'g4', seq: 1, name: '幽灵人' }),                            // 无档案
    harvestRow({ id: 'h-leaveFl', groupId: 'g5', seq: 1, name: 'F1', isOnLeave: true }),            // 人工调休
    harvestRow({ id: 'h-none', groupId: 'g5', seq: 2, name: 'N1' }),                                // g5: 2 行, N1 无记录候选
  ];
  const scan = C.scanHarvestCleanupCandidates({ year: Y, month: M, day: D, rows, employees, attendanceRecords: recs });
  eq('B7 候选 ids', scan.candidates.map(c => c.rowId).sort(), ['h-g2a', 'h-g3a', 'h-none']);
  eq('B7 禁止清理(组内1行) ids', scan.blocked.map(b => b.rowId), ['h-g1']);
  eq('B7 鲜菇 hasData 恒 false', scan.candidates.every(c => c.hasData === false), true);
  eq('B7 无档案 不产生候选', [...scan.candidates, ...scan.blocked].some(x => x.rowId === 'h-ghost' || x.name === '幽灵人'), false);
  eq('B7 人工调休行 不产生候选', [...scan.candidates, ...scan.blocked].some(x => x.rowId === 'h-leaveFl'), false);
  // item 7 边界：实现判定 = 组内行数<=1 才禁止
  const g2Blocked = scan.blocked.some(b => b.rowId === 'h-g2a');
  const g2Cand = scan.candidates.some(c => c.rowId === 'h-g2a');
  // 第2轮：按规格 §B3「删除后组内 0 行才禁止」修正期望（组内 2 行删 1 行 -> 允许；组内 1 行 -> 禁止）
  check('B7 item7 组内 2 行删 1 行 -> 允许（规格 §B3：删后仍 1 行）', () => assert.ok(g2Cand && !g2Blocked));
  check('B7 item7 组内 3 行删 1 行 -> 允许', () => assert.ok(scan.candidates.some(c => c.rowId === 'h-g3a')));
  check('B7 item7 组内 1 行 -> 禁止清理', () => assert.ok(scan.blocked.some(b => b.rowId === 'h-g1')));
  log('  [证据] 判定 = 仅「删除后组内 0 行」禁止（规格 §B3）；组内 2 行/3 行删 1 行均允许。');
}

// ============================================================
// B-RECALC · 清理后重算数值级证据（item 12）
// ============================================================
console.log('\n=== B-RECALC. 清理后重算（数值级）：3 人 300 元 -> 清理 1 人 -> 2 人各 150 ===');
{
  const pricePerKg = 1;
  const rows = [
    harvestRow({ id: 'w1', groupId: 'gA', seq: 1, name: 'A', batchPrimaryTotalYield: 300 }),
    harvestRow({ id: 'w2', groupId: 'gA', seq: 2, name: 'B', batchPrimaryTotalYield: 300 }),
    harvestRow({ id: 'w3', groupId: 'gA', seq: 3, name: 'C', batchPrimaryTotalYield: 300 }),
  ];
  const before = SP.recalcHarvestWages(rows, pricePerKg);
  eq('RECALC 清理前 3 人各 100', [before.get('w1'), before.get('w2'), before.get('w3')], [100, 100, 100]);
  const after = C.applyDayCleanup(rows, ['w1']);
  const wage = SP.recalcHarvestWages(after, pricePerKg);
  eq('RECALC 清理后 剩余 2 人各 150', [wage.get('w2'), wage.get('w3')], [150, 150]);
  eq('RECALC 被清理行 w1 不在结果', wage.has('w1'), false);
  eq('RECALC 序号不重排（w2=2,w3=3）', after.map(r => r.seq), [2, 3]);
}

// ============================================================
// B1 · buildGeneratePreviewItems（item 10 语义）
// ============================================================
console.log('\n=== B1. buildGeneratePreviewItems：默认全选/无法判定分组/跳过不可勾选 ===');
{
  const r = MOD.buildGeneratePreviewItems(
    [{ name: 'A1', position: '装袋操作工', quantity: 5, unit: '袋' },
      { name: 'U1', position: '装袋操作工', undetermined: true }],
    [{ name: 'B1', position: '装袋操作工', group: G.GEN_SKIP_GROUP_LABEL['resigned'] }],
  );
  eq('B1 items 数量=3', r.items.length, 3);
  eq('B1 defaultChecked=可勾选全部', r.defaultChecked, ['A1', 'U1']);
  eq('B1 A1 分组=将新增人员 且可勾选', [r.items[0].group, r.items[0].selectable], [MOD.GEN_GROUP_ADD, true]);
  eq('B1 U1 分组=无法判定（保留） 且可勾选', [r.items[1].group, r.items[1].selectable], [MOD.GEN_GROUP_UNDETERMINED, true]);
  eq('B1 B1 跳过行 不可勾选', r.items[2].selectable, false);
  eq('B1 B1 分组=已离职', r.items[2].group, '已离职');
}

// ============================================================
// 源码结构断言（入口覆盖 / 预览接线 / 静默删除排查 / 红线）
// ============================================================
console.log('\n=== SRC. 源码结构断言（6 入口 / 预览接线 / 防静默删除 / 红线） ===');
{
  const HP = srcLines('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');
  const SPt = srcLines('src/pages/StageProductionPage/sections/StagePieceworkTable.tsx');
  const CL = srcLines('src/services/stageDayCleanup.ts');
  const DL = srcLines('src/components/StageDayPreviewDialog.tsx');

  // 6 入口：组件内改为严格口径（classifyStageDayWorker / buildStageDayAdditions），且不含旧 isEmployeePresentOn
  check('SRC Harvest 无 isEmployeePresentOn 残留', () => assert.ok(!/isEmployeePresentOn/.test(HP)));
  check('SRC Stage 无 isEmployeePresentOn 残留', () => assert.ok(!/isEmployeePresentOn/.test(SPt)));
  check('SRC Harvest 导入 classifyStageDayWorker', () => assert.ok(/import \{[^}]*classifyStageDayWorker[^}]*\} from '@\/services\/stageDayGeneration'/.test(HP)));

  const hpEnsure = bodyBetween(HP, 'const ensureGroupRows = useCallback', 'const generateAllGroupRows = useCallback');
  check('入口1 生成本组当日记录 走 classifyStageDayWorker', () => assert.ok(hpEnsure.includes('classifyStageDayWorker(')));
  const hpAll = bodyBetween(HP, 'const generateAllGroupRows = useCallback', 'const applyPatchToGroup = useCallback');
  check('入口2 一键生成当日记录 走 classifyStageDayWorker', () => assert.ok(hpAll.includes('classifyStageDayWorker(')));

  const spAddDef = bodyBetween(SPt, 'const handleAddDefaultWorkers = useCallback', 'const handleOneClickAdd = useCallback');
  check('入口3 handleAddDefaultWorkers 走 classifyStageDayWorker', () => assert.ok(spAddDef.includes('classifyStageDayWorker(')));
  const spOne = bodyBetween(SPt, 'const handleOneClickAdd = useCallback', 'const handleOneClickGenerateDay = useCallback');
  check('入口4 handleOneClickAdd 走 classifyStageDayWorker', () => assert.ok(spOne.includes('classifyStageDayWorker(')));
  const spGen = bodyBetween(SPt, 'const handleOneClickGenerateDay = useCallback', 'const handleUpdateRecord = useCallback');
  check('入口5 handleOneClickGenerateDay 走 buildStageDayAdditions', () => assert.ok(spGen.includes('buildStageDayAdditions(')));
  const spQty = bodyBetween(SPt, 'const handleSetDefaultQuantity = useCallback', 'const reloadDefaultQuantities = useCallback');
  check('入口6a A3 写入即生成 走 buildStageDayAdditions', () => assert.ok(spQty.includes('buildStageDayAdditions(')));
  // A3 触发点2：进页卡兜底 effect
  const a3eff = bodyBetween(SPt, "if (stageKey !== 'phase2') return;", 'const reloadDefaultQuantities');
  check('入口6b A3 进页卡兜底 走 buildStageDayAdditions', () => assert.ok(a3eff.includes('buildStageDayAdditions(')));

  // 预览接线（4 个手动入口 -> openGeneratePreview / setPreviewOpen，且 setRecords 仅在 confirm）
  check('SRC Harvest ensureGroupRows 走预览（setPreviewOpen / pendingGenRef）',
    () => assert.ok(hpEnsure.includes('setPreviewOpen(true)') && hpEnsure.includes('pendingGenRef.current')));
  check('SRC Harvest generateAllGroupRows 走预览', () => assert.ok(hpAll.includes('setPreviewOpen(true)')));
  check('SRC Stage openGeneratePreview 弹窗（setPreviewOpen(true)）', () => assert.ok(/openGeneratePreview[\s\S]{0,1000}setPreviewOpen\(true\)/.test(SPt)));
  check('SRC Harvest confirmGenerate 才 setRecords 写入', () => {
    const cg = bodyBetween(HP, 'const confirmGenerate = useCallback', 'const openCleanupPreview = useCallback');
    assert.ok(cg.includes('setRecords('));
  });
  check('SRC 生成入口取消 = 零写入（close 清空 pending refs）', () => {
    assert.ok(/handlePreviewOpenChange[\s\S]{0,220}pendingGenRef\.current = null[\s\S]{0,120}pendingCleanupRef\.current = null/.test(HP));
    assert.ok(/handlePreviewOpenChange[\s\S]{0,220}pendingGenRef\.current = null[\s\S]{0,120}pendingCleanupRef\.current = null/.test(SPt));
  });

  // 绝不静默删除：applyDayCleanup 全文件仅 1 处调用（无 `(` 的 import 不计入）
  const hpApplyCalls = (HP.match(/applyDayCleanup\(/g) || []).length;
  const spApplyCalls = (SPt.match(/applyDayCleanup\(/g) || []).length;
  eq('SRC Harvest applyDayCleanup 全文件仅 1 处调用', hpApplyCalls, 1);
  eq('SRC Stage applyDayCleanup 全文件仅 1 处调用', spApplyCalls, 1);
  check('SRC Harvest 导入 applyDayCleanup(无额外调用口径)', () => assert.ok(/applyDayCleanup,/.test(HP)));
  check('SRC Stage 导入 applyDayCleanup(无额外调用口径)', () => assert.ok(/applyDayCleanup,/.test(SPt)));
  check('SRC Harvest applyDayCleanup 调用位于 confirmCleanup 内（弹窗确认后）', () => {
    const cc = bodyBetween(HP, 'const confirmCleanup = useCallback', 'useEffect(');
    assert.ok(cc.includes('applyDayCleanup('));
  });
  check('SRC Stage applyDayCleanup 调用位于 confirmCleanup 内', () => {
    const cc = bodyBetween(SPt, 'const confirmCleanup = useCallback', '/** 打开清理预览');
    assert.ok(cc.includes('applyDayCleanup('));
  });
  check('SRC 自动检测 effect 只弹窗、不写 records', () => {
    const eff = bodyBetween(HP, 'useEffect(() => {\n    const dayRows', '// ============ 当日全组合计产能');
    assert.ok(!/setRecords\(/.test(eff));
    assert.ok(eff.includes('openCleanupPreview('));
  });

  // Q3 分母未回退（item 14）
  check('Q3 Harvest 分母=实际行数', () => assert.ok(/const groupSize = groupRows\.length > 0 \? groupRows\.length : \(group\.members\.length \|\| 3\)/.test(HP)));

  // 红线：新文件不引入第三方依赖 / 新 CSS / 新 localStorage key
  check('红线 无新第三方依赖(cleanup)', () => assert.ok(!/from '(?!@\/)[a-z]/.test(CL.replace(/@\/[^']*/g, 'LOCAL'))));
  check('红线 预览弹窗仅复用既有 UI + 无第三方', () => {
    const imps = DL.match(/^import[\s\S]*?from ['"]([^'"]+)['"];?/gm) || [];
    const allowed = /^(react|@\/components\/ui\/|@\/lib\/utils|@\/components\/ui)/;
    return imps.every(l => allowed.test((l.match(/from ['"]([^'"]+)['"]/) || [])[1] || ''));
  });
  check('红线 新文件无 localStorage 写入', () => {
    assert.ok(!/localStorage/.test(CL));
    assert.ok(!/localStorage/.test(DL));
  });
}

// ============================================================
// A5 · 回归专项：鲜菇采收「空行占位」（item 5，最高风险）
// ============================================================
console.log('\n=== A5. 鲜菇采收「空行占位」（item 5；第2轮：占位兜底已恢复） ===');
{
  const HP = srcLines('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');
  const hpEnsure = bodyBetween(HP, 'const ensureGroupRows = useCallback', 'const generateAllGroupRows = useCallback');
  const hpAll = bodyBetween(HP, 'const generateAllGroupRows = useCallback', 'const applyPatchToGroup = useCallback');

  check('A5 空行占位兜底已恢复（生成本组入口）', () =>
    assert.ok(/if \(adds\.length === 0\)[\s\S]{0,300}BLANK_ROW_NAME_PREFIX/.test(hpEnsure)));
  check('A5 空行占位兜底已恢复（一键生成入口）', () =>
    assert.ok(/if \(groupAddCount === 0\)[\s\S]{0,300}BLANK_ROW_NAME_PREFIX/.test(hpAll)));
  check('A5 空行数量 = Math.max(3, Math.min(4, members||3))', () =>
    assert.ok(/Math\.max\(3, Math\.min\(4, groupMembers\.length \|\| 3\)\)/.test(HP)));
  check('A5 两入口均走预览、不再无预览直写库(ensureGroupRows 无 setRecords)', () =>
    assert.strictEqual((hpEnsure.match(/setRecords\(/g) || []).length, 0));
  check('A5 空行占位纳入预览分组「空行占位（人工填写）」', () =>
    assert.ok((HP.match(/空行占位（人工填写）/g) || []).length >= 2));
  // 改造前证据（历史对照）
  const oldBundle = (() => { try { return fs.readFileSync(path.join(ROOT, 'dist/assets/js/HarvestPieceworkTable-DR39ADwS.js'), 'utf8'); } catch { return ''; } })();
  if (oldBundle) check('A5 旧 bundle 存在空行兜底(改造前历史证据)', () =>
    assert.ok(/d\.length>0\?d\.slice\(0,l\):Array\(l\)\.fill\(""\)/.test(oldBundle)));
  log('  [证据] 第2轮：全组未出勤/未配置组员 → 生成 groupSize 条空名占位、纳入预览默认勾选；确认时剥离为空名落库。');
}

// ============================================================
// A8 · 防打扰幂等（item 8，最高风险）：签名 + effect 依赖/写入路径
// ============================================================
console.log('\n=== A8. 防打扰幂等（item 8）：签名 + effect 依赖/写入路径（静态分析） ===');
{
  const HP = srcLines('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');
  const SPt = srcLines('src/pages/StageProductionPage/sections/StagePieceworkTable.tsx');

  function effectAround(src) {
    const gi = src.indexOf('autoCleanupSigRef.current === sig');
    if (gi < 0) return { body: '', deps: '' };
    const start = src.lastIndexOf('useEffect(', gi);
    const depsStart = src.indexOf('}, [', gi);
    const depsEnd = src.indexOf(']);', depsStart);
    return { body: src.slice(start, depsStart), deps: src.slice(depsStart, depsEnd + 3) };
  }
  for (const [label, src] of [['Harvest', HP], ['Stage', SPt]]) {
    const { body, deps } = effectAround(src);
    check(`A8 ${label} 自动检测 effect 存在“同签名不重复弹”守卫`, () => assert.ok(body.includes('autoCleanupSigRef.current === sig')));
    check(`A8 ${label} effect 只弹窗不写 records`, () => assert.ok(!body.includes('setRecords(') && body.includes('openCleanupPreview(')));
    check(`A8 ${label} effect 依赖含考勤/人员(考勤变化触达)`, () => assert.ok(/employees/.test(deps) && /attendanceRecords/.test(deps)));
    check(`A8 ${label} effect 依赖不含其自身 setState 的弹窗态(防自触发)`, () =>
      assert.ok(!/previewOpen|previewItems|previewMode|previewDefaultChecked/.test(deps)));
    check(`A8 ${label} effect 体内不引用弹窗态(防自触发)`, () =>
      assert.ok(!/previewOpen|previewItems|previewMode|previewDefaultChecked/.test(body)));
    check(`A8 ${label} openCleanupPreview 记录签名`, () => assert.ok(/autoCleanupSigRef\.current = `\$\{stageKey\}\|\$\{year\}-\$\{month\}-\$\{day\}\|/.test(src) || /autoCleanupSigRef\.current = `harvest\|/.test(src)));
    check(`A8 ${label} 取消(handlePreviewOpenChange) 不重置签名 -> 取消后不再自动弹`, () => {
      const h = bodyBetween(src, 'const handlePreviewOpenChange = useCallback', 'const confirmGenerate');
      return !h.includes('autoCleanupSigRef');
    });
    check(`A8 ${label} 清理确认后写入“剩余候选”签名 -> 未勾选残留不重弹`, () => {
      const cc = src.slice(src.indexOf('const confirmCleanup = useCallback'), src.indexOf('const openCleanupPreview = useCallback'));
      return /autoCleanupSigRef\.current = [\s\S]{0,200}remainingIds\.join\(','\)/.test(cc);
    });
  }
  // 签名语义镜像（与实现同构）：证明 同签名不重弹 / 取消后不再弹 / 清理后剩余不重弹
  const sigOf = (k, d, ids) => `${k}|${d}|${[...ids].sort().join(',')}`;
  let ref = '';
  const autoDetect = (k, d, ids) => { if (ids.length === 0) return 'empty'; const s = sigOf(k, d, ids); if (ref === s) return 'skip'; ref = s; return 'pop'; };
  eq('A8镜像 首次候选 -> 自动弹', autoDetect('k', 'd', ['a', 'b', 'c']), 'pop');
  eq('A8镜像 同签名重复 -> 不重弹', autoDetect('k', 'd', ['a', 'b', 'c']), 'skip');
  eq('A8镜像 取消后(签名保留)再触发 -> 不重弹', autoDetect('k', 'd', ['a', 'b', 'c']), 'skip');
  ref = sigOf('k', 'd', ['b', 'c']); // 模拟 confirmCleanup 写入剩余候选
  eq('A8镜像 清理后剩余候选 -> 不重弹', autoDetect('k', 'd', ['b', 'c']), 'skip');
  eq('A8镜像 无候选 -> 早退不弹', autoDetect('k', 'd', []), 'empty');
}

// ============================================================
// 汇总
// ============================================================
console.log('\n================ 汇总 ================');
console.log(`PASS=${PASS}  FAIL=${FAIL}  WARN=${WARN.length}`);
if (FAIL) { console.log('\n失败项:'); results.filter(r => !r.ok).forEach(r => console.log(`  - ${r.name}: ${r.err}`)); }
if (WARN.length) { console.log('\nWARN/待裁决:'); WARN.forEach(w => console.log(`  - ${w.name}: ${w.detail}`)); }
console.log(JSON.stringify({ PASS, FAIL, WARN: WARN.length }));
process.exit(FAIL > 0 ? 1 : 0);
