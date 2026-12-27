/**
 * 监测看板生产数据统计服务（2026-09-18 优化迭代 N7）
 *
 * 从 ProductionMonitorPage 迁移（原 L78-196），统一输入 IStagePieceworkSnapshot：
 * 本地数据打包 与 ro_cache 只读快照 走同一形状 → 两路数据源同口径计算。
 *
 * R3-3 烘干口径（2026-09-20 改为当月综合口径）：烘干量与采收卡使用【同一份】dailyHarvestQty 驱动
 * （lrDry = 采收量 × getMonthDryingRate(年,月)/100），双卡同源，消除各自取数的漂移；
 * 验收 AC-7：烘干 = 采收 × 当月综合烘干率（误差 ≤ 0.01）。
 *
 * R3-2：双孢菇采收统计已随"双孢菇采收"卡片一并删除（产能数据归双孢菇数据分析页）。
 *
 * 2026-09-20 迭代（看板取数兜底）：前段三阶段（装袋=phase1 / 接种=phase2 / 搔菌入库=phase3）
 * 经 sumStageDefault 统一取数——**按日判定**：某日「每日默认产量」> 0 读该日默认产量；
 * 该日默认产量为 0/缺失则回退该日「阶段计件记录日总量」（同日多行取一条，口径见
 * services/stageQtySource）。按日判定 + 同日去重即可正确取到 9 月接种 704,928（修复前
 * 因「整月判定」被压成 40,368，见 stageQtySource 顶部证据）。取数兜底不影响 fruitingWindow /
 * harvest 链路 / lrExpected 的既有口径；lrRoomOutbound 已于 2026-09-21 改为烘干包装计件
 * 框口径（见下方实现），不再依赖采收换算。
 */

import {
  loadDefaultQuantities,
  loadStagePieceworkRecordsV2,
  loadHarvestGroups,
  loadDryingRates,
  loadPositionPrices,
  getMonthDryingRate,
  getExpectedFruitingDate,
  makeDefaultQuantityKey,
  KG_PER_BAG_EXPECTED,
  BAGS_PER_BASKET,
  HARVEST_CUT_POSITION,
  type StageKey,
  type AnyStagePieceworkRecord,
  type IHarvestRecord,
  type DefaultQuantityMap,
  type DryingRateMap,
  type StagePositionPrices,
} from '@/data/stagePiecework';
import { loadRoomCards, type IRoomCardsData, type IRoomCard } from './roomCards';
import { loadLaborCostMonthly, type LaborCostMonthlyMap } from './laborCost';
import { loadDailyBaggingPlan, type IBaggingDailyEntry } from './baggingDailyPlan';
import { loadMonthPlanManual, type IMonthPlanEntry } from './monthPlanManual';
import { resolveStageDayQty, sumStageQtyMonth } from './stageQtySource';

/** 阶段计件数据快照（本地打包与 ro_cache 快照统一形状） */
export interface IStagePieceworkSnapshot {
  /** 阶段计件记录全量（含 harvest 专用结构） */
  stagePieceworkRecords: AnyStagePieceworkRecord[];
  /** 每日默认产量 map（key 见 makeDefaultQuantityKey） */
  defaultQuantities: DefaultQuantityMap;
  /** 综合烘干率 map（key 见 makeDryingRateKey） */
  dryingRates: DryingRateMap;
  /** 生育室管理卡（随阶段计件快照分发，只读者由此获取） */
  roomCards: IRoomCardsData;
  /** 人工成本月度录入（2026-09-20 迭代 R2.3；只读角色经快照分发，向后兼容追加字段） */
  laborCostMonthly?: LaborCostMonthlyMap;
  /** 每日装袋量（装袋计划反推基准；只读角色经快照分发，向后兼容追加字段） */
  baggingDailyPlan?: IBaggingDailyEntry[];
  /** 搔菌 / 采收「当月总计划」手动设定（2026-11-06 新增；只读角色经快照分发，向后兼容追加字段） */
  monthPlanManual?: IMonthPlanEntry[];
  /** 岗位单价配置（2026-09-21 生育室出库袋口径依赖「单价（元/框）」岗位识别；
   *  向后兼容追加字段：旧桥接 payload 缺失时按记录单位=框回退判定） */
  positionPrices?: StagePositionPrices;
}

