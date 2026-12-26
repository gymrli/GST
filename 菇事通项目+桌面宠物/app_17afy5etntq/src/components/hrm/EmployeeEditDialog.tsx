import { useState, useEffect, useCallback, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { formatDateYmd } from '@/lib/dateFormat';
import { type IEmployee } from '@/data/personnel';
import { type ColumnConfig } from '@/components/hrm/ColumnConfigDialog';
import { findMissingRequiredColumn, getRequiredColumns } from '@/components/hrm/requiredFields';
import { isPlaceholderValue } from '@/services/personStatusParser';
import PersonQrCode from '@/components/hrm/PersonQrCode';
import {
  calculateGenderFromIdCard,
  calculateAgeFromIdCard,
  getDepartmentList,
  addDepartments,
  transferEmployeeToTalentById,
  getTalentByIdCard,
} from '@/data/hrmService';

const GENDER_OPTIONS = ['男', '女'];
const PROCESS_STATUS_OPTIONS = ['未办理', '办理中', '已办理'];

type EmployeeFormData = Omit<IEmployee, 'id'>;

const EMPTY_FORM: EmployeeFormData = {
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
};

interface EmployeeEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee: IEmployee | null;
  onSave: (data: EmployeeFormData, id: string | null) => void;
  /**
   * 自定义表头（表头设置里新增的列）
   *
   * 2026-10-17 修复：此前新增表头后，本弹窗没有任何对应输入区，
   * 表格里该列永远空白。现在按 isCustom 列动态渲染输入框，
   * 值存 `employee.customValues[列key]`。
   */
  customColumns?: ColumnConfig[];
  /**
   * 完整列配置（2026-10-17 新增）
   *
   * 「表头设置 → 自行勾选必填项」的落地处：传入后按其中的 required 做动态必填校验，
   * 并在对应字段标签上打星号。不传时不做任何必填校验（保持旧行为）。
   * 同时这里也是自定义列（isCustom）的来源，优先于 customColumns。
   */
  columnConfigs?: ColumnConfig[];
}

/** 带必填星号的标签（星号由表头设置里的勾选决定，不再写死） */
function FieldLabel({
  text,
  required,
  className,
}: {
  text: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <Label className={className || 'text-sm font-medium'}>
      {text}
      {required && <span className="text-destructive"> *</span>}
    </Label>
  );
}

