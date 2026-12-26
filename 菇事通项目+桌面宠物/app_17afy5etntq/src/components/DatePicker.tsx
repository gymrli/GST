import { useState, useEffect, startTransition } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { zhCN } from 'react-day-picker/locale';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { cn } from '@/lib/utils';
import { formatDateYmd, formatMonthYm } from '@/lib/dateFormat';

interface DatePickerProps {
  /** 年 */
  year: number;
  /** 月（1-12） */
  month: number;
  /** 日（1-31） */
  day: number;
  /** 日期变更回调：{ year, month, day } */
  onDateChange: (v: { year: number; month: number; day: number }) => void;
  /** 最小年份 */
  minYear?: number;
  /** 最大年份 */
  maxYear?: number;
  className?: string;
  placeholder?: string;
  /**
   * 弹层附加样式（层级/宽度覆盖）
   *
   * 说明：默认 z-[80]，需高于「应用内悬浮窗」(z-60) 与 Dialog(z-50)，
   * 否则日历会被悬浮窗整块遮住，表现为"点了没反应、无法选择日期"。
   */
  popoverClassName?: string;
}

/**
 * 通用日期选择器（Popover + Calendar 月历）
 *
 * 特性：
 *  - 月历标题显示中文「YYYY年 M月」
 *  - 点击标题可弹出年份/月份选择面板（年份翻页 + 12 月宫格）
 *  - 标题两侧 ‹ › 可逐月翻页；顶部「今天」一键回到当天
 *  - 星期表头为中文（一 二 三 四 五 六 日），周一起始
 *
 * 用法：
 *   <DatePicker year={2026} month={8} day={27} onDateChange={({year,month,day}) => {setYear(year); setMonth(month); setDay(day)}} />
 */
