/**
 * 人员信息 · 批量功能（批量编辑类目）
 *
 * 2026-11-12 新增。用户口径（鹿茸菇生产部 - 人员信息 - 新增功能）：
 *   【批量功能】按钮 → 批量选择编辑类目内容：
 *   主部门、岗位、主管、入职日期、离职日期、考勤机录入情况、打卡开始时间、打卡结束时间；
 *   其中「主部门」以「部门选择」下拉方式录入（可从现有部门选，也可输入新部门）。
 *
 * 设计要点：
 *   - 纯函数，无 React 依赖，便于 QA 直接断言；
 *   - 类目元数据集中在 `BATCH_EDIT_FIELDS`，UI 与校验共用同一份，避免两处漂移；
 *   - 「离职日期」沿用项目既有口径：清空 = 恢复在职；备注含「脱岗」时脱岗日期同步该日期
 *     （见 `services/absenceRule.hasAbsenceRemark`）。
 */

import type { IEmployee } from '@/data/personnel';
import { hasAbsenceRemark } from '@/services/absenceRule';

/** 批量可编辑的类目（严格对应用户点名的 8 项） */
export type BatchEditableField =
  | 'department'
  | 'position'
  | 'supervisor'
  | 'hireDate'
  | 'resignationDate'
  | 'attendanceMachineStatus'
  | 'clockInStart'
  | 'clockInEnd';

export interface IBatchFieldMeta {
  key: BatchEditableField;
  label: string;
  /** combobox=可搜索下拉（部门选择 / 岗位选择）；select=固定选项；text/date/time=输入 */
  kind: 'combobox' | 'select' | 'text' | 'date' | 'time';
  /** combobox 候选来源 */
  source?: 'departments' | 'positions';
  /** select 固定选项 */
  options?: string[];
  /** 允许清空（写空值）；不写的类目必须有值 */
  clearable?: boolean;
  hint?: string;
}

export const ATTENDANCE_MACHINE_OPTIONS = ['已录入', '未录入'];

export const BATCH_EDIT_FIELDS: IBatchFieldMeta[] = [
  {
    key: 'department',
    label: '主部门',
    kind: 'combobox',
    source: 'departments',
    clearable: true,
    hint: '部门选择：从现有部门中选，或直接输入新部门',
  },
  {
    key: 'position',
    label: '岗位',
    kind: 'combobox',
    source: 'positions',
    clearable: true,
    hint: '可从人员档案已有的职位/岗位中选择，或直接输入',
  },
  { key: 'supervisor', label: '主管', kind: 'text', clearable: true, hint: '支持「姓名」「班长：姓名」「岗位：姓名」' },
  { key: 'hireDate', label: '入职日期', kind: 'date' },
  { key: 'resignationDate', label: '离职日期', kind: 'date', clearable: true, hint: '留空表示在职（清空即恢复在职）' },
  {
    key: 'attendanceMachineStatus',
    label: '考勤机录入情况',
    kind: 'select',
    options: [...ATTENDANCE_MACHINE_OPTIONS],
  },
  { key: 'clockInStart', label: '打卡开始时间', kind: 'time', clearable: true },
  { key: 'clockInEnd', label: '打卡结束时间', kind: 'time', clearable: true },
];

/** 作用范围 */
export type BatchScope = 'selected' | 'filtered' | 'all';

export const BATCH_SCOPE_OPTIONS: { key: BatchScope; label: string; hint: string }[] = [
  { key: 'selected', label: '已勾选人员', hint: '仅对表格中打过勾的人员生效' },
  { key: 'filtered', label: '当前筛选结果', hint: '对当前搜索/排序后的列表生效' },
  { key: 'all', label: '全部人员', hint: '对人员信息中的全部人员生效' },
];

export type BatchEditValues = Partial<Record<BatchEditableField, string>>;

// ==================== 候选值收集 ====================

