/**
 * 增量同步服务
 *
 * 定时从服务器拉取数据变更（pull），实现多端数据同步。
 * 与 dataSyncService.ts 的上传（push）互补，形成双向同步。
 *
 * 策略（参考 multi-terminal-sync-optimization 方案）：
 *   - 增量拉取：携带本地最后同步时间戳，仅返回变更数据
 *   - 优雅降级：服务器不支持 /api/sync/pull 时静默跳过
 *   - 变更通知：拉取到变更后 dispatch 自定义事件，触发 UI 刷新
 */

import { getClientId } from './clientIdentity';
import { getCurrentUserId } from './authService';
import { fetchWithTimeout, getServerBaseUrl, checkServerHealth } from './serverApi';
import { getStorageAdapter } from './storageAdapter';
import {
  detectAttendanceRecordConflicts,
  attendanceRecordKey,
  type AttendanceRecordLike,
  type AttendanceRecordConflict,
} from './conflictDetector';

/** 可同步的数据表名 */
export type SyncableTable =
  | 'employees'
  | 'attendance_records'
  | 'piecework_records'
  | 'mushroom_config'
  | 'shift_config'
  | 'room_production_config'
  | 'number_config'
  | 'bsm_employees'
  | 'bsm_attendance_records';

/** 所有可同步表 */
export const ALL_SYNCABLE_TABLES: SyncableTable[] = [
  'employees',
  'attendance_records',
  'piecework_records',
  'mushroom_config',
  'shift_config',
  'room_production_config',
  'number_config',
  'bsm_employees',
  'bsm_attendance_records',
];

/** localStorage key：记录每表最后同步时间戳 */
const LAST_SYNC_KEY = 'mogu_last_sync_time';

/** 自定义事件名：本地数据被增量拉取更新后 dispatch */
export const DATA_UPDATED_EVENT = 'mogu-data-updated';

/** 增量拉取结果 */
export interface IncrementalSyncResult {
  /** 本次实际拉取的表名列表 */
  pulledTables: string[];
  /** 有变更数据的表名列表 */
  changedTables: string[];
  /** 是否因服务器不支持而跳过 */
  skipped: boolean;
  /** 错误信息 */
  error?: string;
}

/** 读取所有表的最后同步时间戳映射 */
function loadLastSyncMap(): Record<string, string> {
  try {
    const saved = localStorage.getItem(LAST_SYNC_KEY);
    if (saved) return JSON.parse(saved);
  } catch { /* ignore */ }
  return {};
}

/** 保存最后同步时间戳映射 */
function saveLastSyncMap(map: Record<string, string>): void {
  try {
    localStorage.setItem(LAST_SYNC_KEY, JSON.stringify(map));
  } catch { /* ignore */ }
}

/** 获取指定表的最后同步时间 */
export function getLastSyncTime(table: SyncableTable): string | null {
  return loadLastSyncMap()[table] || null;
}

/** 更新指定表的最后同步时间 */
export function setLastSyncTime(table: SyncableTable, time: string): void {
  const map = loadLastSyncMap();
  map[table] = time;
  saveLastSyncMap(map);
}

/** 获取所有表中最小的时间戳（作为 since_time 参数） */
function getMinSyncTime(): string | undefined {
  const map = loadLastSyncMap();
  const times = Object.values(map);
  if (times.length === 0) return undefined;
  return times.reduce((min, t) => (t < min ? t : min));
}

/**
 * 从服务器拉取增量变更数据
 *
 * @param tables 要拉取的表名列表
 * @param options.forceFull 是否强制全量拉取（忽略 since_time）
 */
