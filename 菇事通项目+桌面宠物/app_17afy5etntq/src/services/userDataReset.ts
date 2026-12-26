/**
 * 用户数据重置服务
 *
 * 数据隔离重构（2026-09-15）：
 * 本地数据已按用户隔离——
 *   - IndexedDB：登录用户使用独立库 mogu_app_data_u{userId}
 *   - localStorage：登录用户业务 key 带 mogu_u{userId}_ 前缀
 * 因此登出/切换用户时：
 *   1. 仅清理「旧版共享 key 的残留数据」（防止历史数据跨用户泄漏）
 *   2. 各用户的独立数据（分库 + 前缀 key）全部保留，再次登录可读回
 *   3. 重载页面，让所有内存单例/React 状态归零
 *
 * 数据传输为手动模式：上传/下载数据由用户主动触发（Layout 工具栏按钮）。
 *
 * 保留的数据：mogu_user_session（会话）、mogu_client_id / mogu_client_info（设备标识）、
 *             mogu_u{userId}_*（各用户业务数据）、mogu_last_upload_hash_*（上传哈希）、
 *             mogu_idb_migrated_* / mogu_lsmigrated_*（迁移标记）
 */

import { setIndexedDBUser, migrateLegacyIdbForCurrentUser } from './indexedDB';
import { resetStorageAdapter } from './storageAdapter';
import { readSessionUserId, migrateLegacyKeysForUser } from './userScopedStorage';
import { SESSION_STORAGE_KEY } from './sessionKey';

/** 设备标识 keys（清数据时保留；会话键同样保留） */
const PRESERVED_KEYS = new Set([SESSION_STORAGE_KEY, 'mogu_client_id', 'mogu_client_info', 'mogu_last_cache_buster']);
/** 按用户隔离的 key 前缀（清数据时保留） */
const USER_SCOPED_PATTERNS = [
  /^mogu_u\d+_/,              // 各用户的业务数据（带用户前缀）
  /^mogu_last_upload_hash_/,  // 按用户维度的上传哈希记录
  /^mogu_idb_migrated_/,      // IndexedDB 迁移标记
  /^mogu_lsmigrated_/,        // localStorage 迁移标记
];

function isUserScopedKey(key: string): boolean {
  return USER_SCOPED_PATTERNS.some((p) => p.test(key));
}

/**
 * 尽力上传残留数据 — 已停用
 *
 * 数据传输重构后，此函数保留仅为兼容外部调用点（app.tsx / useRemoteTokenHandler
 * 仍可能在切换用户前调用）。当前实现为 no-op：若用户在登出前还有未上传的数据，
 * 应由用户主动点击「上传数据」按钮完成。
 */
export async function flushPendingUserData(_timeoutMs = 8000): Promise<void> {
  // 数据传输已改为手动模式，登出时不再自动上传。
  // 保留此函数签名以便调用方代码无需改动。
  return;
}

/**
 * 清理本地旧版共享残留数据（不处理会话，不触碰各用户的独立数据）
 * - 删除旧版共享 IndexedDB 库 mogu_app_data（各用户数据已迁移到独立库）
 * - 删除 localStorage 中旧版共享业务键（mogu_* / stage1_/2/3_ /
 *   stage_piecework_records / hrm_*），保留会话、设备标识与按用户隔离的数据
 * - 2026-09-29：会话缺失/过期时直接跳过全部清理（无法归属数据属主，不做破坏性操作）
 */
export async function clearLocalUserData(): Promise<void> {
  // 0. 若当前仍有会话用户，先确保其数据已迁移到独立空间（防止首次升级登出丢数据）
  const uid = readSessionUserId();
  if (uid == null) {
    // 2026-09-29 保守守卫：会话缺失/已过期时无法归属共享空间数据的属主，
    // 此时【跳过全部清理】（不删共享 IDB 库、不删共享 localStorage 键）。
    // 宁可暂留待下次登录时经幂等迁移回收，也绝不冒删除未上传数据的风险。
    setIndexedDBUser(null);
    resetStorageAdapter();
    return;
  }
  setIndexedDBUser(uid);
  resetStorageAdapter();
  // 2026-09-29 宁留勿删：兜底迁移一旦失败（如 IDB 异常），跳过全部删除步骤，
  // 保留共享空间数据待下次登录补救，绝不冒"迁移失败仍删库"的风险。
  try {
    await migrateLegacyIdbForCurrentUser();
    await migrateLegacyKeysForUser(uid);
  } catch {
    setIndexedDBUser(null);
    resetStorageAdapter();
    return;
  }

  // 切回游客存储空间并重置适配器缓存
  setIndexedDBUser(null);
  resetStorageAdapter();

  // 1. 旧版共享 IndexedDB 库（数据已迁移到各用户独立库，删除防泄漏）
  try {
    await new Promise<void>((resolve) => {
      try {
        const req = indexedDB.deleteDatabase('mogu_app_data');
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
        setTimeout(resolve, 3000); // 兜底
      } catch {
        resolve();
      }
    });
  } catch { /* ignore */ }

  // 2. localStorage 旧版共享业务数据（按用户隔离的 key 全部保留）
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (PRESERVED_KEYS.has(key)) continue;
      if (isUserScopedKey(key)) continue;
      // 跨用户只读缓存（readonlyDataBridge 写入）：保持只读缓存语义，
      // 不进入重置清理链路（NFR-2，显式排除防止未来通配规则误伤）
      if (key.startsWith('ro_cache_')) continue;
      if (
        key.startsWith('mogu_') ||
        key.startsWith('stage1_') || key.startsWith('stage2_') || key.startsWith('stage3_') ||
        key === 'stage_piecework_records' ||
        key === 'hrm_employee_data' || key === 'hrm_talent_data'
      ) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => {
      try { localStorage.removeItem(k); } catch { /* ignore */ }
    });
  } catch { /* ignore */ }
}

/**
 * 切换用户完整流程（URL token 自动登录场景，会话即将被新用户覆盖）：
 * 清理旧版共享残留 → 重载页面（各用户独立数据保留，新用户登录后可读回自己的数据）
 */
export async function switchUserReset(): Promise<void> {
  await clearLocalUserData();
  try { window.location.reload(); } catch { /* ignore */ }
}

/**
 * 退出登录完整流程（2026-09-29 修复：时序对调）：
 * ① 清理旧版共享残留（此时会话仍在 → 开头的兜底迁移一定能读到 userId 并执行）
 * ② 执行登出（移除会话、界面回到未登录态）
 * ③ 重载页面（所有内存单例/React 状态归零）
 *
 * 注意：数据传输为手动模式，登出时不再自动上传残留数据；
 * 各用户独立数据保留，登录其他用户时互不影响。
 */
export async function logoutWithReset(logoutFn: () => void): Promise<void> {
  // 清理异常不阻塞登出（用户必须始终能退出；清理保守跳过即可）
  try {
    await clearLocalUserData();
  } catch { /* ignore */ }
  logoutFn();
  try { window.location.reload(); } catch { /* ignore */ }
}