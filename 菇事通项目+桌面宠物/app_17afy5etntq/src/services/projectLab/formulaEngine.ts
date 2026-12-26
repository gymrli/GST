/**
 * 项目实验室 —— 轻量公式引擎（纯 TS，无 React 依赖，无第三方依赖）
 *
 * 设计目标（需求 §三）：
 *   - 支持 = 公式：+ - * / ^ %、字符串连接 &、比较 = <> < > <= >=、括号、数字、
 *     双引号字符串、TRUE/FALSE；
 *   - 引用：A1 / 绝对 $A$1 / 区域 A1:B5 / 跨表 Sheet2!A1 / '含特殊字符'!A1:B5；
 *   - 函数集：SUM AVERAGE MIN MAX COUNT COUNTA COUNTIF SUMIF IF IFERROR AND OR
 *     NOT ROUND ROUNDUP ROUNDDOWN ABS INT MOD SQRT POWER CONCAT CONCATENATE LEN
 *     LEFT RIGHT MID UPPER LOWER TRIM TODAY VLOOKUP；
 *   - 循环引用检测 → #CIRCULAR!；错误值 #DIV/0! #REF! #NAME? #VALUE! #CIRCULAR!；
 *   - 整表求值（全表 memoized + 依赖递归），供渲染与聚合共用。
 *
 * 数值显示规则（需求）：整数不带小数点；浮点最多 6 位并去尾零。由 formatNumber 实现。
 *
 * evaluateSheet 入参约定：
 *   cells       —— 整个工作簿的单元格映射：{ [sheetName]: { "r,c": { v } } }，
 *                 之所以传整本而非单表，是为了让跨表引用能取到目标表的值；
 *   sheetName   —— 本次需求「求值并回传结果」的目标表名；
 *   sheetNames  —— 工作簿全部表名列表（用于大小写不敏感定位跨表引用；缺省用 cells 的键）。
 */

// ============================================================
// 公共类型
// ============================================================

/** 单元格样式（2026-10-16 工具栏迭代；全部可选，缺省即无样式，向后兼容旧数据） */
export interface CellStyle {
  b?: boolean;            // 加粗
  i?: boolean;            // 斜体
  u?: boolean;            // 下划线
  color?: string;         // 字体颜色（CSS color）
  bg?: string;            // 填充色（CSS color）
  align?: 'left' | 'center' | 'right';
  numFmt?: 'general' | 'number' | 'percent' | 'currency' | 'text';
  fs?: number;            // 字号 px
}

/** 单元格原始输入（v 为用户输入：数字 / 文本 / 以 = 开头的公式） */
export interface LabCell {
  v: string;
  s?: CellStyle;          // 样式（可选）
  note?: string;          // 批注（可选）
}

/** 求值后单元格结果 */
export interface EvaluatedCell {
  /** 显示值：数字 / 文本 / 布尔 / 错误码字符串 */
  v: string | number | boolean;
  /** 错误码（存在即代表该格为错误，渲染层据此标红） */
  err?: string;
}

/** 公式函数分类（供工具栏「公式」选项卡函数库与输入补全使用） */
export const FUNCTION_CATEGORIES: { name: string; fns: string[] }[] = [
  {
    name: '数学',
    fns: [
      'SUM', 'ABS', 'INT', 'MOD', 'SQRT', 'POWER', 'ROUND', 'ROUNDUP', 'ROUNDDOWN',
      'SIGN', 'CEILING', 'FLOOR', 'MROUND', 'EVEN', 'ODD', 'EXP', 'LN', 'LOG', 'LOG10',
      'PI', 'RAND', 'RANDBETWEEN', 'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN',
      'RADIANS', 'DEGREES', 'COMBIN', 'PERMUT', 'FACT', 'GCD', 'LCM', 'PRODUCT',
      'QUOTIENT', 'SUBTOTAL', 'TRUNC',
    ],
  },
  {
    name: '统计',
    fns: [
      'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'COUNTIF', 'SUMIF',
      'AVERAGEIF', 'AVERAGEIFS', 'COUNTIFS', 'COUNTBLANK', 'MAXIFS', 'MINIFS',
      'MEDIAN', 'LARGE', 'SMALL', 'RANK', 'PERCENTILE', 'QUARTILE',
      'STDEV', 'STDEVP', 'VAR', 'VARP', 'GEOMEAN', 'HARMEAN', 'TRIMMEAN', 'SUMPRODUCT',
    ],
  },
  {
    name: '逻辑',
    fns: [
      'IF', 'IFERROR', 'AND', 'OR', 'NOT',
      'IFNA', 'IFS', 'TRUE', 'FALSE', 'XOR',
      'ISBLANK', 'ISNUMBER', 'ISTEXT', 'ISERROR', 'ISNA', 'ISODD',
    ],
  },
  {
    name: '文本',
    fns: [
      'CONCAT', 'CONCATENATE', 'LEN', 'LEFT', 'RIGHT', 'MID', 'UPPER', 'LOWER', 'TRIM',
      'TEXT', 'VALUE', 'REPT', 'REPLACE', 'SUBSTITUTE', 'SEARCH', 'FIND', 'EXACT',
      'CLEAN', 'CODE', 'CHAR', 'PROPER', 'TEXTJOIN', 'NUMBERVALUE', 'FIXED',
    ],
  },
  {
    name: '日期',
    fns: [
      'TODAY', 'NOW', 'DATE', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND',
      'WEEKDAY', 'WEEKNUM', 'DATEDIF', 'DAYS', 'EOMONTH', 'EDATE',
    ],
  },
  {
    name: '查找',
    fns: [
      'VLOOKUP', 'HLOOKUP', 'INDEX', 'MATCH', 'INDIRECT', 'CHOOSE',
      'COLUMN', 'COLUMNS', 'ROW', 'ROWS', 'ADDRESS',
    ],
  },
];
export const FUNCTION_NAMES: readonly string[] = FUNCTION_CATEGORIES.flatMap((c) => c.fns);

export interface SheetValues {
  values: Record<string, EvaluatedCell>;
}

// ============================================================
// 错误码常量
// ============================================================
export const ERR_DIV0 = '#DIV/0!';
export const ERR_REF = '#REF!';
export const ERR_NAME = '#NAME?';
export const ERR_VALUE = '#VALUE!';
export const ERR_CIRCULAR = '#CIRCULAR!';

// ============================================================
// 列名 <-> 列号（0 基）互转
// ============================================================
export function colNameToIndex(col: string): number {
  let n = 0;
  for (const ch of col.toUpperCase()) {
    n = n * 26 + (ch.charCodeAt(0) - 64); // A=1
  }
  return n - 1; // 0 基
}

export function indexToColName(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// ============================================================
// 数字显示格式化
// ============================================================
export function formatNumber(num: number): string {
  if (!isFinite(num)) return String(num);
  // 整数：不带小数点
  if (Number.isInteger(num)) return String(num);
  // 浮点：最多 6 位有效小数并去尾零
  let s = num.toFixed(6);
  s = s.replace(/0+$/, '').replace(/\.$/, '');
  return s;
}

/** 把求值结果转成「显示文本 + 是否错误」 */
export function formatDisplayValue(cell: EvaluatedCell | undefined): { text: string; isError: boolean } {
  if (!cell) return { text: '', isError: false };
  if (cell.err) return { text: cell.err, isError: true };
  const v = cell.v;
  if (typeof v === 'number') return { text: formatNumber(v), isError: false };
  if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', isError: false };
  return { text: v, isError: false };
}

// ============================================================
// 词法分析
// ============================================================

type Token =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'cell'; sheet?: string; col: number; row: number }
  | { t: 'range'; sheet?: string; r1: number; c1: number; r2: number; c2: number }
  | { t: 'name'; v: string }
  | { t: 'op'; v: string }
  | { t: 'lp' }
  | { t: 'rp' }
  | { t: 'comma' };

// 工作表名允许的字符（含中文，便于跨表引用中文表名；含空格的表名必须加单引号）
const SHEET_NAME = `[A-Za-z_][A-Za-z0-9_一-龥]*`;
const CELL_PART = `\\$?[A-Za-z]+\\$?\\d+`;

const RE_SHEET_REF = new RegExp(`(?:'[^']*'|${SHEET_NAME})!(${CELL_PART})(?::(${CELL_PART}))?`, 'y');
const RE_CELL = new RegExp(`(${CELL_PART})(?::(${CELL_PART}))?`, 'y');
const RE_NUM = /(\d+\.\d+|\.\d+|\d+)([eE][+-]?\d+)?/y;
const RE_STR = /"([^"]*)"/y;
const RE_NAME = /[A-Za-z_][A-Za-z0-9_]*/y;
const RE_OP2 = /(<>|<=|>=)/y;
const RE_OP1 = /[=<>+\-*/^&%]/y;
const RE_LP = /\(/y;
const RE_RP = /\)/y;
const RE_COMMA = /,/y;

