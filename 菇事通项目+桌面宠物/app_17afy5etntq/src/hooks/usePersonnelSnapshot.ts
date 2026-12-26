import { useCallback, useEffect, useState } from 'react';
import type { IEmployee, IAttendanceRecord } from '@/data/personnel';
import { getStorageAdapter } from '@/services/storageAdapter';
import { useDataRevision } from './useDataRevision';

/** localStorage 镜像 key（IndexedDB 不可用时的降级读取源，与 Layout 保持一致） */
const MIRROR_KEYS = {
  lr: {
    employees: 'personnel_employees_data',
    attendance: 'personnel_attendance_data',
  },
  bsm: {
    employees: 'bsm_personnel_employees_data',
    attendance: 'bsm_personnel_attendance_data',
  },
} as const;

/**
 * 独立窗口的数据作用域（2026-12-12）
 *
 * - `lr`  ：鹿茸菇生产部（employees / attendance_records）
 * - `bsm` ：双孢菇生产部（bsm_employees / bsm_attendance_records），与鹿茸菇完全隔离
 */
export type SnapshotScope = keyof typeof MIRROR_KEYS;

const STORE_NAMES: Record<SnapshotScope, { employees: string; attendance: string }> = {
  lr: { employees: 'employees', attendance: 'attendance_records' },
  bsm: { employees: 'bsm_employees', attendance: 'bsm_attendance_records' },
};

/**
 * 读取整表数据：优先 IndexedDB（与业务侧同一适配器），失败/为空时回退 localStorage 镜像
 */
async function readAll<T>(storeName: string, mirrorKey: string): Promise<T[] | null> {
  try {
    const adapter = getStorageAdapter();
    const data = await adapter.loadData(storeName, 'all');
    if (Array.isArray(data) && data.length > 0) return data as T[];
    if (Array.isArray(data)) {
      // IndexedDB 有记录但为空数组：仍尝试镜像（历史数据可能只在镜像里）
      const mirrored = readMirror<T>(mirrorKey);
      return mirrored ?? (data as T[]);
    }
  } catch {
    /* 适配器不可用 → 走镜像 */
  }
  return readMirror<T>(mirrorKey);
}

function readMirror<T>(key: string): T[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

/**
 * 独立窗口专用的人员/考勤数据快照
 *
 * 独立窗口不在 Layout 的 React 树内，拿不到 PersonnelContext / BsmContext，
 * 因此直接从存储层读取；并通过全局修订号感知主窗口的数据变更后自动重读。
 *
 * @param scope 数据作用域：鹿茸菇 `lr`（默认）/ 双孢菇 `bsm`（两部门数据互不可见）
 * @param options.withAttendance 是否连考勤表一起读。
 *   **默认 true**（浮窗考勤查询需要）。只用到人员的页面（如耗材申购页）传 false，
 *   可省掉一次全量考勤表读取 —— 鹿茸菇考勤实测约 9.7MB，
 *   `loadData` + JSON.parse 会阻塞主线程 200ms 以上（2026-12-15 输入延迟排查）。
 */
export function usePersonnelSnapshot(
  scope: SnapshotScope = 'lr',
  options: { withAttendance?: boolean } = {},
): {
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  ready: boolean;
  reload: () => Promise<void>;
} {
  const withAttendance = options.withAttendance !== false;
  const [employees, setEmployees] = useState<IEmployee[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<IAttendanceRecord[]>([]);
  const [ready, setReady] = useState(false);
  const revision = useDataRevision(2000);

  const mirror = MIRROR_KEYS[scope];
  const stores = STORE_NAMES[scope];

  const reload = useCallback(async () => {
    // 重读期间先落回未就绪，避免残留上一份数据（尤其切换作用域时）
    setReady(false);
    const emps = await readAll<IEmployee>(stores.employees, mirror.employees);
    setEmployees(emps ?? []);
    if (withAttendance) {
      const atts = await readAll<IAttendanceRecord>(stores.attendance, mirror.attendance);
      setAttendanceRecords(atts ?? []);
    } else {
      // 不需要考勤时**完全跳过读取**（含 IndexedDB 与 localStorage 镜像）
      setAttendanceRecords([]);
    }
    setReady(true);
  }, [mirror.employees, mirror.attendance, stores.employees, stores.attendance, withAttendance]);

  useEffect(() => {
    void reload();
  }, [reload, revision]);

  return { employees, attendanceRecords, ready, reload };
}