/** 从本地存储打包阶段计件快照（编辑者/文员端使用） */
export function loadLocalStagePieceworkSnapshot(): IStagePieceworkSnapshot {
  return {
    stagePieceworkRecords: loadStagePieceworkRecordsV2(loadHarvestGroups()),
    defaultQuantities: loadDefaultQuantities(),
    dryingRates: loadDryingRates(),
    roomCards: loadRoomCards(),
    laborCostMonthly: loadLaborCostMonthly(),
    baggingDailyPlan: loadDailyBaggingPlan(),
    monthPlanManual: loadMonthPlanManual(),
    positionPrices: loadPositionPrices(),
  };
}

export interface IMonitorStatsInput {
  year: number;
  month: number;
  /**
   * 日粒度（1..31）；缺省 = 月模式（v0.2.6 行为，逐字段一致零回归）。
   * 日模式口径（2026-09-20 迭代 R1）：
   *   - sumStageDefault 只累加该日；
   *   - lrInoculation = 该日 phase2（第二阶段计件）产量（该日默认产量优先，否则该日记录日总量）；
   *   - lrHarvest = dailyHarvestQty[day]；lrDry = dailyHarvestQty[day] × 当月综合烘干率；
   *   - fruitingWindow = 该日 +102 天的单点区间（该日无装袋量时为 null）；
   *   - dailyHarvestQty 仍返回全月数组（计划区块"日实际"与月内周段聚合依赖它）。
   */
  day?: number;
  /** 本地数据打包或 ro_cache 快照，同一形状 */
  snapshot: IStagePieceworkSnapshot;
}

export interface IFruitingWindow {
  start: { year: number; month: number; day: number };
  end: { year: number; month: number; day: number };
}

