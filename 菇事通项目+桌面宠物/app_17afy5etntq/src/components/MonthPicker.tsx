/**
 * 日历式月份选择器（仅可选年-月，不可选日）
 *
 * 结构：Popover 触发按钮 + 年份 Select 下拉 + 12 个月宫格。
 * 受控组件：value 为 'YYYY-MM'（空字符串表示未选择），onChange 回传 'YYYY-MM'。
 */
import { useState, useEffect } from 'react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { CalendarDays, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatMonthYm } from '@/lib/dateFormat';

const MONTH_LABELS = [
  '1月', '2月', '3月', '4月', '5月', '6月',
  '7月', '8月', '9月', '10月', '11月', '12月',
];

/** 年份可选范围：2024 年 ~ 当前年份 +5 */
function getYearOptions(): number[] {
  const current = new Date().getFullYear();
  const years: number[] = [];
  for (let y = 2024; y <= current + 5; y++) years.push(y);
  return years;
}

interface MonthPickerProps {
  /** 当前值 'YYYY-MM'，空字符串表示未选择 */
  value: string;
  /** 选择回调，回传 'YYYY-MM' */
  onChange: (ym: string) => void;
  /** 未选择时的占位文案 */
  placeholder?: string;
}

export default function MonthPicker({ value, onChange, placeholder = '请选择月份' }: MonthPickerProps) {
  const [open, setOpen] = useState(false);
  // 宫格当前展示的年份（打开面板时与已选值/当前年同步）
  const [viewYear, setViewYear] = useState<number>(() => {
    const y = Number(String(value || '').split('-')[0]);
    return y > 0 ? y : new Date().getFullYear();
  });

  // 面板打开时同步展示年份
  useEffect(() => {
    if (open) {
      const y = Number(String(value || '').split('-')[0]);
      setViewYear(y > 0 ? y : new Date().getFullYear());
    }
  }, [open, value]);

  const yearOptions = getYearOptions();
  const selectedYear = Number(String(value || '').split('-')[0]) || 0;
  const selectedMonth = Number(String(value || '').split('-')[1]) || 0;

  const handlePick = (month: number) => {
    onChange(`${viewYear}-${String(month).padStart(2, '0')}`);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn('h-8 w-full justify-start text-xs font-normal', !value && 'text-muted-foreground')}
        >
          <CalendarDays className="size-3.5 mr-1.5 shrink-0" />
          {value ? formatMonthYm(value) : placeholder}
          <ChevronDown className="size-3.5 ml-auto shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-3" align="start">
        {/* 年份下拉 */}
        <Select value={String(viewYear)} onValueChange={(v) => setViewYear(Number(v))}>
          <SelectTrigger className="h-8 text-xs w-full mb-2">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-48">
            {yearOptions.map((y) => (
              <SelectItem key={y} value={String(y)} className="text-xs">{y}年</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* 12 月宫格 */}
        <div className="grid grid-cols-4 gap-1.5">
          {MONTH_LABELS.map((label, idx) => {
            const month = idx + 1;
            const isSelected = selectedYear === viewYear && selectedMonth === month;
            return (
              <button
                key={month}
                type="button"
                onClick={() => handlePick(month)}
                className={cn(
                  'h-8 rounded-md text-xs border transition-colors',
                  isSelected
                    ? 'bg-primary text-primary-foreground border-primary font-medium'
                    : 'bg-background hover:bg-muted border-border text-foreground',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
