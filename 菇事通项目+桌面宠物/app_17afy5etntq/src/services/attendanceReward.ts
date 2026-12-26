/**
 * 满勤与优秀员工评选（2026-12-21 新增二级功能模块「满勤评优」）
 *
 * 口径（用户已拍板）：
 *   1. 满勤与评优统一按「次」统计：请假 / 调休 1 次计 1 次，半天 0.5 次；
 *      有旷工记录（任意一天）满勤直接为 0，评优「出勤分」也直接为 0。
 *   2. 满勤：基准 100 元，每次扣 50 元，累计达到 2 次（含）满勤为 0。
 *   3. 月底离职、月中入职（入职日 > 1 日）按 50% 折算。
 *   4. 搔菌车间（三阶段）默认按满勤走，可在「规则与人员归类」里切换参加优秀员工评选。
 *   5. 评优每个车间按总分排序：前 10 名候选、前 5 名入围、前 3 名且总分 ≥ 80 获奖；
 *      奖励为固定金额，不按名次分摊。
 *   6. 采收车间评分：品质与现场 35 分（当月有处罚记录即 0 分）+ 采收效率 20 分
 *      （个人月产量前 5 名得满分）+ 出勤 30 分 + 平时表现 15 分（管理评议百分制 ×15%）。
 *   7. 装袋 / 接种 / 搔菌（参加评优者）评分：异常报备 40 分（每条记录全车间扣 20 分）
 *      + 出勤 30 分 + 平时表现 30 分（班长评议 ×10% + 主管评议 ×20%）。
 *
 * 数据存储：localStorage（用户隔离 key = attendance_reward_v1），登记备份与同步。
 */

import { getUserScopedKey } from './userScopedStorage';
import type { IAttendanceRecord, IEmployee } from '@/data/personnel';
import type { AnyStagePieceworkRecord, IHarvestRecord } from '@/data/stagePiecework';
import type { PerfDeductionStore } from './perfDeduction';

export const ATTENDANCE_REWARD_KEY = 'attendance_reward_v1';

// ==================== 车间与用工类型 ====================

export type EmploymentType = 'monthly_hourly' | 'piece' | 'other';
export type RewardWorkshop = 'bagging' | 'inoculation' | 'scratching' | 'harvest';

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  monthly_hourly: '按月 / 计时',
  piece: '计件',
  other: '其他（不参与）',
};

export interface IWorkshopMeta {
  key: RewardWorkshop;
  label: string;
  /** 与人员信息部门后缀一致（用于读取集体停产日期） */
  stageLabel: string;
  defaultType: EmploymentType;
}

export const REWARD_WORKSHOPS: IWorkshopMeta[] = [
  { key: 'bagging', label: '装袋车间', stageLabel: '一阶段', defaultType: 'piece' },
  { key: 'inoculation', label: '接种车间', stageLabel: '二阶段', defaultType: 'piece' },
  { key: 'scratching', label: '搔菌车间', stageLabel: '三阶段', defaultType: 'monthly_hourly' },
  { key: 'harvest', label: '采收车间', stageLabel: '四阶段', defaultType: 'piece' },
];

export function workshopMetaOf(key: RewardWorkshop): IWorkshopMeta {
  return REWARD_WORKSHOPS.find((w) => w.key === key) || REWARD_WORKSHOPS[0];
}

/**
 * 从部门名推断所属车间：
 * 支持「鹿茸菇生产部：一阶段」「鹿茸菇生产部：四阶段-A组」等写法。
 */
export function workshopOfDepartment(department: string | undefined): RewardWorkshop | null {
  const d = String(department || '').trim();
  if (!d) return null;
  for (const w of REWARD_WORKSHOPS) {
    if (d.includes(w.stageLabel)) return w.key;
  }
  return null;
}

// ==================== 规则与台账结构 ====================

