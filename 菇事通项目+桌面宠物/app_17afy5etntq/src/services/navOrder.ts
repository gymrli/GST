/**
 * 侧边栏功能模块手动排序（2026-11-29 新增）
 *
 * 用户口径：
 *  - 侧边栏各分组内的功能模块可手动调整顺序；
 *  - 排序结果要「记住」（本地持久化），并随备份包导出/导入一起走。
 *
 * 存储：
 *  - localStorage 全局 key `nav_order_v1`（与阶段计件设置同口径，换设备登录后可同步）；
 *  - 结构：{ version: 1, groups: { [groupId]: itemKey[] } }。
 */

export const NAV_ORDER_KEY = 'nav_order_v1';

export interface NavOrderState {
  version: 1;
  /** 分组 id → 该组功能模块 key 的顺序 */
  groups: Record<string, string[]>;
  /** 一级功能模块（分组）的显示顺序（2026-12-07 长按拖拽排序新增） */
  groupOrder?: string[];
}

const EMPTY_ORDER: NavOrderState = { version: 1, groups: {}, groupOrder: [] };

function normalize(raw: unknown): NavOrderState {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_ORDER, groups: {}, groupOrder: [] };
  const src = raw as { version?: unknown; groups?: unknown; groupOrder?: unknown };
  const groups: Record<string, string[]> = {};
  if (src.groups && typeof src.groups === 'object') {
    for (const [groupId, list] of Object.entries(src.groups as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      groups[groupId] = list.filter((k): k is string => typeof k === 'string' && !!k);
    }
  }
  const groupOrder = Array.isArray(src.groupOrder)
    ? src.groupOrder.filter((k): k is string => typeof k === 'string' && !!k)
    : [];
  return { version: 1, groups, groupOrder };
}

/** 读取排序记忆（损坏/不存在时返回空排序） */
export function loadNavOrder(): NavOrderState {
  try {
    const raw = localStorage.getItem(NAV_ORDER_KEY);
    if (!raw) return { ...EMPTY_ORDER, groups: {} };
    return normalize(JSON.parse(raw));
  } catch {
    return { ...EMPTY_ORDER, groups: {} };
  }
}

/** 保存排序记忆 */
export function saveNavOrder(state: NavOrderState): void {
  try {
    localStorage.setItem(NAV_ORDER_KEY, JSON.stringify(normalize(state)));
  } catch {
    /* localStorage 不可用（隐私模式/配额满）时静默失败，不阻塞侧边栏使用 */
  }
}

/** 清空排序记忆，恢复默认顺序 */
export function clearNavOrder(): void {
  try {
    localStorage.removeItem(NAV_ORDER_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * 按记忆排序一组条目；记忆里没有的（新增模块）保持原相对顺序追加在末尾，
 * 保证任何情况下都不会丢功能项。
 */
export function sortByNavOrder<T extends { key: string }>(items: T[], order: string[] | undefined): T[] {
  if (!order || order.length === 0) return items;
  const rank = new Map<string, number>();
  order.forEach((key, index) => rank.set(key, index));
  return items
    .map((item, index) => ({ item, index, rank: rank.has(item.key) ? rank.get(item.key)! : Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map((entry) => entry.item);
}

/** 按记忆排序一级分组；记忆里没有的新分组保持原相对顺序追加在末尾 */
export function sortGroupsByNavOrder<T extends { groupId: string }>(
  groups: T[],
  order: string[] | undefined,
): T[] {
  if (!order || order.length === 0) return groups;
  const rank = new Map<string, number>();
  order.forEach((groupId, index) => rank.set(groupId, index));
  return groups
    .map((group, index) => ({
      group,
      index,
      rank: rank.has(group.groupId) ? rank.get(group.groupId)! : Number.MAX_SAFE_INTEGER,
    }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map((entry) => entry.group);
}
