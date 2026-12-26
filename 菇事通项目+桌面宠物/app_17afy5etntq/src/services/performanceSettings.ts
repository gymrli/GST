/**
 * 绩效设置（节假日绩效 / 满勤绩效 / 班长绩效）—— 2026-10-14 增量，2026-10-21 追加班长绩效
 *
 * 需求（用户定案）：
 *   1、节假日：选定每月节假日时间段 + 节假日绩效金额；
 *      人员判定条件 = 节假日期间出勤（出勤 full / 半天 half），当日出勤即获得该金额（按天累计）。
 *   2、满勤判定：① 每个阶段、每月集体停产日期；
 *      ② 员工在「非集体停产时间」外请假、调休、半天等情况，每次扣除 50 元，超过 2 次全勤奖励为 0 元。
 *   3、班长绩效（2026-10-21）：最多 10 组，每组 = 人员 + 绩效总金额；
 *      计算 = 绩效总金额 ÷ 当月总天数 × 本人当月出勤天数。
 *
 * 存储（localStorage，user 作用域；登记 isSettings 并加入本地优先合并白名单）：
 *   - perf_holiday_settings          { [YYYY-M]: IHolidayMonthSetting }
 *   - perf_full_attendance_settings  { [YYYY-M]: IFullAttendanceMonthSetting }
 *   - perf_stop_dates                { [YYYY-M]: { [阶段]: number[] } }
 *   - perf_team_leader_bonus         { [YYYY-M]: ITeamLeaderBonusGroup[] }
 *
 * 兼容口径（用户 2026-10-14 确认）：本模块只负责「算出自动值」；
 *   总工资核算页在「该月存在配置」时用自动值，否则回退到历史人工录入值，历史数据不丢。
 */

import { getUserScopedKey } from './userScopedStorage';
import type { AttendanceStatus } from '@/data/personnel';

/** localStorage 键（user 作用域） */
export const HOLIDAY_SETTINGS_KEY = 'perf_holiday_settings';
export const FULL_ATTENDANCE_SETTINGS_KEY = 'perf_full_attendance_settings';
export const PRODUCTION_STOP_DATES_KEY = 'perf_stop_dates';
/** 班长绩效（2026-10-21 新增） */
export const TEAM_LEADER_BONUS_KEY = 'perf_team_leader_bonus';
/** 班长绩效最多可设置组数 */
export const TEAM_LEADER_BONUS_MAX_GROUPS = 10;

/** 全勤奖基准默认金额（元） */
export const FULL_ATTENDANCE_DEFAULT_BASE = 100;
/** 每次违规扣除金额（元） */
export const FULL_ATTENDANCE_DEDUCT_PER_TIME = 50;
/** 违规次数上限：超过该次数全勤奖励直接为 0 */
export const FULL_ATTENDANCE_MAX_VIOLATIONS = 2;

/** 计为「违规」的考勤状态（非集体停产日）：
 *  请假 leave / 调休 rest / 半天 half / 缺勤 absent。
 *  注：无考勤记录（未排班/无数据）不计违规，避免把休息日全部计入。 */
export const VIOLATION_STATUSES: AttendanceStatus[] = ['leave', 'rest', 'half', 'absent'];

/** 节假日时间段（按日，含端点，1~31） */
export interface IHolidayRange {
  /** 起始日 */
  start: number;
  /** 结束日（含） */
  end: number;
}

/** 某月节假日设置 */
export interface IHolidayMonthSetting {
  /** 节假日日期区间（可多段） */
  ranges: IHolidayRange[];
  /** 每人每天金额（元） */
  amountPerDay: number;
}

/** 某月满勤设置 */
export interface IFullAttendanceMonthSetting {
  /** 全勤奖基准金额（元），默认 100 */
  baseAmount: number;
}

/** 按月的节假日设置表 */
export type HolidaySettingsStore = Record<string, IHolidayMonthSetting>;
/** 按月的满勤设置表 */
export type FullAttendanceSettingsStore = Record<string, IFullAttendanceMonthSetting>;
/** 按月的集体停产日期表：{ [YYYY-M]: { [阶段]: number[] } } */
export type ProductionStopStore = Record<string, Record<string, number[]>>;

