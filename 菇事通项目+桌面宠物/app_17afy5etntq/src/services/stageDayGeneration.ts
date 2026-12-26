/**
 * 阶段计件「当日记录生成」纯函数引擎（2026-10-04 增量）
 *
 * 目的：把「按岗位默认人员生成前段（一/二/三阶段）当日行」的通用逻辑抽为一个**零 React**
 * 的纯函数，供 A2（第一阶段一键生成）、A3（第二阶段自动生成）、A4（第三阶段一键生成）共用。
 *
 * 统一口径（与 PRD §4 A 线一致，2026-10-04 起改为**严格口径**）：
 *   1) 候选人员 = 各岗位配置的 defaultWorkers；
 *   2) 处理顺序固定：先离职 → 再考勤（严格口径）→ 再「当日已存在」；
 *   3) 离职判定复用 isEmployeeActiveOn（离职当天即视为离职）；
 *   4) 考勤判定复用 isEmployeePresentStrictOn（Q1：无考勤记录 = 未出勤，也跳过；
 *      仅 full/half 视为出勤，rest/leave/absent/none 一律未出勤）；
 *   5) 姓名在系统中匹配不到档案 → 保留（可添加，归入预览「无法判定（保留）」分组，由用户自行判断）；
 *   6) 行产量 = 当日默认产量（由调用方算好或本函数解析）；单值 = 岗位名，单位固定「袋」；
 *   7) 仅追加缺失行，绝不改写任何已存在行（不覆盖人工修改）。
 *
 * 纯函数约定：不做任何计数累加副作用；所有过滤与计数在返回值中一次性给出，
 * 便于调用方在 setRecords 之外完成决策，规避 React StrictMode 下 updater 双调用累加。
 */

import {
  type StageKey,
  type StagePositionPrices,
  type IStagePieceworkRecord,
  loadDefaultQuantities,
  makeDefaultQuantityKey,
  getInheritedPhase2Default,
  calcFrontRecordWage,
} from '@/data/stagePiecework';
import {
  type IEmployee,
  type IAttendanceRecord,
  isEmployeeActiveOn,
  resolveDayPresence,
} from '@/data/personnel';

/** 前段阶段（可一键/自动生成当日记录） */
/**
 * 2026-11-12：开放为任意 StageKey —— 自定义分区（前段/后段）同样支持
 * 「按岗位默认人员一键生成当日记录」，内部对 stageKey 无内置假设。
 */
export type FrontStageKey = StageKey;

/** 生成入参 */
export interface IStageDayGenParams {
  stageKey: StageKey;
  year: number;
  month: number;
  day: number;
  /** 阶段岗位单价配置（含各岗位 defaultWorkers） */
  prices: StagePositionPrices;
  /** 人员档案 */
  employees: IEmployee[];
  /** 考勤记录 */
  attendanceRecords: IAttendanceRecord[];
  /** 当日该阶段「已存在」姓名集合（由调用方基于派生快照预建；函数不再读记录） */
  existingNames: Set<string>;
  /**
   * 当日用于预填的产量（调用方算好）。
   * 缺省时由本函数按「每日默认产量（phase2 缺失则继承 phase1 昨日）」自动解析。
   */
  defaultQuantity?: number;
  /** 已存在行的最大序号（新增行从 baseSeq+1 递增）；缺省 0 */
  baseSeq?: number;
  /** 生成行 id 前缀（缺省 'sp-gen'） */
  idPrefix?: string;
}

/** 生成回执（跳过计数 + 追加行 + 预览明细） */
export interface IStageDayGenReceipt {
  /** 待追加行（产量 = 默认产量，unit = '袋'） */
  additions: IStagePieceworkRecord[];
  /** 实际追加人数 */
  addedCount: number;
  /** 跳过 · 已离职 */
  skippedResigned: number;
  /** 跳过 · 当日调休/请假/缺勤（考勤状态 ∈ {rest, leave, absent}） */
  skippedNotPresent: number;
  /** 跳过 · 当日无考勤记录（2026-10-04 Q1 新增，与 skippedNotPresent 分开统计） */
  skippedNoRecord: number;
  /** 跳过 · 当日已存在同名行 */
  skippedExisting: number;
  /** 无默认人员的岗位数 */
  noDefaultWorkerPositions: number;
  /** 扫描的岗位总数 */
  scannedPositions: number;
  /** 预览明细：待新增候选（含岗位/预填产量，供「先预览再执行」弹窗使用） */
  pendingAdds: IStageDayGenDetailAdd[];
  /** 预览明细：各类跳过人员名单（含岗位/原因） */
  skippedDetail: IStageDayGenDetailSkip[];
}

