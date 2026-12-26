/**
 * 数据同步服务
 *
 * 后台静默运行，轮询采集本地 localStorage 数据变更，
 * 批量上传至本地服务器，支持断线重传
 *
 * 工作流程：
 *   1. 监听 localStorage 变化（通过 storage 事件和手动触发）
 *   2. 将变更数据加入上传队列
 *   3. 定时轮询队列，批量上传
 *   4. 上传失败的数据留在队列中，下次重试
 */

import { getClientId } from './clientIdentity';
import { uploadBatchData, checkServerHealth, type UploadItem } from './serverApi';
import { getCurrentUserId, getCurrentUsername } from './authService';
import { checkServerVersion, trackLocalModification, type ConflictInfo } from './conflictDetector';

/** 同步队列项 */
interface SyncQueueItem {
  id: string;
  data_type: string;
  payload: unknown;
  upload_time: string;
  created_at: number;
  retry_count: number;
}

/** 同步配置 */
const SYNC_CONFIG = {
  /** 轮询间隔（毫秒） */
  pollInterval: 60 * 1000, // 1 分钟
  /** 批量上传最大数量 */
  batchSize: 50,
  /** 最大重试次数 */
  maxRetries: 5,
  /** 队列存储 key */
  queueKey: 'mogu_sync_queue',
  /** 上次同步的快照 key */
  snapshotKey: 'mogu_data_snapshot',
};

/** 同步队列（持久化在 localStorage） */
let syncQueue: SyncQueueItem[] = loadQueue();

/** 定时器 */
let pollTimer: ReturnType<typeof setInterval> | null = null;

/** 是否正在上传 */
let isUploading = false;

/** 从 localStorage 加载队列 */
function loadQueue(): SyncQueueItem[] {
  try {
    const saved = localStorage.getItem(SYNC_CONFIG.queueKey);
    if (saved) return JSON.parse(saved) as SyncQueueItem[];
  } catch { /* ignore */ }
  return [];
}

/** 保存队列到 localStorage */
function saveQueue(): void {
  try {
    localStorage.setItem(SYNC_CONFIG.queueKey, JSON.stringify(syncQueue));
  } catch { /* ignore */ }
}

/** 生成唯一 ID */
function genId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * 将数据变更加入同步队列
 * @param dataType 数据类型（如 'employees', 'attendance', 'piecework', 'mushroom_config' 等）
 * @param payload 数据内容
 */
export function enqueueSync(dataType: string, payload: unknown): void {
  const item: SyncQueueItem = {
    id: genId(),
    data_type: dataType,
    payload,
    upload_time: new Date().toISOString(),
    created_at: Date.now(),
    retry_count: 0,
  };
  syncQueue.push(item);
  saveQueue();
}

/**
 * 批量入队
 * @param items 数据项数组
 */
export function enqueueBatchSync(items: { data_type: string; payload: unknown }[]): void {
  for (const item of items) {
    syncQueue.push({
      id: genId(),
      data_type: item.data_type,
      payload: item.payload,
      upload_time: new Date().toISOString(),
      created_at: Date.now(),
      retry_count: 0,
    });
  }
  saveQueue();
}

/**
 * 带冲突检测的同步入队
 *
 * 先检查服务器是否有更新的数据，如果服务器数据更新则返回冲突信息。
 * 服务器不支持冲突检测接口时直接入队（优雅降级）。
 *
 * @param dataType 数据类型
 * @param payload 数据内容
 * @param options.skipConflictCheck 是否跳过冲突检测
 * @returns 入队结果（可能包含冲突信息）
 */
export async function enqueueSyncWithConflictCheck(
  dataType: string,
  payload: unknown,
  options?: { skipConflictCheck?: boolean },
): Promise<{ enqueued: boolean; conflict?: import("./conflictDetector").ConflictInfo }> {
  // 跳过冲突检测时直接入队
  if (options?.skipConflictCheck) {
    enqueueSync(dataType, payload);
    return { enqueued: true };
  }

  try {
    trackLocalModification(dataType);
    const conflict = await checkServerVersion(dataType);
    if (conflict.hasConflict) {
      return { enqueued: false, conflict: { ...conflict, pendingPayload: payload } };
    }
  } catch {
    // 冲突检测失败 → fail-open，直接入队
  }

  enqueueSync(dataType, payload);
  return { enqueued: true };
}