export async function pullIncrementalChanges(
  tables: SyncableTable[],
  options?: { forceFull?: boolean },
): Promise<IncrementalSyncResult> {
  const clientId = getClientId();

  // 先检查服务器可用性
  const healthy = await checkServerHealth();
  if (!healthy) {
    return { pulledTables: [], changedTables: [], skipped: true, error: 'server_unreachable' };
  }

  const sinceTime = options?.forceFull ? undefined : getMinSyncTime();

  // 一次性清理本地残留的模拟人员数据（标记幂等）
  void cleanupLegacyMockEmployees();

  try {
    const resp = await fetchWithTimeout(
      `${getServerBaseUrl()}/api/sync/pull`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tables,
          since_time: sinceTime,
          client_id: clientId,
          user_id: getCurrentUserId() ?? undefined,
        }),
      },
      15000,
    );

    // 服务器不支持该接口 → 静默跳过
    if (resp.status === 404) {
      console.log('[IncrementalSync] /api/sync/pull not supported (404), skipping');
      return { pulledTables: [], changedTables: [], skipped: true };
    }

    if (!resp.ok) {
      console.warn(`[IncrementalSync] pull failed: ${resp.status}`);
      return { pulledTables: [], changedTables: [], skipped: false, error: `http_${resp.status}` };
    }

    const data = await resp.json();
    if (!data.success) {
      return { pulledTables: [], changedTables: [], skipped: false, error: data.error || 'unknown' };
    }

    const serverData = data.data || {};
    const serverTime: string = serverData.server_time || new Date().toISOString();
    const changedTables: string[] = [];
    const pulledTables: string[] = [];

    // 逐表应用变更
    for (const table of tables) {
      const tableData = serverData[table];
      if (!tableData || !tableData.items) {
        continue;
      }

      pulledTables.push(table);

      const items = tableData.items;
      if (items.length === 0) {
        // 无变更，仅更新时间戳
        setLastSyncTime(table, tableData.latest_time || serverTime);
        continue;
      }

      changedTables.push(table);

      try {
        await applyPulledChanges(table, items);
        setLastSyncTime(table, tableData.latest_time || serverTime);
      } catch (err) {
        console.error(`[IncrementalSync] apply failed for ${table}:`, err);
        // 不更新时间戳，下次重试
      }
    }

    if (changedTables.length > 0) {
      console.log(`[IncrementalSync] pulled ${pulledTables.length} tables, changed: ${changedTables.join(', ')}`);
      notifyDataUpdated(changedTables as SyncableTable[]);
    }

    return { pulledTables, changedTables, skipped: false };
  } catch (err) {
    console.warn('[IncrementalSync] pull error:', err);
    return { pulledTables: [], changedTables: [], skipped: false, error: 'network_error' };
  }
}

/**
 * 一次性清理：构建期写入本地的模拟人员数据（IndexedDB employees / bsm_employees）。
 * 服务器端已于 2026-09-13 清洗历史批次；本地残留记录（空名或已知模拟名）在此删除。
 * 执行一次后写入 localStorage 标记，不再重复。
 */
const MOCK_CLEANUP_FLAG = 'mogu_mock_cleanup_20260913';
const MOCK_EMPLOYEE_NAMES = new Set([
  '王大伟', '李小红', '张志强', '刘美丽', '陈建国', '赵丽华', '孙明远', '周秀英',
]);

async function cleanupLegacyMockEmployees(): Promise<void> {
  try {
    if (typeof localStorage === 'undefined') return;
    if (localStorage.getItem(MOCK_CLEANUP_FLAG)) return;
    const adapter = getStorageAdapter();
    let removed = 0;
    for (const table of ['employees', 'bsm_employees'] as SyncableTable[]) {
      const all = await adapter.loadAll(table);
      for (const [key, rec] of all) {
        const name = String((rec as Record<string, unknown>)?.name ?? '').trim();
        if (!name || MOCK_EMPLOYEE_NAMES.has(name)) {
          await adapter.deleteData(table, key);
          removed++;
        }
      }
    }
    localStorage.setItem(MOCK_CLEANUP_FLAG, '1');
    if (removed > 0) {
      console.log(`[IncrementalSync] legacy mock employees cleaned: ${removed}`);
      notifyDataUpdated(['employees', 'bsm_employees']);
    }
  } catch (err) {
    console.warn('[IncrementalSync] mock cleanup skipped:', err);
  }
}

/** 自定义事件名：考勤同步出现记录级冲突（需用户人工裁决，不静默覆盖） */
export const ATTENDANCE_SYNC_CONFLICT_EVENT = 'mogu-attendance-sync-conflict';

