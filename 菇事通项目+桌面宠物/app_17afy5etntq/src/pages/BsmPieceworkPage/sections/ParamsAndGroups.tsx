/**
 * 页签⑥ 参数
 *
 * 对应 Excel「参数」表：计件单价 9 项、补贴标准、全勤奖两档、月度阶梯系数 6 档、
 * 当月总产量口径（方案 Q1：默认入库合计）。
 * 2026-12-27 反馈：移除「班组组别人员名单设置」——组别自动识别自「人员信息 › 子部门」（部门冒号后的部分）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { confirmAction } from '@/components/ConfirmDialog';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';
import { Input } from '@/components/ui/input';
import {
  DEFAULT_BSM_PIECEWORK_PARAMS,
  type BsmTotalTonsSource,
  type IBsmPieceworkParams,
} from '@/data/bsmPiecework';
import {
  resolveMonthlyFactor,
  resolveTotalTons,
  sumHarvestByRate,
  sumWarehouseKg,
} from '@/services/bsmPieceworkCalc';
import type { IBsmPieceworkDataApi } from '../useBsmPieceworkData';

interface Props {
  data: IBsmPieceworkDataApi;
}

const SOURCE_LABELS: Record<BsmTotalTonsSource, string> = {
  warehouse: '入库合计（默认，与 11 月表一致）',
  harvest: '采收合计',
  manual: '手工填数',
};

function Card({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-card shadow-sm">
      <div className="px-4 py-3 border-b border-border">
        <h3 className="text-base font-medium text-foreground">{title}</h3>
        {desc ? <p className="text-2xs text-muted-foreground mt-0.5">{desc}</p> : null}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

/**
 * 数值输入：本地保留文本、**失焦 / 回车才提交**。
 * 原因：受控数字框在输入「0.」时 Number('0.')=0 会把小数点吞掉，无法输入小数单价。
 */
function NumInput({
  value,
  onChange,
  disabled,
  className,
}: {
  value: number;
  onChange: (n: number) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [text, setText] = useState(() => (Number.isFinite(value) ? String(value) : ''));
  const textRef = useRef(text);
  textRef.current = text;

  // 外部值变化（恢复默认 / 切换月份）时同步文本；自身提交不回写，避免打断输入
  useEffect(() => {
    if (Number(textRef.current) !== value) {
      setText(Number.isFinite(value) ? String(value) : '');
    }
  }, [value]);

  const commit = () => {
    const n = Number(text);
    const safe = Number.isFinite(n) ? n : 0;
    setText(text.trim() === '' ? '' : String(safe));
    onChange(safe);
  };

  return (
    <Input
      type="number"
      inputMode="decimal"
      disabled={disabled}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
      }}
      className={`h-8 text-xs tabular-nums ${className || ''}`}
    />
  );
}

