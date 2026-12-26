import { useState, useMemo, useCallback, useEffect, useRef, memo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users,
  UserCheck,
  UserMinus,
  Plus,
  ScanLine,
  Settings2,
  Download,
  Upload,
  Pencil,
  Trash2,
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  QrCode,
  ListChecks,
  Sparkles,
  CheckSquare,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader, PageHeaderMoreMenu } from '@/components/layout/PageHeader';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { formatDateYmd, todayYmd } from '@/lib/dateFormat';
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
import { usePageActive, usePageActivation } from '@/hooks/usePageActive';
import { useTalentData } from '@/hooks/useTalentData';
import { useEmployeeData } from '@/hooks/useEmployeeData';
import { useDebounce } from '@/hooks/useDebounce';
import { type ITalent } from '@/data/hrm';
import {
  filterTalents,
  paginateTalents,
  maskIdCard,
  getDepartmentList,
  addDepartments,
  type TalentFilters,
} from '@/data/hrmService';
import {
  type ColumnConfig,
  default as ColumnConfigDialog,
} from '@/components/hrm/ColumnConfigDialog';
import IdCardOcrDialog from '@/components/hrm/IdCardOcrDialog';
import TalentEditDialog from '@/components/hrm/TalentEditDialog';
import TalentBatchEditDialog from '@/components/hrm/TalentBatchEditDialog';
import PersonRegisterListDialog from '@/components/hrm/PersonRegisterListDialog';
import { isBlankOrPlaceholder, isPlaceholderValue } from '@/services/personStatusParser';
import SmartBatchAddDialog, {
  type SmartBatchApplyPayload,
} from '@/components/hrm/SmartBatchAddDialog';
import { syncPendingRegistrations } from '@/services/personRegisterService';
import ImportModeDialog from '@/components/hrm/ImportModeDialog';
import ExportColumnsDialog, {
  type ExportColumnMode,
} from '@/components/ExportColumnsDialog';
import {
  HRM_TALENT_COLUMNS_KEY,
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

function renderTalentCell(talent: ITalent, key: string, index: number) {
  switch (key) {
    case 'index':
      return index + 1;
    case 'name':
      return (
        <span className="font-medium text-primary">{talent.name}</span>
      );
    case 'gender':
      return talent.gender;
    case 'phone':
      if (isPlaceholderValue(talent.phone)) {
        return <span className="text-warning text-xs">待补录</span>;
      }
      return talent.phone || '-';
    case 'idCard':
      if (isPlaceholderValue(talent.idCard)) {
        return <span className="text-warning text-xs">待补录</span>;
      }
      return maskIdCard(talent.idCard);
    case 'age':
      return talent.age || '-';
    case 'registerDate':
      return formatDateYmd(talent.registerDate) || '-';
    case 'handler':
      return talent.handler || '-';
    case 'hireDate':
      return talent.hireDate || '-';
    case 'address':
      return talent.address || '-';
    case 'householdAddress':
      return talent.householdAddress || '-';
    case 'emergencyContact':
      return talent.emergencyContact || '-';
    case 'emergencyPhone':
      return talent.emergencyPhone || '-';
    case 'remarks':
      return talent.remarks || '-';
    default:
      return (talent.customValues || {})[key] || '-';
  }
}

const TalentRow = memo(function TalentRow({
  talent,
  visibleColumns,
  index,
  page,
  onEdit,
  onDelete,
}: {
  talent: ITalent;
  visibleColumns: ColumnConfig[];
  index: number;
  page: number;
  onEdit: (id: string) => void;
  onDelete: (id: string, name: string) => void;
}) {
  return (
    <TableRow className="hover:bg-muted/50">
      {visibleColumns.map((col) => {
        const val = renderTalentCell(talent, col.key, index);
        if (col.key === 'index') {
          return <td key={col.key} className="px-3 py-2 text-sm text-center">{val}</td>;
        }
        if (col.key === 'idCard') {
          return <td key={col.key} className="px-3 py-2 text-sm font-mono">{val}</td>;
        }
        return <td key={col.key} className="px-3 py-2 text-sm">{val}</td>;
      })}
      <td className="px-3 py-2 sticky right-0 bg-card z-10">
        <div className="flex items-center justify-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            onClick={() => onEdit(talent.id)}
          >
            <Pencil className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-destructive hover:text-destructive"
            onClick={() => onDelete(talent.id, talent.name)}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </td>
    </TableRow>
  );
});

const DEFAULT_COLUMNS: ColumnConfig[] = [
  { key: 'index', label: '序号', required: false, visible: true, disabled: true },
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'gender', label: '性别', required: false, visible: true },
  { key: 'phone', label: '联系电话', required: true, visible: true },
  { key: 'idCard', label: '身份证号码', required: true, visible: true },
  { key: 'age', label: '年龄', required: false, visible: true },
  { key: 'registerDate', label: '登记日期', required: false, visible: true },
  { key: 'handler', label: '经办人', required: false, visible: true },
  { key: 'hireDate', label: '入职日期', required: false, visible: true },
  { key: 'address', label: '通讯地址', required: false, visible: true },
  { key: 'householdAddress', label: '户籍地址', required: false, visible: true },
  { key: 'emergencyContact', label: '紧急联系人', required: false, visible: true },
  { key: 'emergencyPhone', label: '紧急联系电话', required: false, visible: true },
  { key: 'attendanceMachineStatus', label: '考勤机录入', required: false, visible: true },
  { key: 'clockInStart', label: '打卡开始', required: false, visible: true },
  { key: 'clockInEnd', label: '打卡结束', required: false, visible: true },
  { key: 'remarks', label: '备注', required: false, visible: true },
];

