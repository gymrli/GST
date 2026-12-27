/**
 * 前段成本核算服务（2026-09-20 迭代 R3，纯函数层）
 *
 * 前段总成本（R3-a）：前段三阶段（STAGE_PIECEWORK_CONFIGS 中 section==='front'，
 * 即 phase1=装袋 / phase2=接种 / phase3=搔菌）计件记录的 dailyWage 之和，
 * 不限计件单位（袋/架/箱等均计入，工资口径与单位无关）；随月/日粒度联动。
 *
 * 前段单袋成本（R3-b，按各自发生月份取数）：
 *   前段单袋成本(M) = W1(M)/Q1(M) + W2(M)/Q2(M) + W3(M′)/Q3(M′)
 *   W = 该阶段该月 dailyWage 之和；Q = 该阶段该月产量之和（**按日兜底**：某日「每日默认产量」> 0
 *   取该日默认产量，否则回退该日计件记录日总量[同日多行取一条]；仅袋口径，架/箱数据永不混入分母）；
 *   M′（搔菌取数月）= M 月每个装袋日 d+74 天所在月份中
 *   按"装袋量加权"的众数月（并列取最早月，Q9 接受简化）。
 *
 * 数据源：工资 = stage_piecework_records（经快照）；产量 Q = 复用 stageQtySource.sumStageQtyMonth
 * （与 monitorStats.sumStageDefault 同口径：按日兜底 + 同日去重取一条，杜绝第三套口径）。
 * 输入统一为 IStagePieceworkSnapshot：本地打包与 ro_cache 快照同口径。
 *
 * 2026-09-27 迭代：
 *   - 新增 calcStageWageSums：六个计件阶段（部门）各自的期间工资合计（按部门人工成本用）；
 *   - 前段单袋成本新增第 4 项「采收成本」=（鲜菇采收计件 + 烘干包装计件）该月总工资
 *     ÷ 该月总装袋产量（袋口径，与 Q1 同分母）。
 */

import {
  addDays,
  makeDefaultQuantityKey,
  getAllStagePieceworkConfigs,
  type AnyStagePieceworkRecord,
  type StageKey,
  type StagePositionPrices,
} from '@/data/stagePiecework';
import { SOJUN_OFFSET_DAYS } from './planChain';
import { sumStageQtyMonth } from './stageQtySource';
import {
  collectDryingOutboundDailyBags,
  sumRoomInStockBagsByMonth,
  type IStagePieceworkSnapshot,
} from './monitorStats';

/** 前段成本统计期间 */
export interface IFrontCostPeriod {
  year: number;
  month: number;
  /** 日粒度（1..31）；缺省 = 月模式 */
  day?: number;
}

/** 前段单袋成本分项 */
export interface IFrontUnitCostItem {
  /** '第一阶段' | '第二阶段' | '第三阶段' | '采收成本' */
  label: string;
  /** W（元）：该阶段取数月 dailyWage 之和 */
  wage: number;
  /** Q（袋）：该阶段取数月产量之和（按日兜底，仅袋口径） */
  qty: number;
  /** 取数月份 'YYYY-MM'（第三阶段 = M′；无装袋数据时为 ''） */
  takeMonth: string;
  /** W/Q（元/袋，2 位小数）；分母 0 → 0 */
  value: number;
  /** 分母为 0（当月无产量数据）→ UI 显示 ⚠ */
  missing: boolean;
}

