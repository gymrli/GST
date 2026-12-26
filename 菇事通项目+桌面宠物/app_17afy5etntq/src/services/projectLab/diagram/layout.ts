/**
 * 项目实验室 · 图形制作 —— 布局引擎（8 种布局 + 连线路径）
 *
 * 纯函数：`layoutDiagram(root, { layout, theme, edgeLine })` → 节点绝对坐标 + 连线 path。
 * 画布（HTML 节点 + SVG 连线）与导出（纯 SVG）**共用同一份结果**，保证所见即所得。
 *
 * 布局清单（对齐参考页「布局」面板）：
 *   structure 组织架构图 · mind 思维导图 · logic 逻辑图 · tree 树状图
 *   timeline 时间线 · fishbone 鱼骨图 · brace 括号图 · outline 大纲
 *
 * 坐标约定：左上角为原点，向外为正；最终统一平移使内容左上角落在 (PAD, PAD)。
 */

import {
  countDescendants,
  getTheme,
  measureNode,
  resolveNodeStyle,
  type DiagramEdgeLine,
  type DiagramLayoutKey,
  type DiagramNode,
  type DiagramThemePreset,
  type NodeMetrics,
  type ResolvedNodeStyle,
} from './model';

// ============================================================
// 常量
// ============================================================

export const PAD = 40;
/** 纵向布局：同级水平间距 */
const GAP_SIB_H = 26;
/** 纵向布局：层高间距 */
const GAP_LEVEL_V = 58;
/** 横向布局：同级垂直间距 */
const GAP_SIB_V = 18;
/** 横向布局：层宽间距 */
const GAP_LEVEL_H = 56;
/** 思维导图：中心主题与左右岸的间距 */
const MIND_ROOT_GAP = 64;
/** 时间线：事件间距 */
const TIMELINE_GAP = 84;
/** 鱼骨：骨节间距 */
const FISH_GAP = 150;

// ============================================================
// 输出类型
// ============================================================

export interface LaidNode {
  id: string;
  node: DiagramNode;
  depth: number;
  parentId: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  style: ResolvedNodeStyle;
  metrics: NodeMetrics;
  /** 折叠时被隐藏的后代数量（0 = 无折叠） */
  hiddenCount: number;
  side?: 'left' | 'right';
}

export type EdgeKind = 'v' | 'h' | 'bracket' | 'straight' | 'guide';

export interface LaidEdge {
  id: string;
  fromId: string;
  toId: string;
  kind: EdgeKind;
  d: string;
}

export interface LayoutResult {
  nodes: LaidNode[];
  edges: LaidEdge[];
  /** 辅助线（时间线中轴 / 鱼骨横脊） */
  guides: string[];
  width: number;
  height: number;
}

export interface LayoutOptions {
  layout: DiagramLayoutKey;
  theme: DiagramThemePreset;
  edgeLine: DiagramEdgeLine;
  edgeWidth: number;
}

interface Pt {
  x: number;
  y: number;
}

// ============================================================
// 度量
// ============================================================

interface Measured {
  node: DiagramNode;
  depth: number;
  parentId: string | null;
  style: ResolvedNodeStyle;
  metrics: NodeMetrics;
}

/** 度量整棵树（折叠节点的子树不进入布局） */
function measureTree(root: DiagramNode, theme: DiagramThemePreset): Map<string, Measured> {
  const map = new Map<string, Measured>();
  const visit = (node: DiagramNode, depth: number, parentId: string | null) => {
    const style = resolveNodeStyle(node, depth, theme);
    const metrics = measureNode({
      text: node.text,
      fontSize: style.fontSize,
      bold: style.bold,
      icon: style.icon,
      tag: style.tag,
    });
    map.set(node.id, { node, depth, parentId, style, metrics });
    if (!node.collapsed) for (const c of node.children) visit(c, depth + 1, node.id);
  };
  visit(root, 0, null);
  return map;
}

function visibleChildren(node: DiagramNode): DiagramNode[] {
  return node.collapsed ? [] : node.children;
}

