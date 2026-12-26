/**
 * 项目实验室 · 图形制作 —— 画布
 *
 * 渲染：HTML 节点（可精确内联编辑）+ SVG 连线（矢量，随缩放不失真）。
 * 交互：滚轮缩放（指针为中心）、拖空白平移、拖节点改父级、双击编辑、
 *      Tab 子主题 / Enter 同级 / Delete 删除 / 方向键导航 / 折叠展开。
 *
 * 尺寸与坐标全部来自 `layoutDiagram`，与导出 SVG 同源。
 */

import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { DiagramDoc, DiagramNode } from '@/services/projectLab/diagram/model';
import { getTheme } from '@/services/projectLab/diagram/model';
import type { LaidNode, LayoutResult } from '@/services/projectLab/diagram/layout';

export interface DiagramCanvasHandle {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
  center(): void;
  /** 当前缩放百分比（0-200+） */
  getZoom(): number;
}

export interface DiagramCanvasProps {
  doc: DiagramDoc;
  layout: LayoutResult;
  selectedId: string | null;
  editingId: string | null;
  editText: string;
  readOnly: boolean;
  /** 外部请求「跳转到某节点」（大纲点击 / 查找） */
  focusId?: string | null;
  onSelect(id: string | null): void;
  onStartEdit(id: string): void;
  onEditChange(text: string): void;
  onCommitEdit(): void;
  onCancelEdit(): void;
  onAddChild(id: string): void;
  onAddSibling(id: string): void;
  onDelete(id: string): void;
  onMoveNode(dragId: string, targetId: string): void;
  onToggleCollapse(id: string): void;
  onContextMenu(payload: { x: number; y: number; nodeId: string | null }): void;
  onZoomChange?(z: number): void;
}

interface ViewState {
  x: number;
  y: number;
  z: number;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2.5;

function nodeRadius(shape: LaidNode['style']['shape'], h: number): string {
  switch (shape) {
    case 'ellipse':
      return '50%';
    case 'stadium':
      return `${Math.round(h / 2)}px`;
    case 'rect':
      return '3px';
    case 'diamond':
      return '0';
    default:
      return '10px';
  }
}

const DiagramCanvas = forwardRef<DiagramCanvasHandle, DiagramCanvasProps>(function DiagramCanvas(props, ref) {
  const {
    doc,
    layout,
    selectedId,
    editingId,
    editText,
    readOnly,
    focusId,
    onSelect,
    onStartEdit,
    onEditChange,
    onCommitEdit,
    onCancelEdit,
    onAddChild,
    onAddSibling,
    onDelete,
    onMoveNode,
    onToggleCollapse,
    onContextMenu,
    onZoomChange,
  } = props;

  const theme = getTheme(doc.theme);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ViewState>({ x: 0, y: 0, z: 1 });
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const editRef = useRef<HTMLTextAreaElement>(null);
  const didFit = useRef<string>('');

  const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

  const emitZoom = useCallback(
    (z: number) => {
      onZoomChange?.(Math.round(z * 100));
    },
    [onZoomChange],
  );

  /** 适应画布 */
  const fit = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const z = clampZoom(Math.min((rect.width - 24) / Math.max(1, layout.width), (rect.height - 24) / Math.max(1, layout.height), 1.2));
    setView({
      x: (rect.width - layout.width * z) / 2,
      y: (rect.height - layout.height * z) / 2,
      z,
    });
    emitZoom(z);
  }, [layout.width, layout.height, emitZoom]);

