/**
 * 项目实验室 —— 网格交互工具集（2026-10-16 工具栏迭代）
 *
 * 包含：选区模型与归一化、TSV 解析/生成、系统剪贴板读写（含非安全上下文回退）、
 *       行列插入/删除（单元格位移）、选区排序/去重、带样式的显示格式化。
 * 纯函数为主，便于单测；不引入第三方依赖。
 */

import {
  formatDisplayValue,
  type CellStyle,
  type EvaluatedCell,
  type LabCell,
} from '@/services/projectLab/formulaEngine';
import type { Sheet } from '@/services/projectLabStore';

// ============================================================
// 选区模型
// ============================================================

export interface GridSelection {
  anchor: { r: number; c: number };
  focus: { r: number; c: number };
  /** 整行选择（跨全部列，复制/删除行时使用） */
  fullRows: boolean;
  /** 整列选择（跨全部行） */
  fullCols: boolean;
}

export const MAX_ROWS = 200;
export const MAX_COLS = 26;

export function pointSelection(r: number, c: number): GridSelection {
  return { anchor: { r, c }, focus: { r, c }, fullRows: false, fullCols: false };
}

/** 归一化为矩形（fullRows/fullCols 展开到整表边界） */
export function normRange(sel: GridSelection | null, rows: number, cols: number) {
  if (!sel) return null;
  const r1 = Math.min(sel.anchor.r, sel.focus.r);
  const r2 = Math.max(sel.anchor.r, sel.focus.r);
  const c1 = Math.min(sel.anchor.c, sel.focus.c);
  const c2 = Math.max(sel.anchor.c, sel.focus.c);
  return {
    r1: sel.fullCols ? 0 : Math.max(0, r1),
    r2: sel.fullCols ? rows - 1 : Math.min(rows - 1, r2),
    c1: sel.fullRows ? 0 : Math.max(0, c1),
    c2: sel.fullRows ? cols - 1 : Math.min(cols - 1, c2),
  };
}

export function inRange(r: number, c: number, rg: ReturnType<typeof normRange>): boolean {
  if (!rg) return false;
  return r >= rg.r1 && r <= rg.r2 && c >= rg.c1 && c <= rg.c2;
}

// ============================================================
// 剪贴板（系统级，含非安全上下文回退）
// ============================================================

export async function writeClipboardText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* 回退 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function readClipboardText(): Promise<string | null> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    /* 回退 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    const ok = document.execCommand('paste');
    const v = ta.value;
    document.body.removeChild(ta);
    return ok ? v : null;
  } catch {
    return null;
  }
}

// ============================================================
// TSV（与 Excel / WPS 剪贴板互通）
// ============================================================

/** 解析外部 TSV 文本：\t 拆列、换行拆行；忽略末尾多余空行（Excel 复制自带），保留中间空行 */
export function parseTSV(text: string): string[][] {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines.map((l) => l.split('\t'));
}

export function buildTSV(rows: string[][]): string {
  return rows.map((r) => r.join('\t')).join('\n');
}

// ============================================================
// 行列插入 / 删除（单元格位移；公式引用不做自动调整，与菜单提示一致）
// ============================================================

function shiftKey(key: string, axis: 'r' | 'c', at: number, delta: number, cap: number): string | null {
  const [r, c] = key.split(',').map((x) => parseInt(x, 10));
  const v = axis === 'r' ? r : c;
  if (v < at) return key;
  const nv = v + delta;
  if (nv < 0 || nv >= cap) return null; // 位移出界的单元格丢弃
  return axis === 'r' ? `${nv},${c}` : `${r},${nv}`;
}

/** 在 at 行前插入 count 行；超出行数上限或无法插入时返回 null */
export function insertRows(sheet: Sheet, at: number, count = 1): Sheet | null {
  if (count <= 0 || sheet.rows + count > MAX_ROWS) return null;
  const cells: Record<string, LabCell> = {};
  for (const [k, v] of Object.entries(sheet.cells)) {
    const nk = shiftKey(k, 'r', at, count, MAX_ROWS);
    if (nk) cells[nk] = v;
  }
  return { ...sheet, cells, rows: sheet.rows + count };
}

/** 在 at 列前插入 count 列 */
export function insertCols(sheet: Sheet, at: number, count = 1): Sheet | null {
  if (count <= 0 || sheet.cols + count > MAX_COLS) return null;
  const cells: Record<string, LabCell> = {};
  for (const [k, v] of Object.entries(sheet.cells)) {
    const nk = shiftKey(k, 'c', at, count, MAX_COLS);
    if (nk) cells[nk] = v;
  }
  return { ...sheet, cells, cols: sheet.cols + count };
}

/** 删除 [r1, r1+span-1] 行（最少保留 1 行） */
export function deleteRows(sheet: Sheet, r1: number, span: number): Sheet {
  const eff = Math.min(span, sheet.rows - r1, sheet.rows - 1);
  if (eff <= 0) return sheet;
  const cells: Record<string, LabCell> = {};
  for (const [k, v] of Object.entries(sheet.cells)) {
    const [r, c] = k.split(',').map((x) => parseInt(x, 10));
    if (r >= r1 && r < r1 + eff) continue;
    const nr = r >= r1 + eff ? r - eff : r;
    cells[`${nr},${c}`] = v;
  }
  return { ...sheet, cells, rows: sheet.rows - eff };
}

/** 删除 [c1, c1+span-1] 列（最少保留 1 列） */
export function deleteCols(sheet: Sheet, c1: number, span: number): Sheet {
  const eff = Math.min(span, sheet.cols - c1, sheet.cols - 1);
  if (eff <= 0) return sheet;
  const cells: Record<string, LabCell> = {};
  for (const [k, v] of Object.entries(sheet.cells)) {
    const [r, c] = k.split(',').map((x) => parseInt(x, 10));
    if (c >= c1 && c < c1 + eff) continue;
    const nc = c >= c1 + eff ? c - eff : c;
    cells[`${r},${nc}`] = v;
  }
  return { ...sheet, cells, cols: sheet.cols - eff };
}

