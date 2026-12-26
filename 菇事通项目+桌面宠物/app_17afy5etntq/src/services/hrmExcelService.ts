import * as XLSX from 'xlsx';
import { formatDateYmd } from '@/lib/dateFormat';
import { type ITalent } from '@/data/hrm';
import { type IEmployee } from '@/data/personnel';
import {
  loadTalents,
  saveTalents,
  loadEmployees,
  saveEmployees,
  maskIdCard,
  maskBankAccount,
} from '@/data/hrmService';
import { isPlaceholderValue } from '@/services/personStatusParser';

export type HrmDataType = 'talent' | 'employee';
export type ImportMode = 'dynamic' | 'overwrite';

export interface ImportResult {
  added: number;
  updated: number;
  failed: number;
  errors: string[];
  /** 本次导入识别到的自定义列名（表头设置里「新增表头」的列） */
  customColumns?: string[];
}

const TALENT_HEADERS = [
  '序号', '姓名', '性别', '联系电话', '身份证号码', '年龄',
  '登记日期', '经办人', '入职日期', '通讯地址', '户籍地址',
  '紧急联系人', '紧急联系电话', '是否转正', '转正时间', '离职日期',
  '离职状态', '备注', '是否已录用', '部门', '职位', '直属主管',
  '银行账号', '开户行', '离职手续办理状态', '用工备案',
  '考勤机录入', '打卡开始时间', '打卡结束时间',
];

const EMPLOYEE_HEADERS = [
  '序号', '姓名', '性别', '联系电话', '身份证号码', '年龄',
  '入职日期', '部门', '职位/岗位', '直属主管',
  '银行账号', '开户行名称', '是否转正', '离职日期', '办理手续状态',
  '通讯地址', '户籍地址', '紧急联系人', '紧急联系电话',
  '考勤机录入', '打卡开始时间', '打卡结束时间', '备注',
];

const TALENT_FIELD_MAP: Record<string, keyof ITalent | '__index'> = {
  '序号': '__index',
  '姓名': 'name',
  '性别': 'gender',
  '联系电话': 'phone',
  '身份证号码': 'idCard',
  '年龄': 'age',
  '登记日期': 'registerDate',
  '经办人': 'handler',
  '入职日期': 'hireDate',
  '通讯地址': 'address',
  '户籍地址': 'householdAddress',
  '紧急联系人': 'emergencyContact',
  '紧急联系电话': 'emergencyPhone',
  '考勤机录入': 'attendanceMachineStatus',
  '打卡开始时间': 'clockInStart',
  '打卡结束时间': 'clockInEnd',
  '备注': 'remarks',
};

const EMPLOYEE_FIELD_MAP: Record<string, keyof IEmployee | '__index'> = {
  '序号': '__index',
  '姓名': 'name',
  '性别': 'gender',
  '联系电话': 'phone',
  '身份证号码': 'idCard',
  '年龄': 'age',
  '入职日期': 'hireDate',
  '部门': 'department',
  '职位/岗位': 'position',
  '直属主管': 'supervisor',
  '银行账号': 'bankAccount',
  '开户行名称': 'bankName',
  '是否转正': 'isRegularEmployee',
  '离职日期': 'resignationDate',
  '办理手续状态': 'resignationProcessStatus',
  '通讯地址': 'address',
  '户籍地址': 'householdAddress',
  '紧急联系人': 'emergencyContact',
  '紧急联系电话': 'emergencyPhone',
  '备注': 'remarks',
};

