/**
 * 操作审计日志服务
 *
 * 记录用户所有操作到服务器 operation_log 表（带 user_id）
 *
 * 工作机制：
 *   - 同步写入：服务器在线时直接 POST 到 /api/operation/log
 *   - 离线缓存：服务器不可达时写入 localStorage 队列
 *   - 断点续传：下次调用时检测服务器在线，批量上传缓存队列
 *
 * 使用方式：
 *   logOperation({ module: 'attendance', action: 'edit', target_type: 'employee', target_id: 'emp001' });
 */

import { getClientId } from './clientIdentity';
import { getCurrentUser, getCurrentUserId, getCurrentUsername, getSessionToken } from './authService';
import { getServerBaseUrl, fetchWithTimeout, checkServerHealth } from './serverApi';
import { getUserScopedKey } from './userScopedStorage';
import { isOpsViewActive } from './opsView';

/** 离线缓存队列的 localStorage 键（按用户隔离：mogu_u{id}_mogu_offline_operation_logs） */
const OFFLINE_QUEUE_KEY_BASE = 'mogu_offline_operation_logs';
const getOfflineQueueKey = () => getUserScopedKey(OFFLINE_QUEUE_KEY_BASE);

/** 操作日志项 */
export interface OperationLogItem {
  /** 模块名：attendance / personnel / piecework / ocr / excel / compute 等 */
  module: string;
  /** 操作动作：create / update / delete / login / compute / export / import 等 */
  action: string;
  /** 操作对象类型 */
  target_type?: string;
  /** 操作对象 ID */
  target_id?: string;
  /** 详情描述 */
  detail?: string | Record<string, unknown>;
  /** 操作结果：success / failed */
  result?: 'success' | 'failed';
  /** 失败时的错误信息 */
  error_msg?: string;
}

/** 完整日志项（含自动填充字段） */
interface FullLogItem extends OperationLogItem {
  user_id: number | null;
  username: string;
  client_id: string;
  operation_time: string;
}

/** 构造完整日志项 */
function buildFullLog(item: OperationLogItem): FullLogItem {
  return {
    ...item,
    user_id: getCurrentUserId(),
    username: getCurrentUsername(),
    client_id: getClientId(),
    operation_time: new Date().toISOString(),
  };
}

/** 读取离线队列 */
function getOfflineQueue(): FullLogItem[] {
  try {
    const raw = localStorage.getItem(getOfflineQueueKey());
    return raw ? (JSON.parse(raw) as FullLogItem[]) : [];
  } catch {
    return [];
  }
}

/** 写入离线队列 */
function setOfflineQueue(queue: FullLogItem[]): void {
  localStorage.setItem(getOfflineQueueKey(), JSON.stringify(queue));
}

/** 单条日志推入离线队列 */
function enqueueOffline(log: FullLogItem): void {
  const queue = getOfflineQueue();
  queue.push(log);
  // 限制队列长度，避免 localStorage 爆炸
  if (queue.length > 1000) {
    queue.splice(0, queue.length - 1000);
  }
  setOfflineQueue(queue);
}

/** 上传日志到公网服务器（fire-and-forget，不影响主流程） */
function uploadLogToPublic(log: FullLogItem): void {
  try {
    fetchWithTimeout(
      `${getServerBaseUrl()}/api/operation/log`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(log),
      },
      5000,
    ).catch(() => {});
  } catch { /* ignore */ }
}

/** 批量上传日志到公网服务器（fire-and-forget） */
function uploadBatchToPublic(logs: FullLogItem[]): void {
  try {
    fetchWithTimeout(
      `${getServerBaseUrl()}/api/operation/log/batch`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ logs }),
      },
      8000,
    ).catch(() => {});
  } catch { /* ignore */ }
}

/** 上传单条日志到服务器 */
async function uploadLog(log: FullLogItem): Promise<boolean> {
  try {
    const resp = await fetchWithTimeout(
      `${getServerBaseUrl()}/api/operation/log`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(log),
      },
      8000,
    );
    // 同时上传到公网服务器备份（fire-and-forget）
    uploadLogToPublic(log);
    return resp.ok;
  } catch {
    return false;
  }
}

