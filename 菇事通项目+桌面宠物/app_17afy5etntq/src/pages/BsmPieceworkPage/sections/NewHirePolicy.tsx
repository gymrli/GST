/**
 * 页签④ 新人政策（自动识别 + 政策设置联动 + 按人修正 + 姓名检索）
 *
 * 口径（services/bsmNewHirePolicy.ts，「政策设置」可调，与一期/二期全局联动）：
 *   - 一期：入职当天起 phase1Days 天内（默认 30）
 *   - 二期：入职第 phase1Days+1 天起 → 到「转正日」结束
 *   - 转正日：按人手动修正 > 人员信息转正日 > 政策设置自动计算（二期天数 > 0 时）
 *   - 转正状态 / 政策内状态可按人手动修正（表格内下拉；「跟随自动」= 不修正）
 * 名单自动推导（不维护），参考日 = 今天。
 */
import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  calcAttendDays,
  summarizeHarvest,
  toYmd,
} from '@/services/bsmPieceworkCalc';
import {
  BSM_NEW_HIRE_STAGE_LABEL,
  formatPhase2End,
  resolveNewHireInfo,
  type BsmNewHireStage,
} from '@/services/bsmNewHirePolicy';
import type { BsmPolicyOverrideValue, IBsmNewHirePolicySettings } from '@/data/bsmPiecework';
import type { IBsmPieceworkDataApi } from '../useBsmPieceworkData';

interface Props {
  data: IBsmPieceworkDataApi;
  tick: number;
  /** 「政策设置」弹窗开关（按钮在页头，与刷新并排） */
  settingsOpen: boolean;
  onSettingsOpenChange: (open: boolean) => void;
}

type StageFilter = 'all' | 'policy' | 'phase1' | 'phase2' | 'ended';

const FILTERS: Array<{ key: StageFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'policy', label: '政策内' },
  { key: 'phase1', label: '一期' },
  { key: 'phase2', label: '二期' },
  { key: 'ended', label: '已转正' },
];

const STAGE_BADGE: Record<BsmNewHireStage, string> = {
  phase1: 'bg-info/10 text-info border-info/20',
  phase2: 'bg-success/10 text-success border-success/20',
  ended: 'bg-muted text-muted-foreground border-border',
  none: 'bg-muted text-muted-foreground border-border',
};

const STAGE_ORDER: Record<BsmNewHireStage, number> = { phase1: 0, phase2: 1, ended: 2, none: 3 };

