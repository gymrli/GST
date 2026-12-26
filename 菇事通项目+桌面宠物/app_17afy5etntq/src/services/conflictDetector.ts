/**
 * 冲突检测服务
 *
 * 在本地数据上传前，与服务器版本进行比较。
 * 如果服务器数据更新（其他终端已修改），返回冲突信息，
 * 由 UI 弹出冲突解决弹窗供用户选择。
 *
 * 优雅降级：服务器不支持 /api/sync/version 时返回无冲突。
 */

import { getClientId } from './clientIdentity';
import { fetchWithTimeout, getServerBaseUrl } from './serverApi';

/** 冲突信息 */
export interface ConflictInfo {
  /** 是否存在冲突 */
  hasConflict: boolean;
  /** 数据表名 */
  table: string;
  /** 本地最后修改时间 */
  localTimestamp: string | null;
  /** 服务器最后修改时间 */
  serverTimestamp: string | null;
  /** 服务器比本地新多少毫秒 */
  serverNewerBy: number;
  /** 待上传的 payload（冲突时暂存，用户选择覆盖时直接上传） */
  pendingPayload?: unknown;
}

/** localStorage key：记录各表本地最后修改时间 */
const LOCAL_MODIFIED_KEY = 'mogu_local_modified_times';

/** 加载本地修改时间映射 */
function loadLocalModifiedMap(): Record<string, string> {
  try {
    const saved = localStorage.getItem(LOCAL_MODIFIED_KEY);
    if (saved) return JSON.parse(saved);
  } catch { /* ignore */ }
  return {};
}

/** 保存本地修改时间映射 */
function saveLocalModifiedMap(map: Record<string, string>): void {
  try {
    localStorage.setItem(LOCAL_MODIFIED_KEY, JSON.stringify(map));
  } catch { /* ignore */ }
}

/**
 * 更新指定表的本地修改时间
 */
export function trackLocalModification(table: string): void {
  const map = loadLocalModifiedMap();
  map[table] = new Date().toISOString();
  saveLocalModifiedMap(map);
}

/**
 * 获取指定表的本地最后修改时间
 */
export function getLocalModifiedTime(table: string): string | null {
  return loadLocalModifiedMap()[table] || null;
}

/**
 * 检查服务器是否有更新的数据
 *
 * @param table 数据表名
 * @param localTimestamp 本地最后修改时间（可选，默认从 localStorage 读取）
 * @returns 冲突信息
 */
export async function checkServerVersion(
  table: string,
  localTimestamp?: string | null,
): Promise<ConflictInfo> {  const localTs = localTimestamp ?? getLocalModifiedTime(table);
  const clientId = getClientId();

  const baseInfo: ConflictInfo = {
    hasConflict: false,
    table,
    localTimestamp: localTs,
    serverTimestamp: null,
    serverNewerBy: 0,
  };

  try {
    const params = new URLSearchParams({
      table,
      client_id: clientId,
    });
    if (localTs) params.set('local_time', localTs);

    const resp = await fetchWithTimeout(
      `${getServerBaseUrl()}/api/sync/version?${params.toString()}`,
      { method: 'GET' },
      5000,
    );

    // 服务器不支持 → 无冲突，直接上传
    if (resp.status === 404) {
      return baseInfo;
    }

    if (!resp.ok) {
      // 网络错误等 → fail-open，不阻止上传
      console.warn(`[ConflictDetector] version check failed: ${resp.status}`);
      return baseInfo;
    }

    const data = await resp.json();
    if (!data.success) return baseInfo;

    const serverTs: string | null = data.data?.update_time || null;

    if (!serverTs) return baseInfo;

    const localTime = localTs ? new Date(localTs).getTime() : 0;
    const serverTime = new Date(serverTs).getTime();
    const diff = serverTime - localTime;

    // 服务器数据比本地新 1 秒以上 → 冲突
    if (diff > 1000) {
      console.log(`[ConflictDetector] conflict on ${table}: server newer by ${diff}ms`);
      return {
        ...baseInfo,
        hasConflict: true,
        serverTimestamp: serverTs,
        serverNewerBy: diff,
      };
    }

    return { ...baseInfo, serverTimestamp: serverTs };
  } catch {
    // 网络错误 → fail-open
    return baseInfo;
  }
}

// ==================== B2：考勤记录级冲突检测 ====================

/** 考勤记录（与 IAttendanceRecord 结构一致的最小字段集） */
export interface AttendanceRecordLike {
  employeeId: string;
  date: string; // YYYY-MM-DD
  status: string;
  overtimeHours: number;
}

/** 单条考勤记录冲突 */
export interface AttendanceRecordConflict {
  /** 员工 ID */
  employeeId: string;
  /** 日期（YYYY-MM-DD） */
  date: string;
  /** 本地记录 */
  local: AttendanceRecordLike;
  /** 服务器记录 */
  server: AttendanceRecordLike;
}

/** 生成考勤记录的合并键：员工ID|日期 */
export function attendanceRecordKey(r: Pick<AttendanceRecordLike, 'employeeId' | 'date'>): string {
  return `${r.employeeId}|${r.date}`;
}

/** 判断两条考勤记录的业务字段是否等价 */
function isSameAttendanceRecord(
  a: AttendanceRecordLike,
  b: AttendanceRecordLike,
): boolean {
  return a.status === b.status
    && Number(a.overtimeHours || 0) === Number(b.overtimeHours || 0);
}

/**
 * 记录级考勤冲突检测（B2：同步方向冲突不再静默覆盖）
 *
 * 将服务器下发的记录与本地记录按「员工ID|日期」键逐条比对：
 *  - 本地无该键 → 新增（无冲突）；
 *  - 本地有该键且字段相同 → 无冲突，跳过；
 *  - 本地有该键但字段不同 → 冲突（调用方应弹出冲突选择框，不得静默覆盖任何一方）。
 *
 * @param localRecords 本地考勤记录（IndexedDB / 当前 state）
 * @param serverRecords 服务器下发的考勤记录
 * @returns 冲突清单（按 日期+员工 排序）
 */
export function detectAttendanceRecordConflicts(
  localRecords: AttendanceRecordLike[],
  serverRecords: AttendanceRecordLike[],
): AttendanceRecordConflict[] {
  const localByKey = new Map<string, AttendanceRecordLike>();
  for (const r of localRecords || []) {
    if (!r || !r.employeeId || !r.date) continue;
    localByKey.set(attendanceRecordKey(r), r);
  }

  const conflicts: AttendanceRecordConflict[] = [];
  for (const r of serverRecords || []) {
    if (!r || !r.employeeId || !r.date) continue;
    const local = localByKey.get(attendanceRecordKey(r));
    if (!local) continue;
    if (!isSameAttendanceRecord(local, r)) {
      conflicts.push({
        employeeId: r.employeeId,
        date: r.date,
        local,
        server: r,
      });
    }
  }
  return conflicts;
}