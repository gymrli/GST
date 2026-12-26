/**
 * HRM · 部门管理弹窗（2026-10-17 新增）
 *
 * 需求：员工管理的「部门项」可自定义及新增；部门顺序可调整。
 *   - 候选来源 = 内置默认 + 用户自定义 + 现有员工档案中出现的部门（见 hrmService.getDepartmentList）
 *   - 本弹窗负责：新增部门、删除自定义部门、调整部门顺序、查看每个部门的在册人数
 *
 * 部门顺序（2026-10-17 新增）：
 *   - 上下箭头调整 → 持久化到 `hrm_department_order`；
 *   - 员工列表「按部门自动排序」的分组先后即取此顺序（含内置部门，可把自定义部门提到最前）。
 *
 * 删除规则（防数据悬空）：
 *   - 仍有员工归属的部门不可删除（需先改掉这些员工的部门）
 *   - 内置默认部门可删除（删除后若有新员工导入该部门名会自动重建）
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Building2, ChevronDown, ChevronUp, GripVertical, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  EMPLOYEE_DEPARTMENTS,
  addDepartments,
  getDepartmentList,
  loadEmployees,
  removeCustomDepartment,
  saveDeptOrder,
} from '@/data/hrmService';

interface DepartmentManageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 部门列表变化后回调（供页面刷新筛选下拉） */
  onChanged?: () => void;
}

const BUILTIN = new Set(EMPLOYEE_DEPARTMENTS);

