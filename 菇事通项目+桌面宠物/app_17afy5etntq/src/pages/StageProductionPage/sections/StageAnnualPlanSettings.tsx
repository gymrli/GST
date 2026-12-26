/**
 * 鹿茸菇每日装袋量录入位（2026-09-18 优化迭代 N14；2026-09-20 迭代 R5/R6 收窄，R4+ 每日口径改造）
 *
 * 阶段计件页：每日装袋量（袋/日）录入位。2026-09-20 迭代起：
 *   - 搔菌/采收计划不可自定义（Q3 决策：移除编辑入口，改为按工艺链路动态推算）；
 *     历史年度计划 key `lr_sojun_plan` / `lr_harvest_plan` 数据【不删除、不读取（忽略）】，
 *     userScopedStorage / userDataBackup 登记保留（本地数据留存）。
 *   - 装袋计划改为「每日装袋量」驱动：按年录入每日装袋量（袋/日，非负整数，baggingDailyPlan 服务），
 *     监测看板按日量 × 天数反推周/月/季度/年度计划；旧 key `lr_bagging_plan`（年度总量口径）
 *     保留不删除、装袋不再读写。
 * 保存后监测看板计划区块自动级联刷新（mogu-annual-plan-change 事件，baggingDailyPlan 复用事件名）。
 * 编辑入口经 ReadOnlyGate（areaKey="stage-production"）把关。
 */