/**
 * 班长绩效组（2026-10-21 新增）
 *
 * 每人一组：选定人员 + 绩效总金额（元）。
 * 计算：本人绩效 = 绩效总金额 ÷ 当月总天数 × 本人当月出勤天数。
 */
export interface ITeamLeaderBonusGroup {
  /** 组 id（稳定 key，用于列表渲染） */
  id: string;
  /** 人员姓名 */
  name: string;
  /** 绩效总金额（元） */
  total: number;
}

/** 按月的班长绩效组表：{ [YYYY-M]: ITeamLeaderBonusGroup[] } */
export type TeamLeaderBonusStore = Record<string, ITeamLeaderBonusGroup[]>;

// ==================== 存储读写 ====================

function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(getUserScopedKey(key));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as T;
  } catch { /* ignore */ }
  return fallback;
}

function writeStore(key: string, value: unknown): void {
  try {
    localStorage.setItem(getUserScopedKey(key), JSON.stringify(value));
  } catch { /* ignore */ }
}

/** 数字安全化 */
function n(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 规范化日号：1~31 的整数，非法返回 0 */
function normDay(v: unknown): number {
  const d = Math.floor(Number(v));
  return Number.isFinite(d) && d >= 1 && d <= 31 ? d : 0;
}

/** 加载节假日设置（坏数据静默降级） */
export function loadHolidaySettings(): HolidaySettingsStore {
  const raw = readStore<Record<string, unknown>>(HOLIDAY_SETTINGS_KEY, {});
  const out: HolidaySettingsStore = {};
  for (const [mk, v] of Object.entries(raw)) {
    if (!v || typeof v !== 'object') continue;
    const obj = v as Record<string, unknown>;
    const ranges: IHolidayRange[] = [];
    if (Array.isArray(obj.ranges)) {
      for (const r of obj.ranges) {
        if (!r || typeof r !== 'object') continue;
        const rr = r as Record<string, unknown>;
        const s = normDay(rr.start);
        const e = normDay(rr.end);
        if (s > 0 && e > 0) ranges.push({ start: Math.min(s, e), end: Math.max(s, e) });
      }
    }
    out[mk] = { ranges, amountPerDay: n(obj.amountPerDay) };
  }
  return out;
}

/** 保存节假日设置 */
export function saveHolidaySettings(s: HolidaySettingsStore): void {
  writeStore(HOLIDAY_SETTINGS_KEY, s);
}

/** 加载满勤设置 */
export function loadFullAttendanceSettings(): FullAttendanceSettingsStore {
  const raw = readStore<Record<string, unknown>>(FULL_ATTENDANCE_SETTINGS_KEY, {});
  const out: FullAttendanceSettingsStore = {};
  for (const [mk, v] of Object.entries(raw)) {
    if (!v || typeof v !== 'object') continue;
    const obj = v as Record<string, unknown>;
    const base = n(obj.baseAmount);
    out[mk] = { baseAmount: base > 0 ? base : FULL_ATTENDANCE_DEFAULT_BASE };
  }
  return out;
}

/** 保存满勤设置 */
export function saveFullAttendanceSettings(s: FullAttendanceSettingsStore): void {
  writeStore(FULL_ATTENDANCE_SETTINGS_KEY, s);
}

/** 加载集体停产日期 */
export function loadStopDates(): ProductionStopStore {
  const raw = readStore<Record<string, unknown>>(PRODUCTION_STOP_DATES_KEY, {});
  const out: ProductionStopStore = {};
  for (const [mk, v] of Object.entries(raw)) {
    if (!v || typeof v !== 'object') continue;
    const byStage: Record<string, number[]> = {};
    for (const [stage, days] of Object.entries(v as Record<string, unknown>)) {
      if (!Array.isArray(days)) continue;
      const list = Array.from(new Set(days.map(normDay).filter(d => d > 0))).sort((a, b) => a - b);
      byStage[stage] = list;
    }
    out[mk] = byStage;
  }
  return out;
}

/** 保存集体停产日期 */
export function saveStopDates(s: ProductionStopStore): void {
  writeStore(PRODUCTION_STOP_DATES_KEY, s);
}

/**
 * 加载班长绩效设置（坏数据静默降级）：
 *   - 每人姓名去首尾空格，空姓名行丢弃；
 *   - 总金额非法 → 0；
 *   - 每月最多 TEAM_LEADER_BONUS_MAX_GROUPS 组。
 */
export function loadTeamLeaderBonus(): TeamLeaderBonusStore {
  const raw = readStore<Record<string, unknown>>(TEAM_LEADER_BONUS_KEY, {});
  const out: TeamLeaderBonusStore = {};
  for (const [mk, v] of Object.entries(raw)) {
    if (!Array.isArray(v)) continue;
    const list: ITeamLeaderBonusGroup[] = [];
    for (const item of v) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const name = String(obj.name ?? '').trim();
      if (!name) continue;
      list.push({
        id: String(obj.id ?? `tlb-${mk}-${list.length}`),
        name,
        total: Math.max(0, n(obj.total)),
      });
      if (list.length >= TEAM_LEADER_BONUS_MAX_GROUPS) break;
    }
    out[mk] = list;
  }
  return out;
}

