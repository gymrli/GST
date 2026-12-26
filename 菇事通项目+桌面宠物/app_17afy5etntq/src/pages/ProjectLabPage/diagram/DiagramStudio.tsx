/**
 * 项目实验室 · 图形制作 —— 主界面
 *
 * 结构：左侧图形文件列表 + 中间画布 + 右侧属性面板，顶部工具栏。
 * 复刻参考页（图形天下 AmindGo）的核心编辑闭环：
 *   新建（模板）→ 编辑节点 / 拖拽改层级 / 折叠 → 切布局 / 换风格 / 调样式 → 导出。
 *
 * 存储：`project_lab_diagrams_v1`（用户作用域，随备份同步，按 id 合并）。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  FilePlus2,
  Layers,
  Loader2,
  Lock,
  Minus,
  Plus,
  Search,
  X,
} from 'lucide-react';
import DiagramCanvas, { type DiagramCanvasHandle } from './DiagramCanvas';
import { confirmAction } from '@/components/ConfirmDialog';
import DiagramRibbon from './DiagramRibbon';
import DiagramPanel from './DiagramPanel';
import {
  addChild,
  addSibling,
  collapseToLevel,
  createDoc,
  DIAGRAM_TEMPLATES,
  docStats,
  expandAll,
  findNode,
  getTheme,
  moveNode,
  normalizeDoc,
  nowIso,
  patchNodeStyle,
  removeNode,
  reorderSibling,
  setNodeText,
  toggleCollapse,
  type DiagramDoc,
  type DiagramNode,
  type DiagramNodeStyle,
  type DiagramTemplateKey,
} from '@/services/projectLab/diagram/model';
import { layoutDiagram } from '@/services/projectLab/diagram/layout';
import {
  createDiagram,
  deleteDiagram,
  duplicateDiagram,
  flushDiagrams,
  loadDiagrams,
  upsertDiagram,
} from '@/services/projectLab/diagram/store';
import { downloadJson, downloadPng, downloadSvg, printDoc } from '@/services/projectLab/diagram/export';
import ContextMenu, { type MenuItem } from '../ContextMenu';

const ICONS = ['👍', '✅', '⭐', '📌', '🔥', '💡', '📅', '👤', '🏭', '🌱', '💰', '⏰', '⚠️', '❗', '🔴', '🟢', '🔵', '🚀'];
const HISTORY_CAP = 60;

export interface DiagramStudioProps {
  readOnly: boolean;
  /** 顶部左侧附加内容（由项目实验室注入「表格 / 图形制作」模式切换） */
  modeTabs?: React.ReactNode;
}

type DialogKind = 'icon' | 'tag' | 'note' | 'link' | 'rename' | 'find' | 'import';

