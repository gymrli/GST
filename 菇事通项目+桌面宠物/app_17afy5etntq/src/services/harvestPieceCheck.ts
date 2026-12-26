/**
 * 鲜菇采收计件 · 「检测计件 / 调取记录」纯函数
 *
 * 需求原文（2026-11-12 修订）：
 *   ① 已出勤但无产量 —— 智能考勤中岗位为「切根分选工」的当日出勤人员，
 *      在采收计件中未取到当日工资金额（= 未取到当日鲜菇采收计件产量）；
 *   ② 未出勤但有产量 —— 调休 / 请假 / 缺勤 / 无考勤记录，
 *      却参与了当日工资金额（= 参与了当日鲜菇采收计件产量）。
 *
 * 口径（与采收页、总工资核算同源，不引入第三套算法）：
 *   - 「出勤」= 智能考勤当日 status ∈ {full, half}；
 *     调休 rest / 请假 leave / 缺勤 absent / 无记录 一律视为未出勤。
 *   - 「有产量 / 有工资」= **本人当日实际分到的产量合计 > 0 或工资合计 > 0**，
 *     直接读 `IHarvestRecord.positionDetail[*].qty / .wage`（即采收页展示、总工资核算取用的同一份数据）。
 *
 *     2026-11-12 修复：旧实现用「组级切根产量 > 0 且本人行未请假」间接判断，
 *     导致两类漏报：
 *       a) 请假（isOnLeave=true）的人仍按批次一拿到产量 → 旧逻辑因 `!isOnLeave` 直接判为无产量，
 *          ② 永远检测不出来（这正是本次要修的核心问题）；
 *       b) 组里有切根产量、但本人明细 qty=0（如在该岗位提前下班）时会被误判为「有产量」。
 *   - 老数据（未重算、无 positionDetail）回退到组级切根产量口径，并在命中项上标 `judgedBy='fallback'`。
 *   - 岗位判定：员工档案 position 去空白后包含「切根」（兼容「切根分选」「切根分选工」）。
 *
 * 纯函数：不读存储、不产生副作用，便于冒烟测试。
 */

import {
  type IHarvestRecord,
  HARVEST_CUT_POSITION,
} from '@/data/stagePiecework';
import {
  type IAttendanceRecord,
  type IEmployee,
  isEmployeeActiveOn,
} from '@/data/personnel';

/** 异常类型 */
export type HarvestCheckKind = 'attended-no-yield' | 'absent-with-yield';

/** 判定依据 */
export type HarvestCheckJudgedBy = 'detail' | 'fallback';

/** 单个岗位的产量 / 工资明细 */
export interface IHarvestCheckBreakdown {
  position: string;
  /** 本人当日分得产量（kg / 件） */
  qty: number;
  /** 本人当日分得工资（元） */
  wage: number;
}

/** 检测到的一条异常 */
export interface IHarvestCheckHit {
  kind: HarvestCheckKind;
  /** 姓名 */
  name: string;
  /** 入职日期（YYYY-MM-DD；档案缺失为空串） */
  hireDate: string;
  /** 档案岗位 */
  position: string;
  /** 当日考勤状态文案（出勤 / 半天 / 调休 / 请假 / 缺勤 / 无考勤记录） */
  attendanceLabel: string;
  /** 当日该人参与行的所属组别名 */
  groupNames: string[];
  /** 本人当日分得产量合计（kg / 件，跨岗位相加仅作核对参考） */
  totalQty: number;
  /** 本人当日工资合计（元） */
  dailyWage: number;
  /** 本人当日各岗位明细（仅列产量或工资非 0 的岗位） */
  breakdown: IHarvestCheckBreakdown[];
  /** 组级切根产量（kg；回退口径与弹窗展示用） */
  groupYieldKg: number;
  /** 判定依据：detail = 按岗位明细；fallback = 老数据按组级产量 */
  judgedBy: HarvestCheckJudgedBy;
  /** 备注（无计件记录 / 档案缺失 / 当日不在职 …） */
  note?: string;
}

