/**
 * QA：岗位单价设置「岗位名称」改为人员档案选择输入（2026-10-29）
 *
 * 用户需求：岗位/单价设置中，岗位名称进行选择输入（可模糊搜索）；
 * 岗位名称来源于人员信息「职位/岗位」列（作为唯一来源），这样工资核算就能正确识别。
 *
 * 覆盖：
 *  A. buildPositionNameOptions：档案去重/计数、空白忽略、已配置岗位并入、排序
 *  B. filterPositionNameOptions：模糊搜索（双向 includes）、已选中时仍列全量
 *  C. isPositionInArchive：档案内判定（输入框琥珀色提示）
 *  D. 端到端识别闭环：档案岗位 → 候选 → 选中名称 → getPositionPerfBonus 命中
 *  E. 源码静态断言：选择输入已落到 UI、旧裸输入已移除
 *
 * 运行：node docs/qa-1029-position-name-select.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1029pn-'));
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
  buildPositionNameOptions, filterPositionNameOptions, isPositionInArchive,
} from '@/services/positionNameOptions';
export { getPositionPerfBonus } from '@/data/stagePiecework';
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
console.log(' 菇事通 QA：2026-10-29 岗位名称改为档案选择输入');
console.log('==============================================================\n');

// ============ A. buildPositionNameOptions ============
console.log('=== A. 候选池构建（来源：人员档案·职位/岗位） ===');

const EMPLOYEES = [
  { name: '张三', position: '铲车工' },
  { name: '李四', position: '铲车工' },
  { name: '王五', position: '叉车工' },
  { name: '赵六', position: '装袋工' },
  { name: '钱七', position: '装袋工' },
  { name: '孙八', position: '装袋工' },
  { name: '周九', position: '' },
  { name: '吴十' },
  { name: '郑一', position: '  配料工  ' },
];

const OPTS = mod.buildPositionNameOptions(EMPLOYEES, {
  phase2: [{ name: '铲车工' }, { name: '老岗位X' }],
  phase3: [{ name: '老岗位X' }, { name: '  ' }],
});

const names = OPTS.map(o => o.name);
assertEq('A1', '档案岗位去重（8 人 5 个岗位，空白忽略）',
  names.filter(n => ['铲车工', '叉车工', '装袋工', '配料工'].includes(n)).sort(),
  ['叉车工', '铲车工', '装袋工', '配料工'].sort());
assert('A2', '空白 / 缺失 position 不进候选', !names.includes('') && !names.includes('  '));
assertEq('A3', '档案人数统计 装袋工 = 3',
  OPTS.find(o => o.name === '装袋工').count, 3);
assertEq('A4', '前后空格已 trim（配料工）',
  OPTS.find(o => o.name === '配料工')?.count, 1);
assertEq('A5', '已配置但档案无此岗位 → 并入且 inArchive=false',
  OPTS.filter(o => o.name === '老岗位X').map(o => ({ count: o.count, inArchive: o.inArchive })),
  [{ count: 0, inArchive: false }]);
assertEq('A6', '同名不重复（铲车工 档案 + 已配置）',
  names.filter(n => n === '铲车工').length, 1);
assertEq('A7', '同名 inArchive 仍为 true',
  OPTS.find(o => o.name === '铲车工').inArchive, true);

const firstNonArchiveIdx = OPTS.findIndex(o => !o.inArchive);
const lastArchiveIdx = OPTS.map(o => o.inArchive).lastIndexOf(true);
assert('A8', '排序：档案岗位全部排在「仅配置」之前',
  firstNonArchiveIdx === -1 || lastArchiveIdx < firstNonArchiveIdx,
  `lastArchive=${lastArchiveIdx} firstNonArchive=${firstNonArchiveIdx}`);
assertEq('A9', '档案内按人数降序（装袋工3 → 铲车工2 在前）',
  OPTS.filter(o => o.inArchive).slice(0, 2).map(o => o.name),
  ['装袋工', '铲车工']);
assertEq('A10', '空入参安全', mod.buildPositionNameOptions(null, null), []);
assertEq('A11', '仅传档案（无 prices）', mod.buildPositionNameOptions([{ position: 'A' }]).map(o => o.name), ['A']);

// ============ B. filterPositionNameOptions ============
console.log('\n=== B. 模糊搜索过滤 ===');

assertEq('B1', '空关键字 → 全量', mod.filterPositionNameOptions(OPTS, '').length, OPTS.length);
assertEq('B2', '输入「铲」→ 铲车工',
  mod.filterPositionNameOptions(OPTS, '铲').map(o => o.name), ['铲车工']);
assertEq('B3', '输入「装袋操作工」→ 核心词兜底命中原档案写法 装袋工',
  mod.filterPositionNameOptions(OPTS, '装袋操作工').map(o => o.name), ['装袋工']);
assertEq('B3b', '输入「铲车司机」→ 命中 铲车工',
  mod.filterPositionNameOptions(OPTS, '铲车司机').map(o => o.name), ['铲车工']);
assertEq('B4', '已完全命中「装袋工」→ 仍返回全量（可改选别的岗位）',
  mod.filterPositionNameOptions(OPTS, '装袋工').length, OPTS.length);
assertEq('B5', '无匹配 → 空数组', mod.filterPositionNameOptions(OPTS, '不存在岗位'), []);
assertEq('B6', '仅配置岗位也可被搜到',
  mod.filterPositionNameOptions(OPTS, '老岗位').map(o => o.name), ['老岗位X']);

// ============ C. isPositionInArchive ============
console.log('\n=== C. 「是否在档案中」判定（琥珀色提示） ===');
assertEq('C1', '档案岗位 → true', mod.isPositionInArchive('铲车工', OPTS), true);
assertEq('C2', '仅配置岗位 → false', mod.isPositionInArchive('老岗位X', OPTS), false);
assertEq('C3', '档案写法不同（铲车司机）→ false（提示用户改选）',
  mod.isPositionInArchive('铲车司机', OPTS), false);
assertEq('C4', '空名称 → 不提示', mod.isPositionInArchive('', OPTS), true);

// ============ D. 端到端：选中档案岗位后计件绩效可识别 ============
console.log('\n=== D. 端到端识别闭环（档案 → 候选 → 计件绩效） ===');

const PRICES = {
  phase2: [
    { name: '铲车工', perfBonus: 20 },
    { name: '装袋工', perfBonus: 10 },
  ],
};
// 设置里选的就是档案候选里的名称
const pickedFromOptions = mod.filterPositionNameOptions(OPTS, '铲车')[0].name;
assertEq('D1', '从候选选中「铲车工」', pickedFromOptions, '铲车工');
assertEq('D2', '按选中名称查计件绩效命中 20 元',
  mod.getPositionPerfBonus(PRICES, pickedFromOptions), 20);
assertEq('D3', '旧写法「铲车司机」仍按核心词兜底命中 20 元',
  mod.getPositionPerfBonus(PRICES, '铲车司机'), 20);
assertEq('D4', '无关岗位 0 元', mod.getPositionPerfBonus(PRICES, '配料工'), 0);

// ============ E. 源码静态断言 ============
console.log('\n=== E. UI 落盘断言（PositionPriceSettings.tsx） ===');

const SRC = read('src/pages/StageProductionPage/sections/PositionPriceSettings.tsx');
const SVC = read('src/services/positionNameOptions.ts');

assert('E1', '组件引入 buildPositionNameOptions',
  /from '@\/services\/positionNameOptions'/.test(SRC) && /buildPositionNameOptions\(employees, form\)/.test(SRC));
assert('E2', '岗位名称列使用 PositionNameInput',
  /<PositionNameInput[\s\S]{0,200}options=\{positionOptions\}/.test(SRC));
assert('E3', '鲜菇采收自定义岗位也走 PositionNameInput',
  /<HarvestPositionNameCell[\s\S]{0,200}options=\{positionOptions\}/.test(SRC)
  && /placeholder="自定义岗位名称"[\s\S]{0,0}/.test(SRC)
  && /options=\{options\}[\s\S]{0,120}placeholder="自定义岗位名称"/.test(SRC));
assert('E4', '旧裸输入（直接改 name 的 Input）已移除',
  !/onChange=\{e => handleUpdateRow\(cfg\.key, p\.id, 'name', e\.target\.value\)\}/.test(SRC));
assert('E5', 'Popover 在 Portal 渲染并阻止抢焦点（表格内不被裁剪）',
  /<Popover[\s\S]*onOpenAutoFocus=\{e => e\.preventDefault\(\)\}/.test(SRC));
assert('E6', '输入框聚焦即展开候选 + 输入即时过滤',
  /onFocus=\{\(\) => setOpen\(true\)\}/.test(SRC) && /filterPositionNameOptions\(options, q\)/.test(SRC));
assert('E7', '不在档案中给琥珀色边框提示',
  /notInArchive && 'border-amber-400\/80'/.test(SRC));
assert('E8', '表头与顶部说明写明来源 = 人员档案「职位/岗位」',
  /来源：人员档案「职位\/岗位」列（可模糊搜索选择）/.test(SRC)
  && /直接输入或从人员档案「职位\/岗位」中选择/.test(SRC));
assert('E9', '候选池纯函数保留「已配置岗位」兜底（不因档案改名丢配置）',
  /const configured = new Set<string>\(\)/.test(SVC) && /inArchive: counts\.has\(name\)/.test(SVC));
assert('E10', '候选名称不改写（不 trim 后写回、不做归一）',
  /name, count: counts\.get\(name\) \|\| 0/.test(SVC));
assert('E11', '点击输入框（anchor）不关闭下拉（onInteractOutside 防护）',
  /anchorRef\.current\?\.contains\(t\)/.test(SRC));

// ============ 汇总 ============
const passed = results.filter(r => r.pass).length;
const failed = results.filter(r => !r.pass);
console.log(`\n--------------------------------------------------------------`);
for (const r of failed) {
  console.log(`✗ ${r.id} ${r.name}${r.detail ? `\n    ${r.detail}` : ''}`);
}
console.log(`结果：${passed}/${results.length} 通过`);
console.log('--------------------------------------------------------------\n');

try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
process.exit(failed.length ? 1 : 0);
