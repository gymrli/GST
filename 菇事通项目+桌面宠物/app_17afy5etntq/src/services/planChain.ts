/**
 * 工艺链推算核心服务（2026-09-20 迭代，R2.2 / R4 / R5 / R6 唯一实现点）
 *
 * 工艺链路（Q2 决策：间隔自然日连续累加，不做"含头含尾"调整）：
 *   接种日    = 装袋日 + 1 天（装袋次日接种）
 *   后培入库日 = 接种日 + 23 天（前培观察 23 天）
 *   出库搔菌日 = 后培入库日 + 50 天（后培入库观察 50 天）
 *   ⟹ 搔菌日  = 装袋日 + 74 天
 *   采收日    = 搔菌日（=搔菌入库日）+ 28 天（生育养护，与 roomCards.INCUBATION_DAYS 同口径）
 *   ⟹ 采收日  = 装袋日 + 102 天（复用 stagePiecework.DAYS_BAGGING_TO_FRUIT）
 *
 * 天数常量唯一化声明于本文件（架构 §7 共享知识 3），禁止 74/28/102 字面量散落。
 * DefaultQuantityMap 为全量 map（key 含全日期），推算按日期 key 直接取数，
 * 天然支持装袋日在上月/更早的跨月取数（无需回溯窗口）。
 */

import {
  addDays,
  makeDefaultQuantityKey,
  KG_PER_BAG_EXPECTED,
  DAYS_BAGGING_TO_FRUIT,
  type AnyStagePieceworkRecord,
  type DefaultQuantityMap,
  type IHarvestRecord,
  type StageKey,
} from '@/data/stagePiecework';
import { INCUBATION_DAYS } from './roomCards';
import { getMonthWeeks } from './harvestPlan';
import { resolveStageDayQty } from './stageQtySource';
import type { IStagePieceworkSnapshot } from './monitorStats';

// ==================== 天数常量（唯一声明点） ====================

/** 装袋→接种 = 1 天（装袋次日接种） */
export const INOCULATION_AFTER_BAGGING_DAYS = 1;
/** 前培观察天数（接种→后培入库） */
export const FRONT_CULTURE_DAYS = 23;
/** 后培入库观察天数（后培入库→出库搔菌） */
export const BACK_CULTURE_DAYS = 50;
/** 装袋→搔菌 = 1(接种) + 23(前培) + 50(后培入库) = 74 天 */
export const SOJUN_OFFSET_DAYS = INOCULATION_AFTER_BAGGING_DAYS + FRONT_CULTURE_DAYS + BACK_CULTURE_DAYS;
/** 接种→搔菌 = 73 天（搔菌日 = 接种日 + 73 = 装袋日 + 74） */
export const SOJUN_OFFSET_FROM_INOCULATION_DAYS = SOJUN_OFFSET_DAYS - INOCULATION_AFTER_BAGGING_DAYS;
/** 搔菌入库→采收（生育养护）= 28 天；与 roomCards.INCUBATION_DAYS 同口径（导入复用，不重复定义） */
export const HARVEST_AFTER_SOJUN_DAYS = INCUBATION_DAYS;
/** 装袋→采收 = 102 天（复用 stagePiecework.DAYS_BAGGING_TO_FRUIT 唯一实现点） */
export const DAYS_BAGGING_TO_HARVEST = DAYS_BAGGING_TO_FRUIT;

// ==================== 看板时间选择与期间档位 ====================

/** 看板时间选择状态（R1，ProductionMonitorPage 持有） */
export interface SelectedPeriod {
  /** 粒度：month=选 YYYY-MM（现状）；day=日历选 YYYY-MM-DD */
  granularity: 'month' | 'day';
  /** 'YYYY-MM'，两种粒度共用（日粒度下 = 所选日所在月） */
  month: string;
  /** 'YYYY-MM-DD'，仅 granularity==='day' 时非空 */
  day: string | null;
}

/** 计划推算期间档位 */
export type PlanGranularity = 'annual' | 'quarter' | 'month' | 'week' | 'day';