/** 保存班长绩效设置 */
export function saveTeamLeaderBonus(s: TeamLeaderBonusStore): void {
  writeStore(TEAM_LEADER_BONUS_KEY, s);
}

// ==================== 阶段归口 ====================

/** 集体停产日期可选阶段（与人员部门后缀一致） */
export const PRODUCTION_STAGES = ['一阶段', '二阶段', '三阶段', '四阶段'] as const;

/**
 * 从人员部门推断「阶段」归口（用于集体停产日期匹配）：
 *   - 「鹿茸菇生产部：四阶段」→「四阶段」；
 *   - 无「：」后缀的部门 → 原样返回（保证其它部门也能独立设置）；
 *   - 空部门 → ''。
 */
export function productionStageOf(department: string | undefined): string {
  const d = (department || '').trim();
  if (!d) return '';
  const idx = d.indexOf('：');
  if (idx >= 0) {
    const tail = d.slice(idx + 1).trim();
    if (tail) return tail;
    return d.slice(0, idx).trim();
  }
  return d;
}

// ==================== 纯计算 ====================

/** 某月节假日日期集合（Set<day>） */
export function holidayDaySet(setting?: IHolidayMonthSetting): Set<number> {
  const set = new Set<number>();
  if (!setting) return set;
  for (const r of setting.ranges) {
    for (let d = r.start; d <= r.end; d += 1) set.add(d);
  }
  return set;
}

/** 该月是否配置了节假日（用于决定用自动值还是历史手填值） */
export function hasHolidayConfig(setting?: IHolidayMonthSetting): boolean {
  return !!setting && setting.ranges.length > 0 && setting.amountPerDay > 0;
}

/** 该月是否配置了满勤（基准或停产日期） */
export function hasFullAttendanceConfig(
  setting?: IFullAttendanceMonthSetting,
  stopDays?: number[],
): boolean {
  return !!setting || (Array.isArray(stopDays) && stopDays.length > 0);
}

/**
 * 节假日绩效（元）= 节假日出勤天数 × 每人每天金额。
 * 出勤判定：该日考勤 status ∈ {full, half}，且该日属于节假日时间段。
 */
export function calcHolidayBonus(
  setting: IHolidayMonthSetting | undefined,
  dayStatus: Map<number, AttendanceStatus>,
): number {
  if (!hasHolidayConfig(setting)) return 0;
  const days = holidayDaySet(setting);
  let attended = 0;
  for (const d of days) {
    const st = dayStatus.get(d);
    if (st === 'full' || st === 'half') attended += 1;
  }
  const total = attended * (setting as IHolidayMonthSetting).amountPerDay;
  return Number(total.toFixed(2));
}

export interface FullAttendanceResult {
  /** 满勤绩效（元） */
  bonus: number;
  /** 违规次数（非集体停产日的 请假/调休/半天/缺勤） */
  violations: number;
}

/**
 * 满勤绩效：
 *   - 违规次数 = 该月「非集体停产日」且考勤状态 ∈ 违规状态集合 的天数；
 *   - 违规次数 ≤ 2 → max(0, 基准 − 50 × 次数)；
 *   - 违规次数 > 2 → 0。
 */