function kidsOf(map: Map<string, Measured>, m: Measured): Measured[] {
  return visibleChildren(m.node)
    .map((c) => map.get(c.id))
    .filter((x): x is Measured => !!x);
}

/** 以 DiagramNode 取可见子节点（时间线 / 鱼骨图用） */
function kidsOfNode(map: Map<string, Measured>, node: DiagramNode): Measured[] {
  return visibleChildren(node)
    .map((c) => map.get(c.id))
    .filter((x): x is Measured => !!x);
}

// ============================================================
// 连线路径
// ============================================================

/** 生成路径 */
export function edgePath(kind: EdgeKind, a: Pt, b: Pt, line: DiagramEdgeLine): string {
  const r = (n: number) => Math.round(n * 10) / 10;
  if (kind === 'straight' || kind === 'guide') {
    return `M ${r(a.x)} ${r(a.y)} L ${r(b.x)} ${r(b.y)}`;
  }
  if (kind === 'v') {
    const dy = b.y - a.y;
    if (line === 'orth') {
      const midY = r(a.y + dy / 2);
      return `M ${r(a.x)} ${r(a.y)} L ${r(a.x)} ${midY} L ${r(b.x)} ${midY} L ${r(b.x)} ${r(b.y)}`;
    }
    if (line === 'straight') return `M ${r(a.x)} ${r(a.y)} L ${r(b.x)} ${r(b.y)}`;
    const c1 = a.y + dy * 0.45;
    const c2 = b.y - dy * 0.45;
    return `M ${r(a.x)} ${r(a.y)} C ${r(a.x)} ${r(c1)}, ${r(b.x)} ${r(c2)}, ${r(b.x)} ${r(b.y)}`;
  }
  if (kind === 'bracket') {
    const mx = r(a.x + (b.x - a.x) * 0.42);
    return `M ${r(a.x)} ${r(a.y)} L ${mx} ${r(a.y)} L ${mx} ${r(b.y)} L ${r(b.x)} ${r(b.y)}`;
  }
  // h
  const dx = b.x - a.x;
  if (line === 'orth') {
    const midX = r(a.x + dx / 2);
    return `M ${r(a.x)} ${r(a.y)} L ${midX} ${r(a.y)} L ${midX} ${r(b.y)} L ${r(b.x)} ${r(b.y)}`;
  }
  if (line === 'straight') return `M ${r(a.x)} ${r(a.y)} L ${r(b.x)} ${r(b.y)}`;
  const c1 = a.x + dx * 0.45;
  const c2 = b.x - dx * 0.45;
  return `M ${r(a.x)} ${r(a.y)} C ${r(c1)} ${r(a.y)}, ${r(c2)} ${r(b.y)}, ${r(b.x)} ${r(b.y)}`;
}

function makeNode(m: Measured): LaidNode {
  return {
    id: m.node.id,
    node: m.node,
    depth: m.depth,
    parentId: m.parentId,
    x: 0,
    y: 0,
    w: m.metrics.w,
    h: m.metrics.h,
    style: m.style,
    metrics: m.metrics,
    hiddenCount: m.node.collapsed ? countDescendants(m.node) : 0,
  };
}

function emptyLayout(): LayoutResult {
  return { nodes: [], edges: [], guides: [], width: 400, height: 300 };
}

/** 子树高度（横向布局 / 左右岸堆叠） */
function computeSubH(map: Map<string, Measured>, rootM: Measured): Map<string, number> {
  const subH = new Map<string, number>();
  const compute = (m: Measured) => {
    const kids = kidsOf(map, m);
    if (!kids.length) {
      subH.set(m.node.id, m.metrics.h);
      return;
    }
    let total = 0;
    kids.forEach((k, i) => {
      compute(k);
      total += subH.get(k.node.id) ?? k.metrics.h;
      if (i) total += GAP_SIB_V;
    });
    subH.set(m.node.id, Math.max(m.metrics.h, total));
  };
  compute(rootM);
  return subH;
}

// ============================================================
// 1) 组织架构图（自上而下）
// ============================================================

