/**
 * 项目实验室 · 图形制作 —— 右侧面板
 *
 * 四个页签，对齐参考页右侧属性区：
 *   布局（8 种） / 样式（形状·配色·字号·边框） / 主题（5 套风格 + 连线） / 大纲（层级树 + 统计）
 */

import React, { useState } from 'react';
import { ChevronRight, LayoutTemplate, ListTree, Palette, Paintbrush, RotateCcw } from 'lucide-react';
import {
  DIAGRAM_EDGE_LINES,
  DIAGRAM_LAYOUTS,
  DIAGRAM_SHAPES,
  DIAGRAM_THEMES,
  docStats,
  type DiagramDoc,
  type DiagramEdgeLine,
  type DiagramLayoutKey,
  type DiagramNode,
  type DiagramNodeStyle,
  type DiagramNodeShape,
} from '@/services/projectLab/diagram/model';

type Tab = 'layout' | 'style' | 'theme' | 'outline';

const FILLS = ['#15803d', '#22c55e', '#0ea5e9', '#1d4ed8', '#6366f1', '#a855f7', '#f97316', '#ef4444', '#64748b', '#0f172a'];
const TEXTS = ['#ffffff', '#0f172a', '#14532d', '#1e3a8a', '#7c2d12', '#334155', '#be123c', '#0369a1'];

export interface DiagramPanelProps {
  doc: DiagramDoc;
  selected: DiagramNode | null;
  readOnly: boolean;
  onLayoutChange(layout: DiagramLayoutKey): void;
  onThemeChange(key: string): void;
  onEdgeLineChange(line: DiagramEdgeLine): void;
  onEdgeWidthChange(w: number): void;
  onPatchStyle(patch: Partial<DiagramNodeStyle>): void;
  onClearStyle(): void;
  onSelectNode(id: string): void;
  onToggleCollapse(id: string): void;
}

