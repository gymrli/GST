/**
 * QA：侧边栏两个分析类模块改名 + 展开/收缩互不联动（2026-11-12）
 *
 * 用户口径：
 *   - 综合分析1（看板分析）→ 改名「双孢菇数据分析」
 *   - 综合分析2（表格函数、项目实验室）→ 改名「功能试验室」
 *   - 两者是**两个模块与功能**，展开与收缩**不联动**
 *
 * 关键实现点（本脚本锁死）：
 *   1. NAV_GROUPS 中 analysis 组 = 双孢菇数据分析 / lab 组 = 功能试验室；
 *   2. 展开状态 Record 以 **groupId** 为键（旧实现用 group.label，重名即串台）；
 *   3. toggleNavGroup / isGroupExpanded / 渲染 key 全部走 group.groupId；
 *   4. mergePanelGroups 分组名**以本地为准**（后端 panel_catalog 仍存旧名「综合分析1/2」，
 *      若沿用 rg.label 优先会把改名盖回去）；
 *   5. 帮助文档分组名同步。
 *
 * 运行：node docs/qa-1112-nav-rename.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1112nav-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) { if (cond) ok(id, name); else fail(id, name, detail); }
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

const LAYOUT_SRC = fs.readFileSync(path.join(root, 'src/components/Layout.tsx'), 'utf8');
const MERGE_SRC = fs.readFileSync(path.join(root, 'src/services/panelCatalogMerge.ts'), 'utf8');
const HELP_SRC = fs.readFileSync(path.join(root, 'src/components/HelpDialog.tsx'), 'utf8');

// ============ A. NAV_GROUPS 名称 ============
console.log('--- A. 导航分组名称 ---');

/** 从 NAV_GROUPS 源码中截出某个 groupId 的整段配置 */
function groupBlock(groupId) {
  const i = LAYOUT_SRC.indexOf(`groupId: '${groupId}'`);
  if (i < 0) return '';
  const j = LAYOUT_SRC.indexOf('groupId:', i + 10);
  return LAYOUT_SRC.slice(i, j < 0 ? LAYOUT_SRC.length : j);
}

const analysisBlock = groupBlock('analysis');
const labBlock = groupBlock('lab');

assert('A1', 'analysis 组名 = 双孢菇数据分析',
  /label:\s*'双孢菇数据分析'/.test(analysisBlock), analysisBlock.slice(0, 80));
assert('A2', 'analysis 组仍只挂 dashboard（看板分析）',
  /key:\s*'dashboard'/.test(analysisBlock) && !/key:\s*'project-lab'/.test(analysisBlock));
assert('A3', 'lab 组名 = 功能试验室',
  /label:\s*'功能试验室'/.test(labBlock), labBlock.slice(0, 80));
assert('A4', 'lab 组仍挂 项目实验室 + 表格函数 两项',
  /key:\s*'project-lab'/.test(labBlock) && /key:\s*'excel-functions'/.test(labBlock));
assert('A5', '旧组名「试验区」已不存在（NAV_GROUPS 内）',
  !/label:\s*'试验区'/.test(LAYOUT_SRC));
assert('A6', "旧组名「实验室」不再作为分组 label（注释除外）",
  !/label:\s*'实验室'/.test(LAYOUT_SRC));

// ============ B. 展开状态按 groupId 隔离 ============
console.log('--- B. 展开/收缩独立 ---');

