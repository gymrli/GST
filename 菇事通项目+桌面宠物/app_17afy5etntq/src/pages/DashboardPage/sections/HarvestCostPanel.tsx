/**
 * 采收成本面板（2026-09-18 优化迭代 N9，PRD R2-4 / D2-3）
 *
 * 口径：
 *   - 每日采收成本 = 选定日期的双孢菇计件工资合计（数据源=产能数据计件记录，
 *     单条工资 = Σ 各菇类产量 × 菇类单价，与员工产能计件页 calcDailyWage 完全一致）；
 *   - 每周采收成本 = 选定周（周一至周日）每日采收成本合计；UI 显示所属日期段；
 *   - 月度用工成本 = 当月每日计件工资合计 + 当月绩效核算金额合计（performanceCalc 结果）；
 *   - 年度采收成本 = 当年 1-12 月月度用工成本累计。
 *   - 与补贴核算无叠加关系，不计入成本口径。
 */

import { useMemo, useState } from 'react';
import { Coins, CalendarRange } from 'lucide-react';
import {
  calcDailyWage,
  type IPieceworkRecord,
  type IEmployee,
  type IAttendanceRecord,
  type IMushroomConfig,
} from '@/data/personnel';
import { calcPerformance } from '@/services/performanceCalc';
import { getUserScopedKey } from '@/services/userScopedStorage';
import { getMonthWeeks } from '@/services/harvestPlan';

interface HarvestCostPanelProps {
  year: number;
  month: number;
  /** 选定日（日报模式 1-N；月报模式 null） */
  day: number | null;
  pieceworkRecords: IPieceworkRecord[];
  mushroomConfig: IMushroomConfig;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
}

function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 读取绩效核算设置（与 PerformanceAudit 持久化约定一致：performance_calc_settings） */
function loadPerfPrices(): { priceFirst: number; priceSecond: number } {
  try {
    const raw = localStorage.getItem(getUserScopedKey('performance_calc_settings'));
    if (!raw) return { priceFirst: 0, priceSecond: 0 };
    const p = JSON.parse(raw) as { priceFirst?: number; priceSecond?: number };
    const pf = Number(p.priceFirst);
    const ps = Number(p.priceSecond);
    return {
      priceFirst: Number.isFinite(pf) && pf >= 0 ? pf : 0,
      priceSecond: Number.isFinite(ps) && ps >= 0 ? ps : 0,
    };
  } catch {
    return { priceFirst: 0, priceSecond: 0 };
  }
}

/** 某日双孢菇计件工资合计（含多生育室分产量） */
function sumDailyWage(records: IPieceworkRecord[], dateStr: string, config: IMushroomConfig): number {
  let sum = 0;
  for (const r of records) {
    if (r.date !== dateStr) continue;
    const maps = r.roomOutputs && r.roomOutputs.length > 0
      ? r.roomOutputs.map((ro) => ro.mushrooms)
      : [r.mushrooms];
    for (const m of maps) sum += calcDailyWage(m || {}, config);
  }
  return Number(sum.toFixed(2));
}

/** 某月绩效核算金额合计（performanceCalc 四个金额列求和） */
function sumMonthPerformance(
  employees: IEmployee[],
  attendanceRecords: IAttendanceRecord[],
  year: number,
  month: number,
): number {
  const { priceFirst, priceSecond } = loadPerfPrices();
  const result = calcPerformance(employees, attendanceRecords, {
    settlementYear: year,
    settlementMonth: month,
    priceFirst,
    priceSecond,
  });
  let sum = 0;
  for (const r of result.rows) {
    sum += r.firstMonthAmount + r.firstMonthSupplement + r.secondMonthAmount + r.secondMonthSupplement;
  }
  return Number(sum.toFixed(2));
}

