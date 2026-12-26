import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  Users,
  Building2,
  Plus,
  Settings2,
  Download,
  Upload,
  Pencil,
  Trash2,
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  XCircle,
  SortAsc,
  ScanLine,
  QrCode,
  FileSpreadsheet,
  UserPlus,
  Sparkles,
  CalendarDays,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader, PageHeaderMoreMenu } from '@/components/layout/PageHeader';
import { Input } from '@/components/ui/input';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import { useDebounce } from '@/hooks/useDebounce';
import { useEmployeeData } from '@/hooks/useEmployeeData';
import { type IEmployee } from '@/data/personnel';
import {
  filterEmployees,
  paginateEmployees,
  maskIdCard,
  maskBankAccount,
  getDepartmentList,
  addDepartments,
  transferEmployeeToTalentById,
  UNASSIGNED_DEPARTMENT,
  type EmployeeFilters,
} from '@/data/hrmService';
import {
  type ColumnConfig,
  default as ColumnConfigDialog,
} from '@/components/hrm/ColumnConfigDialog';
import EmployeeEditDialog from '@/components/hrm/EmployeeEditDialog';
import DepartmentManageDialog from '@/components/hrm/DepartmentManageDialog';
import EmployeeSortDialog from '@/components/hrm/EmployeeSortDialog';
import PersonStatusRecognitionDialog from '@/components/hrm/PersonStatusRecognitionDialog';
import PersonInfoRecognitionDialog from '@/components/hrm/PersonInfoRecognitionDialog';
import SmartBatchAddDialog from '@/components/hrm/SmartBatchAddDialog';
import PersonRegisterListDialog from '@/components/hrm/PersonRegisterListDialog';
import { sortHrmEmployees } from '@/data/hrmSort';
import { STANDARD_EMPLOYEE_COLUMNS } from '@/data/standardEmployeeColumns';
import { formatDateYmd, todayYmd } from '@/lib/dateFormat';
import {
  PLACEHOLDER_PHONE,
  PLACEHOLDER_ID_CARD,
  isBlankOrPlaceholder,
  isPlaceholderValue,
} from '@/services/personStatusParser';
import { computeMonthlyStats, formatRate, currentMonth } from '@/data/hrmMonthlyStats';
import ImportModeDialog from '@/components/hrm/ImportModeDialog';
import ExportColumnsDialog, {
  type ExportColumnMode,
} from '@/components/ExportColumnsDialog';
import {
  HRM_EMPLOYEE_COLUMNS_KEY,
  loadHrmColumns,
  saveHrmColumns,
} from '@/data/hrmColumns';
import {
  importFromExcelFile,
  exportToExcel,
  downloadExcelTemplate,
  getAllColumnHeaders,
  type ImportMode,
  type ImportResult,
} from '@/services/hrmExcelService';
import { exportEmployeeReport } from '@/services/employeeReportExport';

const TALENT_EXTRA_COLUMNS = new Set([
  'department',
  'position',
  'hireDate',
  'bankAccount',
  'emergencyContact',
  'emergencyPhone',
]);

/**
 * 默认列 = 全局标准列（2026-10-18：与各生产部「人员信息」共用同一份定义，
 * 保证两个模块的表头设置项、顺序、必填完全一致）。
 */
const DEFAULT_COLUMNS: ColumnConfig[] = STANDARD_EMPLOYEE_COLUMNS;