export interface IMonitorProductionStats {
  /** 鹿茸菇装袋 = 第一阶段计件当月产量（按日：该日默认产量 > 0 取默认，否则回退该日记录日总量） */
  lrBagging: number;
  /** 鹿茸菇接种 = 第二阶段计件（stageKey='phase2'）当月产量（按日兜底取数，口径同上） */
  lrInoculation: number;
  /** 搔菌入库 = 第三阶段计件当月产量（按日兜底取数，口径同上） */
  lrScratch: number;
  /** 鹿茸菇采收 = 鲜菇采收当月每日产量之和（与烘干同源） */
  lrHarvest: number;
  /** 鹿茸菇烘干入库 = 采收量 × 当月综合烘干率（R3-3：与 lrHarvest 同源） */
  lrDry: number;
  /** 生育室出库（2026-09-21 口径 v3：单价（元/框）岗位的烘干包装计件数据之和，袋口径） */
  lrRoomOutbound: number;
  /**
   * 本年度已出库（2026-11-06 用户口径）：
   * 烘干包装计件「下架机操作员」每日合计产量（袋）在**所选月份所在年度**的合计。
   */
  lrRoomOutboundYear: number;
  /** 预计出菇 = 接种量（袋）× 每袋出菇 0.793kg */
  lrExpected: number;
  /**
   * 本月鲜菇包装（2026-11-06 用户口径）= 阶段计件-后段-鲜菇采收页「鲜菇包装」件数：
   * 每日各组 批一 (freshPackPieces) + 批二 (freshPackSecondaryPieces)，按组去重后按月求和。
   */
  lrFreshPack: number;
  /**
   * 本月切根包装（2026-11-06 用户口径，2026-11-11 修正）= 阶段计件-后段-鲜菇采收页
   * 「切根包装」岗位（件，规格 kg/件）/ 无该岗位时回退「切根分选」（kg）的产量：
   * 每日各组 批一 (positionYields) + 批二 (positionSecondaryYields)，按组去重后按月求和。
   */
  lrCutRoot: number;
  /** 切根包装数量的原始单位（取岗位设置里命中岗位的单位：件 / kg） */
  lrCutRootUnit: string;
  /** 切根包装取数命中的岗位名（供卡片 tooltip 说明「取自哪个岗位」） */
  lrCutRootPosition: string;
  /** 预计出菇时间段 */
  fruitingWindow: IFruitingWindow | null;
  /** 当月每日采收 kg（下标 1..daysInMonth；供计划区块"计划 vs 实际"复用） */
  dailyHarvestQty: number[];
  /** 当月天数 */
  daysInMonth: number;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

// ==================== 鲜菇采收页「切根分选」产量提取 ====================

/**
 * 取一条采收记录里指定岗位的当日组级产量 = 批一 + 批二
 *
 * 记录为组级共享值（组内每行冗余同一份），调用方必须按组去重后再累加，否则会按人数翻倍。
 */
function cutQtyOfKey(r: IHarvestRecord, key: string): number {
  if (!key) return 0;
  const primary = r.positionYields || {};
  const secondary = r.positionSecondaryYields || {};
  return Math.max(0, Number(primary[key]) || 0) + Math.max(0, Number(secondary[key]) || 0);
}

/**
 * 选定「切根包装」取数岗位（2026-11-11 修正「切根包装产量采集有误」）
 *
 * 为什么整月只选一个岗位：同日若「切根包装（件）」与「切根分选（kg）」都有数，
 * 逐日各取有值的那列会把两种单位混加进同一个合计 → 数字既不是件也不是 kg。
 *
 * 优先级：
 *   ① 名称同时含「切根」「包装」且本月有数据（卡片就叫「切根包装」，每日按件录入、规格 kg/件）；
 *   ② `HARVEST_CUT_POSITION`（'切根分选'，kg）—— 老配置只有分选岗位时的兜底；
 *   ③ 其余名称含「切根」的岗位。
 */
function chooseCutPosition(records: IHarvestRecord[], year: number, month: number): string {
  const agg = new Map<string, number>();
  const seen = new Set<string>();
  for (const r of records) {
    if (r.year !== year || r.month !== month) continue;
    const gk = `${r.groupId}|${r.day}`;
    if (seen.has(gk)) continue;
    seen.add(gk);
    const keys = new Set([
      ...Object.keys(r.positionYields || {}),
      ...Object.keys(r.positionSecondaryYields || {}),
    ]);
    for (const k of keys) {
      if (!k.includes('切根')) continue;
      const q = cutQtyOfKey(r, k);
      if (q <= 0) continue;
      agg.set(k, (agg.get(k) || 0) + q);
    }
  }
  const names = Array.from(agg.keys());
  const ordered = [
    ...names.filter((n) => n.includes('切根') && n.includes('包装')),
    ...names.filter((n) => n.trim() === HARVEST_CUT_POSITION),
    ...names,
  ];
  const withData = ordered.find((n) => (agg.get(n) || 0) > 0);
  return (withData || ordered[0] || '').trim();
}


// ==================== 已出库（烘干包装「下架机操作员」）每日袋数采集 ====================
/**
 * 出库岗位判定（2026-11-06 用户明确口径：岗位为「下架机操作员」）
 *
 * 先按岗位名识别（含「下架」即命中，兼容「下架机操作员 / 下架工 / 下架机操作工」等写法）；
 * 若烘干包装阶段配置里根本没有这类岗位，则回退旧口径（岗位单价单位 = 框），
 * 保证历史数据与旧快照仍能取到数（不回退到 0）。
 */
function isOutboundPositionName(name: string | undefined): boolean {
  return typeof name === 'string' && name.replace(/\s+/g, '').includes('下架');
}

/**
 * 烘干包装「下架机操作员」每日合计产量（袋）
 *
 * 口径（2026-11-06 定稿）：
 *   - 数据源 = 阶段计件-后段-烘干包装计件（stageKey='drying'）中岗位为「下架机操作员」的记录；
 *   - 单位归一为袋：袋录入直取数量，框录入 × BAGS_PER_BASKET(12)（与工资换算同口径）；
 *   - **共享计件去重**：同日多人共享同一批产量时，每人行上的 quantity 都是同一个日总量
 *     （例：3 人当日共享 41,425 袋 → 3 行 quantity 均 = 41,425），故按日取最大值，
 *     绝不逐人相加；
 *   - 调休行（isOnLeave）产量为 0，跳过。
 *
 * @returns Map<`年-月-日`, 袋子数>（仅含所选 year；键含年份，跨年数据同处一表也不会混算）
 */
export function collectDryingOutboundDailyBags(
  records: AnyStagePieceworkRecord[],
  positionPrices: Partial<StagePositionPrices> | undefined,
  year: number,
): Map<string, number> {
  const daily = new Map<string, number>();
  const dryingPositions = (positionPrices?.drying || []).filter(
    (p): p is NonNullable<typeof p> => !!p && typeof p.name === 'string',
  );
  const hasOutboundPosition = dryingPositions.some((p) => isOutboundPositionName(p.name));
  const unitByName = new Map<string, string>();
  for (const p of dryingPositions) unitByName.set(p.name.trim(), p.unit);

  for (const r of records || []) {
    if (r.stageKey !== 'drying') continue;
    if (r.year !== year) continue;
    if (r.isOnLeave === true) continue;
    const rec = r as unknown as { quantity?: number; unit?: string; position?: string };
    const posName = (rec.position || '').trim();
    const matched = hasOutboundPosition
      ? isOutboundPositionName(posName)
      : unitByName.get(posName) === '框' || rec.unit === '框';
    if (!matched) continue;
    const qty = Number(rec.quantity) || 0;
    if (qty <= 0) continue;
    const bags = rec.unit === '框' ? qty * BAGS_PER_BASKET : rec.unit === '袋' ? qty : 0;
    if (bags <= 0) continue;
    // 2026-12-27（12-26 报告 6.2 / 9.7）：日键纳入年份，避免跨年数据同处一表时按「月-日」误合并
    const key = `${r.year}-${r.month}-${r.day}`;
    const cur = daily.get(key) || 0;
    if (bags > cur) daily.set(key, bags);
  }
  return daily;
}

/**
 * 监测看板生产数据统计（纯函数）
 * 口径与原 ProductionMonitorPage 实现逐行一致，仅数据来源改为 snapshot 入参。
 */
export function calcMonitorProductionStats(input: IMonitorStatsInput): IMonitorProductionStats {
  const { year, month, snapshot } = input;
  // 日粒度（R1）：day 合法（1..31）时进入日模式；月模式（day 缺省）行为与 v0.2.6 逐字节一致
  const day = input.day;
  const isDayMode = typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 31;
  const daysInMonth = new Date(year, month, 0).getDate();

  const qtyMap = snapshot.defaultQuantities || {};
  const stageRecords = snapshot.stagePieceworkRecords || [];

  /** 某阶段当月产量之和（日模式：仅该日单日值）
   *
   * 取数兜底（2026-09-20，按日判定）：某日默认产量 > 0 取该日默认产量；
   * 该日默认产量为 0/缺失则回退该日计件记录日总量（同日多行取一条，口径见 services/stageQtySource）。 */
  const sumStageDefault = (stage: StageKey): number => {
    if (isDayMode) {
      return resolveStageDayQty({ qtyMap, records: stageRecords, stage, year, month, day: day as number });
    }
    return sumStageQtyMonth({ qtyMap, records: stageRecords, stage, year, month });
  };

  // 鹿茸菇装袋 = 第一阶段计件当月产量之和（按日兜底；日模式 = 该日装袋量）
  const lrBagging = sumStageDefault('phase1');
  // 鹿茸菇接种 = 第二阶段计件（stageKey='phase2'）当月产量之和（按日兜底）
  // 月模式 = 当月 phase2 逐日取值之和；日模式 = 该日 phase2 值（sumStageDefault 天然支持双模式）
  // 与「装袋=phase1、搔菌入库=phase3」完全平行：接种实际数量由文员在第二阶段计件录入
  const lrInoculation = sumStageDefault('phase2');
  // 搔菌入库 = 第三阶段计件当月产量之和（按日兜底）
  const lrScratch = sumStageDefault('phase3');

  // —— 鹿茸菇采收/烘干数据源：后段-鲜菇采收的「组批次产量」记录（stageKey='harvest'）——
  // 每日产量 = 当日各组（组内共享，去重取一条）批次一 + 批次二产量之和，
  // 口径与采收页「当日合计采菇」完全一致。
  const harvestStageRecords = (snapshot.stagePieceworkRecords || [])
    .filter((r) => r.stageKey === 'harvest') as unknown as IHarvestRecord[];
  const dailyHarvestQty: number[] = new Array(daysInMonth + 1).fill(0);
  /** 每日「鲜菇包装」件数（组级共享，按组去重后求和；2026-11-06 新增卡片数据源） */
  const dailyFreshPackPieces: number[] = new Array(daysInMonth + 1).fill(0);
  /** 每日「切根包装」产量（原单位：件 / kg，组级共享，按组去重后求和；2026-11-06 新增卡片数据源） */
  const dailyCutRootQty: number[] = new Array(daysInMonth + 1).fill(0);
  /** 岗位 → 单位（来自岗位设置；用于判定「件」还是「kg」） */
  const harvestUnitByName = new Map<string, string>();
  for (const p of snapshot.positionPrices?.harvest || []) {
    if (p?.name) harvestUnitByName.set(p.name.trim(), p.unit || '');
  }
  /** 本月切根包装取数岗位（整月唯一，避免件 / kg 混加） */
  const lrCutRootPosition = chooseCutPosition(harvestStageRecords, year, month) || (() => {
    const configured = Array.from(harvestUnitByName.keys());
    return (configured.find((n) => n.includes('切根') && n.includes('包装'))
      || configured.find((n) => n.trim() === HARVEST_CUT_POSITION)
      || configured.find((n) => n.includes('切根'))
      || HARVEST_CUT_POSITION).trim();
  })();
  {
    const seenGroups = new Set<string>();
    for (const r of harvestStageRecords) {
      if (r.year !== year || r.month !== month) continue;
      const gk = `${r.groupId}|${r.year}-${r.month}-${r.day}`;
      if (seenGroups.has(gk)) continue;
      seenGroups.add(gk);
      dailyHarvestQty[r.day] = (dailyHarvestQty[r.day] || 0)
        + (r.batchPrimaryTotalYield || 0) + (r.batchSecondaryTotalYield || 0);
      // 鲜菇包装：批一 + 批二件数（组级共享值，只取组内一条记录）
      dailyFreshPackPieces[r.day] = (dailyFreshPackPieces[r.day] || 0)
        + Math.max(0, Math.floor(r.freshPackPieces || 0))
        + Math.max(0, Math.floor(r.freshPackSecondaryPieces || 0));
      // 切根包装（件）/ 切根分选（kg）：批一 + 批二产量（组级共享值，只取组内一条记录）
      dailyCutRootQty[r.day] = (dailyCutRootQty[r.day] || 0) + cutQtyOfKey(r, lrCutRootPosition);
    }
  }
  /**
   * 切根包装数量单位：取岗位设置里该岗位的单位；设置缺失时按名称推断
   * （「…包装」按 件 计，其余按 kg）—— 决定卡片是「件 —— kg」还是「kg —— 件」。
   */
  const lrCutRootUnit = harvestUnitByName.get(lrCutRootPosition)
    || (lrCutRootPosition.includes('包装') ? '件' : 'kg');

  // 鹿茸菇采收 = 鲜菇采收当月每日产量（各组批次产量）之和
  // 日模式（R1）：lrHarvest = dailyHarvestQty[day]（dailyHarvestQty 仍返回全月数组）
  const lrHarvest = isDayMode
    ? (dailyHarvestQty[day as number] || 0)
    : dailyHarvestQty.reduce((s, v) => s + v, 0);

  // 本月鲜菇包装（件）/ 本月切根包装（kg）：同一批采收记录，按组去重后逐日累加
  const lrFreshPack = isDayMode
    ? (dailyFreshPackPieces[day as number] || 0)
    : dailyFreshPackPieces.reduce((s, v) => s + v, 0);
  const lrCutRoot = isDayMode
    ? (dailyCutRootQty[day as number] || 0)
    : dailyCutRootQty.reduce((s, v) => s + v, 0);

  // R3-3（P0）：鹿茸菇烘干入库 = 鲜菇采收产量 × 当月综合烘干率。
  // 与 lrHarvest 使用同一份 dailyHarvestQty（同源可对账，AC-7 误差 ≤ 0.01）。
  // 烘干率取值（当月综合烘干率）：当月未填写沿用最近一次填写月份的值，从未填写按默认 11.29% 计。
  // 月模式 lrDry = 月采收合计 × monthRate / 100；日模式 lrDry = dailyHarvestQty[day] × monthRate / 100。
  const rateMap = snapshot.dryingRates || {};
  const monthRate = getMonthDryingRate(rateMap, year, month);
  const lrDry = isDayMode
    ? (dailyHarvestQty[day as number] || 0) * monthRate / 100
    : lrHarvest * monthRate / 100;

  // 预计出菇 = 接种量（袋）× 每袋出菇 0.793kg
  const lrExpected = lrInoculation * KG_PER_BAG_EXPECTED;

  // 生育室出库 / 本月已出库 / 本年度已出库（2026-11-06 口径统一）：
  // 数据来源 = 鹿茸菇生产部-阶段计件-后段-烘干包装计件中【岗位为「下架机操作员」】的计件数据：
  //   - 卡片单位 = 袋：袋录入直取数量；框录入 ×BAGS_PER_BASKET(12) 归一（与工资换算同口径）；
  //   - 选定月份：该月「每日合计产量」之和（逐日取一个共享值后累加）；
  //   - 选定日期：该日「当日合计产量」单值；
  //   - 本年度：所选月份所在年度各日合计产量之和；
  //   - 共享计件去重：同日多行恒为「同一日总量重复挂在每个参与人头上」（例：3 人当日共享
  //     41425 袋 → 3 行 quantity 均 = 41425），按日取最大值即「取一个共享值」，绝不逐人相加；
  //   - 调休行（isOnLeave）产量为 0，跳过；不读「每日默认产量」；
  //   - 岗位名写法不一致时回退「单价单位=框」判定（旧口径兼容）。
  const outboundDailyBags = collectDryingOutboundDailyBags(
    stageRecords,
    (snapshot.positionPrices || {}) as Partial<StagePositionPrices>,
    year,
  );
  const monthKeyPrefix = `${year}-${month}-`;
  const lrRoomOutbound = isDayMode
    ? (outboundDailyBags.get(`${year}-${month}-${day}`) || 0)
    : Array.from(outboundDailyBags.entries())
      .filter(([k]) => k.startsWith(monthKeyPrefix))
      .reduce((s, [, v]) => s + v, 0);
  const lrRoomOutboundYear = Array.from(outboundDailyBags.values()).reduce((s, v) => s + v, 0);

  // 预计出菇时间段：本月装袋日 + 102 天（次日接种 → 前培 23 天 → 后培 50 天 → 搔菌生育养护 28 天）
  // 日模式：该日 +102 天的单点区间（start=end）；该日无装袋默认产量时为 null。
  let fruitingWindow: IFruitingWindow | null = null;
  if (isDayMode) {
    const dayQty = qtyMap[makeDefaultQuantityKey('phase1', year, month, day as number)] || 0;
    if (dayQty > 0) {
      const point = getExpectedFruitingDate(year, month, day as number);
      fruitingWindow = { start: point, end: point };
    }
  } else {
    let firstBaggingDay: number | null = null;
    let lastBaggingDay: number | null = null;
    for (let d = 1; d <= daysInMonth; d++) {
      const v = qtyMap[makeDefaultQuantityKey('phase1', year, month, d)] || 0;
      if (v > 0) {
        if (firstBaggingDay === null) firstBaggingDay = d;
        lastBaggingDay = d;
      }
    }
    fruitingWindow = firstBaggingDay !== null && lastBaggingDay !== null
      ? {
          start: getExpectedFruitingDate(year, month, firstBaggingDay),
          end: getExpectedFruitingDate(year, month, lastBaggingDay),
        }
      : null;
  }

  return {
    lrBagging: round2(lrBagging),
    lrInoculation: round2(lrInoculation),
    lrScratch: round2(lrScratch),
    lrHarvest: round2(lrHarvest),
    lrDry: round2(lrDry),
    lrRoomOutbound: round2(lrRoomOutbound),
    lrRoomOutboundYear: round2(lrRoomOutboundYear),
    lrExpected: round2(lrExpected),
    lrFreshPack: round2(lrFreshPack),
    lrCutRoot: round2(lrCutRoot),
    lrCutRootUnit,
    lrCutRootPosition,
    fruitingWindow,
    dailyHarvestQty,
    daysInMonth,
  };
}

// ==================== 生育室出库统计（2026-09-21 迭代，监测看板新增卡） ====================

/** 生育室出库统计结果（袋；前培/后培剩余数据来源待定，不在本函数口径内） */
export interface IRoomOutStats {
  /** 本月生育室未出库数量：当前「是否出库」未标记为"是"（isOut !== true，含旧数据未选择）
   *  且入库日期落在本月的生育室，其入库数量（袋，全部批次槽位求和）之和 */
  monthNotOutBags: number;
  /** 本月已出库数量：isOut === true 且出库日期落在本月的生育室，入库数量（袋）之和 */
  monthOutBags: number;
  /** 本年度已出库总数量：isOut === true 且出库日期落在所选月份所在年度的生育室，入库数量（袋）之和 */
  yearOutBags: number;
}

/** 单间生育室入库数量（袋）＝全部批次槽位 inStockQtyBags 求和（空槽位按 0 计） */
function sumRoomBags(room: IRoomCard): number {
  return (room.batches ?? []).reduce(
    (sum, batch) => sum + (typeof batch?.inStockQtyBags === 'number' ? batch.inStockQtyBags : 0),
    0,
  );
}

/** 判定 ISO 日期字符串（yyyy-MM-dd）是否以给定前缀开头（月份前缀 'yyyy-MM' / 年度前缀 'yyyy'） */
function dateHasPrefix(value: unknown, prefix: string): boolean {
  return typeof value === 'string' && value.startsWith(prefix);
}

/**
 * 生育室出库统计（纯函数，2026-09-21 迭代）
 *
 * 口径（与生育室管理卡 RoomCardsSection 的出库标记同源）：
 *   - 未出库卡：仅统计 isOut !== true 的房间（旧数据 isOut 缺省 = 未选择，视为未出库），
 *     且【入库日期】在本月（inStockDate 前缀 = 所选 yyyy-MM）；
 *   - 已出库卡：isOut === true，按【出库日期】outDate 分别归入所选月份 / 所选年度；
 *   - 每间取其当前批次数据求和（历史归档 history 不参与，避免重复计数）。
 *
 * @param rooms 生育室卡数据（只读桥接时取快照 payload.roomCards；编辑者走 roomCards.loadRoomCards）
 * @param year  所选年份（取自看板月份选择器的年度段）
 * @param month 所选月份（1..12）
 *
 * 注（2026-11-06）：看板「本月已出库 / 本年度已出库」两卡已改为阶段计件口径
 * （collectDryingOutboundDailyBags），本函数目前仅 monthNotOutBags 仍在用；
 * monthOutBags / yearOutBags 保留导出以兼容历史调用，不再参与看板展示。
 */
export function calcRoomOutStats(rooms: IRoomCard[], year: number, month: number): IRoomOutStats {
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  const yearPrefix = `${year}`;

  let monthNotOutBags = 0;
  let monthOutBags = 0;
  let yearOutBags = 0;

  for (const room of rooms ?? []) {
    const bags = sumRoomBags(room);
    if (room?.isOut !== true) {
      // 未出库（含旧数据未选择）：仅统计入库日期在本月的房间
      if (dateHasPrefix(room?.inStockDate, monthPrefix)) {
        monthNotOutBags += bags;
      }
      continue;
    }
    // 已出库：按出库日期归入本月 / 本年度
    if (dateHasPrefix(room?.outDate, monthPrefix)) {
      monthOutBags += bags;
    }
    if (dateHasPrefix(room?.outDate, yearPrefix)) {
      yearOutBags += bags;
    }
  }

  return { monthNotOutBags, monthOutBags, yearOutBags };
}

/**
 * 生育室管理 · 选定月份「每个库房总计之和」（2026-11-11 需求，人工成本计算-第三阶段分母）
 *
 * 口径：入库日期落在选定月份的生育室卡片（含已出库/未出库，不区分出库状态），
 * 逐间把当前批次槽位的入库数量（袋）求和后累加。
 * 与「本月未出库」不同：这里**不看出库标记**，只看入库日期是否在该月。
 */
export function sumRoomInStockBagsByMonth(
  rooms: IRoomCard[],
  year: number,
  month: number,
): number {
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  let total = 0;
  for (const room of rooms ?? []) {
    if (!dateHasPrefix(room?.inStockDate, monthPrefix)) continue;
    total += sumRoomBags(room);
  }
  return Math.round(total * 100) / 100;
}
