/**
 * 平均单产（每袋出菇重量）统计 —— 2026-12-12 新增
 *
 * 口径（用户明确）：
 *   平均单产(g) = 鲜菇采收重量(kg) ÷ 采收下架产量(袋) × 1000，保留两位小数。
 *
 * 分子 = 阶段计件-后段-鲜菇采收计件：各组「批次一 + 批次二」总产量之和（kg，
 *        与采收页「当日合计采菇」同口径；组级共享值按组取一条，绝不按人数翻倍）。
 * 分母 = 阶段计件-后段-「采收下架」即烘干包装计件中岗位为「下架机操作员」的
 *        每日合计产量（袋）：同日多人共享同一批产量时按日取最大值，框录入 × 12 折袋。
 *
 * 三个窗口：
 *   - 本日：今天（自然日）；
 *   - 本周：最近一个已结束的「周五 ~ 周四」窗口，每周五自动滚动刷新
 *           （例：2026-12-12 显示 12/4-12/10）；
 *   - 本月：今天所在自然月。
 *
 * 注意：这三张卡按**自然日历**取值，不随看板上方「月/日」选择器变化
 * （上方卡片是"选定区间"口径，两者语义不同，UI 上分开标注）。
 */

import {
  BAGS_PER_BASKET,
  type AnyStagePieceworkRecord,
  type IHarvestRecord,
  type StagePositionPrices,
} from '@/data/stagePiecework';
import { sumDryOutputInRange, sumDryGradesInRange, type DryOutputMap } from './dryOutput';
import type { IStagePieceworkSnapshot } from './monitorStats';

/** 单个窗口的统计结果 */
export interface IYieldWindowStat {
  /** 展示用日期节点（如 `12/4-12/10` / `2026-12` / `2026-12-12`） */
  label: string;
  /** 采收重量合计（kg） */
  harvestKg: number;
  /** 下架产量合计（袋） */
  downBags: number;
  /** 平均单产（g/袋）；分母为 0 时为 null（界面显示「—」） */
  gramPerBag: number | null;
}

export interface IAverageYieldResult {
  /** 今天（自然日） */
  day: IYieldWindowStat;
  /** 本周（最近一个已结束的周五~周四） */
  week: IYieldWindowStat;
  /** 本月（今天所在自然月） */
  month: IYieldWindowStat;
}

/** 日期键：`Y-M-D`（不补零，内部用） */
function dateKey(y: number, m: number, d: number): string {
  return `${y}-${m}-${d}`;
}