/** 期间区间（含端点，'YYYY-MM-DD' 补零，可字符串比较） */
export interface IPeriodRange { start: string; end: string; }

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 生成补零日期 key 'YYYY-MM-DD' */
export function toDateKey(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** 解析补零日期 key（非法返回 null） */
export function parseDateKey(key: string): { year: number; month: number; day: number } | null {
  const m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

/**
 * 期间档位 → 日期区间（伪代码 E 的 P 参数；纯函数）
 * @param period 档位
 * @param year 所选年
 * @param month 所选月 1..12（week 档沿用所选月的周段语义，不做年的 52 周切分）
 * @param weekIndex 周段序号 1..n（复用 harvestPlan.getMonthWeeks）
 * @param selectedDay 日粒度所选日 'YYYY-MM-DD'（可空）
 */
export function resolvePeriodRange(
  period: PlanGranularity,
  year: number,
  month: number,
  weekIndex: number,
  selectedDay?: string | null,
): IPeriodRange {
  const daysInMonth = new Date(year, month, 0).getDate();
  switch (period) {
    case 'annual':
      return { start: `${year}-01-01`, end: `${year}-12-31` };
    case 'quarter': {
      const q = Math.floor((month - 1) / 3); // 0..3
      const startMonth = q * 3 + 1;
      const endMonth = q * 3 + 3;
      const endDays = new Date(year, endMonth, 0).getDate();
      return { start: `${year}-${pad2(startMonth)}-01`, end: toDateKey(year, endMonth, endDays) };
    }
    case 'month':
      return { start: `${year}-${pad2(month)}-01`, end: toDateKey(year, month, daysInMonth) };
    case 'week': {
      const weeks = getMonthWeeks(year, month);
      const idx = Math.min(Math.max(weekIndex, 1), Math.max(weeks.length, 1)) - 1;
      const seg = weeks[idx];
      return seg ? { start: seg.start, end: seg.end } : { start: toDateKey(year, month, 1), end: toDateKey(year, month, daysInMonth) };
    }
    case 'day':
      if (selectedDay && parseDateKey(selectedDay)) {
        return { start: selectedDay, end: selectedDay };
      }
      // 兜底：日档缺所选日时退化为整月区间
      return { start: toDateKey(year, month, 1), end: toDateKey(year, month, daysInMonth) };
  }
}

// ==================== 每日取值函数构建器（双数据源同口径） ====================

/**
 * 构建"每日默认产量"取值函数（袋口径唯一来源：DefaultQuantityMap）。
 * 入参为补零日期 key 'YYYY-MM-DD'；无数据返回 0。
 */
export function buildStageDailyValue(
  qtyMap: DefaultQuantityMap,
  stage: StageKey,
): (dateKey: string) => number {
  return (dateKey: string) => {
    const p = parseDateKey(dateKey);
    if (!p) return 0;
    return qtyMap[makeDefaultQuantityKey(stage, p.year, p.month, p.day)] || 0;
  };
}

/**
 * 构建鲜菇采收每日 kg 序列取值函数。
 * 口径与 monitorStats.dailyHarvestQty 同源：stageKey='harvest' 的组批次记录，
 * 当日各组（组内共享，按 groupId|年-月-日 去重取一条）批次一 + 批次二产量之和。
 */
export function buildHarvestDailyValue(
  records: AnyStagePieceworkRecord[],
): (dateKey: string) => number {
  const daily = new Map<string, number>();
  const seenGroups = new Set<string>();
  for (const r of records) {
    if (r.stageKey !== 'harvest') continue;
    const h = r as IHarvestRecord;
    const key = toDateKey(h.year, h.month, h.day);
    const gk = `${h.groupId}|${key}`;
    if (seenGroups.has(gk)) continue;
    seenGroups.add(gk);
    daily.set(key, (daily.get(key) || 0) + (h.batchPrimaryTotalYield || 0) + (h.batchSecondaryTotalYield || 0));
  }
  return (dateKey: string) => daily.get(dateKey) || 0;
}

// ==================== R2.2 每日生产行（接种数量取自第二阶段计件，该日默认产量优先、否则该日记录日总量兜底） ====================

/** R2.2 每日生产行（只读明细） */
export interface IDailyProductionRow {
  /** 按接种日期升序 1..n */
  seq: number;
  /** 装袋日 'YYYY-MM-DD'（=接种日-1，仅作展示列） */
  bagDate: string;
  /** 接种日 'YYYY-MM-DD'（第二阶段计件录入日，作为行锚点） */
  inoculationDate: string;
  /** 接种数量（袋）= 该接种日 phase2 计件产量（该日默认产量优先，否则该日记录日总量；仅袋口径，架/箱不混入） */
  qtyBags: number;
  /**
   * 搔菌日（实际搔菌日）：自接种日 + 73 的机械起点向后顺延，取第一个「该日 phase3
   * 产量 > 0 且未被本批次列表中更早接种行占用」的日子（顺延且不重复占用，
   * 按接种日升序先到先得）；候选日耗尽则回退为接种日 + 73（此时搔菌数量 = 0）。
   */
  scratchDate: string;
  /** 采菇日（预计采菇日期）= 实际搔菌日 + 28（跟随顺延后的搔菌日，不再锚定机械 +73；回退行 = 接种日 + 73 + 28） */
  harvestDate: string;
  /** qtyBags × KG_PER_BAG_EXPECTED，2 位小数 */
  expectedKg: number;
  /** 搔菌数量（袋）= 实际搔菌日当日 phase3 计件产量（该日默认产量优先，否则该日记录日总量；仅袋口径，架/箱不混入；回退行为 0） */
  scratchQty: number;
  /** 实际采收（kg）= 预计采菇日当日鲜菇采收记录合计（stageKey='harvest'，按 groupId|日期 去重取一条） */
  actualHarvestKg: number;
}

export interface IDailyProductionResult {
  rows: IDailyProductionRow[];
  totalBags: number;
  totalExpectedKg: number;
  /** 搔菌数量合计（袋） */
  totalScratchQty: number;
  /** 实际采收合计（kg） */
  totalActualHarvestKg: number;
}

/**
 * 每日生产行推算（伪代码 A）：
 * 行 = 接种日落在所选月份的批次；接种数量 = 该接种日 phase2 计件产量（第二阶段计件录入，
 * 该日默认产量优先，否则回退该日计件记录日总量）；
 * 搔菌日期（顺延且不重复占用，2026-09-20 口径）：每行候选起点 = 接种日 + 73（不变），
 * 从起点向后逐日找第一个「该日 phase3 产量 > 0 且未被更早接种行占用」的日子作为实际搔菌日；
 * 每条 phase3 记录日至多分配给一个接种行（接种行按接种日升序排队、先到先得，双指针单次遍历）；
 * 若向后找不到（候选日耗尽）则回退：搔菌日期 = 接种日 + 73、搔菌数量 = 0；
 * 采菇（预计采菇）日期 = 实际搔菌日 + 28（跟随顺延后的搔菌日，回退行 = 接种日 + 73 + 28）；
 * 预计采收 kg = 接种数量 × 0.793（KG_PER_BAG_EXPECTED）；
 * 实际采收 kg = 预计采菇日当日鲜菇采收记录合计（按组去重口径，buildHarvestDailyValue 产物）。
 * 装袋日（=接种日−1）仅作展示列，不参与数量取数。
 * 已知限制：单月调用时顺延分配状态仅本次调用内有效（月内批次排队，不回溯分配）；
 * 若某行候选起点之前还有未被本视图消费的更早记录日，不回溯分配（只向后顺延）。
 * 多月份导出（buildDailyProductionExport）通过 calcDailyProductionRowsCore 共享同一
 * 顺延分配状态跨月全局一次分配，修复此前逐月独立调用导致的重复占用/重复行问题。
 * 口径自检（AC-2-4）：接种日 5/11 phase2=1000 → 搔菌起点 7/23（顺延匹配或回退）、
 * 采菇 = 实际搔菌日 + 28、预计采收 793.00 kg（预计采收不受顺延影响）。
 */
export function calcDailyProductionRows(
  snapshot: IStagePieceworkSnapshot,
  year: number,
  month: number,
): IDailyProductionResult {
  const daysInMonth = new Date(year, month, 0).getDate();
  // 单月视图：候选接种日 = 该月 1..daysInMonth（接种数量 <= 0 的日子在核心内被跳过），
  // 批次按接种日升序生成，与原逐日遍历完全等价（单月对外行为不变）。
  const batches: IInoculationBatch[] = [];
  for (let d = 1; d <= daysInMonth; d++) batches.push({ year, month, day: d });
  const rows = calcDailyProductionRowsCore(snapshot, batches, { candidateIdx: 0 });
  rows.sort((a, b) => a.inoculationDate.localeCompare(b.inoculationDate));
  const withSeq: IDailyProductionRow[] = rows.map((r, i) => ({ ...r, seq: i + 1 }));
  const totalBags = withSeq.reduce((s, r) => s + r.qtyBags, 0);
  const totalExpectedKg = Number(withSeq.reduce((s, r) => s + r.expectedKg, 0).toFixed(2));
  const totalScratchQty = withSeq.reduce((s, r) => s + r.scratchQty, 0);
  const totalActualHarvestKg = Number(withSeq.reduce((s, r) => s + r.actualHarvestKg, 0).toFixed(2));
  return { rows: withSeq, totalBags, totalExpectedKg, totalScratchQty, totalActualHarvestKg };
}

/** 接种批次输入（calcDailyProductionRowsCore 用；调用方保证按接种日期升序传入） */
interface IInoculationBatch {
  year: number;
  month: number;
  day: number;
}

/**
 * 搔菌顺延分配共享状态：candidateIdx 指向 scratchCandidates 中下一个待判定候选日。
 * 单月调用时状态仅本次遍历内有效；多月份导出时跨月共享同一状态，
 * 保证「每条 phase3 记录日至多归一行」在跨月维度同样成立。
 */
interface IScratchAllocState {
  candidateIdx: number;
}

/**
 * 每日生产行核心推算（内部函数，单月/多月份共用）：
 * 与原 calcDailyProductionRows 逐日遍历逻辑完全一致，仅把「逐月逐日」抽象为
 * 「传入的接种批次序列」（需按接种日期全局升序），并将顺延分配指针外置为
 * allocState（多月份导出时跨批次/跨月持续推进，单月调用传全新状态即等价原行为）。
 * 性能：候选日有序表与采收每日 Map 各只构建一次，单次遍历完成分配，无 O(N×D) 重扫。
 */
function calcDailyProductionRowsCore(
  snapshot: IStagePieceworkSnapshot,
  batches: IInoculationBatch[],
  allocState: IScratchAllocState,
): Omit<IDailyProductionRow, 'seq'>[] {
  const qtyMap = snapshot.defaultQuantities || {};
  const records = snapshot.stagePieceworkRecords || [];
  const rows: Omit<IDailyProductionRow, 'seq'>[] = [];

  // 鲜菇采收每日 kg 取值函数：循环外仅构建一次（内部一次性遍历 records 建 Map），
  // 循环内按日期 key 单点查询，避免逐行全量 filter（性能）。
  const harvestDailyValue = buildHarvestDailyValue(records);

  // ---- phase3 搔菌候选日有序表（单次遍历构建，勿逐行全量扫描） ----
  // 候选日 = phase3 默认产量>0 的日子 ∪ phase3 计件记录日；该日报产量 = resolveStageDayQty
  //（该日默认产量优先，否则该日记录日总量同日多行取一条，按日兜底语义与接种数量列同构），
  // 产量 <= 0 的日子不是候选。
  const phase3DaySet = new Set<string>();
  for (const r of records) {
    if (r.stageKey !== 'phase3' || r.isOnLeave === true) continue;
    phase3DaySet.add(toDateKey(r.year, r.month, r.day));
  }
  for (const key of Object.keys(qtyMap)) {
    const def = qtyMap[key];
    if (typeof def !== 'number' || def <= 0) continue;
    const parsed = parseDefaultKey(key);
    if (parsed && parsed.stageKey === 'phase3') {
      phase3DaySet.add(toDateKey(parsed.year, parsed.month, parsed.day));
    }
  }
  // 候选日按日期升序排列（补零 key 可直接字符串比较），逐候选日解析报产量
  const scratchCandidates: { key: string; year: number; month: number; day: number; qty: number }[] = [];
  for (const key of phase3DaySet) {
    const p = parseDateKey(key);
    if (!p) continue;
    const dayQty = resolveStageDayQty({
      qtyMap, records, stage: 'phase3', year: p.year, month: p.month, day: p.day,
    });
    if (dayQty > 0) scratchCandidates.push({ key, year: p.year, month: p.month, day: p.day, qty: dayQty });
  }
  scratchCandidates.sort((a, b) => a.key.localeCompare(b.key));

  // ---- 顺延且不重复占用（双指针）：批次按接种日全局升序、候选日按日期升序，行起点单调不减 ----
  // 每行从「接种日 + 73」起点向后取第一个未被占用的候选日；命中即消费（指针前进，后续行不得重复占用，
  // candidateIdx 持续于 allocState 中，多月份导出跨月共享）；候选日耗尽则回退：
  // 搔菌日期 = 接种日 + 73、搔菌数量 = 0（与回退口径一致）。
  let candidateIdx = allocState.candidateIdx;

  for (const b of batches) {
    // 接种数量 = 该接种日 phase2 计件产量（第二阶段计件录入）
    // 取数兜底（按日判定）：该日默认产量 > 0 读默认产量；否则回退该日计件记录日总量（同日多行取一条）
    const qty = resolveStageDayQty({ qtyMap, records, stage: 'phase2', year: b.year, month: b.month, day: b.day });
    if (qty <= 0) continue;
    // 装袋日 = 接种日前一日（addDays(-1) 跨月自动处理；仅作展示列，不参与取数）
    const prev = addDays(b.year, b.month, b.day, -1);
    // 搔菌候选机械起点 = 接种日 + 73（= 装袋日 + 74，常量本身不变）
    const earliest = addDays(b.year, b.month, b.day, SOJUN_OFFSET_FROM_INOCULATION_DAYS);
    const earliestKey = toDateKey(earliest.year, earliest.month, earliest.day);

    // 双指针顺延：跳过早于本行起点、或已被更早接种行占用的候选日
    while (candidateIdx < scratchCandidates.length && scratchCandidates[candidateIdx].key < earliestKey) {
      candidateIdx++;
    }
    let scratchDateKey: string;
    let scratchQty: number;
    let scratchDay: { year: number; month: number; day: number };
    if (candidateIdx < scratchCandidates.length) {
      // 命中：消费该候选日（至多分配给一个接种行，先到先得）
      const c = scratchCandidates[candidateIdx];
      candidateIdx++;
      scratchDateKey = c.key;
      scratchQty = c.qty;
      scratchDay = { year: c.year, month: c.month, day: c.day };
    } else {
      // 回退：候选日耗尽，维持机械推算口径（搔菌日期 = 接种日 + 73、数量 0）
      scratchDateKey = earliestKey;
      scratchQty = 0;
      scratchDay = earliest;
    }
    // 预计采菇日期 = 实际搔菌日 + 28（跟随顺延后的搔菌日，不再锚定机械 +73）
    const harvest = addDays(scratchDay.year, scratchDay.month, scratchDay.day, HARVEST_AFTER_SOJUN_DAYS);
    const harvestDateKey = toDateKey(harvest.year, harvest.month, harvest.day);
    // 实际采收（kg）= 预计采菇日当日鲜菇采收记录合计（按组去重口径，复用 harvestDailyValue）
    const actualHarvestKg = Number(harvestDailyValue(harvestDateKey).toFixed(2));
    rows.push({
      bagDate: toDateKey(prev.year, prev.month, prev.day),
      inoculationDate: toDateKey(b.year, b.month, b.day),
      qtyBags: qty,
      scratchDate: scratchDateKey,
      harvestDate: harvestDateKey,
      // 预计采收 = 实际搔菌数量 × 0.793（v0.3.4 反馈改版：基数由接种数量改为实际搔菌数量）
      expectedKg: Number((scratchQty * KG_PER_BAG_EXPECTED).toFixed(2)),
      scratchQty,
      actualHarvestKg,
    });
  }

  // 回写共享状态（多批次调用时保留推进位置；单月调用状态随用随弃）
  allocState.candidateIdx = candidateIdx;
  return rows;
}

// ==================== 每日生产导出（v0.3.4 反馈：多月份一次性导出 Excel） ====================

/**
 * 每日生产导出行（xlsx 表格列；数值列为数字类型单元格，非字符串）。
 * 列口径与 DailyProductionSection 五列表格一致（不含序号/接种列）。
 */
export interface IDailyProductionExportRow {
  /** 数据月份 'YYYY-MM' */
  月份: string;
  搔菌日期: string;
  '搔菌数量（袋）': number;
  预计采菇日期: string;
  '预计采收（kg）': number;
  '实际采收（kg）': number;
}

/**
 * 从快照中提取「有接种数据」的月份集合（'YYYY-MM' 升序、去重）。
 * 数据源 = phase2 默认产量 key（值 > 0）∪ phase2 计件记录日（非调休），
 * 供「下载数据」月份多选候选列表使用（纯函数，QA 可独立验证）。
 */
export function listInoculationMonths(snapshot: IStagePieceworkSnapshot): string[] {
  const qtyMap = snapshot.defaultQuantities || {};
  const records = snapshot.stagePieceworkRecords || [];
  const set = new Set<string>();
  for (const [key, qty] of Object.entries(qtyMap)) {
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const parsed = parseDefaultKey(key);
    if (parsed && parsed.stageKey === 'phase2') {
      set.add(`${parsed.year}-${pad2(parsed.month)}`);
    }
  }
  for (const r of records) {
    if (r.stageKey !== 'phase2' || r.isOnLeave === true) continue;
    set.add(`${r.year}-${pad2(r.month)}`);
  }
  return Array.from(set).sort();
}

/**
 * 构建每日生产多月份导出行（纯函数，便于 QA 独立验证）。
 * 入参 months = ['2026-06', '2026-09']；去重、过滤非法格式后，收集所有选中月份的
 * 接种批次并按接种日期**全局升序**排序，用**共享的搔菌顺延分配状态**一次性完成分配
 * （修复 v0.3.4 逐月独立调用时同一条 phase3 记录日被相邻两月批次重复占用的重复行 Bug）；
 * 每行「月份」= 该行接种批次所在月（行内保持接种日升序，与页面表格一致），
 * 输出列 = { 月份, 搔菌日期, 搔菌数量（袋）, 预计采菇日期, 预计采收（kg）, 实际采收（kg） }。
 * 顺延规则不变：起点=接种+73，向后顺延至首个未占用 phase3 记录日（跨月每条记录日仍至多归一行），
 * 耗尽回退 +73、数量 0；预计采收=搔菌数量×0.793；预计采菇日期=实际搔菌日期+28（回退行=接种+73+28）。
 */
export function buildDailyProductionExport(
  snapshot: IStagePieceworkSnapshot,
  months: string[],
): IDailyProductionExportRow[] {
  const validMonths = Array.from(new Set(months.filter((m) => /^\d{4}-\d{2}$/.test(m)))).sort();
  // 收集所有选中月份的接种批次（先按月、月内按日升序生成）
  const batches: IInoculationBatch[] = [];
  for (const m of validMonths) {
    const [y, mm] = m.split('-').map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(mm) || mm < 1 || mm > 12) continue;
    const daysInMonth = new Date(y, mm, 0).getDate();
    for (let d = 1; d <= daysInMonth; d++) batches.push({ year: y, month: mm, day: d });
  }
  // 全局按接种日期升序（补零 key 可直接字符串比较）
  batches.sort((a, b) =>
    toDateKey(a.year, a.month, a.day).localeCompare(toDateKey(b.year, b.month, b.day)),
  );
  // 共享分配状态：跨月全局一次分配（单次遍历，无 O(N×D) 全量重扫）
  const rows = calcDailyProductionRowsCore(snapshot, batches, { candidateIdx: 0 });
  rows.sort((a, b) => a.inoculationDate.localeCompare(b.inoculationDate));
  return rows.map((row) => ({
    // 月份 = 该行接种批次所在月（行锚点为接种日）
    月份: row.inoculationDate.slice(0, 7),
    搔菌日期: row.scratchDate,
    '搔菌数量（袋）': row.scratchQty,
    预计采菇日期: row.harvestDate,
    '预计采收（kg）': row.expectedKg,
    '实际采收（kg）': row.actualHarvestKg,
  }));
}

// ==================== 2026-09-27 迭代：每日生产按「搔菌日」逐日明细（选定月锚点） ====================

/** 每日生产·搔菌日明细行（2026-09-27 迭代：行 = 选定月份内有搔菌产量的日期） */
export interface IDailySojunRow {
  /** 序号 1..n（按日期升序） */
  seq: number;
  /** 搔菌日期 'YYYY-MM-DD'（行锚点 = 选定月份内的搔菌发生日） */
  sojunDate: string;
  /** 搔菌数量（袋）= 该日 phase3 产量（默认产量优先，否则该日记录日总量；仅袋口径） */
  sojunQty: number;
  /** 预计采菇日期 = 搔菌日期 + 28 天（INCUBATION_DAYS） */
  harvestDate: string;
  /** 预计采收（kg）= 搔菌数量 × KG_PER_BAG_EXPECTED */
  expectedKg: number;
  /** 实际采收（kg）= 预计采菇日当日鲜菇采收记录合计（按组去重，buildHarvestDailyValue） */
  actualHarvestKg: number;
}

export interface IDailySojunResult {
  rows: IDailySojunRow[];
  /** 搔菌数量合计（袋） */
  totalSojunQty: number;
  /** 预计采收合计（kg） */
  totalExpectedKg: number;
  /** 实际采收合计（kg） */
  totalActualHarvestKg: number;
}

/**
 * 每日生产·搔菌日逐日明细（2026-09-27 迭代，纯函数）：
 * 行 = 选定月份内「该日 phase3（搔菌）产量 > 0」的日期（该日默认产量优先、
 * 否则该日计件记录日总量兜底，与 sumStageQtyMonth/resolveStageDayQty 同口径），
 * 按日期升序。预计采菇日期 = 搔菌日 + 28；预计采收 kg = 搔菌数量 × 0.793；
 * 实际采收 kg = 预计采菇日当日鲜菇采收记录合计（按组去重口径，复用 buildHarvestDailyValue）。
 */
export function calcDailySojunRows(
  snapshot: IStagePieceworkSnapshot,
  year: number,
  month: number,
): IDailySojunResult {
  const qtyMap = snapshot.defaultQuantities || {};
  const records = snapshot.stagePieceworkRecords || [];
  const daysInMonth = new Date(year, month, 0).getDate();
  const harvestDailyValue = buildHarvestDailyValue(records);

  const rows: IDailySojunRow[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const qty = resolveStageDayQty({ qtyMap, records, stage: 'phase3', year, month, day: d });
    if (!(qty > 0)) continue;
    const h = addDays(year, month, d, HARVEST_AFTER_SOJUN_DAYS);
    const harvestDateKey = toDateKey(h.year, h.month, h.day);
    rows.push({
      seq: 0, // 占位，下方统一编号
      sojunDate: toDateKey(year, month, d),
      sojunQty: qty,
      harvestDate: harvestDateKey,
      expectedKg: Number((qty * KG_PER_BAG_EXPECTED).toFixed(2)),
      actualHarvestKg: Number(harvestDailyValue(harvestDateKey).toFixed(2)),
    });
  }
  const withSeq = rows.map((r, i) => ({ ...r, seq: i + 1 }));
  const totalSojunQty = withSeq.reduce((s, r) => s + r.sojunQty, 0);
  const totalExpectedKg = Number(withSeq.reduce((s, r) => s + r.expectedKg, 0).toFixed(2));
  const totalActualHarvestKg = Number(withSeq.reduce((s, r) => s + r.actualHarvestKg, 0).toFixed(2));
  return { rows: withSeq, totalSojunQty, totalExpectedKg, totalActualHarvestKg };
}

/**
 * 每日生产（搔菌日口径）多月份导出行（2026-09-27 迭代；列与页面表格一致）。
 */
export function buildDailySojunExport(
  snapshot: IStagePieceworkSnapshot,
  months: string[],
): { 月份: string; 搔菌日期: string; '搔菌数量（袋）': number; 预计采菇日期: string; '预计采收（kg）': number; '实际采收（kg）': number }[] {
  const validMonths = Array.from(new Set(months.filter((m) => /^\d{4}-\d{2}$/.test(m)))).sort();
  const out: { 月份: string; 搔菌日期: string; '搔菌数量（袋）': number; 预计采菇日期: string; '预计采收（kg）': number; '实际采收（kg）': number }[] = [];
  for (const m of validMonths) {
    const [y, mm] = m.split('-').map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(mm) || mm < 1 || mm > 12) continue;
    for (const r of calcDailySojunRows(snapshot, y, mm).rows) {
      out.push({
        月份: m,
        搔菌日期: r.sojunDate,
        '搔菌数量（袋）': r.sojunQty,
        预计采菇日期: r.harvestDate,
        '预计采收（kg）': r.expectedKg,
        '实际采收（kg）': r.actualHarvestKg,
      });
    }
  }
  return out;
}