/** 检测结果 */
export interface IHarvestCheckResult {
  /** 1）已出勤但无产量 */
  attendedNoYield: IHarvestCheckHit[];
  /** 2）未出勤但有产量 */
  absentWithYield: IHarvestCheckHit[];
  /** 参与比对的切根分选工人数（当日在职） */
  checkedWorkerCount: number;
  /** 当日采收计件参与人数（按姓名去重） */
  participantCount: number;
  /** 当日有产量但「当日不在职」（未入职/已离职）被跳过的人数 */
  skippedInactiveCount: number;
  /** 当日有产量但人员档案查不到（按姓名匹配失败）的人数 */
  noArchiveCount: number;
  /** 当日数据无岗位明细、走组级回退口径的人数（老数据） */
  fallbackCount: number;
  /** 当日该日期的文本（YYYY-MM-DD） */
  dateKey: string;
}

/** 出勤文案（与考勤模块标签一致） */
const PRESENT_LABELS: Record<string, string> = {
  full: '出勤',
  half: '半天',
  rest: '调休',
  leave: '请假',
  absent: '缺勤',
};

const NO_RECORD_LABEL = '无考勤记录';

/** 是否为出勤（严格口径：仅 full / half） */
function isPresentStatus(status: string | undefined): boolean {
  return status === 'full' || status === 'half';
}

/** 岗位是否属于切根分选（去空白后包含「切根」） */
export function isCutRootPosition(position: string | undefined): boolean {
  return typeof position === 'string' && position.replace(/\s+/g, '').includes('切根');
}

/** 生成日期 key */
function toDateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** 取一条采收记录里「切根分选」岗位的组级产量（批一 + 批二，kg） */
function cutRootGroupYieldOf(record: IHarvestRecord): number {
  const primary = record.positionYields || {};
  const secondary = record.positionSecondaryYields || {};
  const keys = Array.from(new Set([...Object.keys(primary), ...Object.keys(secondary)]));
  let key: string | undefined = keys.includes(HARVEST_CUT_POSITION) ? HARVEST_CUT_POSITION : undefined;
  if (!key) key = keys.find((k) => k.includes('切根'));
  if (!key) return 0;
  return Math.max(0, Number(primary[key]) || 0) + Math.max(0, Number(secondary[key]) || 0);
}

/** 单人当日聚合结果 */
interface IHarvestCheckAgg {
  totalQty: number;
  dailyWage: number;
  breakdown: IHarvestCheckBreakdown[];
  groupNames: string[];
  /** 本人所在组的组级切根产量最大值（回退口径与展示用） */
  groupYieldKg: number;
  judgedBy: HarvestCheckJudgedBy;
  /** 当日是否有该人的计件行 */
  hasRow: boolean;
}

