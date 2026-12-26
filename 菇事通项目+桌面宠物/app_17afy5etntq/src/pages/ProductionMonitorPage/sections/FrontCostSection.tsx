/**
 * 「人工成本计算」区块（原「前段成本」，2026-11-11 需求改版）
 *
 * 结构（左：人工成本 / 右：装袋采收成本）：
 *   左卡「人工成本」四阶段（一/二/三/四阶段）：
 *     ① 自动（默认）= 总工资核算中「鹿茸菇生产部：X 阶段」所有人员总工资之和
 *        （含已离职但当月有工资的人员）→ pages/TotalWagePage/stageLaborCost.ts
 *     ② 人工成本录入 = 本卡直接录入的四阶段金额（写入数字化管理-人工成本同源存储）
 *   右卡「装袋/采收成本」= 各阶段人工成本 ÷ 该阶段当月总产量：
 *     第一阶段 ÷ 鹿茸菇装袋产量；第二阶段 ÷ 鹿茸菇接种产量；
 *     第三阶段 ÷ 生育室管理当月库房入库总计；第四阶段 ÷ 本月已出库。
 *     切换「人工成本录入」后，分母（当月总产量）不变，仅替换分子重新计算。
 *
 * 数据源：snapshot（本地打包 / ro_cache 快照同形状，双数据源同口径）。
 */

import { useEffect, useMemo, useState } from 'react';
import { Coins, Scale } from 'lucide-react';
import {
  LABOR_STAGE_KEYS,
  LABOR_STAGE_COST_KEY,
  LABOR_STAGE_DEPT_NAMES,
  LABOR_STAGE_LABELS,
  calcLaborQtySources,
  calcLaborUnitCosts,
  type LaborStageKey,
} from '@/services/frontCost';
import { calcStageLaborCostByDept } from '@/pages/TotalWagePage/stageLaborCost';
import {
  LABOR_COST_CHANGE_EVENT,
  getLaborCostDeptEntry,
  loadLaborCostMonthly,
  saveLaborCostMonthly,
  type LaborCostMonthlyMap,
} from '@/services/laborCost';
import { shouldUseBridgeData } from '@/services/readonlyDataBridge';
import type { IStagePieceworkSnapshot } from '@/services/monitorStats';
import type { IAttendanceRecord, IEmployee } from '@/data/personnel';

interface FrontCostSectionProps {
  /** 看板时间选择（R1）：month='YYYY-MM'，day='YYYY-MM-DD'（日粒度） */
  period: {
    month: string;
    day: string | null;
    granularity: 'month' | 'day';
  };
  /** 阶段计件快照（本地打包 / ro_cache 快照同形状） */
  snapshot: IStagePieceworkSnapshot;
  /** 人员档案（人工成本默认值 = 总工资核算按阶段汇总所需） */
  employees: IEmployee[];
  /** 智能考勤（同上） */
  attendanceRecords: IAttendanceRecord[];
}

/** 人工成本口径：自动（总工资核算）/ 人工成本录入 */
type CostSource = 'auto' | 'manual';