// ==================== R5/R6 链路推算计划 ====================

/** R5/R6 链路推算计划 */
export interface IChainPlanResult {
  /** 期间内推算量（袋，未取整；完成率等用 raw 值） */
  value: number;
  /** 展示值（Math.round 取整） */
  display: number;
}

/** 解析默认产量 map 的 key（`${stageKey}|${y}-${m}-${d}`，数字不补零） */
function parseDefaultKey(key: string): { stageKey: string; year: number; month: number; day: number } | null {
  const idx = key.indexOf('|');
  if (idx <= 0) return null;
  const stageKey = key.slice(0, idx);
  const parts = key.slice(idx + 1).split('-');
  if (parts.length !== 3) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  return { stageKey, year, month, day };
}

/**
 * 搔菌计划（R5，伪代码 E）：Σ phase1 默认产量(d)，其中 addDays(d, 74) ∈ 区间 P。
 * 计划由实际装袋数据按 74 天工艺期滚动推得（不可自定义）。
 */
export function calcSojunPlanByChain(
  snapshot: IStagePieceworkSnapshot,
  range: IPeriodRange,
): IChainPlanResult {
  const qtyMap = snapshot.defaultQuantities || {};
  let value = 0;
  for (const [key, qty] of Object.entries(qtyMap)) {
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const parsed = parseDefaultKey(key);
    if (!parsed || parsed.stageKey !== 'phase1') continue;
    const t = addDays(parsed.year, parsed.month, parsed.day, SOJUN_OFFSET_DAYS);
    const target = toDateKey(t.year, t.month, t.day);
    if (target >= range.start && target <= range.end) value += qty;
  }
  return { value, display: Math.round(value) };
}