function uniqSorted(values: string[]): string[] {
  const set = new Set<string>();
  for (const v of values) {
    const s = (v || '').trim();
    if (s) set.add(s);
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 部门候选（来源于现有人员的主部门，去重排序） */
export function collectDepartments(employees: Pick<IEmployee, 'department'>[]): string[] {
  return uniqSorted(employees.map((e) => e.department || ''));
}

/** 岗位候选（来源于现有人员的职位/岗位，去重排序） */
export function collectPositions(employees: Pick<IEmployee, 'position'>[]): string[] {
  return uniqSorted(employees.map((e) => e.position || ''));
}

// ==================== 取值校验 ====================

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTimeValue(v: string): boolean {
  return TIME_RE.test((v || '').trim());
}

export function isValidDateValue(v: string): boolean {
  const s = (v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** 主管文本解析：剥掉「班长/主管/岗位/职位：」前缀，多个姓名取第一个 */
export function parseSupervisorName(text: string): string {
  const trimmed = (text || '').trim();
  if (!trimmed) return '';
  const prefixed = trimmed.match(/^(?:班长|主管|岗位|职位)[：:]\s*(.+)$/);
  if (prefixed) return prefixed[1].trim();
  const parts = trimmed.split(/[、,，\s]+/).map((p) => p.trim()).filter(Boolean);
  return parts.length > 0 ? parts[0] : trimmed;
}

export interface IFieldValidation {
  ok: boolean;
  value: string;
  error?: string;
}

/** 单类目取值校验（空值语义：clearable 允许清空，其余报错） */
export function normalizeBatchValue(meta: IBatchFieldMeta, raw: string): IFieldValidation {
  const v = (raw || '').trim();

  if (!v) {
    if (meta.key === 'hireDate') {
      return { ok: false, value: '', error: '入职日期不能为空（如需清空请从表格逐条修改）' };
    }
    if (meta.key === 'attendanceMachineStatus') {
      return { ok: false, value: '', error: '请选择考勤机录入情况' };
    }
    if (meta.clearable) return { ok: true, value: '' };
    return { ok: false, value: '', error: `${meta.label}不能为空` };
  }

  switch (meta.kind) {
    case 'date':
      return isValidDateValue(v)
        ? { ok: true, value: v }
        : { ok: false, value: v, error: `${meta.label}格式应为 YYYY-MM-DD` };
    case 'time':
      return isValidTimeValue(v)
        ? { ok: true, value: v }
        : { ok: false, value: v, error: `${meta.label}格式应为 HH:mm` };
    case 'select':
      return !meta.options || meta.options.includes(v)
        ? { ok: true, value: v }
        : { ok: false, value: v, error: `${meta.label}取值不合法` };
    case 'combobox':
      // 「部门选择 / 岗位选择」允许新值，仅去空白
      return { ok: true, value: v };
    default:
      return { ok: true, value: v };
  }
}

// ==================== 生成补丁 ====================

export interface IBatchPatchResult {
  ok: boolean;
  patch: Partial<IEmployee>;
  fields: BatchEditableField[];
  error?: string;
}

/** 按「已勾选类目 + 填写的值」生成补丁；任一勾选类目取值非法则整体不生效 */
export function buildBatchPatch(
  values: BatchEditValues,
  enabled: Iterable<BatchEditableField>,
): IBatchPatchResult {
  const set = new Set(enabled);
  const patch: Partial<IEmployee> = {};
  const fields: BatchEditableField[] = [];

  for (const meta of BATCH_EDIT_FIELDS) {
    if (!set.has(meta.key)) continue;
    const r = normalizeBatchValue(meta, values[meta.key] ?? '');
    if (!r.ok) return { ok: false, patch: {}, fields: [], error: r.error };
    fields.push(meta.key);
    if (meta.key === 'supervisor') {
      patch.supervisor = parseSupervisorName(r.value);
    } else if (meta.key === 'attendanceMachineStatus') {
      patch.attendanceMachineStatus = r.value as IEmployee['attendanceMachineStatus'];
    } else {
      (patch as Record<string, unknown>)[meta.key] = r.value;
    }
  }

  if (fields.length === 0) {
    return { ok: false, patch: {}, fields: [], error: '请至少勾选一个要修改的类目' };
  }
  return { ok: true, patch, fields };
}

// ==================== 应用补丁 ====================

export interface IApplyBatchResult {
  employees: IEmployee[];
  /** 实际发生变化的记录数（值未变的记录不计入） */
  changed: number;
}

const sameValue = (a: unknown, b: unknown) => (a ?? '') === (b ?? '');

/**
 * 把补丁应用到目标人员。
 * 离职日期特殊处理：清空 = 恢复在职；备注含「脱岗」时脱岗日期同步。
 */
export function applyBatchPatch(
  employees: IEmployee[],
  targetIds: Iterable<string>,
  patch: Partial<IEmployee>,
  fields: Iterable<BatchEditableField>,
): IApplyBatchResult {
  const ids = new Set(targetIds);
  const fieldSet = new Set(fields);
  let changed = 0;

  const next = employees.map((emp) => {
    if (!ids.has(emp.id)) return emp;

    const add: Partial<IEmployee> = {};

    if (fieldSet.has('resignationDate') && 'resignationDate' in patch) {
      const v = String(patch.resignationDate ?? '').trim();
      add.resignationDate = v || undefined;
      // 与「离职日期」同口径：
      //   · 清空 → 恢复在职，脱岗日期一并清空；
      //   · 填了日期且备注含「脱岗」→ 脱岗日期同步该日期；
      //   · 其余情况不动脱岗日期（避免误清他人已有的脱岗记录）。
      if (!v) add.absenceDate = undefined;
      else if (hasAbsenceRemark(emp.remarks)) add.absenceDate = v;
    }

    for (const f of fieldSet) {
      if (f === 'resignationDate') continue;
      if (!(f in patch)) continue;
      (add as Record<string, unknown>)[f] = (patch as Record<string, unknown>)[f];
    }

    const keys = Object.keys(add) as (keyof IEmployee)[];
    const isChanged = keys.some((k) => !sameValue(emp[k], add[k]));
    if (!isChanged) return emp;

    changed += 1;
    return { ...emp, ...add };
  });

  return { employees: next, changed };
}

/** 解析批量作用对象 id 列表 */
export function resolveBatchTargets(
  employees: Pick<IEmployee, 'id'>[],
  opts: { scope: BatchScope; filteredIds?: ReadonlySet<string>; selectedIds?: ReadonlySet<string> },
): string[] {
  const { scope } = opts;
  if (scope === 'all') return employees.map((e) => e.id);
  const pool = scope === 'filtered' ? opts.filteredIds : opts.selectedIds;
  if (!pool || pool.size === 0) return [];
  return employees.filter((e) => pool.has(e.id)).map((e) => e.id);
}

/** 摘要文案：「主部门、岗位」× 12 人 */
export function summarizeBatchEdit(
  fields: BatchEditableField[],
  count: number,
): string {
  const names = fields
    .map((f) => BATCH_EDIT_FIELDS.find((m) => m.key === f)?.label ?? f)
    .join('、');
  return `「${names}」× ${count} 人`;
}
