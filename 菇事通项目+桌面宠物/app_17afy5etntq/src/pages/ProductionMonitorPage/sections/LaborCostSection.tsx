/**
 * 数字化管理·人工成本（2026-09-20 迭代 R2.3；2026-09-27 迭代改版：按部门录入）
 *
 * 2026-09-27 迭代：
 *   - 录入表单新增「部门」选择（六个计件阶段 + 全公司汇总旧口径）；
 *   - 选择部门后，人员总工资默认值 = 选定月份该部门「有计件数据人员」的计件工资总和
 *     （calcStageWageSums，纯函数），可人工改写；
 *   - 按部门记录存入 entries[月].departments[stageKey]，与旧的全月 amount 字段并存
 *     （向后兼容，旧数据不丢）；
 *   - 列表按 月份 × 部门 展示（含旧口径「全公司」行）；行内修改回填。
 *
 * 数据源（三处登记齐全，见 services/laborCost.ts 头注释）：
 *   - 编辑者：本地 monitor_labor_cost_monthly（user scope）+ mogu-labor-cost-change 事件；
 *   - 只读角色/Boos-OA：ro_cache 快照 payload.laborCostMonthly（只读可见，不可修改）；
 *     快照缺字段时按"未同步"空态提示（向后兼容追加字段，不报错）。
 *
 * 权限：编辑权 = canEdit('production-monitor') || canEdit('stage-production')；
 * 只读角色输入置灰（经 ReadOnlyGate 语义）。
 */

