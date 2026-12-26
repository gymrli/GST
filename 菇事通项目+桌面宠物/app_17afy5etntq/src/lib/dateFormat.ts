/**
 * 全局日期显示格式统一出口（P1-9，Q6 定案：录入表单 + 表格显示 + 导出三处统一 yyyy-mm-dd）
 *
 * 铁律：
 *  - 本模块是「显示/导出侧」的唯一格式化出口；存储值一律保持 ISO 不变；
 *  - excelSync.ts / excelHistory.ts / tencentDocs.ts 中用于解析外部导入文件的
 *    「M月D日 / yyyy年M月」匹配模式严禁改动（与本模块无关）。
 *
 * 兼容输入：Date、毫秒时间戳、'yyyy-mm-dd' / 'yyyy/m/d'（可带时间）、'yyyy年M月D日'、'yyyy年M月'。
 * 无法识别时返回空串（显示侧宁可留空也不输出错误格式）。
 */

/** 两位补零 */
export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

interface IYmd {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

/** 解析各种输入为年月日；失败返回 null */
function parseYmd(input: string | number | Date | null | undefined): IYmd | null {
  if (input === null || input === undefined) return null;

  if (input instanceof Date) {
    if (isNaN(input.getTime())) return null;
    return { year: input.getFullYear(), month: input.getMonth() + 1, day: input.getDate() };
  }

  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null;
    // Excel 日期序列号（1900 日期系统）：有效区间约 1(1900-01-01) ~ 2958465(9999-12-31)。
    // 上限取 100000（约 2173 年）足以覆盖业务数据，同时避免把毫秒时间戳误判为序列号。
    if (input < 100000) {
      const ms = Math.round((input - 25569) * 86400000);
      const d = new Date(ms);
      if (isNaN(d.getTime())) return null;
      // 用 UTC 取值：Excel 序列号以「无时区的日历日」存储，本地时区换算会偏移一天
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
    }
    const d = new Date(input);
    if (isNaN(d.getTime())) return null;
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
  }

  const s = String(input).trim();
  if (!s) return null;

  // Excel 序列号「文本」形态：外部表格日期列常被读成纯数字文本，
  // 如 "46206"、"46206/01/01"。此前会落到 new Date() 兜底被当成 46206 年
  // （日期控件显示 46206/01/01 的根因）。这里按序列号解释（1928~2173 年区间）。
  const mSerialText = s.match(/^(\d{5})(?![\d])/);
  if (mSerialText) {
    const serial = Number(mSerialText[1]);
    if (serial >= 10000 && serial < 100000) return parseYmd(serial);
  }

  // ISO / 斜杠 / 中文：2026-10-18、2026/10/18、2026-10-18T08:00:00、2026 年 10 月 17 日、2026-10（月级）
  const mIso = s.match(/^(\d{4})\s*[-/年]\s*(\d{1,2})(?:\s*[-/月]\s*(\d{1,2}))?/);
  if (mIso) {
    const year = Number(mIso[1]);
    const month = Number(mIso[2]);
    const day = mIso[3] ? Number(mIso[3]) : 1;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return { year, month, day };
    }
    return null;
  }

  // 兜底：Date 解析（含 RFC2822 等）
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
  }
  return null;
}

/**
 * 统一日期显示格式：`yyyy-mm-dd`
 *
 * @param input Date / 时间戳 / 日期字符串（ISO、'yyyy年M月D日' 等）
 * @returns 'yyyy-mm-dd'；空值或无法识别返回 ''
 */
export function formatDateYmd(input: string | number | Date | null | undefined): string {
  const p = parseYmd(input);
  if (!p) return '';
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/**
 * 统一月份显示格式：`yyyy-mm`
 *
 * @param input Date / 时间戳 / 'yyyy-mm' / 'yyyy年M月' 等
 * @returns 'yyyy-mm'；空值或无法识别返回 ''
 */
export function formatMonthYm(input: string | number | Date | null | undefined): string {
  const p = parseYmd(input);
  if (!p) return '';
  return `${p.year}-${pad2(p.month)}`;
}

/** 今天（本地时区）的 'yyyy-mm-dd' */
export function todayYmd(): string {
  return formatDateYmd(new Date());
}
