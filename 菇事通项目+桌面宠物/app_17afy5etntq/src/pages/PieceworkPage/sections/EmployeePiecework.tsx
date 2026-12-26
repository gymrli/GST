import { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { useAppData } from '@/components/Layout';
import { confirmAction } from '@/components/ConfirmDialog';
import {
  calcDailyOutput,
  calcDailyWage,
  calcMonthlyPiecework,
  type IPieceworkRecord,
  type IRoomOutput,
  type IEmployee,
  type IMushroomType,
  type IAttendanceRecord,
  type AttendanceStatus,
  type ShiftType,
  NOT_PRESENT_STATUSES,
  SHIFT_TYPES,
  ATTENDANCE_STATUS_CONFIG,
} from '@/data/personnel';
import { mergeShiftIntoRemark, detectShiftConflict } from '@/pages/PieceworkPage/utils';
import {
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Combobox } from '@/components/ui/combobox';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Download, Upload, FileSpreadsheet, Search, CalendarDays, ChevronRight, ChevronDown, Plus, Trash2, Users, UserPlus, Filter, X } from 'lucide-react';
import { toast } from 'sonner';
import { useDebounce } from '@/hooks/useDebounce';
import * as XLSX from 'xlsx';
import { handleCellKeyDown } from '@/utils/tableNavigation';
import {
  useColSettings,
  useColRenames,
  useCustomColumns,
  useStringMap,
} from '@/hooks/useColSettings';
import { PieceworkColumnConfigDialog } from '@/components/PieceworkColumnConfigDialog';
import {
  DATA_TYPE_PIECEWORK_COL_VISIBILITY,
  DATA_TYPE_PIECEWORK_COL_RENAMES,
  DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS,
  DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES,
  PIECEWORK_DEFAULT_VISIBILITY,
  getDisplayName,
  isMushroomColVisible,
} from '@/services/pieceworkColSettings';

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function groupDaysByWeek(days: number[]): number[][] {
  const rows: number[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    rows.push(days.slice(i, i + 7));
  }
  return rows;
}

/** 合并各生育室产量到总产量 */
function mergeRoomOutputs(roomOutputs: IRoomOutput[] | undefined, mushroomTypes: { id: string }[]): Record<string, number> {
  const total: Record<string, number> = {};
  mushroomTypes.forEach((mt) => { total[mt.id] = 0; });
  if (roomOutputs) {
    roomOutputs.forEach((ro) => {
      mushroomTypes.forEach((mt) => {
        total[mt.id] += ro.mushrooms[mt.id] || 0;
      });
    });
  }
  // 保留两位小数
  mushroomTypes.forEach((mt) => {
    total[mt.id] = Number(total[mt.id].toFixed(2));
  });
  return total;
}

// ==================== 智能导入辅助函数 ====================

/** 列映射结果 */
interface ColumnMapping {
  /** 姓名列索引 */
  nameIndex: number | null;
  /** 部门列索引 */
  departmentIndex: number | null;
  /** 日期列索引 */
  dateIndex: number | null;
  /** 房间号列索引 */
  roomNumberIndex: number | null;
  /** 备注列索引 */
  remarkIndex: number | null;
  /** 菇类列映射: 列索引 -> 菇类ID */
  mushroomMap: Map<number, string>;
}

/** 智能导入结果 */
interface SmartImportResult {
  records: IPieceworkRecord[];
  matchedCount: number;
  unmatchedNames: string[];
  parsedDates: Set<string>;
}

/** 规范化文本：去空格、去单位、转小写 */
function normalizeText(text: unknown): string {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/[*]/g, '')
    .toLowerCase();
}

