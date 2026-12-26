/**
 * 人员整月加班批量识别：文本解析（2026-11-05）
 *
 * 识别模板（每人一块，块之间可空行）：
 *
 *   姓名
 *   月份
 *   1号加班*小时
 *   ...
 *   31号加班*小时
 *
 * 规则：
 *  - 「姓名」行开始一个人的数据块（兼容「姓名：张三」，也兼容行首序号「1. 张三」）
 *  - 「月份」行设置该块所属月份（兼容 2026年11月 / 2026.11 / 2026-11 / 11月；
 *    只写「11月」时用默认年份；未写月份时用默认年月）
 *  - 「N号/N日」行解析当日加班小时；支持一行写多天（1号加班2小时，3号加班1.5小时）
 *  - 当日后面的内容：
 *      · 含数字+「小时」（也可写 2h / 2个半小时 / 三小时）→ 该时长
 *      · 停产休息 / 休息 / 放假 / 无加班 / 0 / 无 / — → 无加班（明确为 0，可清除既有加班）
 *      · 空内容 → 未知，跳过（不清除既有加班）
 *  - 其余无法归属的文字行收集到 unmatched，供界面提示，不参与写入
 */

export interface IMonthlyOvertimeDay {
  /** 日：1-31 */
  day: number;
  /** 加班小时（0 = 无加班） */
  hours: number;
  /**
   * 是否为「明确结论」：
   * true = 文本明确给出小时数或明确的「停产休息/无加班」→ 允许覆盖既有加班；
   * false = 文本未给出任何信息 → 跳过，不动既有数据。
   */
  explicit: boolean;
  /** 该日原始文本（诊断/展示用） */
  raw: string;
}

export interface IMonthlyOvertimePerson {
  /** 文本中的姓名（可能为简称，需再与档案匹配） */
  name: string;
  year: number;
  month: number;
  /** 按日升序 */
  days: IMonthlyOvertimeDay[];
  /** 映射到档案后的信息（由调用方填充） */
  employeeId?: string;
  /** 档案中的完整姓名 */
  employeeName?: string;
  /** 是否在档案中找到该人 */
  matched?: boolean;
}

export interface IMonthlyOvertimeParseResult {
  persons: IMonthlyOvertimePerson[];
  /** 无法归属到任何人/任何日的文字行 */
  unmatched: string[];
  /** 文本中出现的月份（YYYY-MM，去重，升序） */
  months: string[];
}

/** 全角数字 → 半角 */
function toHalfWidth(text: string): string {
  return text
    .replace(/[０-９]/g, (c) => String('０１２３４５６７８９'.indexOf(c)))
    .replace(/[：]/g, ':')
    .replace(/[（]/g, '(')
    .replace(/[）]/g, ')')
    .replace(/\u3000/g, ' ');
}

/** 行首序号/符号清理：「1. 」「1、」「- 」「· 」 */
function stripLinePrefix(line: string): string {
  return line
    .replace(/^\s*[（(]?\d{1,2}[）)]?\s*[.、,，:：)\]]?\s*/, '')
    .replace(/^[\s\-—–·•*]+/, '')
    .trim();
}

/** 姓名行允许的标签前缀 */
const NAME_LABEL_RE = /^(姓名|名字|人员|员工|姓\s*名)\s*[:：]?\s*/;
/** 月份行允许的标签前缀 */
const MONTH_LABEL_RE = /^(月份|所属月份|日期|时间|月\s*份)\s*[:：]?\s*/;

/** 不可能出现在姓名行里的关键词 */
const NON_NAME_KEYWORDS = [
  '小时', '加班', '停产', '休息', '请假', '调休', '缺勤', '出勤',
  '合计', '总计', '小计', '部门', '岗位', '序号', '备注', '姓名', '月份',
  '日期', '说明', '规则', '统计', '班次', '计件',
];

/** 「无加班」判定关键词 */
const NO_OVERTIME_RE = /停产|休息|放假|停工|休整|无加班|不加班|未加班|无|^0$|^—+$|^-+$|^零$/;

/** 中文数字（十以内，够用） */
const CN_NUM: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

