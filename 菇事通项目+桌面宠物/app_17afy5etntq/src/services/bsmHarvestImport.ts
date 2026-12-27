/**
 * 双孢菇产能数据 · 「每天采收数据」宽表解析（Excel 导入 / 粘贴共用）
 *
 * 兼容的宽表结构（与 11 月表一致）：
 *   第 1 行：各日期块的起始列上写日期（Excel 序列号，如 46327 = 2026-11-01）
 *   第 2 行：列名（姓名 / A切（kg） / 今日总产量 / …）
 *   第 3 行起：每人一行；A 列姓名
 *   表尾「合计 / 入库 / 相差」行会被跳过
 *
 * 解析原则：**只读数据、不改表**；识别不到的列跳过并计数，姓名匹配不到的进「未匹配名单」。
 */
import * as XLSX from 'xlsx';
import type { IBsmHarvestRecord, IBsmPieceRate } from '@/data/bsmPiecework';
import { bsmHarvestRecordId } from '@/data/bsmPiecework';
import { toYmd } from './bsmPieceworkCalc';
import type { IEmployee } from '@/data/personnel';

export interface IBsmHarvestImportResult {
  records: IBsmHarvestRecord[];
  /** 表里出现但员工档案里找不到的姓名 */
  unmatchedNames: string[];
  /** 识别到的日期（升序） */
  dates: string[];
  /** 未识别为计件品种/总产量而跳过的列数 */
  skippedColumns: number;
  /** 识别到的有效单元格数 */
  cellCount: number;
  totalKg: number;
  /** 致命错误（表头识别失败等）；非空时 records 为空 */
  error?: string;
}

/** 品种名归一：去空白、去「（kg）」后缀、全角括号转半角 */
export function normalizeRateName(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\uFF08\uFF09]/g, (m) => (m === '\uFF08' ? '(' : ')'))
    .replace(/[（(]\s*kg\s*[)）]/gi, '')
    .replace(/\s+/g, '')
    .trim();
}

/**
 * 表头列名 → 计件品种 id。
 *
 * Excel 表头与参数里的品种名不完全一致，实测有三类：
 *   1. 完全一致：`C切（kg）` → `C切`
 *   2. 表头是品种名前缀：`4.0B2（kg）` → `4.0B2（含B2切）`
 *   3. 表头是品种名的一部分：`B2切（kg）` → `4.0B2（含B2切）`（11 月表公式把 B2切 并入 4.0B2）
 * 匹配不到返回 null（该列会被跳过并计数，不会静默丢数据）。
 */
function matchRateId(rawName: string, rates: IBsmPieceRate[]): string | null {
  const n = normalizeRateName(rawName);
  if (!n) return null;
  const norm = rates.map((r) => ({ id: r.id, name: normalizeRateName(r.name) }));
  const exact = norm.find((r) => r.name === n);
  if (exact) return exact.id;
  const starts = norm.filter((r) => r.name.startsWith(n));
  if (starts.length > 0) return starts.sort((a, b) => a.name.length - b.name.length)[0].id;
  const contains = norm.filter((r) => r.name.includes(n));
  if (contains.length === 1) return contains[0].id;
  return null;
}