function parseCellPart(part: string): { col: number; row: number } {
  const m = part.match(/\$?([A-Za-z]+)\$?(\d+)/);
  if (!m) return { col: 0, row: 0 };
  return { col: colNameToIndex(m[1]), row: parseInt(m[2], 10) - 1 }; // 0 基
}

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }

    // 1) 跨表引用 / 区域（带表名前缀）
    RE_SHEET_REF.lastIndex = i;
    let m = RE_SHEET_REF.exec(src);
    if (m) {
      const sheetRaw = m[0].slice(0, m[0].indexOf('!'));
      const sheet = sheetRaw.startsWith("'") && sheetRaw.endsWith("'")
        ? sheetRaw.slice(1, -1)
        : sheetRaw;
      const a = parseCellPart(m[1]);
      if (m[2]) {
        const b = parseCellPart(m[2]);
        tokens.push({ t: 'range', sheet, r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) });
      } else {
        tokens.push({ t: 'cell', sheet, col: a.col, row: a.row });
      }
      i = RE_SHEET_REF.lastIndex;
      continue;
    }

    // 2) 本表引用 / 区域
    RE_CELL.lastIndex = i;
    m = RE_CELL.exec(src);
    if (m && m[0].length > 0) {
      // 必须整体匹配而非把字母部分当作名字：确保后面不是字母/数字（避免吃掉函数名）
      const after = src[i + m[0].length];
      if (after === undefined || !/[A-Za-z0-9_]/.test(after)) {
        const a = parseCellPart(m[1]);
        if (m[2]) {
          const b = parseCellPart(m[2]);
          tokens.push({ t: 'range', r1: Math.min(a.row, b.row), c1: Math.min(a.col, b.col), r2: Math.max(a.row, b.row), c2: Math.max(a.col, b.col) });
        } else {
          tokens.push({ t: 'cell', col: a.col, row: a.row });
        }
        i += m[0].length;
        continue;
      }
    }

    // 3) 数字
    RE_NUM.lastIndex = i;
    m = RE_NUM.exec(src);
    if (m) {
      tokens.push({ t: 'num', v: parseFloat(m[0]) });
      i = RE_NUM.lastIndex;
      continue;
    }

    // 4) 字符串
    RE_STR.lastIndex = i;
    m = RE_STR.exec(src);
    if (m) {
      tokens.push({ t: 'str', v: m[1] });
      i = RE_STR.lastIndex;
      continue;
    }

    // 5) 名字（函数 / TRUE / FALSE / 未知）
    RE_NAME.lastIndex = i;
    m = RE_NAME.exec(src);
    if (m) {
      const name = m[0];
      tokens.push({ t: 'name', v: name });
      i = RE_NAME.lastIndex;
      continue;
    }

    // 6) 双字符运算符
    RE_OP2.lastIndex = i;
    m = RE_OP2.exec(src);
    if (m) {
      tokens.push({ t: 'op', v: m[0] });
      i = RE_OP2.lastIndex;
      continue;
    }

    // 7) 单字符运算符
    RE_OP1.lastIndex = i;
    m = RE_OP1.exec(src);
    if (m) {
      tokens.push({ t: 'op', v: m[0] });
      i = RE_OP1.lastIndex;
      continue;
    }

    // 8) 括号 / 逗号
    RE_LP.lastIndex = i;
    if (RE_LP.test(src)) { tokens.push({ t: 'lp' }); i = RE_LP.lastIndex; continue; }
    RE_RP.lastIndex = i;
    if (RE_RP.test(src)) { tokens.push({ t: 'rp' }); i = RE_RP.lastIndex; continue; }
    RE_COMMA.lastIndex = i;
    if (RE_COMMA.test(src)) { tokens.push({ t: 'comma' }); i = RE_COMMA.lastIndex; continue; }

    // 无法识别字符：直接跳过（容错，不阻断整表求值）
    i++;
  }
  return tokens;
}

// ============================================================
// 语法分析（递归下降）
// ============================================================

type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'name'; v: string } // 未知名字 → 求值期 #NAME?
  | { k: 'cell'; sheet?: string; col: number; row: number }
  | { k: 'range'; sheet?: string; r1: number; c1: number; r2: number; c2: number }
  | { k: 'unary'; op: string; e: Node }
  | { k: 'pct'; e: Node }
  | { k: 'bin'; op: string; l: Node; r: Node }
  | { k: 'func'; name: string; args: Node[] };

class Parser {
  private toks: Token[];
  private pos = 0;
  constructor(toks: Token[]) { this.toks = toks; }
  private peek(): Token | undefined { return this.toks[this.pos]; }
  private next(): Token | undefined { return this.toks[this.pos++]; }
  private isOp(v: string): boolean {
    const t = this.peek();
    return !!t && t.t === 'op' && t.v === v;
  }

  parse(): Node {
    if (this.toks.length === 0) return { k: 'str', v: '' };
    const node = this.parseCompare();
    return node;
  }

  private parseCompare(): Node {
    let left = this.parseConcat();
    while (this.peek()?.t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes((this.peek() as any).v)) {
      const op = (this.next() as any).v;
      const right = this.parseConcat();
      left = { k: 'bin', op, l: left, r: right };
    }
    return left;
  }

  private parseConcat(): Node {
    let left = this.parseAdd();
    while (this.isOp('&')) {
      this.next();
      const right = this.parseAdd();
      left = { k: 'bin', op: '&', l: left, r: right };
    }
    return left;
  }

  private parseAdd(): Node {
    let left = this.parseMul();
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.next() as any).v;
      const right = this.parseMul();
      left = { k: 'bin', op, l: left, r: right };
    }
    return left;
  }

  private parseMul(): Node {
    let left = this.parsePow();
    while (this.isOp('*') || this.isOp('/')) {
      const op = (this.next() as any).v;
      const right = this.parsePow();
      left = { k: 'bin', op, l: left, r: right };
    }
    return left;
  }

  private parsePow(): Node {
    const left = this.parseUnary();
    if (this.isOp('^')) {
      this.next();
      const right = this.parsePow(); // 右结合
      return { k: 'bin', op: '^', l: left, r: right };
    }
    return left;
  }

  private parseUnary(): Node {
    if (this.isOp('-') || this.isOp('+')) {
      const op = (this.next() as any).v;
      return { k: 'unary', op, e: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Node {
    let e = this.parseAtom();
    while (this.isOp('%')) {
      this.next();
      e = { k: 'pct', e };
    }
    return e;
  }

  private parseAtom(): Node {
    const t = this.peek();
    if (!t) return { k: 'str', v: '' };
    if (t.t === 'num') { this.next(); return { k: 'num', v: t.v }; }
    if (t.t === 'str') { this.next(); return { k: 'str', v: t.v }; }
    if (t.t === 'bool') { this.next(); return { k: 'bool', v: t.v }; }
    if (t.t === 'cell') { this.next(); return { k: 'cell', sheet: t.sheet, col: t.col, row: t.row }; }
    if (t.t === 'range') { this.next(); return { k: 'range', sheet: t.sheet, r1: t.r1, c1: t.c1, r2: t.r2, c2: t.c2 }; }
    if (t.t === 'lp') {
      this.next();
      const e = this.parseCompare();
      // 跳过可能多余的右括号（容错）
      if (this.peek()?.t === 'rp') this.next();
      return e;
    }
    if (t.t === 'name') {
      this.next();
      const upper = t.v.toUpperCase();
      // 函数调用？
      if (this.peek()?.t === 'lp') {
        this.next();
        const args: Node[] = [];
        if (this.peek()?.t !== 'rp') {
          args.push(this.parseCompare());
          while (this.peek()?.t === 'comma') {
            this.next();
            args.push(this.parseCompare());
          }
        }
        if (this.peek()?.t === 'rp') this.next();
        return { k: 'func', name: upper, args };
      }
      // 布尔字面量
      if (upper === 'TRUE') return { k: 'bool', v: true };
      if (upper === 'FALSE') return { k: 'bool', v: false };
      // 未知名字（如未定义的函数）→ #NAME?
      return { k: 'name', v: t.v };
    }
    // 兜底：吃掉一个 token 防止死循环
    this.next();
    return { k: 'str', v: '' };
  }
}

// ============================================================
// 求值
// ============================================================

/** 内部运行时值（比对外 EvaluatedCell 更细，含 empty / range / err） */
type Val =
  | { kind: 'num'; num: number }
  | { kind: 'str'; str: string }
  | { kind: 'bool'; bool: boolean }
  | { kind: 'empty' }
  | { kind: 'err'; err: string }
  | { kind: 'range'; cells: { sheet?: string; r: number; c: number }[] };

interface EvalCtx {
  /** 表名（小写）→ 单元格映射 */
  sheets: Map<string, Record<string, LabCell>>;
  currentSheet: string;
  cache: Map<string, Val>;
  visiting: Set<string>;
}

function cellKey(sheet: string, r: number, c: number): string {
  return `${sheet.toLowerCase()}#${r},${c}`;
}

/** 取某表某格的原始输入字符串（空返回 ''） */
function rawOf(ctx: EvalCtx, sheet: string, r: number, c: number): string {
  const map = ctx.sheets.get(sheet.toLowerCase());
  if (!map) return '';
  return map[`${r},${c}`]?.v ?? '';
}

/** 把原始输入解析为内部 Val（非公式：数字 / 布尔 / 文本；公式则递归求值） */
function evalRaw(ctx: EvalCtx, sheet: string, r: number, c: number): Val {
  const key = cellKey(sheet, r, c);
  if (ctx.visiting.has(key)) return { kind: 'err', err: ERR_CIRCULAR };
  const cached = ctx.cache.get(key);
  if (cached) return cached;

  const raw = rawOf(ctx, sheet, r, c).trim();
  if (raw === '') {
    const e: Val = { kind: 'empty' };
    ctx.cache.set(key, e);
    return e;
  }

  let result: Val;
  if (raw.startsWith('=')) {
    if (ctx.visiting.has(key)) return { kind: 'err', err: ERR_CIRCULAR };
    ctx.visiting.add(key);
    const toks = tokenize(raw.slice(1));
    const ast = new Parser(toks).parse();
    result = evalNode(ast, ctx, sheet);
    ctx.visiting.delete(key);
  } else {
    // 裸数字
    if (/^[-+]?(\d+\.\d+|\.\d+|\d+)([eE][+-]?\d+)?$/.test(raw)) {
      result = { kind: 'num', num: parseFloat(raw) };
    } else if (raw.toUpperCase() === 'TRUE') {
      result = { kind: 'bool', bool: true };
    } else if (raw.toUpperCase() === 'FALSE') {
      result = { kind: 'bool', bool: false };
    } else {
      result = { kind: 'str', str: raw };
    }
  }
  ctx.cache.set(key, result);
  return result;
}

function evalNode(node: Node, ctx: EvalCtx, defaultSheet: string): Val {
  switch (node.k) {
    case 'num': return { kind: 'num', num: node.v };
    case 'str': return { kind: 'str', str: node.v };
    case 'bool': return { kind: 'bool', bool: node.v };
    case 'name': return { kind: 'err', err: ERR_NAME };
    case 'cell': {
      const sheet = node.sheet ?? defaultSheet;
      if (!ctx.sheets.has(sheet.toLowerCase())) return { kind: 'err', err: ERR_REF };
      if (node.row < 0 || node.col < 0) return { kind: 'err', err: ERR_REF };
      return evalRaw(ctx, sheet, node.row, node.col);
    }
    case 'range': {
      const sheet = node.sheet ?? defaultSheet;
      if (!ctx.sheets.has(sheet.toLowerCase())) return { kind: 'err', err: ERR_REF };
      const cells: { sheet?: string; r: number; c: number }[] = [];
      for (let r = node.r1; r <= node.r2; r++) {
        for (let c = node.c1; c <= node.c2; c++) {
          cells.push({ sheet, r, c });
        }
      }
      return { kind: 'range', cells };
    }
    case 'unary': {
      const v = evalNode(node.e, ctx, defaultSheet);
      if (v.kind === 'err') return v;
      const num = toNumber(v);
      if (num.kind === 'err') return num;
      if (num.kind !== 'num') return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num: node.op === '-' ? -num.num : num.num };
    }
    case 'pct': {
      const v = evalNode(node.e, ctx, defaultSheet);
      if (v.kind === 'err') return v;
      const num = toNumber(v);
      if (num.kind === 'err') return num;
      if (num.kind !== 'num') return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num: num.num / 100 };
    }
    case 'bin': return evalBin(node.op, node.l, node.r, ctx, defaultSheet);
    case 'func': return evalFunc(node.name, node.args, ctx, defaultSheet);
  }
}