/** 解析「当日后面的内容」→ 加班小时 */
export function parseMonthlyOvertimeHours(raw: string): { hours: number; explicit: boolean } {
  const text = raw
    .replace(/^[\s:：,，、.。;；\-—]+/, '')
    .replace(/[\s。;；]+$/, '')
    .trim();

  if (!text) return { hours: 0, explicit: false };

  // 「加班2小时」「2小时」「2.5h」「2个半小时」
  let m = text.match(/(\d+(?:\.\d+)?)\s*个?\s*(?:半)?\s*(?:小时|h|H|钟头|时)/);
  if (m) {
    const base = parseFloat(m[1]);
    const half = /个?\s*半/.test(m[0]) ? 0.5 : 0;
    const hours = Number.isFinite(base) ? Math.max(0, base + half) : 0;
    return { hours, explicit: true };
  }

  // 「2个半」「两个半小时」
  m = text.match(/(\d+)\s*个?\s*半/);
  if (m) {
    const base = parseFloat(m[1]);
    return { hours: Number.isFinite(base) ? Math.max(0, base + 0.5) : 0, explicit: true };
  }

  // 纯数字：「1号 2」「1号 2个」
  m = text.match(/^(\d+(?:\.\d+)?)\s*个?$/);
  if (m) {
    const h = parseFloat(m[1]);
    return { hours: Number.isFinite(h) ? Math.max(0, h) : 0, explicit: true };
  }

  // 中文数字：「三小时」「两个半小时」——先看是否带「小时」
  if (/小时/.test(text)) {
    const cn = text.match(/([零一二两三四五六七八九十])\s*个?\s*(半)?\s*小时/);
    if (cn) {
      const base = CN_NUM[cn[1]] ?? 0;
      return { hours: Math.max(0, base + (cn[2] ? 0.5 : 0)), explicit: true };
    }
  }

  // 明确的「无加班」类文字
  if (NO_OVERTIME_RE.test(text)) {
    return { hours: 0, explicit: true };
  }

  // 其余文字（如「值班」「调休」等）→ 视为无加班，但保持显式以便提示
  return { hours: 0, explicit: true };
}

