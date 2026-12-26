/**
 * 干菇每日烘干产量（手动录入）—— 2026-12-12 新增
 *
 * 背景：看板「生产数据统计」新增「干菇数据」卡，但烘干产量暂时没有系统数据源，
 * 先由用户按天手工录入六类干菇重量（kg），等有数据来源后再换成自动取数。
 *
 * 存储：按用户隔离的 localStorage（`mogu_u{uid}_dry_output_daily`），
 *       形状为 { 'YYYY-MM-DD': { aGrade, aSmall, bGrade, cGrade, broken, other } }。
 *       已登记进备份清单（本地优先合并），换设备「下载数据」不会冲掉本机录入。
 *
 * 变更通知：写入后 dispatch `mogu-dry-output-change` 并 bumpDataRevision()，
 *          看板卡片与独立窗口据此刷新。
 */

import { getUserScopedKey } from './userScopedStorage';
import { bumpDataRevision } from './dataRevision';

/** 基础存储 key（实际读写走 getUserScopedKey） */
export const DRY_OUTPUT_BASE_KEY = 'dry_output_daily';

/** 变更事件名（看板监听后重算合计） */
export const DRY_OUTPUT_CHANGE_EVENT = 'mogu-dry-output-change';

/** 六类干菇等级（表头顺序即此顺序） */
export type DryGradeKey = 'aGrade' | 'aSmall' | 'bGrade' | 'cGrade' | 'broken' | 'other';

export interface IDryGradeColumn {
  key: DryGradeKey;
  label: string;
  /** 单位固定 kg */
  unit: 'kg';
}

export const DRY_GRADE_COLUMNS: IDryGradeColumn[] = [
  { key: 'aGrade', label: 'A级干菇', unit: 'kg' },
  { key: 'aSmall', label: 'A级小菇', unit: 'kg' },
  { key: 'bGrade', label: 'B级干菇', unit: 'kg' },
  { key: 'cGrade', label: 'C级统菇', unit: 'kg' },
  { key: 'broken', label: '碎菇', unit: 'kg' },
  { key: 'other', label: '其他入库', unit: 'kg' },
];

/** 单日六类干菇重量（kg） */
export type IDryOutputRow = Record<DryGradeKey, number>;

/** 日期（YYYY-MM-DD）→ 单日产量 */
export type DryOutputMap = Record<string, IDryOutputRow>;

const EMPTY_ROW: IDryOutputRow = {
  aGrade: 0,
  aSmall: 0,
  bGrade: 0,
  cGrade: 0,
  broken: 0,
  other: 0,
};

/** 空行（避免多处重复构造，且防止调用方误改同一对象） */
export function emptyDryRow(): IDryOutputRow {
  return { ...EMPTY_ROW };
}

/** 日期键（YYYY-MM-DD） */
export function dryDateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 数字清洗：负数 / NaN → 0，保留两位小数 */
function num(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100) / 100;
}

/** 规范化一行（容错历史 / 脏数据） */
function normalizeRow(raw: unknown): IDryOutputRow {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    aGrade: num(r.aGrade),
    aSmall: num(r.aSmall),
    bGrade: num(r.bGrade),
    cGrade: num(r.cGrade),
    broken: num(r.broken),
    other: num(r.other),
  };
}