export default function HarvestCostPanel({
  year, month, day, pieceworkRecords, mushroomConfig, employees, attendanceRecords,
}: HarvestCostPanelProps) {
  const weeks = useMemo(() => getMonthWeeks(year, month), [year, month]);
  const [weekIndex, setWeekIndex] = useState(1); // 1 起始

  const monthStr = `${year}-${pad2(month)}`;
  const dateStr = day ? `${monthStr}-${pad2(day)}` : '';

  // 每日成本（仅日报模式显示数值）
  const dailyCost = useMemo(
    () => (day ? sumDailyWage(pieceworkRecords, dateStr, mushroomConfig) : null),
    [pieceworkRecords, dateStr, mushroomConfig, day],
  );

  // 每周成本：选定周段内逐日合计
  const weekCost = useMemo(() => {
    const seg = weeks[weekIndex - 1];
    if (!seg) return 0;
    let sum = 0;
    const start = new Date(`${seg.start}T00:00:00`);
    const end = new Date(`${seg.end}T00:00:00`);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const ds = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
      sum += sumDailyWage(pieceworkRecords, ds, mushroomConfig);
    }
    return Number(sum.toFixed(2));
  }, [weeks, weekIndex, pieceworkRecords, mushroomConfig]);

  // 月度用工成本 = 当月计件工资合计 + 当月绩效核算金额合计
  const monthlyCost = useMemo(() => {
    let wageSum = 0;
    const daysInMonth = new Date(year, month, 0).getDate();
    for (let d = 1; d <= daysInMonth; d++) {
      wageSum += sumDailyWage(pieceworkRecords, `${monthStr}-${pad2(d)}`, mushroomConfig);
    }
    const perfSum = sumMonthPerformance(employees, attendanceRecords, year, month);
    return Number((wageSum + perfSum).toFixed(2));
  }, [pieceworkRecords, mushroomConfig, employees, attendanceRecords, year, month, monthStr]);

  // 年度采收成本 = 1-12 月月度用工成本累计
  const yearlyCost = useMemo(() => {
    let sum = 0;
    for (let m = 1; m <= 12; m++) {
      const ym = `${year}-${pad2(m)}`;
      const daysInMonth = new Date(year, m, 0).getDate();
      let wageSum = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        wageSum += sumDailyWage(pieceworkRecords, `${ym}-${pad2(d)}`, mushroomConfig);
      }
      const perfSum = sumMonthPerformance(employees, attendanceRecords, year, m);
      sum += wageSum + perfSum;
    }
    return Number(sum.toFixed(2));
  }, [pieceworkRecords, mushroomConfig, employees, attendanceRecords, year]);

  const weekSeg = weeks[weekIndex - 1];

  return (
    <section className="bg-card border border-border rounded-lg p-4">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <Coins className="size-4 text-warning" />
        <h2 className="text-sm font-semibold text-foreground">采收成本</h2>
        <span className="text-xs text-muted-foreground">数据源：产能数据计件工资 + 绩效核算金额（补贴核算不计入成本）</span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground mb-1.5">
            {day ? `每日成本（${dateStr}）` : '每日成本（选择具体日期后显示）'}
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-lg font-bold text-foreground">{dailyCost === null ? '--' : fmtMoney(dailyCost)}</span>
            <span className="text-xs text-muted-foreground">元</span>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-background p-3">
          <div className="flex items-center gap-1.5 mb-1.5">
            <CalendarRange className="size-3 text-muted-foreground" />
            <select
              value={weekIndex}
              onChange={(e) => setWeekIndex(Number(e.target.value))}
              className="h-6 px-1 text-xs border border-border rounded bg-background focus:outline-none"
            >
              {weeks.map((_, i) => (
                <option key={i + 1} value={i + 1}>第 {i + 1} 周</option>
              ))}
            </select>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-lg font-bold text-foreground">{fmtMoney(weekCost)}</span>
            <span className="text-xs text-muted-foreground">元</span>
          </div>
          <div className="mt-1 text-2xs text-muted-foreground">
            {weekSeg ? `${weekSeg.start.slice(5)} 至 ${weekSeg.end.slice(5)}` : '--'}
          </div>
        </div>

        <div className="rounded-lg border border-primary/40 bg-primary/5 p-3">
          <div className="text-xs text-muted-foreground mb-1.5">{month} 月度用工成本</div>
          <div className="flex items-baseline gap-1">
            <span className="text-lg font-bold text-primary">{fmtMoney(monthlyCost)}</span>
            <span className="text-xs text-muted-foreground">元</span>
          </div>
          <div className="mt-1 text-2xs text-muted-foreground">当月计件工资 + 绩效核算金额合计</div>
        </div>

        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs text-muted-foreground mb-1.5">{year} 年度采收成本</div>
          <div className="flex items-baseline gap-1">
            <span className="text-lg font-bold text-foreground">{fmtMoney(yearlyCost)}</span>
            <span className="text-xs text-muted-foreground">元</span>
          </div>
          <div className="mt-1 text-2xs text-muted-foreground">1-12 月月度用工成本累计</div>
        </div>
      </div>
    </section>
  );
}
