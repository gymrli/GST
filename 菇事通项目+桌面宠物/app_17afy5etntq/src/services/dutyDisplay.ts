/**
 * 「月度计件预览总表」逐日格子的显示判定（2026-11-22 用户需求）
 *
 * 规则（优先级从高到低）：
 *   ① 非本部门员工 → 空值（不参与本模块核算的行）；
 *   ② 强制设定的「班组长日期」→ 当日显示 系数金额（当日计件平均工资 × 小组长系数），未出勤显示「/」；
 *   ③ 强制设定的「计时出勤日期」→ 当日显示 包月计时金额，未出勤显示「/」；
 *   ④ 班组长行（本人是班/组长，未强制设定）→ 沿用原口径：显示该角色系数算出的金额；
 *      当日对应阶段**无产量**（无系数金额）但本人出勤 → 显示「计时」（2026-12-15 需求 3）；
 *   ⑤ 普工：有计件产量 → 显示产量；出勤但无产量 → 显示「计时」；未出勤 → 显示「/」。
 *
 * 注意：④⑤ 的「/」与「计时」是 2026-11-22 起的新口径（此前空着或直接显示数值）。
 */
import { dayDutyOf, type IDutyRange } from '@/services/dutyRanges';

/** 某人本月的显示所需数据（页面预先算好，表格只做判定） */
export interface IDutyInfo {
  range?: IDutyRange;
  /** 人员档案部门是否归口到当前模块（false → 整行空值） */
  deptMatched: boolean;
  /** 出勤日（考勤 full / half） */
  attended: Set<number>;
  /** day → 班组长系数金额（已乘系数） */
  leaderAmount: Map<number, number>;
  /** day → 包月计时金额（出勤 + 加班） */
  timedAmount: Map<number, number>;
  /**
   * 临时班/组长任职日（2026-12-07）
   *
   * 命中日期显示「临时部门当日人均 × 系数」；未出勤显示「/」。
   */
  tempLeaderDays?: Set<number>;
  /** day → 临时班/组长当日金额（已乘系数） */
  tempLeaderAmount?: Map<number, number>;
}

/** 单元格内容 */
export type DutyCell =
  | { kind: 'empty' }
  | { kind: 'slash' }
  | { kind: 'text'; text: string }
  | { kind: 'money'; value: number }
  | { kind: 'qty'; value: number };

const EMPTY: DutyCell = { kind: 'empty' };
const SLASH: DutyCell = { kind: 'slash' };

export function resolveDutyCell(args: {
  info: IDutyInfo | undefined;
  day: number;
  /** 本人是否是班/组长行（表尾班组长行） */
  isLeaderRow: boolean;
  /** 当日个人产量（普工口径）；undefined = 该表无此数据 */
  qty?: number;
  /** 班组长行当日金额（已有口径，含角色系数） */
  leaderWage?: number;
}): DutyCell {
  const { info, day, isLeaderRow, qty, leaderWage } = args;
  if (info && !info.deptMatched) return EMPTY;
  const attended = info ? info.attended.has(day) : false;
  const duty = info ? dayDutyOf(info.range, day) : '';

  // 2026-12-07：临时班/组长任职日优先（未出勤显示「/」，出勤显示人均 × 系数）
  if (info?.tempLeaderDays?.has(day)) {
    if (!attended) return SLASH;
    /**
     * 2026-12-09：当日没有计件记录 → 人均无从计算（金额表里没有这一天）。
     * 原来回落 0 会显示「0.00」，看起来像工资被扣光；现在留空，交给用户核对。
     */
    const amt = info?.tempLeaderAmount?.get(day);
    if (amt === undefined) return EMPTY;
    return { kind: 'money', value: amt };
  }
  if (duty === 'leader') {
    if (!attended) return SLASH;
    const v = info?.leaderAmount.get(day) ?? 0;
    return { kind: 'money', value: v };
  }
  if (duty === 'timed') {
    if (!attended) return SLASH;
    const v = info?.timedAmount.get(day) ?? 0;
    return { kind: 'money', value: v };
  }
  if (isLeaderRow) {
    /**
     * 2026-12-15 需求 3：班长 / 组长当日**对应阶段无产量**（逐日系数金额缺失），
     * 但本人出勤了 → 这一天改按计时计算，格子显示「计时」（与普工「出勤无产量」一致）。
     */
    if (leaderWage === undefined) return attended ? { kind: 'text', text: '计时' } : SLASH;
    if (!attended && !(leaderWage > 0)) return SLASH;
    return { kind: 'money', value: leaderWage };
  }
  // 普工：产量 → 「计时」 → 「/」
  if (qty !== undefined && qty > 0) return { kind: 'qty', value: qty };
  if (attended) return { kind: 'text', text: '计时' };
  return SLASH;
}

