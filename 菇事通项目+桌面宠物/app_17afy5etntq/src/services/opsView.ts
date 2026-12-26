/**
 * 程序运维 · 只读查看指定用户数据（2026-12-20 新增）
 * ------------------------------------------------------------------
 * 需求：
 *   - 账号【程序运维】开通「获取指定用户的所有数据」权限；
 *   - 链路：登录【程序运维】→ 每个大模块 → 单选用户名称 → 点击获取数据；
 *   - 只读查看，不改动对方云端数据。
 *
 * 实现思路：
 *   在 sessionStorage 记录「当前只读查看的目标用户」，并让本地存储层
 *   （localStorage 用户前缀 / 主 IndexedDB 库 / 耗材申购 IndexedDB 库）
 *   全部重定向到独立的 opsview 命名空间。目标用户的云端最新快照会被
 *   还原进这个隔离空间，页面刷新后所有模块读到的都是该用户的数据；
 *   上传链路在只读查看期间被拦截，对方云端数据不会被改动。
 *
 * 注意：本模块直接解析会话 JSON，不依赖 authService / userScopedStorage，
 * 避免循环依赖。
 */

import { SESSION_STORAGE_KEY } from './sessionKey';

/** 程序运维角色标识（users.role） */
export const OPS_VIEW_ROLE = 'programmer';
/** 程序运维登录名 */
export const OPS_VIEW_USERNAME = '程序运维';
/** 全量备份指定账户登录名 */
export const FULL_BACKUP_USERNAME = '李远灿';

export interface OpsViewTarget {
  userId: number;
  username: string;
  displayName: string;
}

export interface SessionUserLite {
  id: number;
  username: string;
  role: string;
  displayName: string;
}

const OPS_VIEW_SESSION_KEY = 'mogu_ops_view_target_v1';

/** 从会话中读取当前登录用户的精简信息（不依赖 authService） */
export function readSessionUserLite(): SessionUserLite | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as {
      user?: { id?: number; username?: string; role?: string; display_name?: string };
    };
    const u = session.user;
    if (!u || typeof u.id !== 'number') return null;
    return {
      id: u.id,
      username: String(u.username ?? ''),
      role: String(u.role ?? ''),
      displayName: String(u.display_name ?? u.username ?? ''),
    };
  } catch {
    return null;
  }
}

/** 当前登录账号是否为【程序运维】 */
export function isProgrammerAccount(): boolean {
  const u = readSessionUserLite();
  return !!u && (u.role === OPS_VIEW_ROLE || u.username === OPS_VIEW_USERNAME);
}

/** 当前登录账号是否为全量备份指定账户【李远灿】 */
export function isFullBackupAccount(): boolean {
  const u = readSessionUserLite();
  return !!u && u.username === FULL_BACKUP_USERNAME;
}

/** 当前是否处于「程序运维只读查看指定用户」模式（仅程序运维登录时生效） */
export function getOpsViewTarget(): OpsViewTarget | null {
  if (!isProgrammerAccount()) return null;
  try {
    const raw = sessionStorage.getItem(OPS_VIEW_SESSION_KEY);
    if (!raw) return null;
    const t = JSON.parse(raw) as Partial<OpsViewTarget>;
    if (typeof t.userId !== 'number' || t.userId <= 0) return null;
    return {
      userId: t.userId,
      username: String(t.username ?? ''),
      displayName: String(t.displayName ?? t.username ?? `用户${t.userId}`),
    };
  } catch {
    return null;
  }
}

/** 只读查看模式是否激活 */
export function isOpsViewActive(): boolean {
  return getOpsViewTarget() !== null;
}

/** 写入只读查看目标（调用后需要刷新页面让所有模块切到隔离数据空间） */
export function setOpsViewTarget(target: OpsViewTarget): void {
  try {
    sessionStorage.setItem(OPS_VIEW_SESSION_KEY, JSON.stringify(target));
  } catch { /* ignore */ }
}

/** 退出只读查看模式 */
export function clearOpsViewTarget(): void {
  try {
    sessionStorage.removeItem(OPS_VIEW_SESSION_KEY);
  } catch { /* ignore */ }
}

/** localStorage 隔离前缀 */
export function opsViewKeyPrefix(userId: number): string {
  return `mogu_opsview_${userId}_`;
}

/** IndexedDB 隔离库后缀（主库 / 耗材申购库共用命名规则） */
export function opsViewDbSuffix(userId: number): string {
  return `opsview_${userId}`;
}
