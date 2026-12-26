/**
 * 实际采收面板（2026-09-18 优化迭代 N10，PRD R2-5 / D2-4）
 *
 * 口径（数据源=库房 finished_product_storage_data 每日入库合计重量）：
 *   - 日采收 = 选定日期（或选定月内选定日）入库合计；
 *   - 周采收 = 第 1-4 周，取当月对应自然周（周一起始、自然月切分，Q9：第 5/6 截断周归第 4 周）；
 *   - 月度采收 = 选定月入库合计；
 *   - 季度采收 = 第 1-4 季度，该季度三个月合计；
 *   - 年度采收 = 选定年合计。
 *   - 计划完成率 = 实际采收 ÷ 对应级计划 × 100%（四舍五入到整数百分比）。
 */

import { useMemo, useState } from 'react';
import { Weight, CheckCircle2 } from 'lucide-react';
import type { IFinishedProductRecord } from '@/data/personnel';
import { getMonthWeeks, resolveActualWeekIndex, PLAN_KEYS, getAnnualTotalKg, calcPlanBreakdown } from '@/services/harvestPlan';

interface ActualHarvestPanelProps {
  year: number;
  month: number;
  /** 选定日（日报模式 1-N；月报模式 null） */
  day: number | null;
  /** 库房成品入库记录（本地或只读快照，由父级决定数据源） */
  storageRecords: IFinishedProductRecord[];
}

