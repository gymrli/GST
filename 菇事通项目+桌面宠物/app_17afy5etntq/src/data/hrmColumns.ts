/**
 * HRM「员工管理 / 意向人才库」表头设置持久化
 *
 * 2026-10-17 新增：这两个页面的表头设置此前只存在组件 state 里，
 * 刷新即回默认（用户提出的问题）。现改为落 localStorage（user 作用域），
 * 随上传/下载同步；两个 key 已在 userScopedStorage / userDataBackup 登记。
 *
 * 存储内容（精简，只存必要字段）：
 *   [{ key, label, visible, required?, isCustom? }]
 * 列宽、disabled 等由页面里的 DEFAULT_COLUMNS 提供，不落库
 * （这样后续改默认列宽时，用户既有配置自动跟着升级）。
 *
 * required（2026-10-17 起）：允许用户在表头设置里自行勾选必填项，故必须持久化。
 * 但为了不牺牲「默认值升级」能力，**只写与默认值不同的那部分**：
 *   - 未改过的列 → 不写 required → 以后调整默认必填，用户配置自动跟随升级；
 *   - 用户手动改过 → 写 `required` → 永久保留用户意愿。
 */

import { getUserScopedKey } from '@/services/userScopedStorage';
import type { ColumnConfig } from '@/components/hrm/ColumnConfigDialog';

/** 员工管理表头设置 key（user 作用域） */
export const HRM_EMPLOYEE_COLUMNS_KEY = 'hrm_employee_columns';
/** 意向人才库表头设置 key（user 作用域） */
export const HRM_TALENT_COLUMNS_KEY = 'hrm_talent_columns';

/** 默认配置副本（每次返回新对象，避免调用方改到模块常量） */
export function getDefaultHrmColumns(defaults: ColumnConfig[]): ColumnConfig[] {
  return defaults.map((c) => ({ ...c }));
}

/**
 * 加载表头配置
 *
 * 容错口径（升级友好，与人员信息页保持一致）：
 *   - 无存储 / 坏数据 / 解析失败 → 回退默认
 *   - 存储里的顺序 = 用户拖动后的顺序（保留）
 *   - 存储里的列名 = 用户改过的名字（取存储值）
 *   - required：存过就取存储值（用户自行勾选的必填），没存过取默认值
 *   - unknown key 且非自定义列（历史遗留/下线列）→ 丢弃
 *   - 自定义列（isCustom）→ 保留（允许用户自己增列）
 *   - 默认定义里有、存储里没有（新版本新增列）→ 追加到末尾
 *   - disabled 列（序号）→ 强制可见
 */
export function loadHrmColumns(storageKey: string, defaults: ColumnConfig[]): ColumnConfig[] {
  const fallback = getDefaultHrmColumns(defaults);
  try {
    const raw = localStorage.getItem(getUserScopedKey(storageKey));
    if (!raw) return fallback;

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return fallback;

    const defaultByKey = new Map(defaults.map((c) => [c.key, c]));
    const usedKeys = new Set<string>();
    const result: ColumnConfig[] = [];

    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const key = String((item as any).key ?? '').trim();
      if (!key || usedKeys.has(key)) continue;

      const def = defaultByKey.get(key);
      const storedLabel = String((item as any).label ?? '').trim();
      const storedVisible = (item as any).visible !== false;
      const storedRequired = typeof (item as any).required === 'boolean'
        ? (item as any).required
        : undefined;

      if (def) {
        usedKeys.add(key);
        result.push({
          ...def,
          label: storedLabel || def.label,
          visible: def.disabled ? true : storedVisible,
          // 用户没改过 required 时沿用默认定义（便于后续默认值升级）
          required: storedRequired === undefined ? def.required : storedRequired,
        });
        continue;
      }

      // 非默认列：仅保留用户自己新增的自定义列
      if ((item as any).isCustom) {
        usedKeys.add(key);
        result.push({
          key,
          label: storedLabel || key,
          required: storedRequired ?? false,
          visible: storedVisible,
          isCustom: true,
        });
      }
    }

    // 补全存储中缺失的默认列（新版本新增的列）
    for (const def of defaults) {
      if (!usedKeys.has(def.key)) result.push({ ...def });
    }

    return result.length > 0 ? result : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 保存表头配置（disabled 列强制可见；required 只写与默认值不同的项）
 *
 * @param defaults 页面默认列定义（DEFAULT_COLUMNS）。传了才会做 required 差分写入，
 *                 不传则把当前 required 全部落库（旧行为）。
 */
export function saveHrmColumns(
  storageKey: string,
  columns: ColumnConfig[],
  defaults?: ColumnConfig[]
): void {
  try {
    const defaultRequired = defaults
      ? new Map(defaults.map((c) => [c.key, c.required]))
      : null;

    const safe = columns.map((c) => {
      const base: Record<string, unknown> = {
        key: c.key,
        label: (c.label || '').trim(),
        visible: c.disabled ? true : c.visible !== false,
      };
      // 必填：与默认不同才写库，让「未改过的列」跟随后续默认升级
      const defReq = defaultRequired ? defaultRequired.get(c.key) : undefined;
      const changedByUser = defaultRequired ? defReq !== !!c.required : true;
      if (changedByUser) base.required = !!c.required;
      if (c.isCustom) base.isCustom = true;
      return base;
    });

    localStorage.setItem(getUserScopedKey(storageKey), JSON.stringify(safe));
  } catch {
    /* 存不下不影响本页使用 */
  }
}

/** 重置为默认配置（同时清掉存储，保证刷新后仍是默认） */
export function resetHrmColumns(storageKey: string, defaults: ColumnConfig[]): ColumnConfig[] {
  try {
    localStorage.removeItem(getUserScopedKey(storageKey));
  } catch {
    /* ignore */
  }
  return getDefaultHrmColumns(defaults);
}
