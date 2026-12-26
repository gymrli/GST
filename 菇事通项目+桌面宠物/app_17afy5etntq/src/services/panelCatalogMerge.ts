/**
 * 面板目录合并（纯逻辑模块：不含 React hook / 组件依赖，仅从 lucide-react 引入
 * 纯图标组件用于 ITEM_ICONS 注册表与默认兜底 Circle；可被 Node 直接 import 单测；
 * 若需真正零依赖单测，可改为注入图标实现）
 *
 * 语义（硬要求，防丢项）：
 *   - 以本地 baseGroups（Layout 的完整 NAV_GROUPS）为【基底】，保证后端目录不全 /
 *     离线 / 401 / 空响应时「一个模块都不少」；
 *   - 后端目录命中的项 → 覆盖 label、并按【后端顺序】排序；
 *   - **分组名称例外（2026-11-12）**：组名一律取本地 baseGroups，不被后端旧标签覆盖，
 *     保证代码里改名后（如「双孢菇数据分析 / 功能试验室」）不会被服务端存量数据盖回旧名；
 *   - 后端目录里本地没有的 key → 忽略（本地无图标 / 路由，渲染不了）；
 *   - 本地有、后端没有的组 / 项 → 追加保留。
 *   - 图标取自本地注册表 ITEM_ICONS（按 item key，源自 baseGroups 的 icon），
 *     未命中 → 默认图标 Circle。
 */

import { Circle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { NavGroupId } from './rolePermissions';
import type { PanelCatalogGroup } from './panelCatalog';

/** 导航项（结构同 Layout 的 NAV_GROUPS.items 元素） */
export interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
  /**
   * 2026-12-08：三级子项 / 快捷入口的跳转地址
   *
   * 合并远端目录时必须原样带过去，否则「数据分析 → 看板分析」会退化成普通项、
   * 「生产耗材」会跳到不存在的 `/purchase-production`。
   */
  children?: { key: string; label: string; icon: LucideIcon }[];
  to?: string;
}

/** 导航分组（结构同 Layout 的 NAV_GROUPS 元素） */
export interface NavGroup {
  groupId: NavGroupId;
  label: string;
  iconSrc?: string;
  items: NavItem[];
}

/** item key → 本地图标注册表（ITEM_ICONS） */
function buildIconRegistry(base: NavGroup[]): Map<string, LucideIcon> {
  const map = new Map<string, LucideIcon>();
  for (const g of base) {
    for (const it of g.items) {
      if (!map.has(it.key)) map.set(it.key, it.icon);
    }
  }
  return map;
}

/** item key → 本地默认 label */
function buildLabelRegistry(base: NavGroup[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const g of base) {
    for (const it of g.items) {
      if (!map.has(it.key)) map.set(it.key, it.label);
    }
  }
  return map;
}

/**
 * 以本地 base 为基底，叠加后端目录（顺序 + label）。
 * 后端命中的项覆盖 label / 顺序；后端未覆盖的本地组与项一律追加保留（绝不丢项）。
 * @param base 本地完整 NAV_GROUPS（基底 + 图标来源）
 * @param remote 后端目录（可能为 null：离线 / 失败 / 未登录）
 */
export function mergePanelGroups(base: NavGroup[], remote: PanelCatalogGroup[] | null): NavGroup[] {
  if (!remote || remote.length === 0) return base;

  const icons = buildIconRegistry(base);
  const localLabels = buildLabelRegistry(base);
  const localGroupById = new Map<string, NavGroup>(base.map((g) => [g.groupId as string, g]));
  const localItemKeys = new Set<string>(localLabels.keys());
  // key → 本地原始项（用于带回 children / to 这些"非展示"字段）
  const localItemByKey = new Map<string, NavItem>();
  for (const g of base) {
    for (const it of g.items) {
      if (!localItemByKey.has(it.key)) localItemByKey.set(it.key, it);
    }
  }
  const iconOf = (key: string): LucideIcon => icons.get(key) ?? Circle;
  /** 把本地项的非展示字段（children / to）带进合并结果 */
  const carryOver = (key: string) => {
    const local = localItemByKey.get(key);
    return {
      ...(local?.children ? { children: local.children } : {}),
      ...(local?.to ? { to: local.to } : {}),
    };
  };

  const out: NavGroup[] = [];
  const usedGroups = new Set<string>();

  for (const rg of remote) {
    const lg = localGroupById.get(rg.groupId);
    if (!lg) continue; // 后端有、本地无的组 → 忽略（无图标 / 路由）
    usedGroups.add(rg.groupId);

    const usedItems = new Set<string>();
    const items: NavItem[] = [];
    // 后端项（按后端顺序）：仅保留本地已知 key
    for (const ri of rg.items) {
      if (!localItemKeys.has(ri.key) || usedItems.has(ri.key)) continue;
      usedItems.add(ri.key);
      items.push({
        key: ri.key,
        label: ri.label || localLabels.get(ri.key) || ri.key,
        icon: iconOf(ri.key),
        ...carryOver(ri.key),
      });
    }
    // 本地该组中后端未覆盖的项 → 追加（不丢项）
    for (const it of lg.items) {
      if (usedItems.has(it.key)) continue;
      usedItems.add(it.key);
      items.push({ key: it.key, label: it.label, icon: iconOf(it.key), ...carryOver(it.key) });
    }
    // 2026-11-12 口径：**分组名称以本地 NAV_GROUPS 为准**。
    // 原为 `rg.label || lg.label`（后端覆盖），但后端 panel_catalog 里仍存着旧组名
    // （如「综合分析1 / 综合分析2」），前端改名后会被服务端旧标签盖回去。
    // 组名属于产品固定命名（双孢菇数据分析 / 功能试验室），改由本地代码唯一决定；
    // 后端仍保留「分组顺序 + 组内项顺序 + 项标签」三项覆盖能力。
    out.push({ groupId: lg.groupId, label: lg.label, iconSrc: lg.iconSrc, items });
  }

  // 本地有、后端没有的组 → 追加（不丢组）
  for (const g of base) {
    if (usedGroups.has(g.groupId as string)) continue;
    out.push({
      groupId: g.groupId,
      label: g.label,
      iconSrc: g.iconSrc,
      items: g.items.map((it) => ({ key: it.key, label: it.label, icon: iconOf(it.key), ...carryOver(it.key) })),
    });
  }

  return out.length > 0 ? out : base; // 兜底：绝不返回空
}
