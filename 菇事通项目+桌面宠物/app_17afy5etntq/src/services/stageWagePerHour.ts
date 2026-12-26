/**
 * 阶段计件 · 「每小时人均产值」与「袋/框」换算（2026-11-14）
 *
 * 需求（鹿茸菇生产部-前段-第三阶段计件）：
 *   - 产量以「袋」录入，一筐（框）= 12 袋，卡片上要能同时看到袋数与框数；
 *   - 小组卡片、当日阶段总量都要展示「当日平均每小时产值：X 元/小时·人」。
 *
 * 口径与后段「鲜菇采收计件」完全一致，避免两处算法漂移：
 *
 *   每小时人均产值 = 出勤人员工资之和 ÷ 出勤人员出勤小时之和
 *
 *   - 工资：该行当日工资（勾选「② 不参与本人计件工资」的行已在上游归零）；
 *   - 出勤小时：8 + 加班小时（考勤表；半天 4 + 加班；请假/调休/缺勤/无考勤 = 0）。
 *
 * 出勤小时为 0 的人**不进分子也不进分母**——否则会把「没上班的人」算成 0 产出的分母，
 * 把整组产值稀释掉（采收侧已是这个口径，两边必须一致）。
 *
 * 纯函数、无副作用，可被全部分区复用。
 */

import { buildEfficiency, type IEfficiencyResult } from '@/data/stagePiecework';

/** 每小时人均产值的输入行 */
export interface IWagePerHourRow {
  /** 姓名（用于查当日考勤小时；空姓名按 0 小时处理，不计入分子分母） */
  name?: string;
  /** 该行当日工资（已按「② 不参与本人计件工资」归零后的值） */
  wage: number;
}

/** 每小时人均产值结果 */
export interface IWagePerHourResult extends IEfficiencyResult {
  /** 参与计算的工资合计（元） */
  wage: number;
}

/**
 * 汇总「工资之和 ÷ 出勤小时之和」。
 *
 * @param rows    参与汇总的行（小组行 / 全部行均可）
 * @param hoursOf 姓名 → 当日出勤小时（8 + 加班；半天 4 + 加班；请假/调休/缺勤 = 0）
 */
export function aggregateWagePerHour(
  rows: readonly IWagePerHourRow[],
  hoursOf: (name: string | undefined) => number,
): IWagePerHourResult {
  let wage = 0;
  let hours = 0;
  let labor = 0;
  for (const r of rows) {
    const h = hoursOf(r.name);
    if (!(h > 0)) continue; // 未出勤 → 不进分子分母
    const w = Number(r.wage);
    wage += Number.isFinite(w) ? w : 0;
    hours += h;
    labor += 1;
  }
  return { ...buildEfficiency(wage, hours, labor), wage: Number(wage.toFixed(2)) };
}

/** 袋 → 框（一框 = 12 袋），保留 2 位小数 */
export function bagsToBaskets(bags: number, bagsPerBasket: number): number {
  const b = Number(bags) || 0;
  const per = Number(bagsPerBasket) || 0;
  if (b <= 0 || per <= 0) return 0;
  return Number((b / per).toFixed(2));
}

/** 「X 袋 ≈ Y 框」文案（Y 为 0 时只显示袋数） */
export function formatBagBasket(bags: number, bagsPerBasket: number): string {
  const b = Number(bags) || 0;
  const baskets = bagsToBaskets(b, bagsPerBasket);
  if (!(baskets > 0)) return `${b} 袋`;
  return `${b} 袋 ≈ ${baskets} 框`;
}

/** 一条记录的产量归一到「袋」口径（仅 袋/框 参与；其他单位返回 0，与看板取数同口径） */
export function qtyToBags(quantity: number, unit: string | undefined, bagsPerBasket: number): number {
  const q = Number(quantity) || 0;
  if (q <= 0) return 0;
  if (unit === '袋') return q;
  if (unit === '框') return q * (Number(bagsPerBasket) || 0);
  return 0;
}