/**
 * 采收计划（R6，伪代码 E）：Σ phase3 默认产量(s)，其中 addDays(s, 28) ∈ 区间 P。
 * 预计鲜菇 kg = 袋数 × KG_PER_BAG_EXPECTED（0.793，Q6 沿用）。
 */
export function calcHarvestPlanByChain(
  snapshot: IStagePieceworkSnapshot,
  range: IPeriodRange,
): { expectedBags: number; expectedBagsDisplay: number; expectedKg: number } {
  const qtyMap = snapshot.defaultQuantities || {};
  let expectedBags = 0;
  for (const [key, qty] of Object.entries(qtyMap)) {
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const parsed = parseDefaultKey(key);
    if (!parsed || parsed.stageKey !== 'phase3') continue;
    const t = addDays(parsed.year, parsed.month, parsed.day, HARVEST_AFTER_SOJUN_DAYS);
    const target = toDateKey(t.year, t.month, t.day);
    if (target >= range.start && target <= range.end) expectedBags += qty;
  }
  return {
    expectedBags,
    expectedBagsDisplay: Math.round(expectedBags),
    expectedKg: Number((expectedBags * KG_PER_BAG_EXPECTED).toFixed(2)),
  };
}

/** calcHarvestPlanByChain 返回类型别名（对齐架构 IHarvestChainResult） */
export type IHarvestChainResult = ReturnType<typeof calcHarvestPlanByChain>;

