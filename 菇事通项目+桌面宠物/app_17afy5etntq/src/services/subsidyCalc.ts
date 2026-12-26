/**
 * 产能补贴核算服务（2026-09-18 优化迭代 N5，PRD R4 / D4-1..D4-5）
 *
 * 与现有 calcPerformance 完全并存、互不影响：
 *   - 独立设置 key（subsidy_calc_settings，user scope，isSettings 语义）；
 *   - 独立纯函数，不读 performance_calc_settings，不触碰任何绩效核算存储。
 *
 * 二期（D4-3）：入职满 31 天（hireDate + 31 天 ≤ 核算月首日）→ 按当月实际总产量套梯次。
 *   梯次边界实现为 (minTon, maxTon]（含上限、排他下限，与"300.001 起步"语义一致，Q8）。
 * 一期（D4-4）：入职起 30 天内 → 金额 = 月总产量（kg/1000，3 位小数）× 一期单价。
 * 一期与二期互斥（Q7：跨月按核算月产量全额参与，不折算）。
 */

import { getUserScopedKey } from './userScopedStorage';

/** 补贴梯次条目（PRD §4 契约） */
export interface ISubsidyTier {
  minTon: number;             // 排他下限（匹配条件 ton > minTon）
  maxTon: number | null;      // 含上限（匹配条件 ton <= maxTon）；null = 无上限
  pricePerTon: number;        // 元/吨，可自定义
}

/** 补贴核算设置（PRD §4 契约） */
export interface ISubsidySettings {
  tiers: ISubsidyTier[];      // 默认 5 档，见 DEFAULT_SUBSIDY_TIERS
  phase1PricePerTon: number;  // 默认 0.2
  phase1Days: number;         // 默认 30（一期覆盖天数，Q7 全额不折算）
  phase2Days: number;         // 默认 31（入职满 N 天走二期）
}

/** 默认梯次（D4-3；边界 (minTon, maxTon] 语义见 matchTierPrice 注释） */
export const DEFAULT_SUBSIDY_TIERS: ISubsidyTier[] = [
  { minTon: 0, maxTon: 300, pricePerTon: 0.5 },
  { minTon: 300, maxTon: 350, pricePerTon: 0.3 },
  { minTon: 350, maxTon: 400, pricePerTon: 0.2 },
  { minTon: 400, maxTon: 450, pricePerTon: 0.1 },
  { minTon: 450, maxTon: null, pricePerTon: 0 },
];

/** 默认设置（首次打开自动落盘基准） */
export const DEFAULT_SUBSIDY_SETTINGS: ISubsidySettings = {
  tiers: DEFAULT_SUBSIDY_TIERS,
  phase1PricePerTon: 0.2,
  phase1Days: 30,
  phase2Days: 31,
};

/** 设置持久化 key（经 getUserScopedKey 用户隔离；已在 USER_SCOPED_KEYS 登记） */
export const SUBSIDY_SETTINGS_KEY = 'subsidy_calc_settings';

function sanitizeSettings(p: any): ISubsidySettings {
  const base = DEFAULT_SUBSIDY_SETTINGS;
  if (!p || typeof p !== 'object') return { ...base, tiers: base.tiers.map((t) => ({ ...t })) };
  const tiers = Array.isArray(p.tiers)
    ? p.tiers
      .map((t: any) => ({
        minTon: Number(t?.minTon),
        maxTon: t?.maxTon === null || t?.maxTon === undefined ? null : Number(t.maxTon),
        pricePerTon: Number(t?.pricePerTon),
      }))
      .filter((t: ISubsidyTier) =>
        Number.isFinite(t.minTon)
        && (t.maxTon === null || Number.isFinite(t.maxTon))
        && Number.isFinite(t.pricePerTon) && t.pricePerTon >= 0)
    : base.tiers.map((t) => ({ ...t }));
  const p1 = Number(p.phase1PricePerTon);
  const d1 = Number(p.phase1Days);
  const d2 = Number(p.phase2Days);
  return {
    tiers: tiers.length > 0 ? tiers : base.tiers.map((t) => ({ ...t })),
    phase1PricePerTon: Number.isFinite(p1) && p1 >= 0 ? p1 : base.phase1PricePerTon,
    phase1Days: Number.isFinite(d1) && d1 > 0 ? Math.floor(d1) : base.phase1Days,
    phase2Days: Number.isFinite(d2) && d2 > 0 ? Math.floor(d2) : base.phase2Days,
  };
}

