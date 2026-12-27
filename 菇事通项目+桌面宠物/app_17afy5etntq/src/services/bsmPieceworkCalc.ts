/**
 * 双孢菇生产部 · 产能数据计算（纯函数）
 *
 * 口径 1:1 对齐 Excel《双孢菇11月工资汇总》：
 *   参数（单价/补贴/阶梯）、采菇工工资（一期二期拆账）、每天采收汇总、入库核对。
 * 详细公式见 `docs/方案-双孢菇产能数据-UI与功能设计-20261227.md` §1.4 / §6.4。
 *
 * 约束：
 *   - 只做 `import type`，**不 import 任何运行时代码**（无 React、无存储）；
 *     这样本文件可被 node 直接以 TS 方式加载跑回归。
 *   - 所有日期一律 'YYYY-MM-DD' 字符串比较（同格式下字典序 = 时间序），不做时区换算。
 */
import type {
  IBsmFullAttendTier,
  IBsmHarvestRecord,
  IBsmMonthlyTier,
  IBsmPieceRate,
  IBsmPieceworkParams,
  IBsmWageManual,
  IBsmWarehouseMonth,
  BsmTotalTonsSource,
} from '@/data/bsmPiecework';
import type { IAttendanceRecord, IEmployee } from '@/data/personnel';

/** 两位补零 */
export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 把各种输入规范化为 'YYYY-MM-DD'（空/无法识别返回 ''）
 * 支持：'YYYY-MM-DD' / 'YYYY/M/D' / 'YYYY年M月D日' / Excel 日期序列号（1900 日期系统）
 */
export function toYmd(input: unknown): string {
  if (input === null || input === undefined) return '';
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return '';
    if (input < 100000) {
      // Excel 序列号：按 UTC 取值，避免本地时区把「日历日」偏移一天
      const d = new Date(Math.round((input - 25569) * 86400000));
      if (Number.isNaN(d.getTime())) return '';
      return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    }
    const d = new Date(input);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  const s = String(input).trim();
  if (!s) return '';
  // 纯数字文本（外部表格常把日期读成数字文本）
  if (/^\d{5}(?:\.\d+)?$/.test(s)) return toYmd(Number(s));
  const m = /^(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})/.exec(s);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}

