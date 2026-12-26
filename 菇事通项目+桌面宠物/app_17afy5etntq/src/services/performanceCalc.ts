/**
 * 新员工绩效核算服务（纯函数层）
 *
 * 对应 PRD task5 §4.4（P0-5 / P0-6）：
 *  - 人员来源：双孢菇生产部人员信息（经 useAppData 注入，本层不触碰存储）
 *  - 出勤口径（§4.4.5）：full=1 天、half=0.5 天、rest/leave/absent=0 天
 *  - 四段式拆分（§4.4.4）：结算月区间 / 第一月补充区间 / 第二月区间 / 第二月补充区间
 *
 * 边界规则（默认假设，见 PRD §4.4.4 与 Q3/Q4/Q6）：
 *  1. 跨年：M=12 → 次月=次年1月，次次月=次年2月，年份正常进位
 *  2. 大日号溢出：入职日号 d 在目标月不存在时，满月日取该月最后一天
 *  3. d=1：满月日=次月1日 → 区间②为空（第一月补充=0）
 *  4. 入职晚于结算月最后一天：跳过并计数（skippedHiredAfter）
 *  5. 区间④超出当前日期：按已有数据计算，行标记 isPartial（不做硬性拦截）
 *  6. 离职人员：不主动排除，按其实际出勤记录计
 *  7. 满月老员工（满月日早于结算月1日）：只产生「结算月出勤 × P1」常规金额，
 *     补充列与第二个月绩效列为 0（区间③④无适用区间，见 §4.4.3 默认假设）
 *
 * 日期一律使用 'YYYY-MM-DD' / 'YYYY-MM' 等宽字符串，比较用字符串序，
 * 内部全部为纯字符串/数字运算，不构造 Date 对象（避免时区偏移）。
 */

import type { IAttendanceRecord, AttendanceStatus, IEmployee } from '@/data/personnel';

// ==================== 常量与类型 ====================

/** 排除职位关键词（P1-1 预留：后续扩展岗位名只需改此常量；position 子串匹配） */
export const MANAGEMENT_POSITION_KEYWORDS = ['主管', '班长', '组长'] as const;

/** 出勤天数口径唯一出处（共享知识 2）：full=1、half=0.5、rest/leave/absent=0 */
export const ATTENDANCE_DAY_WEIGHT: Record<AttendanceStatus, number> = {
  full: 1,
  half: 0.5,
  rest: 0,
  leave: 0,
  absent: 0,
};

/** 用户可设置的核算参数（持久化 key：performance_calc_settings，经 getUserScopedKey 隔离） */
export interface IPerformanceSettings {
  /** 结算年份 */
  settlementYear: number;
  /** 结算月份 1-12 */
  settlementMonth: number;
  /** 第一个月绩效金额（元/天） */
  priceFirst: number;
  /** 第二个月绩效金额（元/天） */
  priceSecond: number;
}

/** 预览表单行（固定 9 列的数据载体） */
export interface IPerformanceRow {
  employeeId: string;
  name: string;
  /** 入职日期 'YYYY-MM-DD' */
  hireDate: string;
  /** 结算月份 'YYYY-MM' */
  settlementMonth: string;
  /** 结算月份出勤天数（区间①） */
  attendanceDays: number;
  /** 第一个月绩效金额 = 区间①出勤 × priceFirst */
  firstMonthAmount: number;
  /** 第一个月绩效补充金额 = 区间②出勤 × priceFirst */
  firstMonthSupplement: number;
  /** 第二个月绩效金额 = 区间③出勤 × priceSecond */
  secondMonthAmount: number;
  /** 第二个月绩效补充金额 = 区间④出勤 × priceSecond */
  secondMonthSupplement: number;
  /** 区间④（或后续区间）晚于当前日期 → 未来数据未完整（仅标注，不拦截） */
  isPartial: boolean;
}

/** 核算结果（rows + toast 统计） */
export interface IPerformanceCalcResult {
  /** 按入职日期升序、姓名次序排列 */
  rows: IPerformanceRow[];
  /** 入职晚于结算月末、被跳过的人数（toast 用） */
  skippedHiredAfter: number;
  /** 主管/班长/组长被排除人数（toast 用） */
  excludedManagers: number;
}

// ==================== 日期工具（纯字符串运算） ====================