/** 获取队列长度 */
export function getQueueLength(): number {
  return syncQueue.length;
}

/** 处理上传队列 */
async function processQueue(): Promise<void> {
  if (isUploading || syncQueue.length === 0) return;

  // 先检查服务器是否可用
  const healthy = await checkServerHealth();
  if (!healthy) return;

  isUploading = true;
  try {
    // 取出一批数据
    const batch = syncQueue.slice(0, SYNC_CONFIG.batchSize);
    const items: UploadItem[] = batch.map((item) => ({
      data_type: item.data_type,
      payload: item.payload,
      upload_time: item.upload_time,
    }));

    const result = await uploadBatchData(items, {
      user_id: getCurrentUserId() ?? undefined,
      username: getCurrentUsername(),
    });

    if (result.success) {
      // 上传成功，从队列中移除
      const uploadedIds = new Set(batch.map((b) => b.id));
      syncQueue = syncQueue.filter((item) => !uploadedIds.has(item.id));
      saveQueue();
      console.log(`[DataSync] 成功上传 ${batch.length} 条数据，剩余 ${syncQueue.length} 条`);
    } else {
      // 上传失败，增加重试计数
      for (const item of batch) {
        item.retry_count++;
      }
      // 移除超过最大重试次数的项
      syncQueue = syncQueue.filter((item) => item.retry_count < SYNC_CONFIG.maxRetries);
      saveQueue();
      console.warn(`[DataSync] 批量上传失败，将在下次重试`);
    }
  } catch (err) {
    console.warn('[DataSync] 上传异常:', err);
    // 增加重试计数
    const batch = syncQueue.slice(0, SYNC_CONFIG.batchSize);
    for (const item of batch) {
      item.retry_count++;
    }
    syncQueue = syncQueue.filter((item) => item.retry_count < SYNC_CONFIG.maxRetries);
    saveQueue();
  } finally {
    isUploading = false;
  }
}

/**
 * 启动数据同步服务
 * 在应用初始化时调用
 */
/** 页面可见时的立即同步监听（保存引用，以便 stopDataSync 摘除） */
let visibilityHandler: (() => void) | null = null;

export function startDataSync(options?: { immediate?: boolean }): void {
  if (pollTimer) return; // 已启动

  console.log('[DataSync] 数据同步服务已启动');
  // 默认不在应用打开瞬间执行上传探测，避免首屏加载被网络检查拖慢。
  if (options?.immediate) {
    processQueue();
  }

  // 定时轮询
  pollTimer = setInterval(processQueue, SYNC_CONFIG.pollInterval);

  // 页面可见时立即检查（只注册一次，避免反复启停累积监听）
  if (!visibilityHandler) {
    visibilityHandler = () => {
      if (document.visibilityState === 'visible') {
        processQueue();
      }
    };
    document.addEventListener('visibilitychange', visibilityHandler);
  }
}

/** 停止数据同步服务 */
export function stopDataSync(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
    console.log('[DataSync] 数据同步服务已停止');
  }
  if (visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = null;
  }
}

/**
 * 手动触发立即同步
 */
export async function flushSync(): Promise<void> {
  await processQueue();
}

/**
 * 采集当前所有 localStorage 数据快照并加入队列
 * 用于应用启动时全量同步
 */
export function snapshotAndSync(): void {
  const clientId = getClientId();
  const dataKeys = [
    'mogu_employees',
    'mogu_attendance_records',
    'mogu_piecework_records',
    'mogu_mushroom_config',
    'mogu_shift_config',
    'mogu_room_production_config',
    'mogu_number_config',
    'stage1_raw_material_data',
    'stage1_bagging_weighing_data',
    'stage2_clean_area_production_data',
    'stage3_production_info_data',
    'mogu_capacity_cache',
    // 注意：不再把 'mogu_sync_queue' 自身塞进快照（会把待上传队列再上传一遍，体积翻倍）
  ];

  const snapshot: Record<string, unknown> = {};
  for (const key of dataKeys) {
    try {
      const value = localStorage.getItem(key);
      if (value) {
        snapshot[key] = JSON.parse(value);
      }
    } catch { /* ignore */ }
  }

  enqueueSync('full_snapshot', {
    client_id: clientId,
    timestamp: new Date().toISOString(),
    data: snapshot,
  });
}
