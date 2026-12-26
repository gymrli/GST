/**
 * 项目实验室 · 图形制作 —— 思维导图 / 组织架构图内核（数据模型层）
 *
 * 复刻目标：图形天下 AmindGo「思维导图 / 组织架构编辑图」的核心编辑体验。
 * 这里只放**纯函数 + 常量**（不依赖 React / DOM），便于 `docs/qa-*.cjs` 直接断言。
 *
 * 数据契约：
 *   DiagramDoc { id, name, version, root, layout, theme, edgeLine, edgeWidth, createdAt, updatedAt }
 *   DiagramNode { id, text, children[], collapsed?, side?, style? }
 *   DiagramNodeStyle { fill, textColor, borderColor, borderWidth, fontSize, bold, italic,
 *                      shape, icon, tag, note, link }
 *
 * 设计取舍：
 *   - 节点树用「嵌套 children 数组」，与参考页的大纲/导入导出结构一致，天然有序；
 *   - 所有树操作**不可变**（返回新树），页面层只管替换 root 再入历史栈；
 *   - 尺寸估算纯计算（不测 DOM），保证首屏布局与导出 SVG 完全一致。
 */

// ============================================================
// 一、类型
// ============================================================

/** 布局类型（与参考页「布局」面板一一对应） */
export type DiagramLayoutKey =
  | 'structure' // 组织架构图（自上而下）
  | 'mind'      // 思维导图（左右发散）
  | 'logic'     // 逻辑图（向右分层）
  | 'tree'      // 树状图（向右，曲线）
  | 'timeline'  // 时间线（横向中轴，上下交替）
  | 'fishbone'  // 鱼骨图（横脊 + 斜枝）
  | 'brace'     // 括号图（向右 + 括线）
  | 'outline';  // 大纲（缩进列表）

export interface DiagramLayoutOption {
  key: DiagramLayoutKey;
  name: string;
  hint: string;
}

/** 布局清单（顺序即面板顺序） */
export const DIAGRAM_LAYOUTS: readonly DiagramLayoutOption[] = [
  { key: 'structure', name: '组织架构图', hint: '自上而下分层，适合部门/岗位架构' },
  { key: 'mind', name: '思维导图', hint: '中心主题向左右两侧发散' },
  { key: 'logic', name: '逻辑图', hint: '向右逐层展开，直角连线' },
  { key: 'tree', name: '树状图', hint: '向右逐层展开，曲线连线' },
  { key: 'timeline', name: '时间线', hint: '横向中轴，节点上下交替' },
  { key: 'fishbone', name: '鱼骨图', hint: '横脊 + 斜枝，适合原因分析' },
  { key: 'brace', name: '括号图', hint: '向右展开 + 大括号归组' },
  { key: 'outline', name: '大纲', hint: '缩进列表，适合长文本梳理' },
];

export const DEFAULT_LAYOUT: DiagramLayoutKey = 'structure';

/** 连线样式 */
export type DiagramEdgeLine = 'curve' | 'orth' | 'straight';

export const DIAGRAM_EDGE_LINES: readonly { key: DiagramEdgeLine; name: string }[] = [
  { key: 'curve', name: '曲线' },
  { key: 'orth', name: '正交' },
  { key: 'straight', name: '直线' },
];

/** 节点形状 */
export type DiagramNodeShape = 'roundRect' | 'rect' | 'ellipse' | 'diamond' | 'stadium' | 'underline' | 'plain';

export const DIAGRAM_SHAPES: readonly { key: DiagramNodeShape; name: string }[] = [
  { key: 'roundRect', name: '圆角矩形' },
  { key: 'rect', name: '矩形' },
  { key: 'stadium', name: '胶囊' },
  { key: 'ellipse', name: '椭圆' },
  { key: 'diamond', name: '菱形' },
  { key: 'underline', name: '下划线' },
  { key: 'plain', name: '无边框' },
];

/** 单个节点的样式覆盖（缺省从主题按层级取） */
export interface DiagramNodeStyle {
  fill?: string;
  textColor?: string;
  borderColor?: string;
  borderWidth?: number;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  shape?: DiagramNodeShape;
  /** 图标（emoji 或短字符），显示在文本左侧 */
  icon?: string;
  /** 标签（右上角小胶囊） */
  tag?: string;
  /** 备注（悬停提示 + 导出时作为注释） */
  note?: string;
  /** 超链接 */
  link?: string;
}