/** 补零为两位数字 */
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 某年某月的天数（month: 1-12） */
function daysInMonthOf(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/** 格式化 'YYYY-MM-DD'（day 由调用方保证合法） */
function formatDateStr(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** 解析 'YYYY-MM-DD'（容忍 2026-9-5 / 2026/9/5 等写法）；非法返回 null */
function parseDateParts(dateStr: string): { y: number; m: number; d: number } | null {
  const s = String(dateStr ?? '').trim();
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, m: mo, d };
}

/** 年月进位：month+1 跨年时年份 +1 */
function nextMonth(year: number, month: number): { y: number; m: number } {
  return month === 12 ? { y: year + 1, m: 1 } : { y: year, m: month + 1 };
}

/** 某日期的前一天 'YYYY-MM-DD' */
function dayBefore(dateStr: string): string {
  const p = parseDateParts(dateStr);
  if (!p) return dateStr;
  if (p.d > 1) return formatDateStr(p.y, p.m, p.d - 1);
  const prev = nextMonthBack(p.y, p.m);
  return formatDateStr(prev.y, prev.m, daysInMonthOf(prev.y, prev.m));
}

/** 年月退位：month-1 跨年时年份 -1 */
function nextMonthBack(year: number, month: number): { y: number; m: number } {
  return month === 1 ? { y: year - 1, m: 12 } : { y: year, m: month - 1 };
}

/** 当天 'YYYY-MM-DD'（本地时区） */
function todayStr(): string {
  const now = new Date();
  return formatDateStr(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

// ==================== 核心函数 ====================

/**
 * 满月日：入职 d 日 → 次月 d 日；
 * d 在次月不存在时取次月最后一天（大日号溢出，如 1月31日入职 → 2月28/29日）。
 * @param hireDate 'YYYY-MM-DD'
 * @returns 'YYYY-MM-DD'；入参非法返回原值
 */
export function getFullMonthDate(hireDate: string): string {
  const p = parseDateParts(hireDate);
  if (!p) return hireDate;
  const nm = nextMonth(p.y, p.m);
  const day = Math.min(p.d, daysInMonthOf(nm.y, nm.m));
  return formatDateStr(nm.y, nm.m, day);
}

/** 构造某年某月的日期区间 [start, end]（含端点，'YYYY-MM-DD' 字符串比较） */
export function monthRange(year: number, month: number): { start: string; end: string } {
  return {
    start: formatDateStr(year, month, 1),
    end: formatDateStr(year, month, daysInMonthOf(year, month)),
  };
}

/**
 * 出勤天数：员工在 [start, end] 内的考勤按 ATTENDANCE_DAY_WEIGHT 加权求和，保留 1 位小数。
 */
export function calcAttendanceDays(
  records: IAttendanceRecord[],
  employeeId: string,
  start: string,
  end: string,
): number {
  let sum = 0;
  for (const r of records) {
    if (r.employeeId !== employeeId) continue;
    const date = String(r.date ?? '').trim();
    if (date < start || date > end) continue;
    sum += ATTENDANCE_DAY_WEIGHT[r.status] ?? 0;
  }
  return Math.round(sum * 10) / 10;
}

/** 金额保留两位小数 */
function toMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/** position 是否命中排除关键词（子串匹配，不区分位置） */
export function isManagementPosition(position: string): boolean {
  const p = String(position ?? '');
  return MANAGEMENT_POSITION_KEYWORDS.some((kw) => p.includes(kw));
}

/**
 * 一站式绩效核算（纯函数，不触碰存储）
 *
 * 四段区间（对每个候选人，M=结算月、M1=次月、M2=次次月、F=满月日）：
 *   区间① = [max(入职日, M月1日), min(M月末, F前一日)] × P1 → firstMonthAmount
 *   区间② = [M1月1日, F前一日]（F ≤ M1月1日 时为空）           × P1 → firstMonthSupplement
 *   区间③ = [max(F, M月1日), M1月末]                            × P2 → secondMonthAmount
 *   区间④ = [M2月1日, M2月 min(d-1, 月末) 日]（d=1 时为空）      × P2 → secondMonthSupplement
 *
 * 区间①右端取 min(M月末, F前一日)、区间③左端取 max(F, M月1日)，
 * 保证 ① 与 ③ 在「满月日落在本结算月内」时（如 8月20日入职、结算 9 月）不重叠、
 * 不重复计薪；对 §4.4.6 示例（入职日=9月12日，F=10月12日 在次月）结果与字面规则完全一致。
 *
 * 候选人过滤：
 *   - position 含排除关键词 → 排除并计数 excludedManagers
 *   - 入职日期 > 结算月末 → 跳过并计数 skippedHiredAfter
 *   - 入职日期缺失/非法 → 跳过（不计入上述计数，无法核算）
 *   - 满月老员工（F < 结算月1日）：仅结算月出勤 × P1，其余列为 0（见文件头注释 7）
 *
 * @param today 默认取当天，便于测试注入
 */
export function calcPerformance(
  employees: IEmployee[],
  attendanceRecords: IAttendanceRecord[],
  settings: IPerformanceSettings,
  today?: string,
): IPerformanceCalcResult {
  const todayDate = today ?? todayStr();
  const settlementYm = `${settings.settlementYear}-${pad2(settings.settlementMonth)}`;
  const rM = monthRange(settings.settlementYear, settings.settlementMonth);
  const nm1 = nextMonth(settings.settlementYear, settings.settlementMonth);
  const nm2 = nextMonth(nm1.y, nm1.m);
  const rM1 = monthRange(nm1.y, nm1.m);
  const rM2 = monthRange(nm2.y, nm2.m);

  const rows: IPerformanceRow[] = [];
  let skippedHiredAfter = 0;
  let excludedManagers = 0;

  for (const emp of employees) {
    // 排除规则：position 含 主管/班长/组长（子串匹配）
    if (isManagementPosition(emp.position)) {
      excludedManagers += 1;
      continue;
    }

    const hire = parseDateParts(emp.hireDate);
    if (!hire) continue; // 无有效入职日期，无法核算

    const hireDateStr = formatDateStr(hire.y, hire.m, hire.d);
    if (hireDateStr > rM.end) {
      // 入职晚于结算月最后一天：不纳入表格，计数
      skippedHiredAfter += 1;
      continue;
    }

    const fullMonthDate = getFullMonthDate(hireDateStr); // 满月日 F（跨年/溢出已处理）
    const isOldEmployee = fullMonthDate < rM.start; // 满月日早于结算月1日 → 满月老员工

    // 区间①：[max(入职日, M月1日), min(M月末, F前一日)]
    const s1 = hireDateStr > rM.start ? hireDateStr : rM.start;
    const e1 = fullMonthDate <= rM.end ? dayBefore(fullMonthDate) : rM.end;
    const d1 = s1 <= e1 ? calcAttendanceDays(attendanceRecords, emp.id, s1, e1) : 0;

    // 区间②：[M1月1日, F前一日]；F ≤ M1月1日（d=1 或溢出取1日）时为空
    const e2 = dayBefore(fullMonthDate);
    const d2 = e2 >= rM1.start ? calcAttendanceDays(attendanceRecords, emp.id, rM1.start, e2) : 0;

    // 区间③：[max(F, M月1日), M1月末]
    const s3 = fullMonthDate > rM.start ? fullMonthDate : rM.start;
    const d3 = calcAttendanceDays(attendanceRecords, emp.id, s3, rM1.end);

    // 区间④：[M2月1日, M2月 min(d-1, 月末) 日]；d=1 时为空
    let e4 = '';
    if (hire.d > 1) {
      const lastDay2 = daysInMonthOf(nm2.y, nm2.m);
      e4 = formatDateStr(nm2.y, nm2.m, Math.min(hire.d - 1, lastDay2));
    }
    const d4 = e4 ? calcAttendanceDays(attendanceRecords, emp.id, rM2.start, e4) : 0;

    // 满月老员工：区间③④无适用区间（其第二个月早于结算月），强制为 0，
    // 仅保留「结算月出勤 × P1」常规金额（§4.4.3 默认假设 / Q6）
    const firstMonthDays = isOldEmployee
      ? calcAttendanceDays(attendanceRecords, emp.id, rM.start, rM.end)
      : d1;

    rows.push({
      employeeId: emp.id,
      name: emp.name ?? '',
      hireDate: hireDateStr,
      settlementMonth: settlementYm,
      attendanceDays: firstMonthDays,
      firstMonthAmount: toMoney(firstMonthDays * settings.priceFirst),
      firstMonthSupplement: isOldEmployee ? 0 : toMoney(d2 * settings.priceFirst),
      secondMonthAmount: isOldEmployee ? 0 : toMoney(d3 * settings.priceSecond),
      secondMonthSupplement: isOldEmployee ? 0 : toMoney(d4 * settings.priceSecond),
      isPartial: !isOldEmployee && e4 !== '' && e4 > todayDate,
    });
  }

  // 排序：入职日期升序、姓名次序
  rows.sort((a, b) => {
    if (a.hireDate !== b.hireDate) return a.hireDate < b.hireDate ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  return { rows, skippedHiredAfter, excludedManagers };
}
