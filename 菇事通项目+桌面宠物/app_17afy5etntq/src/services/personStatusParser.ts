/**
 * 人员日报文本识别（2026-10-18 新增，2026-10-18 重写）
 *
 * 支持「双孢菇人员日报」「鹿茸菇人员日报」等真实文本格式，例如：
 *
 *   2026 年 10 月 17 日
 *   双孢菇人员日报
 *   📌离职 & 异动
 *   搔菌岗：张三、李四、王五
 *   📌2026.10.17新入职
 *   采收岗：3人（赵六、钱七、孙八）
 *
 *   2026/10/17｜鹿茸菇人员日报
 *   📌离职 & 异动（具体人员姓名：离职：张三、李四；脱岗：王五）
 *   📌新入职（入职：3人；新入职：赵六、钱七、孙八）
 *
 * 解析口径：
 *  - 文档日期：全文第一个「yyyy年M月d日 / yyyy/M/d / yyyy.M.d」；
 *  - 区段：出现「离职 & 异动 / 离职/异动」→ 离职区；「新入职 / 入职」→ 入职区；
 *  - 行内子标签：「离职：」「脱岗：」「入职：」优先，决定该行后续姓名状态；
 *  - 姓名：以顿号/逗号/分号/括号切分后，取纯中文 2-4 字且不在岗位/汇总词表中的片段；
 *  - 同一姓名同一状态去重。
 */

/**
 * 人员状态
 *
 * 2026-12-12 新增 `重复进厂员工`：
 *   不是一种「日报状态」，而是识别阶段的判定结果 ——
 *   识别出的人员**要新增**，但其身份证号在现有档案里已经存在
 *   （通常是离职后二次进厂，或者同一人被重复录入）。
 *   这种情况不自动建档，只在识别列表里标出来让人确认。
 *
 * 2026-12-13 判定口径放宽（用户反馈「无法识别是否重复进厂人员」）：
 *   状态日报里通常**没有身份证**，档案里的身份证又常是建档占位星号，
 *   只认「身份证一致」的旧口径几乎永远判不出来。
 *   现按证据强弱分级：身份证一致 → 确认重复；身份证缺失/占位但同名
 *   且该员工已离职 → 疑似二次进厂；同名且在职 → 疑似重复录入。
 *   三种情况都标记为 `重复进厂员工` 且**不新建档案**（见 buildStatusUpdates 注释）。
 */
export type PersonStatus = '入职' | '离职' | '脱岗' | '在岗' | '请假' | '重复进厂员工';

export interface ParsedPersonStatus {
  name: string;
  status: PersonStatus;
  /** 日期（yyyy-mm-dd）：优先行内日期，其次文档日期 */
  date?: string;
  /** 原始匹配文本 */
  raw: string;
}

export interface ParsedStatusReport {
  /** 日报所属日期（yyyy-mm-dd），未识别到时为空 */
  reportDate: string;
  events: ParsedPersonStatus[];
}

/** 非姓名片段黑名单（岗位名、汇总词、表头词等） */
const NON_NAME_WORDS = new Set([
  '昨日在职', '今日在职', '在职', '在岗', '离职', '脱岗', '入职', '新入职', '异动', '合计',
  '人员', '人员日报', '日报', '技术', '全职', '临时工', '临时', '人数', '岗位', '部门',
  '搔菌岗', '采收岗', '包装岗', '烘干岗', '接种岗', '装袋岗', '平土岗', '采菇岗',
  '搔菌人员', '采菇人员', '平土人员', '补充', '需补充', '备注', '说明', '具体人员姓名',
  '双孢菇', '鹿茸菇', '生产部', '各阶段', '阶段', '今日', '昨日', '共计', '总计',
  // 2026-12-12：人员信息行的字段标签会被当成姓名（如「李四 138… 身份证 511… 男」里的「身份证」）
  '身份证', '身份证号', '身份证号码', '电话', '手机', '手机号', '联系电话',
  '住址', '地址', '通讯地址', '家庭住址', '性别', '姓名', '名字',
]);

