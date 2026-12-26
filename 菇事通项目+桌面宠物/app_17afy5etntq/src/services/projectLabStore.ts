/**
 * 项目实验室 —— 数据模型与存储（用户作用域 localStorage）
 *
 * 数据契约（需求 §一）：
 *   Workbook（实验区 / 工作簿）：{ id, name, createdAt, updatedAt, sheets: Sheet[] }
 *   Sheet：{ id, name, rows, cols, cells: Record<"r,c", {v}>, views: LabView[] }
 *   LabView（多维视图）：{ id, name, groupCol, agg[], filters[] }
 *   LabAgg：{ col, fn }
 *   LabFilter：{ col, op, value }
 *
 * 存储：整本工作簿数组存一个用户作用域 key（project_lab_workbooks_v1），
 *       写入做 300ms debounce 并 bump updatedAt；每次写入派发
 *       'mogu-project-lab-change' 事件供页面响应。
 *
 * 不引入任何第三方依赖；uuid 优先用 crypto.randomUUID，降级到时间戳+随机串。
 */

import { getUserScopedKey } from './userScopedStorage';
import type { LabCell } from './projectLab/formulaEngine';
import type { HighlightColorKey } from './projectLab/highlight';

// ============================================================
// 类型
// ============================================================
export type AggFn = 'count' | 'sum' | 'avg' | 'min' | 'max';
export type FilterOp = 'eq' | 'ne' | 'gt' | 'lt' | 'ge' | 'le' | 'contains';

export interface LabAgg {
  col: number;
  fn: AggFn;
}

export interface LabFilter {
  col: number;
  op: FilterOp;
  value: string;
}

export interface LabView {
  id: string;
  name: string;
  groupCol: number;
  agg: LabAgg[];
  filters: LabFilter[];
}

export interface Sheet {
  id: string;
  name: string;
  rows: number;
  cols: number;
  cells: Record<string, LabCell>;
  views: LabView[];
  /** 视图选项（2026-10-16 工具栏迭代；可选，向后兼容） */
  frozen?: { row?: boolean; col?: boolean };   // 冻结首行 / 首列
  showGrid?: boolean;                           // 显示网格线（缺省 true）
  showFormulas?: boolean;                       // 显示公式而非计算值
  zoom?: number;                                // 缩放百分比（80–150，缺省 100）
  /** 高亮行列（2026-11-12）：高亮活动单元格所在行与列；**缺省开启**（false 才关闭） */
  highlightRowCol?: boolean;
  /** 高亮行列颜色：scarlet 猩红 / julan 菊兰（缺省） / lightgreen 浅绿 */
  highlightColor?: HighlightColorKey;
  locked?: boolean;                             // 保护工作表（true 时本表禁编辑）
}

export interface Workbook {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  sheets: Sheet[];
}

// ============================================================
// 常量
// ============================================================
export const STORAGE_KEY = 'project_lab_workbooks_v1';
export const DEFAULT_ROWS = 100;
export const DEFAULT_COLS = 18;
export const MAX_ROWS = 200;
export const MAX_COLS = 26;
export const PROJECT_LAB_CHANGE_EVENT = 'mogu-project-lab-change';

// ============================================================
// 工具
// ============================================================
export function uid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* ignore */ }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** 单元格坐标 → "r,c" 键（0 基） */
export function cellKey(r: number, c: number): string {
  return `${r},${c}`;
}

// ============================================================
// 低层读写
// ============================================================
function readAll(): Workbook[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(STORAGE_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Workbook[]) : [];
  } catch {
    return [];
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pending: Workbook[] | null = null;

function flush(): void {
  if (pending == null) return;
  try {
    localStorage.setItem(getUserScopedKey(STORAGE_KEY), JSON.stringify(pending));
  } catch { /* 配额/序列化失败忽略 */ }
  pending = null;
  try {
    window.dispatchEvent(new CustomEvent(PROJECT_LAB_CHANGE_EVENT));
  } catch { /* ignore */ }
}

/** 写入（debounce 300ms） */
function scheduleSave(wbs: Workbook[]): void {
  pending = wbs;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}

// ============================================================
// 对外 API
// ============================================================

/** 读取全部工作簿 */
export function loadWorkbooks(): Workbook[] {
  return readAll();
}

/** 直接写出全部工作簿（debounce） */
export function saveWorkbooks(wbs: Workbook[]): void {
  scheduleSave(wbs);
}

/** 新建空白工作簿（默认 1 个 Sheet），写入并返回 */
export function createWorkbook(name?: string): Workbook {
  const ts = nowIso();
  const wb: Workbook = {
    id: uid(),
    name: name?.trim() || '新建实验区',
    createdAt: ts,
    updatedAt: ts,
    sheets: [createSheet('Sheet1')],
  };
  const all = readAll();
  all.push(wb);
  scheduleSave(all);
  return wb;
}

/** 新建空白表 */
export function createSheet(name?: string): Sheet {
  return {
    id: uid(),
    name: name?.trim() || 'Sheet1',
    rows: DEFAULT_ROWS,
    cols: DEFAULT_COLS,
    cells: {},
    views: [],
  };
}

/** 写入 / 更新单个工作簿（bump updatedAt） */
export function upsertWorkbook(wb: Workbook): void {
  const all = readAll();
  const idx = all.findIndex((w) => w.id === wb.id);
  const next = { ...wb, updatedAt: nowIso() };
  if (idx >= 0) all[idx] = next;
  else all.push(next);
  scheduleSave(all);
}

/** 删除工作簿 */
export function deleteWorkbook(id: string): void {
  const all = readAll().filter((w) => w.id !== id);
  scheduleSave(all);
}

/** 立即把内存中的全部工作簿落盘（绕过 debounce，用于卸载/切换前） */
export function flushProjectLab(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  flush();
}

// ============================================================
// 单元格 / 表 纯函数辅助（不触碰存储，由页面组合后调用 saveWorkbooks）
// ============================================================

/** 读取单元格原始输入（缺失返回 ''） */
export function getCellRaw(sheet: Sheet, r: number, c: number): string {
  return sheet.cells[cellKey(r, c)]?.v ?? '';
}

/** 写入单元格原始输入（返回新 Sheet，不可变更新；空串则删除该格） */
export function setCellRaw(sheet: Sheet, r: number, c: number, v: string): Sheet {
  const key = cellKey(r, c);
  const cells = { ...sheet.cells };
  const trimmed = v;
  if (trimmed === '' || trimmed == null) {
    delete cells[key];
  } else {
    cells[key] = { v: trimmed };
  }
  return { ...sheet, cells };
}

/** 把整本工作簿转成「表名 → 单元格映射」供公式引擎求值 */
export function workbookToCellMap(wb: Workbook): Record<string, Record<string, LabCell>> {
  const map: Record<string, Record<string, LabCell>> = {};
  for (const s of wb.sheets) {
    map[s.name] = s.cells;
  }
  return map;
}
