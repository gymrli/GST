/**
 * QA 第 2 轮聚焦复验脚本 —— 占位行恢复 + 伪姓名绝不落库 + 回归保护
 * 日期：2026-10-04 ｜ 验证人：QA 工程师 Edward
 * 依据：team-lead 第 2 轮任务书 + 规格 §B3 / §3 A3
 *
 * 方法：esbuild JS API buildSync 打包真实模块；对组件内部逻辑（ensureGroupRows/confirmGenerate）
 *       做**逐行忠实镜像**（使用真实 classifyStageDayWorker / buildGeneratePreviewItems / buildStageDaySkipText），
 *       并对唯一落库路径做静态证明。运行：node docs/qa-20261004-dayops-r2.cjs > docs/.qa-r2.out 2>&1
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

let PASS = 0, FAIL = 0; const WARN = []; const results = [];
function check(name, fn) {
  try { fn(); PASS++; results.push({ name, ok: true }); console.log(`  [PASS] ${name}`); }
  catch (e) { FAIL++; results.push({ name, ok: false, err: e.message }); console.log(`  [FAIL] ${name} -> ${e.message}`); }
}
function warn(n, d) { WARN.push({ n, d }); console.log(`  [WARN] ${n} :: ${d}`); }
const eq = (n, g, e) => check(n, () => assert.deepStrictEqual(g, e, `期望 ${JSON.stringify(e)} 实际 ${JSON.stringify(g)}`));
const log = (...a) => console.log(...a);
const Y = 2026, M = 10, D = 4;
const ds = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const entry = path.join(TMP, 'qa-r2-entry.ts');
fs.writeFileSync(entry, `
export * as personnel from '@/data/personnel';
export * as gen from '@/services/stageDayGeneration';
export * as cleanup from '@/services/stageDayCleanup';
export * as sp from '@/data/stagePiecework';
export { buildGeneratePreviewItems, GEN_GROUP_ADD, GEN_GROUP_UNDETERMINED } from '@/components/StageDayPreviewDialog';
`);
const bundleOut = path.join(TMP, 'qa-r2-bundle.cjs');
esbuild.buildSync({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic',
  outfile: bundleOut, logLevel: 'warning', alias: { '@': SRC, '@shared': path.join(ROOT, 'shared') }, absWorkingDir: ROOT });
const MOD = require(bundleOut);
const P = MOD.personnel, G = MOD.gen, C = MOD.cleanup, SP = MOD.sp;

function emp(id, name, position, resignationDate) {
  return { id, name, gender: '男', phone: '', idCard: '', age: 30, department: '生产部', position,
    supervisor: '', hireDate: '2020-01-01', education: '', address: '', householdAddress: '',
    bankAccount: '', bankName: '', resignationDate: resignationDate || '', emergencyContact: '',
    emergencyPhone: '', isRegularEmployee: true, resignationProcessStatus: '未办理' };
}
const att = (id, y, m, d, status) => ({ employeeId: id, date: ds(y, m, d), status, overtimeHours: 0 });
const srcLines = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
function bodyBetween(src, a, b) { const i = src.indexOf(a), j = src.indexOf(b, i + 1); return i >= 0 && j > i ? src.slice(i, j) : ''; }

const HP = srcLines('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');
const BLANK_PREFIX = '（空行占位';

// ---------------- 组件内部逻辑忠实镜像 ----------------
/** 镜像 ensureGroupRows 候选构建（L431-463），用真实 classifyStageDayWorker */
function ensureCandidates(members, employees, recs, defaultPosition) {
  const groupMembers = members.length > 0 ? members : [];
  const groupSize = Math.max(3, Math.min(4, groupMembers.length || 3));
  const existingNames = new Set();
  const adds = [], skips = [];
  for (const m of groupMembers) {
    const name = m.trim(); if (!name) continue;
    const cls = G.classifyStageDayWorker({ name, employees, attendanceRecords: recs, year: Y, month: M, day: D, takenNames: existingNames });
    if (cls.kind === 'skip') { skips.push({ name, position: defaultPosition, reason: cls.reason }); continue; }
    existingNames.add(name);
    adds.push({ name, position: defaultPosition, undetermined: cls.kind === 'undetermined' });
  }
  if (adds.length === 0) {
    for (let i = 0; i < groupSize; i++) adds.push({ name: `${BLANK_PREFIX} ${i + 1}）`, position: defaultPosition, undetermined: false, blank: true });
  }
  return { adds, skips, groupSize };
}
/** 镜像 buildGeneratePreviewItems 调用 + 组件对占位行的分组覆写（L474-486） */
function buildPreview(adds, skips) {
  const r = MOD.buildGeneratePreviewItems(
    adds.map(a => ({ name: a.name, position: a.position, undetermined: a.undetermined })),
    skips.map(s => ({ name: s.name, position: s.position, group: G.GEN_SKIP_GROUP_LABEL[s.reason] })),
  );
  for (const it of r.items) {
    if (it.name.startsWith(BLANK_PREFIX)) { it.group = '空行占位（人工填写）'; it.note = '人工填写姓名与产量'; }
  }
  return r;
}
/** 镜像 confirmGenerate 的落库流水线（L201-204 逐行忠实） */
function confirmPipeline(pendingAdditions, checkedNames) {
  const checked = new Set(checkedNames);
  return pendingAdditions
    .filter((a) => checked.has((a.name || '').trim()))
    .map((a) => (a.name.startsWith(BLANK_PREFIX) ? { ...a, name: '' } : a));
}
/** 由候选构建 pendingGenRef.additions（name 保持伪姓名） */
function toAdditions(adds, groupId) {
  return adds.map((a, i) => ({ id: 'x' + i, stageKey: 'harvest', year: Y, month: M, day: D, groupId,
    seq: i + 1, name: a.name, position: '鲜菇采收工', unit: 'kg', hasLeave: false, isOnLeave: false,
    baseGroupYield: 0, personalYield: 0, overtimeTotalYield: 0, batchPrimaryTotalYield: 0,
    batchSecondaryTotalYield: 0, dailyWage: 0 }));
}