  const center = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setView((v) => ({ ...v, x: (rect.width - layout.width * v.z) / 2, y: (rect.height - layout.height * v.z) / 2 }));
  }, [layout.width, layout.height]);

  const zoomAt = useCallback(
    (nextZ: number, px?: number, py?: number) => {
      const el = wrapRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = px ?? rect.width / 2;
      const cy = py ?? rect.height / 2;
      const z = clampZoom(nextZ);
      // 副作用（通知父组件缩放值）放在 updater 之外，避免在渲染阶段更新别的组件
      setView((v) => {
        const k = z / v.z;
        return { z, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
      });
      emitZoom(z);
    },
    [emitZoom],
  );

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => zoomAt(view.z * 1.15),
      zoomOut: () => zoomAt(view.z / 1.15),
      fit,
      center,
      getZoom: () => Math.round(view.z * 100),
    }),
    [zoomAt, fit, center, view.z],
  );

  /** 首次渲染 / 换文档 / 换布局时自适应 */
  useEffect(() => {
    const key = `${doc.id}:${doc.layout}`;
    if (didFit.current === key) return;
    didFit.current = key;
    const t = setTimeout(fit, 30);
    return () => clearTimeout(t);
  }, [doc.id, doc.layout, fit]);

  /** 缩放（原生监听，保证能 preventDefault） */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (e.shiftKey) {
        setView((v) => ({ ...v, x: v.x - e.deltaY, y: v.y - e.deltaX }));
        return;
      }
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      zoomAt(view.z * factor, px, py);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [view.z, zoomAt]);

  /** 编辑框聚焦 + 光标置末 */
  useEffect(() => {
    if (!editingId) return;
    const ta = editRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, [editingId]);

  /** 键盘 */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const id = selectedId;
    if (editingId) return; // 编辑态交给 textarea
    if (e.key === 'Escape') {
      onSelect(null);
      return;
    }
    if (!id) return;
    const node = findNodeInDoc(doc.root, id);
    if (!node) return;

    if (e.key === 'Tab') {
      e.preventDefault();
      if (readOnly) return;
      onAddChild(id);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (readOnly) return;
      onAddSibling(id);
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (readOnly) return;
      onDelete(id);
      return;
    }
    if (e.key === 'F2') {
      e.preventDefault();
      if (!readOnly) onStartEdit(id);
      return;
    }
    if (e.key === ' ' && !readOnly) {
      // 空格：折叠/展开
      e.preventDefault();
      onToggleCollapse(id);
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = navigate(doc.root, id, e.key, layout);
      if (next) onSelect(next);
    }
  };

  // ============ 拖拽 / 平移 ============
  const dragRef = useRef<{
    mode: 'pan' | 'node';
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    nodeId?: string;
    moved: boolean;
    targetId?: string | null;
  } | null>(null);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      if (d.mode === 'pan') {
        setView((v) => ({ ...v, x: d.originX + dx, y: d.originY + dy }));
        return;
      }
      setDraggingId(d.nodeId ?? null);
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const host = el?.closest('[data-node-id]') as HTMLElement | null;
      const target = host?.getAttribute('data-node-id') ?? null;
      d.targetId = target && target !== d.nodeId ? target : null;
      setDragOverId(d.targetId);
    };
    const onUp = () => {
      const d = dragRef.current;
      dragRef.current = null;
      setDraggingId(null);
      setDragOverId(null);
      if (!d) return;
      if (d.mode === 'node' && d.moved && d.nodeId && d.targetId) {
        onMoveNode(d.nodeId, d.targetId);
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [onMoveNode]);

  const beginPan = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    wrapRef.current?.focus(); // div 不会因点击自动获焦，键盘快捷键需显式聚焦
    onSelect(null);
    dragRef.current = {
      mode: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      originX: view.x,
      originY: view.y,
      moved: false,
    };
  };

  const beginNodeDrag = (e: React.MouseEvent, id: string) => {
    if (e.button !== 0) return;
    wrapRef.current?.focus();
    onSelect(id);
    dragRef.current = {
      mode: 'node',
      startX: e.clientX,
      startY: e.clientY,
      originX: view.x,
      originY: view.y,
      nodeId: id,
      moved: false,
      targetId: null,
    };
  };

  // 大纲 / 查找定位
  useEffect(() => {
    if (!focusId) return;
    const target = layout.nodes.find((n) => n.id === focusId);
    const el = wrapRef.current;
    if (!target || !el) return;
    const rect = el.getBoundingClientRect();
    setView((v) => ({ ...v, x: rect.width / 2 - (target.x + target.w / 2) * v.z, y: rect.height / 2 - (target.y + target.h / 2) * v.z }));
  }, [focusId, layout.nodes]);

  const bg = theme.bg;

  return (
    <div
      ref={wrapRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onMouseDown={beginPan}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu({ x: e.clientX, y: e.clientY, nodeId: null });
      }}
      className="relative h-full w-full overflow-hidden outline-none"
      style={{ background: bg, cursor: dragRef.current?.mode === 'pan' ? 'grabbing' : 'default' }}
    >
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: layout.width,
          height: layout.height,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`,
          transformOrigin: '0 0',
        }}
      >
        {/* 连线 */}
        <svg
          width={layout.width}
          height={layout.height}
          style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none', overflow: 'visible' }}
        >
          {layout.guides.map((d, i) => (
            <path
              key={`g${i}`}
              d={d}
              fill="none"
              stroke={theme.edge}
              strokeWidth={Math.max(1, doc.edgeWidth - 0.4)}
              strokeLinecap="round"
              opacity={0.7}
            />
          ))}
          {layout.edges.map((e) => (
            <path
              key={e.id}
              d={e.d}
              fill="none"
              stroke={theme.edge}
              strokeWidth={doc.edgeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </svg>

        {/* 节点 */}
        {layout.nodes.map((n) => {
          const s = n.style;
          const isSelected = n.id === selectedId;
          const isEditing = n.id === editingId;
          const isDropTarget = n.id === dragOverId;
          const shape = s.shape;
          const showFill = shape !== 'underline' && shape !== 'plain';
          return (
            <div
              key={n.id}
              data-node-id={n.id}
              className="diagram-node"
              onMouseDown={(e) => {
                e.stopPropagation();
                beginNodeDrag(e, n.id);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (!readOnly) onStartEdit(n.id);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onSelect(n.id);
                onContextMenu({ x: e.clientX, y: e.clientY, nodeId: n.id });
              }}
              title={s.note || undefined}
              style={{
                position: 'absolute',
                left: n.x,
                top: n.y,
                width: n.w,
                height: n.h,
                background: showFill ? s.fill : 'transparent',
                border: showFill && s.borderWidth > 0 ? `${s.borderWidth}px solid ${s.borderColor}` : 'none',
                borderBottom: shape === 'underline' ? `${Math.max(2, s.borderWidth)}px solid ${s.borderColor}` : undefined,
                borderRadius: nodeRadius(shape, n.h),
                color: s.textColor,
                fontSize: s.fontSize,
                fontWeight: s.bold ? 600 : 400,
                fontStyle: s.italic ? 'italic' : 'normal',
                display: 'flex',
                alignItems: 'center',
                paddingLeft: n.metrics.padX + n.metrics.iconW,
                paddingRight: n.metrics.padX,
                boxSizing: 'border-box',
                cursor: readOnly ? 'default' : 'grab',
                opacity: draggingId === n.id ? 0.55 : 1,
                boxShadow: isDropTarget
                  ? '0 0 0 3px rgba(16,185,129,.75)'
                  : isSelected
                    ? '0 0 0 2px var(--ring, #2563eb)'
                    : '0 1px 2px rgba(15,23,42,.06)',
                clipPath:
                  shape === 'diamond' ? 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)' : undefined,
                overflow: 'visible',
                userSelect: 'none',
              }}
            >
              {s.icon && (
                <span style={{ marginLeft: -n.metrics.iconW, width: n.metrics.iconW, flex: '0 0 auto' }}>{s.icon}</span>
              )}
              {isEditing ? (
                <textarea
                  ref={editRef}
                  value={editText}
                  onMouseDown={(e) => e.stopPropagation()}
                  onChange={(e) => onEditChange(e.target.value)}
                  onBlur={onCommitEdit}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      onCancelEdit();
                    } else if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      onCommitEdit();
                    } else if (e.key === 'Tab') {
                      e.preventDefault();
                      onCommitEdit();
                      onAddChild(n.id);
                    }
                    e.stopPropagation();
                  }}
                  style={{
                    position: 'absolute',
                    inset: 2,
                    width: n.w - 4,
                    height: n.h - 4,
                    border: '1px solid var(--ring, #2563eb)',
                    borderRadius: 6,
                    padding: '4px 6px',
                    font: 'inherit',
                    color: s.textColor,
                    background: 'rgba(255,255,255,.96)',
                    resize: 'none',
                    outline: 'none',
                    zIndex: 3,
                  }}
                />
              ) : (
                <div style={{ width: '100%', lineHeight: `${n.metrics.lineHeight}px`, overflow: 'hidden' }}>
                  {n.metrics.lines.map((line, i) => (
                    <div key={i} style={{ whiteSpace: 'pre', textOverflow: 'ellipsis', overflow: 'hidden' }}>
                      {line || ' '}
                    </div>
                  ))}
                </div>
              )}

              {s.tag && (
                <span
                  style={{
                    position: 'absolute',
                    top: 5,
                    right: 6,
                    fontSize: Math.max(10, Math.round(s.fontSize * 0.72)),
                    lineHeight: 1,
                    padding: '3px 6px',
                    borderRadius: 999,
                    background: theme.bg,
                    border: `0.8px solid ${s.borderColor}`,
                    color: s.textColor,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {s.tag}
                </span>
              )}

              {n.hiddenCount > 0 && (
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapse(n.id);
                  }}
                  title={`展开 ${n.hiddenCount} 个子主题`}
                  style={{
                    position: 'absolute',
                    left: '50%',
                    bottom: -11,
                    transform: 'translateX(-50%)',
                    minWidth: 22,
                    height: 20,
                    padding: '0 6px',
                    borderRadius: 999,
                    border: `1px solid ${s.borderColor}`,
                    background: '#fff',
                    color: '#334155',
                    fontSize: 10,
                    lineHeight: '18px',
                    cursor: 'pointer',
                    boxShadow: '0 1px 3px rgba(15,23,42,.18)',
                    zIndex: 2,
                  }}
                >
                  +{n.hiddenCount}
                </button>
              )}

              {n.node.children.length > 0 && !n.hiddenCount && !readOnly && (
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapse(n.id);
                  }}
                  title="折叠子主题"
                  style={{
                    position: 'absolute',
                    left: '50%',
                    bottom: -7,
                    transform: 'translateX(-50%)',
                    width: 12,
                    height: 12,
                    borderRadius: 999,
                    border: `1px solid ${s.borderColor}`,
                    background: '#fff',
                    color: '#94a3b8',
                    fontSize: 9,
                    lineHeight: '10px',
                    padding: 0,
                    cursor: 'pointer',
                  }}
                  className="diagram-collapse-dot"
                >
                  −
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* 缩放工具 */}
      <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-md border border-border bg-card/95 px-1 py-1 shadow-sm">
        <button className="px-2 py-0.5 text-xs hover:bg-muted rounded" onClick={() => zoomAt(view.z / 1.15)} title="缩小">
          −
        </button>
        <button
          className="px-1.5 py-0.5 text-2xs tabular-nums hover:bg-muted rounded min-w-11"
          onClick={() => zoomAt(1)}
          title="恢复 100%"
        >
          {Math.round(view.z * 100)}%
        </button>
        <button className="px-2 py-0.5 text-xs hover:bg-muted rounded" onClick={() => zoomAt(view.z * 1.15)} title="放大">
          +
        </button>
        <span className="w-px h-4 bg-border mx-0.5" />
        <button className="px-2 py-0.5 text-xs hover:bg-muted rounded" onClick={fit} title="适应画布">
          适应
        </button>
      </div>
    </div>
  );
});

export default DiagramCanvas;

// ============================================================
// 辅助
// ============================================================

function findNodeInDoc(root: DiagramNode, id: string): DiagramNode | null {
  if (root.id === id) return root;
  for (const c of root.children) {
    const hit = findNodeInDoc(c, id);
    if (hit) return hit;
  }
  return null;
}

/**
 * 方向键导航：
 * - 上下：同级前后（纵向布局）/ 兄弟顺序
 * - 左右：纵向布局 → 父/子；横向布局 → 父/子（方向反转）
 */
function navigate(root: DiagramNode, id: string, key: string, layout: LayoutResult): string | null {
  const nodes = layout.nodes;
  const cur = nodes.find((n) => n.id === id);
  if (!cur) return null;
  const siblings = nodes.filter((n) => n.parentId === cur.parentId).sort((a, b) =>
    Math.abs(a.x - b.x) > 1 ? a.x - b.x : a.y - b.y,
  );
  const idx = siblings.findIndex((n) => n.id === id);

  if (key === 'ArrowDown') {
    const next = siblings[idx + 1] ?? nodes.find((n) => n.parentId === id);
    return next?.id ?? null;
  }
  if (key === 'ArrowUp') {
    const prevNode = siblings[idx - 1];
    return prevNode ? prevNode.id : cur.parentId;
  }
  if (key === 'ArrowRight') {
    const child = nodes.find((n) => n.parentId === id);
    if (child) return child.id;
    if (cur.parentId) {
      const sibs = nodes.filter((n) => n.parentId === cur.parentId);
      const i = sibs.findIndex((n) => n.id === id);
      return sibs[i + 1]?.id ?? null;
    }
    return null;
  }
  if (key === 'ArrowLeft') {
    if (cur.parentId) return cur.parentId;
    const sibs = nodes.filter((n) => n.parentId === null);
    const i = sibs.findIndex((n) => n.id === id);
    return sibs[i - 1]?.id ?? null;
  }
  void root;
  return null;
}