/** 读取全部录入（日期 → 单日产量），无数据返回空对象 */
export function loadDryOutputs(): DryOutputMap {
  try {
    const raw = localStorage.getItem(getUserScopedKey(DRY_OUTPUT_BASE_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: DryOutputMap = {};
    for (const [date, row] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const normalized = normalizeRow(row);
      // 全 0 的行不占空间
      if (Object.values(normalized).some((v) => v > 0)) out[date] = normalized;
    }
    return out;
  } catch {
    return {};
  }
}

/** 覆盖保存全部录入（一般内部使用） */
export function saveDryOutputs(map: DryOutputMap): void {
  try {
    localStorage.setItem(getUserScopedKey(DRY_OUTPUT_BASE_KEY), JSON.stringify(map));
  } catch {
    /* 配额不足等异常：不抛出，界面自行提示 */
  }
  bumpDataRevision();
  try {
    window.dispatchEvent(new Event(DRY_OUTPUT_CHANGE_EVENT));
  } catch {
    /* SSR / 测试环境无 window */
  }
}

/**
 * 写单个日期的一格（其余等级保留原值）
 *
 * @param date  YYYY-MM-DD
 * @param grade 干菇等级
 * @param value 重量 kg（<=0 视为清空该格）
 */
export function setDryOutputCell(date: string, grade: DryGradeKey, value: number): DryOutputMap {
  const map = loadDryOutputs();
  const row: IDryOutputRow = { ...(map[date] || emptyDryRow()), [grade]: num(value) };
  if (Object.values(row).some((v) => v > 0)) map[date] = row;
  else delete map[date];
  saveDryOutputs(map);
  return map;
}

/** 汇总某天的六类合计 */
export function sumDryRow(row: IDryOutputRow | undefined): number {
  if (!row) return 0;
  return Math.round(DRY_GRADE_COLUMNS.reduce((s, c) => s + (row[c.key] || 0), 0) * 100) / 100;
}

/**
 * 汇总一个日期区间的干菇总重（kg）
 *
 * @param from / to YYYY-MM-DD（含首尾）
 */
export function sumDryOutputInRange(map: DryOutputMap, from: string, to: string): number {
  let total = 0;
  for (const [date, row] of Object.entries(map)) {
    if (date < from || date > to) continue;
    total += sumDryRow(row);
  }
  return Math.round(total * 100) / 100;
}

/** 某月各等级列合计（供录入表单底部合计行） */
export function sumDryGradesForMonth(
  map: DryOutputMap,
  year: number,
  month: number,
): IDryOutputRow {
  const prefix = `${year}-${String(month).padStart(2, '0')}-`;
  const total = emptyDryRow();
  for (const [date, row] of Object.entries(map)) {
    if (!date.startsWith(prefix)) continue;
    for (const c of DRY_GRADE_COLUMNS) total[c.key] += row[c.key] || 0;
  }
  for (const c of DRY_GRADE_COLUMNS) total[c.key] = Math.round(total[c.key] * 100) / 100;
  return total;
}

/**
 * 区间内六类干菇的分级合计（2026-12-15 需求 1：看板「周A级率」）
 *
 * @param from / to YYYY-MM-DD（含首尾）
 */
export interface IDryRangeSums {
  /** A级干菇（kg） */
  aGrade: number;
  /** A级小菇（kg） */
  aSmall: number;
  /** B级干菇（kg） */
  bGrade: number;
  /** C级统菇（kg） */
  cGrade: number;
  /** 碎菇（kg） */
  broken: number;
  /** 其他入库（kg） */
  other: number;
  /** 六类合计（kg） */
  total: number;
  /** A级合计（kg）= A级干菇 + A级小菇（用户口径：周A级率含 A级小菇） */
  aTotal: number;
}

export function sumDryGradesInRange(map: DryOutputMap, from: string, to: string): IDryRangeSums {
  const sums: IDryRangeSums = {
    aGrade: 0, aSmall: 0, bGrade: 0, cGrade: 0, broken: 0, other: 0, total: 0, aTotal: 0,
  };
  for (const [date, row] of Object.entries(map)) {
    if (date < from || date > to) continue;
    for (const c of DRY_GRADE_COLUMNS) sums[c.key] += row[c.key] || 0;
  }
  for (const c of DRY_GRADE_COLUMNS) sums[c.key] = Math.round(sums[c.key] * 100) / 100;
  sums.total = Math.round(
    (sums.aGrade + sums.aSmall + sums.bGrade + sums.cGrade + sums.broken + sums.other) * 100,
  ) / 100;
  sums.aTotal = Math.round((sums.aGrade + sums.aSmall) * 100) / 100;
  return sums;
}
