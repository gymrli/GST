/**
 * 双孢菇生产部 · 产能数据 存储层
 *
 * 两类存储（方案 §6.1）：
 *   1. 每日采收记录 → IndexedDB store `bsm_piecework_records`（v2 已建表，**不升库版本**）；
 *   2. 参数 / 组别 / 入库 / 手工列 / 列显隐 / 总产量覆盖 → user 级 localStorage 键
 *      （经 `getUserScopedKey`，并已在 userScopedStorage / userDataBackup 登记）。
 *
 * 写入后调用 `markDataChanged` 重置「变更后自动上传」计时器（与 Layout 的持久化 effect 同口径）。
 */
import {
  DEFAULT_BSM_NEW_HIRE_POLICY,
  DEFAULT_BSM_PIECEWORK_PARAMS,
  type IBsmHarvestRecord,
  type IBsmNewHireOverride,
  type IBsmNewHirePolicySettings,
  type IBsmPieceworkParams,
  type IBsmWageManual,
  type IBsmWarehouseMonth,
  type IBsmWorkerMeta,
} from '@/data/bsmPiecework';
import { getUserScopedKey } from './userScopedStorage';
import { getStorageAdapter } from './storageAdapter';
import { markDataChanged } from './changeAutoUpload';
import { createDebouncedPersist } from '@/utils/debouncedPersist';

/** 本地键名（base key，读写一律经 getUserScopedKey 加用户前缀） */
export const BSM_PIECEWORK_KEYS = {
  params: 'bsm_piecework_params',
  workerMeta: 'bsm_piecework_worker_meta',
  warehouse: 'bsm_piecework_warehouse',
  monthOverride: 'bsm_piecework_month_override',
  manualCols: 'bsm_piecework_manual_cols',
  colVisibility: 'bsm_piecework_col_visibility',
  // 2026-12-27 新增：新人政策设置 + 按人修正（转正状态 / 政策内状态）
  newHirePolicy: 'bsm_piecework_newhire_policy',
  newHireOverrides: 'bsm_piecework_newhire_overrides',
} as const;

/** IndexedDB store 名（已存在于 indexedDB.ts STORE_NAMES） */
export const BSM_PIECEWORK_STORE = 'bsm_piecework_records';

// ==================== localStorage 读写 ====================