export default function DiagramStudio({ readOnly, modeTabs }: DiagramStudioProps) {
  const [docs, setDocs] = useState<DiagramDoc[]>(() => loadDiagrams());
  const [doc, setDoc] = useState<DiagramDoc | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [panelOpen, setPanelOpen] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [dialog, setDialog] = useState<{ kind: DialogKind; value: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; nodeId: string | null } | null>(null);
  const [historyTick, setHistoryTick] = useState(0);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const canvasRef = useRef<DiagramCanvasHandle>(null);
  const fsCanvasRef = useRef<DiagramCanvasHandle>(null);
  const undoStack = useRef<DiagramDoc[]>([]);
  const redoStack = useRef<DiagramDoc[]>([]);
  const docRef = useRef<DiagramDoc | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seeded = useRef(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  docRef.current = doc;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2400);
  }, []);

  /** 首次进入：读档；完全没有则建一份组织架构示例 */
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    let list = loadDiagrams();
    if (!list.length) {
      const d = createDiagram('组织架构示例', 'org');
      list = [d];
    }
    setDocs(list);
    setDoc(list[0]);
  }, []);

  /** 卸载前落盘 */
  useEffect(() => () => flushDiagrams(), []);

  const layout = useMemo(() => {
    if (!doc) return { nodes: [], edges: [], guides: [], width: 800, height: 600 };
    return layoutDiagram(doc.root, {
      layout: doc.layout,
      theme: getTheme(doc.theme),
      edgeLine: doc.edgeLine,
      edgeWidth: doc.edgeWidth,
    });
  }, [doc]);

  const selectedNode = useMemo(() => (doc && selectedId ? findNode(doc.root, selectedId) : null), [doc, selectedId]);
  const stats = useMemo(() => (doc ? docStats(doc) : { nodes: 0, chars: 0, depth: 0 }), [doc]);

  // ============ 提交 / 历史 ============
  const persist = useCallback((next: DiagramDoc) => {
    setDoc(next);
    setDocs((prev) => prev.map((d) => (d.id === next.id ? next : d)));
    setSaving(true);
    upsertDiagram(next);
    setTimeout(() => setSaving(false), 320);
  }, []);

  const commitRoot = useCallback(
    (nextRoot: DiagramNode, opts?: { select?: string | null; edit?: string | null }) => {
      const cur = docRef.current;
      if (!cur) return;
      undoStack.current.push(cur);
      if (undoStack.current.length > HISTORY_CAP) undoStack.current.shift();
      redoStack.current = [];
      const next: DiagramDoc = { ...cur, root: nextRoot, updatedAt: nowIso() };
      persist(next);
      if (opts && 'select' in opts) setSelectedId(opts.select ?? null);
      if (opts?.edit) {
        const n = findNode(nextRoot, opts.edit);
        setEditingId(opts.edit);
        setEditText(n?.text ?? '');
      }
      setHistoryTick((t) => t + 1);
    },
    [persist],
  );

  const patchDoc = useCallback(
    (fn: (d: DiagramDoc) => DiagramDoc, withHistory = true) => {
      const cur = docRef.current;
      if (!cur) return;
      if (withHistory) {
        undoStack.current.push(cur);
        if (undoStack.current.length > HISTORY_CAP) undoStack.current.shift();
        redoStack.current = [];
        setHistoryTick((t) => t + 1);
      }
      persist({ ...fn(cur), updatedAt: nowIso() });
    },
    [persist],
  );

  const undo = useCallback(() => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    const cur = docRef.current;
    if (cur) redoStack.current.push(cur);
    persist(prev);
    setEditingId(null);
    setHistoryTick((t) => t + 1);
  }, [persist]);

  const redo = useCallback(() => {
    const next = redoStack.current.pop();
    if (!next) return;
    const cur = docRef.current;
    if (cur) undoStack.current.push(cur);
    persist(next);
    setEditingId(null);
    setHistoryTick((t) => t + 1);
  }, [persist]);

  // ============ 节点操作 ============
  const startEdit = (id: string) => {
    const n = doc ? findNode(doc.root, id) : null;
    if (!n) return;
    setSelectedId(id);
    setEditingId(id);
    setEditText(n.text);
  };

  const commitEdit = () => {
    const cur = docRef.current;
    if (!cur || !editingId) return;
    const node = findNode(cur.root, editingId);
    const text = editText.trim();
    setEditingId(null);
    if (!node) return;
    if (!text || text === node.text) return;
    commitRoot(setNodeText(cur.root, editingId, text), { select: editingId });
  };

  const doAddChild = (id?: string) => {
    const cur = docRef.current;
    const target = id ?? selectedId ?? cur?.root.id;
    if (!cur || !target) return;
    const { root, id: newId } = addChild(cur.root, target);
    commitRoot(root, { select: newId, edit: newId });
  };

  const doAddSibling = (id?: string) => {
    const cur = docRef.current;
    const target = id ?? selectedId;
    if (!cur || !target) return;
    const { root, id: newId } = addSibling(cur.root, target);
    commitRoot(root, { select: newId, edit: newId });
  };

  const doDelete = (id?: string) => {
    const cur = docRef.current;
    const target = id ?? selectedId;
    if (!cur || !target || target === cur.root.id) return;
    const parent = findParentId(cur.root, target);
    commitRoot(removeNode(cur.root, target), { select: parent });
  };

  const doToggleCollapse = (id: string) => {
    const cur = docRef.current;
    if (!cur) return;
    commitRoot(toggleCollapse(cur.root, id), { select: id });
  };

  const doMove = (dragId: string, targetId: string) => {
    const cur = docRef.current;
    if (!cur) return;
    const next = moveNode(cur.root, dragId, targetId);
    if (next === cur.root) return;
    commitRoot(next, { select: dragId });
    showToast('已调整层级');
  };

  const patchStyle = (patch: Partial<DiagramNodeStyle>) => {
    const cur = docRef.current;
    if (!cur || !selectedId) return;
    commitRoot(patchNodeStyle(cur.root, selectedId, patch), { select: selectedId });
  };

  const clearStyle = () => {
    const cur = docRef.current;
    if (!cur || !selectedNode) return;
    commitRoot(patchNodeStyle(cur.root, selectedNode.id, {
      fill: undefined,
      textColor: undefined,
      borderColor: undefined,
      borderWidth: undefined,
      fontSize: undefined,
      bold: undefined,
      italic: undefined,
      shape: undefined,
      icon: undefined,
      tag: undefined,
    }), { select: selectedNode.id });
    showToast('已恢复主题默认样式');
  };

  // ============ 文档操作 ============
  const switchDoc = (id: string) => {
    flushDiagrams();
    const target = loadDiagrams().find((d) => d.id === id);
    if (!target) return;
    setDocs(loadDiagrams());
    setDoc(target);
    setSelectedId(null);
    setEditingId(null);
    undoStack.current = [];
    redoStack.current = [];
    setHistoryTick((t) => t + 1);
  };

  const newDoc = (template: DiagramTemplateKey) => {
    const tpl = DIAGRAM_TEMPLATES.find((t) => t.key === template);
    const d = createDiagram(`${tpl?.name ?? '新建图形'} ${new Date().toLocaleDateString('zh-CN')}`, template);
    // createDiagram 走 300ms debounce 落盘，此处不能立刻 loadDiagrams（会读到旧列表），改为本地追加
    setDocs((prev) => [...prev, d]);
    setDoc(d);
    setSelectedId(d.root.id);
    undoStack.current = [];
    redoStack.current = [];
    setHistoryTick((t) => t + 1);
    showToast(`已新建：${d.name}`);
  };

  const removeDoc = async () => {
    const cur = docRef.current;
    if (!cur) return;
    if (docs.length <= 1) {
      showToast('至少保留一个图形');
      return;
    }
    const ok = await confirmAction({
      title: '删除图形',
      description: `删除「${cur.name}」？`,
      impact: '该操作不可撤销',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    deleteDiagram(cur.id);
    const list = docs.filter((d) => d.id !== cur.id);
    setDocs(list);
    setDoc(list[0] ?? null);
    setSelectedId(null);
    setEditingId(null);
    showToast('已删除');
  };

  const dupDoc = () => {
    const cur = docRef.current;
    if (!cur) return;
    const copy = duplicateDiagram(cur.id);
    if (!copy) return;
    setDocs((prev) => [...prev, copy]);
    setDoc(copy);
    setSelectedId(null);
    showToast('已创建副本');
  };

  // ============ 导出 ============
  const doExportPng = () => {
    if (!doc) return;
    downloadPng(doc).catch((e) => showToast(`导出失败：${e instanceof Error ? e.message : '未知错误'}`));
  };

  const doImport = (text: string) => {
    try {
      const parsed = JSON.parse(text);
      const nd = normalizeDoc(Array.isArray(parsed) ? parsed[0] : parsed);
      if (!nd) throw new Error('不是有效的图形 JSON');
      const fresh = createDoc(nd.name || '导入的图形');
      const imported: DiagramDoc = { ...nd, id: fresh.id, name: nd.name || '导入的图形', updatedAt: nowIso() };
      upsertDiagram(imported);
      // upsert 为 debounce 写入，列表用本地追加，避免读到旧快照
      setDocs((prev) => [...prev, imported]);
      setDoc(imported);
      setSelectedId(null);
      setDialog(null);
      showToast('导入成功');
    } catch (e) {
      showToast(`导入失败：${e instanceof Error ? e.message : 'JSON 解析错误'}`);
    }
  };

  // ============ 快捷键 ============
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((mod && e.key.toLowerCase() === 'y') || (mod && e.shiftKey && e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setDialog({ kind: 'find', value: '' });
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        flushDiagrams();
        showToast('已保存到本机');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, showToast]);

  /** 全屏阅读 Esc 退出 */
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  /** 弹窗确定（图标弹窗独立处理，此处覆盖文本类） */
  const applyDialog = () => {
    if (!dialog) return;
    const v = dialog.value.trim();
    if (dialog.kind === 'rename') {
      if (!v) return;
      patchDoc((d) => ({ ...d, name: v }));
      setDialog(null);
      showToast('已重命名');
      return;
    }
    if (dialog.kind === 'tag') patchStyle({ tag: v || undefined });
    if (dialog.kind === 'note') patchStyle({ note: v || undefined });
    if (dialog.kind === 'link') patchStyle({ link: v || undefined });
    setDialog(null);
  };

  if (!doc) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> 正在载入图形…
      </div>
    );
  }

  const canvasProps = {
    doc,
    layout,
    selectedId,
    editingId,
    editText,
    readOnly,
    focusId,
    onSelect: (id: string | null) => {
      setSelectedId(id);
      if (editingId && editingId !== id) setEditingId(null);
    },
    onStartEdit: startEdit,
    onEditChange: setEditText,
    onCommitEdit: commitEdit,
    onCancelEdit: () => setEditingId(null),
    onAddChild: (id: string) => doAddChild(id),
    onAddSibling: (id: string) => doAddSibling(id),
    onDelete: (id: string) => doDelete(id),
    onMoveNode: doMove,
    onToggleCollapse: doToggleCollapse,
    onContextMenu: (p: { x: number; y: number; nodeId: string | null }) => setMenu(p),
    onZoomChange: setZoom,
  };

  /** 右键目标节点（弹窗预填值要读它，而不是上一帧的 selectedNode） */
  const menuNode = menu?.nodeId ? findNode(doc.root, menu.nodeId) : null;

  const menuItems: MenuItem[] = menu
    ? menu.nodeId
      ? [
          { label: '编辑文字', shortcut: 'F2', disabled: readOnly, onClick: () => startEdit(menu.nodeId as string) },
          { label: '新增子主题', shortcut: 'Tab', disabled: readOnly, onClick: () => doAddChild(menu.nodeId as string) },
          { label: '新增同级主题', shortcut: 'Enter', disabled: readOnly || menu.nodeId === doc.root.id, onClick: () => doAddSibling(menu.nodeId as string) },
          { separator: true },
          { label: '添加图标', disabled: readOnly, onClick: () => { setSelectedId(menu.nodeId); setDialog({ kind: 'icon', value: menuNode?.style?.icon ?? '' }); } },
          { label: '添加标签', disabled: readOnly, onClick: () => { setSelectedId(menu.nodeId); setDialog({ kind: 'tag', value: menuNode?.style?.tag ?? '' }); } },
          { label: '添加备注', disabled: readOnly, onClick: () => { setSelectedId(menu.nodeId); setDialog({ kind: 'note', value: menuNode?.style?.note ?? '' }); } },
          { separator: true },
          { label: '上移一位', disabled: readOnly, onClick: () => commitRoot(reorderSibling(doc.root, menu.nodeId as string, -1), { select: menu.nodeId }) },
          { label: '下移一位', disabled: readOnly, onClick: () => commitRoot(reorderSibling(doc.root, menu.nodeId as string, 1), { select: menu.nodeId }) },
          { label: '折叠 / 展开', onClick: () => doToggleCollapse(menu.nodeId as string) },
          { separator: true },
          { label: '删除主题', danger: true, shortcut: 'Delete', disabled: readOnly || menu.nodeId === doc.root.id, onClick: () => doDelete(menu.nodeId as string) },
        ]
      : [
          { label: '新增子主题（中心主题）', disabled: readOnly, onClick: () => doAddChild(doc.root.id) },
          { label: '适应画布', onClick: () => canvasRef.current?.fit() },
          { label: '展开全部', onClick: () => commitRoot(expandAll(doc.root)) },
        ]
    : [];

  return (
    <div className="flex h-full bg-background overflow-hidden">
      {/* 左侧：图形文件 */}
      <aside className="w-52 shrink-0 border-r border-border bg-card flex flex-col">
        <div className="shrink-0 flex items-center gap-1.5 px-2 py-2 border-b border-border">
          <Layers className="size-4 text-muted-foreground" />
          <span className="text-xs font-medium">图形文件</span>
          <span className="ml-auto text-2xs text-muted-foreground">{docs.length}</span>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-0.5">
          {docs.map((d) => {
            const active = d.id === doc.id;
            const st = docStats(d);
            return (
              <button
                key={d.id}
                onClick={() => switchDoc(d.id)}
                className={[
                  'w-full text-left rounded px-2 py-1.5 border transition-colors',
                  active ? 'border-primary/40 bg-primary/10' : 'border-transparent hover:bg-muted',
                ].join(' ')}
              >
                <div className="text-xs truncate">{d.name}</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-2xs text-muted-foreground">
                  <span>{st.nodes} 主题</span>
                  <span>·</span>
                  <span>{new Date(d.updatedAt).toLocaleDateString('zh-CN')}</span>
                </div>
              </button>
            );
          })}
        </div>
        <div className="shrink-0 p-1.5 border-t border-border">
          <button
            disabled={readOnly}
            onClick={() => newDoc('blank')}
            className="w-full flex items-center justify-center gap-1 rounded border border-border py-1.5 text-2xs hover:bg-muted disabled:opacity-50"
          >
            <FilePlus2 className="size-3.5" /> 新建图形
          </button>
        </div>
      </aside>

      {/* 中部 */}
      <main className="flex-1 min-w-0 flex flex-col">
        <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-border bg-gradient-to-r from-success to-success">
          {modeTabs}
          <Layers className="size-5 text-white" />
          <h3 className="text-sm font-semibold text-white">图形制作</h3>
          <span className="text-xs text-white/85 bg-white/15 px-2 py-0.5 rounded">
            思维导图 · 组织架构 · {stats.nodes} 主题
          </span>
          {readOnly && (
            <span className="flex items-center gap-1 text-xs text-white/90 bg-white/15 px-2 py-0.5 rounded">
              <Lock className="size-3" /> 只读
            </span>
          )}
          <span className="ml-auto flex items-center gap-1 text-xs text-white/80">
            {saving ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
            {saving ? '保存中…' : '已自动保存'}
            <span className="mx-1 opacity-60">|</span>
            {doc.name}
          </span>
        </div>

        <div className="p-2 pb-0">
          <DiagramRibbon
            doc={doc}
            diagrams={docs}
            canUndo={undoStack.current.length > 0 && historyTick >= 0}
            canRedo={redoStack.current.length > 0 && historyTick >= 0}
            hasSelection={!!selectedId}
            readOnly={readOnly}
            zoom={zoom}
            onNew={newDoc}
            onOpen={switchDoc}
            onRename={() => setDialog({ kind: 'rename', value: doc.name })}
            onDuplicate={dupDoc}
            onDeleteDoc={removeDoc}
            onUndo={undo}
            onRedo={redo}
            onFocusRoot={() => {
              setSelectedId(doc.root.id);
              setFocusId(doc.root.id);
              setTimeout(() => setFocusId(null), 60);
            }}
            onAddChild={() => doAddChild()}
            onAddSibling={() => doAddSibling()}
            onDeleteNode={() => doDelete()}
            onEditIcon={() => setDialog({ kind: 'icon', value: selectedNode?.style?.icon ?? '' })}
            onEditTag={() => setDialog({ kind: 'tag', value: selectedNode?.style?.tag ?? '' })}
            onEditNote={() => setDialog({ kind: 'note', value: selectedNode?.style?.note ?? '' })}
            onEditLink={() => setDialog({ kind: 'link', value: selectedNode?.style?.link ?? '' })}
            onLayoutChange={(l) => patchDoc((d) => ({ ...d, layout: l }))}
            onEdgeLineChange={(l) => patchDoc((d) => ({ ...d, edgeLine: l }))}
            onFit={() => canvasRef.current?.fit()}
            onExpandAll={() => commitRoot(expandAll(doc.root))}
            onCollapseLevel={(lv) => commitRoot(collapseToLevel(doc.root, lv))}
            onFullscreen={() => setFullscreen(true)}
            onFind={() => setDialog({ kind: 'find', value: '' })}
            onExportPng={doExportPng}
            onExportSvg={() => downloadSvg(doc)}
            onExportJson={() => downloadJson(doc)}
            onPrint={() => printDoc(doc)}
            onImport={() => importInputRef.current?.click()}
          />
        </div>

        <div className="flex-1 min-h-0 p-2 relative">
          <div className="h-full rounded-md border border-border overflow-hidden">
            <DiagramCanvas ref={canvasRef} {...canvasProps} />
          </div>
          {toast && (
            <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-md bg-popover border border-border shadow-lg text-xs text-foreground">
              {toast}
            </div>
          )}
        </div>
      </main>

      {/* 右侧属性 */}
      <aside className={['shrink-0 border-l border-border bg-card flex flex-col transition-all', panelOpen ? 'w-72' : 'w-9'].join(' ')}>
        <button
          onClick={() => setPanelOpen((v) => !v)}
          className="shrink-0 flex items-center justify-center gap-1 py-1.5 text-2xs text-muted-foreground border-b border-border hover:bg-muted"
          title={panelOpen ? '收起面板' : '展开面板'}
        >
          {panelOpen ? <Minus className="size-3" /> : <Plus className="size-3" />}
          {panelOpen && '属性'}
        </button>
        {panelOpen && (
          <div className="flex-1 min-h-0">
            <DiagramPanel
              doc={doc}
              selected={selectedNode}
              readOnly={readOnly}
              onLayoutChange={(l) => patchDoc((d) => ({ ...d, layout: l }))}
              onThemeChange={(key) => patchDoc((d) => ({ ...d, theme: key }))}
              onEdgeLineChange={(l) => patchDoc((d) => ({ ...d, edgeLine: l }))}
              onEdgeWidthChange={(w) => patchDoc((d) => ({ ...d, edgeWidth: w }))}
              onPatchStyle={patchStyle}
              onClearStyle={clearStyle}
              onSelectNode={(id) => {
                setSelectedId(id);
                setFocusId(id);
                setTimeout(() => setFocusId(null), 60);
              }}
              onToggleCollapse={doToggleCollapse}
            />
          </div>
        )}
      </aside>

      {/* 右键菜单 */}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}

      {/* 全屏阅读 */}
      {fullscreen && (
        <div className="fixed inset-0 z-[70] bg-background flex flex-col">
          <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-border bg-gradient-to-r from-success to-success">
            <span className="text-sm font-semibold text-white">{doc.name}</span>
            <span className="text-2xs text-white/80">全屏阅读 · 方向键浏览</span>
            <button
              onClick={() => setFullscreen(false)}
              className="ml-auto flex items-center gap-1 rounded bg-white/15 px-2 py-1 text-xs text-white hover:bg-white/25"
            >
              <X className="size-3.5" /> 退出（Esc）
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <DiagramCanvas ref={fsCanvasRef} {...canvasProps} readOnly editingId={null} focusId={null} />
          </div>
        </div>
      )}

      {/* 弹窗 */}
      {dialog && (
        <Modal
          title={
            {
              icon: '添加图标',
              tag: '添加标签',
              note: '添加备注',
              link: '添加超链接',
              rename: '重命名图形',
              find: '查找主题',
              import: '导入 JSON',
            }[dialog.kind]
          }
          onClose={() => setDialog(null)}
        >
          {dialog.kind === 'icon' && (
            <div className="space-y-3">
              <div className="grid grid-cols-9 gap-1">
                {ICONS.map((ic) => (
                  <button
                    key={ic}
                    onClick={() => {
                      patchStyle({ icon: ic });
                      setDialog(null);
                    }}
                    className="size-7 rounded border border-border text-base leading-none hover:bg-muted"
                  >
                    {ic}
                  </button>
                ))}
              </div>
              <button
                onClick={() => {
                  patchStyle({ icon: undefined });
                  setDialog(null);
                }}
                className="w-full rounded border border-border py-1.5 text-xs hover:bg-muted"
              >
                移除图标
              </button>
            </div>
          )}

          {(dialog.kind === 'tag' || dialog.kind === 'note' || dialog.kind === 'link' || dialog.kind === 'rename') && (
            <div className="space-y-2">
              {dialog.kind === 'note' ? (
                <textarea
                  autoFocus
                  value={dialog.value}
                  onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
                  rows={4}
                  placeholder="备注内容（悬停主题时显示）"
                  className="w-full rounded border border-border bg-background p-2 text-xs resize-none"
                />
              ) : (
                <input
                  autoFocus
                  value={dialog.value}
                  onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
                  placeholder={
                    dialog.kind === 'tag' ? '标签（如：进行中 / 负责人）' : dialog.kind === 'link' ? 'https://…' : '图形名称'
                  }
                  className="w-full rounded border border-border bg-background px-2 py-1.5 text-xs"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') applyDialog();
                  }}
                />
              )}
              <div className="flex justify-end gap-2">
                <button onClick={() => setDialog(null)} className="rounded border border-border px-3 py-1 text-xs hover:bg-muted">
                  取消
                </button>
                <button onClick={applyDialog} className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground hover:opacity-90">
                  确定
                </button>
              </div>
            </div>
          )}

          {dialog.kind === 'find' && (
            <div className="space-y-2">
              <div className="flex items-center gap-1 rounded border border-border px-2">
                <Search className="size-3.5 text-muted-foreground" />
                <input
                  autoFocus
                  value={dialog.value}
                  onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
                  placeholder="输入主题文字"
                  className="flex-1 bg-transparent py-1.5 text-xs outline-none"
                />
              </div>
              <div className="max-h-64 overflow-y-auto">
                {findMatches(doc.root, dialog.value).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => {
                      setSelectedId(m.id);
                      setFocusId(m.id);
                      setDialog(null);
                      setTimeout(() => setFocusId(null), 80);
                    }}
                    className="w-full text-left rounded px-2 py-1.5 text-xs hover:bg-muted"
                  >
                    <span className="truncate block">{m.text}</span>
                    <span className="text-2xs text-muted-foreground">{m.path}</span>
                  </button>
                ))}
                {dialog.value.trim() && !findMatches(doc.root, dialog.value).length && (
                  <div className="py-3 text-center text-2xs text-muted-foreground">无匹配主题</div>
                )}
              </div>
            </div>
          )}

          {dialog.kind === 'import' && (
            <div className="space-y-2">
              <textarea
                autoFocus
                rows={6}
                placeholder="粘贴导出的 JSON"
                value={dialog.value}
                onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
                className="w-full rounded border border-border bg-background p-2 text-2xs font-mono resize-none"
              />
              <div className="flex justify-end gap-2">
                <button onClick={() => setDialog(null)} className="rounded border border-border px-3 py-1 text-xs hover:bg-muted">
                  取消
                </button>
                <button
                  onClick={() => doImport(dialog.value)}
                  className="rounded bg-primary px-3 py-1 text-xs text-primary-foreground hover:opacity-90"
                >
                  导入
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}

      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => doImport(String(reader.result ?? ''));
          reader.readAsText(file);
          e.target.value = '';
        }}
      />
    </div>
  );
}

