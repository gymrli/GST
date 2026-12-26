/**
 * 只读模式统一门控组件（2026-09-18 优化迭代 N2，NFR-1）
 *
 * 用法：所有新增/编辑/删除/保存/导入类控件统一用 <ReadOnlyGate areaKey> 包裹：
 *   - 当前用户对 areaKey 有 edit 权限 → 渲染 children；
 *   - 无 edit 权限 → 渲染 fallback（默认 null = 直接隐藏编辑入口）。
 *
 * 只读判定的唯一来源 = 服务器下发 permissions + rolePermissions 解析结果，
 * 禁止按角色名硬编码放行。消费 ro_cache_* 只读快照渲染的区块必须无条件包本组件。
 */

import type { ReactNode } from 'react';
import { usePermission } from '@/hooks/usePermission';
import { readonlyBlockTip } from '@/services/readonlyMode';

export interface ReadOnlyGateProps {
  /** 功能区页面标识（与 NAV_GROUP_AREAS 一致：stage-production / piecework / production-monitor / dashboard 等） */
  areaKey: string;
  /** 有编辑权限时渲染的内容（编辑控件） */
  children: ReactNode;
  /**
   * 无编辑权限时的降级内容：
   *   - 默认 null（隐藏）；
   *   - 传 'disabled' 渲染禁用态占位（保留布局、提示只读）；
   *   - 传自定义 ReactNode 原样渲染。
   */
  fallback?: ReactNode | 'disabled';
}

/** 'disabled' 时的禁用态占位 */
function DisabledPlaceholder() {
  return (
    <span
      className="inline-flex items-center h-8 px-3 text-xs rounded-md border border-border bg-muted/40 text-muted-foreground cursor-not-allowed select-none"
      title={readonlyBlockTip()}
    >
      只读模式
    </span>
  );
}

export function ReadOnlyGate({ areaKey, children, fallback = null }: ReadOnlyGateProps) {
  const { canEdit } = usePermission();
  if (canEdit(areaKey)) return <>{children}</>;
  if (fallback === 'disabled') return <DisabledPlaceholder />;
  return <>{fallback}</>;
}

export default ReadOnlyGate;