/** 读取补贴核算设置（缺失/非法时回退默认值） */
export function loadSubsidySettings(): ISubsidySettings {
  try {
    const raw = localStorage.getItem(getUserScopedKey(SUBSIDY_SETTINGS_KEY));
    if (!raw) return { ...DEFAULT_SUBSIDY_SETTINGS, tiers: DEFAULT_SUBSIDY_TIERS.map((t) => ({ ...t })) };
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SUBSIDY_SETTINGS, tiers: DEFAULT_SUBSIDY_TIERS.map((t) => ({ ...t })) };
  }
}

/** 保存补贴核算设置（经 getUserScopedKey 隔离） */
export function saveSubsidySettings(s: ISubsidySettings): void {
  try {
    localStorage.setItem(getUserScopedKey(SUBSIDY_SETTINGS_KEY), JSON.stringify(sanitizeSettings(s)));
  } catch { /* 存储失败静默 */ }
}

/** 补贴核算输入行（按人按月汇总，由 UI 层从产能计件记录聚合） */
export interface ISubsidyInputRow {
  employeeId: string;
  name: string;
  /** 入职日期 'YYYY-MM-DD' */
  hireDate: string;
  /** 当月总产量 kg */
  monthOutputKg: number;
}

/** 补贴核算预览行（PRD §4 契约 ISubsidyRow） */
export interface ISubsidyRow {
  seq: number;             // 序号（由 UI 生成，此处按输入顺序填充）
  name: string;
  /** 当月总产量（吨，3 位小数） */
  monthOutputTon: number;
  /** 一期月度产能补贴金额（元，2 位小数） */
  phase1Subsidy: number;
  /** 二期月度产能补贴金额（元，2 位小数） */
  phase2Subsidy: number;
}

export interface ISubsidyCalcResult {
  rows: ISubsidyRow[];
  /** 一期人数（toast 用） */
  phase1Count: number;
  /** 二期人数（toast 用） */
  phase2Count: number;
}

/** 金额保留两位小数 */
function toMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 吨保留 3 位小数 */
function toTon3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 'YYYY-MM-DD' 加 N 个自然日（纯字符串/Date UTC 运算，避免时区偏移） */
function addDaysIso(dateStr: string, days: number): string {
  const m = dateStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return dateStr;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/**
 * 梯次匹配（单点实现，Q8）：
 * 区间语义为 (minTon, maxTon] —— 排他下限、含上限。
 * 即 ≤300（含 300）命中第一档；300.001-350 命中第二档；>450 无补贴。
 * 无命中（如 ton ≤ 0）返回 0。
 */
export function matchTierPrice(ton: number, tiers: ISubsidyTier[]): number {
  for (const t of tiers) {
    const aboveMin = ton > t.minTon;
    const belowMax = t.maxTon === null || ton <= t.maxTon;
    if (aboveMin && belowMax) return t.pricePerTon;
  }
  return 0;
}

/**
 * 补贴核算（纯函数，不触碰存储；与 calcPerformance 完全隔离）
 *
 * 互斥判定：hireDate + phase2Days(31) ≤ 核算月首日 → 二期（套梯次）；否则一期。
 * 仅保留当月有产量（monthOutputKg > 0）的人员；行序与输入一致。
 *
 * @param inputs 按人按月汇总的输入行
 * @param settings 设置（梯次/一期系数/天数）
 * @param year 核算年
 * @param month 核算月 1-12
 */
export function calcSubsidy(
  inputs: ISubsidyInputRow[],
  settings: ISubsidySettings,
  year: number,
  month: number,
): ISubsidyCalcResult {
  const monthFirstDay = `${year}-${pad2(month)}-01`;
  const rows: ISubsidyRow[] = [];
  let phase1Count = 0;
  let phase2Count = 0;

  for (const input of inputs) {
    const kg = Number(input.monthOutputKg);
    if (!Number.isFinite(kg) || kg <= 0) continue; // 仅当月有产量者

    const ton = toTon3(kg / 1000); // 当月总产量（吨，3 位小数）
    const hire = String(input.hireDate ?? '').slice(0, 10);
    // 二期判定：入职满 phase2Days(31) 天 ≤ 核算月首日
    const threshold = addDaysIso(hire, settings.phase2Days);
    const isPhase2 = !!hire && threshold <= monthFirstDay && /^\d{4}-\d{2}-\d{2}$/.test(hire);

    let phase1Subsidy = 0;
    let phase2Subsidy = 0;
    if (isPhase2) {
      phase2Subsidy = toMoney(ton * matchTierPrice(ton, settings.tiers));
      phase2Count += 1;
    } else {
      phase1Subsidy = toMoney(ton * settings.phase1PricePerTon);
      phase1Count += 1;
    }

    rows.push({
      seq: rows.length + 1,
      name: input.name ?? '',
      monthOutputTon: ton,
      phase1Subsidy,
      phase2Subsidy,
    });
  }

  return { rows, phase1Count, phase2Count };
}