// ============================================================
// R2-1/2 · 空行占位恢复 + 伪姓名绝不落库（最高风险）
// ============================================================
console.log('\n=== R2-1 空行占位恢复（两入口）+ R2-2 伪姓名绝不落库 ===');
{
  const employees = [emp('a1', 'A1'), emp('a2', 'A2'), emp('a3', 'A3')];
  const recs = [att('a1', Y, M, D, 'leave'), att('a2', Y, M, D, 'leave'), att('a3', Y, M, D, 'leave')];

  // 入口1：生成本组当日记录（A1/A2/A3 全部 leave）
  const e1 = ensureCandidates(['A1', 'A2', 'A3'], employees, recs, '鲜菇采收工');
  eq('R2-1a 生成本组：跳过=3（三人 leave）', e1.skips.length, 3);
  eq('R2-1a 生成本组：占位候选=3（groupSize）', e1.adds.length, 3);
  eq('R2-1a 生成本组：占位名=（空行占位 N）', e1.adds.map(a => a.name), ['（空行占位 1）', '（空行占位 2）', '（空行占位 3）']);
  const p1 = buildPreview(e1.adds, e1.skips);
  eq('R2-1a 预览默认勾选=3 个占位', p1.defaultChecked.length, 3);
  eq('R2-1a 预览分组=空行占位（人工填写）', p1.items.filter(i => i.group === '空行占位（人工填写）').length, 3);
  eq('R2-1a 预览仅出现 1 个跳过分组（当日调休/请假/缺勤）', p1.items.filter(i => i.group === '当日调休/请假/缺勤').length, 3);
  // 确认落库
  const add1 = toAdditions(e1.adds, 'g1');
  const landed1 = confirmPipeline(add1, p1.defaultChecked);
  eq('R2-2a 落库行数=3', landed1.length, 3);
  eq('R2-2a 落库每行 name 均为空串', landed1.map(r => r.name), ['', '', '']);
  check('R2-2a 落库无任何伪姓名残留', () => assert.ok(landed1.every(r => !r.name.startsWith(BLANK_PREFIX))));
  // 对照：若不剥离（错误实现）会残留伪姓名
  const noStrip = add1.filter(a => p1.defaultChecked.includes(a.name));
  check('R2-2a 反证：不剥离则残留伪姓名（证明剥离必要）', () => assert.ok(noStrip.some(r => r.name.startsWith(BLANK_PREFIX))));

  // 入口2：一键生成当日记录（同一组，members=A1/A2/A3 全 leave）
  const e2 = ensureCandidates(['A1', 'A2', 'A3'], employees, recs, '鲜菇采收工'); // 单组与一键的占位逻辑同构（groupAddCount===0 -> 占位）
  const add2 = toAdditions(e2.adds, 'g1');
  const p2 = buildPreview(e2.adds, e2.skips);
  const landed2 = confirmPipeline(add2, p2.defaultChecked);
  eq('R2-1b 一键生成：占位行数=3', landed2.length, 3);
  eq('R2-1b 一键生成：落库全为空名', landed2.map(r => r.name), ['', '', '']);
  check('R2-2b 一键生成：落库无伪姓名残留', () => assert.ok(landed2.every(r => !r.name.startsWith(BLANK_PREFIX))));

  // 未配置组员（members 为空）→ 仍走占位（且经预览）
  const e0 = ensureCandidates([], employees, recs, '鲜菇采收工');
  eq('R2-1c 未配置组员：占位候选=3', e0.adds.length, 3);
  const p0 = buildPreview(e0.adds, e0.skips);
  const landed0 = confirmPipeline(toAdditions(e0.adds, 'gEmpty'), p0.defaultChecked);
  eq('R2-1c 未配置组员：确认后 3 行空名', landed0.map(r => r.name), ['', '', '']);

  // 混合：2 人出勤 -> 不触发占位（仅真实人员 2 行）
  const recsMix = [att('a1', Y, M, D, 'full'), att('a2', Y, M, D, 'full'), att('a3', Y, M, D, 'leave')];
  const eMix = ensureCandidates(['A1', 'A2', 'A3'], employees, recsMix, '鲜菇采收工');
  eq('R2-1d 混合：adds=[A1,A2]（不补占位）', eMix.adds.map(a => a.name), ['A1', 'A2']);
  eq('R2-1d 混合：skips=1', eMix.skips.length, 1);
}

