/**
 * 产能数据缓存服务
 *
 * 将上传文件动态识别的产能内容缓存至 localStorage，
 * 便于看板分析和实时调用。
 *
 * 数据存储格式：
 *   {
 *     [dataType]: {
 *       [dateStr]: {
 *         data: any,
 *         source: string,
 *         cachedAt: string
 *       }
 *     }
 *   }
 *
 * 支持的数据类型：
 *   - bagging_weighing   — 装袋称重记录
 *   - raw_material        — 原材料使用情况
 *   - mixing_record       — 搅拌记录
 *   - sterilization       — 灭菌记录
 *   - clean_area          — 洁净区产量
 *   - phase3_production   — 第三阶段产能信息
 */

import { enqueueSync } from './dataSyncService';

/** 缓存存储 key */
const CAPACITY_CACHE_KEY = 'mogu_capacity_cache';

/** 缓存数据类型 */
export type CapacityDataType =
  | 'bagging_weighing'
  | 'raw_material'
  | 'mixing_record'
  | 'sterilization'
  | 'clean_area'
  | 'phase3_production'
  | string; // 允许自定义类型

/** 单条缓存记录 */
export interface CapacityCacheEntry {
  /** 数据内容 */
  data: unknown;
  /** 数据来源（文件名/OCR/手动输入等） */
  source: string;
  /** 缓存时间 */
  cachedAt: string;
}

/** 缓存结构：dataType → dateStr → entry */
type CacheStore = Record<string, Record<string, CapacityCacheEntry>>;

/** 加载缓存 */
function loadCache(): CacheStore {
  try {
    const saved = localStorage.getItem(CAPACITY_CACHE_KEY);
    if (saved) return JSON.parse(saved) as CacheStore;
  } catch { /* ignore */ }
  return {};
}

/** 保存缓存 */
function saveCache(cache: CacheStore): void {
  try {
    localStorage.setItem(CAPACITY_CACHE_KEY, JSON.stringify(cache));
    window.dispatchEvent(new CustomEvent('mogu-capacity-data-change'));
  } catch { /* ignore */ }
}

/**
 * 缓存产能数据
 * @param dataType 数据类型
 * @param dateStr 日期（YYYY-MM-DD）
 * @param data 数据内容
 * @param source 数据来源
 */
export function cacheCapacityData(
  dataType: CapacityDataType,
  dateStr: string,
  data: unknown,
  source: string = 'file_upload',
): void {
  const cache = loadCache();
  if (!cache[dataType]) cache[dataType] = {};
  cache[dataType][dateStr] = {
    data,
    source,
    cachedAt: new Date().toISOString(),
  };
  saveCache(cache);

  // 加入同步队列，上传到服务器
  enqueueSync(`capacity_${dataType}`, { dateStr, data, source });
}

/**
 * 批量缓存产能数据
 * @param dataType 数据类型
 * @param entries 日期到数据的映射
 * @param source 数据来源
 */
export function cacheCapacityBatch(
  dataType: CapacityDataType,
  entries: Record<string, unknown>,
  source: string = 'file_upload',
): void {
  const cache = loadCache();
  if (!cache[dataType]) cache[dataType] = {};

  const syncItems: { data_type: string; payload: unknown }[] = [];
  const now = new Date().toISOString();

  Object.entries(entries).forEach(([dateStr, data]) => {
    cache[dataType][dateStr] = { data, source, cachedAt: now };
    syncItems.push({
      data_type: `capacity_${dataType}`,
      payload: { dateStr, data, source },
    });
  });

  saveCache(cache);
  enqueueSync(`capacity_${dataType}_batch`, syncItems);
}

/**
 * 获取指定日期的缓存数据
 * @param dataType 数据类型
 * @param dateStr 日期（YYYY-MM-DD）
 * @returns 缓存记录，不存在返回 null
 */
export function getCapacityData(
  dataType: CapacityDataType,
  dateStr: string,
): CapacityCacheEntry | null {
  const cache = loadCache();
  return cache[dataType]?.[dateStr] || null;
}

/**
 * 获取指定数据类型在指定月份的所有缓存数据
 * @param dataType 数据类型
 * @param year 年份
 * @param month 月份
 * @returns 日期到缓存记录的映射
 */
export function getCapacityDataByMonth(
  dataType: CapacityDataType,
  year: number,
  month: number,
): Record<string, CapacityCacheEntry> {
  const cache = loadCache();
  const typeCache = cache[dataType] || {};
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;

  const result: Record<string, CapacityCacheEntry> = {};
  Object.keys(typeCache).forEach((dateStr) => {
    if (dateStr.startsWith(monthPrefix)) {
      result[dateStr] = typeCache[dateStr];
    }
  });
  return result;
}

/**
 * 获取指定数据类型的所有缓存数据
 * @param dataType 数据类型
 * @returns 日期到缓存记录的映射
 */
export function getAllCapacityData(
  dataType: CapacityDataType,
): Record<string, CapacityCacheEntry> {
  const cache = loadCache();
  return cache[dataType] || {};
}

/**
 * 清除指定数据类型的缓存
 * @param dataType 数据类型（不传则清除所有）
 */
export function clearCapacityCache(dataType?: CapacityDataType): void {
  const cache = loadCache();
  if (dataType) {
    delete cache[dataType];
  } else {
    Object.keys(cache).forEach((key) => delete cache[key]);
  }
  saveCache(cache);
}

/**
 * 获取缓存统计信息
 */
export function getCapacityCacheStats(): {
  totalTypes: number;
  totalEntries: number;
  byType: Record<string, number>;
} {
  const cache = loadCache();
  const byType: Record<string, number> = {};
  let totalEntries = 0;

  Object.entries(cache).forEach(([type, entries]) => {
    const count = Object.keys(entries).length;
    byType[type] = count;
    totalEntries += count;
  });

  return {
    totalTypes: Object.keys(cache).length,
    totalEntries,
    byType,
  };
}

/**
 * 从缓存中汇总指定月份的装袋量（袋）
 *
 * 逻辑：
 * 1. 先从 phase3_production 缓存中查找 furnaceTotal 字段
 * 2. 如果找不到，从 bagging_weighing 缓存中查找
 * 3. 返回所有日期的合计
 *
 * @param year 年份
 * @param month 月份
 * @returns 装袋量合计
 */
export function getBaggingTotalFromCache(year: number, month: number): number {
  let total = 0;
  const days = new Date(year, month, 0).getDate();
  const monthStr = `${year}-${String(month).padStart(2, '0')}`;

  for (let d = 1; d <= days; d++) {
    const dateStr = `${monthStr}-${String(d).padStart(2, '0')}`;

    // 优先从 phase3_production 缓存读取 furnaceTotal
    const phase3Entry = getCapacityData('phase3_production', dateStr);
    if (phase3Entry?.data) {
      const data = phase3Entry.data as Record<string, unknown>;
      const furnaceTotal = Number(data.furnaceTotal || data.furnace_total || '0');
      if (!isNaN(furnaceTotal) && furnaceTotal > 0) {
        total += furnaceTotal;
        continue;
      }
    }

    // 回退：从 bagging_weighing 缓存读取
    const baggingEntry = getCapacityData('bagging_weighing', dateStr);
    if (baggingEntry?.data) {
      const data = baggingEntry.data as Record<string, unknown>;
      // 尝试多种字段名
      const baggingCount = Number(
        data.baggingCount || data.bagging_count || data.totalBags || data.total_bags || '0'
      );
      if (!isNaN(baggingCount) && baggingCount > 0) {
        total += baggingCount;
      }
    }
  }

  return total;
}
