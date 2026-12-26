/**
 * 项目实验室 · 图形制作 —— 工具栏（对齐参考页顶部工具条）
 *
 * 分组：文件 / 历史 / 主题（节点） / 插入 / 布局 / 显示 / 导出
 * 与表格 Ribbon 同一套视觉规范（图标 + 小字标签 + 分组竖线）。
 *
 * 宽度约束：主区在 1280 宽窗口下只有约 758px（已扣左右侧栏），7 组固定宽度放不下。
 * 因此两层自适应：
 *   ① 低频操作一律收进下拉（重命名/副本/删除 → 更多；导出/PNG/SVG/JSON/打印/查找 → 导出）；
 *   ② 用 ResizeObserver 监听可用宽度，< 940px 自动进入「紧凑模式」：按钮收窄到 min-w-7、
 *      只留图标（文字进 title），2 字分组名保留；变宽后自动恢复图标 + 文字标签。
 *      非紧凑整条实测约 932px，故阈值取 940；极窄屏（如主区 502px）仍可横向滚动兜底。
 */

import React, { useContext, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Copy,
  CornerDownRight,
  Crosshair,
  Download,
  FilePlus2,
  FolderOpen,
  LayoutTemplate,
  Link2,
  ListTree,
  Maximize2,
  Minus,
  MoreHorizontal,
  Pencil,
  Redo2,
  Smile,
  Spline,
  StickyNote,
  Tag,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import {
  DIAGRAM_EDGE_LINES,
  DIAGRAM_LAYOUTS,
  DIAGRAM_TEMPLATES,
  type DiagramDoc,
  type DiagramEdgeLine,
  type DiagramLayoutKey,
  type DiagramTemplateKey,
} from '@/services/projectLab/diagram/model';

export interface DiagramRibbonProps {
  doc: DiagramDoc;
  diagrams: DiagramDoc[];
  canUndo: boolean;
  canRedo: boolean;
  hasSelection: boolean;
  readOnly: boolean;
  zoom: number;
  onNew(template: DiagramTemplateKey): void;
  onOpen(id: string): void;
  onRename(): void;
  onDuplicate(): void;
  onDeleteDoc(): void;
  onUndo(): void;
  onRedo(): void;
  onFocusRoot(): void;
  onAddChild(): void;
  onAddSibling(): void;
  onDeleteNode(): void;
  onEditIcon(): void;
  onEditTag(): void;
  onEditNote(): void;
  onEditLink(): void;
  onLayoutChange(layout: DiagramLayoutKey): void;
  onEdgeLineChange(line: DiagramEdgeLine): void;
  onFit(): void;
  onExpandAll(): void;
  onCollapseLevel(level: number): void;
  onFullscreen(): void;
  onFind(): void;
  onExportPng(): void;
  onExportSvg(): void;
  onExportJson(): void;
  onPrint(): void;
  onImport(): void;
}

/** 窄窗口自动收紧：只留图标（完整语义走 title 提示），避免工具栏被裁切 */
const CompactCtx = React.createContext(false);

function Btn({
  icon,
  label,
  title,
  active,
  disabled,
  onClick,
}: {
  icon?: React.ReactNode;
  label?: string;
  title: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const compact = useContext(CompactCtx);
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={[
        'flex flex-col items-center justify-center gap-0.5 shrink-0 whitespace-nowrap rounded text-2xs leading-tight border transition-colors',
        compact ? 'min-w-7 px-0.5 py-1.5' : 'min-w-10 px-1 py-1',
        active ? 'bg-primary/15 border-primary/40' : 'border-transparent',
        disabled ? 'opacity-40 cursor-not-allowed' : 'hover:bg-muted',
      ].join(' ')}
    >
      {icon}
      {label && !compact && <span className="text-muted-foreground whitespace-nowrap">{label}</span>}
    </button>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  const compact = useContext(CompactCtx);
  return (
    <div
      className={[
        'flex flex-col items-center border-r border-border last:border-r-0',
        compact ? 'px-0.5 py-0.5' : 'px-1 py-0.5',
      ].join(' ')}
    >
      <div className="flex items-center gap-0.5">{children}</div>
      {/* 分组名仅 2 字宽，不超出按钮组宽度，因此紧凑模式也保留（便于辨认） */}
      <div className={compact ? 'text-2xs text-muted-foreground mt-0.5' : 'text-2xs text-muted-foreground mt-0.5'}>
        {label}
      </div>
    </div>
  );
}

function Dropdown({
  icon,
  label,
  title,
  disabled,
  width = 'w-52',
  children,
}: {
  icon: React.ReactNode;
  label?: string;
  title: string;
  disabled?: boolean;
  width?: string;
  children: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative shrink-0">
      <Btn icon={icon} label={label} title={title} disabled={disabled} active={open} onClick={() => setOpen((o) => !o)} />
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className={`absolute left-0 top-full z-50 mt-1 ${width} rounded-md border border-border bg-popover p-1 shadow-lg`}>
            {children(() => setOpen(false))}
          </div>
        </>
      )}
    </div>
  );
}

