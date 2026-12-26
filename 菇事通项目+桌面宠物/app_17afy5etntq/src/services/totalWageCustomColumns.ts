/**
 * 总工资核算「自定义列」—— 2026-10-14 增量（需求 4②）
 *
 * 用户需求：总工资核算新增可自定义列（列名自定义、数值逐人录入）。
 * 用户确认口径（2026-10-14）：
 *   - 自定义列默认可自由新增 / 删除 / 改名；
 *   - **默认不计入「鹿茸菇合计工资」**，需在列设置里手动勾选「计入合计」后才参与加减。
 *
 * 存储（localStorage，user 作用域）：
 *   - total_wage_custom_columns     自定义列定义（列名 / 是否计入合计）→ 设置项，随服务器快照同步
 *   - total_wage_custom_col_values  { [YYYY-M]: { [姓名]: { [colId]: number } } } → 用户逐格录入的数据，
 *                                   登记 isSettings 并加入本地优先合并白名单
 */

import { getUserScopedKey } from './userScopedStorage';

/** 存储键 */
export const WAGE_CUSTOM_COLUMNS_KEY = 'total_wage_custom_columns';
export const WAGE_CUSTOM_COL_VALUES_KEY = 'total_wage_custom_col_values';

/** 自定义列 id 前缀（与静态列 id 空间隔离） */
export const WAGE_CUSTOM_COL_PREFIX = 'custom:';

/** 自定义列定义 */
export interface IWageCustomColumn {
  /** 列 id（不含前缀） */
  id: string;
  /** 列名 */
  name: string;
  /** 是否计入「鹿茸菇合计工资」（默认 false） */
  includeInTotal: boolean;
  /** 计入方式：false = 加项（默认），true = 减项（从鹿茸菇合计工资中扣减） */
  subtract?: boolean;
}

/** 数值表：{ [YYYY-M]: { [姓名]: { [colId]: number } } } */
export type WageCustomValueStore = Record<string, Record<string, Record<string, number>>>;

/** 生成自定义列 id */
export function createWageCustomColumnId(): string {
  return `wc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/** 组装为表格列 id */
export function toWageCustomColumnId(id: string): string {
  return `${WAGE_CUSTOM_COL_PREFIX}${id}`;
}

/** 是否为自定义列 id */
export function isWageCustomColumnId(columnId: string): boolean {
  return columnId.startsWith(WAGE_CUSTOM_COL_PREFIX);
}

/** 从表格列 id 反解自定义列 id */
export function parseWageCustomColumnId(columnId: string): string {
  return isWageCustomColumnId(columnId) ? columnId.slice(WAGE_CUSTOM_COL_PREFIX.length) : '';
}

/** 加载自定义列定义（坏数据静默降级） */
export function loadWageCustomColumns(): IWageCustomColumn[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(WAGE_CUSTOM_COLUMNS_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: IWageCustomColumn[] = [];
    const seen = new Set<string>();
    for (const it of parsed) {
      if (!it || typeof it !== 'object') continue;
      const obj = it as Record<string, unknown>;
      const id = typeof obj.id === 'string' && obj.id ? obj.id : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '自定义列',
        includeInTotal: obj.includeInTotal === true,
        subtract: obj.subtract === true,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** 保存自定义列定义 */
export function saveWageCustomColumns(cols: IWageCustomColumn[]): void {
  try {
    localStorage.setItem(getUserScopedKey(WAGE_CUSTOM_COLUMNS_KEY), JSON.stringify(cols));
  } catch { /* ignore */ }
}

/** 加载自定义列数值表 */
export function loadWageCustomColValues(): WageCustomValueStore {
  try {
    const raw = localStorage.getItem(getUserScopedKey(WAGE_CUSTOM_COL_VALUES_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: WageCustomValueStore = {};
    for (const [mk, byName] of Object.entries(parsed as Record<string, unknown>)) {
      if (!byName || typeof byName !== 'object') continue;
      const map: Record<string, Record<string, number>> = {};
      for (const [name, cols] of Object.entries(byName as Record<string, unknown>)) {
        if (!cols || typeof cols !== 'object') continue;
        const inner: Record<string, number> = {};
        for (const [colId, v] of Object.entries(cols as Record<string, unknown>)) {
          if (typeof v === 'number' && Number.isFinite(v)) inner[colId] = v;
        }
        map[name] = inner;
      }
      out[mk] = map;
    }
    return out;
  } catch {
    return {};
  }
}

/** 保存自定义列数值表 */
export function saveWageCustomColValues(v: WageCustomValueStore): void {
  try {
    localStorage.setItem(getUserScopedKey(WAGE_CUSTOM_COL_VALUES_KEY), JSON.stringify(v));
  } catch { /* ignore */ }
}

/** 取某人某月某自定义列的值（缺失归 0） */
export function getWageCustomValue(
  store: WageCustomValueStore,
  monthKey: string,
  name: string,
  colId: string,
): number {
  const v = store[monthKey]?.[name]?.[colId];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 写入某人某月某自定义列的值（不可变更新，返回新 store） */
export function setWageCustomValue(
  store: WageCustomValueStore,
  monthKey: string,
  name: string,
  colId: string,
  value: number,
): WageCustomValueStore {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const byMonth = store[monthKey] || {};
  const byName = byMonth[name] || {};
  return {
    ...store,
    [monthKey]: {
      ...byMonth,
      [name]: { ...byName, [colId]: safe },
    },
  };
}

/**
 * 2026-12-21：系统内置「本月绩效合计」列名
 *
 * 同名自定义列已由系统只读计算列（管理/满勤/计件/节假日绩效之和 − 绩效考核扣除）替代：
 * 不再显示、不再参与「计入合计」，避免与内置列重复。
 */
export const MONTHLY_PERF_TOTAL_COL_NAME = '本月绩效合计';

/** 去掉列名结尾的单位括号（如「本月绩效合计（元）」→「本月绩效合计」） */
function stripTrailingUnit(name: string): string {
  return String(name ?? '').trim().replace(/[（(]\s*[^（）()]*\s*[）)]$/, '').trim();
}

/** 是否是被系统内置「本月绩效合计」替代的同名自定义列 */
export function isMonthlyPerfTotalCustomColumn(col: Pick<IWageCustomColumn, 'name'>): boolean {
  return stripTrailingUnit(col?.name ?? '') === MONTHLY_PERF_TOTAL_COL_NAME;
}

/** 过滤掉已由系统内置列替代的「本月绩效合计」自定义列（其余保持不变） */
export function activeWageCustomColumns(cols: IWageCustomColumn[]): IWageCustomColumn[] {
  return (cols ?? []).filter(c => !isMonthlyPerfTotalCustomColumn(c));
}

/** 收集某月所有「计入合计」的自定义列值（按姓名），按加/减项求和 */
export function sumIncludedCustomColumns(
  cols: IWageCustomColumn[],
  store: WageCustomValueStore,
  monthKey: string,
  name: string,
): number {
  let sum = 0;
  for (const c of cols) {
    if (!c.includeInTotal) continue;
    if (isMonthlyPerfTotalCustomColumn(c)) continue;
    const v = getWageCustomValue(store, monthKey, name, c.id);
    sum += c.subtract ? -v : v;
  }
  return Number(sum.toFixed(2));
}
