/**
 * 数据核对共享服务
 *
 * 核对逻辑：左侧「成品入库」（真实录入数据，FinishedProductStorage 写入）
 * vs 右侧「员工产能计件」（pieceworkRecords 按生育室汇总）。
 *
 * 编号规则（编号设置 numberConfig）：
 *  - 成品入库使用「库房号」warehouseNumber
 *  - 员工计件使用「生育室号」roomNumber
 *  - 两者通过 numberConfig.pairs（库房号-生育室号关联对）映射后比对
 */

import {
  calcDailyOutput,
  type IFinishedProductRecord,
  type IPieceworkRecord,
  type IMushroomConfig,
  type INumberConfig,
} from '@/data/personnel';
import { normalizeDateStr } from '@/utils/dateParse';

/** 成品入库真实数据 localStorage key（与 FinishedProductStorage 一致） */
export const FINISHED_PRODUCT_STORAGE_KEY = 'finished_product_storage_data';

/** 读取成品入库真实数据 */
export function loadFinishedProductRecords(): IFinishedProductRecord[] {
  try {
    const raw = localStorage.getItem(FINISHED_PRODUCT_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr as IFinishedProductRecord[];
    }
  } catch { /* ignore */ }
  return [];
}

/** 单个字段比对结果 */
export interface IFieldCompareResult {
  label: string;
  leftValue: string | number;
  rightValue: string | number;
  isMatch: boolean;
}

/** 单个房间核对结果 */
export interface IRoomCompareResult {
  /** 库房号（比对主键） */
  warehouseNumber: string;
  fields: IFieldCompareResult[];
  totalMatch: boolean;
}

/**
 * 提取字符串中首个数字序列（/\d+/ 首个匹配）的数值；无数字返回 null。
 * 例：'1号仓'→1、'01室'→1、'12号仓'→12、'3-1号仓'→3（首个序列口径）、'无编号'→null
 */
