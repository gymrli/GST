/**
 * 非计件计时录入（2026-12-05 用户需求）
 *
 * 场景：给**没有计件产量**的人员补录计时出勤（如设备检修、临时补班）。
 * 录入字段：姓名 / 日期 / 计时出勤（小时）/ 备注说明。
 * 计算口径（用户确认）：
 *   - 小时累加到总工资核算「鹿茸菇计时（小时）」列；
 *   - 按 **13 元/小时** 计入「鹿茸菇计时（元）」；
 *   - 完整记录写入**任务备忘录**留痕（每次保存合并成一条，避免刷屏）。
 *
 * 存储：`total_wage_non_piece_timed`（user 作用域，设置项，随备份/云端同步）
 *   结构：{ [YYYY-MM]: INonPieceTimedRecord[] }
 */

import { getUserScopedKey } from '@/services/userScopedStorage';
import { readJsonValue } from '@/services/localJsonStorage';
import {
  createTaskMemoId,
  loadTaskMemos,
  saveTaskMemos,
  type ITaskMemo,
} from '@/services/taskMemo';

/** 存储 key（基础 key，读写经 getUserScopedKey） */
export const NON_PIECE_TIMED_KEY = 'total_wage_non_piece_timed';

/** 非计件计时单价（元/小时，2026-12-05 用户定案） */
export const NON_PIECE_TIMED_RATE = 13;

/** 一条非计件计时记录 */
export interface INonPieceTimedRecord {
  id: string;
  /** 日期 YYYY-MM-DD */
  date: string;
  name: string;
  /** 计时出勤（小时） */
  hours: number;
  /** 备注说明 */
  note: string;
  createdAt: string;
  /** 已写入的任务备忘录 id（防重复写） */
  memoId?: string;
}

/** 按月份归档：{ [YYYY-MM]: 记录[] } */
export type NonPieceTimedStore = Record<string, INonPieceTimedRecord[]>;

/** 日期 → 月份键（YYYY-MM）；非法日期返回 '' */
export function monthKeyOfDate(date: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(date ?? '').trim());
  if (!m) return '';
  const month = Number(m[2]);
  if (month < 1 || month > 12) return '';
  return `${m[1]}-${String(month).padStart(2, '0')}`;
}