/** 片段里出现这些词就不是姓名 */
const NON_NAME_SUBSTRINGS = [
  '岗', '部', '合计', '在职', '在岗', '离职', '脱岗', '入职', '异动', '人员', '人数',
  '日报', '技术', '全职', '临时', '阶段', '补充', '合计', '总计', '共计', '今日', '昨日',
];

const DATE_PATTERNS: RegExp[] = [
  /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/,
  /(\d{4})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})/,
];

/** 行内子标签 → 状态（顺序敏感：先匹配「脱岗」再匹配「离职」） */
const INLINE_LABELS: { status: PersonStatus; pattern: RegExp }[] = [
  { status: '脱岗', pattern: /脱岗\s*[:：]/ },
  { status: '离职', pattern: /离职\s*[:：]/ },
  { status: '入职', pattern: /(?:新入职|入职)\s*[:：]/ },
  { status: '请假', pattern: /请假\s*[:：]/ },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toYmd(m: RegExpMatchArray): string {
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}

/** 从整段文本提取日报日期 */
export function extractReportDate(text: string): string {
  for (const p of DATE_PATTERNS) {
    const m = text.match(p);
    if (m) return toYmd(m);
  }
  return '';
}

function isLikelyName(seg: string): boolean {
  const s = seg.trim();
  if (!s) return false;
  // 纯中文 2-4 字
  if (!/^[\u4e00-\u9fa5]{2,4}$/.test(s)) return false;
  if (NON_NAME_WORDS.has(s)) return false;
  if (NON_NAME_SUBSTRINGS.some((w) => s.includes(w))) return false;
  return true;
}

/**
 * 从一行中提取姓名片段。
 * 以顿号、逗号、分号、括号、空白、冒号切分；同时去掉数量描述（如「3人」）。
 */
function extractNames(line: string): string[] {
  const cleaned = line
    .replace(/\d+\s*人/g, '')            // 3人 / 18 人
    .replace(/[（(][^）)]*[）)]/g, (m) => `、${m.slice(1, -1)}、`) // 括号内姓名展开
    .replace(/[：:]/g, '、');
  const parts = cleaned.split(/[、，,；;\/|｜\s]+/);
  const names: string[] = [];
  for (const p of parts) {
    const s = p.trim().replace(/^[·•\-]+|[·•\-]+$/g, '');
    if (isLikelyName(s)) names.push(s);
  }
  return names;
}

/**
 * 解析日报文本为结构化事件列表。
 */
export function parseStatusReport(text: string): ParsedStatusReport {
  const reportDate = extractReportDate(text);
  if (!text.trim()) return { reportDate, events: [] };

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const events: ParsedPersonStatus[] = [];
  const seen = new Set<string>();

  /** 当前区段默认状态：null = 尚未进入任何人员区段（表头/汇总行忽略） */
  let sectionStatus: PersonStatus | null = null;

  for (const line of lines) {
    // 1) 行内子标签（可多个，如「离职：张三、李四；脱岗：王五」）
    const labelMatches = INLINE_LABELS
      .map((l) => ({ ...l, index: line.search(l.pattern) }))
      .filter((l) => l.index >= 0)
      .sort((a, b) => a.index - b.index);

    // 2) 区段标题（整行没有具体姓名时，仅切换区段）
    const hasNewHire = /新入职|新进|新员工/.test(line);
    const hasLeave = /离职|异动/.test(line);
    const hasAbsent = /脱岗/.test(line);

    if (labelMatches.length > 0) {
      // 按标签位置切片：每段归属到它前面的标签
      for (let i = 0; i < labelMatches.length; i++) {
        const label = labelMatches[i];
        const start = label.index;
        const end = i + 1 < labelMatches.length ? labelMatches[i + 1].index : line.length;
        const segment = line.slice(start, end).replace(label.pattern, '');
        const names = extractNames(segment);
        for (const name of names) {
          pushEvent(name, label.status, reportDate, line);
        }
      }
      // 有明确标签时同步区段状态，便于后续无标签行沿用
      sectionStatus = labelMatches[labelMatches.length - 1].status;
      continue;
    }

    // 3) 区段标题判定（本行可能同时带姓名，如「搔菌岗：张三、李四」）
    if (hasNewHire) sectionStatus = '入职';
    else if (hasAbsent) sectionStatus = '脱岗';
    else if (hasLeave) sectionStatus = '离职';

    if (!sectionStatus) continue;

    // 4) 提取本行姓名
    const names = extractNames(line);
    for (const name of names) {
      pushEvent(name, sectionStatus, reportDate, line);
    }
  }

  return { reportDate, events };

  function pushEvent(name: string, status: PersonStatus, fallbackDate: string, raw: string) {
    const key = `${name}_${status}`;
    if (seen.has(key)) return;
    seen.add(key);
    const inlineDate = extractReportDate(raw);
    events.push({ name, status, date: inlineDate || fallbackDate || undefined, raw });
  }
}