function layoutStructure(map: Map<string, Measured>, opts: LayoutOptions): LayoutResult {
  const rootM = [...map.values()].find((m) => m.depth === 0);
  if (!rootM) return emptyLayout();

  const depthMaxH: number[] = [];
  for (const m of map.values()) depthMaxH[m.depth] = Math.max(depthMaxH[m.depth] ?? 0, m.metrics.h);
  const yOf = (d: number) => {
    let y = PAD;
    for (let i = 0; i < d; i += 1) y += (depthMaxH[i] ?? 0) + GAP_LEVEL_V;
    return y;
  };

  const subW = new Map<string, number>();
  const compute = (m: Measured) => {
    const kids = kidsOf(map, m);
    if (!kids.length) {
      subW.set(m.node.id, m.metrics.w);
      return;
    }
    let total = 0;
    kids.forEach((k, i) => {
      compute(k);
      total += subW.get(k.node.id) ?? k.metrics.w;
      if (i) total += GAP_SIB_H;
    });
    subW.set(m.node.id, Math.max(m.metrics.w, total));
  };
  compute(rootM);

  const nodes: LaidNode[] = [];
  const edges: LaidEdge[] = [];
  const place = (m: Measured, centerX: number) => {
    const n = makeNode(m);
    n.x = centerX - m.metrics.w / 2;
    n.y = yOf(m.depth);
    nodes.push(n);

    const kids = kidsOf(map, m);
    if (!kids.length) return;
    const widths = kids.map((k) => subW.get(k.node.id) ?? k.metrics.w);
    const total = widths.reduce((s, w) => s + w, 0) + GAP_SIB_H * (kids.length - 1);
    let cursor = centerX - total / 2;
    kids.forEach((k, i) => {
      const kw = widths[i];
      const kx = cursor + kw / 2;
      place(k, kx);
      edges.push({
        id: `${m.node.id}-${k.node.id}`,
        fromId: m.node.id,
        toId: k.node.id,
        kind: 'v',
        d: edgePath(
          'v',
          { x: centerX, y: n.y + m.metrics.h },
          { x: kx, y: yOf(m.depth + 1) },
          opts.edgeLine,
        ),
      });
      cursor += kw + GAP_SIB_H;
    });
  };
  place(rootM, PAD + (subW.get(rootM.node.id) ?? rootM.metrics.w) / 2);
  return finish(nodes, edges, []);
}

// ============================================================
// 2) 逻辑图 / 树状图 / 括号图（向右分层）
// ============================================================

function layoutHorizontal(map: Map<string, Measured>, opts: LayoutOptions): LayoutResult {
  const rootM = [...map.values()].find((m) => m.depth === 0);
  if (!rootM) return emptyLayout();

  const subH = computeSubH(map, rootM);
  const depthMaxW: number[] = [];
  for (const m of map.values()) depthMaxW[m.depth] = Math.max(depthMaxW[m.depth] ?? 0, m.metrics.w);

  const xOf = (d: number) => {
    let x = PAD;
    for (let i = 0; i < d; i += 1) x += (depthMaxW[i] ?? 0) + GAP_LEVEL_H;
    return x;
  };

  const kind: EdgeKind = opts.layout === 'brace' ? 'bracket' : 'h';
  const nodes: LaidNode[] = [];
  const edges: LaidEdge[] = [];

  const place = (m: Measured, centerY: number) => {
    const n = makeNode(m);
    n.x = xOf(m.depth);
    n.y = centerY - m.metrics.h / 2;
    nodes.push(n);

    const kids = kidsOf(map, m);
    if (!kids.length) return;
    const heights = kids.map((k) => subH.get(k.node.id) ?? k.metrics.h);
    const total = heights.reduce((s, h) => s + h, 0) + GAP_SIB_V * (kids.length - 1);
    let cursor = centerY - total / 2;
    kids.forEach((k, i) => {
      const kh = heights[i];
      const ky = cursor + kh / 2;
      place(k, ky);
      edges.push({
        id: `${m.node.id}-${k.node.id}`,
        fromId: m.node.id,
        toId: k.node.id,
        kind,
        d: edgePath(
          kind,
          { x: n.x + m.metrics.w, y: centerY },
          { x: xOf(m.depth + 1), y: ky },
          opts.edgeLine,
        ),
      });
      cursor += kh + GAP_SIB_V;
    });
  };
  place(rootM, PAD + (subH.get(rootM.node.id) ?? rootM.metrics.h) / 2);
  return finish(nodes, edges, []);
}

