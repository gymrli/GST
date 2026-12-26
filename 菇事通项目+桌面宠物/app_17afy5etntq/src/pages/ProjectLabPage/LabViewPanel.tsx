import React, { useState } from 'react';
import { Plus, Trash2, Eye, EyeOff } from 'lucide-react';
import { indexToColName, type EvaluatedCell } from '@/services/projectLab/formulaEngine';
import type { Sheet, LabView, LabAgg, LabFilter, AggFn, FilterOp } from '@/services/projectLabStore';
import { uid } from '@/services/projectLabStore';
import { confirmAction } from '@/components/ConfirmDialog';
import { computeView } from '@/services/projectLab/views';

interface LabViewPanelProps {
  sheet: Sheet;
  values: Record<string, EvaluatedCell>;
  readOnly: boolean;
  onUpdateViews: (views: LabView[]) => void;
}

const AGG_LABELS: Record<AggFn, string> = {
  count: '计数',
  sum: '求和',
  avg: '均值',
  min: '最小',
  max: '最大',
};

const FILTER_LABELS: Record<FilterOp, string> = {
  eq: '等于',
  ne: '不等于',
  gt: '大于',
  lt: '小于',
  ge: '≥',
  le: '≤',
  contains: '包含',
};

const FILTER_OPS: FilterOp[] = ['eq', 'ne', 'gt', 'lt', 'ge', 'le', 'contains'];
const AGG_FNS: AggFn[] = ['count', 'sum', 'avg', 'min', 'max'];

