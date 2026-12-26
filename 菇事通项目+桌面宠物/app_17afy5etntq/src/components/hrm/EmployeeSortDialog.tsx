/**
 * HRM · 人员排序弹窗（2026-10-17 新增）
 *
 * 需求：HRM 管理 → 员工管理 →「自定义人员名单排序」
 *   - 先选部门，再调整该部门内人员的先后（拖动 / 上下移动）；
 *   - 保存后员工列表按「部门（自定义部门顺序）→ 部门内人员（本名单顺序）」自动排序；
 *   - 未出现在名单里的新员工（如刚导入的）自动排在本科室末尾，不会打乱已排好的顺序。
 *
 * 存储：`hrm_department_member_order` = { 部门名: [员工 id...] }（按 id 存，改名不丢）
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  RotateCcw,
  SortAsc,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { getDepartmentList, loadEmployees } from '@/data/hrmService';
import {
  clearDeptMemberOrder,
  listEmployeesOfDepartment,
  saveDeptMemberOrder,
} from '@/data/hrmSort';
import type { IEmployee } from '@/data/personnel';

interface EmployeeSortDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 保存 / 恢复默认后回调（供页面重新排序） */
  onChanged?: () => void;
}

export default function EmployeeSortDialog({
  open,
  onOpenChange,
  onChanged,
}: EmployeeSortDialogProps) {
  const [departments, setDepartments] = useState<string[]>([]);
  const [dept, setDept] = useState<string>('');
  const [rows, setRows] = useState<IEmployee[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const employeesRef = useRef<IEmployee[]>([]);

  /** 载入某部门的人员（按录入原顺序） */
  const loadDept = useCallback((target: string) => {
    setRows(listEmployeesOfDepartment(employeesRef.current, target));
    setDirty(false);
    setDragIndex(null);
  }, []);

  useEffect(() => {
    if (!open) return;
    const list = getDepartmentList();
    setDepartments(list);
    try {
      employeesRef.current = loadEmployees();
    } catch {
      employeesRef.current = [];
    }
    // 默认选第一个「有人的部门」，避免一进来就是空列表
    const firstWithPeople =
      list.find((d) => listEmployeesOfDepartment(employeesRef.current, d).length > 0) ||
      list[0] ||
      '';
    setDept(firstWithPeople);
    loadDept(firstWithPeople);
  }, [open, loadDept]);

  const handleDeptChange = useCallback(
    (value: string) => {
      setDept(value);
      loadDept(value);
    },
    [loadDept]
  );

  const move = useCallback((index: number, delta: number) => {
    setRows((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
    setDirty(true);
  }, []);

  /** 拖拽排序（与「表头设置」同一套交互） */
  const handleDragStart = (index: number) => setDragIndex(index);
  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (dragIndex === null || dragIndex === index) return;
    setRows((prev) => {
      const next = [...prev];
      const [item] = next.splice(dragIndex, 1);
      next.splice(index, 0, item);
      return next;
    });
    setDragIndex(index);
    setDirty(true);
  };
  const handleDragEnd = () => setDragIndex(null);

  const handleSortByName = useCallback(() => {
    setRows((prev) =>
      [...prev].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'zh-CN'))
    );
    setDirty(true);
  }, []);

  const handleReset = useCallback(() => {
    clearDeptMemberOrder(dept);
    loadDept(dept);
    onChanged?.();
    toast.success('已恢复该部门的默认顺序（按录入顺序）');
  }, [dept, loadDept, onChanged]);

  const handleSave = useCallback(() => {
    if (!dept) {
      toast.error('请先选择部门');
      return;
    }
    saveDeptMemberOrder(dept, rows.map((r) => r.id));
    setDirty(false);
    onChanged?.();
    toast.success(`「${dept}」人员顺序已保存（${rows.length} 人）`);
    onOpenChange(false);
  }, [dept, rows, onChanged, onOpenChange]);

  const resignedCount = useMemo(
    () => rows.filter((r) => !!(r.resignationDate || '').trim()).length,
    [rows]
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SortAsc className="size-4" /> 人员排序
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground shrink-0">部门</span>
            <Select value={dept} onValueChange={handleDeptChange}>
              <SelectTrigger className="h-8 text-xs">
                <SelectValue placeholder="选择部门" />
              </SelectTrigger>
              <SelectContent>
                {departments.map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-2xs text-muted-foreground shrink-0">
              {rows.length} 人{resignedCount > 0 ? `（含离职 ${resignedCount}）` : ''}
            </span>
          </div>

          <p className="text-2xs text-muted-foreground leading-relaxed">
            拖动行或点上下箭头调整顺序；保存后员工列表按「部门顺序 → 本名单顺序」自动排列。
            名单外的新员工自动排在本科室末尾。
          </p>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={handleSortByName}>
              <SortAsc className="size-3.5" /> 按姓名排
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={handleReset}>
              <RotateCcw className="size-3.5" /> 恢复默认
            </Button>
          </div>

          <div className="rounded-md border border-border divide-y divide-border/60 max-h-[46vh] overflow-auto">
            {rows.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-muted-foreground flex flex-col items-center gap-1">
                <Users className="size-5 opacity-40" />
                该部门暂无人员
              </div>
            ) : (
              rows.map((emp, index) => {
                const resigned = !!(emp.resignationDate || '').trim();
                return (
                  <div
                    key={emp.id}
                    draggable
                    onDragStart={() => handleDragStart(index)}
                    onDragOver={(e) => handleDragOver(e, index)}
                    onDragEnd={handleDragEnd}
                    className={`flex items-center gap-2 px-2 py-1.5 bg-card cursor-move ${
                      dragIndex === index ? 'opacity-50' : ''
                    }`}
                  >
                    <GripVertical className="size-3.5 text-muted-foreground/60 shrink-0" />
                    <span className="text-2xs text-muted-foreground w-6 text-right shrink-0">
                      {index + 1}
                    </span>
                    <span className={`text-xs font-medium ${resigned ? 'text-destructive' : ''}`}>
                      {emp.name}
                    </span>
                    {emp.position ? (
                      <span className="text-2xs text-muted-foreground truncate">
                        {emp.position}
                      </span>
                    ) : null}
                    {resigned && (
                      <span className="inline-flex items-center rounded px-1.5 py-0.5 text-2xs bg-destructive/10 text-destructive">
                        离职
                      </span>
                    )}
                    <div className="ml-auto flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        className="p-1 text-muted-foreground hover:text-primary disabled:opacity-30"
                        onClick={() => move(index, -1)}
                        disabled={index === 0}
                        title="上移"
                      >
                        <ChevronUp className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        className="p-1 text-muted-foreground hover:text-primary disabled:opacity-30"
                        onClick={() => move(index, 1)}
                        disabled={index === rows.length - 1}
                        title="下移"
                      >
                        <ChevronDown className="size-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={handleSave} disabled={!dept || rows.length === 0}>
            {dirty ? '保存排序' : '保存'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
