/**
 * 鹿茸菇每日装袋量计划服务（2026-09-20 迭代：装袋计划改为「每日装袋量」驱动）
 *
 * 按年录入「每日装袋量」（袋/日，非负整数），各档计划由日量 × 天数反推：
 *   日计划   = 每日装袋量
 *   周计划   = 每日装袋量 × 所在周段实际天数（getMonthWeeks 周一起始/跨月截断段，段天数 = end-start+1）
 *   月计划   = 每日装袋量 × 当月天数
 *   季度计划 = 每日装袋量 × 当季 3 个月天数合计
 *   年度计划 = 每日装袋量 × 当年天数（平年 365 / 闰年 366）
 *
 * 存储：key `lr_bagging_daily_plan`（经 getUserScopedKey 用户隔离），
 * 结构 IBaggingDailyEntry[]（{ year, dailyQty } 按年升序）。
 * 旧 key `lr_bagging_plan`（年度总量口径）保留不删除、装袋不再读写（避免牵连其它引用）。
 *
 * 三处登记（与 monitor_labor_cost_monthly 同模式，缺一不可）：
 *   1. userScopedStorage.USER_SCOPED_KEYS            → 用户隔离；
 *   2. userDataBackup.BACKUP_ITEMS                    → 随「上传数据/下载数据」走服务器快照分发；
 *   3. readonlyDataBridge.buildStagePieceworkPayload  → 只读角色经 ro_cache 快照只读可见
 *     （payload 字段 monitorStats.IStagePieceworkSnapshot.baggingDailyPlan，与 laborCost 同链路）。
 *
 * 事件：保存后 dispatch 'mogu-annual-plan-change'（复用年度计划事件名，
 * PlanSection / StageAnnualPlanSettings 等监听方自动级联刷新）。
 */

import { getUserScopedKey } from './userScopedStorage';
import { getMonthWeeks } from './harvestPlan';

/** localStorage key（经 getUserScopedKey 隔离；已登记 USER_SCOPED_KEYS / 备份清单 / 桥接快照） */
export const BAGGING_DAILY_PLAN_KEY = 'lr_bagging_daily_plan';

/** 单年每日装袋量条目 */
export interface IBaggingDailyEntry {
  /** 年份，如 2026 */
  year: number;
  /** 每日装袋量（袋/日，非负整数） */
  dailyQty: number;
}

/** 归一化一份每日装袋量条目数组（容错：非法条目丢弃、year 取整、dailyQty 非负取整） */
export function sanitizeBaggingDailyPlan(raw: unknown): IBaggingDailyEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: IBaggingDailyEntry[] = [];
  for (const item of raw) {
    const year = Math.round(Number((item as IBaggingDailyEntry)?.year));
    const dailyQty = Math.round(Number((item as IBaggingDailyEntry)?.dailyQty));
    if (!Number.isFinite(year) || year < 2000 || year > 2100) continue;
    if (!Number.isFinite(dailyQty) || dailyQty < 0) continue;
    out.push({ year, dailyQty });
  }
  return out.sort((a, b) => a.year - b.year);
}

/** 加载每日装袋量计划（经 getUserScopedKey；无数据/损坏返回空数组，按年升序） */
export function loadDailyBaggingPlan(): IBaggingDailyEntry[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(BAGGING_DAILY_PLAN_KEY));
    if (raw) return sanitizeBaggingDailyPlan(JSON.parse(raw));
  } catch { /* ignore */ }
  return [];
}

/** 保存某年每日装袋量（upsert 单年，其余年份不动；dispatch 复用事件名联动刷新） */
export function saveDailyBaggingQty(year: number, qty: number): void {
  const y = Math.round(Number(year));
  const q = Math.round(Number(qty));
  if (!Number.isFinite(y) || y < 2000 || y > 2100) return;
  if (!Number.isFinite(q) || q < 0) return;
  const rest = loadDailyBaggingPlan().filter((e) => e.year !== y);
  const next = [...rest, { year: y, dailyQty: q }].sort((a, b) => a.year - b.year);
  try {
    localStorage.setItem(getUserScopedKey(BAGGING_DAILY_PLAN_KEY), JSON.stringify(next));
    // 同页写入不触发 storage 事件，统一用 window 事件通知消费方（复用年度计划事件名）
    window.dispatchEvent(new CustomEvent('mogu-annual-plan-change', { detail: { key: BAGGING_DAILY_PLAN_KEY } }));
  } catch { /* 存储失败静默（容量异常场景） */ }
}

