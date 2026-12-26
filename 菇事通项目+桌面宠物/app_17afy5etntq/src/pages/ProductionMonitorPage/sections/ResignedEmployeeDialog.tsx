/**
 * 离职人员名单弹窗 + 右侧编辑抽屉（2026-11-06 新增）
 *
 * 入口：生产监测-监测看板「员工一览」的「当月离职人数 / 当日离职人数」数字（可点击）。
 * 结构：左侧 = 离职人员名单（序号 / 姓名 / 性别 / 入职时间 / 离职时间 / 备注），
 *       点击「姓名」→ 右侧滑出抽屉，就地编辑该人员档案（改完保存即写回人员信息数据源）。
 *
 * 口径：
 *  - 名单范围与「离职人数」卡片严格同源（由父组件按当前月/日粒度筛好后传入），
 *    因此卡片数字恒等于名单条数；
 *  - 编辑无权限（canEdit('personnel') / 'hrm-employee' 均无）时抽屉只读；
 *  - 若把离职日期改到当前统计范围之外（换月 / 换日），保存后该人员会自动退出名单，
 *    并提示「已不在当前统计范围」。
 */

import { useEffect, useMemo, useState } from 'react';
import { UserMinus, Pencil, Check, X, Save } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { IEmployee } from '@/data/personnel';

/** 名单行：区分鹿茸菇 / 双孢菇两套独立人员数据源（保存时写回对应数组） */
export interface IResignedRow {
  emp: IEmployee;
  source: 'lr' | 'bsm';
}

interface ResignedEmployeeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 统计口径文案，如「2026-11 当月离职」「2026-11-06 当日离职」 */
  periodLabel: string;
  /** 当前统计月份 YYYY-MM（判断保存后是否仍在范围内） */
  monthKey: string;
  /** 当前统计日 YYYY-MM-DD（月粒度为 null） */
  dayKey: string | null;
  rows: IResignedRow[];
  /** 是否有人员档案编辑权限（false → 抽屉只读） */
  editable: boolean;
  /** 保存回调：写回对应数据源（鹿茸菇 / 双孢菇） */
  onSave: (emp: IEmployee, source: 'lr' | 'bsm') => void;
}

/** 抽屉表单（仅覆盖常用档案字段，其余字段原样保留） */
interface IResignEditForm {
  name: string;
  gender: '男' | '女';
  phone: string;
  idCard: string;
  age: number;
  department: string;
  position: string;
  supervisor: string;
  hireDate: string;
  resignationDate: string;
  absenceDate: string;
  education: string;
  isRegularEmployee: boolean;
  regularizationDate: string;
  resignationProcessStatus: IEmployee['resignationProcessStatus'];
  attendanceMachineStatus: '已录入' | '未录入';
  remarks: string;
}

const EDUCATION_OPTIONS = ['初中', '高中', '中专', '大专', '本科', '硕士', '博士'];
const PROCESS_OPTIONS: IEmployee['resignationProcessStatus'][] = ['未办理', '办理中', '已办理'];

function toForm(emp: IEmployee): IResignEditForm {
  return {
    name: emp.name || '',
    gender: emp.gender === '女' ? '女' : '男',
    phone: emp.phone || '',
    idCard: emp.idCard || '',
    age: Number.isFinite(emp.age) ? Number(emp.age) : 0,
    department: emp.department || '',
    position: emp.position || '',
    supervisor: emp.supervisor || '',
    hireDate: emp.hireDate || '',
    resignationDate: emp.resignationDate || '',
    absenceDate: emp.absenceDate || '',
    education: emp.education || '高中',
    isRegularEmployee: !!emp.isRegularEmployee,
    regularizationDate: emp.regularizationDate || '',
    resignationProcessStatus: emp.resignationProcessStatus || '未办理',
    attendanceMachineStatus: emp.attendanceMachineStatus === '已录入' ? '已录入' : '未录入',
    remarks: emp.remarks || '',
  };
}

/** 日期是否落在当前统计范围（月粒度比月份前缀，日粒度比整日） */
function inCurrentPeriod(dateStr: string, monthKey: string, dayKey: string | null): boolean {
  if (!dateStr) return false;
  if (dayKey) return dateStr === dayKey;
  return dateStr.startsWith(monthKey);
}