export default function DatePicker({
  year,
  month,
  day,
  onDateChange,
  minYear = 2024,
  maxYear = 2028,
  className,
  placeholder = '选择日期',
  popoverClassName,
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  // 已选日期（year/month/day → Date 实例）
  const selectedDate = new Date(year, month - 1, day);
  // 月历视图（受控）：仅切换显示月份，不改变已选日期
  const [viewYear, setViewYear] = useState(year);
  const [viewMonth, setViewMonth] = useState(month);
  // 年月选择面板
  const [panelOpen, setPanelOpen] = useState(false);
  const [hoverYear, setHoverYear] = useState(year);

  const YEARS = Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i);
  const YEARS_PER_PAGE = 8;
  const yearPageCount = Math.max(1, Math.ceil(YEARS.length / YEARS_PER_PAGE));
  const [yearPage, setYearPage] = useState(() => {
    const idx = YEARS.indexOf(year);
    return Math.max(0, Math.min(yearPageCount - 1, Math.floor((idx < 0 ? 0 : idx) / YEARS_PER_PAGE)));
  });
  const visibleYears = YEARS.slice(yearPage * YEARS_PER_PAGE, yearPage * YEARS_PER_PAGE + YEARS_PER_PAGE);

  // 外部日期变化（选日期/点今天/外部受控）→ 同步月历视图
  useEffect(() => {
    setViewYear(year);
    setViewMonth(month);
  }, [year, month]);

  // 打开面板时，年份定位到当前视图年所在页
  useEffect(() => {
    if (!panelOpen) return;
    setHoverYear(viewYear);
    const idx = YEARS.indexOf(viewYear);
    if (idx >= 0) setYearPage(Math.floor(idx / YEARS_PER_PAGE));
  }, [panelOpen]);

  // 当 Calendar 选好一个日期后回调
  // 说明：日期变更会触发下游表格全量重渲（行数多时较重），
  // 用 startTransition 降级为过渡更新——弹层立即关闭、点击响应不被阻塞。
  const handleSelect = (date: Date | undefined) => {
    if (!date) return;
    setPanelOpen(false);
    setOpen(false);
    startTransition(() => {
      onDateChange({
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate(),
      });
    });
  };

  // 跳转今天
  const handleGoToday = () => {
    const today = new Date();
    setPanelOpen(false);
    setOpen(false);
    startTransition(() => {
      onDateChange({
        year: today.getFullYear(),
        month: today.getMonth() + 1,
        day: today.getDate(),
      });
    });
  };

  // 逐月翻页（限制在 minYear~maxYear 范围内）
  const gotoMonth = (delta: number) => {
    let y = viewYear;
    let m = viewMonth + delta;
    while (m < 1) { m += 12; y -= 1; }
    while (m > 12) { m -= 12; y += 1; }
    if (y < minYear || y > maxYear) return;
    setViewYear(y);
    setViewMonth(m);
  };

  const canPrev = viewYear > minYear || viewMonth > 1;
  const canNext = viewYear < maxYear || viewMonth < 12;

  // 选择面板中的年份 → 即时切换视图；月份 → 切换视图并收起面板
  const handlePanelYear = (y: number) => setHoverYear(y);
  const handlePanelMonth = (m: number) => {
    setViewYear(hoverYear);
    setViewMonth(m);
    setPanelOpen(false);
  };

  // P1-9：显示统一 yyyy-mm-dd（录入值仍保持 ISO 存储）
  const displayText = formatDateYmd(new Date(year, month - 1, day));

  // 限制可选日期范围
  const fromDate = new Date(minYear, 0, 1);
  const toDate = new Date(maxYear, 11, 31);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            'h-8 text-xs justify-start text-left font-normal gap-1.5',
            !year && 'text-muted-foreground',
            className
          )}
        >
          <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
          {displayText || <span className="text-muted-foreground">{placeholder}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className={cn('w-auto p-0 z-[80]', popoverClassName)} align="start">
        {/* 范围与快捷入口 */}
        <div className="p-2 flex items-center justify-between border-b border-border">
          <span className="text-xs text-muted-foreground">
            {minYear} ~ {maxYear}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-xs px-2"
            onClick={handleGoToday}
          >
            今天
          </Button>
        </div>

        {/* 中文标题 + 年月选择 + 逐月翻页 */}
        <div className="flex items-center justify-between px-2 py-1.5">
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            disabled={!canPrev}
            onClick={() => gotoMonth(-1)}
            aria-label="上一月"
          >
            <ChevronLeft className="size-4" />
          </Button>
          <button
            type="button"
            onClick={() => setPanelOpen(o => !o)}
            className={cn(
              'flex items-center gap-1 h-7 px-2 rounded-md text-sm font-medium select-none transition-colors',
              panelOpen ? 'bg-accent' : 'hover:bg-accent'
            )}
            title="点击选择年份/月份"
          >
            {viewYear}年 {viewMonth}月
            <ChevronDown className={cn('size-3.5 text-muted-foreground transition-transform', panelOpen && 'rotate-180')} />
          </button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            disabled={!canNext}
            onClick={() => gotoMonth(1)}
            aria-label="下一月"
          >
            <ChevronRight className="size-4" />
          </Button>
        </div>

        {/* 年份/月份选择面板 */}
        {panelOpen && (
          <div className="border-t border-border bg-accent/30 px-3 py-2 space-y-2">
            {/* 年份翻页 */}
            <div className="flex items-center justify-between gap-2">
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                disabled={yearPage === 0}
                onClick={() => setYearPage(p => Math.max(0, p - 1))}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <span className="text-xs font-medium text-muted-foreground">选择年份</span>
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                disabled={yearPage >= yearPageCount - 1}
                onClick={() => setYearPage(p => Math.min(yearPageCount - 1, p + 1))}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
            <div className="flex flex-wrap gap-1">
              {visibleYears.map(y => (
                <button
                  key={y}
                  type="button"
                  onClick={() => handlePanelYear(y)}
                  className={cn(
                    'h-7 px-2 text-xs rounded-md transition-colors',
                    y === hoverYear
                      ? 'bg-primary text-primary-foreground'
                      : 'hover:bg-accent text-foreground'
                  )}
                >
                  {y}
                </button>
              ))}
            </div>
            {/* 月份宫格 */}
            <div className="grid grid-cols-6 gap-1 pt-0.5">
              {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                <button
                  key={m}
                  type="button"
                  onClick={() => handlePanelMonth(m)}
                  className={cn(
                    'h-8 text-xs rounded-md transition-colors',
                    m === viewMonth && hoverYear === viewYear
                      ? 'bg-primary text-primary-foreground font-semibold'
                      : 'hover:bg-accent text-foreground'
                  )}
                >
                  {m}月
                </button>
              ))}
            </div>
          </div>
        )}

        <Calendar
          mode="single"
          locale={zhCN}
          selected={selectedDate}
          onSelect={handleSelect}
          month={new Date(viewYear, viewMonth - 1, 1)}
          onMonthChange={(d) => {
            setViewYear(d.getFullYear());
            setViewMonth(d.getMonth() + 1);
          }}
          fromDate={fromDate}
          toDate={toDate}
          hideNavigation
          classNames={{
            nav: 'hidden',
            month_caption: 'hidden',
          }}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}