/**
 * 每日「产量 + 金额」双列判定（2026-11-24 用户需求）
 *
 * 预览总表每个日期拆成两列：左边产量、右边金额（鲜菇采收按岗位再各拆一份）。
 * 沿用 `resolveDutyCell` 的优先级，只是把「一个格子」拆成两个：
 *
 *   情形              产量列        金额列
 *   非本部门            空            空
 *   班组长日·未出勤      「/」          空
 *   班组长日·出勤        空            系数金额
 *   计时日·未出勤        「/」          空
 *   计时日·出勤         「计时」        计时金额
 *   普通日·有产量        产量          当日计件金额（0 元留空）
 *   普通日·出勤无产量    「计时」        空
 *   普通日·未出勤        「/」          空
 */
export interface IDutyPair {
  /** 产量列 */
  qty: DutyCell;
  /** 金额列 */
  money: DutyCell;
}

export function resolveDutyPair(args: {
  info: IDutyInfo | undefined;
  day: number;
  /** 本人是否是班/组长行（表尾班组长行） */
  isLeaderRow: boolean;
  /** 当日个人产量；undefined = 该表无此数据 */
  qty?: number;
  /** 当日计件金额（普工行）；undefined / 0 → 金额列留空 */
  wage?: number;
  /** 班组长行当日金额（含角色系数） */
  leaderWage?: number;
}): IDutyPair {
  const { info, day, isLeaderRow, qty, wage, leaderWage } = args;
  if (info && !info.deptMatched) return { qty: EMPTY, money: EMPTY };
  const attended = info ? info.attended.has(day) : false;
  const duty = info ? dayDutyOf(info.range, day) : '';

  // 2026-12-07：临时班/组长任职日优先（未出勤显示「/」，出勤显示人均 × 系数）
  if (info?.tempLeaderDays?.has(day)) {
    if (!attended) return { qty: SLASH, money: EMPTY };
    const amt = info?.tempLeaderAmount?.get(day);
    if (amt === undefined) return { qty: EMPTY, money: EMPTY };
    return { qty: EMPTY, money: { kind: 'money', value: amt } };
  }
  if (duty === 'leader') {
    if (!attended) return { qty: SLASH, money: EMPTY };
    return { qty: EMPTY, money: { kind: 'money', value: info?.leaderAmount.get(day) ?? 0 } };
  }
  if (duty === 'timed') {
    if (!attended) return { qty: SLASH, money: EMPTY };
    return { qty: { kind: 'text', text: '计时' }, money: { kind: 'money', value: info?.timedAmount.get(day) ?? 0 } };
  }
  if (isLeaderRow) {
    /**
     * 2026-12-15 需求 3：班长 / 组长当日对应阶段无产量但本人出勤 → 显示「计时」
     * （产量列），金额列留空（计时金额统一计入「鹿茸菇计时（元）」列）。
     */
    if (leaderWage === undefined) {
      return attended
        ? { qty: { kind: 'text', text: '计时' }, money: EMPTY }
        : { qty: SLASH, money: EMPTY };
    }
    if (!attended && !(leaderWage > 0)) return { qty: SLASH, money: EMPTY };
    return { qty: EMPTY, money: { kind: 'money', value: leaderWage } };
  }
  // 普工：有产量 → 产量 + 金额；出勤无产量 → 「计时」；未出勤 → 「/」
  if (qty !== undefined && qty > 0) {
    return {
      qty: { kind: 'qty', value: qty },
      money: wage !== undefined && wage > 0 ? { kind: 'money', value: wage } : EMPTY,
    };
  }
  if (attended) return { qty: { kind: 'text', text: '计时' }, money: EMPTY };
  return { qty: SLASH, money: EMPTY };
}