import { useMemo, useState } from 'react';
import { Plus, Trash2, ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';
import {
  loadDailyBaggingPlan,
  saveDailyBaggingQty,
  removeDailyBaggingQty,
} from '@/services/baggingDailyPlan';

function fmtNum(n: number): string {
  return n.toLocaleString('zh-CN');
}

/** 表格视图行（year → 每日装袋量） */
interface IPlanViewRow {
  year: number;
  value: number;
}

/** 可自定义的计划（2026-09-20 迭代：仅剩装袋（每日口径）；搔菌/采收已改为链路推算） */
const PLAN_ITEMS: { key: 'lrBagging'; label: string; unit: string }[] = [
  { key: 'lrBagging', label: '装袋（每日）', unit: '袋/日' },
];

export default function StageAnnualPlanSettings() {
  const [tick, setTick] = useState(0);
  const [newYear, setNewYear] = useState(String(new Date().getFullYear()));
  const [newValues, setNewValues] = useState<Record<string, string>>({});
  // 编辑草稿：planKey → { year → 值字符串 }
  const [drafts, setDrafts] = useState<Record<string, Record<number, string>>>({});

  const plans = useMemo(() => {
    void tick;
    return {
      lrBagging: loadDailyBaggingPlan().map((e): IPlanViewRow => ({ year: e.year, value: e.dailyQty })),
    };
  }, [tick]);

  const years = useMemo(() => {
    const set = new Set<number>();
    PLAN_ITEMS.forEach((it) => plans[it.key].forEach((e) => set.add(e.year)));
    return Array.from(set).sort((a, b) => a - b);
  }, [plans]);

  const handleAdd = () => {
    const y = Number(newYear);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) {
      toast.warning('请输入有效年份（如 2026）');
      return;
    }
    const entries: Record<string, number> = {};
    for (const it of PLAN_ITEMS) {
      const raw = (newValues[it.key] ?? '').trim();
      if (raw === '') continue; // 允许只录其中几项
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) {
        toast.warning(`${it.label}量须为不小于 0 的数字`);
        return;
      }
      // 录入值四舍五入取整（每日装袋量必须为非负整数）
      entries[it.key] = Math.round(n);
    }
    if (Object.keys(entries).length === 0) {
      toast.warning('请至少填写一项计划值');
      return;
    }
    if (entries.lrBagging !== undefined) {
      saveDailyBaggingQty(y, entries.lrBagging);
    }
    setNewValues({});
    setTick((k) => k + 1);
    toast.success(`已保存 ${y} 年每日装袋量（${entries.lrBagging} 袋/日），监测看板计划区块已反推刷新`);
  };

  const handleSaveCell = (planKey: 'lrBagging', year: number) => {
    const raw = drafts[planKey]?.[year];
    if (raw === undefined) return;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      toast.warning('每日装袋量须为不小于 0 的数字');
      return;
    }
    // 录入值四舍五入取整（每日装袋量必须为非负整数）
    saveDailyBaggingQty(year, Math.round(n));
    setDrafts((prev) => {
      const next = { ...prev };
      const row = { ...(next[planKey] || {}) };
      delete row[year];
      next[planKey] = row;
      return next;
    });
    setTick((k) => k + 1);
    toast.success('每日装袋量已更新');
  };

  const handleDeleteYear = (year: number) => {
    removeDailyBaggingQty(year);
    setTick((k) => k + 1);
    toast.success(`已删除 ${year} 年每日装袋量`);
  };

  return (
    <div className="h-full overflow-auto p-4">
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="flex items-center gap-2">
          <ClipboardList className="size-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">每日装袋量（装袋计划）</h3>
          <span className="text-xs text-muted-foreground">录入每日装袋量（袋/日）后，监测看板按日量×天数自动反推周/月/季度/年度计划并显示"计划 vs 实际"</span>
        </div>

        <div className="text-xs bg-muted/40 border border-border rounded-md px-3 py-2 text-muted-foreground">
          搔菌计划与采收计划自 2026-09-20 起不可自定义：分别按「装袋 +74 天」「搔菌入库 +28 天」从实际计件数据自动推算（历史年度计划数据已忽略）。
        </div>

        <ReadOnlyGate areaKey="stage-production">
          <div className="flex items-end gap-2 p-3 rounded-lg border border-border bg-card flex-wrap">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">年份</label>
              <input
                type="number"
                value={newYear}
                onChange={(e) => setNewYear(e.target.value)}
                className="w-24 h-8 px-2 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                placeholder="2026"
              />
            </div>
            {PLAN_ITEMS.map((it) => (
              <div key={it.key} className="space-y-1">
                <label className="text-xs text-muted-foreground">{it.label}（{it.unit}，整数 ≥0）</label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={newValues[it.key] ?? ''}
                  onChange={(e) => setNewValues((prev) => ({ ...prev, [it.key]: e.target.value }))}
                  className="w-32 h-8 px-2 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  placeholder="每日装袋量"
                />
              </div>
            ))}
            <Button size="sm" className="h-8 text-xs gap-1" onClick={handleAdd}>
              <Plus className="size-3.5" />
              新增
            </Button>
          </div>
        </ReadOnlyGate>

        <div className="rounded-lg border border-border bg-card overflow-x-auto">
          {years.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">暂无每日装袋量，请先新增</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/40 border-b border-border">
                  <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground">年份</th>
                  <th className="px-4 py-2 text-right text-xs font-medium text-muted-foreground">装袋（每日，袋/日）</th>
                  <th className="px-4 py-2 text-xs font-medium text-muted-foreground">操作</th>
                </tr>
              </thead>
              <tbody>
                {years.map((y) => (
                  <tr key={y} className="border-b border-border/40 last:border-0">
                    <td className="px-4 py-2 text-xs font-medium">{y}</td>
                    {PLAN_ITEMS.map((it) => {
                      const entry = plans[it.key].find((e) => e.year === y);
                      const draft = drafts[it.key]?.[y];
                      const editing = draft !== undefined;
                      return (
                        <td key={it.key} className="px-4 py-2 text-right">
                          {editing ? (
                            <input
                              type="number"
                              min={0}
                              step={1}
                              value={draft}
                              autoFocus
                              onChange={(e) => setDrafts((prev) => ({
                                ...prev,
                                [it.key]: { ...(prev[it.key] || {}), [y]: e.target.value },
                              }))}
                              onKeyDown={(e) => { if (e.key === 'Enter') handleSaveCell(it.key, y); }}
                              className="w-28 h-7 px-2 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                          ) : (
                            <span className={`text-xs tabular-nums ${entry ? 'font-semibold' : 'text-muted-foreground'}`}>
                              {entry ? fmtNum(entry.value) : '--'}
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-4 py-2">
                      <ReadOnlyGate areaKey="stage-production">
                        <div className="flex items-center gap-1">
                          {PLAN_ITEMS.map((it) => {
                            const editing = drafts[it.key]?.[y] !== undefined;
                            return editing ? (
                              <button
                                key={it.key}
                                onClick={() => handleSaveCell(it.key, y)}
                                className="px-2 py-1 text-xs rounded bg-primary text-primary-foreground hover:bg-primary/90"
                              >
                                存{it.label}
                              </button>
                            ) : (
                              <button
                                key={it.key}
                                onClick={() => setDrafts((prev) => ({
                                  ...prev,
                                  [it.key]: { ...(prev[it.key] || {}), [y]: String(plans[it.key].find((e) => e.year === y)?.value ?? 0) },
                                }))}
                                className="px-2 py-1 text-xs rounded border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                改{it.label}
                              </button>
                            );
                          })}
                          <button
                            onClick={() => handleDeleteYear(y)}
                            className="inline-flex items-center gap-0.5 px-2 py-1 text-xs rounded border border-border text-destructive hover:bg-destructive/10"
                            title="删除该年每日装袋量"
                          >
                            <Trash2 className="size-3" />
                          </button>
                        </div>
                      </ReadOnlyGate>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          推算公式（袋）：日计划 = 每日装袋量；周计划 = 日量 × 所在周段实际天数（周一起始、跨月截断）；
          月计划 = 日量 × 当月天数；季度计划 = 日量 × 当季 3 个月天数合计；年度计划 = 日量 × 当年天数（平年 365 / 闰年 366）。
        </p>
      </div>
    </div>
  );
}
