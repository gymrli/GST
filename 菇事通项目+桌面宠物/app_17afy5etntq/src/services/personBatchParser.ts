/**
 * 人员文本解析（2026-10-19）
 *
 * 两类输入：
 *   1) 单行人员信息：「姓名 电话 身份证」或「姓名 电话」
 *      例：邬菊平 15025751826 513523197302156147 / 邬菊平 15025751826
 *   2) 部门批量模板（模板 = 每行一个部门，后面跟若干组「姓名 电话 身份证」）：
 *      双孢菇：张三 13800138000 110101199001011234 李四 13900139000 110101199002022345
 *      鹿茸菇：王五 13700137000 110101199003033456
 *
 * 全部为纯函数，不读 localStorage、不依赖部门列表（候选部门由调用方传入），便于 QA 直接跑。
 */

export interface ParsedPersonInfo {
  name: string;
  phone: string;
  idCard: string;
}

export interface ParsedDeptPerson extends ParsedPersonInfo {
  department: string;
}

/** 11 位手机号 */
const PHONE_RE = /^1\d{10}$/;
/** 18 位身份证（末位可为 X/x） */
const ID_CARD_RE = /^\d{17}[\dXx]$/;
/** 2-4 个纯中文（姓名） */
const NAME_RE = /^[\u4e00-\u9fa5]{2,4}$/;
/** 常见分隔符：空白（含全角/制表符）、逗号、顿号、分号、斜杠、竖线、括号内容分隔符 */
const SPLIT_RE = /[\s\u3000,，、;；/|｜]+/;

/** 归一空白字符，避免 Tab / 全角空格切不干净 */
function normalizeSpaces(s: string): string {
  return String(s ?? '').replace(/[\u3000\t\r]+/g, ' ').trim();
}

/** 按分隔符切分为 token */
function tokenize(line: string): string[] {
  return normalizeSpaces(line)
    .split(SPLIT_RE)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** 该 token 是否为身份证号 */
export function isIdCardToken(token: string): boolean {
  return ID_CARD_RE.test(token);
}

/** 该 token 是否为手机号（严格：正好 11 位、1 开头） */
export function isPhoneToken(token: string): boolean {
  return PHONE_RE.test(token);
}

/**
 * 该 token 是否可能是「电话片段」（2026-10-20）
 *
 * 即：至少含一个数字，且整体只由 数字 / + / 分隔符（- _ . 空格 括号 顿号）组成。
 * 「150」「2575」「1826」「150-2575」「+86」这类都算，用于后续滑动合并识别被拆开的号码。
 */
export function isPhoneFragment(token: string): boolean {
  const t = String(token ?? '').trim();
  if (!t) return false;
  if (!/\d/.test(t)) return false;
  return /^[\d+\-_()（）\[\]{}\s.、]+$/.test(t);
}

/**
 * 把候选串规范成 11 位手机号；识别不了返回空串（2026-10-20）
 *
 * 兼容写法（真实粘贴场景常见）：
 *   15025751826 / 150-2575-1826 / 150 2575 1826 / (150)25751826
 *   +86 15025751826 / 86-15025751826 / 0086-15025751826
 */
export function normalizePhoneCandidate(raw: string): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  const isMobile = (s: string): boolean => s.length === 11 && /^1\d{10}$/.test(s);
  if (isMobile(digits)) return digits;
  // 国际区号前缀：0086 / 86 + 11 位手机号
  for (const prefix of ['0086', '86']) {
    if (digits.startsWith(prefix)) {
      const rest = digits.slice(prefix.length);
      if (isMobile(rest)) return rest;
    }
  }
  return '';
}

/** 滑动合并时最多往前看几个片段（防止把整行数字串成一坨） */
const MAX_PHONE_FRAGMENTS = 5;