// ============================================================
// 子组件
// ============================================================

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose(): void }) {
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40" onMouseDown={onClose}>
      <div className="w-96 rounded-lg border border-border bg-card shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <div className="text-sm font-medium">{title}</div>
          <button onClick={onClose} className="rounded p-0.5 hover:bg-muted" title="关闭">
            <X className="size-4" />
          </button>
        </div>
        <div className="p-3">{children}</div>
      </div>
    </div>
  );
}

// ============================================================
// 工具
// ============================================================

function findParentId(root: DiagramNode, id: string): string | null {
  for (const c of root.children) {
    if (c.id === id) return root.id;
    const hit = findParentId(c, id);
    if (hit) return hit;
  }
  return null;
}

function findMatches(root: DiagramNode, keyword: string, limit = 40): { id: string; text: string; path: string }[] {
  const q = keyword.trim().toLowerCase();
  if (!q) return [];
  const out: { id: string; text: string; path: string }[] = [];
  const visit = (n: DiagramNode, trail: string[]) => {
    if (out.length >= limit) return;
    if ((n.text || '').toLowerCase().includes(q)) {
      out.push({ id: n.id, text: n.text, path: trail.join(' / ') || '中心主题' });
    }
    for (const c of n.children) visit(c, [...trail, n.text]);
  };
  visit(root, []);
  return out;
}
