/**
 * 日粒度日历选择弹层（2026-09-20 迭代 R1）
 *
 * 月视图网格：周一起始、选中日 primary 高亮、今日描边、前后月翻页。
 * 自研轻量实现（不引第三方依赖），仅服务监测看板顶部时间选择器的"日"粒度。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

interface CalendarPeriodPickerProps {
  /** 当前选中日 'YYYY-MM-DD'（可空 = 未选） */
  value: string | null;
  /** 初始显示月份 'YYYY-MM'（受控方传入，通常为所选期间所在月） */
  month: string;
  /** 选中某日回调（'YYYY-MM-DD'） */
  onChange: (day: string) => void;
}

const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toDateKey(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function parseMonthKey(month: string): { year: number; month: number } {
  const m = month.match(/^(\d{4})-(\d{2})$/);
  if (!m) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  return { year: Number(m[1]), month: Number(m[2]) };
}

export default function CalendarPeriodPicker({ value, month, onChange }: CalendarPeriodPickerProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // 弹层展示月份（本地状态：打开时以所在月初始化，翻页本地推进）
  const initial = useMemo(() => parseMonthKey(month), [month]);
  const [viewYear, setViewYear] = useState(initial.year);
  const [viewMonth, setViewMonth] = useState(initial.month);

  useEffect(() => {
    if (open) {
      setViewYear(initial.year);
      setViewMonth(initial.month);
    }
  }, [open, initial.year, initial.month]);

  // 点击外部关闭
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const cells = useMemo(() => {
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    // 周一起始：getDay() 0=周日 → 偏移 (dow+6)%7
    const firstDow = new Date(viewYear, viewMonth - 1, 1).getDay();
    const leadBlanks = (firstDow + 6) % 7;
    const list: ({ key: string; day: number } | null)[] = [];
    for (let i = 0; i < leadBlanks; i++) list.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      list.push({ key: toDateKey(viewYear, viewMonth, d), day: d });
    }
    return list;
  }, [viewYear, viewMonth]);

  const now = new Date();
  const todayKey = toDateKey(now.getFullYear(), now.getMonth() + 1, now.getDate());

  const prevMonth = () => {
    if (viewMonth === 1) { setViewYear((y) => y - 1); setViewMonth(12); }
    else setViewMonth((m) => m - 1);
  };
  const nextMonth = () => {
    if (viewMonth === 12) { setViewYear((y) => y + 1); setViewMonth(1); }
    else setViewMonth((m) => m + 1);
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1.5 h-8 px-2.5 text-xs border border-border rounded-md bg-background text-foreground hover:bg-accent transition-colors focus:outline-none focus:ring-1 focus:ring-primary"
        title="选择具体日期（日粒度）"
      >
        <CalendarDays className="size-3.5 text-muted-foreground" />
        {value || '选择日期'}
      </button>

      {open && (
        <div className="absolute right-0 top-9 z-50 w-64 rounded-lg border border-border bg-card shadow-lg p-2">
          <div className="flex items-center justify-between mb-1.5">
            <button onClick={prevMonth} className="p-1 rounded hover:bg-muted" title="上一月">
              <ChevronLeft className="size-4" />
            </button>
            <span className="text-xs font-semibold text-foreground">{viewYear} 年 {viewMonth} 月</span>
            <button onClick={nextMonth} className="p-1 rounded hover:bg-muted" title="下一月">
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 mb-1">
            {WEEKDAY_LABELS.map((w) => (
              <div key={w} className="h-6 flex items-center justify-center text-2xs text-muted-foreground">
                {w}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((cell, i) =>
              cell === null ? (
                <div key={`blank-${i}`} />
              ) : (
                <button
                  key={cell.key}
                  onClick={() => { onChange(cell.key); setOpen(false); }}
                  className={`h-7 rounded text-xs transition-colors ${
                    cell.key === value
                      ? 'bg-primary text-primary-foreground font-semibold'
                      : cell.key === todayKey
                        ? 'border border-primary text-primary hover:bg-primary/10'
                        : 'text-foreground hover:bg-muted'
                  }`}
                >
                  {cell.day}
                </button>
              ),
            )}
          </div>
        </div>
      )}
    </div>
  );
}
