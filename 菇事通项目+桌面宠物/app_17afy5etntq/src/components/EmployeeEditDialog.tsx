/**
 * 可复用的人员信息编辑弹窗
 * 用于人员明细、智能考勤等页面，点击姓名时弹出编辑基础信息
 */
import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { usePersonnelData } from '@/context/AppDataContext';
import { type IEmployee, createEmployeeId } from '@/data/personnel';
import { toast } from 'sonner';

const EDUCATION_OPTIONS = ['初中', '高中', '中专', '大专', '本科', '硕士', '博士'];
const GENDER_OPTIONS = ['男', '女'];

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
  emergencyContact: '',
  emergencyPhone: '',
  isRegularEmployee: false,
  resignationProcessStatus: '未办理',
  attendanceMachineStatus: '未录入',
  clockInStart: '08:00',
  clockInEnd: '16:00',
  remarks: '',
};

interface EmployeeEditDialogProps {
  /** 是否打开 */
  open: boolean;
  /** 关闭回调 */
  onOpenChange: (open: boolean) => void;
  /** 要编辑的员工，为 null 时表示新增 */
  employee: IEmployee | null;
  /** 预填充姓名（新增模式下使用） */
  prefillName?: string;
  /** 保存成功回调，返回新增/修改后的员工 */
  onSaved?: (employee: IEmployee) => void;
}

export default function EmployeeEditDialog({
  open,
  onOpenChange,
  employee,
  prefillName,
  onSaved,
}: EmployeeEditDialogProps) {
  const { setEmployees } = usePersonnelData();
  const [form, setForm] = useState<Omit<IEmployee, 'id'>>({ ...EMPTY_FORM });

  /** 当弹窗打开或 employee 变化时，同步表单数据 */
  useEffect(() => {
    if (open) {
      if (employee) {
        setForm({
          name: employee.name,
          gender: employee.gender,
          phone: employee.phone,
          idCard: employee.idCard,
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
          resignationDate: employee.resignationDate || '',
          emergencyContact: employee.emergencyContact,
          emergencyPhone: employee.emergencyPhone,
          isRegularEmployee: employee.isRegularEmployee,
          resignationProcessStatus: employee.resignationProcessStatus,
          attendanceMachineStatus: employee.attendanceMachineStatus || '未录入',
          clockInStart: employee.clockInStart || '08:00',
          clockInEnd: employee.clockInEnd || '16:00',
          remarks: employee.remarks || '',
        });
      } else {
        const base = { ...EMPTY_FORM };
        if (prefillName) {
          base.name = prefillName;
        }
        setForm(base);
      }
    }
  }, [open, employee, prefillName]);

  const updateForm = (key: keyof typeof EMPTY_FORM, value: string | number | boolean) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    if (!form.name.trim()) {
      toast.error('姓名不能为空');
      return;
    }
    if (!form.phone.trim()) {
      toast.error('联系电话不能为空');
      return;
    }

    if (employee) {
      const updated: IEmployee = {
        ...employee,
        ...form,
        resignationDate: form.resignationDate || undefined,
      };
      setEmployees((prev) =>
        prev.map((emp) => (emp.id === employee.id ? updated : emp))
      );
      toast.success('人员信息已更新');
      onSaved?.(updated);
    } else {
      const newId = createEmployeeId();
      const newEmployee: IEmployee = {
        id: newId,
        ...form,
        resignationDate: form.resignationDate || undefined,
      };
      setEmployees((prev) => [...prev, newEmployee]);
      toast.success('人员已添加');
      onSaved?.(newEmployee);
    }
    onOpenChange(false);
  };

  const isEditing = !!employee;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEditing ? '编辑人员信息' : '新增人员'}</DialogTitle>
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
              className="text-center"
              value={form.idCard}
              onChange={(e) => updateForm('idCard', e.target.value)}
              placeholder="请输入身份证号码"
            />
          </div>

          <div className="space-y-2">
            <Label className="text-center block">年龄</Label>
            <Input
              className="text-center"
              type="number"
              min={0}
              max={120}
              value={form.age}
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
              value={form.hireDate}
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
              value={form.resignationDate}
              onChange={(e) => updateForm('resignationDate', e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label className="text-center block">是否转正</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors text-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={form.isRegularEmployee ? 'true' : 'false'}
              onChange={(e) => updateForm('isRegularEmployee', e.target.value === 'true')}
            >
              <option value="false">未转正</option>
              <option value="true">已转正</option>
            </select>
          </div>

          <div className="space-y-2">
            <Label className="text-center block">办理手续状态</Label>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors text-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={form.resignationProcessStatus}
              onChange={(e) => updateForm('resignationProcessStatus', e.target.value)}
            >
              <option value="未办理">未办理</option>
              <option value="办理中">办理中</option>
              <option value="已办理">已办理</option>
            </select>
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