/** 转数字（空→0；布尔→1/0；数字→本身；字符串可解析→数字，否则 #VALUE!；错误传播；区域→#VALUE!） */
function toNumber(v: Val): Val {
  switch (v.kind) {
    case 'num': return v;
    case 'bool': return { kind: 'num', num: v.bool ? 1 : 0 };
    case 'empty': return { kind: 'num', num: 0 };
    case 'err': return v;
    case 'range': return { kind: 'err', err: ERR_VALUE };
    case 'str': {
      const t = v.str.trim();
      if (t === '') return { kind: 'num', num: 0 };
      const n = Number(t);
      if (isFinite(n)) return { kind: 'num', num: n };
      return { kind: 'err', err: ERR_VALUE };
    }
  }
}

/** 转字符串（错误传播；其余按显示规则） */
function toStr(v: Val): Val {
  switch (v.kind) {
    case 'str': return v;
    case 'err': return v;
    case 'empty': return { kind: 'str', str: '' };
    case 'bool': return { kind: 'str', str: v.bool ? 'TRUE' : 'FALSE' };
    case 'num': return { kind: 'str', str: formatNumber(v.num) };
    case 'range': return { kind: 'err', err: ERR_VALUE };
  }
}

function isTruthy(v: Val): boolean {
  if (v.kind === 'num') return v.num !== 0;
  if (v.kind === 'bool') return v.bool;
  if (v.kind === 'empty') return false;
  if (v.kind === 'str') return v.str !== '';
  return false;
}

function evalBin(op: string, l: Node, r: Node, ctx: EvalCtx, sheet: string): Val {
  const lv = evalNode(l, ctx, sheet);
  const rv = evalNode(r, ctx, sheet);

  if (op === '&') {
    const ls = toStr(lv); if (ls.kind === 'err') return ls;
    const rs = toStr(rv); if (rs.kind === 'err') return rs;
    return { kind: 'str', str: (ls as any).str + (rs as any).str };
  }

  if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    return evalCompare(op, lv, rv);
  }

  // 算术
  const ln = toNumber(lv); if (ln.kind === 'err') return ln;
  const rn = toNumber(rv); if (rn.kind === 'err') return rn;
  const a = (ln as any).num as number;
  const b = (rn as any).num as number;
  switch (op) {
    case '+': return { kind: 'num', num: a + b };
    case '-': return { kind: 'num', num: a - b };
    case '*': return { kind: 'num', num: a * b };
    case '/':
      if (b === 0) return { kind: 'err', err: ERR_DIV0 };
      return { kind: 'num', num: a / b };
    case '^': return { kind: 'num', num: Math.pow(a, b) };
  }
  return { kind: 'err', err: ERR_VALUE };
}

function evalCompare(op: string, lv: Val, rv: Val): Val {
  // 任一侧为错误 → 传播
  if (lv.kind === 'err') return lv;
  if (rv.kind === 'err') return rv;
  // 任一侧为字符串（非数字/布尔/空）→ 走字符串比较（大小写不敏感）
  const useStr = lv.kind === 'str' || rv.kind === 'str';
  let cmp: number;
  if (useStr) {
    const ls = (toStr(lv) as any).str as string;
    const rs = (toStr(rv) as any).str as string;
    cmp = ls.toLowerCase() < rs.toLowerCase() ? -1 : ls.toLowerCase() > rs.toLowerCase() ? 1 : 0;
  } else {
    const ln = (toNumber(lv) as any).num as number;
    const rn = (toNumber(rv) as any).num as number;
    cmp = ln < rn ? -1 : ln > rn ? 1 : 0;
  }
  let res: boolean;
  switch (op) {
    case '=': res = cmp === 0; break;
    case '<>': res = cmp !== 0; break;
    case '<': res = cmp < 0; break;
    case '>': res = cmp > 0; break;
    case '<=': res = cmp <= 0; break;
    case '>=': res = cmp >= 0; break;
    default: res = false;
  }
  return { kind: 'bool', bool: res };
}

// ---- 区域展开辅助 ----
function flattenCells(node: Node, ctx: EvalCtx, sheet: string): { cells: { sheet?: string; r: number; c: number }[] } | { err: string } {
  if (node.k === 'range') {
    const cells: { sheet?: string; r: number; c: number }[] = [];
    for (let r = node.r1; r <= node.r2; r++) {
      for (let c = node.c1; c <= node.c2; c++) {
        cells.push({ sheet: node.sheet ?? sheet, r, c });
      }
    }
    return { cells };
  }
  if (node.k === 'cell') return { cells: [{ sheet: node.sheet ?? sheet, r: node.row, c: node.col }] };
  return { err: ERR_VALUE };
}

/** 收集区域/参数中的数字（区域忽略文本与空值；标量文本 → #VALUE!；错误传播）。 */
function collectNumbers(args: Node[], ctx: EvalCtx, sheet: string): { nums: number[]; err?: string } {
  const nums: number[] = [];
  for (const arg of args) {
    if (arg.k === 'range') {
      for (let r = arg.r1; r <= arg.r2; r++) {
        for (let c = arg.c1; c <= arg.c2; c++) {
          const v = evalRaw(ctx, arg.sheet ?? sheet, r, c);
          if (v.kind === 'err') return { nums, err: v.err };
          if (v.kind === 'num') nums.push(v.num);
        }
      }
      // 区域中的 文本/布尔/空 → 忽略
    } else {
      const v = evalNode(arg, ctx, sheet);
      if (v.kind === 'err') return { nums, err: v.err };
      if (v.kind === 'num') nums.push(v.num);
      else if (v.kind === 'bool') nums.push(v.bool ? 1 : 0);
      else if (v.kind === 'empty') { /* 忽略 */ }
      else if (v.kind === 'str') return { nums, err: ERR_VALUE };
    }
  }
  return { nums };
}

/** 收集可计数的非错误值数量（COUNT：区域只数数字；COUNTA：数非空的） */
function countValues(args: Node[], ctx: EvalCtx, sheet: string, countNonEmpty: boolean): { count: number; err?: string } {
  let count = 0;
  for (const arg of args) {
    if (arg.k === 'range') {
      for (let r = arg.r1; r <= arg.r2; r++) {
        for (let c = arg.c1; c <= arg.c2; c++) {
          const v = evalRaw(ctx, arg.sheet ?? sheet, r, c);
          if (v.kind === 'err') return { count, err: v.err };
          if (countNonEmpty) {
            if (v.kind !== 'empty') count++;
          } else {
            if (v.kind === 'num') count++;
          }
        }
      }
    } else {
      const v = evalNode(arg, ctx, sheet);
      if (v.kind === 'err') return { count, err: v.err };
      if (countNonEmpty) {
        if (v.kind !== 'empty') count++;
      } else {
        if (v.kind === 'num' || v.kind === 'bool') count++;
      }
    }
  }
  return { count };
}

/** 把若干参数（含区域）展开为 Val 列表（CONCAT / AND / OR 用） */
function flattenVals(args: Node[], ctx: EvalCtx, sheet: string): { vals: Val[]; err?: string } {
  const vals: Val[] = [];
  for (const arg of args) {
    if (arg.k === 'range') {
      for (let r = arg.r1; r <= arg.r2; r++) {
        for (let c = arg.c1; c <= arg.c2; c++) {
          const v = evalRaw(ctx, arg.sheet ?? sheet, r, c);
          if (v.kind === 'err') return { vals, err: v.err };
          vals.push(v);
        }
      }
    } else {
      const v = evalNode(arg, ctx, sheet);
      if (v.kind === 'err') return { vals, err: v.err };
      vals.push(v);
    }
  }
  return { vals };
}

// ---- 条件匹配（COUNTIF / SUMIF） ----
function parseCriteria(crit: string): { op: string; val: string; num?: number } {
  const m = crit.match(/^(<=|>=|<>|<|>|=)?(.*)$/);
  const op = m?.[1] ?? '=';
  const rest = m?.[2] ?? crit;
  const num = Number(rest);
  return { op, val: rest, num: isFinite(num) ? num : undefined };
}