// ==================== R4/R5/R6 五粒度实际值 ====================

/** R4/R5/R6 五粒度实际值 */
export interface IPlanActuals {
  annual: number;
  quarter: number;
  month: number;
  /** 周段内合计（周一起始跨月截断，复用 getMonthWeeks） */
  week: number;
  /** 周段序号（1..n） */
  weekIndex: number;
  /** 语义随粒度：日粒度=所选日；月粒度=当日实时（采收）/当月日均（装袋/搔菌） */
  day: number;
}

export interface IPlanActualsInput {
  /** 每日取值函数（'YYYY-MM-DD' → value；无数据返回 0） */
  dailyValue: (dateKey: string) => number;
  year: number;
  month: number;
  weekIndex: number;
  /** 看板粒度（month | day） */
  granularity: 'month' | 'day';
  /** 日粒度所选日（1..31）；月粒度忽略 */
  day: number;
  /**
   * 月粒度下 day 字段语义：
   *   'avg'   = 当月日均（装袋/搔菌，R4/R5）；
   *   'today' = 系统今天实时值，今天不在所选月 → 0（采收，Q5 决策）。
   */
  dayMode?: 'avg' | 'today';
}

/** 闭区间逐日累加（伪代码 D 的 sumRange） */
function sumRange(dailyValue: (dateKey: string) => number, range: IPeriodRange): number {
  const s = parseDateKey(range.start);
  const e = parseDateKey(range.end);
  if (!s || !e) return 0;
  const cur = new Date(s.year, s.month - 1, s.day);
  const end = new Date(e.year, e.month - 1, e.day);
  let sum = 0;
  while (cur <= end) {
    sum += dailyValue(toDateKey(cur.getFullYear(), cur.getMonth() + 1, cur.getDate()));
    cur.setDate(cur.getDate() + 1);
  }
  return sum;
}

