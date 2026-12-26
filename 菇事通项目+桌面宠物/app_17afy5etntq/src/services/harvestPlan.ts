/**
 * 采收计划服务（2026-09-18 优化迭代 N4，PRD §4 / D2-2）
 *
 * 年度计划存取（4 个 key，全部经 getUserScopedKey 用户隔离）：
 *   - shuangbaogu_harvest_plan  双孢菇年度采收计划
 *   - lr_bagging_plan           鹿茸菇年度装袋计划
 *   - lr_sojun_plan             鹿茸菇年度搔菌计划
 *   - lr_harvest_plan           鹿茸菇年度采收计划
 *
 * 四级推算公式（D2-2，严格均分，不做季节系数）：
 *   季度计划 = 年度总计划 ÷ 4
 *   月度计划 = 年度总计划 ÷ 12
 *   周计划   = 月度计划 ÷ 当月自然周数（周一起始、按自然月切分、跨月截断，当月 4-6 周）
 *   日计划   = 月度计划 ÷ 当月天数
 *
 * 精度约定（共享知识 4）：kg 展示 2 位小数（四舍五入），
 * 累计与完成率使用未舍入 raw 值，保证 12 个月"月度计划"之和 = 年度计划严格成立。
 */

import { getUserScopedKey } from './userScopedStorage';

/** 年度计划条目（PRD §4 契约） */
export interface IAnnualPlanEntry {
  year: number;          // 如 2026
  annualTotalKg: number; // 年度总计划 kg
}

/** 计划存储 key 常量（字面 key，经 getUserScopedKey 隔离） */
export const PLAN_KEYS = {
  bsmHarvest: 'shuangbaogu_harvest_plan',
  lrBagging: 'lr_bagging_plan',
  lrSojun: 'lr_sojun_plan',
  lrHarvest: 'lr_harvest_plan',
} as const;

/** 解析存储中的年度计划数组（缺失/非法返回空数组） */
function parseEntries(raw: string | null): IAnnualPlanEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((e: any) => ({
        year: Number(e?.year),
        annualTotalKg: Number(e?.annualTotalKg),
      }))
      .filter((e: IAnnualPlanEntry) => Number.isFinite(e.year) && Number.isFinite(e.annualTotalKg) && e.annualTotalKg >= 0);
  } catch {
    return [];
  }
}

/** 读取某 key 的全部年度计划条目（按年份升序） */
export function loadAnnualPlan(key: string): IAnnualPlanEntry[] {
  try {
    return parseEntries(localStorage.getItem(getUserScopedKey(key)))
      .sort((a, b) => a.year - b.year);
  } catch {
    return [];
  }
}

/** 保存某 key 的年度计划条目（全量覆盖；经 getUserScopedKey 隔离） */
export function saveAnnualPlan(key: string, entries: IAnnualPlanEntry[]): void {
  const cleaned = entries
    .map((e) => ({ year: Number(e.year), annualTotalKg: Number(e.annualTotalKg) }))
    .filter((e) => Number.isFinite(e.year) && Number.isFinite(e.annualTotalKg) && e.annualTotalKg >= 0)
    .sort((a, b) => a.year - b.year);
  try {
    localStorage.setItem(getUserScopedKey(key), JSON.stringify(cleaned));
    // 通知同页消费方（同页写入不触发 storage 事件，统一用 window 事件）
    window.dispatchEvent(new CustomEvent('mogu-annual-plan-change', { detail: { key } }));
  } catch { /* 存储失败静默（容量异常场景） */ }
}

/** 读取某年度的年度总计划 kg（无录入 → 0） */
export function getAnnualTotalKg(key: string, year: number): number {
  const entry = loadAnnualPlan(key).find((e) => e.year === year);
  return entry ? entry.annualTotalKg : 0;
}

/** 展示值：kg 保留 2 位小数（四舍五入） */
function round2(n: number): number {
  return Number(n.toFixed(2));
}

