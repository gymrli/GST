export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 业务时区固定 UTC+8，不依赖部署机 TZ（用 getUTC* 读取） */
function nowCn(): Date {
  return new Date(Date.now() + 8 * 3600 * 1000);
}

export function currentMonth(): string {
  const d = nowCn();
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
}

export function currentDate(): string {
  const d = nowCn();
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** 允许 YYYY-MM（兼容不补零的 YYYY-M），非法输入回落到当前月 */
export function normalizeMonth(v?: string | null): string {
  const s = String(v || '').trim();
  const m = /^(\d{4})-(\d{1,2})$/.exec(s);
  if (!m) return currentMonth();
  const mm = Number(m[2]);
  if (mm < 1 || mm > 12) return currentMonth();
  return `${m[1]}-${pad2(mm)}`;
}

/** 月份键归一：兼容桌面端历史快照的不补零写法（"2026-9" → "2026-09"） */
export function padMonthKey(v: string): string {
  const m = /^(\d{4})-(\d{1,2})$/.exec(v);
  return m ? `${m[1]}-${pad2(Number(m[2]))}` : v;
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

/** 上个月的 YYYY-MM（跨年安全） */
export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1, 1); // 当月 1 号
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

/**
 * 计件历史月份查询权限（2026-11-27 起）：
 * - 目标月 = 当前月 → 永远可查；
 * - 目标月 < 当前月 → 仅当「今天为本月 1~10 号」且「目标月是紧邻的上月」才放行；
 *   11 号起，上月及更早的历史月份（产量 + 工资）一律封禁。
 */
export function canQueryPieceworkMonth(targetMonth: string, now: Date = nowCn()): boolean {
  const cur = `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}`;
  if (targetMonth === cur) return true;
  if (targetMonth > cur) return true; // 未来月（非法输入已由 normalizeMonth 兜底，这里防御）
  // 历史月：只在本月 1~10 号、且是紧邻上月时放行
  const day = now.getUTCDate();
  if (day >= 1 && day <= 10 && targetMonth === previousMonth(cur)) return true;
  return false;
}