export default function DiagramPanel(props: DiagramPanelProps) {
  const { doc, selected, readOnly } = props;
  const [tab, setTab] = useState<Tab>('layout');

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 grid grid-cols-4 border-b border-border">
        {[
          { key: 'layout' as Tab, label: '布局', icon: <LayoutTemplate className="size-3.5" /> },
          { key: 'style' as Tab, label: '样式', icon: <Paintbrush className="size-3.5" /> },
          { key: 'theme' as Tab, label: '主题', icon: <Palette className="size-3.5" /> },
          { key: 'outline' as Tab, label: '大纲', icon: <ListTree className="size-3.5" /> },
        ].map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={[
              'flex items-center justify-center gap-1 py-2 text-2xs',
              tab === t.key
                ? 'bg-primary/10 text-foreground font-medium border-b-2 border-primary'
                : 'text-muted-foreground hover:bg-muted',
            ].join(' ')}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        {tab === 'layout' && (
          <div className="space-y-2">
            <div className="text-2xs text-muted-foreground">选择布局后立即重排，内容与样式不变。</div>
            <div className="grid grid-cols-2 gap-1.5">
              {DIAGRAM_LAYOUTS.map((l) => (
                <button
                  key={l.key}
                  disabled={readOnly}
                  onClick={() => props.onLayoutChange(l.key)}
                  title={l.hint}
                  className={[
                    'rounded-md border px-2 py-2 text-left transition-colors',
                    doc.layout === l.key ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted',
                    readOnly ? 'opacity-60' : '',
                  ].join(' ')}
                >
                  <div className="text-xs font-medium">{l.name}</div>
                  <div className="mt-0.5 text-2xs leading-snug text-muted-foreground">{l.hint}</div>
                </button>
              ))}
            </div>
            <div className="pt-2 text-2xs text-muted-foreground">
              组织架构图适合「部门 → 班组 → 岗位」；思维导图适合发散梳理；鱼骨图适合原因分析。
            </div>
          </div>
        )}

        {tab === 'style' && (
          <div className="space-y-3">
            {!selected && (
              <div className="rounded-md border border-dashed border-border p-3 text-2xs text-muted-foreground">
                先在画布选中一个主题，再调整样式。
              </div>
            )}
            <Section title="形状">
              <div className="grid grid-cols-4 gap-1">
                {DIAGRAM_SHAPES.map((s) => (
                  <button
                    key={s.key}
                    disabled={readOnly || !selected}
                    onClick={() => props.onPatchStyle({ shape: s.key as DiagramNodeShape })}
                    className={[
                      'h-8 rounded border text-2xs transition-colors',
                      selected?.style?.shape === s.key ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted',
                      readOnly || !selected ? 'opacity-50' : '',
                    ].join(' ')}
                    title={s.name}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </Section>

            <Section title="填充色">
              <Swatches
                colors={FILLS}
                value={selected?.style?.fill}
                disabled={readOnly || !selected}
                onPick={(c) => props.onPatchStyle({ fill: c })}
                onClear={() => props.onPatchStyle({ fill: undefined })}
              />
            </Section>

            <Section title="文字色">
              <Swatches
                colors={TEXTS}
                value={selected?.style?.textColor}
                disabled={readOnly || !selected}
                onPick={(c) => props.onPatchStyle({ textColor: c })}
                onClear={() => props.onPatchStyle({ textColor: undefined })}
              />
            </Section>

            <Section title="字号">
              <div className="flex items-center gap-1">
                {[12, 13, 14, 16, 18, 20, 24].map((fs) => (
                  <button
                    key={fs}
                    disabled={readOnly || !selected}
                    onClick={() => props.onPatchStyle({ fontSize: fs })}
                    className={[
                      'flex-1 h-7 rounded border text-2xs',
                      selected?.style?.fontSize === fs ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted',
                      readOnly || !selected ? 'opacity-50' : '',
                    ].join(' ')}
                  >
                    {fs}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 flex items-center gap-1">
                <button
                  disabled={readOnly || !selected}
                  onClick={() => props.onPatchStyle({ bold: !selected?.style?.bold })}
                  className={[
                    'flex-1 h-7 rounded border text-xs font-bold',
                    selected?.style?.bold ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted',
                  ].join(' ')}
                >
                  B
                </button>
                <button
                  disabled={readOnly || !selected}
                  onClick={() => props.onPatchStyle({ italic: !selected?.style?.italic })}
                  className={[
                    'flex-1 h-7 rounded border text-xs italic',
                    selected?.style?.italic ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted',
                  ].join(' ')}
                >
                  I
                </button>
                <button
                  disabled={readOnly || !selected}
                  onClick={() => props.onPatchStyle({ borderWidth: 0 })}
                  className="flex-1 h-7 rounded border border-border text-2xs hover:bg-muted"
                  title="去掉边框"
                >
                  无边框
                </button>
                <button
                  disabled={readOnly || !selected}
                  onClick={() => props.onPatchStyle({ borderWidth: 2 })}
                  className="flex-1 h-7 rounded border border-border text-2xs hover:bg-muted"
                  title="加粗边框"
                >
                  粗边框
                </button>
              </div>
            </Section>

            <button
              disabled={readOnly || !selected}
              onClick={props.onClearStyle}
              className="w-full flex items-center justify-center gap-1 rounded border border-border py-1.5 text-2xs hover:bg-muted disabled:opacity-50"
            >
              <RotateCcw className="size-3" /> 恢复主题默认样式
            </button>
          </div>
        )}

        {tab === 'theme' && (
          <div className="space-y-3">
            <Section title="风格">
              <div className="space-y-1.5">
                {DIAGRAM_THEMES.map((t) => (
                  <button
                    key={t.key}
                    disabled={readOnly}
                    onClick={() => props.onThemeChange(t.key)}
                    className={[
                      'w-full flex items-center gap-2 rounded-md border p-1.5 text-left transition-colors',
                      doc.theme === t.key ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted',
                    ].join(' ')}
                  >
                    <span className="flex overflow-hidden rounded border border-border/60 shrink-0">
                      {t.levels.map((lv, i) => (
                        <span key={i} className="block h-6 w-4" style={{ background: lv.fill }} />
                      ))}
                    </span>
                    <span className="text-xs font-medium">{t.name}</span>
                    <span className="ml-auto text-2xs text-muted-foreground">{t.bg}</span>
                  </button>
                ))}
              </div>
            </Section>

            <Section title="连线">
              <div className="flex gap-1">
                {DIAGRAM_EDGE_LINES.map((l) => (
                  <button
                    key={l.key}
                    disabled={readOnly}
                    onClick={() => props.onEdgeLineChange(l.key)}
                    className={[
                      'flex-1 h-7 rounded border text-2xs',
                      doc.edgeLine === l.key ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted',
                    ].join(' ')}
                  >
                    {l.name}
                  </button>
                ))}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="text-2xs text-muted-foreground shrink-0">线宽</span>
                <input
                  type="range"
                  min={1}
                  max={6}
                  step={0.5}
                  value={doc.edgeWidth}
                  disabled={readOnly}
                  onChange={(e) => props.onEdgeWidthChange(Number(e.target.value))}
                  className="flex-1 accent-primary"
                />
                <span className="text-2xs tabular-nums w-6 text-right">{doc.edgeWidth}</span>
              </div>
            </Section>

            <div className="text-2xs leading-relaxed text-muted-foreground">
              主题同时决定画布背景与四层配色。单个主题的填充/文字色可在「样式」页覆盖。
            </div>
          </div>
        )}

        {tab === 'outline' && (
          <OutlineTree
            root={doc.root}
            selectedId={selected?.id ?? null}
            onSelect={props.onSelectNode}
            onToggleCollapse={props.onToggleCollapse}
            readOnly={readOnly}
          />
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-2xs font-medium text-foreground/80">{title}</div>
      {children}
    </div>
  );
}

function Swatches({
  colors,
  value,
  disabled,
  onPick,
  onClear,
}: {
  colors: string[];
  value?: string;
  disabled?: boolean;
  onPick(c: string): void;
  onClear(): void;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {colors.map((c) => (
        <button
          key={c}
          disabled={disabled}
          onClick={() => onPick(c)}
          title={c}
          className={[
            'size-6 rounded border hover:ring-2 hover:ring-primary/60',
            value === c ? 'border-primary ring-2 ring-primary/40' : 'border-border',
            disabled ? 'opacity-50' : '',
          ].join(' ')}
          style={{ background: c }}
        />
      ))}
      <button
        disabled={disabled}
        onClick={onClear}
        className="h-6 px-2 rounded border border-border text-2xs text-muted-foreground hover:bg-muted"
        title="恢复主题色"
      >
        自动
      </button>
    </div>
  );
}

function OutlineTree({
  root,
  selectedId,
  onSelect,
  onToggleCollapse,
  readOnly,
}: {
  root: DiagramNode;
  selectedId: string | null;
  onSelect(id: string): void;
  onToggleCollapse(id: string): void;
  readOnly: boolean;
}) {
  const stats = docStats({ root });
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const rows: { node: DiagramNode; depth: number }[] = [];
  const walk = (n: DiagramNode, depth: number) => {
    rows.push({ node: n, depth });
    if (collapsed.has(n.id)) return;
    for (const c of n.children) walk(c, depth + 1);
  };
  walk(root, 0);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-2xs text-muted-foreground">
        <span>主题数 {stats.nodes}</span>
        <span>字数 {stats.chars}</span>
        <span>层级 {stats.depth}</span>
      </div>
      <div className="space-y-0.5">
        {rows.map(({ node, depth }) => {
          const hasKids = node.children.length > 0;
          const isCollapsed = collapsed.has(node.id);
          return (
            <div
              key={node.id}
              className={[
                'group flex items-center gap-1 rounded px-1 py-0.5 text-xs cursor-pointer',
                node.id === selectedId ? 'bg-primary/10 text-foreground' : 'hover:bg-muted',
              ].join(' ')}
              style={{ paddingLeft: 4 + depth * 12 }}
              onClick={() => onSelect(node.id)}
              title={node.text}
            >
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setCollapsed((prev) => {
                    const next = new Set(prev);
                    if (next.has(node.id)) next.delete(node.id);
                    else next.add(node.id);
                    return next;
                  });
                }}
                className={['size-3.5 shrink-0 text-muted-foreground', hasKids ? '' : 'opacity-0 pointer-events-none'].join(' ')}
                title={isCollapsed ? '展开' : '折叠'}
              >
                <ChevronRight className={`size-3.5 transition-transform ${isCollapsed ? '' : 'rotate-90'}`} />
              </button>
              <span className="truncate flex-1">{node.text || '（空）'}</span>
              {node.collapsed && <span className="text-2xs text-muted-foreground">已折叠</span>}
              {!readOnly && hasKids && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapse(node.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 text-2xs text-muted-foreground hover:text-foreground"
                  title="在画布中折叠/展开"
                >
                  ◐
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="pt-1 text-2xs leading-relaxed text-muted-foreground">
        点击定位主题；画布中按 Tab 加子主题、Enter 加同级、Delete 删除。
      </div>
    </div>
  );
}
