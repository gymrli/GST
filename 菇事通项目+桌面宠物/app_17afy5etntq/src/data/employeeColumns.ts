/**
 * 「鹿茸菇生产部 · 人员信息」表头配置
 *
 * 2026-10-17 新增：该页此前表头/列宽全部硬编码（21 列写死在 render 里），
 * 现改为列定义驱动，用户可通过「表头设置」调整顺序、显隐、改名并持久化。
 *
 * 持久化：localStorage `personnel_employee_columns`（user 作用域，设置项，
 * 随上传/下载同步；已在 userScopedStorage / userDataBackup 登记）。
 */

import { getUserScopedKey } from '@/services/userScopedStorage';
import {
  STANDARD_EMPLOYEE_COLUMNS,
  EXTRA_PERSONNEL_COLUMNS,
} from '@/data/standardEmployeeColumns';

/** 人员信息表格列配置（结构与 hrm/ColumnConfigDialog 的 ColumnConfig 一致，可直接复用弹窗） */
export interface EmployeeColumnConfig {
  /** 列唯一标识，与 IEmployee 字段名对齐（'name' → emp.name） */
  key: string;
  label: string;
  required: boolean;
  visible: boolean;
  /** 列宽（px），用于虚拟列表的 grid 布局 */
  width: number;
  /** 常驻列：不可隐藏、不可拖动 */
  disabled?: boolean;
}

/**
 * localStorage key（user 作用域）
 *
 * 2026-10-18：列口径改为「与 HRM 员工管理一致」，key 升到 v2。
 * 旧 key 的用户自定义顺序不再沿用（旧列项与 HRM 不同，继续沿用会看起来仍不一致）；
 * 旧配置保留在 localStorage 中不删除，便于排查。
 */
export const EMPLOYEE_COLUMN_CONFIG_KEY = 'personnel_employee_columns_v2';

/** 人员信息列宽（px）：标准列 + 页面额外列 */
const PERSONNEL_COLUMN_WIDTHS: Record<string, number> = {
  name: 100,
  gender: 70,
  department: 100,
  position: 100,
  phone: 130,
  idCard: 180,
  age: 50,
  hireDate: 110,
  supervisor: 100,
  bankAccount: 160,
  bankName: 120,
  isRegularEmployee: 90,
  regularizationDate: 110,
  resignationDate: 110,
  resignationProcessStatus: 110,
  attendanceMachineStatus: 100,
  clockInStart: 80,
  clockInEnd: 80,
  education: 70,
  address: 160,
  householdAddress: 160,
  emergencyContact: 100,
  emergencyPhone: 130,
  remarks: 120,
};

/**
 * 全部可用列（顺序 = 默认展示顺序）
 *
 * 2026-10-18：前段与 HRM 员工管理完全一致（去掉序号列），
 * 后段追加人员信息页原有字段（学历/地址/紧急联系人/备注），默认可见。
 */
export const EMPLOYEE_TABLE_COLUMNS: EmployeeColumnConfig[] = [
  ...STANDARD_EMPLOYEE_COLUMNS.filter((c) => c.key !== 'index'),
  ...EXTRA_PERSONNEL_COLUMNS,
]
  .filter((c) => PERSONNEL_COLUMN_WIDTHS[c.key] !== undefined)
  .map((c) => ({
    key: c.key,
    label: c.label,
    required: c.required,
    visible: c.visible !== false,
    width: PERSONNEL_COLUMN_WIDTHS[c.key],
    disabled: c.key === 'name' ? true : c.disabled,
  }));



/** 默认配置副本（每次返回新对象，避免调用方改到常量） */
export function getDefaultEmployeeColumns(): EmployeeColumnConfig[] {
  return EMPLOYEE_TABLE_COLUMNS.map((c) => ({ ...c }));
}

/**
 * 加载列配置
 *
 * 容错口径（升级友好）：
 *   - 存储坏数据/解析失败 → 回退默认
 *   - 未知 key（历史遗留）→ 丢弃
 *   - 新增列（本次迭代后新加的）→ 追加到末尾，用默认值
 *   - 常驻列（姓名）→ 强制可见（它是冻结列，隐藏后表格结构会错）
 */
export function loadEmployeeColumns(): EmployeeColumnConfig[] {
  const defaults = getDefaultEmployeeColumns();
  try {
    const raw = localStorage.getItem(getUserScopedKey(EMPLOYEE_COLUMN_CONFIG_KEY));
    if (!raw) return defaults;

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaults;

    const defaultByKey = new Map(defaults.map((c) => [c.key, c]));
    const result: EmployeeColumnConfig[] = [];
    const usedKeys = new Set<string>();

    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const key = String((item as any).key ?? '');
      const def = defaultByKey.get(key);
      if (!def || usedKeys.has(key)) continue;
      usedKeys.add(key);
      const label = String((item as any).label ?? '').trim();
      result.push({
        ...def,
        label: label || def.label,
        // 常驻列（姓名）强制可见；其余列尊重用户选择（required 只用于表头标红，不锁显隐）
        visible: def.disabled ? true : (item as any).visible !== false,
      });
    }

    // 补全存储中缺失的已知列（新版本新增的列）
    for (const def of defaults) {
      if (!usedKeys.has(def.key)) result.push({ ...def });
    }

    return result.length > 0 ? result : defaults;
  } catch {
    return defaults;
  }
}

