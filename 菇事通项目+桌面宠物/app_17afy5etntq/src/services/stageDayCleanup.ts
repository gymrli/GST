/**
 * 阶段计件「按当日考勤清理已生成记录」纯函数引擎（2026-10-04 增量 B 线 §B3）
 *
 * 职责：只做「判定 + 过滤」，不做工资重算——重算由调用方复用既有
 * recalcFrontDayRows / recalcBackDayRows / recalcHarvestWages。
 *
 * 口径（与生成严格口径同源，Q1：无考勤记录 = 未出勤）：
 *   - 判定顺序：已离职 → 当日调休/请假/缺勤 → 当日无考勤记录（三类互斥）；
 *   - 出勤（full/half）→ 不是候选；
 *   - 姓名匹配不到档案 → 无法判定，不产生候选；
 *   - hasData 判定 = quantity > 0 || dailyWage > 0（仅提示高亮，不影响可清理性）；
 *   - 鲜菇采收行无 per-person 产量（组级共享总量每行冗余存储），hasData 恒为 false；
 *     组内仅剩 1 行时禁止清理，输出「不可清理」提示项；
 *   - 纯函数、零 React。
 */

import {
  type IAttendanceRecord,
  isEmployeeActiveOn,
  resolveDayPresence,
} from '@/data/personnel';
import { type IStagePieceworkRecord, type IHarvestRecord } from '@/data/stagePiecework';

/** 清理原因（三类互斥，与生成跳过口径同源） */
export type CleanupReason = 'resigned' | 'rest-or-leave-or-absent' | 'no-record';

/** 清理原因 → 预览分组 / toast 文案 */
export const CLEANUP_REASON_LABEL: Record<CleanupReason, string> = {
  resigned: '已离职',
  'rest-or-leave-or-absent': '当日调休/请假/缺勤',
  'no-record': '当日无考勤记录',
};

/** 候选人员档案最小结构（IEmployee 可结构化赋值） */
export interface IPersonnelLike {
  id: string;
  name: string;
  resignationDate?: string;
}

/** 清理候选行 */
export interface IDayCleanupCandidate {
  rowId: string;
  name: string;
  position?: string;
  reason: CleanupReason;
  /** 该行是否已承载业务数据（quantity > 0 || dailyWage > 0） */
  hasData: boolean;
  /** 业务数据描述，如 '产量 12 袋 / 工资 96.00 元' */
  dataLabel?: string;
}

/** 鲜菇采收「不可清理」提示项（组内仅剩 1 人） */
export interface IDayCleanupBlockedItem {
  rowId: string;
  name: string;
  position?: string;
  reason: CleanupReason;
  groupName?: string;
}

/** 鲜菇采收扫描结果：可清理候选 + 不可清理提示项 */
export interface IHarvestCleanupScan {
  candidates: IDayCleanupCandidate[];
  blocked: IDayCleanupBlockedItem[];
}

/** 单遍构建 姓名 → 档案 Map（性能约定：禁止 O(N×M) find） */
function buildEmployeeMap(employees: IPersonnelLike[]): Map<string, IPersonnelLike> {
  const m = new Map<string, IPersonnelLike>();
  for (const e of employees) {
    const n = (e.name || '').trim();
    if (n) m.set(n, e);
  }
  return m;
}

/**
 * 产量数值格式化（项目格式规则）：架/天/小时 1 位小数，其余按单位原值展示。
 * 工资（元）固定 2 位小数，在 dataLabel 拼接处处理。
 */
function formatQuantityLabel(q: number, unit: string): string {
  if (unit === '架' || unit === '天' || unit === '小时') return (q || 0).toFixed(1);
  return String(q ?? 0);
}

/** 按当日考勤归类一行：返回清理原因；出勤（full/half）返回 null（非候选） */
function classifyRowPresence(
  emp: IPersonnelLike,
  attendanceRecords: IAttendanceRecord[],
  year: number,
  month: number,
  day: number,
): CleanupReason | null {
  if (!isEmployeeActiveOn(emp, year, month, day)) return 'resigned';
  const status = resolveDayPresence(emp, attendanceRecords, year, month, day);
  if (status === 'rest' || status === 'leave' || status === 'absent') {
    return 'rest-or-leave-or-absent';
  }
  if (status === 'none') return 'no-record';
  return null;
}

