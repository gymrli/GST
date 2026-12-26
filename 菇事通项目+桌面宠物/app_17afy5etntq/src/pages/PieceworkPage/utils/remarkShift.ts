/**
 * 班次备注合并工具（Task4）
 *
 * 兼容契约（与 ProductionAnalysis.getShiftFromRemark / RoomProduction 班次分组）：
 *   - 解析端为纯子串匹配（先查「夜班」再查「白班」）；
 *   - 因此本模块保证：任意时刻单条 remark 中「白班」「夜班」最多出现一个——
 *     写入前先剥离全部旧班次词并清理残缺分隔符，再以「；」追加班次词；
 *   - 保留 remark 中用户已写的其他备注文本（P0-4）。
 */

import type { ShiftType } from '@/data/personnel';

/** 班次词集合（与 personnel.SHIFT_TYPES 同源口径，工具层独立维护避免循环依赖） */
const SHIFT_TOKENS: readonly ShiftType[] = ['白班', '夜班'];

/** 备注分隔符（与导出拼接逻辑「；」一致） */
const SEP = '；';

/**
 * 剥离文本中的全部班次词，并清理剥离后产生的空段/连续分隔符
 *
 * 例：
 *   '夜班；已清点'        → '已清点'
 *   '已清点；白班；损坏3盘' → '已清点；损坏3盘'
 *   '；白班'              → ''
 */
export function stripShiftTokens(text: string): string {
  let cleaned = text;
  SHIFT_TOKENS.forEach((token) => {
    // split/join 代替 replaceAll，兼容旧运行时
    cleaned = cleaned.split(token).join('');
  });
  // 同时兼容全角/半角分号，清理空段后统一以全角分隔符重组
  return cleaned
    .split(/[；;]/)
    .map((seg) => seg.trim())
    .filter(Boolean)
    .join(SEP);
}

/**
 * 将班次合并进 remark：剥离旧班次词 → 清理分隔符 → 以「；」追加班次
 *
 * 例：
 *   mergeShiftIntoRemark(undefined, '白班')        → '白班'
 *   mergeShiftIntoRemark('夜班；已清点', '白班')     → '已清点；白班'
 *   mergeShiftIntoRemark('已清点', '夜班')          → '已清点；夜班'
 *   mergeShiftIntoRemark('白班', '白班')            → '白班'
 *
 * @param remark 既有备注（可为 undefined/空串）
 * @param shift 要写入的班次
 * @returns 合并后的新 remark（不修改原字符串）
 */
export function mergeShiftIntoRemark(remark: string | undefined, shift: ShiftType): string {
  const base = stripShiftTokens(remark || '');
  return base ? `${base}${SEP}${shift}` : shift;
}

/**
 * 检测班次冲突：remark 已含与目标班次相反的班次词时返回 true
 *
 * 例：detectShiftConflict('夜班；已清点', '白班') → true
 */
export function detectShiftConflict(remark: string | undefined, shift: ShiftType): boolean {
  if (!remark) return false;
  const opposite: ShiftType = shift === '白班' ? '夜班' : '白班';
  return remark.includes(opposite);
}

/** 班次下拉选项（动态取自 ShiftType 口径，不硬编码第三种班次） */
export const SHIFT_TYPE_OPTIONS: readonly ShiftType[] = SHIFT_TOKENS;