/**
 * 从 tokens[start] 起向后合并相邻「电话片段」找手机号。
 *
 * 之所以要合并：号码常被空格/连字符拆成多段（`150 2575 1826`），
 * 单看任何一个片段都不是合法号码，必须按 1..MAX_PHONE_FRAGMENTS 的顺序试探，
 * 命中即停（避免 `13800138000 + 身份证` 被误拼成长串）。
 *
 * @param used 已占用的 token 标记（可选，用于「人员信息识别」单行人）
 * @returns { phone, length } —— length 为消耗掉的 token 数，0 表示没找到
 */
function tryCollectPhone(
  tokens: string[],
  start: number,
  used?: boolean[],
): { phone: string; length: number } {
  for (let k = 1; k <= MAX_PHONE_FRAGMENTS && start + k <= tokens.length; k++) {
    let allFragment = true;
    for (let j = 0; j < k; j++) {
      const idx = start + j;
      if ((used && used[idx]) || !isPhoneFragment(tokens[idx])) {
        allFragment = false;
        break;
      }
    }
    if (!allFragment) break;
    const phone = normalizePhoneCandidate(tokens.slice(start, start + k).join(''));
    if (phone) return { phone, length: k };
  }
  return { phone: '', length: 0 };
}

/** 该 token 是否像姓名（2-4 纯中文，且不是部门后缀词） */
export function isNameToken(token: string): boolean {
  if (!NAME_RE.test(token)) return false;
  return !/(部|厂|车间|室|中心|组)$/.test(token);
}

/**
 * 解析单行人员信息 → { name, phone, idCard }
 *
 * 规则（与「人员信息识别」一致）：
 *   - 18 位数字（末位可为 X）→ 身份证
 *   - 1 开头 11 位 → 电话
 *   - 2-4 个中文 → 姓名（取第一个）
 * 没有任何有效字段返回 null。
 */
export function parsePersonInfoLine(line: string): ParsedPersonInfo | null {
  const tokens = tokenize(line);
  if (tokens.length === 0) return null;

  let name = '';
  let phone = '';
  let idCard = '';
  /** 已被某种类型认领的 token，避免同一个片段被重复解释 */
  const used = new Array<boolean>(tokens.length).fill(false);

  // 1) 电话优先：可能被分隔符/空格拆成多个片段，需滑动合并后才认得出
  for (let i = 0; i < tokens.length && !phone; i++) {
    if (used[i] || !isPhoneFragment(tokens[i])) continue;
    const hit = tryCollectPhone(tokens, i, used);
    if (hit.phone) {
      phone = hit.phone;
      for (let j = 0; j < hit.length; j++) used[i + j] = true;
    }
  }

  // 2) 身份证（兼容中间带连字符/空白的老写法）
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    const compact = tokens[i].replace(/[-\s]/g, '');
    if (!idCard && isIdCardToken(compact)) {
      idCard = compact;
      used[i] = true;
    }
  }

  // 3) 姓名（取第一个纯中文片段）
  for (let i = 0; i < tokens.length; i++) {
    if (used[i]) continue;
    if (!name && isNameToken(tokens[i])) {
      name = tokens[i];
      used[i] = true;
    }
  }

  if (!name && !phone && !idCard) return null;
  return { name, phone, idCard };
}

/**
 * 解析多行人员信息（每行一位），返回有效行
 */
export function parsePersonInfoText(text: string): ParsedPersonInfo[] {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((l) => parsePersonInfoLine(l))
    .filter((v): v is ParsedPersonInfo => !!v && (!!v.name || !!v.phone || !!v.idCard));
}

/**
 * 部门名归一匹配
 *
 * 输入可能是简称（「双孢菇」），候选里是全名（「双孢菇生产部」）；
 * 也可能输入本身就是全名。匹配顺序：
 *   1) 完全相等（去空格后）
 *   2) 候选包含输入 / 输入包含候选 → 取**最长**的候选（避免「生产」命中最短的「生产部」）
 *   3) 都不匹配 → 原样返回（由调用方决定是否登记为新部门）
 */