/** 删除某年每日装袋量条目（其余年份不动） */
export function removeDailyBaggingQty(year: number): void {
  const y = Math.round(Number(year));
  if (!Number.isFinite(y)) return;
  const next = loadDailyBaggingPlan().filter((e) => e.year !== y);
  try {
    localStorage.setItem(getUserScopedKey(BAGGING_DAILY_PLAN_KEY), JSON.stringify(next));
    window.dispatchEvent(new CustomEvent('mogu-annual-plan-change', { detail: { key: BAGGING_DAILY_PLAN_KEY } }));
  } catch { /* 存储失败静默 */ }
}

/** 读取某年每日装袋量（无录入 → 0） */
export function getDailyBaggingQty(year: number): number {
  const entry = loadDailyBaggingPlan().find((e) => e.year === Math.round(year));
  return entry ? entry.dailyQty : 0;
}

/**
 * 解析某年每日装袋量（编辑者/只读者统一取数口径）：
 *   1. 本地 user scope 存储有该年条目 → 直接采用（编辑者保存后立即可见，不依赖快照重打包）；
 *   2. 本地无录入但有阶段计件快照（ro_cache 只读分发）→ 采用快照值（只读角色可见）；
 *   3. 均无 → 0。
 */
export function resolveDailyBaggingQty(
  year: number,
  snapshot?: { baggingDailyPlan?: IBaggingDailyEntry[] } | null,
): number {
  const y = Math.round(year);
  const local = loadDailyBaggingPlan().find((e) => e.year === y);
  if (local) return local.dailyQty;
  const fromSnapshot = snapshot?.baggingDailyPlan?.find((e) => e.year === y);
  return fromSnapshot && Number.isFinite(fromSnapshot.dailyQty) ? fromSnapshot.dailyQty : 0;
}

/** 某年天数（平年 365 / 闰年 366） */
function daysInYear(year: number): number {
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return isLeap ? 366 : 365;
}

/** 五档推算结果（raw 用于完成率，value 用于展示；袋口径 raw 本身为整数，value 沿用 Math.round） */
export interface IBaggingDailyBreakdown {
  /** 年度计划 = 日量 × 当年天数 */
  annual: { value: number; raw: number };
  /** 季度计划 = 日量 × 当季 3 个月天数合计 */
  quarter: { value: number; raw: number };
  /** 月度计划 = 日量 × 当月天数 */
  month: { value: number; raw: number };
  /** 周计划 = 日量 × 所在周段实际天数 */
  week: { value: number; raw: number; weeksInMonth: number };
  /** 日计划 = 每日装袋量 */
  day: { value: number; raw: number };
}

/**
 * 五档反推（纯函数）：由每日装袋量按「日量 × 天数」推算各档计划。
 * @param dailyQty 每日装袋量（袋/日）
 * @param year 年份
 * @param month 月份 1-12
 * @param weekIndex 所在周段序号（1 起，与 resolveActualWeekIndex 口径一致）
 */
export function calcBaggingPlanByDaily(
  dailyQty: number,
  year: number,
  month: number,
  weekIndex: number,
): IBaggingDailyBreakdown {
  const qty = Number.isFinite(dailyQty) && dailyQty > 0 ? dailyQty : 0;

  // 日计划 = 每日装袋量
  const dayRaw = qty;

  // 月计划 = 日量 × 当月天数
  const daysOfMonth = new Date(year, month, 0).getDate();
  const monthRaw = qty * daysOfMonth;

  // 季度计划 = 日量 × 当季 3 个月天数合计（month 1-3 → Q1...）
  const quarterFirstMonth = Math.floor((month - 1) / 3) * 3 + 1;
  let daysOfQuarter = 0;
  for (let m = quarterFirstMonth; m < quarterFirstMonth + 3; m++) {
    daysOfQuarter += new Date(year, m, 0).getDate();
  }
  const quarterRaw = qty * daysOfQuarter;

  // 年度计划 = 日量 × 当年天数
  const annualRaw = qty * daysInYear(year);

  // 周计划 = 日量 × 所在周段实际天数（复用 getMonthWeeks 周一起始/跨月截断段，段天数 = end-start+1）
  const weeks = getMonthWeeks(year, month);
  const weeksInMonth = weeks.length;
  const segIdx = weeksInMonth > 0 ? Math.min(Math.max(Math.round(weekIndex), 1), weeksInMonth) - 1 : -1;
  let weekRaw = 0;
  if (segIdx >= 0) {
    const segStartDay = Number(weeks[segIdx].start.slice(8, 10));
    const segEndDay = Number(weeks[segIdx].end.slice(8, 10));
    weekRaw = qty * (segEndDay - segStartDay + 1);
  }

  const round = (n: number): number => Math.round(n);
  return {
    annual: { value: round(annualRaw), raw: annualRaw },
    quarter: { value: round(quarterRaw), raw: quarterRaw },
    month: { value: round(monthRaw), raw: monthRaw },
    week: { value: round(weekRaw), raw: weekRaw, weeksInMonth },
    day: { value: round(dayRaw), raw: dayRaw },
  };
}
