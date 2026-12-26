/**
 * 项目实验室（增强版）—— 主页面
 *
 * 布局：左侧实验区列表；顶部 Ribbon 工具栏（开始/插入/页面布局/公式/数据/审阅/视图）；
 *       公式栏 + 工作表标签 + 表格；右侧「多维视图 / 关联项」面板切换。
 * 内核：自研公式引擎（src/services/projectLab/formulaEngine）+ 多维表格视图 + 跨表关联项。
 * 数据：用户作用域 localStorage（projectLabStore），纳入备份同步链路（userDataBackup）。
 *
 * 2026-10-16 工具栏迭代：矩形/整行/整列选区、拖选、右键菜单、系统剪贴板互通、
 *           函数模糊补全、单元格样式/批注/数字格式、排序/去重、冻结/缩放/网格线、
 *           撤销/重做、CSV 导出与打印。
 *
 * 权限：编辑权走 usePermission().canEdit('project-lab')；只读角色仅可浏览；
 *       工作表保护（sheet.locked）可在有编辑权时开关，锁定期间本表禁编辑。
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlaskConical, Eye, Link2, Lock } from 'lucide-react';
import { usePermission } from '@/hooks/usePermission';
import {
  loadWorkbooks,
  saveWorkbooks,
  flushProjectLab,
  createSheet,
  uid,
  nowIso,
  setCellRaw,
  workbookToCellMap,
  type Workbook,
  type Sheet,
  type LabView,
} from '@/services/projectLabStore';
import { evaluateSheet, indexToColName, formatDisplayValue, type CellStyle, type EvaluatedCell } from '@/services/projectLab/formulaEngine';
import { isHighlightOn, resolveHighlightColor, type HighlightColorKey } from '@/services/projectLab/highlight';
import { promptAction } from '@/components/ConfirmDialog';
import Grid from './Grid';
import FormulaBar from './FormulaBar';
import SheetTabs from './SheetTabs';
import WorkbookSidebar from './WorkbookSidebar';
import LabViewPanel from './LabViewPanel';
import LinkPanel from './LinkPanel';
import Ribbon, { type RibbonActions, type RibbonState, type NumFmt } from './Ribbon';
import ContextMenu, { type MenuItem } from './ContextMenu';
import DiagramStudio from './diagram/DiagramStudio';
import {
  pointSelection,
  normRange,
  parseTSV,
  buildTSV,
  writeClipboardText,
  readClipboardText,
  insertRows,
  insertCols,
  deleteRows,
  deleteCols,
  sortRange,
  dedupeRange,
  applyStyleToRange,
  clearFormatting,
  formatStyled,
  MAX_ROWS,
  MAX_COLS,
  type GridSelection,
} from './labUtils';

type RightTab = 'view' | 'link';

/** 项目实验室两大子模块（2026-11-12 新增「图形制作」） */
type LabMode = 'sheet' | 'diagram';
const LAB_MODE_KEY = 'project_lab_mode_v1';

const HISTORY_CAP = 50;