assert('B1', 'expandedNavGroups 初始化按 group.groupId 建键',
  /Object\.fromEntries\(NAV_GROUPS\.map\(\(group\)\s*=>\s*\[group\.groupId/.test(LAYOUT_SRC),
  '仍按 group.label 建键则会因重名串台');
assert('B2', 'collapseAllNavGroups 同样按 groupId 建键',
  /setExpandedNavGroups\(Object\.fromEntries\(NAV_GROUPS\.map\(\(group\)\s*=>\s*\[group\.groupId/.test(LAYOUT_SRC));
assert('B3', 'toggleNavGroup 参数为 groupId 且以 groupId 写状态',
  /const toggleNavGroup = \(groupId: string\)/.test(LAYOUT_SRC)
  && /\[groupId\]:\s*prev\[groupId\] === false/.test(LAYOUT_SRC));
assert('B4', 'isGroupExpanded 读 expandedNavGroups[group.groupId]',
  /expandedNavGroups\[group\.groupId\]/.test(LAYOUT_SRC));
assert('B5', '分组渲染 key 用 group.groupId',
  /key=\{group\.groupId\}/.test(LAYOUT_SRC));
assert('B6', 'toggleNavGroup 调用处传 group.groupId',
  /toggleNavGroup\(group\.groupId\)/.test(LAYOUT_SRC));
assert('B7', '不再有任何 expandedNavGroups[group.label] 残留',
  !/expandedNavGroups\[group\.label\]/.test(LAYOUT_SRC));

// ============ C. 合并层：分组名以本地为准 ============
console.log('--- C. 后端目录不再覆盖组名 ---');

assert('C1', 'mergePanelGroups 分组 label 取 lg.label',
  /out\.push\(\{\s*groupId:\s*lg\.groupId,\s*label:\s*lg\.label/.test(MERGE_SRC),
  '若为 rg.label || lg.label，后端旧名会盖回');
assert('C2', '不再存在 rg.label 覆盖分组名',
  !/label:\s*rg\.label \|\| lg\.label/.test(MERGE_SRC));
assert('C3', '项标签仍允许后端覆盖（ri.label 优先）',
  /label:\s*ri\.label \|\| localLabels\.get\(ri\.key\)/.test(MERGE_SRC));

// ---- 运行时验证：remote 传旧名，输出必须是本地新名 ----
const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(
  entryFile,
  `export { mergePanelGroups } from '@/services/panelCatalogMerge';`,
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

let mergePanelGroups = null;
try {
  ({ mergePanelGroups } = require(bundlePath));
  ok('C4', 'panelCatalogMerge 可在 Node 下加载');
} catch (e) {
  fail('C4', 'panelCatalogMerge 可在 Node 下加载', String(e && e.message));
}

const Icon = () => null;
const BASE = [
  {
    groupId: 'analysis', label: '双孢菇数据分析', iconSrc: 'a.png',
    items: [{ key: 'dashboard', label: '看板分析', icon: Icon }],
  },
  {
    groupId: 'lab', label: '功能试验室', iconSrc: 'b.png',
    items: [
      { key: 'project-lab', label: '项目实验室', icon: Icon },
      { key: 'excel-functions', label: '表格函数', icon: Icon },
    ],
  },
];
/** 模拟服务端 panel_catalog 存量旧名 */
const REMOTE = [
  { groupId: 'analysis', label: '综合分析1', icon: '', items: [{ key: 'dashboard', label: '看板分析', route: '/dashboard' }] },
  { groupId: 'lab', label: '综合分析2', icon: '', items: [
    { key: 'excel-functions', label: '表格函数', route: '/excel-functions' },
    { key: 'project-lab', label: '项目实验室', route: '/project-lab' },
  ] },
];

if (mergePanelGroups) {
  const merged = mergePanelGroups(BASE, REMOTE);
  assertEq('C5', '后端旧名「综合分析1」不覆盖 → 输出 双孢菇数据分析',
    merged.map((g) => g.label), ['双孢菇数据分析', '功能试验室']);
  assertEq('C6', '后端分组顺序仍生效（analysis 先、lab 后）',
    merged.map((g) => g.groupId), ['analysis', 'lab']);
  assertEq('C7', '后端项顺序仍生效（lab 组 表格函数 在前）',
    merged[1].items.map((i) => i.key), ['excel-functions', 'project-lab']);
  assert('C8', '本地有、后端无的组仍追加（不丢组）',
    mergePanelGroups(BASE, [REMOTE[0]]).length === 2);
  assert('C9', 'remote 为 null 时原样返回本地 BASE',
    mergePanelGroups(BASE, null) === BASE);
}

// ============ D. 帮助文档 ============
console.log('--- D. 帮助文档分组名 ---');
assert('D1', 'HelpDialog 分组名 = 双孢菇数据分析',
  /group:\s*'双孢菇数据分析'/.test(HELP_SRC));
assert('D2', 'HelpDialog 分组名 = 功能试验室',
  /group:\s*'功能试验室'/.test(HELP_SRC));
assert('D3', 'HelpDialog 不再有 group: 试验区 / 实验室',
  !/group:\s*'试验区'/.test(HELP_SRC) && !/group:\s*'实验室'/.test(HELP_SRC));
assert('D4', '帮助文案点明两模块展开互不联动',
  /互不联动/.test(HELP_SRC));

// ============ 汇总 ============
const passCount = results.filter((r) => r.pass).length;
const failCount = results.length - passCount;
for (const r of results) {
  if (!r.pass) console.log(`  ✗ ${r.id} ${r.name}  ${r.detail ? '→ ' + r.detail : ''}`);
}
console.log(`\n结果：${passCount} 通过 / ${failCount} 失败`);
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(failCount === 0 ? 0 : 1);