export function calcFullAttendance(
  setting: IFullAttendanceMonthSetting | undefined,
  stopDays: number[] | undefined,
  dayStatus: Map<number, AttendanceStatus>,
): FullAttendanceResult {
  const base = setting?.baseAmount ?? FULL_ATTENDANCE_DEFAULT_BASE;
  const stop = new Set<number>(Array.isArray(stopDays) ? stopDays : []);
  let violations = 0;
  for (const [day, st] of dayStatus) {
    if (stop.has(day)) continue;
    if (VIOLATION_STATUSES.includes(st)) violations += 1;
  }
  if (violations > FULL_ATTENDANCE_MAX_VIOLATIONS) return { bonus: 0, violations };
  const bonus = Math.max(0, base - FULL_ATTENDANCE_DEDUCT_PER_TIME * violations);
  return { bonus: Number(bonus.toFixed(2)), violations };
}

// ==================== 满勤「月末才结算」判定（2026-10-21） ====================

/** 指定年月的总天数 */
export function daysInMonth(year: number, month: number): number {
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return 0;
  return new Date(year, month, 0).getDate();
}

/**
 * 满勤绩效是否已达「可结算日」—— 用户 2026-10-21 定案：
 *   满勤绩效不可手动修改，默认 0.00，**选定月的最后一天才计算并显示满勤金额**。
 *
 * 判定：以「今天」为基准，所选月已到达/越过其最后一天（即该月已走完）→ true。
 *   - 历史月份 → true（早已结算）；
 *   - 当月且今天 < 月末 → false（仍显示 0.00）；
 *   - 当月且今天 = 月末 → true；
 *   - 未来月份 → false。
 */
export function isFullAttendanceSettled(
  year: number,
  month: number,
  now: Date = new Date(),
): boolean {
  const dim = daysInMonth(year, month);
  if (dim <= 0) return false;
  const ny = now.getFullYear();
  const nm = now.getMonth() + 1;
  const nd = now.getDate();
  if (year < ny) return true;
  if (year > ny) return false;
  if (month < nm) return true;
  if (month > nm) return false;
  return nd >= dim;
}

// ==================== 班长绩效（2026-10-21） ====================

/** 该月是否配置了班长绩效（存在至少一条有效明细） */
export function hasTeamLeaderBonusConfig(groups: ITeamLeaderBonusGroup[] | undefined): boolean {
  return Array.isArray(groups) && groups.some(g => !!g.name.trim() && n(g.total) > 0);
}

/** 取某人当月配置的绩效总金额（同一人多组累加），未配置返回 0 */
export function teamLeaderBonusTotalOf(
  groups: ITeamLeaderBonusGroup[] | undefined,
  name: string,
): number {
  if (!Array.isArray(groups) || !name) return 0;
  let total = 0;
  for (const g of groups) {
    if (g.name === name) total += n(g.total);
  }
  return total;
}

/** 班长绩效的「出勤天数」权重（出勤 1 天 / 半天 0.5 天），与总工资核算的出勤天数口径一致 */
const BONUS_DAY_WEIGHT: Partial<Record<AttendanceStatus, number>> = { full: 1, half: 0.5 };

/**
 * 班长绩效（元）= 绩效总金额 ÷ 当月总天数 × 本人当月出勤天数。
 *
 * @param groups     该月班长绩效组
 * @param name       本人姓名
 * @param monthDays  当月总天数（如 10 月 = 31），≤0 时返回 0
 * @param dayStatus  本人当月「日号 → 考勤状态」映射（出勤 full / 半天 half 计天数）
 */
export function calcTeamLeaderBonus(
  groups: ITeamLeaderBonusGroup[] | undefined,
  name: string,
  monthDays: number,
  dayStatus: Map<number, AttendanceStatus>,
): number {
  if (!hasTeamLeaderBonusConfig(groups)) return 0;
  if (!Number.isFinite(monthDays) || monthDays <= 0) return 0;
  const total = teamLeaderBonusTotalOf(groups, name);
  if (total <= 0) return 0;
  let attendDays = 0;
  for (const st of dayStatus.values()) attendDays += BONUS_DAY_WEIGHT[st] ?? 0;
  if (attendDays <= 0) return 0;
  return Number(((total / monthDays) * attendDays).toFixed(2));
}
