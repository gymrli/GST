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

export function mmdd(date?: string | null) {
  return date ? date.slice(5) : '—';
}

export function fmtNum(v?: number | null, digits = 0) {
  const n = Number(v || 0);
  return n.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtDelta(v?: number | null) {
  if (v === null || v === undefined || !isFinite(v)) return null;
  const pct = v * 100;
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export const STATUS: Record<string, { fg: string; bg: string; symbol: string; label: string }> = {
  full: { fg: '#16A34A', bg: '#DCFCE7', symbol: '√', label: '全勤' },
  half: { fg: '#2563EB', bg: '#DBEAFE', symbol: '◎', label: '半天' },
  rest: { fg: '#9333EA', bg: '#F3E8FF', symbol: '☒', label: '休息' },
  leave: { fg: '#DC2626', bg: '#FEE2E2', symbol: '×', label: '请假' },
  absent: { fg: '#6B7280', bg: '#F3F4F6', symbol: '○', label: '缺勤' },
};

export const DEPARTMENTS = [
  { key: 'lr_p1', label: '鹿茸菇生产部 · 一阶段' },
  { key: 'lr_p2', label: '鹿茸菇生产部 · 二阶段' },
  { key: 'lr_p3', label: '鹿茸菇生产部 · 三阶段' },
  { key: 'lr_p4', label: '鹿茸菇生产部 · 四阶段' },
];
