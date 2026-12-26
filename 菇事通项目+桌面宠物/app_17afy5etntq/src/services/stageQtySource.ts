/**
 * 阶段产量取数兜底（看板取数兜底唯一实现点）
 *
 * 背景：前段（第一/二/三阶段）计件存在【两路】数据——
 *   1) 「每日默认产量」map（localStorage key `stage_piecework_default_quantities`，
 *      key 由 makeDefaultQuantityKey(stage, y, m, d) = `stage|y-m-d` 生成）；
 *   2) 「阶段计件记录」数组（`stage_piecework_records`，字段见 IStagePieceworkRecord）。
 *
 * 监测看板历史上只读「每日默认产量」求和，导致部分月份（如 phase2 仅 9 月个别日有默认
 * 产量）计件页有数据、看板却为 0。本模块提供统一兜底取数——**按日判定**：
 *   某阶段某日「每日默认产量」> 0 → 取该日默认产量；
 *   某阶段某日默认产量为 0/缺失 → 回退该日「计件记录日总量（袋口径）」。
 *
 * ⚠️ 为何「同日去重取一条」而非逐行相加（2026-09-20 修复）：
 *   9 月等月份的计件记录为【多人多行】结构——同一天的**日总量被重复挂在每个参与人
 *   头上**（例：phase2 9/8 有 6 行，每行 quantity 均 = 40,368，逐行相加得 242,208，
 *   而当日真实总量是 40,368）。逐行相加全月会膨胀 5 倍。实测证据：phase1/phase2/phase3
 *   三个阶段共 285 个有记录的天，**没有任何一天存在两个不同的 quantity 值**——即同日
 *   多行恒为「同一日总量重复」。因此记录侧按 `(stageKey, year, month, day)` 聚合，取该日
 *   **最大归一值**作为该日记录日总量（等价于「同日多行取一条」）。这也正是历史「整月判定」
 *   想躲避的污染问题的正解：整月判定会把 9/1、9/2… 等仅有计件记录、无默认产量的日子直接
 *   丢弃，从而把 9 月接种错误压成 40,368；按日判定 + 同日去重即可正确取到 704,928。
 *
 * 单位口径：计件记录可能以「袋 / 框」录入（1 框 = 12 袋）。
 *   - '袋' 直接计入；
 *   - '框' × BAGS_PER_BASKET 归一到「袋」后计入；
 *   - 其它单位（吨/kg/计时/架/箱）与「袋」无定义换算（见 stagePiecework.convertQuantity
 *     的透传约定），不混入「袋数」口径，跳过。
 *   调休（isOnLeave === true）行产量应为 0，显式跳过。
 *
 * 纯函数、无副作用；records 为全量数组（现有约 1430 行），月模式须单次遍历聚合，勿逐日 filter。
 */

import {
  makeDefaultQuantityKey,
  BAGS_PER_BASKET,
  type StageKey,
  type DefaultQuantityMap,
  type AnyStagePieceworkRecord,
} from '@/data/stagePiecework';

/** 某年某月天数 */
function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * 将单条阶段计件记录的产量归一到「袋」口径。
 *
 * - harvest 专用记录不含 quantity 字段（其产量在批次字段中），本函数对其返回 0；
 * - 调休行（isOnLeave）由调用方先行跳过，此处不重复判断；
 * - 仅 '袋' / '框' 参与归一，其它单位跳过（返回 0）。
 */
function recordQtyInBags(r: AnyStagePieceworkRecord): number {
  // IStagePieceworkRecord 含 quantity/unit；IHarvestRecord 无 quantity（产量在批次字段）
  const rec = r as unknown as { quantity?: number; unit?: string };
  const qty = Number(rec.quantity) || 0;
  if (qty <= 0) return 0;
  const unit = rec.unit;
  if (unit === '袋') return qty;
  if (unit === '框') return qty * BAGS_PER_BASKET;
  // 吨/kg/计时/架/箱：与「袋」无定义换算，不混入袋数口径
  return 0;
}