// ============================================================
// 选区排序 / 去重
// ============================================================

function cellOf(sheet: Sheet, r: number, c: number): LabCell | undefined {
  return sheet.cells[`${r},${c}`];
}

/**
 * 选区内按 col 列排序（仅交换选区列范围内的单元格，选区外不动——与 Excel 选区排序语义一致）。
 * 数值按数值比较、文本按 localeCompare、空值排最后。
 */
export function sortRange(sheet: Sheet, r1: number, r2: number, c1: number, c2: number, col: number, asc: boolean): Sheet {
  const rowCount = r2 - r1 + 1;
  if (rowCount < 2) return sheet;
  const idx = Array.from({ length: rowCount }, (_, i) => i);
  const valOf = (row: number): { num: number | null; str: string; empty: boolean } => {
    const cell = cellOf(sheet, r1 + row, col);
    if (!cell || cell.v === '') return { num: null, str: '', empty: true };
    const n = Number(cell.v);
    if (cell.v !== '' && !isNaN(n) && !cell.v.startsWith('=')) return { num: n, str: cell.v, empty: false };
    return { num: null, str: cell.v, empty: false };
  };
  idx.sort((a, b) => {
    const va = valOf(a);
    const vb = valOf(b);
    if (va.empty && vb.empty) return 0;
    if (va.empty) return 1; // 空值恒排最后（与升降序无关）
    if (vb.empty) return -1;
    let cmp: number;
    if (va.num != null && vb.num != null) cmp = va.num - vb.num;
    else cmp = va.str.localeCompare(vb.str, 'zh-CN');
    return asc ? cmp : -cmp;
  });
  const cells = { ...sheet.cells };
  for (let c = c1; c <= c2; c++) {
    const colCells = idx.map((i) => cellOf(sheet, r1 + i, c));
    for (let i = 0; i < rowCount; i++) {
      const key = `${r1 + i},${c}`;
      const src = colCells[i];
      if (src) cells[key] = src;
      else delete cells[key];
    }
  }
  return { ...sheet, cells };
}

/** 选区内按整行内容去重（保留首次出现，后续重复行内容清空并上移补位——仅选区列范围） */
export function dedupeRange(sheet: Sheet, r1: number, r2: number, c1: number, c2: number): Sheet {
  const seen = new Set<string>();
  const keep: number[] = [];
  for (let r = r1; r <= r2; r++) {
    const sig = Array.from({ length: c2 - c1 + 1 }, (_, i) => cellOf(sheet, r, c1 + i)?.v ?? '').join('\u0001');
    if (seen.has(sig)) continue;
    seen.add(sig);
    keep.push(r);
  }
  if (keep.length === r2 - r1 + 1) return sheet;
  const cells = { ...sheet.cells };
  // 选区列范围内按 keep 顺序重排；超出 keep 数量的行清空
  for (let c = c1; c <= c2; c++) {
    const colCells = keep.map((r) => cellOf(sheet, r, c));
    for (let i = 0; i < r2 - r1 + 1; i++) {
      const key = `${r1 + i},${c}`;
      const src = colCells[i];
      if (src) cells[key] = src;
      else delete cells[key];
    }
  }
  return { ...sheet, cells };
}

// ============================================================
// 显示格式化（带单元格样式）
// ============================================================

function withSep(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 按样式格式化求值结果；无样式/非数字/错误时回退 formatDisplayValue */
export function formatStyled(
  ev: EvaluatedCell | undefined,
  style: CellStyle | undefined,
): { text: string; isError: boolean } {
  const base = formatDisplayValue(ev);
  if (!ev || base.isError || typeof ev.v !== 'number' || !style?.numFmt || style.numFmt === 'general') return base;
  const n = ev.v;
  switch (style.numFmt) {
    case 'percent':
      return { text: `${(n * 100).toFixed(2).replace(/\.?0+$/, '')}%`, isError: false };
    case 'currency':
      return { text: `¥${withSep(n.toFixed(2))}`, isError: false };
    case 'number':
      return { text: withSep(n.toFixed(2)), isError: false };
    case 'text':
      return { text: String(ev.v), isError: false };
    default:
      return base;
  }
}

/** 清除选区内的样式/批注（保留值） */
export function clearFormatting(sheet: Sheet, r1: number, r2: number, c1: number, c2: number): Sheet {
  const cells = { ...sheet.cells };
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const key = `${r},${c}`;
      const cell = cells[key];
      if (cell && (cell.s || cell.note)) {
        const next: LabCell = { v: cell.v };
        cells[key] = next;
      }
    }
  }
  return { ...sheet, cells };
}

/** 对选区内每个单元格应用样式补丁（合并既有样式） */
export function applyStyleToRange(
  sheet: Sheet,
  r1: number,
  r2: number,
  c1: number,
  c2: number,
  patch: CellStyle | null, // null = 清除样式
  clearNotes = false,
): Sheet {
  const cells = { ...sheet.cells };
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const key = `${r},${c}`;
      const cell = cells[key];
      if (!cell && !patch && !clearNotes) continue;
      const base: LabCell = cell ? { ...cell } : { v: '' };
      if (patch) base.s = { ...(base.s ?? {}), ...patch };
      else if (patch === null) delete base.s;
      if (clearNotes) delete base.note;
      if (!cell && !base.s && !base.note) continue; // 空格且无样式变化则不落盘
      cells[key] = base;
    }
  }
  return { ...sheet, cells };
}