/**
 * 扫描当日已生成记录（前/后段阶段计件），找出「按当日考勤不应存在」的行。
 *
 * 说明：人工标记的调休行（isOnLeave）与顶岗行（isSubstitute）是有意录入的例外，
 * 不属于「误生成」，不产生候选。
 */
export function scanDayCleanupCandidates(p: {
  year: number;
  month: number;
  day: number;
  /** 仅当日、本阶段的行（由调用方过滤） */
  rows: IStagePieceworkRecord[];
  employees: IPersonnelLike[];
  attendanceRecords: IAttendanceRecord[];
}): IDayCleanupCandidate[] {
  const empMap = buildEmployeeMap(p.employees);
  const out: IDayCleanupCandidate[] = [];
  for (const r of p.rows) {
    const name = (r.name || '').trim();
    if (!name) continue;
    if (r.isOnLeave || r.isSubstitute) continue;
    const emp = empMap.get(name);
    if (!emp) continue; // 姓名匹配不到档案 → 无法判定，不产生候选
    const reason = classifyRowPresence(emp, p.attendanceRecords, p.year, p.month, p.day);
    if (!reason) continue; // 出勤（full/half）
    const hasData = (r.quantity || 0) > 0 || (r.dailyWage || 0) > 0;
    out.push({
      rowId: r.id,
      name,
      position: r.position,
      reason,
      hasData,
      dataLabel: hasData
        ? `产量 ${formatQuantityLabel(r.quantity, r.unit)} ${r.unit} / 工资 ${(r.dailyWage || 0).toFixed(2)} 元`
        : undefined,
    });
  }
  return out;
}

/**
 * 鲜菇采收版本（按行同构）。
 *
 * 差异：
 *  - 组级共享总量（batchPrimaryTotalYield / batchSecondaryTotalYield）每行冗余存储，
 *    行本身无 per-person 产量/工资 → hasData 恒为 false；
 *  - 组内仅剩 1 行时禁止清理 → 输出 blocked 提示项（预览中灰显标注），
 *    避免删空整组导致组级总量丢失。
 */
export function scanHarvestCleanupCandidates(p: {
  year: number;
  month: number;
  day: number;
  /** 仅当日的鲜菇采收行（可跨组，组内计数由本函数统计） */
  rows: IHarvestRecord[];
  employees: IPersonnelLike[];
  attendanceRecords: IAttendanceRecord[];
  /** 组别名称映射（可选，用于提示项展示） */
  groupNames?: Map<string, string>;
}): IHarvestCleanupScan {
  const empMap = buildEmployeeMap(p.employees);
  const groupRowCount = new Map<string, number>();
  for (const r of p.rows) {
    groupRowCount.set(r.groupId, (groupRowCount.get(r.groupId) || 0) + 1);
  }
  const candidates: IDayCleanupCandidate[] = [];
  const blocked: IDayCleanupBlockedItem[] = [];
  for (const r of p.rows) {
    const name = (r.name || '').trim();
    if (!name) continue;
    if (r.isOnLeave) continue; // 人工标记的「提前下班」行不属于误生成
    const emp = empMap.get(name);
    if (!emp) continue;
    const reason = classifyRowPresence(emp, p.attendanceRecords, p.year, p.month, p.day);
    if (!reason) continue;
    const base = { rowId: r.id, name, position: r.position, reason, hasData: false as const };
    if ((groupRowCount.get(r.groupId) || 0) <= 1) {
      blocked.push({ ...base, groupName: p.groupNames?.get(r.groupId) });
    } else {
      candidates.push(base);
    }
  }
  return { candidates, blocked };
}

/**
 * 应用清理：返回过滤后的新数组。
 * 幂等约定：无勾选、或勾选的 rowId 全部不存在于 rows 中 → 返回 prev 原引用。
 */
export function applyDayCleanup<T extends { id: string }>(rows: T[], checkedRowIds: string[]): T[] {
  if (!checkedRowIds || checkedRowIds.length === 0) return rows;
  const ids = new Set(checkedRowIds);
  let hit = false;
  for (const r of rows) {
    if (ids.has(r.id)) {
      hit = true;
      break;
    }
  }
  if (!hit) return rows;
  return rows.filter((r) => !ids.has(r.id));
}
