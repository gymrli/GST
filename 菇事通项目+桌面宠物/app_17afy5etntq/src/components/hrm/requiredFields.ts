/**
 * HRM「自行勾选必填项」通用校验
 *
 * 2026-10-17 新增：表头设置里的必填由用户自行勾选（见 ColumnConfigDialog 的
 * allowToggleRequired），录入弹窗不再硬编码「哪几个字段必填」，改为按列配置动态校验。
 *
 * 取值口径：
 *   - 默认列 → 直接取记录上的同名字段（`record[key]`）
 *   - 自定义列（isCustom）→ 取 `record.customValues[key]`
 *
 * 空值口径：`undefined / null / 空字符串 / 纯空白` 都算未填。
 * 布尔、数字等有默认值的字段（是否转正、年龄）只要有值就算通过。
 */

import type { ColumnConfig } from './ColumnConfigDialog';

/** 不能用来自定义必填的列：序号是派生列（按下标算）， disability 列不可编辑 */
const SKIP_KEYS = new Set(['index']);

/** 取某条记录在某列上的原始值 */
export function getColumnValue(record: Record<string, any>, key: string, isCustom?: boolean): unknown {
  if (isCustom) {
    return (record?.customValues || {})[key];
  }
  return record?.[key];
}

/** 该值是否算「已填写」 */
export function isValueFilled(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return String(value).trim() !== '';
}

/**
 * 从列配置里筛出真正要校验的必填列
 *
 * 排除：非必填、disabled（序号）、以及隐藏列
 * —— 隐藏列必然没有填写入口，校验它只会把录入卡死
 * （表头设置里隐藏一列时也会同步取消它的必填，这里是双保险）。
 */
export function getRequiredColumns(columns: ColumnConfig[]): ColumnConfig[] {
  return columns.filter((c) => c.required && !c.disabled && c.visible && !SKIP_KEYS.has(c.key));
}

/**
 * 校验一条记录是否满足所有必填列
 *
 * @returns null 表示全部通过；否则返回第一个缺失列的 label（弹窗直接 toast 提示）
 */
export function findMissingRequiredColumn<T extends Record<string, any>>(
  record: T,
  columns: ColumnConfig[]
): string | null {
  for (const col of getRequiredColumns(columns)) {
    const value = getColumnValue(record, col.key, col.isCustom);
    if (!isValueFilled(value)) {
      return col.label || col.key;
    }
  }
  return null;
}