/** 前段单袋成本结果 */
export interface IFrontUnitCostResult {
  /** 固定 4 项：W1/Q1、W2/Q2、W3/Q3、采收成本（(鲜菇采收+烘干包装)工资/Q1） */
  items: IFrontUnitCostItem[];
  /** 三项之和（元/袋，2 位小数） */
  total: number;
  /** M′（众数月）；无装袋数据 → null */
  primeMonth: string | null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

/**
 * 前段阶段 key（含自定义前段分区）。
 * 2026-11-12：改为每次调用动态读取 —— 自定义分区是在运行时新增的，
 * 模块级常量会导致新增分区永远不进前段总成本。
 */
function getFrontStageKeys(): StageKey[] {
  return getAllStagePieceworkConfigs()
    .filter((c) => c.section === 'front')
    .map((c) => c.key);
}

const FRONT_STAGE_LABELS: Record<string, string> = {
  phase1: '第一阶段',
  phase2: '第二阶段',
  phase3: '第三阶段',
};

/**
 * 前段总成本（R3-a，AC-3-1/3-2）：
 * Σ dailyWage，stageKey ∈ 前段三阶段，期间 = 月（day 缺省）/ 单日。
 */
export function calcFrontTotalCost(
  records: AnyStagePieceworkRecord[],
  period: IFrontCostPeriod,
): number {
  // 2026-11-12：含自定义前段分区（动态读取，新增分区即时生效）
  const frontKeys = new Set<string>(getFrontStageKeys());
  let sum = 0;
  for (const r of records) {
    if (!frontKeys.has(r.stageKey)) continue;
    if (r.year !== period.year || r.month !== period.month) continue;
    if (typeof period.day === 'number' && r.day !== period.day) continue;
    sum += r.dailyWage || 0;
  }
  return round2(sum);
}

/**
 * 各阶段（部门）人工成本合计（2026-09-27 迭代，纯函数）：
 * 对全部六个计件阶段（STAGE_PIECEWORK_CONFIGS）分别求该期间 dailyWage 之和。
 * 仅统计「有计件数据的人员」——即逐条计件记录求和，无记录的阶段为 0。
 */
export function calcStageWageSums(
  records: AnyStagePieceworkRecord[],
  period: IFrontCostPeriod,
): Record<StageKey, number> {
  // 2026-11-12：全量分区（内置 + 自定义），自定义分区的工资同样计入对应部门
  const configs = getAllStagePieceworkConfigs();
  const knownKeys = new Set<string>(configs.map((c) => c.key));
  const out = Object.fromEntries(
    configs.map((c) => [c.key, 0]),
  ) as Record<StageKey, number>;
  for (const r of records) {
    if (!knownKeys.has(r.stageKey)) continue;
    if (r.year !== period.year || r.month !== period.month) continue;
    if (typeof period.day === 'number' && r.day !== period.day) continue;
    out[r.stageKey] += r.dailyWage || 0;
  }
  for (const k of Object.keys(out) as StageKey[]) out[k] = round2(out[k]);
  return out;
}

/** 某阶段某月 dailyWage 之和（dayFilter 提供时仅统计该日） */
function stageWage(
  records: AnyStagePieceworkRecord[],
  stage: StageKey,
  year: number,
  month: number,
  dayFilter?: number,
): number {
  let sum = 0;
  for (const r of records) {
    if (r.stageKey !== stage) continue;
    if (r.year !== year || r.month !== month) continue;
    if (dayFilter != null && r.day !== dayFilter) continue;
    sum += r.dailyWage || 0;
  }
  return sum;
}

/**
 * 前段单袋成本（R3-b，伪代码 C，AC-3-3/3-4）。
 *
 * 日粒度（day 提供）：M = 该日所在月、第一/二阶段工资只取当日；M′ = 该日+74 所在月。
 * 某分项分母为 0（当月无对应产量数据）→ value=0 且 missing=true（UI 显示 ⚠，不出 NaN/Infinity）。
 */
export function calcFrontUnitCost(
  snapshot: IStagePieceworkSnapshot,
  period: IFrontCostPeriod,
): IFrontUnitCostResult {
  const qtyMap = snapshot.defaultQuantities || {};
  const records = snapshot.stagePieceworkRecords || [];
  const year = period.year;
  const month = period.month;
  const dayFilter = typeof period.day === 'number'
    && Number.isInteger(period.day)
    && period.day >= 1
    && period.day <= 31
    ? period.day
    : undefined;
  const isDayMode = dayFilter != null;
  const daysInMonth = new Date(year, month, 0).getDate();
  const monthKey = `${year}-${pad2(month)}`;

  // —— M′（搔菌取数月）：按装袋量加权众数月（并列取最早月）；日粒度 = 该日+74 所在月 ——
  // 注：此处仍直读 phase1「每日默认产量」做加权，与 Q 的按日兜底为**等价 no-op**——
  // phase1（装袋）各月默认产量齐全，无「仅有计件记录、无默认产量」的日子需回退，
  // 故无需改用 sumStageQtyMonth；保留原实现以避免不必要的改动（非遗漏）。
  let primeMonth: string | null = null;
  if (isDayMode) {
    const t = addDays(year, month, dayFilter as number, SOJUN_OFFSET_DAYS);
    primeMonth = `${t.year}-${pad2(t.month)}`;
  } else {
    const weights = new Map<string, number>();
    for (let d = 1; d <= daysInMonth; d++) {
      const qty = qtyMap[makeDefaultQuantityKey('phase1', year, month, d)] || 0;
      if (qty <= 0) continue;
      const t = addDays(year, month, d, SOJUN_OFFSET_DAYS);
      const mk = `${t.year}-${pad2(t.month)}`;
      weights.set(mk, (weights.get(mk) || 0) + qty);
    }
    let bestQty = -1;
    // 排序后遍历 + 严格大于 → 并列时保留最早月
    for (const mk of Array.from(weights.keys()).sort()) {
      const w = weights.get(mk) || 0;
      if (w > bestQty) {
        bestQty = w;
        primeMonth = mk;
      }
    }
  }

  const makeItem = (label: string, stage: StageKey, wage: number, qty: number, takeMonth: string): IFrontUnitCostItem => ({
    label,
    wage: round2(wage),
    qty,
    takeMonth,
    value: qty > 0 ? round2(wage / qty) : 0,
    missing: !(qty > 0),
  });

  // 第一/二阶段：取数月 = M（所选月）；日粒度工资只取当日；Q 按日兜底（与看板产量同口径）
  const item1 = makeItem(
    FRONT_STAGE_LABELS.phase1, 'phase1',
    stageWage(records, 'phase1', year, month, dayFilter),
    sumStageQtyMonth({ qtyMap, records, stage: 'phase1', year, month }),
    monthKey,
  );
  const item2 = makeItem(
    FRONT_STAGE_LABELS.phase2, 'phase2',
    stageWage(records, 'phase2', year, month, dayFilter),
    sumStageQtyMonth({ qtyMap, records, stage: 'phase2', year, month }),
    monthKey,
  );

  // 第三阶段：取数月 = M′（整月取数，不做日过滤）；Q 按日兜底
  let item3: IFrontUnitCostItem;
  if (primeMonth) {
    const [py, pm] = primeMonth.split('-').map(Number);
    item3 = makeItem(
      FRONT_STAGE_LABELS.phase3, 'phase3',
      stageWage(records, 'phase3', py, pm),
      sumStageQtyMonth({ qtyMap, records, stage: 'phase3', year: py, month: pm }),
      primeMonth,
    );
  } else {
    item3 = {
      label: FRONT_STAGE_LABELS.phase3,
      wage: 0,
      qty: 0,
      takeMonth: '',
      value: 0,
      missing: true,
    };
  }

  const items = [item1, item2, item3];

  // —— 第四项：采收成本（2026-09-27 迭代） ——
  // 采收成本 =（鲜菇采收计件 + 烘干包装计件）该月总工资 ÷ 该月总装袋产量（袋口径，与 Q1 同分母）
  const harvestWage = stageWage(records, 'harvest', year, month, dayFilter);
  const dryingWage = stageWage(records, 'drying', year, month, dayFilter);
  const harvestQty = sumStageQtyMonth({ qtyMap, records, stage: 'phase1', year, month });
  const item4: IFrontUnitCostItem = {
    label: '采收成本',
    wage: round2(harvestWage + dryingWage),
    qty: harvestQty,
    takeMonth: monthKey,
    value: harvestQty > 0 ? round2((harvestWage + dryingWage) / harvestQty) : 0,
    missing: !(harvestQty > 0),
  };
  items.push(item4);

  const total = round2(items.reduce((s, it) => s + it.value, 0));
  return { items, total, primeMonth };
}

// ==================================================================================
// 2026-11-11 改版：「人工成本计算」（原「前段成本」）
//
// 用户口径：
//   一、人工成本（默认值）= 总工资核算中「鹿茸菇生产部：X阶段」所有人员总工资之和
//       （含已离职但当月有工资的人员）——见 pages/TotalWagePage/stageLaborCost.ts；
//   二、装袋/采收成本 = 各阶段人工成本 ÷ 该阶段当月总产量：
//       第一阶段 → 鹿茸菇装袋产量（第一阶段计件，袋）
//       第二阶段 → 鹿茸菇接种产量（第二阶段计件，袋）
//       第三阶段 → 数字化管理-生育室管理：选定月份每个库房入库数量之和（袋）
//       第四阶段 → 本月已出库（烘干包装「下架机操作员」每日合计，袋）
//   三、切换「人工成本录入」后，用录入金额 ÷ 同一份当月总产量重新计算（分母不变）。
// ==================================================================================

/** 人工成本四阶段 key（与部门阶段名对应，非计件 stageKey） */
export type LaborStageKey = 'phase1' | 'phase2' | 'phase3' | 'phase4';

/** 四阶段展示顺序 */
export const LABOR_STAGE_KEYS: LaborStageKey[] = ['phase1', 'phase2', 'phase3', 'phase4'];

/** 四阶段名称 */
export const LABOR_STAGE_LABELS: Record<LaborStageKey, string> = {
  phase1: '第一阶段',
  phase2: '第二阶段',
  phase3: '第三阶段',
  phase4: '第四阶段',
};

/**
 * 四阶段对应的**部门阶段名**（= productionStageOf 的返回值，也是总工资核算的归口名）。
 * 与 LABOR_STAGE_LABELS 的区别：后者是界面序号文案（第一阶段），前者是部门后缀（一阶段）。
 */
export const LABOR_STAGE_DEPT_NAMES: Record<LaborStageKey, string> = {
  phase1: '一阶段',
  phase2: '二阶段',
  phase3: '三阶段',
  phase4: '四阶段',
};

/** 四阶段分母（当月总产量）来源文案 */
export const LABOR_STAGE_QTY_SOURCE: Record<LaborStageKey, string> = {
  phase1: '鹿茸菇装袋产量',
  phase2: '鹿茸菇接种产量',
  phase3: '生育室管理·当月库房入库总计',
  phase4: '本月已出库',
};

/** 人工成本录入的存储 key（人工成本录入模式下按阶段保存到 laborCost.departments） */
export const LABOR_STAGE_COST_KEY: Record<LaborStageKey, string> = {
  phase1: 'phase1',
  phase2: 'phase2',
  phase3: 'phase3',
  phase4: 'phase4',
};

/** 各阶段当月总产量（袋） */
export interface ILaborQtySources {
  phase1: number;
  phase2: number;
  phase3: number;
  phase4: number;
}

/**
 * 计算四阶段「当月总产量」（分母）。
 *
 * 分母口径与看板「生产数据统计」完全一致（第一阶段/第二阶段用 sumStageQtyMonth 按日兜底；
 * 第三阶段取生育室入库；第四阶段取烘干包装下架机每日合计），不引入新算法。
 */
export function calcLaborQtySources(
  snapshot: IStagePieceworkSnapshot,
  year: number,
  month: number,
): ILaborQtySources {
  const qtyMap = snapshot.defaultQuantities || {};
  const records = snapshot.stagePieceworkRecords || [];

  // 一/二阶段：与生产数据统计同源（每日默认产量优先，缺则按该日记录日总量兜底）
  const phase1 = sumStageQtyMonth({ qtyMap, records, stage: 'phase1', year, month });
  const phase2 = sumStageQtyMonth({ qtyMap, records, stage: 'phase2', year, month });

  // 三阶段：数字化管理-生育室管理「选定月份每个库房总计之和」
  const rooms = snapshot.roomCards?.rooms || [];
  const phase3 = sumRoomInStockBagsByMonth(rooms, year, month);

  // 四阶段：本月已出库 = 烘干包装「下架机操作员」当日合计（按日取一个共享值）
  const outbound = collectDryingOutboundDailyBags(
    records,
    (snapshot.positionPrices || {}) as Partial<StagePositionPrices>,
    year,
  );
  // 2026-12-27（12-26 报告 6.2 / 9.7）：出库日键已纳入年份（「年-月-日」），跨年数据同处一表也不会混算
  const monthPrefix = `${year}-${month}-`;
  let phase4 = 0;
  for (const [k, v] of outbound) {
    if (k.startsWith(monthPrefix)) phase4 += v;
  }

  return {
    phase1: round2(phase1),
    phase2: round2(phase2),
    phase3: round2(phase3),
    phase4: round2(phase4),
  };
}

/** 单阶段「装袋/采收成本」分项 */
export interface ILaborUnitCostItem {
  key: LaborStageKey;
  /** 第一阶段 / 第二阶段 / 第三阶段 / 第四阶段 */
  label: string;
  /** 分母来源文案（鹿茸菇装袋产量 …） */
  qtySource: string;
  /** 分子：人工成本（元） */
  wage: number;
  /** 分母：当月总产量（袋） */
  qty: number;
  /** wage / qty（元/袋，2 位）；分母 0 → 0 */
  value: number;
  /** 分母为 0（当月无产量）→ UI 显示 ⚠ */
  missing: boolean;
}

/** 「装袋/采收成本」结果 */
export interface ILaborUnitCostResult {
  items: ILaborUnitCostItem[];
  /** 四项之和（元/袋） */
  total: number;
}

/**
 * 装袋/采收成本 = 各阶段人工成本 ÷ 该阶段当月总产量。
 *
 * @param wages 各阶段人工成本（自动汇总 或 人工录入，调用方决定口径）
 * @param qtys  各阶段当月总产量（calcLaborQtySources）
 */
export function calcLaborUnitCosts(
  wages: Record<LaborStageKey, number>,
  qtys: ILaborQtySources,
): ILaborUnitCostResult {
  const items: ILaborUnitCostItem[] = LABOR_STAGE_KEYS.map((key) => {
    const wage = round2(wages[key] || 0);
    const qty = round2(qtys[key] || 0);
    return {
      key,
      label: LABOR_STAGE_LABELS[key],
      qtySource: LABOR_STAGE_QTY_SOURCE[key],
      wage,
      qty,
      value: qty > 0 ? round2(wage / qty) : 0,
      missing: !(qty > 0),
    };
  });
  const total = round2(items.reduce((s, it) => s + it.value, 0));
  return { items, total };
}
