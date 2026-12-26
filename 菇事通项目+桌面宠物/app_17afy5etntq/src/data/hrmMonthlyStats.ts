/**
 * HRM 月度人员流动统计（2026-10-19）
 *
 * 口径（用户 2026-10-19 确认）：
 *   离职率 = 当月离职人数 ÷ 当月平均在职人数，平均在职 = (期初在职 + 期末在职) / 2
 *   入职率 = 当月入职人数 ÷ 期末在职人数
 *
 * 判定规则：
 *   - 期初在职（月初）：入职日期存在且 < 月首，且（无离职日期 或 离职日期 ≥ 月首）
 *   - 期末在职（月末）：入职日期存在且 ≤ 月末，且（无离职日期 或 离职日期 > 月末）
 *   - 当月入职：入职日期落在 [月首, 月末]
 *   - 当月离职：离职日期落在 [月首, 月末]
 *
 * 全部为纯函数（不读存储），便于 QA 直接验证。
 */

/** 最小可用员工形状：只需要入职/离职日期 */
export interface MonthlyStaffLike {
  hireDate?: string;
  resignationDate?: string;
}

export interface MonthlyStats {
  /** yyyy-mm */
  month: string;
  /** 月首 yyyy-mm-dd */
  monthStart: string;
  /** 月末 yyyy-mm-dd */
  monthEnd: string;
  /** 期初在职（月初） */
  startHeadcount: number;
  /** 期末在职（月末） */
  endHeadcount: number;
  /** 平均在职 = (期初 + 期末) / 2 */
  avgHeadcount: number;
  /** 当月入职人数 */
  hires: number;
  /** 当月离职人数 */
  departures: number;
  /** 离职率 %（平均在职为 0 时为 null） */
  turnoverRate: number | null;
  /** 入职率 %（期末在职为 0 时为 null） */
  hireRate: number | null;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 取 yyyy-mm-dd 的前 10 位（兼容带时间的值） */
function toYmd(v: unknown): string {
  const s = String(v ?? '').trim();
  return s.length >= 10 ? s.slice(0, 10) : '';
}

/** 字符串日期比较（yyyy-mm-dd 可直接字典序比较） */
function isEmptyDate(v: unknown): boolean {
  return toYmd(v) === '';
}

/**
 * 计算某月的人员流动统计
 * @param month 'yyyy-mm'；传空则默认当月（本地时区）
 */
export function computeMonthlyStats(list: MonthlyStaffLike[], month?: string): MonthlyStats {
  const now = new Date();
  const ym = (month && /^\d{4}-\d{2}$/.test(month) ? month : `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`);
  const [yearStr, monStr] = ym.split('-');
  const year = Number(yearStr);
  const mon = Number(monStr);
  const lastDay = new Date(year, mon, 0).getDate();
  const monthStart = `${ym}-01`;
  const monthEnd = `${ym}-${pad2(lastDay)}`;

  let startHeadcount = 0;
  let endHeadcount = 0;
  let hires = 0;
  let departures = 0;

  for (const p of list) {
    const hire = toYmd(p?.hireDate);
    const resign = toYmd(p?.resignationDate);
    const resigned = !isEmptyDate(resign);

    // 期初在职：月首之前已入职，且月首时还没离职
    if (hire && hire < monthStart && (!resigned || resign >= monthStart)) {
      startHeadcount++;
    }
    // 期末在职：月末前已入职，且月末时仍在职（离职日期晚于月末）
    if (hire && hire <= monthEnd && (!resigned || resign > monthEnd)) {
      endHeadcount++;
    }
    if (hire && hire >= monthStart && hire <= monthEnd) {
      hires++;
    }
    if (resigned && resign >= monthStart && resign <= monthEnd) {
      departures++;
    }
  }

  const avgHeadcount = (startHeadcount + endHeadcount) / 2;
  const turnoverRate = avgHeadcount > 0 ? (departures / avgHeadcount) * 100 : null;
  const hireRate = endHeadcount > 0 ? (hires / endHeadcount) * 100 : null;

  return {
    month: ym,
    monthStart,
    monthEnd,
    startHeadcount,
    endHeadcount,
    avgHeadcount,
    hires,
    departures,
    turnoverRate,
    hireRate,
  };
}

/** 百分比展示（保留 1 位小数；无数据时返回 '-'） */
export function formatRate(rate: number | null): string {
  if (rate === null || !isFinite(rate)) return '-';
  return `${rate.toFixed(1)}%`;
}

/** 当前月（本地时区）的 'yyyy-mm' */
export function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
}

/** 生成最近 N 个月的 'yyyy-mm' 列表（从旧到新，含当前月） */
export function recentMonths(count = 12): string[] {
  const now = new Date();
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
  }
  return out;
}
