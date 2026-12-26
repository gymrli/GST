/**
 * 待完成任务备忘录（鹿茸菇生产部）
 *
 * 存储：按用户隔离的 localStorage（mogu_u{userId}_task_memo_items），
 *       登记进 userDataBackup 备份清单（isSettings + 本地优先合并白名单），
 *       换设备「下载数据」后任务不丢。
 *
 * 变更广播：写入后 bumpDataRevision()，独立窗口据此重读列表。
 */

import { getUserScopedKey } from './userScopedStorage';
import { bumpDataRevision } from './dataRevision';

/** 基础存储 key（实际读写走 getUserScopedKey） */
export const TASK_MEMO_BASE_KEY = 'task_memo_items';

/**
 * 双孢菇生产部专用存储 key（2026-12-12）
 *
 * 两个部门的备忘录各自独立存放：鹿茸菇的历史 key 保持 `task_memo_items` 不动
 * （历史数据零迁移），双孢菇用新的 `bsm_task_memo_items`。
 * 已同步登记到 userScopedStorage（按用户隔离）与 userDataBackup（换设备不丢）。
 */
export const BSM_TASK_MEMO_BASE_KEY = 'bsm_task_memo_items';

/** 优先级 */
export type TaskMemoPriority = 'high' | 'normal' | 'low';

/** 一条待完成任务 */
export interface ITaskMemo {
  /** 唯一标识 */
  id: string;
  /** 项目内容（必填） */
  content: string;
  /** 预计完成时间 YYYY-MM-DD（可为空串＝未定） */
  dueDate: string;
  /** 负责人（可空） */
  owner?: string;
  /** 优先级 */
  priority: TaskMemoPriority;
  /** 备注（可空） */
  note?: string;
  /** 是否已完成 */
  done: boolean;
  /** 创建时间（ISO） */
  createdAt: string;
  /** 完成时间（ISO，可空） */
  doneAt?: string;
}

export const TASK_MEMO_PRIORITY_CONFIG: Record<
  TaskMemoPriority,
  { label: string; color: string; bgColor: string; order: number }
> = {
  high: { label: '紧急', color: '#dc2626', bgColor: '#fee2e2', order: 0 },
  normal: { label: '普通', color: '#2563eb', bgColor: '#dbeafe', order: 1 },
  low: { label: '较低', color: '#6b7280', bgColor: '#f3f4f6', order: 2 },
};

/** 生成唯一 id */
export function createTaskMemoId(): string {
  return `tm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 规范化一条记录（容错历史/脏数据） */
function normalizeMemo(raw: unknown): ITaskMemo | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const content = typeof r.content === 'string' ? r.content : '';
  if (!content.trim()) return null;
  const rawPriority = typeof r.priority === 'string' ? r.priority : 'normal';
  const priority: TaskMemoPriority =
    rawPriority === 'high' || rawPriority === 'low' || rawPriority === 'normal'
      ? rawPriority
      : 'normal';
  return {
    id: typeof r.id === 'string' && r.id ? r.id : createTaskMemoId(),
    content,
    dueDate: typeof r.dueDate === 'string' ? r.dueDate : '',
    owner: typeof r.owner === 'string' ? r.owner : '',
    priority,
    note: typeof r.note === 'string' ? r.note : '',
    done: r.done === true,
    createdAt: typeof r.createdAt === 'string' && r.createdAt ? r.createdAt : new Date().toISOString(),
    doneAt: typeof r.doneAt === 'string' ? r.doneAt : undefined,
  };
}

/**
 * 读取全部任务（按预计完成时间升序：未定完成时间的排在最后）
 *
 * @param baseKey 存储基础键；默认鹿茸菇 `task_memo_items`，
 *                双孢菇传 `bsm_task_memo_items`（两部门互不可见）
 */
export function loadTaskMemos(baseKey: string = TASK_MEMO_BASE_KEY): ITaskMemo[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(baseKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeMemo)
      .filter((m): m is ITaskMemo => m !== null)
      .sort(compareTaskMemo);
  } catch {
    return [];
  }
}

/**
 * 保存全部任务（覆盖写 + 广播变更）
 *
 * @param baseKey 存储基础键（必须与 loadTaskMemos 一致，否则会写到另一个部门）
 */
export function saveTaskMemos(list: ITaskMemo[], baseKey: string = TASK_MEMO_BASE_KEY): void {
  try {
    localStorage.setItem(getUserScopedKey(baseKey), JSON.stringify(list));
  } catch {
    /* 配额不足等异常：不抛出，界面自行提示 */
  }
  bumpDataRevision();
}

/** 排序：未完成优先 → 优先级 → 预计完成时间升序（无日期最后）→ 创建时间 */
export function compareTaskMemo(a: ITaskMemo, b: ITaskMemo): number {
  if (a.done !== b.done) return a.done ? 1 : -1;
  const pa = TASK_MEMO_PRIORITY_CONFIG[a.priority]?.order ?? 1;
  const pb = TASK_MEMO_PRIORITY_CONFIG[b.priority]?.order ?? 1;
  if (pa !== pb) return pa - pb;
  if (!!a.dueDate !== !!b.dueDate) return a.dueDate ? -1 : 1;
  if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
  return a.createdAt < b.createdAt ? -1 : 1;
}

/** 北京时间今天的 YYYY-MM-DD */
export function todayDateStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** 相对今天的天数差（正数＝还剩几天，负数＝已逾期） */
export function daysUntil(dueDate: string): number | null {
  if (!dueDate) return null;
  const parts = dueDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const due = new Date(parts[0], parts[1] - 1, parts[2]);
  const today = new Date();
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((due.getTime() - t0.getTime()) / 86400000);
}

/** 统计（用于顶部汇总条） */
export function summarizeTaskMemos(list: ITaskMemo[]): {
  total: number;
  pending: number;
  done: number;
  overdue: number;
  dueToday: number;
} {
  let pending = 0;
  let done = 0;
  let overdue = 0;
  let dueToday = 0;
  for (const m of list) {
    if (m.done) {
      done += 1;
      continue;
    }
    pending += 1;
    const d = daysUntil(m.dueDate);
    if (d === null) continue;
    if (d < 0) overdue += 1;
    else if (d === 0) dueToday += 1;
  }
  return { total: list.length, pending, done, overdue, dueToday };
}
