/**
 * 项目实验室 —— 表格网格
 *
 * 2026-10-16 工具栏迭代：
 *  - 矩形选区（拖选 / Shift+点击 / Shift+方向键）与整行 / 整列选择（行号 / 列头点击与拖动）
 *  - 右键菜单触发（菜单本体由 ProjectLabPage 渲染）
 *  - 剪贴板（Ctrl+C/X/V/A、Delete 清除）
 *  - 单元格样式 / 批注渲染、显示公式切换、网格线开关、冻结首行首列、缩放
 *  - 编辑输入使用 CellEditorInput（函数模糊补全）
 *
 * 高亮用不透明 color-mix（sticky 单元格不允许半透明底，否则滚动内容透出）。
 */

import React, { useEffect, useRef } from 'react';
import { indexToColName, type EvaluatedCell } from '@/services/projectLab/formulaEngine';
import type { Sheet } from '@/services/projectLabStore';
import { highlightCellBg, highlightRoleOf } from '@/services/projectLab/highlight';
import { formatStyled, inRange, normRange, type GridSelection } from './labUtils';
import CellEditorInput from './CellEditorInput';

interface GridProps {
  sheet: Sheet;
  values: Record<string, EvaluatedCell>;
  sel: GridSelection | null;
  editing: { r: number; c: number } | null;
  editValue: string;
  /** 编辑聚焦时是否全选（双击=true，键盘单字符启动=false） */
  editSelectAll?: boolean;
  readOnly: boolean;
  showGrid: boolean;
  frozenRow: boolean;
  frozenCol: boolean;
  zoom: number;
  showFormulas: boolean;
  /** 高亮行列（2026-11-12）：高亮活动单元格所在行与列；缺省开启 */
  highlightRowCol?: boolean;
  /** 高亮颜色 key：scarlet 猩红 / julan 菊兰（缺省） / lightgreen 浅绿 */
  highlightColor?: string;
  onSelect: (r: number, c: number) => void;
  onExtend: (r: number, c: number) => void;
  onSelectRows: (r1: number, r2: number) => void;
  onSelectCols: (c1: number, c2: number) => void;
  onOpenMenu: (x: number, y: number) => void;
  onStartEdit: (r: number, c: number, raw: string) => void;
  onEditChange: (v: string) => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onMove: (dr: number, dc: number) => void;
  onExtendMove: (dr: number, dc: number) => void;
  onCopy: (cut: boolean) => void;
  /** 原生 paste 事件文本（Ctrl+V，免剪贴板读权限） */
  onPasteText: (text: string) => void;
  onPaste: () => void;
  onClear: () => void;
  onSelectAll: () => void;
  onAddRow: () => void;
  onAddCol: () => void;
}

type DragKind = 'cells' | 'rows' | 'cols' | null;

/** 不透明选区高亮（primary 18% 混入 card 底色） */
const SEL_BG = 'color-mix(in srgb, var(--primary) 18%, var(--card))';
const SEL_BG_STRONG = 'color-mix(in srgb, var(--primary) 28%, var(--card))';

