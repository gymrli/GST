/**
 * 阶段计件 · 「检测计件」通用纯函数（2026-11-13）
 *
 * 背景：该功能原先只有后段「鲜菇采收计件」有（`harvestPieceCheck.ts`，按切根分选工比对）。
 * 需求：**每一个计件模块都要有**。因此抽出与分区无关的通用实现，覆盖
 *   第一阶段 / 第二阶段 / 第三阶段 / 烘干包装 / 鲜菇包装 / 自定义分区。
 *   采收仍有专用实现（组别 + 切根产量 + 岗位明细口径），本文件不替换它。
 *
 * 检测两类异常：
 *   ① 已出勤但无产量 —— 该分区岗位配置对应的在职人员，当日考勤为出勤/半天，
 *      但在该分区当日记录中产量与工资均为 0（含「当日没有生成行」）。
 *   ② 未出勤但有产量 —— 当日考勤为调休/请假/缺勤/无记录（含档案查无此人），
 *      却在该分区拿到了产量或工资。
 *
 * 口径（与录入页、总工资核算同源）：
 *   - 出勤 = 智能考勤当日 status ∈ {full, half}，统一走 `resolveDayPresence`
 *     （rest / leave / absent / 无记录 一律视为未出勤，与批量生成/清理一致）。
 *   - 有产量 = 本人当日该分区所有行 `quantity > 0` 或 `dailyWage > 0` 的合计 > 0。
 *   - 「应参与人员范围」= 该分区「岗位/单价设置」里的岗位名单 ∪ 这些岗位的「默认人员」，
 *     按档案岗位精确 / 核心词宽松（铲车工 ↔ 铲车司机）匹配。
 *     岗位配置为空时退化为「当日该分区记录中出现过的岗位」，并在结果里标 `scopeFromRows`。
 *   - 顶岗（isSubstitute）/ 调休（isOnLeave）行照常参与判定：调休行的产量工资通常为 0，
 *     若为 0 不会误报 ②；若真有值则确实属于「未出勤却有产量」。
 *
 * 纯函数：不读存储、不产生副作用，便于冒烟测试。
 */

import {
  type IStagePieceworkRecord,
  type StageKey,
  type IPositionPrice,
  isSamePositionCore,
  getStageConfigByKey,
} from '@/data/stagePiecework';
import {
  type IAttendanceRecord,
  type IEmployee,
  isEmployeeActiveOn,
  resolveDayPresence,
} from '@/data/personnel';
import { inferStageFromPosition } from '@/data/employeeSort';

/** 异常类型 */
export type StageCheckKind = 'attended-no-yield' | 'absent-with-yield';

/** 单岗位产量 / 工资明细 */
export interface IStageCheckBreakdown {
  position: string;
  /** 本人当日该岗位产量合计 */
  qty: number;
  /** 本人当日该岗位工资合计（元） */
  wage: number;
}

/** 一条异常 */
export interface IStageCheckHit {
  kind: StageCheckKind;
  name: string;
  /** 入职日期（YYYY-MM-DD；档案缺失为空串） */
  hireDate: string;
  /** 档案岗位 */
  position: string;
  /** 当日考勤文案（出勤 / 半天 / 调休 / 请假 / 缺勤 / 无考勤记录） */
  attendanceLabel: string;
  /** 当日该人所在的计件岗位（去重） */
  positions: string[];
  /** 当日该人是否有小组行 */
  hasGroupRow: boolean;
  /** 本人当日该分区产量合计 */
  totalQty: number;
  /** 本人当日该分区工资合计（元） */
  dailyWage: number;
  /** 各岗位明细（仅列产量或工资非 0 的岗位） */
  breakdown: IStageCheckBreakdown[];
  /** 备注 */
  note?: string;
}

/** 检测结果 */
export interface IStageCheckResult {
  /** 分区名称（弹窗标题用） */
  stageLabel: string;
  stageKey: StageKey;
  /** ① 已出勤但无产量 */
  attendedNoYield: IStageCheckHit[];
  /** ② 未出勤但有产量 */
  absentWithYield: IStageCheckHit[];
  /** 参与比对的岗位在职人数（① 的候选基数） */
  checkedWorkerCount: number;
  /** 当日该分区参与人数（按姓名去重） */
  participantCount: number;
  /** 当日有产量但不在职（未入职/已离职）被跳过的人数 */
  skippedInactiveCount: number;
  /** 当日有产量但档案查无此人的人数 */
  noArchiveCount: number;
  /** 日期 YYYY-MM-DD */
  dateKey: string;
  /** 应参与岗位名单（用于弹窗说明） */
  scopePositions: string[];
  /** 岗位范围为「当日记录中出现的岗位」（该分区未配置岗位时的兜底） */
  scopeFromRows: boolean;
  /** ③ 跨模块重复：同一人同一天出现在 ≥2 个模块（2026-11-14 新增） */
  crossModule: IStageCheckCrossRow[];
}