// ============================================================
// 3) 思维导图（左右发散）
// ============================================================

function layoutMind(map: Map<string, Measured>, opts: LayoutOptions): LayoutResult {
  const rootM = [...map.values()].find((m) => m.depth === 0);
  if (!rootM) return emptyLayout();

  const kids = kidsOf(map, rootM);
  const subH = computeSubH(map, rootM);

  /** 分岸：显式 side 优先，其余按索引交替补齐 */
  const right: Measured[] = [];
  const left: Measured[] = [];
  kids.forEach((k, i) => {
    const explicit = k.node.side;
    if (explicit === 'left') left.push(k);
    else if (explicit === 'right') right.push(k);
    else if (i % 2 === 0) right.push(k);
    else left.push(k);
  });

  const nodes: LaidNode[] = [];
  const edges: LaidEdge[] = [];

  /** 一岸的布局：按相对层取最大宽度，保证同层对齐 */
  const sideLayout = (list: Measured[], dir: 1 | -1, anchorX: number, centerY: number) => {
    const byDepth: Measured[][] = [];
    const collect = (m: Measured, rel: number) => {
      if (!byDepth[rel]) byDepth[rel] = [];
      byDepth[rel].push(m);
      for (const c of visibleChildren(m.node)) {
        const cm = map.get(c.id);
        if (cm) collect(cm, rel + 1);
      }
    };
    list.forEach((m) => collect(m, 0));
    const maxW = byDepth.map((arr) => Math.max(...arr.map((m) => m.metrics.w)));
    const prefix = (rel: number) => {
      let s = 0;
      for (let i = 0; i < rel; i += 1) s += (maxW[i] ?? 0) + GAP_LEVEL_H;
      return s;
    };
    const xFor = (rel: number, w: number) => (dir === 1 ? anchorX + prefix(rel) : anchorX - prefix(rel) - w);

    const totalH =
      list.reduce((s, m) => s + (subH.get(m.node.id) ?? m.metrics.h), 0) +
      GAP_SIB_V * Math.max(0, list.length - 1);
    let stackCursor = centerY - totalH / 2;

    const place = (m: Measured, rel: number, cy: number) => {
      const n = makeNode(m);
      n.side = dir === 1 ? 'right' : 'left';
      n.x = xFor(rel, m.metrics.w);
      n.y = cy - m.metrics.h / 2;
      nodes.push(n);

      const cs = kidsOf(map, m);
      if (!cs.length) return;
      const hs = cs.map((k) => subH.get(k.node.id) ?? k.metrics.h);
      const all = hs.reduce((s, h) => s + h, 0) + GAP_SIB_V * (cs.length - 1);
      let c2 = cy - all / 2;
      cs.forEach((k, i) => {
        const ky = c2 + hs[i] / 2;
        const before = nodes.length;
        place(k, rel + 1, ky);
        const kn = nodes[before];
        edges.push({
          id: `${m.node.id}-${k.node.id}`,
          fromId: m.node.id,
          toId: k.node.id,
          kind: 'h',
          d: edgePath(
            'h',
            dir === 1 ? { x: n.x + m.metrics.w, y: cy } : { x: n.x, y: cy },
            dir === 1 ? { x: kn.x, y: ky } : { x: kn.x + kn.w, y: ky },
            opts.edgeLine,
          ),
        });
        c2 += hs[i] + GAP_SIB_V;
      });
    };

    list.forEach((m) => {
      const h = subH.get(m.node.id) ?? m.metrics.h;
      place(m, 0, stackCursor + h / 2);
      stackCursor += h + GAP_SIB_V;
    });
  };

  const rightH =
    right.reduce((s, m) => s + (subH.get(m.node.id) ?? m.metrics.h), 0) + GAP_SIB_V * Math.max(0, right.length - 1);
  const leftH =
    left.reduce((s, m) => s + (subH.get(m.node.id) ?? m.metrics.h), 0) + GAP_SIB_V * Math.max(0, left.length - 1);
  const bodyH = Math.max(rightH, leftH, rootM.metrics.h);

  const rootNode = makeNode(rootM);
  rootNode.x = 0;
  rootNode.y = PAD + bodyH / 2 - rootM.metrics.h / 2;
  const rootCy = rootNode.y + rootM.metrics.h / 2;
  nodes.push(rootNode);

  if (right.length) sideLayout(right, 1, rootNode.x + rootM.metrics.w + MIND_ROOT_GAP, rootCy);
  if (left.length) sideLayout(left, -1, rootNode.x - MIND_ROOT_GAP, rootCy);

  // 根 → 一级子节点连线
  for (const n of nodes) {
    if (n.parentId !== rootM.node.id) continue;
    edges.push({
      id: `${rootM.node.id}-${n.id}`,
      fromId: rootM.node.id,
      toId: n.id,
      kind: 'h',
      d: edgePath(
        'h',
        n.side === 'left' ? { x: rootNode.x, y: rootCy } : { x: rootNode.x + rootM.metrics.w, y: rootCy },
        n.side === 'left' ? { x: n.x + n.w, y: n.y + n.h / 2 } : { x: n.x, y: n.y + n.h / 2 },
        opts.edgeLine,
      ),
    });
  }
  return finish(nodes, edges, []);
}

