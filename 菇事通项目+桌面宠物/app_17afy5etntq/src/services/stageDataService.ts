/**
 * 阶段数据服务层
 *
 * 封装各阶段 localStorage 数据的按日期存取逻辑，
 * 为 DashboardPage 看板分析提供统一的数据查询接口。
 *
 * 数据存储格式：{ [YYYY-MM-DD]: data }
 */

import { parseLocalDate, formatLocalDate } from '@/utils/dateParse';

// ============== 存储 Key 常量 ==============

const KEYS = {
  /** 第一阶段：原材料使用情况 */
  phase1RawMaterial: 'stage1_raw_material_data',
  /** 第一阶段：装袋称重记录 */
  phase1Bagging: 'stage1_bagging_weighing_data',
  /** 第二阶段：洁净区产量记录 */
  phase2CleanArea: 'stage2_clean_area_production_data',
  /** 第三阶段：产能信息记录 */
  phase3Production: 'stage3_production_info_data',
} as const;

// ============== 基础读写工具 ==============

/** 从 localStorage 读取按日期存储的数据 */
function loadByDate<T>(key: string): Record<string, T> {
  try {
    const saved = localStorage.getItem(key);
    if (saved) return JSON.parse(saved) as Record<string, T>;
  } catch { /* ignore */ }
  return {};
}

/** 按日期写入数据到 localStorage（任何本地写入都会使合并数据集缓存失效） */
function saveByDate<T>(key: string, date: string, data: T): void {
  try {
    const all = loadByDate<T>(key);
    all[date] = data;
    localStorage.setItem(key, JSON.stringify(all));
    invalidateMergedDatasetCache();
  } catch { /* ignore */ }
}

/** 将包含逗号、单位或空格的单元格文本转为数字 */
function toNumber(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const normalized = String(value)
    .replace(/,/g, '')
    .replace(/，/g, '')
    .trim();
  if (!normalized) return 0;
  const direct = Number(normalized);
  if (!isNaN(direct)) return direct;
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  if (!match) return 0;
  const parsed = Number(match[0]);
  return isNaN(parsed) ? 0 : parsed;
}

