/**
 * QA：新增自定义分区后「岗位/单价设置」整页崩溃修复（2026-11-13）
 *
 * 故障现象
 *   阶段计件 → 新增自定义分区（custom_<ts>）后，打开「岗位/单价设置」，
 *   整个页面落进 ErrorBoundary，控制台报
 *   Cannot read properties of undefined (reading 'length')
 *
 * 根因
 *   渲染顺序：`allConfigs` 在渲染阶段就已经包含新加的自定义分区 key，
 *   而 `form[cfg.key]` 的空数组补全写在 useEffect 里（commit 之后才执行）。
 *   open 由 false → true 的那一次渲染中，DialogContent 首次挂载并执行
 *   `form[cfg.key].length` → 对 undefined 取 length。内置 6 个分区因为
 *   DEFAULT_POSITION_PRICES 恒有值，所以一直是好的，只有自定义分区会炸。
 *
 * 修复
 *   渲染/保存统一走 `safeForm`（渲染期补齐全部 allConfigs 的 key），
 *   setForm 的 updater 内对 `prev[stageKey]` 也做 `|| []` 兜底。
 *
 * 运行：node docs/qa-1113-custom-zone-crash.cjs
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src/pages/StageProductionPage/sections/PositionPriceSettings.tsx');
const code = fs.readFileSync(SRC, 'utf8');

let pass = 0;
const fails = [];

function assert(id, desc, cond) {
  if (cond) { pass += 1; return; }
  fails.push(`${id} ${desc}`);
}
function assertMatch(id, desc, re) { assert(id, desc, re.test(code)); }
function assertNoMatchBody(id, desc, re) { assert(id, desc, !re.test(body)); }
function assertNoMatch(id, desc, re) {
  assert(id, desc, !re.test(code));
}

/** 去掉注释，避免把说明文字当成代码断言 */
const body = code
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/[^\n]*/g, '');