/** 把 2D 数组（sheet_to_json header:1）解析为每日采收记录 */
export function parseBsmHarvestAoa(
  aoa: unknown[][],
  employees: IEmployee[],
  rates: IBsmPieceRate[],
): IBsmHarvestImportResult {
  const empty: IBsmHarvestImportResult = {
    records: [],
    unmatchedNames: [],
    dates: [],
    skippedColumns: 0,
    cellCount: 0,
    totalKg: 0,
  };
  if (!Array.isArray(aoa) || aoa.length === 0) return { ...empty, error: '文件内容为空' };

  // 1) 找表头行（前 6 行内含「姓名」的行）
  let headerRowIdx = -1;
  let nameCol = -1;
  for (let r = 0; r < Math.min(aoa.length, 6); r += 1) {
    const row = aoa[r] || [];
    for (let c = 0; c < row.length; c += 1) {
      if (String(row[c] ?? '').trim() === '姓名') {
        headerRowIdx = r;
        nameCol = c;
        break;
      }
    }
    if (headerRowIdx >= 0) break;
  }
  if (headerRowIdx < 0 || nameCol < 0) {
    return { ...empty, error: '未找到「姓名」表头列，请确认导入的是「每天采收数据」宽表' };
  }

  // 2) 日期行：表头行的上一行（若有）；否则日期写在列名里
  const dateRow: unknown[] = headerRowIdx > 0 ? (aoa[headerRowIdx - 1] || []) : [];
  const headerRow: unknown[] = aoa[headerRowIdx] || [];

  // 3) 列 → 日期 / 品种
  const columns: Array<{ col: number; date: string; rateId: string }> = [];
  let skippedColumns = 0;
  let currentDate = '';
  const maxCols = Math.max(headerRow.length, dateRow.length);
  for (let c = nameCol + 1; c < maxCols; c += 1) {
    const dv = dateRow[c];
    if (dv !== '' && dv !== null && dv !== undefined) {
      const ymd = toYmd(dv);
      if (ymd) currentDate = ymd;
    }
    const rawName = normalizeRateName(headerRow[c]);
    if (!rawName) continue;
    // 总产量 / 金额列不导入
    if (rawName.includes('总产量') || rawName.includes('金额')) continue;
    const rateId = matchRateId(rawName, rates);
    if (!rateId) {
      skippedColumns += 1;
      continue;
    }
    // 日期：优先取日期行，其次从列名里找「YYYY-MM-DD」写法
    let date = currentDate;
    if (!date) {
      const m = /(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/.exec(rawName);
      if (m) date = toYmd(`${m[1]}-${m[2]}-${m[3]}`);
    }
    if (!date) {
      skippedColumns += 1;
      continue;
    }
    columns.push({ col: c, date, rateId });
  }
  if (columns.length === 0) {
    return { ...empty, skippedColumns, error: '未识别到「品种 + 日期」列，请检查表头是否为「A切（kg）」这类写法' };
  }

  // 4) 姓名 → 员工
  const empByName = new Map<string, string>();
  for (const e of employees) {
    const key = String(e.name || '').trim();
    if (key) empByName.set(key, e.id);
  }

  const byKey = new Map<string, IBsmHarvestRecord>();
  const unmatched = new Set<string>();
  const dates = new Set<string>();
  let cellCount = 0;
  let totalKg = 0;

  const SKIP_NAMES = new Set(['合计', '入库', '相差', '总计', '小计']);
  for (let r = headerRowIdx + 1; r < aoa.length; r += 1) {
    const row = aoa[r] || [];
    const name = String(row[nameCol] ?? '').trim();
    if (!name || SKIP_NAMES.has(name)) continue;
    const employeeId = empByName.get(name);
    if (!employeeId) {
      unmatched.add(name);
      continue;
    }
    for (const col of columns) {
      const raw = row[col.col];
      if (raw === '' || raw === null || raw === undefined) continue;
      const kg = Number(raw);
      if (!Number.isFinite(kg) || kg <= 0) continue;
      const id = bsmHarvestRecordId(employeeId, col.date);
      let rec = byKey.get(id);
      if (!rec) {
        rec = { id, employeeId, date: col.date, quantities: {} };
        byKey.set(id, rec);
      }
      rec.quantities[col.rateId] = (rec.quantities[col.rateId] || 0) + kg;
      cellCount += 1;
      totalKg += kg;
      dates.add(col.date);
    }
  }

  return {
    records: [...byKey.values()],
    unmatchedNames: [...unmatched],
    dates: [...dates].sort(),
    skippedColumns,
    cellCount,
    totalKg,
  };
}

/**
 * 从 xlsx 工作簿解析每日采收。
 *
 * 真实工作簿有 4 张表（参数 / 采菇工工资 / 每天采收数据 / 采菇工出勤），
 * 第一张不是采收表 —— 所以**遍历全部工作表**，取第一个能识别出「姓名 + 品种 + 日期」列的表；
 * 表名含「采收」的优先尝试（命中即用，避免误读其它表）。
 */
export function parseBsmHarvestWorkbook(
  workbook: XLSX.WorkBook,
  employees: IEmployee[],
  rates: IBsmPieceRate[],
): IBsmHarvestImportResult {
  const names = workbook.SheetNames || [];
  if (names.length === 0) {
    return {
      records: [],
      unmatchedNames: [],
      dates: [],
      skippedColumns: 0,
      cellCount: 0,
      totalKg: 0,
      error: '工作簿里没有工作表',
    };
  }

  // 表名含「采收」的排前面，其余按原顺序
  const ordered = [
    ...names.filter((n) => n.includes('采收')),
    ...names.filter((n) => !n.includes('采收')),
  ];

  let firstError: IBsmHarvestImportResult | null = null;
  for (const sheetName of ordered) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    // header:1 拿二维数组（保持原始列顺序与日期序列号）
    const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' }) as unknown[][];
    const result = parseBsmHarvestAoa(aoa, employees, rates);
    if (!result.error && result.records.length > 0) return result;
    if (!firstError && result.error) firstError = result;
  }

  return (
    firstError || {
      records: [],
      unmatchedNames: [],
      dates: [],
      skippedColumns: 0,
      cellCount: 0,
      totalKg: 0,
      error: '未在任何工作表中识别到「姓名 + 品种 + 日期」列（需要「每天采收数据」宽表）',
    }
  );
}

/** 粘贴文本（TSV）解析：按「姓名列 + 品种顺序」对齐 */
export function parseBsmHarvestPaste(
  text: string,
  employees: IEmployee[],
  rates: IBsmPieceRate[],
  date: string,
): { records: IBsmHarvestRecord[]; unmatchedNames: string[]; skippedRows: number } {
  const lines = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .filter((l) => l.trim() !== '');
  const empByName = new Map<string, string>();
  for (const e of employees) {
    const key = String(e.name || '').trim();
    if (key) empByName.set(key, e.id);
  }
  const rateIds = rates.map((r) => r.id);
  const byKey = new Map<string, IBsmHarvestRecord>();
  const unmatched = new Set<string>();
  let skippedRows = 0;

  lines.forEach((line, idx) => {
    const cells = line.split('\t').map((c) => c.trim());
    let employeeId: string | undefined;
    let start = 0;
    // 首列是姓名 → 按姓名匹配；否则按行序对齐
    if (cells[0] && empByName.has(cells[0])) {
      employeeId = empByName.get(cells[0]);
      start = 1;
    } else if (cells[0] && !/^-?\d+(\.\d+)?$/.test(cells[0])) {
      unmatched.add(cells[0]);
      return;
    } else {
      employeeId = employees[idx]?.id;
    }
    if (!employeeId) {
      skippedRows += 1;
      return;
    }
    const quantities: Record<string, number> = {};
    for (let i = start; i < cells.length; i += 1) {
      const rateId = rateIds[i - start];
      if (!rateId) break;
      const kg = Number(cells[i]);
      if (Number.isFinite(kg) && kg > 0) quantities[rateId] = kg;
    }
    if (Object.keys(quantities).length === 0) return;
    const id = bsmHarvestRecordId(employeeId, date);
    byKey.set(id, { id, employeeId, date, quantities });
  });

  return { records: [...byKey.values()], unmatchedNames: [...unmatched], skippedRows };
}