export interface DiagramNode {
  id: string;
  text: string;
  children: DiagramNode[];
  /** 折叠子节点（true 时子节点不参与布局与绘制） */
  collapsed?: boolean;
  /** 思维导图左右岸（仅 mind 布局生效；缺省按索引自动交替） */
  side?: 'left' | 'right';
  style?: DiagramNodeStyle;
}

export interface DiagramDoc {
  id: string;
  name: string;
  version: 1;
  root: DiagramNode;
  layout: DiagramLayoutKey;
  theme: string;
  edgeLine: DiagramEdgeLine;
  edgeWidth: number;
  createdAt: string;
  updatedAt: string;
}

// ============================================================
// 二、主题（风格）
// ============================================================

export interface DiagramThemeLevel {
  fill: string;
  text: string;
  border: string;
}

export interface DiagramThemePreset {
  key: string;
  name: string;
  /** 画布背景 */
  bg: string;
  /** 连线颜色 */
  edge: string;
  /** 按层级配色（超出长度则取最后一项） */
  levels: DiagramThemeLevel[];
}

/**
 * 五套风格（参考页「风格」面板）：
 * 清新绿（默认，与菇事通 emerald 主色一致）/ 商务蓝 / 暖阳橙 / 极简灰 / 深空
 */
export const DIAGRAM_THEMES: readonly DiagramThemePreset[] = [
  {
    key: 'fresh',
    name: '清新绿',
    bg: '#f6fbf8',
    edge: '#7cb99a',
    levels: [
      { fill: '#15803d', text: '#ffffff', border: '#15803d' },
      { fill: '#34a06a', text: '#ffffff', border: '#34a06a' },
      { fill: '#d7f0e2', text: '#14532d', border: '#8fd0ae' },
      { fill: '#edf8f2', text: '#1f5c3d', border: '#b9dfc9' },
    ],
  },
  {
    key: 'business',
    name: '商务蓝',
    bg: '#f7f9fc',
    edge: '#8fb3d9',
    levels: [
      { fill: '#1d4ed8', text: '#ffffff', border: '#1d4ed8' },
      { fill: '#3b82f6', text: '#ffffff', border: '#3b82f6' },
      { fill: '#dbeafe', text: '#1e3a8a', border: '#93c5fd' },
      { fill: '#eff6ff', text: '#1e40af', border: '#bfdbfe' },
    ],
  },
  {
    key: 'warm',
    name: '暖阳橙',
    bg: '#fdf9f4',
    edge: '#e0b088',
    levels: [
      { fill: '#c2410c', text: '#ffffff', border: '#c2410c' },
      { fill: '#f97316', text: '#ffffff', border: '#f97316' },
      { fill: '#ffedd5', text: '#7c2d12', border: '#fdba74' },
      { fill: '#fff7ed', text: '#9a3412', border: '#fed7aa' },
    ],
  },
  {
    key: 'mono',
    name: '极简灰',
    bg: '#fafafa',
    edge: '#b3b3b3',
    levels: [
      { fill: '#334155', text: '#ffffff', border: '#334155' },
      { fill: '#64748b', text: '#ffffff', border: '#64748b' },
      { fill: '#e2e8f0', text: '#1e293b', border: '#cbd5e1' },
      { fill: '#f1f5f9', text: '#334155', border: '#e2e8f0' },
    ],
  },
  {
    key: 'dark',
    name: '深空',
    bg: '#0f172a',
    edge: '#475569',
    levels: [
      { fill: '#38bdf8', text: '#0b1220', border: '#38bdf8' },
      { fill: '#0ea5e9', text: '#04121f', border: '#0ea5e9' },
      { fill: '#1e293b', text: '#e2e8f0', border: '#334155' },
      { fill: '#16233a', text: '#cbd5e1', border: '#2b3b55' },
    ],
  },
];

export const DEFAULT_THEME = 'fresh';

export function getTheme(key?: string): DiagramThemePreset {
  return DIAGRAM_THEMES.find((t) => t.key === key) ?? DIAGRAM_THEMES[0];
}

export function themeLevel(theme: DiagramThemePreset, depth: number): DiagramThemeLevel {
  const arr = theme.levels;
  return arr[Math.min(Math.max(depth, 0), arr.length - 1)];
}