export interface IAttendanceRewardRules {
  /** 满勤基准金额（元） */
  fullBase: number;
  /** 满勤每次扣减金额（元） */
  fullDeductPerTime: number;
  /** 累计达到该次数（含）满勤归零 */
  fullZeroAtTimes: number;
  /** 折算比例（月底离职 / 月中入职） */
  fullProrateRate: number;
  /** 评优出勤分：每次请假 / 调休扣分 */
  attendanceDeductPerTime: number;
  /** 获奖最低总分 */
  evalThreshold: number;
  /** 候选名额（前 N 名） */
  candidateCount: number;
  /** 入围名额（前 N 名） */
  shortlistCount: number;
  /** 获奖名额（前 N 名） */
  winnerCount: number;
  /** 各车间优秀员工固定奖励（元） */
  rewards: Record<RewardWorkshop, number>;
  /** 采收车间评分权重（总分 100） */
  harvestWeights: {
    qualitySite: number;
    efficiency: number;
    attendance: number;
    presentation: number;
  };
  /** 装袋 / 接种 / 搔菌（参加评优者）评分权重（总分 100） */
  workshopWeights: {
    abnormal: number;
    attendance: number;
    presentationLeader: number;
    presentationManager: number;
  };
  /** 异常报备每条全车间扣分 */
  abnormalDeductPerTime: number;
  /** 采收效率取前 N 名得满分 */
  efficiencyRankCount: number;
}

export const DEFAULT_REWARD_RULES: IAttendanceRewardRules = {
  fullBase: 100,
  fullDeductPerTime: 50,
  fullZeroAtTimes: 2,
  fullProrateRate: 0.5,
  attendanceDeductPerTime: 15,
  evalThreshold: 80,
  candidateCount: 10,
  shortlistCount: 5,
  winnerCount: 3,
  rewards: { bagging: 300, inoculation: 300, scratching: 300, harvest: 300 },
  harvestWeights: { qualitySite: 35, efficiency: 20, attendance: 30, presentation: 15 },
  workshopWeights: { abnormal: 40, attendance: 30, presentationLeader: 10, presentationManager: 20 },
  abnormalDeductPerTime: 20,
  efficiencyRankCount: 5,
};

export interface IEmployeeRewardOverride {
  employmentType?: EmploymentType;
  /** 三阶段员工是否切换参加优秀员工评选（true = 参加评优，不走满勤） */
  evalOptIn?: boolean;
}

export interface IQualityPenaltyRecord {
  id: string;
  monthKey: string;
  employeeId: string;
  date: string;
  category: 'quality' | 'site';
  docNo: string;
  reason: string;
  /** 2026-12-21：处罚金额（元，可选）；>0 时同步计入总工资「绩效考核扣除（元）」 */
  amount?: number;
}

export interface IAbnormalReportRecord {
  id: string;
  monthKey: string;
  workshop: RewardWorkshop;
  date: string;
  description: string;
}

export interface IEvalScoreEntry {
  /** 管理评议 / 主管评议（百分制） */
  manager?: number;
  /** 班长评议（百分制，非采收车间使用） */
  leader?: number;
}

export interface IAttendanceRewardStore {
  rules: IAttendanceRewardRules;
  overrides: Record<string, IEmployeeRewardOverride>;
  penalties: IQualityPenaltyRecord[];
  abnormalReports: IAbnormalReportRecord[];
  scores: Record<string, IEvalScoreEntry>;
}

export function scoreKeyOf(monthKey: string, employeeId: string): string {
  return `${monthKey}::${employeeId}`;
}

// ==================== 存储读写 ====================