/** 兼容旧调用：只取事件列表 */
export function parsePersonStatusText(text: string): ParsedPersonStatus[] {
  return parseStatusReport(text).events;
}

// ==================== 人员信息识别（2026-11-29 新增） ====================

/**
 * 一条人员信息记录
 *
 * 模板（字段顺序任意、间隔符号任意）：
 *   姓名 电话 住址 身份证号码 性别
 * 分隔符支持：空格 / Tab / . ， 、 ( ) （ ） / ； : · | 等。
 */
export interface ParsedPersonRecord {
  name: string;
  phone: string;
  /** 住址（通讯地址） */
  address: string;
  idCard: string;
  gender?: '男' | '女';
  /** 原始行 */
  raw: string;
}

/** 字段中文标签（解析前先剔除，避免标签被当成姓名/住址） */
const INFO_LABELS = ['姓名', '名字', '电话', '手机', '手机号', '联系电话', '住址', '地址', '通讯地址', '家庭住址', '身份证号码', '身份证号', '身份证', '性别'];

/** 住址特征词 */
const ADDRESS_HINT = /[省市区县镇乡村路街巷号栋幢单元楼室组栋\/\-]/;

function stripInfoLabels(line: string): string {
  let s = line;
  for (const label of INFO_LABELS) s = s.split(label).join(' ');
  return s;
}

/**
 * 解析一行人员信息（姓名/电话/住址/身份证/性别 任意顺序）
 *
 * 要求至少含姓名 + 电话/身份证/住址 之一，纯状态日报行不会被误判为人员信息。
 */
export function parsePersonRecordLine(line: string): ParsedPersonRecord | null {
  const raw = String(line ?? '').trim();
  if (!raw) return null;

  // 统一分隔：中英文标点、括号、空白全部视为分隔符
  const cleaned = stripInfoLabels(raw)
    .replace(/[（(]/g, ' ')
    .replace(/[）)]/g, ' ')
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, ' ');
  const tokens = cleaned.split(/\s+/).map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) return null;

  let name = '';
  let phone = '';
  let idCard = '';
  let address = '';
  let gender: '男' | '女' | undefined;

  // 1) 身份证（18 位，末位可为 X）→ 电话 → 性别 → 住址 → 姓名
  for (const t of tokens) {
    const compact = t.replace(/[-\s]/g, '');
    if (!idCard && /^\d{17}[\dXx]$/.test(compact)) { idCard = compact.toUpperCase(); continue; }
    if (!phone && /^1\d{10}$/.test(compact)) { phone = compact; continue; }
  }
  for (const t of tokens) {
    if (!gender && (t === '男' || t === '女')) { gender = t; break; }
  }
  for (const t of tokens) {
    if (/^\d{17}[\dXx]$/.test(t.replace(/[-\s]/g, '')) || /^1\d{10}$/.test(t)) continue;
    if (t === '男' || t === '女') continue;
    // 住址：含住址特征词，或长度 ≥ 5 的中文串
    if (!address && (/^[\u4e00-\u9fa5]/.test(t) && (ADDRESS_HINT.test(t) || t.length >= 5))) {
      address = t;
      continue;
    }
  }
  // 2) 姓名：第一个 2-4 字纯中文，且不是住址
  for (const t of tokens) {
    if (t === address) continue;
    if (/^[\u4e00-\u9fa5]{2,4}$/.test(t)) { name = t; break; }
  }

  if (!name) return null;
  if (!phone && !idCard && !address && !gender) return null;
  return { name, phone, address, idCard, gender, raw };
}