// ============================================================
// 4) 时间线 / 5) 鱼骨图 —— 共用的「向外生长」子树
// ============================================================

/**
 * 向外生长：以某节点为起点，子树朝 dir（-1 上 / +1 下）展开。
 *
 * 关键点：每个子节点按**自身子树高度预留整条带（band）**，兄弟之间依次占用，
 * 因此不会像「每个子节点各自往同一方向堆」那样互相压盖。
 * 连线走左侧竖向干（gutter）+ 横向支路的肘形，不穿节点。
 */
interface OutwardCtx {
  map: Map<string, Measured>;
  nodes: LaidNode[];
  edges: LaidEdge[];
  band: (m: Measured) => number;
}

function makeBandFn(map: Map<string, Measured>): (m: Measured) => number {
  const memo = new Map<string, number>();
  const calc = (m: Measured): number => {
    const hit = memo.get(m.node.id);
    if (hit != null) return hit;
    const kids = kidsOf(map, m);
    let total = m.metrics.h;
    if (kids.length) {
      let t = 0;
      for (const k of kids) t += calc(k) + 8;
      total = m.metrics.h + 16 + t;
    }
    memo.set(m.node.id, total);
    return total;
  };
  return calc;
}

function placeOutwardNode(ctx: OutwardCtx, m: Measured, x: number, nearY: number, dir: 1 | -1): LaidNode {
  const n = makeNode(m);
  n.x = x;
  n.y = dir === -1 ? nearY - n.h : nearY;
  ctx.nodes.push(n);
  placeDescendants(ctx, n, dir);
  return n;
}

function placeDescendants(ctx: OutwardCtx, parent: LaidNode, dir: 1 | -1): void {
  const kids = kidsOfNode(ctx.map, parent.node);
  if (!kids.length) return;
  const fromY = dir === -1 ? parent.y - 16 : parent.y + parent.h + 16;
  const childX = parent.x + 26;
  const gutter = parent.x - 14;
  let cursor = fromY;
  // 向上生长时倒序排布：让「第一个子主题」落在最上方，自上而下阅读时与大纲顺序一致
  const ordered = dir === -1 ? [...kids].reverse() : kids;
  for (const k of ordered) {
    const b = ctx.band(k);
    const kn = placeOutwardNode(ctx, k, childX, cursor, dir);
    const cy = Math.round((kn.y + kn.h / 2) * 10) / 10;
    ctx.edges.push({
      id: `${parent.id}-${kn.id}`,
      fromId: parent.id,
      toId: kn.id,
      kind: 'guide',
      d: `M ${parent.x + 4} ${Math.round(fromY * 10) / 10} L ${gutter} ${Math.round(fromY * 10) / 10} L ${gutter} ${cy} L ${kn.x} ${cy}`,
    });
    cursor += dir * (b + 8);
  }
}