/** 从对象中按多个别名读取第一个非空值 */
function pickValue(source: Record<string, unknown>, aliases: string[]): unknown {
  for (const key of aliases) {
    const value = source[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

// ============== 第二阶段：洁净区产量数据 ==============

/** 洁净区产量数据结构 */
export interface CleanAreaData {
  coolingTotal?: string;
  experimentalBags?: string;
  remainingAfterInoculation?: string;
  scrappedBeforeInoculation?: string;
  scrappedAfterInoculation?: string;
  furnaceTotal?: string;
  furnaceOutputBags?: string;
  [key: string]: string | undefined;
}

/** 读取指定日期的洁净区产量数据 */
export function getCleanAreaData(dateStr: string): CleanAreaData {
  const all = loadByDate<CleanAreaData>(KEYS.phase2CleanArea);
  return all[dateStr] || {};
}

/** 保存指定日期的洁净区产量数据 */
export function setCleanAreaData(dateStr: string, data: CleanAreaData): void {
  saveByDate(KEYS.phase2CleanArea, dateStr, data);
}

/** 获取冷却产量（袋） */
export function getCoolingTotal(dateStr: string): number {
  const d = getCleanAreaData(dateStr);
  return toNumber(d.coolingTotal);
}

/** 获取昨日的冷却产量（袋） */
export function getYesterdayCoolingTotal(dateStr: string): number {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() - 1);
  return getCoolingTotal(formatLocalDate(d));
}

/** 获取当日损耗合计（实验袋+接种剩余+接种前报废+接种后报废） */
export function getDailyLoss(dateStr: string): number {
  const d = getCleanAreaData(dateStr);
  return (
    toNumber(d.experimentalBags) +
    toNumber(d.remainingAfterInoculation) +
    toNumber(d.scrappedBeforeInoculation) +
    toNumber(d.scrappedAfterInoculation)
  );
}

// ============== 第三阶段：产能信息数据 ==============

/** 产能信息数据结构 */
export interface Phase3Data {
  culture_moveCount?: string;
  scratch_count?: string;
  /** 入培养室数量（袋）— 看板日模式取数 */
  culture_roomEntryCount?: string;
  /** 生育室入库数量（袋）— 看板月模式优先读取月汇总 */
  growth_storageCount?: string;
  /** 装袋量（袋）— 从第三阶段历史文件缓存读取 */
  furnaceTotal?: string;
  [key: string]: string | undefined;
}

interface MonthSummaryData {
  phase2?: CleanAreaData;
  phase3?: Phase3Data;
}

/** 读取指定日期的第三阶段产能数据 */
export function getPhase3Data(dateStr: string): Phase3Data {
  const all = loadByDate<Phase3Data>(KEYS.phase3Production);
  return all[dateStr] || {};
}

/** 保存指定日期的第三阶段产能数据 */
export function setPhase3Data(dateStr: string, data: Phase3Data): void {
  saveByDate(KEYS.phase3Production, dateStr, data);
}

/** 获取搔菌数量（袋） */
export function getScratchCount(dateStr: string): number {
  const d = getPhase3Data(dateStr);
  return toNumber(d.scratch_count);
}

// ============== 第一阶段：装袋称重数据（保留兼容） ==============

/** 读取指定日期的装袋称重数据 */
export function getBaggingData(dateStr: string): { height: string; machines: { max: string; min: string; diff: string }[] }[] {
  const all = loadByDate<{ height: string; machines: { max: string; min: string; diff: string }[] }[]>(KEYS.phase1Bagging);
  return all[dateStr] || [];
}

// ============== 月份汇总工具 ==============

/** 获取指定月份的所有日期列表 */
export function getMonthDates(year: number, month: number): string[] {
  const days = new Date(year, month, 0).getDate();
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;
  return Array.from({ length: days }, (_, i) => `${monthStr}-${String(i + 1).padStart(2, '0')}`);
}

/** 汇总指定月份内每日某数值字段 */
export function sumMonthValue(
  year: number,
  month: number,
  getter: (dateStr: string) => number
): number {
  const dates = getMonthDates(year, month);
  let total = 0;
  for (const dateStr of dates) {
    total += getter(dateStr);
  }
  return total;
}

// ============== 合并数据集：Excel 历史数据 + localStorage 用户编辑 ==============

// ============== 合并数据集缓存 ==============
// buildMergedDataset 涉及多月 Excel 同步解析（重操作），必须缓存复用：
// - 命中条件：同 key（year/month/参数组合）且未超过 TTL
// - 失效：本服务任意 saveByDate 写入 / 产能缓存变更事件 / 跨标签页 storage 事件
const mergedDatasetCache = new Map<string, { dataset: MergedDataset; ts: number }>();
const MERGED_CACHE_TTL = 60_000;

/** 使合并数据集缓存全部失效（数据变更后调用，下次 buildMergedDataset 将重新构建） */
export function invalidateMergedDatasetCache(): void {
  mergedDatasetCache.clear();
}

// 模块加载时注册全局失效事件（仅浏览器环境）
if (typeof window !== 'undefined') {
  window.addEventListener('mogu-capacity-data-change', invalidateMergedDatasetCache);
  window.addEventListener('storage', invalidateMergedDatasetCache);
}

/**
 * 合并后的数据集类型
 * - phase2: 洁净区产量数据（冷却产量等）
 * - phase3: 第三阶段产能数据（搔菌数量等）
 */
export interface MergedDataset {
  /** dateStr → 合并后的洁净区产量数据 */
  phase2: Record<string, CleanAreaData>;
  /** dateStr → 合并后的第三阶段产能数据 */
  phase3: Record<string, Phase3Data>;
  /** YYYY-MM → 月汇总数据（优先用于未选定日期时的看板月模式） */
  monthSummary?: Record<string, MonthSummaryData>;
  /** YYYY-MM → 当前月份是否识别到可用子表/缓存数据 */
  availableMonths?: Record<string, boolean>;
  /** 数据来源标记：'excel'（仅Excel）、'local'（仅本地）、'merged'（合并） */
  source: 'excel' | 'local' | 'merged' | 'empty';
}

/**
 * 计算预计出菇量所需的源月份范围
 *
 * 预计出菇量逻辑：对当前月的每一天，向前推100天获取入培养室数量
 * 此外，第二阶段产能计算需要"昨日冷却产量"，月初1号的昨日属于上个月
 * 因此需要加载从100天前所在月份到当前月份的所有数据
 *
 * @param year 年份
 * @param month 月份
 * @returns 需要加载的月份列表 [{ year, month }]
 */
function getSourceMonths(year: number, month: number): { year: number; month: number }[] {
  const months: { year: number; month: number }[] = [];

  // 当前月起始日
  const targetStart = new Date(year, month - 1, 1);
  // 向前推100天（预计出菇量的回溯周期），使用日历算术避免毫秒换算的时区/DST 边界问题
  const sourceStart = new Date(year, month - 1, 1);
  sourceStart.setDate(sourceStart.getDate() - 100);

  // 遍历从 sourceStart 所在月到 targetStart 所在月的所有月份
  let current = new Date(sourceStart.getFullYear(), sourceStart.getMonth(), 1);
  const end = new Date(year, month - 1, 1);

  while (current <= end) {
    months.push({ year: current.getFullYear(), month: current.getMonth() + 1 });
    current.setMonth(current.getMonth() + 1);
  }

  return months;
}

/**
 * 为指定月份构建合并数据集
 *
 * 数据优先级：上传缓存数据 > Excel 历史数据 > localStorage 用户编辑数据
 * - 如果上传缓存有该日期的数据，以上传缓存为准
 * - 如果上传缓存无该日期数据，使用 Excel 数据覆盖本地编辑数据
 * - 如果两者都无，该日期不包含在结果中
 *
 * @param year 年份
 * @param month 月份
 * @param options.includeSourceMonths 是否加载源月份数据（100天前），用于预计出菇量计算
 * @returns 合并后的数据集
 */
export async function buildMergedDataset(
  year: number,
  month: number,
  options?: { includeSourceMonths?: boolean; allMonths?: boolean },
): Promise<MergedDataset> {
  const includeSourceMonths = options?.includeSourceMonths ?? false;
  const allMonths = options?.allMonths ?? false;

  // 0. 缓存命中检查（重复触发/定时刷新直接复用，避免主线程反复解析 Excel）
  const cacheKey = `${year}-${month}|src=${includeSourceMonths ? 1 : 0}|all=${allMonths ? 1 : 0}`;
  const cached = mergedDatasetCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < MERGED_CACHE_TTL) {
    return cached.dataset;
  }

  // 1. 读取 localStorage 中所有数据
  const localPhase2 = loadByDate<CleanAreaData>(KEYS.phase2CleanArea);
  const localPhase3 = loadByDate<Phase3Data>(KEYS.phase3Production);

  // 2. 确定需要加载的月份范围
  const monthsToLoad = allMonths
    ? Array.from({ length: 12 }, (_, i) => ({ year, month: i + 1 }))
    : includeSourceMonths
      ? getSourceMonths(year, month)
      : [{ year, month }];

  // 构建月份前缀集合（YYYY-MM）
  const monthPrefixes = new Set<string>();
  monthsToLoad.forEach(({ year: y, month: m }) => {
    monthPrefixes.add(`${y}-${String(m).padStart(2, '0')}`);
  });

  // 筛选所需月份的 localStorage 数据
  const localPhase2Filtered: Record<string, CleanAreaData> = {};
  Object.keys(localPhase2).forEach((dateStr) => {
    const prefix = dateStr.substring(0, 7); // YYYY-MM
    if (monthPrefixes.has(prefix)) {
      localPhase2Filtered[dateStr] = localPhase2[dateStr];
    }
  });
  const localPhase3Filtered: Record<string, Phase3Data> = {};
  Object.keys(localPhase3).forEach((dateStr) => {
    const prefix = dateStr.substring(0, 7);
    if (monthPrefixes.has(prefix)) {
      localPhase3Filtered[dateStr] = localPhase3[dateStr];
    }
  });
  const availableMonths: Record<string, boolean> = {};
  [...Object.keys(localPhase2Filtered), ...Object.keys(localPhase3Filtered)].forEach((dateStr) => {
    const monthKey = dateStr.substring(0, 7);
    if (monthPrefixes.has(monthKey)) availableMonths[monthKey] = true;
  });

  // 3. 尝试从 Excel 历史文件批量读取所需月份的数据
  //    phase2 Excel → 第二阶段数据（冷却产量等）
  //    phase3 Excel → 第三阶段数据（装袋量、搔菌数量等）
  let excelDataPhase2: Record<string, Record<string, string>> = {};
  let excelDataPhase3: Record<string, Record<string, string>> = {};
  const excelMonthSummaryPhase2: Record<string, CleanAreaData> = {};
  const excelMonthSummaryPhase3: Record<string, Phase3Data> = {};
  let hasExcel = false;
  try {
    const { readSummaryBatchForMonth } = await import('./excelHistory');
    const { getFileForYear } = await import('./multiYearFileService');

    // 并行读取 phase2 和 phase3 Excel 数据
    // 多年文件支持：按年份查找对应的文件覆盖
    const [excelResultsPhase2, excelResultsPhase3] = await Promise.all([
      Promise.all(
        monthsToLoad.map(({ year: y, month: m }) => {
          const fileOverride = getFileForYear(y) ?? undefined;
          return readSummaryBatchForMonth(y, m, 'phase2', fileOverride).catch(() => null);
        }),
      ),
      Promise.all(
        monthsToLoad.map(({ year: y, month: m }) => {
          const fileOverride = getFileForYear(y) ?? undefined;
          return readSummaryBatchForMonth(y, m, 'phase3', fileOverride).catch(() => null);
        }),
      ),
    ]);

    excelResultsPhase2.forEach((result, index) => {
      const { year: resultYear, month: resultMonth } = monthsToLoad[index];
      const monthKey = `${resultYear}-${String(resultMonth).padStart(2, '0')}`;
      if (result?.success && result.data) {
        Object.assign(excelDataPhase2, result.data);
        availableMonths[monthKey] = true;
      }
      if (result?.success && result.monthlySummary) {
        const data = result.monthlySummary as CleanAreaData;
        excelMonthSummaryPhase2[monthKey] = data;
        availableMonths[monthKey] = true;
      }
    });
    excelResultsPhase3.forEach((result, index) => {
      const { year: resultYear, month: resultMonth } = monthsToLoad[index];
      const monthKey = `${resultYear}-${String(resultMonth).padStart(2, '0')}`;
      if (result?.success && result.data) {
        Object.assign(excelDataPhase3, result.data);
        availableMonths[monthKey] = true;
      }
      if (result?.success && result.monthlySummary) {
        const data = result.monthlySummary as Phase3Data;
        excelMonthSummaryPhase3[monthKey] = data;
        availableMonths[monthKey] = true;
      }
    });
    hasExcel =
      Object.keys(excelDataPhase2).length > 0 ||
      Object.keys(excelDataPhase3).length > 0 ||
      Object.keys(excelMonthSummaryPhase2).length > 0 ||
      Object.keys(excelMonthSummaryPhase3).length > 0;
  } catch { /* Excel 读取失败时静默降级到仅使用 localStorage */ }

  // 4. 读取产能缓存数据（从上传文件动态识别并缓存的内容）
  //    优先级：localStorage 用户编辑 > 产能缓存 > Excel 历史数据
  let hasCapacityCache = false;
  const capacityPhase2: Record<string, CleanAreaData> = {};
  const capacityPhase3: Record<string, Phase3Data> = {};
  const capacityMonthSummaryPhase2: Record<string, CleanAreaData> = {};
  const capacityMonthSummaryPhase3: Record<string, Phase3Data> = {};
  try {
    const { getCapacityDataByMonth } = await import('./capacityCache');
    for (const { year: y, month: m } of monthsToLoad) {
      const monthKey = `${y}-${String(m).padStart(2, '0')}`;
      const cleanAreaCache = getCapacityDataByMonth('clean_area', y, m);
      Object.entries(cleanAreaCache).forEach(([dateStr, entry]) => {
        const data = entry.data as Record<string, unknown>;
        if (data && typeof data === 'object') {
          const cleanAreaData: Partial<CleanAreaData> = {};
          const coolingTotal = pickValue(data, ['coolingTotal', 'cooling_total', '接种数量', '冷却产量', '冷却产量-数量']);
          const experimentalBags = pickValue(data, ['experimentalBags', 'experimental_bags', '检测数量', '实验袋数量']);
          const remainingAfterInoculation = pickValue(data, ['remainingAfterInoculation', 'remaining_after_inoculation', '接种剩余袋数量']);
          const scrappedBeforeInoculation = pickValue(data, ['scrappedBeforeInoculation', 'scrapped_before_inoculation', '接种前报废袋数量']);
          const scrappedAfterInoculation = pickValue(data, ['scrappedAfterInoculation', 'scrapped_after_inoculation', '接种后报废袋数量']);
          const furnaceTotal = pickValue(data, ['furnaceTotal', 'furnace_total', 'furnaceOutputBags', '装袋量', '装袋数量', '装袋量（袋）', '装袋量(袋)', '装袋', '灭菌量', '出炉量', '出炉产量', '出炉产量-数量']);
          if (coolingTotal !== undefined) cleanAreaData.coolingTotal = String(coolingTotal);
          if (experimentalBags !== undefined) cleanAreaData.experimentalBags = String(experimentalBags);
          if (remainingAfterInoculation !== undefined) cleanAreaData.remainingAfterInoculation = String(remainingAfterInoculation);
          if (scrappedBeforeInoculation !== undefined) cleanAreaData.scrappedBeforeInoculation = String(scrappedBeforeInoculation);
          if (scrappedAfterInoculation !== undefined) cleanAreaData.scrappedAfterInoculation = String(scrappedAfterInoculation);
          if (furnaceTotal !== undefined) cleanAreaData.furnaceTotal = String(furnaceTotal);
          if (Object.keys(cleanAreaData).length > 0) {
            const isMonthSummary = dateStr === monthKey || /summary|月汇总|汇总|合计|总计/i.test(dateStr);
            if (isMonthSummary) {
              capacityMonthSummaryPhase2[monthKey] = cleanAreaData as CleanAreaData;
            } else {
              capacityPhase2[dateStr] = cleanAreaData as CleanAreaData;
            }
            hasCapacityCache = true;
            availableMonths[monthKey] = true;
          }
        }
      });

      const phase3Cache = getCapacityDataByMonth('phase3_production', y, m);
      Object.entries(phase3Cache).forEach(([dateStr, entry]) => {
        const data = entry.data as Record<string, unknown>;
        if (data && typeof data === 'object') {
          const phase3Data: Partial<Phase3Data> = {};
          // 映射产能缓存中的字段到 Phase3Data。兼容上传识别、历史 Excel 与中文表头缓存。
          const furnaceTotal = pickValue(data, ['furnaceTotal', 'furnace_total', 'baggingCount', 'bagging_count', '装袋量', '装袋数量', '装袋量（袋）', '装袋量(袋)', '装袋', '出炉量', '出炉']);
          const scratchCount = pickValue(data, ['scratch_count', 'scratchCount', 'scratchingCount', '搔菌数量', '搔菌']);
          const cultureRoomEntry = pickValue(data, ['culture_roomEntryCount', 'cultureRoomEntryCount', 'culture_room_entry_count', 'roomEntryCount', '入培养室数量', '入培养室']);
          const growthStorage = pickValue(data, ['growth_storageCount', 'growthStorageCount', 'growth_storage_count', 'storageCount', '入库数量', '生育室入库']);
          const cultureMove = pickValue(data, ['culture_moveCount', 'cultureMoveCount', 'culture_move_count', '培养室移库数量', '移库数量']);
          if (furnaceTotal !== undefined) phase3Data.furnaceTotal = String(furnaceTotal);
          if (scratchCount !== undefined) phase3Data.scratch_count = String(scratchCount);
          if (cultureRoomEntry !== undefined) phase3Data.culture_roomEntryCount = String(cultureRoomEntry);
          if (growthStorage !== undefined) phase3Data.growth_storageCount = String(growthStorage);
          if (cultureMove !== undefined) phase3Data.culture_moveCount = String(cultureMove);
          if (Object.keys(phase3Data).length > 0) {
            const isMonthSummary = dateStr === monthKey || /summary|月汇总|汇总|合计|总计/i.test(dateStr);
            if (isMonthSummary) {
              capacityMonthSummaryPhase3[monthKey] = phase3Data as Phase3Data;
            } else {
              capacityPhase3[dateStr] = phase3Data as Phase3Data;
            }
            hasCapacityCache = true;
            availableMonths[monthKey] = true;
          }
        }
      });
    }
  } catch { /* 产能缓存读取失败时静默降级 */ }

  // 5. 合并数据
  const mergedPhase2: Record<string, CleanAreaData> = {};
  const mergedPhase3: Record<string, Phase3Data> = {};

  // 收集所有日期键（包含产能缓存的日期）
  const allDates = new Set<string>([
    ...Object.keys(localPhase2Filtered),
    ...Object.keys(localPhase3Filtered),
    ...Object.keys(excelDataPhase2),
    ...Object.keys(excelDataPhase3),
    ...Object.keys(capacityPhase2),
    ...Object.keys(capacityPhase3),
  ]);

  allDates.forEach((dateStr) => {
    const excel2 = excelDataPhase2[dateStr] || {};
    const excel3 = excelDataPhase3[dateStr] || {};
    const local2 = localPhase2Filtered[dateStr] || {};
    const local3 = localPhase3Filtered[dateStr] || {};
    const capacity2 = capacityPhase2[dateStr] || {};
    const capacity3 = capacityPhase3[dateStr] || {};

    // 合并第二阶段数据：localStorage 为底 → Excel 覆盖 → 上传缓存覆盖
    const merged2: CleanAreaData = { ...local2 };
    (Object.keys(excel2) as (keyof CleanAreaData)[]).forEach((key) => {
      const val = excel2[key];
      if (val !== undefined && val !== '') {
        merged2[key] = val;
      }
    });
    (Object.keys(capacity2) as (keyof CleanAreaData)[]).forEach((key) => {
      const val = capacity2[key];
      if (val !== undefined && val !== '') {
        merged2[key] = val;
      }
    });
    if (Object.keys(merged2).length > 0) {
      mergedPhase2[dateStr] = merged2;
    }

    // 合并第三阶段数据：localStorage 为底 → Excel 覆盖 → 上传缓存覆盖
    const merged3: Phase3Data = { ...local3 };
    (Object.keys(excel3) as (keyof Phase3Data)[]).forEach((key) => {
      const val = excel3[key];
      if (val !== undefined && val !== '') {
        merged3[key] = val;
      }
    });
    (Object.keys(capacity3) as (keyof Phase3Data)[]).forEach((key) => {
      const val = capacity3[key];
      if (val !== undefined && val !== '') {
        merged3[key] = val;
      }
    });
    if (Object.keys(merged3).length > 0) {
      mergedPhase3[dateStr] = merged3;
    }
  });

  const monthSummary: Record<string, MonthSummaryData> = {};
  const applyNonEmpty = <T extends Record<string, string | undefined>>(target: T, sourceData: T | undefined) => {
    if (!sourceData) return;
    (Object.keys(sourceData) as (keyof T)[]).forEach((key) => {
      const val = sourceData[key];
      if (val !== undefined && val !== '') target[key] = val;
    });
  };
  monthsToLoad.forEach(({ year: y, month: m }) => {
    const monthKey = `${y}-${String(m).padStart(2, '0')}`;
    const phase2Summary: CleanAreaData = {};
    const phase3Summary: Phase3Data = {};
    applyNonEmpty(phase2Summary, excelMonthSummaryPhase2[monthKey]);
    applyNonEmpty(phase2Summary, capacityMonthSummaryPhase2[monthKey]);
    applyNonEmpty(phase3Summary, excelMonthSummaryPhase3[monthKey]);
    applyNonEmpty(phase3Summary, capacityMonthSummaryPhase3[monthKey]);
    if (Object.keys(phase2Summary).length > 0 || Object.keys(phase3Summary).length > 0) {
      monthSummary[monthKey] = {};
      if (Object.keys(phase2Summary).length > 0) monthSummary[monthKey].phase2 = phase2Summary;
      if (Object.keys(phase3Summary).length > 0) monthSummary[monthKey].phase3 = phase3Summary;
      availableMonths[monthKey] = true;
    }
  });

  // 判断数据来源
  const hasLocal =
    Object.keys(localPhase2Filtered).length > 0 || Object.keys(localPhase3Filtered).length > 0;
  let source: MergedDataset['source'] = 'empty';
  if (hasExcel || hasCapacityCache) {
    source = hasLocal ? 'merged' : 'excel'; // 产能缓存归入 excel 类别（非用户编辑）
  } else if (hasLocal) {
    source = 'local';
  }

  const dataset: MergedDataset = { phase2: mergedPhase2, phase3: mergedPhase3, monthSummary, availableMonths, source };
  mergedDatasetCache.set(cacheKey, { dataset, ts: Date.now() });
  return dataset;
}

// ============== 基于合并数据集的查询函数 ==============

function monthKeyOf(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function hasCellValue(source: Record<string, unknown> | undefined, key: string): boolean {
  if (!source) return false;
  const value = source[key];
  return value !== undefined && value !== null && value !== '';
}

function pickNumberWithPresence(
  primary: Record<string, unknown> | undefined,
  secondary: Record<string, unknown> | undefined,
  key: string,
): { found: boolean; value: number } {
  if (hasCellValue(primary, key)) return { found: true, value: toNumber(primary?.[key]) };
  if (hasCellValue(secondary, key)) return { found: true, value: toNumber(secondary?.[key]) };
  return { found: false, value: 0 };
}

export function hasDatasetMonthData(dataset: MergedDataset, year: number, month: number): boolean {
  const monthKey = monthKeyOf(year, month);
  if (dataset.availableMonths?.[monthKey]) return true;
  return Object.keys(dataset.phase2).some((dateStr) => dateStr.startsWith(monthKey)) ||
    Object.keys(dataset.phase3).some((dateStr) => dateStr.startsWith(monthKey)) ||
    !!dataset.monthSummary?.[monthKey];
}

/**
 * 从合并数据集中获取指定日期的冷却产量（袋）
 */
export function getCoolingTotalFromDataset(dataset: MergedDataset, dateStr: string): number {
  const d = dataset.phase2[dateStr] || {};
  return toNumber(d.coolingTotal);
}

/**
 * 从合并数据集中获取指定日期的装袋量（袋）
 * 装袋量字段（furnaceTotal）存在于汇总表中，由 phase2 scope 的 Excel 读取
 * 数据优先级：phase3 数据集 > phase2 数据集（汇总表中的装袋量列）
 */
export function getFurnaceTotalFromDataset(dataset: MergedDataset, dateStr: string): number {
  return getFurnaceTotalValueFromDataset(dataset, dateStr) ?? 0;
}

export function getFurnaceTotalValueFromDataset(dataset: MergedDataset, dateStr: string): number | null {
  const d3 = dataset.phase3[dateStr] || {};
  const d2 = dataset.phase2[dateStr] || {};
  const picked = pickNumberWithPresence(d3, d2, 'furnaceTotal');
  return picked.found ? picked.value : null;
}

export function getMonthFurnaceTotalFromDataset(dataset: MergedDataset, year: number, month: number): number | null {
  if (!hasDatasetMonthData(dataset, year, month)) return null;

  // 月度装袋量 = 每日装袋量的总和
  let total = 0;
  let found = false;
  for (const dateStr of getMonthDates(year, month)) {
    const d3 = dataset.phase3[dateStr] || {};
    const d2 = dataset.phase2[dateStr] || {};
    const picked = pickNumberWithPresence(d3, d2, 'furnaceTotal');
    if (picked.found) {
      found = true;
      total += picked.value;
    }
  }
  if (found) return total;

  // 兜底：无每日数据时使用月汇总
  const monthKey = monthKeyOf(year, month);
  const summary = dataset.monthSummary?.[monthKey];
  const summaryPicked = pickNumberWithPresence(summary?.phase3, summary?.phase2, 'furnaceTotal');
  return summaryPicked.found ? summaryPicked.value : null;
}

/**
 * 从合并数据集中获取昨日的冷却产量（袋）
 */
export function getYesterdayCoolingFromDataset(dataset: MergedDataset, dateStr: string): number {
  const d = parseLocalDate(dateStr);
  d.setDate(d.getDate() - 1);
  return getCoolingTotalFromDataset(dataset, formatLocalDate(d));
}

/**
 * 从合并数据集中获取当日损耗合计
 */
export function getDailyLossFromDataset(dataset: MergedDataset, dateStr: string): number {
  const d = dataset.phase2[dateStr] || {};
  return (
    toNumber(d.experimentalBags) +
    toNumber(d.remainingAfterInoculation) +
    toNumber(d.scrappedBeforeInoculation) +
    toNumber(d.scrappedAfterInoculation)
  );
}

/**
 * 从合并数据集中获取搔菌数量（袋）
 * scratch_count 字段在汇总表和第三阶段产能信息表中都可能存在
 * 数据优先级：phase3 数据集 > phase2 数据集（汇总表）
 */
export function getScratchCountFromDataset(dataset: MergedDataset, dateStr: string): number {
  const d3 = dataset.phase3[dateStr] || {};
  const d2 = dataset.phase2[dateStr] || {};
  return pickNumberWithPresence(d3, d2, 'scratch_count').value;
}

/**
 * 从合并数据集中获取搔菌数量（第四阶段 - 日模式）
 */
export function getScratchCountValueFromDataset(dataset: MergedDataset, dateStr: string): number | null {
  const d3 = dataset.phase3[dateStr] || {};
  const d2 = dataset.phase2[dateStr] || {};
  const picked = pickNumberWithPresence(d3, d2, 'scratch_count');
  return picked.found ? picked.value : null;
}

/**
 * 月度搔菌数量 = 每日搔菌数量的总和（第四阶段）
 */
export function getMonthScratchCountFromDataset(dataset: MergedDataset, year: number, month: number): number | null {
  if (!hasDatasetMonthData(dataset, year, month)) return null;

  let total = 0;
  let found = false;
  for (const dateStr of getMonthDates(year, month)) {
    const d3 = dataset.phase3[dateStr] || {};
    const d2 = dataset.phase2[dateStr] || {};
    const picked = pickNumberWithPresence(d3, d2, 'scratch_count');
    if (picked.found) {
      found = true;
      total += picked.value;
    }
  }
  if (found) return total;

  const monthKey = monthKeyOf(year, month);
  const summary = dataset.monthSummary?.[monthKey];
  const summaryPicked = pickNumberWithPresence(summary?.phase3, summary?.phase2, 'scratch_count');
  return summaryPicked.found ? summaryPicked.value : null;
}

/**
 * 从合并数据集中获取入培养室数量（日模式使用）
 */
export function getCultureRoomEntryCountFromDataset(dataset: MergedDataset, dateStr: string): number {
  return getCultureRoomEntryCountValueFromDataset(dataset, dateStr) ?? 0;
}

export function getCultureRoomEntryCountValueFromDataset(dataset: MergedDataset, dateStr: string): number | null {
  const d3 = dataset.phase3[dateStr] || {};
  const d2 = dataset.phase2[dateStr] || {};
  const picked = pickNumberWithPresence(d3, d2, 'culture_roomEntryCount');
  return picked.found ? picked.value : null;
}

/**
 * 兼容旧入口：历史逻辑中的“入培养室数量”
 */
export function getStorageCountFromDataset(dataset: MergedDataset, dateStr: string): number {
  return getCultureRoomEntryCountFromDataset(dataset, dateStr);
}

/**
 * 从合并数据集中获取生育室入库数量（日模式使用）
 */
export function getGrowthStorageCountFromDataset(dataset: MergedDataset, dateStr: string): number {
  return getGrowthStorageCountValueFromDataset(dataset, dateStr) ?? 0;
}

export function getGrowthStorageCountValueFromDataset(dataset: MergedDataset, dateStr: string): number | null {
  const d3 = dataset.phase3[dateStr] || {};
  const d2 = dataset.phase2[dateStr] || {};
  const picked = pickNumberWithPresence(d3, d2, 'growth_storageCount');
  return picked.found ? picked.value : null;
}

/**
 * 从合并数据集中获取生育室入库数量（月模式优先读“月汇总-入库数量”）
 */
export function getMonthGrowthStorageCountFromDataset(dataset: MergedDataset, year: number, month: number): number | null {
  if (!hasDatasetMonthData(dataset, year, month)) return null;

  // 月度生育室入库 = 每日入库数量的总和
  let total = 0;
  let found = false;
  for (const dateStr of getMonthDates(year, month)) {
    const d3 = dataset.phase3[dateStr] || {};
    const d2 = dataset.phase2[dateStr] || {};
    const picked = pickNumberWithPresence(d3, d2, 'growth_storageCount');
    if (picked.found) {
      found = true;
      total += picked.value;
    }
  }
  if (found) return total;

  // 兜底：无每日数据时使用月汇总
  const monthKey = monthKeyOf(year, month);
  const summary = dataset.monthSummary?.[monthKey];
  const summaryPicked = pickNumberWithPresence(summary?.phase3, summary?.phase2, 'growth_storageCount');
  return summaryPicked.found ? summaryPicked.value : null;
}

/**
 * 月度有效产量 = 每日入培养室数量的总和
 * 仅读取 culture_roomEntryCount 字段，不回退到 growth_storageCount
 */
export function getMonthCultureRoomEntryCountFromDataset(dataset: MergedDataset, year: number, month: number): number | null {
  if (!hasDatasetMonthData(dataset, year, month)) return null;

  // 月度有效产量 = 每日入培养室数量的总和
  let total = 0;
  let found = false;
  for (const dateStr of getMonthDates(year, month)) {
    const d3 = dataset.phase3[dateStr] || {};
    const d2 = dataset.phase2[dateStr] || {};
    const picked = pickNumberWithPresence(d3, d2, 'culture_roomEntryCount');
    if (picked.found) {
      found = true;
      total += picked.value;
    }
  }
  if (found) return total;

  // 兜底：无每日数据时使用月汇总
  const monthKey = monthKeyOf(year, month);
  const summary = dataset.monthSummary?.[monthKey];
  const summaryPicked = pickNumberWithPresence(summary?.phase3, summary?.phase2, 'culture_roomEntryCount');
  return summaryPicked.found ? summaryPicked.value : null;
}

/**
 * 兼容旧入口：月模式默认表示入培养室数量，优先读取“月汇总-入培养室数量”。
 * @deprecated 请使用 getMonthCultureRoomEntryCountFromDataset
 */
export function getMonthStorageCountFromDataset(dataset: MergedDataset, year: number, month: number): number | null {
  return getMonthCultureRoomEntryCountFromDataset(dataset, year, month);
}