/** 解析多行人员信息，返回有效记录（按姓名去重，保留首条） */
export function parsePersonRecords(text: string): ParsedPersonRecord[] {
  const seen = new Set<string>();
  const out: ParsedPersonRecord[] = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const rec = parsePersonRecordLine(line);
    if (!rec) continue;
    const key = rec.name;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(rec);
  }
  return out;
}

/** 一条档案更新建议 */
export interface StatusUpdate {
  /** 命中的员工 id；空串 = 档案里查无此人 */
  employeeId: string;
  name: string;
  status: PersonStatus;
  /** 事件日期 yyyy-mm-dd（行内日期优先，其次日报日期） */
  date?: string;
  /** 给用户看的中文提示 */
  action: string;
  /**
   * 是否允许「按新增人员处理」（2026-10-19）
   *
   * 仅当：档案里查无此人 **且** 状态为「入职」。
   * 用户在结果表格里勾选后，页面侧会以占位信息新增该员工：
   * 姓名 + 入职日期 + 11 位 * 的电话 + 18 位 * 的身份证。
   */
  canCreate?: boolean;
  /**
   * 重复进厂命中信息（2026-12-12）
   *
   * 识别出的人员要新增，但身份证号已存在于档案 → status = '重复进厂员工'，
   * 这里带回命中的那条档案，界面上告诉用户「跟谁重复了、什么时候离的职」。
   */
  duplicateOf?: {
    id: string;
    name: string;
    department?: string;
    resignationDate?: string;
  };
}

/** 新增人员时的占位值（电话 11 位、身份证 18 位，用户后续补齐） */
export const PLACEHOLDER_PHONE = '*'.repeat(11);
export const PLACEHOLDER_ID_CARD = '*'.repeat(18);

/**
 * 是否为「占位值」（2026-10-20）
 *
 * 状态识别新增的员工，电话/身份证落库为 `***********` / `******************`。
 * 这串星号是**真实存储在档案里的字符串**，不是显示层掩码，由此引发三个连带故障：
 *   1. 页面直接显示一串星号，看不出「这里还没填」；
 *   2. 「信息识别 / 智能批量新增」补录逻辑判断 `!emp.phone` 时星号是 truthy →
 *      视为「已有内容」而跳过，**新识别到的电话永远填不进去**；
 *   3. 导出 Excel 时星号原样落进单元格，再导入回来又覆盖成星号。
 *
 * 因此凡是「判断字段是否为空」的地方，一律改用 `isBlankOrPlaceholder()`。
 * 口径：只由 `*` 与常见分隔符组成、且至少含一个 `*` → 视为占位值。
 * 真实手机号/身份证不含 `*`，不会误判。
 */
export function isPlaceholderValue(value: unknown): boolean {
  const s = String(value ?? '').trim();
  if (!s || !s.includes('*')) return false;
  return /^[\s*·•\-—_]+$/.test(s);
}

/** 空值或占位值（星号）→ true。用于「是否可以补录」的判断 */
export function isBlankOrPlaceholder(value: unknown): boolean {
  const s = String(value ?? '').trim();
  return !s || isPlaceholderValue(s);
}

/**
 * 重复进厂检测（2026-12-13 新增，独立入口）
 *
 * 供「人员状态文字识别」弹窗的「重复进厂检测」按钮使用：
 * **先做重复进厂检测，再做人员信息识别**，把「谁是重复进厂 / 重复录入」单独拎出来给用户看。
 *
 * 判定口径（与 buildStatusUpdates 保持一致，按证据强弱分三档）：
 *   ① confirmed              双方身份证都有效且一致            → 确认重复（二次进厂 / 重复录入）
 *   ② suspected_reentry      无法凭身份证确认同一人 + 同名 + 已离职 → 疑似二次进厂
 *   ③ suspected_dup_entry    无法凭身份证确认同一人 + 同名 + 在职   → 疑似重复录入
 *   双方身份证都有效但不一致 → 同名不同人，**不判重复**
 *   同一批粘贴内容内部身份证互撞 → 也是重复（confirmed_batch）
 *
 * 「无法凭身份证确认同一人」= 本次识别没带身份证（缺失/占位）**或** 档案里那人的身份证没填。
 */
