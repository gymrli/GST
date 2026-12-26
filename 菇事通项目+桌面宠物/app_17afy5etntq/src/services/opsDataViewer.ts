/**
 * 程序运维 · 只读查看指定用户数据（进入 / 退出）（2026-12-20 新增）
 * ------------------------------------------------------------------
 * 进入流程：
 *   1. 记录只读查看目标 → 本地存储层全部切到 opsview 隔离空间
 *   2. 清理该隔离空间的旧缓存
 *   3. 拉取目标用户各数据项最新快照 → restoreBusinessPayload 强制覆盖还原
 *   4. 刷新页面，所有大模块读到的都是目标用户的数据
 * 退出流程：
 *   清理隔离空间 + 清除目标标记 → 刷新回程序运维本人数据
 */

import { readSessionUserId } from './userScopedStorage';
import { closeIndexedDBConnection, setIndexedDBOpsView, setIndexedDBUser } from './indexedDB';
import { resetStorageAdapter } from './storageAdapter';
import { resetPurchaseDbConnection } from '@/data/purchaseRequest';
import { restoreBusinessPayload } from './userDataBackup';
import { resumeReadonlyGuard, suspendReadonlyGuard } from './readonlyMode';
import { uninstallReadonlyEnforcer } from './readonlyEnforcer';
import {
  clearOpsViewTarget,
  getOpsViewTarget,
  opsViewDbSuffix,
  opsViewKeyPrefix,
  setOpsViewTarget,
  type OpsViewTarget,
} from './opsView';
import { fetchUserLatestSnapshot, type SnapshotRecord } from './opsApi';

function clearOpsViewLocalStorage(userId: number): void {
  const prefix = opsViewKeyPrefix(userId);
  const removeKeys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) removeKeys.push(k);
    }
    removeKeys.forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

function deleteDbSafe(name: string): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = done;
      req.onerror = done;
      req.onblocked = done;
      setTimeout(done, 1500);
    } catch {
      done();
    }
  });
}

async function clearOpsViewIsolatedData(userId: number): Promise<void> {
  clearOpsViewLocalStorage(userId);
  setIndexedDBOpsView(userId);
  // 无论库名是否变化，都强制关掉旧连接，否则 deleteDatabase 会被自己阻塞
  await closeIndexedDBConnection();
  resetStorageAdapter();
  resetPurchaseDbConnection();
  await deleteDbSafe(`mogu_app_data_${opsViewDbSuffix(userId)}`);
  await deleteDbSafe(`mogu_purchase_data_${opsViewDbSuffix(userId)}`);
}

/** 进入只读查看并加载目标用户数据（成功后由调用方负责刷新页面） */
export async function loadOpsViewUser(
  target: OpsViewTarget,
  onProgress?: (message: string) => void,
): Promise<{ restoredCount: number }> {
  /**
   * 载入动作本身必须写本地隔离库（这正是被查看的数据），
   * 期间临时挂起只读写保护，结束后恢复。
   */
  suspendReadonlyGuard();
  try {
    onProgress?.('正在准备只读查看空间...');
    setOpsViewTarget(target);
    await clearOpsViewIsolatedData(target.userId);

    onProgress?.(`正在获取 ${target.displayName} 的数据...`);
    const records = await fetchUserLatestSnapshot(target.userId);
    if (records.length === 0) {
      // 该用户还没有上传过数据：退回本人空间并提示
      clearOpsViewTarget();
      setIndexedDBOpsView(null);
      resetPurchaseDbConnection();
      throw new Error(`用户「${target.displayName}」还没有上传过数据`);
    }

    // 每个 data_type 只取最新一份（与下载链路同口径）
    const latestByType = new Map<string, SnapshotRecord>();
    for (const rec of records) {
      const prev = latestByType.get(rec.data_type);
      if (!prev || (rec.upload_time || '') > (prev.upload_time || '')) {
        latestByType.set(rec.data_type, rec);
      }
    }

    let restoredCount = 0;
    let index = 0;
    for (const [dataType, rec] of latestByType.entries()) {
      index++;
      if (index % 4 === 0) onProgress?.(`正在还原数据（${index}/${latestByType.size}）...`);
      try {
        const result = await restoreBusinessPayload(dataType, rec.payload, { forceOverwrite: true });
        if (result.restored) restoredCount++;
      } catch {
        // 单项失败不影响其余数据项
      }
    }

    if (restoredCount === 0) {
      clearOpsViewTarget();
      setIndexedDBOpsView(null);
      resetPurchaseDbConnection();
      throw new Error('没有可展示的数据（目标用户数据为空或格式不兼容）');
    }

    return { restoredCount };
  } finally {
    resumeReadonlyGuard();
  }
}

/** 退出只读查看，清理隔离数据并回到程序运维本人空间 */
export async function exitOpsView(): Promise<void> {
  const target = getOpsViewTarget();
  clearOpsViewTarget();
  // 清理隔离库属于本流程内的必要写入，临时挂起写保护
  suspendReadonlyGuard();
  try {
    if (target) {
      clearOpsViewLocalStorage(target.userId);
      setIndexedDBOpsView(target.userId);
      await closeIndexedDBConnection();
      resetStorageAdapter();
      resetPurchaseDbConnection();
      await deleteDbSafe(`mogu_app_data_${opsViewDbSuffix(target.userId)}`);
      await deleteDbSafe(`mogu_purchase_data_${opsViewDbSuffix(target.userId)}`);
    }
    // 切回本人数据库
    setIndexedDBOpsView(null);
    resetPurchaseDbConnection();
    const ownId = readSessionUserId();
    setIndexedDBUser(ownId);
  } finally {
    resumeReadonlyGuard();
  }
  uninstallReadonlyEnforcer();
}
