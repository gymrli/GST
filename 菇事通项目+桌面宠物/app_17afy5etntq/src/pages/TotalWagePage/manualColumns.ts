/**
 * 总工资核算页：9 个人工录入列的持久化 helper（2026-10-04 增量）
 *
 * 存储结构：`{ [year-month]: { [姓名]: number } }`（按人 + 月），**每列一个 localStorage key**。
 * 作用域：user（与现有 total_wage_* 惯例一致），全部登记进 userDataBackup。
 * 同步口径：登记 isSettings 但加入 MERGEABLE_RECORD_DATA_TYPES，下载时**本地优先合并**
 *（本机新录入的值不被服务器快照覆盖）。
 * 空值统一按 0 参与计算与显示。
 */

import { getUserScopedKey } from '@/services/userScopedStorage';

/** 9 个人工列 id（与 TotalWageColumnId 中的人工列一一对应） */
export type ManualColumnId =
  | 'fullAttendanceBonus'
  | 'pieceBonus'
  | 'holidayBonus'
  | 'lingguTimedDays'
  | 'lingguTimedHours'
  | 'lingguAttendPay'
  | 'lingguTimedPay'
  | 'shuangbaoAttendDays'
  | 'shuangbaoAttendPay';

/** 人工列 id → localStorage key（每列一个 key，禁止改名/删除） */
export const MANUAL_COLUMN_KEYS: Record<ManualColumnId, string> = {
  fullAttendanceBonus: 'total_wage_full_attendance_bonus',
  pieceBonus: 'total_wage_piece_bonus',
  holidayBonus: 'total_wage_holiday_bonus',
  lingguTimedDays: 'total_wage_linggu_timed_days',
  lingguTimedHours: 'total_wage_linggu_timed_hours',
  lingguAttendPay: 'total_wage_linggu_attendance_pay',
  lingguTimedPay: 'total_wage_linggu_timed_pay',
  shuangbaoAttendDays: 'total_wage_shuangbao_attendance_days',
  shuangbaoAttendPay: 'total_wage_shuangbao_attendance_pay',
};

/** 全部人工列 id（稳定顺序） */
export const MANUAL_COLUMN_IDS: ManualColumnId[] = [
  'fullAttendanceBonus',
  'pieceBonus',
  'holidayBonus',
  'lingguTimedDays',
  'lingguTimedHours',
  'lingguAttendPay',
  'lingguTimedPay',
  'shuangbaoAttendDays',
  'shuangbaoAttendPay',
];

/** 单个人工列的存储结构：`{ [year-month]: { [姓名]: number } }` */
export type ManualColumnMonthMap = Record<string, Record<string, number>>;

/** 9 个人工列的完整存储（按列 id 聚合） */
export type ManualColumnStore = Record<ManualColumnId, ManualColumnMonthMap>;

/** 读取单个人工列（坏数据回退空对象） */
function loadOne(key: string): ManualColumnMonthMap {
  try {
    const raw = localStorage.getItem(getUserScopedKey(key));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as ManualColumnMonthMap;
      }
    }
  } catch { /* ignore */ }
  return {};
}

/** 加载全部人工列（缺省全空） */
export function loadManualColumns(): ManualColumnStore {
  const store = {} as ManualColumnStore;
  for (const id of MANUAL_COLUMN_IDS) {
    store[id] = loadOne(MANUAL_COLUMN_KEYS[id]);
  }
  return store;
}

/** 持久化单个人工列（整体覆盖该列 key） */
export function saveManualColumn(col: ManualColumnId, data: ManualColumnMonthMap): void {
  try {
    localStorage.setItem(getUserScopedKey(MANUAL_COLUMN_KEYS[col]), JSON.stringify(data));
  } catch { /* ignore */ }
}

/** 读取某列某月某人的值（非法/缺失一律归 0） */
export function getManualValue(
  s: ManualColumnStore,
  col: ManualColumnId,
  mk: string,
  name: string,
): number {
  const v = s[col]?.[mk]?.[name];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * 写入某列某月某人的值，返回**新的** store（不可变更新；调用方负责持久化对应列）。
 */
export function setManualValue(
  s: ManualColumnStore,
  col: ManualColumnId,
  mk: string,
  name: string,
  v: number,
): ManualColumnStore {
  const safeV = typeof v === 'number' && Number.isFinite(v) ? v : 0;
  const cur = s[col] || {};
  const monthMap = { ...(cur[mk] || {}), [name]: safeV };
  return { ...s, [col]: { ...cur, [mk]: monthMap } };
}