function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function normRules(raw: unknown): IAttendanceRewardRules {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const def = DEFAULT_REWARD_RULES;
  const rewards = (obj.rewards && typeof obj.rewards === 'object' ? obj.rewards : {}) as Record<string, unknown>;
  const hw = (obj.harvestWeights && typeof obj.harvestWeights === 'object'
    ? obj.harvestWeights : {}) as Record<string, unknown>;
  const ww = (obj.workshopWeights && typeof obj.workshopWeights === 'object'
    ? obj.workshopWeights : {}) as Record<string, unknown>;
  return {
    fullBase: Math.max(0, num(obj.fullBase, def.fullBase)),
    fullDeductPerTime: Math.max(0, num(obj.fullDeductPerTime, def.fullDeductPerTime)),
    fullZeroAtTimes: Math.max(1, num(obj.fullZeroAtTimes, def.fullZeroAtTimes)),
    fullProrateRate: Math.min(1, Math.max(0, num(obj.fullProrateRate, def.fullProrateRate))),
    attendanceDeductPerTime: Math.max(0, num(obj.attendanceDeductPerTime, def.attendanceDeductPerTime)),
    evalThreshold: Math.max(0, num(obj.evalThreshold, def.evalThreshold)),
    candidateCount: Math.max(1, num(obj.candidateCount, def.candidateCount)),
    shortlistCount: Math.max(1, num(obj.shortlistCount, def.shortlistCount)),
    winnerCount: Math.max(1, num(obj.winnerCount, def.winnerCount)),
    rewards: {
      bagging: Math.max(0, num(rewards.bagging, def.rewards.bagging)),
      inoculation: Math.max(0, num(rewards.inoculation, def.rewards.inoculation)),
      scratching: Math.max(0, num(rewards.scratching, def.rewards.scratching)),
      harvest: Math.max(0, num(rewards.harvest, def.rewards.harvest)),
    },
    harvestWeights: {
      qualitySite: Math.max(0, num(hw.qualitySite, def.harvestWeights.qualitySite)),
      efficiency: Math.max(0, num(hw.efficiency, def.harvestWeights.efficiency)),
      attendance: Math.max(0, num(hw.attendance, def.harvestWeights.attendance)),
      presentation: Math.max(0, num(hw.presentation, def.harvestWeights.presentation)),
    },
    workshopWeights: {
      abnormal: Math.max(0, num(ww.abnormal, def.workshopWeights.abnormal)),
      attendance: Math.max(0, num(ww.attendance, def.workshopWeights.attendance)),
      presentationLeader: Math.max(0, num(ww.presentationLeader, def.workshopWeights.presentationLeader)),
      presentationManager: Math.max(0, num(ww.presentationManager, def.workshopWeights.presentationManager)),
    },
    abnormalDeductPerTime: Math.max(0, num(obj.abnormalDeductPerTime, def.abnormalDeductPerTime)),
    efficiencyRankCount: Math.max(1, num(obj.efficiencyRankCount, def.efficiencyRankCount)),
  };
}