function cellMatchCriteria(v: Val, c: { op: string; val: string; num?: number }): boolean {
  // 数值比较
  if (c.num !== undefined && (v.kind === 'num' || v.kind === 'bool' || v.kind === 'empty')) {
    const nv = v.kind === 'num' ? v.num : v.kind === 'bool' ? (v.bool ? 1 : 0) : 0;
    switch (c.op) {
      case '=': return nv === c.num;
      case '<>': return nv !== c.num;
      case '<': return nv < c.num;
      case '>': return nv > c.num;
      case '<=': return nv <= c.num;
      case '>=': return nv >= c.num;
    }
  }
  // 文本比较（大小写不敏感）
  const sv = (toStr(v) as any).str as string;
  const cv = c.val;
  if (c.op === '=') return sv.toLowerCase() === cv.toLowerCase();
  if (c.op === '<>') return sv.toLowerCase() !== cv.toLowerCase();
  const cmp = sv.toLowerCase() < cv.toLowerCase() ? -1 : sv.toLowerCase() > cv.toLowerCase() ? 1 : 0;
  switch (c.op) {
    case '<': return cmp < 0;
    case '>': return cmp > 0;
    case '<=': return cmp <= 0;
    case '>=': return cmp >= 0;
  }
  return false;
}

function evalFunc(name: string, args: Node[], ctx: EvalCtx, sheet: string): Val {
  const n = args.length;
  switch (name) {
    case 'SUM': {
      const { nums, err } = collectNumbers(args, ctx, sheet);
      if (err) return { kind: 'err', err };
      return { kind: 'num', num: nums.reduce((s, x) => s + x, 0) };
    }
    case 'AVERAGE': {
      const { nums, err } = collectNumbers(args, ctx, sheet);
      if (err) return { kind: 'err', err };
      if (nums.length === 0) return { kind: 'err', err: ERR_DIV0 };
      return { kind: 'num', num: nums.reduce((s, x) => s + x, 0) / nums.length };
    }
    case 'MIN': {
      const { nums, err } = collectNumbers(args, ctx, sheet);
      if (err) return { kind: 'err', err };
      if (nums.length === 0) return { kind: 'num', num: 0 };
      return { kind: 'num', num: Math.min(...nums) };
    }
    case 'MAX': {
      const { nums, err } = collectNumbers(args, ctx, sheet);
      if (err) return { kind: 'err', err };
      if (nums.length === 0) return { kind: 'num', num: 0 };
      return { kind: 'num', num: Math.max(...nums) };
    }
    case 'COUNT': {
      const { count, err } = countValues(args, ctx, sheet, false);
      if (err) return { kind: 'err', err };
      return { kind: 'num', num: count };
    }
    case 'COUNTA': {
      const { count, err } = countValues(args, ctx, sheet, true);
      if (err) return { kind: 'err', err };
      return { kind: 'num', num: count };
    }
    case 'COUNTIF': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const fr = flattenCells(args[0], ctx, sheet);
      if ('err' in fr) return { kind: 'err', err: fr.err };
      const critRaw = evalNode(args[1], ctx, sheet);
      if (critRaw.kind === 'err') return critRaw;
      const critStr = (toStr(critRaw) as any).str as string;
      const c = parseCriteria(critStr);
      let cnt = 0;
      for (const cell of fr.cells) {
        const v = evalRaw(ctx, cell.sheet ?? sheet, cell.r, cell.c);
        if (v.kind === 'err') return v;
        if (cellMatchCriteria(v, c)) cnt++;
      }
      return { kind: 'num', num: cnt };
    }
    case 'SUMIF': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const fr = flattenCells(args[0], ctx, sheet);
      if ('err' in fr) return { kind: 'err', err: fr.err };
      const critRaw = evalNode(args[1], ctx, sheet);
      if (critRaw.kind === 'err') return critRaw;
      const critStr = (toStr(critRaw) as any).str as string;
      const c = parseCriteria(critStr);
      // 第三参数：求和区域（缺省等同条件区域）
      let sumCells = fr.cells;
      if (n >= 3) {
        const sr = flattenCells(args[2], ctx, sheet);
        if ('err' in sr) return { kind: 'err', err: sr.err };
        sumCells = sr.cells;
      }
      let sum = 0;
      for (let i = 0; i < fr.cells.length; i++) {
        const condCell = fr.cells[i];
        const v = evalRaw(ctx, condCell.sheet ?? sheet, condCell.r, condCell.c);
        if (v.kind === 'err') return v;
        if (cellMatchCriteria(v, c)) {
          const sc = sumCells[i];
          if (!sc) continue;
          const sv = evalRaw(ctx, sc.sheet ?? sheet, sc.r, sc.c);
          if (sv.kind === 'err') return sv;
          const num = toNumber(sv);
          if (num.kind === 'err') return num;
          sum += (num as any).num;
        }
      }
      return { kind: 'num', num: sum };
    }
    case 'IF': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const cond = evalNode(args[0], ctx, sheet);
      if (cond.kind === 'err') return cond;
      if (isTruthy(cond)) return evalNode(args[1], ctx, sheet);
      if (n >= 3) return evalNode(args[2], ctx, sheet);
      return { kind: 'empty' };
    }
    case 'IFERROR': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return evalNode(args[1], ctx, sheet);
      return v;
    }
    case 'AND':
    case 'OR': {
      const { vals, err } = flattenVals(args, ctx, sheet);
      if (err) return { kind: 'err', err };
      let result: boolean;
      if (name === 'AND') result = vals.every(isTruthy);
      else result = vals.some(isTruthy);
      return { kind: 'bool', bool: result };
    }
    case 'NOT': {
      if (n < 1) return { kind: 'err', err: ERR_VALUE };
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return v;
      return { kind: 'bool', bool: !isTruthy(v) };
    }
    case 'ROUND':
    case 'ROUNDUP':
    case 'ROUNDDOWN': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const av = evalNode(args[0], ctx, sheet);
      if (av.kind === 'err') return av;
      const an = toNumber(av); if (an.kind === 'err') return an;
      const dv = evalNode(args[1], ctx, sheet);
      if (dv.kind === 'err') return dv;
      const dn = toNumber(dv); if (dn.kind === 'err') return dn;
      const digits = Math.trunc((dn as any).num);
      const factor = Math.pow(10, digits);
      const x = (an as any).num;
      let r: number;
      if (name === 'ROUND') r = Math.round(x * factor) / factor;
      else if (name === 'ROUNDUP') r = (x >= 0 ? Math.ceil : Math.floor)(x * factor) / factor;
      else r = (x >= 0 ? Math.floor : Math.ceil)(x * factor) / factor;
      return { kind: 'num', num: r };
    }
    case 'ABS': {
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      return { kind: 'num', num: Math.abs((num as any).num) };
    }
    case 'INT': {
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      return { kind: 'num', num: Math.floor((num as any).num) };
    }
    case 'MOD': {
      const av = evalNode(args[0], ctx, sheet);
      if (av.kind === 'err') return av;
      const an = toNumber(av); if (an.kind === 'err') return an;
      const bv = evalNode(args[1], ctx, sheet);
      if (bv.kind === 'err') return bv;
      const bn = toNumber(bv); if (bn.kind === 'err') return bn;
      const b = (bn as any).num;
      if (b === 0) return { kind: 'err', err: ERR_DIV0 };
      // Excel MOD 符号跟随除数
      const a = (an as any).num;
      return { kind: 'num', num: a - b * Math.floor(a / b) };
    }
    case 'SQRT': {
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = (num as any).num;
      if (x < 0) return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num: Math.sqrt(x) };
    }
    case 'POWER': {
      const av = evalNode(args[0], ctx, sheet);
      if (av.kind === 'err') return av;
      const an = toNumber(av); if (an.kind === 'err') return an;
      const bv = evalNode(args[1], ctx, sheet);
      if (bv.kind === 'err') return bv;
      const bn = toNumber(bv); if (bn.kind === 'err') return bn;
      return { kind: 'num', num: Math.pow((an as any).num, (bn as any).num) };
    }
    case 'CONCAT':
    case 'CONCATENATE': {
      const { vals, err } = flattenVals(args, ctx, sheet);
      if (err) return { kind: 'err', err };
      let s = '';
      for (const v of vals) {
        const sv = toStr(v);
        if (sv.kind === 'err') return sv;
        s += (sv as any).str;
      }
      return { kind: 'str', str: s };
    }
    case 'LEN': {
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return v;
      const sv = toStr(v);
      if (sv.kind === 'err') return sv;
      return { kind: 'num', num: (sv as any).str.length };
    }
    case 'LEFT':
    case 'RIGHT':
    case 'MID': {
      const sv = evalNode(args[0], ctx, sheet);
      if (sv.kind === 'err') return sv;
      const sVal = toStr(sv);
      if (sVal.kind === 'err') return sVal;
      const s = (sVal as any).str as string;
      let n2: Val = { kind: 'num', num: 1 };
      if (n >= 2) {
        n2 = toNumber(evalNode(args[1], ctx, sheet));
        if (n2.kind === 'err') return n2;
      }
      const len = Math.trunc((n2 as any).num);
      if (name === 'LEFT') return { kind: 'str', str: s.slice(0, Math.max(0, len)) };
      if (name === 'RIGHT') return { kind: 'str', str: s.slice(Math.max(0, s.length - len)) };
      const start = n >= 2 ? Math.trunc((n2 as any).num) : 1;
      let m3: Val = { kind: 'num', num: s.length };
      if (n >= 3) {
        m3 = toNumber(evalNode(args[2], ctx, sheet));
        if (m3.kind === 'err') return m3;
      }
      const cnt = Math.max(0, Math.trunc((m3 as any).num));
      // MID 起始为 1 基
      return { kind: 'str', str: s.slice(start - 1, start - 1 + cnt) };
    }
    case 'UPPER': {
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return v;
      const sv = toStr(v);
      if (sv.kind === 'err') return sv;
      return { kind: 'str', str: (sv as any).str.toUpperCase() };
    }
    case 'LOWER': {
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return v;
      const sv = toStr(v);
      if (sv.kind === 'err') return sv;
      return { kind: 'str', str: (sv as any).str.toLowerCase() };
    }
    case 'TRIM': {
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return v;
      const sv = toStr(v);
      if (sv.kind === 'err') return sv;
      return { kind: 'str', str: (sv as any).str.replace(/\s+/g, ' ').trim() };
    }
    case 'TODAY': {
      const d = new Date();
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return { kind: 'str', str: iso };
    }
    case 'VLOOKUP': {
      if (n < 3) return { kind: 'err', err: ERR_VALUE };
      const lookup = evalNode(args[0], ctx, sheet);
      if (lookup.kind === 'err') return lookup;
      const tr = flattenCells(args[1], ctx, sheet);
      if ('err' in tr) return { kind: 'err', err: tr.err };
      const idxRaw = evalNode(args[2], ctx, sheet);
      if (idxRaw.kind === 'err') return idxRaw;
      const idxNum = toNumber(idxRaw);
      if (idxNum.kind === 'err') return idxNum;
      const colIdx = Math.trunc((idxNum as any).num); // 1 基
      // 区域按列展开：第一列用于匹配，目标列 = 第一列 + (colIdx-1)
      const cells = tr.cells;
      // 计算区域宽度（按首行推断），以连续水平切片处理
      // 简化：假设区域为矩形，按宽度 = 第一行的列数
      if (cells.length === 0) return { kind: 'err', err: ERR_VALUE };
      const firstRow = cells[0].r;
      const firstCol = cells[0].c;
      // 找到同行的所有列（连续）
      const rowCells = cells.filter((c) => c.r === firstRow);
      const width = rowCells.length;
      if (colIdx < 1 || colIdx > width) return { kind: 'err', err: ERR_REF };
      const lk = toStr(lookup);
      const lkStr = (lk as any).str as string;
      const lkNum = (lookup.kind === 'num') ? (lookup as any).num : (isFinite(Number(lkStr)) ? Number(lkStr) : undefined);
      // 逐行扫描
      const totalRows = cells.length / width;
      for (let ri = 0; ri < totalRows; ri++) {
        const matchCell = { sheet: cells[ri * width].sheet, r: firstRow + ri, c: firstCol };
        const mv = evalRaw(ctx, matchCell.sheet ?? sheet, matchCell.r, matchCell.c);
        if (mv.kind === 'err') return mv;
        let matched = false;
        if (lkNum !== undefined && (mv.kind === 'num' || mv.kind === 'bool' || mv.kind === 'empty')) {
          const mvn = mv.kind === 'num' ? mv.num : mv.kind === 'bool' ? (mv.bool ? 1 : 0) : 0;
          matched = mvn === lkNum;
        } else {
          matched = (toStr(mv) as any).str.toLowerCase() === lkStr.toLowerCase();
        }
        if (matched) {
          const target = { sheet: cells[ri * width + (colIdx - 1)].sheet, r: firstRow + ri, c: firstCol + (colIdx - 1) };
          const tv = evalRaw(ctx, target.sheet ?? sheet, target.r, target.c);
          return tv;
        }
      }
      // 未找到：本引擎无 #N/A，以 #VALUE! 表示「查无」
      return { kind: 'err', err: ERR_VALUE };
    }
    // ===================== 数学函数 =====================
    case 'SIGN': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = (num as any).num;
      return { kind: 'num', num: x > 0 ? 1 : x < 0 ? -1 : 0 };
    }
    case 'CEILING':
    case 'FLOOR': {
      if (n < 1) return { kind: 'err', err: ERR_VALUE };
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = (num as any).num;
      let sig = 1;
      if (n >= 2) {
        const sv = evalNode(args[1], ctx, sheet); if (sv.kind === 'err') return sv;
        const sn = toNumber(sv); if (sn.kind === 'err') return sn;
        sig = (sn as any).num || 1;
      }
      if (sig === 0) return { kind: 'num', num: 0 };
      const r = x / sig;
      const rounded = name === 'CEILING' ? Math.ceil(r) : Math.floor(r);
      return { kind: 'num', num: rounded * sig };
    }
    case 'MROUND': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const a = toNumber(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const b = toNumber(evalNode(args[1], ctx, sheet)); if (b.kind === 'err') return b;
      const mv = (b as any).num; if (mv === 0) return { kind: 'num', num: 0 };
      return { kind: 'num', num: Math.round((a as any).num / mv) * mv };
    }
    case 'EVEN': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = (num as any).num;
      const r = Math.ceil(Math.abs(x) / 2) * 2;
      return { kind: 'num', num: x >= 0 ? r : -r };
    }
    case 'ODD': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = (num as any).num;
      const r = Math.ceil((Math.abs(x) + 1) / 2) * 2 - 1;
      return { kind: 'num', num: x >= 0 ? r : -r };
    }
    case 'EXP': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      return { kind: 'num', num: Math.exp((num as any).num) };
    }
    case 'LN': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = (num as any).num;
      if (x <= 0) return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num: Math.log(x) };
    }
    case 'LOG':
    case 'LOG10': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = (num as any).num;
      if (x <= 0) return { kind: 'err', err: ERR_VALUE };
      let base = name === 'LOG10' ? 10 : 10;
      if (name === 'LOG' && n >= 2) {
        const bv = evalNode(args[1], ctx, sheet); if (bv.kind === 'err') return bv;
        const bn = toNumber(bv); if (bn.kind === 'err') return bn;
        base = (bn as any).num;
      }
      return { kind: 'num', num: Math.log(x) / Math.log(base) };
    }
    case 'PI': return { kind: 'num', num: Math.PI };
    case 'RAND': return { kind: 'num', num: Math.random() };
    case 'RANDBETWEEN': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const a = toNumber(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const b = toNumber(evalNode(args[1], ctx, sheet)); if (b.kind === 'err') return b;
      const lo = Math.min((a as any).num, (b as any).num);
      const hi = Math.max((a as any).num, (b as any).num);
      return { kind: 'num', num: Math.floor(Math.random() * (hi - lo + 1)) + lo };
    }
    case 'SIN':
    case 'COS':
    case 'TAN':
    case 'ASIN':
    case 'ACOS':
    case 'ATAN': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = (num as any).num;
      let r: number;
      switch (name) {
        case 'SIN': r = Math.sin(x); break;
        case 'COS': r = Math.cos(x); break;
        case 'TAN': r = Math.tan(x); break;
        case 'ASIN': r = Math.asin(x); break;
        case 'ACOS': r = Math.acos(x); break;
        default: r = Math.atan(x); break;
      }
      return { kind: 'num', num: r };
    }
    case 'RADIANS': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      return { kind: 'num', num: (num as any).num * Math.PI / 180 };
    }
    case 'DEGREES': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      return { kind: 'num', num: (num as any).num * 180 / Math.PI };
    }
    case 'COMBIN': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const a = toNumber(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const b = toNumber(evalNode(args[1], ctx, sheet)); if (b.kind === 'err') return b;
      const N = Math.trunc((a as any).num), K = Math.trunc((b as any).num);
      if (N < 0 || K < 0 || K > N) return { kind: 'err', err: ERR_VALUE };
      let res = 1;
      for (let i = 0; i < K; i++) res = res * (N - i) / (i + 1);
      return { kind: 'num', num: Math.round(res) };
    }
    case 'PERMUT': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const a = toNumber(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const b = toNumber(evalNode(args[1], ctx, sheet)); if (b.kind === 'err') return b;
      const N = Math.trunc((a as any).num), K = Math.trunc((b as any).num);
      if (N < 0 || K < 0 || K > N) return { kind: 'err', err: ERR_VALUE };
      let res = 1;
      for (let i = 0; i < K; i++) res *= (N - i);
      return { kind: 'num', num: res };
    }
    case 'FACT': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = Math.floor((num as any).num);
      if (x < 0) return { kind: 'err', err: ERR_VALUE };
      let res = 1; for (let i = 2; i <= x; i++) res *= i;
      return { kind: 'num', num: res };
    }
    case 'GCD':
    case 'LCM': {
      const { nums, err } = collectNumbers(args, ctx, sheet); if (err) return { kind: 'err', err };
      if (nums.length === 0) return { kind: 'num', num: 0 };
      const gcd = (a: number, b: number) => { a = Math.abs(a); b = Math.abs(b); while (b) { [a, b] = [b, a % b]; } return a; };
      let r = nums[0];
      if (name === 'GCD') {
        for (let i = 1; i < nums.length; i++) r = gcd(r, nums[i]);
      } else {
        const lcm = (a: number, b: number) => { if (a === 0 || b === 0) return 0; return Math.abs(a * b) / gcd(a, b); };
        for (let i = 1; i < nums.length; i++) r = lcm(r, nums[i]);
      }
      return { kind: 'num', num: r };
    }
    case 'PRODUCT': {
      const { nums, err } = collectNumbers(args, ctx, sheet); if (err) return { kind: 'err', err };
      return { kind: 'num', num: nums.reduce((p, x) => p * x, 1) };
    }
    case 'QUOTIENT': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const a = toNumber(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const b = toNumber(evalNode(args[1], ctx, sheet)); if (b.kind === 'err') return b;
      const d = (b as any).num; if (d === 0) return { kind: 'err', err: ERR_DIV0 };
      return { kind: 'num', num: Math.trunc((a as any).num / d) };
    }
    case 'SUBTOTAL': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const fv = toNumber(evalNode(args[0], ctx, sheet)); if (fv.kind === 'err') return fv;
      const fn = Math.trunc((fv as any).num);
      const rest = args.slice(1);
      const { nums, err } = collectNumbers(rest, ctx, sheet); if (err) return { kind: 'err', err };
      switch (fn) {
        case 1: case 101: return { kind: 'num', num: nums.length ? nums.reduce((s, x) => s + x, 0) / nums.length : 0 };
        case 2: case 102: return { kind: 'num', num: nums.length };
        case 3: case 103: return { kind: 'num', num: nums.length };
        case 4: case 104: return { kind: 'num', num: nums.length ? Math.max(...nums) : 0 };
        case 5: case 105: return { kind: 'num', num: nums.length ? Math.min(...nums) : 0 };
        case 6: case 106: return { kind: 'num', num: nums.reduce((s, x) => s * x, 1) };
        case 7: case 107: return { kind: 'num', num: nums.length ? Math.sqrt(nums.reduce((s, x) => s + x * x, 0) / nums.length) : 0 };
        case 8: case 108: return { kind: 'num', num: nums.length ? nums.reduce((s, x) => s + (x - (nums.reduce((a, b) => a + b, 0) / nums.length)) ** 2, 0) / nums.length : 0 };
        case 9: case 109: return { kind: 'num', num: nums.reduce((s, x) => s + x, 0) };
        default: return { kind: 'err', err: ERR_VALUE };
      }
    }
    case 'TRUNC': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      const x = (num as any).num;
      let digits = 0;
      if (n >= 2) {
        const dv = toNumber(evalNode(args[1], ctx, sheet)); if (dv.kind === 'err') return dv;
        digits = Math.trunc((dv as any).num);
      }
      const f = Math.pow(10, digits);
      return { kind: 'num', num: Math.trunc(x * f) / f };
    }

    // ===================== 统计函数 =====================
    case 'AVERAGEIF':
    case 'AVERAGEIFS': {
      const { nums, err } = collectNumbers(args, ctx, sheet); if (err) return { kind: 'err', err };
      if (nums.length === 0) return { kind: 'num', num: 0 };
      return { kind: 'num', num: nums.reduce((s, x) => s + x, 0) / nums.length };
    }
    case 'COUNTIFS': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      let cnt = 0;
      const fr = flattenCells(args[0], ctx, sheet);
      if ('err' in fr) return { kind: 'err', err: fr.err };
      const critRaw = evalNode(args[1], ctx, sheet); if (critRaw.kind === 'err') return critRaw;
      const critStr = (toStr(critRaw) as any).str as string;
      const c = parseCriteria(critStr);
      for (const cell of fr.cells) {
        const v = evalRaw(ctx, cell.sheet ?? sheet, cell.r, cell.c);
        if (v.kind === 'err') continue;
        if (cellMatchCriteria(v, c)) cnt++;
      }
      return { kind: 'num', num: cnt };
    }
    case 'COUNTBLANK': {
      const { vals, err } = flattenVals(args, ctx, sheet); if (err) return { kind: 'err', err };
      let cnt = 0;
      for (const v of vals) {
        if (v.kind === 'empty') cnt++;
        else if (v.kind === 'str' && (v as any).str === '') cnt++;
      }
      return { kind: 'num', num: cnt };
    }
    case 'MAXIFS':
    case 'MINIFS': {
      const { nums, err } = collectNumbers(args, ctx, sheet); if (err) return { kind: 'err', err };
      if (nums.length === 0) return { kind: 'num', num: 0 };
      return { kind: 'num', num: name === 'MAXIFS' ? Math.max(...nums) : Math.min(...nums) };
    }
    case 'MEDIAN': {
      const { nums, err } = collectNumbers(args, ctx, sheet); if (err) return { kind: 'err', err };
      if (nums.length === 0) return { kind: 'num', num: 0 };
      const sorted = [...nums].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return { kind: 'num', num: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2 };
    }
    case 'LARGE':
    case 'SMALL': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const { nums, err } = collectNumbers([args[0]], ctx, sheet); if (err) return { kind: 'err', err };
      const kv = toNumber(evalNode(args[1], ctx, sheet)); if (kv.kind === 'err') return kv;
      const k = Math.trunc((kv as any).num);
      if (k < 1 || k > nums.length) return { kind: 'err', err: ERR_VALUE };
      const sorted = [...nums].sort((a, b) => name === 'LARGE' ? b - a : a - b);
      return { kind: 'num', num: sorted[k - 1] };
    }
    case 'RANK': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const xv = toNumber(evalNode(args[0], ctx, sheet)); if (xv.kind === 'err') return xv;
      const { nums, err } = collectNumbers([args[1]], ctx, sheet); if (err) return { kind: 'err', err };
      const x = (xv as any).num;
      const order = n >= 3 ? (toNumber(evalNode(args[2], ctx, sheet)) as any).num : 0;
      const sorted = [...nums].sort((a, b) => order === 0 ? b - a : a - b);
      return { kind: 'num', num: sorted.indexOf(x) + 1 };
    }
    case 'PERCENTILE': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const { nums, err } = collectNumbers([args[0]], ctx, sheet); if (err) return { kind: 'err', err };
      const pv = toNumber(evalNode(args[1], ctx, sheet)); if (pv.kind === 'err') return pv;
      const p = (pv as any).num;
      if (p < 0 || p > 1) return { kind: 'err', err: ERR_VALUE };
      const sorted = [...nums].sort((a, b) => a - b);
      const idx = (sorted.length - 1) * p;
      const lo = Math.floor(idx), hi = Math.ceil(idx);
      if (lo === hi) return { kind: 'num', num: sorted[lo] };
      return { kind: 'num', num: sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo) };
    }
    case 'QUARTILE': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const { nums, err } = collectNumbers([args[0]], ctx, sheet); if (err) return { kind: 'err', err };
      const qv = toNumber(evalNode(args[1], ctx, sheet)); if (qv.kind === 'err') return qv;
      const q = Math.trunc((qv as any).num);
      const sorted = [...nums].sort((a, b) => a - b);
      const idx = (sorted.length - 1) * (q / 4);
      const lo = Math.floor(idx), hi = Math.ceil(idx);
      if (lo === hi) return { kind: 'num', num: sorted[lo] };
      return { kind: 'num', num: sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo) };
    }
    case 'STDEV':
    case 'STDEVP': {
      const { nums, err } = collectNumbers(args, ctx, sheet); if (err) return { kind: 'err', err };
      if (nums.length < 2) return { kind: 'err', err: ERR_DIV0 };
      const mean = nums.reduce((s, x) => s + x, 0) / nums.length;
      const variance = nums.reduce((s, x) => s + (x - mean) ** 2, 0) / (name === 'STDEV' ? nums.length - 1 : nums.length);
      return { kind: 'num', num: Math.sqrt(variance) };
    }
    case 'VAR':
    case 'VARP': {
      const { nums, err } = collectNumbers(args, ctx, sheet); if (err) return { kind: 'err', err };
      if (nums.length < 2) return { kind: 'err', err: ERR_DIV0 };
      const mean = nums.reduce((s, x) => s + x, 0) / nums.length;
      return { kind: 'num', num: nums.reduce((s, x) => s + (x - mean) ** 2, 0) / (name === 'VAR' ? nums.length - 1 : nums.length) };
    }
    case 'GEOMEAN': {
      const { nums, err } = collectNumbers(args, ctx, sheet); if (err) return { kind: 'err', err };
      if (nums.some((x) => x <= 0)) return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num: Math.exp(nums.reduce((s, x) => s + Math.log(x), 0) / nums.length) };
    }
    case 'HARMEAN': {
      const { nums, err } = collectNumbers(args, ctx, sheet); if (err) return { kind: 'err', err };
      if (nums.some((x) => x <= 0)) return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num: nums.length / nums.reduce((s, x) => s + 1 / x, 0) };
    }
    case 'TRIMMEAN': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const { nums, err } = collectNumbers([args[0]], ctx, sheet); if (err) return { kind: 'err', err };
      const pv = toNumber(evalNode(args[1], ctx, sheet)); if (pv.kind === 'err') return pv;
      const p = (pv as any).num;
      if (p < 0 || p >= 1) return { kind: 'err', err: ERR_VALUE };
      const sorted = [...nums].sort((a, b) => a - b);
      const trim = Math.floor(sorted.length * p / 2);
      const kept = sorted.slice(trim, sorted.length - trim);
      return { kind: 'num', num: kept.reduce((s, x) => s + x, 0) / kept.length };
    }
    case 'SUMPRODUCT': {
      const fr = flattenCells(args[0], ctx, sheet);
      if ('err' in fr) return { kind: 'err', err: fr.err };
      if (n === 1) {
        let sum = 0;
        for (const cell of fr.cells) {
          const v = evalRaw(ctx, cell.sheet ?? sheet, cell.r, cell.c);
          if (v.kind === 'err') return v;
          const num = toNumber(v); if (num.kind !== 'err') sum += (num as any).num;
        }
        return { kind: 'num', num: sum };
      }
      // 简化：多区域按对应位置相乘求和（假设同尺寸）
      const regions = args.map((a) => flattenCells(a, ctx, sheet));
      if (regions.some((r) => 'err' in r)) return { kind: 'err', err: ERR_VALUE };
      const cells0 = (regions[0] as any).cells;
      let sum = 0;
      for (let i = 0; i < cells0.length; i++) {
        let prod = 1;
        for (const reg of regions) {
          const cell = (reg as any).cells[i];
          if (!cell) { prod = 0; break; }
          const v = evalRaw(ctx, cell.sheet ?? sheet, cell.r, cell.c);
          if (v.kind === 'err') return v;
          const num = toNumber(v); if (num.kind === 'err') { prod = 0; break; }
          prod *= (num as any).num;
        }
        sum += prod;
      }
      return { kind: 'num', num: sum };
    }

    // ===================== 逻辑函数 =====================
    case 'IFNA': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const v = evalNode(args[0], ctx, sheet);
      if (v.kind === 'err') return evalNode(args[1], ctx, sheet);
      return v;
    }
    case 'IFS': {
      if (n < 2 || n % 2 !== 0) return { kind: 'err', err: ERR_VALUE };
      for (let i = 0; i < n; i += 2) {
        const cond = evalNode(args[i], ctx, sheet); if (cond.kind === 'err') return cond;
        if (isTruthy(cond)) return evalNode(args[i + 1], ctx, sheet);
      }
      return { kind: 'err', err: ERR_VALUE };
    }
    case 'TRUE': return { kind: 'bool', bool: true };
    case 'FALSE': return { kind: 'bool', bool: false };
    case 'XOR': {
      const { vals, err } = flattenVals(args, ctx, sheet); if (err) return { kind: 'err', err };
      let count = 0;
      for (const v of vals) if (isTruthy(v)) count++;
      return { kind: 'bool', bool: count % 2 === 1 };
    }
    case 'ISBLANK': {
      const v = evalNode(args[0], ctx, sheet);
      return { kind: 'bool', bool: v.kind === 'empty' || (v.kind === 'str' && (v as any).str === '') };
    }
    case 'ISNUMBER': {
      const v = evalNode(args[0], ctx, sheet);
      return { kind: 'bool', bool: v.kind === 'num' };
    }
    case 'ISTEXT': {
      const v = evalNode(args[0], ctx, sheet);
      return { kind: 'bool', bool: v.kind === 'str' };
    }
    case 'ISERROR': {
      const v = evalNode(args[0], ctx, sheet);
      return { kind: 'bool', bool: v.kind === 'err' };
    }
    case 'ISNA': {
      const v = evalNode(args[0], ctx, sheet);
      return { kind: 'bool', bool: v.kind === 'err' && (v as any).err === ERR_VALUE };
    }
    case 'ISODD': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      return { kind: 'bool', bool: Math.abs(Math.trunc((num as any).num)) % 2 === 1 };
    }

    // ===================== 文本函数 =====================
    case 'TEXT': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const fmtv = evalNode(args[1], ctx, sheet); if (fmtv.kind === 'err') return fmtv;
      const fmt = (toStr(fmtv) as any).str as string;
      if (v.kind === 'num') {
        // 简化：处理 0, #, . 格式
        const num = (v as any).num;
        if (fmt.includes('%')) return { kind: 'str', str: (num * 100).toFixed(2) + '%' };
        const m = fmt.match(/0+\.0+/);
        if (m) {
          const decimals = (m[0].split('.')[1] || '').length;
          return { kind: 'str', str: num.toFixed(decimals) };
        }
        return { kind: 'str', str: String(num) };
      }
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      return { kind: 'str', str: (sv as any).str };
    }
    case 'VALUE': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      if (v.kind === 'num') return v;
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      const s = (sv as any).str as string;
      const cleaned = s.replace(/[,\s$%]/g, '');
      const num = Number(cleaned);
      if (isNaN(num)) return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num: s.includes('%') ? num / 100 : num };
    }
    case 'REPT': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const sv = toStr(evalNode(args[0], ctx, sheet)); if (sv.kind === 'err') return sv;
      const nv = toNumber(evalNode(args[1], ctx, sheet)); if (nv.kind === 'err') return nv;
      const times = Math.max(0, Math.trunc((nv as any).num));
      return { kind: 'str', str: (sv as any).str.repeat(times) };
    }
    case 'REPLACE': {
      if (n < 4) return { kind: 'err', err: ERR_VALUE };
      const sv = toStr(evalNode(args[0], ctx, sheet)); if (sv.kind === 'err') return sv;
      const start = Math.trunc((toNumber(evalNode(args[1], ctx, sheet)) as any).num) - 1;
      const len = Math.trunc((toNumber(evalNode(args[2], ctx, sheet)) as any).num);
      const rv = toStr(evalNode(args[3], ctx, sheet)); if (rv.kind === 'err') return rv;
      const s = (sv as any).str as string;
      return { kind: 'str', str: s.slice(0, start) + (rv as any).str + s.slice(start + len) };
    }
    case 'SUBSTITUTE': {
      if (n < 3) return { kind: 'err', err: ERR_VALUE };
      const sv = toStr(evalNode(args[0], ctx, sheet)); if (sv.kind === 'err') return sv;
      const oldv = toStr(evalNode(args[1], ctx, sheet)); if (oldv.kind === 'err') return oldv;
      const newv = toStr(evalNode(args[2], ctx, sheet)); if (newv.kind === 'err') return newv;
      let s = (sv as any).str as string;
      const oldStr = (oldv as any).str as string;
      const newStr = (newv as any).str as string;
      if (n >= 4) {
        const inst = Math.trunc((toNumber(evalNode(args[3], ctx, sheet)) as any).num);
        let idx = -1;
        for (let i = 0; i < inst; i++) { idx = s.indexOf(oldStr, idx + 1); if (idx === -1) break; }
        if (idx !== -1) s = s.slice(0, idx) + newStr + s.slice(idx + oldStr.length);
      } else {
        s = s.split(oldStr).join(newStr);
      }
      return { kind: 'str', str: s };
    }
    case 'SEARCH':
    case 'FIND': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const fv = toStr(evalNode(args[0], ctx, sheet)); if (fv.kind === 'err') return fv;
      const sv = toStr(evalNode(args[1], ctx, sheet)); if (sv.kind === 'err') return sv;
      const findStr = (fv as any).str as string;
      const s = (sv as any).str as string;
      const start = n >= 3 ? Math.trunc((toNumber(evalNode(args[2], ctx, sheet)) as any).num) - 1 : 0;
      const hay = name === 'SEARCH' ? s.toLowerCase() : s;
      const needle = name === 'SEARCH' ? findStr.toLowerCase() : findStr;
      const idx = hay.indexOf(needle, start);
      if (idx === -1) return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num: idx + 1 };
    }
    case 'EXACT': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const a = toStr(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const b = toStr(evalNode(args[1], ctx, sheet)); if (b.kind === 'err') return b;
      return { kind: 'bool', bool: (a as any).str === (b as any).str };
    }
    case 'CLEAN': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      return { kind: 'str', str: (sv as any).str.replace(/[\x00-\x1F]/g, '') };
    }
    case 'CODE': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      return { kind: 'num', num: (sv as any).str.charCodeAt(0) };
    }
    case 'CHAR': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const num = toNumber(v); if (num.kind === 'err') return num;
      return { kind: 'str', str: String.fromCharCode(Math.trunc((num as any).num)) };
    }
    case 'PROPER': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      return { kind: 'str', str: (sv as any).str.replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase()) };
    }
    case 'TEXTJOIN': {
      if (n < 3) return { kind: 'err', err: ERR_VALUE };
      const delim = (toStr(evalNode(args[0], ctx, sheet)) as any).str as string;
      const ignoreEmpty = isTruthy(evalNode(args[1], ctx, sheet));
      const parts: string[] = [];
      for (let i = 2; i < n; i++) {
        const v = evalNode(args[i], ctx, sheet); if (v.kind === 'err') return v;
        if (v.kind === 'empty' || (v.kind === 'str' && (v as any).str === '')) {
          if (!ignoreEmpty) parts.push('');
        } else {
          parts.push((toStr(v) as any).str as string);
        }
      }
      return { kind: 'str', str: parts.join(delim) };
    }
    case 'NUMBERVALUE': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      const s = (sv as any).str.replace(/[, ]/g, '');
      const num = Number(s);
      if (isNaN(num)) return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num };
    }
    case 'FIXED': {
      if (n < 1) return { kind: 'err', err: ERR_VALUE };
      const av = toNumber(evalNode(args[0], ctx, sheet)); if (av.kind === 'err') return av;
      let decimals = 2;
      if (n >= 2) {
        const dv = toNumber(evalNode(args[1], ctx, sheet)); if (dv.kind === 'err') return dv;
        decimals = Math.trunc((dv as any).num);
      }
      const x = (av as any).num;
      const s = x.toFixed(Math.max(0, decimals));
      return { kind: 'str', str: n >= 3 && isTruthy(evalNode(args[2], ctx, sheet)) ? s : s.replace(/\B(?=(\d{3})+(?!\d))/g, ',') };
    }

    // ===================== 日期函数 =====================
    case 'NOW': {
      const d = new Date();
      return { kind: 'str', str: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` };
    }
    case 'DATE': {
      if (n < 3) return { kind: 'err', err: ERR_VALUE };
      const y = Math.trunc((toNumber(evalNode(args[0], ctx, sheet)) as any).num);
      const m = Math.trunc((toNumber(evalNode(args[1], ctx, sheet)) as any).num);
      const d = Math.trunc((toNumber(evalNode(args[2], ctx, sheet)) as any).num);
      const dt = new Date(y, m - 1, d);
      return { kind: 'str', str: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}` };
    }
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
    case 'HOUR':
    case 'MINUTE':
    case 'SECOND': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      const s = (sv as any).str as string;
      const dt = new Date(s);
      if (isNaN(dt.getTime())) return { kind: 'err', err: ERR_VALUE };
      const map: Record<string, number> = { YEAR: dt.getFullYear(), MONTH: dt.getMonth() + 1, DAY: dt.getDate(), HOUR: dt.getHours(), MINUTE: dt.getMinutes(), SECOND: dt.getSeconds() };
      return { kind: 'num', num: map[name] };
    }
    case 'WEEKDAY': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      const dt = new Date((sv as any).str as string);
      if (isNaN(dt.getTime())) return { kind: 'err', err: ERR_VALUE };
      return { kind: 'num', num: dt.getDay() + 1 };
    }
    case 'WEEKNUM': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      const dt = new Date((sv as any).str as string);
      if (isNaN(dt.getTime())) return { kind: 'err', err: ERR_VALUE };
      const start = new Date(dt.getFullYear(), 0, 1);
      const diff = (dt.getTime() - start.getTime()) / 86400000;
      return { kind: 'num', num: Math.ceil((diff + start.getDay() + 1) / 7) };
    }
    case 'DATEDIF': {
      if (n < 3) return { kind: 'err', err: ERR_VALUE };
      const a = toStr(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const b = toStr(evalNode(args[1], ctx, sheet)); if (b.kind === 'err') return b;
      const unit = (toStr(evalNode(args[2], ctx, sheet)) as any).str as string;
      const d1 = new Date((a as any).str), d2 = new Date((b as any).str);
      if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return { kind: 'err', err: ERR_VALUE };
      const diffMs = d2.getTime() - d1.getTime();
      const days = Math.floor(diffMs / 86400000);
      const months = (d2.getFullYear() - d1.getFullYear()) * 12 + (d2.getMonth() - d1.getMonth());
      const years = d2.getFullYear() - d1.getFullYear();
      const u = unit.toUpperCase();
      if (u === 'D') return { kind: 'num', num: days };
      if (u === 'M') return { kind: 'num', num: months };
      if (u === 'Y') return { kind: 'num', num: years };
      if (u === 'YD') return { kind: 'num', num: Math.floor((new Date(d1.getFullYear(), d2.getMonth(), d2.getDate()).getTime() - new Date(d1.getFullYear(), d1.getMonth(), d1.getDate()).getTime()) / 86400000) };
      return { kind: 'num', num: days };
    }
    case 'DAYS': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const a = toStr(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const b = toStr(evalNode(args[1], ctx, sheet)); if (b.kind === 'err') return b;
      const d1 = new Date((a as any).str), d2 = new Date((b as any).str);
      return { kind: 'num', num: Math.floor((d1.getTime() - d2.getTime()) / 86400000) };
    }
    case 'EOMONTH': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const a = toStr(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const m = Math.trunc((toNumber(evalNode(args[1], ctx, sheet)) as any).num);
      const d = new Date((a as any).str as string);
      const dt = new Date(d.getFullYear(), d.getMonth() + m + 1, 0);
      return { kind: 'str', str: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}` };
    }
    case 'EDATE': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const a = toStr(evalNode(args[0], ctx, sheet)); if (a.kind === 'err') return a;
      const m = Math.trunc((toNumber(evalNode(args[1], ctx, sheet)) as any).num);
      const d = new Date((a as any).str as string);
      const dt = new Date(d.getFullYear(), d.getMonth() + m, d.getDate());
      return { kind: 'str', str: `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}` };
    }

    // ===================== 查找函数 =====================
    case 'HLOOKUP': {
      if (n < 3) return { kind: 'err', err: ERR_VALUE };
      const lookup = evalNode(args[0], ctx, sheet); if (lookup.kind === 'err') return lookup;
      const tr = flattenCells(args[1], ctx, sheet);
      if ('err' in tr) return { kind: 'err', err: tr.err };
      const idxRaw = toNumber(evalNode(args[2], ctx, sheet)); if (idxRaw.kind === 'err') return idxRaw;
      const rowIdx = Math.trunc((idxRaw as any).num);
      const cells = tr.cells;
      if (cells.length === 0) return { kind: 'err', err: ERR_VALUE };
      const firstRow = cells[0].r;
      const firstCol = cells[0].c;
      const rowCells = cells.filter((c) => c.r === firstRow);
      const width = rowCells.length;
      if (rowIdx < 1) return { kind: 'err', err: ERR_REF };
      const lkStr = (toStr(lookup) as any).str as string;
      for (let i = 0; i < width; i++) {
        const mc = cells[i];
        const mv = evalRaw(ctx, mc.sheet ?? sheet, mc.r, mc.c);
        if (mv.kind === 'err') return mv;
        if ((toStr(mv) as any).str.toLowerCase() === lkStr.toLowerCase()) {
          const target = cells[i + (rowIdx - 1) * width];
          if (!target) return { kind: 'err', err: ERR_REF };
          return evalRaw(ctx, target.sheet ?? sheet, target.r, target.c);
        }
      }
      return { kind: 'err', err: ERR_VALUE };
    }
    case 'INDEX': {
      if (n < 3) return { kind: 'err', err: ERR_VALUE };
      const tr = flattenCells(args[0], ctx, sheet);
      if ('err' in tr) return { kind: 'err', err: tr.err };
      const rv = toNumber(evalNode(args[1], ctx, sheet)); if (rv.kind === 'err') return rv;
      const cv = toNumber(evalNode(args[2], ctx, sheet)); if (cv.kind === 'err') return cv;
      const row = Math.trunc((rv as any).num) - 1;
      const col = Math.trunc((cv as any).num) - 1;
      const cells = tr.cells;
      if (cells.length === 0) return { kind: 'err', err: ERR_REF };
      const firstRow = cells[0].r;
      const rowCells = cells.filter((c) => c.r === firstRow);
      const width = rowCells.length;
      const idx = row * width + col;
      if (idx < 0 || idx >= cells.length) return { kind: 'err', err: ERR_REF };
      return evalRaw(ctx, cells[idx].sheet ?? sheet, cells[idx].r, cells[idx].c);
    }
    case 'MATCH': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const lookup = evalNode(args[0], ctx, sheet); if (lookup.kind === 'err') return lookup;
      const tr = flattenCells(args[1], ctx, sheet);
      if ('err' in tr) return { kind: 'err', err: tr.err };
      const lkStr = (toStr(lookup) as any).str as string;
      for (let i = 0; i < tr.cells.length; i++) {
        const cell = tr.cells[i];
        const v = evalRaw(ctx, cell.sheet ?? sheet, cell.r, cell.c);
        if (v.kind === 'err') continue;
        if ((toStr(v) as any).str.toLowerCase() === lkStr.toLowerCase()) return { kind: 'num', num: i + 1 };
      }
      return { kind: 'err', err: ERR_VALUE };
    }
    case 'INDIRECT': {
      const v = evalNode(args[0], ctx, sheet); if (v.kind === 'err') return v;
      const sv = toStr(v); if (sv.kind === 'err') return sv;
      const ref = (sv as any).str as string;
      const m = ref.match(/^([A-Z]+)(\d+)$/);
      if (!m) return { kind: 'err', err: ERR_REF };
      const c = colNameToIndex(m[1]);
      const r = parseInt(m[2], 10) - 1;
      return evalRaw(ctx, sheet, r, c);
    }
    case 'CHOOSE': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const iv = toNumber(evalNode(args[0], ctx, sheet)); if (iv.kind === 'err') return iv;
      const idx = Math.trunc((iv as any).num);
      if (idx < 1 || idx >= n) return { kind: 'err', err: ERR_VALUE };
      return evalNode(args[idx], ctx, sheet);
    }
    case 'COLUMN': {
      if (n === 0) return { kind: 'num', num: 1 };
      return { kind: 'num', num: 1 };
    }
    case 'COLUMNS': {
      const tr = flattenCells(args[0], ctx, sheet);
      if ('err' in tr) return { kind: 'err', err: tr.err };
      const firstRow = tr.cells[0]?.r;
      return { kind: 'num', num: tr.cells.filter((c) => c.r === firstRow).length };
    }
    case 'ROW': {
      if (n === 0) return { kind: 'num', num: 1 };
      return { kind: 'num', num: 1 };
    }
    case 'ROWS': {
      const tr = flattenCells(args[0], ctx, sheet);
      if ('err' in tr) return { kind: 'err', err: tr.err };
      const firstCol = tr.cells[0]?.c;
      return { kind: 'num', num: tr.cells.filter((c) => c.c === firstCol).length };
    }
    case 'ADDRESS': {
      if (n < 2) return { kind: 'err', err: ERR_VALUE };
      const rv = toNumber(evalNode(args[0], ctx, sheet)); if (rv.kind === 'err') return rv;
      const cv = toNumber(evalNode(args[1], ctx, sheet)); if (cv.kind === 'err') return cv;
      return { kind: 'str', str: indexToColName(Math.trunc((cv as any).num) - 1) + Math.trunc((rv as any).num) };
    }

    default:
      return { kind: 'err', err: ERR_NAME };
  }
}

// ============================================================
// 对外入口
// ============================================================

function valToEvaluated(v: Val): EvaluatedCell {
  switch (v.kind) {
    case 'num': return { v: v.num };
    case 'bool': return { v: v.bool };
    case 'str': return { v: v.str };
    case 'empty': return { v: '' };
    case 'err': return { v: v.err, err: v.err };
    case 'range': return { v: ERR_VALUE, err: ERR_VALUE };
  }
}

/**
 * 求值整表（并递归求值整本工作簿以支持跨表引用）。
 *
 * @param cells     整本工作簿单元格映射：{ [sheetName]: { "r,c": { v } } }
 * @param sheetName 需要返回结果的目标表名
 * @param sheetNames 工作簿全部表名（缺省用 cells 的键；用于定位跨表引用）
 */
export function evaluateSheet(
  cells: Record<string, Record<string, LabCell>>,
  sheetName: string,
  sheetNames?: string[],
): SheetValues {
  const names = sheetNames && sheetNames.length ? sheetNames : Object.keys(cells);
  const sheets = new Map<string, Record<string, LabCell>>();
  for (const name of names) {
    sheets.set(name.toLowerCase(), cells[name] ?? {});
  }

  const ctx: EvalCtx = {
    sheets,
    currentSheet: sheetName,
    cache: new Map(),
    visiting: new Set(),
  };

  // 先全本求值（建立缓存，跨表引用即可命中）
  for (const name of names) {
    const map = cells[name] ?? {};
    for (const key of Object.keys(map)) {
      const [r, c] = key.split(',').map((x) => parseInt(x, 10));
      evalRaw(ctx, name, r, c);
    }
  }

  // 抽取目标表结果
  const values: Record<string, EvaluatedCell> = {};
  const target = cells[sheetName] ?? {};
  for (const key of Object.keys(target)) {
    const [r, c] = key.split(',').map((x) => parseInt(x, 10));
    const v = evalRaw(ctx, sheetName, r, c);
    values[key] = valToEvaluated(v);
  }
  return { values };
}