// ============================================================
// 4) 时间线（横向中轴，上下交替）
// ============================================================

function layoutTimeline(map: Map<string, Measured>, opts: LayoutOptions): LayoutResult {
  const rootM = [...map.values()].find((m) => m.depth === 0);
  if (!rootM) return emptyLayout();

  const axisY = PAD + 40;
  const nodes: LaidNode[] = [];
  const edges: LaidEdge[] = [];
  const ctx: OutwardCtx = { map, nodes, edges, band: makeBandFn(map) };

  const rootNode = makeNode(rootM);
  rootNode.x = PAD;
  rootNode.y = axisY - rootM.metrics.h / 2;
  nodes.push(rootNode);

  let cursor = rootNode.x + rootM.metrics.w + TIMELINE_GAP;
  let axisEnd = rootNode.x + rootM.metrics.w;
  const events = kidsOf(map, rootM);

  events.forEach((ev, i) => {
    const dir: 1 | -1 = i % 2 === 0 ? -1 : 1; // -1 上 / +1 下
    const n = makeNode(ev);
    n.x = cursor;
    n.y = dir === -1 ? axisY - 30 - n.h : axisY + 30;
    nodes.push(n);

    const cx = n.x + n.w / 2;
    edges.push({
      id: `axis-${ev.node.id}`,
      fromId: rootM.node.id,
      toId: ev.node.id,
      kind: 'straight',
      d: edgePath('straight', { x: cx, y: axisY }, { x: cx, y: dir === -1 ? n.y + n.h : n.y }, 'straight'),
    });
    axisEnd = Math.max(axisEnd, cx);

    placeDescendants(ctx, n, dir);
    cursor += n.w + TIMELINE_GAP;
  });

  const guide = `M ${PAD + rootM.metrics.w * 0.5} ${axisY} L ${axisEnd} ${axisY}`;
  return finish(nodes, edges, [guide]);
}

// ============================================================
// 5) 鱼骨图（横脊 + 斜枝）
// ============================================================

function layoutFishbone(map: Map<string, Measured>, opts: LayoutOptions): LayoutResult {
  const rootM = [...map.values()].find((m) => m.depth === 0);
  if (!rootM) return emptyLayout();

  const spineY = PAD + 120;
  const nodes: LaidNode[] = [];
  const edges: LaidEdge[] = [];
  const ctx: OutwardCtx = { map, nodes, edges, band: makeBandFn(map) };

  const events = kidsOf(map, rootM);
  const bones = Math.max(1, events.length);
  const spineLen = bones * FISH_GAP + 60;

  const rootNode = makeNode(rootM);
  rootNode.x = PAD + spineLen + 70;
  rootNode.y = spineY - rootM.metrics.h / 2;
  nodes.push(rootNode);

  const spineEnd = rootNode.x - 24;
  const guide = `M ${PAD} ${spineY} L ${spineEnd} ${spineY}`;

  events.forEach((ev, i) => {
    const dir: 1 | -1 = i % 2 === 0 ? -1 : 1;
    const anchorX = spineEnd - 40 - i * FISH_GAP;
    const n = makeNode(ev);
    const dy = 96;
    n.x = anchorX - 82 - n.w / 2;
    n.y = dir === -1 ? spineY - dy - n.h : spineY + dy;
    nodes.push(n);

    edges.push({
      id: `bone-${ev.node.id}`,
      fromId: rootM.node.id,
      toId: ev.node.id,
      kind: 'straight',
      d: edgePath(
        'straight',
        { x: anchorX, y: spineY },
        { x: n.x + n.w / 2, y: dir === -1 ? n.y + n.h : n.y },
        'straight',
      ),
    });

    placeDescendants(ctx, n, dir);
  });

  void opts;
  return finish(nodes, edges, [guide]);
}