/** 生成预览明细 · 待新增候选 */
export interface IStageDayGenDetailAdd {
  name: string;
  position: string;
  quantity: number;
  unit: string;
  /** true = 姓名匹配不到档案（保留可添加，预览归入「无法判定（保留）」分组） */
  undetermined: boolean;
}

/** 生成预览明细 · 跳过人员 */
export interface IStageDayGenDetailSkip {
  name: string;
  position: string;
  reason: StageDaySkipReason;
}

/** 生成候选跳过原因（A2 四类互斥：resigned > absent-explicit > no-record > existing） */
export type StageDaySkipReason = 'resigned' | 'absent-explicit' | 'no-record' | 'existing';

/** 跳过原因 → 预览分组标题（生成预览共用文案） */
export const GEN_SKIP_GROUP_LABEL: Record<StageDaySkipReason, string> = {
  resigned: '已离职',
  'absent-explicit': '当日调休/请假/缺勤',
  'no-record': '当日无考勤记录',
  existing: '当日已有记录',
};

/** 逐人归类结果（A2 单一真源，四类互斥） */
export type StageDayWorkerClass =
  | { kind: 'add' }
  | { kind: 'undetermined' }
  | { kind: 'skip'; reason: StageDaySkipReason };

/** 拼接跳过回执文案：形如「，跳过 3 人已离职、2 人当日调休/请假/缺勤」 */
export function buildStageDaySkipText(
  skips: ReadonlyArray<{ reason: StageDaySkipReason }>,
): string {
  if (skips.length === 0) return '';
  const cnt = (r: StageDaySkipReason) => skips.filter((s) => s.reason === r).length;
  const parts: string[] = [];
  if (cnt('resigned') > 0) parts.push(`${cnt('resigned')} 人已离职`);
  if (cnt('absent-explicit') > 0) parts.push(`${cnt('absent-explicit')} 人当日调休/请假/缺勤`);
  if (cnt('no-record') > 0) parts.push(`${cnt('no-record')} 人当日无考勤记录`);
  if (cnt('existing') > 0) parts.push(`${cnt('existing')} 人已存在`);
  return parts.length > 0 ? `，跳过 ${parts.join('、')}` : '';
}

/**
 * 逐人归类（A2 单一真源）：判定顺序固定 已离职 → 考勤严格口径 → 当日已存在。
 * - 姓名匹配不到档案 → { kind: 'undetermined' }（由调用方决定保留/提示）；
 * - 考勤严格口径：rest/leave/absent → absent-explicit；无记录(none) → no-record（Q1）。
 */
export function classifyStageDayWorker(p: {
  name: string;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  year: number;
  month: number;
  day: number;
  /** 当日已存在姓名集合（含本次已收集的候选，防止同一人被重复添加） */
  takenNames: ReadonlySet<string>;
}): StageDayWorkerClass {
  const name = (p.name || '').trim();
  if (!name) return { kind: 'undetermined' };
  const emp = p.employees.find((e) => (e.name || '').trim() === name);
  if (!emp) return { kind: 'undetermined' };
  if (!isEmployeeActiveOn(emp, p.year, p.month, p.day)) {
    return { kind: 'skip', reason: 'resigned' };
  }
  const status = resolveDayPresence(emp, p.attendanceRecords, p.year, p.month, p.day);
  if (status === 'rest' || status === 'leave' || status === 'absent') {
    return { kind: 'skip', reason: 'absent-explicit' };
  }
  if (status === 'none') {
    return { kind: 'skip', reason: 'no-record' };
  }
  if (p.takenNames.has(name)) {
    return { kind: 'skip', reason: 'existing' };
  }
  return { kind: 'add' };
}

/** 解析某阶段某日「生效默认产量」：手动设置优先，phase2 缺失时继承 phase1 昨日，再缺失则 0 */
export function resolveStageDayDefaultQuantity(
  stageKey: StageKey,
  y: number,
  m: number,
  d: number,
): number {
  const map = loadDefaultQuantities();
  const own = map[makeDefaultQuantityKey(stageKey, y, m, d)];
  // 手动设置（含显式 0）优先
  if (typeof own === 'number' && Number.isFinite(own)) return own;
  // 第二阶段保留继承机制（继承第一阶段昨日）；其余阶段无值视为 0
  if (stageKey === 'phase2') {
    const inherited = getInheritedPhase2Default(map, y, m, d);
    if (typeof inherited === 'number' && inherited > 0) return inherited;
  }
  return 0;
}