/** 批量上传日志到服务器 */
async function uploadBatch(logs: FullLogItem[]): Promise<number> {
  try {
    const resp = await fetchWithTimeout(
      `${getServerBaseUrl()}/api/operation/log/batch`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ logs }),
      },
      15000,
    );
    if (!resp.ok) return 0;
    // 同时上传到公网服务器备份（fire-and-forget）
    uploadBatchToPublic(logs);
    const data = await resp.json();
    return data.inserted ?? 0;
  } catch {
    return 0;
  }
}

/** 正在刷新离线队列的标记，避免并发 */
let flushing = false;

/**
 * 尝试将离线队列中的日志批量上传到服务器
 * 服务器在线时自动调用，失败则保留队列等待下次
 */
export async function flushOfflineLogs(): Promise<void> {
  if (isOpsViewActive()) return; // 程序运维只读查看期间不上报操作日志
  if (flushing) return;
  const queue = getOfflineQueue();
  if (queue.length === 0) return;

  // 先快速检测服务器是否在线
  const online = await checkServerHealth();
  if (!online) return;

  flushing = true;
  try {
    // 分批上传，每批 100 条
    const batchSize = 100;
    let remaining = [...queue];

    while (remaining.length > 0) {
      const batch = remaining.slice(0, batchSize);
      const inserted = await uploadBatch(batch);

      if (inserted > 0) {
        // 成功，移除已上传的批次
        remaining = remaining.slice(batchSize);
        setOfflineQueue(remaining);
      } else {
        // 批量失败，尝试逐条上传（可能是单条脏数据导致整批失败）
        let successCount = 0;
        const failed: FullLogItem[] = [];
        for (const log of batch) {
          const ok = await uploadLog(log);
          if (ok) successCount++;
          else failed.push(log);
        }
        if (successCount > 0) {
          remaining = [...failed, ...remaining.slice(batchSize)];
          setOfflineQueue(remaining);
        }
        // 全部失败，停止上传
        if (failed.length === batch.length) break;
      }
    }
  } finally {
    flushing = false;
  }
}

/**
 * 记录一条操作日志
 *
 * 数据上传改为人工手动模式（2026-09-15）：日志仅写入本地离线队列（上限 1000 条），
 * 不再自动上传服务器、不再触发任何后台刷新；
 * 由侧边栏「上传数据」（uploadAllUserData）手动上传时随操作历史一并上报。
 *
 * @param item 操作日志项
 */
export async function logOperation(item: OperationLogItem): Promise<void> {
  if (isOpsViewActive()) return; // 程序运维只读查看期间不记录操作日志
  const fullLog = buildFullLog(item);
  enqueueOffline(fullLog);
}

/**
 * 便捷方法：记录登录操作
 */
export function logLogin(): void {
  logOperation({ module: 'auth', action: 'login', detail: '用户登录' }).catch(() => {});
}

/**
 * 便捷方法：记录重型运算操作
 */
export function logCompute(taskType: string, result: 'success' | 'failed', errorMsg?: string): void {
  logOperation({
    module: 'compute',
    action: 'compute',
    target_type: 'task',
    target_id: taskType,
    detail: { task_type: taskType },
    result,
    error_msg: errorMsg,
  }).catch(() => {});
}

/**
 * 获取离线队列长度（供 UI 展示）
 */
export function getOfflineQueueSize(): number {
  return getOfflineQueue().length;
}

// ============== 双向同步：从服务器拉取用户操作记录 ==============

/** 本地已同步的操作记录时间戳（用于增量同步） */
const LAST_SYNC_KEY = 'mogu_operation_log_last_sync';

/** 拉取节流：同一会话内最短拉取间隔（毫秒），避免多入口重复拉取 */
const FETCH_MIN_INTERVAL = 30 * 1000;

/** 上次拉取时间戳 */
let lastFetchAt = 0;

/** 是否有拉取正在进行中（并发保护） */
let fetchInFlight = false;

/** 本地缓存的用户操作记录（按用户隔离） */
const USER_OPERATION_CACHE_KEY_BASE = 'mogu_user_operations_cache';
const getUserOperationCacheKey = () => getUserScopedKey(USER_OPERATION_CACHE_KEY_BASE);

/** 获取上次同步时间 */
function getLastSyncTime(): string | null {
  try {
    return localStorage.getItem(LAST_SYNC_KEY);
  } catch {
    return null;
  }
}

