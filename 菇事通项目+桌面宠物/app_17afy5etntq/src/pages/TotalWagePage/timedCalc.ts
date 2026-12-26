/**
 * 包月计时核算（2026-10-19 需求 3.x；2026-10-21 增补部门 / 停产日 / 底薪默认值）
 *
 * 职责：为「核算方式 = 包月 / 计时 / 混合」的人员，从智能考勤取数，算出
 *   计时出勤天数、计时小时（加班）、出勤工资、计时工资，供总工资核算四列直接取用。
 *
 * 存储（均为 user 作用域，随备份/云端同步）：
 *   linggu_timed_calc_settings —— { hourlyRate 计时单价, fullAttendDays 满勤天数, baseSalaries 底薪表 }
 *   linggu_timed_calc_configs  —— { [YYYY-M]: { [姓名]: { scope: 'whole'|'dates', dates: number[] } } }
 *   停产日期复用绩效设置的 `perf_stop_dates`（{ [YYYY-M]: { [阶段/部门]: number[] } }）
 *
 * 口径：
 *   - 有效出勤 = 智能考勤状态 出勤(1) / 半天(0.5)，其余不计；
 *   - 计时小时 = 出勤/半天当日的加班小时之和；**2026-10-25 修正**：当日未出勤但存在加班记录时，
 *     该加班小时照常计入计时小时（只不加出勤天数与出勤工资）；
 *   - 出勤工资 = 底薪 ÷ 满勤天数 × 有效出勤天数；
 *   - 计时工资 = 计时小时 × 计时单价；
 *   - **满勤核算**（2026-10-28 新增，功能键开启后生效）：
 *       超出满勤天数 = max(0, 计时出勤天数 − 满勤天数)；
 *       计时小时 = 加班小时 + 超出满勤天数 × 8（每日标准工时固定 8）；
 *       出勤工资封顶在满勤天数（出勤 27 天也按 26 天计），超出部分只走计时小时，避免同一天重复给钱。
 *       混合人员用「计时出勤」（已扣除计件日）判定是否超出 → 计件天数不足满勤时不倒扣加班小时。
 *   - **停产日**（2026-10-23 口径修正）：当日**有计件记录**（任意阶段含本阶段）→ 按计件核算，
 *     不计入计时出勤；当日**无计件记录** → 正常出勤与加班照常计入计时出勤天数与计时小时
 *     （产线停产期间仍需上班的计时人员正常计出勤工资）。
 *     停产日若产生计件产量，同时在总工资核算的计件列计入（金额不在本页）。
 *   - 底薪默认 2800 元，可手动修正（按姓名全局保存）。
 *
 * 2026-10-22 自动采集（需求：自动采集核算逻辑 + 人工审核修复）：
 *   - 其他阶段有计件产量的日期 → 当日出勤与加班**不计入**计时出勤天数/计时小时，
 *     预览表显示为「计件」，天数与超时小时计入出勤信息栏（见 pieceAttendDays / pieceOvertimeHours）；
 *   - 人工审核：可关闭某人「自动扣除」（ignoreAutoPiece），或逐日恢复/标记（restoreDates / excludeDates）。
 */
import type { IAttendanceRecord, IEmployee } from '@/data/personnel';
import { getUserScopedKey } from '@/services/userScopedStorage';
import { productionStageOf, type ProductionStopStore } from '@/services/performanceSettings';
import { isAbsentEmployee } from '@/services/absenceRule';

export const TIMED_SETTINGS_KEY = 'linggu_timed_calc_settings';
export const TIMED_CONFIGS_KEY = 'linggu_timed_calc_configs';

/** 底薪默认值（元，2026-10-21 用户定案：默认 2800，可手动修正） */
export const DEFAULT_BASE_SALARY = 2800;

/**
 * 每日标准工时（小时，2026-10-28 满勤核算固定口径）。
 * 超出满勤的每个出勤日按 8 小时折算进「计时（小时）」。
 */
export const HOURS_PER_DAY = 8;

/** 人员出勤范围 */
export type TimedScope = 'whole' | 'dates';

