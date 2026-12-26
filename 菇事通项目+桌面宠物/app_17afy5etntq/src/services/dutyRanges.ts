/**
 * 人员薪资强制设定（2026-11-22 用户需求）
 *
 * 用户可以在「月度计件预览总表」或「总工资核算-工资核算总表」点击人员姓名，强制指定：
 *   ① 计时出勤日期（*日 ~ *日）→ 这些天按「包月计时核算」的日金额计（底薪÷满勤天数×权重 + 加班×计时单价）；
 *   ② 班组长日期（*日 ~ *日）→ 这些天按「当日计件平均工资 × 小组长系数」计（忽略当天本人的计件记录）；
 *      该设定同时影响绩效天数口径（计件绩效按「计件日 + 班组长日」计）。
 *   ③ 上月已经是班组长的人员，本月班组长日期默认整月。
 *
 * 存储：`linggu_duty_ranges`（user 作用域，随备份/云端同步）
 *   { [YYYY-M]: { [姓名]: { timedFrom, timedTo, leaderFrom, leaderTo, updatedAt } } }
 *
 * 本模块只做存储与纯判定，不参与工资计算；计算在
 *   - 预览表：`MonthlySummaryTable`（逐日显示）
 *   - 总工资核算：`totalWageCalc.buildTotalWageRows`（金额重算）
 */
import { getUserScopedKey } from '@/services/userScopedStorage';

export const DUTY_RANGES_KEY = 'linggu_duty_ranges';

/** 设定变化事件（跨组件/跨页刷新用；同文档 storage 事件不触发） */
export const DUTY_RANGES_CHANGED_EVENT = 'mogu:duty-ranges-changed';

/** 某人在某月的强制设定（日号，含首尾；0 / undefined = 未设置） */
export interface IDutyRange {
  /** 计时出勤起始日 */
  timedFrom?: number;
  /** 计时出勤结束日 */
  timedTo?: number;
  /** 班组长起始日 */
  leaderFrom?: number;
  /** 班组长结束日 */
  leaderTo?: number;
  /** 最后修改时间（ISO 字符串，仅用于展示/排查） */
  updatedAt?: string;
}

/** { [YYYY-M]: { [姓名]: IDutyRange } } */
export type IDutyRangeStore = Record<string, Record<string, IDutyRange>>;

/** 某天的强制口径 */
export type DayDuty = 'timed' | 'leader' | '';

export function dutyMonthKey(year: number, month: number): string {
  return `${year}-${month}`;
}

function readStore(): IDutyRangeStore {
  try {
    const raw = localStorage.getItem(getUserScopedKey(DUTY_RANGES_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as IDutyRangeStore;
  } catch {
    return {};
  }
}

function writeStore(store: IDutyRangeStore): void {
  try {
    localStorage.setItem(getUserScopedKey(DUTY_RANGES_KEY), JSON.stringify(store));
  } catch {
    /* 存储满等异常不阻塞页面使用 */
  }
}

export function loadDutyRanges(): IDutyRangeStore {
  return readStore();
}

export function saveDutyRanges(store: IDutyRangeStore): void {
  writeStore(store);
}

/** 广播「设定已改」，供预览表 / 总工资核算刷新 */
export function notifyDutyRangesChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(DUTY_RANGES_CHANGED_EVENT));
  } catch {
    /* 非浏览器环境忽略 */
  }
}

/** 取某人某月设定（无则 undefined） */
export function getDutyRange(
  store: IDutyRangeStore,
  year: number,
  month: number,
  name: string,
): IDutyRange | undefined {
  const nm = (name || '').trim();
  if (!nm) return undefined;
  return store[dutyMonthKey(year, month)]?.[nm];
}

/** 日号清洗：1..daysInMonth 的整数；非数字返回 undefined */
function cleanDay(v: unknown, daysInMonth: number): number | undefined {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  const d = Math.floor(n);
  if (d < 1 || d > daysInMonth) return undefined;
  return d;
}

/**
 * 规范化区间：起止都非法 → 两个字段都删除；只填一端 → 视作「单日」；
 * 起 > 止 → 自动交换（避免用户填反了当天显示为空）。
 */
