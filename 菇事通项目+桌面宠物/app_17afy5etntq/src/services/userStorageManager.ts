/**
 * 用户存储管理器
 *
 * 职责：登录态变化（登录/登出/切换用户）时，切换客户端本地存储到
 * 对应用户的独立空间：
 *   - IndexedDB：mogu_app_data（共享/游客）⇄ mogu_app_data_u{userId}（按用户）
 *   - storageAdapter 缓存单例重置
 *   - 旧版共享 localStorage key 数据迁移到当前用户名下（一次性）
 *
 * 调用点：authService 会话写入/清除、app.tsx 启动初始化、userDataReset 清理。
 *
 * 2026-12-20 修复：程序运维「只读查看指定用户」期间，本函数曾经无论是
 * 页面刷新（appInit）还是会话续期（authService.refreshSessionUser），都会把
 * IndexedDB 切回程序运维**本人**的库 —— 于是只读查看时人员信息 / 智能考勤 /
 * 总工资核算 / 生产监测（全部以 IndexedDB 为数据源）读到的都是空数据，
 * 只有 localStorage 承载的阶段计件能显示。现在只读会话期间一律停留在
 * opsview 隔离库，不再切回本人库，也不做旧键迁移。
 */

import { getOpsViewTarget, clearOpsViewTarget } from './opsView';
import { setIndexedDBUser, setIndexedDBOpsView } from './indexedDB';
import { resetStorageAdapter } from './storageAdapter';
import { readSessionUserId, migrateLegacyKeysForUser } from './userScopedStorage';

/**
 * 会话用户变化处理（登录 / 登出 / 切换用户后调用）
 * @param userId 当前登录用户 id，登出传 null
 */
export function handleUserSessionChanged(userId: number | null): void {
  // 登出 / 会话失效：先退出只读查看，避免下次登录「复活」成查看别人数据
  if (userId == null) {
    clearOpsViewTarget();
    setIndexedDBOpsView(null);
    setIndexedDBUser(null);
    resetStorageAdapter();
    return;
  }
  // 程序运维只读查看会话：始终保持隔离库，不跟随登录用户切库
  const opsTarget = getOpsViewTarget();
  if (opsTarget) {
    setIndexedDBOpsView(opsTarget.userId);
    resetStorageAdapter();
    return;
  }
  setIndexedDBUser(userId);
  resetStorageAdapter();
  void migrateLegacyKeysForUser(userId);
}

/**
 * 应用启动时初始化用户存储
 * 按当前会话（可能已登录）把存储切到对应用户空间，保证刷新页面后仍读自己的库
 */
export function initUserStorage(): void {
  handleUserSessionChanged(readSessionUserId());
}