export interface ITimedCalcSettings {
  /** 计时单价（元/小时） */
  hourlyRate: number;
  /**
   * 满勤天数（「当前值」，兼容旧版；手机端后端已改为按 `fullAttendDaysByMonth` 取月值）。
   * 页面保存时会把当前月值同步写回这里，便于旧逻辑/导出直接读。
   */
  fullAttendDays: number;
  /**
   * 满勤天数按月映射（2026-11-27 起新增）：{ [YYYY-M]: 天数 }。
   * 文员在「包月计时核算」页切换月份设置满勤天数时，按 monthKey 独立存取；
   * 手机端「本月包月应全勤 X 天」按查询月份从此映射取值，查不到即视为未设置。
   */
  fullAttendDaysByMonth?: Record<string, number>;
  /**
   * 底薪（按姓名，全局；不随月份变化）—— **手动调整过的值**。
   * 未出现的姓名按性别取 maleBaseSalary / femaleBaseSalary（2026-10-24）。
   */
  baseSalaries: Record<string, number>;
  /**
   * 男工默认底薪（元，2026-10-24 新增）。
   * undefined = 未设置，按 DEFAULT_BASE_SALARY；
   * 人员底薪 = baseSalaries[姓名] ?? 按性别默认值，可逐人手动调整。
   */
  maleBaseSalary?: number;
  /** 女工默认底薪（元，2026-10-24 新增） */
  femaleBaseSalary?: number;
  /**
   * 满勤核算开关（2026-10-28 新增，功能键）
   *
   * true = 超出满勤天数的出勤按 8 小时/天折算进计时小时，且出勤工资封顶在满勤天数；
   * false/undefined = 旧口径（不折算、不封顶）。
   */
  fullAttendMode?: boolean;
}

/** 取男工默认底薪（未设置 → 2800） */
export function maleBaseOf(settings: ITimedCalcSettings): number {
  const v = Number(settings.maleBaseSalary);
  return Number.isFinite(v) && settings.maleBaseSalary !== undefined ? v : DEFAULT_BASE_SALARY;
}

/** 取女工默认底薪（未设置 → 2800） */
export function femaleBaseOf(settings: ITimedCalcSettings): number {
  const v = Number(settings.femaleBaseSalary);
  return Number.isFinite(v) && settings.femaleBaseSalary !== undefined ? v : DEFAULT_BASE_SALARY;
}

/** 按性别取默认底薪（男/未知 → 男工底薪；女 → 女工底薪） */
export function genderBaseOf(settings: ITimedCalcSettings, gender: string | undefined): number {
  return String(gender ?? '').trim() === '女' ? femaleBaseOf(settings) : maleBaseOf(settings);
}

/** 是否已设置过男工/女工底薪（用于「是否已被包月计时核算接管」判定） */
export function hasGenderBaseConfigured(settings: ITimedCalcSettings): boolean {
  return settings.maleBaseSalary !== undefined || settings.femaleBaseSalary !== undefined;
}

export interface ITimedPersonConfig {
  scope: TimedScope;
  /** scope='dates' 时生效的日号（1..31） */
  dates: number[];
  /** 关闭「自动扣除其他阶段计件日」（2026-10-22，人工审核用；默认 false = 自动扣除） */
  ignoreAutoPiece?: boolean;
  /** 人工恢复为计时出勤的日期（覆盖自动采集，2026-10-22） */
  restoreDates?: number[];
  /** 人工标记为计件的日期（整月范围内排除，2026-10-22） */
  excludeDates?: number[];
}

/** { [monthKey(YYYY-M)]: { [姓名]: 配置 } } */
export type ITimedConfigStore = Record<string, Record<string, ITimedPersonConfig>>;

export interface ITimedDayCell {
  day: number;
  /** 考勤状态；无记录为 '' */
  status: IAttendanceRecord['status'] | '';
  overtime: number;
  /** 是否计入计时出勤（在范围内且状态为出勤/半天，且非停产日） */
  counted: boolean;
  /** 是否属于「非指定日期」——展示为「计件」 */
  piece: boolean;
  /** 是否由「其他阶段计件产量」自动采集得到（2026-10-22） */
  autoPiece?: boolean;
  /** 是否因「停产日有计件记录」而按计件核算（2026-10-23） */
  stopPiece?: boolean;
  /** 是否为本部门当月的停产日（2026-10-21 新增；停产日按当日有无计件记录分别按计件/计时核算） */
  stop?: boolean;
  /**
   * 仅加班、未出勤（2026-10-25 新增）
   *
   * 当日考勤不是出勤/半天，但存在加班记录 → 加班小时照常计入「计时（小时）」，
   * 出勤天数不计（界面用于区分显示，避免误读为缺勤没算）。
   */
  overtimeOnly?: boolean;
}