// ============================================================
// 三、ID / 时间 / 基础构造
// ============================================================

export function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* ignore */ }
  return `dg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function createNode(text: string, children: DiagramNode[] = []): DiagramNode {
  return { id: newId(), text, children };
}

/** 新建文档（template 提供根与首批子节点，便于「新建」就有可用结构） */
export function createDoc(name = '未命名图形', template: DiagramTemplateKey = 'org', layout?: DiagramLayoutKey): DiagramDoc {
  const ts = nowIso();
  const tpl = DIAGRAM_TEMPLATES.find((t) => t.key === template) ?? DIAGRAM_TEMPLATES[0];
  return {
    id: newId(),
    name,
    version: 1,
    layout: layout ?? tpl.layout,
    theme: tpl.theme ?? DEFAULT_THEME,
    edgeLine: 'curve',
    edgeWidth: 2,
    createdAt: ts,
    updatedAt: ts,
    root: tpl.build(),
  };
}

// ============================================================
// 四、模板
// ============================================================

export type DiagramTemplateKey = 'org' | 'blank' | 'project' | 'meeting' | 'fishbone';

export interface DiagramTemplate {
  key: DiagramTemplateKey;
  name: string;
  desc: string;
  layout: DiagramLayoutKey;
  theme?: string;
  build(): DiagramNode;
}

/** 组织架构模板：贴合鹿茸菇/双孢菇生产部的实际层级，新建即可改 */
function buildOrgTemplate(): DiagramNode {
  return createNode('菇事通 · 组织架构', [
    createNode('生产部', [
      createNode('接种组', [createNode('接种操作工')]),
      createNode('培养组', [createNode('培养室管理员')]),
      createNode('采收组', [createNode('切根分选工'), createNode('采收工')]),
      createNode('包装组', [createNode('包装工')]),
    ]),
    createNode('品控部', [createNode('质检员'), createNode('化验员')]),
    createNode('设备部', [createNode('维修工'), createNode('电工')]),
    createNode('综合部', [createNode('人事'), createNode('财务'), createNode('仓储')]),
  ]);
}

export const DIAGRAM_TEMPLATES: readonly DiagramTemplate[] = [
  { key: 'org', name: '组织架构', desc: '部门 → 班组 → 岗位，自上而下', layout: 'structure', build: buildOrgTemplate },
  {
    key: 'blank',
    name: '空白图形',
    desc: '只有一个中心主题',
    layout: 'mind',
    build: () => createNode('中心主题', [createNode('分支主题 1'), createNode('分支主题 2'), createNode('分支主题 3')]),
  },
  {
    key: 'project',
    name: '项目计划',
    desc: '目标 → 阶段 → 任务',
    layout: 'mind',
    build: () =>
      createNode('项目计划', [
        createNode('目标', [createNode('交付物'), createNode('验收标准')]),
        createNode('阶段', [createNode('需求'), createNode('开发'), createNode('测试')]),
        createNode('资源', [createNode('人力'), createNode('预算')]),
        createNode('风险', [createNode('进度'), createNode('质量')]),
      ]),
  },
  {
    key: 'meeting',
    name: '会议纪要',
    desc: '议题 → 结论 → 待办',
    layout: 'logic',
    build: () =>
      createNode('会议纪要', [
        createNode('议题', [createNode('议题一'), createNode('议题二')]),
        createNode('结论', [createNode('结论一')]),
        createNode('待办', [createNode('负责人 · 截止时间')]),
      ]),
  },
  {
    key: 'fishbone',
    name: '原因分析',
    desc: '鱼骨图：人机料法环',
    layout: 'fishbone',
    theme: 'warm',
    build: () =>
      createNode('问题', [
        createNode('人', [createNode('技能'), createNode('排班')]),
        createNode('机', [createNode('保养'), createNode('故障')]),
        createNode('料', [createNode('来料'), createNode('存储')]),
        createNode('法', [createNode('工艺'), createNode('标准')]),
        createNode('环', [createNode('温湿度')]),
      ]),
  },
];

// ============================================================
// 五、树遍历与查询
// ============================================================

/** 深度优先遍历（含 root），cb 返回 false 可跳过该节点的子树 */
export function walk(
  node: DiagramNode,
  cb: (n: DiagramNode, depth: number, parent: DiagramNode | null) => void | false,
  depth = 0,
  parent: DiagramNode | null = null,
): void {
  const r = cb(node, depth, parent);
  if (r === false) return;
  for (const c of node.children) walk(c, cb, depth + 1, node);
}

export function findNode(root: DiagramNode, id: string): DiagramNode | null {
  if (root.id === id) return root;
  for (const c of root.children) {
    const hit = findNode(c, id);
    if (hit) return hit;
  }
  return null;
}

export function findParent(root: DiagramNode, id: string): DiagramNode | null {
  for (const c of root.children) {
    if (c.id === id) return root;
    const hit = findParent(c, id);
    if (hit) return hit;
  }
  return null;
}

/** 取从 root 到目标节点的路径（含两端），未找到返回 [] */
export function findPath(root: DiagramNode, id: string): DiagramNode[] {
  if (root.id === id) return [root];
  for (const c of root.children) {
    const sub = findPath(c, id);
    if (sub.length) return [root, ...sub];
  }
  return [];
}

export function isDescendant(ancestor: DiagramNode, id: string): boolean {
  for (const c of ancestor.children) {
    if (c.id === id || isDescendant(c, id)) return true;
  }
  return false;
}

/** 子树节点数（不含自身） */
export function countDescendants(node: DiagramNode): number {
  let n = 0;
  for (const c of node.children) n += 1 + countDescendants(c);
  return n;
}

/** 全树节点数（含自身） */
export function countNodes(node: DiagramNode): number {
  return 1 + countDescendants(node);
}

/** 最大深度（根 = 1） */
export function maxDepth(node: DiagramNode): number {
  let d = 0;
  for (const c of node.children) d = Math.max(d, maxDepth(c));
  return d + 1;
}

/** 文档统计（参考页底部「字数 / 主题数」）；参数放宽为「有 root 即可」 */
export function docStats(doc: { root: DiagramNode }): { nodes: number; chars: number; depth: number } {
  let nodes = 0;
  let chars = 0;
  let depth = 0;
  walk(doc.root, (n, d) => {
    nodes += 1;
    chars += (n.text || '').replace(/\s/g, '').length;
    depth = Math.max(depth, d + 1);
  });
  return { nodes, chars, depth };
}

/** 大纲文本（缩进 2 空格 / 层，供「大纲」面板与 Markdown 导出） */
export function toOutlineText(root: DiagramNode, indent = '  '): string {
  const lines: string[] = [];
  walk(root, (n, d) => {
    lines.push(`${indent.repeat(d)}${n.text.replace(/\n+/g, ' ')}`);
  });
  return lines.join('\n');
}

/**
 * 大纲文本 → 节点树（按缩进层级还原；Tab = 2 空格）。
 * 空行忽略；首行即根。用于「粘贴大纲生成图形」。
 */
export function fromOutlineText(text: string): DiagramNode | null {
  const rows = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/\t/g, '  '))
    .filter((l) => l.trim() !== '');
  if (!rows.length) return null;
  const indentOf = (s: string) => s.length - s.trimStart().length;
  const base = indentOf(rows[0]);
  const stack: { indent: number; node: DiagramNode }[] = [];
  let root: DiagramNode | null = null;
  for (const row of rows) {
    const indent = Math.max(0, indentOf(row) - base);
    const node = createNode(row.trim());
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    if (!stack.length) {
      if (!root) root = node;
      else root.children.push(node);
    } else {
      stack[stack.length - 1].node.children.push(node);
    }
    stack.push({ indent, node });
  }
  return root;
}

// ============================================================
// 六、不可变树操作
// ============================================================

/** 对指定节点做替换（返回新树；未命中则原样返回） */
export function patchNode(
  root: DiagramNode,
  id: string,
  fn: (n: DiagramNode) => DiagramNode,
): DiagramNode {
  if (root.id === id) return fn(root);
  let changed = false;
  const children = root.children.map((c) => {
    const next = patchNode(c, id, fn);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...root, children } : root;
}

/** 修改节点文本 */
export function setNodeText(root: DiagramNode, id: string, text: string): DiagramNode {
  return patchNode(root, id, (n) => ({ ...n, text }));
}

/** 合并节点样式覆盖（传 undefined 表示删除该字段） */
export function patchNodeStyle(root: DiagramNode, id: string, patch: Partial<DiagramNodeStyle>): DiagramNode {
  return patchNode(root, id, (n) => {
    const style: DiagramNodeStyle = { ...(n.style ?? {}) };
    for (const [k, v] of Object.entries(patch) as [keyof DiagramNodeStyle, unknown][]) {
      if (v === undefined || v === null || v === '') delete style[k];
      else (style as Record<string, unknown>)[k] = v;
    }
    const next: DiagramNode = { ...n };
    if (Object.keys(style).length) next.style = style;
    else delete next.style;
    return next;
  });
}

/** 在父节点下新增子节点（默认追加到末尾），返回新树与新节点 id */
export function addChild(
  root: DiagramNode,
  parentId: string,
  text = '新主题',
  index?: number,
): { root: DiagramNode; id: string } {
  const child = createNode(text);
  const next = patchNode(root, parentId, (n) => {
    const children = [...n.children];
    const at = index == null ? children.length : Math.max(0, Math.min(index, children.length));
    children.splice(at, 0, child);
    return { ...n, children, collapsed: false };
  });
  return { root: next, id: child.id };
}

/** 新增同级节点（根节点无同级，退化为新增子节点） */
export function addSibling(
  root: DiagramNode,
  id: string,
  text = '新主题',
  before = false,
): { root: DiagramNode; id: string } {
  const parent = findParent(root, id);
  if (!parent) return addChild(root, id, text);
  const idx = parent.children.findIndex((c) => c.id === id);
  return addChild(root, parent.id, text, before ? idx : idx + 1);
}

/** 删除节点（连同子树）；根节点不可删 */
export function removeNode(root: DiagramNode, id: string): DiagramNode {
  if (root.id === id) return root;
  const parent = findParent(root, id);
  if (!parent) return root;
  return patchNode(root, parent.id, (n) => ({ ...n, children: n.children.filter((c) => c.id !== id) }));
}

/**
 * 移动节点（拖拽改父级）。
 * 拒绝：目标是自己 / 目标是自己的后代（会形成环）/ 目标不存在。
 * 落点规则：追加为目标节点最后一个子节点；目标折叠时自动展开。
 */
export function moveNode(root: DiagramNode, dragId: string, targetId: string): DiagramNode {
  if (dragId === targetId) return root;
  const drag = findNode(root, dragId);
  const target = findNode(root, targetId);
  if (!drag || !target) return root;
  if (isDescendant(drag, targetId)) return root; // 不能拖进自己的子树
  const detached = removeNode(root, dragId);
  return patchNode(detached, targetId, (n) => ({ ...n, children: [...n.children, drag], collapsed: false }));
}

/** 同级内上下移动（dir = -1 上移 / +1 下移） */
export function reorderSibling(root: DiagramNode, id: string, dir: -1 | 1): DiagramNode {
  const parent = findParent(root, id);
  if (!parent) return root;
  const idx = parent.children.findIndex((c) => c.id === id);
  const to = idx + dir;
  if (idx < 0 || to < 0 || to >= parent.children.length) return root;
  return patchNode(root, parent.id, (n) => {
    const children = [...n.children];
    const [item] = children.splice(idx, 1);
    children.splice(to, 0, item);
    return { ...n, children };
  });
}

/** 升一级（成为父节点的同级，插在父节点之后）；根 / 一级节点不动 */
export function promoteNode(root: DiagramNode, id: string): DiagramNode {
  const parent = findParent(root, id);
  if (!parent || parent.id === root.id) return root;
  const grand = findParent(root, parent.id);
  if (!grand) return root;
  const node = findNode(root, id);
  if (!node) return root;
  const detached = removeNode(root, id);
  return patchNode(detached, grand.id, (g) => {
    const idx = g.children.findIndex((c) => c.id === parent.id);
    const children = [...g.children];
    children.splice(idx < 0 ? children.length : idx + 1, 0, node);
    return { ...g, children };
  });
}

/** 降一级（成为前一个同级节点的子节点）；无前一同级时不动 */
export function demoteNode(root: DiagramNode, id: string): DiagramNode {
  const parent = findParent(root, id);
  if (!parent) return root;
  const idx = parent.children.findIndex((c) => c.id === id);
  if (idx <= 0) return root;
  const prev = parent.children[idx - 1];
  const node = parent.children[idx];
  const detached = removeNode(root, id);
  return patchNode(detached, prev.id, (n) => ({ ...n, children: [...n.children, node], collapsed: false }));
}

/** 折叠 / 展开 */
export function toggleCollapse(root: DiagramNode, id: string): DiagramNode {
  return patchNode(root, id, (n) => (n.children.length ? { ...n, collapsed: !n.collapsed } : n));
}

/** 全部展开 / 折叠到第 level 层（1 = 只留根可见，深度 d 的节点在 d+1 >= level 时折叠） */
export function collapseToLevel(root: DiagramNode, level: number): DiagramNode {
  const doIt = (n: DiagramNode, d: number): DiagramNode => {
    const children = n.children.map((c) => doIt(c, d + 1));
    const collapsed = children.length > 0 && d + 1 >= level;
    const next: DiagramNode = { ...n, children };
    if (collapsed) next.collapsed = true;
    else delete next.collapsed;
    return next;
  };
  return doIt(root, 0);
}

/** 全部展开（清除所有 collapsed 标记） */
export function expandAll(root: DiagramNode): DiagramNode {
  return collapseToLevel(root, Number.MAX_SAFE_INTEGER);
}

/** 深拷贝（导图文档复制/撤销栈隔离） */
export function cloneDoc(doc: DiagramDoc): DiagramDoc {
  return JSON.parse(JSON.stringify(doc)) as DiagramDoc;
}

// ============================================================
// 七、校验（导入 JSON / 读档兜底）
// ============================================================

const LAYOUT_KEYS = new Set<string>(DIAGRAM_LAYOUTS.map((l) => l.key));

/** 宽松校验：任何异常都回退到安全默认值，绝不让坏数据进入渲染层 */
export function normalizeNode(input: unknown, depth = 0): DiagramNode {
  const raw = (input ?? {}) as Partial<DiagramNode>;
  const text = typeof raw.text === 'string' && raw.text.trim() !== '' ? raw.text : depth === 0 ? '中心主题' : '新主题';
  const children = Array.isArray(raw.children)
    ? raw.children.slice(0, 400).map((c) => normalizeNode(c, depth + 1))
    : [];
  const node: DiagramNode = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    text,
    children,
  };
  if (raw.collapsed === true) node.collapsed = true;
  if (raw.side === 'left' || raw.side === 'right') node.side = raw.side;
  if (raw.style && typeof raw.style === 'object') {
    const s: DiagramNodeStyle = {};
    const src = raw.style as Record<string, unknown>;
    if (typeof src.fill === 'string') s.fill = src.fill;
    if (typeof src.textColor === 'string') s.textColor = src.textColor;
    if (typeof src.borderColor === 'string') s.borderColor = src.borderColor;
    if (typeof src.borderWidth === 'number') s.borderWidth = src.borderWidth;
    if (typeof src.fontSize === 'number') s.fontSize = Math.max(10, Math.min(40, src.fontSize));
    if (typeof src.bold === 'boolean') s.bold = src.bold;
    if (typeof src.italic === 'boolean') s.italic = src.italic;
    if (typeof src.shape === 'string' && DIAGRAM_SHAPES.some((x) => x.key === src.shape)) {
      s.shape = src.shape as DiagramNodeShape;
    }
    if (typeof src.icon === 'string') s.icon = src.icon.slice(0, 4);
    if (typeof src.tag === 'string') s.tag = src.tag.slice(0, 12);
    if (typeof src.note === 'string') s.note = src.note.slice(0, 500);
    if (typeof src.link === 'string') s.link = src.link.slice(0, 500);
    if (Object.keys(s).length) node.style = s;
  }
  return node;
}

export function normalizeDoc(input: unknown): DiagramDoc | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Partial<DiagramDoc>;
  if (!raw.root) return null;
  const ts = nowIso();
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '未命名图形',
    version: 1,
    root: normalizeNode(raw.root),
    layout: typeof raw.layout === 'string' && LAYOUT_KEYS.has(raw.layout) ? (raw.layout as DiagramLayoutKey) : DEFAULT_LAYOUT,
    theme: typeof raw.theme === 'string' && DIAGRAM_THEMES.some((t) => t.key === raw.theme) ? raw.theme : DEFAULT_THEME,
    edgeLine: raw.edgeLine === 'orth' || raw.edgeLine === 'straight' ? raw.edgeLine : 'curve',
    edgeWidth: typeof raw.edgeWidth === 'number' ? Math.max(1, Math.min(6, raw.edgeWidth)) : 2,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : ts,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : ts,
  };
}

// ============================================================
// 八、文本度量（布局与导出共用，纯计算不测 DOM）
// ============================================================

/** 是否宽字符（中文 / 全角标点 / 假名 / 韩文） */
const WIDE_RE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
const ASCII_WIDE_PUNCT = /[（）：；，。！？、“”‘’《》【】·—…]/;

export function charWidth(ch: string, fontSize: number): number {
  if (WIDE_RE.test(ch) || ASCII_WIDE_PUNCT.test(ch)) return fontSize;
  if (ch === ' ') return fontSize * 0.32;
  return fontSize * 0.56;
}

export function textWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch, fontSize);
  return w;
}

/** 按最大宽度折行（保留手动换行 \n） */
export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  const out: string[] = [];
  for (const para of String(text ?? '').split('\n')) {
    if (para === '') {
      out.push('');
      continue;
    }
    let line = '';
    let w = 0;
    for (const ch of para) {
      const cw = charWidth(ch, fontSize);
      if (w + cw > maxWidth && line) {
        out.push(line);
        line = ch;
        w = cw;
      } else {
        line += ch;
        w += cw;
      }
    }
    out.push(line);
  }
  return out.length ? out : [''];
}

/** 节点排版度量结果 */
export interface NodeMetrics {
  w: number;
  h: number;
  lines: string[];
  fontSize: number;
  /** 文本区左内边距（有图标时右移） */
  padX: number;
  padY: number;
  lineHeight: number;
  iconW: number;
  tagW: number;
}

export const NODE_MAX_WIDTH = 232;
export const NODE_MIN_WIDTH = 96;

export interface MeasureInput {
  text: string;
  fontSize: number;
  bold?: boolean;
  icon?: string;
  tag?: string;
}

/** 度量一个节点的外框尺寸（导出 SVG 与画布共用，保证所见即所得） */
export function measureNode(input: MeasureInput): NodeMetrics {
  const { text, fontSize, icon, tag } = input;
  const padX = 12;
  const padY = 8;
  const lineHeight = Math.round(fontSize * 1.45);
  const iconW = icon ? Math.round(fontSize * 1.35) : 0;
  const tagFont = Math.max(10, Math.round(fontSize * 0.72));
  const tagW = tag ? Math.round(textWidth(tag, tagFont) + 14) : 0;
  const contentMax = NODE_MAX_WIDTH - padX * 2 - iconW;
  const lines = wrapText(text, contentMax, fontSize);
  const textW = Math.max(...lines.map((l) => textWidth(l, fontSize)), 0);
  const w = Math.max(NODE_MIN_WIDTH, Math.ceil(textW + iconW + padX * 2 + 4));
  const h = Math.ceil(lines.length * lineHeight + padY * 2);
  return { w: Math.min(w, NODE_MAX_WIDTH), h, lines, fontSize, padX, padY, lineHeight, iconW, tagW };
}

// ============================================================
// 九、节点最终样式解析（主题 × 层级 × 节点覆盖）
// ============================================================

export interface ResolvedNodeStyle {
  fill: string;
  textColor: string;
  borderColor: string;
  borderWidth: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  shape: DiagramNodeShape;
  icon?: string;
  tag?: string;
  note?: string;
  link?: string;
}

export function resolveNodeStyle(
  node: DiagramNode,
  depth: number,
  theme: DiagramThemePreset,
): ResolvedNodeStyle {
  const lv = themeLevel(theme, depth);
  const s = node.style ?? {};
  const defaultFont = depth === 0 ? 17 : depth === 1 ? 14 : 13;
  return {
    fill: s.fill ?? lv.fill,
    textColor: s.textColor ?? lv.text,
    borderColor: s.borderColor ?? lv.border,
    borderWidth: s.borderWidth ?? (depth <= 1 ? 0 : 1),
    fontSize: s.fontSize ?? defaultFont,
    bold: s.bold ?? depth <= 1,
    italic: s.italic ?? false,
    shape: s.shape ?? (depth === 0 ? 'roundRect' : 'roundRect'),
    icon: s.icon,
    tag: s.tag,
    note: s.note,
    link: s.link,
  };
}