export default function TalentPool() {
  const navigate = useNavigate();
  const { talents, addTalent, updateTalent, deleteTalent, refresh } = useTalentData();
  const { employees, addEmployeeFromTalent } = useEmployeeData();

  const [searchInput, setSearchInput] = useState('');
  const debouncedSearch = useDebounce(searchInput, 300);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [resignFilter, setResignFilter] = useState<'all' | '在职' | '离职'>('all');

  const [filters, setFilters] = useState<TalentFilters>({
    searchNames: [],
    startDate: '',
    endDate: '',
    resignStatus: 'all',
  });

  const [page, setPage] = useState(1);
  /** 表头配置（2026-10-17：改为持久化，刷新不再回默认） */
  const [columnConfigs, setColumnConfigs] = useState<ColumnConfig[]>(() =>
    loadHrmColumns(HRM_TALENT_COLUMNS_KEY, DEFAULT_COLUMNS)
  );
  const [colConfigOpen, setColConfigOpen] = useState(false);

  /**
   * 表头设置保存：先落库再更新 state
   *
   * 传 DEFAULT_COLUMNS 是为了 required 做「差分写入」：
   * 只有用户手动改过必填的列才写库，没改过的列保持跟随后续默认升级。
   */
  const handleSaveColumns = useCallback((cols: ColumnConfig[]) => {
    setColumnConfigs(cols);
    saveHrmColumns(HRM_TALENT_COLUMNS_KEY, cols, DEFAULT_COLUMNS);
  }, []);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

  const [ocrOpen, setOcrOpen] = useState(false);
  const [ocrData, setOcrData] = useState<Partial<ITalent> | null>(null);

  /** 批量选择（2026-10-18）：跨页保留勾选，批量修改用 */
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchEditOpen, setBatchEditOpen] = useState(false);
  /** 智能批量新增（2026-10-19：按「部门：姓名 电话 身份证」模板解析并自动归档） */
  const [batchAddOpen, setBatchAddOpen] = useState(false);
  /** 批量删除确认（2026-10-19） */
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleBatchApply = useCallback(
    (patch: Partial<ITalent>) => {
      const targets = talents.filter((t) => selectedIds.has(t.id));
      if (targets.length === 0) return;
      targets.forEach((t) => updateTalent(t.id, patch));
      refresh();
      toast.success(`已批量修改 ${targets.length} 人`);
      setSelectedIds(new Set());
    },
    [talents, selectedIds, updateTalent, refresh]
  );

  /** 扫码登记弹窗（含二维码、登记记录、一键转入人才库） */
  const [registerOpen, setRegisterOpen] = useState(false);
  /** 轮询互斥锁，避免 focus/定时器/可见性回调叠在一起重复导入 */
  const registerSyncRef = useRef(false);

  /**
   * 扫码登记自动同步（2026-10-18）
   *
   * 外部人员扫码提交后，数据落在服务端 person_registrations；
   * 这里定时拉取待处理记录并写入人才库，实现「扫码后人才库自动更新」。
   * 静默失败：未登录/断网时不影响页面正常使用。
   */
  /** 本页是否正被显示（Keep-Alive 隐藏时停掉 20s 轮询） */
  const pageActive = usePageActive();
  const pageActiveRef = useRef(pageActive);
  pageActiveRef.current = pageActive;

  const autoSyncRegistrations = useCallback(async () => {
    if (registerSyncRef.current) return;
    registerSyncRef.current = true;
    try {
      const result = await syncPendingRegistrations();
      if (result.added > 0) {
        refresh();
        toast.success(
          `收到 ${result.added} 条扫码登记，已自动加入人才库` +
            (result.skipped > 0 ? `（${result.skipped} 条已存在）` : '')
        );
      }
    } catch {
      /* 静默：未登录或无网络时忽略 */
    } finally {
      registerSyncRef.current = false;
    }
  }, [refresh]);

  // 2026-11-06 Keep-Alive：本页被路由隐藏时不再后台轮询扫码登记（页面隐藏后
  // document.visibilityState 仍为 visible，光看窗口可见性不够）；切回前台时补一次同步。
  useEffect(() => {
    autoSyncRegistrations();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && pageActiveRef.current) autoSyncRegistrations();
    }, 20_000);
    const handleFocus = () => { if (pageActiveRef.current) autoSyncRegistrations(); };
    const handleVisible = () => {
      if (document.visibilityState === 'visible') autoSyncRegistrations();
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, [autoSyncRegistrations]);

  // 从其它主界面页面切回人才库时补一次扫码登记同步
  usePageActivation(autoSyncRegistrations);

  // 隐藏文件输入（常驻挂载）—— 2026-10-17 修复：旧写法在 ref 回调里 el.click()，
  // 内联 ref 回调每次 re-render 都会重新执行 → 文件选择框不间断弹出。
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);

  const totalTalents = talents.length;
  const totalEmployees = employees.length;
  const resignedCount = talents.filter((t) => t.resignStatus === '离职').length;

  const visibleColumns = useMemo(
    () => columnConfigs.filter((c) => c.visible),
    [columnConfigs]
  );

  /** 自定义表头（含已隐藏的列）：编辑弹窗据此渲染填写区 */
  const customColumns = useMemo(
    () => columnConfigs.filter((c) => c.isCustom),
    [columnConfigs]
  );

  const filteredData = useMemo(
    () => filterTalents(talents, { ...filters, searchNames: debouncedSearch ? debouncedSearch.split(/[,，\s]+/).map(n => n.trim()).filter(Boolean) : [] }),
    [talents, filters, debouncedSearch]
  );


  const handleApplyFilter = useCallback(() => {
    const names = searchInput
      .split(/[,，\s]+/)
      .map((n) => n.trim())
      .filter(Boolean);
    setFilters({
      searchNames: names,
      startDate,
      endDate,
      resignStatus: resignFilter,
    });
    setPage(1);
  }, [searchInput, startDate, endDate, resignFilter]);

  const handleResetFilter = useCallback(() => {
    setSearchInput('');
    setStartDate('');
    setEndDate('');
    setResignFilter('all');
    setFilters({ searchNames: [], startDate: '', endDate: '', resignStatus: 'all' });
    setPage(1);
  }, []);

  /** 全选 / 取消全选：作用于**全部筛选结果**（跨页），不是当前页 */
  const allFilteredSelected = useMemo(
    () => filteredData.length > 0 && filteredData.every((t) => selectedIds.has(t.id)),
    [filteredData, selectedIds]
  );

  const toggleSelectAllFiltered = useCallback(() => {
    const wantAll = !allFilteredSelected;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filteredData.forEach((t) => {
        if (wantAll) next.add(t.id);
        else next.delete(t.id);
      });
      return next;
    });
  }, [allFilteredSelected, filteredData]);

  /** 全选当前页（跨页保留其它页已勾选项） */
  const toggleSelectCurrentPage = useCallback(() => {
    const pageIds = filteredData.map((t) => t.id);
    const pageAllSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      pageIds.forEach((id) => {
        if (pageAllSelected) next.delete(id);
        else next.add(id);
      });
      return next;
    });
  }, [filteredData, selectedIds]);

  /** 批量删除（2026-10-19）：只删勾选的，删完清空勾选并回第 1 页 */
  const confirmBatchDelete = useCallback(() => {
    const targets = talents.filter((t) => selectedIds.has(t.id));
    if (targets.length === 0) return;
    targets.forEach((t) => deleteTalent(t.id));
    toast.success(`已删除 ${targets.length} 位人才`);
    setSelectedIds(new Set());
    setBatchDeleteOpen(false);
    setPage(1);
    refresh();
  }, [talents, selectedIds, deleteTalent, refresh]);

  /** 智能批量新增：新增落库 + 已有补空字段 + 模板里的新部门自动登记 */
  const handleSmartBatchApply = useCallback(
    (payload: SmartBatchApplyPayload) => {
      // 1) 模板里出现的新部门 → 自动登记（与「导入表单涵盖的部门自动新增」同口径）
      if (payload.newDepartments.length > 0) {
        const added = addDepartments(payload.newDepartments);
        if (added.length > 0) toast.info(`已自动新增部门：${added.join('、')}`);
      }

      // 2) 已存在 → 只补空字段
      for (const item of payload.updated) {
        const t = talents.find((x) => x.id === item.id);
        if (!t) continue;
        const patch: Partial<ITalent> = {};
        // 2026-10-20：`***********` 占位值也算「没有内容」，否则补录永远被跳过
        if (item.phone && isBlankOrPlaceholder(t.phone)) patch.phone = item.phone;
        if (item.idCard && isBlankOrPlaceholder(t.idCard)) {
          patch.idCard = item.idCard;
          if (item.gender) patch.gender = item.gender;
          if (item.age !== undefined) patch.age = item.age;
        }
        if (item.department && !t.department) patch.department = item.department;
        if (Object.keys(patch).length === 0) continue;
        updateTalent(item.id, patch);
      }

      // 3) 新增 → 归档到对应部门
      for (const item of payload.created) {
        addTalent({
          name: item.name,
          gender: item.gender,
          phone: item.phone,
          idCard: item.idCard,
          age: item.age,
          registerDate: todayYmd(),
          handler: '',
          hireDate: '',
          address: '',
          householdAddress: '',
          emergencyContact: '',
          emergencyPhone: '',
          resignStatus: '在职',
          remarks: '',
          isHired: false,
          department: item.department,
          position: '',
          supervisor: '',
          bankAccount: '',
          bankName: '',
          isRegularEmployee: false,
          resignationProcessStatus: '未办理',
          attendanceMachineStatus: '未录入',
          clockInStart: '08:00',
          clockInEnd: '16:00',
          customValues: {},
        });
      }
      refresh();
    },
    [talents, addTalent, updateTalent, refresh]
  );

  const handleStatCardClick = useCallback(
    (type: 'total' | 'active' | 'resigned') => {
      if (type === 'active') {
        navigate('/hrm-employee');
      } else if (type === 'resigned') {
        setResignFilter('离职');
        setFilters((prev) => ({ ...prev, resignStatus: '离职' }));
        setPage(1);
      } else if (type === 'total') {
        refresh();
        toast.success('数据已刷新');
      }
    },
    [navigate, refresh]
  );

  const handleAdd = useCallback(() => {
    setEditingId(null);
    setDialogOpen(true);
  }, []);

  const handleOcrSave = useCallback((data: Partial<ITalent>) => {
    setEditingId(null);
    setOcrOpen(false);
    setDialogOpen(true);
    setOcrData(data);
  }, []);

  const handleEdit = useCallback(
    (talentId: string) => {
      const talent = talents.find((t) => t.id === talentId);
      if (!talent) return;
      setEditingId(talent.id);
      setOcrData(null);
      setDialogOpen(true);
    },
    [talents]
  );

  const handleSave = useCallback((data: Omit<ITalent, 'id'>, id: string | null) => {
    if (id) {
      updateTalent(id, data);
      toast.success('人才信息已更新');
    } else {
      addTalent(data);
      toast.success('人才已添加');
    }
    setDialogOpen(false);
  }, [addTalent, updateTalent]);

  const handleHire = useCallback((talent: ITalent) => {
    addEmployeeFromTalent(talent);
    if (talent.id) {
      deleteTalent(talent.id);
    }
    toast.success(`「${talent.name}」已入职，已转至员工库`);
    setDialogOpen(false);
    navigate('/hrm-employee');
  }, [addEmployeeFromTalent, deleteTalent, navigate]);

  const handleDelete = useCallback((id: string, name: string) => {
    setDeleteTarget({ id, name });
    setDeleteConfirmOpen(true);
  }, []);

  const confirmDelete = useCallback(() => {
    if (!deleteTarget) return;
    deleteTalent(deleteTarget.id);
    toast.success(`「${deleteTarget.name}」已删除`);
    setDeleteConfirmOpen(false);
    setDeleteTarget(null);
  }, [deleteTarget, deleteTalent]);

  /** 导出目标：普通导出 / 离职人员导出（共用表头选择弹窗） */
  const [exportTarget, setExportTarget] = useState<'filtered' | 'resigned' | null>(null);

  /**
   * 导出（2026-10-17：改为可选择表头）
   * mode='visible' → 只导出当前展示的列；mode='all' → 全部列（原有行为）
   */
  const handleExportConfirm = useCallback(
    (mode: ExportColumnMode) => {
      const isResigned = exportTarget === 'resigned';
      const data = isResigned
        ? talents.filter((t) => t.resignStatus === '离职')
        : filteredData;
      if (isResigned && data.length === 0) {
        toast.info('暂无离职人员');
        return;
      }
      try {
        const result = exportToExcel(data, 'talent', {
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
        toast.success(
          isResigned
            ? `已导出 ${data.length} 位离职人员（${result.columnCount} 列）`
            : `导出成功（${result.columnCount} 列）`
        );
        if (result.skippedKeys.length > 0) {
          toast.info(`${result.skippedKeys.length} 列配置异常，已跳过`);
        }
      } catch (e: any) {
        toast.error(e?.message || '导出失败');
      }
    },
    [exportTarget, talents, filteredData, visibleColumns, customColumns]
  );

  /** 统计某列已有数据的行数（用于表头删除前提示） */
  const getColumnDataCount = useCallback((key: string): number => {
    return talents.filter((t) => {
      if (key.startsWith('custom_')) {
        const v = (t as any).customValues?.[key];
        return v !== undefined && v !== null && String(v).trim() !== '';
      }
      const v = (t as any)[key];
      return v !== undefined && v !== null && String(v).trim() !== '';
    }).length;
  }, [talents]);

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
      const result: ImportResult = await importFromExcelFile(importFile, 'talent', mode, {
        // 表头设置里新增的自定义列：Excel 里有同名列时自动识别并写入 customValues
        customColumns: customColumns.map((c) => ({ key: c.key, label: c.label })),
      });
      refresh();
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
  }, [importFile, refresh, customColumns]);

  const handleDownloadTemplate = useCallback(() => {
    // 模板末尾带上自定义列，填完可直接导入回填
    downloadExcelTemplate('talent', {
      customColumns: customColumns.map((c) => ({ key: c.key, label: c.label })),
    });
    toast.success('模板已下载');
  }, [customColumns]);

  const currentData = filteredData;

  const renderCellContent = (talent: (typeof talents)[0], key: string) => {
    switch (key) {
      case 'index':
        return filteredData.indexOf(talent) + 1;
      case 'name':
        return (
          <button
            className={`hover:underline cursor-pointer ${talent.resignStatus === '离职' ? 'text-destructive font-bold' : 'text-primary font-medium'}`}
            onClick={() => handleEdit(talent.id)}
          >
            {talent.name}
            {talent.resignStatus === '离职' && (
              <span className="ml-1 text-xs bg-destructive/15 text-destructive px-1.5 py-0.5 rounded">离职</span>
            )}
          </button>
        );
      case 'gender':
        return talent.gender;
      case 'phone':
        if (isPlaceholderValue(talent.phone)) {
          return <span className="text-warning text-xs">待补录</span>;
        }
        return talent.phone || '-';
      case 'idCard':
        if (isPlaceholderValue(talent.idCard)) {
          return <span className="text-warning text-xs">待补录</span>;
        }
        return maskIdCard(talent.idCard);
      case 'age':
        return talent.age || '-';
      case 'registerDate':
        return formatDateYmd(talent.registerDate) || '-';
      case 'handler':
        return talent.handler || '-';
      case 'hireDate':
        return formatDateYmd(talent.hireDate) || '-';
      case 'address':
        return talent.address || '-';
      case 'householdAddress':
        return talent.householdAddress || '-';
      case 'emergencyContact':
        return talent.emergencyContact || '-';
      case 'emergencyPhone':
        return talent.emergencyPhone || '-';
      case 'attendanceMachineStatus':
        return (
          <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-2xs font-medium ${
            talent.attendanceMachineStatus === '已录入'
              ? 'bg-success/10 text-success'
              : 'bg-warning/10 text-warning'
          }`}>
            {talent.attendanceMachineStatus || '未录入'}
          </span>
        );
      case 'clockInStart':
        return talent.clockInStart || '-';
      case 'clockInEnd':
        return talent.clockInEnd || '-';
      case 'remarks':
        return talent.remarks || '-';
      default:
        // 自定义表头（isCustom 列）取值来自 talent.customValues
        return (talent.customValues || {})[key] || '-';
    }
  };

  const renderHeader = (col: ColumnConfig) => {
    const base = 'text-xs font-medium whitespace-nowrap px-3 py-2 text-left sticky top-0 z-20';
    if (col.disabled) {
      return <th className={`${base} bg-card`}>{col.label}</th>;
    }
    if (col.required) {
      return (
        <th className={`${base} bg-destructive/10`}>
          <span className="bg-destructive/15 text-destructive px-2 py-0.5 rounded">
            {col.label}
          </span>
        </th>
      );
    }
    return (
      <th className={`${base} bg-success/10`}>
        <span className="bg-success/15 text-success px-2 py-0.5 rounded">
          {col.label}
        </span>
      </th>
    );
  };

  const renderCell = (talent: (typeof talents)[0], col: ColumnConfig) => {
    const val = renderCellContent(talent, col.key);
    if (col.key === 'index') {
      return <td className="px-3 py-2 text-sm text-center">{val}</td>;
    }
    if (col.key === 'idCard') {
      return <td className="px-3 py-2 text-sm font-mono">{val}</td>;
    }
    return <td className="px-3 py-2 text-sm">{val}</td>;
  };

  return (
    <div className="flex flex-col h-full bg-background">
      <PageHeader
        title="意向人才库"
        subtitle="HRM 人事管理模块 · 管理企业意向人才信息"
        tone="brand"
        primary={(
          <Button onClick={handleAdd} className="gap-1.5">
            <Plus className="size-4" />
            新增人才
          </Button>
        )}
        secondary={(
          <>
            <Button variant="outline" onClick={() => setRegisterOpen(true)} className="gap-1.5">
              <QrCode className="size-4" />
              扫码登记
            </Button>
            <Button
              variant="outline"
              onClick={() => setBatchEditOpen(true)}
              disabled={selectedIds.size === 0}
              className="gap-1.5"
            >
              <ListChecks className="size-4" />
              批量修改{selectedIds.size > 0 ? `（${selectedIds.size}）` : ''}
            </Button>
            <Button variant="outline" onClick={() => setBatchAddOpen(true)} className="gap-1.5">
              <Sparkles className="size-4" />
              智能批量新增
            </Button>
            <Button variant="outline" onClick={() => setColConfigOpen(true)} className="gap-1.5">
              <Settings2 className="size-4" />
              表头设置
            </Button>
          </>
        )}
        more={(
          <PageHeaderMoreMenu
            items={[
              {
                key: 'ocr',
                label: 'OCR 识别',
                icon: <ScanLine className="size-4" />,
                onSelect: () => setOcrOpen(true),
              },
              {
                key: 'export',
                label: '导出',
                icon: <Download className="size-4" />,
                onSelect: () => setExportTarget('filtered'),
              },
              {
                key: 'export-resigned',
                label: '导出离职人员',
                icon: <Download className="size-4" />,
                onSelect: () => setExportTarget('resigned'),
              },
              {
                key: 'import',
                label: '导入',
                icon: <Upload className="size-4" />,
                onSelect: handleImportClick,
              },
              {
                key: 'batch-delete',
                label: `批量删除${selectedIds.size > 0 ? `（${selectedIds.size}）` : ''}`,
                icon: <Trash2 className="size-4" />,
                onSelect: () => setBatchDeleteOpen(true),
                disabled: selectedIds.size === 0,
                danger: true,
                dividerBefore: true,
              },
            ]}
          />
        )}
      />

      {/* 统计卡片 */}
      <div className="shrink-0 px-6 py-4 bg-card">
        <div className="grid grid-cols-3 gap-4">
          {/* 人才库人数 */}
          <button
            onClick={() => handleStatCardClick('total')}
            className="relative overflow-hidden p-4 rounded-xl bg-gradient-to-br from-info to-info text-white shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200 cursor-pointer group"
          >
            <div className="flex items-center gap-4">
              <div className="flex items-center justify-center w-12 h-12 rounded-full bg-white/20 backdrop-blur-sm">
                <Users className="size-6" />
              </div>
              <div className="text-left">
                <div className="text-sm text-white/80">人才库人数</div>
                <div className="text-3xl font-bold">{totalTalents}</div>
              </div>
            </div>
            <RefreshCw className="absolute top-3 right-3 size-4 text-white/60 opacity-0 group-hover:opacity-100 transition-opacity" />
          </button>

          {/* 在职人数 */}
          <button
            onClick={() => handleStatCardClick('active')}
            className="relative overflow-hidden p-4 rounded-xl bg-gradient-to-br from-success to-success text-white shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200 cursor-pointer group"
          >
            <div className="flex items-center gap-4">
              <div className="flex items-center justify-center w-12 h-12 rounded-full bg-white/20 backdrop-blur-sm">
                <UserCheck className="size-6" />
              </div>
              <div className="text-left">
                <div className="text-sm text-white/80">在职人数</div>
                <div className="text-3xl font-bold">{totalEmployees}</div>
              </div>
            </div>
            <ChevronRight className="absolute top-3 right-3 size-4 text-white/60 opacity-0 group-hover:opacity-100 transition-opacity" />
          </button>

          {/* 离职人数 */}
          <button
            onClick={() => handleStatCardClick('resigned')}
            className="relative overflow-hidden p-4 rounded-xl bg-gradient-to-br from-warning to-warning text-white shadow-sm hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200 cursor-pointer group"
          >
            <div className="flex items-center gap-4">
              <div className="flex items-center justify-center w-12 h-12 rounded-full bg-white/20 backdrop-blur-sm">
                <UserMinus className="size-6" />
              </div>
              <div className="text-left">
                <div className="text-sm text-white/80">离职人数</div>
                <div className="text-3xl font-bold">{resignedCount}</div>
              </div>
            </div>
            <ChevronRight className="absolute top-3 right-3 size-4 text-white/60 opacity-0 group-hover:opacity-100 transition-opacity" />
          </button>
        </div>
      </div>

      {/* 筛选区 */}
      <div className="shrink-0 px-6 py-3 border-t border-border bg-card">
        <div className="flex flex-wrap items-center gap-3">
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
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-36"
            />
            <span className="text-muted-foreground">~</span>
            <Input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-36"
            />
          </div>

          <div className="flex items-center gap-2">
            <Label className="text-sm text-muted-foreground shrink-0">离职状态</Label>
            <Select value={resignFilter} onValueChange={(v) => setResignFilter(v as 'all' | '在职' | '离职')}>
              <SelectTrigger className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部</SelectItem>
                <SelectItem value="在职">在职</SelectItem>
                <SelectItem value="离职">离职</SelectItem>
              </SelectContent>
            </Select>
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
        <div className="min-w-[1800px]">
          <Table containerClassName="overflow-visible">
            <TableHeader>
              <TableRow>
                <th className="w-14 px-2 py-2 text-center bg-card sticky left-0 top-0 z-30">
                  <div className="flex items-center justify-center gap-1">
                    <Checkbox
                      checked={allFilteredSelected}
                      onCheckedChange={toggleSelectAllFiltered}
                      aria-label="全选全部筛选结果"
                      title={`全选全部筛选结果（${filteredData.length} 条，跨页）`}
                    />
                    <Checkbox
                      checked={
                        currentData.length > 0 && currentData.every((t) => selectedIds.has(t.id))
                      }
                      onCheckedChange={toggleSelectCurrentPage}
                      aria-label="全选当前页"
                      title="全选当前页（跨页保留其它页已勾选项）"
                      className="border-dashed opacity-70"
                    />
                  </div>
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
                currentData.map((talent) => (
                  <TableRow key={talent.id} className="hover:bg-muted/50">
                    <td className="px-3 py-2 text-center sticky left-0 bg-card z-10">
                      <Checkbox
                        checked={selectedIds.has(talent.id)}
                        onCheckedChange={() => toggleSelect(talent.id)}
                        aria-label={`选择 ${talent.name}`}
                      />
                    </td>
                    {visibleColumns.map((col) => (
                      renderCell(talent, col)
                    ))}
                    <td className="px-3 py-2 sticky right-0 bg-card z-10">
                      <div className="flex items-center justify-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => handleEdit(talent.id)}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => handleDelete(talent.id, talent.name)}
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
        <div className="text-muted-foreground flex items-center gap-3">
          <span>共 {filteredData.length} 条（上下滚动查看全部，表头固定）</span>
          {selectedIds.size > 0 && (
            <span className="flex items-center gap-2 text-primary">
              <span className="inline-flex items-center gap-1">
                <CheckSquare className="size-3.5" />
                已选 {selectedIds.size} 条
              </span>
              <button
                className="underline hover:no-underline"
                onClick={() => setSelectedIds(new Set())}
              >
                取消选择
              </button>
            </span>
          )}
        </div>
      </div>

      {/* 扫码登记（二维码 + 登记记录 + 转入人才库） */}
      <PersonRegisterListDialog
        open={registerOpen}
        onOpenChange={setRegisterOpen}
        onImported={refresh}
      />

      {/* 新增/编辑对话框 */}
      <TalentEditDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        talent={editingId ? talents.find((t) => t.id === editingId) || null : null}
        onSave={handleSave}
        onHire={handleHire}
        prefillData={ocrData}
        columnConfigs={columnConfigs}
      />

      {/* 批量修改弹窗（勾选字段 → 应用到所有选中人员） */}
      <TalentBatchEditDialog
        open={batchEditOpen}
        onOpenChange={setBatchEditOpen}
        selected={talents.filter((t) => selectedIds.has(t.id))}
        onApply={handleBatchApply}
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

      {/* 批量删除确认弹窗（2026-10-19） */}
      <Dialog open={batchDeleteOpen} onOpenChange={setBatchDeleteOpen}>
        <DialogContent className="w-[420px]">
          <DialogHeader>
            <DialogTitle>确认批量删除</DialogTitle>
          </DialogHeader>
          <div className="text-sm text-muted-foreground py-3 space-y-2">
            <p>
              确定要删除已勾选的 <span className="font-semibold text-foreground">{selectedIds.size}</span> 位人才吗？此操作不可恢复。
            </p>
            <p className="text-xs break-all">
              {talents
                .filter((t) => selectedIds.has(t.id))
                .slice(0, 10)
                .map((t) => t.name)
                .join('、')}
              {selectedIds.size > 10 ? ` 等 ${selectedIds.size} 人` : ''}
            </p>
          </div>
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

      {/* 智能批量新增（按「部门：姓名 电话 身份证」模板解析并自动归档） */}
      <SmartBatchAddDialog
        open={batchAddOpen}
        onOpenChange={setBatchAddOpen}
        entityLabel="人才"
        existing={talents.map((t) => ({
          id: t.id,
          name: t.name,
          phone: t.phone,
          idCard: t.idCard,
          department: t.department,
        }))}
        departmentCandidates={getDepartmentList()}
        onApply={handleSmartBatchApply}
      />

      {/* 表头设置弹窗（2026-10-17：开放「自行勾选必填项」） */}
      <ColumnConfigDialog
        open={colConfigOpen}
        onOpenChange={setColConfigOpen}
        columns={columnConfigs}
        onSave={handleSaveColumns}
        allowToggleRequired
        getColumnDataCount={getColumnDataCount}
      />

      {/* 导出表头选择弹窗 */}
      <ExportColumnsDialog
        open={exportTarget !== null}
        onOpenChange={(o) => {
          if (!o) setExportTarget(null);
        }}
        title={exportTarget === 'resigned' ? '导出离职人员' : '导出意向人才库'}
        allCount={getAllColumnHeaders('talent').length + customColumns.length}
        visibleCount={visibleColumns.length}
        onConfirm={handleExportConfirm}
      />

      {/* OCR 身份证识别弹窗 */}
      <IdCardOcrDialog
        open={ocrOpen}
        onOpenChange={setOcrOpen}
        onSave={handleOcrSave}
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