export interface ITimedCalcResult {
  name: string;
  mode: string;
  /** 所属部门（2026-10-21 新增：部门列 / 部门筛选 / 停产日归口） */
  department: string;
  /** 性别（2026-10-24：底薪按性别自动取默认值，界面用于提示来源与占位） */
  gender: '男' | '女' | '';
  baseSalary: number;
  fullAttendDays: number;
  scope: TimedScope;
  dates: number[];
  /** 计时出勤有效天数（出勤=1，半天=0.5） */
  attendDays: number;
  /** 参与出勤工资计算的天数（2026-10-28：满勤核算开启时封顶在满勤天数） */
  payDays: number;
  /** 加班小时（有效出勤日 / 仅加班日的加班之和，**不含**满勤折算与抵扣） */
  overtimeHours: number;
  /** 满勤差（天）= 计时出勤 − 满勤天数；负数 = 缺口天数（2026-10-28，未开启满勤核算恒为 0） */
  fullAttendGap: number;
  /** 超出满勤的天数（= max(0, 满勤差)；2026-10-28） */
  overFullDays: number;
  /**
   * 用于抵扣满勤缺口的加班小时（2026-10-28）
   *
   * = min(加班小时, 缺口天数 × 8)，按 0.5 天（4 小时）向下取整；
   * 不足半天的小时不抵扣、保留在计时小时里。
   */
  offsetHours: number;
  /** 抵扣后剩余加班小时（= 加班小时 − 抵扣小时；2026-10-28） */
  remainOvertimeHours: number;
  /** 满勤折算小时 = 超出满勤天数 × 8（2026-10-28） */
  fullAttendHours: number;
  /** 计时小时合计 = 剩余加班小时 + 满勤折算小时（总工资核算读此值；2026-10-28） */
  totalHours: number;
  /** 出勤工资 = 底薪 / 满勤天数 * 参与计薪天数 */
  attendPay: number;
  /** 计时工资 = 计时小时 * 计时单价 */
  timedPay: number;
  /**
   * 计件出勤天数（2026-10-22）：按「计件日」统计 ——
   * 核算方式=计件 → 全部考勤日；混合 → 其他阶段计件日 + 人工标记计件日。
   */
  pieceAttendDays: number;
  /** 计件日的加班小时合计（2026-10-22） */
  pieceOvertimeHours: number;
  /** 自动采集到的「其他阶段计件日」（升序，2026-10-22） */
  autoPieceDays: number[];
  /** 实际生效的自动计件天数（扣除人工恢复后，2026-10-22） */
  autoPieceCount: number;
  /** 当月逐日单元格（含非指定日期的「计件」标记） */
  days: ITimedDayCell[];
  /**
   * 当月从智能考勤匹配到的记录天数（2026-10-25 新增，诊断用）
   *
   * 0 表示本月完全没有匹配到该人员的考勤记录（人员档案 id 与考勤记录不一致、
   * 或智能考勤当月未录入）；>0 时若出勤天数仍为 0，说明是状态本身不是出勤/半天。
   */
  recordDays: number;
  /** 本部门当月停产日（升序；2026-10-21 新增） */
  stopDays: number[];
  /** 是否脱岗（脱岗日期为真实日期 → 本行所有数据为 0；2026-10-23） */
  absent?: boolean;
}

export const DEFAULT_TIMED_SETTINGS: ITimedCalcSettings = {
  hourlyRate: 0,
  fullAttendDays: 26,
  baseSalaries: {},
  fullAttendMode: false,
};

const r2 = (v: number) => Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
const r1 = (v: number) => Math.round((Number.isFinite(v) ? v : 0) * 10) / 10;

function readJson<T>(baseKey: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(getUserScopedKey(baseKey));
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(baseKey: string, value: unknown): void {
  try {
    localStorage.setItem(getUserScopedKey(baseKey), JSON.stringify(value));
  } catch {
    /* 存储满等异常不影响本页使用 */
  }
}

export function loadTimedSettings(): ITimedCalcSettings {
  const raw = readJson<Partial<ITimedCalcSettings>>(TIMED_SETTINGS_KEY, {});
  const num = (v: unknown): number | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const byMonth = readFullAttendDaysByMonth(raw.fullAttendDaysByMonth);
  // 兼容旧数据：只有单值 fullAttendDays、没有按月映射时，不臆造历史月；保持空映射。
  return {
    hourlyRate: Number(raw.hourlyRate) || 0,
    fullAttendDays: Number(raw.fullAttendDays) || DEFAULT_TIMED_SETTINGS.fullAttendDays,
    ...(Object.keys(byMonth).length ? { fullAttendDaysByMonth: byMonth } : {}),
    baseSalaries: raw.baseSalaries && typeof raw.baseSalaries === 'object' ? raw.baseSalaries : {},
    // 2026-10-24：男工 / 女工底薪（undefined = 未设置，取默认 2800）
    ...(num(raw.maleBaseSalary) !== undefined ? { maleBaseSalary: num(raw.maleBaseSalary) } : {}),
    ...(num(raw.femaleBaseSalary) !== undefined ? { femaleBaseSalary: num(raw.femaleBaseSalary) } : {}),
    // 2026-10-28：满勤核算开关（缺省 = 关闭，旧数据不受影响）
    fullAttendMode: raw.fullAttendMode === true,
  };
}

export function saveTimedSettings(s: ITimedCalcSettings): void {
  writeJson(TIMED_SETTINGS_KEY, s);
}

/** 月份键归一：历史数据存在不补零写法（"2026-9"），跨端（手机端后端）按补零键查询 */
export function padMonthKey(v: string): string {
  const m = /^(\d{4})-(\d{1,2})$/.exec(v);
  return m ? `${m[1]}-${String(Number(m[2])).padStart(2, '0')}` : v;
}

/** 读取按月映射：优先补零键，兼容历史不补零键（"2026-9"） */
function monthEntry<T>(map: Record<string, T> | undefined, monthKey: string): T | undefined {
  if (!map) return undefined;
  const padded = padMonthKey(monthKey);
  const legacy = padded.replace(/^(\d{4})-0(\d)$/, '$1-$2');
  return map[padded] ?? map[legacy];
}

/** 清洗按月满勤映射：只保留合法 YYYY-M 且值为正数的项，键统一补零 */
function readFullAttendDaysByMonth(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (!/^\d{4}-\d{1,2}$/.test(k)) continue;
    const n = Number(val);
    if (Number.isFinite(n) && n > 0) out[padMonthKey(k)] = n;
  }
  return out;
}