/** 检测表头行：扫描前15行，返回最可能是表头的行索引和内容 */
function detectHeaderRow(rows: unknown[][]): { index: number; row: unknown[] } | null {
  if (rows.length < 2) return null;

  const keywordPatterns = [
    /姓名|名字|人员|员工|名字/, /日期|时间|年月日/, /部门|科室|车间|班组/,
    /菇|蘑|菌/, /产量|kg|千克|公斤/, /房间|生育室|厂房|库房|仓库/,
    /备注|说明|班次|留言/
  ];

  let bestIndex = -1;
  let bestScore = -Infinity;

  for (let i = 0; i < Math.min(15, rows.length); i++) {
    const row = rows[i];
    if (!row || row.length < 2) continue;

    const cells = row.map(c => String(c || '').trim()).filter(Boolean);
    if (cells.length === 0) continue;

    const fullText = cells.join(' ');
    let score = 0;

    // 关键词匹配加分
    keywordPatterns.forEach(p => {
      if (p.test(fullText)) score += 2;
    });

    // 包含系统菇类名称加分（更重的权重）
    cells.forEach(cell => {
      if (/菇|蘑|菌/.test(cell)) score += 3;
    });

    // 数字比例高的行扣分（数据行特征）
    let numericCount = 0;
    let nonEmptyCount = 0;
    row.forEach(cell => {
      const s = String(cell || '').trim();
      if (!s) return;
      nonEmptyCount++;
      const num = Number(s);
      if (!isNaN(num) && String(num) === s) numericCount++;
    });
    if (nonEmptyCount > 0 && numericCount / nonEmptyCount > 0.5) {
      score -= 5;
    }

    // 空行扣分
    if (nonEmptyCount < 2) score -= 10;

    // 靠前位置略微优先
    score -= i * 0.1;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  if (bestIndex < 0) return null;
  return { index: bestIndex, row: rows[bestIndex] };
}

/** 根据表头行构建列映射 */
function buildColumnMapping(headerRow: unknown[], mushroomTypes: IMushroomType[]): ColumnMapping {
  const mapping: ColumnMapping = {
    nameIndex: null,
    departmentIndex: null,
    dateIndex: null,
    roomNumberIndex: null,
    remarkIndex: null,
    mushroomMap: new Map(),
  };

  // 匹配模式定义
  const patterns = {
    name: [/姓名/, /名字/, /人员\s*姓名?/, /员工\s*姓名?/, /^(?!.*部).{1,4}名$/, /职.*姓名/],
    date: [/日期/, /时间/, /年月日/, /记录日期/, /工作日期/],
    department: [/部门/, /科室/, /车间/, /班组/, /单位/],
    room: [/房间号?/, /生育室/, /厂房/, /库房/, /仓库/, /车间号/, /库号/],
    remark: [/备注/, /说明/, /班次/, /留言/, /标记/],
  };

  for (let i = 0; i < headerRow.length; i++) {
    const rawText = String(headerRow[i] || '').trim();
    if (!rawText) continue;

    const normText = normalizeText(rawText);
    const fullText = rawText.toLowerCase();

    // 姓名列（避免误匹配"部门"等）
    if (mapping.nameIndex === null &&
        patterns.name.some(p => p.test(rawText)) &&
        !/部门|科室|车间|职位|岗位/.test(rawText)) {
      mapping.nameIndex = i;
      continue;
    }

    // 日期列
    if (mapping.dateIndex === null && patterns.date.some(p => p.test(rawText))) {
      mapping.dateIndex = i;
      continue;
    }

    // 部门列
    if (mapping.departmentIndex === null && patterns.department.some(p => p.test(rawText))) {
      mapping.departmentIndex = i;
      continue;
    }

    // 房间号列
    if (mapping.roomNumberIndex === null && patterns.room.some(p => p.test(rawText))) {
      mapping.roomNumberIndex = i;
      continue;
    }

    // 备注列
    if (mapping.remarkIndex === null && patterns.remark.some(p => p.test(rawText))) {
      mapping.remarkIndex = i;
      continue;
    }

    // 菇类列：通过名称匹配（支持带单位、带空格等变体）
    for (const mt of mushroomTypes) {
      if (mapping.mushroomMap.has(i)) break;

      // 精确匹配或包含关系
      if (normText.includes(mt.name.toLowerCase()) ||
          normText.includes(mt.id.toLowerCase())) {
        mapping.mushroomMap.set(i, mt.id);
        break;
      }

      // 反向：菇类名称包含表头文本（如表头是"A"，菇类是"A菇"）
      if (mt.name.toLowerCase().includes(normText) && normText.length >= 1) {
        mapping.mushroomMap.set(i, mt.id);
        break;
      }
    }
  }

  return mapping;
}

/** 解析Excel日期（支持多种格式和Excel序列号） */
function parseDateCell(cellValue: unknown, fallbackYear: number, fallbackMonth: number): string | null {
  if (cellValue == null || cellValue === '') return null;

  // Excel日期序列号（数字且在一定范围内）
  if (typeof cellValue === 'number' && cellValue > 1 && cellValue < 50000) {
    // Excel纪元是1899-12-30，但JS Date是1970-01-01
    // 使用更精确的方法：从1900-01-00开始计算（Excel quirks）
    const excelEpoch = new Date(Date.UTC(1899, 11, 30));
    const date = new Date(excelEpoch.getTime() + cellValue * 24 * 60 * 60 * 1000);
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  }

  const str = String(cellValue).trim();
  if (!str) return null;

  // YYYY-MM-DD 或 YYYY/MM/DD
  let m = str.match(/^(\d{4})[-\/年](\d{1,2})[-\/月](\d{1,2})[日]?$/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }

  // MM-DD 或 M-D（补充年月）
  m = str.match(/^(\d{1,2})[-\/月](\d{1,2})[日]?$/);
  if (m) {
    return `${fallbackYear}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }

  // 纯数字如 20240715
  m = str.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) {
    return `${m[1]}-${m[2]}-${m[3]}`;
  }

  // 中文日期：2024年7月15日
  m = str.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/);
  if (m) {
    return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  }

  return null;
}

/** 模糊匹配员工姓名 */
function findEmployeeByName(name: string, employees: IEmployee[]): IEmployee | null {
  const trimmed = name.trim();
  if (!trimmed) return null;

  // 1. 精确匹配
  let emp = employees.find(e => e.name === trimmed);
  if (emp) return emp;

  // 2. 忽略空格匹配
  const noSpaceName = trimmed.replace(/\s+/g, '');
  emp = employees.find(e => e.name.replace(/\s+/g, '') === noSpaceName);
  if (emp) return emp;

  // 3. 包含匹配（短的包含在长的里）
  emp = employees.find(e => e.name.includes(trimmed) || trimmed.includes(e.name));
  if (emp) return emp;

  // 4. 去除常见前缀/后缀后的匹配（如"员工张三"→"张三"）
  const cleanedName = trimmed.replace(/^[员职人].{0,2}/, '').trim();
  if (cleanedName !== trimmed) {
    emp = employees.find(e => e.name === cleanedName);
    if (emp) return emp;
  }

  return null;
}

/** 解析数值（支持空值、字符串数字） */
function parseNumberCell(cellValue: unknown): number {
  if (cellValue == null || cellValue === '') return 0;
  const num = Number(String(cellValue).trim());
  return isNaN(num) ? 0 : Number(num.toFixed(2));
}

/** 执行智能导入 */
function executeSmartImport(
  rows: unknown[][],
  employees: IEmployee[],
  mushroomTypes: IMushroomType[],
  fallbackYear: number,
  fallbackMonth: number
): SmartImportResult {
  const result: SmartImportResult = {
    records: [],
    matchedCount: 0,
    unmatchedNames: [],
    parsedDates: new Set(),
  };

  // 1. 检测表头
  const headerInfo = detectHeaderRow(rows);
  if (!headerInfo) {
    throw new Error('无法识别表头，请检查文件格式');
  }

  // 2. 构建列映射
  const mapping = buildColumnMapping(headerInfo.row, mushroomTypes);

  // 验证必要列
  if (mapping.nameIndex === null) {
    throw new Error('未找到"姓名"列，请检查表头是否包含姓名信息');
  }
  if (mapping.mushroomMap.size === 0) {
    throw new Error('未找到菇类产量列，请检查表头是否包含菇类名称');
  }

  // 3. 解析数据行
  const fallbackDate = `${fallbackYear}-${String(fallbackMonth).padStart(2, '0')}`;

  for (let i = headerInfo.index + 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;

    const name = String(row[mapping.nameIndex] || '').trim();
    if (!name) continue;

    // 匹配员工
    const emp = findEmployeeByName(name, employees);
    if (!emp) {
      result.unmatchedNames.push(name);
      continue;
    }

    // 解析日期
    let date: string | null = null;
    if (mapping.dateIndex !== null && row[mapping.dateIndex] != null) {
      date = parseDateCell(row[mapping.dateIndex], fallbackYear, fallbackMonth);
    }
    // 如果行内无日期，尝试从表头提取（某些模板表头带日期）
    if (!date) {
      date = parseDateCell(headerInfo.row[mapping.dateIndex ?? 0], fallbackYear, fallbackMonth);
    }
    // 最终回退到当前年月的第一天
    if (!date) {
      date = `${fallbackDate}-01`;
    }
    result.parsedDates.add(date);

    // 解析菇类产量
    const mushrooms: Record<string, number> = {};
    mushroomTypes.forEach(mt => { mushrooms[mt.id] = 0; });

    mapping.mushroomMap.forEach((mushroomId, colIndex) => {
      if (colIndex < row.length) {
        mushrooms[mushroomId] = parseNumberCell(row[colIndex]);
      }
    });

    // 解析房间号
    let roomNumber: string | undefined;
    if (mapping.roomNumberIndex !== null && row[mapping.roomNumberIndex] != null) {
      roomNumber = String(row[mapping.roomNumberIndex]).trim();
      if (roomNumber === '') roomNumber = undefined;
    }

    // 解析备注
    let remark: string | undefined;
    if (mapping.remarkIndex !== null && row[mapping.remarkIndex] != null) {
      remark = String(row[mapping.remarkIndex]).trim();
      if (remark === '') remark = undefined;
    }

    result.records.push({
      id: `pw${Date.now()}_${i}`,
      employeeId: emp.id,
      date,
      mushrooms,
      roomNumber,
      remark,
    });
    result.matchedCount++;
  }

  return result;
}

export default function EmployeePiecework() {
  const { employees, pieceworkRecords, setPieceworkRecords, mushroomConfig, numberConfig, attendanceRecords } = useAppData();
  const [year, setYear] = useState(2026);
  const [month, setMonth] = useState(7);
  const [dayInput, setDayInput] = useState('');
  const [dayPickerOpen, setDayPickerOpen] = useState(false);
  const [departmentFilter, setDepartmentFilter] = useState('全部');
  const [nameSearch, setNameSearch] = useState('');
  const debouncedNameSearch = useDebounce(nameSearch, 300);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 展开的员工行
  const [expandedEmployees, setExpandedEmployees] = useState<Set<string>>(new Set());

  // 人员新增功能：已包含的员工ID集合（默认在职员工全部包含）
  const [includedEmployeeIds, setIncludedEmployeeIds] = useState<Set<string>>(() => {
    const stored = localStorage.getItem('piecework_included_employees');
    if (stored) {
      try {
        return new Set(JSON.parse(stored));
      } catch {
        // ignore
      }
    }
    // 默认：包含所有在职员工（离职人员除外）
    return new Set(employees.filter((e) => !e.resignationDate).map((e) => e.id));
  });

  // 持久化 includedEmployeeIds
  useEffect(() => {
    try {
      localStorage.setItem('piecework_included_employees', JSON.stringify(Array.from(includedEmployeeIds)));
    } catch {
      // ignore
    }
  }, [includedEmployeeIds]);

  // 新增人员对话框状态
  const [addPersonDialogOpen, setAddPersonDialogOpen] = useState(false);
  const [batchAddDialogOpen, setBatchAddDialogOpen] = useState(false);
  const [addPersonSearch, setAddPersonSearch] = useState('');
  const [addPersonSelected, setAddPersonSelected] = useState<Set<string>>(new Set());
  const [batchDept, setBatchDept] = useState('');
  const [batchSelected, setBatchSelected] = useState<Set<string>>(new Set());
  // Task4：批量新增维度（部门/班长）+ 班次（'' = 不设置班次，仅加人）
  const [batchDim, setBatchDim] = useState<'department' | 'supervisor'>('department');
  const [batchSupervisor, setBatchSupervisor] = useState('');
  const [batchShift, setBatchShift] = useState<ShiftType | ''>('');

  // 筛选候选人（在职员工，不含已离职）
  const candidateEmployees = useMemo(
    () => employees.filter((e) => !e.resignationDate),
    [employees]
  );

  // 按姓名搜索的候选人（用于单人/多人新增）
  const searchedCandidates = useMemo(() => {
    if (!addPersonSearch.trim()) return candidateEmployees.slice(0, 50);
    const keyword = addPersonSearch.trim();
    return candidateEmployees
      .filter((e) => e.name.includes(keyword) || e.department.includes(keyword))
      .slice(0, 100);
  }, [candidateEmployees, addPersonSearch]);

  // 按维度筛选的候选人（用于批量新增）：部门沿用既有逻辑，班长按 supervisor 过滤
  const batchCandidates = useMemo(() => {
    if (batchDim === 'supervisor') {
      if (!batchSupervisor) return [];
      return candidateEmployees.filter((e) => e.supervisor === batchSupervisor);
    }
    if (!batchDept) return [];
    return candidateEmployees.filter((e) => e.department === batchDept);
  }, [batchDim, batchSupervisor, batchDept, candidateEmployees]);

  const batchDepartments = useMemo(
    () => Array.from(new Set(candidateEmployees.map((e) => e.department))).sort(),
    [candidateEmployees]
  );

  // 班长下拉候选：候选员工的 supervisor 非空去重排序
  const batchSupervisors = useMemo(
    () =>
      Array.from(
        new Set(candidateEmployees.map((e) => e.supervisor).filter((s) => s && s.trim()))
      ).sort(),
    [candidateEmployees]
  );

  // 考勤状态查找表（Task4）：`${employeeId}_${date}` -> status
  const attendanceMap = useMemo(() => {
    const map = new Map<string, AttendanceStatus>();
    attendanceRecords.forEach((a) => {
      map.set(`${a.employeeId}_${a.date}`, a.status);
    });
    return map;
  }, [attendanceRecords]);

  const addPersonToIncluded = useCallback(() => {
    if (addPersonSelected.size === 0) {
      toast.warning('请选择至少一位员工');
      return;
    }
    setIncludedEmployeeIds((prev) => {
      const next = new Set(prev);
      addPersonSelected.forEach((id) => next.add(id));
      return next;
    });
    toast.success(`已添加 ${addPersonSelected.size} 位员工`);
    setAddPersonSelected(new Set());
    setAddPersonSearch('');
    setAddPersonDialogOpen(false);
  }, [addPersonSelected]);

  const removeEmployeeFromList = useCallback((employeeId: string) => {
    setIncludedEmployeeIds((prev) => {
      const next = new Set(prev);
      next.delete(employeeId);
      return next;
    });
    toast.success('已从列表中移除');
  }, []);

  const clearAllIncluded = useCallback(() => {
    setIncludedEmployeeIds(new Set());
    toast.success('已清空人员列表');
  }, []);

  const resetToDefault = useCallback(() => {
    const defaults = new Set(employees.filter((e) => !e.resignationDate).map((e) => e.id));
    setIncludedEmployeeIds(defaults);
    toast.success('已恢复默认（在职员工）');
  }, [employees]);

  const mushroomTypes = useMemo(() => mushroomConfig.types, [mushroomConfig]);

  // 表头显隐设置（仅渲染层；导入/导出/统计逻辑与显隐解耦）
  const { visibility, set: setVisibility } = useColSettings(
    DATA_TYPE_PIECEWORK_COL_VISIBILITY,
    PIECEWORK_DEFAULT_VISIBILITY
  );

  // 统一表头设置弹窗（2026-10-18 需求 二-1：与 HRM 同款交互，本页配置独立存储）
  const [colCfgOpen, setColCfgOpen] = useState(false);

  /** 逐菇类显隐（逐列键缺省回退旧组开关，存量配置零迁移） */
  const visibleMushroomTypes = useMemo(
    () => mushroomTypes.filter((mt) => isMushroomColVisible(visibility, 'mushrooms', mt.id)),
    [mushroomTypes, visibility]
  );

  // 列名映射（task3）：表头 / 面板 label / 导出表头三处同源取名
  const { renames, setRename, resetRenames } = useColRenames(DATA_TYPE_PIECEWORK_COL_RENAMES);
  // 自定义列（task3）：列定义 + 数值表（行键 `${empId}_${日期或月份}`，见架构 §1.4）
  const {
    columns: customCols,
    addColumn,
    renameColumn: renameCustomCol,
    removeColumn: removeCustomCol,
    toggleVisible: toggleCustomColVisible,
  } = useCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS);
  const { values: customValues, setValue: setCustomValue, removeByColId } = useStringMap(
    DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES
  );

  const visibleCustomCols = useMemo(() => customCols.filter((c) => c.visible), [customCols]);

  /** 显示名快捷函数：统一经 getDisplayName 解析（自定义名优先，空/缺 = 默认名） */
  const dispName = useCallback(
    (defaultName: string, colKey: string, mushroomTypeId?: string) =>
      getDisplayName(defaultName, renames, colKey, mushroomTypeId),
    [renames]
  );

  // 删除自定义列时同步清理数值表中以其 id 结尾的键
  const handleDeleteCustomCol = useCallback(
    (id: string) => {
      const col = customCols.find((c) => c.id === id);
      removeCustomCol(id);
      removeByColId(id);
      if (col) toast.success(`已删除列：${col.name}`);
    },
    [customCols, removeCustomCol, removeByColId]
  );

  /** 自定义列已有数据行数（删除前提示） */
  const getCustomColDataCount = useCallback(
    (colId: string) => Object.keys(customValues).filter((k) => k.endsWith(`_${colId}`)).length,
    [customValues]
  );

  /** 统一表头设置保存：显隐/改名/自定义列增删改回写本页持久层 */
  const handleSaveColumnConfig = useCallback(
    (data: {
      visibility: Record<string, boolean>;
      renames: { renameKey: string; name: string; mushroomTypeId?: string }[];
      customAdded: string[];
      customRemoved: string[];
      customRenamed: { id: string; name: string }[];
      customVisibility: { id: string; visible: boolean }[];
    }) => {
      setVisibility(data.visibility);
      data.renames.forEach((r) => setRename(r.renameKey, r.name, r.mushroomTypeId));
      data.customRemoved.forEach((id) => handleDeleteCustomCol(id));
      data.customAdded.forEach((name) => {
        if (addColumn(name)) toast.success(`已新增列：${name}`);
      });
      data.customRenamed.forEach((r) => renameCustomCol(r.id, r.name));
      data.customVisibility.forEach((v) => toggleCustomColVisible(v.id));
    },
    [setVisibility, setRename, handleDeleteCustomCol, addColumn, renameCustomCol, toggleCustomColVisible]
  );

  /** 自定义列单元格取值：未填显示空串（值为字符串，支持汉字） */
  const getCustomCellValue = useCallback(
    (rowKey: string, colId: string): string => {
      const v = customValues[`${rowKey}_${colId}`];
      return v === undefined ? '' : v;
    },
    [customValues]
  );

  /** 自定义列单元格写入：空串/纯空白 = 删除该键（不落存储），否则存原串 */
  const handleCustomCellValue = useCallback(
    (rowKey: string, colId: string, raw: string) => {
      setCustomValue(rowKey, colId, raw);
    },
    [setCustomValue]
  );

  const day = useMemo(() => {
    const trimmed = dayInput.trim();
    if (trimmed === '') return null;
    const num = parseInt(trimmed, 10);
    if (isNaN(num) || num < 1 || num > getDaysInMonth(year, month)) return null;
    return num;
  }, [dayInput, year, month]);

  const isMonthlyMode = day === null;
  const daysInMonth = useMemo(() => getDaysInMonth(year, month), [year, month]);

  const dateStr = useMemo(
    () => day ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : '',
    [year, month, day]
  );

  const monthStr = `${year}-${String(month).padStart(2, '0')}`;

  const departments = useMemo(
    () => ['全部', ...Array.from(new Set(employees.map((e) => e.department)))],
    [employees]
  );

  const filteredEmployees = useMemo(() => {
    let result = employees;
    // 先筛选已包含的员工
    result = result.filter((e) => includedEmployeeIds.has(e.id));
    if (departmentFilter !== '全部') {
      result = result.filter((e) => e.department === departmentFilter);
    }
    if (debouncedNameSearch.trim()) {
      const keyword = debouncedNameSearch.trim();
      result = result.filter((e) => e.name.includes(keyword));
    }
    return result;
  }, [employees, includedEmployeeIds, departmentFilter, debouncedNameSearch]);

  // 构建记录查找表：employeeId_date -> record
  const recordMap = useMemo(() => {
    const map = new Map<string, IPieceworkRecord>();
    pieceworkRecords.forEach((r) => {
      map.set(`${r.employeeId}_${r.date}`, r);
    });
    return map;
  }, [pieceworkRecords]);

  // Task4：批量新增确认（重写原 batchAddToIncluded）
  // 班次为空 → 仅加人（原逻辑）；选定班次且日模式 → 冲突预检 + 单次批量 upsert 当日记录
  const handleBatchAddConfirm = useCallback(async () => {
    if (batchSelected.size === 0) {
      toast.warning('请选择至少一位员工');
      return;
    }

    const selectedIds = Array.from(batchSelected);
    const selectedIdSet = new Set(selectedIds);
    const writeShift = !!batchShift && !!dateStr; // 月模式 dateStr 为空，无法落库，仅加人

    // 1) 冲突预检（P1-1）：选中员工当日 remark 已含相反班次时确认覆盖
    if (writeShift) {
      const conflictNames = selectedIds
        .filter((id) =>
          detectShiftConflict(recordMap.get(`${id}_${dateStr}`)?.remark, batchShift as ShiftType)
        )
        .map((id) => employees.find((e) => e.id === id)?.name || id);
      if (conflictNames.length > 0) {
        const ok = await confirmAction({
          title: '覆盖班次标记',
          description: `以下 ${conflictNames.length} 位员工当日备注已含相反班次，确认覆盖班次标记（保留其他备注文本）？\n${conflictNames.join('、')}`,
          confirmText: '覆盖',
        });
        if (!ok) return; // 取消则终止本次确认，不写记录也不加列表
      }
    }

    // 2) 单次 setPieceworkRecords 批量 upsert（命中走 mergeShiftIntoRemark，未命中 push 当日全 0 空记录）
    if (writeShift) {
      const shift = batchShift as ShiftType;
      setPieceworkRecords((prev) => {
        const next = prev.map((r) =>
          r.date === dateStr && selectedIdSet.has(r.employeeId)
            ? { ...r, remark: mergeShiftIntoRemark(r.remark, shift) }
            : r
        );
        // 当日尚无记录的员工：新建空记录（mushrooms 按 mushroomTypes 全 0，对齐 handleCellChange 键/id 规则）
        const existingIds = new Set(
          prev.filter((r) => r.date === dateStr).map((r) => r.employeeId)
        );
        const ts = Date.now();
        const toAdd: IPieceworkRecord[] = [];
        selectedIds.forEach((id) => {
          if (existingIds.has(id)) return;
          const mushrooms: Record<string, number> = {};
          mushroomTypes.forEach((mt) => { mushrooms[mt.id] = 0; });
          toAdd.push({
            id: `pw${ts}_${id}`,
            employeeId: id,
            date: dateStr,
            mushrooms,
            remark: shift,
          });
        });
        return toAdd.length > 0 ? [...next, ...toAdd] : next;
      });
    }

    // 3) 并入显示列表（既有逻辑）
    setIncludedEmployeeIds((prev) => {
      const next = new Set(prev);
      batchSelected.forEach((id) => next.add(id));
      return next;
    });

    // 4) toast 汇总（P1-2）
    if (writeShift) {
      const newRecordCount = selectedIds.filter((id) => !recordMap.has(`${id}_${dateStr}`)).length;
      const shiftCount = selectedIds.length;
      toast.success(
        `已添加 ${selectedIds.length} 人，其中 ${shiftCount} 人写入${batchShift}备注` +
          (newRecordCount > 0 ? `，${newRecordCount} 人当日无记录已新建` : '')
      );
    } else {
      toast.success(`已批量添加 ${selectedIds.length} 位员工`);
    }

    // 5) 重置并关闭
    setBatchSelected(new Set());
    setBatchDept('');
    setBatchSupervisor('');
    setBatchShift('');
    setBatchAddDialogOpen(false);
  }, [batchSelected, batchShift, dateStr, recordMap, employees, setPieceworkRecords, mushroomTypes]);

  const monthlySummary = useMemo(() => {
    const fullSummary = calcMonthlyPiecework(pieceworkRecords, employees, year, month, mushroomConfig);
    return fullSummary.filter((s) =>
      filteredEmployees.some((e) => e.id === s.employeeId)
    );
  }, [pieceworkRecords, employees, year, month, mushroomConfig, filteredEmployees]);

  const handleCellChange = useCallback((employeeId: string, mushroomTypeId: string, value: number) => {
    setPieceworkRecords((prev) => {
      const key = `${employeeId}_${dateStr}`;
      const existing = prev.find((r) => `${r.employeeId}_${r.date}` === key);
      if (existing) {
        return prev.map((r) =>
          r.id === existing.id
            ? { ...r, mushrooms: { ...r.mushrooms, [mushroomTypeId]: value } }
            : r
        );
      }
      const mushrooms: Record<string, number> = {};
      mushroomTypes.forEach((mt) => { mushrooms[mt.id] = 0; });
      mushrooms[mushroomTypeId] = value;
      const newRecord: IPieceworkRecord = {
        id: `pw${Date.now()}_${employeeId}`,
        employeeId,
        date: dateStr,
        mushrooms,
      };
      return [...prev, newRecord];
    });
  }, [dateStr, mushroomTypes, setPieceworkRecords]);

  // 修改主行房间号（无 roomOutputs 时直接在主行编辑）
  const handleMainRoomNumberChange = useCallback((employeeId: string, roomNumber: string) => {
    setPieceworkRecords((prev) => {
      const key = `${employeeId}_${dateStr}`;
      const existing = prev.find((r) => `${r.employeeId}_${r.date}` === key);
      if (existing) {
        return prev.map((r) =>
          r.id === existing.id ? { ...r, roomNumber } : r
        );
      }
      const mushrooms: Record<string, number> = {};
      mushroomTypes.forEach((mt) => { mushrooms[mt.id] = 0; });
      const newRecord: IPieceworkRecord = {
        id: `pw${Date.now()}_${employeeId}`,
        employeeId,
        date: dateStr,
        mushrooms,
        roomNumber,
      };
      return [...prev, newRecord];
    });
  }, [dateStr, mushroomTypes, setPieceworkRecords]);

  // === 多生育室分产量操作 ===

  // 添加生育室分产量行
  const handleAddRoomOutput = useCallback((employeeId: string) => {
    setPieceworkRecords((prev) => {
      const key = `${employeeId}_${dateStr}`;
      const existing = prev.find((r) => `${r.employeeId}_${r.date}` === key);
      const emptyMushrooms: Record<string, number> = {};
      mushroomTypes.forEach((mt) => { emptyMushrooms[mt.id] = 0; });

      if (existing) {
        const currentRoomOutputs = existing.roomOutputs || [];

        // 首次添加生育室：将主行已有数据迁移到第一个 roomOutput
        if (currentRoomOutputs.length === 0) {
          const migratedMushrooms: Record<string, number> = {};
          mushroomTypes.forEach((mt) => {
            migratedMushrooms[mt.id] = existing.mushrooms[mt.id] || 0;
          });
          const migratedRoomOutput: IRoomOutput = {
            roomNumber: existing.roomNumber || '',
            mushrooms: migratedMushrooms,
          };
          return prev.map((r) =>
            r.id === existing.id
              ? { ...r, roomOutputs: [migratedRoomOutput, { roomNumber: '', mushrooms: { ...emptyMushrooms } }] }
              : r
          );
        }

        // 后续添加：空 roomOutput
        return prev.map((r) =>
          r.id === existing.id
            ? { ...r, roomOutputs: [...currentRoomOutputs, { roomNumber: '', mushrooms: { ...emptyMushrooms } }] }
            : r
        );
      }

      // 记录不存在，自动创建
      const newRecord: IPieceworkRecord = {
        id: `pw${Date.now()}_${employeeId}`,
        employeeId,
        date: dateStr,
        mushrooms: { ...emptyMushrooms },
        roomOutputs: [{ roomNumber: '', mushrooms: { ...emptyMushrooms } }],
      };
      return [...prev, newRecord];
    });
  }, [dateStr, mushroomTypes, setPieceworkRecords]);

  // 删除生育室分产量行
  const handleDeleteRoomOutput = useCallback((employeeId: string, roomIndex: number) => {
    setPieceworkRecords((prev) => {
      const key = `${employeeId}_${dateStr}`;
      const existing = prev.find((r) => `${r.employeeId}_${r.date}` === key);
      if (!existing || !existing.roomOutputs) return prev;

      const remaining = existing.roomOutputs.filter((_, i) => i !== roomIndex);

      // 删除最后一个 roomOutput：将数据迁移回主行
      if (remaining.length === 0) {
        const deleted = existing.roomOutputs[roomIndex];
        return prev.map((r) =>
          r.id === existing.id
            ? {
                ...r,
                mushrooms: { ...deleted.mushrooms },
                roomNumber: deleted.roomNumber,
                roomOutputs: undefined,
              }
            : r
        );
      }

      return prev.map((r) =>
        r.id === existing.id
          ? { ...r, roomOutputs: remaining }
          : r
      );
    });
  }, [dateStr, setPieceworkRecords]);

  // 修改生育室房间号
  const handleRoomNumberChange = useCallback((employeeId: string, roomIndex: number, roomNumber: string) => {
    setPieceworkRecords((prev) => {
      const key = `${employeeId}_${dateStr}`;
      const existing = prev.find((r) => `${r.employeeId}_${r.date}` === key);
      if (!existing || !existing.roomOutputs) return prev;
      return prev.map((r) =>
        r.id === existing.id
          ? {
              ...r,
              roomOutputs: r.roomOutputs!.map((ro, i) =>
                i === roomIndex ? { ...ro, roomNumber } : ro
              ),
            }
          : r
      );
    });
  }, [dateStr, setPieceworkRecords]);

  // 修改生育室分产量中的菇类产量
  const handleRoomOutputCellChange = useCallback((employeeId: string, roomIndex: number, mushroomTypeId: string, value: number) => {
    setPieceworkRecords((prev) => {
      const key = `${employeeId}_${dateStr}`;
      const existing = prev.find((r) => `${r.employeeId}_${r.date}` === key);
      if (!existing || !existing.roomOutputs) return prev;
      return prev.map((r) =>
        r.id === existing.id
          ? {
              ...r,
              roomOutputs: r.roomOutputs!.map((ro, i) =>
                i === roomIndex
                  ? { ...ro, mushrooms: { ...ro.mushrooms, [mushroomTypeId]: value } }
                  : ro
              ),
            }
          : r
      );
    });
  }, [dateStr, setPieceworkRecords]);

  // 切换展开/折叠
  const toggleExpand = useCallback((employeeId: string) => {
    setExpandedEmployees((prev) => {
      const next = new Set(prev);
      if (next.has(employeeId)) {
        next.delete(employeeId);
      } else {
        next.add(employeeId);
      }
      return next;
    });
  }, []);

  // 导出模板
  const handleExportTemplate = useCallback(() => {
    const templateDate = dateStr || monthStr;
    const header = ['序号', '姓名', '部门', '日期', ...mushroomTypes.map((mt) => `${mt.name}(kg)`)];
    const rows = employees.map((emp, idx) => {
      const row = [idx + 1, emp.name, emp.department, templateDate];
      mushroomTypes.forEach(() => row.push(0));
      return row;
    });
    const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '计件模板');
    XLSX.writeFile(wb, `计件导入模板_${templateDate}.xlsx`);
    toast.success('模板已下载');
  }, [employees, dateStr, monthStr, mushroomTypes]);

  // 导入数据（智能识别表头）
  const handleImport = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const data = evt.target?.result;
          const workbook = XLSX.read(data, { type: 'array' });
          const sheet = workbook.Sheets[workbook.SheetNames[0]];
          const rows: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
          if (rows.length < 2) {
            toast.error('文件内容为空');
            return;
          }

          // 使用智能导入
          const importResult = executeSmartImport(
            rows,
            employees,
            mushroomTypes,
            year,
            month
          );

          if (importResult.records.length === 0) {
            if (importResult.unmatchedNames.length > 0) {
              toast.error(`未匹配到员工：${importResult.unmatchedNames.slice(0, 5).join('、')}${importResult.unmatchedNames.length > 5 ? ` 等${importResult.unmatchedNames.length}人` : ''}`);
            } else {
              toast.error('未找到可导入的数据，请检查文件格式');
            }
            if (fileInputRef.current) fileInputRef.current.value = '';
            return;
          }

          setPieceworkRecords((prev) => {
            const filtered = prev.filter(
              (r) => !importResult.records.some((imp) => imp.employeeId === r.employeeId && imp.date === r.date)
            );
            return [...filtered, ...importResult.records];
          });

          // 构建反馈信息
          let msg = `成功导入 ${importResult.matchedCount} 条记录`;
          if (importResult.parsedDates.size > 0) {
            const dates = Array.from(importResult.parsedDates).sort();
            if (dates.length === 1) {
              msg += `，日期：${dates[0]}`;
            } else {
              msg += `，日期范围：${dates[0]} ~ ${dates[dates.length - 1]}`;
            }
          }
          if (importResult.unmatchedNames.length > 0) {
            const uniqueUnmatched = [...new Set(importResult.unmatchedNames)];
            msg += `；未匹配${uniqueUnmatched.length}人：${uniqueUnmatched.slice(0, 3).join('、')}${uniqueUnmatched.length > 3 ? '…' : ''}`;
            toast.warning(msg);
          } else {
            toast.success(msg);
          }
        } catch (err: any) {
          toast.error(`导入失败：${err?.message || '请检查文件格式'}`);
        }
        if (fileInputRef.current) fileInputRef.current.value = '';
      };
      reader.readAsArrayBuffer(file);
    },
    [employees, year, month, setPieceworkRecords, mushroomTypes]
  );

  // 导出数据（矩阵式）
  const handleExportData = useCallback(() => {
    const targetEmployees = filteredEmployees;
    const dim = daysInMonth;
    const allDates = Array.from({ length: dim }, (_, i) => {
      const d = i + 1;
      return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    });
    const dayLabels = allDates.map((_, i) => `${month}.${i + 1}`);

    const recordMapExport = new Map<string, IPieceworkRecord>();
    pieceworkRecords.forEach((r) => {
      recordMapExport.set(`${r.employeeId}_${r.date}`, r);
    });

    const FIXED_COLS = 5;
    const SUMMARY_COLS = mushroomTypes.length + 2;
    const DAILY_COLS_PER_DAY = mushroomTypes.length + 2;

    const row1: (string | null)[] = [];
    const fixedHeaders = ['序号', '姓名', '部门', '入职日期', '离职日期'];
    fixedHeaders.forEach((h) => row1.push(h));
    for (let i = 0; i < SUMMARY_COLS; i++) row1.push(i === 0 ? `${month}.1—${month}.${dim}` : null);
    for (let d = 0; d < dim; d++) {
      for (let i = 0; i < DAILY_COLS_PER_DAY; i++) row1.push(i === 0 ? dayLabels[d] : null);
    }
    row1.push('备注');
    // 自定义列 row1 占位（表头在第 2 行，无需合并）
    for (let i = 0; i < visibleCustomCols.length; i++) row1.push(null);

    const row2: string[] = [];
    fixedHeaders.forEach((h) => row2.push(h));
    // 导出全列（含被隐藏列），表头用当前生效显示名（自定义名优先，task3 D1/D3）
    mushroomTypes.forEach((mt) => row2.push(getDisplayName(`${mt.name}(kg)`, renames, 'mushrooms', mt.id)));
    row2.push(
      getDisplayName('总产量(kg)', renames, 'output'),
      getDisplayName('计件工资(元)', renames, 'wage')
    );
    for (let d = 0; d < dim; d++) {
      mushroomTypes.forEach((mt) => row2.push(getDisplayName(`${mt.name}(kg)`, renames, 'mushrooms', mt.id)));
      row2.push(
        getDisplayName('当日总产量(kg)', renames, 'output'),
        getDisplayName('当日工资(元)', renames, 'wage')
      );
    }
    row2.push('班次信息');
    // 自定义列追加在「班次信息」之后
    visibleCustomCols.forEach((c) => row2.push(c.name));

    const dataRows = targetEmployees.map((emp, idx) => {
      const row: (string | number)[] = [];
      row.push(idx + 1, emp.name, emp.department, emp.hireDate, emp.resignationDate || '');

      const empRecords = allDates
        .map((date) => recordMapExport.get(`${emp.id}_${date}`))
        .filter(Boolean) as IPieceworkRecord[];

      // 月汇总：优先合并 roomOutputs，否则用 mushrooms
      const totals: Record<string, number> = {};
      mushroomTypes.forEach((mt) => { totals[mt.id] = 0; });
      empRecords.forEach((r) => {
        if (r.roomOutputs && r.roomOutputs.length > 0) {
          r.roomOutputs.forEach((ro) => {
            mushroomTypes.forEach((mt) => {
              totals[mt.id] += ro.mushrooms[mt.id] || 0;
            });
          });
        } else {
          mushroomTypes.forEach((mt) => {
            totals[mt.id] += r.mushrooms[mt.id] || 0;
          });
        }
      });
      mushroomTypes.forEach((mt) => {
        totals[mt.id] = Number(totals[mt.id].toFixed(2));
      });
      mushroomTypes.forEach((mt) => row.push(totals[mt.id]));
      row.push(calcDailyOutput(totals));
      row.push(calcDailyWage(totals, mushroomConfig));

      for (const date of allDates) {
        const rec = recordMapExport.get(`${emp.id}_${date}`);
        if (rec) {
          // 优先使用 roomOutputs 合并
          const dayMushrooms = (rec.roomOutputs && rec.roomOutputs.length > 0)
            ? mergeRoomOutputs(rec.roomOutputs, mushroomTypes)
            : rec.mushrooms;
          mushroomTypes.forEach((mt) => row.push(dayMushrooms[mt.id] || 0));
          row.push(calcDailyOutput(dayMushrooms));
          row.push(calcDailyWage(dayMushrooms, mushroomConfig));
        } else {
          for (let i = 0; i < DAILY_COLS_PER_DAY; i++) row.push(0);
        }
      }
      const remarkSet = new Set<string>();
      empRecords.forEach((r) => {
        if (r.remark && r.remark.trim()) remarkSet.add(r.remark.trim());
      });
      row.push(remarkSet.size > 0 ? Array.from(remarkSet).join('；') : '');

      // 自定义列数值：月行键优先 -> 缺失则当月全部日行键求和 -> 仍无则空串
      // （值可能为文本：只累加可 parseFloat 的数字，整列无可解析数字时输出空串）
      visibleCustomCols.forEach((c) => {
        const monthVal = customValues[`${emp.id}_${monthStr}_${c.id}`];
        if (monthVal !== undefined) {
          row.push(monthVal);
          return;
        }
        let sum = 0;
        let hasAny = false;
        for (const date of allDates) {
          const dayVal = customValues[`${emp.id}_${date}_${c.id}`];
          if (dayVal === undefined) continue;
          const n = parseFloat(dayVal);
          if (Number.isFinite(n)) {
            hasAny = true;
            sum += n;
          }
        }
        row.push(hasAny ? Number(sum.toFixed(2)) : '');
      });
      return row;
    });

    const ws = XLSX.utils.aoa_to_sheet([row1, row2, ...dataRows]);

    const merges: XLSX.Range[] = [];
    merges.push({ s: { r: 0, c: FIXED_COLS }, e: { r: 0, c: FIXED_COLS + SUMMARY_COLS - 1 } });
    for (let d = 0; d < dim; d++) {
      const startCol = FIXED_COLS + SUMMARY_COLS + d * DAILY_COLS_PER_DAY;
      merges.push({ s: { r: 0, c: startCol }, e: { r: 0, c: startCol + DAILY_COLS_PER_DAY - 1 } });
    }
    const remarkColIdx = FIXED_COLS + SUMMARY_COLS + dim * DAILY_COLS_PER_DAY;
    merges.push({ s: { r: 0, c: remarkColIdx }, e: { r: 1, c: remarkColIdx } });
    ws['!merges'] = merges;

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '员工产能计件');
    XLSX.writeFile(wb, `员工产能计件_${year}年${month}月.xlsx`);
    toast.success('数据已导出');
  }, [filteredEmployees, pieceworkRecords, year, month, daysInMonth, mushroomConfig, mushroomTypes, renames, visibleCustomCols, customValues, monthStr]);

  const dayGrid = useMemo(() => {
    const allDays = Array.from({ length: daysInMonth }, (_, i) => i + 1);
    return groupDaysByWeek(allDays);
  }, [daysInMonth]);

  const today = new Date();
  const isToday = (d: number) =>
    today.getFullYear() === year && today.getMonth() + 1 === month && today.getDate() === d;

  const getDayRecord = useCallback((employeeId: string): IPieceworkRecord | null => {
    return recordMap.get(`${employeeId}_${dateStr}`) || null;
  }, [recordMap, dateStr]);

  // 动态列数：序号+姓名（锁定）+ 部门/班次/房间号(仅日模式)/菇类组/产量/工资 + 自定义列 按显隐累计
  const colCount =
    2 +
    (visibility.department ? 1 : 0) +
    (visibility.shift ? 1 : 0) +
    (isMonthlyMode ? 0 : visibility.roomNumber ? 1 : 0) +
    visibleMushroomTypes.length +
    (visibility.output ? 1 : 0) +
    (visibility.wage ? 1 : 0) +
    visibleCustomCols.length;

  /** 生成生育室号下拉选项：pairs 显示为「库房号-生育室号」，singleRooms 显示为「生育室号」 */
  const roomOptions = useMemo(() => {
    const options: { value: string; label: string }[] = [];
    const seen = new Set<string>();

    // 优先使用 pairs（显示为 库房号-生育室号）
    numberConfig.pairs.forEach((p) => {
      if (!seen.has(p.roomNumber)) {
        seen.add(p.roomNumber);
        options.push({
          value: p.roomNumber,
          label: `${p.warehouseNumber}-${p.roomNumber}`,
        });
      }
    });

    // 再添加 singleRooms（显示为生育室号本身）
    numberConfig.singleRooms.forEach((r) => {
      if (!seen.has(r)) {
        seen.add(r);
        options.push({
          value: r,
          label: r,
        });
      }
    });

    // 兼容旧数据：如果 pairs 和 singleRooms 都为空，回退到 roomNumbers
    if (options.length === 0) {
      numberConfig.roomNumbers.forEach((r) => {
        if (!seen.has(r)) {
          seen.add(r);
          options.push({
            value: r,
            label: r,
          });
        }
      });
    }

    return options;
  }, [numberConfig]);

  return (
    <div className="flex flex-col h-full p-4 gap-3 overflow-hidden">
      {/* 工具栏 - 固定不滚动 */}
      <div className="shrink-0 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
            <SelectTrigger className="w-[160px] h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {departments.map((d) => (
                <SelectItem key={d} value={d}>{d}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
            <input
              type="text"
              value={nameSearch}
              onChange={(e) => setNameSearch(e.target.value)}
              placeholder="搜索姓名..."
              className="pl-7 pr-3 h-8 w-[140px] text-xs border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <Select value={String(year)} onValueChange={(v) => { setYear(Number(v)); setDayInput(''); }}>
            <SelectTrigger className="w-[80px] h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {YEAR_OPTIONS.map((y) => <SelectItem key={y} value={String(y)}>{y}年</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={String(month)} onValueChange={(v) => { setMonth(Number(v)); setDayInput(''); }}>
            <SelectTrigger className="w-[70px] h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {MONTH_OPTIONS.map((m) => <SelectItem key={m} value={String(m)}>{m}月</SelectItem>)}
            </SelectContent>
          </Select>

          <Popover open={dayPickerOpen} onOpenChange={setDayPickerOpen}>
            <PopoverTrigger asChild>
              <button className="flex items-center gap-1 h-8 px-2.5 text-xs border rounded-md bg-background hover:bg-accent transition-colors min-w-[120px]">
                <CalendarDays className="size-3.5 text-muted-foreground shrink-0" />
                <span className={day ? 'text-foreground' : 'text-muted-foreground'}>
                  {day ? `${day}日` : '选择日期(可选)'}
                </span>
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-3" align="start">
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">
                  {year}年{month}月 — 点击选择日期
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {dayGrid.flat().map((d) => (
                    <button
                      key={d}
                      onClick={() => { setDayInput(String(d)); setDayPickerOpen(false); }}
                      className={`w-8 h-8 text-xs rounded flex items-center justify-center transition-colors ${d === day ? 'bg-primary text-primary-foreground font-medium' : isToday(d) ? 'bg-primary/10 text-primary font-medium hover:bg-primary/20' : 'hover:bg-muted text-foreground'}`}
                    >{d}</button>
                  ))}
                </div>
                <div className="flex items-center gap-2 pt-1 border-t border-border">
                  <input
                    type="number"
                    min={1} max={daysInMonth}
                    placeholder={`输入日期(1-${daysInMonth})`}
                    value={dayInput}
                    onChange={(e) => setDayInput(e.target.value)}
                    className="flex-1 h-7 px-2 text-xs border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                    onKeyDown={(e) => { if (e.key === 'Enter') setDayPickerOpen(false); }}
                  />
                  <button
                    onClick={() => { setDayInput(''); setDayPickerOpen(false); }}
                    className="px-2 h-7 text-xs border rounded-md hover:bg-muted transition-colors whitespace-nowrap"
                  >清除</button>
                </div>
              </div>
            </PopoverContent>
          </Popover>

          <span className={`text-xs px-2 py-0.5 rounded ${isMonthlyMode ? 'bg-info/10 text-info border border-info/25' : 'bg-success/10 text-success border border-success/25'}`}>
            {isMonthlyMode ? `${year}年${month}月汇总` : `${dateStr}`}
          </span>

          {/* 已包含人员统计 */}
          <span className="text-xs px-2 py-0.5 rounded bg-primary/10 text-primary border border-primary/25">
            已包含 {includedEmployeeIds.size} 人
          </span>

          <div className="flex-1" />

          {/* 新增人员按钮 */}
          <Dialog open={addPersonDialogOpen} onOpenChange={setAddPersonDialogOpen}>
            <DialogTrigger asChild>
              <button className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-primary bg-primary text-primary-foreground hover:bg-primary/90 transition-colors">
                <UserPlus className="size-3.5" />新增人员
              </button>
            </DialogTrigger>
            <DialogContent className="max-w-[720px] max-h-[80vh] flex flex-col">
              <DialogHeader>
                <DialogTitle>新增人员（单人/多人）</DialogTitle>
              </DialogHeader>
              <div className="flex flex-col gap-3 py-2 flex-1 overflow-hidden">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
                  <Input
                    placeholder="输入姓名或部门搜索（离职人员除外）"
                    value={addPersonSearch}
                    onChange={(e) => setAddPersonSearch(e.target.value)}
                    className="pl-9"
                    autoFocus
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>共 {searchedCandidates.length} 位候选人</span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setAddPersonSelected(new Set(searchedCandidates.map((e) => e.id)))}
                      className="text-primary hover:underline"
                    >全选</button>
                    <button
                      onClick={() => setAddPersonSelected(new Set())}
                      className="text-muted-foreground hover:underline"
                    >清空</button>
                  </div>
                </div>
                <div className="flex-1 overflow-auto border rounded-md">
                  <div className="divide-y">
                    {searchedCandidates.length === 0 ? (
                      <div className="p-6 text-center text-sm text-muted-foreground">
                        未找到匹配的员工
                      </div>
                    ) : (
                      searchedCandidates.map((emp) => (
                        <label
                          key={emp.id}
                          className={`flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-muted/50 transition-colors ${addPersonSelected.has(emp.id) ? 'bg-primary/5' : ''}`}
                        >
                          <Checkbox
                            checked={addPersonSelected.has(emp.id)}
                            onCheckedChange={(checked) => {
                              setAddPersonSelected((prev) => {
                                const next = new Set(prev);
                                if (checked) next.add(emp.id);
                                else next.delete(emp.id);
                                return next;
                              });
                            }}
                          />
                          <div className="flex-1">
                            <span className="text-sm font-medium">{emp.name}</span>
                            <span className="ml-2 text-xs text-muted-foreground">{emp.department}</span>
                          </div>
                          {includedEmployeeIds.has(emp.id) && (
                            <span className="text-2xs px-1.5 py-0.5 rounded bg-success/10 text-success border border-success/25">已包含</span>
                          )}
                        </label>
                      ))
                    )}
                  </div>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => { setAddPersonDialogOpen(false); setAddPersonSelected(new Set()); setAddPersonSearch(''); }}>
                  取消
                </Button>
                <Button onClick={addPersonToIncluded} disabled={addPersonSelected.size === 0}>
                  添加选中 ({addPersonSelected.size})
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* 批量新增按钮 */}
          <Dialog open={batchAddDialogOpen} onOpenChange={setBatchAddDialogOpen}>
            <DialogTrigger asChild>
              <button className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors">
                <Users className="size-3.5" />批量新增
              </button>
            </DialogTrigger>
            <DialogContent className="max-w-[720px] max-h-[80vh] flex flex-col">
              <DialogHeader>
                <DialogTitle>批量新增（{batchDim === 'department' ? '按部门' : '按班长'}）</DialogTitle>
              </DialogHeader>
              <div className="flex flex-col gap-3 py-2 flex-1 overflow-hidden">
                {/* 维度切换（P0-1）：切换时重置下拉与勾选 */}
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">维度：</span>
                  <div className="flex border rounded-md overflow-hidden">
                    <button
                      onClick={() => {
                        setBatchDim('department');
                        setBatchDept('');
                        setBatchSupervisor('');
                        setBatchSelected(new Set());
                      }}
                      className={`px-3 py-1 text-xs transition-colors ${batchDim === 'department' ? 'bg-primary text-primary-foreground font-medium' : 'bg-background hover:bg-accent'}`}
                    >按部门</button>
                    <button
                      onClick={() => {
                        setBatchDim('supervisor');
                        setBatchDept('');
                        setBatchSupervisor('');
                        setBatchSelected(new Set());
                      }}
                      className={`px-3 py-1 text-xs transition-colors ${batchDim === 'supervisor' ? 'bg-primary text-primary-foreground font-medium' : 'bg-background hover:bg-accent'}`}
                    >按班长</button>
                  </div>
                </div>
                {/* 部门/班长下拉（数据源随维度切换） */}
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">
                    {batchDim === 'department' ? '选择部门：' : '选择班长：'}
                  </span>
                  {batchDim === 'department' ? (
                    <Select value={batchDept} onValueChange={(v) => { setBatchDept(v); setBatchSelected(new Set()); }}>
                      <SelectTrigger className="flex-1">
                        <SelectValue placeholder="选择部门" />
                      </SelectTrigger>
                      <SelectContent>
                        {batchDepartments.map((d) => (
                          <SelectItem key={d} value={d}>{d}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Select value={batchSupervisor} onValueChange={(v) => { setBatchSupervisor(v); setBatchSelected(new Set()); }}>
                      <SelectTrigger className="flex-1">
                        <SelectValue placeholder="选择班长" />
                      </SelectTrigger>
                      <SelectContent>
                        {batchSupervisors.map((s) => (
                          <SelectItem key={s} value={s}>{s}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
                {/* 班次下拉（P0-2）：动态取自 SHIFT_TYPES；月模式禁用（dateStr 为空无法落库，Q4） */}
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">班次：</span>
                  <Select
                    value={batchShift || 'none'}
                    onValueChange={(v) => setBatchShift(v === 'none' ? '' : (v as ShiftType))}
                    disabled={isMonthlyMode}
                  >
                    <SelectTrigger className="flex-1">
                      <SelectValue placeholder="不设置（仅加人）" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">不设置</SelectItem>
                      {SHIFT_TYPES.map((s) => (
                        <SelectItem key={s} value={s}>{s}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {isMonthlyMode && (
                  <div className="text-xs text-muted-foreground -mt-1">
                    当前为月汇总模式，无法写入班次备注；切换到日模式后可选择班次。
                  </div>
                )}
                {batchCandidates.length > 0 && (
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {batchDim === 'department' ? '部门' : '班组'}「{batchDim === 'department' ? batchDept : batchSupervisor}」共 {batchCandidates.length} 位员工
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setBatchSelected(new Set(batchCandidates.map((e) => e.id)))}
                        className="text-primary hover:underline"
                      >全选</button>
                      <button
                        onClick={() => setBatchSelected(new Set())}
                        className="text-muted-foreground hover:underline"
                      >清空</button>
                    </div>
                  </div>
                )}
                <div className="flex-1 overflow-auto border rounded-md">
                  {batchCandidates.length === 0 ? (
                    <div className="p-6 text-center text-sm text-muted-foreground">
                      {batchDim === 'department' ? '请先选择部门' : '请先选择班长'}
                    </div>
                  ) : (
                    <div className="divide-y">
                      {batchCandidates.map((emp) => {
                        // P1-3：候选行显示当日考勤符号（仅日模式有 dateStr）
                        const attStatus = dateStr ? (attendanceMap.get(`${emp.id}_${dateStr}`) ?? null) : null;
                        const attCfg = attStatus ? ATTENDANCE_STATUS_CONFIG[attStatus] : null;
                        return (
                          <label
                            key={emp.id}
                            className={`flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-muted/50 transition-colors ${batchSelected.has(emp.id) ? 'bg-primary/5' : ''}`}
                          >
                            <Checkbox
                              checked={batchSelected.has(emp.id)}
                              onCheckedChange={(checked) => {
                                setBatchSelected((prev) => {
                                  const next = new Set(prev);
                                  if (checked) next.add(emp.id);
                                  else next.delete(emp.id);
                                  return next;
                                });
                              }}
                            />
                            <span className="text-sm font-medium flex-1">{emp.name}</span>
                            {attCfg && (
                              <span
                                className="inline-flex items-center justify-center size-4 rounded-full text-2xs font-medium shrink-0"
                                style={{ color: attCfg.color, backgroundColor: attCfg.bgColor }}
                                title={`当日考勤：${attCfg.label}`}
                              >
                                {attCfg.symbol}
                              </span>
                            )}
                            {includedEmployeeIds.has(emp.id) && (
                              <span className="text-2xs px-1.5 py-0.5 rounded bg-success/10 text-success border border-success/25">已包含</span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => { setBatchAddDialogOpen(false); setBatchSelected(new Set()); setBatchDept(''); setBatchSupervisor(''); setBatchShift(''); }}>
                  取消
                </Button>
                <Button onClick={handleBatchAddConfirm} disabled={batchSelected.size === 0}>
                  添加选中 ({batchSelected.size})
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* 人员列表管理 */}
          <Popover>
            <PopoverTrigger asChild>
              <button className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors">
                <Filter className="size-3.5" />人员管理
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-3" align="end">
              <div className="space-y-3">
                <div className="text-sm font-medium">人员列表管理</div>
                <div className="text-xs text-muted-foreground">
                  当前已包含 <span className="text-primary font-semibold">{includedEmployeeIds.size}</span> 位员工
                </div>
                <div className="flex flex-col gap-1.5">
                  <Button variant="outline" size="sm" onClick={resetToDefault} className="w-full">
                    恢复默认（在职员工）
                  </Button>
                  <Button variant="outline" size="sm" onClick={clearAllIncluded} className="w-full">
                    清空列表
                  </Button>
                </div>
                {filteredEmployees.length > 0 && (
                  <div className="border-t pt-2">
                    <div className="text-xs text-muted-foreground mb-1">当前显示人员（{filteredEmployees.length}）：</div>
                    <div className="max-h-32 overflow-auto space-y-1">
                      {filteredEmployees.slice(0, 20).map((emp) => (
                        <div key={emp.id} className="flex items-center justify-between text-xs">
                          <span>{emp.name}</span>
                          <button
                            onClick={() => removeEmployeeFromList(emp.id)}
                            className="text-destructive hover:text-destructive"
                          >
                            <X className="size-3" />
                          </button>
                        </div>
                      ))}
                      {filteredEmployees.length > 20 && (
                        <div className="text-xs text-muted-foreground">...共 {filteredEmployees.length} 人</div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </PopoverContent>
          </Popover>

          <button
            onClick={handleExportTemplate}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
          ><FileSpreadsheet className="size-3.5" />导出模板</button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
          ><Upload className="size-3.5" />导入数据</button>
          <input type="file" ref={fileInputRef} accept=".xlsx,.xls" className="hidden" onChange={handleImport} />
          <button
            onClick={handleExportData}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
          ><Download className="size-3.5" />导出数据</button>

          {/* 统一表头设置（2026-10-18 二-1：HRM 同款弹窗；序号/姓名为锁定列不入面板，配置仅本页独立存储） */}
          <PieceworkColumnConfigDialog
            open={colCfgOpen}
            onOpenChange={setColCfgOpen}
            groups={[
              {
                title: '基础列',
                items: [
                  {
                    key: 'department',
                    label: dispName('部门', 'department'),
                    renameKey: 'department',
                    renamed: dispName('部门', 'department') !== '部门',
                  },
                  {
                    key: 'shift',
                    label: dispName('班次', 'shift'),
                    renameKey: 'shift',
                    renamed: dispName('班次', 'shift') !== '班次',
                  },
                  {
                    key: 'roomNumber',
                    label: dispName('生育室房间号', 'roomNumber'),
                    renameKey: 'roomNumber',
                    renamed: dispName('生育室房间号', 'roomNumber') !== '生育室房间号',
                    hint: '仅日模式显示',
                  },
                ],
              },
              {
                title: '菇类产量',
                items: mushroomTypes.map((mt) => {
                  const def = `${mt.name}(kg)`;
                  const label = dispName(def, 'mushrooms', mt.id);
                  return {
                    key: 'mushrooms',
                    label,
                    renameKey: 'mushrooms',
                    mushroomTypeId: mt.id,
                    renamed: label !== def,
                  };
                }),
              },
              {
                title: '汇总列',
                items: [
                  (() => {
                    const def = isMonthlyMode ? `${month}月产量(kg)` : '当日产量(kg)';
                    const label = dispName(def, 'output');
                    return { key: 'output', label, renameKey: 'output', renamed: label !== def };
                  })(),
                  (() => {
                    const def = isMonthlyMode ? `${month}月工资(元)` : '当日工资(元)';
                    const label = dispName(def, 'wage');
                    return { key: 'wage', label, renameKey: 'wage', renamed: label !== def };
                  })(),
                ],
              },
            ]}
            visibility={visibility}
            customColumns={customCols}
            getCustomColDataCount={getCustomColDataCount}
            onResetNames={resetRenames}
            addPlaceholder="列名，如加班补助"
            onSave={handleSaveColumnConfig}
          />
        </div>
      </div>

      {/* 表格 */}
      <div className="flex-1 border rounded-md overflow-hidden flex flex-col">
        <div className="overflow-auto flex-1">
          <table className="w-full caption-bottom text-sm border-collapse">
            <TableHeader>
              <TableRow className="bg-card">
                <TableHead className="sticky top-0 left-0 z-30 bg-card w-12 text-center border-r border-border">序号</TableHead>
                <TableHead className="sticky top-0 left-12 z-30 bg-card min-w-[80px] text-center border-r border-border">姓名</TableHead>
                {visibility.department && (
                  <TableHead className="sticky top-0 z-20 bg-card min-w-[80px] text-center">{dispName('部门', 'department')}</TableHead>
                )}
                {visibility.shift && (
                  <TableHead className="sticky top-0 z-20 bg-card min-w-[100px] text-center">{dispName('班次', 'shift')}</TableHead>
                )}
                {!isMonthlyMode && visibility.roomNumber && (
                  <TableHead className="sticky top-0 z-20 bg-card min-w-[120px] text-center">{dispName('生育室房间号', 'roomNumber')}</TableHead>
                )}
                {visibleMushroomTypes.map((mt) => (
                  <TableHead key={mt.id} className="sticky top-0 z-20 bg-card min-w-[100px] text-center">{dispName(`${mt.name}(kg)`, 'mushrooms', mt.id)}</TableHead>
                ))}
                {visibility.output && (
                  <TableHead className="sticky top-0 z-20 bg-card min-w-[120px] text-center">
                    {dispName(isMonthlyMode ? `${month}月产量(kg)` : '当日产量(kg)', 'output')}
                  </TableHead>
                )}
                {visibility.wage && (
                  <TableHead className="sticky top-0 z-20 bg-card min-w-[120px] text-center">
                    {dispName(isMonthlyMode ? `${month}月工资(元)` : '当日工资(元)', 'wage')}
                  </TableHead>
                )}
                {/* 自定义列表头（追加在汇总列之后） */}
                {visibleCustomCols.map((c) => (
                  <TableHead key={c.id} className="sticky top-0 z-20 bg-card min-w-[90px] text-center">{c.name}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {isMonthlyMode ? (
                monthlySummary.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={colCount} className="text-center text-muted-foreground py-12">
                      暂无 {year}年{month}月 的计件数据
                    </TableCell>
                  </TableRow>
                ) : (
                  monthlySummary.map((s, idx) => (
                    <TableRow key={s.employeeId} className="group">
                      <TableCell className="sticky left-0 z-10 bg-card text-center border-r border-border group-hover:bg-muted/50">{idx + 1}</TableCell>
                      <TableCell className="sticky left-12 z-10 bg-card font-medium text-center border-r border-border group-hover:bg-muted/50">{s.name}</TableCell>
                      {visibility.department && (
                        <TableCell className="text-center">{s.department}</TableCell>
                      )}
                      {visibility.shift && (
                        <TableCell className="text-center text-xs text-muted-foreground">{s.remark || '-'}</TableCell>
                      )}
                      {visibleMushroomTypes.map((mt) => (
                        <TableCell key={mt.id} className="text-center">{s.totals[mt.id] || 0}</TableCell>
                      ))}
                      {visibility.output && (
                        <TableCell className="text-center font-medium">{s.totalOutput}</TableCell>
                      )}
                      {visibility.wage && (
                        <TableCell className="text-center font-medium text-success">{s.totalWage}</TableCell>
                      )}
                      {/* 自定义列（月模式行键 `${empId}_${yyyy-MM}`） */}
                      {visibleCustomCols.map((c) => (
                        <TableCell key={c.id} className="text-center">
                          <input
                            type="text"
                            inputMode="text"
                            value={getCustomCellValue(`${s.employeeId}_${monthStr}`, c.id)}
                            onChange={(e) => handleCustomCellValue(`${s.employeeId}_${monthStr}`, c.id, e.target.value)}
                            className="w-20 px-2 py-1 text-xs border rounded bg-background focus:outline-none focus:ring-1 focus:ring-ring text-center"
                          />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                )
              ) : (
                filteredEmployees.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={colCount} className="text-center text-muted-foreground py-12">
                      暂无匹配的人员
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredEmployees.flatMap((emp, idx) => {
                    const record = getDayRecord(emp.id);
                    const roomOutputs = record?.roomOutputs || [];
                    const hasRoomOutputs = roomOutputs.length > 0;
                    const isExpanded = expandedEmployees.has(emp.id);

                    // 合并产量
                    const totalMushrooms = hasRoomOutputs
                      ? mergeRoomOutputs(roomOutputs, mushroomTypes)
                      : (record?.mushrooms || {});

                    const output = calcDailyOutput(totalMushrooms);
                    const wage = calcDailyWage(totalMushrooms, mushroomConfig);
                    const hasAnyValue = mushroomTypes.some((mt) => (totalMushrooms[mt.id] || 0) > 0);
                    const remark = record?.remark || '';

                    // Task4 S3：未出勤行联动（仅日模式，月模式 dateStr 为空必为 null）
                    // locked = 当日考勤 ∈ {调休, 请假, 缺勤}；只锁 UI 不动数据（P0-6）
                    const attStatus = attendanceMap.get(`${emp.id}_${dateStr}`) ?? null;
                    const locked = attStatus !== null && NOT_PRESENT_STATUSES.includes(attStatus);
                    const attCfg = attStatus ? ATTENDANCE_STATUS_CONFIG[attStatus] : null;
                    // 统一输入样式：locked 时灰底禁用，正常时保持既有样式
                    const dis = locked
                      ? {
                          disabled: true as const,
                          className: 'w-20 px-2 py-1 text-xs border rounded bg-muted text-muted-foreground cursor-not-allowed text-center',
                        }
                      : {
                          disabled: false as const,
                          className: 'w-20 px-2 py-1 text-xs border rounded bg-background focus:outline-none focus:ring-1 focus:ring-ring text-center',
                        };

                    const rows = [
                      <TableRow key={emp.id} className={`group cursor-pointer ${locked ? 'bg-muted' : 'hover:bg-muted/30'}`} onClick={() => toggleExpand(emp.id)}>
                        <TableCell className={`sticky left-0 z-10 text-center border-r border-border ${locked ? 'bg-muted' : 'bg-card group-hover:bg-muted/50'}`}>{idx + 1}</TableCell>
                        <TableCell className={`sticky left-12 z-10 font-medium text-center border-r border-border ${locked ? 'bg-muted' : 'bg-card group-hover:bg-muted/50'}`}>
                          <div className="flex items-center gap-1 justify-center">
                            {isExpanded ? <ChevronDown className="size-3 text-muted-foreground" /> : <ChevronRight className="size-3 text-muted-foreground" />}
                            <span className={locked ? 'text-destructive' : ''}>{emp.name}</span>
                            {locked && attCfg && (
                              <span
                                className="inline-flex items-center justify-center size-4 rounded-full text-2xs font-medium shrink-0"
                                style={{ color: attCfg.color, backgroundColor: attCfg.bgColor }}
                                title={`当日考勤：${attCfg.label}`}
                              >
                                {attCfg.symbol}
                              </span>
                            )}
                          </div>
                        </TableCell>
                        {visibility.department && (
                          <TableCell className="text-center">{emp.department}</TableCell>
                        )}
                        {visibility.shift && (
                          <TableCell className="text-center text-xs text-muted-foreground">
                            {remark ? (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-info/10 text-info border border-info/25 whitespace-nowrap">
                                {remark}
                              </span>
                            ) : '-'}
                          </TableCell>
                        )}
                        {visibility.roomNumber && (
                          <TableCell className="text-center">
                            {hasRoomOutputs ? (
                              <span className="inline-flex items-center gap-1">
                                {roomOutputs.map((ro, ri) => (
                                  <span key={ri} className="inline-flex items-center px-1.5 py-0.5 rounded text-2xs bg-info/10 text-info border border-info/25">
                                    {ro.roomNumber || '未填'}
                                  </span>
                                ))}
                              </span>
                            ) : (
                              <Combobox
                                options={roomOptions}
                                value={record?.roomNumber || ''}
                                onValueChange={(v) => handleMainRoomNumberChange(emp.id, v)}
                                placeholder="房间号"
                                searchPlaceholder="搜索生育室号..."
                                triggerClassName="w-36 h-7 text-xs"
                                allowCustom
                                disabled={locked}
                              />
                            )}
                          </TableCell>
                        )}
                        {visibleMushroomTypes.map((mt) => (
                          <TableCell key={mt.id} className="text-center">
                            {hasRoomOutputs ? (
                              <span className="text-muted-foreground">{totalMushrooms[mt.id] || 0}</span>
                            ) : (
                              <input
                                type="number"
                                min="0" step="0.1"
                                value={totalMushrooms[mt.id] || 0}
                                onChange={(e) => handleCellChange(emp.id, mt.id, Number(e.target.value))}
                                onKeyDown={(e) => handleCellKeyDown(e, (val) => handleCellChange(emp.id, mt.id, Number(val)))}
                                onClick={(e) => e.stopPropagation()}
                                {...dis}
                              />
                            )}
                          </TableCell>
                        ))}
                        {visibility.output && (
                          <TableCell className="text-center font-medium">{output}</TableCell>
                        )}
                        {visibility.wage && (
                          <TableCell className={`text-center font-medium ${hasAnyValue ? 'text-success' : 'text-muted-foreground'}`}>{wage}</TableCell>
                        )}
                        {/* 自定义列（日模式行键 `${empId}_${yyyy-MM-dd}`，与月模式两套数值隔离） */}
                        {visibleCustomCols.map((c) => (
                          <TableCell key={c.id} className="text-center">
                            <input
                              type="text"
                              inputMode="text"
                              value={getCustomCellValue(`${emp.id}_${dateStr}`, c.id)}
                              onChange={(e) => handleCustomCellValue(`${emp.id}_${dateStr}`, c.id, e.target.value)}
                              onKeyDown={(e) => handleCellKeyDown(e, (val) => handleCustomCellValue(`${emp.id}_${dateStr}`, c.id, val))}
                              onClick={(e) => e.stopPropagation()}
                              {...dis}
                            />
                          </TableCell>
                        ))}
                      </TableRow>,
                    ];

                    // 展开行：显示各生育室分产量
                    if (isExpanded) {
                      if (hasRoomOutputs) {
                        roomOutputs.forEach((ro, ri) => {
                          rows.push(
                            <TableRow key={`${emp.id}_room_${ri}`} className={locked ? 'bg-muted' : 'bg-info/5'}>
                              <TableCell className={`sticky left-0 z-10 text-center border-r border-border ${locked ? 'bg-muted' : 'bg-info/5'}`}></TableCell>
                              <TableCell className={`sticky left-12 z-10 text-center border-r border-border text-xs text-muted-foreground ${locked ? 'bg-muted' : 'bg-info/5'}`}>
                                {ri === 0 ? '└ 生育室' : '└'}
                              </TableCell>
                              <TableCell className="text-center"></TableCell>
                              <TableCell className="text-center"></TableCell>
                              <TableCell className="text-center">
                                <div className={`flex items-center justify-center gap-1 ${locked ? 'opacity-60' : ''}`}>
                                  <Combobox
                                    options={roomOptions}
                                    value={ro.roomNumber || ''}
                                    onValueChange={(v) => handleRoomNumberChange(emp.id, ri, v)}
                                    placeholder="房间号"
                                    searchPlaceholder="搜索生育室号..."
                                    triggerClassName="w-28 h-7 text-xs"
                                    allowCustom
                                    disabled={locked}
                                  />
                                  <button
                                    onClick={() => handleDeleteRoomOutput(emp.id, ri)}
                                    disabled={locked}
                                    className={`p-1 transition-colors ${locked ? 'text-muted-foreground cursor-not-allowed' : 'text-muted-foreground hover:text-destructive'}`}
                                    title={locked ? '未出勤员工不可编辑' : '删除此生育室'}
                                  >
                                    <Trash2 className="size-3" />
                                  </button>
                                </div>
                              </TableCell>
                              {mushroomTypes.map((mt) => (
                                <TableCell key={mt.id}>
                                  <input
                                    type="number"
                                    min="0" step="0.1"
                                    value={ro.mushrooms[mt.id] || 0}
                                    onChange={(e) => handleRoomOutputCellChange(emp.id, ri, mt.id, Number(e.target.value))}
                                    onKeyDown={(e) => handleCellKeyDown(e, (val) => handleRoomOutputCellChange(emp.id, ri, mt.id, Number(val)))}
                                    {...dis}
                                  />
                                </TableCell>
                              ))}
                              <TableCell className="text-center text-xs text-muted-foreground">{calcDailyOutput(ro.mushrooms)}</TableCell>
                              <TableCell className="text-center text-xs text-muted-foreground">{calcDailyWage(ro.mushrooms, mushroomConfig)}</TableCell>
                            </TableRow>
                          );
                        });
                      }
                      // 添加生育室按钮行
                      rows.push(
                        <TableRow key={`${emp.id}_add`} className="bg-info/5">
                          <TableCell colSpan={colCount} className="text-center py-1">
                            <div className="flex items-center justify-center gap-2">
                              {!hasRoomOutputs && (
                                <span className="text-xs text-muted-foreground">
                                  员工可在多个生育室采菇，点击按钮分房间记录产量
                                </span>
                              )}
                              <button
                                onClick={() => handleAddRoomOutput(emp.id)}
                                disabled={locked}
                                className={`inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-md border transition-colors ${locked ? 'border-dashed border-border text-muted-foreground cursor-not-allowed opacity-60' : 'border-dashed border-info/25 text-info hover:bg-info/10'}`}
                              >
                                <Plus className="size-3" />添加生育室
                              </button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    }

                    return rows;
                  })
                )
              )}
            </TableBody>
          </table>
        </div>
      </div>
    </div>
  );
}