export default function ParamsAndGroups({ data }: Props) {
  const { params, updateParams, month, records, warehouseMonths } = data;

  const patch = (p: Partial<IBsmPieceworkParams>) => updateParams({ ...params, ...p });

  /** 当月总产量口径与系数（与工资页同源，便于参数页即时看到影响） */
  const monthSummary = useMemo(() => {
    const rates = params.rates;
    const harvestByRate = sumHarvestByRate(records, month, rates);
    const harvestKg = Object.values(harvestByRate).reduce((s, v) => s + v, 0);
    const warehouseKg = sumWarehouseKg(warehouseMonths[month] || null);
    const tons = resolveTotalTons({
      source: params.totalTonsSource,
      warehouseKg,
      harvestKg,
      manualTons: params.manualTotalTons,
    });
    const factor = resolveMonthlyFactor(tons, params.monthlyTiers);
    return { harvestKg, warehouseKg, tons, factor };
  }, [params, records, month, warehouseMonths]);

  const handleReset = async () => {
    const ok = await confirmAction({
      title: '恢复默认参数？',
      description: '计件单价、补贴标准、全勤奖与阶梯系数将恢复为 Excel 11 月表当前值；已录入的每日采收与工资手工列不受影响。',
      confirmText: '恢复默认',
      danger: true,
    });
    if (!ok) return;
    updateParams({ ...DEFAULT_BSM_PIECEWORK_PARAMS });
    toast.success('参数已恢复为默认值');
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-3">
      <div className="max-w-4xl space-y-4">
        {/* 当月总产量口径 */}
        <Card
          title="当月总产量口径（阶梯系数取数）"
          desc="Excel 参数表 B28/B30：当月总产量决定二期产量补贴系数。11 月表实际取入库合计 425.19 吨 → 0.4"
        >
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">采收合计</span>
                <span className="tabular-nums text-foreground">{monthSummary.harvestKg.toFixed(2)} kg</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">入库合计</span>
                <span className="tabular-nums text-foreground">{monthSummary.warehouseKg.toFixed(2)} kg</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">采用总产量</span>
                <span className="tabular-nums font-medium text-foreground">{monthSummary.tons.toFixed(2)} 吨</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">产量补贴系数</span>
                <span className="tabular-nums font-medium text-foreground">{monthSummary.factor}</span>
              </div>
            </div>
            <div className="space-y-2">
              <label className="block text-muted-foreground">取数口径</label>
              <ReadOnlyGate areaKey="piecework" fallback="disabled">
                <select
                  className="w-full h-8 rounded-md border border-border bg-background px-2 text-xs"
                  value={params.totalTonsSource}
                  onChange={(e) => patch({ totalTonsSource: e.target.value as BsmTotalTonsSource })}
                >
                  {(Object.keys(SOURCE_LABELS) as BsmTotalTonsSource[]).map((k) => (
                    <option key={k} value={k}>{SOURCE_LABELS[k]}</option>
                  ))}
                </select>
              </ReadOnlyGate>
              {params.totalTonsSource === 'manual' ? (
                <>
                  <label className="block text-muted-foreground">手工吨数</label>
                  <ReadOnlyGate areaKey="piecework" fallback="disabled">
                    <NumInput
                      value={params.manualTotalTons ?? 0}
                      onChange={(n) => patch({ manualTotalTons: n })}
                    />
                  </ReadOnlyGate>
                </>
              ) : null}
            </div>
          </div>
        </Card>

        {/* 计件单价 */}
        <Card title="一、计件单价（元/kg）" desc="停用的品种在「每日采收」不显示该列，历史数据保留">
          <div className="space-y-1.5">
            {params.rates.map((rate, idx) => (
              <div key={rate.id} className="grid grid-cols-[1fr_120px_80px_36px] gap-2 items-center">
                <ReadOnlyGate areaKey="piecework" fallback={<span className="text-xs">{rate.name}</span>}>
                  <Input
                    value={rate.name}
                    onChange={(e) => {
                      const rates = params.rates.slice();
                      rates[idx] = { ...rate, name: e.target.value };
                      patch({ rates });
                    }}
                    className="h-8 text-xs"
                  />
                </ReadOnlyGate>
                <ReadOnlyGate areaKey="piecework" fallback={<span className="text-xs tabular-nums">{rate.price}</span>}>
                  <NumInput
                    value={rate.price}
                    onChange={(n) => {
                      const rates = params.rates.slice();
                      rates[idx] = { ...rate, price: n };
                      patch({ rates });
                    }}
                  />
                </ReadOnlyGate>
                <ReadOnlyGate
                  areaKey="piecework"
                  fallback={<span className="text-2xs text-muted-foreground">{rate.enabled ? '启用' : '停用'}</span>}
                >
                  <label className="flex items-center gap-1.5 text-2xs text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rate.enabled}
                      onChange={(e) => {
                        const rates = params.rates.slice();
                        rates[idx] = { ...rate, enabled: e.target.checked };
                        patch({ rates });
                      }}
                    />
                    启用
                  </label>
                </ReadOnlyGate>
                <ReadOnlyGate areaKey="piecework" fallback={null}>
                  <button
                    type="button"
                    title="删除该品种（历史记录按 id 保留，不再显示）"
                    onClick={async () => {
                      const ok = await confirmAction({
                        title: `删除品种「${rate.name}」？`,
                        description: '删除后该品种不再出现在录入页与工资计算里；历史记录按 id 保留。',
                        confirmText: '删除',
                        danger: true,
                      });
                      if (!ok) return;
                      patch({ rates: params.rates.filter((r) => r.id !== rate.id) });
                    }}
                    className="size-8 flex items-center justify-center rounded-md border border-border text-muted-foreground hover:text-destructive hover:border-destructive/40"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </ReadOnlyGate>
              </div>
            ))}
            <ReadOnlyGate areaKey="piecework" fallback={null}>
              <button
                type="button"
                onClick={() => {
                  const id = `rate_${Date.now().toString(36)}`;
                  patch({ rates: [...params.rates, { id, name: '新品类', price: 0, enabled: true }] });
                }}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs rounded-md border border-border bg-background hover:bg-accent"
              >
                <Plus className="size-3.5" /> 新增品种
              </button>
            </ReadOnlyGate>
          </div>
        </Card>

        {/* 补贴标准 */}
        <Card title="二、补贴标准" desc="一期 = 入职当天起前 30 天；二期 = 入职第 31 天起">
          <div className="grid grid-cols-3 gap-3 text-xs">
            <div className="space-y-1">
              <label className="block text-muted-foreground">一期出勤补贴（元/天）</label>
              <ReadOnlyGate areaKey="piecework" fallback="disabled">
                <NumInput value={params.phase1AttendAllowance} onChange={(n) => patch({ phase1AttendAllowance: n })} />
              </ReadOnlyGate>
            </div>
            <div className="space-y-1">
              <label className="block text-muted-foreground">二期出勤补贴（元/天）</label>
              <ReadOnlyGate areaKey="piecework" fallback="disabled">
                <NumInput value={params.phase2AttendAllowance} onChange={(n) => patch({ phase2AttendAllowance: n })} />
              </ReadOnlyGate>
            </div>
            <div className="space-y-1">
              <label className="block text-muted-foreground">一期产量补贴比例</label>
              <ReadOnlyGate areaKey="piecework" fallback="disabled">
                <NumInput value={params.phase1YieldRatio} onChange={(n) => patch({ phase1YieldRatio: n })} />
              </ReadOnlyGate>
            </div>
          </div>
          <div className="mt-4">
            <div className="text-xs text-muted-foreground mb-1.5">全勤奖档位（只看二期出勤天数）</div>
            <div className="space-y-1.5">
              {params.fullAttendTiers.map((tier, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1fr_36px] gap-2 items-center">
                  <ReadOnlyGate areaKey="piecework" fallback={<span className="text-xs">≥ {tier.minPhase2Days} 天</span>}>
                    <NumInput
                      value={tier.minPhase2Days}
                      onChange={(n) => {
                        const fullAttendTiers = params.fullAttendTiers.slice();
                        fullAttendTiers[idx] = { ...tier, minPhase2Days: n };
                        patch({ fullAttendTiers });
                      }}
                    />
                  </ReadOnlyGate>
                  <ReadOnlyGate areaKey="piecework" fallback={<span className="text-xs tabular-nums">{tier.bonus} 元</span>}>
                    <NumInput
                      value={tier.bonus}
                      onChange={(n) => {
                        const fullAttendTiers = params.fullAttendTiers.slice();
                        fullAttendTiers[idx] = { ...tier, bonus: n };
                        patch({ fullAttendTiers });
                      }}
                    />
                  </ReadOnlyGate>
                  <ReadOnlyGate areaKey="piecework" fallback={null}>
                    <button
                      type="button"
                      onClick={() => patch({ fullAttendTiers: params.fullAttendTiers.filter((_, i) => i !== idx) })}
                      className="size-8 flex items-center justify-center rounded-md border border-border text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </ReadOnlyGate>
                </div>
              ))}
              <ReadOnlyGate areaKey="piecework" fallback={null}>
                <button
                  type="button"
                  onClick={() => patch({ fullAttendTiers: [...params.fullAttendTiers, { minPhase2Days: 30, bonus: 0 }] })}
                  className="inline-flex items-center gap-1 h-8 px-2.5 text-xs rounded-md border border-border bg-background hover:bg-accent"
                >
                  <Plus className="size-3.5" /> 新增档位
                </button>
              </ReadOnlyGate>
            </div>
          </div>
        </Card>

        {/* 月度阶梯系数 */}
        <Card title="三、月度总产量阶梯系数" desc="按上限吨数升序；最后一档（兜底）不可删除，用于「>600 吨无产量补贴」">
          <div className="space-y-1.5">
            {params.monthlyTiers.map((tier, idx) => {
              const isLast = idx === params.monthlyTiers.length - 1;
              return (
                <div key={idx} className="grid grid-cols-[1fr_1fr_36px] gap-2 items-center text-xs">
                  <ReadOnlyGate areaKey="piecework" fallback={<span>≤ {tier.maxTons} 吨</span>}>
                    <NumInput
                      value={tier.maxTons}
                      disabled={isLast}
                      onChange={(n) => {
                        const monthlyTiers = params.monthlyTiers.slice();
                        monthlyTiers[idx] = { ...tier, maxTons: n };
                        patch({ monthlyTiers });
                      }}
                    />
                  </ReadOnlyGate>
                  <ReadOnlyGate areaKey="piecework" fallback={<span className="tabular-nums">系数 {tier.factor}</span>}>
                    <NumInput
                      value={tier.factor}
                      onChange={(n) => {
                        const monthlyTiers = params.monthlyTiers.slice();
                        monthlyTiers[idx] = { ...tier, factor: n };
                        patch({ monthlyTiers });
                      }}
                    />
                  </ReadOnlyGate>
                  <ReadOnlyGate areaKey="piecework" fallback={null}>
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => patch({ monthlyTiers: params.monthlyTiers.filter((_, i) => i !== idx) })}
                      className="size-8 flex items-center justify-center rounded-md border border-border text-muted-foreground hover:text-destructive disabled:opacity-30"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </ReadOnlyGate>
                </div>
              );
            })}
            <ReadOnlyGate areaKey="piecework" fallback={null}>
              <button
                type="button"
                onClick={() => {
                  const monthlyTiers = params.monthlyTiers.slice();
                  const last = monthlyTiers.pop() || { maxTons: 9999999, factor: 0 };
                  monthlyTiers.push({ maxTons: 700, factor: 0 }, last);
                  patch({ monthlyTiers });
                }}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs rounded-md border border-border bg-background hover:bg-accent"
              >
                <Plus className="size-3.5" /> 新增档位
              </button>
            </ReadOnlyGate>
          </div>
        </Card>

        <div className="flex items-center justify-between pb-2">
          <span className="text-2xs text-muted-foreground">参数修改即时生效并落盘（已随备份 / 同步登记）</span>
          <ReadOnlyGate areaKey="piecework" fallback={null}>
            <button
              type="button"
              onClick={handleReset}
              className="h-8 px-3 text-xs rounded-md border border-destructive/40 text-destructive hover:bg-destructive/10"
            >
              恢复默认参数
            </button>
          </ReadOnlyGate>
        </div>
      </div>
    </div>
  );
}