/**
 * 取某月**已设置**的满勤天数。
 *
 * 2026-11-27：一旦启用按月存储（`fullAttendDaysByMonth` 非空），就只认该月自己的值，
 * 未设置的月份返回 0（输入框显示为空），**不再继承其它月份/全局旧值**。
 * 只有从未按月设置过的旧数据（映射为空）才回退到单值 `fullAttendDays`。
 */
export function fullAttendDaysOf(settings: ITimedCalcSettings, monthKey: string): number {
  const byMonth = settings.fullAttendDaysByMonth;
  if (byMonth && Object.keys(byMonth).length > 0) {
    return Number(byMonth[padMonthKey(monthKey)] ?? byMonth[monthKey]) || 0;
  }
  return Number(settings.fullAttendDays) || 0;
}

/**
 * 核算用的满勤天数（2026-11-27）
 *
 * 未设置的月份使用默认值（26 天），避免「满勤天数为 0 → 出勤工资被 0 除变成 0 元」。
 * 界面输入框仍显示为空，提示该月尚未单独设置。
 */
export function effectiveFullAttendDaysOf(settings: ITimedCalcSettings, monthKey: string): number {
  const days = fullAttendDaysOf(settings, monthKey);
  return days > 0 ? days : DEFAULT_TIMED_SETTINGS.fullAttendDays;
}

/**
 * 设置某月的满勤天数：只写入按月映射，不改动单值 `fullAttendDays`。
 *
 * 2026-11-27：旧实现会同步覆盖单值，导致「刚设置完本月，切到下个月也显示同一个数字」。
 * 单值仅作为旧版数据的兼容默认，不再被写入。
 */
export function withFullAttendDaysForMonth(
  settings: ITimedCalcSettings,
  monthKey: string,
  days: number,
): ITimedCalcSettings {
  const byMonth: Record<string, number> = {};
  for (const [k, v] of Object.entries(settings.fullAttendDaysByMonth || {})) {
    byMonth[padMonthKey(k)] = v;
  }
  const key = padMonthKey(monthKey);
  if (Number.isFinite(days) && days > 0) byMonth[key] = days;
  else delete byMonth[key];
  return { ...settings, fullAttendDaysByMonth: byMonth };
}

export function loadTimedConfigs(): ITimedConfigStore {
  const raw = readJson<ITimedConfigStore>(TIMED_CONFIGS_KEY, {});
  if (!raw || typeof raw !== 'object') return {};
  // 历史数据按月键有 "2026-9" / "2026-09" 两种写法，统一归一为补零键，避免跨端读不到
  const out: ITimedConfigStore = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const key = padMonthKey(k);
    out[key] = { ...(out[key] || {}), ...(v as Record<string, ITimedPersonConfig>) };
  }
  return out;
}

export function saveTimedConfigs(store: ITimedConfigStore): void {
  writeJson(TIMED_CONFIGS_KEY, store);
}

