/**
 * 人工成本月度录入服务（2026-09-20 迭代 R2.3）
 *
 * 按月录入「人员总工资」（元，2 位小数），口径由用户自定（不区分前/后段），
 * 与自动核算的前段总成本（frontCost.calcFrontTotalCost）互相独立、不互相覆盖（Q7）。
 *
 * 存储：key `monitor_labor_cost_monthly`（经 getUserScopedKey 用户隔离），
 * 结构 Record<'YYYY-MM', ILaborCostEntry>。
 *
 * 三处登记（架构 §7 共享知识 1，缺一不可）：
 *   1. userScopedStorage.USER_SCOPED_KEYS          → 用户隔离；
 *   2. userDataBackup.BACKUP_ITEMS                  → 随「上传数据/下载数据」走服务器快照分发；
 *   3. readonlyDataBridge.buildStagePieceworkPayload → 只读角色经 ro_cache 快照只读可见
 *     （payload 字段 monitorStats.IStagePieceworkSnapshot.laborCostMonthly，与 roomCards 同链路）。
 *
 * 事件：保存后 dispatch 'mogu-labor-cost-change'（同页写入不触发 storage 事件）。
 */

import { getUserScopedKey } from './userScopedStorage';

/** 单部门人工成本录入（2026-09-27 迭代：人工成本细分到「部门」= 计件阶段） */
export interface ILaborCostDeptEntry {
  /** 该部门人员总工资（元，2 位小数） */
  amount: number;
  /** 备注（可空） */
  note?: string;
  /** 最后录入时间 ISO */
  updatedAt: string;
}

/** 单月人工成本录入 */
export interface ILaborCostEntry {
  /** 人员总工资（元，2 位小数）——历史字段：全公司口径（旧版录入），保留兼容 */
  amount: number;
  /** 备注（P1，可空） */
  note?: string;
  /** 最后录入时间 ISO */
  updatedAt: string;
  /**
   * 按部门（= 计件阶段 stageKey）录入的人工成本（2026-09-27 迭代新增，可选字段，
   * 旧数据缺省 = 未按部门录入，向后兼容不丢字段）。
   * key = StageKey（'phase1' | 'phase2' | 'phase3' | 'harvest' | 'drying' | 'freshPack'）。
   */
  departments?: Record<string, ILaborCostDeptEntry>;
}

/** key: 'YYYY-MM' → 录入项 */
export type LaborCostMonthlyMap = Record<string, ILaborCostEntry>;

/** localStorage key（经 getUserScopedKey 隔离；已登记 USER_SCOPED_KEYS / 备份清单 / 桥接快照） */
export const LABOR_COST_KEY = 'monitor_labor_cost_monthly';

/** 人工成本变更事件（保存后 dispatch，LaborCostSection / FrontCostSection 等监听） */
export const LABOR_COST_CHANGE_EVENT = 'mogu-labor-cost-change';

function round2(n: number): number {
  return Number(n.toFixed(2));
}

/** 规范化月份 key（'YYYY-MM'，非法返回 null） */
export function normalizeMonthKey(month: string): string | null {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : null;
}

/** 归一化一份部门录入 map（容错：非法条目丢弃、amount 取 2 位小数非负） */
function sanitizeDeptMap(raw: unknown): Record<string, ILaborCostDeptEntry> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, ILaborCostDeptEntry> = {};
  for (const [dept, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!dept) continue;
    const e = entry as { amount?: unknown; note?: unknown; updatedAt?: unknown };
    const amount = Number(e?.amount);
    if (!Number.isFinite(amount) || amount < 0) continue;
    out[dept] = {
      amount: round2(amount),
      note: typeof e?.note === 'string' ? e.note : '',
      updatedAt: typeof e?.updatedAt === 'string' ? e.updatedAt : '',
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 归一化一份录入 map（容错：非法条目丢弃、amount 取 2 位小数非负） */
function sanitizeMap(raw: unknown): LaborCostMonthlyMap {
  const out: LaborCostMonthlyMap = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [month, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!normalizeMonthKey(month)) continue;
    const e = entry as { amount?: unknown; note?: unknown; updatedAt?: unknown; departments?: unknown };
    const amount = Number(e?.amount);
    if (!Number.isFinite(amount) || amount < 0) continue;
    const departments = sanitizeDeptMap(e?.departments);
    out[month] = {
      amount: round2(amount),
      note: typeof e?.note === 'string' ? e.note : '',
      updatedAt: typeof e?.updatedAt === 'string' ? e.updatedAt : '',
      ...(departments ? { departments } : {}),
    };
  }
  return out;
}

/** 加载人工成本月度录入（经 getUserScopedKey；无数据/损坏返回空 map） */
export function loadLaborCostMonthly(): LaborCostMonthlyMap {
  try {
    const raw = localStorage.getItem(getUserScopedKey(LABOR_COST_KEY));
    if (raw) return sanitizeMap(JSON.parse(raw));
  } catch { /* ignore */ }
  return {};
}

/** 保存人工成本月度录入（全量覆盖；内部归一化并 dispatch 变更事件） */
export function saveLaborCostMonthly(map: LaborCostMonthlyMap): void {
  try {
    localStorage.setItem(getUserScopedKey(LABOR_COST_KEY), JSON.stringify(sanitizeMap(map)));
    // 同页写入不触发 storage 事件，统一用 window 事件通知消费方
    window.dispatchEvent(new CustomEvent(LABOR_COST_CHANGE_EVENT));
  } catch { /* 存储失败静默 */ }
}

/** 读取单月录入项（无录入返回 null） */
export function getLaborCostEntry(map: LaborCostMonthlyMap, month: string): ILaborCostEntry | null {
  const key = normalizeMonthKey(month);
  if (!key) return null;
  const entry = map[key];
  return entry && Number.isFinite(entry.amount) ? entry : null;
}

/**
 * 读取单月单部门录入项（2026-09-27 迭代；无录入返回 null）。
 * @param deptKey 部门标识 = StageKey（'phase1'...'freshPack'）
 */
export function getLaborCostDeptEntry(
  map: LaborCostMonthlyMap,
  month: string,
  deptKey: string,
): ILaborCostDeptEntry | null {
  const entry = getLaborCostEntry(map, month);
  if (!entry || !entry.departments) return null;
  const dept = entry.departments[deptKey];
  return dept && Number.isFinite(dept.amount) ? dept : null;
}