function MenuItem({
  children,
  onClick,
  active,
  disabled,
  danger,
}: {
  children: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={[
        'w-full text-left text-xs px-2 py-1.5 rounded flex items-center justify-between gap-2',
        active ? 'bg-primary/15 text-foreground' : 'hover:bg-muted',
        danger ? 'text-destructive' : '',
        disabled ? 'opacity-40 cursor-not-allowed' : '',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

export default function DiagramRibbon(props: DiagramRibbonProps) {
  const {
    doc,
    diagrams,
    canUndo,
    canRedo,
    hasSelection,
    readOnly,
    onNew,
    onOpen,
    onRename,
    onDuplicate,
    onDeleteDoc,
    onUndo,
    onRedo,
    onFocusRoot,
    onAddChild,
    onAddSibling,
    onDeleteNode,
    onEditIcon,
    onEditTag,
    onEditNote,
    onEditLink,
    onLayoutChange,
    onEdgeLineChange,
    onFit,
    onExpandAll,
    onCollapseLevel,
    onFullscreen,
    onFind,
    onExportPng,
    onExportSvg,
    onExportJson,
    onPrint,
    onImport,
  } = props;

  const layoutName = DIAGRAM_LAYOUTS.find((l) => l.key === doc.layout)?.name ?? '组织架构图';
  const edgeName = DIAGRAM_EDGE_LINES.find((l) => l.key === doc.edgeLine)?.name ?? '曲线';

  // 可用宽度 < 940px 时进入紧凑模式（非紧凑整条需约 932px）
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const apply = (w: number) => setCompact(w > 0 && w < 940);
    apply(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) apply(e.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <CompactCtx.Provider value={compact}>
      <div
        ref={wrapRef}
        data-ribbon-compact={compact ? '1' : '0'}
        className="flex items-stretch gap-0 overflow-x-auto rounded-md border border-border bg-card px-1 py-1"
      >
        <Group label="文件">
          <Dropdown icon={<FilePlus2 className="size-4" />} label="新建" title="新建图形（选择模板）" width="w-64">
            {(close) =>
              DIAGRAM_TEMPLATES.map((t) => (
                <MenuItem
                  key={t.key}
                  onClick={() => {
                    close();
                    onNew(t.key);
                  }}
                >
                  <span className="font-medium">{t.name}</span>
                  <span className="text-2xs text-muted-foreground">{t.desc}</span>
                </MenuItem>
              ))
            }
          </Dropdown>

          <Dropdown icon={<FolderOpen className="size-4" />} label="打开" title="打开已有图形" width="w-60">
            {(close) => (
              <div className="max-h-72 overflow-auto">
                {diagrams.length === 0 && <div className="px-2 py-3 text-xs text-muted-foreground">暂无图形</div>}
                {diagrams.map((d) => (
                  <MenuItem
                    key={d.id}
                    active={d.id === doc.id}
                    onClick={() => {
                      close();
                      onOpen(d.id);
                    }}
                  >
                    <span className="truncate">{d.name}</span>
                    <span className="text-2xs text-muted-foreground shrink-0">
                      {DIAGRAM_LAYOUTS.find((l) => l.key === d.layout)?.name ?? ''}
                    </span>
                  </MenuItem>
                ))}
              </div>
            )}
          </Dropdown>

          <Dropdown icon={<MoreHorizontal className="size-4" />} label="更多" title="重命名 / 副本 / 删除" width="w-40">
            {(close) => (
              <>
                <MenuItem
                  onClick={() => {
                    close();
                    onRename();
                  }}
                >
                  <span className="flex items-center gap-1.5">
                    <Pencil className="size-3.5" /> 重命名
                  </span>
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    onDuplicate();
                  }}
                >
                  <span className="flex items-center gap-1.5">
                    <Copy className="size-3.5" /> 创建副本
                  </span>
                </MenuItem>
                <MenuItem
                  danger
                  disabled={readOnly || diagrams.length <= 1}
                  onClick={() => {
                    close();
                    onDeleteDoc();
                  }}
                >
                  <span className="flex items-center gap-1.5">
                    <Trash2 className="size-3.5" /> 删除图形
                  </span>
                </MenuItem>
              </>
            )}
          </Dropdown>
        </Group>

        <Group label="历史">
          <Btn icon={<Undo2 className="size-4" />} label="撤销" title="撤销（Ctrl+Z）" disabled={!canUndo} onClick={onUndo} />
          <Btn icon={<Redo2 className="size-4" />} label="重做" title="重做（Ctrl+Y）" disabled={!canRedo} onClick={onRedo} />
        </Group>

        <Group label="主题">
          <Btn icon={<Crosshair className="size-4" />} label="中心" title="定位到中心主题" onClick={onFocusRoot} />
          <Btn icon={<PlusIcon />} label="子主题" title="新增子主题（Tab）" disabled={readOnly} onClick={onAddChild} />
          <Btn
            icon={<CornerDownRight className="size-4" />}
            label="同级"
            title="新增同级主题（Enter）"
            disabled={readOnly || !hasSelection}
            onClick={onAddSibling}
          />
          <Btn
            icon={<Minus className="size-4" />}
            label="删除"
            title="删除选中主题及其子主题（Delete）"
            disabled={readOnly || !hasSelection}
            onClick={onDeleteNode}
          />
        </Group>

        <Group label="插入">
          <Btn icon={<Smile className="size-4" />} label="图标" title="为主题插入图标" disabled={readOnly || !hasSelection} onClick={onEditIcon} />
          <Btn icon={<Tag className="size-4" />} label="标签" title="为主题添加标签" disabled={readOnly || !hasSelection} onClick={onEditTag} />
          <Btn icon={<StickyNote className="size-4" />} label="备注" title="为主题添加备注" disabled={readOnly || !hasSelection} onClick={onEditNote} />
          <Btn icon={<Link2 className="size-4" />} label="链接" title="为主题添加超链接" disabled={readOnly || !hasSelection} onClick={onEditLink} />
        </Group>

        <Group label="布局">
          <Dropdown icon={<LayoutTemplate className="size-4" />} label="布局" title={`切换布局（当前：${layoutName}）`} width="w-64" disabled={readOnly}>
            {(close) =>
              DIAGRAM_LAYOUTS.map((l) => (
                <MenuItem
                  key={l.key}
                  active={l.key === doc.layout}
                  onClick={() => {
                    close();
                    onLayoutChange(l.key);
                  }}
                >
                  <span className="font-medium">{l.name}</span>
                  <span className="text-2xs text-muted-foreground">{l.hint}</span>
                </MenuItem>
              ))
            }
          </Dropdown>

          <Dropdown icon={<Spline className="size-4" />} label="连线" title={`连线样式（当前：${edgeName}）`} width="w-40" disabled={readOnly}>
            {(close) =>
              DIAGRAM_EDGE_LINES.map((l) => (
                <MenuItem
                  key={l.key}
                  active={l.key === doc.edgeLine}
                  onClick={() => {
                    close();
                    onEdgeLineChange(l.key);
                  }}
                >
                  {l.name}
                </MenuItem>
              ))
            }
          </Dropdown>

          <Btn icon={<Maximize2 className="size-4" />} label="适应" title="一键布局并适应画布" onClick={onFit} />
        </Group>

        <Group label="显示">
          <Btn icon={<ListTree className="size-4" />} label="展开" title="展开全部子主题" onClick={onExpandAll} />
          <Dropdown icon={<ChevronDown className="size-4" />} label="折叠" title="按层级折叠" width="w-44">
            {(close) => (
              <>
                {[2, 3, 4].map((lv) => (
                  <MenuItem
                    key={lv}
                    onClick={() => {
                      close();
                      onCollapseLevel(lv);
                    }}
                  >
                    折叠到第 {lv} 层
                  </MenuItem>
                ))}
              </>
            )}
          </Dropdown>
          <Btn icon={<Maximize2 className="size-4" />} label="全屏" title="全屏阅读（Esc 退出）" onClick={onFullscreen} />
        </Group>

        <Group label="导出">
          <Dropdown icon={<Download className="size-4" />} label="导出" title="导出为图片 / 矢量图 / JSON" width="w-48">
            {(close) => (
              <>
                <MenuItem
                  onClick={() => {
                    close();
                    onExportPng();
                  }}
                >
                  PNG 图片
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    onExportSvg();
                  }}
                >
                  SVG 矢量图
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    onExportJson();
                  }}
                >
                  JSON（可再导入）
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    onPrint();
                  }}
                >
                  打印
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    close();
                    onFind();
                  }}
                >
                  查找主题（Ctrl+F）
                </MenuItem>
              </>
            )}
          </Dropdown>
          <Btn icon={<Upload className="size-4" />} label="导入" title="从 JSON 导入" disabled={readOnly} onClick={onImport} />
        </Group>
      </div>
    </CompactCtx.Provider>
  );
}

/** 加号（统一 16px 线宽 2 的视觉） */
function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