/** 保存列配置（只持久化必要字段；常驻列强制可见） */
export function saveEmployeeColumns(columns: EmployeeColumnConfig[]): void {
  try {
    const known = new Set(EMPLOYEE_TABLE_COLUMNS.map((c) => c.key));
    const safe = columns
      .filter((c) => known.has(c.key))
      .map((c) => ({
        key: c.key,
        label: (c.label || '').trim(),
        visible: c.disabled ? true : c.visible !== false,
      }));
    localStorage.setItem(getUserScopedKey(EMPLOYEE_COLUMN_CONFIG_KEY), JSON.stringify(safe));
  } catch {
    /* 存不下不影响本页使用 */
  }
}

/** 可见列 */
export function getVisibleEmployeeColumns(columns: EmployeeColumnConfig[]): EmployeeColumnConfig[] {
  return columns.filter((c) => c.visible);
}

/** 勾选框列宽（px，冻结列） */
export const EMPLOYEE_CHECKBOX_WIDTH = 40;

/**
 * 人员信息表最小列宽（px）
 *
 * 2026-11-06：表格改为「各列等宽（水平平均分布）」后，列宽不再由字段类型决定；
 * 容器不够宽时统一锁到该值并横向滚动，避免列被压到看不见字。
 * 104px ≈ 4 个汉字，姓名/性别/年龄等短值列都有余量。
 */
export const EMPLOYEE_MIN_COLUMN_WIDTH = 104;

/**
 * 等宽列宽计算（2026-11-06「各列水平平均分布」）
 *
 * - 容器够宽：`(容器宽 - 勾选框列) ÷ 可见列数` 均分 → 恰好铺满，右侧不留空白；
 * - 容器不够宽：锁定最小列宽，表格超出容器由外层横向滚动条承担。
 * 取整使用 floor，最多留「列数 - 1」px 的余量，不会因为 0.x px 反复出现滚动条。
 */
export function calcEmployeeColumnWidth(containerWidth: number, visibleCount: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0 || visibleCount <= 0) {
    return EMPLOYEE_MIN_COLUMN_WIDTH;
  }
  const available = containerWidth - EMPLOYEE_CHECKBOX_WIDTH;
  if (available <= 0) return EMPLOYEE_MIN_COLUMN_WIDTH;
  return Math.max(EMPLOYEE_MIN_COLUMN_WIDTH, Math.floor(available / visibleCount));
}

/** 表格总宽（勾选框列 + 各可见列），供虚拟列表 / 冻结表头统一布局 */
export function calcEmployeeTableWidth(visibleCount: number, columnWidth: number): number {
  return EMPLOYEE_CHECKBOX_WIDTH + Math.max(0, visibleCount) * columnWidth;
}

/**
 * 生成虚拟列表用的 grid 模板（首列为勾选框 40px，其余列等宽）
 *
 * @param columnWidth 由 `calcEmployeeColumnWidth` 算出的等宽列宽；缺省用最小列宽
 */
export function buildEmployeeGridTemplate(
  columns: EmployeeColumnConfig[],
  columnWidth: number = EMPLOYEE_MIN_COLUMN_WIDTH
): string {
  const count = getVisibleEmployeeColumns(columns).length;
  const head = `${EMPLOYEE_CHECKBOX_WIDTH}px`;
  if (count <= 0) return head;
  return `${head} repeat(${count}, ${columnWidth}px)`;
}

/**
 * 人员信息导出：列 key 与 EMPLOYEE_EXCEL_HEADERS 的位置对应关系
 * （顺序必须与 src/data/personnel.ts 的 EMPLOYEE_EXCEL_HEADERS 完全一致）
 */
export const EMPLOYEE_EXCEL_COLUMN_KEYS = [
  'index',
  'name',
  'gender',
  'phone',
  'idCard',
  'age',
  'department',
  'position',
  'supervisor',
  'hireDate',
  'education',
  'address',
  'householdAddress',
  'bankAccount',
  'bankName',
  'isRegularEmployee',
  'regularizationDate',
  'resignationDate',
  'resignationProcessStatus',
  'emergencyContact',
  'emergencyPhone',
  'attendanceMachineStatus',
  'clockInStart',
  'clockInEnd',
  'remarks',
] as const;