/** 汇总某人当日所有行的产量 / 工资 */
function aggregatePersonRows(
  rows: IHarvestRecord[],
  groupYieldById: Map<string, number>,
  groupNameById: Map<string, string>,
): IHarvestCheckAgg {
  const groupIds = new Set<string>();
  for (const r of rows) if (r.groupId) groupIds.add(r.groupId);

  // 2026-11-22：组别配置已删除时不再回退内部 id（`hg-3`），统一标注为「已删除的小组」
  const groupNames = Array.from(
    new Set(Array.from(groupIds).map((id) => groupNameById.get(id) || '已删除的小组')),
  ).filter(Boolean);

  let groupYieldKg = 0;
  for (const id of groupIds) {
    const y = groupYieldById.get(id) || 0;
    if (y > groupYieldKg) groupYieldKg = y;
  }

  // 有任意一行带岗位明细 → 走明细口径（采收页 / 总工资核算取用的就是这份数据）
  const hasDetail = rows.some(
    (r) => r.positionDetail && Object.keys(r.positionDetail).length > 0,
  );

  if (hasDetail) {
    const acc = new Map<string, { qty: number; wage: number }>();
    let totalQty = 0;
    let dailyWage = 0;
    for (const r of rows) {
      const detail = r.positionDetail;
      if (!detail) continue;
      for (const [pos, d] of Object.entries(detail)) {
        const qty = Number(d?.qty) || 0;
        const wage = Number(d?.wage) || 0;
        const cur = acc.get(pos) || { qty: 0, wage: 0 };
        cur.qty += qty;
        cur.wage += wage;
        acc.set(pos, cur);
        totalQty += qty;
        dailyWage += wage;
      }
    }
    const breakdown: IHarvestCheckBreakdown[] = Array.from(acc.entries())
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
      breakdown,
      groupNames,
      groupYieldKg,
      judgedBy: 'detail',
      hasRow: rows.length > 0,
    };
  }

  // 老数据：无岗位明细 → 回退到组级切根产量（不做 isOnLeave 过滤，请假行同样可能有产量）
  let totalQty = 0;
  for (const r of rows) {
    const y = groupYieldById.get(r.groupId) || 0;
    if (y > totalQty) totalQty = y;
  }

  return {
    totalQty: Number(totalQty.toFixed(2)),
    dailyWage: 0,
    breakdown: totalQty > 0
      ? [{ position: HARVEST_CUT_POSITION, qty: Number(totalQty.toFixed(2)), wage: 0 }]
      : [],
    groupNames,
    groupYieldKg,
    judgedBy: 'fallback',
    hasRow: rows.length > 0,
  };
}

/** 检测入参 */
export interface IHarvestCheckParams {
  year: number;
  month: number;
  day: number;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  /** 采收计件记录（IHarvestRecord[]，可传全量，函数内按日期过滤） */
  records: IHarvestRecord[];
  /** 组别 id → 组别名（用于展示定位） */
  groupNameById?: Map<string, string>;
}

/**
 * 执行检测：返回「已出勤无产量」「未出勤但有产量」两份名单。
 *
 * 不修改任何数据；仅用于弹窗提示。
 */