export default function EmployeeEditDialog({
  open,
  onOpenChange,
  employee,
  onSave,
  customColumns = [],
  columnConfigs,
}: EmployeeEditDialogProps) {
  const isEditing = !!employee;
  const [form, setForm] = useState<EmployeeFormData>({ ...EMPTY_FORM });

  /** 参与必填校验 / 星号展示的列配置（未开启时不校验） */
  const effectiveColumns = columnConfigs || [];
  /** 自定义列来源：优先完整配置里的 isCustom 列 */
  const effectiveCustomColumns = columnConfigs
    ? columnConfigs.filter((c) => c.isCustom)
    : customColumns;
  /** 该字段是否被勾选为必填（隐藏列不参与，避免填不了） */
  const isRequired = useCallback(
    (key: string) => getRequiredColumns(effectiveColumns).some((c) => c.key === key),
    [effectiveColumns]
  );
  /**
   * 部门候选项（2026-10-17：可自定义/新增）
   * 打开弹窗时刷新一次：内置默认 + 用户自定义 + 现有员工档案中出现的部门。
   */
  const [departments, setDepartments] = useState<string[]>(() => getDepartmentList());
  /** 正在「新增部门」的输入态 */
  const [addingDept, setAddingDept] = useState(false);
  const [newDeptName, setNewDeptName] = useState('');
  const [resignConfirmOpen, setResignConfirmOpen] = useState(false);
  const [rehireWarningOpen, setRehireWarningOpen] = useState(false);
  const [pendingSave, setPendingSave] = useState<EmployeeFormData | null>(null);

  useEffect(() => {
    if (open) {
      setDepartments(getDepartmentList());
      setAddingDept(false);
      setNewDeptName('');
      if (employee) {
        setForm({
          name: employee.name,
          gender: employee.gender,
          // 2026-10-20：占位星号（状态识别建档、尚未补录）打开时视为空，
          // 否则输入框里是一串 *，用户得先手动删掉才能填真实号码
          phone: isPlaceholderValue(employee.phone) ? '' : employee.phone,
          idCard: isPlaceholderValue(employee.idCard) ? '' : employee.idCard,
          age: employee.age,
          department: employee.department,
          position: employee.position,
          supervisor: employee.supervisor,
          hireDate: employee.hireDate,
          education: employee.education,
          address: employee.address,
          householdAddress: employee.householdAddress,
          bankAccount: employee.bankAccount,
          bankName: employee.bankName,
          emergencyContact: employee.emergencyContact,
          emergencyPhone: employee.emergencyPhone,
          isRegularEmployee: employee.isRegularEmployee,
          regularizationDate: employee.regularizationDate || '',
          resignationProcessStatus: employee.resignationProcessStatus,
          resignationDate: employee.resignationDate,
          remarks: employee.remarks || '',
          // 自定义列：整份带上（含已隐藏的列），避免保存时把已有值冲掉
          customValues: { ...(employee.customValues || {}) },
        });
      } else {
        setForm({
          ...EMPTY_FORM,
          customValues: {},
          hireDate: new Date().toISOString().slice(0, 10),
        });
      }
    }
  }, [open, employee]);

  const updateForm = useCallback(
    (key: keyof EmployeeFormData, value: string | number | boolean) => {
      setForm((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  /** 自定义表头取值更新（key 为表头设置里生成的列 key） */
  const updateCustomValue = useCallback((key: string, value: string) => {
    setForm((prev) => ({
      ...prev,
      customValues: { ...(prev.customValues || {}), [key]: value },
    }));
  }, []);

  const handleIdCardChange = useCallback(
    (value: string) => {
      setForm((prev) => {
        const next = { ...prev, idCard: value };
        if (value.length === 18) {
          const gender = calculateGenderFromIdCard(value);
          if (gender) next.gender = gender;
          const age = calculateAgeFromIdCard(value);
          if (age !== null) next.age = age;
        }
        return next;
      });
    },
    []
  );

  /** 下拉候选项：保证「员工当前部门」即使不在候选里也能正确回显 */
  const deptOptions = useMemo(() => {
    const cur = (form.department || '').trim();
    if (cur && !departments.includes(cur)) return [cur, ...departments];
    return departments;
  }, [departments, form.department]);

  /** 新增部门并直接选中（同名已存在时只选中，不重复新增） */
  const handleAddDepartment = useCallback(() => {
    const name = newDeptName.trim();
    if (!name) {
      toast.error('请输入部门名称');
      return;
    }
    const added = addDepartments([name]);
    setDepartments(getDepartmentList());
    updateForm('department', name);
    setNewDeptName('');
    setAddingDept(false);
    if (added.length > 0) toast.success(`已新增部门「${name}」`);
    else toast.info(`部门「${name}」已存在，已选中`);
  }, [newDeptName, updateForm]);

  const executeSave = useCallback(
    (data: EmployeeFormData) => {
      onSave(data, employee?.id || null);
      onOpenChange(false);
    },
    [employee, onSave, onOpenChange]
  );

  const handleSave = useCallback(() => {
    // 姓名是员工档案的识别主键，无论如何都要填（表头设置里勾不勾都生效）
    if (!form.name.trim()) {
      toast.error('姓名不能为空');
      return;
    }
    // 动态必填校验（表头设置里自行勾选的列）
    const missing = findMissingRequiredColumn(form, effectiveColumns);
    if (missing) {
      toast.error(`${missing}不能为空`);
      return;
    }

    const dataToSave: EmployeeFormData = { ...form };

    if (!dataToSave.householdAddress.trim() && dataToSave.address.trim()) {
      dataToSave.householdAddress = dataToSave.address;
    }

    if (isEditing && dataToSave.resignationDate) {
      setPendingSave(dataToSave);
      setResignConfirmOpen(true);
      return;
    }

    if (!isEditing && dataToSave.idCard) {
      const existingTalent = getTalentByIdCard(dataToSave.idCard);
      if (existingTalent && existingTalent.resignStatus === '离职') {
        setPendingSave(dataToSave);
        setRehireWarningOpen(true);
        return;
      }
    }

    executeSave(dataToSave);
  }, [form, isEditing, executeSave, effectiveColumns]);

  const handleResignConfirm = useCallback(() => {
    if (!pendingSave) return;
    // 2026-10-22：改按员工 id 定位（占位身份证的档案按身份证匹配不到，还可能误删他人）
    if (employee?.id) {
      const ok = transferEmployeeToTalentById(employee.id, pendingSave.resignationDate || undefined);
      if (ok) toast.success('员工已离职，资料已退回人才库');
      else toast.error('退回人才库失败：未找到该员工');
    }
    setResignConfirmOpen(false);
    setPendingSave(null);
    onOpenChange(false);
  }, [pendingSave, employee, onOpenChange]);

  const handleRehireConfirm = useCallback(() => {
    if (!pendingSave) return;
    setRehireWarningOpen(false);
    executeSave(pendingSave);
    setPendingSave(null);
  }, [pendingSave, executeSave]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-[720px] max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{isEditing ? '编辑员工' : '新增员工'}</DialogTitle>
          </DialogHeader>

          <div className="py-4 space-y-5">
            <fieldset className="space-y-3 rounded-lg border border-border p-4">
              <legend className="text-sm font-medium text-foreground px-2">基本信息</legend>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <FieldLabel text="姓名" required={isRequired('name')} />
                  <Input
                    value={form.name}
                    onChange={(e) => updateForm('name', e.target.value)}
                    placeholder="请输入姓名"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="性别" required={isRequired('gender')} />
                  <div className="flex items-start gap-3">
                    <Select
                      value={form.gender}
                      onValueChange={(v) => updateForm('gender', v)}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {GENDER_OPTIONS.map((g) => (
                          <SelectItem key={g} value={g}>
                            {g}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <PersonQrCode />
                  </div>
                </div>

                <div className="space-y-2">
                  <FieldLabel text="联系电话" required={isRequired('phone')} />
                  <Input
                    value={form.phone}
                    onChange={(e) => updateForm('phone', e.target.value)}
                    placeholder="请输入联系电话"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="身份证号码" required={isRequired('idCard')} />
                  <Input
                    value={form.idCard}
                    onChange={(e) => handleIdCardChange(e.target.value)}
                    placeholder="请输入身份证号码"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="年龄" required={isRequired('age')} />
                  <Input
                    type="number"
                    min={0}
                    max={120}
                    value={form.age}
                    readOnly
                    className="bg-muted"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="学历" required={isRequired('education')} />
                  <Input
                    value={form.education}
                    onChange={(e) => updateForm('education', e.target.value)}
                    placeholder="请输入学历"
                  />
                </div>
              </div>
            </fieldset>

            <fieldset className="space-y-3 rounded-lg border border-border p-4">
              <legend className="text-sm font-medium text-foreground px-2">工作信息</legend>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <FieldLabel text="部门" required={isRequired('department')} />
                    {/* 2026-10-17：部门可自定义/新增（内联新增，确认后自动选中） */}
                    <button
                      type="button"
                      className="inline-flex items-center gap-0.5 text-2xs text-primary hover:underline"
                      onClick={() => {
                        setAddingDept((v) => !v);
                        setNewDeptName('');
                      }}
                    >
                      <Plus className="size-3" />
                      {addingDept ? '收起' : '新增部门'}
                    </button>
                  </div>
                  <Select
                    value={form.department}
                    onValueChange={(v) => updateForm('department', v)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="请选择部门" />
                    </SelectTrigger>
                    <SelectContent>
                      {deptOptions.map((d) => (
                        <SelectItem key={d} value={d}>
                          {d}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {addingDept && (
                    <div className="flex items-center gap-1.5 rounded-md border border-dashed border-primary/40 bg-primary/5 p-1.5">
                      <Input
                        value={newDeptName}
                        onChange={(e) => setNewDeptName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddDepartment();
                          } else if (e.key === 'Escape') {
                            setAddingDept(false);
                            setNewDeptName('');
                          }
                        }}
                        placeholder="输入新部门名称"
                        className="h-7 text-xs"
                        autoFocus
                      />
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 px-2 text-xs shrink-0"
                        onClick={handleAddDepartment}
                      >
                        确认
                      </Button>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <FieldLabel text="职位/岗位" required={isRequired('position')} />
                  <Input
                    value={form.position}
                    onChange={(e) => updateForm('position', e.target.value)}
                    placeholder="请输入职位/岗位"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="直属主管" required={isRequired('supervisor')} />
                  <Input
                    value={form.supervisor}
                    onChange={(e) => updateForm('supervisor', e.target.value)}
                    placeholder="请输入直属主管"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="入职日期" required={isRequired('hireDate')} />
                  <Input
                    type="date"
                    value={formatDateYmd(form.hireDate)}
                    onChange={(e) => updateForm('hireDate', e.target.value)}
                  />
                </div>
              </div>
            </fieldset>

            <fieldset className="space-y-3 rounded-lg border border-border p-4">
              <legend className="text-sm font-medium text-foreground px-2">地址信息</legend>
              <div className="grid grid-cols-1 gap-4">
                <div className="space-y-2">
                  <FieldLabel text="通讯地址" required={isRequired('address')} />
                  <Textarea
                    value={form.address}
                    onChange={(e) => updateForm('address', e.target.value)}
                    placeholder="请输入通讯地址"
                    rows={2}
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="户籍地址" required={isRequired('householdAddress')} />
                  <Textarea
                    value={form.householdAddress}
                    onChange={(e) => updateForm('householdAddress', e.target.value)}
                    placeholder="请输入户籍地址（未填写时自动填入通讯地址）"
                    rows={2}
                  />
                </div>
              </div>
            </fieldset>

            <fieldset className="space-y-3 rounded-lg border border-border p-4">
              <legend className="text-sm font-medium text-foreground px-2">银行与紧急联系人</legend>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <FieldLabel text="银行账号" required={isRequired('bankAccount')} />
                  <Input
                    value={form.bankAccount}
                    onChange={(e) => updateForm('bankAccount', e.target.value)}
                    placeholder="请输入银行账号"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="开户行名称" required={isRequired('bankName')} />
                  <Input
                    value={form.bankName}
                    onChange={(e) => updateForm('bankName', e.target.value)}
                    placeholder="请输入开户行名称"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="紧急联系人" required={isRequired('emergencyContact')} />
                  <Input
                    value={form.emergencyContact}
                    onChange={(e) => updateForm('emergencyContact', e.target.value)}
                    placeholder="请输入紧急联系人"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="紧急联系电话" required={isRequired('emergencyPhone')} />
                  <Input
                    value={form.emergencyPhone}
                    onChange={(e) => updateForm('emergencyPhone', e.target.value)}
                    placeholder="请输入紧急联系电话"
                  />
                </div>
              </div>
            </fieldset>

            <fieldset className="space-y-3 rounded-lg border border-border p-4">
              <legend className="text-sm font-medium text-foreground px-2">离职与转正</legend>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <FieldLabel text="是否转正" required={isRequired('isRegularEmployee')} />
                  <div className="flex items-center gap-2 mt-1">
                    <Switch
                      checked={form.isRegularEmployee}
                      onCheckedChange={(v) => {
                        updateForm('isRegularEmployee', v);
                        if (v && !form.regularizationDate) {
                          updateForm('regularizationDate', new Date().toISOString().slice(0, 10));
                        }
                        if (!v) {
                          updateForm('regularizationDate', '');
                        }
                      }}
                    />
                    <span className={`text-sm ${form.isRegularEmployee ? 'text-success' : 'text-muted-foreground'}`}>
                      {form.isRegularEmployee ? '已转正' : '未转正'}
                    </span>
                  </div>
                </div>

                <div className="space-y-2">
                  <FieldLabel text="转正时间" required={isRequired('regularizationDate')} />
                  <Input
                    type="date"
                    value={formatDateYmd(form.regularizationDate)}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateForm('regularizationDate', val);
                      if (val && !form.isRegularEmployee) {
                        updateForm('isRegularEmployee', true);
                      }
                      if (!val && form.isRegularEmployee && !employee?.regularizationDate) {
                        updateForm('isRegularEmployee', false);
                      }
                    }}
                    placeholder="选择转正时间"
                  />
                  {form.regularizationDate && (
                    <p className="text-xs text-success mt-1">
                      已转正，转正日期：{form.regularizationDate}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <FieldLabel text="离职日期" required={isRequired('resignationDate')} />
                  <Input
                    type="date"
                    value={formatDateYmd(form.resignationDate)}
                    onChange={(e) => updateForm('resignationDate', e.target.value)}
                    placeholder="选择离职日期"
                  />
                </div>

                <div className="space-y-2">
                  <FieldLabel text="办理手续状态" required={isRequired('resignationProcessStatus')} />
                  <Select
                    value={form.resignationProcessStatus}
                    onValueChange={(v) =>
                      updateForm('resignationProcessStatus', v as EmployeeFormData['resignationProcessStatus'])
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PROCESS_STATUS_OPTIONS.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </fieldset>

            <fieldset className="space-y-3 rounded-lg border border-border p-4">
              <legend className="text-sm font-medium text-foreground px-2">考勤与打卡</legend>
              <div className="grid grid-cols-3 gap-4">
                <div className="space-y-2">
                  <FieldLabel text="考勤机录入" required={isRequired('attendanceMachineStatus')} />
                  <Select value={form.attendanceMachineStatus} onValueChange={(v) => updateForm('attendanceMachineStatus', v)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="未录入">未录入</SelectItem>
                      <SelectItem value="已录入">已录入</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <FieldLabel text="打卡开始时间" required={isRequired('clockInStart')} />
                  <Input
                    type="time"
                    value={form.clockInStart}
                    onChange={(e) => updateForm('clockInStart', e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <FieldLabel text="打卡结束时间" required={isRequired('clockInEnd')} />
                  <Input
                    type="time"
                    value={form.clockInEnd}
                    onChange={(e) => updateForm('clockInEnd', e.target.value)}
                  />
                </div>
              </div>
            </fieldset>

            {/* 自定义表头填写区（2026-10-17：表头设置里新增的列在这里填） */}
            {effectiveCustomColumns.length > 0 && (
              <fieldset className="space-y-3 rounded-lg border border-dashed border-primary/40 bg-primary/[0.02] p-4">
                <legend className="text-sm font-medium text-primary px-2">
                  自定义信息（{effectiveCustomColumns.length}）
                </legend>
                <div className="grid grid-cols-2 gap-4">
                {effectiveCustomColumns.map((col) => (
                  <div className="space-y-2" key={col.key}>
                    <FieldLabel text={col.label} required={isRequired(col.key)} />
                    {col.type === 'date' ? (
                      <input
                        type="date"
                        className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        value={formatDateYmd((form.customValues || {})[col.key])}
                        onChange={(e) => updateCustomValue(col.key, e.target.value)}
                      />
                    ) : col.type === 'number' ? (
                      <Input
                        type="number"
                        value={(form.customValues || {})[col.key] || ''}
                        onChange={(e) => updateCustomValue(col.key, e.target.value)}
                        placeholder={`请输入${col.label}`}
                      />
                    ) : (
                      <Input
                        value={(form.customValues || {})[col.key] || ''}
                        onChange={(e) => updateCustomValue(col.key, e.target.value)}
                        placeholder={`请输入${col.label}`}
                      />
                    )}
                  </div>
                ))}
                </div>
                <p className="text-2xs text-muted-foreground">
                  这些列来自「表头设置 → 新增表头」，可随时改名或隐藏，已填内容不会丢。
                </p>
              </fieldset>
            )}

            <fieldset className="space-y-3 rounded-lg border border-border p-4">
              <legend className="text-sm font-medium text-foreground px-2">其他</legend>
              <div className="grid grid-cols-1 gap-4">
                <div className="space-y-2">
                  <FieldLabel text="备注" required={isRequired('remarks')} />
                  <Textarea
                    value={form.remarks}
                    onChange={(e) => updateForm('remarks', e.target.value)}
                    placeholder="请输入备注信息（可选）"
                    rows={3}
                  />
                </div>
              </div>
            </fieldset>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button onClick={handleSave}>
              {isEditing ? '保存修改' : '确认添加'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={resignConfirmOpen} onOpenChange={setResignConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认离职</AlertDialogTitle>
            <AlertDialogDescription>
              填写了离职日期，保存后该员工将从员工库移除，资料退回人才库（状态标记为"离职"）。确认继续？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => { setResignConfirmOpen(false); setPendingSave(null); }}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction onClick={handleResignConfirm}>
              确认离职
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={rehireWarningOpen} onOpenChange={setRehireWarningOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>已有入职记录</AlertDialogTitle>
            <AlertDialogDescription>
              该身份证号在人才库中已有离职记录，确认将作为重新入职处理？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => { setRehireWarningOpen(false); setPendingSave(null); }}>
              取消
            </AlertDialogCancel>
            <AlertDialogAction onClick={handleRehireConfirm}>
              确认入职
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}