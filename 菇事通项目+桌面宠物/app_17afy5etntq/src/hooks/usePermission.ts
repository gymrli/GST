/**
 * 页面级权限 Hook（2026-09-18 优化迭代 N1）
 *
 * 统一出口：页面代码禁止直接读 currentUser.role 做授权分支
 * （boos_oa 判断仅允许用于"视图裁剪"，不得用于"授权"）。
 * 授权一律走 usePermission().canView / canEdit；编辑控件一律包 <ReadOnlyGate areaKey>。
 *
 * 内部经 useUserSession（useSyncExternalStore 订阅 userSessionStore）消费会话，
 * refreshSessionUser 的 30s 定时 / 窗口聚焦刷新会触发 notifyUserSessionChanged，
 * 权限变更后本 hook 自动重渲染（无需重新登录）。
 */

import { useCallback, useMemo } from 'react';
import { useUserSession } from '@/hooks/useUserSession';
import { canEditArea, isReadonlySession } from '@/services/readonlyMode';
import {
  hasAreaPermission,
  hasAreaEditPermission,
  hasGroupPermission,
  normalizeRole,
  NAV_GROUP_AREAS,
  type NavGroupId,
} from '@/services/rolePermissions';

export interface IPermissionContext {
  /** 规范化后的角色编码（未登录为 ''） */
  role: string;
  /** 是否已登录 */
  isLoggedIn: boolean;
  /**
   * 只读模式：已登录但所有功能区均无编辑权限
   * （用于页面级"只读"徽标等提示，单个控件的禁用请用 canEdit / ReadOnlyGate）
   */
  isReadOnlyMode: boolean;
  /** 单页面查看权限（hasAreaPermission） */
  canView: (areaKey: string) => boolean;
  /** 单页面编辑权限（hasAreaEditPermission，只读判定的唯一合法出口） */
  canEdit: (areaKey: string) => boolean;
  /** 导航分组可见性（hasGroupPermission） */
  canViewGroup: (groupId: NavGroupId) => boolean;
}

/** 主要编辑功能区（isReadOnlyMode 判定范围，与 NAV_GROUP_AREAS 对应） */
const EDITABLE_AREAS: string[] = Object.values(NAV_GROUP_AREAS).flat();

export function usePermission(): IPermissionContext {
  const user = useUserSession();
  const role = user ? normalizeRole(user.role) : '';
  const permissions = user?.permissions ?? null;

  const canView = useCallback(
    (areaKey: string) => !!user && hasAreaPermission(user.role, areaKey, user.permissions),
    [user],
  );

  const canEdit = useCallback(
    (areaKey: string) => {
      if (!user) return false;
      /**
       * 2026-12-20：只读账号（会话级）优先。
       * 只读查看指定用户数据期间，除 READONLY_EDITABLE_AREAS 里按模块放行的
       * 功能区外，一律无编辑权限 —— 所有用 <ReadOnlyGate> / canEdit 的入口
       * 会自动同步禁用，无需逐页改代码。
       */
      if (isReadonlySession()) return canEditArea(areaKey);
      return hasAreaEditPermission(user.role, areaKey, user.permissions);
    },
    [user],
  );

  const canViewGroup = useCallback(
    (groupId: NavGroupId) =>
      !!user && hasGroupPermission(user.role, groupId, user.permissions),
    [user],
  );

  const isReadOnlyMode = useMemo(() => {
    if (!user) return false;
    // 只读账号（程序运维只读查看）：恒为只读提示
    if (isReadonlySession()) return true;
    // 管理角色恒为可编辑；否则所有已知编辑功能区均无 edit 权限时视为只读
    return EDITABLE_AREAS.every((areaKey) => !hasAreaEditPermission(user.role, areaKey, user.permissions));
  }, [user]);

  return { role, isLoggedIn: !!user, isReadOnlyMode, canView, canEdit, canViewGroup };
}
