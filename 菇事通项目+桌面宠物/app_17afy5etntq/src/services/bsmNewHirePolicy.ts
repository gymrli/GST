/**
 * 双孢菇 · 新人政策识别（自动推导 + 政策设置联动 + 按人修正）
 *
 * 口径（「新人政策 › 政策设置」可调，与工资表 E/F 列、H/K 列的一期二期联动）：
 *   - 一期：入职当天起 phase1Days 天内（默认 30 → 入职 ~ 入职+29）
 *   - 二期：入职第 phase1Days+1 天起 → 到「转正日」结束
 *   - 转正日来源（优先级）：按人手动修正 > 人员信息转正日 > 政策设置自动计算（二期天数 > 0 时）
 *   - 修正：转正状态（已转正/未转正）与 政策内状态（政策内/政策外）可按人手动覆盖；'auto' = 跟随自动
 *
 * 参考日（refDate）：每日采收取所选日期，其它页取今天 —— 同一个人在不同日期看到的阶段会自动变化。
 */
import type { IEmployee } from '@/data/personnel';
import type { IBsmNewHireOverride, IBsmNewHirePolicySettings } from '@/data/bsmPiecework';
import { resolvePhaseBoundaries, toYmd, ymdAddDays } from './bsmPieceworkCalc';

export type BsmNewHireStage = 'phase1' | 'phase2' | 'ended' | 'none';

export interface IBsmNewHireInfo {
  /** 参考日所处阶段 */
  stage: BsmNewHireStage;
  hireDate: string;
  /** 一期截止日（入职 + 一期天数 - 1） */
  phase1End: string;
  /** 二期起算日（入职 + 一期天数） */
  phase2Start: string;
  /** 二期结束日 = 转正日（空 = 未转正，二期持续） */
  phase2End: string;
  /** 二期结束日来源：manual=人员信息转正日 / auto=政策设置自动计算 / none=未设置（持续） */
  phase2EndSource: 'manual' | 'auto' | 'none';
  /** 是否处于新人政策期内（一期 或 二期；含手动修正） */
  inPolicy: boolean;
  /** 入职天数（含入职当天；参考日早于入职日为 0） */
  daysSinceHire: number;
  /** 政策剩余天数（二期无结束日时 undefined） */
  remainDays?: number;
  /** 最终转正状态（含手动修正） */
  regularized: boolean;
  /** 转正状态修正：'auto' = 未修正 */
  regularizedOverride: 'auto' | 'yes' | 'no';
  /** 政策内状态修正：'auto' = 未修正 */
  inPolicyOverride: 'auto' | 'yes' | 'no';
}

/** 两个 'YYYY-MM-DD' 之间的天数差（to - from） */
function diffDays(from: string, to: string): number {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(from);
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(to);
  if (!a || !b) return 0;
  const da = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const db = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((db - da) / 86400000);
}

function clampInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export interface IBsmNewHireResolveOpts {
  /** 政策设置（一期/二期天数；缺省 = Excel 口径 30 天 + 二期至转正） */
  settings?: Pick<IBsmNewHirePolicySettings, 'phase1Days' | 'phase2Days'>;
  /** 按人手动修正（转正状态 / 政策内状态） */
  override?: IBsmNewHireOverride;
}

/**
 * 解析某人在参考日的「新人政策」状态。
 *
 * @param emp     至少含 hireDate / regularizationDate / isRegularEmployee
 * @param refDate 参考日 'YYYY-MM-DD'（每日采收传所选日期，其它页传今天）
 * @param opts    政策设置 + 按人修正（可选）
 */
export function resolveNewHireInfo(
  emp: Pick<IEmployee, 'hireDate' | 'regularizationDate' | 'isRegularEmployee'>,
  refDate: string,
  opts?: IBsmNewHireResolveOpts,
): IBsmNewHireInfo {
  const hireDate = toYmd(emp.hireDate);
  const ref = toYmd(refDate);
  const p1 = clampInt(opts?.settings?.phase1Days, 30, 1, 365);
  const p2 = clampInt(opts?.settings?.phase2Days, 0, 0, 3650);
  const { phase1End, phase2Start } = resolvePhaseBoundaries(hireDate, p1);

  const oReg = opts?.override?.regularized || 'auto';
  const oIn = opts?.override?.inPolicy || 'auto';

  // 转正日：按人手动修正 > 人员信息转正日 > 政策设置自动计算（二期起算日 + 二期天数）
  const regRaw = toYmd(emp.regularizationDate);
  const phase2EndManual = regRaw && hireDate && regRaw > hireDate ? regRaw : '';
  const phase2EndAuto = p2 > 0 && hireDate ? ymdAddDays(phase2Start, p2) : '';

  let phase2End = '';
  let phase2EndSource: 'manual' | 'auto' | 'none' = 'none';
  if (oReg === 'no') {
    phase2End = ''; // 手动「未转正」：忽略档案与自动计算，二期持续
    phase2EndSource = 'none';
  } else if (phase2EndManual) {
    phase2End = phase2EndManual;
    phase2EndSource = 'manual';
  } else if (phase2EndAuto) {
    phase2End = phase2EndAuto;
    phase2EndSource = 'auto';
  }

  const base: IBsmNewHireInfo = {
    stage: 'none',
    hireDate,
    phase1End,
    phase2Start,
    phase2End,
    phase2EndSource,
    inPolicy: false,
    daysSinceHire: 0,
    regularized: false,
    regularizedOverride: oReg,
    inPolicyOverride: oIn,
  };
  if (!hireDate || !ref) return base;

  // 参考日早于入职 → 还没入职，不算新人政策
  if (ref < hireDate) return base;

  const daysSinceHire = diffDays(hireDate, ref) + 1;
  const ended = oReg === 'yes' ? true : oReg === 'no' ? false : !!phase2End && ref >= phase2End;

  let stage: BsmNewHireStage;
  if (ended) stage = 'ended';
  else if (ref <= phase1End) stage = 'phase1';
  else stage = 'phase2';

  let inPolicy = stage === 'phase1' || stage === 'phase2';
  if (oIn === 'yes') inPolicy = true;
  else if (oIn === 'no') inPolicy = false;

  return {
    ...base,
    stage,
    inPolicy,
    daysSinceHire,
    remainDays: phase2End ? Math.max(0, diffDays(ref, phase2End)) : undefined,
    regularized: ended,
  };
}

/** 阶段文案（列表/徽标共用） */
export const BSM_NEW_HIRE_STAGE_LABEL: Record<BsmNewHireStage, string> = {
  phase1: '一期',
  phase2: '二期',
  ended: '已转正',
  none: '—',
};

/** 二期结束（转正）列展示：手动修正 > 档案转正日 > 自动计算 > 持续 */
export function formatPhase2End(info: IBsmNewHireInfo): string {
  if (info.regularizedOverride === 'yes') return info.phase2End ? `${info.phase2End}（手动转正）` : '已转正（手动）';
  if (info.regularizedOverride === 'no') return '未转正（手动）';
  if (!info.phase2End) return info.hireDate ? '未转正（持续）' : '—';
  if (info.phase2EndSource === 'auto') return `${info.phase2End}（自动）`;
  return info.phase2End;
}

/** 供列表排序/筛选：参考日往前推 n 天（导出给调用方复用） */
export function shiftYmd(ymd: string, days: number): string {
  return ymdAddDays(ymd, days);
}
