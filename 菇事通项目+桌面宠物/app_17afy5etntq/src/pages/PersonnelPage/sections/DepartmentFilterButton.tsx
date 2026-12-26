import { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, ChevronDown, X } from 'lucide-react';

interface DepartmentFilterButtonProps {
  /** 部门候选来源（一般传当前页员工列表） */
  employees: Array<{ department?: string }>;
  /** 当前选中的部门；空串 = 全部部门 */
  value: string;
  /** 变更回调：传空串表示取消筛选 */
  onChange: (department: string) => void;
  /** 额外附加的部门（如「未分配」） */
  extraDepartments?: string[];
  className?: string;
  /** 下拉展开方向：'up' 底部栏向上（默认）；'down' 顶部工具栏向下 */
  direction?: 'up' | 'down';
}

/**
 * 人员信息 · 部门筛选按钮（2026-11-29）
 *
 * 位于各页卡底部统计（分页区）右侧；三个页卡（人员明细 / 员工档案 / 假勤统计）
 * 复用同一组件，但各自维护独立的选中值，**不联动**。
 */
export default function DepartmentFilterButton({
  employees,
  value,
  onChange,
  extraDepartments = [],
  className = '',
  direction = 'up',
}: DepartmentFilterButtonProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const e of employees) {
      const d = (e.department || '').trim();
      if (d) set.add(d);
    }
    for (const d of extraDepartments) {
      const v = (d || '').trim();
      if (v) set.add(v);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [employees, extraDepartments]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const isAll = !value;

  return (
    <div ref={rootRef} className={`relative inline-flex items-center gap-1 ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border text-xs transition-colors ${
          isAll
            ? 'border-border bg-background text-muted-foreground hover:bg-accent'
            : 'border-primary/40 bg-primary/5 text-primary'
        }`}
        title="按部门筛选当前列表（三个页卡各自独立，不联动）"
      >
        <Building2 className="size-3.5" />
        <span className="max-w-[140px] truncate">{isAll ? '部门筛选' : value}</span>
        <ChevronDown className={`size-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {!isAll && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="size-5 inline-flex items-center justify-center rounded text-muted-foreground hover:text-destructive"
          title="清除部门筛选"
        >
          <X className="size-3" />
        </button>
      )}
      {open && (
        <div className={`absolute right-0 z-50 w-52 bg-card border border-border rounded-md shadow-lg py-1 ${direction === 'down' ? 'top-full mt-1' : 'bottom-full mb-1'}`}>
          <button
            type="button"
            onClick={() => { onChange(''); setOpen(false); }}
            className={`w-full text-left px-3 py-1.5 text-xs hover:bg-accent ${
              isAll ? 'text-primary font-medium' : 'text-foreground'
            }`}
          >
            全部部门
          </button>
          <div className="max-h-56 overflow-y-auto">
            {departments.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => { onChange(d === value ? '' : d); setOpen(false); }}
                className={`w-full text-left px-3 py-1.5 text-xs hover:bg-accent truncate ${
                  d === value ? 'text-primary font-medium' : 'text-foreground'
                }`}
                title={d}
              >
                {d}
              </button>
            ))}
            {departments.length === 0 && (
              <div className="px-3 py-2 text-2xs text-muted-foreground">暂无部门数据</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