/** 展示用「月/日」：不补零，与用户口径 `12/4-12/10` 一致 */
function slashLabel(m: number, d: number): string {
  return `${m}/${d}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * 是否「采收下架」岗位
 *
 * 与 monitorStats.collectDryingOutboundDailyBags 同一判定（岗位名含「下架」，
 * 兼容「下架机操作员 / 下架工 / 下架机操作工」等写法）。
 */
function isDownPosition(name: string | undefined): boolean {
  return typeof name === 'string' && name.replace(/\s+/g, '').includes('下架');
}

interface IDailyMaps {
  /** `Y-M-D` → 采收重量 kg */
  harvestKg: Map<string, number>;
  /** `Y-M-D` → 下架产量 袋 */
  downBags: Map<string, number>;
}

/**
 * 一次遍历把「每日采收重量」与「每日下架产量」抽出来
 *
 * 采收：按「组 + 日」去重（组内每人行冗余同一份组级共享值），批一 + 批二。
 * 下架：同一天多行（多人共享）取最大值；框 → 袋 × BAGS_PER_BASKET；调休行跳过。
 */
function buildDailyMaps(
  records: AnyStagePieceworkRecord[],
  positionPrices: StagePositionPrices | undefined,
): IDailyMaps {
  const harvestKg = new Map<string, number>();
  const downBags = new Map<string, number>();

  const dryingPositions = (positionPrices?.drying || []).filter(
    (p): p is NonNullable<typeof p> => !!p && typeof p.name === 'string',
  );
  const hasDownPosition = dryingPositions.some((p) => isDownPosition(p.name));
  const unitByName = new Map<string, string>();
  for (const p of dryingPositions) unitByName.set(p.name.trim(), p.unit || '');

  const seenHarvestGroups = new Set<string>();

  for (const r of records || []) {
    if (!r || typeof r.year !== 'number' || typeof r.month !== 'number' || typeof r.day !== 'number') continue;
    const key = dateKey(r.year, r.month, r.day);

    if (r.stageKey === 'harvest') {
      const h = r as unknown as IHarvestRecord;
      const gk = `${h.groupId}|${key}`;
      if (seenHarvestGroups.has(gk)) continue;
      seenHarvestGroups.add(gk);
      const qty = Math.max(0, Number(h.batchPrimaryTotalYield) || 0)
        + Math.max(0, Number(h.batchSecondaryTotalYield) || 0);
      if (qty <= 0) continue;
      harvestKg.set(key, (harvestKg.get(key) || 0) + qty);
      continue;
    }

    if (r.stageKey !== 'drying') continue;
    if (r.isOnLeave === true) continue;
    const rec = r as unknown as { quantity?: number; unit?: string; position?: string };
    const posName = (rec.position || '').trim();
    // 岗位名含「下架」优先命中（现行口径）；
    // 岗位配置里没有这类岗位时，按「框」计价的老口径兜底，避免历史快照取不到数。
    const matched = isDownPosition(posName)
      || (!hasDownPosition && (unitByName.get(posName) === '框' || rec.unit === '框'));
    if (!matched) continue;
    const qty = Number(rec.quantity) || 0;
    if (qty <= 0) continue;
    const bags = rec.unit === '框' ? qty * BAGS_PER_BASKET : rec.unit === '袋' ? qty : 0;
    if (bags <= 0) continue;
    // 共享计件：同日多人各持同一份日总量 → 取最大值，绝不累加
    downBags.set(key, Math.max(downBags.get(key) || 0, bags));
  }

  return { harvestKg, downBags };
}

/** 汇总一个日期区间（含首尾） */
function sumRange(
  maps: IDailyMaps,
  from: { year: number; month: number; day: number },
  to: { year: number; month: number; day: number },
  label: string,
): IYieldWindowStat {
  let harvestKg = 0;
  let downBags = 0;
  // 用 Date 迭代，跨月/跨年天然安全
  const cursor = new Date(from.year, from.month - 1, from.day);
  const end = new Date(to.year, to.month - 1, to.day);
  while (cursor.getTime() <= end.getTime()) {
    const k = dateKey(cursor.getFullYear(), cursor.getMonth() + 1, cursor.getDate());
    harvestKg += maps.harvestKg.get(k) || 0;
    downBags += maps.downBags.get(k) || 0;
    cursor.setDate(cursor.getDate() + 1);
  }
  return {
    label,
    harvestKg: round2(harvestKg),
    downBags: round2(downBags),
    gramPerBag: downBags > 0 ? round2((harvestKg / downBags) * 1000) : null,
  };
}

/**
 * 最近一个已结束的「周五 ~ 周四」窗口
 *
 * 规则：取**今天之前最近的一个周四**作为窗口结束日，往前推 6 天为开始日（周五）。
 * 因此：
 *   - 周五当天 → 显示刚结束的那一周（每周五刷新）；
 *   - 周六 ~ 下周四 → 仍是同一窗口（周五前不滚动）。
 */
export function resolveWeekWindow(today: Date): {
  from: { year: number; month: number; day: number };
  to: { year: number; month: number; day: number };
  label: string;
} {
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const dow = base.getDay(); // 0=周日 … 4=周四, 5=周五, 6=周六
  // 距「最近一个周四」的天数；周四当天要往前推到上周（窗口当天刚结束，需等下周五刷新）
  let offset = ((dow - 4) + 7) % 7;
  if (offset === 0) offset = 7;
  const to = new Date(base);
  to.setDate(base.getDate() - offset);
  const from = new Date(to);
  from.setDate(to.getDate() - 6);
  return {
    from: { year: from.getFullYear(), month: from.getMonth() + 1, day: from.getDate() },
    to: { year: to.getFullYear(), month: to.getMonth() + 1, day: to.getDate() },
    label: `${slashLabel(from.getMonth() + 1, from.getDate())}-${slashLabel(to.getMonth() + 1, to.getDate())}`,
  };
}

/** 本月区间（今天所在自然月，按实际天数） */
function resolveMonthWindow(today: Date): {
  from: { year: number; month: number; day: number };
  to: { year: number; month: number; day: number };
  label: string;
} {
  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  const last = new Date(y, m, 0).getDate();
  return {
    from: { year: y, month: m, day: 1 },
    to: { year: y, month: m, day: last },
    label: `${y}-${String(m).padStart(2, '0')}`,
  };
}

/**
 * 计算三张平均单产卡（本日 / 本周 / 本月）
 *
 * @param snapshot 阶段计件快照（本地打包 / ro_cache 同一形状）
 * @param today    基准日（默认今天；测试可注入固定日期）
 */
export function calcAverageYield(
  snapshot: IStagePieceworkSnapshot,
  today: Date = new Date(),
): IAverageYieldResult {
  const maps = buildDailyMaps(
    snapshot.stagePieceworkRecords || [],
    snapshot.positionPrices,
  );

  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  const d = today.getDate();

  const dayStat = sumRange(maps, { year: y, month: m, day: d }, { year: y, month: m, day: d }, `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  const weekWin = resolveWeekWindow(today);
  const weekStat = sumRange(maps, weekWin.from, weekWin.to, weekWin.label);
  const monthWin = resolveMonthWindow(today);
  const monthStat = sumRange(maps, monthWin.from, monthWin.to, monthWin.label);

  return { day: dayStat, week: weekStat, month: monthStat };
}

