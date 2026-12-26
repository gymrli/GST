/**
 * 生产计划区块（2026-09-20 迭代重写，R4 / R5 / R6）
 *
 * 三张计划卡：
 *   - 装袋计划（R4）：每日装袋量录入（唯一保留自定义的计划），五档（年/季/月/周/日）
 *     "计划 vs 实际"双值，计划值展示层 Math.round 取整，完成率按 raw 值计算；
 *     计划由「每日装袋量 × 天数」反推（baggingDailyPlan.calcBaggingPlanByDaily）：
 *     日 = 日量；周 = 日量 × 周段天数；月 = 日量 × 当月天数；
 *     季 = 日量 × 当季 3 个月天数合计；年 = 日量 × 当年天数（平年 365 / 闰年 366）。
 *     实际值 = 第一阶段每日默认产量按期间聚合（月实际与监测看板"鹿茸菇装袋"同源）。
 *   - 搔菌计划（R5）：不可自定义（编辑入口移除，历史年度计划 key 忽略），
 *     计划 = Σ 装袋量(d)，d+74 天落在期间内（planChain.calcSojunPlanByChain）；
 *     实际 = 第三阶段每日默认产量按期间聚合（与"搔菌入库"统计卡同源）。
 *   - 采收计划（R6）：不可自定义，计划 = Σ 搔菌量(s)，s+28 天落在期间内
 *     （planChain.calcHarvestPlanByChain）。三指标改版（2026-09-20）：
 *     ① 本月预计采收袋数（实际袋数无数据来源，不显示实际袋数）；
 *     ② 本月预计采收鲜菇 / 实际采收（kg），实际 = stats.lrHarvest（与"采收统计卡"同源）；
 *     ③ 当日预计采收鲜菇 / 实际采收（kg）：日粒度锚定所选日，月粒度 = 系统今天实时。
 *
 * 粒度联动（R1）：props 从 selectedMonth 扩为 selectedPeriod（month + day + granularity），
 * 日粒度下五档"日"实际值锚定所选日（不再只是当月日均）。
 *
 * 2026-11-06 新增（用户口径）：搔菌计划 / 采收计划支持**手动填写当月总计划**
 *   - 搔菌：单位袋（整数），覆盖「月度」档计划值与完成率；年/季/周/日仍按装袋 +74 天推算；
 *   - 采收：单位 kg，覆盖「本月采收鲜菇」的计划值与完成率；本月预计采收袋数、当日预计不受影响；
 *   - 存储见 services/monthPlanManual.ts（按月保存、随快照分发只读角色），可一键恢复自动推算。
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ClipboardList, Pencil, Check, X, RotateCcw } from 'lucide-react';
import { usePermission } from '@/hooks/usePermission';
import { toast } from 'sonner';
import {
  PLAN_KEYS,
  resolveActualWeekIndex,
} from '@/services/harvestPlan';
import {
  resolveDailyBaggingQty,
  saveDailyBaggingQty,
  calcBaggingPlanByDaily,
} from '@/services/baggingDailyPlan';
import {
  SOJUN_OFFSET_DAYS,
  HARVEST_AFTER_SOJUN_DAYS,
  toDateKey,
  buildStageDailyValue,
  buildHarvestDailyValue,
  calcSojunPlanByChain,
  calcHarvestPlanByChain,
  calcPlanActuals,
  resolvePeriodRange,
} from '@/services/planChain';
import type { IStagePieceworkSnapshot } from '@/services/monitorStats';
import {
  resolveMonthPlanManual,
  saveMonthPlanManual,
  clearMonthPlanManual,
  type MonthPlanKind,
} from '@/services/monthPlanManual';

interface PlanSectionProps {
  /** 看板时间选择（R1）：month='YYYY-MM'，day='YYYY-MM-DD'（日粒度） */
  selectedPeriod: {
    month: string;
    day: string | null;
    granularity: 'month' | 'day';
  };
  /** 监测看板生产统计（月度实际值与统计卡片同源：AC-4-3 / AC-6-3） */
  stats: {
    lrBagging: number;
    lrScratch: number;
    lrHarvest: number;
  };
  /** 阶段计件快照（本地打包 / ro_cache 快照同形状；推算计划与实际值数据源） */
  snapshot: IStagePieceworkSnapshot;
}

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('zh-CN');
}