/** 判断一行是否可能是姓名行 */
function pickNameLine(line: string): string | null {
  let text = stripLinePrefix(line);
  text = text.replace(NAME_LABEL_RE, '');
  text = text.replace(/[\s:：,，、.。;；*#]+$/g, '').trim();
  if (!text) return null;
  // 含日期/加班等关键词 → 不是姓名
  if (/[号日]/.test(text)) return null;
  if (NON_NAME_KEYWORDS.some((kw) => text.includes(kw))) return null;
  // 至少 2 个汉字（纯数字/纯符号行会被排除；档案姓名可能带工号后缀，如「陈小红7700X」）
  const cnCount = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
  if (cnCount < 2) return null;
  if (text.length > 12) return null;
  return text;
}

/** 解析「月份」行 → { year, month } | null */
function pickMonthLine(line: string): { year: number; month: number; rest: string } | null {
  let text = MONTH_LABEL_RE.test(line) ? line.replace(MONTH_LABEL_RE, '') : line;
  text = text.trim();
  // 行首序号（「1. 」）只在不是 4 位年份开头时剥离，避免把 2026 截成 26
  if (!/^\d{4}\s*[年.\-/]/.test(text)) text = stripLinePrefix(text);
  // 2026年11月 / 2026.11 / 2026-11 / 2026/11
  let m = text.match(/^(\d{4})\s*[年.\-/]\s*(\d{1,2})\s*(?:月|$)/);
  if (m) {
    const month = parseInt(m[2], 10);
    if (month >= 1 && month <= 12) {
      return { year: parseInt(m[1], 10), month, rest: text.slice(m[0].length) };
    }
  }
  // 11月
  m = text.match(/^(\d{1,2})\s*月/);
  if (m) {
    const month = parseInt(m[1], 10);
    if (month >= 1 && month <= 12) {
      return { year: 0, month, rest: text.slice(m[0].length) };
    }
  }
  return null;
}

/**
 * 解析一行中的「N号/N日 + 内容」片段（支持一行多天）
 *
 * @returns null 表示这一行不含日期片段
 */
function pickDaySegments(line: string): Array<{ day: number; content: string }> | null {
  const re = /(\d{1,2})\s*[号日]/g;
  const hits: Array<{ day: number; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const day = parseInt(m[1], 10);
    if (day >= 1 && day <= 31) {
      hits.push({ day, start: m.index, end: m.index + m[0].length });
    }
  }
  if (hits.length === 0) return null;
  return hits.map((h, i) => ({
    day: h.day,
    content: line.slice(h.end, i + 1 < hits.length ? hits[i + 1].start : line.length),
  }));
}

/**
 * 主解析函数
 *
 * @param text 用户粘贴的整月加班文本
 * @param opts.defaultYear / defaultMonth 文本中未写月份时使用的年月
 */
export function parseMonthlyOvertimeText(
  text: string,
  opts: { defaultYear: number; defaultMonth: number },
): IMonthlyOvertimeParseResult {
  const persons: IMonthlyOvertimePerson[] = [];
  const unmatched: string[] = [];
  const months = new Set<string>();

  let curYear = opts.defaultYear;
  let curMonth = opts.defaultMonth;
  let current: IMonthlyOvertimePerson | null = null;

  const lines = toHalfWidth(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const daysInMonth = (y: number, m: number) => new Date(y, m, 0).getDate();

  const addDay = (person: IMonthlyOvertimePerson, day: number, content: string) => {
    const maxDay = daysInMonth(person.year, person.month);
    if (day < 1 || day > maxDay) return; // 如 2月31号 → 丢弃
    const { hours, explicit } = parseMonthlyOvertimeHours(content);
    const existed = person.days.find((d) => d.day === day);
    if (existed) {
      // 同一天重复出现：以最后一次明确结论为准
      if (explicit) {
        existed.hours = hours;
        existed.explicit = true;
        existed.raw = content.trim();
      }
      return;
    }
    person.days.push({ day, hours, explicit, raw: content.trim() });
  };

  for (const rawLine of lines) {
    let line = rawLine;

    // 0) 纯表头行（模板里照抄的「姓名」「月份」等）直接忽略，不算异常
    if (/^(姓名|名字|人员|员工|月份|所属月份|序号|日期)\s*[:：]?$/.test(line)) continue;

    // 1) 先剥离可能的「月份」前缀（可能是月份行，也可能是「2026年11月1号加班2小时」）
    const monthHit = pickMonthLine(line);
    if (monthHit) {
      if (monthHit.year > 0) curYear = monthHit.year;
      curMonth = monthHit.month;
      months.add(`${curYear}-${String(curMonth).padStart(2, '0')}`);
      // 月份行补充给「尚无任何日期」的当前人员
      if (current && current.days.length === 0) {
        current.year = curYear;
        current.month = curMonth;
      }
      line = monthHit.rest.trim();
      if (!line) continue;
    }

    // 2) 日期片段：N号/N日
    const segs = pickDaySegments(line);
    if (segs) {
      if (!current) {
        // 没有姓名块直接出现日期 → 无法归属
        unmatched.push(rawLine);
        continue;
      }
      for (const s of segs) addDay(current, s.day, s.content);
      continue;
    }

    // 3) 姓名行
    const name = pickNameLine(line);
    if (name) {
      const prev = persons[persons.length - 1];
      if (prev && prev.name === name && prev.year === curYear && prev.month === curMonth) {
        // 同一人同一月重复出现 → 合并
        current = prev;
      } else {
        current = { name, year: curYear, month: curMonth, days: [] };
        persons.push(current);
      }
      continue;
    }

    // 4) 其余文字：若当前人员存在且只有内容没日期（如单独一行「停产休息」），
    //    无法确定是哪一天，按未识别记录提示
    unmatched.push(rawLine);
  }

  // 排序 + 清洗
  for (const p of persons) {
    p.days.sort((a, b) => a.day - b.day);
  }

  return {
    persons: persons.filter((p) => p.days.length > 0 || p.name.trim().length > 0),
    unmatched,
    months: Array.from(months).sort(),
  };
}