function readJson<T>(baseKey: string): T | null {
  try {
    const raw = localStorage.getItem(getUserScopedKey(baseKey));
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeJson(baseKey: string, value: unknown): void {
  try {
    localStorage.setItem(getUserScopedKey(baseKey), JSON.stringify(value));
  } catch {
    /* 配额/隐私模式：静默失败，不阻塞界面 */
  }
}

// ==================== 参数 ====================

/** 读取参数（缺字段用默认值补齐，避免旧数据缺新字段导致 NaN） */
export function loadBsmParams(): IBsmPieceworkParams {
  const saved = readJson<Partial<IBsmPieceworkParams>>(BSM_PIECEWORK_KEYS.params);
  if (!saved || typeof saved !== 'object') return { ...DEFAULT_BSM_PIECEWORK_PARAMS };
  return {
    ...DEFAULT_BSM_PIECEWORK_PARAMS,
    ...saved,
    rates:
      Array.isArray(saved.rates) && saved.rates.length > 0
        ? saved.rates
        : DEFAULT_BSM_PIECEWORK_PARAMS.rates,
    fullAttendTiers:
      Array.isArray(saved.fullAttendTiers) && saved.fullAttendTiers.length > 0
        ? saved.fullAttendTiers
        : DEFAULT_BSM_PIECEWORK_PARAMS.fullAttendTiers,
    monthlyTiers:
      Array.isArray(saved.monthlyTiers) && saved.monthlyTiers.length > 0
        ? saved.monthlyTiers
        : DEFAULT_BSM_PIECEWORK_PARAMS.monthlyTiers,
  };
}

export function saveBsmParams(params: IBsmPieceworkParams): void {
  writeJson(BSM_PIECEWORK_KEYS.params, params);
  markDataChanged(BSM_PIECEWORK_KEYS.params, params);
}

// ==================== 组别（员工级元数据） ====================

export function loadBsmWorkerMeta(): Record<string, IBsmWorkerMeta> {
  return readJson<Record<string, IBsmWorkerMeta>>(BSM_PIECEWORK_KEYS.workerMeta) || {};
}

export function saveBsmWorkerMeta(meta: Record<string, IBsmWorkerMeta>): void {
  writeJson(BSM_PIECEWORK_KEYS.workerMeta, meta);
  markDataChanged(BSM_PIECEWORK_KEYS.workerMeta, meta);
}

// ==================== 入库（按月） ====================

export function loadBsmWarehouseMonths(): Record<string, IBsmWarehouseMonth> {
  return readJson<Record<string, IBsmWarehouseMonth>>(BSM_PIECEWORK_KEYS.warehouse) || {};
}

export function saveBsmWarehouseMonths(all: Record<string, IBsmWarehouseMonth>): void {
  writeJson(BSM_PIECEWORK_KEYS.warehouse, all);
  markDataChanged(BSM_PIECEWORK_KEYS.warehouse, all);
}

// ==================== 当月总产量手工覆盖（按月吨数） ====================

export function loadBsmMonthOverride(): Record<string, number> {
  return readJson<Record<string, number>>(BSM_PIECEWORK_KEYS.monthOverride) || {};
}

export function saveBsmMonthOverride(all: Record<string, number>): void {
  writeJson(BSM_PIECEWORK_KEYS.monthOverride, all);
  markDataChanged(BSM_PIECEWORK_KEYS.monthOverride, all);
}

// ==================== 工资手工列（月 + 人） ====================

export function loadBsmWageManual(): Record<string, IBsmWageManual> {
  return readJson<Record<string, IBsmWageManual>>(BSM_PIECEWORK_KEYS.manualCols) || {};
}

export function saveBsmWageManual(all: Record<string, IBsmWageManual>): void {
  writeJson(BSM_PIECEWORK_KEYS.manualCols, all);
  markDataChanged(BSM_PIECEWORK_KEYS.manualCols, all);
}

// ==================== 列显隐（用户级） ====================

export function loadBsmColVisibility(): Record<string, boolean> {
  return readJson<Record<string, boolean>>(BSM_PIECEWORK_KEYS.colVisibility) || {};
}

export function saveBsmColVisibility(all: Record<string, boolean>): void {
  writeJson(BSM_PIECEWORK_KEYS.colVisibility, all);
  markDataChanged(BSM_PIECEWORK_KEYS.colVisibility, all);
}

// ==================== 新人政策设置 + 按人修正 ====================

/** 读取新人政策设置（缺字段用默认值补齐） */
export function loadBsmNewHirePolicy(): IBsmNewHirePolicySettings {
  const saved = readJson<Partial<IBsmNewHirePolicySettings>>(BSM_PIECEWORK_KEYS.newHirePolicy);
  if (!saved || typeof saved !== 'object') return { ...DEFAULT_BSM_NEW_HIRE_POLICY };
  const p1 = Number(saved.phase1Days);
  const p2 = Number(saved.phase2Days);
  return {
    phase1Days: Number.isFinite(p1) && p1 >= 1 ? Math.floor(p1) : DEFAULT_BSM_NEW_HIRE_POLICY.phase1Days,
    phase2Days: Number.isFinite(p2) && p2 >= 0 ? Math.floor(p2) : DEFAULT_BSM_NEW_HIRE_POLICY.phase2Days,
  };
}

export function saveBsmNewHirePolicy(settings: IBsmNewHirePolicySettings): void {
  writeJson(BSM_PIECEWORK_KEYS.newHirePolicy, settings);
  markDataChanged(BSM_PIECEWORK_KEYS.newHirePolicy, settings);
}

/** 按人修正（转正状态 / 政策内状态；'auto' 不落库 = 跟随自动） */
export function loadBsmNewHireOverrides(): Record<string, IBsmNewHireOverride> {
  return readJson<Record<string, IBsmNewHireOverride>>(BSM_PIECEWORK_KEYS.newHireOverrides) || {};
}

export function saveBsmNewHireOverrides(all: Record<string, IBsmNewHireOverride>): void {
  writeJson(BSM_PIECEWORK_KEYS.newHireOverrides, all);
  markDataChanged(BSM_PIECEWORK_KEYS.newHireOverrides, all);
}

// ==================== 每日采收（IndexedDB） ====================

/** 读取全部每日采收记录（失败/无数据返回空数组） */
export async function loadBsmHarvestRecords(): Promise<IBsmHarvestRecord[]> {
  try {
    const adapter = getStorageAdapter();
    const data = await adapter.loadData(BSM_PIECEWORK_STORE, 'all');
    if (Array.isArray(data)) return data as IBsmHarvestRecord[];
    return [];
  } catch {
    return [];
  }
}

/** 立即落盘（IndexedDB） */
export async function saveBsmHarvestRecords(records: IBsmHarvestRecord[]): Promise<void> {
  try {
    const adapter = getStorageAdapter();
    await adapter.saveData(BSM_PIECEWORK_STORE, 'all', records);
  } catch (err) {
    console.error('[bsmPieceworkStore] 每日采收记录保存失败:', err);
  }
}

/**
 * 防抖持久化（录入时每个单元格都会改 state，直接写盘会卡输入）。
 * 500ms 合并一次；组件卸载/切换月份前可调 `flushBsmHarvestRecords()` 立即落盘。
 */
const harvestPersist = createDebouncedPersist<IBsmHarvestRecord[]>((records) => {
  void saveBsmHarvestRecords(records);
});

/** 安排一次防抖写入 + 通知自动上传链路 */
export function scheduleBsmHarvestSave(records: IBsmHarvestRecord[]): void {
  harvestPersist.schedule(records);
  markDataChanged(BSM_PIECEWORK_STORE, records);
}

/** 立即执行待写入（卸载 / 切换月份前调用） */
export function flushBsmHarvestRecords(): void {
  harvestPersist.flush();
}
