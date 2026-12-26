import { useState, useEffect, useCallback } from 'react';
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
import { toast } from 'sonner';
import { formatDateYmd } from '@/lib/dateFormat';
import { type ITalent } from '@/data/hrm';
import { type ColumnConfig } from '@/components/hrm/ColumnConfigDialog';
import { findMissingRequiredColumn, getRequiredColumns } from '@/components/hrm/requiredFields';
import { isPlaceholderValue } from '@/services/personStatusParser';
import PersonQrCode from '@/components/hrm/PersonQrCode';
import {
  calculateGenderFromIdCard,
  calculateAgeFromIdCard,
} from '@/data/hrmService';

const GENDER_OPTIONS = ['男', '女'];

type TalentFormData = Omit<ITalent, 'id'>;

const EMPTY_FORM: TalentFormData = {
  name: '',
  gender: '男',
  phone: '',
  idCard: '',
  age: 18,
  registerDate: '',
  handler: '',
  hireDate: '',
  address: '',
  householdAddress: '',
  emergencyContact: '',
  emergencyPhone: '',
  resignDate: '',
  resignStatus: '在职',
  remarks: '',
  isHired: false,
  department: '',
  position: '',
  supervisor: '',
  bankAccount: '',
  bankName: '',
  isRegularEmployee: false,
  regularizationDate: '',
  resignationProcessStatus: '未办理',
  employmentRecord: '',
  attendanceMachineStatus: '未录入',
  clockInStart: '08:00',
  clockInEnd: '16:00',
  customValues: {},
};

interface TalentEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  talent: ITalent | null;
  onSave: (data: TalentFormData, id: string | null) => void;
  onHire?: (talent: ITalent) => void;
  prefillData?: Partial<TalentFormData> | null;
  /**
   * 自定义表头（表头设置里新增的列）
   * 2026-10-17：与员工编辑弹窗同口径，值存 `talent.customValues[列key]`。
   */
  customColumns?: ColumnConfig[];
  /**
   * 完整列配置（2026-10-17 新增）
   * 「表头设置 → 自行勾选必填项」的落地处，语义同员工编辑弹窗。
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

/**
 * 只有填了入职日期才显示的字段
 * 2026-10-17：这些字段一旦被勾选为必填，区块必须无条件展开，否则永远填不进去。
 */
const HIRED_ONLY_KEYS = [
  'department',
  'position',
  'supervisor',
  'bankAccount',
  'bankName',
  'emergencyContact',
  'emergencyPhone',
];