// ============================================================
// 6) 大纲（缩进列表）
// ============================================================

function layoutOutline(map: Map<string, Measured>, opts: LayoutOptions): LayoutResult {
  const rootM = [...map.values()].find((m) => m.depth === 0);
  if (!rootM) return emptyLayout();

  const nodes: LaidNode[] = [];
  const edges: LaidEdge[] = [];
  const indent = 30;
  const rowGap = 10;
  let cursorY = PAD;

  const place = (m: Measured) => {
    const n = makeNode(m);
    n.x = PAD + m.depth * indent;
    n.y = cursorY;
    nodes.push(n);
    cursorY += m.metrics.h + rowGap;

    for (const k of kidsOf(map, m)) {
      const before = nodes.length;
      place(k);
      const child = nodes[before];
      if (!child) continue;
      edges.push({
        id: `${m.node.id}-${k.node.id}`,
        fromId: m.node.id,
        toId: k.node.id,
        kind: 'guide',
        d: edgePath(
          'guide',
          { x: n.x + 8, y: n.y + m.metrics.h },
          { x: child.x + 8, y: child.y + 2 },
          'straight',
        ),
      });
    }
  };
  place(rootM);
  void opts;
  return finish(nodes, edges, []);
}

// ============================================================
// 统一入口
// ============================================================

/** 平移使内容左上角落到 (PAD, PAD)，并计算整体尺寸 */
function finish(nodes: LaidNode[], edges: LaidEdge[], guides: string[]): LayoutResult {
  if (!nodes.length) return emptyLayout();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  const dx = PAD - minX;
  const dy = PAD - minY;
  for (const n of nodes) {
    n.x += dx;
    n.y += dy;
  }

  /** 路径整体平移（token 化解析，避免误改命令字母） */
  const shiftPath = (d: string) => {
    const tokens = d.match(/[MLC]|-?\d+(?:\.\d+)?/g) ?? [];
    let out = '';
    let i = 0;
    while (i < tokens.length) {
      const t = tokens[i];
      if (t === 'M' || t === 'L' || t === 'C') {
        out += `${t} `;
        i += 1;
      } else {
        const x = parseFloat(tokens[i]) + dx;
        const y = parseFloat(tokens[i + 1]) + dy;
        out += `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10} `;
        i += 2;
      }
    }
    return out.trim();
  };

  return {
    nodes,
    edges: edges.map((e) => ({ ...e, d: shiftPath(e.d) })),
    guides: guides.map(shiftPath),
    width: maxX - minX + PAD * 2,
    height: maxY - minY + PAD * 2,
  };
}

/** 取某节点在本布局下的可见子节点度量（纯查询，供时间线/鱼骨复用） */
function kidsVisible(map: Map<string, Measured>, node: DiagramNode): Measured[] {
  return visibleChildren(node)
    .map((c) => map.get(c.id))
    .filter((x): x is Measured => !!x);
}

export function layoutDiagram(root: DiagramNode, opts: Partial<LayoutOptions> = {}): LayoutResult {
  const theme = opts.theme ?? getTheme(undefined);
  const o: LayoutOptions = {
    layout: opts.layout ?? 'structure',
    theme,
    edgeLine: opts.edgeLine ?? 'curve',
    edgeWidth: opts.edgeWidth ?? 2,
  };
  const map = measureTree(root, theme);
  switch (o.layout) {
    case 'mind':
      return layoutMind(map, o);
    case 'logic':
    case 'tree':
    case 'brace':
      return layoutHorizontal(map, o);
    case 'timeline':
      return layoutTimeline(map, o);
    case 'fishbone':
      return layoutFishbone(map, o);
    case 'outline':
      return layoutOutline(map, o);
    default:
      return layoutStructure(map, o);
  }
}