/**
 * 按任意日期区间计算平均单产（2026-12-13 新增）
 *
 * 供看板「平均单产」区块右侧的**年 / 月 / 日选择器**使用：
 *   - 选了具体某一天 → from = to = 该日；
 *   - 只选到月（不选日）→ from = 该月 1 号，to = 该月最后一天（整月汇总）。
 *
 * 口径与上面三张卡完全一致（采收重量 ÷ 采收下架产量 × 1000）。
 */
export function calcAverageYieldRange(
  snapshot: IStagePieceworkSnapshot,
  from: { year: number; month: number; day: number },
  to: { year: number; month: number; day: number },
  label: string,
): IYieldWindowStat {
  const maps = buildDailyMaps(snapshot.stagePieceworkRecords || [], snapshot.positionPrices);
  return sumRange(maps, from, to, label);
}

/** 格式化单产：`836.70` / `—` */
export function formatYieldGram(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ==================== 烘干率（2026-12-12 新增） ====================

/** 单个窗口的烘干率结果 */
export interface IDryingRateStat {
  /** 展示用日期节点（同单产：`2026-12-12` / `12/4-12/10` / `2026-12`） */
  label: string;
  /** 干菇总重量（kg，来自手工录入的六类干菇合计） */
  dryKg: number;
  /** 鲜菇采收重量（kg，阶段计件-后段-鲜菇采收） */
  harvestKg: number;
  /** 烘干率（%）；采收为 0 时为 null（界面显示「—」） */
  rate: number | null;
}

export interface IDryingRateResult {
  day: IDryingRateStat;
  week: IDryingRateStat;
  month: IDryingRateStat;
}

/** 日期对象 → `YYYY-MM-DD` */
function isoDate(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 格式化烘干率：`10.69` / `—`（不含 % 符号，单位由卡片渲染） */
export function formatRate(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/**
 * 计算三张烘干率卡（本日 / 本周 / 本月）
 *
 * 口径：烘干率(%) = 干菇总重量(kg) ÷ 鲜菇采收重量(kg) × 100，保留两位小数。
 * 干菇总重取「干菇每日烘干产量」手工录入的六类合计（暂无系统数据源）；
 * 采收重量与平均单产卡同源（组级共享值按组取一条）。
 * 窗口定义与平均单产完全一致（本日 / 上周五~本周四 / 本月）。
 */
export function calcDryingRate(
  snapshot: IStagePieceworkSnapshot,
  dryOutputs: DryOutputMap,
  today: Date = new Date(),
): IDryingRateResult {
  const maps = buildDailyMaps(snapshot.stagePieceworkRecords || [], snapshot.positionPrices);

  const y = today.getFullYear();
  const m = today.getMonth() + 1;
  const d = today.getDate();

  const make = (
    from: { year: number; month: number; day: number },
    to: { year: number; month: number; day: number },
    label: string,
  ): IDryingRateStat => {
    const harvestKg = sumRange(maps, from, to, label).harvestKg;
    const dryKg = sumDryOutputInRange(dryOutputs, isoDate(from.year, from.month, from.day), isoDate(to.year, to.month, to.day));
    return {
      label,
      dryKg,
      harvestKg,
      // 干菇未录入（0）时不给 0%，一律显示「—」——0% 会被误读成"烘干率为零"
      rate: harvestKg > 0 && dryKg > 0 ? round2((dryKg / harvestKg) * 100) : null,
    };
  };

  const weekWin = resolveWeekWindow(today);
  const monthWin = resolveMonthWindow(today);

  return {
    day: make({ year: y, month: m, day: d }, { year: y, month: m, day: d }, isoDate(y, m, d)),
    week: make(weekWin.from, weekWin.to, weekWin.label),
    month: make(monthWin.from, monthWin.to, monthWin.label),
  };
}

/**
 * 按任意日期区间计算烘干率（2026-12-15 需求 1）
 *
 * 供看板「烘干率」区块跟随右上角**年 / 月 / 日选择器**使用：
 *   - 选了具体某一天 → from = to = 该日；
 *   - 只选到月（不选日）→ from = 该月 1 号，to = 该月最后一天（整月汇总）。
 *
 * 口径与上面三张卡完全一致：干菇总重 ÷ 鲜菇采收重量 × 100，两位小数。
 */
export function calcDryingRateRange(
  snapshot: IStagePieceworkSnapshot,
  dryOutputs: DryOutputMap,
  from: { year: number; month: number; day: number },
  to: { year: number; month: number; day: number },
  label: string,
): IDryingRateStat {
  const maps = buildDailyMaps(snapshot.stagePieceworkRecords || [], snapshot.positionPrices);
  const harvestKg = sumRange(maps, from, to, label).harvestKg;
  const dryKg = sumDryOutputInRange(dryOutputs, isoDate(from.year, from.month, from.day), isoDate(to.year, to.month, to.day));
  return {
    label,
    dryKg,
    harvestKg,
    // 干菇未录入（0）时不给 0%，一律显示「—」——0% 会被误读成"烘干率为零"
    rate: harvestKg > 0 && dryKg > 0 ? round2((dryKg / harvestKg) * 100) : null,
  };
}

// ==================== A 级率（2026-12-15 需求 1） ====================

/** 单个窗口的 A 级率结果 */
export interface IAGradeRateStat {
  /** 展示用日期节点（如 `12/4-12/10`） */
  label: string;
  /** A 级合计（kg）= A级干菇 + A级小菇（用户口径：含 A级小菇） */
  aKg: number;
  /** 六类干菇总重（kg） */
  totalKg: number;
  /** A 级率（%）= A 级 ÷ 总干菇 × 100，两位小数；总重为 0 时为 null（界面显示「—」） */
  rate: number | null;
}

/**
 * 计算「A 级率」（2026-12-15 需求 1）
 *
 * 口径：A 级率(%) = A 级干菇(A级干菇 + A级小菇) ÷ 六类干菇总重 × 100，保留两位小数。
 * 数据源：手工录入的「干菇每日烘干产量」分级表。
 */
export function calcAGradeRate(
  dryOutputs: DryOutputMap,
  from: { year: number; month: number; day: number },
  to: { year: number; month: number; day: number },
  label: string,
): IAGradeRateStat {
  const sums = sumDryGradesInRange(
    dryOutputs,
    isoDate(from.year, from.month, from.day),
    isoDate(to.year, to.month, to.day),
  );
  return {
    label,
    aKg: sums.aTotal,
    totalKg: sums.total,
    rate: sums.total > 0 ? round2((sums.aTotal / sums.total) * 100) : null,
  };
}