export default function LabViewPanel(props: LabViewPanelProps) {
  const { sheet, values, readOnly, onUpdateViews } = props;
  const [activeId, setActiveId] = useState<string | null>(sheet.views[0]?.id ?? null);

  const active = sheet.views.find((v) => v.id === activeId) ?? null;

  const update = (views: LabView[]) => {
    onUpdateViews(views);
    const still = views.find((v) => v.id === activeId);
    if (!still) setActiveId(views[0]?.id ?? null);
  };

  const handleAdd = () => {
    const v: LabView = {
      id: uid(),
      name: `视图 ${sheet.views.length + 1}`,
      groupCol: 0,
      agg: [{ col: 1, fn: 'sum' }],
      filters: [],
    };
    update([...sheet.views, v]);
    setActiveId(v.id);
  };

  const handleDelete = async (id: string) => {
    const ok = await confirmAction({
      title: '删除多维视图',
      description: '确定删除该多维视图？',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    update(sheet.views.filter((v) => v.id !== id));
  };

  const patchActive = (patch: Partial<LabView>) => {
    if (!active) return;
    update(sheet.views.map((v) => (v.id === active.id ? { ...v, ...patch } : v)));
  };

  const setAgg = (idx: number, patch: Partial<LabAgg>) => {
    if (!active) return;
    const agg = active.agg.map((a, i) => (i === idx ? { ...a, ...patch } : a));
    patchActive({ agg });
  };
  const addAgg = () => active && patchActive({ agg: [...active.agg, { col: 0, fn: 'sum' }] });
  const removeAgg = (idx: number) => active && patchActive({ agg: active.agg.filter((_, i) => i !== idx) });

  const setFilter = (idx: number, patch: Partial<LabFilter>) => {
    if (!active) return;
    const filters = active.filters.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    patchActive({ filters });
  };
  const addFilter = () => active && patchActive({ filters: [...active.filters, { col: 0, op: 'eq', value: '' }] });
  const removeFilter = (idx: number) => active && patchActive({ filters: active.filters.filter((_, i) => i !== idx) });

  const result = active ? computeView(sheet, values, active) : null;
  const colOpts = Array.from({ length: sheet.cols }, (_, c) => (
    <option key={c} value={c}>{indexToColName(c)}（列 {c + 1}）</option>
  ));

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 flex items-center justify-between px-3 py-2 border-b border-border">
        <span className="text-xs font-semibold text-muted-foreground">多维视图</span>
        {!readOnly && (
          <button onClick={handleAdd} className="flex items-center gap-1 text-xs text-primary hover:underline">
            <Plus className="size-3.5" /> 新建视图
          </button>
        )}
      </div>

      {sheet.views.length === 0 && (
        <div className="text-xs text-muted-foreground px-3 py-4 text-center">
          暂无视图。多维视图可按某列分组并对其它列做求和/均值/最值/计数，数据取自公式求值后结果。
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
        {/* 视图切换 */}
        {sheet.views.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {sheet.views.map((v) => (
              <button
                key={v.id}
                onClick={() => setActiveId(v.id)}
                className={[
                  'px-2 py-1 rounded text-xs border',
                  v.id === activeId
                    ? 'bg-primary/10 border-primary text-foreground'
                    : 'border-border text-muted-foreground hover:bg-muted',
                ].join(' ')}
              >
                {v.name}
              </button>
            ))}
          </div>
        )}

        {active && (
          <div className="space-y-2 rounded-md border border-border p-2 bg-muted/20">
            {/* 视图名 + 删除 */}
            <div className="flex items-center gap-2">
              <input
                value={active.name}
                disabled={readOnly}
                onChange={(e) => patchActive({ name: e.target.value })}
                className="flex-1 text-xs px-2 py-1 rounded bg-background border border-border focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50"
              />
              {!readOnly && (
                <button onClick={() => handleDelete(active.id)} className="text-muted-foreground hover:text-destructive" title="删除视图">
                  <Trash2 className="size-3.5" />
                </button>
              )}
            </div>

            {/* 分组列 */}
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground w-12">分组列</span>
              <select
                value={active.groupCol}
                disabled={readOnly}
                onChange={(e) => patchActive({ groupCol: parseInt(e.target.value, 10) })}
                className="flex-1 text-xs px-2 py-1 rounded bg-background border border-border focus:outline-none disabled:opacity-50"
              >
                {colOpts}
              </select>
            </div>

            {/* 聚合 */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>聚合 {active.agg.length > 0 && `（${active.agg.length}）`}</span>
                {!readOnly && (
                  <button onClick={addAgg} className="text-primary hover:underline flex items-center gap-0.5">
                    <Plus className="size-3" /> 聚合
                  </button>
                )}
              </div>
              {active.agg.map((a, i) => (
                <div key={i} className="flex items-center gap-1">
                  <select
                    value={a.col}
                    disabled={readOnly}
                    onChange={(e) => setAgg(i, { col: parseInt(e.target.value, 10) })}
                    className="flex-1 text-xs px-1 py-1 rounded bg-background border border-border focus:outline-none disabled:opacity-50"
                  >
                    {colOpts}
                  </select>
                  <select
                    value={a.fn}
                    disabled={readOnly}
                    onChange={(e) => setAgg(i, { fn: e.target.value as AggFn })}
                    className="w-20 text-xs px-1 py-1 rounded bg-background border border-border focus:outline-none disabled:opacity-50"
                  >
                    {AGG_FNS.map((fn) => <option key={fn} value={fn}>{AGG_LABELS[fn]}</option>)}
                  </select>
                  {!readOnly && (
                    <button onClick={() => removeAgg(i)} className="text-muted-foreground hover:text-destructive">
                      <Trash2 className="size-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* 筛选 */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>筛选 {active.filters.length > 0 && `（${active.filters.length}）`}</span>
                {!readOnly && (
                  <button onClick={addFilter} className="text-primary hover:underline flex items-center gap-0.5">
                    <Plus className="size-3" /> 筛选
                  </button>
                )}
              </div>
              {active.filters.map((f, i) => (
                <div key={i} className="flex items-center gap-1">
                  <select
                    value={f.col}
                    disabled={readOnly}
                    onChange={(e) => setFilter(i, { col: parseInt(e.target.value, 10) })}
                    className="w-24 text-xs px-1 py-1 rounded bg-background border border-border focus:outline-none disabled:opacity-50"
                  >
                    {colOpts}
                  </select>
                  <select
                    value={f.op}
                    disabled={readOnly}
                    onChange={(e) => setFilter(i, { op: e.target.value as FilterOp })}
                    className="w-16 text-xs px-1 py-1 rounded bg-background border border-border focus:outline-none disabled:opacity-50"
                  >
                    {FILTER_OPS.map((op) => <option key={op} value={op}>{FILTER_LABELS[op]}</option>)}
                  </select>
                  <input
                    value={f.value}
                    disabled={readOnly}
                    onChange={(e) => setFilter(i, { value: e.target.value })}
                    placeholder="值"
                    className="flex-1 text-xs px-1 py-1 rounded bg-background border border-border focus:outline-none disabled:opacity-50"
                  />
                  {!readOnly && (
                    <button onClick={() => removeFilter(i)} className="text-muted-foreground hover:text-destructive">
                      <Trash2 className="size-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 结果预览 */}
        {active && result && (
          <div className="rounded-md border border-border overflow-hidden">
            <div className="flex items-center gap-1 px-2 py-1 bg-muted/40 text-2xs text-muted-foreground">
              <Eye className="size-3" /> 结果预览（数据取公式求值后的值）
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-2xs border-collapse">
                <thead>
                  <tr className="bg-muted/30 text-muted-foreground">
                    <th className="border border-border px-2 py-1 text-left">{indexToColName(active.groupCol)}（分组）</th>
                    <th className="border border-border px-2 py-1 text-right">计数</th>
                    {active.agg.map((a, i) => (
                      <th key={i} className="border border-border px-2 py-1 text-right">
                        {indexToColName(a.col)}·{AGG_LABELS[a.fn]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.groups.length === 0 && (
                    <tr>
                      <td colSpan={2 + active.agg.length} className="border border-border px-2 py-2 text-center text-muted-foreground">
                        （无匹配数据）
                      </td>
                    </tr>
                  )}
                  {result.groups.map((g, gi) => (
                    <tr key={gi} className="text-foreground">
                      <td className="border border-border px-2 py-1">{g.key === '' ? '（空）' : g.key}</td>
                      <td className="border border-border px-2 py-1 text-right">{g.count}</td>
                      {g.aggs.map((a, i) => (
                        <td key={i} className="border border-border px-2 py-1 text-right">
                          {a.value === null ? '—' : formatNum(a.value)}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {result.groups.length > 0 && (
                    <tr className="bg-primary/5 font-medium text-foreground">
                      <td className="border border-border px-2 py-1">总计</td>
                      <td className="border border-border px-2 py-1 text-right">
                        {result.groups.reduce((s, g) => s + g.count, 0)}
                      </td>
                      {result.totals.map((a, i) => (
                        <td key={i} className="border border-border px-2 py-1 text-right">
                          {a.value === null ? '—' : formatNum(a.value)}
                        </td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function formatNum(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}