function generateId(): string {
  return `tal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function generateEmployeeId(): string {
  return `emp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getFieldMap(type: HrmDataType) {
  return type === 'talent' ? TALENT_FIELD_MAP : EMPLOYEE_FIELD_MAP;
}

function getHeaders(type: HrmDataType): string[] {
  return type === 'talent' ? TALENT_HEADERS : EMPLOYEE_HEADERS;
}

function normalizeHeaderKey(key: string): string {
  const trimmed = key.trim();
  for (const fieldMap of [TALENT_FIELD_MAP, EMPLOYEE_FIELD_MAP]) {
    for (const k of Object.keys(fieldMap)) {
      if (k === trimmed || trimmed.includes(k) || k.includes(trimmed)) {
        return k;
      }
    }
  }
  return trimmed;
}

/** 表头文本归一：去掉所有空白（含全角空格），用于表头精确比对 */
function normalizeHeaderText(v: unknown): string {
  return String(v ?? '').replace(/[\s\u3000]+/g, '');
}

/**
 * 表头别名（2026-10-20）
 *
 * 导出表头取的是「用户改过的列名」（label）：在表头设置里把「联系电话」改名成
 * 「联系方式」后，导出的 Excel 表头就是「联系方式」。而导入侧原先只认内置表头
 * 「联系电话」，`normalizeHeaderKey` 也救不了（「联系方式」不含「电话」子串），
 * 于是整列读成空 —— 这就是「导出 → 改 → 导入」闭环断裂、联系方式识别不到的原因。
 *
 * 口径：规范名 → 该列可能出现的其它写法。判断顺序仍是「精确优先」，别名只是扩候选。
 */
const HEADER_ALIASES: Record<string, string[]> = {
  联系电话: ['联系方式', '联系号码', '联系电话号码', '电话', '电话号码', '手机', '手机号', '手机号码'],
  身份证号码: ['身份证', '身份证号', '证件号码', '证件号'],
  紧急联系电话: ['紧急联系方式', '紧急电话', '紧急联系号码'],
  紧急联系人: ['紧急联络人'],
  职位岗位: ['职位', '岗位'],
};

/** 某字段的所有候选表头：规范名 + 别名（规范名永远排第一） */
function headerCandidates(header: string): string[] {
  const aliases = HEADER_ALIASES[header] || [];
  return [header, ...aliases];
}

/**
 * 构造「按表头取值」的读取器（2026-10-20 抽出共用）
 *
 * 顺序固定：候选表头（规范名 + 别名）逐个做
 *   ① 归一文本精确匹配  →  ② 归一 key 匹配（含「职位/岗位 ↔ 岗位」写法差异）
 * 精确必须压在模糊之前，否则「姓名」与「员工姓名」并存时会取错列（2026-10-17 踩过）。
 */
function createRowGetter(row: Record<string, any>) {
  const rowKeys = Object.keys(row);
  return (header: string): any => {
    const candidates = headerCandidates(header);

    for (const c of candidates) {
      const exact = normalizeHeaderText(c);
      if (!exact) continue;
      for (const h of rowKeys) {
        if (normalizeHeaderText(h) === exact) return row[h];
      }
    }

    for (const c of candidates) {
      const key = normalizeHeaderKey(c);
      if (!key) continue;
      for (const h of rowKeys) {
        if (normalizeHeaderKey(h) === key) return row[h];
      }
    }

    return '';
  };
}

/**
 * 导入时把「占位星号」归一为空（2026-10-20）
 *
 * 状态识别新建档案会写入 `***********` / `******************` 占位。
 * 这类值一旦随导出流进 Excel，再导入时不能当成真实内容存回去：
 * 存回去会让「只补空字段」逻辑继续认为字段已填，真实号码永远补不进来。
 */
function sanitizeImportedContact(value: unknown): string {
  const s = String(value ?? '').trim();
  return isPlaceholderValue(s) ? '' : s;
}

/**
 * 更新已存在记录时，电话 / 身份证「Excel 为空则保留档案原值」（2026-10-20）
 *
 * 导入的更新分支是 `Object.assign(existing, parsed)` 全量覆盖：Excel 里联系方式留空
 * （或导出时被归空的占位星号）会把档案里已有的真实号码冲成空 —— 用户按模板只补
 * 几列再导入时，联系方式就整列丢掉了。这里只保护这两个身份字段，其余列保持原有
 * 覆盖语义，不改变既有行为。
 */
function keepFilledContacts<T>(parsed: T, existing: Record<string, any>): T {
  const patch: any = { ...(parsed as any) };
  if (!patch.phone && existing?.phone) patch.phone = existing.phone;
  if (!patch.idCard && existing?.idCard) patch.idCard = existing.idCard;
  return patch as T;
}

/** 内置表头文本集合（自定义列名与内置列同名时不接管，避免「备注」类冲突） */
const BUILTIN_HEADER_TEXTS = new Set<string>(
  [
    ...TALENT_HEADERS,
    ...EMPLOYEE_HEADERS,
    ...Object.keys(TALENT_FIELD_MAP),
    ...Object.keys(EMPLOYEE_FIELD_MAP),
  ].map(normalizeHeaderText)
);

/** 表头层面命中的自定义列（整表判定一次，逐行只做取值） */
export interface MatchedCustomColumn {
  /** 列 key（customValues 的键） */
  key: string;
  /** 用户设置的列名（兜底 key） */
  label: string;
  /** Excel 里实际命中的原始表头文字（取值用） */
  rawHeader: string;
}

/**
 * 把 Excel 表头映射到「表头设置 → 新增表头」的自定义列（2026-10-17 新增）
 *
 * 匹配口径：
 *   1. 先按用户设置的列名（label）精确匹配，再按列 key 匹配，都忽略全部空白；
 *   2. **内置列优先**：列名与任何内置表头同名时不接管（否则「备注」会被写成自定义列）；
 *   3. 一个表头只能被一个自定义列占用（避免同名重复）。
 */
export function matchCustomColumns(
  headerKeys: string[],
  customColumns?: HrmExportColumn[]
): MatchedCustomColumn[] {
  if (!customColumns || customColumns.length === 0 || headerKeys.length === 0) return [];

  const used = new Set<string>();
  const matched: MatchedCustomColumn[] = [];

  for (const col of customColumns) {
    const key = String(col?.key || '').trim();
    if (!key) continue;
    const label = String(col?.label || '').trim();
    const candidates = [label, key].filter(Boolean).map(normalizeHeaderText);

    const rawHeader = headerKeys.find((h) => {
      if (used.has(h)) return false;
      const nh = normalizeHeaderText(h);
      if (!nh || !candidates.includes(nh)) return false;
      if (BUILTIN_HEADER_TEXTS.has(nh)) return false;
      return true;
    });

    if (!rawHeader) continue;
    used.add(rawHeader);
    matched.push({ key, label: label || key, rawHeader });
  }

  return matched;
}

/** 从一行数据里取出已命中自定义列的值（空单元格不写入 → 导入时保留原值） */
export function pickCustomValues(
  row: Record<string, any>,
  matched: MatchedCustomColumn[]
): Record<string, string> | undefined {
  if (matched.length === 0) return undefined;
  const out: Record<string, string> = {};
  for (const m of matched) {
    const raw = row[m.rawHeader];
    if (raw === undefined || raw === null) continue;
    // 数值按原样转字符串（客户手工填的编号常被 Excel 存成数字）
    const val = typeof raw === 'number' ? String(raw) : String(raw).trim();
    if (!val) continue;
    out[m.key] = val;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 把命中的自定义列值挂到解析结果上（parsed 为 null 时原样返回） */
export function addCustomValues<T extends { customValues?: Record<string, string> }>(
  row: Record<string, any>,
  parsed: T | null,
  matched: MatchedCustomColumn[]
): T | null {
  if (!parsed) return parsed;
  const cv = pickCustomValues(row, matched);
  if (cv) parsed.customValues = cv;
  return parsed;
}


/** 身份证是否为可用于去重匹配的有效格式（15 / 18 位） */
function isPlausibleIdCard(v: string): boolean {
  return /^(?:\d{15}|\d{17}[\dX])$/.test(v);
}

/** 手机号是否为可用于去重匹配的有效格式 */
function isPlausiblePhone(v: string): boolean {
  return /^1[3-9]\d{9}$/.test(v);
}

/**
 * 导入去重键（2026-10-18）：
 * 此前固定用 idCard 做键 —— 身份证为空的行整行被丢弃（`!idCard → null`），
 * 且带 * 的脱敏内容会让多行共用同一键。现改为：
 *   有效身份证（15/18 位、不含 *） > 有效手机号（不含 *） > 姓名+部门 兜底。
 * 电话/身份证里的空值与 * 内容按原样保留，不参与键计算。
 */
function importKeyOf(item: { idCard?: string; phone?: string; name?: string; department?: string }): string {
  const idCard = String(item.idCard || '').trim().toUpperCase();
  if (idCard && !idCard.includes('*') && isPlausibleIdCard(idCard)) return `id:${idCard}`;
  const phone = String(item.phone || '').trim();
  if (phone && !phone.includes('*') && isPlausiblePhone(phone)) return `ph:${phone}`;
  return `nm:${String(item.name || '').trim()}|${String(item.department || '').trim()}`;
}

/** 姓名+部门键（去重键的兜底形态，单独抽出来供二次查找用） */
function nameKeyOf(item: { name?: string; department?: string }): string {
  return `nm:${String(item.name || '').trim()}|${String(item.department || '').trim()}`;
}

/** 姓名+部门 → 记录列表索引 */
type NameIndex = Map<string, Array<Record<string, any>>>;

function buildNameIndex(list: Array<Record<string, any>>): NameIndex {
  const idx: NameIndex = new Map();
  for (const item of list) {
    const k = nameKeyOf(item as any);
    const arr = idx.get(k);
    if (arr) arr.push(item);
    else idx.set(k, [item]);
  }
  return idx;
}

function addToNameIndex(idx: NameIndex, item: Record<string, any>): void {
  const k = nameKeyOf(item as any);
  const arr = idx.get(k);
  if (arr) arr.push(item);
  else idx.set(k, [item]);
}

/**
 * 查找导入行对应的已存在记录（2026-10-20 补强）
 *
 * 先按去重键精确匹配；未命中时**退回「姓名+部门」**：
 * 状态识别建档的员工，电话/身份证是占位星号 `***********`，导入行里是真实号码，
 * 两者算不出同一个去重键 → 直接新增出重复的人。这条回退把「占位档案 + 真实名单」
 * 重新对上，再由 keepFilledContacts 把号码补进去。
 *
 * 仅在「同名同部门在档案里唯一」时才认这条回退 —— 多个同名同部门无法确定该改谁，
 * 保持原行为（新增），避免误改别人的档案。
 */
function findExisting(
  byKey: Map<string, any>,
  nameIdx: NameIndex,
  parsed: { idCard?: string; phone?: string; name?: string; department?: string }
): any | undefined {
  const hit = byKey.get(importKeyOf(parsed));
  if (hit) return hit;
  const list = nameIdx.get(nameKeyOf(parsed)) || [];
  return list.length === 1 ? list[0] : undefined;
}

function parseRowToTalent(row: Record<string, any>): Omit<ITalent, 'id'> | null {
  const getVal = createRowGetter(row);

  // 2026-10-18：身份证允许为空或带 * 脱敏内容，改以姓名作为必填锚点
  const nameVal = String(getVal('姓名') || '').trim();
  if (!nameVal) return null;
  const idCard = sanitizeImportedContact(getVal('身份证号码'));

  const gender = String(getVal('性别') || '男');
  const age = Number(getVal('年龄')) || 0;
  const isRegularRaw = String(getVal('是否转正') || '').trim();
  const isRegular = isRegularRaw === '是' || isRegularRaw === 'true' || isRegularRaw === '1';

  return {
    name: nameVal,
    gender: (gender === '女' ? '女' : '男') as '男' | '女',
    // 2026-10-20：表头可能是「联系方式」（用户改过列名），占位星号归空后可正常补录
    phone: sanitizeImportedContact(getVal('联系电话')),
    idCard,
    age,
    registerDate: formatDateYmd(getVal('登记日期')) || '',
    handler: String(getVal('经办人') || ''),
    hireDate: formatDateYmd(getVal('入职日期')) || '',
    address: String(getVal('通讯地址') || ''),
    householdAddress: String(getVal('户籍地址') || ''),
    emergencyContact: String(getVal('紧急联系人') || ''),
    emergencyPhone: String(getVal('紧急联系电话') || ''),
    resignDate: formatDateYmd(getVal('离职日期')) || '',
    resignStatus: String(getVal('离职状态') || '在职') as '在职' | '离职',
    remarks: String(getVal('备注') || ''),
    isHired: isRegular,
    department: String(getVal('部门') || ''),
    position: String(getVal('职位/岗位') || String(getVal('职位') || '')),
    supervisor: String(getVal('直属主管') || ''),
    bankAccount: String(getVal('银行账号') || ''),
    bankName: String(getVal('开户行名称') || String(getVal('开户行') || '')),
    isRegularEmployee: isRegular,
    regularizationDate: formatDateYmd(getVal('转正时间')) || '',
    resignationProcessStatus: String(getVal('办理手续状态') || '未办理') as '未办理' | '已办理' | '办理中',
    employmentRecord: String(getVal('用工备案') || ''),
    attendanceMachineStatus: String(getVal('考勤机录入') || '未录入') as '已录入' | '未录入',
    clockInStart: String(getVal('打卡开始时间') || '08:00'),
    clockInEnd: String(getVal('打卡结束时间') || '16:00'),
  };
}

function parseRowToEmployee(row: Record<string, any>): Omit<IEmployee, 'id'> | null {
  const getVal = createRowGetter(row);

  // 2026-10-18：身份证允许为空或带 * 脱敏内容，改以姓名作为必填锚点
  const nameVal = String(getVal('姓名') || '').trim();
  if (!nameVal) return null;
  const idCard = sanitizeImportedContact(getVal('身份证号码'));

  const gender = String(getVal('性别') || '男');
  const age = Number(getVal('年龄')) || 0;
  const isRegularRaw = String(getVal('是否转正') || '').trim();
  const isRegular = isRegularRaw === '是' || isRegularRaw === 'true' || isRegularRaw === '1';

  return {
    name: nameVal,
    gender: (gender === '女' ? '女' : '男') as '男' | '女',
    // 2026-10-20：表头可能是「联系方式」（用户改过列名），占位星号归空后可正常补录
    phone: sanitizeImportedContact(getVal('联系电话')),
    idCard,
    age,
    department: String(getVal('部门') || ''),
    position: String(getVal('职位/岗位') || ''),
    supervisor: String(getVal('直属主管') || ''),
    hireDate: formatDateYmd(getVal('入职日期')) || '',
    education: '高中',
    address: String(getVal('通讯地址') || ''),
    householdAddress: String(getVal('户籍地址') || ''),
    bankAccount: String(getVal('银行账号') || ''),
    bankName: String(getVal('开户行名称') || ''),
    emergencyContact: String(getVal('紧急联系人') || ''),
    emergencyPhone: String(getVal('紧急联系电话') || ''),
    isRegularEmployee: isRegular,
    regularizationDate: formatDateYmd(getVal('转正时间')) || '',
    resignationProcessStatus: String(getVal('办理手续状态') || '未办理') as '未办理' | '已办理' | '办理中',
    resignationDate: formatDateYmd(getVal('离职日期')) || '',
    remarks: String(getVal('备注') || ''),
  };
}

/**
 * 导出列定义
 *
 * key 与前端表格列配置（ColumnConfig.key）一一对齐，header 为 Excel 表头文字，
 * getValue 负责取值（含脱敏/枚举转「是/否」等展示口径）。
 *
 * 2026-10-17 改为「列定义驱动」：此前是固定顺序数组 + 固定表头数组，
 * 无法按用户设置的表头导出（导出永远是全量列）。
 */
export interface HrmColumnDef {
  key: string;
  header: string;
  getValue: (item: any, index: number, useMasked: boolean) => string | number;
}

/** 意向人才库列定义（顺序 = 全量导出时的列顺序，与 TALENT_HEADERS 对齐） */
const TALENT_COLUMN_DEFS: HrmColumnDef[] = [
  { key: 'index', header: '序号', getValue: (_t, i) => i },
  { key: 'name', header: '姓名', getValue: (t) => t.name ?? '' },
  { key: 'gender', header: '性别', getValue: (t) => t.gender ?? '' },
  { key: 'phone', header: '联系电话', getValue: (t) => t.phone ?? '' },
  {
    key: 'idCard',
    header: '身份证号码',
    getValue: (t, _i, m) => (m ? maskIdCard(t.idCard) : t.idCard ?? ''),
  },
  { key: 'age', header: '年龄', getValue: (t) => t.age ?? '' },
  // P1-9：导出日期列统一 yyyy-mm-dd（唯一出口 formatDateYmd）
  { key: 'registerDate', header: '登记日期', getValue: (t) => formatDateYmd(t.registerDate) },
  { key: 'handler', header: '经办人', getValue: (t) => t.handler ?? '' },
  { key: 'hireDate', header: '入职日期', getValue: (t) => formatDateYmd(t.hireDate) },
  { key: 'address', header: '通讯地址', getValue: (t) => t.address ?? '' },
  { key: 'householdAddress', header: '户籍地址', getValue: (t) => t.householdAddress ?? '' },
  { key: 'emergencyContact', header: '紧急联系人', getValue: (t) => t.emergencyContact ?? '' },
  { key: 'emergencyPhone', header: '紧急联系电话', getValue: (t) => t.emergencyPhone ?? '' },
  { key: 'isRegularEmployee', header: '是否转正', getValue: (t) => (t.isRegularEmployee ? '是' : '否') },
  { key: 'regularizationDate', header: '转正时间', getValue: (t) => formatDateYmd(t.regularizationDate) },
  { key: 'resignDate', header: '离职日期', getValue: (t) => formatDateYmd(t.resignDate) },
  { key: 'resignStatus', header: '离职状态', getValue: (t) => t.resignStatus ?? '' },
  { key: 'remarks', header: '备注', getValue: (t) => t.remarks ?? '' },
  { key: 'isHired', header: '是否已录用', getValue: (t) => (t.isHired ? '是' : '否') },
  { key: 'department', header: '部门', getValue: (t) => t.department ?? '' },
  { key: 'position', header: '职位', getValue: (t) => t.position ?? '' },
  { key: 'supervisor', header: '直属主管', getValue: (t) => t.supervisor ?? '' },
  {
    key: 'bankAccount',
    header: '银行账号',
    getValue: (t, _i, m) => (m ? maskBankAccount(t.bankAccount) : t.bankAccount ?? ''),
  },
  { key: 'bankName', header: '开户行', getValue: (t) => t.bankName ?? '' },
  { key: 'resignationProcessStatus', header: '离职手续办理状态', getValue: (t) => t.resignationProcessStatus ?? '' },
  { key: 'employmentRecord', header: '用工备案', getValue: (t) => t.employmentRecord ?? '' },
  { key: 'attendanceMachineStatus', header: '考勤机录入', getValue: (t) => t.attendanceMachineStatus || '未录入' },
  { key: 'clockInStart', header: '打卡开始时间', getValue: (t) => t.clockInStart || '' },
  { key: 'clockInEnd', header: '打卡结束时间', getValue: (t) => t.clockInEnd || '' },
];

/** 员工管理列定义（顺序 = 全量导出时的列顺序；含前端表格未展示的地址/紧急联系人等列） */
const EMPLOYEE_COLUMN_DEFS: HrmColumnDef[] = [
  { key: 'index', header: '序号', getValue: (_e, i) => i },
  { key: 'name', header: '姓名', getValue: (e) => e.name ?? '' },
  { key: 'gender', header: '性别', getValue: (e) => e.gender ?? '' },
  { key: 'phone', header: '联系电话', getValue: (e) => e.phone ?? '' },
  {
    key: 'idCard',
    header: '身份证号码',
    getValue: (e, _i, m) => (m ? maskIdCard(e.idCard) : e.idCard ?? ''),
  },
  { key: 'age', header: '年龄', getValue: (e) => e.age ?? '' },
  { key: 'hireDate', header: '入职日期', getValue: (e) => formatDateYmd(e.hireDate) },
  { key: 'department', header: '部门', getValue: (e) => e.department ?? '' },
  { key: 'position', header: '职位/岗位', getValue: (e) => e.position ?? '' },
  { key: 'supervisor', header: '直属主管', getValue: (e) => e.supervisor ?? '' },
  {
    key: 'bankAccount',
    header: '银行账号',
    getValue: (e, _i, m) => (m ? maskBankAccount(e.bankAccount) : e.bankAccount ?? ''),
  },
  { key: 'bankName', header: '开户行名称', getValue: (e) => e.bankName ?? '' },
  { key: 'isRegularEmployee', header: '是否转正', getValue: (e) => (e.isRegularEmployee ? '是' : '否') },
  { key: 'regularizationDate', header: '转正时间', getValue: (e) => formatDateYmd(e.regularizationDate) },
  { key: 'resignationDate', header: '离职日期', getValue: (e) => formatDateYmd(e.resignationDate) },
  { key: 'resignationProcessStatus', header: '办理手续状态', getValue: (e) => e.resignationProcessStatus ?? '未办理' },
  { key: 'address', header: '通讯地址', getValue: (e) => e.address ?? '' },
  { key: 'householdAddress', header: '户籍地址', getValue: (e) => e.householdAddress ?? '' },
  { key: 'emergencyContact', header: '紧急联系人', getValue: (e) => e.emergencyContact ?? '' },
  { key: 'emergencyPhone', header: '紧急联系电话', getValue: (e) => e.emergencyPhone ?? '' },
  { key: 'attendanceMachineStatus', header: '考勤机录入', getValue: (e) => e.attendanceMachineStatus || '未录入' },
  { key: 'clockInStart', header: '打卡开始时间', getValue: (e) => e.clockInStart || '' },
  { key: 'clockInEnd', header: '打卡结束时间', getValue: (e) => e.clockInEnd || '' },
  { key: 'remarks', header: '备注', getValue: (e) => e.remarks ?? '' },
];

/** 取某数据类型的全部导出列定义 */
export function getColumnDefs(type: HrmDataType): HrmColumnDef[] {
  return type === 'talent' ? TALENT_COLUMN_DEFS : EMPLOYEE_COLUMN_DEFS;
}

/** 全部表头（导出选项弹窗展示列数用） */
export function getAllColumnHeaders(type: HrmDataType): string[] {
  return getColumnDefs(type).map((d) => d.header);
}

const TALENT_SAMPLE: Record<string, string | number> = {
  序号: 1,
  姓名: '张三',
  性别: '男',
  联系电话: '13800138000',
  身份证号码: '110101199001011234',
  年龄: 35,
  登记日期: '2026-01-01',
  经办人: '王经理',
  入职日期: '2026-01-15',
  通讯地址: '北京市朝阳区',
  户籍地址: '北京市海淀区',
  紧急联系人: '张父',
  紧急联系电话: '13900139000',
  是否转正: '是',
  转正时间: '2026-07-15',
  离职日期: '2026-08-01',
  离职状态: '离职',
  备注: '备注示例',
  是否已录用: '否',
  部门: '生产部',
  职位: '锅炉工',
  直属主管: '王主管',
  银行账号: '6222021234567890123',
  开户行: '中国工商银行',
  离职手续办理状态: '已办理',
  用工备案: '2026-01-15 ~ 2026-08-01 已在生产部任职，已从公司离职。',
  考勤机录入: '未录入',
  打卡开始时间: '08:00',
  打卡结束时间: '16:00',
};

const EMPLOYEE_SAMPLE: Record<string, string | number> = {
  序号: 1,
  姓名: '张三',
  性别: '男',
  联系电话: '13800138000',
  身份证号码: '110101199001011234',
  年龄: 35,
  入职日期: '2026-01-15',
  部门: '生产部',
  '职位/岗位': '锅炉工',
  直属主管: '王主管',
  银行账号: '6222021234567890123',
  开户行名称: '中国工商银行',
  是否转正: '是',
  离职日期: '',
  办理手续状态: '未办理',
  通讯地址: '北京市朝阳区',
  户籍地址: '北京市海淀区',
  紧急联系人: '张父',
  紧急联系电话: '13900139000',
  考勤机录入: '未录入',
  打卡开始时间: '08:00',
  打卡结束时间: '16:00',
  备注: '备注示例',
};

/**
 * 下载导入模板
 *
 * 2026-10-17：
 *   - 示例行改为按表头映射生成（以前是位置数组，员工模板 25 项对 23 个表头，整行错位）；
 *   - 支持追加「表头设置」里的自定义列，导出/导入/模板三者列名一致，闭环成立。
 */
export function downloadExcelTemplate(type: HrmDataType, options?: HrmImportOptions): void {
  const headers = [...getHeaders(type)];
  const sample = type === 'talent' ? TALENT_SAMPLE : EMPLOYEE_SAMPLE;
  const sampleData: (string | number)[] = headers.map((h) => sample[h] ?? '');

  for (const col of options?.customColumns || []) {
    if (!col?.key) continue;
    const label = (col.label || '').trim() || col.key;
    if (headers.includes(label)) continue;
    headers.push(label);
    sampleData.push('');
  }

  const now = new Date();
  const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;

  const worksheetData = [headers, sampleData];
  const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);
  worksheet['!cols'] = headers.map((h) => ({ wch: Math.max(h.length * 2 + 2, 12) }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, worksheet, type === 'talent' ? '意向人才模板' : '员工模板');
  XLSX.writeFile(wb, `${type === 'talent' ? '意向人才' : '员工'}导入模板_${dateStr}.xlsx`);
}

/** 导入选项 */
export interface HrmImportOptions {
  /**
   * 表头设置里的自定义列（key + label）。
   * 传入后，Excel 里与这些列名（或 key）对应的列会被识别并写入 `customValues`，
   * 实现「导出 → 改 → 再导入」的闭环。不传 = 完全保持旧行为（忽略这类列）。
   */
  customColumns?: HrmExportColumn[];
}

export async function importFromExcelFile(
  file: File,
  type: HrmDataType,
  mode: ImportMode,
  options?: HrmImportOptions
): Promise<ImportResult> {
  const errors: string[] = [];
  let added = 0;
  let updated = 0;
  let failed = 0;
  /** 本次识别到的自定义列名（供 UI 提示） */
  let matchedLabels: string[] = [];

  try {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) {
      return { added: 0, updated: 0, failed: 0, errors: ['Excel 文件为空'] };
    }

    const worksheet = workbook.Sheets[sheetName];
    const jsonData = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, { defval: '' });

    if (jsonData.length === 0) {
      return { added: 0, updated: 0, failed: 0, errors: ['Excel 文件无数据行'] };
    }

    // 自定义列：整表按表头判定一次，逐行只取值
    const matchedCustom = matchCustomColumns(
      Object.keys(jsonData[0] || {}),
      options?.customColumns
    );
    matchedLabels = matchedCustom.map((m) => m.label);

    const existingTalents = type === 'talent' ? loadTalents() : [];
    const existingEmployees = type === 'employee' ? loadEmployees() : [];

    if (mode === 'overwrite') {
      if (type === 'talent') {
        saveTalents([]);
      } else {
        saveEmployees([]);
      }
    }

    if (type === 'talent') {
      const talents = mode === 'overwrite' ? [] : [...existingTalents];
      const existingMap = new Map(talents.map((t) => [importKeyOf(t), t]));
      const nameIndex = buildNameIndex(talents);

      for (const row of jsonData) {
        try {
          const parsed = addCustomValues(row, parseRowToTalent(row), matchedCustom);
          if (!parsed) {
            failed++;
            continue;
          }

          const existing = findExisting(existingMap, nameIndex, parsed);
          if (existing) {
            const mergedCustom = parsed.customValues
              ? { ...(existing.customValues || {}), ...parsed.customValues }
              : existing.customValues;
            Object.assign(existing, keepFilledContacts(parsed, existing));
            if (mergedCustom) existing.customValues = mergedCustom;
            updated++;
          } else {
            const newTalent: ITalent = { ...parsed, id: generateId() };
            talents.push(newTalent);
            existingMap.set(importKeyOf(newTalent), newTalent);
            addToNameIndex(nameIndex, newTalent);
            added++;
          }
        } catch (e: any) {
          failed++;
          errors.push(`行数据解析失败: ${e?.message || String(e)}`);
        }
      }

      saveTalents(talents);
    } else {
      const employees = mode === 'overwrite' ? [] : [...existingEmployees];
      const existingMap = new Map(employees.map((e) => [importKeyOf(e), e]));
      const nameIndex = buildNameIndex(employees);

      for (const row of jsonData) {
        try {
          const parsed = addCustomValues(row, parseRowToEmployee(row), matchedCustom);
          if (!parsed) {
            failed++;
            continue;
          }

          const existing = findExisting(existingMap, nameIndex, parsed);
          if (existing) {
            const mergedCustom = parsed.customValues
              ? { ...(existing.customValues || {}), ...parsed.customValues }
              : existing.customValues;
            Object.assign(existing, keepFilledContacts(parsed, existing));
            if (mergedCustom) existing.customValues = mergedCustom;
            updated++;
          } else {
            const newEmployee: IEmployee = { ...parsed, id: generateEmployeeId() };
            employees.push(newEmployee);
            existingMap.set(importKeyOf(newEmployee), newEmployee);
            addToNameIndex(nameIndex, newEmployee);
            added++;
          }
        } catch (e: any) {
          failed++;
          errors.push(`行数据解析失败: ${e?.message || String(e)}`);
        }
      }

      saveEmployees(employees);
    }
  } catch (e: any) {
    errors.push(`文件读取失败: ${e?.message || String(e)}`);
  }

  return {
    added,
    updated,
    failed,
    errors,
    customColumns: matchedLabels.length > 0 ? matchedLabels : undefined,
  };
}

/** 导出列（来自前端表头设置：key 对齐列 key，label 为用户改过的列名） */
export interface HrmExportColumn {
  key: string;
  label?: string;
}

/** 导出选项 */
export interface HrmExportOptions {
  /** 身份证/银行账号是否脱敏，默认 true */
  useMasked?: boolean;
  /**
   * 要导出的列（按传入顺序）。
   * 不传或空数组 = 导出全部表头（原有行为）。
   * 传入 = 只导出这些列，表头文字优先取 label（用户改名后导出也跟着变）。
   * 自定义列（表头设置里「新增表头」的列）也在其中，取值见 customValues。
   */
  columns?: HrmExportColumn[];
  /**
   * 表头设置里「新增表头」的自定义列定义。
   * 仅在未传 columns（= 导出全部表头）时使用：追加在全量列之后。
   * 传了 columns 时不需要 —— columns 里本来就包含自定义列。
   */
  customColumns?: HrmExportColumn[];
}

/** 导出结果概要（供 UI 提示） */
export interface HrmExportResult {
  columnCount: number;
  /**
   * 被跳过的列 key（空 key 等非法值）。
   * 2026-10-17 起自定义列不再跳过，正常按 customValues 导出，故此数组通常为空。
   */
  skippedKeys: string[];
}

export function exportToExcel(
  data: ITalent[] | IEmployee[],
  type: HrmDataType,
  options?: boolean | HrmExportOptions
): HrmExportResult {
  if (!data || data.length === 0) {
    throw new Error('暂无数据可导出');
  }

  const opts: HrmExportOptions =
    typeof options === 'boolean' ? { useMasked: options } : options || {};
  const useMasked = opts.useMasked !== false;

  const defs = getColumnDefs(type);
  const defByKey = new Map(defs.map((d) => [d.key, d]));
  const skippedKeys: string[] = [];

  /**
   * 自定义列取值器（2026-10-17 新增）
   *
   * 「表头设置 → 新增表头」的列没有对应字段，值存在记录的 `customValues[key]` 里
   * （见 EmployeeEditDialog / TalentEditDialog 的「自定义信息」区块）。
   * 以前这类列一律跳过，导致自定义列「能填能看但导不出去」，现在正常导出。
   */
  const customGetter =
    (key: string): HrmColumnDef['getValue'] =>
    (item: any) => {
      const v = item?.customValues?.[key];
      if (v === undefined || v === null) return '';
      return typeof v === 'number' ? v : String(v);
    };

  const customLabel = (col: HrmExportColumn): string =>
    (col.label && col.label.trim()) || col.key;

  let picked: { header: string; getValue: HrmColumnDef['getValue'] }[];
  if (opts.columns && opts.columns.length > 0) {
    picked = [];
    for (const col of opts.columns) {
      if (!col.key) {
        skippedKeys.push(col.key);
        continue;
      }
      const def = defByKey.get(col.key);
      if (!def) {
        // 无内置字段 = 自定义列 → 按 customValues 取值（不再跳过）
        picked.push({ header: customLabel(col), getValue: customGetter(col.key) });
        continue;
      }
      picked.push({
        header: customLabel(col) === col.key ? def.header : customLabel(col),
        getValue: def.getValue,
      });
    }
  } else {
    picked = defs.map((d) => ({ header: d.header, getValue: d.getValue }));
    // 「全部表头」= 内置全量列 + 用户新增的自定义列（追加在末尾）
    for (const col of opts.customColumns || []) {
      if (!col.key || defByKey.has(col.key)) continue;
      picked.push({ header: customLabel(col), getValue: customGetter(col.key) });
    }
  }

  if (picked.length === 0) {
    throw new Error('没有可导出的表头，请先在表头设置中显示至少一列');
  }

  const headers = picked.map((p) => p.header);
  /**
   * 2026-10-20：占位星号不写进导出文件
   *
   * 档案里的 `***********` / `******************` 是「尚未补录」的标记，不是真实数据。
   * 旧行为把它原样导出 → Excel 里出现一串星号 → 再导入回来又被当成真实内容
   * （旧版「非空就不补」还会因此永久挡住真实号码）。导出即写空，闭环才通。
   */
  const sanitizeCell = (v: unknown): unknown =>
    typeof v === 'string' && isPlaceholderValue(v) ? '' : v;

  const rows = data.map((item, idx) =>
    picked.map((p) => sanitizeCell(p.getValue(item, idx + 1, useMasked)))
  );

  const worksheetData = [headers, ...rows];
  const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);
  worksheet['!cols'] = headers.map((h) => ({ wch: Math.max(h.length * 2 + 2, 12) }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, worksheet, type === 'talent' ? '意向人才库' : '员工管理');

  const now = new Date();
  const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  XLSX.writeFile(wb, `${type === 'talent' ? '意向人才库' : '员工管理'}_${dateStr}.xlsx`);

  return { columnCount: picked.length, skippedKeys };
}

export async function writeToLocalFile(
  filePath: string,
  data: ITalent[] | IEmployee[],
  type: HrmDataType
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, updated: 0, failed: 0, errors: [] };

  try {
    const buffer = await fetch(filePath).then((r) => r.arrayBuffer());
    const workbook = XLSX.read(buffer, { type: 'array' });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) {
      result.errors.push('本地文件为空');
      return result;
    }

    const worksheet = workbook.Sheets[sheetName];
    const jsonData = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, { defval: '' });

    if (jsonData.length === 0) {
      result.errors.push('本地文件无数据');
      return result;
    }

    if (type === 'talent') {
      const talents = loadTalents();
      const existingMap = new Map(talents.map((t) => [importKeyOf(t), t]));

      for (const row of jsonData) {
        try {
          const parsed = parseRowToTalent(row);
          if (!parsed) {
            result.failed++;
            continue;
          }
          const existing = existingMap.get(importKeyOf(parsed));
          if (existing) {
            Object.assign(existing, parsed);
            result.updated++;
          } else {
            const newTalent: ITalent = { ...parsed, id: generateId() };
            talents.push(newTalent);
            existingMap.set(importKeyOf(newTalent), newTalent);
            result.added++;
          }
        } catch {
          result.failed++;
        }
      }
      saveTalents(talents);
    } else {
      const employees = loadEmployees();
      const existingMap = new Map(employees.map((e) => [importKeyOf(e), e]));

      for (const row of jsonData) {
        try {
          const parsed = parseRowToEmployee(row);
          if (!parsed) {
            result.failed++;
            continue;
          }
          const existing = existingMap.get(importKeyOf(parsed));
          if (existing) {
            Object.assign(existing, parsed);
            result.updated++;
          } else {
            const newEmployee: IEmployee = { ...parsed, id: generateEmployeeId() };
            employees.push(newEmployee);
            existingMap.set(importKeyOf(newEmployee), newEmployee);
            result.added++;
          }
        } catch {
          result.failed++;
        }
      }
      saveEmployees(employees);
    }
  } catch (e: any) {
    result.errors.push(`本地文件写入失败: ${e?.message || String(e)}`);
  }

  return result;
}