/** 'YYYY-MM-DD' 加减天数（非法输入返回 ''） */
export function ymdAddDays(ymd: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 某月的全部日期（'YYYY-MM' → ['YYYY-MM-01', …]） */
export function monthDays(month: string): string[] {
  const m = /^(\d{4})-(\d{2})$/.exec(month || '');
  if (!m) return [];
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const out: string[] = [];
  const d = new Date(y, mo - 1, 1);
  while (d.getMonth() === mo - 1) {
    out.push(`${y}-${pad2(mo)}-${pad2(d.getDate())}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** 某月的首日 / 末日（'YYYY-MM'） */
export function monthRange(month: string): { start: string; end: string } {
  const days = monthDays(month);
  if (days.length === 0) return { start: '', end: '' };
  return { start: days[0], end: days[days.length - 1] };
}

/**
 * 一期 / 二期分界日（Excel E/F 列）
 *   一期 = 入职当天起前 phase1Days 天（入职日为第 1 天，默认 30 → 截止 = 入职+29）
 *   二期 = 入职第 phase1Days+1 天起
 * phase1Days 来自「新人政策 › 政策设置」，与工资表 E/F、H/K、出勤明细、阶段徽标联动。
 */
export function resolvePhaseBoundaries(
  hireDate: string,
  phase1Days = 30,
): { phase1End: string; phase2Start: string } {
  const hire = toYmd(hireDate);
  if (!hire) return { phase1End: '', phase2Start: '' };
  const n = Number.isFinite(phase1Days) && phase1Days >= 1 ? Math.floor(phase1Days) : 30;
  return { phase1End: ymdAddDays(hire, n - 1), phase2Start: ymdAddDays(hire, n) };
}

/** 月度阶梯系数查表（Excel 参数 B30 的 IF 链） */
export function resolveMonthlyFactor(tons: number, tiers: IBsmMonthlyTier[]): number {
  if (!Number.isFinite(tons) || tiers.length === 0) return 0;
  const sorted = [...tiers].sort((a, b) => a.maxTons - b.maxTons);
  for (const t of sorted) {
    if (tons <= t.maxTons) return num(t.factor);
  }
  return num(sorted[sorted.length - 1].factor);
}

/** 全勤奖（只看二期出勤天数；多档取满足条件里奖励最高的） */
export function resolveFullAttendBonus(phase2Days: number, tiers: IBsmFullAttendTier[]): number {
  let bonus = 0;
  for (const t of tiers) {
    if (phase2Days >= num(t.minPhase2Days) && num(t.bonus) > bonus) bonus = num(t.bonus);
  }
  return bonus;
}

/** 阶梯系数「当月总产量」取数（吨） */
export function resolveTotalTons(opts: {
  source: BsmTotalTonsSource;
  warehouseKg: number;
  harvestKg: number;
  manualTons?: number;
}): number {
  if (opts.source === 'manual' && Number.isFinite(opts.manualTons)) return num(opts.manualTons);
  if (opts.source === 'harvest') return num(opts.harvestKg) / 1000;
  // warehouse 口径（默认，与 11 月表一致）：无入库数据时回退采收合计，避免全月系数变 0
  return num(opts.warehouseKg) > 0 ? num(opts.warehouseKg) / 1000 : num(opts.harvestKg) / 1000;
}

// ==================== 每日采收汇总 ====================

export interface IBsmHarvestSummary {
  /** 各品种合计 kg */
  byRate: Record<string, number>;
  /** 总产量 kg */
  totalKg: number;
  /** 计件金额（元） */
  amount: number;
}

/** 某月每人各品种合计 + 金额（对应 Excel「每天采收数据」D–N 列） */
export function summarizeHarvest(
  records: IBsmHarvestRecord[],
  month: string,
  rates: IBsmPieceRate[],
): Map<string, IBsmHarvestSummary> {
  const priceOf = new Map<string, number>();
  for (const r of rates) priceOf.set(r.id, num(r.price));
  const map = new Map<string, IBsmHarvestSummary>();
  for (const rec of records) {
    if (!rec || !rec.date || !rec.date.startsWith(month)) continue;
    let s = map.get(rec.employeeId);
    if (!s) {
      s = { byRate: {}, totalKg: 0, amount: 0 };
      map.set(rec.employeeId, s);
    }
    const quantities = rec.quantities || {};
    for (const rateId of Object.keys(quantities)) {
      const kg = num(quantities[rateId]);
      if (kg === 0) continue;
      s.byRate[rateId] = (s.byRate[rateId] || 0) + kg;
      s.totalKg += kg;
      s.amount += kg * (priceOf.get(rateId) ?? 0);
    }
  }
  return map;
}

/** 某日各品种合计（录入页底部合计行 / 顶部统计） */
export function sumDayByRate(
  records: IBsmHarvestRecord[],
  date: string,
  rates: IBsmPieceRate[],
): { byRate: Record<string, number>; totalKg: number; amount: number } {
  const priceOf = new Map<string, number>();
  for (const r of rates) priceOf.set(r.id, num(r.price));
  const byRate: Record<string, number> = {};
  let totalKg = 0;
  let amount = 0;
  for (const rec of records) {
    if (!rec || rec.date !== date) continue;
    for (const rateId of Object.keys(rec.quantities || {})) {
      const kg = num(rec.quantities[rateId]);
      if (kg === 0) continue;
      byRate[rateId] = (byRate[rateId] || 0) + kg;
      totalKg += kg;
      amount += kg * (priceOf.get(rateId) ?? 0);
    }
  }
  return { byRate, totalKg, amount };
}

// ==================== 出勤天数 ====================

/**
 * 区间出勤天数：`√`(full)=1、`◎`(half)=0.5，其余（调休/请假/旷工）不计。
 * 与 Excel `SUMPRODUCT(√) + 0.5*SUMPRODUCT(◎)` 同口径。
 *
 * @param fromYmd  下界（含；空 = 不限）—— 一期取「入职日」，方案 Q4 采纳「入职前不计」
 * @param toYmdArg 上界（含；空 = 不限）—— 一期取「一期截止日」
 */
export function calcAttendDays(
  records: IAttendanceRecord[],
  employeeId: string,
  month: string,
  fromYmd: string,
  toYmdArg: string,
): number {
  let days = 0;
  for (const r of records) {
    if (!r || r.employeeId !== employeeId) continue;
    if (!r.date || !r.date.startsWith(month)) continue;
    if (fromYmd && r.date < fromYmd) continue;
    if (toYmdArg && r.date > toYmdArg) continue;
    if (r.status === 'full') days += 1;
    else if (r.status === 'half') days += 0.5;
  }
  return days;
}

// ==================== 工资行 ====================

/** 工资行（字段与 Excel A–W 列的对应关系见方案 §1.4） */
export interface IBsmWageRow {
  employeeId: string;
  name: string;
  groupNo: string;
  hireDate: string;
  resignDate: string;
  /** E 一期截止日（入职+29） */
  phase1End: string;
  /** F 二期起算日（入职+30） */
  phase2Start: string;
  /** G 计件工资 */
  pieceAmount: number;
  /** H 一期出勤天数 */
  phase1Days: number;
  /** I 一期出勤补贴 */
  phase1AttendPay: number;
  /** J 一期产量补贴 */
  phase1YieldPay: number;
  /** K 二期出勤天数 */
  phase2Days: number;
  /** L 二期出勤补贴 */
  phase2AttendPay: number;
  /** M 二期产量补贴 */
  phase2YieldPay: number;
  /** N 全勤补贴 */
  fullAttendBonus: number;
  /** O 总出勤天数 */
  totalDays: number;
  /** P 出勤补贴合计 */
  attendPayTotal: number;
  /** Q 优秀员工奖 */
  excellent: number;
  /** R 班组品质奖 */
  teamQuality: number;
  /** S 老带新 */
  referral: number;
  /** T 代理组长 */
  actingLeader: number;
  /** U 合计（元） */
  total: number;
  /** 备注（手工） */
  remark: string;
  /** V 核对提示（如「⚠采收表无此人」） */
  warning: string;
}

export interface IBsmWageRowInput {
  employeeId: string;
  name: string;
  groupNo?: string;
  hireDate?: string;
  resignDate?: string;
  /** 当月计件工资（G） */
  pieceAmount: number;
  /** 一期出勤天数（H） */
  phase1Days: number;
  /** 二期出勤天数（K） */
  phase2Days: number;
  /** 月度阶梯系数（B30） */
  factor: number;
  params: Pick<
    IBsmPieceworkParams,
    'phase1AttendAllowance' | 'phase2AttendAllowance' | 'phase1YieldRatio' | 'fullAttendTiers'
  >;
  manual?: IBsmWageManual;
  /** 当月采收表是否有该人的记录（Excel V 列「⚠采收表无此人」） */
  hasHarvestRecord?: boolean;
  /** 政策设置的一期天数（默认 30；与「新人政策 › 政策设置」联动） */
  policyPhase1Days?: number;
}

/**
 * 计算单行工资（对应 Excel「采菇工工资」一行）
 *
 * 与 Excel 的差异（均为方案 §6.4 已确认项）：
 *   - 入职日期为空时：只算计件工资 G，补贴列一律 0（Excel 显示为空，界面显示「—」）；
 *   - H+K=0 时产量补贴为 0（防除零）。
 */
export function calcWorkerWageRow(input: IBsmWageRowInput): IBsmWageRow {
  const hireDate = toYmd(input.hireDate);
  const { phase1End, phase2Start } = resolvePhaseBoundaries(hireDate, input.policyPhase1Days ?? 30);
  const hasHire = !!hireDate;

  const G = num(input.pieceAmount);
  const H = hasHire ? num(input.phase1Days) : 0;
  const K = hasHire ? num(input.phase2Days) : 0;
  const totalDays = H + K;

  const I = hasHire ? H * num(input.params.phase1AttendAllowance) : 0;
  const L = hasHire ? K * num(input.params.phase2AttendAllowance) : 0;
  const J = hasHire && totalDays > 0 ? (G * H) / totalDays * num(input.params.phase1YieldRatio) : 0;
  const M = hasHire && totalDays > 0 ? (G * K) / totalDays * num(input.factor) : 0;
  const N = hasHire ? resolveFullAttendBonus(K, input.params.fullAttendTiers) : 0;
  const P = I + L + N;

  const manual = input.manual || {};
  const Q = num(manual.excellent);
  const R = num(manual.teamQuality);
  const S = num(manual.referral);
  const T = num(manual.actingLeader);

  const U = G + J + M + P + Q + R + S + T;

  return {
    employeeId: input.employeeId,
    name: input.name,
    groupNo: (input.groupNo || '').trim(),
    hireDate,
    resignDate: toYmd(input.resignDate),
    phase1End,
    phase2Start,
    pieceAmount: G,
    phase1Days: H,
    phase1AttendPay: I,
    phase1YieldPay: J,
    phase2Days: K,
    phase2AttendPay: L,
    phase2YieldPay: M,
    fullAttendBonus: N,
    totalDays,
    attendPayTotal: P,
    excellent: Q,
    teamQuality: R,
    referral: S,
    actingLeader: T,
    total: U,
    remark: manual.remark || '',
    warning: input.hasHarvestRecord === false ? '⚠采收表无此人' : '',
  };
}

export interface IBsmWageBuildInput {
  employees: IEmployee[];
  attendance: IAttendanceRecord[];
  harvestMap: Map<string, IBsmHarvestSummary>;
  params: IBsmPieceworkParams;
  factor: number;
  month: string;
  /** 组别：employeeId → groupNo */
  groupByEmployee: Record<string, string>;
  /** 手工列：`${month}|${employeeId}` → IBsmWageManual */
  manualByKey: Record<string, IBsmWageManual>;
  /** 政策设置的一期天数（默认 30；与「新人政策 › 政策设置」联动） */
  policyPhase1Days?: number;
}

/**
 * 批量生成当月工资行。
 * 行序 = 传入 employees 的顺序（Hook 已按「在职在前 → 当月离职在后」排好，本函数**不再重排**）。
 */
export function buildWageRows(input: IBsmWageBuildInput): IBsmWageRow[] {
  const rows: IBsmWageRow[] = [];
  for (const emp of input.employees) {
    const hireDate = toYmd(emp.hireDate);
    const { phase1End, phase2Start } = resolvePhaseBoundaries(hireDate, input.policyPhase1Days ?? 30);
    const harvest = input.harvestMap.get(emp.id);
    const phase1Days = hireDate
      ? calcAttendDays(input.attendance, emp.id, input.month, hireDate, phase1End)
      : 0;
    const phase2Days = hireDate
      ? calcAttendDays(input.attendance, emp.id, input.month, phase2Start, '')
      : 0;
    rows.push(
      calcWorkerWageRow({
        employeeId: emp.id,
        name: emp.name,
        groupNo: input.groupByEmployee[emp.id] || '',
        hireDate,
        resignDate: emp.resignationDate || emp.absenceDate || '',
        pieceAmount: harvest ? harvest.amount : 0,
        phase1Days,
        phase2Days,
        factor: input.factor,
        params: input.params,
        manual: input.manualByKey[`${input.month}|${emp.id}`],
        hasHarvestRecord: !!harvest,
        policyPhase1Days: input.policyPhase1Days,
      }),
    );
  }
  return rows;
}

/** 合计行（对应 Excel 第 220 行） */
export interface IBsmWageTotals {
  pieceAmount: number;
  phase1Days: number;
  phase1AttendPay: number;
  phase1YieldPay: number;
  phase2Days: number;
  phase2AttendPay: number;
  phase2YieldPay: number;
  fullAttendBonus: number;
  totalDays: number;
  attendPayTotal: number;
  excellent: number;
  teamQuality: number;
  referral: number;
  actingLeader: number;
  total: number;
}

export function sumWageTotals(rows: IBsmWageRow[]): IBsmWageTotals {
  const t: IBsmWageTotals = {
    pieceAmount: 0,
    phase1Days: 0,
    phase1AttendPay: 0,
    phase1YieldPay: 0,
    phase2Days: 0,
    phase2AttendPay: 0,
    phase2YieldPay: 0,
    fullAttendBonus: 0,
    totalDays: 0,
    attendPayTotal: 0,
    excellent: 0,
    teamQuality: 0,
    referral: 0,
    actingLeader: 0,
    total: 0,
  };
  for (const r of rows) {
    t.pieceAmount += r.pieceAmount;
    t.phase1Days += r.phase1Days;
    t.phase1AttendPay += r.phase1AttendPay;
    t.phase1YieldPay += r.phase1YieldPay;
    t.phase2Days += r.phase2Days;
    t.phase2AttendPay += r.phase2AttendPay;
    t.phase2YieldPay += r.phase2YieldPay;
    t.fullAttendBonus += r.fullAttendBonus;
    t.totalDays += r.totalDays;
    t.attendPayTotal += r.attendPayTotal;
    t.excellent += r.excellent;
    t.teamQuality += r.teamQuality;
    t.referral += r.referral;
    t.actingLeader += r.actingLeader;
    t.total += r.total;
  }
  return t;
}

// ==================== 入库核对 ====================

export interface IBsmWarehouseDiffRow {
  /** 入库品项名（未出现在入库里的计件品种也会成行，入库为 0） */
  item: string;
  /** 对应计件品种 id */
  rateIds: string[];
  /** 对应计件品种名（展示用） */
  rateNames: string[];
  /** 采收合计 kg */
  harvested: number;
  /** 入库合计 kg */
  stocked: number;
  /** 相差 = 入库 − 采收 */
  diff: number;
}

/**
 * 入库 vs 采收 核对（对应 Excel「每天采收数据」表尾三行）
 *
 * 口径：按「入库品项」成行；一个入库品项可对应多个计件品种
 * （如 C切入库 = C切 + 切根C菇，11 月表 I223 公式即为此），
 * 相差 = 入库数量 − 对应计件品种采收合计；未被任何入库品项覆盖的计件品种单独成行（入库=0）。
 */
export function calcWarehouseDiff(
  harvestedByRate: Record<string, number>,
  warehouse: IBsmWarehouseMonth | null,
  rates: IBsmPieceRate[],
): IBsmWarehouseDiffRow[] {
  const mapping = warehouse?.itemMapping || {};
  const quantities = warehouse?.quantities || {};
  const rateNameOf = new Map<string, string>();
  for (const r of rates) rateNameOf.set(r.id, r.name);

  // 入库品项 → 品种 id 列表；未配置映射时按「同名匹配」兜底
  const itemToRates = new Map<string, string[]>();
  for (const item of Object.keys(mapping)) {
    itemToRates.set(item, mapping[item] || []);
  }
  for (const item of Object.keys(quantities)) {
    if (itemToRates.has(item)) continue;
    const hit = rates.find((r) => r.name === item);
    itemToRates.set(item, hit ? [hit.id] : []);
  }

  const emitted = new Set<string>();
  const rows: IBsmWarehouseDiffRow[] = [];
  const pushItem = (item: string) => {
    if (emitted.has(item)) return;
    emitted.add(item);
    const rateIds = itemToRates.get(item) || [];
    const harvested = rateIds.reduce((s, id) => s + num(harvestedByRate[id]), 0);
    const stocked = num(quantities[item]);
    rows.push({
      item,
      rateIds,
      rateNames: rateIds.map((id) => rateNameOf.get(id) || id),
      harvested,
      stocked,
      diff: stocked - harvested,
    });
  };

  // 先按品种顺序出行（保持与录入页列顺序一致），再补剩余入库品项
  for (const r of rates) {
    const hit = [...itemToRates.entries()].find(([, ids]) => ids.includes(r.id));
    if (hit) pushItem(hit[0]);
    else if (num(harvestedByRate[r.id]) !== 0) pushItem(r.name);
  }
  for (const item of itemToRates.keys()) pushItem(item);
  return rows;
}

/** 采收各品种合计（入库核对页「采收合计」行） */
export function sumHarvestByRate(
  records: IBsmHarvestRecord[],
  month: string,
  rates: IBsmPieceRate[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rates) out[r.id] = 0;
  for (const rec of records) {
    if (!rec || !rec.date || !rec.date.startsWith(month)) continue;
    for (const rateId of Object.keys(rec.quantities || {})) {
      out[rateId] = (out[rateId] || 0) + num(rec.quantities[rateId]);
    }
  }
  return out;
}

/** 入库合计 kg（所有入库品项之和；用于阶梯系数口径） */
export function sumWarehouseKg(warehouse: IBsmWarehouseMonth | null): number {
  if (!warehouse) return 0;
  return Object.values(warehouse.quantities || {}).reduce((s, v) => s + num(v), 0);
}

// ==================== 行范围与两期满勤（2026-12-27 人工核查反馈） ====================

/**
 * 当月采采收列表的行范围：
 *   - active    在职（含离职日在月末之后的人，当月仍属在职）
 *   - resigned  当月离职（本月内离职，名单中出现且名字标红）
 *   - history   之前的离职人员（仅当该月有采收记录时才出现，用于查询历史采收数据）
 *
 * 返回 null = 不出现在当月列表（未入职 / 离职且当月无记录）。
 */
export type BsmRowScope = 'active' | 'resigned' | 'history';

export function resolveBsmRowScope(
  emp: { hireDate?: string; resignationDate?: string; absenceDate?: string },
  month: string,
  hasRecordInMonth: boolean,
): BsmRowScope | null {
  const { start, end } = monthRange(month);
  if (!start || !end) return null;
  const hire = toYmd(emp.hireDate);
  if (hire && hire > end) return null; // 尚未入职（未填入职日期不排除）
  const resign = toYmd(emp.resignationDate || emp.absenceDate || '');
  if (!resign || resign > end) return 'active'; // 在职（离职日在本月之后仍算在职）
  if (resign >= start) return 'resigned'; // 当月离职
  return hasRecordInMonth ? 'history' : null; // 之前的离职：有当月记录才出现
}

/**
 * 两期「应有出勤天数」（按当月与各期区间的交集计，离职日当天起不再计入）：
 *   一期区间 = [入职, 入职+29]；二期区间 = [入职+30, 转正日)（未转正则到月末）。
 * 用于「是否已满两期」判定：一期出勤 ≥ 一期应有 且 二期出勤 ≥ 二期应有。
 * 一期交集为 0（一期在本月前已结束）→ 返回 0，由调用方按「一期已过」处理。
 */
export function calcPhaseExpectedDays(opts: {
  month: string;
  hireDate: string;
  resignDate?: string;
  phase1End: string;
  phase2Start: string;
  /** 二期结束日（转正日）；空 = 未转正 */
  phase2End?: string;
}): { phase1: number; phase2: number } {
  const days = monthDays(opts.month);
  if (days.length === 0) return { phase1: 0, phase2: 0 };
  const hire = toYmd(opts.hireDate);
  const resign = toYmd(opts.resignDate || '');
  const p1End = toYmd(opts.phase1End);
  const p2Start = toYmd(opts.phase2Start);
  const p2End = toYmd(opts.phase2End || '');
  let p1 = 0;
  let p2 = 0;
  for (const d of days) {
    // 离职日当天起不再计入（与 isEmployeeActiveOn 的「严格晚于」口径一致）
    const attendable = !resign || d < resign;
    if (attendable && p1End && hire && d >= hire && d <= p1End) p1 += 1;
    if (attendable && p2Start && (!p2End || d < p2End)) p2 += 1;
  }
  return { phase1: p1, phase2: p2 };
}
