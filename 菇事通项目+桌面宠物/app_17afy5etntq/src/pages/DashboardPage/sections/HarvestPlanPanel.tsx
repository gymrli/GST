/**
 * 采收计划面板（2026-09-18 优化迭代 N8，PRD R2-3 / D2-2）
 *
 * 展示双孢菇年度采收总计划 + 季度/月度/周/日四级推算值；
 * 年度计划编辑入口仅 edit 权限可见（ReadOnlyGate areaKey="dashboard"）。
 * 公式见 services/harvestPlan.ts（D2-2 严格均分）。
 */

import { useEffect, useMemo, useState } from 'react';
import { Target, Pencil, Check, X } from 'lucide-react';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';
import { toast } from 'sonner';
import {
  PLAN_KEYS,
  getAnnualTotalKg,
  saveAnnualPlan,
  calcPlanBreakdown,
} from '@/services/harvestPlan';

interface HarvestPlanPanelProps {
  year: number;
  month: number;
}

function fmtKg(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function HarvestPlanPanel({ year, month }: HarvestPlanPanelProps) {
  const [planTick, setPlanTick] = useState(0);
  const [editing, setEditing] = useState(false);
  const [inputValue, setInputValue] = useState('');

  const annualTotal = useMemo(
    () => getAnnualTotalKg(PLAN_KEYS.bsmHarvest, year),
    // planTick：年度计划在同页保存后强制重算（同页写入不触发 storage 事件）
    [year, planTick],
  );

  const breakdown = useMemo(
    () => calcPlanBreakdown(annualTotal, year, month),
    [annualTotal, year, month],
  );

  // 其他组件保存年度计划后同步刷新
  useEffect(() => {
    const handler = () => setPlanTick((n) => n + 1);
    window.addEventListener('mogu-annual-plan-change', handler);
    return () => window.removeEventListener('mogu-annual-plan-change', handler);
  }, []);

  const startEdit = () => {
    setInputValue(annualTotal > 0 ? String(annualTotal) : '');
    setEditing(true);
  };

  const confirmEdit = () => {
    const trimmed = inputValue.trim();
    if (trimmed === '') {
      toast.warning('请输入年度采收总计划（kg）');
      return;
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 0) {
      toast.warning('年度计划须为不小于 0 的数字');
      return;
    }
    saveAnnualPlan(PLAN_KEYS.bsmHarvest, [{ year, annualTotalKg: n }]);
    setEditing(false);
    setPlanTick((k) => k + 1);
    toast.success(`已保存 ${year} 年度采收计划 ${fmtKg(n)} kg，季度/月度/周/日计划已级联刷新`);
  };

  return (
    <section className="bg-card border border-border rounded-lg p-4">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <Target className="size-4 text-primary" />
        <h2 className="text-sm font-semibold text-foreground">采收计划</h2>
        <span className="text-xs text-muted-foreground">年度总计划 + 季度/月度/周/日四级推算（季度=年度÷4、月度=年度÷12、周=月度÷当月周数、日=月度÷当月天数）</span>
        <ReadOnlyGate areaKey="dashboard">
          {!editing && (
            <button
              onClick={startEdit}
              className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              title="编辑年度采收计划"
            >
              <Pencil className="size-3" />
              编辑年度计划
            </button>
          )}
        </ReadOnlyGate>
        {editing && (
          <div className="ml-auto flex items-center gap-1.5">
            <input
              type="number"
              min={0}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="年度总计划（kg）"
              autoFocus
              className="w-40 h-8 px-2 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <button
              onClick={confirmEdit}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90"
              title="保存"
            >
              <Check className="size-3" />
              保存
            </button>
            <button
              onClick={() => setEditing(false)}
              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs rounded-md border border-border text-muted-foreground hover:bg-muted"
              title="取消"
            >
              <X className="size-3" />
              取消
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <PlanCell label={`${year} 年度计划`} value={fmtKg(breakdown.annual)} unit="kg" highlight />
        <PlanCell label="季度计划" value={fmtKg(breakdown.quarter.value)} unit="kg" />
        <PlanCell label={`${month} 月度计划`} value={fmtKg(breakdown.month.value)} unit="kg" />
        <PlanCell
          label={`周计划（当月 ${breakdown.week.weeksInMonth} 周）`}
          value={fmtKg(breakdown.week.value)}
          unit="kg"
        />
        <PlanCell label="日计划" value={fmtKg(breakdown.day.value)} unit="kg" />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        周定义：周一至周日为一个自然周；当月按「周一起始、允许跨月截断」切分（当月通常 4-6 周）。
        展示值保留 2 位小数，累计口径使用未舍入值，保证 12 个月月度计划之和 = 年度计划。
      </p>
    </section>
  );
}

function PlanCell({ label, value, unit, highlight }: { label: string; value: string; unit: string; highlight?: boolean }) {
  return (
    <div className={`rounded-lg border p-3 ${highlight ? 'border-primary/40 bg-primary/5' : 'border-border bg-background'}`}>
      <div className="text-xs text-muted-foreground mb-1.5">{label}</div>
      <div className="flex items-baseline gap-1">
        <span className={`text-lg font-bold ${highlight ? 'text-primary' : 'text-foreground'}`}>{value}</span>
        <span className="text-xs text-muted-foreground">{unit}</span>
      </div>
    </div>
  );
}