export default function TalentEditDialog({
  open,
  onOpenChange,
  talent,
  onSave,
  onHire,
  prefillData,
  customColumns = [],
  columnConfigs,
}: TalentEditDialogProps) {
  const isEditing = !!talent;
  const [form, setForm] = useState<TalentFormData>({ ...EMPTY_FORM });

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

  useEffect(() => {
    if (open) {
      if (talent) {
        setForm({
          name: talent.name,
          gender: talent.gender,
          // 2026-10-20：占位星号打开时视为空（与员工编辑弹窗同口径）
          phone: isPlaceholderValue(talent.phone) ? '' : talent.phone,
          idCard: isPlaceholderValue(talent.idCard) ? '' : talent.idCard,
          age: talent.age,
          registerDate: talent.registerDate,
          handler: talent.handler,
          hireDate: talent.hireDate,
          address: talent.address,
          householdAddress: talent.householdAddress,
          emergencyContact: talent.emergencyContact,
          emergencyPhone: talent.emergencyPhone,
          resignDate: talent.resignDate || '',
          resignStatus: talent.resignStatus,
          remarks: talent.remarks || '',
          isHired: talent.isHired,
          department: talent.department,
          position: talent.position,
          supervisor: talent.supervisor,
          bankAccount: talent.bankAccount,
          bankName: talent.bankName,
          isRegularEmployee: talent.isRegularEmployee,
          regularizationDate: talent.regularizationDate || '',
          resignationProcessStatus: talent.resignationProcessStatus,
          employmentRecord: talent.employmentRecord || '',
          attendanceMachineStatus: talent.attendanceMachineStatus || '未录入',
          clockInStart: talent.clockInStart || '08:00',
          clockInEnd: talent.clockInEnd || '16:00',
          customValues: { ...(talent.customValues || {}) },
        });
      } else {
        setForm({
          ...EMPTY_FORM,
          customValues: {},
          registerDate: new Date().toISOString().slice(0, 10),
          ...(prefillData || {}),
        });
      }
    }
  }, [open, talent, prefillData]);

  const updateForm = useCallback(
    (key: keyof TalentFormData, value: string | number | boolean) => {
      setForm((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  /** 自定义表头取值更新 */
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

  const handleSave = useCallback(() => {
    // 姓名是人才档案的识别主键，无论如何都要填（表头设置里勾不勾都生效）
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

    const dataToSave: TalentFormData = { ...form };

    if (!dataToSave.householdAddress.trim() && dataToSave.address.trim()) {
      dataToSave.householdAddress = dataToSave.address;
    }

    if (dataToSave.hireDate.trim() && onHire) {
      onHire({ ...dataToSave, id: talent?.id || '' });
      onOpenChange(false);
      return;
    }

    onSave(dataToSave, talent?.id || null);
    onOpenChange(false);
  }, [form, talent, onSave, onHire, onOpenChange, effectiveColumns]);

  /**
   * 「工作信息 / 银行与紧急联系人」区块是否展开
   * 默认只在填了入职日期时显示；这些字段被勾为必填时无条件展开，否则无法填写。
   */
  const showHiredSections =
    !!form.hireDate || HIRED_ONLY_KEYS.some((k) => isRequired(k));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEditing ? '编辑人才' : '新增人才'}</DialogTitle>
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
                <FieldLabel text="登记日期" required={isRequired('registerDate')} />
                <Input
                  type="date"
                  value={formatDateYmd(form.registerDate)}
                  onChange={(e) => updateForm('registerDate', e.target.value)}
                />
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-3 rounded-lg border border-border p-4">
            <legend className="text-sm font-medium text-foreground px-2">单位信息</legend>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <FieldLabel text="经办人" required={isRequired('handler')} />
                <Input
                  value={form.handler}
                  onChange={(e) => updateForm('handler', e.target.value)}
                  placeholder="请输入经办人"
                />
              </div>

              <div className="space-y-2">
                <FieldLabel text="入职日期" required={isRequired('hireDate')} />
                <Input
                  type="date"
                  value={formatDateYmd(form.hireDate)}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateForm('hireDate', val);
                    if (val) {
                      updateForm('isHired', true);
                    }
                  }}
                />
                {form.hireDate && (
                  <p className="text-xs text-success mt-1">
                    已填写入职日期，将显示工作信息和银行信息
                  </p>
                )}
              </div>
            </div>
          </fieldset>

          {/* 入职日期填写后显示：工作信息 */}
          {showHiredSections && (
            <fieldset className="space-y-3 rounded-lg border border-border p-4 animate-in">
              <legend className="text-sm font-medium text-foreground px-2">工作信息</legend>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <FieldLabel text="部门" required={isRequired('department')} />
                  <Input
                    value={form.department}
                    onChange={(e) => updateForm('department', e.target.value)}
                    placeholder="请输入部门"
                  />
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
              </div>
            </fieldset>
          )}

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

          {/* 入职日期填写后显示：银行与紧急联系人 */}
          {showHiredSections && (
            <fieldset className="space-y-3 rounded-lg border border-border p-4 animate-in">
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
                  <FieldLabel text="开户行" required={isRequired('bankName')} />
                  <Input
                    value={form.bankName}
                    onChange={(e) => updateForm('bankName', e.target.value)}
                    placeholder="请输入开户行"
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
          )}

          {/* 离职与转正信息 */}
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
                    if (!val && form.isRegularEmployee && !talent?.regularizationDate) {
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
                <FieldLabel text="离职日期" required={isRequired('resignDate')} />
                <Input
                  type="date"
                  value={formatDateYmd(form.resignDate)}
                  onChange={(e) => updateForm('resignDate', e.target.value)}
                  placeholder="选择离职日期"
                />
              </div>

              <div className="space-y-2">
                <FieldLabel text="办理手续状态" required={isRequired('resignationProcessStatus')} />
                <Select
                  value={form.resignationProcessStatus}
                  onValueChange={(v) =>
                    updateForm('resignationProcessStatus', v as TalentFormData['resignationProcessStatus'])
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {['未办理', '办理中', '已办理'].map((s) => (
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

          <fieldset className="space-y-3 rounded-lg border border-border p-4">
            <legend className="text-sm font-medium text-foreground px-2">其他</legend>
            <div className="grid grid-cols-1 gap-4">
              {form.employmentRecord && (
                <div className="space-y-2">
                  <FieldLabel text="用工备案" required={isRequired('employmentRecord')} />
                  <div className="bg-muted/50 border border-border rounded-md px-3 py-2 text-sm text-muted-foreground">
                    {form.employmentRecord}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    系统自动生成，不可编辑
                  </p>
                </div>
              )}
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
  );
}