/** 跨模块重复的一行（2026-11-14） */
export interface IStageCheckCrossRow {
  name: string;
  /** 档案岗位 */
  position: string;
  /** 本模块当日行数 */
  selfRows: number;
  /** 其它模块的分布 */
  others: Array<{ stageKey: string; stageLabel: string; rows: number; qty: number; wage: number }>;
}

export interface IStageCheckParams {
  stageKey: StageKey;
  /** 分区名称（仅用于展示） */
  stageLabel: string;
  year: number;
  month: number;
  day: number;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  /** 通用计件记录（可传全量，函数内按 stageKey + 日期过滤） */
  records: IStagePieceworkRecord[];
  /** 该分区的岗位/单价配置（决定「应参与人员」范围） */
  positions: IPositionPrice[];
}

const PRESENT_LABELS: Record<string, string> = {
  full: '出勤',
  half: '半天',
  rest: '调休',
  leave: '请假',
  absent: '缺勤',
};

const NO_RECORD_LABEL = '无考勤记录';

function isPresent(status: string | undefined): boolean {
  return status === 'full' || status === 'half';
}

function toDateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * 档案岗位是否属于某配置岗位。
 * 精确 → 核心词宽松（铲车工 ↔ 铲车司机 / 装袋工 ↔ 装袋操作工）→ 互相包含。
 */
export function matchesStagePosition(archivePosition: string | undefined, configPosition: string): boolean {
  const a = String(archivePosition || '').trim();
  const b = String(configPosition || '').trim();
  if (!a || !b) return false;
  if (a === b) return true;
  if (isSamePositionCore(a, b)) return true;
  return a.includes(b) || b.includes(a);
}

/**
 * 分区 key → 生产阶段号（1~4）；自定义分区 / 无法判定返回 null（不做阶段隔离）。
 *
 * 2026-11-29 修复「一阶段检测计件检测到二阶段人员」（检测计件串用）：
 * 第一/第二阶段常配同名或同核心词岗位，仅按岗位名匹配范围会把相邻阶段的人也算进来。
 */
function stageNumberOf(stageKey: string): number | null {
  switch (stageKey) {
    case 'phase1': return 1;
    case 'phase2': return 2;
    case 'phase3': return 3;
    case 'harvest':
    case 'drying':
    case 'freshPack': return 4;
    default: return null;
  }
}

/**
 * 员工所属生产阶段：优先取「部门」里写的「X阶段」，其次按岗位推断。
 * （2026-11-29：部门可写「鹿茸菇一阶段」这类，此时以部门为准；否则按档案岗位推断）
 */
function stageOfEmployee(emp: IEmployee): number | null {
  const dept = (emp.department || '').trim();
  const dm = dept.match(/([一二三四1-4])\s*阶段/);
  if (dm) {
    const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, '1': 1, '2': 2, '3': 3, '4': 4 };
    const n = map[dm[1]];
    if (n) return n;
  }
  const n = inferStageFromPosition(emp.position || '');
  return n >= 1 && n <= 4 ? n : null;
}

/** 单人当日聚合 */
interface IStageCheckAgg {
  totalQty: number;
  dailyWage: number;
  positions: string[];
  breakdown: IStageCheckBreakdown[];
  hasGroupRow: boolean;
  hasRow: boolean;
}

/** 汇总某人当日在该分区的所有行 */
function aggregateRows(rows: IStagePieceworkRecord[]): IStageCheckAgg {
  const byPos = new Map<string, { qty: number; wage: number }>();
  let totalQty = 0;
  let dailyWage = 0;
  let hasGroupRow = false;
  for (const r of rows) {
    if (r.groupId) hasGroupRow = true;
    const qty = Number(r.quantity) || 0;
    const wage = Number(r.dailyWage) || 0;
    const pos = (r.position || '').trim() || '未填岗位';
    const cur = byPos.get(pos) || { qty: 0, wage: 0 };
    cur.qty += qty;
    cur.wage += wage;
    byPos.set(pos, cur);
    totalQty += qty;
    dailyWage += wage;
  }
  const breakdown: IStageCheckBreakdown[] = Array.from(byPos.entries())
    .map(([position, v]) => ({
      position,
      qty: Number(v.qty.toFixed(2)),
      wage: Number(v.wage.toFixed(2)),
    }))
    .filter((b) => b.qty > 0 || b.wage > 0)
    .sort((a, b) => b.wage - a.wage || b.qty - a.qty);

  return {
    totalQty: Number(totalQty.toFixed(2)),
    dailyWage: Number(dailyWage.toFixed(2)),
    positions: Array.from(byPos.keys()),
    breakdown,
    hasGroupRow,
    hasRow: rows.length > 0,
  };
}