/** 取某人某月配置（缺省 = 整月） */
/** 日号数组清洗（去重、1..31、升序） */
function cleanDayList(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  const set = new Set<number>();
  for (const d of v) {
    const n = Number(d);
    if (Number.isFinite(n) && n >= 1 && n <= 31) set.add(Math.floor(n));
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function getPersonConfig(
  store: ITimedConfigStore,
  monthKey: string,
  name: string,
): ITimedPersonConfig {
  const c = monthEntry(store, monthKey)?.[name];
  if (!c) return { scope: 'whole', dates: [] };
  return {
    scope: c.scope === 'dates' ? 'dates' : 'whole',
    dates: cleanDayList(c.dates),
    ignoreAutoPiece: c.ignoreAutoPiece === true,
    restoreDates: cleanDayList(c.restoreDates),
    excludeDates: cleanDayList(c.excludeDates),
  };
}

/** 写入某人某月配置（写回并持久化） */
export function patchPersonConfig(
  store: ITimedConfigStore,
  monthKey: string,
  name: string,
  patch: Partial<ITimedPersonConfig>,
): ITimedConfigStore {
  const key = padMonthKey(monthKey);
  const monthMap = { ...(monthEntry(store, key) || {}) };
  const cur = getPersonConfig(store, key, name);
  monthMap[name] = { ...cur, ...patch };
  const next = { ...store, [key]: monthMap };
  saveTimedConfigs(next);
  return next;
}

/** 当月天数 */
export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * 取上一个自然月（2026-10-28：满勤核算默认核算「上月」）。
 * 1 月 → 上年 12 月。
 */
export function prevMonthOf(year: number, month: number): { year: number; month: number } {
  return month <= 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

/** 出勤状态折算天数 */
function statusDays(status: IAttendanceRecord['status'] | ''): number {
  if (status === 'full') return 1;
  if (status === 'half') return 0.5;
  return 0;
}

/**
 * 计算包月计时核算结果。
 *
 * @param rows 总工资核算名单（仅保留 包月/计时/混合），顺序即展示顺序
 */
export function computeTimedCalc(params: {
  year: number;
  month: number;
  /**
   * 名单（顺序即展示顺序）
   *
   * `employeeId` 可选但强烈建议传入（2026-10-25）：同名人员不会串行、考勤按 id 精确匹配。
   */
  rows: Array<{ name: string; mode: string; employeeId?: string }>;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  settings: ITimedCalcSettings;
  configs: ITimedConfigStore;
  /** 集体停产日期（按月、按阶段/部门；2026-10-21 新增，缺省视为无停产日） */
  stopDates?: ProductionStopStore;
  /**
   * 自动采集：其他阶段计件日（姓名 → 日号集合；2026-10-22 新增）
   *
   * 缺省/空表示不自动扣除（等价于旧行为）。
   */
  autoPieceDays?: Map<string, Set<number>>;
  /**
   * 任意阶段（含本人所属阶段）有计件产量的日期（姓名 → 日号集合；2026-10-23 新增）
   *
   * 仅用于**停产日判定**：停产日当天有计件记录 → 按计件核算；无 → 正常计入计时出勤。
   * 缺省表示停产日一律按「无计件」处理（即全部计为计时出勤）。
   */
  pieceDays?: Map<string, Set<number>>;
}): ITimedCalcResult[] {
  const { year, month, rows, employees, attendanceRecords, settings, configs, stopDates, autoPieceDays, pieceDays } = params;
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  /** 停产日与绩效设置共用 `perf_stop_dates`，历史键是不补零的 YYYY-M */
  const legacyMonthKey = `${year}-${month}`;
  const totalDays = daysInMonth(year, month);

  // employeeId → 姓名 / 部门 / 档案
  const empById = new Map<string, IEmployee>();
  const deptByName = new Map<string, string>();
  /** 姓名 → 人员档案（2026-10-23：取脱岗日期判定脱岗） */
  const empByName = new Map<string, IEmployee>();
  for (const e of employees) {
    if (e.id && !empById.has(e.id)) empById.set(e.id, e);
    const nm = (e.name || '').trim();
    if (!nm) continue;
    if (!deptByName.has(nm)) deptByName.set(nm, (e.department || '').trim());
    if (!empByName.has(nm)) empByName.set(nm, e);
  }
  /** 当月各阶段/部门的停产日 */
  const stopByStage = stopDates?.[legacyMonthKey] ?? stopDates?.[monthKey] ?? {};

  /** 解析各种日期写法（2026-10-05 / 2026-10-5 / 2026/10/5）→ 日号；非本月/非法返回 0 */
  const dayOfDate = (date: unknown): number => {
    if (typeof date !== 'string') return 0;
    const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(date.trim());
    if (!m) return 0;
    if (Number(m[1]) !== year || Number(m[2]) !== month) return 0;
    const d = Number(m[3]);
    return d >= 1 && d <= totalDays ? d : 0;
  };

  /**
   * 考勤索引（2026-10-25 修复「有出勤却显示缺勤」）：
   *   - 主口径 = employeeId（与智能考勤页完全同源，避免同名人员互相串行/覆盖）；
   *   - 兜底 = 姓名（历史导入记录里 employeeId 已失效、但记录自带 name 的情况）；
   *   - 同一天多条记录：后写覆盖（与智能考勤页「同日以最后一条为准」一致）。
   */
  const byEmpId = new Map<string, Map<number, IAttendanceRecord>>();
  const byUnknownName = new Map<string, Map<number, IAttendanceRecord>>();
  const putDay = (target: Map<string, Map<number, IAttendanceRecord>>, key: string, day: number, rec: IAttendanceRecord) => {
    let m = target.get(key);
    if (!m) { m = new Map(); target.set(key, m); }
    m.set(day, rec);
  };
  for (const rec of attendanceRecords) {
    const day = dayOfDate(rec.date);
    if (!day) continue;
    if (rec.employeeId && empById.has(rec.employeeId)) {
      putDay(byEmpId, rec.employeeId, day, rec);
    } else {
      // 员工 id 已失效（人员档案重建/导入）→ 按记录自带的姓名兜底
      const nm = String((rec as unknown as { name?: unknown }).name ?? '').trim();
      if (nm) putDay(byUnknownName, nm, day, rec);
    }
  }

  const out: ITimedCalcResult[] = [];
  for (const row of rows) {
    const name = (row.name || '').trim();
    if (!name) continue;
    const cfg = getPersonConfig(configs, monthKey, name);
    /**
     * 取该行人员的考勤：优先按 employeeId（行上带 id 时最准确），否则按姓名；
     * 再叠加「id 已失效但带姓名」的兜底记录（仅补缺失日期，不覆盖正常记录）。
     */
    const rowEmpId = (row as { employeeId?: string }).employeeId;
    const rowEmp = rowEmpId ? empById.get(rowEmpId) : empByName.get(name);
    const idMap = rowEmp ? byEmpId.get(rowEmp.id) : undefined;
    const fallbackMap = byUnknownName.get(name);
    let dayMap: Map<number, IAttendanceRecord> | undefined = idMap;
    if (fallbackMap && fallbackMap.size > 0) {
      if (!dayMap) dayMap = fallbackMap;
      else {
        const merged = new Map(dayMap);
        for (const [d, r] of fallbackMap) if (!merged.has(d)) merged.set(d, r);
        dayMap = merged;
      }
    }
    const datesSet = new Set(cfg.dates);
    /** 自动采集到的其他阶段计件日（2026-10-22） */
    const autoSet = autoPieceDays?.get(name) ?? new Set<number>();
    /** 任意阶段（含本阶段）有计件产量的日期（2026-10-23：停产日判定用） */
    const ownPieceSet = pieceDays?.get(name);
    const restoreSet = new Set(cfg.restoreDates || []);
    const excludeSet = new Set(cfg.excludeDates || []);
    const autoOn = !cfg.ignoreAutoPiece;
    /** 核算方式=计件：整月都按计件日统计（不计计时出勤） */
    const allPieceMode = row.mode === 'piece';
    // 2026-10-21：停产日按「本人所在部门 → 阶段」归口（与绩效设置共用 perf_stop_dates）
    const department = (rowEmp?.department ?? deptByName.get(name) ?? '').trim();
    const stage = productionStageOf(department);
    const stopList = (stopByStage[stage] || [])
      .filter(d => Number.isFinite(d) && d >= 1 && d <= totalDays)
      .slice()
      .sort((a, b) => a - b);
    const stopSet = new Set(stopList);

    let attendDays = 0;
    let overtimeHours = 0;
    let pieceAttendDays = 0;
    let pieceOvertimeHours = 0;
    let autoPieceCount = 0;
    const days: ITimedDayCell[] = [];

    for (let day = 1; day <= totalDays; day++) {
      const inScope = allPieceMode || cfg.scope === 'whole' || datesSet.has(day);
      const rec = dayMap?.get(day);
      const status = (rec?.status ?? '') as ITimedDayCell['status'];
      const overtime = Number(rec?.overtimeHours) || 0;
      const isStop = stopSet.has(day);
      // 自动采集：其他阶段当日有计件产量 → 该日不计入计时出勤（人工可恢复）
      const autoPiece = autoOn && !allPieceMode && autoSet.has(day) && !restoreSet.has(day);
      // 人工指定范围外 / 人工标记为计件
      const manualPiece = !allPieceMode && (!inScope || excludeSet.has(day));
      /**
       * 停产日判定（2026-10-23 口径）：
       *   - 停产日 + 有计件记录（任意阶段，含本阶段）→ 当日按计件核算；
       *   - 停产日 + 无计件记录 → 正常出勤与加班照常计入计时出勤/计时小时。
       * 人工「恢复为计时」优先于停产日计件判定。
       */
      const stopPiece = isStop && !allPieceMode && !autoPiece && !manualPiece
        && !restoreSet.has(day) && (ownPieceSet?.has(day) ?? false);
      const isPieceDay = allPieceMode || autoPiece || manualPiece || stopPiece;
      // 停产日不再一律排除：无计件记录的停产日照常计入计时出勤（2026-10-23）
      const dayWeight = statusDays(status);
      const counted = !isPieceDay && dayWeight > 0;
      if (counted) {
        attendDays += dayWeight;
      }
      if (isPieceDay) {
        if (autoPiece) autoPieceCount += 1;
        // 计件出勤天数：有考勤按考勤折算；自动采集到但无考勤记录 → 视为当天在岗 1 天
        const w = status ? dayWeight : autoPiece ? 1 : 0;
        pieceAttendDays += w;
        if (status) pieceOvertimeHours += overtime;
      } else if (overtime > 0) {
        /**
         * 2026-10-25（用户需求 3）：智能考勤当日未出勤（缺勤/请假/无记录）但有加班记录时，
         * 加班小时照常计入「计时（小时）」——只不加出勤天数与出勤工资。
         */
        overtimeHours += overtime;
      }
      days.push({
        day,
        status,
        // 计件日且无考勤 → 不显示加班；其余情况（含仅加班）照常显示
        overtime: isPieceDay && !status ? 0 : overtime,
        counted,
        piece: isPieceDay,
        autoPiece,
        stopPiece,
        stop: isStop,
        overtimeOnly: !isPieceDay && !counted && overtime > 0,
      });
    }

    // 底薪（2026-10-24）：手填值优先；未填 → 按人员性别取「男工底薪 / 女工底薪」；均未设置 → 2800
    const empRecord = rowEmp ?? empByName.get(name);
    const empGender = (empRecord?.gender ?? '') as '男' | '女' | '';
    const hasBase = Object.prototype.hasOwnProperty.call(settings.baseSalaries || {}, name);
    const baseSalary = hasBase
      ? (Number(settings.baseSalaries[name]) || 0)
      : genderBaseOf(settings, empGender);
    const fullAttendDays = effectiveFullAttendDaysOf(settings, monthKey);

    /**
     * 脱岗（2026-10-23）：脱岗日期为真实日期 → 本页所有数据为 0
     * （逐日格保留考勤状态便于核对，但不再计入出勤/计时）
     */
    const absent = isAbsentEmployee(empRecord);
    if (absent) {
      attendDays = 0;
      overtimeHours = 0;
      pieceAttendDays = 0;
      pieceOvertimeHours = 0;
      autoPieceCount = 0;
      for (const d of days) {
        d.counted = false;
        d.overtime = 0;
        d.piece = false;
        d.autoPiece = false;
        d.stopPiece = false;
      }
    }

    /**
     * 满勤核算（2026-10-28 用户定案，含加班抵扣）：
     *   ① 满勤差 = 计时出勤天数 − 满勤天数（混合人员用**已扣除计件日**的计时出勤，负数 = 缺口）
     *   ② 缺口用加班小时抵扣：抵扣 = min(加班小时, 缺口×8)，按 0.5 天 = 4 小时**向下取整**
     *      —— 例：加班 15h、缺 2 天（需 16h）→ 只抵 1.5 天 = 12h，剩 3h 保留
     *   ③ 计时（小时）= (加班小时 − 抵扣小时) + max(0, 满勤差) × 8
     *   ④ 出勤工资封顶在满勤天数（出勤 27 天也按 26 天计），超出部分只走计时小时，避免同一天重复给钱
     */
    const fullAttendOn = settings.fullAttendMode === true && fullAttendDays > 0 && !absent;
    const fullAttendGap = fullAttendOn ? r1(attendDays - fullAttendDays) : 0;
    const overFullDays = fullAttendOn ? r1(Math.max(0, fullAttendGap)) : 0;
    const shortDays = fullAttendOn ? r1(Math.max(0, -fullAttendGap)) : 0;
    /** 可抵扣上限：缺口小时与加班小时的较小值 */
    const usableHours = shortDays > 0 ? r1(Math.min(r1(overtimeHours), shortDays * HOURS_PER_DAY)) : 0;
    /** 按半天（4 小时）粒度向下取整，不足半天的小时不抵扣 */
    const halfDayHours = HOURS_PER_DAY / 2;
    const offsetHours = usableHours > 0 ? r1(Math.floor(usableHours / halfDayHours) * halfDayHours) : 0;
    const remainOvertimeHours = r1(Math.max(0, overtimeHours - offsetHours));
    const fullAttendHours = r1(overFullDays * HOURS_PER_DAY);
    const totalHours = r1(remainOvertimeHours + fullAttendHours);
    const payDays = fullAttendOn ? Math.min(attendDays, fullAttendDays) : attendDays;

    const attendPay = fullAttendDays > 0 ? r2((baseSalary / fullAttendDays) * payDays) : 0;
    const timedPay = r2(totalHours * (Number(settings.hourlyRate) || 0));

    out.push({
      name,
      mode: row.mode,
      department,
      gender: empGender,
      baseSalary: r2(baseSalary),
      fullAttendDays,
      scope: cfg.scope,
      dates: cfg.dates,
      attendDays: r1(attendDays),
      payDays: r1(payDays),
      overtimeHours: r1(overtimeHours),
      fullAttendGap,
      overFullDays,
      offsetHours,
      remainOvertimeHours,
      fullAttendHours,
      totalHours,
      attendPay,
      timedPay,
      pieceAttendDays: r1(pieceAttendDays),
      pieceOvertimeHours: r1(pieceOvertimeHours),
      autoPieceDays: absent
        ? []
        : Array.from(autoSet).filter(d => d >= 1 && d <= totalDays).sort((a, b) => a - b),
      autoPieceCount,
      absent,
      days,
      recordDays: dayMap ? dayMap.size : 0,
      stopDays: stopList,
    });
  }
  return out;
}

/** 包月计时参与核算的核算方式（3.1） */
export const TIMED_CALC_MODES = new Set(['monthly', 'time', 'mixed']);

/* ==================== 姓名批量查询（2026-10-20 需求 4） ==================== */

/**
 * 把查询串切成姓名关键词
 * 支持一次粘贴多个姓名，分隔符：空白 / 逗号 / 顿号 / 分号 / 斜杠 / 竖线 / 换行
 */
/**
 * 某人当月「逐日包月计时金额」（2026-11-22 新增，供人员薪资强制设定使用）
 *
 * 口径与总工资核算完全一致：
 *   日薪 = 底薪 ÷ 满勤天数（底薪优先取 `settings.baseSalaries[姓名]`，否则按性别默认）；
 *   当日金额 = 日薪 × 出勤权重（出勤 1 / 半天 0.5）+ 当日加班小时 × 计时单价。
 * 未出勤且无加班 → 0。满勤封顶（payDays 封顶在满勤天数）不在逐日金额里体现，
 * 与「出勤工资封顶」只在月度合计时生效的口径一致。
 */
export interface ITimedDayAmount {
  day: number;
  /** 出勤权重（1 / 0.5 / 0） */
  weight: number;
  /** 当日加班小时 */
  overtime: number;
  /** 当日计时金额（出勤 + 加班） */
  amount: number;
}

export function calcTimedDayAmounts(args: {
  name: string;
  year: number;
  month: number;
  settings: ITimedCalcSettings;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
}): Map<number, ITimedDayAmount> {
  const { name, year, month, settings, employees, attendanceRecords } = args;
  const out = new Map<number, ITimedDayAmount>();
  const nm = (name || '').trim();
  if (!nm) return out;
  const totalDays = daysInMonth(year, month);
  const emp = employees.find(e => (e.name || '').trim() === nm);

  const hasBase = Object.prototype.hasOwnProperty.call(settings.baseSalaries || {}, nm);
  const baseSalary = hasBase
    ? (Number(settings.baseSalaries[nm]) || 0)
    : genderBaseOf(settings, (emp?.gender ?? '') as '男' | '女' | '');
  const fullAttendDays = effectiveFullAttendDaysOf(settings, `${year}-${month}`);
  const dayRate = fullAttendDays > 0 ? baseSalary / fullAttendDays : 0;
  const hourlyRate = Number(settings.hourlyRate) || 0;

  /** 考勤：先按 employeeId，再按姓名兜底（历史记录的 id 可能已失效） */
  const byId = new Map<number, IAttendanceRecord>();
  const byName = new Map<number, IAttendanceRecord>();
  for (const a of attendanceRecords) {
    if (typeof a.date !== 'string') continue;
    // 与 computeTimedCalc 的 dayOfDate 同口径：兼容 2026-10-5 / 2026/10/5 等非补零写法
    const dm = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(a.date.trim());
    if (!dm || Number(dm[1]) !== year || Number(dm[2]) !== month) continue;
    const d = Number(dm[3]);
    if (!Number.isFinite(d) || d < 1 || d > totalDays) continue;
    if (emp?.id && a.employeeId === emp.id) byId.set(d, a);
    const recName = String((a as unknown as { name?: unknown }).name ?? '').trim();
    if (recName === nm) byName.set(d, a);
  }

  for (let day = 1; day <= totalDays; day++) {
    const rec = byId.get(day) ?? byName.get(day);
    const weight = statusDays((rec?.status ?? '') as IAttendanceRecord['status'] | '');
    const overtime = Number(rec?.overtimeHours) || 0;
    out.set(day, {
      day,
      weight,
      overtime,
      amount: r2(dayRate * weight + overtime * hourlyRate),
    });
  }
  return out;
}

export function splitNameQuery(query: string): string[] {
  return String(query ?? '')
    .split(/[\s\u3000,，、;；/|｜\r\n\t]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface TimedNameQueryResult {
  /** 命中的姓名（保持名单原顺序） */
  matched: string[];
  /** 查询里有、但名单中不存在的姓名（用于页面提示） */
  missing: string[];
}

/**
 * 姓名批量查询（纯函数）
 *
 * 匹配口径与总工资核算页一致：**双向包含**（名单名包含关键词 或 关键词包含名单名）。
 * 关键词为空 → 返回全部名单，missing 为空。
 */
export function matchTimedNames(names: string[], query: string): TimedNameQueryResult {
  const keys = splitNameQuery(query);
  if (keys.length === 0) {
    return { matched: [...names], missing: [] };
  }
  const hitSet = new Set<string>();
  const missing: string[] = [];
  for (const k of keys) {
    const hits = names.filter((n) => n.includes(k) || k.includes(n));
    if (hits.length === 0) missing.push(k);
    else hits.forEach((n) => hitSet.add(n));
  }
  // 保持名单顺序输出，避免过滤后行序跳动
  return { matched: names.filter((n) => hitSet.has(n)), missing };
}
