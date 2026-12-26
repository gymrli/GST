/**
 * QA：项目实验室 · 图形制作（思维导图 / 组织架构编辑图）（2026-11-12）
 *
 * 复刻对象：图形天下 AmindGo 的「组织架构编辑图 / 思维导图」。
 * 锁死点：
 *   1. 8 种布局（组织架构/思维导图/逻辑图/树状图/时间线/鱼骨图/括号图/大纲）名称与参考页一致；
 *   2. 树操作不可变、拒绝「拖进自己子树」成环、根不可删；
 *   3. 布局输出坐标必须有限（无 NaN / Infinity），且几何关系符合各自语义；
 *   4. 折叠节点后其子树不参与布局；
 *   5. 文本度量与 SVG 导出同源（导出的宽高 = 布局宽高）；
 *   6. 存储 key 已登记到备份（ITEMS / 两个标签 map / 合并白名单）；
 *   7. 项目实验室接入「表格 / 图形制作」模式切换。
 *
 * 运行：node docs/qa-1112-diagram.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1112dg-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) { if (cond) ok(id, name); else fail(id, name, detail); }
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function near(a, b, tol = 0.6) { return Math.abs(a - b) <= tol; }

// ============ 0. 打包纯函数模块 ============
const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(
  entryFile,
  `export {
     DIAGRAM_LAYOUTS, DIAGRAM_THEMES, DIAGRAM_TEMPLATES, DIAGRAM_SHAPES, DIAGRAM_EDGE_LINES,
     createDoc, createNode, newId, getTheme, themeLevel, resolveNodeStyle,
     walk, findNode, findParent, findPath, isDescendant, countDescendants, countNodes, maxDepth,
     docStats, toOutlineText, fromOutlineText, normalizeDoc, normalizeNode,
     addChild, addSibling, removeNode, moveNode, reorderSibling, promoteNode, demoteNode,
     toggleCollapse, collapseToLevel, expandAll, patchNode, patchNodeStyle, setNodeText,
     measureNode, wrapText, textWidth, charWidth, cloneDoc,
   } from '@/services/projectLab/diagram/model';
   export { layoutDiagram, edgePath, PAD } from '@/services/projectLab/diagram/layout';
   export { docToSvg, safeFilename } from '@/services/projectLab/diagram/export';`,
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

// ============ A. 布局清单（对齐参考页） ============
console.log('--- A. 布局清单 ---');
const LAYOUT_NAMES = mod.DIAGRAM_LAYOUTS.map((l) => l.name);
assertEq('A1', '恰好 8 种布局', mod.DIAGRAM_LAYOUTS.length, 8);
assertEq('A2', '布局名称与参考页一致', LAYOUT_NAMES,
  ['组织架构图', '思维导图', '逻辑图', '树状图', '时间线', '鱼骨图', '括号图', '大纲']);
assert('A3', '每个布局都有 key / name / hint',
  mod.DIAGRAM_LAYOUTS.every((l) => l.key && l.name && l.hint));
assertEq('A4', '连线样式三档（曲线 / 正交 / 直线）',
  mod.DIAGRAM_EDGE_LINES.map((l) => l.name), ['曲线', '正交', '直线']);
assertEq('A5', '主题恰好 5 套', mod.DIAGRAM_THEMES.length, 5);
assert('A6', '每套主题 4 层配色且色值合法',
  mod.DIAGRAM_THEMES.every((t) => t.levels.length === 4 && t.levels.every((lv) => /^#[0-9a-f]{6}$/i.test(lv.fill))));

// ============ B. 模板 ============
console.log('--- B. 模板 ---');
assertEq('B1', '模板 5 个', mod.DIAGRAM_TEMPLATES.length, 5);
const orgTpl = mod.DIAGRAM_TEMPLATES.find((t) => t.key === 'org');
assert('B2', '组织架构模板用自上而下布局', orgTpl && orgTpl.layout === 'structure');
const fishTpl = mod.DIAGRAM_TEMPLATES.find((t) => t.key === 'fishbone');
assert('B3', '鱼骨模板用鱼骨布局', fishTpl && fishTpl.layout === 'fishbone');
const doc0 = mod.createDoc('测试', 'org');
assert('B4', 'createDoc 生成唯一 id 与时间戳', !!doc0.id && !!doc0.createdAt && doc0.version === 1);
assertEq('B5', '组织架构模板含 4 个一级部门', doc0.root.children.length, 4);
const orgNames = [];
mod.walk(doc0.root, (n) => { orgNames.push(n.text); });
assert('B6', '模板子树含「采收组」', orgNames.some((t) => t.includes('采收组')), orgNames.join(','));

// ============ C. 文本度量 ============
console.log('--- C. 文本度量 ---');
assert('C1', '中文字宽 = 字号', near(mod.charWidth('菇', 14), 14));
assert('C2', '英文字宽 < 字号', mod.charWidth('a', 14) < 14);
assert('C3', '折行：长文本 ≥ 2 行', mod.wrapText('一二三四五六七八九十一二三四五六七八九十', 100, 14).length >= 2);
assert('C4', '手动换行被保留', mod.wrapText('第一行\n第二行', 500, 14).length === 2);
const m1 = mod.measureNode({ text: '生产部', fontSize: 14 });
const m2 = mod.measureNode({ text: '生产部生产部生产部生产部生产部生产部生产部', fontSize: 14 });
assert('C5', '宽度不超过最大宽度（232）', m2.w <= 232, `w=${m2.w}`);
assert('C6', '文本越长高度越高（或等高的多行）', m2.h >= m1.h);
assert('C7', '有图标时文本区右移', mod.measureNode({ text: 'A', fontSize: 14, icon: '⭐' }).iconW > 0);

// ============ D. 树操作（不可变 + 防环） ============
console.log('--- D. 树操作 ---');
const base = mod.createNode('根', [
  mod.createNode('A', [mod.createNode('A1')]),
  mod.createNode('B'),
]);
const rootId = base.id;
const aId = base.children[0].id;
const a1Id = base.children[0].children[0].id;
const bId = base.children[1].id;

const added = mod.addChild(base, aId, 'A2');
assert('D1', 'addChild 返回新树（不可变）', added.root !== base && base.children[0].children.length === 1);
assertEq('D2', 'addChild 追加到末尾', added.root.children[0].children.map((n) => n.text), ['A1', 'A2']);
assertEq('D3', 'addChild 返回新节点 id', mod.findNode(added.root, added.id).text, 'A2');

const sib = mod.addSibling(added.root, bId, 'C');
assertEq('D4', 'addSibling 插在目标之后', sib.root.children.map((n) => n.text), ['A', 'B', 'C']);

const removed = mod.removeNode(sib.root, a1Id);
assert('D5', 'removeNode 删除子树', !mod.findNode(removed, a1Id) && !!mod.findNode(removed, aId));
assert('D6', '根节点不可删除', mod.removeNode(base, rootId) === base);

const moved = mod.moveNode(base, a1Id, bId);
assertEq('D7', 'moveNode 改父级成功', mod.findParent(moved, a1Id).id, bId);
assert('D8', 'moveNode 拒绝拖进自己的子树（防环）', mod.moveNode(base, aId, a1Id) === base);
assert('D9', 'moveNode 拒绝自己拖自己', mod.moveNode(base, aId, aId) === base);
assert('D10', 'moveNode 目标不存在时原样返回', mod.moveNode(base, aId, 'nope') === base);

const promoted = mod.promoteNode(base, a1Id);
assertEq('D11', 'promoteNode 升级为祖父的子节点',
  mod.findParent(promoted, a1Id).id, rootId);
const demoted = mod.demoteNode(base, bId);
assertEq('D12', 'demoteNode 降级为前一同级的子节点',
  mod.findParent(demoted, bId).id, aId);

const reordered = mod.reorderSibling(base, bId, -1);
assertEq('D13', 'reorderSibling 上移', reordered.children.map((n) => n.text), ['B', 'A']);

const collapsed = mod.toggleCollapse(base, aId);
assert('D14', 'toggleCollapse 置 collapsed', collapsed.children[0].collapsed === true);
assertEq('D15', 'countDescendants 统计子树', mod.countDescendants(base.children[0]), 1);
assertEq('D16', 'countNodes 含自身', mod.countNodes(base), 4);
assertEq('D17', 'maxDepth 根为 1', mod.maxDepth(base), 3);

const col2 = mod.collapseToLevel(base, 2);
assert('D18', 'collapseToLevel(2) 只折叠第 2 层', col2.children[0].collapsed === true && !col2.collapsed);
const exp = mod.expandAll(col2);
assert('D19', 'expandAll 清除全部 collapsed',
  exp.children.every((c) => !c.collapsed));

// ============ E. 大纲互转 ============
console.log('--- E. 大纲互转 ---');
const outline = mod.toOutlineText(base);
assertEq('E1', '大纲按 2 空格缩进', outline.split('\n'), ['根', '  A', '    A1', '  B']);
const back = mod.fromOutlineText(outline);
assert('E2', '大纲文本可还原结构',
  back.text === '根' && back.children.length === 2 && back.children[0].children[0].text === 'A1');
assert('E3', '空文本返回 null', mod.fromOutlineText('   \n  ') === null);

// ============ F. 布局几何 ============
console.log('--- F. 布局几何 ---');
const theme = mod.getTheme('fresh');
const opts = (layout) => ({ layout, theme, edgeLine: 'curve', edgeWidth: 2 });

function checkFinite(tag, res) {
  const bad = res.nodes.filter((n) => ![n.x, n.y, n.w, n.h].every(Number.isFinite));
  assert(`F-${tag}-1`, `${tag}：所有节点坐标有限`, bad.length === 0, `异常 ${bad.length} 个`);
  assert(`F-${tag}-2`, `${tag}：连线 path 无 NaN`,
    res.edges.every((e) => e.d.startsWith('M') && !/NaN|Infinity/.test(e.d)));
  assert(`F-${tag}-3`, `${tag}：画布尺寸为正`,
    Number.isFinite(res.width) && Number.isFinite(res.height) && res.width > 100 && res.height > 60,
    `${res.width}x${res.height}`);
  assert(`F-${tag}-4`, `${tag}：节点 id 唯一`,
    new Set(res.nodes.map((n) => n.id)).size === res.nodes.length);
}

for (const l of mod.DIAGRAM_LAYOUTS) {
  const res = mod.layoutDiagram(doc0.root, opts(l.key));
  checkFinite(l.key, res);
  assert(`F-${l.key}-5`, `${l.key}：节点数 = 全树节点数`,
    res.nodes.length === mod.countNodes(doc0.root),
    `布局 ${res.nodes.length} / 树 ${mod.countNodes(doc0.root)}`);
}

// 组织架构：子节点在父节点下方、水平居中于子树
const st = mod.layoutDiagram(doc0.root, opts('structure'));
const stRoot = st.nodes.find((n) => n.parentId === null);
const stKids = st.nodes.filter((n) => n.parentId === stRoot.id);
assert('F-structure-6', '子节点 y 在父节点之下', stKids.every((n) => n.y > stRoot.y + stRoot.h - 1));
// 居中校验用「两个同宽叶子」的对称树：子树宽度不等时，节点外框的中点本就不等于父中心，
// 真正的不变量是「子树整体居中」，因此用同构子树验证。
const symTree = mod.createNode('根', [mod.createNode('甲'), mod.createNode('乙')]);
const symRes = mod.layoutDiagram(symTree, opts('structure'));
const symRoot = symRes.nodes.find((n) => n.parentId === null);
const symKids = symRes.nodes.filter((n) => n.parentId === symRoot.id);
assert('F-structure-7', '对称子树水平居中于父节点',
  near((symKids[0].x + symKids[0].w / 2 + symKids[1].x + symKids[1].w / 2) / 2, symRoot.x + symRoot.w / 2, 1),
  `父中心 ${symRoot.x + symRoot.w / 2}，子中点 ${(symKids[0].x + symKids[0].w / 2 + symKids[1].x + symKids[1].w / 2) / 2}`);
assert('F-structure-8', '同级不重叠',
  stKids.sort((a, b) => a.x - b.x).every((n, i, arr) => i === 0 || n.x >= arr[i - 1].x + arr[i - 1].w - 0.5));

// 思维导图：左右两岸都有节点，左岸在根左侧
const mind = mod.layoutDiagram(doc0.root, opts('mind'));
const mRoot = mind.nodes.find((n) => n.parentId === null);
const rights = mind.nodes.filter((n) => n.x > mRoot.x + mRoot.w);
const lefts = mind.nodes.filter((n) => n.x + n.w < mRoot.x);
assert('F-mind-6', '思维导图左右两岸都有节点', rights.length > 0 && lefts.length > 0, `左 ${lefts.length} / 右 ${rights.length}`);
assert('F-mind-7', '左右岸节点不与中心主题重叠',
  mind.nodes.filter((n) => n.id !== mRoot.id).every((n) => n.x >= mRoot.x + mRoot.w - 0.5 || n.x + n.w <= mRoot.x + 0.5));

// 逻辑图 / 树状图：同层 x 相同（按层对齐）
for (const key of ['logic', 'tree']) {
  const res = mod.layoutDiagram(doc0.root, opts(key));
  const byDepth = new Map();
  for (const n of res.nodes) {
    if (!byDepth.has(n.depth)) byDepth.set(n.depth, new Set());
    byDepth.get(n.depth).add(Math.round(n.x));
  }
  assert(`F-${key}-6`, `${key}：同层 x 对齐（按层最大宽度分列）`,
    [...byDepth.values()].every((s) => s.size === 1), JSON.stringify([...byDepth.entries()].map(([k, v]) => [k, [...v]])));
}

// 括号图：连线一律 bracket
const brace = mod.layoutDiagram(doc0.root, opts('brace'));
assert('F-brace-6', '括号图连线为 bracket', brace.edges.every((e) => e.kind === 'bracket'));

// 时间线：事件上下交替
const tl = mod.layoutDiagram(doc0.root, opts('timeline'));
const tlRoot = tl.nodes.find((n) => n.parentId === null);
const events = tl.nodes.filter((n) => n.parentId === tlRoot.id);
assert('F-timeline-6', '时间线有中轴辅助线', tl.guides.length === 1);
assert('F-timeline-7', '时间线事件上下交替',
  events.length >= 2 &&
    events.some((n) => n.y < tlRoot.y) &&
    events.some((n) => n.y > tlRoot.y + tlRoot.h),
  JSON.stringify(events.map((n) => Math.round(n.y))));

// 鱼骨：横脊辅助线 + 斜枝
const fish = mod.layoutDiagram(doc0.root, opts('fishbone'));
assert('F-fishbone-6', '鱼骨图有横脊辅助线', fish.guides.length === 1);
assert('F-fishbone-7', '鱼骨图节点分布在横脊上下两侧', (() => {
  const spineY = fish.nodes.find((n) => n.parentId === null).y + fish.nodes.find((n) => n.parentId === null).h / 2;
  const up = fish.nodes.filter((n) => n.y + n.h < spineY).length;
  const down = fish.nodes.filter((n) => n.y > spineY).length;
  return up > 0 && down > 0;
})());

// 大纲：x 随深度递增
const ol = mod.layoutDiagram(doc0.root, opts('outline'));
const depthX = new Map();
for (const n of ol.nodes) depthX.set(n.depth, n.x);
assert('F-outline-6', '大纲 x 随深度递增',
  [...depthX.keys()].sort((a, b) => a - b).every((d, i, arr) => i === 0 || depthX.get(d) > depthX.get(arr[i - 1])));

// 折叠：子树不参与布局
const collapsedRoot = mod.toggleCollapse(doc0.root, doc0.root.children[0].id);
const clipped = mod.layoutDiagram(collapsedRoot, opts('structure'));
assert('F-collapse-1', '折叠后子节点不进入布局',
  clipped.nodes.length < st.nodes.length, `${clipped.nodes.length} < ${st.nodes.length}`);
const capped = clipped.nodes.find((n) => n.id === doc0.root.children[0].id);
assert('F-collapse-2', '折叠节点带隐藏数量', capped.hiddenCount > 0);

// ============ G. 样式解析 ============
console.log('--- G. 样式解析 ---');
const lv0 = mod.themeLevel(theme, 0);
const lv9 = mod.themeLevel(theme, 9);
assert('G1', '层级色超出范围取最后一层', lv9.fill === theme.levels[theme.levels.length - 1].fill);
const n0 = mod.createNode('根');
const s0 = mod.resolveNodeStyle(n0, 0, theme);
assert('G2', '根节点默认加粗、字号更大', s0.bold === true && s0.fontSize >= 16);
const n1 = mod.createNode('子', [], );
n1.style = { fill: '#123456', fontSize: 22, bold: false, shape: 'ellipse', icon: '⭐', tag: '进行中' };
const s1 = mod.resolveNodeStyle(n1, 1, theme);
assert('G3', '节点自定义样式优先于主题', s1.fill === '#123456' && s1.fontSize === 22 && s1.bold === false);
assert('G4', '形状 / 图标 / 标签透传', s1.shape === 'ellipse' && s1.icon === '⭐' && s1.tag === '进行中');
assert('G5', '无自定义时取主题层色', mod.resolveNodeStyle(mod.createNode('x'), 2, theme).fill === mod.themeLevel(theme, 2).fill);
const styled = mod.patchNodeStyle(n0, n0.id, { fill: '#abcdef' });
assert('G6', 'patchNodeStyle 写入覆盖', styled.style.fill === '#abcdef');
const cleared = mod.patchNodeStyle(styled, n0.id, { fill: undefined });
assert('G7', 'patchNodeStyle 传 undefined 删除字段', !cleared.style);

// ============ H. SVG 导出 ============
console.log('--- H. SVG 导出 ---');
const svgRes = mod.docToSvg(doc0);
assert('H1', '导出 SVG 根元素合法', svgRes.svg.startsWith('<svg ') && svgRes.svg.endsWith('</svg>'));
assert('H2', 'SVG 宽高 = 布局宽高',
  svgRes.width > 100 && svgRes.height > 100 && svgRes.svg.includes(`width="${svgRes.width}"`));
assert('H3', '包含背景矩形', svgRes.svg.includes('<rect width='));
assert('H4', '包含连线 path', (svgRes.svg.match(/<path /g) || []).length > 3);
assert('H5', '包含节点文字', svgRes.svg.includes('生产部'));
assert('H6', '包含节点矩形', (svgRes.svg.match(/<rect /g) || []).length > 3);

const nasty = mod.createDoc('转义测试', 'blank');
nasty.root.text = '<script>alert(1)</script> & "引号"';
const nastySvg = mod.docToSvg(nasty).svg;
assert('H7', 'SVG 转义 < > & 引号',
  !nastySvg.includes('<script>') && nastySvg.includes('&lt;script&gt;') && nastySvg.includes('&amp;'));
assertEq('H8', '文件名过滤非法字符', mod.safeFilename('a/b:c*?"<>|.png'), 'a_b_c______.png');

// ============ I. 校验兜底 ============
console.log('--- I. 校验兜底 ---');
assert('I1', 'normalizeDoc 拒绝无 root', mod.normalizeDoc({}) === null);
assert('I2', 'normalizeDoc 拒绝非对象', mod.normalizeDoc('x') === null);
const badDoc = mod.normalizeDoc({
  id: '', name: '  ', layout: 'nope', theme: 'nope', edgeLine: 'x', edgeWidth: 999,
  root: { text: '', children: [{ text: '子' }] },
});
assert('I3', '非法 layout 回退 structure', badDoc.layout === 'structure');
assert('I4', '非法 theme 回退 fresh', badDoc.theme === 'fresh');
assert('I5', '线宽夹取 1–6', badDoc.edgeWidth === 6);
assert('I6', '空文本节点补默认名', badDoc.root.text === '中心主题' && badDoc.root.children[0].text === '子');
assert('I7', '缺失 id 自动补齐', !!badDoc.id && !!badDoc.root.id && !!badDoc.root.children[0].id);
const depthGuard = mod.normalizeNode({ text: 'x', children: new Array(500).fill({ text: 'y' }) });
assert('I8', '子节点数量上限 400', depthGuard.children.length === 400);

// ============ J. 源码接线 ============
console.log('--- J. 源码接线 ---');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const pageSrc = read('src/pages/ProjectLabPage/ProjectLabPage.tsx');
const studioSrc = read('src/pages/ProjectLabPage/diagram/DiagramStudio.tsx');
const canvasSrc = read('src/pages/ProjectLabPage/diagram/DiagramCanvas.tsx');
const ribbonSrc = read('src/pages/ProjectLabPage/diagram/DiagramRibbon.tsx');
const storeSrc = read('src/services/projectLab/diagram/store.ts');
const backupSrc = read('src/services/userDataBackup.ts');
const cssSrc = read('src/index.css');

assert('J1', '项目实验室渲染图形制作子模块', /<DiagramStudio[\s\S]{0,80}readOnly=\{readOnly\}/.test(pageSrc));
assert('J2', '页头有「表格 / 图形制作」模式切换', /ModeTabs/.test(pageSrc) && /图形制作/.test(pageSrc));
assert('J3', '模式记忆到 localStorage', /project_lab_mode_v1/.test(pageSrc) && /localStorage\.setItem\(LAB_MODE_KEY/.test(pageSrc));
assert('J4', '图形存储 key 唯一且为 v1', /DIAGRAM_STORAGE_KEY = 'project_lab_diagrams_v1'/.test(storeSrc));
assert('J5', '备份 ITEMS 已登记图形 key', /dataType: 'project_lab_diagrams'[\s\S]{0,120}project_lab_diagrams_v1/.test(backupSrc));
assert('J6', '备份标签两处 map 均已登记', (backupSrc.match(/project_lab_diagrams: '项目实验室图形'/g) || []).length === 2);
assert('J7', '合并白名单已加入图形 key', /'project_lab_diagrams',\n\]\)/.test(backupSrc));
assert('J8', '画布支持 Tab / Enter / Delete / F2',
  /e\.key === 'Tab'/.test(canvasSrc) && /e\.key === 'Enter'/.test(canvasSrc) &&
  /e\.key === 'Delete'/.test(canvasSrc) && /e\.key === 'F2'/.test(canvasSrc));
assert('J9', '画布支持拖拽改父级', /data-node-id/.test(canvasSrc) && /onMoveNode/.test(canvasSrc.replace(/onMoveNode\(dragId/g, 'onMoveNode')));
assert('J10', '画布滚轮缩放（原生非 passive 监听）', /addEventListener\('wheel'[\s\S]{0,40}passive: false/.test(canvasSrc));
assert('J11', '工具栏含导出 PNG / SVG / JSON / 打印 / 导入',
  /onExportPng/.test(ribbonSrc) && /onExportSvg/.test(ribbonSrc) &&
  /onExportJson/.test(ribbonSrc) && /onPrint/.test(ribbonSrc) && /onImport/.test(ribbonSrc));
assert('J12', '工具栏布局下拉走 DIAGRAM_LAYOUTS', /DIAGRAM_LAYOUTS\.map/.test(ribbonSrc));
assert('J13', '折叠小圆点悬停样式已写入全局 css', /\.diagram-node:hover \.diagram-collapse-dot/.test(cssSrc));
assert('J14', '工作室注册 Ctrl+Z / Ctrl+Y / Ctrl+F 快捷键',
  /key\.toLowerCase\(\) === 'z'/.test(studioSrc) && /key\.toLowerCase\(\) === 'y'/.test(studioSrc) &&
  /key\.toLowerCase\(\) === 'f'/.test(studioSrc));
assert('J15', '卸载前落盘 flushDiagrams', /flushDiagrams\(\)/.test(studioSrc));
assert('J16', '工具栏窄宽自动紧凑（ResizeObserver < 940px 只留图标）',
  /CompactCtx/.test(ribbonSrc) && /new ResizeObserver/.test(ribbonSrc) && /w < 940/.test(ribbonSrc) &&
  /label && !compact/.test(ribbonSrc));

// ============ 汇总 ============
console.log('\n========== 结果 ==========');
const failed = results.filter((r) => !r.pass);
for (const r of results) {
  if (!r.pass) console.log(`✗ ${r.id} ${r.name}${r.detail ? ` —— ${r.detail}` : ''}`);
}
console.log(`\n${results.length - failed.length} 通过 / ${failed.length} 失败（共 ${results.length} 项）`);
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(failed.length ? 1 : 0);