export function normalizeRange(
  from: unknown,
  to: unknown,
  daysInMonth: number,
): { from?: number; to?: number } {
  let a = cleanDay(from, daysInMonth);
  let b = cleanDay(to, daysInMonth);
  if (a === undefined && b === undefined) return {};
  if (a === undefined) a = b;
  if (b === undefined) b = a;
  if (a! > b!) { const t = a; a = b; b = t; }
  return { from: a, to: b };
}

/** 区间是否覆盖某天 */
export function inRange(from: number | undefined, to: number | undefined, day: number): boolean {
  if (!from || !to || !day) return false;
  return day >= from && day <= to;
}

/**
 * 某天的强制口径：班组长日优先于计时日（同一天两边都设 → 按班组长算，避免重复给钱）。
 */
export function dayDutyOf(range: IDutyRange | undefined, day: number): DayDuty {
  if (!range) return '';
  if (inRange(range.leaderFrom, range.leaderTo, day)) return 'leader';
  if (inRange(range.timedFrom, range.timedTo, day)) return 'timed';
  return '';
}

/** 区间展开为日号数组（含首尾） */
export function rangeDays(from: number | undefined, to: number | undefined): number[] {
  if (!from || !to) return [];
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  const out: number[] = [];
  for (let d = a; d <= b; d++) out.push(d);
  return out;
}

/** 该设定是否为空（四个字段都没有） */
export function isEmptyRange(range: IDutyRange | undefined): boolean {
  if (!range) return true;
  return !range.timedFrom && !range.timedTo && !range.leaderFrom && !range.leaderTo;
}

/**
 * 写入某人某月设定（不可变；四个字段都空 = 删除该人记录）
 *
 * @returns 新的 store（无变化时返回原引用，便于 React 判等）
 */
export function setDutyRange(
  store: IDutyRangeStore,
  year: number,
  month: number,
  name: string,
  range: IDutyRange,
): IDutyRangeStore {
  const nm = (name || '').trim();
  if (!nm) return store;
  const mk = dutyMonthKey(year, month);
  const monthMap = store[mk] || {};
  const prev = monthMap[nm];
  const next: IDutyRange = { ...range };
  if (isEmptyRange(next)) {
    if (!prev) return store;
    const copy: Record<string, IDutyRange> = { ...monthMap };
    delete copy[nm];
    const nextStore: IDutyRangeStore = { ...store };
    if (Object.keys(copy).length === 0) delete nextStore[mk];
    else nextStore[mk] = copy;
    return nextStore;
  }
  next.updatedAt = new Date().toISOString();
  return { ...store, [mk]: { ...monthMap, [nm]: next } };
}

/** 该人该月是否已有任何设定 */
export function hasDutyRange(store: IDutyRangeStore, year: number, month: number, name: string): boolean {
  return !isEmptyRange(getDutyRange(store, year, month, name));
}

/**
 * 班组长日期的默认值（2026-11-22 用户定案）
 *
 * 上月已经是班组长 → 本月默认整月（1 日 ~ 月末）；否则默认不设。
 * 「上月已经是班组长」的判定见 `MonthlySummaryTable.isLeaderLastMonth`（上月班组长工资 > 0 或在名单内）。
 */
export function defaultLeaderRange(wasLeaderLastMonth: boolean, daysInMonth: number): { from?: number; to?: number } {
  if (!wasLeaderLastMonth || daysInMonth <= 0) return {};
  return { from: 1, to: daysInMonth };
}

/** 区间文案（未设 → ''；整月 → 「1~30日（整月）」） */
export function rangeTextOf(from: number | undefined, to: number | undefined, daysInMonth: number): string {
  if (!from || !to) return '';
  if (from === 1 && to === daysInMonth) return `1~${to}日（整月）`;
  return from === to ? `${from}日` : `${from}~${to}日`;
}

/** 设定摘要（用于弹窗头/行 tooltip） */
export function dutySummaryOf(range: IDutyRange | undefined, daysInMonth: number): string {
  if (isEmptyRange(range)) return '未设定（按默认口径）';
  const parts: string[] = [];
  const t = rangeTextOf(range!.timedFrom, range!.timedTo, daysInMonth);
  const l = rangeTextOf(range!.leaderFrom, range!.leaderTo, daysInMonth);
  if (t) parts.push(`计时 ${t}`);
  if (l) parts.push(`班组长 ${l}`);
  return parts.join(' · ');
}