export default function ProjectLabPage() {
  const { canEdit } = usePermission();
  const editable = canEdit('project-lab');
  const readOnly = !editable;

  const [mode, setModeState] = useState<LabMode>(() => {
    try {
      return localStorage.getItem(LAB_MODE_KEY) === 'diagram' ? 'diagram' : 'sheet';
    } catch {
      return 'sheet';
    }
  });
  const setMode = (m: LabMode) => {
    setModeState(m);
    try {
      localStorage.setItem(LAB_MODE_KEY, m);
    } catch { /* 忽略存储失败 */ }
  };

  const [workbooks, setWorkbooks] = useState<Workbook[]>(() => loadWorkbooks());
  const [activeWbId, setActiveWbId] = useState<string | null>(workbooks[0]?.id ?? null);
  const [activeSheetId, setActiveSheetId] = useState<string | null>(
    workbooks[0]?.sheets[0]?.id ?? null,
  );
  const [sel, setSel] = useState<GridSelection | null>(null);
  const [editing, setEditing] = useState<{ r: number; c: number } | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editSelectAll, setEditSelectAll] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>('view');
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [histTick, setHistTick] = useState(0);

  const undoStack = useRef<Workbook[][]>([]);
  const redoStack = useRef<Workbook[][]>([]);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 内部剪贴板：本应用复制/剪切的内容（粘贴时优先使用，免系统剪贴板读权限） */
  const internalClip = useRef<{ text: string; cut?: { sheetId: string; r1: number; r2: number; c1: number; c2: number } } | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  };

  // 首次进入无实验区时，自动创建一个默认实验区（首屏可用性）
  useEffect(() => {
    if (workbooks.length === 0) {
      const ts = nowIso();
      const wb: Workbook = {
        id: uid(),
        name: '实验区 1',
        createdAt: ts,
        updatedAt: ts,
        sheets: [createSheet('Sheet1')],
      };
      setWorkbooks([wb]);
      setActiveWbId(wb.id);
      setActiveSheetId(wb.sheets[0].id);
      saveWorkbooks([wb]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 卸载前落盘
  useEffect(() => () => { flushProjectLab(); }, []);

  const activeWb = workbooks.find((w) => w.id === activeWbId) ?? null;
  const sheetNames = useMemo(() => (activeWb ? activeWb.sheets.map((s) => s.name) : []), [activeWb]);
  const activeSheet = activeWb?.sheets.find((s) => s.id === activeSheetId) ?? activeWb?.sheets[0] ?? null;
  /** 编辑权 = 角色编辑权 且 当前表未保护 */
  const effReadOnly = readOnly || !!activeSheet?.locked;
  const focus = sel?.focus ?? null;

  // 公式求值（整本求值以支持跨表引用，返回当前表结果）
  const values: Record<string, EvaluatedCell> = useMemo(() => {
    if (!activeWb || !activeSheet) return {};
    return evaluateSheet(workbookToCellMap(activeWb), activeSheet.name, sheetNames).values;
  }, [activeWb, activeSheet, sheetNames]);

  // ============ 持久化 + 历史 ============
  const commit = (next: Workbook[]) => {
    setWorkbooks(next);
    saveWorkbooks(next);
  };
  const pushHistory = () => {
    undoStack.current.push(workbooks);
    if (undoStack.current.length > HISTORY_CAP) undoStack.current.shift();
    redoStack.current = [];
    setHistTick((t) => t + 1);
  };
  const commitH = (next: Workbook[]) => {
    pushHistory();
    commit(next);
  };

  const patchActiveWorkbook = (fn: (wb: Workbook) => Workbook) => {
    if (!activeWbId) return;
    commitH(workbooks.map((w) => (w.id === activeWbId ? { ...fn(w), updatedAt: nowIso() } : w)));
  };

  const patchActiveSheet = (fn: (s: Sheet) => Sheet) => {
    if (!activeWbId || !activeSheet) return;
    patchActiveWorkbook((wb) => ({
      ...wb,
      sheets: wb.sheets.map((s) => (s.id === activeSheet.id ? fn(s) : s)),
    }));
  };

  const undo = () => {
    const prev = undoStack.current.pop();
    if (!prev) return;
    redoStack.current.push(workbooks);
    commit(prev);
    setHistTick((t) => t + 1);
    setEditing(null);
  };
  const redo = () => {
    const next = redoStack.current.pop();
    if (!next) return;
    undoStack.current.push(workbooks);
    commit(next);
    setHistTick((t) => t + 1);
    setEditing(null);
  };

  // ============ 选区 ============
  const onSelect = (r: number, c: number) => {
    setSel(pointSelection(r, c));
    setEditing(null);
  };
  const onExtend = (r: number, c: number) => {
    setSel((s) => (s ? { ...s, focus: { r, c } } : pointSelection(r, c)));
    setEditing(null);
  };
  const onSelectRows = (r1: number, r2: number) => {
    if (!activeSheet) return;
    setSel({
      anchor: { r: r1, c: 0 },
      focus: { r: r2, c: activeSheet.cols - 1 },
      fullRows: true,
      fullCols: false,
    });
    setEditing(null);
  };
  const onSelectCols = (c1: number, c2: number) => {
    if (!activeSheet) return;
    setSel({
      anchor: { r: 0, c: c1 },
      focus: { r: activeSheet.rows - 1, c: c2 },
      fullRows: false,
      fullCols: true,
    });
    setEditing(null);
  };
  const onSelectAll = () => {
    if (!activeSheet) return;
    setSel({
      anchor: { r: 0, c: 0 },
      focus: { r: activeSheet.rows - 1, c: activeSheet.cols - 1 },
      fullRows: false,
      fullCols: false,
    });
    setEditing(null);
  };
  const onMove = (dr: number, dc: number) => {
    if (!focus || !activeSheet) return;
    const nr = Math.max(0, Math.min(activeSheet.rows - 1, focus.r + dr));
    const nc = Math.max(0, Math.min(activeSheet.cols - 1, focus.c + dc));
    setSel(pointSelection(nr, nc));
  };
  const onExtendMove = (dr: number, dc: number) => {
    if (!sel || !activeSheet) return;
    const nr = Math.max(0, Math.min(activeSheet.rows - 1, sel.focus.r + dr));
    const nc = Math.max(0, Math.min(activeSheet.cols - 1, sel.focus.c + dc));
    setSel({ ...sel, focus: { r: nr, c: nc } });
  };

  // ============ 单元格编辑 ============
  const onStartEdit = (r: number, c: number, raw: string) => {
    if (effReadOnly) return;
    setSel((s) => (s && s.focus.r === r && s.focus.c === c ? s : pointSelection(r, c)));
    setEditing({ r, c });
    setEditValue(raw);
    // 键盘输入单字符启动 → 光标置末尾继续追加；双击载入原值 → 全选便于替换
    setEditSelectAll(raw.length > 1);
  };
  const onCancelEdit = () => setEditing(null);
  const onCommitEdit = () => {
    if (!editing) return;
    const raw = editValue;
    patchActiveSheet((s) => setCellRaw(s, editing.r, editing.c, raw));
    setEditing(null);
  };

  const onFormulaSubmit = (raw: string) => {
    if (!focus || effReadOnly) return;
    patchActiveSheet((s) => setCellRaw(s, focus.r, focus.c, raw));
  };

  const onAddRow = () => patchActiveSheet((s) => ({ ...s, rows: Math.min(MAX_ROWS, s.rows + 1) }));
  const onAddCol = () => patchActiveSheet((s) => ({ ...s, cols: Math.min(MAX_COLS, s.cols + 1) }));

  // ============ 剪贴板 ============
  const rangeText = (): { tsv: string; rg: NonNullable<ReturnType<typeof normRange>> } | null => {
    if (!sel || !activeSheet) return null;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return null;
    const rows: string[][] = [];
    for (let r = rg.r1; r <= rg.r2; r++) {
      const line: string[] = [];
      for (let c = rg.c1; c <= rg.c2; c++) {
        const key = `${r},${c}`;
        line.push(formatStyled(values[key], activeSheet.cells[key]?.s).text);
      }
      rows.push(line);
    }
    return { tsv: buildTSV(rows), rg };
  };

  const doCopy = (cut: boolean) => {
    const res = rangeText();
    if (!res) return;
    internalClip.current = {
      text: res.tsv,
      cut: cut && activeSheet ? { sheetId: activeSheet.id, ...res.rg } : undefined,
    };
    writeClipboardText(res.tsv).then((ok) => {
      const h = res.rg.r2 - res.rg.r1 + 1;
      const w = res.rg.c2 - res.rg.c1 + 1;
      showToast(ok ? `已${cut ? '剪切' : '复制'} ${h}×${w} 区域${ok ? '' : '（系统剪贴板写入失败，仅可在本表粘贴）'}` : `已${cut ? '剪切' : '复制'} ${h}×${w} 区域（系统剪贴板不可用，仅可在本表粘贴）`);
    });
  };

  const applyPaste = (text: string) => {
    if (!sel || !activeSheet || effReadOnly) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    const data = parseTSV(text);
    if (data.length === 0) return;
    const dataCols = Math.max(...data.map((d) => d.length));
    const startR = rg.r1;
    const startC = rg.c1;
    const needRows = startR + data.length;
    const needCols = startC + dataCols;
    if (needRows > MAX_ROWS || needCols > MAX_COLS) {
      showToast(`粘贴区域超出上限（${MAX_ROWS} 行 × ${MAX_COLS} 列），超出部分将被截断`);
    }
    const cut = internalClip.current?.cut;
    patchActiveSheet((s) => {
      let cur: Sheet = {
        ...s,
        rows: Math.min(MAX_ROWS, Math.max(s.rows, needRows)),
        cols: Math.min(MAX_COLS, Math.max(s.cols, needCols)),
      };
      for (let i = 0; i < data.length; i++) {
        for (let j = 0; j < data[i].length; j++) {
          const tr = startR + i;
          const tc = startC + j;
          if (tr >= cur.rows || tc >= cur.cols) continue;
          if (data[i][j] === '') continue;
          cur = setCellRaw(cur, tr, tc, data[i][j]);
        }
      }
      // 剪切来源清除（仅同一张表）
      if (cut && cut.sheetId === s.id) {
        for (let r = cut.r1; r <= cut.r2; r++) {
          for (let c = cut.c1; c <= cut.c2; c++) {
            cur = setCellRaw(cur, r, c, '');
          }
        }
      }
      return cur;
    });
    if (cut) internalClip.current = null;
    showToast(`已粘贴 ${data.length}×${dataCols}`);
  };

  const onPasteText = (text: string) => applyPaste(text);

  const doPaste = async () => {
    if (!sel || effReadOnly || !activeSheet) return;
    const internal = internalClip.current;
    if (internal) {
      applyPaste(internal.text);
      return;
    }
    const text = await readClipboardText();
    if (text == null || text === '') {
      showToast('无法读取系统剪贴板；请直接按 Ctrl+V 粘贴');
      return;
    }
    applyPaste(text);
  };

  // ============ 清除 / 格式 ============
  const doClear = () => {
    if (!sel || !activeSheet || effReadOnly) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    patchActiveSheet((s) => {
      let cur = s;
      for (let r = rg.r1; r <= rg.r2; r++) for (let c = rg.c1; c <= rg.c2; c++) cur = setCellRaw(cur, r, c, '');
      return cur;
    });
  };
  const doClearFormatting = () => {
    if (!sel || !activeSheet || effReadOnly) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    patchActiveSheet((s) => clearFormatting(s, rg.r1, rg.r2, rg.c1, rg.c2));
  };

  const applyStyle = (patch: Partial<CellStyle> | null) => {
    if (!sel || !activeSheet || effReadOnly) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    patchActiveSheet((s) => applyStyleToRange(s, rg.r1, rg.r2, rg.c1, rg.c2, patch as CellStyle | null));
  };
  const activeStyle: CellStyle | null = focus && activeSheet ? activeSheet.cells[`${focus.r},${focus.c}`]?.s ?? null : null;
  const toggleStyle = (key: 'b' | 'i' | 'u') => {
    const cur = !!activeStyle?.[key];
    applyStyle({ [key]: !cur } as Partial<CellStyle>);
  };

  // ============ 行列插入 / 删除 ============
  const doInsertRow = () => {
    if (!sel || !activeSheet || effReadOnly) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    patchActiveSheet((s) => insertRows(s, rg.r1) ?? s);
    if (activeSheet.rows >= MAX_ROWS) showToast('已达 200 行上限，无法插入');
  };
  const doInsertCol = () => {
    if (!sel || !activeSheet || effReadOnly) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    patchActiveSheet((s) => insertCols(s, rg.c1) ?? s);
    if (activeSheet.cols >= MAX_COLS) showToast('已达 26 列上限，无法插入');
  };
  const doDeleteRows = () => {
    if (!sel?.fullRows || !activeSheet || effReadOnly) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    const span = rg.r2 - rg.r1 + 1;
    patchActiveSheet((s) => deleteRows(s, rg.r1, span));
    setSel(pointSelection(Math.min(rg.r1, activeSheet.rows - span - 1 < 0 ? 0 : rg.r1), 0));
    showToast(`已删除 ${span} 行（公式引用未自动调整）`);
  };
  const doDeleteCols = () => {
    if (!sel?.fullCols || !activeSheet || effReadOnly) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    const span = rg.c2 - rg.c1 + 1;
    patchActiveSheet((s) => deleteCols(s, rg.c1, span));
    setSel(pointSelection(0, Math.min(rg.c1, activeSheet.cols - span - 1 < 0 ? 0 : rg.c1)));
    showToast(`已删除 ${span} 列（公式引用未自动调整）`);
  };

  // ============ 排序 / 去重 ============
  const doSort = (asc: boolean) => {
    if (!sel || !activeSheet || effReadOnly || !focus) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    const col = Math.max(rg.c1, Math.min(rg.c2, focus.c));
    patchActiveSheet((s) => sortRange(s, rg.r1, rg.r2, rg.c1, rg.c2, col, asc));
  };
  const doDedupe = () => {
    if (!sel || !activeSheet || effReadOnly) return;
    const rg = normRange(sel, activeSheet.rows, activeSheet.cols);
    if (!rg) return;
    patchActiveSheet((s) => dedupeRange(s, rg.r1, rg.r2, rg.c1, rg.c2));
  };

  // ============ 公式辅助 ============
  const doAutoSum = () => {
    if (!focus || effReadOnly) return;
    if (focus.r === 0) {
      showToast('活动单元格上方无数据区域');
      return;
    }
    const col = indexToColName(focus.c);
    patchActiveSheet((s) => setCellRaw(s, focus.r, focus.c, `=SUM(${col}1:${col}${focus.r})`));
  };
  const doInsertFunction = (name: string) => {
    if (!focus || effReadOnly) return;
    onStartEdit(focus.r, focus.c, `=${name}(`);
  };

  // ============ 批注 / 保护 ============
  const doEditNote = async () => {
    if (!focus || !activeSheet || effReadOnly) return;
    const key = `${focus.r},${focus.c}`;
    const cur = activeSheet.cells[key]?.note ?? '';
    const v = await promptAction({
      title: `批注 ${indexToColName(focus.c)}${focus.r + 1}`,
      description: '留空并确认可删除该单元格批注。',
      defaultValue: cur,
      placeholder: '输入批注内容',
      required: false,
    });
    if (v === null) return;
    patchActiveSheet((s) => {
      const cells = { ...s.cells };
      const cell = { ...(cells[key] ?? { v: '' }) };
      const trimmed = v.trim();
      if (trimmed === '') delete cell.note;
      else cell.note = trimmed;
      if (!cell.v && !cell.s && !cell.note) delete cells[key];
      else cells[key] = cell;
      return { ...s, cells };
    });
  };
  const doRemoveNote = () => {
    if (!focus || effReadOnly) return;
    const key = `${focus.r},${focus.c}`;
    patchActiveSheet((s) => {
      const cell = s.cells[key];
      if (!cell?.note) return s;
      const cells = { ...s.cells };
      const next = { ...cell };
      delete next.note;
      if (!next.v && !next.s) delete cells[key];
      else cells[key] = next;
      return { ...s, cells };
    });
  };
  const doToggleLock = () => patchActiveSheet((s) => ({ ...s, locked: !s.locked }));

  // ============ 视图选项 ============
  const doToggleGrid = () => patchActiveSheet((s) => ({ ...s, showGrid: s.showGrid === false }));
  const doToggleFreeze = (which: 'row' | 'col') =>
    patchActiveSheet((s) => ({
      ...s,
      frozen: { ...(s.frozen ?? {}), [which]: !(which === 'row' ? s.frozen?.row : s.frozen?.col) },
    }));
  const doSetZoom = (z: number) => patchActiveSheet((s) => ({ ...s, zoom: z }));
  const doToggleShowFormulas = () => patchActiveSheet((s) => ({ ...s, showFormulas: !s.showFormulas }));
  // 高亮行列（2026-11-12）：默认开启 + 默认菊兰 25%；开关与颜色按工作表保存
  const doToggleHighlight = () =>
    patchActiveSheet((s) => ({ ...s, highlightRowCol: !isHighlightOn(s.highlightRowCol) }));
  const doSetHighlightColor = (k: HighlightColorKey) =>
    patchActiveSheet((s) => ({ ...s, highlightColor: k }));

  // ============ 导出 / 打印 ============
  const csvEscape = (v: string): string =>
    /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const doExportCsv = () => {
    if (!activeSheet || !activeWb) return;
    const lines: string[] = [];
    for (let r = 0; r < activeSheet.rows; r++) {
      const line: string[] = [];
      for (let c = 0; c < activeSheet.cols; c++) {
        line.push(csvEscape(formatStyled(values[`${r},${c}`], activeSheet.cells[`${r},${c}`]?.s).text));
      }
      lines.push(line.join(','));
    }
    const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${activeWb.name}-${activeSheet.name}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('已导出 CSV');
  };
  const doPrint = () => {
    if (!activeSheet) return;
    try {
      const esc = (s: unknown) =>
        String(s ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
      const title = `${activeWb?.name ?? '项目实验室'} · ${activeSheet.name}`;
      let html =
        '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' +
        esc(title) +
        '</title><style>' +
        '@page{size:A4 landscape;margin:12mm}' +
        'html,body{margin:0;padding:0}' +
        'body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;padding:12px}' +
        'h3{margin:0 0 8px;font-size:14px}' +
        'table{border-collapse:collapse;font-size:12px}' +
        'td,th{border:1px solid #999;padding:2px 6px;min-width:32px;white-space:pre-wrap;word-break:break-word}' +
        'th{background:#eee}' +
        '</style></head><body>';
      html += `<h3>${esc(title)}</h3><table>`;
      html += '<tr><th>#</th>';
      for (let c = 0; c < activeSheet.cols; c++) html += `<th>${esc(indexToColName(c))}</th>`;
      html += '</tr>';
      for (let r = 0; r < activeSheet.rows; r++) {
        let hasContent = false;
        const tds: string[] = [];
        for (let c = 0; c < activeSheet.cols; c++) {
          const cell = activeSheet.cells[`${r},${c}`];
          const st = cell?.s;
          const text = esc(formatStyled(values[`${r},${c}`], st).text);
          if (text !== '') hasContent = true;
          const css = [
            st?.b ? 'font-weight:700' : '',
            st?.i ? 'font-style:italic' : '',
            st?.u ? 'text-decoration:underline' : '',
            st?.color ? `color:${st.color}` : '',
            st?.bg ? `background:${st.bg}` : '',
            st?.align ? `text-align:${st.align}` : '',
          ]
            .filter(Boolean)
            .join(';');
          tds.push(`<td style="${css}">${text}</td>`);
        }
        if (hasContent) html += `<tr><th>${r + 1}</th>${tds.join('')}</tr>`;
      }
      html += '</table></body></html>';

      // 用隐藏 iframe 打印：不调用 window.open —— 规避浏览器弹窗拦截，
      // 也规避 Electron 主进程 setWindowOpenHandler 对空 URL 的 deny/异常。
      const iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.cssText =
        'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
      document.body.appendChild(iframe);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        try {
          iframe.remove();
        } catch {
          /* ignore */
        }
      };

      const doc = iframe.contentDocument;
      if (!doc) {
        cleanup();
        showToast('当前环境不支持打印，可改用「导出 CSV」');
        return;
      }
      doc.open();
      doc.write(html);
      doc.close();

      setTimeout(() => {
        const w = iframe.contentWindow;
        if (!w) {
          cleanup();
          showToast('当前环境不支持打印，可改用「导出 CSV」');
          return;
        }
        try {
          w.addEventListener('afterprint', cleanup, { once: true });
          w.focus();
          w.print();
          // 兜底：部分环境不触发 afterprint，60s 后强制清理
          setTimeout(cleanup, 60000);
        } catch (err) {
          cleanup();
          showToast(
            '打印失败：' + (err instanceof Error ? err.message : String(err)) + '，可改用「导出 CSV」',
          );
        }
      }, 60);
    } catch (err) {
      showToast(
        '打印失败：' + (err instanceof Error ? err.message : String(err)) + '，可改用「导出 CSV」',
      );
    }
  };

  // ============ 工作表操作 ============
  const onAddSheet = () => {
    const s = createSheet(`Sheet${activeWb!.sheets.length + 1}`);
    patchActiveWorkbook((wb) => ({ ...wb, sheets: [...wb.sheets, s] }));
    setActiveSheetId(s.id);
  };
  const onRenameSheet = (id: string, name: string) =>
    patchActiveWorkbook((wb) => ({ ...wb, sheets: wb.sheets.map((s) => (s.id === id ? { ...s, name } : s)) }));
  const onDeleteSheet = (id: string) => {
    if (!activeWb || activeWb.sheets.length <= 1) return;
    pushHistory();
    const sheets = activeWb.sheets.filter((s) => s.id !== id);
    commit(workbooks.map((w) => (w.id === activeWb.id ? { ...w, sheets, updatedAt: nowIso() } : w)));
    if (activeSheetId === id) setActiveSheetId(sheets[0].id);
  };

  // ============ 实验区操作 ============
  const onNewWorkbook = (name: string) => {
    const ts = nowIso();
    const wb: Workbook = { id: uid(), name, createdAt: ts, updatedAt: ts, sheets: [createSheet('Sheet1')] };
    commitH([...workbooks, wb]);
    setActiveWbId(wb.id);
    setActiveSheetId(wb.sheets[0].id);
  };
  const onRenameWorkbook = (id: string, name: string) =>
    commitH(workbooks.map((w) => (w.id === id ? { ...w, name, updatedAt: nowIso() } : w)));
  const onDeleteWorkbook = (id: string) => {
    const next = workbooks.filter((w) => w.id !== id);
    commitH(next);
    if (activeWbId === id) {
      setActiveWbId(next[0]?.id ?? null);
      setActiveSheetId(next[0]?.sheets[0]?.id ?? null);
    }
  };

  // ============ 多维视图 ============
  const onUpdateViews = (views: LabView[]) => patchActiveSheet((s) => ({ ...s, views }));

  // ============ 关联项跳转 ============
  const onJump = (toSheetName: string, toCellKey: string) => {
    if (!activeWb) return;
    const target = activeWb.sheets.find((s) => s.name === toSheetName);
    if (!target) return;
    setActiveSheetId(target.id);
    const [r, c] = toCellKey.split(',').map((x) => parseInt(x, 10));
    setSel(pointSelection(r, c));
    setEditing(null);
  };

  // ============ 右键菜单 ============
  const menuItems: MenuItem[] = useMemo(() => {
    const hasRg = !!sel && !!activeSheet && !!normRange(sel, activeSheet.rows, activeSheet.cols);
    return [
      { label: '复制', shortcut: 'Ctrl+C', disabled: !hasRg, onClick: () => doCopy(false) },
      { label: '剪切', shortcut: 'Ctrl+X', disabled: !hasRg || effReadOnly, onClick: () => doCopy(true) },
      { label: '粘贴', shortcut: 'Ctrl+V', disabled: effReadOnly, onClick: () => { void doPaste(); } },
      { separator: true },
      { label: '清除内容', shortcut: 'Delete', disabled: !hasRg || effReadOnly, onClick: doClear },
      { label: '清除格式', disabled: !hasRg || effReadOnly, onClick: doClearFormatting },
      { separator: true },
      { label: '插入行', disabled: effReadOnly || !hasRg || (activeSheet?.rows ?? 0) >= MAX_ROWS, title: '在选区首行前插入一行', onClick: doInsertRow },
      { label: '插入列', disabled: effReadOnly || !hasRg || (activeSheet?.cols ?? 0) >= MAX_COLS, title: '在选区首列前插入一列', onClick: doInsertCol },
      { label: '删除行', danger: true, disabled: effReadOnly || !sel?.fullRows, title: '需先点击行号选择整行；公式引用不会自动调整', onClick: doDeleteRows },
      { label: '删除列', danger: true, disabled: effReadOnly || !sel?.fullCols, title: '需先点击列头选择整列；公式引用不会自动调整', onClick: doDeleteCols },
      { separator: true },
      { label: '全选', shortcut: 'Ctrl+A', onClick: onSelectAll },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, activeSheet, effReadOnly, values]);

  // ============ Ribbon ============
  const ribbonState: RibbonState = {
    activeStyle,
    showGrid: activeSheet?.showGrid !== false,
    frozenRow: !!activeSheet?.frozen?.row,
    frozenCol: !!activeSheet?.frozen?.col,
    showFormulas: !!activeSheet?.showFormulas,
    zoom: activeSheet?.zoom ?? 100,
    highlightOn: isHighlightOn(activeSheet?.highlightRowCol),
    highlightColor: resolveHighlightColor(activeSheet?.highlightColor).key,
    locked: !!activeSheet?.locked,
    canUndo: undoStack.current.length > 0,
    canRedo: redoStack.current.length > 0,
    hasSelection: !!sel && !!activeSheet,
    fullRowsSelected: !!sel?.fullRows,
    fullColsSelected: !!sel?.fullCols,
  };
  const ribbonActions: RibbonActions = {
    copy: doCopy,
    paste: () => { void doPaste(); },
    clearContents: doClear,
    clearFormatting: doClearFormatting,
    selectAll: onSelectAll,
    toggleBold: () => toggleStyle('b'),
    toggleItalic: () => toggleStyle('i'),
    toggleUnderline: () => toggleStyle('u'),
    setFontSize: (px) => applyStyle({ fs: px }),
    setColor: (color) => applyStyle({ color: color ?? undefined }),
    setBg: (color) => applyStyle({ bg: color ?? undefined }),
    setAlign: (a) => applyStyle({ align: a }),
    setNumFmt: (f: NumFmt | null) => applyStyle({ numFmt: (f ?? undefined) as CellStyle['numFmt'] }),
    insertRow: doInsertRow,
    insertCol: doInsertCol,
    deleteRow: doDeleteRows,
    deleteCol: doDeleteCols,
    addSheet: onAddSheet,
    sort: doSort,
    dedupe: doDedupe,
    showFilters: () => setRightTab('view'),
    autoSum: doAutoSum,
    insertFunction: doInsertFunction,
    toggleShowFormulas: doToggleShowFormulas,
    editNote: doEditNote,
    removeNote: doRemoveNote,
    toggleLock: doToggleLock,
    toggleGrid: doToggleGrid,
    toggleFreeze: doToggleFreeze,
    setZoom: doSetZoom,
    toggleHighlight: doToggleHighlight,
    setHighlightColor: doSetHighlightColor,
    exportCsv: doExportCsv,
    print: doPrint,
    undo,
    redo,
  };

  // 图形制作子模块：独立整页布局（表格状态仍留在本组件 state 中，切回不丢失）
  if (mode === 'diagram') {
    return <DiagramStudio readOnly={readOnly} modeTabs={<ModeTabs mode={mode} onChange={setMode} />} />;
  }

  return (
    <div className="flex h-full bg-background overflow-hidden">
      {/* 左侧实验区列表 */}
      <aside className="w-52 shrink-0 border-r border-border bg-card">
        <WorkbookSidebar
          workbooks={workbooks}
          activeWbId={activeWbId}
          readOnly={readOnly}
          onSelect={(id) => { setActiveWbId(id); const wb = workbooks.find((w) => w.id === id); setActiveSheetId(wb?.sheets[0]?.id ?? null); }}
          onNew={onNewWorkbook}
          onRename={onRenameWorkbook}
          onDelete={onDeleteWorkbook}
        />
      </aside>

      {/* 中部主区 */}
      <main className="flex-1 min-w-0 flex flex-col">
        {/* 页头 */}
        <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-border bg-gradient-to-r from-success to-success">
          <FlaskConical className="size-5 text-white" />
          <h3 className="text-sm font-semibold text-white">项目实验室</h3>
          <span className="text-xs text-white/85 bg-white/15 px-2 py-0.5 rounded">
            实验区 · 多维表格 · 公式内核
          </span>
          <ModeTabs mode={mode} onChange={setMode} />
          {readOnly && (
            <span className="flex items-center gap-1 text-xs text-white/90 bg-white/15 px-2 py-0.5 rounded">
              <Lock className="size-3" /> 只读
            </span>
          )}
          {!readOnly && activeSheet?.locked && (
            <span className="flex items-center gap-1 text-xs text-white/90 bg-white/15 px-2 py-0.5 rounded">
              <Lock className="size-3" /> 工作表已保护
            </span>
          )}
          <span className="ml-auto text-xs text-white/80">
            {activeWb ? `${activeWb.name}` : '未选择实验区'}
          </span>
        </div>

        {/* 工具栏 */}
        {activeSheet && (
          <div className="p-2 pb-0">
            <Ribbon state={ribbonState} actions={ribbonActions} readOnly={effReadOnly} />
          </div>
        )}

        {/* 公式栏 */}
        <div className="p-2">
          <FormulaBar
            selected={focus}
            raw={focus && activeSheet ? activeSheet.cells[`${focus.r},${focus.c}`]?.v ?? '' : ''}
            readOnly={effReadOnly}
            onSubmit={onFormulaSubmit}
          />
        </div>

        {/* 工作表标签 */}
        {activeWb && activeSheet && (
          <SheetTabs
            sheets={activeWb.sheets}
            activeSheetId={activeSheet.id}
            readOnly={effReadOnly}
            onSelect={setActiveSheetId}
            onAdd={onAddSheet}
            onRename={onRenameSheet}
            onDelete={onDeleteSheet}
          />
        )}

        {/* 表格 */}
        <div className="flex-1 min-h-0 p-2 relative">
          {activeSheet ? (
            <Grid
              sheet={activeSheet}
              values={values}
              sel={sel}
              editing={editing}
              editValue={editValue}
              editSelectAll={editSelectAll}
              readOnly={effReadOnly}
              showGrid={activeSheet.showGrid !== false}
              frozenRow={!!activeSheet.frozen?.row}
              frozenCol={!!activeSheet.frozen?.col}
              zoom={activeSheet.zoom ?? 100}
              showFormulas={!!activeSheet.showFormulas}
              highlightRowCol={isHighlightOn(activeSheet.highlightRowCol)}
              highlightColor={resolveHighlightColor(activeSheet.highlightColor).key}
              onSelect={onSelect}
              onExtend={onExtend}
              onSelectRows={onSelectRows}
              onSelectCols={onSelectCols}
              onOpenMenu={(x, y) => setMenu({ x, y })}
              onStartEdit={onStartEdit}
              onEditChange={setEditValue}
              onCommitEdit={onCommitEdit}
              onCancelEdit={onCancelEdit}
              onMove={onMove}
              onExtendMove={onExtendMove}
              onCopy={doCopy}
              onPasteText={onPasteText}
              onPaste={() => { void doPaste(); }}
              onClear={doClear}
              onSelectAll={onSelectAll}
              onAddRow={onAddRow}
              onAddCol={onAddCol}
            />
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-muted-foreground">
              请先在左侧新建或选择一个实验区
            </div>
          )}

          {/* 轻提示 */}
          {toast && (
            <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-md bg-popover border border-border shadow-lg text-xs text-foreground">
              {toast}
            </div>
          )}
        </div>
      </main>

      {/* 右侧面板：多维视图 / 关联项 */}
      <aside className="w-80 shrink-0 border-l border-border bg-card flex flex-col">
        <div className="shrink-0 flex border-b border-border">
          <button
            onClick={() => setRightTab('view')}
            className={[
              'flex-1 flex items-center justify-center gap-1 py-2 text-xs',
              rightTab === 'view' ? 'bg-primary/10 text-foreground font-medium border-b-2 border-primary' : 'text-muted-foreground hover:bg-muted',
            ].join(' ')}
          >
            <Eye className="size-3.5" /> 多维视图
          </button>
          <button
            onClick={() => setRightTab('link')}
            className={[
              'flex-1 flex items-center justify-center gap-1 py-2 text-xs',
              rightTab === 'link' ? 'bg-primary/10 text-foreground font-medium border-b-2 border-primary' : 'text-muted-foreground hover:bg-muted',
            ].join(' ')}
          >
            <Link2 className="size-3.5" /> 关联项
          </button>
        </div>
        <div className="flex-1 min-h-0">
          {rightTab === 'view' && activeSheet ? (
            <LabViewPanel
              sheet={activeSheet}
              values={values}
              readOnly={effReadOnly}
              onUpdateViews={onUpdateViews}
            />
          ) : rightTab === 'link' && activeWb ? (
            <LinkPanel workbook={activeWb} onJump={onJump} />
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-muted-foreground px-4 text-center">
              请先选择实验区与工作表
            </div>
          )}
        </div>
      </aside>

      {/* 右键菜单 */}
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}

/**
 * 子模块切换（表格 / 图形制作）
 * 用于项目实验室页头；在图形制作模式下由 DiagramStudio 渲染在同一标题栏内，
 * 保证两个模块的切换入口位置一致。
 */
function ModeTabs({ mode, onChange }: { mode: LabMode; onChange(m: LabMode): void }) {
  const item = (key: LabMode, label: string) => (
    <button
      key={key}
      type="button"
      role="tab"
      aria-selected={mode === key}
      onClick={() => onChange(key)}
      className={[
        'px-2 py-0.5 rounded text-2xs transition-colors',
        mode === key ? 'bg-card text-success font-medium' : 'text-white/85 hover:bg-white/20',
      ].join(' ')}
    >
      {label}
    </button>
  );
  return (
    <div className="flex items-center gap-0.5 rounded bg-black/10 p-0.5" role="tablist" aria-label="项目实验室子模块">
      {item('sheet', '表格')}
      {item('diagram', '图形制作')}
    </div>
  );
}