export function checkHarvestPiecework(p: IHarvestCheckParams): IHarvestCheckResult {
  const { year, month, day, employees, attendanceRecords, records } = p;
  const dateKey = toDateKey(year, month, day);
  const groupNameById = p.groupNameById ?? new Map<string, string>();

  // 当日考勤：employeeId → 记录（同日多条以最后一条为准）
  const attByEmp = new Map<string, IAttendanceRecord>();
  for (const rec of attendanceRecords) {
    if (rec.date !== dateKey) continue;
    attByEmp.set(rec.employeeId, rec);
  }

  // 当日采收记录：姓名 → 行；组 → 组级切根产量
  const rowsByName = new Map<string, IHarvestRecord[]>();
  const groupYieldById = new Map<string, number>();
  for (const r of records) {
    if (r.year !== year || r.month !== month || r.day !== day) continue;
    const name = (r.name || '').trim();
    if (!name) continue;
    const arr = rowsByName.get(name);
    if (arr) arr.push(r);
    else rowsByName.set(name, [r]);
    if (!r.groupId) continue;
    const y = cutRootGroupYieldOf(r);
    if (y > (groupYieldById.get(r.groupId) ?? 0)) groupYieldById.set(r.groupId, y);
  }

  const aggByName = new Map<string, IHarvestCheckAgg>();
  for (const [name, rows] of rowsByName) {
    aggByName.set(name, aggregatePersonRows(rows, groupYieldById, groupNameById));
  }

  const attendedNoYield: IHarvestCheckHit[] = [];
  const absentWithYield: IHarvestCheckHit[] = [];
  let checkedWorkerCount = 0;
  let fallbackCount = 0;

  // ============ ① 已出勤但无产量 ============
  // 范围：档案岗位 = 切根分选工 + 当日在职 + 当日考勤为出勤/半天
  // 判定：本人当日实际分得产量合计 = 0 且 工资合计 = 0
  for (const emp of employees) {
    const name = (emp.name || '').trim();
    if (!name) continue;
    if (!isCutRootPosition(emp.position)) continue;
    if (!isEmployeeActiveOn(emp, year, month, day)) continue;
    checkedWorkerCount += 1;

    const att = attByEmp.get(emp.id);
    if (!isPresentStatus(att?.status)) continue; // 未出勤 → 交给 ②

    const agg = aggByName.get(name);
    if (agg && agg.judgedBy === 'fallback') fallbackCount += 1;
    const hasYield = !!agg && (agg.totalQty > 0 || agg.dailyWage > 0);
    if (hasYield) continue;

    attendedNoYield.push({
      kind: 'attended-no-yield',
      name,
      hireDate: emp.hireDate || '',
      position: emp.position || '',
      attendanceLabel: PRESENT_LABELS[att?.status || ''] || '出勤',
      groupNames: agg?.groupNames ?? [],
      totalQty: 0,
      dailyWage: 0,
      breakdown: [],
      groupYieldKg: agg?.groupYieldKg ?? 0,
      judgedBy: agg?.judgedBy ?? 'detail',
      note: agg?.hasRow
        ? '当日有计件行，但未分到任何产量'
        : '当日无计件记录（未生成采收行）',
    });
  }

  // ============ ② 未出勤但有产量 ============
  // 范围：当日采收记录中实际分到产量/工资的人
  // 判定：考勤 ∉ {出勤, 半天}（含调休/请假/缺勤/无记录）→ 异常
  const empByEmpName = new Map<string, IEmployee>();
  for (const emp of employees) {
    const name = (emp.name || '').trim();
    if (name && !empByEmpName.has(name)) empByEmpName.set(name, emp);
  }

  let skippedInactiveCount = 0;
  let noArchiveCount = 0;

  for (const [name, agg] of aggByName) {
    const hasYield = agg.totalQty > 0 || agg.dailyWage > 0;
    if (!hasYield) continue;

    const emp = empByEmpName.get(name);
    if (!emp) {
      // 档案里查不到姓名 —— 天然没有考勤记录，属于「无考勤记录却有产量」
      noArchiveCount += 1;
      if (agg.judgedBy === 'fallback') fallbackCount += 1;
      absentWithYield.push({
        kind: 'absent-with-yield',
        name,
        hireDate: '',
        position: '',
        attendanceLabel: NO_RECORD_LABEL,
        groupNames: agg.groupNames,
        totalQty: agg.totalQty,
        dailyWage: agg.dailyWage,
        breakdown: agg.breakdown,
        groupYieldKg: agg.groupYieldKg,
        judgedBy: agg.judgedBy,
        note: '人员档案中查无此姓名',
      });
      continue;
    }

    if (!isEmployeeActiveOn(emp, year, month, day)) {
      // 未入职 / 已离职：当日本就不该出勤，单独计数，不混入异常名单
      skippedInactiveCount += 1;
      continue;
    }

    const att = attByEmp.get(emp.id);
    if (isPresentStatus(att?.status)) continue;

    if (agg.judgedBy === 'fallback') fallbackCount += 1;
    absentWithYield.push({
      kind: 'absent-with-yield',
      name,
      hireDate: emp.hireDate || '',
      position: emp.position || '',
      attendanceLabel: att ? (PRESENT_LABELS[att.status] || att.status) : NO_RECORD_LABEL,
      groupNames: agg.groupNames,
      totalQty: agg.totalQty,
      dailyWage: agg.dailyWage,
      breakdown: agg.breakdown,
      groupYieldKg: agg.groupYieldKg,
      judgedBy: agg.judgedBy,
    });
  }

  // 排序：名单按入职日期升序 → 姓名（便于人工对照打卡表）
  const sorter = (a: IHarvestCheckHit, b: IHarvestCheckHit) => {
    if (a.hireDate !== b.hireDate) return a.hireDate < b.hireDate ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh');
  };
  attendedNoYield.sort(sorter);
  absentWithYield.sort(sorter);

  return {
    attendedNoYield,
    absentWithYield,
    checkedWorkerCount,
    participantCount: rowsByName.size,
    skippedInactiveCount,
    noArchiveCount,
    fallbackCount,
    dateKey,
  };
}