/**
 * 月份选择器（仅年+月，用于月度预览总表）
 */
interface MonthPickerProps {
  year: number;
  month: number;
  onMonthChange: (v: { year: number; month: number }) => void;
  minYear?: number;
  maxYear?: number;
  className?: string;
  /** 弹层附加样式（默认 z-[80]，需高于悬浮窗 z-60） */
  popoverClassName?: string;
}

export function MonthPicker({
  year,
  month,
  onMonthChange,
  minYear = 2024,
  maxYear = 2028,
  className,
  popoverClassName,
}: MonthPickerProps) {
  const [open, setOpen] = useState(false);
  const [hoverYear, setHoverYear] = useState(year);

  const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
  const YEARS = Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i);
  const YEARS_PER_PAGE = 8;
  const [yearPage, setYearPage] = useState(Math.max(0, YEARS.indexOf(year) - 3));
  const visibleYears = YEARS.slice(yearPage, yearPage + YEARS_PER_PAGE);

  const handleSelect = (m: number) => {
    onMonthChange({ year: hoverYear, month: m });
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn('h-8 text-xs justify-start font-normal gap-1.5', className)}
        >
          <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
          {formatMonthYm(`${year}-${month}`)}
        </Button>
      </PopoverTrigger>
      <PopoverContent className={cn('w-[300px] p-3 z-[80]', popoverClassName)} align="start">
        <div className="mb-3 flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setYearPage(p => Math.max(0, p - 1))}
            disabled={yearPage === 0}
          >
            <span className="text-xs">‹</span>
          </Button>
          <span className="text-xs font-medium">{hoverYear}年 月份选择</span>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setYearPage(p => Math.min(YEARS.length - YEARS_PER_PAGE, p + 1))}
            disabled={yearPage >= YEARS.length - YEARS_PER_PAGE}
          >
            <span className="text-xs">›</span>
          </Button>
        </div>
        <div className="mb-3 flex flex-wrap gap-1">
          {visibleYears.map(y => (
            <button
              key={y}
              onClick={() => setHoverYear(y)}
              className={cn(
                'h-7 px-2 text-xs rounded-md transition-colors',
                y === hoverYear
                  ? 'bg-primary text-primary-foreground'
                  : 'hover:bg-accent text-foreground'
              )}
            >
              {y}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-4 gap-2">
          {MONTHS.map(m => (
            <button
              key={m}
              onClick={() => handleSelect(m)}
              className={cn(
                'h-10 text-sm rounded-md transition-colors',
                m === month && hoverYear === year
                  ? 'bg-primary text-primary-foreground font-semibold'
                  : 'hover:bg-accent text-foreground'
              )}
            >
              {m}月
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
