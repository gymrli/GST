const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function pad2(n: number) {
  return String(n).padStart(2, '0');
}

export function todayCN(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${WEEK[d.getDay()]}`;
}

export function clockCN(d = new Date()) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function currentMonth(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

/** 'YYYY-MM-DD' → 'MM-DD' */
export function mmdd(date?: string | null) {
  return date ? date.slice(5) : '—';
}

export function fmtNum(v?: number | null, digits = 0) {
  const n = Number(v || 0);
  return n.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/**
 * 数字字号自适应（2026-11-25）
 * ------------------------------------------------------------------
 * 手机上一张卡片只有 ~150px 宽，「1,252,392」这种 7 位带千分位的数字
 * 用固定字号会把卡片撑破、或者折行。
 * 按字符数收缩字号（不低于基准的 55%），保证单行放得下、不重叠。
 */
export function fitNumSize(text: string | number | null | undefined, base: number, maxChars = 8) {
  const len = String(text ?? '').length;
  if (len <= maxChars) return base;
  const ratio = Math.max(0.55, maxChars / len);
  return Math.round(base * ratio * 10) / 10;
}

/** 0.1234 → '+12.3%' */
export function fmtDelta(v?: number | null) {
  if (v === null || v === undefined || !isFinite(v)) return null;
  const pct = v * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

/**
 * 服务端快照时间（UTC ISO）→ 北京时间 'MM-DD HH:mm'
 * ------------------------------------------------------------------
 * 后端返回的是 client_data.upload_time（UTC），这里固定按 UTC+8 换算，
 * 不依赖手机时区设置，避免用户看到「截止时间比实际早 8 小时」。
 * 用于页面上标注「数据截止」，让「改了没变」能一眼看出是数据源没上传、
 * 还是页面没刷新。
 */
export function fmtSnapshot(iso?: string | null) {
  if (!iso) return '';
  const t = new Date(iso);
  if (isNaN(t.getTime())) return '';
  const cn = new Date(t.getTime() + 8 * 3600 * 1000);
  return `${pad2(cn.getUTCMonth() + 1)}-${pad2(cn.getUTCDate())} ${pad2(cn.getUTCHours())}:${pad2(cn.getUTCMinutes())}`;
}