/**
 * 班/组长行「当月合计」的展示口径（2026-11-24 用户需求）
 *
 * 背景：用户在预览总表里核对「小组长每日工资相加」与尾列金额，发现差异很大。
 * 原因是有强制设定的行（如范占波 1-13 计时日 / 14-30 班组长日）尾列仍用旧口径
 * （`calcLeaderWageMonthly` 把**所有出勤日**都按「基数 × 系数」累加），
 * 而每日格子已按新口径显示「计时日 = 包月计时金额、班组长日 = 基数 × 系数」。
 *
 * 现口径：**有强制设定时，尾列 = 每日格子金额之和**；没有设定时沿用原合计（二者本就相等）。
 */
export function leaderMonthTotalOf(args: {
  info?: IDutyInfo;
  daysInMonth: number;
  /** 无强制设定时的原合计（`LeaderSummaryRow.totalWage`） */
  fallbackTotal: number;
  /** day → 原口径当日金额（`LeaderSummaryRow.dailyWage`） */
  leaderDaily?: Map<number, number>;
}): number {
  const { info, daysInMonth, fallbackTotal, leaderDaily } = args;
  const range = info?.range;
  const hasRange = !!range && (!!range.leaderFrom || !!range.timedFrom);
  if (!hasRange) return fallbackTotal;
  let sum = 0;
  for (let day = 1; day <= daysInMonth; day++) {
    const pair = resolveDutyPair({
      info,
      day,
      isLeaderRow: true,
      leaderWage: leaderDaily?.get(day),
    });
    if (pair.money.kind === 'money') sum += pair.money.value;
  }
  return Number(sum.toFixed(2));
}

/**
 * 2026-12-09：在 `leaderMonthTotalOf` 基础上剔除「原部门计件冲突日」的金额。
 *
 * 用户口径：原部门计件 与 临时任职只能保持一个，冲突时**原部门计件优先**。
 * 冲突日不进 `tempLeaderDays`，逐日格会回落成原部门计件金额；
 * 若该行同时有「班组长日期 / 计时出勤日期」（历史脏数据），`leaderMonthTotalOf`
 * 会逐日求和并把这些钱带进临时行合计 —— 这里扣掉，保证「合计 = 临时任职金额之和」。
 */
export function leaderMonthTotalWithExclusions(args: {
  info?: IDutyInfo;
  daysInMonth: number;
  fallbackTotal: number;
  leaderDaily?: Map<number, number>;
  /** 需要从合计中剔除的日号（原部门计件冲突日） */
  excludeDays?: Set<number>;
}): number {
  const base = leaderMonthTotalOf(args);
  const { info, daysInMonth, leaderDaily, excludeDays } = args;
  if (!excludeDays || excludeDays.size === 0) return base;
  const range = info?.range;
  const hasRange = !!range && (!!range.leaderFrom || !!range.timedFrom);
  // 无强制设定时合计来自 dailyWage（冲突日本就没有值），无需再扣
  if (!hasRange) return base;
  let deduct = 0;
  for (const day of excludeDays) {
    if (day < 1 || day > daysInMonth) continue;
    const pair = resolveDutyPair({ info, day, isLeaderRow: true, leaderWage: leaderDaily?.get(day) });
    if (pair.money.kind === 'money') deduct += pair.money.value;
  }
  return deduct > 0 ? Number((base - deduct).toFixed(2)) : base;
}

/**
 * 导出用取值（2026-11-22）：金额与产量输出**数字**（Excel 可直接求和），
 * 「计时」「/」输出文字，空值输出空字符串 —— 视觉上与页面完全一致。
 */
export function dutyCellExportValue(cell: DutyCell): string | number {
  switch (cell.kind) {
    case 'empty': return '';
    case 'slash': return '/';
    case 'text': return cell.text;
    case 'money': return Number(cell.value.toFixed(2));
    case 'qty': return Number(cell.value.toFixed(2));
    default: return '';
  }
}

/** 单元格渲染文本（导出/复制用） */
export function dutyCellText(cell: DutyCell): string {
  switch (cell.kind) {
    case 'empty': return '';
    case 'slash': return '/';
    case 'text': return cell.text;
    case 'money': return cell.value.toFixed(2);
    case 'qty': return String(Number(cell.value.toFixed(2)));
    default: return '';
  }
}
