/**
 * 侧边栏面板目录 Hook：后端目录（GET /api/auth/panel-catalog）叠加本地 NAV_GROUPS
 *
 * 合并语义（硬要求，防丢项）见 panelCatalogMerge.mergePanelGroups：
 *   - 以传入的 baseGroups（Layout 的完整 NAV_GROUPS）为基底，保证后端目录不全 /
 *     离线 / 401 / 空响应时「一个模块都不少」；
 *   - 后端目录命中的项 → 覆盖 label、按后端顺序排序；本地有、后端没有的组/项 → 追加保留；
 *   - 后端目录里本地没有的 key → 忽略（本地无图标 / 路由，渲染不了）。
 *
 * 返回 { groups, source }：source='remote' 表示已叠加后端目录，'local' 表示纯本地兜底。
 * 只要 baseGroups 非空，groups 绝不会为空数组（侧边栏永不空白）。
 */

import { useEffect, useMemo, useState } from 'react';
import {
  fetchPanelCatalog,
  readCachedPanelCatalog,
  type PanelCatalogClient,
  type PanelCatalogGroup,
} from '@/services/panelCatalog';
import { mergePanelGroups, type NavGroup } from '@/services/panelCatalogMerge';
import { useUserSession } from '@/hooks/useUserSession';

export type { NavGroup, NavItem } from '@/services/panelCatalogMerge';

export interface UsePanelCatalogResult {
  groups: NavGroup[];
  source: 'remote' | 'local';
}

/**
 * @param baseGroups Layout 的完整 NAV_GROUPS（本地基底 + 图标来源）
 * @param client 客户端类型（web / desktop / mobile），默认 web
 */
export function usePanelCatalog(
  baseGroups: NavGroup[],
  client: PanelCatalogClient = 'web',
): UsePanelCatalogResult {
  const user = useUserSession();
  const [remote, setRemote] = useState<PanelCatalogGroup[] | null>(() => readCachedPanelCatalog(client));

  // 会话变化（登录 / 登出 / 切换用户）时刷新后端目录；无用户则回落本地兜底
  useEffect(() => {
    let cancelled = false;
    if (!user) {
      setRemote(null);
      return () => {
        cancelled = true;
      };
    }
    void fetchPanelCatalog(client).then((groups) => {
      if (cancelled) return;
      if (groups && groups.length > 0) setRemote(groups);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, client]);

  const { groups, source } = useMemo(() => {
    const merged = mergePanelGroups(baseGroups, remote);
    const src: 'remote' | 'local' = remote && remote.length > 0 ? 'remote' : 'local';
    return { groups: merged, source: src };
  }, [baseGroups, remote]);

  return { groups, source };
}