export default function ResignedEmployeeDialog({
  open,
  onOpenChange,
  periodLabel,
  monthKey,
  dayKey,
  rows,
  editable,
  onSave,
}: ResignedEmployeeDialogProps) {
  /** 当前抽屉里的人员（null = 抽屉关闭） */
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<IResignEditForm | null>(null);

  const selected = useMemo(
    () => rows.find((r) => r.emp.id === selectedId) || null,
    [rows, selectedId],
  );

  // 关闭弹窗时复位抽屉，避免下次打开残留上一次的编辑态
  useEffect(() => {
    if (!open) {
      setSelectedId(null);
      setForm(null);
    }
  }, [open]);

  // 选中人员变化（或外部数据刷新）→ 同步表单；选中的人员已不在名单 → 收起抽屉
  useEffect(() => {
    if (!selected) {
      if (selectedId) setForm(null);
      return;
    }
    setForm(toForm(selected.emp));
    // 仅在 id 变化时重置表单，避免保存后用户继续输入被覆盖
  }, [selected?.emp.id]);

  // 名单刷新后若选中的人已不在范围（例如改完离职日期落到别的月份），收起抽屉
  useEffect(() => {
    if (!selectedId) return;
    if (!rows.some((r) => r.emp.id === selectedId)) {
      setSelectedId(null);
      setForm(null);
    }
  }, [rows, selectedId]);

  const openDrawer = (id: string) => {
    if (selectedId === id) return;
    setSelectedId(id);
  };

  const update = <K extends keyof IResignEditForm>(key: K, value: IResignEditForm[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const handleSave = () => {
    if (!selected || !form) return;
    if (!form.name.trim()) {
      toast.error('姓名不能为空');
      return;
    }
    if (form.phone.trim() && !/^[\d\-+() ]{5,20}$/.test(form.phone.trim())) {
      toast.error('联系电话格式不正确');
      return;
    }
    const updated: IEmployee = {
      ...selected.emp,
      ...form,
      name: form.name.trim(),
      phone: form.phone.trim(),
      idCard: form.idCard.trim(),
      age: Number.isFinite(form.age) ? Math.max(0, Math.round(form.age)) : 0,
      hireDate: form.hireDate || '',
      resignationDate: form.resignationDate || '',
      absenceDate: form.absenceDate || undefined,
      regularizationDate: form.regularizationDate || undefined,
      remarks: form.remarks,
    };
    onSave(updated, selected.source);
    if (inCurrentPeriod(updated.resignationDate || '', monthKey, dayKey)) {
      toast.success(`「${updated.name}」人员信息已保存`);
    } else {
      toast.success(`「${updated.name}」人员信息已保存；离职日期已不在当前统计范围，名单中不再显示`);
      setSelectedId(null);
      setForm(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`transition-[max-width] duration-300 ${selected ? 'max-w-6xl' : 'max-w-2xl'}`}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <UserMinus className="size-4 text-destructive" />
            离职人员名单
            <span className="text-xs font-normal text-muted-foreground">
              {periodLabel} · 共 {rows.length} 人
            </span>
          </DialogTitle>
          <DialogDescription>
            点击「姓名」可在右侧抽屉中编辑该人员档案；名单口径与「离职人数」卡片一致。
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-stretch gap-4 min-w-0">
          {/* 左：名单 */}
          <div className="flex-1 min-w-0">
            <div className="max-h-[440px] overflow-auto rounded-md border border-border">
              <table className="w-full text-xs border-separate border-spacing-0">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-muted">
                    <th className="px-2 py-2 text-center font-medium text-muted-foreground w-12 whitespace-nowrap">序号</th>
                    <th className="px-2 py-2 text-center font-medium text-muted-foreground whitespace-nowrap">姓名</th>
                    <th className="px-2 py-2 text-center font-medium text-muted-foreground whitespace-nowrap">性别</th>
                    <th className="px-2 py-2 text-center font-medium text-muted-foreground whitespace-nowrap">入职时间</th>
                    <th className="px-2 py-2 text-center font-medium text-muted-foreground whitespace-nowrap">离职时间</th>
                    <th className="px-2 py-2 text-center font-medium text-muted-foreground whitespace-nowrap">备注</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-10 text-center text-muted-foreground">
                        当前统计范围没有离职人员
                      </td>
                    </tr>
                  ) : (
                    rows.map((row, idx) => {
                      const active = row.emp.id === selectedId;
                      return (
                        <tr
                          key={`${row.source}-${row.emp.id}`}
                          className={`border-t border-border ${active ? 'bg-primary/5' : 'hover:bg-muted/50'}`}
                        >
                          <td className="px-2 py-1.5 text-center text-muted-foreground">{idx + 1}</td>
                          <td className="px-2 py-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => openDrawer(row.emp.id)}
                              className={`inline-flex items-center gap-1 font-medium transition-colors hover:underline underline-offset-2 ${
                                active ? 'text-primary' : 'text-foreground hover:text-primary'
                              }`}
                              title={editable ? '点击编辑该人员档案' : '点击查看该人员档案（只读）'}
                            >
                              {row.emp.name || '（未填姓名）'}
                              <Pencil className="size-3 opacity-60" />
                            </button>
                            {row.source === 'bsm' && (
                              <span className="ml-1 text-2xs px-1 py-px rounded bg-muted text-muted-foreground">双孢菇</span>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-center">{row.emp.gender || '—'}</td>
                          <td className="px-2 py-1.5 text-center whitespace-nowrap">{row.emp.hireDate || '—'}</td>
                          <td className="px-2 py-1.5 text-center whitespace-nowrap text-destructive">{row.emp.resignationDate || '—'}</td>
                          <td className="px-2 py-1.5 text-center max-w-[160px] truncate" title={row.emp.remarks || ''}>
                            {row.emp.remarks || '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-1 text-2xs text-muted-foreground">共 {rows.length} 条</div>
          </div>

          {/* 右：编辑抽屉（选中人员后滑出） */}
          {selected && form && (
            <div className="w-[360px] shrink-0 border-l border-border pl-4 flex flex-col animate-in slide-in-from-right-8 fade-in duration-200">
              <div className="flex items-center justify-between mb-2">
                <div className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                  <Pencil className="size-3.5 text-primary" />
                  {editable ? '编辑人员信息' : '人员信息（只读）'}
                </div>
                <button
                  type="button"
                  onClick={() => { setSelectedId(null); setForm(null); }}
                  className="text-muted-foreground hover:text-foreground transition-colors"
                  title="收起抽屉"
                >
                  <X className="size-4" />
                </button>
              </div>

              <div className="flex-1 overflow-auto pr-1 space-y-2 max-h-[440px]">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">姓名 *</Label>
                    <Input className="h-8 text-xs" value={form.name} disabled={!editable} onChange={(e) => update('name', e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">性别</Label>
                    <select
                      className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs shadow-sm disabled:opacity-60"
                      value={form.gender}
                      disabled={!editable}
                      onChange={(e) => update('gender', e.target.value as IResignEditForm['gender'])}
                    >
                      <option value="男">男</option>
                      <option value="女">女</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">联系电话</Label>
                    <Input className="h-8 text-xs" value={form.phone} disabled={!editable} onChange={(e) => update('phone', e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">年龄</Label>
                    <Input
                      className="h-8 text-xs"
                      type="number"
                      min={0}
                      value={String(form.age)}
                      disabled={!editable}
                      onChange={(e) => update('age', Number(e.target.value))}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-2xs text-muted-foreground">身份证号码</Label>
                  <Input className="h-8 text-xs" value={form.idCard} disabled={!editable} onChange={(e) => update('idCard', e.target.value)} />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">主部门</Label>
                    <Input className="h-8 text-xs" value={form.department} disabled={!editable} onChange={(e) => update('department', e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">职位/岗位</Label>
                    <Input className="h-8 text-xs" value={form.position} disabled={!editable} onChange={(e) => update('position', e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">直属主管</Label>
                    <Input className="h-8 text-xs" value={form.supervisor} disabled={!editable} onChange={(e) => update('supervisor', e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">学历</Label>
                    <select
                      className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs shadow-sm disabled:opacity-60"
                      value={form.education}
                      disabled={!editable}
                      onChange={(e) => update('education', e.target.value)}
                    >
                      {EDUCATION_OPTIONS.map((edu) => (
                        <option key={edu} value={edu}>{edu}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">入职日期</Label>
                    <Input className="h-8 text-2xs px-1" type="date" value={form.hireDate} disabled={!editable} onChange={(e) => update('hireDate', e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">转正日期</Label>
                    <Input className="h-8 text-2xs px-1" type="date" value={form.regularizationDate} disabled={!editable} onChange={(e) => update('regularizationDate', e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">离职日期</Label>
                    <Input className="h-8 text-2xs px-1" type="date" value={form.resignationDate} disabled={!editable} onChange={(e) => update('resignationDate', e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">脱岗日期</Label>
                    <Input className="h-8 text-2xs px-1" type="date" value={form.absenceDate} disabled={!editable} onChange={(e) => update('absenceDate', e.target.value)} />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">办理手续</Label>
                    <select
                      className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs shadow-sm disabled:opacity-60"
                      value={form.resignationProcessStatus}
                      disabled={!editable}
                      onChange={(e) => update('resignationProcessStatus', e.target.value as IResignEditForm['resignationProcessStatus'])}
                    >
                      {PROCESS_OPTIONS.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-2xs text-muted-foreground">是否转正</Label>
                    <select
                      className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 text-xs shadow-sm disabled:opacity-60"
                      value={form.isRegularEmployee ? '是' : '否'}
                      disabled={!editable}
                      onChange={(e) => update('isRegularEmployee', e.target.value === '是')}
                    >
                      <option value="是">是</option>
                      <option value="否">否</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-2xs text-muted-foreground">备注</Label>
                  <textarea
                    className="w-full resize-none rounded-md border border-input bg-transparent px-2 py-1.5 text-xs shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-60"
                    rows={3}
                    value={form.remarks}
                    disabled={!editable}
                    onChange={(e) => update('remarks', e.target.value)}
                    placeholder="离职原因、手续情况等"
                  />
                </div>
              </div>

              <div className="shrink-0 flex items-center justify-end gap-2 pt-2 mt-1 border-t border-border">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { setSelectedId(null); setForm(null); }}
                >
                  取消
                </Button>
                <Button size="sm" disabled={!editable} onClick={handleSave} title={editable ? '保存该人员信息' : '无人员信息编辑权限'}>
                  {editable ? <Save className="size-3.5" /> : <Check className="size-3.5" />}
                  保存
                </Button>
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