/** 更新上次同步时间 */
function setLastSyncTime(time: string): void {
  try {
    localStorage.setItem(LAST_SYNC_KEY, time);
  } catch { /* ignore */ }
}

/** 获取本地缓存的用户操作记录 */
export function getCachedUserOperations(): FullLogItem[] {
  try {
    const raw = localStorage.getItem(getUserOperationCacheKey());
    return raw ? (JSON.parse(raw) as FullLogItem[]) : [];
  } catch {
    return [];
  }
}

/** 写入本地缓存 */
function setCachedUserOperations(logs: FullLogItem[]): void {
  try {
    // 限制缓存大小
    const limited = logs.slice(0, 500);
    localStorage.setItem(getUserOperationCacheKey(), JSON.stringify(limited));
  } catch { /* ignore */ }
}

/**
 * 从服务器拉取当前用户的操作记录
 *
 * 用于实现"双向同步"：
 *   - 用户在设备 A 登录并操作后，操作记录上传到服务器
 *   - 用户在设备 B 登录时，调用本函数拉取服务器上的操作记录
 *   - UI 可基于本地缓存展示用户的历史操作
 *
 * 采用增量同步策略：
 *   - 记录上次同步时间
 *   - 仅拉取该时间之后的新记录
 *   - 拉取后合并到本地缓存
 *
 * @param forceFull 是否强制全量同步（忽略上次同步时间）
 * @returns 新增的操作记录数量
 */
export async function fetchUserOperations(forceFull = false): Promise<number> {
  const userId = getCurrentUserId();
  if (userId === null) return 0;

  // 无会话 token 时后端会返回 401，直接跳过，避免无意义的请求与控制台报错
  const token = getSessionToken();
  if (!token) return 0;

  // 并发/频率保护：多个入口（启动、登录、定时器）可能同时触发，避免重复拉取与重复写缓存
  const now = Date.now();
  if (fetchInFlight) return 0;
  if (!forceFull && now - lastFetchAt < FETCH_MIN_INTERVAL) return 0;

  // 检查服务器可用性
  const online = await checkServerHealth();
  if (!online) return 0;

  fetchInFlight = true;
  lastFetchAt = now;

  try {
    const startTime = forceFull ? undefined : getLastSyncTime() || undefined;
    const params = new URLSearchParams();
    params.set('user_id', String(userId));
    params.set('limit', '500');
    if (startTime) params.set('start_time', startTime);

    const resp = await fetchWithTimeout(
      `${getServerBaseUrl()}/api/operation/log?${params.toString()}`,
      { method: 'GET', headers: { 'X-Session-Token': token } },
      15000,
    );

    if (!resp.ok) return 0;
    const data = await resp.json();
    if (!data.success || !Array.isArray(data.data)) return 0;

    const newLogs = data.data as FullLogItem[];
    if (newLogs.length === 0) return 0;

    // 合并到本地缓存（按 operation_time 去重）
    const existing = getCachedUserOperations();
    const existingTimes = new Set(existing.map((l) => l.operation_time));
    const dedupedNew = newLogs.filter((l) => l.operation_time && !existingTimes.has(l.operation_time));

    const merged = [...dedupedNew, ...existing].sort((a, b) =>
      new Date(b.operation_time).getTime() - new Date(a.operation_time).getTime()
    );
    setCachedUserOperations(merged);

    // 更新同步时间戳
    const latestTime = newLogs.reduce((latest, l) => {
      const t = new Date(l.operation_time).getTime();
      return t > latest ? t : latest;
    }, 0);
    if (latestTime > 0) {
      setLastSyncTime(new Date(latestTime).toISOString());
    }

    return dedupedNew.length;
  } catch {
    return 0;
  } finally {
    fetchInFlight = false;
  }
}

/**
 * 登录后初始化：拉取用户操作记录
 *
 * 在用户登录成功后调用，从服务器下载用户的历史操作记录到本地，
 * 实现"保留用户的操作记录"需求。
 */
export async function syncOperationsOnLogin(): Promise<void> {
  try {
    const newCount = await fetchUserOperations(true);
    if (newCount > 0) {
      console.log(`[OperationLog] 登录后同步 ${newCount} 条操作记录`);
    }
  } catch {
    // ignore
  }
}