/**
 * 将拉取的数据应用到本地存储（IndexedDB）
 *
 * 考勤表（attendance_records / bsm_attendance_records）走记录级冲突检测合并：
 *  - 无冲突的服务器变更正常合入（本地 SSOT 'all' 数组按 员工ID|日期 粒度合并）；
 *  - 同键不同值的冲突记录**不静默覆盖**，收集后派发 ATTENDANCE_SYNC_CONFLICT_EVENT，
 *    由 AttendanceConflictDialog 弹窗供用户选择（保留本地 / 采用服务器）。
 */
async function applyPulledChanges(table: SyncableTable, items: unknown[]): Promise<void> {
  const adapter = getStorageAdapter();

  // 配置类数据（单对象）→ saveData
  if (table.endsWith('_config')) {
    // 取最后一条作为最新配置
    const latest = items[items.length - 1];
    if (latest) {
      await adapter.saveData(table, 'current', latest);
    }
    return;
  }

  // 考勤表：本地 SSOT 为 'all' 键下的数组，按记录级冲突检测合并
  if (table === 'attendance_records' || table === 'bsm_attendance_records') {
    await applyAttendanceChanges(table, items);
    return;
  }

  // 其他数组类数据 → 逐条写入
  for (const item of items) {
    const record = item as Record<string, unknown>;
    const id = String(record.id || record.key || Date.now());
    await adapter.saveData(table, id, record);
  }
}

/**
 * 应用考勤表的服务器变更（记录级冲突检测 + 日期粒度合并）
 */
async function applyAttendanceChanges(
  table: 'attendance_records' | 'bsm_attendance_records',
  items: unknown[],
): Promise<void> {
  const adapter = getStorageAdapter();
  const localRecords = ((await adapter.loadData(table, 'all')) || []) as AttendanceRecordLike[];
  const incoming = (items || []).filter(
    (r): r is AttendanceRecordLike =>
      !!r && typeof r === 'object'
      && typeof (r as AttendanceRecordLike).employeeId === 'string'
      && typeof (r as AttendanceRecordLike).date === 'string',
  );

  // 记录级冲突检测：同键不同值 → 交由用户裁决，不静默覆盖
  const conflicts = detectAttendanceRecordConflicts(localRecords, incoming);
  if (conflicts.length > 0) {
    window.dispatchEvent(
      new CustomEvent<AttendanceSyncConflictDetail>(ATTENDANCE_SYNC_CONFLICT_EVENT, {
        detail: { table, conflicts },
      }),
    );
  }

  // 无冲突的变更按 员工ID|日期 粒度合入本地数组
  const conflictKeys = new Set(conflicts.map((c) => attendanceRecordKey(c)));
  const merged = [...localRecords];
  const indexByKey = new Map<string, number>();
  merged.forEach((r, idx) => indexByKey.set(attendanceRecordKey(r), idx));

  let changed = false;
  for (const rec of incoming) {
    const key = attendanceRecordKey(rec);
    if (conflictKeys.has(key)) continue; // 冲突记录待用户裁决
    const existIdx = indexByKey.get(key);
    if (existIdx === undefined) {
      merged.push({ ...rec });
      indexByKey.set(key, merged.length - 1);
      changed = true;
    } else if (
      merged[existIdx].status !== rec.status
      || Number(merged[existIdx].overtimeHours || 0) !== Number(rec.overtimeHours || 0)
    ) {
      merged[existIdx] = { ...merged[existIdx], ...rec };
      changed = true;
    }
  }

  if (changed) {
    await adapter.saveData(table, 'all', merged);
  }
}

/** 考勤同步冲突事件负载 */
export interface AttendanceSyncConflictDetail {
  /** 冲突表名 */
  table: 'attendance_records' | 'bsm_attendance_records';
  /** 冲突清单 */
  conflicts: AttendanceRecordConflict[];
}

/**
 * 派发数据更新自定义事件
 * Layout 监听此事件后重新加载受影响的数据
 */
function notifyDataUpdated(changedTables: SyncableTable[]): void {
  window.dispatchEvent(
    new CustomEvent(DATA_UPDATED_EVENT, {
      detail: { changedTables },
    }),
  );
}