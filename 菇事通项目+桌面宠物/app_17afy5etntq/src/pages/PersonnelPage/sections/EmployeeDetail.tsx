import { useState, useEffect, useRef, useMemo, useCallback, memo } from 'react';
import * as XLSX from 'xlsx';
import { formatDateYmd } from '@/lib/dateFormat';
import {
  Plus,
  Download,
  Upload,
  FileSpreadsheet,
  Trash2,
  Search,
  Users,
  UserCog,
  TriangleAlert,
  ArrowUpDown,
  GripVertical,
  Settings2,
  SlidersHorizontal,
  Copy,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import DepartmentFilterButton from './DepartmentFilterButton';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import { usePersonnelData } from '@/context/AppDataContext';
import {
  type IEmployee,
  EMPLOYEE_EXCEL_HEADERS,
  EMPLOYEE_TEMPLATE_ROW,
  employeeToExcelRow,
  createEmployeeId,
  findDuplicateEmployeeGroups,
} from '@/data/personnel';
import { calculateGenderFromIdCard, calculateAgeFromIdCard } from '@/data/hrmService';
import { hasAbsenceRemark, resolveResignDates } from '@/services/absenceRule';
import { toast } from 'sonner';
import { useDebounce } from '@/hooks/useDebounce';
import { VirtualList } from '@/components/VirtualList';
import {
  type EmployeeSortConfig,
  type SortMode,
  loadSortConfig,
  saveSortConfig,
  sortEmployees,
  parseNamesInput,
} from '@/data/employeeSort';
import ColumnConfigDialog, {
  type ColumnConfig,
} from '@/components/hrm/ColumnConfigDialog';
import ExportColumnsDialog, {
  type ExportColumnMode,
} from '@/components/ExportColumnsDialog';
import BatchEditEmployeeDialog from '@/components/BatchEditEmployeeDialog';
import {
  applyBatchPatch,
  parseSupervisorName,
  type BatchEditableField,
} from '@/services/batchEmployeeEdit';
import {
  type EmployeeColumnConfig,
  EMPLOYEE_EXCEL_COLUMN_KEYS,
  getDefaultEmployeeColumns,
  getVisibleEmployeeColumns,
  buildEmployeeGridTemplate,
  calcEmployeeColumnWidth,
  calcEmployeeTableWidth,
  EMPLOYEE_CHECKBOX_WIDTH,
  loadEmployeeColumns,
  saveEmployeeColumns,
} from '@/data/employeeColumns';

const EDUCATION_OPTIONS = ['初中', '高中', '中专', '大专', '本科', '硕士', '博士'];
const GENDER_OPTIONS = ['男', '女'];

/** 身份证号码脱敏：显示前2位+*+后1位 */
function maskIdCard(idCard: string | undefined): string {
  if (!idCard) return '';
  const str = String(idCard).trim();
  if (!str) return '';
  if (str.length <= 3) return str;
  const prefix = str.slice(0, 2);
  const suffix = str.slice(-1);
  const maskLen = str.length - 3;
  return `${prefix}${'*'.repeat(maskLen)}${suffix}`;
}

/** 日期显示统一 yyyy-mm-dd（兼容 Excel 序列号 / 斜杠 / 中文日期） */
function formatDateDisplay(value: string | number | undefined): string {
  if (!value || value === '' || value === '-') return '-';
  return formatDateYmd(value) || '-';
}

/** 解析 Excel 日期值 → yyyy-MM-DD 字符串（仅接受有效日期格式，过滤电话号码等无效值） */
function parseExcelDate(value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'number') {
    // Excel 日期序列号（1900 日期系统）
    if (value > 10000 && value < 60000) {
      const date = new Date(1900, 0, value - 1);
      const y = date.getFullYear();
      const m = String(date.getMonth() + 1).padStart(2, '0');
      const d = String(date.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    return '';
  }
  const str = String(value).trim();
  // 严格日期格式校验：YYYY-MM-DD 或 YYYY/MM/DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(str)) return str.replace(/\//g, '-');
  // 非标准日期格式（如电话号码、身份证号等），返回空防止误填
  return '';
}

// ==================== 智能批量解析辅助函数 ====================

/** 解析主管文本，提取主管姓名（单一真源在 services/batchEmployeeEdit） */
function parseSupervisorText(text: string): string {
  return parseSupervisorName(text);
}

// ==================== 智能导入辅助函数 ====================

/** 人员字段列映射 */
interface EmployeeColumnMapping {
  sequenceIndex: number | null;
  nameIndex: number | null;
  genderIndex: number | null;
  phoneIndex: number | null;
  idCardIndex: number | null;
  ageIndex: number | null;
  departmentIndex: number | null;
  positionIndex: number | null;
  supervisorIndex: number | null;
  hireDateIndex: number | null;
  educationIndex: number | null;
  addressIndex: number | null;
  householdAddressIndex: number | null;
  bankAccountIndex: number | null;
  bankNameIndex: number | null;
  resignationDateIndex: number | null;
  emergencyContactIndex: number | null;
  emergencyPhoneIndex: number | null;
  attendanceMachineStatusIndex: number | null;
  clockInStartIndex: number | null;
  clockInEndIndex: number | null;
  remarksIndex: number | null;
}

/** 字段匹配规则 */
const EMPLOYEE_FIELD_PATTERNS: Record<keyof Omit<EmployeeColumnMapping, ''>, RegExp[]> = {
  sequenceIndex: [/^序号$/, /^编号$/, /^员工编号$/, /^工号$/],
  nameIndex: [/姓名/, /名字/, /人员姓名/, /员工姓名/],
  genderIndex: [/性别/, /男女/],
  phoneIndex: [/电话/, /手机/, /联系方式/, /联系电话/, /手机号/, /电话号码/],
  idCardIndex: [/身份证/, /身份证号/, /证件号码/, /身份号码/],
  ageIndex: [/年龄/, /岁数/],
  departmentIndex: [/主部门/, /部门/, /所属部门/, /科室/, /车间/, /单位/],
  positionIndex: [/职位.*岗位/, /职位/, /岗位/, /职务/, /工种/, /工作/],
  supervisorIndex: [/直属主管/, /主管/, /上级/, /领导/, /负责人/, /经理/],
  hireDateIndex: [/入职日期/, /入职时间/, /到职日期/, /参加工作日期/, /入职/],
  educationIndex: [/学历/, /文化程度/, /学位/, /毕业/],
  addressIndex: [/通讯地址/, /现住址/, /居住地址/, /联系地址/, /地址/],
  householdAddressIndex: [/户籍地址/, /户籍/, /户口/, /籍贯/, /出生地/],
  bankAccountIndex: [/银行账号/, /银行卡号/, /银行卡/, /卡号/, /工资卡/, /账号/],
  bankNameIndex: [/开户行名称/, /开户行/, /银行名称/, /开户银行/, /银行/],
  resignationDateIndex: [/离职日期/, /离职时间/, /辞职日期/, /离开日期/, /离职/],
  emergencyContactIndex: [/紧急联系人/, /紧急联系人姓名/, /联系人/, /家属联系人/],
  emergencyPhoneIndex: [/紧急联系电话/, /紧急联系人电话/, /联系人电话/, /家属电话/, /紧急电话/],
  attendanceMachineStatusIndex: [/考勤机录入/, /考勤机/, /录入情况/],
  clockInStartIndex: [/打卡开始/, /上班时间/, /打卡起始/],
  clockInEndIndex: [/打卡结束/, /下班时间/, /打卡截止/],
  remarksIndex: [/备注/, /注/, /说明/, /备注信息/],
};

/** 检测表头行 */
function detectEmployeeHeaderRow(rows: unknown[][]): { index: number; row: unknown[] } | null {
  if (rows.length < 2) return null;

  const allPatterns = Object.values(EMPLOYEE_FIELD_PATTERNS).flat();

  let bestIndex = -1;
  let bestScore = -Infinity;

  for (let i = 0; i < Math.min(15, rows.length); i++) {
    const row = rows[i];
    if (!row || row.length < 3) continue;

    const cells = row.map(c => String(c || '').trim()).filter(Boolean);
    if (cells.length < 3) continue;

    const fullText = cells.join(' ');
    let score = 0;

    // 匹配字段关键词
    allPatterns.forEach(p => {
      if (p.test(fullText)) score += 2;
    });

    // 必须包含"姓名"才更可能是表头
    if (/姓名|名字/.test(fullText)) score += 5;

    // 数字比例高的行扣分（数据行）
    let numericCount = 0;
    let nonEmptyCount = 0;
    row.forEach(cell => {
      const s = String(cell || '').trim();
      if (!s) return;
      nonEmptyCount++;
      const num = Number(s);
      if (!isNaN(num) && String(num) === s) numericCount++;
    });
    if (nonEmptyCount > 0 && numericCount / nonEmptyCount > 0.4) {
      score -= 5;
    }

    // 靠前优先
    score -= i * 0.1;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  if (bestIndex < 0) return null;
  return { index: bestIndex, row: rows[bestIndex] };
}

/** 构建人员列映射 */
function buildEmployeeColumnMapping(headerRow: unknown[]): EmployeeColumnMapping {
  const mapping: EmployeeColumnMapping = {
    sequenceIndex: null,
    nameIndex: null,
    genderIndex: null,
    phoneIndex: null,
    idCardIndex: null,
    ageIndex: null,
    departmentIndex: null,
    positionIndex: null,
    supervisorIndex: null,
    hireDateIndex: null,
    educationIndex: null,
    addressIndex: null,
    householdAddressIndex: null,
    bankAccountIndex: null,
    bankNameIndex: null,
    resignationDateIndex: null,
    emergencyContactIndex: null,
    emergencyPhoneIndex: null,
    attendanceMachineStatusIndex: null,
    clockInStartIndex: null,
    clockInEndIndex: null,
    remarksIndex: null,
  };

  const usedIndices = new Set<number>();

  // 按优先级顺序匹配，避免"地址"误匹配"通讯地址"之前被"户籍地址"占用
  const priorityOrder: (keyof EmployeeColumnMapping)[] = [
    'nameIndex', 'sequenceIndex', 'idCardIndex', 'phoneIndex', 'hireDateIndex', 'resignationDateIndex',
    'departmentIndex', 'positionIndex', 'supervisorIndex', 'genderIndex', 'ageIndex',
    'educationIndex', 'householdAddressIndex', 'addressIndex', 'bankAccountIndex',
    'bankNameIndex', 'emergencyContactIndex', 'emergencyPhoneIndex',
    'attendanceMachineStatusIndex', 'clockInStartIndex', 'clockInEndIndex', 'remarksIndex',
  ];

  for (const field of priorityOrder) {
    for (let i = 0; i < headerRow.length; i++) {
      if (usedIndices.has(i)) continue;
      const cellText = String(headerRow[i] || '').trim();
      if (!cellText) continue;

      const patterns = EMPLOYEE_FIELD_PATTERNS[field];
      if (patterns.some(p => p.test(cellText))) {
        (mapping as any)[field] = i;
        usedIndices.add(i);
        break;
      }
    }
  }

  return mapping;
}

/** 姓名唯一值标准化：去除首尾空格和内部多余空白 */
function normalizeEmployeeName(name: unknown): string {
  return String(name ?? '').replace(/\s+/g, '').trim();
}

/** 需要「本地为空才补充」的文本字段（导入合并不覆盖已有内容） */
const IMPORT_FILL_IF_EMPTY_FIELDS: (keyof IEmployee)[] = [
  'phone', 'idCard', 'department', 'position', 'supervisor', 'hireDate', 'education',
  'address', 'householdAddress', 'bankAccount', 'bankName', 'resignationDate',
  'emergencyContact', 'emergencyPhone', 'remarks',
];

/** 值是否为空（undefined / null / 空白字符串） */
function isEmptyFieldValue(v: unknown): boolean {
  return v === undefined || v === null || String(v).trim() === '';
}

/**
 * 人员导入合并（2026-10-07 需求 1，纯函数）：
 *   1. 本地无人员 → 导入内容全部批量新增；
 *   2. 本地有人员 → 按姓名（规范化去空白）识别：
 *      - 命中已有人员：仅补充本地为空的字段，绝不覆盖本地已有内容；
 *        身份证号补齐时按身份证重算年龄/性别（身份证为唯一真值）；
 *      - 未命中：作为新人员追加（保留其原 id，新增记录由导入侧生成）。
 *
 * @returns next 合并后的完整人员列表；added 新增人数；filled 被补充信息的已有人员数
 */
export function mergeImportedEmployees(
  existing: IEmployee[],
  imported: IEmployee[],
): { next: IEmployee[]; added: number; filled: number } {
  if (existing.length === 0) {
    return { next: imported.map((e) => ({ ...e })), added: imported.length, filled: 0 };
  }

  const next: IEmployee[] = existing.map((e) => ({ ...e }));
  const indexByName = new Map<string, number>();
  next.forEach((e, i) => {
    const k = normalizeEmployeeName(e.name);
    if (k && !indexByName.has(k)) indexByName.set(k, i);
  });

  let added = 0;
  let filled = 0;

  for (const imp of imported) {
    const k = normalizeEmployeeName(imp.name);
    if (!k) continue;

    const idx = indexByName.get(k);
    if (idx === undefined) {
      next.push({ ...imp });
      indexByName.set(k, next.length - 1);
      added++;
      continue;
    }

    const cur = next[idx];
    const merged: IEmployee = { ...cur };
    let changed = false;

    for (const field of IMPORT_FILL_IF_EMPTY_FIELDS) {
      if (isEmptyFieldValue(cur[field]) && !isEmptyFieldValue(imp[field])) {
        (merged as unknown as Record<string, unknown>)[field as string] = imp[field];
        changed = true;
      }
    }

    // 身份证号由空补齐 → 以身份证重算年龄/性别
    if (isEmptyFieldValue(cur.idCard) && !isEmptyFieldValue(imp.idCard)) {
      const gender = calculateGenderFromIdCard(imp.idCard);
      const age = calculateAgeFromIdCard(imp.idCard);
      if (gender) merged.gender = gender;
      if (age !== null) merged.age = age;
      changed = true;
    }

    // 年龄缺失（0/空）→ 用导入值补充
    if (!cur.age && imp.age) {
      merged.age = imp.age;
      changed = true;
    }

    // 考勤机录入状态：本地未录入、导入已录入 → 补充
    if (cur.attendanceMachineStatus !== '已录入' && imp.attendanceMachineStatus === '已录入') {
      merged.attendanceMachineStatus = '已录入';
      changed = true;
    }

    // 正式员工标记：本地非正式、导入为正式 → 补充
    if (!cur.isRegularEmployee && imp.isRegularEmployee) {
      merged.isRegularEmployee = true;
      changed = true;
    }

    // 2026-10-23：合并后统一脱岗口径（备注含「脱岗」→ 脱岗日期 = 离职日期；否则清空）
    const mergedDates = resolveResignDates({
      remarks: merged.remarks,
      resignationDate: merged.resignationDate,
      absenceDate: merged.absenceDate,
    });
    if (mergedDates.absenceDate !== (merged.absenceDate || '').trim()) {
      merged.absenceDate = mergedDates.absenceDate || undefined;
      changed = true;
    }
    merged.resignationDate = mergedDates.resignationDate || undefined;

    if (changed) filled++;
    next[idx] = merged;
  }

  return { next, added, filled };
}

/** 解析数字 */
function parseNumberValue(value: unknown): number {
  if (value === undefined || value === null || value === '') return 0;
  const num = Number(String(value).trim());
  return isNaN(num) ? 0 : num;
}

/** 执行人员智能导入（usedIds：现有员工 id，用于生成不冲突的新主键） */
function executeEmployeeSmartImport(
  rows: unknown[][],
  usedIds?: Iterable<string>,
): { employees: IEmployee[]; unmatchedRows: number; detectedHeaders: string[] } {
  const headerInfo = detectEmployeeHeaderRow(rows);
  if (!headerInfo) {
    throw new Error('无法识别表头，请检查文件格式是否包含人员信息表头');
  }

  const mapping = buildEmployeeColumnMapping(headerInfo.row);
  if (mapping.nameIndex === null) {
    throw new Error('未找到"姓名"列，请检查表头');
  }

  const detectedHeaders: string[] = [];
  const headerRow = headerInfo.row as string[];
  if (mapping.nameIndex !== null) detectedHeaders.push(`姓名→${headerRow[mapping.nameIndex]}`);
  if (mapping.phoneIndex !== null) detectedHeaders.push(`电话→${headerRow[mapping.phoneIndex]}`);
  if (mapping.departmentIndex !== null) detectedHeaders.push(`部门→${headerRow[mapping.departmentIndex]}`);

  const employees: IEmployee[] = [];
  let unmatchedRows = 0;
  const usedIdSet = new Set(usedIds ?? []);

  for (let i = headerInfo.index + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;

    const name = mapping.nameIndex !== null ? String(row[mapping.nameIndex] || '').trim() : '';
    if (!name) {
      unmatchedRows++;
      continue;
    }

    const getValue = (idx: number | null): string => {
      if (idx === null || idx >= row.length) return '';
      const val = row[idx];
      if (val === undefined || val === null) return '';
      return String(val).trim();
    };

    const getDate = (idx: number | null): string => {
      if (idx === null || idx >= row.length) return '';
      return parseExcelDate(row[idx]);
    };

    const rawIdCard = getValue(mapping.idCardIndex);
    const calculatedAge = calculateAgeFromIdCard(rawIdCard);
    const excelAge = parseNumberValue(row[mapping.ageIndex ?? -1]);
    const newId = createEmployeeId(usedIdSet);
    usedIdSet.add(newId);
    const emp: IEmployee = {
      id: newId,
      name,
      gender: (getValue(mapping.genderIndex) === '女' ? '女' : '男') as '男' | '女',
      phone: getValue(mapping.phoneIndex),
      idCard: rawIdCard,
      // 存在有效18位身份证号 → 以身份证计算年龄为准，Excel 中的年龄列忽略（避免错误历史数据）
      age: calculatedAge !== null ? calculatedAge : excelAge,
      department: getValue(mapping.departmentIndex),
      position: getValue(mapping.positionIndex),
      supervisor: getValue(mapping.supervisorIndex),
      hireDate: getDate(mapping.hireDateIndex),
      education: getValue(mapping.educationIndex),
      address: getValue(mapping.addressIndex),
      householdAddress: getValue(mapping.householdAddressIndex),
      bankAccount: getValue(mapping.bankAccountIndex),
      bankName: getValue(mapping.bankNameIndex),
      resignationDate: getDate(mapping.resignationDateIndex) || undefined,
      emergencyContact: getValue(mapping.emergencyContactIndex),
      emergencyPhone: getValue(mapping.emergencyPhoneIndex),
      isRegularEmployee: false,
      resignationProcessStatus: '未办理',
      attendanceMachineStatus: (getValue(mapping.attendanceMachineStatusIndex) as '已录入' | '未录入') || '未录入',
      clockInStart: getValue(mapping.clockInStartIndex) || '08:00',
      clockInEnd: getValue(mapping.clockInEndIndex) || '16:00',
      remarks: getValue(mapping.remarksIndex) || undefined,
    };

    // 2026-10-23：备注含「脱岗」→ 脱岗日期 = 离职日期（导入即识别）
    const importedResign = resolveResignDates({
      remarks: emp.remarks,
      resignationDate: emp.resignationDate,
    });
    emp.resignationDate = importedResign.resignationDate || undefined;
    emp.absenceDate = importedResign.absenceDate || undefined;

    employees.push(emp);
  }

  return { employees, unmatchedRows, detectedHeaders };
}

const EMPTY_FORM: Omit<IEmployee, 'id'> = {
  name: '',
  gender: '男',
  phone: '',
  idCard: '',
  age: 18,
  department: '',
  position: '',
  supervisor: '',
  hireDate: '',
  education: '高中',
  address: '',
  householdAddress: '',
  bankAccount: '',
  bankName: '',
  resignationDate: '',
  absenceDate: '',
  emergencyContact: '',
  emergencyPhone: '',
  isRegularEmployee: false,
  resignationProcessStatus: '未办理',
  attendanceMachineStatus: '未录入',
  clockInStart: '08:00',
  clockInEnd: '16:00',
  remarks: '',
};

/**
 * 复制文本到剪贴板：优先 Async Clipboard API，失败回退 textarea + execCommand
 *
 * 与「鹿茸菇人员日报」复制同一套降级策略（Electron 渲染进程 / http 环境下
 * Async Clipboard 可能不可用，不能只依赖它）。
 */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 回退到 execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

interface EmployeeRowProps {
  emp: IEmployee;
  /** 当前可见列（由表头设置决定，数组引用变化即需重渲染） */
  columns: EmployeeColumnConfig[];
  isSelected: boolean;
  /** 该行的唯一选中键（同一 id 被多条历史记录共用时，键会带序号后缀） */
  selectKey: string;
  onToggleSelect: (selectKey: string) => void;
  onEdit: (emp: IEmployee) => void;
}

/**
 * 单元格内容渲染（表格模式与虚拟列表模式共用，保证两种视图展示一致）
 * 2026-10-17：改为按列 key 分发，支持表头设置后的任意列组合。
 */
function renderEmployeeCell(
  emp: IEmployee,
  key: string,
  onEdit: (emp: IEmployee) => void
): React.ReactNode {
  switch (key) {
    case 'name':
      return (
        <button
          className={`${emp.resignationDate ? 'text-destructive' : 'text-primary'} hover:underline cursor-pointer`}
          onClick={() => onEdit(emp)}
          title="点击编辑人员信息"
        >
          {emp.name}
        </button>
      );
    case 'gender':
      return emp.gender;
    case 'phone':
      return emp.phone;
    case 'idCard':
      return maskIdCard(emp.idCard);
    case 'age':
      return emp.age;
    case 'department':
      return emp.department;
    case 'position':
      return emp.position;
    case 'supervisor':
      return emp.supervisor;
    case 'hireDate':
      return formatDateDisplay(emp.hireDate);
    case 'education':
      return emp.education;
    case 'isRegularEmployee':
      return emp.isRegularEmployee ? '是' : '否';
    case 'regularizationDate':
      return emp.regularizationDate ? formatDateDisplay(emp.regularizationDate) : '-';
    case 'address':
      return emp.address;
    case 'householdAddress':
      return emp.householdAddress;
    case 'bankAccount':
      return emp.bankAccount;
    case 'bankName':
      return emp.bankName;
    case 'resignationDate':
      return formatDateDisplay(emp.resignationDate);
    case 'resignationProcessStatus':
      return emp.resignationProcessStatus || '-';
    case 'emergencyContact':
      return emp.emergencyContact;
    case 'emergencyPhone':
      return emp.emergencyPhone;
    case 'attendanceMachineStatus':
      return (
        <span className={`inline-flex items-center px-2 py-0.5 rounded text-2xs font-medium ${
          emp.attendanceMachineStatus === '已录入'
            ? 'bg-success/10 text-success border border-success/25'
            : 'bg-warning/10 text-warning border border-warning/25'
        }`}>
          {emp.attendanceMachineStatus || '未录入'}
        </span>
      );
    case 'clockInStart':
      return emp.clockInStart || '-';
    case 'clockInEnd':
      return emp.clockInEnd || '-';
    case 'remarks':
      return emp.remarks || '-';
    default:
      return '-';
  }
}

const EmployeeRow = memo(function EmployeeRow({
  emp,
  columns,
  isSelected,
  selectKey,
  onToggleSelect,
  onEdit,
}: EmployeeRowProps) {
  return (
    <TableRow data-state={isSelected ? 'selected' : undefined}>
      <TableCell className="sticky left-0 z-10 bg-card text-center">
        <Checkbox
          checked={isSelected}
          onCheckedChange={() => onToggleSelect(selectKey)}
          aria-label={`选择 ${emp.name}`}
        />
      </TableCell>
      {columns.map((col, index) => {
        const content = renderEmployeeCell(emp, col.key, onEdit);
        // 姓名列是冻结列（left-40px 紧贴勾选框）：只有它真的排在第一列时才冻结，
        // 否则若被拖到后面，sticky 会压住前面的列
        if (col.key === 'name' && index === 0) {
          return (
            <TableCell key={col.key} className="sticky left-[40px] z-10 bg-card font-medium text-center">
              {content}
            </TableCell>
          );
        }
        if (col.key === 'remarks') {
          return (
            <TableCell key={col.key} className="text-muted-foreground text-center">
              {content}
            </TableCell>
          );
        }
        return <TableCell key={col.key} className="text-center">{content}</TableCell>;
      })}
    </TableRow>
  );
}, (prevProps, nextProps) => {
  const p = prevProps.emp;
  const n = nextProps.emp;
  return (
    prevProps.isSelected === nextProps.isSelected &&
    prevProps.selectKey === nextProps.selectKey &&
    prevProps.columns === nextProps.columns &&
    prevProps.onToggleSelect === nextProps.onToggleSelect &&
    prevProps.onEdit === nextProps.onEdit &&
    p.id === n.id &&
    p.name === n.name &&
    p.gender === n.gender &&
    p.phone === n.phone &&
    p.idCard === n.idCard &&
    p.age === n.age &&
    p.department === n.department &&
    p.position === n.position &&
    p.supervisor === n.supervisor &&
    p.hireDate === n.hireDate &&
    p.education === n.education &&
    p.isRegularEmployee === n.isRegularEmployee &&
    p.regularizationDate === n.regularizationDate &&
    p.address === n.address &&
    p.householdAddress === n.householdAddress &&
    p.bankAccount === n.bankAccount &&
    p.bankName === n.bankName &&
    p.resignationDate === n.resignationDate &&
    p.resignationProcessStatus === n.resignationProcessStatus &&
    p.emergencyContact === n.emergencyContact &&
    p.emergencyPhone === n.emergencyPhone &&
    p.attendanceMachineStatus === n.attendanceMachineStatus &&
    p.clockInStart === n.clockInStart &&
    p.clockInEnd === n.clockInEnd &&
    p.remarks === n.remarks
  );
});

export default function EmployeeDetail() {
  const { employees, setEmployees } = usePersonnelData();
  const [searchKeyword, setSearchKeyword] = useState('');
  // 部门筛选（2026-11-29）：位于底部统计栏右侧；三个页卡各自独立，不联动
  const [deptFilter, setDeptFilter] = useState('');
  const debouncedSearchKeyword = useDebounce(searchKeyword, 300);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  /**
   * 行选中键（2026-12-17）
   *
   * 历史数据里同一个 id 可能被两条不同人员共用（旧版 id 生成规则只取
   * Date.now() 后 6 位，约 16.7 分钟就重复一次）。选中态若只以 id 为键：
   *   - 勾选两个人只算 1 个（两条勾选框被同一个 id 联动）；
   *   - 批量删除按 id 过滤，会把另一条同 id 的人一并删掉。
   * 这里给每条记录派生唯一键：id 不重复时就是 id，重复时追加 #序号，
   * 保证「一行一个键」。
   */
  const rowKeyOf = useMemo(() => {
    const usedCount = new Map<string, number>();
    const keys = new Map<IEmployee, string>();
    for (const emp of employees) {
      const n = (usedCount.get(emp.id) ?? 0) + 1;
      usedCount.set(emp.id, n);
      keys.set(emp, n === 1 ? emp.id : `${emp.id}#${n}`);
    }
    return (emp: IEmployee): string => keys.get(emp) ?? emp.id;
  }, [employees]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Omit<IEmployee, 'id'>>({ ...EMPTY_FORM });
  const [formDirty, setFormDirty] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [autoSaving, setAutoSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /**
   * 表格滚动容器 ref + 虚拟列表可视高度（2026-10-22 修复「全屏后底部空白」）
   *
   * 旧实现把虚拟列表高度写死为 Math.min(行数×52, 600)：
   * 窗口/全屏变高后列表仍只有 600px，下方留下一大片空白。
   * 改为跟随容器实际高度。
   */
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [listViewportHeight, setListViewportHeight] = useState(600);
  /** 表格滚动容器可视宽（px）：用于「各列等宽」的平均分布计算 */
  const [listViewportWidth, setListViewportWidth] = useState(0);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id?: string; name?: string; isBatch: boolean } | null>(null);
  /**
   * 重复人员处理视图（2026-12-17）
   *
   * null = 正常列表；非 null = 只显示按「身份证重复 / 电话重复」识别出的重复人员，
   * 且这些行会被自动勾选，由人工决定「批量删除」还是直接退出保留（不会自动删除）。
   */
  const [dupView, setDupView] = useState<{
    keys: Set<string>;
    idCardGroups: number;
    phoneGroups: number;
    people: number;
  } | null>(null);
  const [batchSupervisorOpen, setBatchSupervisorOpen] = useState(false);
  const [batchSupervisorValue, setBatchSupervisorValue] = useState('');
  /** 批量功能（批量选择编辑类目内容），2026-11-12 新增 */
  const [batchEditOpen, setBatchEditOpen] = useState(false);

  // ========== 排序相关状态 ==========
  const [sortConfig, setSortConfig] = useState<EmployeeSortConfig>(() => loadSortConfig());
  const [manualSortDialogOpen, setManualSortDialogOpen] = useState(false);
  const [manualSortText, setManualSortText] = useState('');

  // ========== 表头设置（2026-10-17 新增） ==========
  const [columnConfigs, setColumnConfigs] = useState<EmployeeColumnConfig[]>(() =>
    loadEmployeeColumns()
  );
  const [colConfigOpen, setColConfigOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const measure = () => {
      // 表头现在渲染在虚拟列表内部（吸顶），所以可视高度就是容器高度
      const h = Math.max(200, el.clientHeight);
      setListViewportHeight(h);
      // 2026-11-06：横向等宽列需要容器可视宽（clientWidth 不含滚动条，横向出现滚动条时不会反复抖动）
      setListViewportWidth(el.clientWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  /** 当前可见列（表头设置的顺序 + 显隐结果） */
  const visibleColumns = useMemo(
    () => getVisibleEmployeeColumns(columnConfigs),
    [columnConfigs]
  );

  /**
   * 等宽列宽（2026-11-06 用户口径：「各列之间水平平均分布」）
   *
   * 容器够宽 → (容器宽 - 勾选框列) ÷ 可见列数，均分并铺满；不够宽 → 锁定最小列宽，
   * 超出部分由外层唯一的横向滚动条承担（不再按字段类型给不同列宽）。
   */
  const columnWidth = useMemo(
    () => calcEmployeeColumnWidth(listViewportWidth, visibleColumns.length),
    [listViewportWidth, visibleColumns.length]
  );

  /** 虚拟列表 grid 模板（勾选框 40px + 各可见列等宽） */
  const gridTemplate = useMemo(
    () => buildEmployeeGridTemplate(columnConfigs, columnWidth),
    [columnConfigs, columnWidth]
  );

  /**
   * 表格总宽（勾选框 40px + 各可见列等宽）
   *
   * 2026-11-06：虚拟行原来是「绝对定位 + left/right:0」撑满容器宽，
   * 列总宽超出容器时子元素会溢出到容器外（右侧出现内容越界与空白，且内层
   * 又生成第二根横向滚动条）。改为显式给定总宽，横向滚动交给外层容器统一处理。
   */
  const gridTotalWidth = useMemo(
    () => calcEmployeeTableWidth(visibleColumns.length, columnWidth),
    [visibleColumns.length, columnWidth]
  );

  /**
   * 保存表头设置
   * 弹窗只编辑 label/visible/顺序，width 等字段按 key 从默认定义回填，
   * 同时剔除弹窗可能带出的未知列，保证落盘结构干净。
   */
  const handleSaveColumns = useCallback((cols: ColumnConfig[]) => {
    const defaults = getDefaultEmployeeColumns();
    const widthByKey = new Map(defaults.map((c) => [c.key, c.width]));
    const merged: EmployeeColumnConfig[] = cols
      .filter((c) => widthByKey.has(c.key))
      .map((c) => ({
        key: c.key,
        label: c.label,
        required: c.required,
        visible: c.visible,
        disabled: c.disabled,
        width: widthByKey.get(c.key) as number,
      }));
    setColumnConfigs(merged);
    saveEmployeeColumns(merged);
  }, []);

  /** 切换排序模式 */
  const handleSortModeChange = useCallback((mode: SortMode) => {
    const newConfig: EmployeeSortConfig = { ...sortConfig, mode };
    setSortConfig(newConfig);
    saveSortConfig(newConfig);
  }, [sortConfig]);

  /** 应用手动排序 */
  const handleApplyManualSort = useCallback(() => {
    const names = parseNamesInput(manualSortText);
    if (names.length === 0) {
      toast.warning('请输入至少一个姓名');
      return;
    }
    const matchedCount = names.filter((n) => employees.some((e) => e.name === n)).length;
    const newConfig: EmployeeSortConfig = {
      mode: 'manual',
      manualOrder: names,
    };
    setSortConfig(newConfig);
    saveSortConfig(newConfig);
    setManualSortDialogOpen(false);
    if (matchedCount < names.length) {
      toast.success(`已应用排序：${matchedCount}/${names.length} 人匹配，未匹配人员将排到末尾`);
    } else {
      toast.success(`已应用手动排序，共 ${names.length} 人`);
    }
  }, [manualSortText, employees]);

  /** 重置为默认排序 */
  const handleResetSort = useCallback(() => {
    const newConfig: EmployeeSortConfig = { mode: 'default', manualOrder: [] };
    setSortConfig(newConfig);
    saveSortConfig(newConfig);
    toast.success('已切换为默认排序（部门+阶段+岗位）');
  }, []);

  /** 重复人员处理（2026-12-17）：按「身份证重复 / 电话重复」识别并自动勾选，不自动删除 */
  const handleFindDuplicates = useCallback(() => {
    const { byIdCard, byPhone } = findDuplicateEmployeeGroups(employees);
    const keys = new Set<string>();
    const collect = (groups: Map<string, IEmployee[]>) => {
      groups.forEach((group) => group.forEach((emp) => keys.add(rowKeyOf(emp))));
    };
    collect(byIdCard);
    collect(byPhone);

    if (keys.size === 0) {
      setDupView(null);
      setSelectedIds(new Set());
      toast.success('未发现身份证号或电话号码重复的人员');
      return;
    }

    setDupView({
      keys,
      idCardGroups: byIdCard.size,
      phoneGroups: byPhone.size,
      people: keys.size,
    });
    // 清空搜索/部门筛选，保证「勾选人数」与列表可见行一致
    setSearchKeyword('');
    setDeptFilter('');
    setSelectedIds(new Set(keys));
    toast.warning(
      `发现 ${keys.size} 人重复（身份证 ${byIdCard.size} 组 / 电话 ${byPhone.size} 组），`
      + '已自动勾选，请核对后决定保留或「批量删除」',
    );
  }, [employees, rowKeyOf]);

  /** 退出重复人员处理视图（保留人员，不清数据） */
  const handleExitDuplicateView = useCallback(() => {
    setDupView(null);
    setSelectedIds(new Set());
  }, []);

  /** 筛选+排序后的员工列表 */
  const filteredEmployees = useMemo(() => {
    let result = employees;
    if (debouncedSearchKeyword.trim()) {
      const rawKw = debouncedSearchKeyword.trim();
      // 尝试解析多姓名：逗号/顿号/空格/换行分隔的多个中文名（至少2个有效姓名时走多姓名模式）
      const parsedNames = parseNamesInput(rawKw).filter(
        (n) => n.length >= 2 && /[\u4e00-\u9fa5]/.test(n),
      );

      if (parsedNames.length >= 2) {
        // 多姓名模式：任一匹配即可（模糊匹配，输入包含员工姓名或员工姓名包含输入）
        const lowerNames = parsedNames.map((n) => n.toLowerCase());
        result = employees.filter((emp) =>
          lowerNames.some(
            (q) =>
              emp.name.toLowerCase().includes(q) || q.includes(emp.name.toLowerCase()),
          ),
        );
      } else {
        // 单关键词模式：姓名/电话/部门/职位 LIKE 匹配
        const keyword = rawKw.toLowerCase();
        result = employees.filter(
          (emp) =>
            emp.name.toLowerCase().includes(keyword) ||
            emp.phone.includes(keyword) ||
            emp.department.toLowerCase().includes(keyword) ||
            emp.position.toLowerCase().includes(keyword),
        );
      }
    }
    if (deptFilter) {
      result = result.filter((emp) => deptFilter === '未分配'
        ? !(emp.department || '').trim()
        : (emp.department || '') === deptFilter);
    }
    // 重复人员处理视图：只显示被识别出的重复人员
    if (dupView) {
      result = result.filter((emp) => dupView.keys.has(rowKeyOf(emp)));
    }
    return sortEmployees(result, sortConfig);
  }, [employees, debouncedSearchKeyword, sortConfig, deptFilter, dupView, rowKeyOf]);

  /** 当前筛选结果 id 集合（批量功能的「当前筛选结果」范围） */
  const filteredIdSet = useMemo(
    () => new Set(filteredEmployees.map((emp) => emp.id)),
    [filteredEmployees],
  );

  /** 已勾选行的员工 id 集合（批量功能弹窗按员工 id 匹配，选中键仅用于本页勾选态） */
  const selectedEmployeeIds = useMemo(() => {
    const ids = new Set<string>();
    employees.forEach((emp) => {
      if (selectedIds.has(rowKeyOf(emp))) ids.add(emp.id);
    });
    return ids;
  }, [employees, selectedIds, rowKeyOf]);

  /** 搜索栏展示统计：多姓名解析数量与当前已匹配人数 */
  const searchStats = useMemo(() => {
    if (!debouncedSearchKeyword.trim()) return null;
    const parsedNames = parseNamesInput(debouncedSearchKeyword.trim()).filter(
      (n) => n.length >= 2 && /[\u4e00-\u9fa5]/.test(n),
    );
    if (parsedNames.length >= 2) {
      const matched = employees.filter((emp) =>
        parsedNames.some((q) => emp.name.includes(q) || q.includes(emp.name)),
      ).length;
      return { mode: 'multi' as const, inputCount: parsedNames.length, matched };
    }
    return { mode: 'single' as const, matched: filteredEmployees.length };
  }, [debouncedSearchKeyword, employees, filteredEmployees]);

  const allSelected =
    filteredEmployees.length > 0 &&
    filteredEmployees.every((emp) => selectedIds.has(rowKeyOf(emp)));

  const handleAdd = useCallback(() => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM });
    setFormDirty(false);
    setLastSavedAt(null);
    setDialogOpen(true);
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (allSelected) {
      const newSet = new Set(selectedIds);
      filteredEmployees.forEach((emp) => newSet.delete(rowKeyOf(emp)));
      setSelectedIds(newSet);
    } else {
      const newSet = new Set(selectedIds);
      filteredEmployees.forEach((emp) => newSet.add(rowKeyOf(emp)));
      setSelectedIds(newSet);
    }
  }, [allSelected, selectedIds, filteredEmployees, rowKeyOf]);

  const toggleSelectOne = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(id)) {
        newSet.delete(id);
      } else {
        newSet.add(id);
      }
      return newSet;
    });
  }, []);

  const handleEdit = useCallback((emp: IEmployee) => {
    setEditingId(emp.id);
    setForm({
      name: emp.name,
      gender: emp.gender,
      phone: emp.phone,
      idCard: emp.idCard,
      age: emp.age,
      department: emp.department,
      position: emp.position,
      supervisor: emp.supervisor,
      hireDate: emp.hireDate,
      education: emp.education,
      address: emp.address,
      householdAddress: emp.householdAddress,
      bankAccount: emp.bankAccount,
      bankName: emp.bankName,
      resignationDate: emp.resignationDate || '',
      // 2026-10-23：脱岗日期由备注识别 —— 备注含「脱岗」才回显，否则留空
      // （不再回退离职日期，避免普通离职人员被误判为脱岗 → 工资清零）
      absenceDate: hasAbsenceRemark(emp.remarks) ? emp.absenceDate || '' : '',
      emergencyContact: emp.emergencyContact,
      emergencyPhone: emp.emergencyPhone,
      isRegularEmployee: emp.isRegularEmployee,
      resignationProcessStatus: emp.resignationProcessStatus,
      attendanceMachineStatus: emp.attendanceMachineStatus || '未录入',
      clockInStart: emp.clockInStart || '08:00',
      clockInEnd: emp.clockInEnd || '16:00',
      remarks: emp.remarks || '',
    });
    setFormDirty(false);
    setLastSavedAt(null);
    setDialogOpen(true);
  }, []);

  // 单人删除控件已移除（2026-09-22）：删除统一走勾选后的「批量删除」

  const handleSave = () => {
    if (!form.name.trim()) {
      toast.error('姓名不能为空');
      return;
    }
    if (!form.phone.trim()) {
      toast.error('联系电话不能为空');
      return;
    }

    // 以 18 位身份证号码计算的年龄作为唯一真值（避免任何手动改 age 的残留）
    const idCardAge = calculateAgeFromIdCard(form.idCard);
    const realAge = idCardAge !== null ? idCardAge : (form.age ?? 0);
    // 2026-10-23：备注含「脱岗」→ 脱岗日期 = 离职日期；否则只保留离职日期、脱岗日期清空
    const { resignationDate: finalResignDate, absenceDate: finalAbsenceDate } = resolveResignDates({
      remarks: form.remarks,
      resignationDate: form.resignationDate,
      absenceDate: form.absenceDate,
    });
    const finalForm = {
      ...form,
      age: realAge,
      resignationDate: finalResignDate,
      absenceDate: finalAbsenceDate,
    };

    if (editingId) {
      setEmployees((prev) =>
        prev.map((emp) =>
          emp.id === editingId
            ? {
                ...emp,
                ...finalForm,
                resignationDate: finalForm.resignationDate || undefined,
                absenceDate: finalForm.absenceDate || undefined,
              }
            : emp
        )
      );
      setLastSavedAt(new Date());
      setFormDirty(false);
      toast.success('人员信息已更新');
    } else {
      const newId = createEmployeeId(employees.map((e) => e.id));
      const newEmployee: IEmployee = {
        id: newId,
        ...finalForm,
        resignationDate: finalForm.resignationDate || undefined,
        absenceDate: finalForm.absenceDate || undefined,
      };
      setEmployees((prev) => [...prev, newEmployee]);
      setSelectedIds(new Set());
      setSearchKeyword('');
      setFormDirty(false);
      setLastSavedAt(new Date());
      toast.success('人员已添加');
    }
    setDialogOpen(false);
  };

  /**
   * 一键复制紧急信息（2026-12-12 新增，鹿茸菇 / 双孢菇人员信息共用本弹窗）
   *
   * 复制的是**当前编辑框里的值**（含未保存的改动），排版固定为一行一项：
   *   员工姓名 / 联系电话 / 身份证号码 / 紧急联系人 / 紧急联系电话
   * 未填写的字段输出「—」，避免粘贴出去后成一串空冒号。
   */
  const handleCopyEmergencyInfo = async () => {
    const pick = (v: string | undefined) => (v || '').trim() || '—';
    const text = [
      `员工姓名：${pick(form.name)}`,
      `联系电话：${pick(form.phone)}`,
      `身份证号码：${pick(form.idCard)}`,
      `紧急联系人：${pick(form.emergencyContact)}`,
      `紧急联系电话：${pick(form.emergencyPhone)}`,
    ].join('\n');
    const ok = await copyToClipboard(text);
    if (ok) toast.success('紧急信息已复制到剪贴板');
    else toast.error('复制失败，请检查剪贴板权限或手动复制');
  };

  const handleBatchDelete = () => {
    if (selectedIds.size === 0) return;
    setDeleteTarget({ isBatch: true });
    setDeleteConfirmOpen(true);
  };

  const executeDelete = () => {
    if (!deleteTarget) return;
    if (deleteTarget.isBatch) {
      const count = selectedIds.size;
      setEmployees((prev) => prev.filter((emp) => !selectedIds.has(rowKeyOf(emp))));
      setSelectedIds(new Set());
      // 删除后重复分组已失效，退出重复人员处理视图
      setDupView(null);
      toast.success(`已删除 ${count} 位人员`);
    }
    setDeleteConfirmOpen(false);
    setDeleteTarget(null);
  };

  // ========== 批量修改直属主管 ==========
  const handleBatchSupervisor = () => {
    if (selectedIds.size === 0) {
      toast.error('请先选择人员');
      return;
    }
    const supervisor = batchSupervisorValue.trim();
    if (!supervisor) {
      toast.error('请输入主管姓名');
      return;
    }

    // 判断是"班长：姓名"格式还是"姓名"或"岗位：姓名"格式
    const supervisorName = parseSupervisorText(supervisor);
    if (!supervisorName) {
      toast.error('无法识别主管姓名');
      return;
    }

    setEmployees((prev) =>
      prev.map((emp) =>
        selectedIds.has(rowKeyOf(emp)) ? { ...emp, supervisor: supervisorName } : emp
      )
    );

    setBatchSupervisorOpen(false);
    setBatchSupervisorValue('');
    toast.success(`已将 ${selectedIds.size} 位人员的主管修改为「${supervisorName}」`);
  };

  /**
   * 批量功能：把「类目补丁」写入目标人员（2026-11-12）
   *
   * 只写入值真正发生变化的记录，返回实际改动人数供弹窗做提示。
   */
  const handleBatchApply = useCallback(
    (patch: Partial<IEmployee>, fields: BatchEditableField[], targetIds: string[]): number => {
      const result = applyBatchPatch(employees, targetIds, patch, fields);
      if (result.changed > 0) setEmployees(result.employees);
      return result.changed;
    },
    [employees, setEmployees],
  );

  // ========== Excel 导入 ==========
  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = new Uint8Array(event.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const json = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1 });

        if (json.length < 2) {
          toast.error('文件内容为空或格式不正确');
          return;
        }

        // 智能导入识别表头并映射数据
        const { employees: newEmployees, detectedHeaders } = executeEmployeeSmartImport(
          json,
          employees.map((e) => e.id),
        );

        if (newEmployees.length === 0) {
          toast.error('未解析到有效数据');
          return;
        }

        // 显示识别到的表头映射
        if (detectedHeaders.length > 0) {
          toast.info(`已识别字段：${detectedHeaders.join('、')}`);
        }

        // 单一导入逻辑（2026-10-07 需求 1）：无人员 → 批量新增；有人员 → 按姓名识别补充
        applyImport(newEmployees);
      } catch (err: any) {
        toast.error('导入失败：' + (err?.message || '请检查文件格式'));
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  /**
   * 应用导入结果（单一逻辑，无「覆盖/追加」选择）：
   *   - 本地无人员 → 全部批量新增；
   *   - 本地有人员 → 按姓名匹配，命中者仅补充本地为空的字段，未命中者追加。
   */
  const applyImport = useCallback((list: IEmployee[]) => {
    const { next, added, filled } = mergeImportedEmployees(employees, list);
    // 有人员且无任何新增/补充 → 说明导入内容与本地一致，避免无谓写入
    if (added === 0 && filled === 0) {
      toast.info('导入完成：人员信息与本地一致，无需更新');
      return;
    }
    setEmployees(next);
    setSelectedIds(new Set());
    const parts: string[] = [];
    if (added > 0) parts.push(`新增 ${added} 位`);
    if (filled > 0) parts.push(`补充 ${filled} 位已有人员信息`);
    toast.success(`导入完成：${parts.join('，')}`);
  }, [employees, setEmployees]);

  // ========== Excel 导出 ==========
  /**
   * 构建导出用的表头与数据行
   *
   * mode='all'     → 原有「全量 25 列表头」行为，一字不变
   * mode='visible' → 只导出当前展示列（顺序、列名跟随表头设置）
   */
  const buildEmployeeExportSheet = (list: IEmployee[], mode: ExportColumnMode) => {
    const rows = list.map((emp, idx) => {
      const row = employeeToExcelRow(emp);
      row[0] = idx + 1; // 序号列
      return row;
    });

    if (mode === 'all') {
      return { headers: [...EMPLOYEE_EXCEL_HEADERS], rows };
    }

    const excelKeys = EMPLOYEE_EXCEL_COLUMN_KEYS as readonly string[];
    const picks = visibleColumns
      .map((col) => ({ col, idx: excelKeys.indexOf(col.key) }))
      .filter((p) => p.idx >= 0);

    return {
      headers: picks.map(
        (p) => (p.col.label || '').trim() || EMPLOYEE_EXCEL_HEADERS[p.idx]
      ),
      rows: rows.map((row) => picks.map((p) => row[p.idx])),
    };
  };

  const writeExcelFile = (
    headers: string[],
    rows: unknown[][],
    sheetName: string,
    fileName: string
  ) => {
    const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    worksheet['!cols'] = headers.map((h) => ({
      wch: Math.max(String(h).length * 2 + 2, 12),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, worksheet, sheetName);
    XLSX.writeFile(wb, fileName);
  };

  /**
   * 导出目标：人员明细 / 离职人员名单 / 在职人员名单（共用表头选择弹窗）
   *
   * 2026-10-22 需求（鹿茸菇生产部、双孢菇生产部）：人员信息新增「导出在职人员名单」，
   * 口径 = 当前筛选结果中「离职日期为空」的人员（与离职名单互补，互斥不重叠）。
   */
  const [exportTarget, setExportTarget] = useState<'list' | 'resigned' | 'active' | null>(null);

  const handleExportConfirm = (mode: ExportColumnMode) => {
    const isResigned = exportTarget === 'resigned';
    const isActive = exportTarget === 'active';
    const list = isResigned
      ? filteredEmployees.filter((emp) => !!emp.resignationDate)
      : isActive
        ? filteredEmployees.filter((emp) => !emp.resignationDate)
        : filteredEmployees;

    if (list.length === 0) {
      toast.info(
        isResigned ? '暂无离职人员' : isActive ? '暂无在职人员' : '暂无数据可导出'
      );
      return;
    }

    try {
      const { headers, rows } = buildEmployeeExportSheet(list, mode);
      if (headers.length === 0) {
        toast.error('没有可导出的列，请先在表头设置中显示至少一列');
        return;
      }

      const date = new Date();
      const dateStr = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
      if (isResigned) {
        writeExcelFile(headers, rows, '离职人员名单', `离职人员名单_${dateStr}.xlsx`);
        toast.success(`已导出 ${list.length} 位离职人员（${headers.length} 列）`);
      } else if (isActive) {
        writeExcelFile(headers, rows, '在职人员名单', `在职人员名单_${dateStr}.xlsx`);
        toast.success(`已导出 ${list.length} 位在职人员（${headers.length} 列）`);
      } else {
        writeExcelFile(headers, rows, '人员明细表', `人员明细表_${dateStr}.xlsx`);
        toast.success(`导出成功（${headers.length} 列）`);
      }
    } catch (e: any) {
      toast.error(e?.message || '导出失败');
    }
  };

  // ========== 下载模板 ==========
  const handleDownloadTemplate = () => {
    const worksheetData = [EMPLOYEE_EXCEL_HEADERS, EMPLOYEE_TEMPLATE_ROW];
    const worksheet = XLSX.utils.aoa_to_sheet(worksheetData);
    const columnWidths = EMPLOYEE_EXCEL_HEADERS.map((h) => ({
      wch: Math.max(h.length * 2 + 2, 14),
    }));
    worksheet['!cols'] = columnWidths;

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, worksheet, '人员导入模板');
    XLSX.writeFile(wb, '人员导入模板.xlsx');
    toast.success('模板已下载');
  };

  const updateForm = (key: keyof typeof EMPTY_FORM, value: string | number) => {
    setForm((prev) => {
      const newForm = { ...prev, [key]: value };
      if (key === 'idCard' && typeof value === 'string') {
        const gender = calculateGenderFromIdCard(value);
        const age = calculateAgeFromIdCard(value);
        if (gender) newForm.gender = gender;
        if (age !== null) newForm.age = age;
      }
      return newForm;
    });
    setFormDirty(true);
  };

  /**
   * 备注自动识别（2026-10-23）：备注含「脱岗」且脱岗日期为空 → 自动填入离职日期。
   * 备注不含「脱岗」时不清空手填值，保存时统一按口径处理（见 resolveResignDates）。
   */
  useEffect(() => {
    if (!dialogOpen) return;
    if (!hasAbsenceRemark(form.remarks)) return;
    if ((form.absenceDate || '').trim()) return;
    const resign = (form.resignationDate || '').trim();
    if (!resign) return;
    setForm((prev) => (prev.absenceDate ? prev : { ...prev, absenceDate: resign }));
    setFormDirty(true);
  }, [dialogOpen, form.remarks, form.resignationDate, form.absenceDate]);

  useEffect(() => {
    if (!formDirty) return;
    const timer = setTimeout(() => {
      setAutoSaving(true);
      try {
        if (editingId) {
          // 自动保存同样走脱岗口径，避免 2 秒内落库时绕过校验
          const { resignationDate, absenceDate } = resolveResignDates({
            remarks: form.remarks,
            resignationDate: form.resignationDate,
            absenceDate: form.absenceDate,
          });
          setEmployees((prev) =>
            prev.map((emp) =>
              emp.id === editingId
                ? {
                    ...emp,
                    ...form,
                    resignationDate: resignationDate || undefined,
                    absenceDate: absenceDate || undefined,
                  }
                : emp
            )
          );
        }
        setLastSavedAt(new Date());
      } finally {
        setFormDirty(false);
        setAutoSaving(false);
      }
    }, 2000);
    return () => clearTimeout(timer);
  }, [formDirty, form, editingId]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* 工具栏 */}
      <div className="shrink-0 px-6 py-3 border-b border-border bg-card flex flex-wrap items-center gap-3">
        <Button onClick={handleAdd} className="gap-1.5">
          <Plus className="size-4" />
          新增人员
        </Button>

        {/* 2026-12-17：重复人员处理（按身份证/电话识别并自动勾选，由人工决定去留） */}
        <Button
          variant="outline"
          onClick={handleFindDuplicates}
          className="gap-1.5 hover:bg-warning/10"
          title="按身份证号重复、电话号码重复两个维度识别重复人员并自动勾选；不会自动删除，确认后可用「批量删除」或直接退出保留"
        >
          <TriangleAlert className="size-4" />
          重复人员处理
        </Button>

        {/* 2026-11-12：批量功能 —— 批量选择编辑类目内容（主部门/岗位/主管/日期/考勤/打卡时间） */}
        <Button
          variant="outline"
          onClick={() => setBatchEditOpen(true)}
          className="gap-1.5 hover:bg-primary/5"
          title="批量选择编辑类目内容：主部门、岗位、主管、入职日期、离职日期、考勤机录入情况、打卡开始/结束时间"
        >
          <SlidersHorizontal className="size-4" />
          批量功能
        </Button>

        <Button variant="outline" onClick={handleDownloadTemplate} className="gap-1.5">
          <Download className="size-4" />
          下载模板
        </Button>

        <Button variant="outline" onClick={handleImportClick} className="gap-1.5">
          <Upload className="size-4" />
          导入Excel
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={handleFileChange}
        />

        <Button variant="outline" onClick={() => setColConfigOpen(true)} className="gap-1.5">
          <Settings2 className="size-4" />
          表头设置
        </Button>

        <Button variant="outline" onClick={() => setExportTarget('list')} className="gap-1.5">
          <FileSpreadsheet className="size-4" />
          导出Excel
        </Button>

        <Button
          variant="outline"
          onClick={() => setExportTarget('active')}
          className="gap-1.5 hover:bg-success/10 hover:text-success hover:border-success/25"
          title="导出现有人员中尚未离职的在职人员名单（与「导出离职人员」互补）"
        >
          <FileSpreadsheet className="size-4" />
          导出在职人员
        </Button>

        <Button
          variant="outline"
          onClick={() => setExportTarget('resigned')}
          className="gap-1.5 hover:bg-destructive/10 hover:text-destructive hover:border-destructive/25"
        >
          <FileSpreadsheet className="size-4" />
          导出离职人员
        </Button>

        {/* ========== 排序控制 ========== */}
        <div className="h-6 w-px bg-border mx-1" />
        <div className="flex items-center gap-1.5">
          <ArrowUpDown className="size-4 text-muted-foreground" />
          <span className="text-sm text-muted-foreground">排序:</span>
          {/* 部门+岗位排序（默认） */}
          <button
            type="button"
            onClick={() => handleSortModeChange('default')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              sortConfig.mode === 'default'
                ? 'bg-primary text-primary-foreground'
                : 'border border-border bg-background hover:bg-accent'
            }`}
          >
            <GripVertical className="size-3" />
            部门+岗位
          </button>
          {/* 手动批量排序 */}
          <button
            type="button"
            onClick={() => {
              setManualSortText(sortConfig.manualOrder.join('\n'));
              setManualSortDialogOpen(true);
            }}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              sortConfig.mode === 'manual'
                ? 'bg-success text-white'
                : 'border border-border bg-background hover:bg-accent'
            }`}
          >
            <Users className="size-3" />
            手动批量
            {sortConfig.mode === 'manual' && sortConfig.manualOrder.length > 0 && (
              <span className="ml-0.5 rounded-full bg-white/20 px-1.5 py-0.5 text-2xs">
                {sortConfig.manualOrder.length}
              </span>
            )}
          </button>
          {/* 当前为手动排序时显示重置按钮 */}
          {sortConfig.mode === 'manual' && (
            <button
              type="button"
              onClick={handleResetSort}
              className="ml-1 text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
            >
              重置
            </button>
          )}
        </div>

        {selectedIds.size > 0 && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setBatchSupervisorOpen(true)}
              className="gap-1.5"
            >
              <UserCog className="size-4" />
              修改主管 ({selectedIds.size})
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={handleBatchDelete}
              className="gap-1.5"
            >
              <Trash2 className="size-4" />
              批量删除 ({selectedIds.size})
            </Button>
          </>
        )}

        <div className="ml-auto flex items-center gap-2">
          {/* 部门筛选（2026-11-29 复测反馈）：摆到工具栏右侧，避免被误认为缺失 */}
          <DepartmentFilterButton
            employees={employees}
            value={deptFilter}
            onChange={setDeptFilter}
            extraDepartments={['未分配']}
            direction="down"
          />
          <div className="flex flex-col items-end gap-1">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
              <Input
                placeholder="搜索姓名/电话/部门/职位，多姓名用「、, 空格」分隔"
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                className="pl-9 w-80"
              />
            </div>
            {searchStats && (
              <div className="text-2xs text-muted-foreground leading-tight pr-1">
                {searchStats.mode === 'multi' ? (
                  <>
                    已输入 <span className="font-medium text-foreground">{searchStats.inputCount}</span> 个姓名，
                    匹配 <span className="font-medium text-success">{searchStats.matched}</span> 人
                  </>
                ) : (
                  <>
                    匹配 <span className="font-medium text-success">{searchStats.matched}</span> 条记录
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 重复人员处理提示（2026-12-17）：已自动勾选，等待人工决定去留 */}
      {dupView && (
        <div className="shrink-0 px-6 py-2 bg-warning/10 border-b border-warning/25 flex flex-wrap items-center gap-3 text-xs text-warning">
          <TriangleAlert className="size-4" />
          <span>
            重复人员处理：身份证重复 <strong>{dupView.idCardGroups}</strong> 组 · 电话重复{' '}
            <strong>{dupView.phoneGroups}</strong> 组，共 <strong>{dupView.people}</strong> 人已自动勾选
            （不会自动删除；确认后点「批量删除」，或直接退出保留）。
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={() => {
                setDeleteTarget({ isBatch: true });
                setDeleteConfirmOpen(true);
              }}
            >
              批量删除勾选（{selectedIds.size}）
            </Button>
            <Button variant="outline" className="h-7 px-2 text-xs" onClick={handleExitDuplicateView}>
              退出重复筛选
            </Button>
          </div>
        </div>
      )}

      {/* 表格（2026-11-06：只保留一条横向滚动条 —— 由本容器统一承担；表头与姓名列冻结） */}
      <div ref={tableScrollRef} className="flex-1 min-h-0 overflow-auto">
        <div className="w-full">
          {filteredEmployees.length > 100 ? (
            /* 2026-11-06：表头直接交给 VirtualList 渲染到同一滚动容器内 ——
               横向只保留一条滚动条（原来外层 + 虚拟列表各一条），
               表头吸附顶部、姓名列冻结都相对同一个滚动视口，互不干扰。 */
            <VirtualList
              items={filteredEmployees}
              itemHeight={52}
              height={Math.min(filteredEmployees.length * 52 + 40, listViewportHeight)}
              overscan={5}
              className="w-full"
              contentWidth={gridTotalWidth}
              headerHeight={40}
              header={(
                <div
                  className="flex items-center text-center border-b border-border bg-muted font-medium text-xs"
                  style={{ display: 'grid', gridTemplateColumns: gridTemplate, height: '40px' }}
                >
                  <div className="flex items-center justify-center sticky left-0 z-10 bg-muted">
                    <Checkbox
                      checked={allSelected}
                      onCheckedChange={toggleSelectAll}
                      aria-label="全选"
                    />
                  </div>
                  {visibleColumns.map((col, index) => (
                    <div
                      key={col.key}
                      className={`px-2 truncate text-center${
                        col.key === 'name' && index === 0 ? ' sticky left-[40px] z-10 bg-muted' : ''
                      }`}
                      title={col.label}
                    >
                      {col.label}
                    </div>
                  ))}
                </div>
              )}
              renderItem={(emp) => (
                <div
                  className="group flex items-center text-center border-b border-border hover:bg-accent/50 transition-colors h-[52px] text-sm"
                  style={{ display: 'grid', gridTemplateColumns: gridTemplate }}
                >
                  <div className="flex items-center justify-center sticky left-0 z-10 bg-card group-hover:bg-accent">
                    <Checkbox
                      checked={selectedIds.has(rowKeyOf(emp))}
                      onCheckedChange={() => toggleSelectOne(rowKeyOf(emp))}
                      aria-label={`选择 ${emp.name}`}
                    />
                  </div>
                  {visibleColumns.map((col, index) => {
                    const content = renderEmployeeCell(emp, col.key, handleEdit);
                    return (
                      <div
                        key={col.key}
                        className={`px-2 truncate text-center${col.key === 'name' ? ' font-medium' : ''}${
                          col.key === 'remarks' ? ' text-muted-foreground' : ''
                        }${
                          col.key === 'name' && index === 0
                            ? ' sticky left-[40px] z-10 bg-card group-hover:bg-accent'
                            : ''
                        }`}
                        title={
                          typeof content === 'string' || typeof content === 'number'
                            ? String(content)
                            : undefined
                        }
                      >
                        {content}
                      </div>
                    );
                  })}
                </div>
              )}
            />
          ) : (
            <Table
              containerClassName="overflow-visible"
              className="table-fixed"
              style={{ width: gridTotalWidth }}
            >
              {/* 2026-11-06：与虚拟列表同口径 —— 勾选框 40px + 各列等宽，单元格居中 */}
              <colgroup>
                <col style={{ width: EMPLOYEE_CHECKBOX_WIDTH }} />
                {visibleColumns.map((col) => (
                  <col key={col.key} style={{ width: columnWidth }} />
                ))}
              </colgroup>
              <TableHeader>
                <TableRow className="bg-card">
                  <TableHead className="sticky top-0 left-0 z-30 bg-card w-10 text-center">
                    <Checkbox
                      checked={allSelected}
                      onCheckedChange={toggleSelectAll}
                      aria-label="全选"
                    />
                  </TableHead>
                  {visibleColumns.map((col, index) => (
                    <TableHead
                      key={col.key}
                      className={`sticky top-0 bg-card min-w-0 text-center ${
                        col.key === 'name' && index === 0 ? 'left-[40px] z-30' : 'z-20'
                      }`}
                    >
                      {col.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              {filteredEmployees.length === 0 ? (
                <TableBody>
                  <TableRow>
                    <TableCell
                      colSpan={visibleColumns.length + 1}
                      className="text-center py-12 text-muted-foreground"
                    >
                      暂无数据
                    </TableCell>
                  </TableRow>
                </TableBody>
              ) : (
                <TableBody>
                  {filteredEmployees.map((emp) => (
                    <EmployeeRow
                      key={rowKeyOf(emp)}
                      emp={emp}
                      columns={visibleColumns}
                      isSelected={selectedIds.has(rowKeyOf(emp))}
                      selectKey={rowKeyOf(emp)}
                      onToggleSelect={toggleSelectOne}
                      onEdit={handleEdit}
                    />
                  ))}
                </TableBody>
              )}
            </Table>
          )}
        </div>
      </div>

      {/* 底部统计（部门筛选已放到工具栏右侧） */}
      <div className="shrink-0 px-6 py-2 border-t border-border bg-card text-xs text-muted-foreground flex items-center justify-between gap-2">
        <span>
          共 {filteredEmployees.length} 人
          {selectedIds.size > 0 && `，已选择 ${selectedIds.size} 人`}
        </span>
      </div>

      {/* 新增/编辑弹窗 */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-[720px] max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? '编辑人员信息' : '新增人员'}</DialogTitle>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-4 py-4">
            <div className="space-y-2">
              <Label className="text-center block">姓名</Label>
              <Input
                className="text-center"
                value={form.name}
                onChange={(e) => updateForm('name', e.target.value)}
                placeholder="请输入姓名"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">性别</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors text-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={form.gender}
                onChange={(e) => updateForm('gender', e.target.value)}
              >
                {GENDER_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <Label className="text-center block">联系电话</Label>
              <Input
                className="text-center"
                value={form.phone}
                onChange={(e) => updateForm('phone', e.target.value)}
                placeholder="请输入联系电话"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">身份证号码</Label>
              <Input
                className="text-center tracking-wide"
                value={form.idCard}
                maxLength={18}
                onChange={(e) => updateForm('idCard', e.target.value)}
                placeholder="请输入18位身份证号码，自动计算年龄/性别"
              />
              <div className="text-2xs text-center text-muted-foreground">
                仅接受18位中国大陆身份证号；末位为X时请大写
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-center block">
                年龄
                <span className="text-muted-foreground ml-1 text-2xs">（由身份证自动计算，不可手动输入）</span>
              </Label>
              <Input
                className="text-center bg-muted/40 cursor-not-allowed"
                type="number"
                min={0}
                max={120}
                value={form.age}
                readOnly
                aria-readonly="true"
                tabIndex={-1}
                title="年龄由身份证号码自动计算，不可手动修改"
                onChange={(e) => updateForm('age', parseInt(e.target.value) || 0)}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">主部门</Label>
              <Input
                className="text-center"
                value={form.department}
                onChange={(e) => updateForm('department', e.target.value)}
                placeholder="请输入主部门"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">职位/岗位</Label>
              <Input
                className="text-center"
                value={form.position}
                onChange={(e) => updateForm('position', e.target.value)}
                placeholder="请输入职位/岗位"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">直属主管</Label>
              <Input
                className="text-center"
                value={form.supervisor}
                onChange={(e) => updateForm('supervisor', e.target.value)}
                placeholder="请输入直属主管"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">入职日期</Label>
              <Input
                className="text-center"
                type="date"
                value={formatDateYmd(form.hireDate)}
                onChange={(e) => updateForm('hireDate', e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">学历</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors text-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={form.education}
                onChange={(e) => updateForm('education', e.target.value)}
              >
                {EDUCATION_OPTIONS.map((edu) => (
                  <option key={edu} value={edu}>
                    {edu}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2 col-span-2">
              <Label className="text-center block">通讯地址</Label>
              <Input
                className="text-center"
                value={form.address}
                onChange={(e) => updateForm('address', e.target.value)}
                placeholder="请输入通讯地址"
              />
            </div>

            <div className="space-y-2 col-span-2">
              <Label className="text-center block">户籍地址</Label>
              <Input
                className="text-center"
                value={form.householdAddress}
                onChange={(e) => updateForm('householdAddress', e.target.value)}
                placeholder="请输入户籍地址"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">银行账号</Label>
              <Input
                className="text-center"
                value={form.bankAccount}
                onChange={(e) => updateForm('bankAccount', e.target.value)}
                placeholder="请输入银行账号"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">开户行名称</Label>
              <Input
                className="text-center"
                value={form.bankName}
                onChange={(e) => updateForm('bankName', e.target.value)}
                placeholder="请输入开户行名称"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">离职日期（可选）</Label>
              <Input
                className="text-center"
                type="date"
                value={formatDateYmd(form.resignationDate)}
                onChange={(e) => updateForm('resignationDate', e.target.value)}
              />
            </div>

            {/* 2026-10-23：脱岗日期由备注自动识别（备注含「脱岗」→ = 离职日期） */}
            <div className="space-y-2">
              <Label className="text-center block">脱岗日期</Label>
              <Input
                className="text-center"
                type="date"
                name="employee-absence-date"
                value={formatDateYmd(form.absenceDate)}
                onChange={(e) => updateForm('absenceDate', e.target.value)}
              />
              <p className="text-2xs text-muted-foreground text-center leading-tight">
                {hasAbsenceRemark(form.remarks)
                  ? '备注含「脱岗」→ 自动 = 离职日期'
                  : '备注含「脱岗」才自动填入；其他人员留空'}
              </p>
            </div>

            <div className="space-y-2">
              <Label className="text-center block">紧急联系人</Label>
              <Input
                className="text-center"
                value={form.emergencyContact}
                onChange={(e) => updateForm('emergencyContact', e.target.value)}
                placeholder="请输入紧急联系人"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">紧急联系电话</Label>
              <Input
                className="text-center"
                value={form.emergencyPhone}
                onChange={(e) => updateForm('emergencyPhone', e.target.value)}
                placeholder="请输入紧急联系电话"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">考勤机录入情况</Label>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors text-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={form.attendanceMachineStatus}
                onChange={(e) => updateForm('attendanceMachineStatus', e.target.value)}
              >
                <option value="未录入">未录入</option>
                <option value="已录入">已录入</option>
              </select>
            </div>

            <div className="space-y-2">
              <Label className="text-center block">打卡开始时间</Label>
              <Input
                className="text-center"
                type="time"
                value={form.clockInStart}
                onChange={(e) => updateForm('clockInStart', e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label className="text-center block">打卡结束时间</Label>
              <Input
                className="text-center"
                type="time"
                value={form.clockInEnd}
                onChange={(e) => updateForm('clockInEnd', e.target.value)}
              />
            </div>

            <div className="space-y-2 col-span-2">
              <Label className="text-center block">备注</Label>
              <Input
                className="text-center"
                value={form.remarks || ''}
                onChange={(e) => updateForm('remarks', e.target.value)}
                placeholder="请输入备注信息（可选）"
              />
            </div>
          </div>

          <DialogFooter>
            <div className="flex-1 flex items-center gap-2 text-xs text-muted-foreground">
              {autoSaving && <span className="text-primary">自动保存中...</span>}
              {!autoSaving && formDirty && <span className="text-warning">未保存</span>}
              {!autoSaving && !formDirty && lastSavedAt && editingId && (
                <span className="text-success">
                  已保存 {lastSavedAt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                </span>
              )}
            </div>
            <Button
              variant="outline"
              onClick={() => void handleCopyEmergencyInfo()}
              className="border-destructive/25 text-destructive hover:bg-destructive/10 hover:text-destructive"
              title={'把当前人员信息复制为五行文本：\n员工姓名：…\n联系电话：…\n身份证号码：…\n紧急联系人：…\n紧急联系电话：…\n（取编辑框当前值，含未保存改动；未填字段输出「—」）'}
            >
              <Copy className="size-3.5 mr-1" />
              紧急信息
            </Button>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={autoSaving}>
              {editingId ? '保存修改' : '确认添加'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删除确认弹窗 */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="w-[360px]">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground py-3">
            确定要删除选中的 {selectedIds.size} 位人员吗？此操作不可恢复。
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDeleteConfirmOpen(false); setDeleteTarget(null); }}>
              取消
            </Button>
            <Button variant="destructive" onClick={executeDelete}>
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量修改主管弹窗 */}
      <Dialog open={batchSupervisorOpen} onOpenChange={setBatchSupervisorOpen}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserCog className="size-5 text-primary" />
              批量修改直属主管
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-sm text-muted-foreground">
              为已选中的 <span className="font-medium text-foreground">{selectedIds.size}</span> 位人员设置直属主管：
            </p>
            <div className="bg-muted/50 rounded-md p-2 text-xs text-muted-foreground space-y-1">
              <div>支持格式：</div>
              <div>• 直接输入姓名（如：张三）</div>
              <div>• 班长：姓名（如：班长：李四）</div>
              <div>• 岗位：姓名（如：岗位：王五）</div>
            </div>
            <Input
              value={batchSupervisorValue}
              onChange={(e) => setBatchSupervisorValue(e.target.value)}
              placeholder="请输入主管姓名"
              className="text-center"
              onKeyDown={(e) => { if (e.key === 'Enter') handleBatchSupervisor(); }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setBatchSupervisorOpen(false); setBatchSupervisorValue(''); }}>
              取消
            </Button>
            <Button onClick={handleBatchSupervisor} disabled={!batchSupervisorValue.trim()}>
              确认修改
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量功能弹窗（批量选择编辑类目内容），2026-11-12 */}
      <BatchEditEmployeeDialog
        open={batchEditOpen}
        onOpenChange={setBatchEditOpen}
        employees={employees}
        filteredIds={filteredIdSet}
        selectedIds={selectedEmployeeIds}
        onApply={handleBatchApply}
      />

      {/* ========== 手动批量排序弹窗 ========== */}
      <Dialog open={manualSortDialogOpen} onOpenChange={setManualSortDialogOpen}>
        <DialogContent className="max-w-[720px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="size-5 text-success" />
              手动批量排序
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="rounded-md border border-info/25 bg-info/10 p-3 text-xs text-info leading-relaxed">
              <div className="font-medium mb-1">使用说明</div>
              <ul className="list-disc list-inside space-y-0.5">
                <li>按顺序输入人员姓名，姓名在列表中越靠前，排序越靠前</li>
                <li>支持换行、逗号、空格、顿号等多种分隔方式</li>
                <li>未在列表中的人员将自动排在末尾（按默认顺序）</li>
                <li>仅改变展示顺序，不影响人员的任何个人信息、考勤、加班等数据</li>
              </ul>
            </div>

            <div className="space-y-2">
              <Label>姓名列表（按优先级顺序）</Label>
              <Textarea
                value={manualSortText}
                onChange={(e) => setManualSortText(e.target.value)}
                placeholder={'张三\n李四\n王五\n...'}
                className="min-h-[180px] font-mono text-sm"
              />
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  已输入 <span className="font-medium text-foreground">{parseNamesInput(manualSortText).length}</span> 个姓名
                </span>
                <span>
                  已匹配 <span className="font-medium text-success">{parseNamesInput(manualSortText).filter((n) => employees.some((e) => e.name === n)).length}</span> / {parseNamesInput(manualSortText).length}
                </span>
              </div>
            </div>

            {parseNamesInput(manualSortText).length > 0 && (
              <div className="space-y-2">
                <Label>预览排序结果</Label>
                <div className="rounded-md border border-border bg-muted/30 p-2 max-h-[140px] overflow-y-auto">
                  <div className="grid grid-cols-3 gap-1 text-xs">
                    {parseNamesInput(manualSortText).map((name, idx) => {
                      const matched = employees.some((e) => e.name === name);
                      return (
                        <div
                          key={`${name}-${idx}`}
                          className={`flex items-center gap-1.5 rounded px-2 py-1 ${
                            matched ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive'
                          }`}
                        >
                          <span className="font-medium">#{idx + 1}</span>
                          <span className="truncate">{name}</span>
                          {matched ? (
                            <span className="ml-auto text-2xs">✓</span>
                          ) : (
                            <span className="ml-auto text-2xs">未匹配</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setManualSortDialogOpen(false)}>
              取消
            </Button>
            <Button
              onClick={handleApplyManualSort}
              disabled={parseNamesInput(manualSortText).length === 0}
              className="bg-success hover:bg-success"
            >
              应用排序
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ========== 表头设置弹窗（2026-10-17 新增） ========== */}
      <ColumnConfigDialog
        open={colConfigOpen}
        onOpenChange={setColConfigOpen}
        columns={columnConfigs}
        onSave={handleSaveColumns}
        allowAddCustom={false}
      />

      {/* ========== 导出表头选择弹窗 ========== */}
      <ExportColumnsDialog
        open={exportTarget !== null}
        onOpenChange={(o) => {
          if (!o) setExportTarget(null);
        }}
        title={
          exportTarget === 'resigned'
            ? '导出离职人员名单'
            : exportTarget === 'active'
              ? '导出在职人员名单'
              : '导出人员明细'
        }
        allCount={EMPLOYEE_EXCEL_COLUMN_KEYS.length}
        visibleCount={visibleColumns.length}
        onConfirm={handleExportConfirm}
      />
    </div>
  );
}
