import { useState, useMemo } from 'react';
import { Search, User, Building2, Briefcase, Phone, Users, Pencil } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { usePersonnelData } from '@/context/AppDataContext';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import DepartmentFilterButton from './DepartmentFilterButton';
import { toast } from 'sonner';
import type { IEmployee } from '@/data/personnel';

const EMPTY_EMPLOYEE: Partial<IEmployee> = {
  name: '',
  gender: '男',
  phone: '',
  idCard: '',
  age: undefined as any,
  department: '',
  position: '',
  supervisor: '',
  hireDate: '',
  education: '',
  address: '',
  householdAddress: '',
  bankAccount: '',
  bankName: '',
  resignationDate: '',
  emergencyContact: '',
  emergencyPhone: '',
};

export default function EmployeeArchive() {
  const { employees, setEmployees } = usePersonnelData();
  const [searchKeyword, setSearchKeyword] = useState('');
  // 部门筛选（2026-11-29）：底部统计栏右侧；与其他页卡独立，不联动
  const [deptFilter, setDeptFilter] = useState('');

  // 编辑弹窗状态
  const [editOpen, setEditOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<IEmployee | null>(null);
  const [formData, setFormData] = useState<Partial<IEmployee>>(EMPTY_EMPLOYEE);

  const filteredEmployees = useMemo(() => {
    let result = employees;
    if (deptFilter) {
      result = result.filter((emp) => deptFilter === '未分配'
        ? !(emp.department || '').trim()
        : (emp.department || '') === deptFilter);
    }
    if (!searchKeyword.trim()) return result;
    const keyword = searchKeyword.trim().toLowerCase();
    return result.filter((emp) => emp.name.toLowerCase().includes(keyword));
  }, [employees, searchKeyword, deptFilter]);

  const resignedCount = useMemo(
    () => filteredEmployees.filter((e) => e.resignationDate).length,
    [filteredEmployees]
  );

  const handleOpenEdit = (emp: IEmployee) => {
    setEditingEmployee(emp);
    setFormData({ ...emp });
    setEditOpen(true);
  };

  const handleCloseEdit = () => {
    setEditOpen(false);
    setEditingEmployee(null);
    setFormData(EMPTY_EMPLOYEE);
  };

  const handleChange = (field: keyof IEmployee, value: string | number) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = () => {
    if (!editingEmployee) return;
    if (!formData.name?.trim()) {
      toast.error('姓名不能为空');
      return;
    }
    const updated: IEmployee = {
      ...editingEmployee,
      ...formData,
      name: (formData.name || '').trim(),
      gender: (formData.gender as '男' | '女') || '男',
      age: Number(formData.age) || 0,
      resignationDate: formData.resignationDate?.trim() || undefined,
    } as IEmployee;

    setEmployees((prev) =>
      prev.map((e) => (e.id === editingEmployee.id ? updated : e))
    );
    toast.success('员工信息已更新');
    handleCloseEdit();
  };

  const formFields: { label: string; field: keyof IEmployee; type?: string; placeholder?: string }[] = [
    { label: '姓名', field: 'name', placeholder: '请输入姓名' },
    { label: '联系电话', field: 'phone', placeholder: '请输入联系电话' },
    { label: '身份证号码', field: 'idCard', placeholder: '请输入身份证号码' },
    { label: '年龄', field: 'age', type: 'number', placeholder: '请输入年龄' },
    { label: '主部门', field: 'department', placeholder: '请输入部门' },
    { label: '职位/岗位', field: 'position', placeholder: '请输入职位' },
    { label: '直属主管', field: 'supervisor', placeholder: '请输入直属主管' },
    { label: '入职日期', field: 'hireDate', type: 'date', placeholder: 'YYYY-MM-DD' },
    { label: '学历', field: 'education', placeholder: '请输入学历' },
    { label: '通讯地址', field: 'address', placeholder: '请输入通讯地址' },
    { label: '户籍地址', field: 'householdAddress', placeholder: '请输入户籍地址' },
    { label: '银行账号', field: 'bankAccount', placeholder: '请输入银行账号' },
    { label: '开户行名称', field: 'bankName', placeholder: '请输入开户行' },
    { label: '离职日期', field: 'resignationDate', type: 'date', placeholder: 'YYYY-MM-DD（空表示在职）' },
    { label: '紧急联系人', field: 'emergencyContact', placeholder: '请输入紧急联系人' },
    { label: '紧急联系电话', field: 'emergencyPhone', placeholder: '请输入紧急联系电话' },
    { label: '考勤机录入', field: 'attendanceMachineStatus', placeholder: '已录入/未录入' },
    { label: '打卡开始时间', field: 'clockInStart', type: 'time', placeholder: 'HH:mm' },
    { label: '打卡结束时间', field: 'clockInEnd', type: 'time', placeholder: 'HH:mm' },
  ];

  return (
    <div className="flex flex-col h-full p-6 overflow-hidden">
      {/* 搜索栏 */}
      <div className="shrink-0 mb-4">
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <Input
            placeholder="搜索姓名..."
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      {/* 员工卡片网格 */}
      <div className="flex-1 overflow-y-auto">
        {filteredEmployees.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
            <Users className="size-12 mb-3 text-muted-foreground/40" />
            <p className="text-sm">
              {searchKeyword.trim() ? '未找到匹配的员工' : '暂无员工数据'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredEmployees.map((emp) => {
              const isResigned = !!emp.resignationDate;
              return (
                <Card
                  key={emp.id}
                  className={cn(
                    'border rounded-lg shadow-sm hover:shadow-md transition-shadow',
                    isResigned && 'border-destructive/25 bg-destructive/5 shadow-red-100/50'
                  )}
                >
                  <CardContent className="p-4 space-y-3">
                    {/* 姓名与性别 */}
                    <div className="flex items-center gap-3">
                      <div className={cn(
                        'size-10 rounded-full flex items-center justify-center shrink-0',
                        isResigned ? 'bg-destructive/15 text-destructive' : 'bg-primary/10 text-primary'
                      )}>
                        <User className="size-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleOpenEdit(emp)}
                            className={cn(
                              'text-base font-semibold truncate hover:underline cursor-pointer',
                              isResigned ? 'text-destructive' : 'text-info'
                            )}
                            title="点击编辑"
                          >
                            {emp.name}
                          </button>
                          {isResigned && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-2xs font-medium bg-destructive/15 text-destructive border border-destructive/25 shrink-0">
                              已离职
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {emp.gender}
                        </span>
                      </div>
                    </div>

                    {/* 信息列表 */}
                    <div className="space-y-2 pt-2 border-t border-border">
                      <div className="flex items-center gap-2 text-sm">
                        <Building2 className="size-3.5 text-muted-foreground shrink-0" />
                        <span className="text-muted-foreground text-xs shrink-0">企业：</span>
                        <span className="text-foreground truncate">壹朵蘑菇 办公系统</span>
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <Briefcase className="size-3.5 text-muted-foreground shrink-0" />
                        <span className="text-muted-foreground text-xs shrink-0">部门：</span>
                        <span className="text-foreground truncate">{emp.department}</span>
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <Users className="size-3.5 text-muted-foreground shrink-0" />
                        <span className="text-muted-foreground text-xs shrink-0">职位：</span>
                        <span className="text-foreground truncate">{emp.position}</span>
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <User className="size-3.5 text-muted-foreground shrink-0" />
                        <span className="text-muted-foreground text-xs shrink-0">主管：</span>
                        <span className="text-foreground truncate">{emp.supervisor}</span>
                      </div>
                      <div className="flex items-center gap-2 text-sm">
                        <Phone className="size-3.5 text-muted-foreground shrink-0" />
                        <span className="text-muted-foreground text-xs shrink-0">电话：</span>
                        <span className="text-foreground truncate">{emp.phone}</span>
                      </div>
                      {isResigned && (
                        <div className="flex items-center gap-2 text-sm">
                          <span className="text-muted-foreground text-xs shrink-0">离职日期：</span>
                          <span className="text-destructive text-xs font-medium truncate">{emp.resignationDate}</span>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* 统计 */}
      <div className="shrink-0 pt-3 text-xs text-muted-foreground border-t border-border mt-4 flex items-center justify-between gap-2">
        <span>
          共 {filteredEmployees.length} 人
          {resignedCount > 0 && (
            <span className="text-destructive ml-2">（其中 {resignedCount} 人已离职）</span>
          )}
          {searchKeyword.trim() && `（搜索 "${searchKeyword}" 的结果）`}
        </span>
        <DepartmentFilterButton
          employees={employees}
          value={deptFilter}
          onChange={setDeptFilter}
          extraDepartments={['未分配']}
        />
      </div>

      {/* 编辑弹窗 */}
      <Dialog open={editOpen} onOpenChange={(open) => { if (!open) handleCloseEdit(); }}>
        <DialogContent className="max-w-[720px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="size-4 text-primary" />
              编辑员工信息
            </DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* 性别单独处理（下拉选择） */}
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">性别</Label>
                <select
                  value={formData.gender || '男'}
                  onChange={(e) => handleChange('gender', e.target.value)}
                  className="w-full h-9 px-3 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="男">男</option>
                  <option value="女">女</option>
                </select>
              </div>
              {formFields.map(({ label, field, type, placeholder }) => (
                <div key={field} className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">{label}</Label>
                  <Input
                    type={type || 'text'}
                    value={
                      formData[field] !== undefined && formData[field] !== null
                        ? String(formData[field])
                        : ''
                    }
                    onChange={(e) =>
                      handleChange(
                        field,
                        type === 'number' ? Number(e.target.value) : e.target.value
                      )
                    }
                    placeholder={placeholder}
                    className="h-9 text-sm"
                  />
                </div>
              ))}
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={handleCloseEdit}>
              取消
            </Button>
            <Button onClick={handleSave}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