/** 该阶段某日是否已有记录（幂等守卫 + 兜底判据共用） */
export function hasStageDayRecords(
  records: ReadonlyArray<{ stageKey: StageKey; year: number; month: number; day: number }>,
  stageKey: StageKey,
  y: number,
  m: number,
  d: number,
): boolean {
  return records.some(
    (r) => r.stageKey === stageKey && r.year === y && r.month === m && r.day === d,
  );
}

/** 生成行 id */
function genRowId(prefix: string, index: number): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${index}`;
}

/**
 * 按各岗位默认人员生成前段当日行（纯函数，严格口径）
 *
 * @returns 生成回执（含 additions / 四类跳过计数 / 预览明细）
 */
export function buildStageDayAdditions(p: IStageDayGenParams): IStageDayGenReceipt {
  const {
    stageKey,
    year,
    month,
    day,
    prices,
    employees,
    attendanceRecords,
    existingNames,
    baseSeq = 0,
    idPrefix = 'sp-gen',
  } = p;

  const defaultQuantity =
    typeof p.defaultQuantity === 'number' && Number.isFinite(p.defaultQuantity)
      ? p.defaultQuantity
      : resolveStageDayDefaultQuantity(stageKey, year, month, day);

  const positions = prices[stageKey] || [];
  const receipt: IStageDayGenReceipt = {
    additions: [],
    addedCount: 0,
    skippedResigned: 0,
    skippedNotPresent: 0,
    skippedNoRecord: 0,
    skippedExisting: 0,
    noDefaultWorkerPositions: 0,
    scannedPositions: positions.length,
    pendingAdds: [],
    skippedDetail: [],
  };

  // 「已存在」判定集合：初始为快照 + 本次已收集，保证同一人不会被两个岗位重复添加
  const taken = new Set<string>();
  for (const raw of existingNames) {
    const n = (raw || '').trim();
    if (n) taken.add(n);
  }

  // 第一遍：按岗位过滤默认人员，收集待追加候选（pos + name）
  const candidates: Array<{ position: string; name: string; undetermined: boolean }> = [];
  for (const pos of positions) {
    const defaults = (pos.defaultWorkers || []).map((n) => (n || '').trim()).filter(Boolean);
    if (defaults.length === 0) {
      receipt.noDefaultWorkerPositions += 1;
      continue;
    }
    for (const workerName of defaults) {
      const name = workerName.trim();
      const cls = classifyStageDayWorker({
        name,
        employees,
        attendanceRecords,
        year,
        month,
        day,
        takenNames: taken,
      });
      if (cls.kind === 'skip') {
        if (cls.reason === 'resigned') receipt.skippedResigned += 1;
        else if (cls.reason === 'absent-explicit') receipt.skippedNotPresent += 1;
        else if (cls.reason === 'no-record') receipt.skippedNoRecord += 1;
        else receipt.skippedExisting += 1;
        receipt.skippedDetail.push({ name, position: pos.name, reason: cls.reason });
        continue;
      }
      // add / undetermined 均保留可添加（undetermined 归入预览「无法判定（保留）」分组）
      taken.add(name);
      candidates.push({ position: pos.name, name, undetermined: cls.kind === 'undetermined' });
    }
  }

  // 第二遍：按岗位统计本次生成的在岗人数，用前段统一规则算初始工资
  //（一岗多人/硬共享岗位：工资 = 单价 × 产量 ÷ 在岗人数；单人单岗：产量 × 单价）
  const attendByPosition = new Map<string, number>();
  for (const c of candidates) {
    attendByPosition.set(c.position, (attendByPosition.get(c.position) || 0) + 1);
  }

  let seq = baseSeq;
  for (const c of candidates) {
    seq += 1;
    receipt.addedCount += 1;
    receipt.pendingAdds.push({
      name: c.name,
      position: c.position,
      quantity: defaultQuantity,
      unit: '袋',
      undetermined: c.undetermined,
    });
    receipt.additions.push({
      id: genRowId(idPrefix, receipt.addedCount),
      stageKey,
      year,
      month,
      day,
      seq,
      name: c.name,
      position: c.position,
      quantity: defaultQuantity,
      unit: '袋',
      dailyWage: calcFrontRecordWage({
        quantity: defaultQuantity,
        positionName: c.position,
        stageKey,
        prices,
        recordUnit: '袋',
        attendCount: attendByPosition.get(c.position) || 0,
      }),
      isOnLeave: false,
      isSubstitute: false,
    });
  }

  return receipt;
}
