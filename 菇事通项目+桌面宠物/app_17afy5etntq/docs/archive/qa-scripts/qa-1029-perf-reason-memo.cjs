/**
 * QA：绩效考核录入「事由内容」+ 任务备忘录显示「日期（YYYY-MM-DD）+ 事由」（2026-10-29）
 *
 * 用户需求：
 *   总工资核算 → 绩效考核录入：新增「事由内容」填写；
 *   选择日期、人员、金额录入后，备忘录中需要显示日期（年-月-日）与事由内容。
 *
 * 覆盖：
 *   A. buildManualDeductionLines：reason 透传 / 裁剪 / 不传保持旧行为 / 不影响金额与日期
 *   B. applyParsedDeductions：明细落 reason、delta.entries 为该月该人完整明细（含本次）
 *   C. deductionMemoNote：逐条「日期 事由：xxx，扣 N 元」+ 本次/累计行 + 超长截断
 *   D. recordDeductionDeltasToMemo：新建/幂等更新、备注含日期与事由、历史保留
 *   E. 存储读写：reason 持久化 / 历史数据（无 reason）兼容
 *   F. UI / 源码接线
 *
 * 运行：node docs/qa-1029-perf-reason-memo.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1029pr-'));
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
function assertIncludes(id, name, haystack, needle) {
  assert(id, name, typeof haystack === 'string' && haystack.includes(needle),
    `未包含 ${JSON.stringify(needle)}；实际：${JSON.stringify(haystack)}`);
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
  buildManualDeductionLines, summarizeManualDeductions,
  applyParsedDeductions, deductionMemoContent, deductionMemoNote,
  recordDeductionDeltasToMemo, loadPerfDeductions, savePerfDeductions,
  getPerfDeduction, parseDeductionText, PERF_DEDUCTION_KEY,
} from '@/services/perfDeduction';
export { loadTaskMemos, TASK_MEMO_BASE_KEY } from '@/services/taskMemo';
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
console.log(' 菇事通 QA：2026-10-29 绩效考核「事由内容」+ 备忘录日期');
console.log('==============================================================\n');

// ============ A. buildManualDeductionLines ============
console.log('=== A. 表单录入 → 解析行（事由透传） ===');

const ROWS = [
  { name: '张三', amount: 50 },
  { name: '李四', amount: 30 },
];

const linesWithReason = mod.buildManualDeductionLines(['2026-10-14', '2026-10-15'], ROWS, '未按规范穿戴劳保用品');
assertEq('A1', '每个日期各生成一行（2 天）', linesWithReason.length, 2);
assertEq('A2', '每行都带同一事由', linesWithReason.map((l) => l.reason), [
  '未按规范穿戴劳保用品', '未按规范穿戴劳保用品',
]);
assertEq('A3', '日期与金额不受事由影响', linesWithReason[0].items, [
  { name: '张三', amount: 50 }, { name: '李四', amount: 30 },
]);
assertIncludes('A4', 'raw 文本附带事由（便于核对）', linesWithReason[0].raw, '事由：未按规范穿戴劳保用品');

const linesNoReason = mod.buildManualDeductionLines(['2026-10-14'], ROWS);
assert('A5', '不传事由 → 无 reason 字段（保持旧行为）',
  linesNoReason.every((l) => l.reason === undefined), JSON.stringify(linesNoReason.map((l) => l.reason)));

const linesTrim = mod.buildManualDeductionLines(['2026-10-14'], ROWS, '   交接班记录漏填  ');
assertEq('A6', '事由首尾空白被裁剪', linesTrim[0].reason, '交接班记录漏填');

const linesEmpty = mod.buildManualDeductionLines(['2026-10-14'], ROWS, '   ');
assert('A7', '全空白事由 → 视为未填（无 reason 字段）',
  linesEmpty[0].reason === undefined, `实际 ${JSON.stringify(linesEmpty[0].reason)}`);

const sum = mod.summarizeManualDeductions(['2026-10-14', '2026-10-15'], ROWS);
assertEq('A8', '汇总口径不变（2 人 × 2 天 = 4 条，160 元）',
  [sum.personCount, sum.dayCount, sum.entryCount, sum.totalAmount], [2, 2, 4, 160]);

// 文字识别路径也支持「事由：xxx」（2026-10-29）
const textLines = mod.parseDeductionText('2026/10/14；张三、李四；扣除绩效50元/人；事由：未按规范穿戴劳保用品');
assertEq('A9', '文字识别抽取事由', textLines[0].reason, '未按规范穿戴劳保用品');
assertEq('A10', '事由不污染姓名识别', textLines[0].items, [
  { name: '张三', amount: 50 }, { name: '李四', amount: 50 },
]);
const textNoReason = mod.parseDeductionText('2026/10/15；赵六扣除绩效30元');
assert('A11', '文字识别未写事由 → 无 reason 字段',
  textNoReason[0].reason === undefined, String(textNoReason[0].reason));
assertEq('A12', '文字识别「原因：」同义写法',
  mod.parseDeductionText('2026/10/16；钱七扣除绩效20元；原因：迟到').at(0).reason, '迟到');

// ============ B. applyParsedDeductions ============
console.log('\n=== B. 累积应用（明细落事由 + delta 带完整明细） ===');

const store0 = {};
const r1 = mod.applyParsedDeductions(store0, mod.buildManualDeductionLines(['2026-10-14'], ROWS, '未按规范穿戴劳保用品'));
const zhang1 = r1.store['2026-10']['张三'];
assertEq('B1', '明细写入事由', zhang1.entries[0], { date: '2026-10-14', amount: 50, reason: '未按规范穿戴劳保用品' });
assertEq('B2', '累积金额正确', zhang1.total, 50);
assertEq('B3', 'delta 携带该月该人明细（1 条）', r1.deltas.find((d) => d.name === '张三').entries.length, 1);

// 追加第二批（不同日期 + 不同事由）
const r2 = mod.applyParsedDeductions(r1.store, mod.buildManualDeductionLines(['2026-10-20'], [{ name: '张三', amount: 20 }], '迟到'));
const zhang2 = r2.store['2026-10']['张三'];
assertEq('B4', '两批明细都保留（含各自事由）', zhang2.entries.map((e) => [e.date, e.amount, e.reason]), [
  ['2026-10-14', 50, '未按规范穿戴劳保用品'],
  ['2026-10-20', 20, '迟到'],
]);
assertEq('B5', 'delta 带完整明细（2 条，按录入顺序）',
  r2.deltas.find((d) => d.name === '张三').entries.map((e) => e.date), ['2026-10-14', '2026-10-20']);
assertEq('B6', '累积与本次金额', [zhang2.total, r2.deltas.find((d) => d.name === '张三').delta], [70, 20]);

// 无事由（文字识别路径）不写 reason 字段
const r3 = mod.applyParsedDeductions({}, mod.buildManualDeductionLines(['2026-10-14'], [{ name: '王五', amount: 10 }]));
assert('B7', '不填事由 → 明细不含 reason 字段',
  r3.store['2026-10']['王五'].entries[0].reason === undefined,
  JSON.stringify(r3.store['2026-10']['王五'].entries[0]));

// ============ C. deductionMemoNote ============
console.log('\n=== C. 备忘录备注文案（日期 + 事由） ===');

const deltaOne = r1.deltas.find((d) => d.name === '张三');
const noteOne = mod.deductionMemoNote(deltaOne);
const noteLines = noteOne.split('\n');
assertEq('C1', '首行 = 日期（YYYY-MM-DD）+ 事由 + 金额',
  noteLines[0], '2026-10-14 事由：未按规范穿戴劳保用品，扣 50.00 元');
assertEq('C2', '末行 = 本次新增 / 本月累计',
  noteLines[noteLines.length - 1], '本次新增 50.00 元，本月累计 50.00 元');
assert('C3', '日期为 年-月-日 格式（4-2-2 补零）',
  /^\d{4}-\d{2}-\d{2} /.test(noteLines[0]), noteLines[0]);

const noteTwo = mod.deductionMemoNote(r2.deltas.find((d) => d.name === '张三'));
assertEq('C4', '两次录入 → 两行明细 + 汇总行',
  noteTwo.split('\n'), [
    '2026-10-14 事由：未按规范穿戴劳保用品，扣 50.00 元',
    '2026-10-20 事由：迟到，扣 20.00 元',
    '本次新增 20.00 元，本月累计 70.00 元',
  ]);

const noteNoReason = mod.deductionMemoNote(r3.deltas.find((d) => d.name === '王五'));
assertEq('C5', '无事由 → 只显示日期与金额',
  noteNoReason.split('\n')[0], '2026-10-14 扣 10.00 元');

// 超长截断（>20 条只保留最近 20 条并提示省略数量）
const manyEntries = Array.from({ length: 25 }, (_, i) => ({
  date: `2026-10-${String(i + 1).padStart(2, '0')}`, amount: 1, reason: '迟到',
}));
const noteMany = mod.deductionMemoNote({ monthKey: '2026-10', name: '赵六', delta: 25, total: 25, entries: manyEntries });
assertIncludes('C6', '超过 20 条提示省略数量', noteMany, '（较早 5 条已省略）');
assertEq('C7', '最多列出 20 条明细 + 省略行 + 汇总行', noteMany.split('\n').length, 1 + 20 + 1);

// ============ D. recordDeductionDeltasToMemo ============
console.log('\n=== D. 写入任务备忘录 ===');

memStore.clear();
const memoWrite1 = mod.recordDeductionDeltasToMemo(r1.deltas);
assertEq('D1', '首次写入：新建（张三 / 李四 各 1 条）', [memoWrite1.created, memoWrite1.updated], [2, 0]);

let memos = mod.loadTaskMemos();
const zhangMemo = memos.find((m) => m.content === '绩效考核累积扣除｜2026-10｜张三');
assert('D2', '备忘录标题口径保持不变（幂等匹配）', !!zhangMemo, JSON.stringify(memos.map((m) => m.content)));
assertIncludes('D3', '备忘录备注含日期（年-月-日）', zhangMemo.note, '2026-10-14');
assertIncludes('D4', '备忘录备注含事由内容', zhangMemo.note, '未按规范穿戴劳保用品');
assertIncludes('D5', '备忘录备注含累计金额', zhangMemo.note, '本月累计 50.00 元');

// 同月同人再次录入 → 更新既有条目，不重复新建
const memoWrite2 = mod.recordDeductionDeltasToMemo(r2.deltas);
assertEq('D6', '再次录入：更新而非新建（本批仅张三 1 人）', [memoWrite2.created, memoWrite2.updated], [0, 1]);
memos = mod.loadTaskMemos();
assertEq('D7', '备忘录条目数不膨胀（仍 2 条）', memos.length, 2);
const zhangMemo2 = memos.find((m) => m.content === '绩效考核累积扣除｜2026-10｜张三');
assertEq('D8', '两次录入的日期与事由都在备忘录里', zhangMemo2.note.split('\n').slice(0, 2), [
  '2026-10-14 事由：未按规范穿戴劳保用品，扣 50.00 元',
  '2026-10-20 事由：迟到，扣 20.00 元',
]);
assertEq('D9', '更新后备注金额同步（累计 70）',
  zhangMemo2.note.split('\n').slice(-1)[0], '本次新增 20.00 元，本月累计 70.00 元');
assert('D10', '更新后重置完成状态（回到待完成）', zhangMemo2.done === false, String(zhangMemo2.done));

// ============ E. 存储读写 ============
console.log('\n=== E. 扣除记录持久化 ===');

memStore.clear();
mod.savePerfDeductions(r2.store);
const reloaded = mod.loadPerfDeductions();
assertEq('E1', '事由随明细持久化（重新加载仍在）',
  reloaded['2026-10']['张三'].entries.map((e) => e.reason),
  ['未按规范穿戴劳保用品', '迟到']);
assertEq('E2', '重新加载后总额不变', reloaded['2026-10']['张三'].total, 70);
assertEq('E3', '取某人某月扣除额', mod.getPerfDeduction(reloaded, '2026-10', '张三'), 70);

// 历史数据（无 reason 字段）兼容
memStore.set(`perf_deduction_records`, JSON.stringify({
  '2026-09': { 王五: { total: 30, entries: [{ date: '2026-09-10', amount: 30 }] } },
}));
const legacy = mod.loadPerfDeductions();
assertEq('E4', '历史明细（无 reason）可正常加载',
  [legacy['2026-09']['王五'].total, legacy['2026-09']['王五'].entries[0].date], [30, '2026-09-10']);
assert('E5', '历史明细不产生空串 reason 字段',
  legacy['2026-09']['王五'].entries[0].reason === undefined,
  String(legacy['2026-09']['王五'].entries[0].reason));

// ============ F. UI / 源码接线 ============
console.log('\n=== F. UI 接线 ===');

const dialogSrc = read('src/pages/TotalWagePage/PerfDeductionDialog.tsx');
assertIncludes('F1', '弹窗新增「④ 事由内容」区块', dialogSrc, '④ 事由内容');
assert('F2', '表单录入把事由传给解析函数',
  /buildManualDeductionLines\(dates, numericRows, reason\)/.test(dialogSrc), '未传 reason');
assert('F3', '重置表单同时清空事由', /setReason\(''\)/.test(dialogSrc), 'resetForm 未清空事由');
assertIncludes('F4', '事由写入提示（同步到任务备忘录）', dialogSrc, '任务备忘录显示「日期 + 事由」');
assert('F5', '最近事由可一键复用', /recentReasons/.test(dialogSrc), '无 recentReasons');
assert('F6', '预览区展示本批事由', /事由：\{reason\.trim\(\)\}/.test(dialogSrc), '预览未展示事由');

const svcSrc = read('src/services/perfDeduction.ts');
assert('F7', '明细类型新增 reason 字段', /export interface IDeductionEntry \{[\s\S]*?reason\?: string;/.test(svcSrc), 'IDeductionEntry 缺 reason');
assert('F8', 'delta 携带完整明细', /export interface IDeductionDelta \{[\s\S]*?entries: IDeductionEntry\[\];/.test(svcSrc), 'IDeductionDelta 缺 entries');
assert('F9', '备忘录文案由 deductionMemoNote 统一生成',
  /export function deductionMemoNote/.test(svcSrc) && /const note = deductionMemoNote\(d\)/.test(svcSrc),
  '未接入 deductionMemoNote');
assert('F10', '备忘录备注逐条带日期与事由',
  /`\$\{e\.date\} 事由：\$\{reason\}，扣 \$\{e\.amount\.toFixed\(2\)\} 元`/.test(svcSrc),
  '备注格式不符');

const panelSrc = read('src/components/float/TaskMemoPanel.tsx');
assert('F11', '备忘录面板按多行渲染备注', /whitespace-pre-line/.test(panelSrc), '备注未支持换行');
assert('F12', '备注编辑改为多行输入（避免换行被吞）',
  (panelSrc.match(/placeholder="备注（可选，支持多行）"/g) || []).length === 2,
  '备注编辑仍为单行输入');

// ============ 结果 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log('\n--------------------------------------------------------------');
for (const r of failed) console.log(`✗ ${r.id} ${r.name}\n    ${r.detail}`);
console.log(`\n结果：${passed} 通过 / ${failed.length} 失败（共 ${results.length} 项）`);

try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(failed.length === 0 ? 0 : 1);