/** 四级推算结果（raw 用于累计/完成率，value 用于展示） */
export interface IPlanBreakdown {
  annual: number;
  /** 季度计划 = 年度/4 */
  quarter: { value: number; raw: number };
  /** 月度计划 = 年度/12 */
  month: { value: number; raw: number };
  /** 周计划 = 月度/当月周数 */
  week: { value: number; raw: number; weeksInMonth: number };
  /** 日计划 = 月度/当月天数 */
  day: { value: number; raw: number };
}

/**
 * 四级推算（纯函数）
 * @param annualTotalKg 年度总计划 kg
 * @param year 年份
 * @param month 月份 1-12
 */
export function calcPlanBreakdown(annualTotalKg: number, year: number, month: number): IPlanBreakdown {
  const annual = Number.isFinite(annualTotalKg) && annualTotalKg > 0 ? annualTotalKg : 0;
  const quarterRaw = annual / 4;
  const monthRaw = annual / 12;
  const weeksInMonth = getMonthWeeks(year, month).length;
  const weekRaw = weeksInMonth > 0 ? monthRaw / weeksInMonth : 0;
  const daysInMonth = new Date(year, month, 0).getDate();
  const dayRaw = daysInMonth > 0 ? monthRaw / daysInMonth : 0;
  return {
    annual,
    quarter: { value: round2(quarterRaw), raw: quarterRaw },
    month: { value: round2(monthRaw), raw: monthRaw },
    week: { value: round2(weekRaw), raw: weekRaw, weeksInMonth },
    day: { value: round2(dayRaw), raw: dayRaw },
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toDateStr(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/**
 * 自然周切分（D2-2 / Q5，唯一实现点）：
 * 周一起始、按自然月切分、跨月截断。
 * 即 2 月 1 日为周三时，第一周为 2/1–2/5（当月首日到下一个周一前一日），
 * 之后每周一开新段，最后一段截止于当月最后一天；当月通常 4-6 周。
 *
 * @returns 该月实际周段数组（按序），每段为 { start, end }（'YYYY-MM-DD'，含端点）
 */
export function getMonthWeeks(year: number, month: number): { start: string; end: string }[] {
  const daysInMonth = new Date(year, month, 0).getDate();
  if (daysInMonth <= 0) return [];

  const weeks: { start: string; end: string }[] = [];
  // getDay(): 0=周日..6=周六；周一起始 → 距第一个周一的天数偏移
  const firstDow = new Date(year, month - 1, 1).getDay();
  const offsetToMonday = ((8 - firstDow) % 7 + 7) % 7;
  // day1 恰为周一时，第一段即 1..7，下一段（下一个周一）从 8 日开始；
  // 否则下一段起始日 = 首段长度(距周一偏移) + 1（QA-Bug#1：offset 是天数差，日期号需 +1）
  let segStart = 1;
  let nextMonday = offsetToMonday === 0 ? 8 : offsetToMonday + 1;

  while (segStart <= daysInMonth) {
    const segEnd = Math.min(nextMonday - 1, daysInMonth);
    weeks.push({ start: toDateStr(year, month, segStart), end: toDateStr(year, month, segEnd) });
    segStart = nextMonday;
    nextMonday += 7;
  }
  return weeks;
}

/**
 * 实际采收周归属（Q9）：当月第 5/6 个截断周的数据归入第 4 周。
 * @param dateStr 'YYYY-MM-DD'（须属于 year-month，否则返回 1）
 * @returns 1-4
 */
export function resolveActualWeekIndex(year: number, month: number, dateStr: string): number {
  const weeks = getMonthWeeks(year, month);
  for (let i = 0; i < weeks.length; i++) {
    if (dateStr >= weeks[i].start && dateStr <= weeks[i].end) {
      // 超过 4 段的截断周（第 5/6 周）归入第 4 周
      return Math.min(i + 1, 4);
    }
  }
  return 1;
}
