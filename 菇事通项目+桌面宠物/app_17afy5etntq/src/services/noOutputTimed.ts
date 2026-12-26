/**
 * 「出勤当日无产量 → 按计时计算」纯计算（2026-12-15 需求 3）
 *
 * 背景
 *   工资核算里，工人「人到了、当天却没有任何产量」时，原本这一天一分钱都不发：
 *   - 计件工：没有产量 → 计件工资 = 0；
 *   - 班长/组长：当天所属阶段无产量 → 当日人均基数 = 0 → 系数金额 = 0。
 *   用户口径：**这类出勤日改按计时计薪**（13 元/小时），当天有产量的仍按计件/系数算。
 *
 * 口径
 *   - 计时单价 = 13 元/小时（与非计件计时录入同价，见 `nonPieceTimed.NON_PIECE_TIMED_RATE`）；
 *   - 出勤 1 天 = 8 小时，出勤半天 = 4 小时；
 *   - 只对「当天没有其它计薪来源」的出勤日计时，来源包括：
 *       ① 本人当天有计件产量（自己干了活 → 计件）；
 *       ② 班/组长当天有系数金额（→ 系数金额）；
 *       ③ 临时任职当天有金额（→ 借调出勤）；
 *       ④ 薪资强制设定日（班组长日 / 计时出勤日 → 各自另有口径）；
 *       ⑤ 包月计时已覆盖当天出勤（→ 出勤工资）。
 *
 * 纯函数、无 IO，页面（总工资核算）与导出共用同一份实现。
 */

/** 计时单价（元/小时） */
export const NO_OUTPUT_TIMED_RATE = 13;

/** 每日标准工时（小时）：出勤 1 天 = 8 小时 */
export const NO_OUTPUT_TIMED_HOURS_PER_DAY = 8;

/** 半天对应的工时（小时） */
export const NO_OUTPUT_TIMED_HOURS_PER_HALF_DAY = NO_OUTPUT_TIMED_HOURS_PER_DAY / 2;

export interface INoOutputTimedResult {
  /** 无产量出勤的天数（出勤 1 天记 1，半天记 0.5，与全项目出勤天数口径一致） */
  days: number;
  /** 计时小时合计 */
  hours: number;
  /** 计时金额合计（元） */
  amount: number;
  /** 明细（日号 → 小时 / 金额），供核对与导出 */
  detail: Array<{ day: number; hours: number; amount: number }>;
}

export interface ICalcNoOutputTimedArgs {
  /** 日号 → 出勤权重（1 = 全天，0.5 = 半天；其它值忽略） */
  attended: Map<number, number>;
  /** 已有其它计薪来源的日号（这些天不再计时） */
  covered?: Set<number>;
  /** 单价（元/小时），缺省 13 */
  rate?: number;
}

/**
 * 计算「无产量出勤日」的计时小时与金额。
 */
export function calcNoOutputTimed(args: ICalcNoOutputTimedArgs): INoOutputTimedResult {
  const { attended, covered, rate = NO_OUTPUT_TIMED_RATE } = args;
  const detail: INoOutputTimedResult['detail'] = [];
  let hours = 0;
  let days = 0;
  for (const [day, weight] of attended) {
    if (covered?.has(day)) continue;
    if (weight >= 1) {
      hours += NO_OUTPUT_TIMED_HOURS_PER_DAY;
      days += 1;
    } else if (weight > 0) {
      hours += NO_OUTPUT_TIMED_HOURS_PER_HALF_DAY;
      days += 0.5;
    } else {
      continue;
    }
    const h = weight >= 1 ? NO_OUTPUT_TIMED_HOURS_PER_DAY : NO_OUTPUT_TIMED_HOURS_PER_HALF_DAY;
    detail.push({ day, hours: h, amount: Number((h * rate).toFixed(2)) });
  }
  detail.sort((a, b) => a.day - b.day);
  return {
    days: Number(days.toFixed(1)),
    hours: Number(hours.toFixed(1)),
    amount: Number((hours * rate).toFixed(2)),
    detail,
  };
}

/** 空结果 */
export function emptyNoOutputTimed(): INoOutputTimedResult {
  return { days: 0, hours: 0, amount: 0, detail: [] };
}