/** 生成记录 id */
export function createNonPieceTimedId(): string {
  return `npt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** 规范化单条记录（容错历史/脏数据） */
function normalizeRecord(raw: unknown): INonPieceTimedRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  if (!name) return null;
  const date = typeof r.date === 'string' ? r.date.trim() : '';
  const hours = Math.round(num(r.hours) * 100) / 100;
  if (!date || hours <= 0) return null;
  return {
    id: typeof r.id === 'string' && r.id ? r.id : createNonPieceTimedId(),
    date,
    name,
    hours,
    note: typeof r.note === 'string' ? r.note : '',
    createdAt: typeof r.createdAt === 'string' && r.createdAt ? r.createdAt : new Date().toISOString(),
    ...(typeof r.memoId === 'string' && r.memoId ? { memoId: r.memoId } : {}),
  };
}

/** 读取全部记录（按月份键归档；坏数据丢弃） */
export function loadNonPieceTimed(): NonPieceTimedStore {
  try {
    const parsed = readJsonValue(getUserScopedKey(NON_PIECE_TIMED_KEY));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: NonPieceTimedStore = {};
    for (const [key, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}$/.test(key) || !Array.isArray(list)) continue;
      const recs = list.map(normalizeRecord).filter((x): x is INonPieceTimedRecord => !!x);
      if (recs.length > 0) out[key] = recs;
    }
    return out;
  } catch {
    return {};
  }
}

/** 保存全部记录 */
export function saveNonPieceTimed(store: NonPieceTimedStore): void {
  try {
    localStorage.setItem(getUserScopedKey(NON_PIECE_TIMED_KEY), JSON.stringify(store));
  } catch {
    /* 配额不足等异常：不抛出 */
  }
}

/** 取某月记录（按日期升序） */
export function recordsOfMonth(
  store: NonPieceTimedStore,
  monthKey: string,
): INonPieceTimedRecord[] {
  const list = store[monthKey] || [];
  return [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** 每人汇总（供工资核算叠加 + 备注展示） */
export interface INonPieceTimedSummary {
  /** 合计小时 */
  hours: number;
  /** 明细备注（如「12-03 4h 临时补班；12-05 6h 设备检修」） */
  note: string;
  /** 记录条数 */
  count: number;
  /**
   * 有录入的日号集合（2026-12-15 需求 3 新增）
   *
   * 用于「出勤当日无产量 → 按计时计算」时排除这些天：
   * 这些天已按非计件计时录入发过钱，不能再叠加一次自动计时。
   */
  days: number[];
  /**
   * 逐日小时明细（2026-12-15 新增：按日去重）
   *
   * 包月员工的出勤日已被「包月计时核算」计薪（出勤工资 / 计时工资），
   * 这些天再录非计件计时会重复发钱 → 计算时按天剔除（见 `effectiveNonPieceHours`）。
   */
  byDay: Array<{ day: number; hours: number }>;
}

/**
 * 2026-12-15：按「已覆盖日」过滤非计件计时小时（防重复发薪）
 *
 * 场景：包月（核算方式 = 包月）员工的出勤日已在「包月计时核算」里发过
 * （出勤工资 + 计时小时），如果又误录了「非计件计时」，同一天就会拿两份钱。
 *
 * 口径：`coveredDays` 里的日期（包月计时已计入 `counted` 的天）自动忽略，
 * 其余日期照常按 13 元/小时补录（例如包月核算范围之外的日期仍可补录）。
 *
 * @returns hours 生效小时 / skippedHours 被忽略小时 / skippedDays 被忽略日号
 */
export function effectiveNonPieceHours(
  summary: INonPieceTimedSummary | undefined,
  coveredDays?: Set<number>,
): { hours: number; skippedHours: number; skippedDays: number[] } {
  if (!summary) return { hours: 0, skippedHours: 0, skippedDays: [] };
  if (!coveredDays || coveredDays.size === 0) {
    return { hours: summary.hours, skippedHours: 0, skippedDays: [] };
  }
  let skipped = 0;
  const skippedDays: number[] = [];
  for (const item of summary.byDay) {
    if (!coveredDays.has(item.day)) continue;
    skipped += item.hours;
    skippedDays.push(item.day);
  }
  skipped = Math.round(skipped * 100) / 100;
  const hours = Math.round((summary.hours - skipped) * 100) / 100;
  return {
    hours: hours > 0 ? hours : 0,
    skippedHours: skipped,
    skippedDays: skippedDays.sort((a, b) => a - b),
  };
}

/** 按姓名汇总某月记录 */
export function summarizeNonPieceTimed(
  records: INonPieceTimedRecord[],
): Map<string, INonPieceTimedSummary> {
  const acc = new Map<string, { hours: number; parts: string[]; count: number; days: Set<number>; byDay: Map<number, number> }>();
  for (const r of records) {
    const cur = acc.get(r.name) ?? { hours: 0, parts: [], count: 0, days: new Set<number>(), byDay: new Map<number, number>() };
    cur.hours += r.hours;
    cur.count += 1;
    const md = r.date.slice(5); // MM-DD
    cur.parts.push(`${md} ${trimHours(r.hours)}h${r.note ? ` ${r.note}` : ''}`);
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(r.date || '');
    if (m) {
      const d = Number(m[3]);
      if (Number.isFinite(d) && d >= 1 && d <= 31) {
        cur.days.add(d);
        // 2026-12-15：逐日小时（同日多条累加），供按日去重使用
        cur.byDay.set(d, (cur.byDay.get(d) || 0) + r.hours);
      }
    }
    acc.set(r.name, cur);
  }
  const out = new Map<string, INonPieceTimedSummary>();
  for (const [name, v] of acc) {
    out.set(name, {
      hours: Math.round(v.hours * 100) / 100,
      note: v.parts.join('；'),
      count: v.count,
      days: Array.from(v.days).sort((a, b) => a - b),
      byDay: Array.from(v.byDay.entries())
        .map(([day, hours]) => ({ day, hours: Math.round(hours * 100) / 100 }))
        .sort((a, b) => a.day - b.day),
    });
  }
  return out;
}

/** 小时展示（整数不带小数点） */
function trimHours(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
}

/**
 * 追加一批记录并写任务备忘录（一次保存 = 一条备忘录，内容汇总本批）
 *
 * @returns 更新后的 store
 */
export function addNonPieceTimedRecords(
  store: NonPieceTimedStore,
  monthKey: string,
  records: Array<Pick<INonPieceTimedRecord, 'date' | 'name' | 'hours' | 'note'>>,
): NonPieceTimedStore {
  if (records.length === 0) return store;
  const memoId = createTaskMemoId();
  const next: NonPieceTimedStore = { ...store };
  const list = [...(next[monthKey] || [])];
  const created: INonPieceTimedRecord[] = records.map(r => ({
    id: createNonPieceTimedId(),
    date: r.date,
    name: r.name,
    hours: r.hours,
    note: r.note,
    createdAt: new Date().toISOString(),
    memoId,
  }));
  next[monthKey] = [...list, ...created];
  saveNonPieceTimed(next);

  // 完整记录写入任务备忘录（每人一段，逐条列日期/小时/说明）
  const byName = new Map<string, string[]>();
  for (const r of created) {
    const parts = byName.get(r.name) ?? [];
    parts.push(`${r.date} ${trimHours(r.hours)}h${r.note ? ` ${r.note}` : ''}`);
    byName.set(r.name, parts);
  }
  const content = [...byName.entries()]
    .map(([name, parts]) => `${name}：${parts.join('、')}`)
    .join('；');
  const memo: ITaskMemo = {
    id: memoId,
    content: `【非计件计时录入 ${monthKey}】${content}`,
    dueDate: '',
    owner: '',
    priority: 'normal',
    note: `合计 ${trimHours(created.reduce((s, r) => s + r.hours, 0))} 小时，按 ${NON_PIECE_TIMED_RATE} 元/小时计入鹿茸菇计时`,
    done: false,
    createdAt: new Date().toISOString(),
  };
  try {
    const memos = loadTaskMemos();
    if (!memos.some(m => m.id === memoId)) saveTaskMemos([memo, ...memos]);
  } catch {
    /* 备忘录写入失败不影响计时录入本身 */
  }
  return next;
}

/** 删除某月一条记录 */
export function removeNonPieceTimedRecord(
  store: NonPieceTimedStore,
  monthKey: string,
  id: string,
): NonPieceTimedStore {
  const list = (store[monthKey] || []).filter(r => r.id !== id);
  const next: NonPieceTimedStore = { ...store };
  if (list.length > 0) next[monthKey] = list;
  else delete next[monthKey];
  saveNonPieceTimed(next);
  return next;
}
