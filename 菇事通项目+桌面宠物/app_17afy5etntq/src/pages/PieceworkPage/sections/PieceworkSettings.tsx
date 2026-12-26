import { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useAppData } from '@/components/Layout';
import { confirmAction } from '@/components/ConfirmDialog';
import {
  type IMushroomConfig,
  type IMushroomType,
  type IShiftConfig,
  type IShiftEntry,
  type ShiftType,
} from '@/data/personnel';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Save, RotateCcw, Plus, Trash2, CalendarDays, User, Clock, Warehouse, Building2, Users, CheckCircle2, XCircle, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import EmployeeEditDialog from '@/components/EmployeeEditDialog';
import { type IEmployee } from '@/data/personnel';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import WarehouseNumberSettings from '@/pages/StageProductionPage/sections/WarehouseNumberSettings';
import RoomNumberSettings from '@/pages/StageProductionPage/sections/RoomNumberSettings';

/** 生成唯一菇类ID */
function genMushroomId(): string {
  return `mt${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

/** 生成唯一班次ID */
function genShiftId(): string {
  return `sh${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

/** 深比较两个菇类配置是否相同 */
function isSameConfig(a: IMushroomConfig, b: IMushroomConfig): boolean {
  if (a.types.length !== b.types.length) return false;
  return a.types.every((t, i) => {
    const bt = b.types[i];
    return t.id === bt.id && t.name === bt.name && t.price === bt.price && t.color === bt.color;
  });
}

/** 深比较两个班次配置是否相同 */
function isSameShiftConfig(a: IShiftConfig, b: IShiftConfig): boolean {
  if (a.entries.length !== b.entries.length) return false;
  return a.entries.every((e, i) => {
    const be = b.entries[i];
    return e.id === be.id && e.leaderId === be.leaderId &&
      e.leaderName === be.leaderName && e.date === be.date && e.shift === be.shift;
  });
}

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

/** 标准色卡 */
const STANDARD_COLORS = [
  { hex: '#3b82f6', name: '蓝色' },
  { hex: '#22c55e', name: '绿色' },
  { hex: '#f59e0b', name: '橙色' },
  { hex: '#ef4444', name: '红色' },
  { hex: '#8b5cf6', name: '紫色' },
  { hex: '#06b6d4', name: '青色' },
  { hex: '#ec4899', name: '粉色' },
  { hex: '#84cc16', name: '黄绿' },
  { hex: '#0ea5e9', name: '天蓝' },
  { hex: '#f97316', name: '橘色' },
  { hex: '#6366f1', name: '靛蓝' },
  { hex: '#14b8a6', name: '薄荷' },
];

const DEFAULT_MUSHROOM_COLOR = '#3b82f6';

export default function PieceworkSettings() {
  const {
    mushroomConfig,
    setMushroomConfig,
    pieceworkRecords,
    setPieceworkRecords,
    shiftConfig,
    setShiftConfig,
    employees,
    setEmployees,
    numberConfig,
    setNumberConfig,
  } = useAppData();

  // === 菇类配置表单 ===
  const [form, setForm] = useState<IMushroomConfig>(() => ({
    types: mushroomConfig.types.map((t) => ({ ...t })),
  }));
  const lastSavedRef = useRef<IMushroomConfig>(mushroomConfig);

  // === 班次配置表单 ===
  const [shiftForm, setShiftForm] = useState<IShiftConfig>(() => ({
    entries: shiftConfig.entries.map((e) => ({ ...e })),
  }));
  const lastShiftSavedRef = useRef<IShiftConfig>(shiftConfig);

  // === 班次新增表单 ===
  const [newShiftLeaderId, setNewShiftLeaderId] = useState('');
  const [newShiftYear, setNewShiftYear] = useState(2026);
  const [newShiftMonth, setNewShiftMonth] = useState(7);
  const [newShiftDay, setNewShiftDay] = useState('');
  const [newShiftType, setNewShiftType] = useState<ShiftType>('白班');

  // === 库房设置弹窗 ===
  const [warehouseDialogOpen, setWarehouseDialogOpen] = useState(false);
  const [numberTab, setNumberTab] = useState<'warehouse' | 'room'>('warehouse');

  // === 菇类设置弹窗 ===
  const [mushroomDialogOpen, setMushroomDialogOpen] = useState(false);

  // === 班次设置弹窗 ===
  const [shiftDialogOpen, setShiftDialogOpen] = useState(false);

  // === 批量输入员工姓名功能 ===
  const [batchNamesText, setBatchNamesText] = useState('');
  const [batchMatched, setBatchMatched] = useState<{ employee: IEmployee; selected: boolean }[]>([]);
  const [batchUnmatched, setBatchUnmatched] = useState<string[]>([]);
  const [batchDate, setBatchDate] = useState('');
  const [batchShift, setBatchShift] = useState<ShiftType>('白班');
  const [batchStep, setBatchStep] = useState<'input' | 'result'>('input');

  // === 新增员工弹窗 ===
  const [newEmployeeDialogOpen, setNewEmployeeDialogOpen] = useState(false);
  const [pendingNewEmployeeName, setPendingNewEmployeeName] = useState('');
  const [pendingUnmatched, setPendingUnmatched] = useState<string[]>([]);

  // 当全局菇类配置在外部变化时同步
  useEffect(() => {
    if (!isSameConfig(mushroomConfig, lastSavedRef.current)) {
      setForm({ types: mushroomConfig.types.map((t) => ({ ...t })) });
      lastSavedRef.current = mushroomConfig;
    }
  }, [mushroomConfig]);

  // 当全局班次配置在外部变化时同步
  useEffect(() => {
    if (!isSameShiftConfig(shiftConfig, lastShiftSavedRef.current)) {
      setShiftForm({ entries: shiftConfig.entries.map((e) => ({ ...e })) });
      lastShiftSavedRef.current = shiftConfig;
    }
  }, [shiftConfig]);

  // 可选班长列表（仅职位/岗位为"班长"的人员）
  const leaderOptions = useMemo(
    () => employees.filter((e) => e.position === '班长'),
    [employees]
  );

  const daysInMonth = new Date(newShiftYear, newShiftMonth, 0).getDate();

  // === 菇类配置操作 ===
  const handleSave = () => {
    if (form.types.length === 0) {
      toast.error('至少保留一个菇类');
      return;
    }
    const emptyName = form.types.find((t) => !t.name.trim());
    if (emptyName) {
      toast.error('菇类名称不能为空');
      return;
    }
    const invalidPrice = form.types.find((t) => t.price <= 0);
    if (invalidPrice) {
      toast.error(`"${invalidPrice.name}"的单价必须大于0`);
      return;
    }
    const names = form.types.map((t) => t.name.trim());
    if (new Set(names).size !== names.length) {
      toast.error('菇类名称不能重复');
      return;
    }

    const newConfig: IMushroomConfig = { types: form.types.map((t) => ({ ...t })) };
    lastSavedRef.current = newConfig;
    setMushroomConfig(newConfig);

    // 同步清理计件记录中已删除的菇类数据
    const validTypeIds = new Set(newConfig.types.map((t) => t.id));
    let hasCleanup = false;
    const cleanedRecords = pieceworkRecords.map((record) => {
      const oldKeys = Object.keys(record.mushrooms);
      const allValid = oldKeys.every((k) => validTypeIds.has(k));
      if (allValid) return record;
      hasCleanup = true;
      const newMushrooms: Record<string, number> = {};
      for (const [key, val] of Object.entries(record.mushrooms)) {
        if (validTypeIds.has(key)) {
          newMushrooms[key] = val;
        }
      }
      return { ...record, mushrooms: newMushrooms };
    });
    if (hasCleanup) {
      setPieceworkRecords(cleanedRecords);
    }

    toast.success('菇类配置已保存，已同步至关联系统');
  };

  const handleReset = () => {
    setForm({ types: mushroomConfig.types.map((t) => ({ ...t })) });
    toast.info('已恢复上次保存的配置');
  };

  const handleAddType = () => {
    const newType: IMushroomType = {
      id: genMushroomId(),
      name: '',
      price: 0,
      color: DEFAULT_MUSHROOM_COLOR,
    };
    setForm((prev) => ({ types: [...prev.types, newType] }));
  };

  const handleRemoveType = async (id: string) => {
    const target = form.types.find((t) => t.id === id);
    if (!target) return;
    const ok = await confirmAction({
      title: '删除菇类',
      description: `确定要删除「${target.name || '未命名菇类'}」吗？`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    setForm((prev) => ({ types: prev.types.filter((t) => t.id !== id) }));
  };

  const handleTypeChange = (id: string, field: 'name' | 'price' | 'color', value: string | number) => {
    setForm((prev) => ({
      types: prev.types.map((t) =>
        t.id === id ? { ...t, [field]: field === 'price' ? Number(value) : value } : t
      ),
    }));
  };

  // === 班次配置操作 ===

  /** 添加班次条目到表单（未保存） */
  const handleAddShiftEntry = () => {
    if (!newShiftLeaderId) {
      toast.error('请选择班长');
      return;
    }
    const dayNum = parseInt(newShiftDay, 10);
    if (!dayNum || dayNum < 1 || dayNum > daysInMonth) {
      toast.error(`请输入有效日期（1-${daysInMonth}）`);
      return;
    }
    const leader = employees.find((e) => e.id === newShiftLeaderId);
    if (!leader) {
      toast.error('班长信息无效');
      return;
    }
    const dateStr = `${newShiftYear}-${String(newShiftMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;

    // 检查是否已存在相同班长+日期的条目
    const existing = shiftForm.entries.find(
      (e) => e.leaderId === newShiftLeaderId && e.date === dateStr
    );
    if (existing) {
      // 更新已有条目的班次
      setShiftForm((prev) => ({
        entries: prev.entries.map((e) =>
          e.id === existing.id ? { ...e, shift: newShiftType } : e
        ),
      }));
      toast.info(`已更新 ${leader.name} 在 ${dateStr} 的班次为${newShiftType}`);
    } else {
      const newEntry: IShiftEntry = {
        id: genShiftId(),
        leaderId: newShiftLeaderId,
        leaderName: leader.name,
        date: dateStr,
        shift: newShiftType,
      };
      setShiftForm((prev) => ({ entries: [...prev.entries, newEntry] }));
    }

    // 重置部分输入
    setNewShiftDay('');
  };

  /** 删除班次条目（从表单中） */
  const handleRemoveShiftEntry = (id: string) => {
    setShiftForm((prev) => ({ entries: prev.entries.filter((e) => e.id !== id) }));
  };

  /** 保存班次配置，并自动填充备注 */
  const handleSaveShift = () => {
    const newShiftCfg: IShiftConfig = {
      entries: shiftForm.entries.map((e) => ({ ...e })),
    };
    lastShiftSavedRef.current = newShiftCfg;
    setShiftConfig(newShiftCfg);

    // 自动填充备注：对于每个班次条目，
    // 找到班长本人 + 直属主管为班长姓名的人员，
    // 将班次信息写入其在对应日期的计件记录备注中
    let updatedCount = 0;
    setPieceworkRecords((prev) => {
      const updated = [...prev];
      for (const entry of newShiftCfg.entries) {
        const leaderName = entry.leaderName;
        // 匹配人员：班长本人 或 直属主管(supervisor)为班长姓名的人员
        const targetEmployees = employees.filter(
          (e) => e.id === entry.leaderId || e.supervisor === leaderName
        );
        const remarkText = `${entry.shift}（班长：${leaderName}）`;

        for (const emp of targetEmployees) {
          const idx = updated.findIndex(
            (r) => r.employeeId === emp.id && r.date === entry.date
          );
          if (idx >= 0) {
            // 已有记录，更新备注
            if (updated[idx].remark !== remarkText) {
              updated[idx] = { ...updated[idx], remark: remarkText };
              updatedCount++;
            }
          } else {
            // 无记录，创建带备注的空记录
            const mushrooms: Record<string, number> = {};
            mushroomConfig.types.forEach((mt) => { mushrooms[mt.id] = 0; });
            updated.push({
              id: `pw${Date.now()}_${emp.id}`,
              employeeId: emp.id,
              date: entry.date,
              mushrooms,
              remark: remarkText,
            });
            updatedCount++;
          }
        }
      }
      return updated;
    });

    toast.success(`班次配置已保存，已自动更新 ${updatedCount} 条记录的备注`);
  };

  const handleResetShift = () => {
    setShiftForm({ entries: shiftConfig.entries.map((e) => ({ ...e })) });
    toast.info('已恢复上次保存的班次配置');
  };

  // === 批量输入员工姓名识别 ===

  const handleBatchRecognize = useCallback(() => {
    const rawNames = batchNamesText
      .split(/[\n,，、\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    if (rawNames.length === 0) {
      toast.warning('请输入员工姓名');
      return;
    }

    const matched: { employee: IEmployee; selected: boolean }[] = [];
    const unmatched: string[] = [];

    rawNames.forEach((name) => {
      const found = employees.find((e) => e.name === name || e.name.includes(name));
      if (found) {
        matched.push({ employee: found, selected: true });
      } else {
        unmatched.push(name);
      }
    });

    setBatchMatched(matched);
    setBatchUnmatched(unmatched);
    setBatchStep('result');

    if (matched.length === 0 && unmatched.length > 0) {
      toast.warning(`未匹配到 ${unmatched.length} 个人员，请确认或新增`);
    } else {
      toast.success(`识别完成：匹配 ${matched.length} 人，未匹配 ${unmatched.length} 人`);
    }
  }, [batchNamesText, employees]);

  const handleToggleMatched = useCallback((index: number) => {
    setBatchMatched((prev) =>
      prev.map((m, i) => (i === index ? { ...m, selected: !m.selected } : m))
    );
  }, []);

  const handleBatchAssign = useCallback(() => {
    const selectedEmployees = batchMatched.filter((m) => m.selected).map((m) => m.employee);
    if (selectedEmployees.length === 0) {
      toast.warning('请至少选择一名员工');
      return;
    }
    if (!batchDate) {
      toast.warning('请选择日期');
      return;
    }

    const remarkText = `${batchShift}（批量分配）`;
    let updatedCount = 0;

    setPieceworkRecords((prev) => {
      const updated = [...prev];
      for (const emp of selectedEmployees) {
        const idx = updated.findIndex(
          (r) => r.employeeId === emp.id && r.date === batchDate
        );
        if (idx >= 0) {
          if (updated[idx].remark !== remarkText) {
            updated[idx] = { ...updated[idx], remark: remarkText };
            updatedCount++;
          }
        } else {
          const mushrooms: Record<string, number> = {};
          mushroomConfig.types.forEach((mt) => { mushrooms[mt.id] = 0; });
          updated.push({
            id: `pw_bulk_${Date.now()}_${emp.id}`,
            employeeId: emp.id,
            date: batchDate,
            mushrooms,
            remark: remarkText,
          });
          updatedCount++;
        }
      }
      return updated;
    });

    // 联动：将已选员工ID写入「员工计件已包含人员」缓存
    try {
      const INCLUDED_KEY = 'piecework_included_employees';
      const stored = localStorage.getItem(INCLUDED_KEY);
      let includedIds: string[] = [];
      if (stored) {
        includedIds = JSON.parse(stored);
      } else {
        // 默认包含所有在职员工
        includedIds = employees.filter((e) => !e.resignationDate).map((e) => e.id);
      }
      const newIds = selectedEmployees.map((e) => e.id).filter((id) => !includedIds.includes(id));
      if (newIds.length > 0) {
        includedIds = [...includedIds, ...newIds];
        localStorage.setItem(INCLUDED_KEY, JSON.stringify(includedIds));
      }
    } catch {
      // ignore
    }

    toast.success(`已批量分配 ${selectedEmployees.length} 名员工 ${batchShift}（${batchDate}），更新 ${updatedCount} 条计件记录`);

    setBatchNamesText('');
    setBatchMatched([]);
    setBatchUnmatched([]);
    setBatchDate('');
    setBatchStep('input');
  }, [batchMatched, batchDate, batchShift, setPieceworkRecords, mushroomConfig, employees]);

  const handleOpenNewEmployee = useCallback((name: string) => {
    setPendingNewEmployeeName(name);
    setPendingUnmatched(batchUnmatched.filter((n) => n !== name));
    setNewEmployeeDialogOpen(true);
  }, [batchUnmatched]);

  const handleNewEmployeeSaved = useCallback((employee: IEmployee) => {
    const remaining = pendingUnmatched.filter((n) => n !== employee.name);
    if (remaining.length === 0) {
      setNewEmployeeDialogOpen(false);
      setBatchUnmatched([]);
      const newMatched = [...batchMatched, { employee, selected: true }];
      setBatchMatched(newMatched);
      toast.success(`已新增「${employee.name}」，请确认后分配班次`);
    } else {
      setPendingUnmatched(remaining);
      toast.success(`已新增「${employee.name}」，还有 ${remaining.length} 个未匹配`);
    }
  }, [pendingUnmatched, batchMatched]);

  const handleOpenNextUnmatched = useCallback(() => {
    if (pendingUnmatched.length > 0) {
      setPendingNewEmployeeName(pendingUnmatched[0]);
    } else {
      setNewEmployeeDialogOpen(false);
    }
  }, [pendingUnmatched]);

  // 按日期分组展示班次条目
  const groupedShiftEntries = useMemo(() => {
    const groups: Record<string, IShiftEntry[]> = {};
    [...shiftForm.entries]
      .sort((a, b) => a.date.localeCompare(b.date))
      .forEach((e) => {
        if (!groups[e.date]) groups[e.date] = [];
        groups[e.date].push(e);
      });
    return groups;
  }, [shiftForm.entries]);

  return (
    <div className="flex flex-col h-full p-4 gap-3 overflow-auto">
      {/* === 菇类及单价设置（按钮 + 弹窗） === */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <RotateCcw className="size-5 text-success" />
            菇类及单价设置
          </h2>
          <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
            已配置 {form.types.length} 个菇类
          </span>
        </div>
        <Dialog open={mushroomDialogOpen} onOpenChange={setMushroomDialogOpen}>
          <DialogTrigger asChild>
            <button
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-success text-white hover:bg-success transition-colors"
            >
              <RotateCcw className="size-3.5" />
              打开菇类设置
            </button>
          </DialogTrigger>
          <DialogContent className="max-w-[960px] max-h-[92vh] flex flex-col">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <RotateCcw className="size-5 text-success" />
                菇类及单价设置
              </DialogTitle>
            </DialogHeader>
            <div className="flex-1 min-h-0 overflow-auto px-6">
              <div className="flex items-center gap-2 mb-3">
                <button
                  onClick={handleReset}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                >
                  <RotateCcw className="size-3.5" />
                  恢复
                </button>
                <button
                  onClick={handleSave}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  <Save className="size-3.5" />
                  保存配置
                </button>
              </div>

              <div className="space-y-3">
                {form.types.map((mt, idx) => (
                  <div key={mt.id} className="border rounded-lg p-4 bg-card flex items-center gap-4">
                    <div className="w-8 h-8 rounded-full bg-primary/10 text-primary flex items-center justify-center text-xs font-medium shrink-0">
                      {idx + 1}
                    </div>
                    <div className="flex-1 grid grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label className="text-xs text-muted-foreground">菇类名称</label>
                        <input
                          type="text"
                          value={mt.name}
                          onChange={(e) => handleTypeChange(mt.id, 'name', e.target.value)}
                          placeholder={`菇类 ${idx + 1}`}
                          className="w-full px-3 py-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs text-muted-foreground">单价（元/kg）</label>
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={mt.price}
                          onChange={(e) => handleTypeChange(mt.id, 'price', e.target.value)}
                          placeholder="0.0"
                          className="w-full px-3 py-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs text-muted-foreground">色卡（关联看板分析）</label>
                        <div className="flex items-center gap-2">
                          <div
                            className="w-9 h-9 rounded-md border border-border shrink-0"
                            style={{ backgroundColor: mt.color }}
                            title={mt.color}
                          />
                          <Select
                            value={mt.color}
                            onValueChange={(v) => handleTypeChange(mt.id, 'color', v)}
                          >
                            <SelectTrigger className="flex-1 h-9 text-sm">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {STANDARD_COLORS.map((c) => (
                                <SelectItem key={c.hex} value={c.hex}>
                                  <div className="flex items-center gap-2">
                                    <div
                                      className="size-4 rounded border border-border"
                                      style={{ backgroundColor: c.hex }}
                                    />
                                    <span>{c.name}</span>
                                  </div>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => handleRemoveType(mt.id)}
                      className="p-2 text-muted-foreground hover:text-destructive transition-colors shrink-0"
                      title="删除此菇类"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}

                <button
                  onClick={handleAddType}
                  className="w-full flex items-center justify-center gap-2 py-3 border-2 border-dashed border-border rounded-lg text-sm text-muted-foreground hover:border-primary hover:text-primary transition-colors"
                >
                  <Plus className="size-4" />
                  新增菇类
                </button>
              </div>

              <div className="text-xs text-muted-foreground bg-muted rounded-md p-3 mt-3">
                保存后，配置将同步至员工产能计件、看板分析等关联系统中。新增菇类后，各关联区域会自动增加对应列及计算逻辑。删除菇类后，对应产量数据将被清除。
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* === 班次设置（按钮 + 弹窗） === */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Clock className="size-5 text-info" />
            班次设置
          </h2>
          <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
            已配置 {shiftForm.entries.length} 条班次
          </span>
        </div>
        <Dialog open={shiftDialogOpen} onOpenChange={setShiftDialogOpen}>
          <DialogTrigger asChild>
            <button
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-info text-white hover:bg-info transition-colors"
            >
              <Clock className="size-3.5" />
              打开班次设置
            </button>
          </DialogTrigger>
          <DialogContent className="max-w-[960px] max-h-[92vh] flex flex-col">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Clock className="size-5 text-info" />
                班次设置
              </DialogTitle>
            </DialogHeader>
            <div className="flex-1 min-h-0 overflow-auto px-6">
              <div className="flex items-center gap-2 mb-3">
                <button
                  onClick={handleResetShift}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                >
                  <RotateCcw className="size-3.5" />
                  恢复
                </button>
                <button
                  onClick={handleSaveShift}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  <Save className="size-3.5" />
                  保存班次
                </button>
              </div>

              {/* 新增班次条目 */}
              <div className="border rounded-lg p-5 bg-card space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-foreground flex items-center gap-1">
                      <User className="size-3 text-primary" />
                      选择班长
                    </label>
                    <Select value={newShiftLeaderId} onValueChange={setNewShiftLeaderId}>
                      <SelectTrigger className="h-9 text-sm">
                        <SelectValue placeholder="选择班长" />
                      </SelectTrigger>
                      <SelectContent>
                        {leaderOptions.map((emp) => (
                          <SelectItem key={emp.id} value={emp.id}>
                            {emp.name}（{emp.department}）
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-foreground flex items-center gap-1">
                      <CalendarDays className="size-3 text-primary" />
                      选择日期
                    </label>
                    <div className="flex gap-1.5">
                      <Select value={String(newShiftYear)} onValueChange={(v) => setNewShiftYear(Number(v))}>
                        <SelectTrigger className="h-9 text-xs w-[78px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {YEAR_OPTIONS.map((y) => <SelectItem key={y} value={String(y)}>{y}年</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={String(newShiftMonth)} onValueChange={(v) => setNewShiftMonth(Number(v))}>
                        <SelectTrigger className="h-9 text-xs w-[62px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {MONTH_OPTIONS.map((m) => <SelectItem key={m} value={String(m)}>{m}月</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <input
                        type="number"
                        min={1}
                        max={daysInMonth}
                        placeholder="日"
                        value={newShiftDay}
                        onChange={(e) => setNewShiftDay(e.target.value)}
                        className="w-[56px] h-9 px-2 text-xs border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-ring text-center"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-foreground flex items-center gap-1">
                      <Clock className="size-3 text-primary" />
                      选择班次
                    </label>
                    <Select value={newShiftType} onValueChange={(v) => setNewShiftType(v as ShiftType)}>
                      <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="白班">白班</SelectItem>
                        <SelectItem value="夜班">夜班</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <button
                  onClick={handleAddShiftEntry}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-dashed border-primary/40 bg-primary/5 text-primary hover:bg-primary/10 hover:border-primary/60 transition-colors h-9"
                >
                  <Plus className="size-3.5" />
                  添加班次
                </button>
              </div>

              {/* 班次配置列表 */}
              {shiftForm.entries.length === 0 ? (
                <div className="text-center text-muted-foreground text-sm py-8 border border-dashed rounded-lg bg-muted/30 mt-3">
                  暂无班次配置，请在上方添加
                </div>
              ) : (
                <div className="space-y-3 mt-3">
                  {Object.entries(groupedShiftEntries).map(([date, entries]) => (
                    <div key={date} className="border rounded-lg p-3 bg-card">
                      <div className="text-xs font-medium text-muted-foreground mb-2 pb-1.5 border-b border-border flex items-center gap-1.5">
                        <CalendarDays className="size-3" />
                        {date}
                      </div>
                      <div className="space-y-2">
                        {entries.map((entry) => (
                          <div key={entry.id} className="flex items-center gap-3">
                            <div className="flex-1 flex items-center gap-2.5">
                              <span className="text-sm font-medium">{entry.leaderName}</span>
                              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                                entry.shift === '白班'
                                  ? 'bg-warning/10 text-warning border border-warning/25'
                                  : 'bg-info/10 text-info border border-info/25'
                              }`}>
                                {entry.shift}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                → 班长本人 + 直属主管为「{entry.leaderName}」的人员
                              </span>
                            </div>
                            <button
                              onClick={() => handleRemoveShiftEntry(entry.id)}
                              className="p-1.5 text-muted-foreground hover:text-destructive transition-colors shrink-0"
                              title="删除此班次配置"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="text-xs text-muted-foreground bg-muted rounded-md p-3 mt-3">
                保存班次配置后，系统将自动为所选择班长本人及直属主管为该班长的人员，在对应日期的计件记录备注列中填入班次信息（如"白班（班长：张三）"）。
              </div>

              {/* === 批量输入员工姓名 === */}
              <div className="border-t border-border my-4 pt-4">
                <div className="flex items-center gap-2 mb-3">
                  <Users className="size-4 text-info" />
                  <h3 className="text-sm font-semibold">批量输入员工姓名分配班次</h3>
                  <span className="text-xs text-muted-foreground">（支持换行、逗号、空格分隔）</span>
                </div>

                {batchStep === 'input' ? (
                  <div className="border rounded-lg p-4 bg-card space-y-3">
                    <textarea
                      value={batchNamesText}
                      onChange={(e) => setBatchNamesText(e.target.value)}
                      placeholder="请输入员工姓名，支持多种分隔方式：&#10;张三 李四 王五&#10;赵六,钱七,孙八&#10;周九&#10;吴十"
                      className="w-full h-24 px-3 py-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring resize-none font-mono"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleBatchRecognize}
                        className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-info text-white hover:bg-info transition-colors"
                      >
                        <Users className="size-3.5" />
                        识别姓名
                      </button>
                      <button
                        onClick={() => { setBatchNamesText(''); }}
                        className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                      >
                        清空
                      </button>
                      <span className="text-xs text-muted-foreground ml-auto">
                        已输入 {batchNamesText.split(/[\n,，、\s]+/).filter((s) => s.trim()).length} 个姓名
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="border rounded-lg p-4 bg-card space-y-3">
                    {/* 匹配结果 */}
                    <div className="text-xs font-medium text-foreground flex items-center gap-1.5">
                      <CheckCircle2 className="size-3.5 text-success" />
                      已匹配 ({batchMatched.length} 人)
                    </div>
                    {batchMatched.length > 0 ? (
                      <div className="space-y-1.5">
                        {batchMatched.map((m, idx) => (
                          <label
                            key={m.employee.id}
                            className={`flex items-center gap-2 px-3 py-2 rounded-md border cursor-pointer transition-colors ${
                              m.selected
                                ? 'border-success/25 bg-success/10'
                                : 'border-border bg-background hover:bg-muted/50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={m.selected}
                              onChange={() => handleToggleMatched(idx)}
                              className="w-3.5 h-3.5"
                            />
                            <span className="text-sm font-medium">{m.employee.name}</span>
                            <span className="text-xs text-muted-foreground">
                              （{m.employee.department} · {m.employee.position}）
                            </span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground bg-muted rounded p-2 text-center">
                        无匹配人员
                      </div>
                    )}

                    {/* 未匹配结果 */}
                    {batchUnmatched.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-xs font-medium text-warning flex items-center gap-1.5 mt-2">
                          <XCircle className="size-3.5" />
                          未匹配 ({batchUnmatched.length} 人) — 点击可新增员工
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {batchUnmatched.map((name) => (
                            <button
                              key={name}
                              onClick={() => handleOpenNewEmployee(name)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-warning/25 bg-warning/10 text-warning hover:bg-warning/15 hover:border-warning/25 transition-colors"
                            >
                              <UserPlus className="size-3" />
                              {name}
                            </button>
                          ))}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          点击任意未匹配姓名可新增员工信息，新增后自动加入已匹配列表
                        </div>
                      </div>
                    )}

                    {/* 日期和班次选择 */}
                    <div className="grid grid-cols-2 gap-3 pt-2">
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-foreground flex items-center gap-1">
                          <CalendarDays className="size-3 text-primary" />
                          选择日期
                        </label>
                        <input
                          type="date"
                          value={batchDate}
                          onChange={(e) => setBatchDate(e.target.value)}
                          className="w-full h-9 px-3 text-sm border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-foreground flex items-center gap-1">
                          <Clock className="size-3 text-primary" />
                          选择班次
                        </label>
                        <Select value={batchShift} onValueChange={(v) => setBatchShift(v as ShiftType)}>
                          <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="白班">白班</SelectItem>
                            <SelectItem value="夜班">夜班</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    {/* 操作按钮 */}
                    <div className="flex items-center gap-2 pt-2">
                      <button
                        onClick={handleBatchAssign}
                        disabled={batchMatched.filter((m) => m.selected).length === 0}
                        className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-info text-white hover:bg-info transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <CheckCircle2 className="size-3.5" />
                        确认分配 ({batchMatched.filter((m) => m.selected).length} 人)
                      </button>
                      <button
                        onClick={() => {
                          setBatchStep('input');
                          setBatchMatched([]);
                          setBatchUnmatched([]);
                        }}
                        className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                      >
                        重新输入
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* === 新增员工弹窗（用于未匹配姓名快速新增） === */}
      <EmployeeEditDialog
        open={newEmployeeDialogOpen}
        onOpenChange={(open) => {
          setNewEmployeeDialogOpen(open);
          if (!open && pendingUnmatched.length > 0) {
            handleOpenNextUnmatched();
          }
        }}
        employee={null}
        prefillName={pendingNewEmployeeName || undefined}
        onSaved={(emp) => {
          handleNewEmployeeSaved(emp);
          if (pendingUnmatched.length > 0) {
            setPendingNewEmployeeName(pendingUnmatched[0]);
          }
        }}
      />

      {/* === 库房与生育室设置（按钮 + 弹窗） === */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Warehouse className="size-5 text-warning" />
            库房与生育室设置
          </h2>
          <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
            {numberConfig.warehouseNumbers.length} 库房 / {numberConfig.roomNumbers.length} 生育室
          </span>
        </div>
        <Dialog open={warehouseDialogOpen} onOpenChange={setWarehouseDialogOpen}>
          <DialogTrigger asChild>
            <button
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-warning text-white hover:bg-warning transition-colors"
            >
              <Warehouse className="size-3.5" />
              打开编号设置
            </button>
          </DialogTrigger>
          <DialogContent className="max-w-[960px] max-h-[92vh] flex flex-col">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Warehouse className="size-5 text-warning" />
                编号设置（库房 / 生育室）
              </DialogTitle>
            </DialogHeader>
            <div className="flex items-center gap-1 px-4 border-b border-border shrink-0">
              <button
                onClick={() => setNumberTab('warehouse')}
                className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                  numberTab === 'warehouse'
                    ? 'border-warning text-warning'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                <Warehouse className="size-3.5" />
                库房编号设置
              </button>
              <button
                onClick={() => setNumberTab('room')}
                className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                  numberTab === 'room'
                    ? 'border-info text-info'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                <Building2 className="size-3.5" />
                生育室编号设置
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              {numberTab === 'warehouse' ? (
                <WarehouseNumberSettings />
              ) : (
                <RoomNumberSettings />
              )}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