/** 分区 key → 显示名（含自定义分区，查不到时退回 key 本身） */
function stageLabelOf(key: string): string {
  try {
    return getStageConfigByKey(key as StageKey)?.label || key;
  } catch {
    return key;
  }
}

/**
 * 执行检测：返回「已出勤但无产量」「未出勤但有产量」「跨模块重复」三份名单。
 * 不修改任何数据，仅用于弹窗提示。
 */
export function checkStagePiecework(p: IStageCheckParams): IStageCheckResult {
  const { stageKey, stageLabel, year, month, day, employees, attendanceRecords, records } = p;
  const dateKey = toDateKey(year, month, day);

  // 当日、本分区的行（姓名空行 = 占位空行，不参与比对）
  const dayRows = records.filter(
    (r) =>
      r.stageKey === stageKey &&
      r.year === year &&
      r.month === month &&
      r.day === day &&
      (r.name || '').trim(),
  );

  const rowsByName = new Map<string, IStagePieceworkRecord[]>();
  for (const r of dayRows) {
    const name = (r.name || '').trim();
    const arr = rowsByName.get(name);
    if (arr) arr.push(r);
    else rowsByName.set(name, [r]);
  }

  const aggByName = new Map<string, IStageCheckAgg>();
  for (const [name, rows] of rowsByName) aggByName.set(name, aggregateRows(rows));

  // ===== 应参与岗位范围 =====
  const configPositions = (p.positions || [])
    .map((pos) => (pos.name || '').trim())
    .filter(Boolean);
  let scopePositions = configPositions;
  let scopeFromRows = false;
  if (scopePositions.length === 0) {
    // 该分区还没配岗位 → 用当日记录里出现的岗位兜底，至少能检出 ②
    const rowPositions = new Set<string>();
    for (const r of dayRows) {
      const pos = (r.position || '').trim();
      if (pos) rowPositions.add(pos);
    }
    scopePositions = Array.from(rowPositions);
    scopeFromRows = true;
  }

  /** 岗位配置的「默认人员」名单（与生成当日记录口径一致） */
  const defaultWorkerPositions = new Map<string, string[]>(); // 姓名 → 岗位名列表
  for (const pos of p.positions || []) {
    const posName = (pos.name || '').trim();
    if (!posName) continue;
    for (const w of pos.defaultWorkers || []) {
      const n = (w || '').trim();
      if (!n) continue;
      const arr = defaultWorkerPositions.get(n);
      if (arr) arr.push(posName);
      else defaultWorkerPositions.set(n, [posName]);
    }
  }

  /**
   * 阶段隔离（2026-11-29）：本分区的「应参与人员」只取同一生产阶段的人。
   * 阶段可判定且与本分区不一致 → 直接排除，避免一阶段检测到二阶段人员。
   */
  const expectedStage = stageNumberOf(stageKey);
  const inSameStage = (emp: IEmployee): boolean => {
    if (expectedStage === null) return true;
    const s = stageOfEmployee(emp);
    return s === null || s === expectedStage;
  };

  const belongsToScope = (emp: IEmployee): boolean => {
    if (!inSameStage(emp)) return false;
    const name = (emp.name || '').trim();
    if (name && defaultWorkerPositions.has(name)) return true;
    return scopePositions.some((pos) => matchesStagePosition(emp.position, pos));
  };

  const attendedNoYield: IStageCheckHit[] = [];
  const absentWithYield: IStageCheckHit[] = [];
  let checkedWorkerCount = 0;

  // ===== ① 已出勤但无产量 =====
  for (const emp of employees) {
    const name = (emp.name || '').trim();
    if (!name) continue;
    if (!belongsToScope(emp)) continue;
    if (!isEmployeeActiveOn(emp, year, month, day)) continue;
    checkedWorkerCount += 1;

    const status = resolveDayPresence(emp, attendanceRecords, year, month, day);
    if (!isPresent(status)) continue; // 未出勤 → 交给 ②

    const agg = aggByName.get(name);
    const hasYield = !!agg && (agg.totalQty > 0 || agg.dailyWage > 0);
    if (hasYield) continue;

    const matchedPositions = agg?.positions ?? [];
    attendedNoYield.push({
      kind: 'attended-no-yield',
      name,
      hireDate: emp.hireDate || '',
      position: emp.position || '',
      attendanceLabel: PRESENT_LABELS[status] || '出勤',
      positions: matchedPositions,
      hasGroupRow: agg?.hasGroupRow ?? false,
      totalQty: 0,
      dailyWage: 0,
      breakdown: [],
      note: agg?.hasRow
        ? '当日有计件行，但产量与工资均为 0'
        : '当日无计件记录（未生成行）',
    });
  }

  // ===== ② 未出勤但有产量 =====
  const empByName = new Map<string, IEmployee>();
  for (const emp of employees) {
    const name = (emp.name || '').trim();
    if (name && !empByName.has(name)) empByName.set(name, emp);
  }

  let skippedInactiveCount = 0;
  let noArchiveCount = 0;

  for (const [name, agg] of aggByName) {
    const hasYield = agg.totalQty > 0 || agg.dailyWage > 0;
    if (!hasYield) continue;

    const emp = empByName.get(name);
    if (!emp) {
      noArchiveCount += 1;
      absentWithYield.push({
        kind: 'absent-with-yield',
        name,
        hireDate: '',
        position: '',
        attendanceLabel: NO_RECORD_LABEL,
        positions: agg.positions,
        hasGroupRow: agg.hasGroupRow,
        totalQty: agg.totalQty,
        dailyWage: agg.dailyWage,
        breakdown: agg.breakdown,
        note: '人员档案中查无此姓名',
      });
      continue;
    }

    if (!isEmployeeActiveOn(emp, year, month, day)) {
      skippedInactiveCount += 1;
      continue;
    }

    const status = resolveDayPresence(emp, attendanceRecords, year, month, day);
    if (isPresent(status)) continue;

    absentWithYield.push({
      kind: 'absent-with-yield',
      name,
      hireDate: emp.hireDate || '',
      position: emp.position || '',
      attendanceLabel: PRESENT_LABELS[status] || NO_RECORD_LABEL,
      positions: agg.positions,
      hasGroupRow: agg.hasGroupRow,
      totalQty: agg.totalQty,
      dailyWage: agg.dailyWage,
      breakdown: agg.breakdown,
    });
  }

  // 排序：入职日期升序 → 姓名（便于人工对照打卡表）
  const sorter = (a: IStageCheckHit, b: IStageCheckHit) => {
    if (a.hireDate !== b.hireDate) return a.hireDate < b.hireDate ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh');
  };
  attendedNoYield.sort(sorter);
  absentWithYield.sort(sorter);

  /**
   * ③ 跨模块重复（2026-11-14 用户定案）
   *
   * 判定：同一姓名、同一天，出现在 **2 个及以上模块（阶段）** 的计件行。
   *  - 任一侧勾了「外包」的行不参与判定（外包可在多个车间做，正常显示即可）；
   *  - 只提示、不改数据；由「检测计件」弹窗列出。
   */
  const selfNames = new Set<string>();
  for (const r of dayRows) {
    if (r.isOutsourced) continue;
    const nm = (r.name || '').trim();
    if (nm) selfNames.add(nm);
  }
  const crossModule: IStageCheckCrossRow[] = [];
  if (selfNames.size > 0) {
    /** 姓名 → (stageKey → 汇总) */
    const otherMap = new Map<string, Map<string, { rows: number; qty: number; wage: number }>>();
    for (const r of records) {
      if (r.year !== year || r.month !== month || r.day !== day) continue;
      if (r.stageKey === stageKey) continue;
      if (r.isOutsourced) continue;
      const nm = (r.name || '').trim();
      if (!nm || !selfNames.has(nm)) continue;
      let stageMap = otherMap.get(nm);
      if (!stageMap) { stageMap = new Map(); otherMap.set(nm, stageMap); }
      const cur = stageMap.get(r.stageKey) || { rows: 0, qty: 0, wage: 0 };
      cur.rows += 1;
      cur.qty += Number(r.quantity) || 0;
      cur.wage += Number(r.dailyWage) || 0;
      stageMap.set(r.stageKey, cur);
    }
    for (const [nm, stageMap] of otherMap) {
      const selfRows = (rowsByName.get(nm) || []).filter((r) => !r.isOutsourced).length;
      if (selfRows === 0) continue;
      const others = Array.from(stageMap.entries()).map(([k, v]) => ({
        stageKey: k,
        stageLabel: stageLabelOf(k),
        rows: v.rows,
        qty: Number(v.qty.toFixed(2)),
        wage: Number(v.wage.toFixed(2)),
      }));
      if (others.length === 0) continue;
      const emp = employees.find((e) => (e.name || '').trim() === nm);
      crossModule.push({ name: nm, position: emp?.position || '', selfRows, others });
    }
    crossModule.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  }

  return {
    stageLabel,
    stageKey,
    attendedNoYield,
    absentWithYield,
    checkedWorkerCount,
    participantCount: rowsByName.size,
    skippedInactiveCount,
    noArchiveCount,
    dateKey,
    scopePositions,
    scopeFromRows,
    crossModule,
  };
}
