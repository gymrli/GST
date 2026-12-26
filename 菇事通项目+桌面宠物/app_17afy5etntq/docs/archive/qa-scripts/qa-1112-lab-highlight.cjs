/**
 * QA：项目实验室 —— 表格「高亮行列」（2026-11-12）
 *
 * 用户口径：
 *   - 高亮活动单元格所在行与列；
 *   - **默认 菊兰 25%**；
 *   - 可选颜色仅三档：**猩红 25% / 菊兰 25% / 浅绿 25%**。
 *
 * 锁死点：
 *   1. 调色板恰好三档、名称与用户口径一致、默认 key = julan、浓度 25%；
 *   2. 底色必须是**不透明** color-mix（sticky 单元格禁止半透明底，否则滚动内容透出）；
 *   3. 几何判定：行/列/交叉/无焦点；
 *   4. 开关缺省开启（只有显式 false 才关闭）；
 *   5. 背景优先级：自定义填充 > 选区高亮 > 高亮行列；
 *   6. Sheet 持久化字段 + Ribbon 三个色块 + Grid/Page 接线。
 *
 * 运行：node docs/qa-1112-lab-highlight.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1112hl-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) { if (cond) ok(id, name); else fail(id, name, detail); }
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

// ============ 0. 打包纯函数模块 ============
const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(
  entryFile,
  `export {
     HIGHLIGHT_COLORS, DEFAULT_HIGHLIGHT_COLOR, HIGHLIGHT_DENSITY,
     resolveHighlightColor, highlightCellBg, highlightRoleOf, isHighlightOn,
   } from '@/services/projectLab/highlight';`,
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
const mod = require(bundlePath);

// ============ A. 调色板 ============
console.log('--- A. 调色板（三档） ---');

const COLORS = mod.HIGHLIGHT_COLORS;
assertEq('A1', '恰好三档颜色', COLORS.length, 3);
assertEq('A2', '名称与用户口径一致（猩红 / 菊兰 / 浅绿）',
  COLORS.map((c) => c.name), ['猩红', '菊兰', '浅绿']);
assertEq('A3', 'key 顺序 = scarlet / julan / lightgreen',
  COLORS.map((c) => c.key), ['scarlet', 'julan', 'lightgreen']);
assertEq('A4', '默认颜色 = 菊兰', mod.DEFAULT_HIGHLIGHT_COLOR, 'julan');
assertEq('A5', '浓度固定 25%', mod.HIGHLIGHT_DENSITY, 25);
assert('A6', '每个颜色都有合法 HEX',
  COLORS.every((c) => /^#[0-9a-f]{6}$/i.test(c.hex)),
  JSON.stringify(COLORS.map((c) => c.hex)));
assert('A7', '三色互不相同', new Set(COLORS.map((c) => c.hex)).size === 3);

// ============ B. 颜色解析兜底 ============
console.log('--- B. 颜色解析 ---');
assertEq('B1', '非法 key → 菊兰', mod.resolveHighlightColor('__nope__').key, 'julan');
assertEq('B2', 'undefined → 菊兰', mod.resolveHighlightColor(undefined).key, 'julan');
assertEq('B3', 'null → 菊兰', mod.resolveHighlightColor(null).key, 'julan');
assertEq('B4', 'scarlet 正常解析', mod.resolveHighlightColor('scarlet').name, '猩红');
assertEq('B5', 'lightgreen 正常解析', mod.resolveHighlightColor('lightgreen').name, '浅绿');

// ============ C. 底色：不透明 + 25% ============
console.log('--- C. 高亮底色 ---');
const bgDefault = mod.highlightCellBg();
assert('C1', '默认底色 = 菊兰 25% 混 card',
  bgDefault === 'color-mix(in srgb, #0047ab 25%, var(--card))', bgDefault);
assert('C2', '底色不透明（不得用 rgba 半透明）', !/rgba?\s*\(/.test(bgDefault), bgDefault);
assert('C3', '显式传色同样 25%',
  mod.highlightCellBg('lightgreen') === 'color-mix(in srgb, #90ee90 25%, var(--card))',
  mod.highlightCellBg('lightgreen'));
assert('C4', '表头底色可换混入基底（var(--muted)）',
  mod.highlightCellBg('scarlet', 'var(--muted)') === 'color-mix(in srgb, #dc143c 25%, var(--muted))',
  mod.highlightCellBg('scarlet', 'var(--muted)'));
assert('C5', '非法 key 的底色回落菊兰',
  mod.highlightCellBg('bad') === bgDefault, mod.highlightCellBg('bad'));

// ============ D. 几何判定 ============
console.log('--- D. 行列几何判定 ---');
const F = { r: 3, c: 2 };
assertEq('D1', '活动单元格本身 → both', mod.highlightRoleOf(3, 2, F), 'both');
assertEq('D2', '同行的其他列 → row', mod.highlightRoleOf(3, 7, F), 'row');
assertEq('D3', '同列的其他行 → col', mod.highlightRoleOf(9, 2, F), 'col');
assertEq('D4', '既不同行也不同列 → null', mod.highlightRoleOf(9, 7, F), null);
assertEq('D5', '无焦点 → null', mod.highlightRoleOf(0, 0, null), null);
assertEq('D6', '无焦点(undefined) → null', mod.highlightRoleOf(0, 0, undefined), null);
assertEq('D7', '第 0 行第 0 列可命中', mod.highlightRoleOf(0, 0, { r: 0, c: 0 }), 'both');

// ============ E. 开关缺省 ============
console.log('--- E. 开关缺省值 ---');
assertEq('E1', 'undefined → 开启', mod.isHighlightOn(undefined), true);
assertEq('E2', 'null → 开启', mod.isHighlightOn(null), true);
assertEq('E3', '未设置 → 开启', mod.isHighlightOn(), true);
assertEq('E4', '显式 false → 关闭', mod.isHighlightOn(false), false);
assertEq('E5', '显式 true → 开启', mod.isHighlightOn(true), true);

// ============ F. 源码接线 ============
console.log('--- F. 源码接线 ---');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const STORE = read('src/services/projectLabStore.ts');
const GRID = read('src/pages/ProjectLabPage/Grid.tsx');
const RIBBON = read('src/pages/ProjectLabPage/Ribbon.tsx');
const PAGE = read('src/pages/ProjectLabPage/ProjectLabPage.tsx');

assert('F1', 'Sheet 增加 highlightRowCol 字段', /highlightRowCol\?:\s*boolean/.test(STORE));
assert('F2', 'Sheet 增加 highlightColor 字段（限定 union）',
  /highlightColor\?:\s*HighlightColorKey/.test(STORE));
assert('F3', 'Grid 接收 highlightRowCol / highlightColor 两个 prop',
  /highlightRowCol\?:\s*boolean/.test(GRID) && /highlightColor\?:\s*string/.test(GRID));
assert('F4', 'Grid 用 highlightCellBg 生成不透明底色',
  /const hlCellBg = hlOn \? highlightCellBg\(props\.highlightColor\)/.test(GRID));
assert('F5', 'Grid 用 highlightRoleOf 判定行列', /highlightRoleOf\(r, c, focus\)/.test(GRID));
assert('F6', '背景优先级：自定义填充 > 选区高亮 > 高亮行列',
  /if \(selected && !isActive\) bgInline = style\?\.bg \? undefined : SEL_BG;\s*else if \(style\?\.bg\) bgInline = style\.bg;\s*else if \(hlRole\) bgInline = hlCellBg;/.test(GRID),
  '顺序被改会导致高亮盖住用户填充色');
assert('F7', '行头跟随高亮（focus.r）', /hlHeadBg && !!focus && focus\.r === r/.test(GRID));
assert('F8', '列头跟随高亮（focus.c）', /hlHeadBg && !colSelected && !!focus && focus\.c === c/.test(GRID));
assert('F9', 'Ribbon 视图页有「高亮行列」开关', /label="高亮行列"/.test(RIBBON) && /toggleHighlight/.test(RIBBON));
assert('F10', 'Ribbon 遍历三档颜色色块', /HIGHLIGHT_COLORS\.map/.test(RIBBON));
assert('F11', 'Ribbon 色块按 25% 浓度预览', /25%, var\(--card\)/.test(RIBBON));
assert('F12', 'Ribbon 关闭态时色块禁用', /disabled=\{!st\.highlightOn\}/.test(RIBBON));
assert('F13', 'Page 提供 toggleHighlight / setHighlightColor 两个 action',
  /toggleHighlight: doToggleHighlight/.test(PAGE) && /setHighlightColor: doSetHighlightColor/.test(PAGE));
assert('F14', 'Page 的 ribbonState 用 isHighlightOn / resolveHighlightColor',
  /highlightOn: isHighlightOn\(activeSheet\?\.highlightRowCol\)/.test(PAGE)
  && /highlightColor: resolveHighlightColor\(activeSheet\?\.highlightColor\)\.key/.test(PAGE));
assert('F15', 'Page 把两个视图参数透传给 Grid',
  /highlightRowCol=\{isHighlightOn\(activeSheet\.highlightRowCol\)\}/.test(PAGE)
  && /highlightColor=\{resolveHighlightColor\(activeSheet\.highlightColor\)\.key\}/.test(PAGE));
assert('F16', '切换开关按工作表落库（patchActiveSheet）',
  /patchActiveSheet\(\(s\) => \(\{ \.\.\.s, highlightRowCol: !isHighlightOn\(s\.highlightRowCol\) \}\)\)/.test(PAGE));
assert('F17', '选色按工作表落库', /highlightColor: k/.test(PAGE));

// ============ 汇总 ============
const passCount = results.filter((r) => r.pass).length;
const failCount = results.length - passCount;
for (const r of results) {
  if (!r.pass) console.log(`  ✗ ${r.id} ${r.name}  ${r.detail ? '→ ' + r.detail : ''}`);
}
console.log(`\n结果：${passCount} 通过 / ${failCount} 失败`);
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(failCount === 0 ? 0 : 1);