function fmtDay(n: number): string {
  if (!n) return '—';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export default function NewHirePolicy({ data, tick, settingsOpen, onSettingsOpenChange }: Props) {
  const {
    month,
    params,
    records,
    employees,
    attendance,
    groupByEmployee,
    newHirePolicy,
    updateNewHirePolicy,
    newHireOverrides,
    setNewHireOverride,
  } = data;

  const today = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const [stageFilter, setStageFilter] = useState<StageFilter>('all');
  const [keyword, setKeyword] = useState('');
  const kw = keyword.trim().toLowerCase();

  // 「政策设置」弹窗草稿（打开时同步当前值；保存才生效）
  const [draftP1, setDraftP1] = useState(String(newHirePolicy.phase1Days));
  const [draftP2, setDraftP2] = useState(String(newHirePolicy.phase2Days));
  const p1Draft = Math.max(1, Math.floor(Number(draftP1) || 0)) || 30;
  const p2Draft = Math.max(0, Math.floor(Number(draftP2) || 0));
  const openSettings = () => {
    setDraftP1(String(newHirePolicy.phase1Days));
    setDraftP2(String(newHirePolicy.phase2Days));
    onSettingsOpenChange(true);
  };
  const saveSettings = () => {
    const next: IBsmNewHirePolicySettings = { phase1Days: p1Draft, phase2Days: p2Draft };
    updateNewHirePolicy(next);
    onSettingsOpenChange(false);
  };

  const harvestMap = useMemo(
    () => summarizeHarvest(records, month, params.rates),
    [records, month, params.rates, tick],
  );

  const allRows = useMemo(() => {
    const list = employees.map((emp) => {
      const info = resolveNewHireInfo(emp, today, {
        settings: newHirePolicy,
        override: newHireOverrides[emp.id],
      });
      const hire = toYmd(emp.hireDate);
      const attendDays = hire ? calcAttendDays(attendance, emp.id, month, hire, '') : 0;
      const amount = harvestMap.get(emp.id)?.amount || 0;
      return { emp, info, attendDays, amount };
    });
    list.sort((a, b) => {
      const sa = STAGE_ORDER[a.info.stage];
      const sb = STAGE_ORDER[b.info.stage];
      if (sa !== sb) return sa - sb;
      if (a.info.hireDate !== b.info.hireDate) return a.info.hireDate < b.info.hireDate ? 1 : -1;
      return a.emp.name.localeCompare(b.emp.name, 'zh-Hans-CN');
    });
    return list;
  }, [employees, attendance, harvestMap, month, today, tick, newHirePolicy, newHireOverrides]);

  const counts = useMemo(() => {
    const c = { phase1: 0, phase2: 0, ended: 0, none: 0 };
    for (const r of allRows) c[r.info.stage] += 1;
    return c;
  }, [allRows]);

  const rows = useMemo(() => {
    return allRows.filter((r) => {
      if (kw && !String(r.emp.name || '').toLowerCase().includes(kw)) return false;
      if (stageFilter === 'all') return true;
      if (stageFilter === 'policy') return r.info.inPolicy;
      return r.info.stage === stageFilter;
    });
  }, [allRows, kw, stageFilter]);

  return (
    <div className="flex flex-col h-full">
      <div className="shrink-0 flex items-center gap-3 flex-wrap px-4 py-2 border-b border-border bg-card text-xs">
        {/* 姓名检索（统一放在左侧） */}
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="姓名检索"
            aria-label="新人政策姓名检索"
            className="h-8 w-36 pl-7 pr-6 text-xs"
          />
          {keyword ? (
            <button
              type="button"
              onClick={() => setKeyword('')}
              title="清空检索"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 size-4 flex items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              ×
            </button>
          ) : null}
        </div>
        <span className="text-muted-foreground">
          参考日 <b className="ml-1 text-foreground tabular-nums">{today}</b>
        </span>
        <span className="text-muted-foreground">
          政策内 <b className="ml-1 text-info tabular-nums">{counts.phase1 + counts.phase2}</b> 人
          <span className="ml-1 text-2xs">（一期 {counts.phase1} · 二期 {counts.phase2}）</span>
        </span>
        <span className="text-muted-foreground">
          已转正 <b className="ml-1 text-foreground tabular-nums">{counts.ended}</b> 人
        </span>
        <span className="text-2xs text-muted-foreground">
          一期 = 入职起 30 天内 · 二期 = 第 31 天起至转正日（未转正则持续）
        </span>
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-1">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setStageFilter(f.key)}
                className={`h-7 px-2 text-2xs rounded-md border transition-colors ${
                  stageFilter === f.key
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-border bg-background text-muted-foreground hover:bg-accent'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto">
        <table className="w-full text-xs border-separate border-spacing-0">
          <thead className="sticky top-0 z-10 text-muted-foreground">
            <tr className="bg-muted/90 backdrop-blur">
              <th className="sticky left-0 z-20 bg-muted px-2 py-1.5 text-left font-medium border-b border-border whitespace-nowrap">姓名</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border">组别</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border whitespace-nowrap">入职日期</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">入职天数</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border whitespace-nowrap">一期截止</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border whitespace-nowrap">二期起算</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border whitespace-nowrap">二期结束（转正）</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border whitespace-nowrap">转正状态</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border whitespace-nowrap">政策内</th>
              <th className="px-2 py-1.5 text-center font-medium border-b border-border whitespace-nowrap">当前阶段</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">剩余天数</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">当月计件</th>
              <th className="px-2 py-1.5 text-right font-medium border-b border-border whitespace-nowrap">当月出勤</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ emp, info, attendDays, amount }) => (
              <tr key={emp.id} className="hover:bg-primary/[0.03]">
                <td className="sticky left-0 z-[1] bg-card px-2 py-1 border-b border-border whitespace-nowrap text-foreground">{emp.name}</td>
                <td className="px-2 py-1 border-b border-border text-center text-muted-foreground">{groupByEmployee[emp.id] || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-center whitespace-nowrap">{info.hireDate || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{info.daysSinceHire || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-center text-muted-foreground whitespace-nowrap">{info.phase1End || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-center text-muted-foreground whitespace-nowrap">{info.phase2Start || '—'}</td>
                <td className="px-2 py-1 border-b border-border text-center text-muted-foreground whitespace-nowrap">{formatPhase2End(info)}</td>
                <td className="px-1 py-1 border-b border-border text-center">
                  <ReadOnlyGate
                    areaKey="piecework"
                    fallback={<span className="text-2xs text-muted-foreground">{info.regularized ? '已转正' : '未转正'}</span>}
                  >
                    <select
                      value={info.regularizedOverride}
                      onChange={(e) => setNewHireOverride(emp.id, { regularized: e.target.value as BsmPolicyOverrideValue })}
                      className="h-6 w-[78px] rounded border border-border bg-background px-1 text-2xs"
                      title="转正状态：「跟随自动」= 按转正日 / 政策设置自动计算"
                    >
                      <option value="auto">跟随自动</option>
                      <option value="yes">已转正</option>
                      <option value="no">未转正</option>
                    </select>
                  </ReadOnlyGate>
                </td>
                <td className="px-1 py-1 border-b border-border text-center">
                  <ReadOnlyGate
                    areaKey="piecework"
                    fallback={<span className="text-2xs text-muted-foreground">{info.inPolicy ? '政策内' : '政策外'}</span>}
                  >
                    <select
                      value={info.inPolicyOverride}
                      onChange={(e) => setNewHireOverride(emp.id, { inPolicy: e.target.value as BsmPolicyOverrideValue })}
                      className="h-6 w-[78px] rounded border border-border bg-background px-1 text-2xs"
                      title="政策内状态：「跟随自动」= 按阶段自动计算"
                    >
                      <option value="auto">跟随自动</option>
                      <option value="yes">政策内</option>
                      <option value="no">政策外</option>
                    </select>
                  </ReadOnlyGate>
                </td>
                <td className="px-2 py-1 border-b border-border text-center">
                  <span
                    className={`text-2xs px-1.5 py-0.5 rounded border whitespace-nowrap ${STAGE_BADGE[info.stage]}`}
                    title={
                      info.regularizedOverride !== 'auto' || info.inPolicyOverride !== 'auto'
                        ? '已手动修正（✎）'
                        : undefined
                    }
                  >
                    {BSM_NEW_HIRE_STAGE_LABEL[info.stage]}
                    {info.regularizedOverride !== 'auto' || info.inPolicyOverride !== 'auto' ? ' ✎' : ''}
                  </span>
                </td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">
                  {info.remainDays === undefined ? '—' : info.remainDays}
                </td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{amount ? amount.toFixed(2) : '—'}</td>
                <td className="px-2 py-1 border-b border-border text-right tabular-nums">{fmtDay(attendDays)}</td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={13} className="px-2 py-10 text-center text-muted-foreground">
                  {kw ? `没有匹配「${keyword.trim()}」的人员` : '当前筛选条件下没有人员'}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* 政策设置（页头按钮打开；与一期 / 二期全局联动） */}
      <Dialog open={settingsOpen} onOpenChange={onSettingsOpenChange}>
        <DialogContent className="max-w-[560px]">
          <DialogHeader>
            <DialogTitle>政策设置</DialogTitle>
            <DialogDescription>
              一期 / 二期天数在此调整后，工资表「一期截止 / 二期起算 / 两期出勤」、出勤明细与每日采收的阶段徽标会同步变化。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-[140px_1fr] items-center gap-2">
              <span className="text-muted-foreground">一期天数（天）</span>
              <Input
                type="number"
                inputMode="numeric"
                value={draftP1}
                onChange={(e) => setDraftP1(e.target.value)}
                className="h-8 w-24 text-xs tabular-nums"
              />
            </div>
            <div className="grid grid-cols-[140px_1fr] items-center gap-2">
              <span className="text-muted-foreground">二期天数（天）</span>
              <Input
                type="number"
                inputMode="numeric"
                value={draftP2}
                onChange={(e) => setDraftP2(e.target.value)}
                className="h-8 w-24 text-xs tabular-nums"
              />
            </div>
            <p className="text-2xs text-muted-foreground leading-5">
              一期 = 入职当天起 {p1Draft} 天（含入职当天），二期 = 第 {p1Draft + 1} 天起。
              二期天数填 0 = 不自动结束（持续至人员信息的转正日，未转正则持续）；
              填大于 0 时自动计算转正日 = 二期起算日 + 二期天数，到期自动转为「已转正」，仍可在表格中按人手动修正。
            </p>
          </div>
          <DialogFooter>
            <button
              type="button"
              onClick={() => onSettingsOpenChange(false)}
              className="h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent"
            >
              取消
            </button>
            <button
              type="button"
              onClick={saveSettings}
              className="h-8 px-3 text-xs rounded-md bg-primary text-primary-foreground"
            >
              保存
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
