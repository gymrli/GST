/**
 * 平均单产「年 / 月 / 日」选择器（2026-12-13 新增）
 *
 * 用途：监测看板 → 生产数据统计 → 平均单产（每袋出菇重量）区块右侧。
 * 用户可以：
 *   - 选到**某一天** → 查那一天的采收重量 / 下架产量 / 平均单产；
 *   - 只选到**月**（日选「整月」）→ 查整月的汇总。
 *
 * 设计：三个原生 select（年 / 月 / 日），不引第三方依赖；
 * 选到不存在的日（例如 2 月 30 日）时自动落到该月最后一天。
 * 「日」下拉第一项固定是「整月」，与「不选日」等价。
 */

import { CalendarRange } from 'lucide-react';

export interface YieldPeriod {
  /** 年 */
  year: number;
  /** 月（1-12） */
  month: number;
  /** 日（1-31）；null = 整月 */
  day: number | null;
}

interface YieldDatePickerProps {
  value: YieldPeriod;
  onChange: (v: YieldPeriod) => void;
}

/** 该年该月共有几天 */
function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export default function YieldDatePicker({ value, onChange }: YieldDatePickerProps) {
  const now = new Date();
  // 年份候选：当前年 -3 ~ 当前年 +1（往前的数据一般不会太久远）
  const years: number[] = [];
  for (let y = now.getFullYear() + 1; y >= now.getFullYear() - 3; y -= 1) years.push(y);

  const maxDay = daysInMonth(value.year, value.month);
  const days: number[] = [];
  for (let d = 1; d <= maxDay; d += 1) days.push(d);

  const handleYear = (y: number) => {
    const next: YieldPeriod = { ...value, year: y };
    // 年份变了，原来的日可能超出当月天数（如 2/31）→ 落到最后一天
    if (next.day !== null && next.day > daysInMonth(next.year, next.month)) {
      next.day = daysInMonth(next.year, next.month);
    }
    onChange(next);
  };

  const handleMonth = (m: number) => {
    const next: YieldPeriod = { ...value, month: m };
    if (next.day !== null && next.day > daysInMonth(next.year, next.month)) {
      next.day = daysInMonth(next.year, next.month);
    }
    onChange(next);
  };

  const selectCls =
    'h-7 px-1.5 text-2xs border border-border rounded bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary';

  return (
    <div className="flex items-center gap-1.5">
      <CalendarRange className="size-3.5 text-muted-foreground" />
      <select
        className={selectCls}
        value={value.year}
        onChange={(e) => handleYear(Number(e.target.value))}
        title="选择年份"
        aria-label="平均单产查询年份"
      >
        {years.map((y) => (
          <option key={y} value={y}>{y} 年</option>
        ))}
      </select>
      <select
        className={selectCls}
        value={value.month}
        onChange={(e) => handleMonth(Number(e.target.value))}
        title="选择月份"
        aria-label="平均单产查询月份"
      >
        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
          <option key={m} value={m}>{m} 月</option>
        ))}
      </select>
      <select
        className={selectCls}
        value={value.day === null ? 'all' : String(value.day)}
        onChange={(e) => onChange({ ...value, day: e.target.value === 'all' ? null : Number(e.target.value) })}
        title="选择具体某一天；选「整月」则按整月汇总"
        aria-label="平均单产查询日期"
      >
        <option value="all">整月</option>
        {days.map((d) => (
          <option key={d} value={d}>{d} 日</option>
        ))}
      </select>
    </div>
  );
}