export function matchDepartment(raw: string, candidates: string[] = []): string {
  const name = String(raw ?? '').replace(/[\s\u3000]/g, '').trim();
  if (!name) return '';
  if (candidates.length === 0) return name;

  const exact = candidates.find((c) => c === name);
  if (exact) return exact;

  const hits = candidates.filter((c) => c && (c.includes(name) || name.includes(c)));
  if (hits.length > 0) {
    // 取最长候选，避免「双孢菇」误命中的短部门名
    return hits.reduce((a, b) => (b.length > a.length ? b : a));
  }
  return name;
}

/**
 * 解析「部门：姓名 电话 身份证 …」批量模板
 *
 * @param text 多行文本
 * @param candidates 已知部门列表（用于把简称归一成正式部门名）
 *
 * 行为：
 *   - 行首「XXX：」视为部门（XXX 经 matchDepartment 归一）
 *   - 冒号后按三元组切分：姓名 → 电话 → 身份证；身份证出现即视为该人信息完整
 *   - 缺身份证的（只有姓名+电话），在遇到下一个姓名或行尾时收尾
 *   - 没有冒号的行：若首 token 命中已知部门则作为部门，否则沿用上一行的部门
 */
export function parseDepartmentBatchText(
  text: string,
  candidates: string[] = []
): ParsedDeptPerson[] {
  const out: ParsedDeptPerson[] = [];
  let lastDept = '';

  const lines = String(text ?? '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = normalizeSpaces(rawLine);
    if (!line) continue;

    let rest = line;
    let dept = lastDept;

    // 1) 中文/英文冒号前缀 → 部门
    const colonIdx = line.search(/[：:]/);
    if (colonIdx > 0 && colonIdx <= 14) {
      const head = line.slice(0, colonIdx);
      const deptName = matchDepartment(head, candidates);
      if (deptName) {
        dept = deptName;
        rest = line.slice(colonIdx + 1);
      }
    }

    // 2) 无冒号：若第一个 token 命中已知部门，作为本行部门
    if (dept === lastDept && colonIdx <= 0) {
      const first = tokenize(line)[0] || '';
      const maybeDept = matchDepartment(first, candidates);
      const isKnown = candidates.some((c) => c === maybeDept);
      if (isKnown && /[\u4e00-\u9fa5]/.test(first)) {
        dept = maybeDept;
        rest = line.slice(first.length);
      }
    }

    lastDept = dept;

    // 3) 切分人员三元组
    let cur: ParsedPersonInfo | null = null;
    const ensure = (): ParsedPersonInfo => {
      if (!cur) cur = { name: '', phone: '', idCard: '' };
      return cur;
    };
    const flush = () => {
      if (cur && (cur.name || cur.phone || cur.idCard)) {
        out.push({ ...cur, department: dept });
      }
      cur = null;
    };

    const toks = tokenize(rest);
    for (let i = 0; i < toks.length; i++) {
      const token = toks[i];

      // 3.1 身份证（兼容连字符写法）→ 作为三元组尾部，立即收尾一个人
      const compactId = token.replace(/[-\s]/g, '');
      if (isIdCardToken(compactId)) {
        ensure().idCard = compactId;
        flush();
        continue;
      }

      // 3.2 电话：可能被拆成多个片段，命中后一次性跳过被合并的片段
      if (isPhoneFragment(token)) {
        const hit = tryCollectPhone(toks, i);
        if (hit.phone) {
          // 已有电话又来一个电话 → 上一个人缺身份证，先收尾
          if (cur && cur.phone) flush();
          ensure().phone = hit.phone;
          i += hit.length - 1;
          continue;
        }
      }

      // 3.3 姓名：新姓名到来时，上一个人若已有姓名则先收尾
      if (isNameToken(token)) {
        if (cur && cur.name) flush();
        ensure().name = token;
        continue;
      }
      // 其它 token（多余标点、部门后缀词等）忽略
    }
    flush();
  }

  return out;
}