/**
 * 五粒度实际值聚合（伪代码 D，R4/R5/R6 共用）：
 *   annual = 当年 01-01..12-31 逐日和；quarter = 所选季 3 个月区间和；
 *   month = 所选月和；week = 所选月第 n 周段和；
 *   day = 日粒度所选日值；月粒度按 dayMode（avg=当月日均 / today=今天实时，Q5）。
 */
export function calcPlanActuals(input: IPlanActualsInput): IPlanActuals {
  const { dailyValue, year, month, weekIndex, granularity, day, dayMode = 'avg' } = input;
  const daysInMonth = new Date(year, month, 0).getDate();

  const annual = sumRange(dailyValue, resolvePeriodRange('annual', year, month, weekIndex));
  const quarter = sumRange(dailyValue, resolvePeriodRange('quarter', year, month, weekIndex));
  const monthValue = sumRange(dailyValue, resolvePeriodRange('month', year, month, weekIndex));
  const week = sumRange(dailyValue, resolvePeriodRange('week', year, month, weekIndex));

  let dayValue = 0;
  if (granularity === 'day') {
    dayValue = dailyValue(toDateKey(year, month, day));
  } else if (dayMode === 'today') {
    const now = new Date();
    dayValue = now.getFullYear() === year && (now.getMonth() + 1) === month
      ? dailyValue(toDateKey(now.getFullYear(), now.getMonth() + 1, now.getDate()))
      : 0;
  } else {
    // 当月日均 = 当月和 ÷ 当月天数
    dayValue = daysInMonth > 0 ? monthValue / daysInMonth : 0;
  }

  return { annual, quarter, month: monthValue, week, weekIndex, day: dayValue };
}