export default function EmployeeManagement() {
  const { employees, stats, addEmployee, updateEmployee, deleteEmployee, refresh } = useEmployeeData();

  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebounce(searchInput, 300);
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [hireStartDate, setHireStartDate] = useState('');
  const [hireEndDate, setHireEndDate] = useState('');
  const [registerStartDate, setRegisterStartDate] = useState('');
  const [registerEndDate, setRegisterEndDate] = useState('');

  const [filters, setFilters] = useState<EmployeeFilters>({
    department: 'all',
    searchNames: [],
    hireStartDate: '',
    hireEndDate: '',
    registerStartDate: '',
    registerEndDate: '',
  });

  // 2026-10-19：取消分页，改为竖向滚动展示全部筛选结果（表头固定）
  /**
   * 表头配置（2026-10-17：改为持久化）
   *
   * 旧行为：只存在组件 state，刷新回默认。现初始化时从 localStorage 读，
   * 保存时写回（user 作用域 + 纳入备份同步）。
   */
  const [columnConfigs, setColumnConfigs] = useState<ColumnConfig[]>(() =>
    loadHrmColumns(HRM_EMPLOYEE_COLUMNS_KEY, DEFAULT_COLUMNS)
  );
  const [colConfigOpen, setColConfigOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);

  /**
   * 表头设置保存：先落库再更新 state（落库失败不影响本页使用）
   *
   * 传 DEFAULT_COLUMNS 是为了 required 做「差分写入」：
   * 只有用户手动改过必填的列才写库，没改过的列保持跟随后续默认升级。
   */
  const handleSaveColumns = useCallback((cols: ColumnConfig[]) => {
    setColumnConfigs(cols);
    saveHrmColumns(HRM_EMPLOYEE_COLUMNS_KEY, cols, DEFAULT_COLUMNS);
  }, []);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [statusRecogOpen, setStatusRecogOpen] = useState(false);
  const [infoRecogOpen, setInfoRecogOpen] = useState(false);
  /** 智能批量新增（2026-10-19：按「部门：姓名 电话 身份证」模板解析并自动归档） */
  const [batchAddOpen, setBatchAddOpen] = useState(false);
  /** 月度统计所选月份（yyyy-mm，空 = 当月） */
  const [statMonth, setStatMonth] = useState<string>(() => currentMonth());
  const [registerListOpen, setRegisterListOpen] = useState(false);

  /**
   * 部门候选（2026-10-17：可自定义/新增）
   * 内置默认 + 用户自定义 + 员工档案中出现的部门；导入/新增/编辑后刷新本列表。
   */
  const [departments, setDepartments] = useState<string[]>(() => getDepartmentList());
  const [deptManageOpen, setDeptManageOpen] = useState(false);
  /**
   * 排序版本号（2026-10-17 新增）
   * 部门顺序 / 部门内人员顺序都存在 localStorage，不是 React state；
   * 排序弹窗保存后靠自增该值触发 filteredData 重新计算。
   */
  const [sortVersion, setSortVersion] = useState(0);
  const [sortDialogOpen, setSortDialogOpen] = useState(false);
  const bumpSortVersion = useCallback(() => setSortVersion((v) => v + 1), []);

  /** 重读部门候选（新增部门、导入员工后调用） */
  const refreshDepartments = useCallback(() => {
    setDepartments(getDepartmentList());
  }, []);

  /**
   * 隐藏文件输入（常驻挂载）
   *
   * 2026-10-17 修复：旧写法用 `{fileInputOpen && <input ref={el => el && el.click()}>}`，
   * 内联 ref 回调在**每次 re-render** 时都会被重新调用（React 先以 null 再以元素调用），
   * 于是每次渲染都执行一次 el.click() → 原生文件选择框不间断弹出（导入后数据刷新触发
   * re-render，弹窗就停不下来）；且隐藏 input 收不到 mouseDown，
   * `onMouseDown={() => setFileInputOpen(false)}` 从不触发，元素永远不卸载。
   * 现改为常驻挂载 + 稳定 ref，仅在用户点「导入」时点一次。
   */
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);

  /**
   * 部门分布（2026-10-17：改为展示**全部**部门，不再截断 4 个 + "+N"）
   * 空部门归入「未分配」，可点击筛选。
   */
  const departmentDistribution = useMemo(() => {
    const map = new Map<string, number>();
    employees.forEach((emp) => {
      const dept = (emp.department || '').trim() || UNASSIGNED_DEPARTMENT;
      map.set(dept, (map.get(dept) || 0) + 1);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [employees]);

  /** 未分配部门人数（>0 时才在筛选下拉里出现「未分配」选项） */
  const unassignedCount = useMemo(
    () => departmentDistribution.find(([d]) => d === UNASSIGNED_DEPARTMENT)?.[1] || 0,
    [departmentDistribution]
  );

  /**
   * 点击部门分布中的部门 → 立即筛选该部门人员（2026-10-17 新增）
   *   - 点已选中的部门 = 取消筛选，回到全部；
   *   - 同步筛选下拉的值，避免「卡片显示已筛、下拉显示全部」的不一致；
   *   - 保留其余已应用的筛选条件（搜索/日期），只改部门。
   */
  const handleDeptChipClick = useCallback(
    (dept: string) => {
      const next = filters.department === dept ? 'all' : dept;
      setDepartmentFilter(next);
      setFilters((prev) => ({ ...prev, department: next }));
    },
    [filters.department]
  );

  /**
   * 月度人员流动统计（2026-10-19 新增）
   * 只依赖入职/离职日期，纯计算；selectedMonth 变化时自动重算。
   */
  const monthlyStats = useMemo(
    () => computeMonthlyStats(employees, statMonth),
    [employees, statMonth]
  );

  const visibleColumns = useMemo(
    () => columnConfigs.filter((c) => c.visible),
    [columnConfigs]
  );

  /**
   * 自定义表头（表头设置里新增的列）
   * 编辑弹窗据此渲染填写区；含已隐藏的列，避免隐藏后无法编辑/丢值。
   */
  const customColumns = useMemo(
    () => columnConfigs.filter((c) => c.isCustom),
    [columnConfigs]
  );

  const effectiveSearchNames = useMemo(() => {
    const debouncedNames = debouncedSearch
      ? debouncedSearch.split(/[,，\s]+/).map((n) => n.trim()).filter(Boolean)
      : [];
    const explicitNames = filters.searchNames || [];
    return [...new Set([...debouncedNames, ...explicitNames])];
  }, [debouncedSearch, filters.searchNames]);

  /**
   * 列表数据 = 筛选 → 按部门自动排序
   *
   * 2026-10-17 需求：人员按部门自动排序
   *   - 部门先后 = 「部门管理」里自定义的部门顺序
   *   - 部门内先后 = 「人员排序」里自定义的人员名单顺序，名单外的人追加在本部门末尾
   * 排序在读配置的时间点完成（配置存 localStorage），故依赖 sortVersion 触发重算。
   */
  const filteredData = useMemo(
    () =>
      sortHrmEmployees(
        filterEmployees(employees, {
          ...filters,
          searchNames: effectiveSearchNames,
        })
      ),
    [employees, filters, effectiveSearchNames, sortVersion]
  );


  const handleApplyFilter = useCallback(() => {
    const names = searchInput
      .split(/[,，\s]+/)
      .map((n) => n.trim())
      .filter(Boolean);
    setFilters({
      department: departmentFilter,
      searchNames: names,
      hireStartDate,
      hireEndDate,
      registerStartDate,
      registerEndDate,
    });
  }, [searchInput, departmentFilter, hireStartDate, hireEndDate, registerStartDate, registerEndDate]);

  const handleResetFilter = useCallback(() => {
    setSearchInput('');
    setDepartmentFilter('all');
    setHireStartDate('');
    setHireEndDate('');
    setRegisterStartDate('');
    setRegisterEndDate('');
    setFilters({ department: 'all', searchNames: [], hireStartDate: '', hireEndDate: '', registerStartDate: '', registerEndDate: '' });
  }, []);

  const handleStatCardClick = useCallback(
    (type: 'total' | 'active' | 'resigned') => {
      if (type === 'total') {
        refresh();
        toast.success('数据已刷新');
      }
    },
    [refresh]
  );

  const handleAdd = useCallback(() => {
    setEditingId(null);
    setDialogOpen(true);
  }, []);

  const handleEdit = useCallback(
    (empId: string) => {
      const emp = employees.find((e) => e.id === empId);
      if (!emp) return;
      setEditingId(emp.id);
      setDialogOpen(true);
    },
    [employees]
  );

  const handleSave = useCallback(
    (data: Omit<IEmployee, 'id'>, id: string | null) => {
      if (id) {
        updateEmployee(id, data);
        toast.success('员工信息已更新');
      } else {
        addEmployee(data);
        toast.success('员工已添加');
      }
      // 员工部门可能触发部门候选新增（saveEmployees 已自动登记）
      refreshDepartments();
      setDialogOpen(false);
    },
    [addEmployee, updateEmployee, refreshDepartments]
  );

  const handleDelete = useCallback((id: string, name: string) => {
    setDeleteTarget({ id, name });
    setDeleteConfirmOpen(true);
  }, []);

  const confirmDelete = useCallback(() => {
    if (!deleteTarget) return;
    deleteEmployee(deleteTarget.id);
    toast.success(`「${deleteTarget.name}」已删除`);
    setDeleteConfirmOpen(false);
    setDeleteTarget(null);
  }, [deleteTarget, deleteEmployee]);

  /** 批量选择 */
  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const confirmBatchDelete = useCallback(() => {
    let count = 0;
    selectedIds.forEach((id) => {
      deleteEmployee(id);
      count++;
    });
    toast.success(`已删除 ${count} 名员工`);
    setBatchDeleteOpen(false);
    setSelectedIds(new Set());
  }, [selectedIds, deleteEmployee]);

  /** 统计某列已有数据的行数（用于表头删除前提示） */
  const getColumnDataCount = useCallback((key: string): number => {
    return employees.filter((emp) => {
      if (key.startsWith('custom_')) {
        const v = (emp as any).customValues?.[key];
        return v !== undefined && v !== null && String(v).trim() !== '';
      }
      const v = (emp as any)[key];
      return v !== undefined && v !== null && String(v).trim() !== '';
    }).length;
  }, [employees]);

  /**
   * 应用人员状态识别结果（2026-10-19 强化）
   *
   * - 入职：有日期就写入职日期并清空离职日期；档案里查无此人且勾选了「新增」
   *   → 直接建档：姓名 + 入职日期 + 11 位 * 的电话 + 18 位 * 的身份证（占位，后续补齐）
   * - 离职 / 脱岗：都写入离职日期（脱岗按离职处理，用户 2026-10-19 确认）
   *   日期优先级：行内/日报日期 → 今天（本地时区，不再用 UTC 兜底）
   * - 请假 / 在岗：不改档案
   */
  const handleApplyStatusUpdates = useCallback(
    (
      updates: { employeeId: string; name?: string; status: string; date?: string; create?: boolean }[]
    ) => {
      let updated = 0;
      let created = 0;
      const transferred: string[] = [];
      for (const u of updates) {
        if (u.create && u.name) {
          addEmployee({
            name: u.name,
            gender: '男',
            phone: PLACEHOLDER_PHONE,
            idCard: PLACEHOLDER_ID_CARD,
            age: 18,
            department: '',
            position: '',
            supervisor: '',
            hireDate: u.date || todayYmd(),
            education: '高中',
            address: '',
            householdAddress: '',
            bankAccount: '',
            bankName: '',
            emergencyContact: '',
            emergencyPhone: '',
            isRegularEmployee: false,
            regularizationDate: '',
            resignationProcessStatus: '未办理',
            attendanceMachineStatus: '未录入',
            clockInStart: '08:00',
            clockInEnd: '16:00',
            remarks: '',
            customValues: {},
          });
          created++;
          continue;
        }
        const emp = employees.find((e) => e.id === u.employeeId);
        if (!emp) continue;
        const patch: Partial<IEmployee> = {};
        if (u.status === '入职') {
          patch.hireDate = u.date || emp.hireDate;
          patch.resignationDate = '';
          patch.absenceDate = '';
        } else if (u.status === '离职' || u.status === '脱岗') {
          const resignDate = u.date || todayYmd();
          patch.resignationDate = resignDate;
          patch.resignationProcessStatus = '未办理';
          // 2026-10-23：仅「脱岗」写脱岗日期（= 离职日期）；普通离职只留离职日期
          patch.absenceDate = u.status === '脱岗' ? resignDate : '';
        }
        if (Object.keys(patch).length === 0) continue;
        updateEmployee(emp.id, patch);
        updated++;

        // 2026-10-22：识别为离职/脱岗 → 立即标记离职并退回意向人才库，
        // 不再需要打开编辑窗二次保存（旧实现只写离职日期，人员仍留在员工库）
        if (u.status === '离职' || u.status === '脱岗') {
          if (transferEmployeeToTalentById(emp.id, patch.resignationDate)) {
            transferred.push(emp.name);
          }
        }
      }
      refresh();
      refreshDepartments();
      const parts: string[] = [];
      if (updated > 0) parts.push(`更新 ${updated} 名`);
      if (created > 0) parts.push(`新增 ${created} 名（电话/身份证为占位符，请补齐）`);
      if (transferred.length > 0) {
        parts.push(`${transferred.length} 名已离职并退回人才库（${transferred.join('、')}）`);
      }
      if (parts.length > 0) toast.success(parts.join('，'));
    },
    [employees, updateEmployee, addEmployee, refresh, refreshDepartments]
  );

  /**
   * 应用「人员信息识别」结果（2026-10-19 新增）
   *
   * - 已建档：只补空字段（电话 / 身份证），绝不覆盖已有内容；
   *   身份证补全时顺带用身份证重算性别与年龄
   * - 未建档：新增，电话/身份证缺就留空，其余取员工档案默认口径
   */
  const handleApplyPersonInfo = useCallback(
    (payload: {
      existing: { employeeId: string; name: string; phone: string; idCard: string; gender?: '男' | '女'; age?: number }[];
      created: { name: string; phone: string; idCard: string; gender: '男' | '女'; age: number }[];
    }) => {
      for (const item of payload.existing) {
        const emp = employees.find((e) => e.id === item.employeeId);
        if (!emp) continue;
        const patch: Partial<IEmployee> = {};
        // 只补空字段，已有内容不动
        // 2026-10-20：`***********` 占位值也算「没有内容」，否则状态识别建档后
        // 识别到的真实电话/身份证永远补不进来（占位星号是 truthy，旧判断会跳过）
        if (item.phone && isBlankOrPlaceholder(emp.phone)) patch.phone = item.phone;
        if (item.idCard && isBlankOrPlaceholder(emp.idCard)) {
          patch.idCard = item.idCard;
          if (item.gender) patch.gender = item.gender;
          if (item.age !== undefined) patch.age = item.age;
        }
        if (Object.keys(patch).length === 0) continue;
        updateEmployee(emp.id, patch);
      }
      for (const item of payload.created) {
        addEmployee({
          name: item.name,
          gender: item.gender,
          phone: item.phone,
          idCard: item.idCard,
          age: item.age,
          department: '',
          position: '',
          supervisor: '',
          hireDate: '',
          education: '高中',
          address: '',
          householdAddress: '',
          bankAccount: '',
          bankName: '',
          emergencyContact: '',
          emergencyPhone: '',
          isRegularEmployee: false,
          regularizationDate: '',
          resignationProcessStatus: '未办理',
          attendanceMachineStatus: '未录入',
          clockInStart: '08:00',
          clockInEnd: '16:00',
          remarks: '',
          customValues: {},
        });
      }
      refresh();
      refreshDepartments();
    },
    [employees, updateEmployee, addEmployee, refresh, refreshDepartments]
  );

  /**
   * 应用「智能批量新增」结果（2026-10-19 新增）
   *
   * - 新增：按模板里的部门自动归档；部门若在已知列表里没有 → 自动登记
   * - 已存在：只补空字段（电话 / 身份证 / 部门），不覆盖已有内容
   */
  const handleSmartBatchApply = useCallback(
    (payload: {
      created: { name: string; phone: string; idCard: string; department: string; gender: '男' | '女'; age: number }[];
      updated: { id: string; name: string; phone: string; idCard: string; department: string; gender?: '男' | '女'; age?: number }[];
      newDepartments: string[];
    }) => {
      // 1) 模板里的新部门 → 自动登记（与「导入表单涵盖的部门自动新增」同口径）
      if (payload.newDepartments.length > 0) {
        const added = addDepartments(payload.newDepartments);
        if (added.length > 0) toast.info(`已自动新增部门：${added.join('、')}`);
      }

      // 2) 已存在 → 只补空字段
      for (const item of payload.updated) {
        const emp = employees.find((e) => e.id === item.id);
        if (!emp) continue;
        const patch: Partial<IEmployee> = {};
        // 2026-10-20：`***********` 占位值也算「没有内容」，否则状态识别建档后
        // 识别到的真实电话/身份证永远补不进来（占位星号是 truthy，旧判断会跳过）
        if (item.phone && isBlankOrPlaceholder(emp.phone)) patch.phone = item.phone;
        if (item.idCard && isBlankOrPlaceholder(emp.idCard)) {
          patch.idCard = item.idCard;
          if (item.gender) patch.gender = item.gender;
          if (item.age !== undefined) patch.age = item.age;
        }
        if (item.department && !emp.department) patch.department = item.department;
        if (Object.keys(patch).length === 0) continue;
        updateEmployee(emp.id, patch);
      }

      // 3) 新增 → 归档到对应部门
      for (const item of payload.created) {
        addEmployee({
          name: item.name,
          gender: item.gender,
          phone: item.phone,
          idCard: item.idCard,
          age: item.age,
          department: item.department,
          position: '',
          supervisor: '',
          hireDate: '',
          education: '高中',
          address: '',
          householdAddress: '',
          bankAccount: '',
          bankName: '',
          emergencyContact: '',
          emergencyPhone: '',
          isRegularEmployee: false,
          regularizationDate: '',
          resignationProcessStatus: '未办理',
          attendanceMachineStatus: '未录入',
          clockInStart: '08:00',
          clockInEnd: '16:00',
          remarks: '',
          customValues: {},
        });
      }
      refresh();
      refreshDepartments();
    },
    [employees, updateEmployee, addEmployee, refresh, refreshDepartments]
  );

  /**
   * 导出（2026-10-17：改为可选择表头）
   * mode='visible' → 只导出当前展示的列（按用户排序/改名）
   * mode='all'     → 导出该模块支持的全部列（原有行为）
   */
  const handleExportConfirm = useCallback(
    (mode: ExportColumnMode) => {
      try {
        const result = exportToExcel(filteredData, 'employee', {
          // 2026-10-20：用户拍板「导出时身份证号码需正常显示」——
          // 脱敏会打断「导出→改→导入」闭环（掩码身份证匹配不到原记录），故导出产出明文。
          useMasked: false,
          columns:
            mode === 'visible'
              ? visibleColumns.map((c) => ({ key: c.key, label: c.label }))
              : undefined,
          // 全部表头 = 内置全量列 + 自定义列（含被隐藏的自定义列），追加在末尾
          customColumns:
            mode === 'all'
              ? customColumns.map((c) => ({ key: c.key, label: c.label }))
              : undefined,
        });
        toast.success(`导出成功（${result.columnCount} 列）`);
        if (result.skippedKeys.length > 0) {
          toast.info(`${result.skippedKeys.length} 列配置异常，已跳过`);
        }
      } catch (e: any) {
        toast.error(e?.message || '导出失败');
      }
    },
    [filteredData, visibleColumns, customColumns]
  );

  /**
   * 汇报文件导出（2026-10-18）
   * 一个工作簿三子表：人员明细表 / 间接生产员工明细表 / 人员统计-透视表
   *
   * 口径与预览表同源：
   *   - 人员顺序：部门管理顺序 + 部门内人员排序（sortHrmEmployees）
   *   - 表头：当前展示的列（表头设置的显隐 / 顺序 / 列名）
   *   - 部门排序：部门管理顺序
   * 默认文件名：在职人员名单{月}月{日}日 更新.xlsx
   */
  const handleExportReport = useCallback(async () => {
    try {
      const r = await exportEmployeeReport(employees, visibleColumns);
      toast.success(
        `已导出 ${r.fileName}（在职 ${r.total} 人：直接生产 ${r.direct} 人 / 间接生产 ${r.indirect} 人，${r.columnCount} 列）`
      );
    } catch (e: any) {
      toast.error(e?.message || '汇报文件导出失败');
    }
  }, [employees, visibleColumns]);

  const handleImportClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);
  const handleFileChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const file = files[0];
      setImportFile(file);
      setImportFileName(file.name);
      setImportDialogOpen(true);
    }
    e.target.value = '';
  }, []);

  const handleImportConfirm = useCallback(async (mode: ImportMode) => {
    if (!importFile) return;
    try {
      const result: ImportResult = await importFromExcelFile(importFile, 'employee', mode, {
        // 表头设置里新增的自定义列：Excel 里有同名列时自动识别并写入 customValues
        customColumns: customColumns.map((c) => ({ key: c.key, label: c.label })),
      });
      refresh();
      // 导入表格中涵盖的部门已由 saveEmployees 自动登记，这里刷新候选供筛选使用
      refreshDepartments();
      if (result.errors.length > 0) {
        toast.error(`导入完成，但有 ${result.errors.length} 个错误`);
      } else {
        toast.success(
          `导入成功：新增 ${result.added} 条，更新 ${result.updated} 条`
        );
      }
      if (result.customColumns && result.customColumns.length > 0) {
        toast.info(`已识别自定义列：${result.customColumns.join('、')}`);
      }
      if (result.failed > 0) {
        toast.error(`${result.failed} 条记录解析失败`);
      }
    } catch (e: any) {
      toast.error(e?.message || '导入失败');
    }
  }, [importFile, refresh, refreshDepartments, customColumns]);

  const handleDownloadTemplate = useCallback(() => {
    // 模板末尾带上自定义列，填完可直接导入回填
    downloadExcelTemplate('employee', {
      customColumns: customColumns.map((c) => ({ key: c.key, label: c.label })),
    });
    toast.success('模板已下载');
  }, [customColumns]);

  const currentData = filteredData;

  const toggleSelectAll = useCallback(() => {
    const allOnPage = currentData.map((e) => e.id);
    const allSelected = allOnPage.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        allOnPage.forEach((id) => next.delete(id));
      } else {
        allOnPage.forEach((id) => next.add(id));
      }
      return next;
    });
  }, [currentData, selectedIds]);

  const renderCellContent = (emp: IEmployee, key: string, index: number) => {
    switch (key) {
      case 'index':
        return index + 1;
      case 'name':
        return (
          <button
            className="text-primary hover:underline cursor-pointer font-medium"
            onClick={() => handleEdit(emp.id)}
          >
            {emp.name}
          </button>
        );
      case 'gender':
        return emp.gender;
      case 'department':
        return emp.department || '-';
      case 'position':
        return emp.position || '-';
      case 'phone':
        // 2026-10-20：占位星号（状态识别建档、尚未补录）→ 明确提示「待补录」，
        // 不再显示一串星号让用户以为已经识别到了内容
        if (isPlaceholderValue(emp.phone)) {
          return <span className="text-warning text-xs">待补录</span>;
        }
        return emp.phone || '-';
      case 'idCard':
        if (isPlaceholderValue(emp.idCard)) {
          return <span className="text-warning text-xs">待补录</span>;
        }
        return maskIdCard(emp.idCard);
      case 'age':
        return emp.age || '-';
      case 'hireDate':
        // 统一 yyyy-mm-dd（兼容历史数据里的 Excel 序列号 / 斜杠 / 中文日期）
        return formatDateYmd(emp.hireDate) || '-';
      case 'supervisor':
        return emp.supervisor || '-';
      case 'bankAccount':
        return maskBankAccount(emp.bankAccount);
      case 'bankName':
        return emp.bankName || '-';
      case 'isRegularEmployee':
        return emp.isRegularEmployee ? (
          <span className="inline-flex items-center text-success">
            <CheckCircle2 className="size-3.5 mr-1" />
            是
          </span>
        ) : (
          <span className="inline-flex items-center text-muted-foreground">
            <XCircle className="size-3.5 mr-1" />
            否
          </span>
        );
      case 'regularizationDate':
        return emp.regularizationDate ? (
          <span className="text-success">{formatDateYmd(emp.regularizationDate)}</span>
        ) : (
          '-'
        );
      case 'resignationDate':
        return formatDateYmd(emp.resignationDate) || '-';
      case 'resignationProcessStatus':
        return emp.resignationDate ? (
          <span
            className={
              emp.resignationProcessStatus === '已办理'
                ? 'text-success'
                : emp.resignationProcessStatus === '办理中'
                  ? 'text-warning'
                  : 'text-muted-foreground'
            }
          >
            {emp.resignationProcessStatus}
          </span>
        ) : (
          '-'
        );
      case 'attendanceMachineStatus':
        return (
          <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-2xs font-medium ${
            emp.attendanceMachineStatus === '已录入'
              ? 'bg-success/10 text-success'
              : 'bg-warning/10 text-warning'
          }`}>
            {emp.attendanceMachineStatus || '未录入'}
          </span>
        );
      case 'clockInStart':
        return emp.clockInStart || '-';
      case 'clockInEnd':
        return emp.clockInEnd || '-';
      default:
        // 自定义表头（isCustom 列）取值来自 employee.customValues
        return (emp.customValues || {})[key] || '-';
    }
  };

  const renderHeader = (col: ColumnConfig) => {
    const base = 'text-xs font-medium whitespace-nowrap px-3 py-2 text-left sticky top-0 z-20';
    if (col.disabled) {
      return <th className={`${base} bg-card`}>{col.label}</th>;
    }
    const isTalentExtra = TALENT_EXTRA_COLUMNS.has(col.key);
    if (col.required) {
      return (
        <th className={`${base} bg-destructive/10`}>
          <span className="bg-destructive/15 text-destructive px-2 py-0.5 rounded">
            {col.label}
          </span>
        </th>
      );
    }
    if (isTalentExtra) {
      return (
        <th className={`${base} bg-success/10`}>
          <span className="bg-success/15 text-success px-2 py-0.5 rounded">
            {col.label}
          </span>
        </th>
      );
    }
    return (
      <th className={`${base} bg-card`}>
        <span className="text-foreground">{col.label}</span>
      </th>
    );
  };

  const renderCell = (emp: IEmployee, col: ColumnConfig, index: number) => {
    const val = renderCellContent(emp, col.key, index);
    if (col.key === 'index') {
      return <td className="px-3 py-2 text-sm text-center">{val}</td>;
    }
    if (col.key === 'idCard' || col.key === 'bankAccount') {
      return <td className="px-3 py-2 text-sm font-mono">{val}</td>;
    }
    return <td className="px-3 py-2 text-sm">{val}</td>;
  };

  return (
    <div className="flex flex-col h-full bg-background">
      <PageHeader
        title="员工管理"
        subtitle="HRM 人事管理模块 · 管理企业在职员工信息"
        tone="brand"
        toolbarLeft={selectedIds.size > 0 ? (
          <div className="flex items-center gap-2">
            <Button variant="destructive" onClick={() => setBatchDeleteOpen(true)} className="gap-1.5">
              <Trash2 className="size-4" />
              批量删除 ({selectedIds.size})
            </Button>
            <Button variant="outline" onClick={clearSelection} className="gap-1.5">
              取消选择
            </Button>
          </div>
        ) : undefined}
        primary={(
          <Button onClick={handleAdd} className="gap-1.5">
            <Plus className="size-4" />
            新增员工
          </Button>
        )}
        secondary={(
          <>
            <Button variant="outline" onClick={() => setColConfigOpen(true)} className="gap-1.5">
              <Settings2 className="size-4" />
              表头设置
            </Button>
            <Button variant="outline" onClick={handleExportReport} className="gap-1.5">
              <FileSpreadsheet className="size-4" />
              汇报文件
            </Button>
            <Button variant="outline" onClick={() => setStatusRecogOpen(true)} className="gap-1.5">
              <ScanLine className="size-4" />
              状态识别
            </Button>
          </>
        )}
        more={(
          <PageHeaderMoreMenu
            items={[
              {
                key: 'export',
                label: '导出',
                icon: <Download className="size-4" />,
                onSelect: () => setExportDialogOpen(true),
              },
              {
                key: 'import',
                label: '导入',
                icon: <Upload className="size-4" />,
                onSelect: handleImportClick,
              },
              {
                key: 'info-recog',
                label: '信息识别',
                icon: <UserPlus className="size-4" />,
                onSelect: () => setInfoRecogOpen(true),
              },
              {
                key: 'smart-batch',
                label: '智能批量新增',
                icon: <Sparkles className="size-4" />,
                onSelect: () => setBatchAddOpen(true),
              },
              {
                key: 'register',
                label: '扫码登记',
                icon: <QrCode className="size-4" />,
                onSelect: () => setRegisterListOpen(true),
              },
            ]}
          />
        )}
      />

      {/* 统计卡片 */}
      <div className="shrink-0 px-6 py-4 bg-card">
        {/* 2026-11-29：随窗口宽度自动调整列数/尺寸（窄窗口单列，宽窗口并排） */}
        <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(260px,1fr))]">
          {/* 在职员工总人数 */}
          <button
            onClick={() => handleStatCardClick('total')}
            className="relative overflow-hidden p-4 rounded-xl bg-gradient-to-br from-info to-info text-white shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200 cursor-pointer group min-w-0"
          >
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <div className="flex items-center justify-center w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-white/20 backdrop-blur-sm shrink-0">
                <Users className="size-5 sm:size-6" />
              </div>
              <div className="text-left min-w-0">
                <div className="text-sm text-white/80 truncate">在职员工总人数</div>
                <div className="text-2xl sm:text-3xl font-bold tabular-nums">{stats.active}</div>
              </div>
            </div>
            <RefreshCw className="absolute top-3 right-3 size-4 text-white/60 opacity-0 group-hover:opacity-100 transition-opacity" />
          </button>

          {/* 部门分布 */}
          <div className="relative overflow-hidden p-4 rounded-xl bg-gradient-to-br from-primary to-primary text-white shadow-sm min-w-0">
            <div className="flex items-center gap-3 sm:gap-4 mb-2 min-w-0">
              <div className="flex items-center justify-center w-10 h-10 sm:w-12 sm:h-12 rounded-full bg-white/20 backdrop-blur-sm shrink-0">
                <Building2 className="size-5 sm:size-6" />
              </div>
              <div className="text-left min-w-0">
                <div className="text-sm text-white/80 truncate">部门分布</div>
                <div className="text-2xl sm:text-3xl font-bold tabular-nums">{departmentDistribution.length} <span className="text-base font-normal text-white/80">个部门</span></div>
                <div className="text-2xs text-white/80 truncate">点击部门可只看该部门人员</div>
              </div>
            </div>
            {/* 2026-10-17：展示全部部门（不再截断 4 个 + "+N"）；点击即筛选 */}
            <div className="flex flex-wrap gap-1.5">
              {departmentDistribution.map(([dept, count]) => {
                const active = filters.department === dept;
                return (
                  <button
                    type="button"
                    key={dept}
                    onClick={() => handleDeptChipClick(dept)}
                    title={active ? '取消筛选，显示全部人员' : `只显示「${dept}」的人员`}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-2xs transition-colors ${
                      active
                        ? 'bg-card text-primary font-medium shadow-sm'
                        : 'bg-white/15 text-white hover:bg-white/30'
                    }`}
                  >
                    <span className="truncate max-w-[150px]">{dept}</span>
                    <span className={active ? 'text-primary' : 'text-white/80'}>{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 月度人员流动（2026-10-19 新增）：选择月份 → 自动算离职率 / 入职率 */}
        <div className="mt-4 rounded-xl border border-border bg-background p-4">
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <Label className="text-sm text-muted-foreground flex items-center gap-1.5 shrink-0">
              <CalendarDays className="size-4" />
              月度选择
            </Label>
            <Input
              type="month"
              value={statMonth}
              onChange={(e) => setStatMonth(e.target.value)}
              className="w-40"
            />
            {statMonth !== currentMonth() && (
              <Button variant="outline" size="sm" onClick={() => setStatMonth(currentMonth())}>
                回到本月
              </Button>
            )}
            <span className="text-2xs text-muted-foreground">
              离职率 = 当月离职 ÷ 平均在职（(月初 + 月末) / 2）；入职率 = 当月入职 ÷ 月末在职
            </span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
            <div className="rounded-lg bg-muted/40 px-3 py-2">
              <div className="text-2xs text-muted-foreground">月初在职</div>
              <div className="text-lg font-semibold">{monthlyStats.startHeadcount}</div>
            </div>
            <div className="rounded-lg bg-muted/40 px-3 py-2">
              <div className="text-2xs text-muted-foreground">月末在职</div>
              <div className="text-lg font-semibold">{monthlyStats.endHeadcount}</div>
            </div>
            <div className="rounded-lg bg-success/10 px-3 py-2">
              <div className="text-2xs text-success">当月入职</div>
              <div className="text-lg font-semibold text-success">{monthlyStats.hires}</div>
            </div>
            <div className="rounded-lg bg-destructive/10 px-3 py-2">
              <div className="text-2xs text-destructive">当月离职</div>
              <div className="text-lg font-semibold text-destructive">{monthlyStats.departures}</div>
            </div>
            <div className="rounded-lg bg-destructive/10 px-3 py-2">
              <div className="text-2xs text-destructive">离职率</div>
              <div className="text-lg font-semibold text-destructive">{formatRate(monthlyStats.turnoverRate)}</div>
            </div>
            <div className="rounded-lg bg-success/10 px-3 py-2">
              <div className="text-2xs text-success">入职率</div>
              <div className="text-lg font-semibold text-success">{formatRate(monthlyStats.hireRate)}</div>
            </div>
          </div>
        </div>
      </div>

      {/* 筛选区 */}
      <div className="shrink-0 px-6 py-3 border-t border-border bg-card">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Label className="text-sm text-muted-foreground shrink-0">部门</Label>
            <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部</SelectItem>
                {departments.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
                {/* 与部门分布卡片对齐：未分配部门的员工也需要能筛出来 */}
                {unassignedCount > 0 && (
                  <SelectItem value={UNASSIGNED_DEPARTMENT}>
                    {UNASSIGNED_DEPARTMENT}（{unassignedCount}）
                  </SelectItem>
                )}
              </SelectContent>
            </Select>
            {/* 2026-10-17：部门可自定义/新增（含导入自动新增的部门）+ 可调整部门顺序 */}
            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-xs px-2 text-muted-foreground hover:text-primary"
              onClick={() => setDeptManageOpen(true)}
              title="新增/删除部门、调整部门顺序（导入表格中的部门会自动新增）"
            >
              <Building2 className="size-3.5 mr-1" /> 部门管理
            </Button>
            {/* 2026-10-17：部门内人员自定义排序（列表按部门自动分组排序的部门内依据） */}
            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-xs px-2 text-muted-foreground hover:text-primary"
              onClick={() => setSortDialogOpen(true)}
              title="调整部门内人员先后（列表按部门分组后按此顺序排列）"
            >
              <SortAsc className="size-3.5 mr-1" /> 人员排序
            </Button>
          </div>

          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              placeholder="输入姓名，多个用逗号或空格分隔"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="pl-9 w-72"
              onKeyDown={(e) => e.key === 'Enter' && handleApplyFilter()}
            />
          </div>

          <div className="flex items-center gap-2">
            <Label className="text-sm text-muted-foreground shrink-0">登记日期</Label>
            <Input
              type="date"
              value={registerStartDate}
              onChange={(e) => setRegisterStartDate(e.target.value)}
              className="w-36"
            />
            <span className="text-muted-foreground">~</span>
            <Input
              type="date"
              value={registerEndDate}
              onChange={(e) => setRegisterEndDate(e.target.value)}
              className="w-36"
            />
          </div>

          <div className="flex items-center gap-2">
            <Label className="text-sm text-muted-foreground shrink-0">入职日期</Label>
            <Input
              type="date"
              value={hireStartDate}
              onChange={(e) => setHireStartDate(e.target.value)}
              className="w-36"
            />
            <span className="text-muted-foreground">~</span>
            <Input
              type="date"
              value={hireEndDate}
              onChange={(e) => setHireEndDate(e.target.value)}
              className="w-36"
            />
          </div>

          <Button onClick={handleApplyFilter} className="gap-1.5">
            <Search className="size-4" />
            筛选
          </Button>
          <Button variant="outline" onClick={handleResetFilter} className="gap-1.5">
            <RefreshCw className="size-4" />
            重置
          </Button>
        </div>
      </div>

      {/* 数据表格 */}
      <div className="flex-1 overflow-auto">
        <div className="min-w-[2000px]">
          <Table containerClassName="overflow-visible">
            <TableHeader>
              <TableRow>
                <th className="w-10 px-3 py-2 text-center bg-card sticky left-0 top-0 z-30">
                  <input
                    type="checkbox"
                    className="size-4 cursor-pointer accent-primary"
                    checked={currentData.length > 0 && currentData.every((e) => selectedIds.has(e.id))}
                    onChange={toggleSelectAll}
                    title="全选"
                  />
                </th>
                {visibleColumns.map((col) => (
                  renderHeader(col)
                ))}
                <th className="text-xs font-medium whitespace-nowrap px-3 py-2 text-center bg-card sticky right-0 top-0 z-30 w-24">
                  操作
                </th>
              </TableRow>
            </TableHeader>
            <TableBody>
              {currentData.length === 0 ? (
                <TableRow>
                  <td
                    colSpan={visibleColumns.length + 2}
                    className="text-center py-12 text-muted-foreground"
                  >
                    暂无数据
                  </td>
                </TableRow>
              ) : (
                currentData.map((emp, idx) => (
                  <TableRow key={emp.id} className={`hover:bg-muted/50 ${selectedIds.has(emp.id) ? 'bg-primary/5' : ''}`}>
                    <td className="px-3 py-2 text-center sticky left-0 bg-card z-10">
                      <input
                        type="checkbox"
                        className="size-4 cursor-pointer accent-primary"
                        checked={selectedIds.has(emp.id)}
                        onChange={() => toggleSelect(emp.id)}
                      />
                    </td>
                    {visibleColumns.map((col) => (
                      renderCell(emp, col, idx)
                    ))}
                    <td className="px-3 py-2 sticky right-0 bg-card z-10">
                      <div className="flex items-center justify-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => handleEdit(emp.id)}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => handleDelete(emp.id, emp.name)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </td>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* 汇总条（2026-10-19：取消分页，改为竖向滚动展示全部筛选结果） */}
      <div className="shrink-0 px-6 py-2 border-t border-border bg-card flex items-center justify-between text-sm">
        <div className="text-muted-foreground">共 {filteredData.length} 条（上下滚动查看全部，表头固定）</div>
      </div>

      {/* 新增/编辑对话框 */}
      <EmployeeEditDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        employee={editingId ? employees.find((e) => e.id === editingId) || null : null}
        onSave={handleSave}
        columnConfigs={columnConfigs}
      />

      {/* 删除确认弹窗 */}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <DialogContent className="w-[360px]">
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground py-3">
            确定要删除「{deleteTarget?.name}」吗？此操作不可恢复。
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDeleteConfirmOpen(false); setDeleteTarget(null); }}>
              取消
            </Button>
            <Button variant="destructive" onClick={confirmDelete}>
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量删除确认 */}
      <Dialog open={batchDeleteOpen} onOpenChange={setBatchDeleteOpen}>
        <DialogContent className="w-[400px]">
          <DialogHeader>
            <DialogTitle>确认批量删除</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground py-3">
            确定要删除选中的 <b className="text-foreground">{selectedIds.size}</b> 名员工吗？此操作不可恢复。
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBatchDeleteOpen(false)}>
              取消
            </Button>
            <Button variant="destructive" onClick={confirmBatchDelete}>
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 表头设置弹窗（2026-10-17：开放「自行勾选必填项」） */}
      <ColumnConfigDialog
        open={colConfigOpen}
        onOpenChange={setColConfigOpen}
        columns={columnConfigs}
        onSave={handleSaveColumns}
        allowToggleRequired
        getColumnDataCount={getColumnDataCount}
      />

      {/* 部门管理弹窗（自定义/新增部门、调整部门顺序；导入表格中的部门自动新增） */}
      <DepartmentManageDialog
        open={deptManageOpen}
        onOpenChange={setDeptManageOpen}
        onChanged={() => {
          refreshDepartments();
          bumpSortVersion();
        }}
      />

      {/* 人员状态文字识别（日报文本 → 更新员工入职/离职/脱岗状态） */}
      <PersonStatusRecognitionDialog
        open={statusRecogOpen}
        onOpenChange={setStatusRecogOpen}
        employees={employees}
        onApply={handleApplyStatusUpdates}
      />

      {/* 人员信息识别（姓名 电话 身份证 → 补空字段 / 新增） */}
      <PersonInfoRecognitionDialog
        open={infoRecogOpen}
        onOpenChange={setInfoRecogOpen}
        employees={employees}
        onApply={handleApplyPersonInfo}
      />

      {/* 智能批量新增（按「部门：姓名 电话 身份证」模板解析并自动归档） */}
      <SmartBatchAddDialog
        open={batchAddOpen}
        onOpenChange={setBatchAddOpen}
        entityLabel="员工"
        existing={employees.map((e) => ({
          id: e.id,
          name: e.name,
          phone: e.phone,
          idCard: e.idCard,
          department: e.department,
        }))}
        departmentCandidates={departments}
        onApply={handleSmartBatchApply}
      />

      {/* 扫码登记记录（微信扫码「壹朵蘑菇入职登记表」提交的数据） */}
      <PersonRegisterListDialog
        open={registerListOpen}
        onOpenChange={setRegisterListOpen}
      />

      {/* 人员排序弹窗（部门内自定义名单顺序） */}
      <EmployeeSortDialog
        open={sortDialogOpen}
        onOpenChange={setSortDialogOpen}
        onChanged={bumpSortVersion}
      />

      {/* 导出表头选择弹窗 */}
      <ExportColumnsDialog
        open={exportDialogOpen}
        onOpenChange={setExportDialogOpen}
        title="导出员工信息"
        allCount={getAllColumnHeaders('employee').length + customColumns.length}
        visibleCount={visibleColumns.length}
        onConfirm={handleExportConfirm}
      />

      {/* 隐藏文件输入（常驻挂载，禁止在 ref 回调里 click —— 会每次渲染都弹窗） */}
      <input
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        ref={fileInputRef}
        onChange={handleFileChange}
      />

      {/* 导入模式选择弹窗 */}
      <ImportModeDialog
        open={importDialogOpen}
        onOpenChange={setImportDialogOpen}
        fileName={importFileName}
        onConfirm={handleImportConfirm}
        onDownloadTemplate={handleDownloadTemplate}
      />
    </div>
  );
}