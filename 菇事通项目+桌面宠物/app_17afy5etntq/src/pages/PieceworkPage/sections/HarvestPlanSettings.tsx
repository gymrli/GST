/**
 * 双孢菇年度采收计划录入位（2026-09-18 优化迭代 N13，PRD R2-3 / D2-2）
 *
 * 产能数据（PieceworkPage）新增 Tab：每年一个年度总计划值（kg），
 * 修改后所有四级推算级联刷新（推算值在看板分析-采收计划面板呈现）。
 * 编辑入口经 ReadOnlyGate（areaKey="piecework"）把关。
 */

import { useMemo, useState } from 'react';
import { Target, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';
import { PLAN_KEYS, loadAnnualPlan, saveAnnualPlan, type IAnnualPlanEntry } from '@/services/harvestPlan';

function fmtKg(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function HarvestPlanSettings() {
  const [tick, setTick] = useState(0);
  const [newYear, setNewYear] = useState(String(new Date().getFullYear()));
  const [newAmount, setNewAmount] = useState('');
  // 编辑中的草稿（year → kg 字符串）
  const [drafts, setDrafts] = useState<Record<number, string>>({});

  const entries = useMemo(() => loadAnnualPlan(PLAN_KEYS.bsmHarvest), [tick]);

  const handleAdd = () => {
    const y = Number(newYear);
    const kg = Number(newAmount);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) {
      toast.warning('请输入有效年份（如 2026）');
      return;
    }
    if (!Number.isFinite(kg) || kg < 0) {
      toast.warning('年度总计划须为不小于 0 的数字（kg）');
      return;
    }
    if (entries.some((e) => e.year === y)) {
      toast.warning(`${y} 年计划已存在，请直接修改该行`);
      return;
    }
    const next: IAnnualPlanEntry[] = [...entries, { year: y, annualTotalKg: kg }];
    saveAnnualPlan(PLAN_KEYS.bsmHarvest, next);
    setNewAmount('');
    setTick((k) => k + 1);
    toast.success(`已新增 ${y} 年度采收计划 ${fmtKg(kg)} kg`);
  };

  const handleSaveRow = (year: number) => {
    const raw = drafts[year];
    if (raw === undefined) return;
    const kg = Number(raw);
    if (!Number.isFinite(kg) || kg < 0) {
      toast.warning('年度总计划须为不小于 0 的数字（kg）');
      return;
    }
    saveAnnualPlan(PLAN_KEYS.bsmHarvest, entries.map((e) => (e.year === year ? { ...e, annualTotalKg: kg } : e)));
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[year];
      return next;
    });
    setTick((k) => k + 1);
    toast.success(`已更新 ${year} 年度采收计划 ${fmtKg(kg)} kg，季度/月度/周/日计划已级联刷新`);
  };

  const handleDeleteRow = (year: number) => {
    saveAnnualPlan(PLAN_KEYS.bsmHarvest, entries.filter((e) => e.year !== year));
    setTick((k) => k + 1);
    toast.success(`已删除 ${year} 年度采收计划`);
  };

  return (
    <div className="h-full overflow-auto p-4">
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="flex items-center gap-2">
          <Target className="size-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">年度采收计划</h3>
          <span className="text-xs text-muted-foreground">录入每年一个年度总计划（kg）；季度/月度/周/日计划按固定公式自动推算（见双孢菇数据分析-采收计划面板）</span>
        </div>

        {/* 新增录入（仅 edit 权限可见） */}
        <ReadOnlyGate areaKey="piecework">
          <div className="flex items-end gap-2 p-3 rounded-lg border border-border bg-card">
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
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">年度总计划（kg）</label>
              <input
                type="number"
                min={0}
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                className="w-40 h-8 px-2 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                placeholder="如 120000"
              />
            </div>
            <Button size="sm" className="h-8 text-xs gap-1" onClick={handleAdd}>
              <Plus className="size-3.5" />
              新增
            </Button>
          </div>
        </ReadOnlyGate>

        {/* 已录入计划列表 */}
        <div className="rounded-lg border border-border bg-card overflow-hidden">
          {entries.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">
              暂无年度采收计划，请先新增
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-muted/40 border-b border-border">
                  <th className="px-4 py-2 text-left text-xs font-medium text-muted-foreground">年份</th>
                  <th className="px-4 py-2 text-right text-xs font-medium text-muted-foreground">季度计划（自动）</th>
                  <th className="px-4 py-2 text-right text-xs font-medium text-muted-foreground">月度计划（自动）</th>
                  <th className="px-4 py-2 text-right text-xs font-medium text-muted-foreground">年度总计划（kg）</th>
                  <th className="px-4 py-2 text-xs font-medium text-muted-foreground">操作</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => {
                  const quarter = e.annualTotalKg / 4;
                  const monthPlan = e.annualTotalKg / 12;
                  const editingRow = drafts[e.year] !== undefined;
                  return (
                    <tr key={e.year} className="border-b border-border/40 last:border-0">
                      <td className="px-4 py-2 text-xs font-medium">{e.year}</td>
                      <td className="px-4 py-2 text-xs text-right tabular-nums text-muted-foreground">{fmtKg(quarter)}</td>
                      <td className="px-4 py-2 text-xs text-right tabular-nums text-muted-foreground">{fmtKg(monthPlan)}</td>
                      <td className="px-4 py-2 text-right">
                        {editingRow ? (
                          <input
                            type="number"
                            min={0}
                            value={drafts[e.year]}
                            autoFocus
                            onChange={(ev) => setDrafts((prev) => ({ ...prev, [e.year]: ev.target.value }))}
                            onKeyDown={(ev) => { if (ev.key === 'Enter') handleSaveRow(e.year); }}
                            className="w-32 h-7 px-2 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                          />
                        ) : (
                          <span className="text-xs font-semibold tabular-nums">{fmtKg(e.annualTotalKg)}</span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <ReadOnlyGate areaKey="piecework">
                          <div className="flex items-center gap-1">
                            {editingRow ? (
                              <>
                                <button
                                  onClick={() => handleSaveRow(e.year)}
                                  className="px-2 py-1 text-xs rounded bg-primary text-primary-foreground hover:bg-primary/90"
                                >
                                  保存
                                </button>
                                <button
                                  onClick={() => setDrafts((prev) => {
                                    const next = { ...prev };
                                    delete next[e.year];
                                    return next;
                                  })}
                                  className="px-2 py-1 text-xs rounded border border-border text-muted-foreground hover:bg-muted"
                                >
                                  取消
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  onClick={() => setDrafts((prev) => ({ ...prev, [e.year]: String(e.annualTotalKg) }))}
                                  className="px-2 py-1 text-xs rounded border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                  修改
                                </button>
                                <button
                                  onClick={() => handleDeleteRow(e.year)}
                                  className="inline-flex items-center gap-0.5 px-2 py-1 text-xs rounded border border-border text-destructive hover:bg-destructive/10"
                                  title="删除该年度计划"
                                >
                                  <Trash2 className="size-3" />
                                  删除
                                </button>
                              </>
                            )}
                          </div>
                        </ReadOnlyGate>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          推算公式：季度 = 年度 ÷ 4；月度 = 年度 ÷ 12；周 = 月度 ÷ 当月自然周数（周一起始、跨月截断）；日 = 月度 ÷ 当月天数。
          展示保留 2 位小数，累计使用未舍入值。
        </p>
      </div>
    </div>
  );
}