export type DuplicateEntryLevel =
  | 'confirmed'
  | 'confirmed_batch'
  | 'suspected_reentry'
  | 'suspected_dup_entry';

export interface DuplicateEntryRow {
  /** 本次识别到的姓名 */
  name: string;
  /** 本次识别到的身份证（空串 = 没识别到） */
  idCard: string;
  /** 本次识别到的电话 */
  phone: string;
  level: DuplicateEntryLevel;
  /** 中文档位名 */
  levelLabel: string;
  /** 命中的档案 id（空串 = 档案里查无此人） */
  matchedEmployeeId: string;
  matchedName: string;
  matchedDepartment: string;
  matchedResignationDate: string;
  /** 命中档案的入职日期 = 第一次进厂时间（2026-12-17） */
  matchedHireDate: string;
  /** 判定依据（中文） */
  reason: string;
}

/** 检测用的人员档案快照 */
export interface DuplicateCheckEmployee {
  id: string;
  name: string;
  department?: string;
  phone?: string;
  idCard?: string;
  resignationDate?: string;
  hireDate?: string;
}

/** 归一化电话：只保留数字，且必须是 11 位手机号（占位星号视为没有电话） */
function normalizePhone(v: unknown): string {
  const digits = String(v ?? '').replace(/\D/g, '');
  return digits.length === 11 ? digits : '';
}