function fmtKg(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 某日入库合计重量（kg，全部菇类） */
function sumDayKg(records: IFinishedProductRecord[], dateStr: string): number {
  let sum = 0;
  for (const r of records) {
    if (r.date !== dateStr) continue;
    for (const v of Object.values(r.mushrooms || {})) sum += Number(v) || 0;
  }
  return sum;
}

export default function ActualHarvestPanel({ year, month, day, storageRecords }: ActualHarvestPanelProps) {
  const [weekIndex, setWeekIndex] = useState(1);
  const [quarterIndex, setQuarterIndex] = useState(1);

  const monthStr = `${year}-${pad2(month)}`;
  const dateStr = day ? `${monthStr}-${pad2(day)}` : '';

  // 年度计划（完成率分母；未录入 → 0 → 完成率不显示）
  const annualPlan = useMemo(() => getAnnualTotalKg(PLAN_KEYS.bsmHarvest, year), [year, storageRecords]);
  const plan = useMemo(() => calcPlanBreakdown(annualPlan, year, month), [annualPlan, year, month]);

  const dayKg = useMemo(
    () => (day ? sumDayKg(storageRecords, dateStr) : null),
    [storageRecords, dateStr, day],
  );

  // 周采收：第 N 周 = 归属该周的各日入库合计（含第 5/6 截断周归入第 4 周）
  const weekKg = useMemo(() => {
    const daysInMonth = new Date(year, month, 0).getDate();
    let sum = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      if (resolveActualWeekIndex(year, month, `${monthStr}-${pad2(d)}`) === weekIndex) {
        sum += sumDayKg(storageRecords, `${monthStr}-${pad2(d)}`);
      }
    }
    return Number(sum.toFixed(2));
  }, [storageRecords, year, month, monthStr, weekIndex]);

  const monthKg = useMemo(() => {
    const daysInMonth = new Date(year, month, 0).getDate();
    let sum = 0;
    for (let d = 1; d <= daysInMonth; d++) sum += sumDayKg(storageRecords, `${monthStr}-${pad2(d)}`);
    return Number(sum.toFixed(2));
  }, [storageRecords, year, month, monthStr]);

  const quarterKg = useMemo(() => {
    const startMonth = (quarterIndex - 1) * 3 + 1;
    let sum = 0;
    for (let m = startMonth; m < startMonth + 3; m++) {
      const daysInMonth = new Date(year, m, 0).getDate();
      const ym = `${year}-${pad2(m)}`;
      for (let d = 1; d <= daysInMonth; d++) sum += sumDayKg(storageRecords, `${ym}-${pad2(d)}`);
    }
    return Number(sum.toFixed(2));
  }, [storageRecords, year, quarterIndex]);

  const yearKg = useMemo(() => {
    let sum = 0;
    for (let m = 1; m <= 12; m++) {
      const ym = `${year}-${pad2(m)}`;
      const daysInMonth = new Date(year, m, 0).getDate();
      for (let d = 1; d <= daysInMonth; d++) sum += sumDayKg(storageRecords, `${ym}-${pad2(d)}`);
    }
    return Number(sum.toFixed(2));
  }, [storageRecords, year]);

  /** 计划完成率（整数百分比；计划 ≤ 0 时不显示） */
  const rate = (actual: number, planRaw: number): string | null => {
    if (!planRaw || planRaw <= 0) return null;
    return `${Math.round((actual / planRaw) * 100)}%`;
  };

  const weeks = getMonthWeeks(year, month);

  return (
    <section className="bg-card border border-border rounded-lg p-4">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <Weight className="size-4 text-success" />
        <h2 className="text-sm font-semibold text-foreground">实际采收</h2>
        <span className="text-xs text-muted-foreground">数据源：库房成品入库每日合计（日/周/月/季/年，对照采收计划完成率）</span>
      </div>

      {/* 与「采收计划」面板逐项一一对应：年度 → 季度 → 月度 → 周 → 日 */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <ActualCell label={`${year} 年度采收`} value={fmtKg(yearKg)} rate={rate(yearKg, plan.annual)} />

        <ActualCell
          label={
            <span className="flex items-center gap-1">
              季度采收
              <select
                value={quarterIndex}
                onChange={(e) => setQuarterIndex(Number(e.target.value))}
                className="h-5 px-0.5 text-2xs border border-border rounded bg-background focus:outline-none"
              >
                {[1, 2, 3, 4].map((q) => <option key={q} value={q}>第{q}季度</option>)}
              </select>
            </span>
          }
          value={fmtKg(quarterKg)}
          rate={rate(quarterKg, plan.quarter.raw)}
        />

        <ActualCell label={`${month} 月度采收`} value={fmtKg(monthKg)} rate={rate(monthKg, plan.month.raw)} />

        <ActualCell
          label={
            <span className="flex items-center gap-1">
              周采收
              <select
                value={weekIndex}
                onChange={(e) => setWeekIndex(Number(e.target.value))}
                className="h-5 px-0.5 text-2xs border border-border rounded bg-background focus:outline-none"
              >
                {weeks.map((_, i) => <option key={i + 1} value={i + 1}>第{i + 1}周</option>)}
              </select>
            </span>
          }
          value={fmtKg(weekKg)}
          rate={rate(weekKg, plan.week.raw * (weekIndex === 4 ? Math.max(1, weeks.length - 3) : 1))}
        />

        <ActualCell
          label={day ? `日采收（${dateStr.slice(5)}）` : '日采收（选择具体日期后显示）'}
          value={dayKg === null ? '--' : fmtKg(dayKg)}
          rate={dayKg === null ? null : rate(dayKg, plan.day.raw)}
        />
      </div>
      <p className="mt-2 text-xs text-muted-foreground flex items-center gap-1">
        <CheckCircle2 className="size-3 text-success" />
        周口径与计划一致（周一起始、自然月切分，第 5/6 截断周数据归入第 4 周）；完成率 = 实际 ÷ 对应级计划 × 100%。
      </p>
    </section>
  );
}

function ActualCell({ label, value, rate }: { label: React.ReactNode; value: string; rate: string | null }) {
  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <div className="text-xs text-muted-foreground mb-1.5">{label}</div>
      <div className="flex items-baseline gap-1">
        <span className="text-lg font-bold text-foreground">{value}</span>
        <span className="text-xs text-muted-foreground">kg</span>
      </div>
      {rate !== null && (
        <div className="mt-1 text-2xs text-success font-medium">完成率 {rate}</div>
      )}
    </div>
  );
}