function fmtKg(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function PlanSection({ selectedPeriod, stats, snapshot }: PlanSectionProps) {
  const [planTick, setPlanTick] = useState(0);
  // 内联编辑状态（仅装袋保留）：输入草稿
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState('');
  // 2026-11-06 新增：搔菌 / 采收「当月总计划」手动填写（与装袋编辑互斥，单独一套草稿）
  const [editingMonthPlan, setEditingMonthPlan] = useState<MonthPlanKind | null>(null);
  const [monthPlanDraft, setMonthPlanDraft] = useState('');

  const { canEdit } = usePermission();
  // 与生育室管理卡同一编辑权口径：生产监测或阶段计件任一 area 有 edit 即可
  const editable = canEdit('production-monitor') || canEdit('stage-production');

  useEffect(() => {
    const handler = () => setPlanTick((n) => n + 1);
    window.addEventListener('mogu-annual-plan-change', handler);
    return () => window.removeEventListener('mogu-annual-plan-change', handler);
  }, []);

  const [yearStr, monthStr] = selectedPeriod.month.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  const granularity = selectedPeriod.granularity;
  const selectedDayNum = selectedPeriod.day && /^\d{4}-\d{2}-\d{2}$/.test(selectedPeriod.day)
    ? Number(selectedPeriod.day.slice(8, 10))
    : 1;
  const day = granularity === 'day' ? selectedDayNum : 1;

  // 日档参考日期：日粒度 = 所选日；月粒度 = 今天（在所选月内）否则当月 1 日（与周段序号同口径）
  const dayRefDate = useMemo(() => {
    if (granularity === 'day' && selectedPeriod.day) return selectedPeriod.day;
    const now = new Date();
    const inSelectedMonth = now.getFullYear() === year && (now.getMonth() + 1) === month;
    return `${year}-${String(month).padStart(2, '0')}-${String(inSelectedMonth ? now.getDate() : 1).padStart(2, '0')}`;
  }, [granularity, selectedPeriod.day, year, month]);

  // 周段序号：日粒度 = 所选日所在周；月粒度 = 今天（在所选月内）否则当月 1 日所在周
  const weekIndex = useMemo(
    () => resolveActualWeekIndex(year, month, dayRefDate),
    [year, month, dayRefDate],
  );
  // 日档 label：MM/DD（所选日或上述参考日期）
  const dayLabel = `日（${dayRefDate.slice(5, 10).replace('-', '/')}）`;

  const qtyMap = snapshot.defaultQuantities || {};
  // 每日取值函数（快照驱动，本地 / ro_cache 同口径）
  const phase1Daily = useMemo(() => buildStageDailyValue(qtyMap, 'phase1'), [qtyMap]);
  const phase3Daily = useMemo(() => buildStageDailyValue(qtyMap, 'phase3'), [qtyMap]);
  const harvestDaily = useMemo(
    () => buildHarvestDailyValue(snapshot.stagePieceworkRecords || []),
    [snapshot.stagePieceworkRecords],
  );

  // 五粒度实际值（装袋/搔菌：月粒度日档 = 当月日均；采收：月粒度日档 = 今天实时，Q5）
  const baggingActuals = useMemo(
    () => calcPlanActuals({ dailyValue: phase1Daily, year, month, weekIndex, granularity, day, dayMode: 'avg' }),
    [phase1Daily, year, month, weekIndex, granularity, day],
  );
  const sojunActuals = useMemo(
    () => calcPlanActuals({ dailyValue: phase3Daily, year, month, weekIndex, granularity, day, dayMode: 'avg' }),
    [phase3Daily, year, month, weekIndex, granularity, day],
  );

  // —— 采收计划（R6 三指标改版，2026-09-20）——
  // 当日锚点：日粒度 = 所选日；月粒度 = 系统今天实时（与原 harvestActuals dayMode:'today' 同口径）
  const harvestDayAnchor = useMemo(() => {
    if (granularity === 'day' && selectedPeriod.day) return selectedPeriod.day;
    const now = new Date();
    return toDateKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
  }, [granularity, selectedPeriod.day]);
  // 当日实际采收 kg（buildHarvestDailyValue 产物，与监测看板"采收统计卡"同源）
  const harvestDayActual = harvestDaily(harvestDayAnchor);

  void planTick; // 年度计划保存后强制重算

  // —— 装袋计划（R4）：每日装袋量 × 天数反推（baggingDailyPlan 唯一实现点），展示层取整 ——
  // 取数口径：本地 user scope 有该年录入 → 直接采用（保存后立即可见）；
  // 本地无录入但有快照（只读角色 ro_cache 分发）→ 采用快照值；均无 → 0。
  const dailyQty = resolveDailyBaggingQty(year, snapshot);
  const b = calcBaggingPlanByDaily(dailyQty, year, month, weekIndex);
  const baggingCells = [
    { label: `${year} 年度`, plan: b.annual.raw, actual: baggingActuals.annual },
    { label: '季度', plan: b.quarter.raw, actual: baggingActuals.quarter },
    { label: '月度', plan: b.month.raw, actual: baggingActuals.month },
    { label: `周（当月第 ${weekIndex} 周）`, plan: b.week.raw, actual: baggingActuals.week },
    { label: dayLabel, plan: b.day.raw, actual: baggingActuals.day },
  ];

  // —— 搔菌计划（R5）：按装袋 +74 天推算，五档"计划"= 期间内推算量 ——
  const sojunRanges = useMemo(() => (['annual', 'quarter', 'month', 'week', 'day'] as const).map(
    (g) => resolvePeriodRange(g, year, month, weekIndex, selectedPeriod.day),
  ), [year, month, weekIndex, selectedPeriod.day]);
  const sojunPlans = useMemo(() => sojunRanges.map((r) => calcSojunPlanByChain(snapshot, r)), [snapshot, sojunRanges]);

  // —— 2026-11-06 新增：搔菌 / 采收「当月总计划」手动设定 ——
  // 只覆盖**月度档**：年/季/周/日仍按链路自动推算（用户口径），手动值随月份独立保存。
  const monthKey = selectedPeriod.month;
  const manualMonthPlans = useMemo(() => ({
    sojun: resolveMonthPlanManual(monthKey, 'sojun', snapshot),
    harvest: resolveMonthPlanManual(monthKey, 'harvest', snapshot),
  }), [monthKey, snapshot, planTick]);

  const sojunAutoMonthPlan = sojunPlans[2].value;
  const sojunMonthPlan = manualMonthPlans.sojun ?? sojunAutoMonthPlan;
  const sojunCells = [
    { label: `${year} 年度`, plan: sojunPlans[0].value, actual: sojunActuals.annual },
    { label: '季度', plan: sojunPlans[1].value, actual: sojunActuals.quarter },
    {
      label: '月度',
      plan: sojunMonthPlan,
      actual: sojunActuals.month,
      manual: manualMonthPlans.sojun !== null,
      autoPlan: sojunAutoMonthPlan,
    },
    { label: `周（当月第 ${weekIndex} 周）`, plan: sojunPlans[3].value, actual: sojunActuals.week },
    { label: dayLabel, plan: sojunPlans[4].value, actual: sojunActuals.day },
  ];

  // —— 采收计划（R6 三指标改版）：按搔菌入库 +28 天推算；实际 = 实际采收 kg ——
  // 月计划沿用月区间链推算 harvestPlans[2]（sojunRanges 的 month 档）
  const harvestPlans = useMemo(() => sojunRanges.map((r) => calcHarvestPlanByChain(snapshot, r)), [snapshot, sojunRanges]);
  // 当日预计不能直接用 harvestPlans[4]：resolvePeriodRange('day') 在月粒度
  //（selectedPeriod.day 为 null）时会兜底成整月区间，必须单独构造单日区间（anchor → anchor）
  const harvestDayPlan = useMemo(
    () => calcHarvestPlanByChain(snapshot, { start: harvestDayAnchor, end: harvestDayAnchor }),
    [snapshot, harvestDayAnchor],
  );
  // 本月采收鲜菇计划 kg：手动当月总计划优先，否则取链路推算（本月预计采收袋数不受影响，仍为袋口径推算）
  const harvestAutoMonthPlanKg = harvestPlans[2].expectedKg;
  const harvestMonthPlanKg = manualMonthPlans.harvest ?? harvestAutoMonthPlanKg;
  // 当日档 label：月粒度 = 今日实时；日粒度 = 所选日
  const harvestDayLabel = granularity === 'month' ? '当日（今日实时）' : '当日（所选日）';

  if (!Number.isFinite(year) || !Number.isFinite(month)) return null;

  /** 保存每日装袋量（覆盖当年值；录入值四舍五入取整，R4-2）；事件联动全局刷新 */
  const confirmEdit = () => {
    const trimmed = draftValue.trim();
    if (trimmed === '') {
      toast.warning('请输入每日装袋量');
      return;
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 0) {
      toast.warning('每日装袋量须为不小于 0 的数字');
      return;
    }
    const rounded = Math.round(n);
    saveDailyBaggingQty(year, rounded);
    setEditingKey(null);
    setDraftValue('');
    toast.success(`已保存 ${year} 年每日装袋量（${rounded} 袋/日），周/月/季度/年度计划已反推刷新`);
  };

  // ===== 2026-11-06 新增：搔菌 / 采收「当月总计划」手动填写 =====
  /** 开始编辑当月总计划（已有的手动值带入输入框，未设定则为空） */
  const startMonthPlanEdit = (kind: MonthPlanKind) => {
    setEditingKey(null);
    setEditingMonthPlan(kind);
    const cur = kind === 'sojun' ? manualMonthPlans.sojun : manualMonthPlans.harvest;
    setMonthPlanDraft(cur !== null ? String(cur) : '');
  };

  /** 保存当月总计划（仅覆盖月度档，年/季/周/日仍自动推算） */
  const confirmMonthPlanEdit = () => {
    if (!editingMonthPlan) return;
    const kind = editingMonthPlan;
    const trimmed = monthPlanDraft.trim();
    const n = Number(trimmed);
    if (trimmed === '' || !Number.isFinite(n) || n < 0) {
      toast.warning(kind === 'sojun'
        ? '搔菌当月总计划须为不小于 0 的数字（袋）'
        : '采收当月总计划须为不小于 0 的数字（kg）');
      return;
    }
    saveMonthPlanManual(monthKey, kind, n);
    setEditingMonthPlan(null);
    setMonthPlanDraft('');
    toast.success(`${monthKey} ${kind === 'sojun' ? '搔菌' : '采收'}当月总计划已保存（${kind === 'sojun' ? `${Math.round(n)} 袋` : `${fmtKg(n)} kg`}），月度档完成率已按手动计划重算`);
  };

  /** 清除该月手动设定 → 恢复链路自动推算 */
  const handleClearMonthPlan = (kind: MonthPlanKind) => {
    clearMonthPlanManual(monthKey, kind);
    if (editingMonthPlan === kind) {
      setEditingMonthPlan(null);
      setMonthPlanDraft('');
    }
    toast.success(`${monthKey} ${kind === 'sojun' ? '搔菌' : '采收'}当月总计划已恢复自动推算`);
  };

  /** 当月总计划内联编辑行（搔菌 / 采收共用；Enter 保存 / Esc 取消） */
  const renderMonthPlanEditor = (kind: MonthPlanKind, unit: string, step: number, placeholder: string) => (
    <div className="flex items-center gap-1 mb-2 flex-wrap">
      <span className="text-2xs text-muted-foreground shrink-0">{monthKey} 当月总计划</span>
      <input
        type="number"
        min={0}
        step={step}
        value={monthPlanDraft}
        autoFocus
        onChange={(e) => setMonthPlanDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') confirmMonthPlanEdit();
          if (e.key === 'Escape') { setEditingMonthPlan(null); setMonthPlanDraft(''); }
        }}
        placeholder={placeholder}
        className="w-24 h-6 px-1.5 text-2xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
      />
      <span className="text-2xs text-muted-foreground">{unit}</span>
      <button
        onClick={confirmMonthPlanEdit}
        className="inline-flex items-center px-1.5 py-1 text-2xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90"
        title="保存当月总计划"
      >
        <Check className="size-3" />
      </button>
      <button
        onClick={() => { setEditingMonthPlan(null); setMonthPlanDraft(''); }}
        className="inline-flex items-center px-1.5 py-1 text-2xs rounded-md border border-border text-muted-foreground hover:bg-muted"
        title="取消"
      >
        <X className="size-3" />
      </button>
    </div>
  );

  /**
   * 单格完成率展示（月完成率徽章已移除，五档每格独立计算，避免重复）：
   *   plan > 0                → 完成率 {Math.round(actual/plan*100)}%（统一橙黄色 text-warning，不再按达标分色）；
   *   plan === 0 && actual > 0 → 「完成率 —」（无计划基线，无法计算）；
   *   两者均为 0              → 不显示。
   */
  const renderCompletionRate = (plan: number, actual: number): ReactNode => {
    if (plan > 0) {
      const rate = Math.round((actual / plan) * 100);
      return (
        <span className="text-2xs font-medium text-warning">
          完成率 {rate}%
        </span>
      );
    }
    if (actual > 0) {
      return <span className="text-2xs text-muted-foreground">完成率 —</span>;
    }
    return null;
  };

  /** 五档双值通用网格（袋）；manual = 该档计划为手动设定（显示「手动」标记 + 自动推算值提示） */
  const renderFiveGrid = (
    cells: { label: string; plan: number; actual: number; manual?: boolean; autoPlan?: number }[],
    highlightIndex = 2,
  ) => (
    <div className="grid grid-cols-2 gap-2 text-xs">
      {cells.map((c, i) => {
        const rate = renderCompletionRate(c.plan, c.actual);
        return (
          <div
            key={c.label}
            className={`rounded-md border p-2 ${i === highlightIndex ? 'bg-primary/5 border-primary/30' : 'bg-background border-border'} ${i === 4 ? 'col-span-2' : ''}`}
            title={c.manual ? `本月计划为手动设定；自动推算值 ${fmtInt(c.autoPlan ?? 0)} 袋` : undefined}
          >
            <div className="text-muted-foreground flex items-center gap-1">
              {c.label}
              {c.manual && (
                <span className="text-2xs px-1 py-px rounded bg-warning/15 text-warning border border-warning/25">
                  手动
                </span>
              )}
            </div>
            <div className="font-bold text-primary mt-0.5">
              {fmtInt(c.plan)}
              <span className="text-muted-foreground font-normal"> / 实际 </span>
              <span className="text-success">{fmtInt(c.actual)}</span>
            </div>
            {rate !== null && <div className="mt-0.5">{rate}</div>}
          </div>
        );
      })}
    </div>
  );

  return (
    <section>
      <h4 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
        <ClipboardList className="size-4 text-primary" />
        生产计划（计划 vs 实际，年/季/月/周/日五档）
      </h4>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* 装袋计划（R4：唯一保留编辑入口的计划） */}
        <div className="bg-card border border-border rounded-lg p-3">
          <div className="flex items-center justify-between mb-2 gap-1">
            <span className="text-sm font-medium text-foreground truncate">装袋计划（袋）</span>
            {editingKey === PLAN_KEYS.lrBagging ? (
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={0}
                  value={draftValue}
                  autoFocus
                  onChange={(e) => setDraftValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') confirmEdit();
                    if (e.key === 'Escape') { setEditingKey(null); setDraftValue(''); }
                  }}
                  placeholder={`${year} 年每日装袋量`}
                  className="w-24 h-6 px-1.5 text-2xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  title={`${year} 年每日装袋量（袋/日，整数 ≥0）`}
                />
                <button
                  onClick={confirmEdit}
                  className="inline-flex items-center px-1.5 py-1 text-2xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90"
                  title="保存每日装袋量"
                >
                  <Check className="size-3" />
                </button>
                <button
                  onClick={() => { setEditingKey(null); setDraftValue(''); }}
                  className="inline-flex items-center px-1.5 py-1 text-2xs rounded-md border border-border text-muted-foreground hover:bg-muted"
                  title="取消"
                >
                  <X className="size-3" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1 shrink-0">
                {editable && (
                  <button
                    onClick={() => { setEditingKey(PLAN_KEYS.lrBagging); setDraftValue(dailyQty > 0 ? String(dailyQty) : ''); }}
                    className="inline-flex items-center px-1.5 py-1 text-2xs rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    title={`编辑 ${year} 年每日装袋量（袋/日，整数）`}
                  >
                    <Pencil className="size-3" />
                  </button>
                )}
              </div>
            )}
          </div>
          {renderFiveGrid(baggingCells)}
        </div>

        {/* 搔菌计划（R5：月度档可手动填写当月总计划，其余档按装袋 +74 天自动推算） */}
        <div className="bg-card border border-border rounded-lg p-3">
          <div className="flex items-center justify-between mb-2 gap-1">
            <span className="text-sm font-medium text-foreground truncate">搔菌计划（袋）</span>
            <div className="flex items-center gap-1 shrink-0">
              {manualMonthPlans.sojun !== null && (
                <span
                  className="text-2xs px-1.5 py-0.5 rounded bg-warning/15 text-warning border border-warning/25"
                  title={`本月月度计划为手动设定（链路自动推算值 ${fmtInt(sojunAutoMonthPlan)} 袋）`}
                >
                  手动月度
                </span>
              )}
              {editable && editingMonthPlan !== 'sojun' && (
                <button
                  onClick={() => startMonthPlanEdit('sojun')}
                  className="inline-flex items-center px-1.5 py-1 text-2xs rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  title="手动填写当月搔菌总计划（袋）；仅覆盖月度档，年/季/周/日仍自动推算"
                >
                  <Pencil className="size-3" />
                </button>
              )}
              {editable && manualMonthPlans.sojun !== null && (
                <button
                  onClick={() => handleClearMonthPlan('sojun')}
                  className="inline-flex items-center px-1.5 py-1 text-2xs rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  title="清除本月手动计划，恢复按装袋 +74 天自动推算"
                >
                  <RotateCcw className="size-3" />
                </button>
              )}
              <span
                className="text-2xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
                title="搔菌日 = 装袋日 + 1(接种) + 23(前培) + 50(后培入库) = 74 天"
              >
                +{SOJUN_OFFSET_DAYS} 天推算
              </span>
            </div>
          </div>
          {editingMonthPlan === 'sojun' && renderMonthPlanEditor('sojun', '袋', 1, '当月总计划')}
          {renderFiveGrid(sojunCells)}
        </div>

        {/* 采收计划（R6 三指标改版：本月袋数 / 本月鲜菇 kg / 当日鲜菇 kg；月度 kg 可手动填写） */}
        <div className="bg-card border border-border rounded-lg p-3">
          <div className="flex items-center justify-between mb-2 gap-1">
            <span className="text-sm font-medium text-foreground truncate">采收计划</span>
            <div className="flex items-center gap-1 shrink-0">
              {manualMonthPlans.harvest !== null && (
                <span
                  className="text-2xs px-1.5 py-0.5 rounded bg-warning/15 text-warning border border-warning/25"
                  title={`本月采收鲜菇计划为手动设定（链路自动推算值 ${fmtKg(harvestAutoMonthPlanKg)} kg）`}
                >
                  手动月度
                </span>
              )}
              {editable && editingMonthPlan !== 'harvest' && (
                <button
                  onClick={() => startMonthPlanEdit('harvest')}
                  className="inline-flex items-center px-1.5 py-1 text-2xs rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  title="手动填写当月采收总计划（鲜菇 kg）；仅覆盖月度档，当日预计仍自动推算"
                >
                  <Pencil className="size-3" />
                </button>
              )}
              {editable && manualMonthPlans.harvest !== null && (
                <button
                  onClick={() => handleClearMonthPlan('harvest')}
                  className="inline-flex items-center px-1.5 py-1 text-2xs rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  title="清除本月手动计划，恢复按搔菌入库 +28 天自动推算"
                >
                  <RotateCcw className="size-3" />
                </button>
              )}
              <span
                className="text-2xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0"
                title="采收日 = 搔菌入库日 + 28 天（生育养护，与生育室管理卡同口径）"
              >
                +{HARVEST_AFTER_SOJUN_DAYS} 天推算
              </span>
            </div>
          </div>
          {editingMonthPlan === 'harvest' && renderMonthPlanEditor('harvest', 'kg', 0.01, '当月总计划 kg')}
          <div className="grid grid-cols-1 gap-2 text-xs">
            {/* ① 本月预计采收袋数（实际袋数无数据来源，明确不显示） */}
            <div className="rounded-md border p-2 bg-primary/5 border-primary/30">
              <div className="text-muted-foreground">本月预计采收袋数</div>
              <div className="font-bold mt-0.5">
                <span className="text-primary">{fmtInt(harvestPlans[2].expectedBags)}</span>
                <span className="text-muted-foreground font-normal"> 袋</span>
              </div>
              <div className="text-2xs text-muted-foreground mt-0.5">实际袋数无数据来源，仅按鲜菇 kg 统计</div>
            </div>
            {/* ② 本月预计采收鲜菇 / 实际采收（kg）；计划 = 手动当月总计划优先，否则链路推算；
                完成率 = 实际 ÷ 预计 kg；实际与"采收统计卡"同源 */}
            <div
              className="rounded-md border p-2 bg-background border-border"
              title={manualMonthPlans.harvest !== null ? `本月计划为手动设定；链路自动推算值 ${fmtKg(harvestAutoMonthPlanKg)} kg` : undefined}
            >
              <div className="text-muted-foreground flex items-center gap-1">
                本月采收鲜菇（kg）：预计 / 实际
                {manualMonthPlans.harvest !== null && (
                  <span className="text-2xs px-1 py-px rounded bg-warning/15 text-warning border border-warning/25">
                    手动
                  </span>
                )}
              </div>
              <div className="font-bold mt-0.5">
                <span className="text-primary">{fmtKg(harvestMonthPlanKg)}</span>
                <span className="text-muted-foreground font-normal"> / 实际 </span>
                <span className="text-success">{fmtKg(stats.lrHarvest)}</span>
                <span className="text-muted-foreground font-normal"> kg</span>
              </div>
              <div className="mt-0.5">{renderCompletionRate(harvestMonthPlanKg, stats.lrHarvest)}</div>
            </div>
            {/* ③ 当日预计采收鲜菇 / 实际采收（kg）：月粒度 = 今天实时，日粒度 = 所选日 */}
            <div className="rounded-md border p-2 bg-background border-border">
              <div className="text-muted-foreground">{harvestDayLabel}采收鲜菇（kg）：预计 / 实际</div>
              <div className="font-bold mt-0.5">
                <span className="text-primary">{fmtKg(harvestDayPlan.expectedKg)}</span>
                <span className="text-muted-foreground font-normal"> / 实际 </span>
                <span className="text-success">{fmtKg(harvestDayActual)}</span>
                <span className="text-muted-foreground font-normal"> kg</span>
              </div>
              <div className="mt-0.5">{renderCompletionRate(harvestDayPlan.expectedKg, harvestDayActual)}</div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