export default function Grid(props: GridProps) {
  const { sheet, values, sel, editing, editValue, editSelectAll = true, readOnly, showGrid, frozenRow, frozenCol, zoom, showFormulas } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragKind>(null);
  const dragStartRef = useRef<{ r: number; c: number }>({ r: 0, c: 0 });

  // 高亮行列（2026-11-12）：缺省开启、缺省菊兰 25%；底色不透明（sticky 单元格禁止半透明）
  const hlOn = props.highlightRowCol !== false;
  const hlCellBg = hlOn ? highlightCellBg(props.highlightColor) : undefined;
  const hlHeadBg = hlOn ? highlightCellBg(props.highlightColor, 'var(--muted)') : undefined;

  const rows = sheet.rows;
  const cols = sheet.cols;
  const rg = normRange(sel, rows, cols);
  const focus = sel?.focus ?? null;

  // 拖选：document 级 mouseup 结束
  useEffect(() => {
    const up = () => {
      dragRef.current = null;
    };
    document.addEventListener('mouseup', up);
    return () => document.removeEventListener('mouseup', up);
  }, []);

  // 选中态让容器保持可聚焦，便于键盘导航
  useEffect(() => {
    if (!editing && wrapRef.current) wrapRef.current.focus();
  }, [focus, editing]);

  const getRaw = (r: number, c: number): string => sheet.cells[`${r},${c}`]?.v ?? '';

  const handleWrapKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (editing) return; // 编辑态交给 input
    if (!focus) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      props.onCopy(false);
      return;
    }
    if (mod && e.key.toLowerCase() === 'x') {
      e.preventDefault();
      if (!readOnly) props.onCopy(true);
      return;
    }
    if (mod && e.key.toLowerCase() === 'v') {
      // Ctrl+V 交给原生 paste 事件处理（wrap 上的 onPaste），不在此拦截
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      props.onSelectAll();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly) {
      e.preventDefault();
      props.onClear();
      return;
    }
    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        e.shiftKey ? props.onExtendMove(-1, 0) : props.onMove(-1, 0);
        break;
      case 'ArrowDown':
        e.preventDefault();
        e.shiftKey ? props.onExtendMove(1, 0) : props.onMove(1, 0);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        e.shiftKey ? props.onExtendMove(0, -1) : props.onMove(0, -1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        e.shiftKey ? props.onExtendMove(0, 1) : props.onMove(0, 1);
        break;
      case 'Enter':
      case 'F2':
        e.preventDefault();
        props.onStartEdit(focus.r, focus.c, getRaw(focus.r, focus.c));
        break;
      default:
        // 可打印字符 → 直接覆盖编辑
        if (e.key.length === 1 && !mod && !e.altKey) {
          e.preventDefault();
          props.onStartEdit(focus.r, focus.c, e.key);
        }
    }
  };

  // ---- 鼠标：单元格 / 表头 ----
  const cellMouseDown = (e: React.MouseEvent, r: number, c: number) => {
    if (e.button === 2) return; // 右键由 onContextMenu 处理
    if (e.shiftKey && sel) {
      props.onExtend(r, c);
    } else {
      props.onSelect(r, c);
      dragRef.current = 'cells';
      dragStartRef.current = { r, c };
    }
  };
  const cellMouseEnter = (r: number, c: number) => {
    if (dragRef.current === 'cells') props.onExtend(r, c);
  };
  const rowHeaderMouseDown = (e: React.MouseEvent, r: number) => {
    if (e.button === 2) return;
    if (e.shiftKey && sel?.fullRows) {
      props.onSelectRows(Math.min(dragStartRef.current.r, r), Math.max(dragStartRef.current.r, r));
    } else {
      props.onSelectRows(r, r);
      dragRef.current = 'rows';
      dragStartRef.current = { r, c: 0 };
    }
  };
  const rowHeaderMouseEnter = (r: number) => {
    if (dragRef.current === 'rows')
      props.onSelectRows(Math.min(dragStartRef.current.r, r), Math.max(dragStartRef.current.r, r));
  };
  const colHeaderMouseDown = (e: React.MouseEvent, c: number) => {
    if (e.button === 2) return;
    if (e.shiftKey && sel?.fullCols) {
      props.onSelectCols(Math.min(dragStartRef.current.c, c), Math.max(dragStartRef.current.c, c));
    } else {
      props.onSelectCols(c, c);
      dragRef.current = 'cols';
      dragStartRef.current = { r: 0, c };
    }
  };
  const colHeaderMouseEnter = (c: number) => {
    if (dragRef.current === 'cols')
      props.onSelectCols(Math.min(dragStartRef.current.c, c), Math.max(dragStartRef.current.c, c));
  };
  const openMenu = (e: React.MouseEvent, target: 'cell' | 'row' | 'col', r: number, c: number) => {
    e.preventDefault();
    if (target === 'cell' && !inRange(r, c, rg)) props.onSelect(r, c);
    if (target === 'row' && !(sel?.fullRows && rg && r >= rg.r1 && r <= rg.r2)) props.onSelectRows(r, r);
    if (target === 'col' && !(sel?.fullCols && rg && c >= rg.c1 && c <= rg.c2)) props.onSelectCols(c, c);
    props.onOpenMenu(e.clientX, e.clientY);
  };

  // ---- 渲染辅助 ----
  const bd = showGrid ? 'border-border' : 'border-transparent';
  const colHeaders: string[] = [];
  for (let c = 0; c < cols; c++) colHeaders.push(indexToColName(c));

  const displayOf = (r: number, c: number): { text: string; isError: boolean } => {
    if (showFormulas) return { text: getRaw(r, c), isError: false };
    return formatStyled(values[`${r},${c}`], sheet.cells[`${r},${c}`]?.s);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div
        ref={wrapRef}
        tabIndex={0}
        onKeyDown={handleWrapKeyDown}
        onPaste={(e) => {
          if (editing || readOnly) return;
          const text = e.clipboardData.getData('text/plain');
          if (text) {
            e.preventDefault();
            props.onPasteText(text);
          }
        }}
        className="flex-1 min-h-0 overflow-auto bg-card border border-border rounded-md focus:outline-none"
      >
        <table className="border-collapse text-xs select-none" style={{ tableLayout: 'fixed', zoom: `${zoom}%` }}>
          <thead>
            <tr>
              <th
                onMouseDown={(e) => {
                  if (e.button === 0) props.onSelectAll();
                }}
                onContextMenu={(e) => openMenu(e, 'cell', 0, 0)}
                title="全选"
                className={`sticky top-0 left-0 z-30 bg-muted border ${bd} text-muted-foreground font-medium w-10 h-7 text-center cursor-pointer`}
              >
                #
              </th>
              {colHeaders.map((ch, c) => {
                const colSelected = !!(sel?.fullCols && rg && c >= rg.c1 && c <= rg.c2);
                // 列头跟随高亮行列：活动单元格所在列的表头轻微着色（整列选中时以选区色为准）
                const colFocused = !!hlHeadBg && !colSelected && !!focus && focus.c === c;
                return (
                  <th
                    key={ch}
                    onMouseDown={(e) => colHeaderMouseDown(e, c)}
                    onMouseEnter={() => colHeaderMouseEnter(c)}
                    onContextMenu={(e) => openMenu(e, 'col', 0, c)}
                    style={colSelected ? { background: SEL_BG_STRONG } : colFocused ? { background: hlHeadBg } : undefined}
                    className={`sticky top-0 z-10 bg-muted border ${bd} text-muted-foreground font-medium w-24 h-7 text-center cursor-pointer`}
                  >
                    {ch}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => {
              const rowSelected = !!(sel?.fullRows && rg && r >= rg.r1 && r <= rg.r2);
              const frozenTop = frozenRow && r === 0;
              return (
                <tr key={r}>
                  <td
                    onMouseDown={(e) => rowHeaderMouseDown(e, r)}
                    onMouseEnter={() => rowHeaderMouseEnter(r)}
                    onContextMenu={(e) => openMenu(e, 'row', r, 0)}
                    style={
                      rowSelected
                        ? { background: SEL_BG_STRONG }
                        : !!hlHeadBg && !!focus && focus.r === r
                          ? { background: hlHeadBg }
                          : undefined
                    }
                    className={[
                      'sticky left-0 text-muted-foreground text-center w-10 h-7 cursor-pointer border',
                      bd,
                      frozenTop ? 'z-20 top-7' : 'z-10',
                      rowSelected ? '' : 'bg-muted',
                    ].join(' ')}
                  >
                    {r + 1}
                  </td>
                  {colHeaders.map((_ch, c) => {
                    const key = `${r},${c}`;
                    const isActive = !!focus && focus.r === r && focus.c === c;
                    const isEditing = !!editing && editing.r === r && editing.c === c;
                    const selected = inRange(r, c, rg);
                    const cell = sheet.cells[key];
                    const style = cell?.s;
                    const { text, isError } = displayOf(r, c);
                    const frozenLeft = frozenCol && c === 0;
                    const corner = frozenTop && frozenLeft;
                    const stickyCls = corner
                      ? 'z-20 sticky top-7 left-10'
                      : frozenTop
                        ? 'z-[15] sticky top-7'
                        : frozenLeft
                          ? 'z-[15] sticky left-10'
                          : '';
                    // 背景优先级（2026-11-12 增补「高亮行列」）：
                    //   自定义填充 > 选区高亮 > **高亮行列** > 冻结格白底
                    // 高亮行列只作定位辅助，不覆盖用户显式设置的填充色与选区色。
                    const hlRole = hlCellBg && !isActive ? highlightRoleOf(r, c, focus) : null;
                    let bgInline: string | undefined;
                    if (selected && !isActive) bgInline = style?.bg ? undefined : SEL_BG;
                    else if (style?.bg) bgInline = style.bg;
                    else if (hlRole) bgInline = hlCellBg;
                    const cls = [
                      'relative h-7 px-1.5 align-middle cursor-cell',
                      `border ${bd}`,
                      stickyCls,
                      (frozenTop || frozenLeft) && !bgInline && !selected ? 'bg-card' : '',
                      !stickyCls && selected && !isActive ? '' : '',
                      isActive ? 'ring-2 ring-inset ring-primary z-[1]' : '',
                      isError ? 'text-destructive font-medium' : 'text-foreground',
                    ].join(' ');
                    return (
                      <td
                        key={key}
                        onMouseDown={(e) => cellMouseDown(e, r, c)}
                        onMouseEnter={() => cellMouseEnter(r, c)}
                        onDoubleClick={() => !readOnly && props.onStartEdit(r, c, getRaw(r, c))}
                        onContextMenu={(e) => openMenu(e, 'cell', r, c)}
                        title={cell?.note || undefined}
                        className={cls}
                        style={{
                          background: bgInline,
                          fontWeight: style?.b ? 700 : undefined,
                          fontStyle: style?.i ? 'italic' : undefined,
                          textDecoration: style?.u ? 'underline' : undefined,
                          textAlign: style?.align,
                          fontSize: style?.fs ? `${style.fs}px` : undefined,
                        }}
                      >
                        {cell?.note && (
                          <span className="absolute right-0 top-0 w-0 h-0 border-t-[7px] border-l-[7px] border-t-primary border-l-transparent" />
                        )}
                        {isEditing ? (
                          <div className="absolute inset-0 z-20">
                            <CellEditorInput
                              value={editValue}
                              onChange={props.onEditChange}
                              selectAllOnFocus={editSelectAll}
                              onCommit={(down) => {
                                props.onCommitEdit();
                                if (down) props.onMove(1, 0);
                              }}
                              onCancel={props.onCancelEdit}
                              onTab={() => {
                                props.onCommitEdit();
                                props.onMove(0, 1);
                              }}
                              autoFocus
                              className="w-full h-full px-1.5 text-xs bg-background text-foreground outline-none border border-primary"
                            />
                          </div>
                        ) : (
                          <span className="block truncate" style={{ color: style?.color }}>
                            {text}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="shrink-0 flex items-center gap-2 px-1 py-1.5 text-xs text-muted-foreground">
        <button
          disabled={readOnly || rows >= 200}
          onClick={props.onAddRow}
          className="px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-40"
          title="追加一行（上限 200 行）"
        >
          + 行（{rows}/200）
        </button>
        <button
          disabled={readOnly || cols >= 26}
          onClick={props.onAddCol}
          className="px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-40"
          title="追加一列（上限 26 列）"
        >
          + 列（{cols}/26）
        </button>
        <span className="ml-auto">
          拖选 / Shift+点击 多选；行号列头点击选整行整列；右键菜单；Ctrl+C/X/V；输入 = 触发函数补全
        </span>
      </div>
    </div>
  );
}