import { useEffect, useId, useMemo, useState } from 'react';
import { Coins, Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { usePermission } from '@/hooks/usePermission';
import {
  LABOR_COST_CHANGE_EVENT,
  loadLaborCostMonthly,
  saveLaborCostMonthly,
  getLaborCostEntry,
  type ILaborCostDeptEntry,
  type LaborCostMonthlyMap,
} from '@/services/laborCost';
import { calcFrontTotalCost, calcStageWageSums } from '@/services/frontCost';
import { shouldUseBridgeData } from '@/services/readonlyDataBridge';
import { type IStagePieceworkConfig, type StageKey } from '@/data/stagePiecework';
import { useStagePieceworkNames, useAllStagePieceworkConfigs } from '@/services/stagePieceworkNames';
import type { IStagePieceworkSnapshot } from '@/services/monitorStats';

interface LaborCostSectionProps {
  /** 所选月份 'YYYY-MM'（表单默认值 + 前段总成本对照取数月） */
  month: string;
  /** 阶段计件快照（本地打包 / ro_cache 快照同形状） */
  snapshot: IStagePieceworkSnapshot;
  /** 编辑权 = canEdit('production-monitor') || canEdit('stage-production') */
  editable: boolean;
}

function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function isValidMonth(v: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
}

/** 部门选项构建（2026-09-29 改为组件内构建）：全部计件阶段（含自定义分区）+ 全公司汇总（旧口径，存月级 amount 字段）；
 *  阶段名跟随「分区名称自定义」（stagePieceworkNames） */
function buildDeptOptions(
  stageDisplayName: (key: StageKey) => string,
  configs: IStagePieceworkConfig[],
): { key: string; label: string }[] {
  return [
    { key: 'all', label: '全公司汇总（旧口径）' },
    ...configs.map((c) => ({ key: c.key as string, label: stageDisplayName(c.key).replace('计件', '') })),
  ];
}

export default function LaborCostSection({ month, snapshot, editable }: LaborCostSectionProps) {
  /**
   * 表单 id 前缀（2026-11-11）：
   * 录入表单的 <label> 原来没有 htmlFor，DevTools 报「No label associated with a form field」。
   * 用 useId 生成稳定唯一前缀，label htmlFor 与控件 id 双向绑定。
   */
  const uid = useId();
  const fieldId = (name: string) => `${uid}-${name}`;
  // 权限出口：与本区块编辑权口径一致（usePermission 为唯一判定来源，无角色名硬编码）
  const { canEdit } = usePermission();
  const editableConfirmed = editable && (canEdit('production-monitor') || canEdit('stage-production'));
  // 分区名称自定义（2026-09-29）：部门选项/显示名称跟随阶段计件分区自定义名称
  const { displayName: stageDisplayName } = useStagePieceworkNames();
  // 2026-11-12：全量分区（内置 + 自定义）——部门选项与默认金额实时跟随自定义分区
  const allStageConfigs = useAllStagePieceworkConfigs();
  const deptOptions = useMemo(
    () => buildDeptOptions(stageDisplayName, allStageConfigs),
    [stageDisplayName, allStageConfigs],
  );

  // 只读角色/Boos-OA 走 ro_cache 快照
  const useSnapshot = shouldUseBridgeData('stage_piecework');

  const [entries, setEntries] = useState<LaborCostMonthlyMap>(() =>
    useSnapshot ? (snapshot.laborCostMonthly ?? {}) : loadLaborCostMonthly(),
  );
  const [tick, setTick] = useState(0);

  // 编辑者：事件驱动重载（保存/还原后刷新）；只读者：快照变化时同步
  useEffect(() => {
    if (useSnapshot) {
      setEntries(snapshot.laborCostMonthly ?? {});
      return;
    }
    setEntries(loadLaborCostMonthly());
    const handler = () => setTick((n) => n + 1);
    window.addEventListener(LABOR_COST_CHANGE_EVENT, handler);
    window.addEventListener('mogu-local-data-restored', handler);
    return () => {
      window.removeEventListener(LABOR_COST_CHANGE_EVENT, handler);
      window.removeEventListener('mogu-local-data-restored', handler);
    };
  }, [useSnapshot, snapshot.laborCostMonthly, tick]);

  // ===== 录入表单（编辑者）：月份 + 部门 + 人员总工资（默认计件合计）+ 备注 =====
  const [formMonth, setFormMonth] = useState(month);
  const [formDept, setFormDept] = useState<string>('all');
  const [formAmount, setFormAmount] = useState('');
  const [formNote, setFormNote] = useState('');
  // 行内修改：点"修改"载入该月该部门值（dept=null 表示旧口径全月记录）
  const [editing, setEditing] = useState<{ month: string; dept: string } | null>(null);

  // 所选月份变化时，表单默认月份跟随（不打断正在编辑的草稿）
  useEffect(() => {
    if (!editing) setFormMonth(month);
  }, [month, editing]);

  /** 该月该部门的人工成本录入（无则 null） */
  const formDeptEntry: ILaborCostDeptEntry | null = useMemo(() => {
    if (formDept === 'all') return null;
    const entry = getLaborCostEntry(entries, formMonth);
    return entry?.departments?.[formDept] ?? null;
  }, [entries, formMonth, formDept]);

  /** 该月各部门计件工资合计（默认值来源；编辑已有记录时不覆盖草稿） */
  const formMonthWages = useMemo(() => {
    const [y, m] = formMonth.split('-').map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return null;
    return calcStageWageSums(snapshot.stagePieceworkRecords || [], { year: y, month: m });
  }, [snapshot.stagePieceworkRecords, formMonth, allStageConfigs]);

  /** 切换部门/月份时的默认金额填充：已有录入 → 录入值；否则 → 计件合计默认值 */
  useEffect(() => {
    if (editing) return; // 行内修改时草稿不覆盖
    if (formDept === 'all') {
      const entry = getLaborCostEntry(entries, formMonth);
      setFormAmount(entry ? String(entry.amount) : '');
      setFormNote(entry?.note ?? '');
      return;
    }
    if (formDeptEntry) {
      setFormAmount(String(formDeptEntry.amount));
      setFormNote(formDeptEntry.note ?? '');
      return;
    }
    const wage = formMonthWages?.[formDept as StageKey];
    setFormAmount(wage != null && wage > 0 ? String(wage) : '');
    setFormNote('');
  }, [formDept, formMonth, formDeptEntry, formMonthWages, entries, editing]);

  /** 保存（新增/修改共用）：amount 校验非负数字、2 位小数；按部门写入 departments */
  const handleSave = () => {
    if (!isValidMonth(formMonth)) {
      toast.warning('请选择有效月份');
      return;
    }
    const trimmed = formAmount.trim();
    if (trimmed === '') {
      toast.warning('请输入人员总工资');
      return;
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n) || n < 0) {
      toast.warning('人员总工资须为不小于 0 的数字');
      return;
    }
    const amount = Number(n.toFixed(2));
    const now = new Date().toISOString();
    const base = getLaborCostEntry(entries, formMonth);
    let next: LaborCostMonthlyMap;
    if (formDept === 'all') {
      // 旧口径：写入月级 amount（全公司汇总）
      next = { ...entries, [formMonth]: { amount, note: formNote.trim(), updatedAt: now } };
    } else {
      // 按部门：写入 departments[stageKey]，月级字段保留不动（无则补 0 占位以维持结构合法）
      const prevEntry = base ?? { amount: 0, note: '', updatedAt: now };
      next = {
        ...entries,
        [formMonth]: {
          ...prevEntry,
          amount: prevEntry.amount || 0,
          note: prevEntry.note ?? '',
          updatedAt: prevEntry.updatedAt || now,
          departments: {
            ...(prevEntry.departments ?? {}),
            [formDept]: { amount, note: formNote.trim(), updatedAt: now },
          },
        },
      };
    }
    saveLaborCostMonthly(next);
    setEntries(loadLaborCostMonthly());
    setEditing(null);
    setFormAmount('');
    setFormNote('');
    const deptLabel = deptOptions.find((d) => d.key === formDept)?.label ?? formDept;
    toast.success(`已保存 ${formMonth} ${formDept === 'all' ? '' : `${deptLabel} `}人员总工资 ${fmtMoney(amount)} 元`);
  };

  /** 载入某月某部门值进入修改 */
  const startEdit = (m: string, dept: string) => {
    setEditing({ month: m, dept });
    setFormMonth(m);
    setFormDept(dept);
    if (dept === 'all') {
      const entry = getLaborCostEntry(entries, m);
      setFormAmount(entry ? String(entry.amount) : '');
      setFormNote(entry?.note ?? '');
    } else {
      const entry = getLaborCostEntry(entries, m);
      const deptEntry = entry?.departments?.[dept];
      setFormAmount(deptEntry ? String(deptEntry.amount) : '');
      setFormNote(deptEntry?.note ?? '');
    }
  };

  // 前段总成本对照（自动核算，同月，AC 与手动值并列不互相覆盖）
  const frontTotal = useMemo(() => {
    const [y, m] = month.split('-').map(Number);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return 0;
    return calcFrontTotalCost(snapshot.stagePieceworkRecords || [], { year: y, month: m });
  }, [snapshot.stagePieceworkRecords, month, allStageConfigs]);

  /** 列表行：月份 × 部门（含旧口径全公司行），按月份降序、部门按配置顺序 */
  const listRows = useMemo(() => {
    const months = Object.keys(entries).filter(isValidMonth).sort((a, b) => b.localeCompare(a));
    const rows: { month: string; dept: string; amount: number; note: string; updatedAt: string }[] = [];
    for (const m of months) {
      const entry = entries[m];
      // 旧口径全公司行（amount > 0 或无 departments 时均展示，保持旧数据可见）
      rows.push({ month: m, dept: 'all', amount: entry.amount, note: entry.note ?? '', updatedAt: entry.updatedAt ?? '' });
      const depts = entry.departments ?? {};
      for (const opt of deptOptions) {
        if (opt.key === 'all') continue;
        const d = depts[opt.key];
        if (d) rows.push({ month: m, dept: opt.key, amount: d.amount, note: d.note ?? '', updatedAt: d.updatedAt ?? '' });
      }
    }
    return rows;
  }, [entries, deptOptions]);

  const selectedEntry = getLaborCostEntry(entries, month);
  const selectedDeptSum = useMemo(() => {
    const depts = selectedEntry?.departments ?? {};
    return Number(
      Object.values(depts).reduce((s, d) => s + (Number(d.amount) || 0), 0).toFixed(2),
    );
  }, [selectedEntry]);

  const inputCls = 'h-8 px-2 text-xs border border-border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-60 disabled:cursor-not-allowed';

  return (
    <div className="space-y-3">
      {/* 只读端快照兼容提示（缺字段 → 提示文员重新上传一次数据） */}
      {useSnapshot && !snapshot.laborCostMonthly && (
        <div className="text-xs bg-warning/10 text-warning border border-warning/25 rounded-md px-3 py-2">
          ⚠ 尚未同步人工成本录入数据，请文员账号执行一次「上传数据」后点击右上角「刷新」重新获取。
        </div>
      )}

      {/* 所选月份对照行：手动录入值 vs 自动核算前段总成本（并列展示，互不覆盖） */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-lg border border-border bg-card p-3">
          <div className="text-xs text-muted-foreground mb-1">{month} 人员总工资（手动录入）</div>
          {selectedEntry && (selectedDeptSum > 0 || selectedEntry.amount > 0) ? (
            <div className="flex items-baseline gap-1 flex-wrap">
              <span className="text-xl font-bold text-foreground">
                {fmtMoney(selectedDeptSum > 0 ? selectedDeptSum : selectedEntry.amount)}
              </span>
              <span className="text-xs text-muted-foreground">元</span>
              {selectedDeptSum > 0 && (
                <span className="text-2xs text-muted-foreground ml-2">（各部门录入之和）</span>
              )}
              {selectedEntry.note && <span className="text-2xs text-muted-foreground ml-2">备注：{selectedEntry.note}</span>}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">未录入</div>
          )}
        </div>
        <div className="rounded-lg border border-border bg-card p-3">
          <div className="text-xs text-muted-foreground mb-1">{month} 前段总成本（自动核算）</div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl font-bold text-foreground">{fmtMoney(frontTotal)}</span>
            <span className="text-xs text-muted-foreground">元</span>
            <span className="text-2xs text-muted-foreground ml-2">第一~三阶段计件工资合计，与手动值互相独立</span>
          </div>
        </div>
      </div>

      {/* 录入表单（编辑权把守；只读角色输入置灰）：月份 + 部门 + 金额（默认计件合计）+ 备注 */}
      {editableConfirmed ? (
        <div className="flex items-end gap-2 p-3 rounded-lg border border-border bg-card flex-wrap">
          <div className="space-y-1">
            <label htmlFor={fieldId('month')} className="text-xs text-muted-foreground">月份</label>
            <input
              id={fieldId('month')}
              type="month"
              value={formMonth}
              onChange={(e) => setFormMonth(e.target.value)}
              className={inputCls}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId('dept')} className="text-xs text-muted-foreground">部门</label>
            <select
              id={fieldId('dept')}
              value={formDept}
              onChange={(e) => setFormDept(e.target.value)}
              className={`${inputCls} w-44`}
            >
              {deptOptions.map((d) => (
                <option key={d.key} value={d.key}>{d.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId('amount')} className="text-xs text-muted-foreground">
              人员总工资（元）
              {formDept !== 'all' && formMonthWages && (
                <span className="ml-1 text-2xs text-muted-foreground">
                  默认=该部门当月计件合计 {fmtMoney(formMonthWages[formDept as StageKey] || 0)} 元
                </span>
              )}
            </label>
            <input
              id={fieldId('amount')}
              type="number"
              min={0}
              step="0.01"
              value={formAmount}
              onChange={(e) => setFormAmount(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
              placeholder="如 85000.00"
              className={`${inputCls} w-40`}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId('note')} className="text-xs text-muted-foreground">备注（可选）</label>
            <input
              id={fieldId('note')}
              type="text"
              value={formNote}
              onChange={(e) => setFormNote(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
              placeholder="口径备注"
              className={`${inputCls} w-44`}
            />
          </div>
          <button
            onClick={handleSave}
            className="h-8 px-3 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90"
          >
            {editing ? '保存修改' : '保存'}
          </button>
          {editing && (
            <button
              onClick={() => { setEditing(null); setFormAmount(''); setFormNote(''); }}
              className="h-8 px-3 text-xs rounded-md border border-border text-muted-foreground hover:bg-muted"
            >
              取消
            </button>
          )}
        </div>
      ) : (
        <div className="text-xs text-muted-foreground bg-muted/40 border border-border rounded-md px-3 py-2">
          当前角色为只读权限，人工成本录入仅展示、不可修改。
        </div>
      )}

      {/* 月度 × 部门列表 */}
      <div className="rounded-lg border border-border bg-card overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
          <Coins className="size-3.5 text-primary" />
          <span className="text-xs font-medium text-foreground">人工成本录入记录（月份 × 部门）</span>
        </div>
        {listRows.length === 0 ? (
          <div className="p-6 text-center text-sm text-muted-foreground">暂无录入记录</div>
        ) : (
          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted z-10">
                <tr className="border-b border-border">
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">月份</th>
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">部门</th>
                  <th className="px-3 py-2 text-right font-medium text-muted-foreground">人员总工资（元）</th>
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">备注</th>
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground">录入时间</th>
                  {editableConfirmed && <th className="px-3 py-2 text-center font-medium text-muted-foreground w-16">操作</th>}
                </tr>
              </thead>
              <tbody>
                {listRows.map((row, i) => {
                  const deptLabel = deptOptions.find((d) => d.key === row.dept)?.label ?? row.dept;
                  return (
                    <tr key={`${row.month}-${row.dept}`} className={`border-b border-border/40 last:border-0 ${i % 2 === 1 ? 'bg-muted/20' : ''}`}>
                      <td className={`px-3 py-1.5 ${row.month === month ? 'font-semibold text-primary' : 'text-foreground'}`}>{row.month}</td>
                      <td className="px-3 py-1.5 text-foreground">
                        {row.dept === 'all' ? (
                          <span className="text-muted-foreground">全公司（旧口径）</span>
                        ) : (
                          deptLabel
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right text-foreground tabular-nums">{fmtMoney(row.amount)}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{row.note || '--'}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">
                        {row.updatedAt ? new Date(row.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '--'}
                      </td>
                      {editableConfirmed && (
                        <td className="px-3 py-1.5 text-center">
                          <button
                            onClick={() => startEdit(row.month, row.dept)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-2xs rounded border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                            title={`修改 ${row.month} ${row.dept === 'all' ? '全公司' : deptLabel} 人员总工资`}
                          >
                            <Pencil className="size-3" />
                            修改
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
