/**
 * 项目实验室 —— 多维视图聚合 & 跨表关联扫描（纯函数，无 React 依赖）
 *
 * computeView：对当前 Sheet 应用「筛选 → 分组 → 聚合（求和/均值/最值/计数）」，
 *   数据取自公式求值后的结果（EvaluatedCell），聚合忽略错误格与非数值。
 *
 * scanLinks：扫描整本工作簿全部公式中的跨表引用，列出「来源表!单元格 → 目标表!单元格」，
 *   供关联项面板（LinkPanel）呈现「表单关联项」。
 */

import type { EvaluatedCell } from './formulaEngine';
import type { Workbook, Sheet, LabView, FilterOp, AggFn } from '../projectLabStore';
import { getCellRaw } from '../projectLabStore';

/** 单元格显示文本（错误取错误码，数字按引擎规则） */
export function cellDisplay(v: EvaluatedCell | undefined): string {
  if (!v) return '';
  if (v.err) return v.err;
  if (typeof v.v === 'number') return formatNum(v.v);
  if (typeof v.v === 'boolean') return v.v ? 'TRUE' : 'FALSE';
  return v.v;
}

function formatNum(n: number): string {
  if (Number.isInteger(n)) return String(n);
  let s = n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

/** 单元格数值（非数值 / 错误 → null） */
function cellNumber(v: EvaluatedCell | undefined): number | null {
  if (!v || v.err) return null;
  if (typeof v.v === 'number') return v.v;
  if (typeof v.v === 'boolean') return v.v ? 1 : 0;
  if (typeof v.v === 'string') {
    const n = Number(v.v);
    return isFinite(n) ? n : null;
  }
  return null;
}

function matchFilter(value: EvaluatedCell | undefined, op: FilterOp, target: string): boolean {
  const t = target;
  const num = cellNumber(value);
  const numTarget = Number(t);
  const hasNumTarget = t.trim() !== '' && isFinite(numTarget);
  // 数值比较优先（单元格为数值且目标可解析为数值）
  if (num !== null && hasNumTarget) {
    switch (op) {
      case 'eq': return num === numTarget;
      case 'ne': return num !== numTarget;
      case 'gt': return num > numTarget;
      case 'lt': return num < numTarget;
      case 'ge': return num >= numTarget;
      case 'le': return num <= numTarget;
      case 'contains': return formatNum(num).includes(t);
    }
  }
  // 文本 / 空值比较
  const text = (value?.err ? value.err : (value ? cellDisplay(value) : '')).toLowerCase();
  const tl = t.toLowerCase();
  switch (op) {
    case 'eq': return text === tl;
    case 'ne': return text !== tl;
    case 'contains': return text.includes(tl);
    case 'gt': return text > tl;
    case 'lt': return text < tl;
    case 'ge': return text >= tl;
    case 'le': return text <= tl;
  }
}

export interface GroupRow {
  key: string;
  count: number;
  aggs: { col: number; fn: AggFn; value: number | null }[];
}

export interface ViewResult {
  groups: GroupRow[];
  totals: { col: number; fn: AggFn; value: number | null }[];
  emptyGroups: boolean;
}

/** 对单表应用视图（筛选 + 分组 + 聚合），数据取自求值后的值 */
export function computeView(sheet: Sheet, values: Record<string, EvaluatedCell>, view: LabView): ViewResult {
  const rows = sheet.rows;
  const matching: number[] = [];
  for (let r = 0; r < rows; r++) {
    const cell = values[`${r},${view.groupCol}`] ?? undefined;
    // 筛选
    let ok = true;
    for (const f of view.filters) {
      const fv = values[`${r},${f.col}`] ?? undefined;
      if (!matchFilter(fv, f.op, f.value)) { ok = false; break; }
    }
    if (ok) matching.push(r);
  }

  // 分组
  const groupsMap = new Map<string, number[]>();
  for (const r of matching) {
    const key = cellDisplay(values[`${r},${view.groupCol}`] ?? undefined);
    const arr = groupsMap.get(key);
    if (arr) arr.push(r);
    else groupsMap.set(key, [r]);
  }

  const aggregate = (rowIdxs: number[]): { col: number; fn: AggFn; value: number | null }[] =>
    view.agg.map((a) => {
      const nums: number[] = [];
      let count = 0;
      for (const r of rowIdxs) {
        const v = values[`${r},${a.col}`] ?? undefined;
        if (v && !v.err) {
          if (a.fn === 'count') {
            if (typeof v.v !== 'string' || v.v !== '') count++;
          } else {
            const n = cellNumber(v);
            if (n !== null) nums.push(n);
          }
        }
      }
      let value: number | null = null;
      switch (a.fn) {
        case 'count': value = count; break;
        case 'sum': value = nums.length ? nums.reduce((s, x) => s + x, 0) : 0; break;
        case 'avg': value = nums.length ? nums.reduce((s, x) => s + x, 0) / nums.length : 0; break;
        case 'min': value = nums.length ? Math.min(...nums) : 0; break;
        case 'max': value = nums.length ? Math.max(...nums) : 0; break;
      }
      return { col: a.col, fn: a.fn, value };
    });

  const groups: GroupRow[] = Array.from(groupsMap.entries()).map(([key, idxs]) => ({
    key,
    count: idxs.length,
    aggs: aggregate(idxs),
  }));

  // 总计行 = 全部匹配行聚合
  const totals = aggregate(matching);

  return { groups, totals, emptyGroups: groups.length === 0 };
}

// ============================================================
// 跨表关联扫描
// ============================================================
const CROSS_REF = /(?:'([^']*)'|([A-Za-z_][A-Za-z0-9_一-龥]*))!([A-Za-z]+\d+)(?::([A-Za-z]+\d+))?/g;

export interface LinkEntry {
  fromSheet: string;
  fromCellRef: string; // 如 A1
  fromCellKey: string; // 如 "0,0"
  toSheet: string;
  toCellRef: string;
  toCellKey: string;
  formula: string;
}

function colRow(ref: string): { c: number; r: number } {
  const m = ref.match(/([A-Za-z]+)(\d+)/);
  if (!m) return { c: 0, r: 0 };
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  col -= 1;
  return { c: col, r: parseInt(m[2], 10) - 1 };
}

/** 扫描整本工作簿所有公式中的跨表引用 */
export function scanLinks(wb: Workbook): LinkEntry[] {
  const seen = new Set<string>();
  const out: LinkEntry[] = [];
  for (const sheet of wb.sheets) {
    for (const [key, cell] of Object.entries(sheet.cells)) {
      const raw = cell.v;
      if (!raw.startsWith('=')) continue;
      CROSS_REF.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = CROSS_REF.exec(raw)) !== null) {
        const toSheet = m[1] ?? m[2];
        const toRef = m[3];
        const toCell = colRow(toRef);
        const [fr, fc] = key.split(',').map((x) => parseInt(x, 10));
        const fromRef = `${String.fromCharCode(65 + fc)}${fr + 1}`;
        const dedup = `${sheet.name}|${key}|${toSheet}|${toRef}`;
        if (seen.has(dedup)) continue;
        seen.add(dedup);
        out.push({
          fromSheet: sheet.name,
          fromCellRef: fromRef,
          fromCellKey: key,
          toSheet,
          toCellRef: toRef,
          toCellKey: `${toCell.r},${toCell.c}`,
          formula: raw,
        });
      }
    }
  }
  return out;
}

/** 取得单元格原始输入（供公式栏 / 编辑用） */
export function rawOf(sheet: Sheet, r: number, c: number): string {
  return getCellRaw(sheet, r, c);
}