export function loadAttendanceRewardStore(): IAttendanceRewardStore {
  try {
    const raw = localStorage.getItem(getUserScopedKey(ATTENDANCE_REWARD_KEY));
    if (!raw) {
      return {
        rules: normRules(null),
        overrides: {},
        penalties: [],
        abnormalReports: [],
        scores: {},
      };
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const overridesRaw = (parsed.overrides && typeof parsed.overrides === 'object'
      ? parsed.overrides : {}) as Record<string, unknown>;
    const overrides: Record<string, IEmployeeRewardOverride> = {};
    for (const [id, v] of Object.entries(overridesRaw)) {
      if (!v || typeof v !== 'object') continue;
      const o = v as Record<string, unknown>;
      const out: IEmployeeRewardOverride = {};
      if (o.employmentType === 'monthly_hourly' || o.employmentType === 'piece' || o.employmentType === 'other') {
        out.employmentType = o.employmentType;
      }
      if (o.evalOptIn === true) out.evalOptIn = true;
      if (o.evalOptIn === false) out.evalOptIn = false;
      if (Object.keys(out).length) overrides[id] = out;
    }
    const penalties: IQualityPenaltyRecord[] = [];
    if (Array.isArray(parsed.penalties)) {
      for (const item of parsed.penalties) {
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        const monthKey = String(o.monthKey ?? '').trim();
        const employeeId = String(o.employeeId ?? '').trim();
        if (!monthKey || !employeeId) continue;
        const penaltyAmount = typeof o.amount === 'number' && Number.isFinite(o.amount) && o.amount > 0
          ? Number(o.amount.toFixed(2))
          : 0;
        penalties.push({
          id: String(o.id ?? `qp-${monthKey}-${penalties.length}`),
          monthKey,
          employeeId,
          date: String(o.date ?? ''),
          category: o.category === 'site' ? 'site' : 'quality',
          docNo: String(o.docNo ?? ''),
          reason: String(o.reason ?? ''),
          ...(penaltyAmount > 0 ? { amount: penaltyAmount } : {}),
        });
      }
    }
    const abnormalReports: IAbnormalReportRecord[] = [];
    if (Array.isArray(parsed.abnormalReports)) {
      for (const item of parsed.abnormalReports) {
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        const monthKey = String(o.monthKey ?? '').trim();
        if (!monthKey) continue;
        const ws = REWARD_WORKSHOPS.find((w) => w.key === o.workshop);
        if (!ws) continue;
        abnormalReports.push({
          id: String(o.id ?? `ab-${monthKey}-${abnormalReports.length}`),
          monthKey,
          workshop: ws.key,
          date: String(o.date ?? ''),
          description: String(o.description ?? ''),
        });
      }
    }
    const scores: Record<string, IEvalScoreEntry> = {};
    const scoresRaw = (parsed.scores && typeof parsed.scores === 'object'
      ? parsed.scores : {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(scoresRaw)) {
      if (!v || typeof v !== 'object') continue;
      const o = v as Record<string, unknown>;
      const out: IEvalScoreEntry = {};
      if (typeof o.manager === 'number' && Number.isFinite(o.manager)) out.manager = o.manager;
      if (typeof o.leader === 'number' && Number.isFinite(o.leader)) out.leader = o.leader;
      if (Object.keys(out).length) scores[k] = out;
    }
    return {
      rules: normRules(parsed.rules),
      overrides,
      penalties,
      abnormalReports,
      scores,
    };
  } catch {
    return {
      rules: normRules(null),
      overrides: {},
      penalties: [],
      abnormalReports: [],
      scores: {},
    };
  }
}

export function saveAttendanceRewardStore(store: IAttendanceRewardStore): void {
  try {
    localStorage.setItem(getUserScopedKey(ATTENDANCE_REWARD_KEY), JSON.stringify(store));
  } catch { /* ignore */ }
}

// ==================== 日期与考勤工具 ====================

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseMonthKey(monthKey: string): { year: number; month: number } | null {
  const m = String(monthKey || '').trim().match(/^(\d{4})[-/.](\d{1,2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

export function currentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
}

export function daysInMonthOf(monthKey: string): number {
  const p = parseMonthKey(monthKey);
  if (!p) return 30;
  return new Date(p.year, p.month, 0).getDate();
}

function normDateStr(v: string | undefined): string {
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!m) return '';
  return `${m[1]}-${pad2(Number(m[2]))}-${pad2(Number(m[3]))}`;
}

/** 读出某阶段的集体停产日期（兼容 YYYY-M / YYYY-MM 两种键） */
export function stopDaysOfMonth(
  stopDates: Record<string, Record<string, number[]>> | undefined,
  monthKey: string,
  stageLabel: string,
): Set<number> {
  const p = parseMonthKey(monthKey);
  if (!stopDates || !p) return new Set<number>();
  const keys = [`${p.year}-${p.month}`, `${p.year}-${pad2(p.month)}`];
  const byStage = keys.map((k) => stopDates[k]).find((x) => x && typeof x === 'object');
  const days = byStage?.[stageLabel] || [];
  return new Set(days.map((d) => Number(d)).filter((d) => d >= 1 && d <= 31));
}

export interface IAttendanceTally {
  /** 当月是否有该员工的任何考勤记录 */
  hasData: boolean;
  /** 请假 / 调休次数（半天 0.5 次，已剔除集体停产日） */
  leaveTimes: number;
  /** 旷工天数 */
  absentDays: number;
  /** 当月出勤总天数（出勤 1 天 = 1，半天 = 0.5；2026-12-21 新增） */
  attendDays: number;
}

export function tallyAttendance(
  records: IAttendanceRecord[],
  employeeId: string,
  monthKey: string,
  stopDays: Set<number>,
): IAttendanceTally {
  let hasData = false;
  let leaveTimes = 0;
  let absentDays = 0;
  let attendDays = 0;
  const prefix = `${monthKey}-`;
  for (const r of records) {
    if (r.employeeId !== employeeId) continue;
    const date = String(r.date ?? '').trim();
    if (!date.startsWith(prefix)) continue;
    hasData = true;
    const day = Number(date.slice(prefix.length, prefix.length + 2));
    if (Number.isFinite(day) && stopDays.has(day)) continue;
    switch (r.status) {
      case 'full':
        attendDays += 1;
        break;
      case 'half':
        attendDays += 0.5;
        leaveTimes += 0.5;
        break;
      case 'leave':
      case 'rest':
        leaveTimes += 1;
        break;
      case 'absent':
        absentDays += 1;
        break;
      default:
        break;
    }
  }
  // 消除浮点误差（如 0.5 + 0.5）
  leaveTimes = Math.round(leaveTimes * 100) / 100;
  attendDays = Math.round(attendDays * 100) / 100;
  return { hasData, leaveTimes, absentDays, attendDays };
}

interface ISpanInfo {
  active: boolean;
  prorated: boolean;
}

/** 当月是否在职 + 是否需要 50% 折算（月中入职 / 月底离职） */
export function employeeMonthSpan(emp: IEmployee, monthKey: string): ISpanInfo {
  const p = parseMonthKey(monthKey);
  if (!p) return { active: false, prorated: false };
  const monthStart = `${p.year}-${pad2(p.month)}-01`;
  const monthEnd = `${p.year}-${pad2(p.month)}-${pad2(daysInMonthOf(monthKey))}`;
  const hire = normDateStr(emp.hireDate);
  if (hire && hire > monthEnd) return { active: false, prorated: false };
  const leaveRaw = emp.resignationDate || emp.absenceDate;
  const leave = normDateStr(leaveRaw);
  if (leave && leave < monthStart) return { active: false, prorated: false };
  const midJoin = !!hire && hire > monthStart && hire <= monthEnd;
  const monthEndLeave = !!leave && leave >= monthStart && leave <= monthEnd;
  return { active: true, prorated: midJoin || monthEndLeave };
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

// ==================== 参与资格 ====================

export function effectiveEmploymentType(
  workshop: RewardWorkshop,
  override?: IEmployeeRewardOverride,
): EmploymentType {
  if (override?.employmentType) return override.employmentType;
  return workshopMetaOf(workshop).defaultType;
}

/** 是否参加优秀员工评选 */
export function isEvalParticipant(
  workshop: RewardWorkshop,
  override?: IEmployeeRewardOverride,
): boolean {
  const type = effectiveEmploymentType(workshop, override);
  if (type === 'other') return false;
  if (workshop === 'scratching') return override?.evalOptIn === true;
  return type === 'piece';
}

/** 是否参加满勤 */
export function isFullAttendanceParticipant(
  workshop: RewardWorkshop,
  override?: IEmployeeRewardOverride,
): boolean {
  const type = effectiveEmploymentType(workshop, override);
  if (type === 'other') return false;
  if (isEvalParticipant(workshop, override)) return false;
  return true;
}

// ==================== 满勤计算 ====================

export interface IFullAttendanceRow {
  employeeId: string;
  name: string;
  department: string;
  position: string;
  workshop: RewardWorkshop;
  workshopLabel: string;
  employmentType: EmploymentType;
  leaveTimes: number;
  absentDays: number;
  prorated: boolean;
  baseAmount: number;
  deductAmount: number;
  amount: number;
  note: string;
}

export function computeFullAttendance(
  monthKey: string,
  employees: IEmployee[],
  attendanceRecords: IAttendanceRecord[],
  store: IAttendanceRewardStore,
  stopDates?: Record<string, Record<string, number[]>>,
): IFullAttendanceRow[] {
  const rules = store.rules;
  const rows: IFullAttendanceRow[] = [];
  for (const emp of employees) {
    const workshop = workshopOfDepartment(emp.department);
    if (!workshop) continue;
    const span = employeeMonthSpan(emp, monthKey);
    if (!span.active) continue;
    const override = store.overrides[emp.id];
    if (!isFullAttendanceParticipant(workshop, override)) continue;

    const stopDays = stopDaysOfMonth(stopDates, monthKey, workshopMetaOf(workshop).stageLabel);
    const tally = tallyAttendance(attendanceRecords, emp.id, monthKey, stopDays);
    const baseAmount = rules.fullBase;
    let deductAmount = 0;
    let amount = 0;
    let note = '';
    if (!tally.hasData) {
      note = '当月无考勤记录，按 0 计';
    } else if (tally.absentDays > 0) {
      deductAmount = baseAmount;
      amount = 0;
      note = `有旷工 ${tally.absentDays} 天，满勤为 0`;
    } else if (tally.leaveTimes >= rules.fullZeroAtTimes) {
      deductAmount = baseAmount;
      amount = 0;
      note = `请假 / 调休累计 ${tally.leaveTimes} 次（达到 ${rules.fullZeroAtTimes} 次），满勤为 0`;
    } else {
      deductAmount = Math.min(baseAmount, rules.fullDeductPerTime * tally.leaveTimes);
      amount = Math.max(0, baseAmount - deductAmount);
      note = tally.leaveTimes > 0
        ? `请假 / 调休 ${tally.leaveTimes} 次，扣 ${deductAmount} 元`
        : '满勤';
    }
    // 2026-12-21：当月离职 / 入职人员用于 50% 折算的前提 —— 当月出勤总天数 ≥ 15 天
    const PRORATE_MIN_ATTEND_DAYS = 15;
    const prorated = span.prorated && tally.attendDays >= PRORATE_MIN_ATTEND_DAYS;
    if (span.prorated && tally.hasData && tally.attendDays < PRORATE_MIN_ATTEND_DAYS) {
      deductAmount = baseAmount;
      amount = 0;
      note = `当月出勤 ${tally.attendDays} 天（不足 ${PRORATE_MIN_ATTEND_DAYS} 天），月中入职 / 月底离职不折算，满勤为 0`;
    } else if (amount > 0 && prorated) {
      amount = round2(amount * rules.fullProrateRate);
      note += `；月中入职 / 月底离职按 ${Math.round(rules.fullProrateRate * 100)}% 折算`;
    } else if (prorated) {
      note += '；月中入职 / 月底离职按 50% 折算';
    }
    rows.push({
      employeeId: emp.id,
      name: emp.name || '',
      department: emp.department || '',
      position: emp.position || '',
      workshop,
      workshopLabel: workshopMetaOf(workshop).label,
      employmentType: effectiveEmploymentType(workshop, override),
      leaveTimes: tally.leaveTimes,
      absentDays: tally.absentDays,
      prorated,
      baseAmount,
      deductAmount,
      amount,
      note,
    });
  }
  const order: Record<RewardWorkshop, number> = { bagging: 0, inoculation: 1, scratching: 2, harvest: 3 };
  rows.sort((a, b) => {
    if (order[a.workshop] !== order[b.workshop]) return order[a.workshop] - order[b.workshop];
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  return rows;
}

// ==================== 采收个人产量 ====================

const HARVEST_PERSONAL_QTY_POSITION = '切根分选工';

/**
 * 四阶段（采收）每人当月个人产量（kg），口径与总工资「切根分选工」均分一致：
 *  - 切根分选工：批次一总量 ÷ 组内人数 +（未请假时）批次二总量 ÷ 未请假人数；
 *  - 其他岗位：取记录 quantity；缺失时回退岗位明细合计。
 * key = 姓名（去首尾空格）
 */
export function computeHarvestPersonalOutput(
  records: AnyStagePieceworkRecord[],
  monthKey: string,
): Map<string, number> {
  const p = parseMonthKey(monthKey);
  const out = new Map<string, number>();
  if (!p) return out;

  const inMonth = records.filter((r) => {
    if (r.stageKey !== 'harvest') return false;
    if (r.year !== p.year || r.month !== p.month) return false;
    return typeof (r as IHarvestRecord).groupId === 'string';
  }) as IHarvestRecord[];
  if (inMonth.length === 0) return out;

  const meta = new Map<string, { groupSize: number; remainingCount: number; secondaryTotal: number }>();
  for (const r of inMonth) {
    const k = `${r.year}-${r.month}-${r.day}__${r.groupId}`;
    const m = meta.get(k) || { groupSize: 0, remainingCount: 0, secondaryTotal: 0 };
    m.groupSize += 1;
    if (!r.isOnLeave) {
      m.secondaryTotal = r.batchSecondaryTotalYield || 0;
      m.remainingCount += 1;
    }
    meta.set(k, m);
  }

  for (const r of inMonth) {
    const name = String(r.name || '').trim();
    if (!name) continue;
    let qty = 0;
    if ((r.position || '') === HARVEST_PERSONAL_QTY_POSITION) {
      const m = meta.get(`${r.year}-${r.month}-${r.day}__${r.groupId}`);
      const primaryShare = m && m.groupSize > 0 ? (r.batchPrimaryTotalYield || 0) / m.groupSize : 0;
      qty = primaryShare;
      if (!r.isOnLeave && m && m.remainingCount > 0) {
        qty += (m.secondaryTotal || 0) / m.remainingCount;
      }
    } else {
      const rawQty = Number((r as unknown as { quantity?: number }).quantity);
      if (Number.isFinite(rawQty) && rawQty !== 0) {
        qty = rawQty;
      } else if (r.positionDetail && typeof r.positionDetail === 'object') {
        qty = Object.values(r.positionDetail).reduce(
          (sum, d) => sum + (Number(d?.qty) || 0),
          0,
        );
      }
    }
    out.set(name, (out.get(name) || 0) + qty);
  }
  return out;
}

// ==================== 优秀员工评选计算 ====================

export type EvalResult = '优秀员工' | '入围' | '候选' | '未入选';

export interface IEvalRow {
  employeeId: string;
  name: string;
  department: string;
  position: string;
  workshop: RewardWorkshop;
  attendanceScore: number;
  abnormalScore: number;
  qualitySiteScore: number;
  efficiencyScore: number;
  presentationScore: number;
  total: number;
  rank: number;
  result: EvalResult;
  reward: number;
  leaveTimes: number;
  absentDays: number;
  harvestOutput: number;
  efficiencyRank: number | null;
  leaderRaw?: number;
  managerRaw?: number;
  note: string;
}

export function computeEvalRows(
  workshop: RewardWorkshop,
  monthKey: string,
  employees: IEmployee[],
  attendanceRecords: IAttendanceRecord[],
  store: IAttendanceRewardStore,
  stopDates?: Record<string, Record<string, number[]>>,
  harvestOutputByName?: Map<string, number>,
  perfStore?: PerfDeductionStore,
): IEvalRow[] {
  const rules = store.rules;
  const meta = workshopMetaOf(workshop);
  const stopDays = stopDaysOfMonth(stopDates, monthKey, meta.stageLabel);
  const isHarvest = workshop === 'harvest';

  // 参与评优的员工基础信息
  interface Base {
    emp: IEmployee;
    tally: IAttendanceTally;
  }
  const bases: Base[] = [];
  for (const emp of employees) {
    if (workshopOfDepartment(emp.department) !== workshop) continue;
    if (!employeeMonthSpan(emp, monthKey).active) continue;
    if (!isEvalParticipant(workshop, store.overrides[emp.id])) continue;
    bases.push({
      emp,
      tally: tallyAttendance(attendanceRecords, emp.id, monthKey, stopDays),
    });
  }

  // 采收效率排名（按个人月产量降序）
  const effRankByEmpId = new Map<string, number>();
  if (isHarvest) {
    const withOutput = bases.map((b) => ({
      id: b.emp.id,
      qty: harvestOutputByName?.get((b.emp.name || '').trim()) || 0,
    }));
    withOutput.sort((a, b) => b.qty - a.qty);
    withOutput.forEach((item, idx) => {
      if (item.qty > 0 && idx < rules.efficiencyRankCount) effRankByEmpId.set(item.id, idx + 1);
    });
  }

  // 当月该车间异常报备条数
  const abnormalCount = isHarvest
    ? 0
    : store.abnormalReports.filter((r) => r.monthKey === monthKey && r.workshop === workshop).length;

  // 当月有品质 / 现场处罚的员工集合（2026-12-24：绩效考核统一台账也参与关联）
  // 来源①：基础台账处罚记录（按 employeeId）；来源②：总工资录入 / 台账手动归类为「品质处罚 / 现场处罚」的绩效考核扣除（按姓名）。
  const penalizedIds = new Set<string>();
  const perfPenalizedNames = new Set<string>();
  if (isHarvest) {
    for (const r of store.penalties) {
      if (r.monthKey === monthKey) penalizedIds.add(r.employeeId);
    }
    const mm = /^(\d{4})-(\d{1,2})$/.exec(String(monthKey || '').trim());
    if (mm && perfStore) {
      const y = Number(mm[1]);
      const mo = Number(mm[2]);
      for (const [mk, byName] of Object.entries(perfStore)) {
        const pm = /^(\d{4})-(\d{1,2})$/.exec(String(mk || '').trim());
        if (!pm || Number(pm[1]) !== y || Number(pm[2]) !== mo) continue;
        for (const [name, person] of Object.entries(byName || {})) {
          const entries = Array.isArray(person?.entries) ? person.entries : [];
          const hasQualityPenalty = entries.length > 0
            ? entries.some((e) => e.category === 'quality' || e.category === 'site')
            : (person?.category === 'quality' || person?.category === 'site');
          if (hasQualityPenalty) perfPenalizedNames.add(String(name || '').trim());
        }
      }
    }
  }

  const rows: IEvalRow[] = bases.map(({ emp, tally }) => {
    const scoreEntry = store.scores[scoreKeyOf(monthKey, emp.id)] || {};

    let attendanceScore: number;
    if (tally.absentDays > 0) {
      attendanceScore = 0;
    } else {
      const maxAtt = isHarvest ? rules.harvestWeights.attendance : rules.workshopWeights.attendance;
      attendanceScore = Math.max(0, maxAtt - rules.attendanceDeductPerTime * tally.leaveTimes);
    }

    let abnormalScore = 0;
    let qualitySiteScore = 0;
    let efficiencyScore = 0;
    let presentationScore = 0;
    let harvestOutput = 0;
    let efficiencyRank: number | null = null;
    const notes: string[] = [];

    if (isHarvest) {
      const w = rules.harvestWeights;
      const penalized = penalizedIds.has(emp.id) || perfPenalizedNames.has(String(emp.name || '').trim());
      qualitySiteScore = penalized ? 0 : w.qualitySite;
      if (penalized) notes.push('当月有品质 / 现场处罚，品质与现场得 0 分');
      harvestOutput = harvestOutputByName?.get((emp.name || '').trim()) || 0;
      efficiencyRank = effRankByEmpId.get(emp.id) ?? null;
      efficiencyScore = efficiencyRank != null ? w.efficiency : 0;
      if (efficiencyRank == null) notes.push('个人月产量未进入前 ' + rules.efficiencyRankCount + ' 名，效率得 0 分');
      const managerRaw = scoreEntry.manager;
      if (typeof managerRaw === 'number') {
        presentationScore = (Math.min(100, Math.max(0, managerRaw)) / 100) * w.presentation;
      } else {
        notes.push('未录入管理评议，平时表现按 0 分计');
      }
      if (tally.absentDays > 0) notes.push('有旷工记录，出勤分 0 分');
    } else {
      const w = rules.workshopWeights;
      abnormalScore = Math.max(0, w.abnormal - rules.abnormalDeductPerTime * abnormalCount);
      if (abnormalCount > 0) {
        notes.push(`当月异常报备 ${abnormalCount} 条，异常报备扣 ${w.abnormal - abnormalScore} 分`);
      }
      const leaderRaw = scoreEntry.leader;
      const managerRaw = scoreEntry.manager;
      if (typeof leaderRaw === 'number') {
        presentationScore += (Math.min(100, Math.max(0, leaderRaw)) / 100) * w.presentationLeader;
      }
      if (typeof managerRaw === 'number') {
        presentationScore += (Math.min(100, Math.max(0, managerRaw)) / 100) * w.presentationManager;
      }
      if (typeof leaderRaw !== 'number' && typeof managerRaw !== 'number') {
        notes.push('未录入班长 / 主管评议，平时表现按 0 分计');
      }
      if (tally.absentDays > 0) notes.push('有旷工记录，出勤分 0 分');
    }

    const total = round2(attendanceScore + abnormalScore + qualitySiteScore + efficiencyScore + presentationScore);
    return {
      employeeId: emp.id,
      name: emp.name || '',
      department: emp.department || '',
      position: emp.position || '',
      workshop,
      attendanceScore: round2(attendanceScore),
      abnormalScore: round2(abnormalScore),
      qualitySiteScore: round2(qualitySiteScore),
      efficiencyScore: round2(efficiencyScore),
      presentationScore: round2(presentationScore),
      total,
      rank: 0,
      result: '未入选' as EvalResult,
      reward: 0,
      leaveTimes: tally.leaveTimes,
      absentDays: tally.absentDays,
      harvestOutput: round2(harvestOutput),
      efficiencyRank,
      leaderRaw: scoreEntry.leader,
      managerRaw: scoreEntry.manager,
      note: notes.join('；'),
    };
  });

  rows.sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    if (b.attendanceScore !== a.attendanceScore) return b.attendanceScore - a.attendanceScore;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  rows.forEach((row, idx) => {
    row.rank = idx + 1;
    if (row.rank <= rules.winnerCount && row.total >= rules.evalThreshold) {
      row.result = '优秀员工';
      row.reward = rules.rewards[workshop] || 0;
    } else if (row.rank <= rules.shortlistCount) {
      row.result = '入围';
    } else if (row.rank <= rules.candidateCount) {
      row.result = '候选';
    } else {
      row.result = '未入选';
    }
  });

  return rows;
}