/** 归一化姓名：去空白 + 全角转半角 + 小写 */
function normalizeName(v: unknown): string {
  return String(v ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .toLowerCase();
}

/** 归一化身份证：去空白 + 转大写；占位星号视为「没有身份证」 */
function normalizeIdCard(v: unknown): string {
  const s = String(v ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!s || isPlaceholderValue(s)) return '';
  return s;
}

/** 离职日期是否有效 */
function hasResigned(e: { resignationDate?: string }): boolean {
  const s = String(e.resignationDate || '').trim();
  return !!s && !Number.isNaN(new Date(s).getTime());
}

/**
 * 重复进厂检测（对一批「姓名 / 身份证 / 电话」做查重）
 *
 * @param records   本次识别到的人员（姓名必填，身份证/电话可选）
 * @param employees 现有档案快照
 */
export function detectDuplicateEntry(
  records: Array<{ name: string; idCard?: string; phone?: string }>,
  employees: DuplicateCheckEmployee[],
): DuplicateEntryRow[] {
  const rows: DuplicateEntryRow[] = [];

  /** 身份证 → 档案 */
  const byIdCard = new Map<string, DuplicateCheckEmployee>();
  /** 姓名 → 档案列表 */
  const byName = new Map<string, DuplicateCheckEmployee[]>();
  for (const e of employees) {
    const idc = normalizeIdCard(e.idCard);
    if (idc && !byIdCard.has(idc)) byIdCard.set(idc, e);
    const nm = normalizeName(e.name);
    if (nm) {
      const arr = byName.get(nm) || [];
      arr.push(e);
      byName.set(nm, arr);
    }
  }

  /** 本批内部身份证互撞检测：身份证 → 首次出现的姓名 */
  const batchIdCard = new Map<string, string>();

  for (const rec of records) {
    const name = String(rec.name || '').trim();
    if (!name) continue;
    const idc = normalizeIdCard(rec.idCard);
    const phone = String(rec.phone || '').trim();
    const nameKey = normalizeName(name);

    const cands = nameKey ? (byName.get(nameKey) || []) : [];

    // ① 身份证有效且与档案一致 → 确认重复
    if (idc) {
      const hit = byIdCard.get(idc);
      if (hit) {
        const resigned = hasResigned(hit);
        rows.push({
          name,
          idCard: idc,
          phone,
          level: 'confirmed',
          levelLabel: '确认重复',
          matchedEmployeeId: hit.id,
          matchedName: hit.name,
          matchedDepartment: hit.department || '',
          matchedResignationDate: hit.resignationDate || '',
          matchedHireDate: hit.hireDate || '',
          reason: `身份证与档案中「${hit.name}」一致`
            + (hit.department ? `（${hit.department}）` : '')
            + (resigned ? `，该员工已于 ${String(hit.resignationDate).slice(0, 10)} 离职 → 二次进厂` : '，该员工当前在职 → 重复登记'),
        });
        continue;
      }
      // 本批内部身份证互撞
      const firstInBatch = batchIdCard.get(idc);
      if (firstInBatch && firstInBatch !== name) {
        rows.push({
          name,
          idCard: idc,
          phone,
          level: 'confirmed_batch',
          levelLabel: '确认重复（本批内）',
          matchedEmployeeId: '',
          matchedName: firstInBatch,
          matchedDepartment: '',
          matchedResignationDate: '',
          matchedHireDate: '',
          reason: `与本批「${firstInBatch}」的身份证一致，属同一人重复录入`,
        });
        continue;
      }
      batchIdCard.set(idc, name);

      // 双方身份证都有效但不一致 → 同名不同人，不判重复
      const conflict = cands.some((e) => {
        const other = normalizeIdCard(e.idCard);
        return !!other && other !== idc;
      });
      if (conflict) continue;
    }

    // ①.5 同名且电话一致 → 确认重复（2026-12-17 口径：身份证 > 电话 > 姓名）
    //     只在同名范围内比对电话，避免一家人共用号码被误判为重复。
    if (cands.length > 0) {
      const phoneKey = normalizePhone(phone);
      const phoneHit = phoneKey
        ? cands.find((e) => normalizePhone(e.phone) === phoneKey)
        : undefined;
      if (phoneHit) {
        rows.push({
          name,
          idCard: idc,
          phone,
          level: 'confirmed',
          levelLabel: '确认重复',
          matchedEmployeeId: phoneHit.id,
          matchedName: phoneHit.name,
          matchedDepartment: phoneHit.department || '',
          matchedResignationDate: phoneHit.resignationDate || '',
          matchedHireDate: phoneHit.hireDate || '',
          reason: `电话号码与档案中「${phoneHit.name}」一致`
            + `（第一次进厂 ${String(phoneHit.hireDate || '未填').slice(0, 10)}）`,
        });
        continue;
      }
    }

    // ② / ③ 走到这里说明「无法凭身份证确认是同一人」：
    //    本次没填身份证（缺失/占位），或档案里那人身份证没填。
    //    这种情况下只能退化为「同名 + 在离职状态」来判定。
    if (cands.length > 0) {
      const resignedList = cands.filter(hasResigned)
        .sort((a, b) => String(b.resignationDate || '').localeCompare(String(a.resignationDate || '')));
      const activeList = cands.filter((e) => !hasResigned(e));
      const phoneMatched = cands.find((e) => phone && e.phone && e.phone === phone);

      if (resignedList.length > 0) {
        const hit = resignedList[0];
        rows.push({
          name,
          idCard: idc,
          phone,
          level: 'suspected_reentry',
          levelLabel: '疑似二次进厂',
          matchedEmployeeId: hit.id,
          matchedName: hit.name,
          matchedDepartment: hit.department || '',
          matchedResignationDate: hit.resignationDate || '',
          matchedHireDate: hit.hireDate || '',
          reason: `档案中已有同名员工「${hit.name}」`
            + (hit.department ? `（${hit.department}）` : '')
            + `，已于 ${String(hit.resignationDate).slice(0, 10)} 离职`
            + (phoneMatched ? '，且电话一致' : '')
            + '；本次未提供身份证，无法确认是否同一人 → 疑似二次进厂',
        });
        continue;
      }

      const hit = activeList[0];
      if (hit) {
        rows.push({
          name,
          idCard: idc,
          phone,
          level: 'suspected_dup_entry',
          levelLabel: '疑似重复录入',
          matchedEmployeeId: hit.id,
          matchedName: hit.name,
          matchedDepartment: hit.department || '',
          matchedResignationDate: '',
          matchedHireDate: hit.hireDate || '',
          reason: `档案中已有同名在职员工「${hit.name}」`
            + (hit.department ? `（${hit.department}）` : '')
            + (phoneMatched ? '，且电话一致' : '')
            + '；本次未提供身份证，无法确认是否同一人 → 疑似重复录入',
        });
      }
    }
  }

  return rows;
}

/**
 * 根据识别结果生成对员工档案的更新建议：
 * - 入职 → 设置 hireDate（若有日期）、清空离职日期
 * - 离职 → 设置 resignationDate（识别到日期就填，没有则用日报日期/今天）
 * - 脱岗 → 同离职口径，写入离职日期（用户 2026-10-19 确认：脱岗按离职处理）
 * - 其他状态仅提示，不自动改档案
 *
 * 2026-10-19：档案里查无此人且为「入职」时，标记 `canCreate = true`，
 * 由用户在结果表格里勾选「新增」，页面侧据此建档（占位电话/身份证）。
 *
 * 2026-12-12：新增「按身份证号识别重复进厂」——
 * 快照里（调用方传入的 employees 快照）已有同一身份证号时，
 * 该行状态改为 `重复进厂员工`，`canCreate` 强制为 false，
 * 并把命中的档案带在 `duplicateOf` 里，避免同一个人被建成两条档案。
 */
export function buildStatusUpdates(
  parsed: ParsedPersonStatus[],
  employees: { id: string; name: string; resignationDate?: string; department?: string; idCard?: string }[],
  options?: {
    /** 姓名 → 身份证号（来自同一次粘贴的「人员信息识别」结果） */
    idCardByName?: Map<string, string>;
  },
): StatusUpdate[] {
  const updates: StatusUpdate[] = [];
  const idCardByName = options?.idCardByName;

  /** 姓名归一化：去空白 + 全角转半角，避免「张 三」「张三 」判不出来 */
  function normName(v: unknown): string {
    return String(v ?? '').trim().replace(/\s+/g, '').replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0)).toLowerCase();
  }
  /** 身份证归一化（去空格、转大写）；占位星号返回空串 */
  function normIdCard(v: unknown): string {
    const s = String(v ?? '').trim().toUpperCase().replace(/\s+/g, '');
    if (!s || isPlaceholderValue(s)) return '';
    return s;
  }
  function isResigned(e: { resignationDate?: string }): boolean {
    const s = String(e.resignationDate || '').trim();
    return !!s && !Number.isNaN(new Date(s).getTime());
  }

  /**
   * 索引：身份证 → 档案；姓名 → 档案列表（可能同名多人）
   */
  const byIdCard = new Map<string, { id: string; name: string; resignationDate?: string; department?: string; idCard?: string }>();
  const byName = new Map<string, Array<{ id: string; name: string; resignationDate?: string; department?: string; idCard?: string }>>();
  for (const e of employees) {
    const idc = normIdCard(e.idCard);
    if (idc && !byIdCard.has(idc)) byIdCard.set(idc, e);
    const nm = normName(e.name);
    if (nm) {
      const arr = byName.get(nm) || [];
      arr.push(e);
      byName.set(nm, arr);
    }
  }

  /** 同名候选人里挑「最合适的一条」：离职类事件优先在职工（要标记离职的人），入职类优先已离职（疑似二次进厂） */
  function pickCandidate(
    cands: Array<{ id: string; name: string; resignationDate?: string; department?: string; idCard?: string }>,
    preferResigned: boolean,
  ) {
    const resigned = cands.filter(isResigned).sort((a, b) => String(b.resignationDate || '').localeCompare(String(a.resignationDate || '')));
    const active = cands.filter((e) => !isResigned(e));
    if (preferResigned) return resigned[0] || active[0];
    return active[0] || resigned[0];
  }

  for (const p of parsed) {
    const nameKey = normName(p.name);
    const idc = normIdCard(idCardByName?.get(p.name) || '');
    const cands = nameKey ? (byName.get(nameKey) || []) : [];

    /**
     * 2026-12-13 重写「重复进厂」判定
     *
     * 旧逻辑只认「身份证一致 + 已离职」这一种组合，实测几乎判不出来，原因有三：
     *   1. 状态日报里通常只有姓名和日期，**没有身份证** → idCardByName 为空；
     *   2. 档案里的身份证常常是建档时的占位星号（**********）→ 即便同一个人也永远比不相等；
     *   3. 姓名能对上、但人**还没离职**的情况（旧逻辑完全不判）其实也是重复录入。
     *
     * 现在按证据强弱分级判定（只对「入职」事件判重复进厂）：
     *   A. 双方都有**有效**身份证且一致 → 确认重复（二次进厂 / 重复录入）；
     *   B. 档案身份证缺失或为占位、但**姓名相同**且该员工**已离职** → 疑似二次进厂；
     *   C. 档案身份证缺失或为占位、**姓名相同**且该员工**在职** → 疑似重复录入；
     *   D. 双方都有有效身份证但**不一致** → 视为同名不同人，不判重复。
     * B / C 都会标记为「重复进厂员工」且**不新建档案**（可人工在结果里核对）。
     */
    if (p.status === '入职') {
      const byId = idc ? byIdCard.get(idc) : undefined;
      // 双方身份证都有效且不一致 → 同名不同人，不算重复
      const idcConflict = !!(byId === undefined && idc && cands.some((e) => {
        const other = normIdCard(e.idCard);
        return !!other && other !== idc;
      }));
      const dup = idcConflict ? undefined : (byId || pickCandidate(cands, true));
      if (dup) {
        const dupIdc = normIdCard(dup.idCard);
        const sameId = !!idc && !!dupIdc && idc === dupIdc;
        const resigned = isResigned(dup);
        const emp = byId || pickCandidate(cands, false);
        updates.push({
          employeeId: emp?.id || dup.id,
          name: p.name,
          status: '重复进厂员工',
          date: p.date,
          action: sameId
            ? (resigned
              ? `身份证与档案中「${dup.name}」一致，且已于 ${String(dup.resignationDate).slice(0, 10)} 离职 → 二次进厂，将更新原档案的入职日期`
              : `身份证与档案中「${dup.name}」一致（该员工当前在职）→ 重复登记，请人工核对后再应用`)
            : (resigned
              ? `档案中已有同名员工「${dup.name}」（${String(dup.resignationDate).slice(0, 10)} 离职）→ 疑似二次进厂；${dup.department ? `原部门：${dup.department}；` : ''}将更新原档案，不会新建`
              : `档案中已有同名在职员工「${dup.name}」${dup.department ? `（${dup.department}）` : ''} → 疑似重复录入，已标记且不会新建，请人工核对`),
          canCreate: false,
          duplicateOf: {
            id: dup.id,
            name: dup.name,
            department: dup.department,
            resignationDate: dup.resignationDate,
          },
        });
        continue;
      }
    }

    // 未判重复：按姓名找到的人就是更新目标（离职/脱岗优先在职工）
    const emp = pickCandidate(cands, false);
    if (!emp) {
      const isHire = p.status === '入职';
      updates.push({
        employeeId: '',
        name: p.name,
        status: p.status,
        date: p.date,
        action: isHire ? '档案中无此人，可勾选新增' : '未找到该员工',
        canCreate: isHire,
      });
      continue;
    }

    let action = '';
    switch (p.status) {
      case '入职':
        action = p.date ? `更新入职日期为 ${p.date}` : '标记为在职';
        break;
      case '离职':
        action = p.date ? `更新离职日期为 ${p.date}` : '标记离职（日期取日报日期）';
        break;
      case '脱岗':
        action = p.date ? `脱岗按离职处理，写入离职日期 ${p.date}` : '脱岗按离职处理（日期取日报日期）';
        break;
      case '请假':
        action = '记录请假（不修改档案）';
        break;
      case '在岗':
        action = '确认在岗';
        break;
      case '重复进厂员工':
        action = '与现有档案重复，请人工确认后再决定是否建档';
        break;
    }
    updates.push({ employeeId: emp.id, name: p.name, status: p.status, date: p.date, action });
  }

  return updates;
}
