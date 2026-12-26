/**
 * 总工资核算页：导出矩阵 + 导入按列名识别覆盖（2026-10-04 增量）
 *
 * 导出：表头 = 当前列配置（按显示列与顺序），保留三栏分组表头（两行 / 按连续同组分段合并），
 *       与行数据同源（同一份 TotalWageRow），保证「表头 = 当前列配置」。
 * 导入：按**列名**识别并覆盖 9 个人工列 + 核算方式；自动/计算列不参与。
 *       列识别容错：单位后缀（元/天/小时…）、全/半角括号、空格差异。
 *       旧模板命中（奖惩金额 / 加班小时 / 计时天数）→ 记录列名并提示「列已下线，未覆盖」。
 */

import type { TotalWageRow, TotalWageTotals, CalcMode } from './totalWageCalc';
import { COLUMN_GROUP_LABELS, type ITotalWageColumnDef } from './wageColumns';
import { MANUAL_COLUMN_IDS, type ManualColumnId } from './manualColumns';

/** 导出入参 */
export interface IExportArgs {
  year: number;
  month: number;
  rows: TotalWageRow[];
  /** 当前可见列（有序） */
  columns: ITotalWageColumnDef[];
  totals: TotalWageTotals;
}

/** 归一化表头：去空格（含全角）、全角括号 → 半角括号 */
export function normalizeHeader(h: string): string {
  return String(h ?? '')
    .replace(/[\s\u3000]/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .trim();
}

/**
 * 生成「列名匹配器」：先精确匹配（归一化后全等），再退化为唯一包含匹配；
 * 未命中返回 -1。容错单位后缀/全半角括号/空格。
 */
export function createColMatch(): (header: string[], ...aliases: string[]) => number {
  return (header, ...aliases) => {
    const norm = header.map(normalizeHeader);
    const al = aliases.map(normalizeHeader).filter(Boolean);
    for (const a of al) {
      const idx = norm.findIndex(h => h === a);
      if (idx >= 0) return idx;
    }
    for (const a of al) {
      const hits: number[] = [];
      norm.forEach((h, i) => { if (h && (h.includes(a) || a.includes(h))) hits.push(i); });
      if (hits.length === 1) return hits[0];
    }
    return -1;
  };
}

/** 9 个人工列导入别名（按精确度从高到低） */
const MANUAL_COL_ALIASES: Record<ManualColumnId, string[]> = {
  fullAttendanceBonus: ['满勤绩效（元）', '满勤绩效(元)', '满勤绩效'],
  pieceBonus: ['计件绩效（元）', '计件绩效(元)', '计件绩效'],
  holidayBonus: ['节假日绩效（元）', '节假日绩效(元)', '节假日绩效'],
  lingguTimedDays: ['鹿茸菇计时出勤（天）', '鹿茸菇计时出勤(天)', '鹿茸菇计时出勤'],
  lingguTimedHours: ['鹿茸菇计时（小时）', '鹿茸菇计时(小时)', '鹿茸菇计时小时'],
  lingguAttendPay: ['鹿茸菇出勤（元）', '鹿茸菇出勤(元)', '鹿茸菇出勤'],
  lingguTimedPay: ['鹿茸菇计时（元）', '鹿茸菇计时(元)', '鹿茸菇计时工资（元）', '鹿茸菇计时工资'],
  shuangbaoAttendDays: ['借调出勤（天）', '借调出勤(天)', '借调出勤天', '双孢菇出勤（天）', '双孢菇出勤(天)', '双孢菇出勤天'],
  shuangbaoAttendPay: ['借调出勤（元）', '借调出勤(元)', '双孢菇出勤（元）', '双孢菇出勤(元)'],
};

/** 旧模板列名（已下线）：命中即提示「列已下线，未覆盖」 */
const LEGACY_HEADER_KEYS = ['奖惩', '加班小时', '计时天数'];

/** 列是否数值型（导出时输出数字而非文本） */
function isNumericCol(col: ITotalWageColumnDef): boolean {
  return col.type !== 'text' && col.type !== 'edit-text';
}

/** 数字安全化 */
function safeNum(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** 按小数位四舍五入 */
function roundTo(v: number, decimals: number): number {
  return Number(safeNum(v).toFixed(decimals));
}

/**
 * 构建导出矩阵（表头两行 + 数据 + 合计行；列宽 + 分组表头合并）
 */
export function buildExportMatrix(a: IExportArgs): {
  fileName: string;
  sheetName: string;
  data: (string | number)[][];
  columns: { width: number }[];
  merges: { s: { r: number; c: number }; e: { r: number; c: number } }[];
} {
  const { year, month, rows, columns } = a;
  const colCount = columns.length;

  // 第 0 行：分组表头（按连续同组分段）
  const groupRow: string[] = Array(colCount).fill('');
  const merges: { s: { r: number; c: number }; e: { r: number; c: number } }[] = [];
  let start = 0;
  while (start < colCount) {
    const g = columns[start].group;
    let end = start;
    while (end + 1 < colCount && columns[end + 1].group === g) end += 1;
    groupRow[start] = COLUMN_GROUP_LABELS[g];
    if (end > start) merges.push({ s: { r: 0, c: start }, e: { r: 0, c: end } });
    start = end + 1;
  }

  // 第 1 行：列名
  const headerRow: string[] = columns.map(c => c.label);

  // 数据行
  const body: (string | number)[][] = rows.map(row =>
    columns.map(col => {
      const v = col.get(row);
      if (isNumericCol(col)) {
        return Number.isFinite(Number(v)) ? Number(v) : 0;
      }
      return v;
    }),
  );

  // 合计行
  const totalsRow: (string | number)[] = columns.map(col => {
    if (col.id === 'name') return `合计（${rows.length} 人）`;
    if (col.id === 'seq') return '';
    if (col.id === 'hourlyRate') return roundTo(a.totals.hourlyRateTotal, 2);
    if (!isNumericCol(col)) return '';
    const sum = rows.reduce((s, r) => {
      // 2026-12-05：按天去重的产量列合计取 `totalGet`（与页面合计行同口径），
      // 否则导出会把「5 人各 59208」加成 296040。
      if (col.totalGet) return s + safeNum(col.totalGet(r));
      const v = col.get(r);
      return s + (Number.isFinite(Number(v)) ? Number(v) : 0);
    }, 0);
    return roundTo(sum, col.decimals);
  });

  return {
    fileName: `${year}年${month}月总工资核算表.xlsx`,
    sheetName: '总工资核算',
    data: [groupRow, headerRow, ...body, totalsRow],
    columns: columns.map(c => ({ width: c.width ?? 12 })),
    merges,
  };
}

/** 导入结果 */
export interface IImportResult {
  modePatch: Record<string, CalcMode>;
  manualPatch: Partial<Record<ManualColumnId, Record<string, number>>>;
  appliedCount: number;
  unknownNames: string[];
  /** 命中旧列（奖惩金额/加班小时/计时天数 等）的表头名 */
  legacyColumnsDetected: string[];
}

const MODE_FROM_LABEL: Record<string, CalcMode> = {
  '计时': 'time', '计件': 'piece', '混合': 'mixed', '包月': 'monthly',
};

/**
 * 解析导入表格：按列名识别并生成覆盖补丁（9 个人工列 + 核算方式）。
 *
 * @param table 表格二维数组（第一行为表头）
 * @param knownNames 当前核算名单中的人员姓名集合
 * @param colMatch 列名匹配器（见 createColMatch）
 */
export function parseImportMatrix(
  table: unknown[][],
  knownNames: Set<string>,
  colMatch: (header: string[], ...aliases: string[]) => number,
): IImportResult | { error: string } {
  if (!Array.isArray(table) || table.length === 0) {
    return { error: '文件内容为空' };
  }
  // 表头行定位：本页导出为「两行表头」（第 0 行分组、第 1 行列名）；
  // 旧模板为单行列名。此处在前若干行中定位含「姓名」的表头行，兼容两种格式。
  const headerIdx = (() => {
    const scanMax = Math.min(table.length, 6);
    for (let i = 0; i < scanMax; i++) {
      const row = (table[i] || []).map(c => String(c ?? ''));
      if (colMatch(row, '姓名') >= 0) return i;
    }
    return -1;
  })();
  if (headerIdx < 0) {
    return { error: '未识别到「姓名」列，请使用本页导出的原表格修改后再上传' };
  }
  const header = (table[headerIdx] || []).map(c => String(c ?? ''));
  const colName = colMatch(header, '姓名');
  const colMode = colMatch(header, '核算方式', '计薪方式');

  const manualColIdx: Partial<Record<ManualColumnId, number>> = {};
  for (const id of MANUAL_COLUMN_IDS) {
    const idx = colMatch(header, ...MANUAL_COL_ALIASES[id]);
    if (idx >= 0) manualColIdx[id] = idx;
  }

  const legacyColumnsDetected: string[] = [];
  for (const h of header) {
    const nh = normalizeHeader(h);
    if (LEGACY_HEADER_KEYS.some(k => nh.includes(k))) legacyColumnsDetected.push(h.trim());
  }

  const recognizedCols = (colMode >= 0 ? 1 : 0) + Object.keys(manualColIdx).length;
  if (recognizedCols === 0) {
    return { error: '未识别到可覆盖的列（核算方式 / 9 个人工列），请使用本页导出的原表格' };
  }

  const modePatch: Record<string, CalcMode> = {};
  const manualPatch: Partial<Record<ManualColumnId, Record<string, number>>> = {};
  for (const id of MANUAL_COLUMN_IDS) manualPatch[id] = {};
  const unknownNames: string[] = [];
  let appliedCount = 0;

  for (let i = headerIdx + 1; i < table.length; i++) {
    const row = table[i];
    if (!row || row.length === 0) continue;
    const name = String(row[colName] ?? '').trim();
    if (!name) continue;
    // 跳过合计行（本页导出末行为合计，姓名列为「合计（N 人）」）
    if (name.startsWith('合计')) continue;
    if (!knownNames.has(name)) {
      unknownNames.push(name);
      continue;
    }
    let touched = false;
    if (colMode >= 0) {
      const m = MODE_FROM_LABEL[String(row[colMode] ?? '').trim()];
      if (m) { modePatch[name] = m; touched = true; }
    }
    for (const id of MANUAL_COLUMN_IDS) {
      const idx = manualColIdx[id];
      if (idx === undefined) continue;
      const raw = String(row[idx] ?? '').trim();
      if (raw === '') continue;
      const v = Number(raw);
      if (!Number.isFinite(v)) continue;
      (manualPatch[id] as Record<string, number>)[name] = Number(v.toFixed(4));
      touched = true;
    }
    if (touched) appliedCount += 1;
  }

  return { modePatch, manualPatch, appliedCount, unknownNames, legacyColumnsDetected };
}