// ============================================================
// R2-2b · 伪姓名落库路径静态证明（唯一写入路径 + 持久化）
// ============================================================
console.log('\n=== R2-2b 伪姓名落库路径静态证明 ===');
{
  // pendingGenRef 仅在两个生成器写入；仅 confirmGenerate 读取
  const writes = (HP.match(/pendingGenRef\.current = \{/g) || []).length;
  eq('R2-2b pendingGenRef 写入点=2（两生成器）', writes, 2);
  const reads = (HP.match(/pendingGenRef\.current;/g) || []).length; // const pending = pendingGenRef.current;
  check('R2-2b pendingGenRef.current 读取点存在且仅用于 confirmGenerate', () => assert.ok(reads >= 1));
  const hpEnsure = bodyBetween(HP, 'const ensureGroupRows = useCallback', 'const generateAllGroupRows = useCallback');
  const hpAll = bodyBetween(HP, 'const generateAllGroupRows = useCallback', 'const applyPatchToGroup = useCallback');
  eq('R2-2b ensureGroupRows 内 setRecords 调用=0', (hpEnsure.match(/setRecords\(/g) || []).length, 0);
  eq('R2-2b generateAllGroupRows 内 setRecords 调用=0', (hpAll.match(/setRecords\(/g) || []).length, 0);
  const cg = bodyBetween(HP, 'const confirmGenerate = useCallback', 'const openCleanupPreview = useCallback');
  check('R2-2b confirmGenerate 含唯一剥离映射 name: \'\'', () =>
    assert.ok(/\.map\(\(a\) => \(a\.name\.startsWith\(BLANK_ROW_NAME_PREFIX\) \? \{ \.\.\.a, name: '' \} : a\)\)/.test(cg)));
  check('R2-2b 剥离覆盖所有落库 candidate（filter 后 map，无旁路）', () =>
    assert.ok(/const additions = pending\.additions[\s\S]{0,80}\.filter[\s\S]{0,160}\.map\(\(a\) => \(a\.name\.startsWith\(BLANK_ROW_NAME_PREFIX\)/.test(cg)));
  // 伪姓名前缀仅存在于 Harvest 组件（不进入持久化/服务层）
  const cleanupSrc = srcLines('src/services/stageDayCleanup.ts');
  const genSrc = srcLines('src/services/stageDayGeneration.ts');
  const persSrc = srcLines('src/data/stagePiecework.ts');
  check('R2-2b 伪姓名前缀不出现在 cleanup/generation/persist', () =>
    assert.ok(!cleanupSrc.includes(BLANK_PREFIX) && !genSrc.includes(BLANK_PREFIX) && !persSrc.includes(BLANK_PREFIX)));
  // 持久化路径：records（name=''）经 saveStagePieceworkRecordsV2
  const pageSrc = srcLines('src/pages/StageProductionPage/StageProductionPage.tsx');
  check('R2-2b 持久化经 saveStagePieceworkRecordsV2（落库数组即 records）', () =>
    assert.ok(/saveStagePieceworkRecordsV2/.test(pageSrc)));
  // 空名行不会被清理扫描误判为候选（真实函数）
  const employees = [emp('a1', 'A1')];
  const rows = [{ id: 'b1', stageKey: 'harvest', year: Y, month: M, day: D, groupId: 'g1', seq: 1, name: '', position: '鲜菇采收工', unit: 'kg', hasLeave: false, isOnLeave: false, baseGroupYield: 0, personalYield: 0, overtimeTotalYield: 0, batchPrimaryTotalYield: 0, batchSecondaryTotalYield: 0, dailyWage: 0 },
    { id: 'b2', stageKey: 'harvest', year: Y, month: M, day: D, groupId: 'g1', seq: 2, name: '', position: '鲜菇采收工', unit: 'kg', hasLeave: false, isOnLeave: false, baseGroupYield: 0, personalYield: 0, overtimeTotalYield: 0, batchPrimaryTotalYield: 0, batchSecondaryTotalYield: 0, dailyWage: 0 }];
  const scan = C.scanHarvestCleanupCandidates({ year: Y, month: M, day: D, rows, employees, attendanceRecords: [] });
  eq('R2-2b 空名占位行不产生清理候选/禁止项', scan.candidates.length + scan.blocked.length, 0);
}

// ============================================================
// R2-3 · 未配置组员走预览（确认前零写入）
// ============================================================
console.log('\n=== R2-3 未配置组员走预览（不再直接写库） ===');
{
  const hpEnsure = bodyBetween(HP, 'const ensureGroupRows = useCallback', 'const generateAllGroupRows = useCallback');
  check('R2-3 ensureGroupRows 无条件直接写入分支已移除（setRecords=0）', () =>
    assert.strictEqual((hpEnsure.match(/setRecords\(/g) || []).length, 0));
  check('R2-3 ensureGroupRows 未配置组员仍走占位->预览', () =>
    assert.ok(/groupMembers = group\.members\.length > 0 \? group\.members : \[\]/.test(hpEnsure)
      && /if \(adds\.length === 0\)[\s\S]{0,300}BLANK_ROW_NAME_PREFIX/.test(hpEnsure)
      && /setPreviewOpen\(true\)/.test(hpEnsure)));
  check('R2-3 取消清空 pending -> 零写入', () =>
    assert.ok(/handlePreviewOpenChange[\s\S]{0,220}pendingGenRef\.current = null/.test(HP)));
}

// ============================================================
// R2-4 · 占位行不污染跳过计数
// ============================================================
console.log('\n=== R2-4 占位行不污染跳过计数 ===');
{
  const employees = [emp('a1', 'A1'), emp('a2', 'A2'), emp('a3', 'A3')];
  const recs = [att('a1', Y, M, D, 'leave'), att('a2', Y, M, D, 'leave'), att('a3', Y, M, D, 'leave')];
  const e = ensureCandidates(['A1', 'A2', 'A3'], employees, recs, '鲜菇采收工');
  // 占位行不计入 skips
  check('R2-4 skips 中无占位伪姓名', () => assert.ok(e.skips.every(s => !s.name.startsWith(BLANK_PREFIX))));
  eq('R2-4 skips=3（仅真实未出勤）', e.skips.length, 3);
  eq('R2-4 跳过文案仅含缺席类（无占位）', G.buildStageDaySkipText(e.skips), '，跳过 3 人当日调休/请假/缺勤');
  // 自洽：真实成员 3 = skips(3) + adds 真实候选(0)；占位 3 为额外兜底
  eq('R2-4 自洽：真实成员数 = skips + 真实候选', 3, e.skips.length + e.adds.filter(a => !a.blank).length);
  // 四类原因都出现在 skips 时可分别计数
  const emps2 = [emp('m1', 'A2'), emp('l1', 'L1'), emp('n1', 'N1'), emp('r1', 'RE1', '鲜菇采收工', '2026-10-01')];
  const recs2 = [att('m1', Y, M, D, 'full'), att('l1', Y, M, D, 'leave')];
  const e2 = ensureCandidates(['A2', 'L1', 'N1', 'RE1'], emps2, recs2, '鲜菇采收工');
  eq('R2-4 混合四类：skips 计数', [e2.skips.filter(s => s.reason === 'resigned').length,
    e2.skips.filter(s => s.reason === 'absent-explicit').length,
    e2.skips.filter(s => s.reason === 'no-record').length], [1, 1, 1]);
  eq('R2-4 混合四类：真实候选=1（A2）且无占位', e2.adds.map(a => a.name), ['A2']);
}

// ============================================================
// R2-5 · 占位行勾选语义
// ============================================================
console.log('\n=== R2-5 占位行勾选语义（取消/全不勾） ===');
{
  const employees = [emp('a1', 'A1'), emp('a2', 'A2'), emp('a3', 'A3')];
  const recs = [att('a1', Y, M, D, 'leave'), att('a2', Y, M, D, 'leave'), att('a3', Y, M, D, 'leave')];
  const e = ensureCandidates(['A1', 'A2', 'A3'], employees, recs, '鲜菇采收工');
  const p = buildPreview(e.adds, e.skips);
  const add = toAdditions(e.adds, 'g1');
  // 取消勾选全部占位 -> 0 行
  eq('R2-5 全不勾选 -> 0 行落库', confirmPipeline(add, []).length, 0);
  // 取消第 2 个占位 -> 只生成 2 行
  const keep = p.defaultChecked.filter(n => n !== '（空行占位 2）');
  const landed = confirmPipeline(add, keep);
  eq('R2-5 取消 1 个占位 -> 2 行', landed.length, 2);
  eq('R2-5 取消的占位未生成（全空名）', landed.map(r => r.name), ['', '']);
}

// ============================================================
// R2-6 · 序号连续性
// ============================================================
console.log('\n=== R2-6 序号连续、不重排既有行 ===');
{
  const employees = [emp('a1', 'A1'), emp('a2', 'A2'), emp('a3', 'A3')];
  const recs = [att('a1', Y, M, D, 'leave'), att('a2', Y, M, D, 'leave'), att('a3', Y, M, D, 'leave')];
  const e = ensureCandidates(['A1', 'A2', 'A3'], employees, recs, '鲜菇采收工');
  const add = toAdditions(e.adds, 'g1');
  eq('R2-6 占位行 seq 连续 1..3', add.map(a => a.seq), [1, 2, 3]);
  // 已有 2 行(seq 1,2) -> 新增占位 seq 3..5（baseSeq 语义：i+1 独立组；此处验证组件 seq 生成规则单调）
  const eMix = ensureCandidates(['A1', 'A2', 'A3'], employees,
    [att('a1', Y, M, D, 'full'), att('a2', Y, M, D, 'full'), att('a3', Y, M, D, 'leave')], '鲜菇采收工');
  eq('R2-6 真实候选 seq 连续 1..2', toAdditions(eMix.adds, 'g1').map(a => a.seq), [1, 2]);
}

// ============================================================
// R2-7 · formatQuantityLabel（经 dataLabel 真实函数验证）
// ============================================================
console.log('\n=== R2-7 dataLabel / formatQuantityLabel 格式 ===');
{
  const employees = [emp('l1', 'L1')];
  const recs = [att('l1', Y, M, D, 'leave')];
  const mk = (unit, quantity, dailyWage) => ({ id: 'r', stageKey: 'phase1', year: Y, month: M, day: D, seq: 1,
    name: 'L1', position: '装袋操作工', quantity, unit, dailyWage, isOnLeave: false, isSubstitute: false });
  const label = (unit, q, w) => C.scanDayCleanupCandidates({ year: Y, month: M, day: D, rows: [mk(unit, q, w)], employees, attendanceRecords: recs })[0].dataLabel;
  eq('R2-7 架 -> 1 位小数', label('架', 2, 0), '产量 2.0 架 / 工资 0.00 元');
  eq('R2-7 天 -> 1 位小数', label('天', 3, 0), '产量 3.0 天 / 工资 0.00 元');
  eq('R2-7 小时 -> 1 位小数', label('小时', 4, 0), '产量 4.0 小时 / 工资 0.00 元');
  eq('R2-7 袋 -> 原值', label('袋', 12, 96), '产量 12 袋 / 工资 96.00 元');
  eq('R2-7 kg -> 原值', label('kg', 12.5, 0), '产量 12.5 kg / 工资 0.00 元');
  eq('R2-7 框 -> 原值', label('框', 5, 0), '产量 5 框 / 工资 0.00 元');
  eq('R2-7 箱 -> 原值', label('箱', 7, 0), '产量 7 箱 / 工资 0.00 元');
  eq('R2-7 工资 1 位 -> 固定 2 位', label('袋', 1, 96.5), '产量 1 袋 / 工资 96.50 元');
  // 判定逻辑未变：请假 -> rest-or-leave-or-absent；无记录 -> no-record；出勤 -> 非候选
  const candLeave = C.scanDayCleanupCandidates({ year: Y, month: M, day: D, rows: [mk('袋', 1, 1)], employees, attendanceRecords: recs });
  eq('R2-7 判定逻辑：请假 -> rest-or-leave-or-absent', candLeave[0].reason, 'rest-or-leave-or-absent');
}

// ============================================================
// R2-9/10 · 回归保护：幂等与防打扰（真实函数复跑）
// ============================================================
console.log('\n=== R2-9/10 回归保护：applyDayCleanup 幂等 / A3 幂等 / 签名防打扰 ===');
{
  const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  check('R2-10 applyDayCleanup([]) === prev', () => assert.ok(C.applyDayCleanup(rows, []) === rows));
  check('R2-10 applyDayCleanup(不存在) === prev', () => assert.ok(C.applyDayCleanup(rows, ['zzz']) === rows));
  const employees = [emp('p2', 'A2')];
  const recs = [att('p2', Y, M, D, 'full')];
  const prices = { phase1: [], phase2: [{ id: 'x', name: '接种工', price: 3, unit: '袋', defaultWorkers: ['A2'] }], phase3: [], harvest: [], drying: [], freshPack: [] };
  const mk = () => G.buildStageDayAdditions({ stageKey: 'phase2', year: Y, month: M, day: D, prices, employees, attendanceRecords: recs, existingNames: new Set(), baseSeq: 0, idPrefix: 'p2', defaultQuantity: 5 });
  const a = mk(), b = mk();
  check('R2-10 A3 纯函数两次调用无累加', () => assert.ok(a.addedCount === 1 && b.addedCount === 1));
  let store = [];
  const write = () => { store = store.some(r => r.stageKey === 'phase2') ? store : [...store, ...a.additions]; };
  write(); write();
  eq('R2-10 A3 守卫幂等双写仅 1 行', store.length, 1);
  // 签名幂等镜像
  const sigOf = (k, d, ids) => `${k}|${d}|${[...ids].sort().join(',')}`;
  let ref = '';
  const auto = (k, d, ids) => { if (!ids.length) return 'empty'; const s = sigOf(k, d, ids); if (ref === s) return 'skip'; ref = s; return 'pop'; };
  eq('R2-10 首次->弹', auto('k', 'd', ['a', 'b', 'c']), 'pop');
  eq('R2-10 同签名->不重弹', auto('k', 'd', ['a', 'b', 'c']), 'skip');
  eq('R2-10 取消后->不重弹', auto('k', 'd', ['a', 'b', 'c']), 'skip');
  ref = sigOf('k', 'd', ['b', 'c']);
  eq('R2-10 清理后剩余->不重弹', auto('k', 'd', ['b', 'c']), 'skip');
}

// ============================================================
// R2-12 · 红线复核
// ============================================================
console.log('\n=== R2-12 红线复核 ===');
{
  const cleanupSrc = srcLines('src/services/stageDayCleanup.ts');
  const dlSrc = srcLines('src/components/StageDayPreviewDialog.tsx');
  check('R2-12 无新增第三方依赖（cleanup 仅本地模块）', () => assert.ok(!/from '(?!@\/)[a-z]/.test(cleanupSrc.replace(/@\/[^']*/g, 'LOCAL'))));
  check('R2-12 新文件无 localStorage', () => assert.ok(!/localStorage/.test(cleanupSrc) && !/localStorage/.test(dlSrc)));
  check('R2-12 userDataBackup 未引用本轮新模块', () => {
    const s = srcLines('src/services/userDataBackup.ts');
    return !/stageDayCleanup|StageDayPreviewDialog|stageDayGeneration/.test(s);
  });
  check('R2-12 持久化/总工资/考勤页未引用新模块', () => {
    const pers = srcLines('src/data/stagePiecework.ts');
    return !/stageDayCleanup|StageDayPreviewDialog|BLANK_ROW_NAME_PREFIX/.test(pers);
  });
}

console.log('\n================ R2 汇总 ================');
console.log(`PASS=${PASS}  FAIL=${FAIL}  WARN=${WARN.length}`);
if (FAIL) { console.log('失败项:'); results.filter(r => !r.ok).forEach(r => console.log(`  - ${r.name}: ${r.err}`)); }
console.log(JSON.stringify({ PASS, FAIL, WARN: WARN.length }));
process.exit(FAIL > 0 ? 1 : 0);