/**
 * 取某条记录对该日「记录日总量」的贡献值（袋口径）。
 *
 * 统一封装过滤 + 归一：非调休、stageKey/year/month 匹配、且为袋口径时返回其归一值，
 * 否则返回 0。供单日与整月两处聚合复用，保证口径一致。
 */
function recordDayContribution(
  r: AnyStagePieceworkRecord,
  stage: StageKey,
  year: number,
  month: number,
): number {
  if (r.stageKey !== stage) return 0;
  if (r.year !== year || r.month !== month) return 0;
  if (r.isOnLeave === true) return 0;
  return recordQtyInBags(r);
}

/**
 * 某阶段某日「计件记录」日总量（袋口径，同日多行取一条）。
 *
 * 过滤 stageKey/year/month/day 全等，跳过调休行，按 recordQtyInBags 归一到袋后
 * **取该日最大归一值**（同日多行恒为「同一日总量重复」，故等价于取一条），绝不逐行相加。
 * 单日调用直接全量遍历即可（月模式请改用 sumStageQtyMonth 的单次遍历实现）。
 * 仅供本模块 resolveStageDayQty 内部使用，非公共入口（故不 export）。
 */
function sumStageRecordsOfDay(
  records: AnyStagePieceworkRecord[],
  stage: StageKey,
  year: number,
  month: number,
  day: number,
): number {
  let max = 0;
  for (const r of records) {
    if (r.day !== day) continue;
    const bags = recordDayContribution(r, stage, year, month);
    if (bags > max) max = bags;
  }
  return max;
}

/**
 * 解析某阶段某日应读取的产量（袋）——按日判定。
 *
 * 该日默认产量 > 0 → 返回该日默认产量；
 * 该日默认产量为 0/缺失 → 返回该日计件记录日总量（袋口径兜底，同日多行取一条）。
 */
export function resolveStageDayQty(params: {
  qtyMap: DefaultQuantityMap;
  records: AnyStagePieceworkRecord[];
  stage: StageKey;
  year: number;
  month: number;
  day: number;
}): number {
  const { qtyMap, records, stage, year, month, day } = params;
  const def = qtyMap[makeDefaultQuantityKey(stage, year, month, day)];
  if (typeof def === 'number' && def > 0) return def;
  return sumStageRecordsOfDay(records, stage, year, month, day);
}

/**
 * 汇总某阶段某月产量（袋）——逐日判定。
 *
 * 先单次遍历 records 建 `Map<day, 该日记录日总量>`（同日多行去重取最大归一值），
 * 再逐日 resolve 求和：该日默认产量 > 0 取默认，否则回退当日记录日总量。
 * 单次遍历保证 O(记录数 + 天数) 的既有性能特性，不退化为「天数 × 全量 filter」。
 */
export function sumStageQtyMonth(params: {
  qtyMap: DefaultQuantityMap;
  records: AnyStagePieceworkRecord[];
  stage: StageKey;
  year: number;
  month: number;
}): number {
  const { qtyMap, records, stage, year, month } = params;
  const total = getDaysInMonth(year, month);

  // 单次遍历 records，按日聚合（袋口径）——同日多行取最大归一值（去重取一条）
  const dayRecordMap = new Map<number, number>();
  for (const r of records) {
    const bags = recordDayContribution(r, stage, year, month);
    if (bags <= 0) continue;
    const cur = dayRecordMap.get(r.day) || 0;
    if (bags > cur) dayRecordMap.set(r.day, bags);
  }

  // 逐日判定：默认产量优先，缺省回退记录日总量
  let sum = 0;
  for (let d = 1; d <= total; d++) {
    const def = qtyMap[makeDefaultQuantityKey(stage, year, month, d)];
    if (typeof def === 'number' && def > 0) {
      sum += def;
      continue;
    }
    sum += dayRecordMap.get(d) || 0;
  }
  return sum;
}