// ===== A. 根因：修复前存在「索引后直接取 length / map」的裸访问 =====
assertNoMatchBody('A1', '不得再出现 form[cfg.key].length', /form\[cfg\.key\]\.length/);
assertNoMatchBody('A2', '不得再出现 form[cfg.key].map(', /form\[cfg\.key\]\.map\(/);
assertNoMatchBody('A3', '不得再出现 form[cfg.key].slice(', /form\[cfg\.key\]\.slice\(/);
assertNoMatchBody('A4', '不得再出现 form[cfg.key]) 遍历（handleSave 校验）', /for \(const p of form\[cfg\.key\]\)/);
assertNoMatchBody('A5', '不得再出现裸 prev[stageKey].（setForm updater）', /prev\[stageKey\]\.(filter|map|concat|slice)\(/);
assertNoMatchBody('A6', '不得再出现 ...prev[stageKey] 直接展开', /\.\.\.prev\[stageKey\],/);

// ===== B. 修复：safeForm 存在且覆盖渲染与保存 =====
assertMatch('B1', 'safeForm 走 fillMissingStagePrices 补齐全部分区 key', /const safeForm = useMemo<StagePositionPrices>\(\s*\(\) => fillMissingStagePrices\(form, allConfigs\.map/);
assertMatch('B2', 'safeForm 依赖 [form, allConfigs]', /\[form, allConfigs\]/);
assertMatch('B3', '岗位数量展示用 safeForm', /safeForm\[cfg\.key\]\.length\} 个岗位/);
assertMatch('B4', '收起摘要用 safeForm', /safeForm\[cfg\.key\]\.slice\(0, 6\)/);
assertMatch('B5', '岗位行表格用 safeForm', /safeForm\[cfg\.key\]\.map\(\(p, idx\)/);
assertMatch('B6', 'handleSave 岗位名校验用 safeForm', /for \(const p of safeForm\[cfg\.key\]\)/);
assertMatch('B7', 'handleSave 归一用 safeForm', /normalized\[cfg\.key\] = safeForm\[cfg\.key\]\.map\(/);

// ===== C. setForm updater 全部兜底 =====
assertMatch('C1', 'handleAddRow 展开兜底', /\.\.\.\(prev\[stageKey\] \|\| \[\]\),/);
assertMatch('C2', 'handleDeleteRow 兜底', /\[stageKey\]: \(prev\[stageKey\] \|\| \[\]\)\.filter\(/);
assertMatch('C3', 'handleUpdateRow 兜底', /\[stageKey\]: \(prev\[stageKey\] \|\| \[\]\)\.map\(/);
assertMatch('C4', 'handleToggleMulti 兜底', /\[stageKey\]: \(prev\[stageKey\] \|\| \[\]\)\.map\(/);
assert(
  'C5',
  'prev[stageKey] 兜底出现 4 处',
  (body.match(/\(prev\[stageKey\] \|\| \[\]\)/g) || []).length >= 4,
);

// ===== D. 真实实现（esbuild 打包生产代码，不复制逻辑） =====
const esbuild = require('esbuild');
const os = require('os');
const bundle = path.join(os.tmpdir(), 'qa-1113-stagePiecework.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/data/stagePiecework.ts')],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'error',
});
const sp = require(bundle);

assert('D0', '生产代码导出 fillMissingStagePrices', typeof sp.fillMissingStagePrices === 'function');

const allConfigs = [
  { key: 'phase1', label: '第一阶段计件' },
  { key: 'custom_1762900000000', label: '菌渣处理计件' },
];
const formBefore = { phase1: [{ id: 'p1', name: '装袋工', price: 0.1, unit: '袋' }] };

let crashed = false;
try {
  // 修复前的写法：注意这里必然抛 TypeError
  void formBefore['custom_1762900000000'].length;
} catch (e) {
  crashed = e instanceof TypeError && /reading 'length'/.test(String(e.message));
}
assert('D1', '模拟修复前写法确实抛 reading length（复现根因）', crashed);

const safe = sp.fillMissingStagePrices(formBefore, allConfigs.map((c) => c.key));
assert('D2', 'safeForm 补齐缺失的自定义分区为空数组', Array.isArray(safe['custom_1762900000000']) && safe['custom_1762900000000'].length === 0);
assert('D3', 'safeForm 不覆盖已有分区数据', safe.phase1.length === 1 && safe.phase1[0].name === '装袋工');
assert('D4', 'safeForm 不污染入参 form', !('custom_1762900000000' in formBefore));
assert('D5', '全部 allConfigs 在 safeForm 中均为数组', allConfigs.every((c) => Array.isArray(safe[c.key])));
assert('D6', '入参为 null/undefined 也不抛错', (() => {
  try { sp.fillMissingStagePrices(null, ['custom_1']); sp.fillMissingStagePrices(undefined, ['custom_1']); return true; } catch { return false; }
})());
assert('D7', 'null 值分区被补成数组', Array.isArray(sp.fillMissingStagePrices({ custom_1: null }, ['custom_1']).custom_1));

// ===== E. 其他页面不得有同类索引裸访问（防回归扩散） =====
const FILES = [
  'src/pages/StageProductionPage/StageProductionPage.tsx',
  'src/pages/StageProductionPage/sections/StagePieceworkTable.tsx',
  'src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx',
  'src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx',
  'src/pages/ProductionMonitorPage/sections/LaborCostSection.tsx',
];
let naked = [];
for (const f of FILES) {
  const t = fs.readFileSync(path.join(ROOT, f), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  // prices[xxx].length / prices[xxx].map 等裸访问
  const re = /\bprices\[[^\]]+\]\.(length|map|filter|some|slice|find)\b/g;
  const m = t.match(re);
  if (m) naked.push(`${f}: ${m.join(', ')}`);
}
assert('E1', `其他文件无 prices[key] 裸访问（发现：${naked.join(' | ') || '无'}）`, naked.length === 0);

// ===== 输出 =====
console.log(`\n=== qa-1113-custom-zone-crash ===`);
console.log(`通过 ${pass} / 失败 ${fails.length}`);
if (fails.length) {
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('全部通过 ✓\n');