export function extractLeadingRoomNumber(s: string): number | null {
  const m = String(s || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

/**
 * 生育室号 → 库房号 解析（优先级从高到低）：
 *  1. 原样命中：房号本身是库房号/独立生育室号，原样返回
 *  2. pairs 精确映射（现有逻辑，保持兼容）
 *  3. 数字兜底（P0-4「数字相同即关联」）：房号与候选库房号的首个数字序列
 *     按数值相等匹配（'1号仓' ↔ '1#生育室'/'1号生育室'/'01室'；
 *     按数字值而非包含关系比较，'12号仓' ≠ '2#生育室'）
 *  4. 均未命中：原样返回（现状兼容）
 */
export function resolveRoomToWarehouse(room: string, numberConfig: INumberConfig): string {
  const r = String(room || '').trim();
  if (!r) return '';
  // 优先级 1：原样命中
  if (numberConfig.warehouseNumbers.includes(r) || numberConfig.singleRooms.includes(r)) return r;
  // 优先级 2：pairs 精确映射
  const pair = numberConfig.pairs.find((p) => p.roomNumber === r);
  if (pair) return pair.warehouseNumber;
  // 优先级 3：数字相同即关联（候选 = 已配置库房号 + 关联对中的库房号，去重保序）
  const roomNum = extractLeadingRoomNumber(r);
  if (roomNum !== null) {
    const candidates = [
      ...numberConfig.warehouseNumbers,
      ...numberConfig.pairs.map((p) => p.warehouseNumber),
    ];
    const seen = new Set<string>();
    for (const wh of candidates) {
      const key = String(wh || '').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (extractLeadingRoomNumber(key) === roomNum) return key;
    }
  }
  // 优先级 4：原样返回
  return r;
}

/**
 * 按库房号汇总计件数据
 * @param records 计件记录（已按日期/部门筛选）
 */
export function aggregatePieceworkByWarehouse(
  records: IPieceworkRecord[],
  numberConfig: INumberConfig,
): Map<string, Record<string, number>> {
  const roomMap = new Map<string, Record<string, number>>();

  for (const pr of records) {
    // 有 roomOutputs 时按生育室分摊；否则整条归入单房间号；两者皆无归入「未编号」
    const roomEntries: Array<{ room: string; mushrooms: Record<string, number> }> =
      pr.roomOutputs && pr.roomOutputs.length > 0
        ? pr.roomOutputs.map((ro) => ({ room: ro.roomNumber, mushrooms: ro.mushrooms }))
        : pr.roomNumber
          ? [{ room: pr.roomNumber, mushrooms: pr.mushrooms }]
          : [{ room: '未编号', mushrooms: pr.mushrooms }];

    for (const { room, mushrooms } of roomEntries) {
      // 生育室号 → 库房号映射；映射结果与库房号本身都归并到同一 key
      const warehouse = resolveRoomToWarehouse(room, numberConfig) || '未编号';
      if (!roomMap.has(warehouse)) roomMap.set(warehouse, {});
      const acc = roomMap.get(warehouse)!;
      for (const [key, val] of Object.entries(mushrooms || {})) {
        acc[key] = (acc[key] || 0) + (val || 0);
      }
    }
  }

  // 保留两位小数
  for (const [, mushrooms] of roomMap) {
    for (const [key, val] of Object.entries(mushrooms)) {
      mushrooms[key] = Number(val.toFixed(2));
    }
  }

  return roomMap;
}

/**
 * 执行双侧比对
 * @param finished 成品入库记录（已按日期/部门筛选）
 * @param pieceworkByRoom aggregatePieceworkByWarehouse 的汇总结果
 */
export function compareRooms(
  finished: IFinishedProductRecord[],
  pieceworkByRoom: Map<string, Record<string, number>>,
  mushroomConfig: IMushroomConfig,
): IRoomCompareResult[] {
  const results: IRoomCompareResult[] = [];
  const allRooms = new Set<string>();
  finished.forEach((fp) => allRooms.add(fp.warehouseNumber));
  pieceworkByRoom.forEach((_, room) => allRooms.add(room));

  for (const room of allRooms) {
    // 左侧：成品入库汇总
    const fpMushrooms: Record<string, number> = {};
    for (const mt of mushroomConfig.types) fpMushrooms[mt.id] = 0;
    for (const fp of finished) {
      if (fp.warehouseNumber !== room) continue;
      for (const mt of mushroomConfig.types) {
        fpMushrooms[mt.id] = (fpMushrooms[mt.id] || 0) + (fp.mushrooms?.[mt.id] || 0);
      }
    }
    for (const mt of mushroomConfig.types) {
      fpMushrooms[mt.id] = Number((fpMushrooms[mt.id] || 0).toFixed(2));
    }
    const fpTotal = calcDailyOutput(fpMushrooms);

    // 右侧：员工产能计件汇总
    const pwMushrooms = pieceworkByRoom.get(room) || {};
    const pwTotal = calcDailyOutput(pwMushrooms);

    const fields: IFieldCompareResult[] = [];
    for (const mt of mushroomConfig.types) {
      const fpVal = fpMushrooms[mt.id] || 0;
      const pwVal = pwMushrooms[mt.id] || 0;
      fields.push({
        label: mt.name,
        leftValue: fpVal,
        rightValue: pwVal,
        isMatch: Math.abs(fpVal - pwVal) < 0.01,
      });
    }
    fields.push({
      label: '总产量',
      leftValue: fpTotal,
      rightValue: pwTotal,
      isMatch: Math.abs(fpTotal - pwTotal) < 0.01,
    });

    results.push({
      warehouseNumber: room,
      fields,
      totalMatch: fields.every((f) => f.isMatch),
    });
  }

  results.sort((a, b) => a.warehouseNumber.localeCompare(b.warehouseNumber, 'zh-CN', { numeric: true }));
  return results;
}

/**
 * 一站式核对（供数据核对页与看板异常统计共用）
 * @param dateStr YYYY-MM-DD
 * @param departmentFilter 部门筛选（'全部' 或具体部门名）
 * @param employees 员工列表（用于计件记录的部门归属）
 */
export function runVerification(
  dateStr: string,
  departmentFilter: string,
  finished: IFinishedProductRecord[],
  pieceworkRecords: IPieceworkRecord[],
  employees: Array<{ id: string; department?: string }>,
  mushroomConfig: IMushroomConfig,
  numberConfig: INumberConfig,
): IRoomCompareResult[] {
  const target = normalizeDateStr(dateStr);

  // 左侧：成品入库（日期 + 部门）
  const filteredFinished = finished.filter((fp) => {
    if (normalizeDateStr(fp.date) !== target) return false;
    if (departmentFilter !== '全部' && fp.department !== departmentFilter) return false;
    return true;
  });

  // 右侧：计件记录（日期 + 员工部门）
  const filteredPiecework = pieceworkRecords.filter((pr) => {
    if (normalizeDateStr(pr.date) !== target) return false;
    if (departmentFilter !== '全部') {
      const emp = employees.find((e) => e.id === pr.employeeId);
      if (!emp || emp.department !== departmentFilter) return false;
    }
    return true;
  });

  const pieceworkByRoom = aggregatePieceworkByWarehouse(filteredPiecework, numberConfig);
  return compareRooms(filteredFinished, pieceworkByRoom, mushroomConfig);
}