function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function FrontCostSection({
  period,
  snapshot,
  employees,
  attendanceRecords,
}: FrontCostSectionProps) {
  const { year, month } = useMemo(() => {
    const [y, m] = period.month.split('-');
    return { year: Number(y), month: Number(m) };
  }, [period.month]);

  // ===== 口径 A（默认）：总工资核算按部门阶段汇总的人工成本 =====
  // 依赖：员工档案 / 考勤 / 当月计件记录；仅随月份与数据变化重算
  const autoLabor = useMemo(() => {
    try {
      return calcStageLaborCostByDept({
        year,
        month,
        employees: employees || [],
        attendanceRecords: attendanceRecords || [],
        stageRecords: snapshot.stagePieceworkRecords || [],
      });
    } catch (err) {
      // 兜底：任何异常都不允许打断看板渲染（退化为 0，UI 有「未取到人员行」提示）
      console.error('[FrontCostSection] 人工成本自动汇总失败', err);
      return {
        items: LABOR_STAGE_KEYS.map((key) => ({ stage: LABOR_STAGE_DEPT_NAMES[key], amount: 0, personCount: 0 })),
        total: 0,
        personCount: 0,
      };
    }
  }, [year, month, employees, attendanceRecords, snapshot.stagePieceworkRecords]);

  // ===== 口径 B：人工成本录入（与数字化管理-人工成本同源） =====
  const useSnapshotLabor = shouldUseBridgeData('stage_piecework');
  const [laborEntries, setLaborEntries] = useState<LaborCostMonthlyMap>(() =>
    useSnapshotLabor ? (snapshot.laborCostMonthly ?? {}) : loadLaborCostMonthly(),
  );
  const [laborTick, setLaborTick] = useState(0);
  useEffect(() => {
    if (useSnapshotLabor) {
      setLaborEntries(snapshot.laborCostMonthly ?? {});
      return;
    }
    setLaborEntries(loadLaborCostMonthly());
    const handler = () => setLaborTick((n) => n + 1);
    window.addEventListener(LABOR_COST_CHANGE_EVENT, handler);
    window.addEventListener('mogu-local-data-restored', handler);
    return () => {
      window.removeEventListener(LABOR_COST_CHANGE_EVENT, handler);
      window.removeEventListener('mogu-local-data-restored', handler);
    };
  }, [useSnapshotLabor, snapshot.laborCostMonthly, laborTick]);

  /** 人工录入金额（未录入 = null） */
  const manualAmounts = useMemo(() => {
    const out = {} as Record<LaborStageKey, number | null>;
    for (const key of LABOR_STAGE_KEYS) {
      const entry = getLaborCostDeptEntry(laborEntries, period.month, LABOR_STAGE_COST_KEY[key]);
      out[key] = entry ? entry.amount : null;
    }
    return out;
  }, [laborEntries, period.month]);

  const [source, setSource] = useState<CostSource>('auto');
  /** 录入草稿（key → 输入中的文本）：避免逐字符写库导致「12.」被格式化 */
  const [draft, setDraft] = useState<Partial<Record<LaborStageKey, string>>>({});
  useEffect(() => {
    // 切换月份：丢弃未提交的草稿（避免把上月输入带到下月）
    setDraft({});
  }, [period.month]);

  /** 最终分子（元）：自动汇总 or 人工录入（未录入按 0 计，并在 UI 标注） */
  const wages = useMemo(() => {
    const out = {} as Record<LaborStageKey, number>;
    for (const key of LABOR_STAGE_KEYS) {
      out[key] = source === 'auto'
        ? (autoLabor.items.find((it) => it.stage === LABOR_STAGE_DEPT_NAMES[key])?.amount ?? 0)
        : (manualAmounts[key] ?? 0);
    }
    return out;
  }, [source, autoLabor, manualAmounts]);

  /** 各阶段当月总产量（分母）——恒按「月」取数，与人工成本口径一致 */
  const qtys = useMemo(
    () => calcLaborQtySources(snapshot, year, month),
    [snapshot, year, month],
  );

  const unitCost = useMemo(() => calcLaborUnitCosts(wages, qtys), [wages, qtys]);

  const wageTotal = useMemo(
    () => Number(LABOR_STAGE_KEYS.reduce((s, k) => s + wages[k], 0).toFixed(2)),
    [wages],
  );

  // 2026-12-12：卡片下方的「口径 / 公式」文字说明按用户要求移除（每行仍直接显示「金额 ÷ 数量 = 元/袋」）

  /** 录入金额（人工成本录入模式可直接改；只读角色禁止写入） */
  const editable = !useSnapshotLabor;
  const setManualAmount = (key: LaborStageKey, value: number) => {
    if (!editable) return;
    const map = loadLaborCostMonthly();
    const monthEntry = map[period.month] || { amount: 0, note: '', updatedAt: '' };
    const departments = { ...(monthEntry.departments || {}) };
    const storeKey = LABOR_STAGE_COST_KEY[key];
    const prev = departments[storeKey];
    departments[storeKey] = {
      amount: Number.isFinite(value) && value >= 0 ? Number(value.toFixed(2)) : 0,
      note: prev?.note ?? '',
      updatedAt: new Date().toISOString(),
    };
    map[period.month] = { ...monthEntry, departments };
    saveLaborCostMonthly(map);
  };

  /** 失焦提交草稿（Enter 亦触发） */
  const commitDraft = (key: LaborStageKey) => {
    const raw = draft[key];
    if (raw === undefined) return;
    const num = Number(raw);
    setManualAmount(key, Number.isFinite(num) && num >= 0 ? num : 0);
    setDraft((d) => {
      const next = { ...d };
      delete next[key];
      return next;
    });
  };

  const stagePersonCount = (key: LaborStageKey) =>
    autoLabor.items.find((it) => it.stage === LABOR_STAGE_DEPT_NAMES[key])?.personCount ?? 0;

  return (
    <section>
      <h4 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
        <Coins className="size-4 text-primary" />
        人工成本计算（按 {period.month} 月取数）
      </h4>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* 人工成本（按部门阶段） */}
        <div className="bg-card border border-border rounded-lg p-4">
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span className="text-xs text-muted-foreground">人工成本（按部门阶段）</span>
            <div className="flex items-center rounded-md border border-border overflow-hidden">
              <button
                onClick={() => setSource('auto')}
                className={`h-6 px-2 text-2xs transition-colors ${source === 'auto' ? 'bg-primary text-primary-foreground font-semibold' : 'bg-background text-muted-foreground hover:bg-muted'}`}
                title="取「总工资核算」中部门为「鹿茸菇生产部：X 阶段」的所有人员总工资之和（含已离职但当月有工资的人员）"
              >
                总工资核算
              </button>
              <button
                onClick={() => setSource('manual')}
                className={`h-6 px-2 text-2xs transition-colors border-l border-border ${source === 'manual' ? 'bg-primary text-primary-foreground font-semibold' : 'bg-background text-muted-foreground hover:bg-muted'}`}
                title="手工录入四阶段人工成本；切换后「装袋/采收成本」用录入金额 ÷ 当月总产量重新计算"
              >
                人工成本录入
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border">
                  <th className="px-2 py-1.5 text-left font-medium text-muted-foreground">阶段</th>
                  <th className="px-2 py-1.5 text-right font-medium text-muted-foreground">人数</th>
                  <th className="px-2 py-1.5 text-right font-medium text-muted-foreground">人工成本（元）</th>
                </tr>
              </thead>
              <tbody>
                {LABOR_STAGE_KEYS.map((key, i) => {
                  const manualValue = manualAmounts[key];
                  return (
                    <tr key={key} className={`border-b border-border/40 last:border-0 ${i % 2 === 1 ? 'bg-muted/20' : ''}`}>
                      <td className="px-2 py-1.5 text-foreground">{LABOR_STAGE_LABELS[key]}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                        {source === 'auto' ? stagePersonCount(key) : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {source === 'auto' ? (
                          <span className="text-foreground">{fmtMoney(wages[key])}</span>
                        ) : (
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={draft[key] ?? (manualValue === null ? '' : String(manualValue))}
                            disabled={!editable}
                            placeholder="未录入"
                            onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
                            onBlur={() => commitDraft(key)}
                            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                            className="h-7 w-32 rounded-md border border-border bg-background px-2 text-right text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
                <tr className="border-t-2 border-border bg-muted/40 font-semibold">
                  <td className="px-2 py-1.5 text-foreground">合计</td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                    {source === 'auto' ? autoLabor.personCount : '—'}
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums text-foreground">{fmtMoney(wageTotal)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {source === 'auto' && autoLabor.personCount === 0 && (
            <p className="mt-1 text-2xs text-warning">
              ⚠ 未取到「总工资核算」人员行（可能本月无考勤/计件数据，或当前角色未同步人员档案）；
              如需手工口径请切换到「人工成本录入」。
            </p>
          )}
        </div>

        {/* 装袋/采收成本 */}
        <div className="bg-card border border-border rounded-lg p-4">
          <div className="flex items-center gap-2 mb-2">
            <Scale className="size-3.5 text-primary" />
            <span className="text-xs text-muted-foreground">装袋/采收成本</span>
            <span className="text-2xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              {source === 'auto' ? '分子=总工资核算' : '分子=人工成本录入'}；分母=当月总产量
            </span>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-2xl font-bold text-foreground">{fmtMoney(unitCost.total)}</span>
            <span className="text-xs text-muted-foreground">元/袋（四阶段合计）</span>
          </div>
          <div className="mt-2 space-y-1">
            {unitCost.items.map((it) => (
              <div key={it.key} className="flex items-start justify-between text-2xs gap-2">
                <span className="text-muted-foreground shrink-0">
                  {it.label}
                  <span className="text-muted-foreground/80">（{it.qtySource}）</span>：
                </span>
                <span className="text-foreground text-right">
                  {it.missing ? (
                    <span className="text-warning" title="当月无对应产量数据，该项按 0 计">⚠ 当月无产量数据</span>
                  ) : (
                    <>
                      {fmtMoney(it.wage)} 元 ÷ {it.qty.toLocaleString('zh-CN')} 袋 ={' '}
                      <span className="font-semibold">{fmtMoney(it.value)}</span> 元/袋
                    </>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