export default function DepartmentManageDialog({
  open,
  onOpenChange,
  onChanged,
}: DepartmentManageDialogProps) {
  const [list, setList] = useState<string[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [newName, setNewName] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const reload = useCallback(() => {
    setList(getDepartmentList());
    const map: Record<string, number> = {};
    try {
      for (const emp of loadEmployees()) {
        const d = (emp.department || '').trim();
        if (!d) continue;
        map[d] = (map[d] || 0) + 1;
      }
    } catch { /* ignore */ }
    setCounts(map);
  }, []);

  useEffect(() => {
    if (open) {
      reload();
      setNewName('');
    }
  }, [open, reload]);

  const handleAdd = useCallback(() => {
    const name = newName.trim();
    if (!name) {
      toast.error('请输入部门名称');
      return;
    }
    const added = addDepartments([name]);
    setNewName('');
    reload();
    onChanged?.();
    if (added.length > 0) toast.success(`已新增部门「${name}」`);
    else toast.info(`部门「${name}」已存在`);
  }, [newName, reload, onChanged]);

  const handleRemove = useCallback(
    (name: string) => {
      if ((counts[name] || 0) > 0) {
        toast.error(`「${name}」仍有 ${counts[name]} 名员工，请先调整他们的部门`);
        return;
      }
      // 内置部门删除需二次确认
      if (BUILTIN.has(name)) {
        setConfirmDelete(name);
        return;
      }
      doRemove(name);
    },
    [counts]
  );

  const doRemove = useCallback(
    (name: string) => {
      const ok = removeCustomDepartment(name);
      reload();
      onChanged?.();
      setConfirmDelete(null);
      if (ok) toast.success(`已删除部门「${name}」`);
      else toast.error('删除失败');
    },
    [reload, onChanged]
  );

  /** 拖拽排序（HTML5 Drag & Drop） */
  const handleDragStart = (index: number) => setDragIndex(index);
  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (dragIndex === null || dragIndex === index) return;
    setList((prev) => {
      const next = [...prev];
      const [item] = next.splice(dragIndex, 1);
      next.splice(index, 0, item);
      saveDeptOrder(next);
      return next;
    });
    setDragIndex(index);
  };
  const handleDragEnd = () => setDragIndex(null);

  /**
   * 调整部门顺序（2026-10-17 新增）
   * 员工列表按部门分组时的先后完全取决于这里 —— 顺序即持久化到 `hrm_department_order`，
   * 与筛选下拉、部门管理弹窗共用 getDepartmentList() 一个出口。
   */
  const handleMove = useCallback(
    (index: number, delta: number) => {
      setList((prev) => {
        const target = index + delta;
        if (target < 0 || target >= prev.length) return prev;
        const next = [...prev];
        const [item] = next.splice(index, 1);
        next.splice(target, 0, item);
        saveDeptOrder(next);
        return next;
      });
      onChanged?.();
    },
    [onChanged]
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px] max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Building2 className="size-4" /> 部门管理
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="flex items-center gap-2">
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAdd();
                }
              }}
              placeholder="输入新部门名称，回车或点右侧按钮新增"
              className="h-8 text-xs"
            />
            <Button size="sm" className="h-8 text-xs shrink-0" onClick={handleAdd}>
              <Plus className="size-3.5 mr-1" /> 新增
            </Button>
          </div>

          <p className="text-2xs text-muted-foreground leading-relaxed">
            共 {list.length} 个部门。<b>此处的上下顺序 = 员工列表按部门分组时的先后</b>，
            可拖动左侧 ⋮⋮ 手柄或用右侧箭头调整（自定义部门也能排到内置部门前面）。
            内置部门可删除（有员工时需先调整员工部门）。
          </p>

          <div className="rounded-md border border-border divide-y divide-border/60 max-h-[46vh] overflow-auto">
            {list.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                暂无部门
              </div>
            ) : (
              list.map((d, index) => {
                const count = counts[d] || 0;
                const isBuiltin = BUILTIN.has(d);
                const canDelete = count === 0;
                return (
                  <div
                    key={d}
                    draggable
                    onDragStart={() => handleDragStart(index)}
                    onDragOver={(e) => handleDragOver(e, index)}
                    onDragEnd={handleDragEnd}
                    className={`flex items-center gap-2 px-3 py-1.5 ${
                      dragIndex === index ? 'bg-primary/10' : ''
                    }`}
                  >
                    <span
                      className="text-muted-foreground/50 hover:text-muted-foreground cursor-grab active:cursor-grabbing shrink-0"
                      title="拖动排序"
                    >
                      <GripVertical className="size-3.5" />
                    </span>
                    <span className="text-2xs text-muted-foreground w-5 text-right shrink-0">
                      {index + 1}
                    </span>
                    <span className="text-xs font-medium">{d}</span>
                    <span
                      className={`inline-flex items-center rounded px-1.5 py-0.5 text-2xs ${
                        isBuiltin
                          ? 'bg-muted text-muted-foreground'
                          : 'bg-success/10 text-success'
                      }`}
                    >
                      {isBuiltin ? '内置' : '自定义'}
                    </span>
                    <span className="text-2xs text-muted-foreground">{count} 人</span>
                    <div className="ml-auto flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        className="p-1 text-muted-foreground hover:text-primary disabled:opacity-30"
                        onClick={() => handleMove(index, -1)}
                        disabled={index === 0}
                        title="上移"
                      >
                        <ChevronUp className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        className="p-1 text-muted-foreground hover:text-primary disabled:opacity-30"
                        onClick={() => handleMove(index, 1)}
                        disabled={index === list.length - 1}
                        title="下移"
                      >
                        <ChevronDown className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        className={`ml-1 shrink-0 ${
                          canDelete
                            ? 'text-muted-foreground hover:text-destructive'
                            : 'text-muted-foreground/30 cursor-not-allowed'
                        }`}
                        onClick={() => handleRemove(d)}
                        title={
                          count > 0
                            ? `仍有 ${count} 名员工，无法删除`
                            : isBuiltin
                              ? '删除该内置部门'
                              : '删除该自定义部门'
                        }
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>

      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除内置部门</AlertDialogTitle>
            <AlertDialogDescription>
              「{confirmDelete}」是内置默认部门。删除后该部门将从列表中隐藏，
              后续若有员工导入该部门名会自动恢复。是否确认删除？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirmDelete && doRemove(confirmDelete)}>
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
