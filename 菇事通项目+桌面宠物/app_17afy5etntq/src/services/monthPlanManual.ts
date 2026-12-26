/**
 * 鹿茸菇「月度总计划」手动设定（2026-11-06 新增）
 *
 * 背景：搔菌计划 / 采收计划此前只能按「装袋 +74 天」「搔菌入库 +28 天」链路自动推算，
 * 用户需要能够直接填写**当月总计划**（管理口径的人工目标值），看板月度档的
 * 「计划 vs 实际 / 完成率」以人工值为准。
 *
 * 口径（用户 2026-11-06 定案）：
 *  - 只覆盖**月度档**的计划值：年 / 季 / 周 / 日四档仍按链路自动推算，不随之缩放；
 *  - 搔菌计划单位「袋」（整数），采收计划单位「kg」（可小数）；
 *  - 按「YYYY-MM」逐月存储，可单独清除某月（恢复自动推算），互不影响；
 *  - 关闭/切换月份后仍保留，可随时回到该月查看；
 *  - 只读角色（boos_oa 等）经阶段计件快照分发读取（payload.monthPlanManual）。
 *
 * 存储：key `lr_month_plan_manual`（经 getUserScopedKey 用户隔离），
 * 结构 IMonthPlanEntry[]（按 month 升序）。
 *
 * 三处登记（与 baggingDailyPlan 同模式，缺一不可）：
 *   1. userScopedStorage.USER_SCOPED_KEYS        → 用户隔离；
 *   2. userDataBackup.BACKUP_ITEMS               → 随「上传数据/下载数据」走服务器快照分发；
 *   3. readonlyDataBridge.buildStagePieceworkPayload → 只读角色经 ro_cache 快照只读可见。
 *
 * 事件：保存/清除后 dispatch 'mogu-annual-plan-change'（复用年度计划事件名），
 * PlanSection 自动重算。
 */

import { getUserScopedKey } from './userScopedStorage';

/** localStorage key（经 getUserScopedKey 隔离；已登记 USER_SCOPED_KEYS / 备份清单 / 桥接快照） */
export const MONTH_PLAN_MANUAL_KEY = 'lr_month_plan_manual';

/** 手动月度计划的指标种类 */
export type MonthPlanKind = 'sojun' | 'harvest';

/** 单月手动计划条目（缺省字段 = 该指标未手动设定，走自动推算） */
export interface IMonthPlanEntry {
  /** YYYY-MM */
  month: string;
  /** 搔菌当月总计划（袋，非负整数） */
  sojun?: number;
  /** 采收当月总计划（kg，非负数） */
  harvest?: number;
}

/** 是否为合法月份键 YYYY-MM */
function isMonthKey(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
}

/** 归一化一份月度计划数组（容错：非法条目丢弃、负数丢弃、月份排序） */
export function sanitizeMonthPlanManual(raw: unknown): IMonthPlanEntry[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, IMonthPlanEntry>();
  for (const item of raw) {
    const month = (item as IMonthPlanEntry)?.month;
    if (!isMonthKey(month)) continue;
    const entry: IMonthPlanEntry = { ...(merged.get(month) || { month }) };
    const sojun = Number((item as IMonthPlanEntry)?.sojun);
    if (Number.isFinite(sojun) && sojun >= 0) entry.sojun = Math.round(sojun);
    const harvest = Number((item as IMonthPlanEntry)?.harvest);
    if (Number.isFinite(harvest) && harvest >= 0) entry.harvest = Number(harvest.toFixed(2));
    if (entry.sojun === undefined && entry.harvest === undefined) continue;
    merged.set(month, entry);
  }
  return [...merged.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** 读取全部手动月度计划（无数据/损坏返回空数组） */
export function loadMonthPlanManual(): IMonthPlanEntry[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(MONTH_PLAN_MANUAL_KEY));
    if (raw) return sanitizeMonthPlanManual(JSON.parse(raw));
  } catch { /* ignore */ }
  return [];
}

/** 全量写入（内部用；dispatch 事件通知同页消费方） */
function writeMonthPlanManual(entries: IMonthPlanEntry[]): void {
  try {
    localStorage.setItem(
      getUserScopedKey(MONTH_PLAN_MANUAL_KEY),
      JSON.stringify(sanitizeMonthPlanManual(entries)),
    );
    window.dispatchEvent(new CustomEvent('mogu-annual-plan-change', {
      detail: { key: MONTH_PLAN_MANUAL_KEY },
    }));
  } catch { /* 存储失败静默（容量异常场景） */ }
}

/**
 * 保存某月某指标的手动计划值。
 * @param month  YYYY-MM
 * @param kind   'sojun' | 'harvest'
 * @param value  计划值；传 null / 非法值 → 清除该指标（恢复自动推算）
 */
export function saveMonthPlanManual(month: string, kind: MonthPlanKind, value: number | null): void {
  if (!isMonthKey(month)) return;
  const all = loadMonthPlanManual();
  const rest = all.filter((e) => e.month !== month);
  const current = all.find((e) => e.month === month) || { month };
  const nextEntry: IMonthPlanEntry = { ...current };

  const num = value === null ? NaN : Number(value);
  if (Number.isFinite(num) && num >= 0) {
    nextEntry[kind] = kind === 'sojun' ? Math.round(num) : Number(num.toFixed(2));
  } else {
    delete nextEntry[kind];
  }

  const hasValue = nextEntry.sojun !== undefined || nextEntry.harvest !== undefined;
  writeMonthPlanManual(hasValue ? [...rest, nextEntry] : rest);
}

/** 清除某月某指标的手动设定（= saveMonthPlanManual(month, kind, null)） */
export function clearMonthPlanManual(month: string, kind: MonthPlanKind): void {
  saveMonthPlanManual(month, kind, null);
}

/**
 * 解析某月某指标的手动计划值（编辑者 / 只读者统一取数口径）。
 *   1. 本地 user scope 有该月该指标 → 直接采用（保存后立即可见，不依赖快照重打包）；
 *   2. 本地无录入但有阶段计件快照（ro_cache 只读分发）→ 采用快照值；
 *   3. 都没有 → null（调用方回落到自动推算值）。
 */
export function resolveMonthPlanManual(
  month: string,
  kind: MonthPlanKind,
  snapshot?: { monthPlanManual?: IMonthPlanEntry[] } | null,
): number | null {
  if (!isMonthKey(month)) return null;
  const local = loadMonthPlanManual().find((e) => e.month === month);
  const localValue = local?.[kind];
  if (typeof localValue === 'number' && Number.isFinite(localValue)) return localValue;
  const fromSnapshot = snapshot?.monthPlanManual?.find((e) => e.month === month)?.[kind];
  return typeof fromSnapshot === 'number' && Number.isFinite(fromSnapshot) ? fromSnapshot : null;
}
