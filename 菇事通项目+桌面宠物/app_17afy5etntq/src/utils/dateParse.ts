/**
 * 统一的 "YYYY-MM-DD" 字符串 → 本地 Date 解析工具
 *
 * 背景：`new Date('2026-09-05')` 按 UTC 零点解析，与
 * `new Date('2026-09-05T00:00:00')`（本地零点）相差 8 小时（UTC+8），
 * 两种写法混用时，一旦参与日期推算（如"昨日"）或运行于非 UTC+8 时区，
 * 就会出现偏移一天的问题。全局日期解析统一走本工具。
 */

/** 将 "YYYY-MM-DD"（或带时间的 ISO 字符串）解析为本地时区 Date */
export function parseLocalDate(dateStr: string): Date {
  if (!dateStr) return new Date(NaN);
  // 取日期部分（剥离可能存在的时间后缀），按本地零点解析
  const datePart = dateStr.trim().split(/[T\s]/)[0];
  return new Date(`${datePart}T00:00:00`);
}

/** 补零工具：将 Date 格式化为 "YYYY-MM-DD"（本地时区） */
export function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 规整任意输入的日期为 "YYYY-MM-DD"（补零）
 * 支持：2026-9-5 / 2026/9/5 / 2026.9.5 / 20260905 等
 * 无法识别时原样返回（去首尾空格）
 */
export function normalizeDateStr(input: unknown): string {
  const s = String(input ?? '').trim();
  if (!s) return s;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return s;
}
