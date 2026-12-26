/**
 * 满勤评优（2026-12-21 新增二级功能模块）
 *
 * 四个页签：
 *   1. 满勤绩效：按月列出参加满勤的员工、请假调休次数、旷工、50% 折算、应发金额，可导出。
 *   2. 优秀员工评选：按车间计分并排序（前 10 候选 / 前 5 入围 / 前 3 且 ≥80 获奖），
 *      表内可直接录入班长 / 主管（管理评议）分数，可导出。
 *   3. 绩效考核：品质与现场处罚记录、异常报备记录。
 *   4. 规则与人员归类：规则数值编辑、员工用工类型与三阶段「满勤 / 参加评优」切换。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Download, Plus, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAppData } from '@/components/Layout';
import { isEmployeeResigned } from '@/data/personnel';
import { loadStopDates, type ProductionStopStore } from '@/services/performanceSettings';
import { usePageActivation } from '@/hooks/usePageActive';
import { LOCAL_DATA_RESTORED_EVENT } from '@/services/userDataBackup';
import {
  loadHarvestGroups,
  loadStagePieceworkRecordsV2,
  type AnyStagePieceworkRecord,
} from '@/data/stagePiecework';
import { downloadStyledExcel } from '@/utils/styledStageExport';
import {
  PERF_DEDUCTION_CATEGORIES,
  PERF_DEDUCTION_CATEGORY_LABELS,
  applyLedgerPenaltyDeduction,
  loadPerfDeductions,
  normalizePerfCategory,
  removeLedgerPenaltyDeduction,
  savePerfDeductions,
  updatePerfDeductionCategory,
  updatePerfDeductionCategoryBySourceId,
  type PerfDeductionStore,
} from '@/services/perfDeduction';
import {
  DEFAULT_REWARD_RULES,
  EMPLOYMENT_TYPE_LABELS,
  REWARD_WORKSHOPS,
  computeEvalRows,
  computeFullAttendance,
  computeHarvestPersonalOutput,
  currentMonthKey,
  effectiveEmploymentType,
  employeeMonthSpan,
  loadAttendanceRewardStore,
  saveAttendanceRewardStore,
  scoreKeyOf,
  workshopMetaOf,
  workshopOfDepartment,
  type EmploymentType,
  type IAttendanceRewardRules,
  type IAttendanceRewardStore,
  type IEmployeeRewardOverride,
  type IFullAttendanceRow,
  type IQualityPenaltyRecord,
  type IAbnormalReportRecord,
  type RewardWorkshop,
} from '@/services/attendanceReward';

const TABS = [
  { key: 'full', label: '满勤绩效' },
  { key: 'eval', label: '优秀员工评选' },
  { key: 'ledger', label: '绩效考核' },
  { key: 'rules', label: '规则与人员归类' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

function cloneRules(r: IAttendanceRewardRules): IAttendanceRewardRules {
  return {
    ...r,
    rewards: { ...r.rewards },
    harvestWeights: { ...r.harvestWeights },
    workshopWeights: { ...r.workshopWeights },
  };
}

/** 数字输入框（规则 / 评议录入共用） */
function NumField({
  label,
  value,
  onChange,
  suffix,
  step,
  className,
}: {
  label: string;
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  suffix?: string;
  step?: number;
  className?: string;
}) {
  return (
    <label className={`flex items-center gap-2 text-xs ${className || ''}`}>
      <span className="text-muted-foreground shrink-0">{label}</span>
      <Input
        type="number"
        step={step ?? 1}
        value={value ?? ''}
        onChange={(e) => {
          const raw = e.target.value.trim();
          if (raw === '') {
            onChange(undefined);
            return;
          }
          const n = Number(raw);
          if (Number.isFinite(n)) onChange(n);
        }}
        className="h-8 w-24 text-xs"
      />
      {suffix && <span className="text-muted-foreground shrink-0">{suffix}</span>}
    </label>
  );
}

const TH = 'border border-border bg-muted/60 px-2 py-1.5 font-medium whitespace-nowrap';
const TD = 'border border-border px-2 py-1.5 text-center whitespace-nowrap';

function resultBadgeClass(result: string): string {
  if (result === '优秀员工') return 'bg-amber-100 text-amber-800 border-amber-300';
  if (result === '入围') return 'bg-sky-100 text-sky-800 border-sky-300';
  if (result === '候选') return 'bg-slate-100 text-slate-700 border-slate-300';
  return 'text-muted-foreground';
}

/** 绩效考核统一台账的类别（2026-12-24：历史记录可在表里手动调整类别） */
type ILedgerCategory = 'quality' | 'site' | 'abnormal' | 'history';

interface ILedgerRow {
  key: string;
  monthKey: string;
  date: string;
  category: ILedgerCategory;
  categoryLabel: string;
  target: string;
  workshop: string;
  docNo: string;
  amount?: number;
  description: string;
  removable: boolean;
  /** 可手动调整的类别选项（不传则类别固定不可改） */
  editableCategories?: ILedgerCategory[];
  /** 处罚记录行：关联的处罚记录 id */
  penaltyId?: string;
  /** 历史扣除明细行：在 perf 存储里的定位（entryIndex=null 为旧版无明细总账） */
  perfTarget?: { monthKey: string; name: string; entryIndex: number | null };
}

/** 月份键统一成 YYYY-MM（绩效考核扣除用 YYYY-M，绩效考核台账用 YYYY-MM） */
function normLedgerMonthKey(raw: string): string {
  const m = /^(\d{4})-(\d{1,2})$/.exec(String(raw ?? '').trim());
  if (!m) return String(raw ?? '').trim();
  return `${m[1]}-${m[2].padStart(2, '0')}`;
}

export default function AttendanceRewardPage() {
  const { employees, attendanceRecords } = useAppData();
  const [tab, setTab] = useState<TabKey>('full');
  const [monthKey, setMonthKey] = useState<string>(() => currentMonthKey());
  const [store, setStore] = useState<IAttendanceRewardStore>(() => loadAttendanceRewardStore());
  const [evalWorkshop, setEvalWorkshop] = useState<RewardWorkshop>('bagging');
  const [stageRecords, setStageRecords] = useState<AnyStagePieceworkRecord[]>([]);
  /** 2026-12-21：绩效考核扣除记录（与总工资「绩效考核扣除」共用同一份数据） */
  const [perfStore, setPerfStore] = useState<PerfDeductionStore>(() => loadPerfDeductions());
  /** 2026-12-23：集体停产日（其他页面修改后需要重读） */
  const [stopDates, setStopDates] = useState<ProductionStopStore>(() => loadStopDates());
  /** 2026-12-23：姓名模糊搜索（仅过滤当前页签表格显示，不影响导出与汇总） */
  const [nameQuery, setNameQuery] = useState('');

  const persist = useCallback((next: IAttendanceRewardStore) => {
    setStore(next);
    saveAttendanceRewardStore(next);
  }, []);

  const persistPerf = useCallback((next: PerfDeductionStore) => {
    setPerfStore(next);
    savePerfDeductions(next);
  }, []);

  /**
   * 2026-12-23：重读所有「存在本地存储里」的数据源。
   * 页面是 Keep-Alive 常驻的，别处（考勤 / 总工资 / 阶段计件 / 规则 / 数据还原）改完后
   * 这里不重新读一次就还是旧快照，切回来要刷新。
   */
  const reloadStageRecords = useCallback((silent = true) => {
    try {
      setStageRecords(loadStagePieceworkRecordsV2(loadHarvestGroups()));
    } catch {
      if (!silent) toast.error('读取采收计件记录失败');
    }
  }, []);

  const refreshFromStorage = useCallback(() => {
    setStore(loadAttendanceRewardStore());
    setPerfStore(loadPerfDeductions());
    setStopDates(loadStopDates());
    if (tab === 'eval') reloadStageRecords();
  }, [tab, reloadStageRecords]);

  // 切换页签 / 切回本页 / 数据还原 / 跨窗口存储变化时重新读取
  useEffect(() => {
    refreshFromStorage();
  }, [tab, evalWorkshop, refreshFromStorage]);

  usePageActivation(refreshFromStorage);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshFromStorage();
    };
    window.addEventListener(LOCAL_DATA_RESTORED_EVENT, refreshFromStorage);
    window.addEventListener('storage', refreshFromStorage);
    window.addEventListener('mogu-capacity-data-change', refreshFromStorage);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(LOCAL_DATA_RESTORED_EVENT, refreshFromStorage);
      window.removeEventListener('storage', refreshFromStorage);
      window.removeEventListener('mogu-capacity-data-change', refreshFromStorage);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshFromStorage]);

  const harvestOutput = useMemo(
    () => computeHarvestPersonalOutput(stageRecords, monthKey),
    [stageRecords, monthKey],
  );

  const fullRows = useMemo(
    () => computeFullAttendance(monthKey, employees, attendanceRecords, store, stopDates)
      // 2026-12-22：按应发金额从大到小排序（有金额的在前，0 元自动排最后）
      .sort((a, b) => b.amount - a.amount),
    [monthKey, employees, attendanceRecords, store, stopDates],
  );

  /** 2026-12-23：姓名模糊搜索（多个关键字用空格/逗号分隔，需全部命中；忽略大小写与空格） */
  const nameTokens = useMemo(() => {
    return nameQuery
      .trim()
      .toLowerCase()
      .split(/[\s,，、]+/)
      .filter(Boolean);
  }, [nameQuery]);

  const matchName = useCallback((name: string | undefined) => {
    if (nameTokens.length === 0) return true;
    const s = String(name ?? '').toLowerCase().replace(/\s+/g, '');
    return nameTokens.every((t) => s.includes(t));
  }, [nameTokens]);

  const visibleFullRows = useMemo(
    () => (nameTokens.length === 0 ? fullRows : fullRows.filter((r) => matchName(r.name))),
    [fullRows, nameTokens.length, matchName],
  );

  const evalRows = useMemo(
    () => computeEvalRows(evalWorkshop, monthKey, employees, attendanceRecords, store, stopDates, harvestOutput, perfStore),
    [evalWorkshop, monthKey, employees, attendanceRecords, store, stopDates, harvestOutput, perfStore],
  );

  const visibleEvalRows = useMemo(
    () => (nameTokens.length === 0 ? evalRows : evalRows.filter((r) => matchName(r.name))),
    [evalRows, nameTokens.length, matchName],
  );

  const fullSummary = useMemo(() => {
    const total = fullRows.reduce((s, r) => s + r.amount, 0);
    const fullCount = fullRows.filter((r) => r.amount > 0).length;
    const proratedCount = fullRows.filter((r) => r.prorated).length;
    const absentCount = fullRows.filter((r) => r.absentDays > 0).length;
    return { count: fullRows.length, total, fullCount, proratedCount, absentCount };
  }, [fullRows]);

  const evalSummary = useMemo(() => {
    const winners = evalRows.filter((r) => r.result === '优秀员工');
    const shortlisted = evalRows.filter((r) => r.result === '入围');
    const candidates = evalRows.filter((r) => r.result === '候选');
    return {
      count: evalRows.length,
      winnerCount: winners.length,
      shortlistCount: shortlisted.length,
      candidateCount: candidates.length,
      rewardTotal: winners.reduce((s, r) => s + r.reward, 0),
    };
  }, [evalRows]);

  // ==================== 导出 ====================

  const exportFull = useCallback(async () => {
    if (fullRows.length === 0) {
      toast.info('当月没有满勤人员数据');
      return;
    }
    const header = ['序号', '姓名', '车间', '岗位', '用工类型', '请假调休(次)', '旷工(天)', '50%折算', '基准(元)', '扣减(元)', '应发(元)', '说明'];
    const data: (string | number)[][] = [
      [`${monthKey} 满勤绩效台账`],
      header,
      ...fullRows.map((r: IFullAttendanceRow, i) => [
        i + 1,
        r.name,
        r.workshopLabel,
        r.position,
        EMPLOYMENT_TYPE_LABELS[r.employmentType],
        r.leaveTimes,
        r.absentDays,
        r.prorated ? '是' : '',
        r.baseAmount,
        r.deductAmount,
        r.amount,
        r.note,
      ]),
      ['合计', '', '', '', '', '', '', '', '', '', fullSummary.total, `${fullRows.length} 人`],
    ];
    try {
      await downloadStyledExcel({
        fileName: `满勤绩效_${monthKey}.xlsx`,
        sheetName: '满勤绩效',
        data,
        columns: [
          { width: 6 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 14 },
          { width: 14 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 },
          { width: 10 }, { width: 40 },
        ],
        freeze: { xSplit: 0, ySplit: 2 },
        titleRowIndices: [0],
        headerRowIndices: [1],
        totalRowIndices: [data.length - 1],
      });
    } catch {
      toast.error('导出失败');
    }
  }, [fullRows, fullSummary.total, monthKey]);

  const exportEval = useCallback(async () => {
    if (evalRows.length === 0) {
      toast.info('当前车间当月没有参评人员');
      return;
    }
    const meta = workshopMetaOf(evalWorkshop);
    const isHarvest = evalWorkshop === 'harvest';
    const header = isHarvest
      ? ['排名', '姓名', '岗位', '出勤分', '品质与现场分', '采收效率分', '平时表现分', '总分', '管理评议(原始)', '结果', '奖励(元)', '备注']
      : ['排名', '姓名', '岗位', '出勤分', '异常报备分', '平时表现分', '总分', '班长评议(原始)', '主管评议(原始)', '结果', '奖励(元)', '备注'];
    const data: (string | number)[][] = [
      [`${monthKey} ${meta.label} 优秀员工评选`],
      header,
      ...evalRows.map((r) => isHarvest
        ? [
            r.rank, r.name, r.position, r.attendanceScore, r.qualitySiteScore, r.efficiencyScore,
            r.presentationScore, r.total, r.managerRaw ?? '', r.result, r.reward, r.note,
          ]
        : [
            r.rank, r.name, r.position, r.attendanceScore, r.abnormalScore,
            r.presentationScore, r.total, r.leaderRaw ?? '', r.managerRaw ?? '', r.result, r.reward, r.note,
          ]),
    ];
    try {
      await downloadStyledExcel({
        fileName: `优秀员工评选_${meta.label}_${monthKey}.xlsx`,
        sheetName: meta.label,
        data,
        columns: header.map((_, i) => ({ width: i === header.length - 1 ? 36 : 12 })),
        freeze: { xSplit: 0, ySplit: 2 },
        titleRowIndices: [0],
        headerRowIndices: [1],
      });
    } catch {
      toast.error('导出失败');
    }
  }, [evalRows, evalWorkshop, monthKey]);

  // 2026-12-22：月份选择从页签顶部挪到每个页签内部，各自放一个
  // 2026-12-23：每个页签统一加「姓名模糊搜索」（只看当前页签、当前月份的表格显示）
  const monthPicker = (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground">月份</span>
        <Input
          type="month"
          value={monthKey}
          onChange={(e) => setMonthKey(e.target.value || currentMonthKey())}
          className="h-8 w-36 text-xs"
        />
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={nameQuery}
          onChange={(e) => setNameQuery(e.target.value)}
          placeholder="姓名模糊搜索（空格分隔多人）"
          className="h-8 w-56 pl-7 pr-7 text-xs"
        />
        {nameQuery && (
          <button
            type="button"
            onClick={() => setNameQuery('')}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            aria-label="清空姓名搜索"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
    </div>
  );

  // ==================== 页签一：满勤绩效 ====================

  // 2026-12-22：各页签上方内容固定，仅表格区域纵向滚动（表头 sticky 固定）
  const fullTab = (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {monthPicker}
      <div className="flex shrink-0 flex-wrap gap-3 text-xs">
        <SummaryCard label="参加满勤人数" value={`${fullSummary.count} 人`} />
        <SummaryCard label="满勤应发合计" value={`${fullSummary.total} 元`} />
        <SummaryCard label="有满勤金额" value={`${fullSummary.fullCount} 人`} />
        <SummaryCard label="按 50% 折算" value={`${fullSummary.proratedCount} 人`} />
        <SummaryCard label="有旷工归零" value={`${fullSummary.absentCount} 人`} />
      </div>
      <div className="shrink-0 text-xs text-muted-foreground">
        口径：请假 / 调休按「次」统计（半天 0.5 次，已剔除集体停产日）；有旷工记录满勤直接为 0；
        满勤基准 {store.rules.fullBase} 元，每次扣 {store.rules.fullDeductPerTime} 元，累计达到 {store.rules.fullZeroAtTimes} 次归零；
        月底离职、月中入职按 {Math.round(store.rules.fullProrateRate * 100)}% 折算。
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className={TH}>序号</th>
              <th className={TH}>姓名</th>
              <th className={TH}>车间</th>
              <th className={TH}>岗位</th>
              <th className={TH}>用工类型</th>
              <th className={TH}>请假调休(次)</th>
              <th className={TH}>旷工(天)</th>
              <th className={TH}>50%折算</th>
              <th className={TH}>基准(元)</th>
              <th className={TH}>扣减(元)</th>
              <th className={TH}>应发(元)</th>
              <th className={TH}>说明</th>
            </tr>
          </thead>
          <tbody>
            {visibleFullRows.length === 0 ? (
              <tr>
                <td className={TD} colSpan={12}>
                  <span className="text-muted-foreground">
                    {fullRows.length === 0 ? '当月没有参加满勤的人员' : '没有匹配的姓名'}
                  </span>
                </td>
              </tr>
            ) : visibleFullRows.map((r, i) => (
              <tr key={r.employeeId} className={r.amount === 0 ? 'bg-muted/30' : ''}>
                <td className={TD}>{i + 1}</td>
                <td className={TD}>{r.name}</td>
                <td className={TD}>{r.workshopLabel}</td>
                <td className={TD}>{r.position}</td>
                <td className={TD}>{EMPLOYMENT_TYPE_LABELS[r.employmentType]}</td>
                <td className={TD}>{r.leaveTimes}</td>
                <td className={TD}>{r.absentDays > 0 ? <span className="text-destructive font-medium">{r.absentDays}</span> : ''}</td>
                <td className={TD}>{r.prorated ? '是' : ''}</td>
                <td className={TD}>{r.baseAmount}</td>
                <td className={TD}>{r.deductAmount || ''}</td>
                <td className={`${TD} font-medium ${r.amount > 0 ? 'text-emerald-700' : ''}`}>{r.amount}</td>
                <td className={`${TD} text-left`}>{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  // ==================== 页签二：优秀员工评选 ====================

  const setEvalScore = useCallback(
    (employeeId: string, field: 'leader' | 'manager', raw: string) => {
      const key = scoreKeyOf(monthKey, employeeId);
      const nextScores = { ...store.scores };
      const entry = { ...(nextScores[key] || {}) };
      if (raw.trim() === '') {
        delete entry[field];
      } else {
        const n = Number(raw);
        if (!Number.isFinite(n)) return;
        entry[field] = Math.max(0, Math.min(100, n));
      }
      if (Object.keys(entry).length) nextScores[key] = entry;
      else delete nextScores[key];
      persist({ ...store, scores: nextScores });
    },
    [monthKey, store, persist],
  );

  const isHarvest = evalWorkshop === 'harvest';
  const evalMeta = workshopMetaOf(evalWorkshop);

  const evalTab = (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {monthPicker}
      <div className="flex shrink-0 items-center gap-1.5 flex-wrap">
        {REWARD_WORKSHOPS.map((w) => (
          <Button
            key={w.key}
            size="sm"
            variant={evalWorkshop === w.key ? 'default' : 'outline'}
            onClick={() => setEvalWorkshop(w.key)}
          >
            {w.label}
          </Button>
        ))}
      </div>
      <div className="flex shrink-0 flex-wrap gap-3 text-xs">
        <SummaryCard label="参评人数" value={`${evalSummary.count} 人`} />
        <SummaryCard label={`候选（前 ${store.rules.candidateCount}）`} value={`${evalSummary.candidateCount} 人`} />
        <SummaryCard label={`入围（前 ${store.rules.shortlistCount}）`} value={`${evalSummary.shortlistCount} 人`} />
        <SummaryCard label={`获奖（前 ${store.rules.winnerCount} 且 ≥ ${store.rules.evalThreshold} 分）`} value={`${evalSummary.winnerCount} 人`} />
        <SummaryCard label="奖励合计" value={`${evalSummary.rewardTotal} 元`} />
      </div>
      <div className="shrink-0 text-xs text-muted-foreground">
        {isHarvest
          ? `采收车间评分：品质与现场 ${store.rules.harvestWeights.qualitySite} 分（当月有品质 / 现场处罚记录即 0 分，含绩效考核台账里归类为「品质处罚 / 现场处罚」的记录）+ 采收效率 ${store.rules.harvestWeights.efficiency} 分（个人月产量前 ${store.rules.efficiencyRankCount} 名得满分）+ 出勤 ${store.rules.harvestWeights.attendance} 分（每次请假/调休扣 ${store.rules.attendanceDeductPerTime} 分，旷工归零）+ 平时表现 ${store.rules.harvestWeights.presentation} 分（管理评议百分制 × ${store.rules.harvestWeights.presentation}%）。`
          : `装袋 / 接种 / 搔菌（参加评优者）评分：异常报备 ${store.rules.workshopWeights.abnormal} 分（每条异常记录全车间扣 ${store.rules.abnormalDeductPerTime} 分）+ 出勤 ${store.rules.workshopWeights.attendance} 分（每次请假/调休扣 ${store.rules.attendanceDeductPerTime} 分，旷工归零）+ 平时表现 ${store.rules.workshopWeights.presentationLeader + store.rules.workshopWeights.presentationManager} 分（班长评议 × ${store.rules.workshopWeights.presentationLeader}% + 主管评议 × ${store.rules.workshopWeights.presentationManager}%）。`}
        {' '}奖励固定为 {store.rules.rewards[evalWorkshop]} 元 / 人，不按名次分摊。评议分数直接在表格里录入（百分制）。
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10">
            <tr>
              <th className={TH}>排名</th>
              <th className={TH}>姓名</th>
              <th className={TH}>岗位</th>
              <th className={TH}>出勤分</th>
              {isHarvest ? (
                <>
                  <th className={TH}>品质与现场分</th>
                  <th className={TH}>采收效率分</th>
                  <th className={TH}>个人月产量</th>
                  <th className={TH}>平时表现分</th>
                  <th className={TH}>管理评议<br />(百分制)</th>
                </>
              ) : (
                <>
                  <th className={TH}>异常报备分</th>
                  <th className={TH}>平时表现分</th>
                  <th className={TH}>班长评议<br />(百分制)</th>
                  <th className={TH}>主管评议<br />(百分制)</th>
                </>
              )}
              <th className={TH}>总分</th>
              <th className={TH}>结果</th>
              <th className={TH}>奖励(元)</th>
              <th className={TH}>备注</th>
            </tr>
          </thead>
          <tbody>
            {visibleEvalRows.length === 0 ? (
              <tr>
                <td className={TD} colSpan={isHarvest ? 14 : 13}>
                  <span className="text-muted-foreground">
                    {evalRows.length === 0
                      ? `当月「${evalMeta.label}」没有参加优秀员工评选的人员（搔菌车间默认走满勤，可在「规则与人员归类」里切换）`
                      : '没有匹配的姓名'}
                  </span>
                </td>
              </tr>
            ) : visibleEvalRows.map((r) => (
              <tr key={r.employeeId} className={r.result === '优秀员工' ? 'bg-amber-50' : ''}>
                <td className={`${TD} font-medium`}>{r.rank}</td>
                <td className={TD}>{r.name}</td>
                <td className={TD}>{r.position}</td>
                <td className={TD}>{r.attendanceScore}</td>
                {isHarvest ? (
                  <>
                    <td className={TD}>{r.qualitySiteScore}</td>
                    <td className={TD}>{r.efficiencyScore}{r.efficiencyRank != null ? `（第${r.efficiencyRank}名）` : ''}</td>
                    <td className={TD}>{r.harvestOutput}</td>
                    <td className={TD}>{r.presentationScore}</td>
                    <td className={TD}>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={r.managerRaw ?? ''}
                        onChange={(e) => setEvalScore(r.employeeId, 'manager', e.target.value)}
                        className="h-7 w-20 text-xs text-center mx-auto"
                        placeholder="0-100"
                      />
                    </td>
                  </>
                ) : (
                  <>
                    <td className={TD}>{r.abnormalScore}</td>
                    <td className={TD}>{r.presentationScore}</td>
                    <td className={TD}>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={r.leaderRaw ?? ''}
                        onChange={(e) => setEvalScore(r.employeeId, 'leader', e.target.value)}
                        className="h-7 w-20 text-xs text-center mx-auto"
                        placeholder="0-100"
                      />
                    </td>
                    <td className={TD}>
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={r.managerRaw ?? ''}
                        onChange={(e) => setEvalScore(r.employeeId, 'manager', e.target.value)}
                        className="h-7 w-20 text-xs text-center mx-auto"
                        placeholder="0-100"
                      />
                    </td>
                  </>
                )}
                <td className={`${TD} font-semibold`}>{r.total}</td>
                <td className={TD}>
                  <span className={`inline-block rounded border px-1.5 py-0.5 ${resultBadgeClass(r.result)}`}>{r.result}</span>
                </td>
                <td className={`${TD} ${r.reward > 0 ? 'text-amber-700 font-medium' : ''}`}>{r.reward || ''}</td>
                <td className={`${TD} text-left`}>{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  // ==================== 页签三：绩效考核 ====================

  const workspaceEmployees = useMemo(() => {
    return employees
      .filter((e) => workshopOfDepartment(e.department))
      .slice()
      .sort((a, b) => {
        const wa = REWARD_WORKSHOPS.findIndex((w) => w.key === workshopOfDepartment(a.department));
        const wb = REWARD_WORKSHOPS.findIndex((w) => w.key === workshopOfDepartment(b.department));
        if (wa !== wb) return wa - wb;
        return (a.name || '').localeCompare(b.name || '', 'zh-CN');
      });
  }, [employees]);

  /** 绩效考核统一表行（品质/现场处罚、异常报备、历史绩效考核扣除） */
  const ledgerRows = useMemo(() => {
    const rows: ILedgerRow[] = [];
    for (const p of store.penalties) {
      const emp = employees.find((x) => x.id === p.employeeId);
      const ws = emp ? workshopOfDepartment(emp.department) : null;
      rows.push({
        key: `p-${p.id}`,
        monthKey: normLedgerMonthKey(p.monthKey),
        date: p.date,
        category: p.category,
        categoryLabel: PERF_DEDUCTION_CATEGORY_LABELS[p.category],
        target: emp?.name || p.employeeId,
        workshop: ws ? workshopMetaOf(ws).label : '',
        docNo: p.docNo,
        amount: p.amount,
        description: p.reason,
        removable: true,
        editableCategories: ['quality', 'site'],
        penaltyId: p.id,
      });
    }
    for (const r of store.abnormalReports) {
      rows.push({
        key: `a-${r.id}`,
        monthKey: normLedgerMonthKey(r.monthKey),
        date: r.date,
        category: 'abnormal',
        categoryLabel: PERF_DEDUCTION_CATEGORY_LABELS.abnormal,
        target: workshopMetaOf(r.workshop).label,
        workshop: workshopMetaOf(r.workshop).label,
        docNo: '',
        description: r.description,
        removable: true,
      });
    }
    // 历史绩效考核扣除记录：已由处罚记录联动的明细不重复展示
    for (const [mk, byName] of Object.entries(perfStore)) {
      for (const [name, p] of Object.entries(byName)) {
        const entries = Array.isArray(p.entries) ? p.entries : [];
        if (entries.length === 0 && p.total > 0) {
          const cat = normalizePerfCategory(p.category) ?? 'history';
          rows.push({
            key: `h-${mk}-${name}-0`,
            monthKey: normLedgerMonthKey(mk),
            date: '',
            category: cat,
            categoryLabel: PERF_DEDUCTION_CATEGORY_LABELS[cat],
            target: name,
            workshop: '',
            docNo: '',
            amount: p.total,
            description: '',
            removable: false,
            editableCategories: PERF_DEDUCTION_CATEGORIES,
            perfTarget: { monthKey: mk, name, entryIndex: null },
          });
          continue;
        }
        entries.forEach((e, i) => {
          if (e.sourceId) return;
          const cat = normalizePerfCategory(e.category) ?? 'history';
          rows.push({
            key: `h-${mk}-${name}-${i}`,
            monthKey: normLedgerMonthKey(mk),
            date: e.date || '',
            category: cat,
            categoryLabel: PERF_DEDUCTION_CATEGORY_LABELS[cat],
            target: name,
            workshop: '',
            docNo: '',
            amount: e.amount,
            description: (e.reason || '').trim(),
            removable: false,
            editableCategories: PERF_DEDUCTION_CATEGORIES,
            perfTarget: { monthKey: mk, name, entryIndex: i },
          });
        });
      }
    }
    // 2026-12-22：按金额从大到小排序（无金额的排最后），金额相同按日期倒序
    rows.sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)
      || (b.date || '').localeCompare(a.date || '')
      || a.categoryLabel.localeCompare(b.categoryLabel, 'zh'));
    return rows;
  }, [store.penalties, store.abnormalReports, perfStore, employees]);

  /** 绩效考核台账月份筛选：默认全部月份，可筛选任意月份预览 */
  const [ledgerMonthFilter, setLedgerMonthFilter] = useState<'all' | string>('all');
  const ledgerMonthOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of ledgerRows) {
      if (r.monthKey) set.add(r.monthKey);
    }
    if (monthKey) set.add(normLedgerMonthKey(monthKey));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [ledgerRows, monthKey]);
  const visibleLedgerRows = useMemo(
    () => (ledgerMonthFilter === 'all'
      ? ledgerRows
      : ledgerRows.filter((r) => r.monthKey === ledgerMonthFilter)),
    [ledgerRows, ledgerMonthFilter],
  );
  /** 2026-12-23：再按姓名模糊搜索过滤（异常报备行按车间名，不匹配姓名会被搜掉） */
  const searchedLedgerRows = useMemo(
    () => (nameTokens.length === 0
      ? visibleLedgerRows
      : visibleLedgerRows.filter((r) => matchName(r.target))),
    [visibleLedgerRows, nameTokens.length, matchName],
  );
  const ledgerAmountTotal = useMemo(
    () => searchedLedgerRows.reduce((s, r) => s + (r.amount ?? 0), 0),
    [searchedLedgerRows],
  );

  const [penaltyForm, setPenaltyForm] = useState<{
    employeeId: string; date: string; category: 'quality' | 'site'; docNo: string; reason: string; amount: string;
  }>(() => ({ employeeId: '', date: '', category: 'quality', docNo: '', reason: '', amount: '' }));

  /** 2026-12-22：员工选择模糊检索关键字（辅助原生下拉，候选点击/回车即选中） */
  const [penaltyEmpQuery, setPenaltyEmpQuery] = useState('');
  const penaltyEmpMatches = useMemo(() => {
    const q = penaltyEmpQuery.trim();
    if (!q) return [];
    return workspaceEmployees
      .filter((e) => {
        const name = (e.name || '').trim();
        return !!name && (name.includes(q) || q.includes(name));
      })
      .slice(0, 12);
  }, [workspaceEmployees, penaltyEmpQuery]);

  const [abnormalForm, setAbnormalForm] = useState<{
    workshop: RewardWorkshop; date: string; description: string;
  }>(() => ({ workshop: 'bagging', date: '', description: '' }));

  const addPenalty = useCallback(() => {
    if (!penaltyForm.employeeId) {
      toast.info('请先选择员工');
      return;
    }
    const rawAmount = penaltyForm.amount.trim();
    const amountNum = rawAmount === '' ? 0 : Number(rawAmount);
    if (rawAmount !== '' && (!Number.isFinite(amountNum) || amountNum < 0)) {
      toast.error('请输入有效的处罚金额');
      return;
    }
    const amount = amountNum > 0 ? Number(amountNum.toFixed(2)) : 0;
    const recDate = penaltyForm.date || `${monthKey}-01`;
    const rec: IQualityPenaltyRecord = {
      id: `qp-${Date.now()}`,
      monthKey,
      employeeId: penaltyForm.employeeId,
      date: recDate,
      category: penaltyForm.category,
      docNo: penaltyForm.docNo.trim(),
      reason: penaltyForm.reason.trim(),
      ...(amount > 0 ? { amount } : {}),
    };
    persist({ ...store, penalties: [...store.penalties, rec] });
    // 2026-12-21：填了金额 → 同步计入总工资「绩效考核扣除（元）」
    if (amount > 0) {
      const emp = employees.find((x) => x.id === rec.employeeId);
      const empName = (emp?.name || '').trim();
      if (empName) {
        persistPerf(applyLedgerPenaltyDeduction(perfStore, {
          penaltyId: rec.id,
          date: recDate,
          name: empName,
          amount,
          reason: rec.reason,
          category: rec.category,
        }));
        toast.success(`已添加处罚记录，并计入绩效考核扣除 ${amount.toFixed(2)} 元`);
      } else {
        toast.success('已添加处罚记录');
      }
    } else {
      toast.success('已添加处罚记录');
    }
    setPenaltyForm({ employeeId: penaltyForm.employeeId, date: '', category: 'quality', docNo: '', reason: '', amount: '' });
  }, [penaltyForm, monthKey, store, persist, employees, perfStore, persistPerf]);

  const removePenalty = useCallback((id: string) => {
    persist({ ...store, penalties: store.penalties.filter((p) => p.id !== id) });
    // 同步撤回该处罚联动生成的绩效考核扣除明细
    persistPerf(removeLedgerPenaltyDeduction(perfStore, id));
  }, [store, persist, perfStore, persistPerf]);

  const addAbnormal = useCallback(() => {
    if (!abnormalForm.description.trim()) {
      toast.info('请填写异常情况说明');
      return;
    }
    const rec: IAbnormalReportRecord = {
      id: `ab-${Date.now()}`,
      monthKey,
      workshop: abnormalForm.workshop,
      date: abnormalForm.date || `${monthKey}-01`,
      description: abnormalForm.description.trim(),
    };
    persist({ ...store, abnormalReports: [...store.abnormalReports, rec] });
    setAbnormalForm({ workshop: abnormalForm.workshop, date: '', description: '' });
    toast.success('已添加异常报备记录');
  }, [abnormalForm, monthKey, store, persist]);

  const removeAbnormal = useCallback((id: string) => {
    persist({ ...store, abnormalReports: store.abnormalReports.filter((r) => r.id !== id) });
  }, [store, persist]);

  /** 2026-12-24：统一台账里手动调整类别（历史记录 / 处罚记录） */
  const changeLedgerCategory = useCallback((row: ILedgerRow, nextCategory: ILedgerCategory) => {
    const cat = normalizePerfCategory(nextCategory);
    if (!cat || !row.editableCategories?.includes(cat)) return;
    if (row.penaltyId) {
      if (cat !== 'quality' && cat !== 'site') return;
      persist({
        ...store,
        penalties: store.penalties.map((p) => (p.id === row.penaltyId ? { ...p, category: cat } : p)),
      });
      const nextPerf = updatePerfDeductionCategoryBySourceId(perfStore, row.penaltyId, cat);
      if (nextPerf !== perfStore) persistPerf(nextPerf);
      toast.success(`类别已调整为「${PERF_DEDUCTION_CATEGORY_LABELS[cat]}」`);
      return;
    }
    if (row.perfTarget) {
      const res = updatePerfDeductionCategory(perfStore, row.perfTarget, cat);
      if (!res.ok) {
        toast.error(res.error || '调整类别失败');
        return;
      }
      persistPerf(res.store);
      toast.success(`类别已调整为「${PERF_DEDUCTION_CATEGORY_LABELS[cat]}」`);
    }
  }, [store, persist, perfStore, persistPerf]);

  const ledgerTab = (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {monthPicker}
      <section className="shrink-0 rounded-md border border-border p-3 space-y-3">
        <div className="text-sm font-medium">绩效考核录入</div>
        <div className="text-xs text-muted-foreground">
          品质 / 现场处罚：当月采收员工任意一条记录，「品质与现场」维度得 0 分；<span className="text-foreground">填写了处罚金额的，会同步计入总工资「绩效考核扣除（元）」</span>。
          异常报备：对应车间参加评优的员工统一扣 {store.rules.abnormalDeductPerTime} 分（「异常报备」维度 {store.rules.workshopWeights.abnormal} 分，最低 0 分）。
        </div>
        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">品质与现场处罚记录（采收车间）</div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={penaltyEmpQuery}
                onChange={(e) => setPenaltyEmpQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && penaltyEmpMatches.length > 0) {
                    e.preventDefault();
                    setPenaltyForm((prev) => ({ ...prev, employeeId: penaltyEmpMatches[0].id }));
                    setPenaltyEmpQuery('');
                  }
                }}
                placeholder="模糊检索员工姓名"
                className="h-8 w-40 pl-7 text-xs"
              />
              {penaltyEmpQuery.trim() && (
                <div className="absolute left-0 top-full z-30 mt-1 max-h-56 w-64 overflow-auto rounded-md border border-border bg-popover p-1 shadow-md">
                  {penaltyEmpMatches.length === 0 ? (
                    <div className="px-2 py-1 text-xs text-muted-foreground">未找到匹配员工</div>
                  ) : (
                    penaltyEmpMatches.map((e) => (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => {
                          setPenaltyForm((prev) => ({ ...prev, employeeId: e.id }));
                          setPenaltyEmpQuery('');
                        }}
                        className={`block w-full rounded px-2 py-1 text-left text-xs hover:bg-muted ${
                          penaltyForm.employeeId === e.id ? 'bg-muted font-medium' : ''
                        }`}
                      >
                        {e.name}（{workshopMetaOf(workshopOfDepartment(e.department) as RewardWorkshop).label}）
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
            <select
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              value={penaltyForm.employeeId}
              onChange={(e) => {
                setPenaltyForm({ ...penaltyForm, employeeId: e.target.value });
                setPenaltyEmpQuery('');
              }}
            >
              <option value="">选择员工</option>
              {workspaceEmployees.map((e) => (
                <option key={e.id} value={e.id}>{e.name}（{workshopMetaOf(workshopOfDepartment(e.department) as RewardWorkshop).label}）</option>
              ))}
            </select>
            <Input
              type="date"
              value={penaltyForm.date}
              onChange={(e) => setPenaltyForm({ ...penaltyForm, date: e.target.value })}
              className="h-8 w-36 text-xs"
            />
            <select
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              value={penaltyForm.category}
              onChange={(e) => setPenaltyForm({ ...penaltyForm, category: e.target.value === 'site' ? 'site' : 'quality' })}
            >
              <option value="quality">品质处罚</option>
              <option value="site">现场处罚</option>
            </select>
            <Input
              placeholder="单据编号"
              value={penaltyForm.docNo}
              onChange={(e) => setPenaltyForm({ ...penaltyForm, docNo: e.target.value })}
              className="h-8 w-32 text-xs"
            />
            <Input
              type="number"
              min="0"
              step="0.01"
              placeholder="处罚金额（元，可选）"
              value={penaltyForm.amount}
              onChange={(e) => setPenaltyForm({ ...penaltyForm, amount: e.target.value })}
              className="h-8 w-36 text-xs"
            />
            <Input
              placeholder="处罚原因"
              value={penaltyForm.reason}
              onChange={(e) => setPenaltyForm({ ...penaltyForm, reason: e.target.value })}
              className="h-8 flex-1 min-w-40 text-xs"
            />
            <Button size="sm" onClick={addPenalty} className="h-8 text-xs">
              <Plus className="size-3.5 mr-1" />添加
            </Button>
          </div>
        </div>
        <div className="space-y-1 border-t border-border pt-2">
          <div className="text-xs font-medium text-muted-foreground">异常报备记录（装袋 / 接种 / 搔菌）</div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              value={abnormalForm.workshop}
              onChange={(e) => setAbnormalForm({ ...abnormalForm, workshop: e.target.value as RewardWorkshop })}
            >
              {REWARD_WORKSHOPS.filter((w) => w.key !== 'harvest').map((w) => (
                <option key={w.key} value={w.key}>{w.label}</option>
              ))}
            </select>
            <Input
              type="date"
              value={abnormalForm.date}
              onChange={(e) => setAbnormalForm({ ...abnormalForm, date: e.target.value })}
              className="h-8 w-36 text-xs"
            />
            <Input
              placeholder="异常情况说明"
              value={abnormalForm.description}
              onChange={(e) => setAbnormalForm({ ...abnormalForm, description: e.target.value })}
              className="h-8 flex-1 min-w-48 text-xs"
            />
            <Button size="sm" onClick={addAbnormal} className="h-8 text-xs">
              <Plus className="size-3.5 mr-1" />添加
            </Button>
          </div>
        </div>
      </section>

      <section className="flex min-h-0 flex-1 flex-col gap-2 rounded-md border border-border p-3">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-medium">绩效考核明细（统一制表）</div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">
              共 {searchedLedgerRows.length} 条，金额合计 {ledgerAmountTotal.toFixed(2)} 元
            </span>
            <select
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              value={ledgerMonthFilter}
              onChange={(e) => setLedgerMonthFilter(e.target.value)}
            >
              <option value="all">全部月份</option>
              {ledgerMonthOptions.map((m) => (
                <option key={m} value={m}>{m.replace(/^(\d{4})-(\d{2})$/, '$1年$2月')}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="shrink-0 text-xs text-muted-foreground">
          品质处罚、现场处罚、异常报备与历史抽查的绩效考核扣除记录统一在此表展示；「历史记录」为以前录入的绩效考核扣除，不可在此删除。
          类别可在表格里下拉手动调整（历史记录与处罚记录均可改；总工资录入的类别也会同步到这里）。
        </div>
        <div className="min-h-0 flex-1 overflow-auto rounded border border-border">
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className={TH}>日期</th>
                <th className={TH}>类别</th>
                <th className={TH}>员工 / 车间</th>
                <th className={TH}>单据编号</th>
                <th className={TH}>金额（元）</th>
                <th className={TH}>原因 / 说明</th>
                <th className={TH}>操作</th>
              </tr>
            </thead>
            <tbody>
              {searchedLedgerRows.length === 0 ? (
                <tr>
                  <td className={TD} colSpan={7}>
                    <span className="text-muted-foreground">
                      {visibleLedgerRows.length === 0 ? '暂无绩效考核记录' : '没有匹配的姓名'}
                    </span>
                  </td>
                </tr>
              ) : searchedLedgerRows.map((row) => (
                <tr key={row.key}>
                  <td className={TD}>{row.date || '—'}</td>
                  <td className={TD}>
                    {row.editableCategories ? (
                      <select
                        value={row.category}
                        onChange={(e) => changeLedgerCategory(row, normalizePerfCategory(e.target.value) ?? row.category)}
                        className="h-7 rounded-md border border-input bg-background px-1.5 text-xs"
                        title="手动调整类别"
                      >
                        {row.editableCategories.map((c) => (
                          <option key={c} value={c}>{PERF_DEDUCTION_CATEGORY_LABELS[c]}</option>
                        ))}
                      </select>
                    ) : row.categoryLabel}
                  </td>
                  <td className={TD}>
                    {row.category === 'abnormal'
                      ? row.target
                      : `${row.target}${row.workshop ? `（${row.workshop}）` : ''}`}
                  </td>
                  <td className={TD}>{row.docNo || '—'}</td>
                  <td className={TD}>{row.amount != null && row.amount > 0 ? row.amount.toFixed(2) : '—'}</td>
                  <td className={`${TD} text-left`}>{row.description || '—'}</td>
                  <td className={TD}>
                    {row.removable ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          if (row.category === 'abnormal') removeAbnormal(row.key.slice(2));
                          else removePenalty(row.key.slice(2));
                        }}
                        className="h-7 px-2 text-destructive"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );

  // ==================== 页签四：规则与人员归类 ====================

  const [rulesDraft, setRulesDraft] = useState<IAttendanceRewardRules>(() => cloneRules(store.rules));
  useEffect(() => {
    setRulesDraft(cloneRules(store.rules));
  }, [store.rules]);

  const saveRules = useCallback(() => {
    persist({ ...store, rules: cloneRules(rulesDraft) });
    toast.success('规则已保存');
  }, [store, rulesDraft, persist]);

  const resetRules = useCallback(() => {
    setRulesDraft(cloneRules(DEFAULT_REWARD_RULES));
    toast.info('已恢复默认值，点击「保存规则」后生效');
  }, []);

  const monthEmployees = useMemo(() => {
    return workspaceEmployees.filter((e) => employeeMonthSpan(e, monthKey).active);
  }, [workspaceEmployees, monthKey]);

  // 2026-12-21：「人员归类」仅列出在职员工（已离职员工不再显示、不可维护归类）
  const activeClassifyEmployees = useMemo(
    () => monthEmployees.filter((e) => !isEmployeeResigned(e)),
    [monthEmployees],
  );

  const visibleClassifyEmployees = useMemo(
    () => (nameTokens.length === 0
      ? activeClassifyEmployees
      : activeClassifyEmployees.filter((e) => matchName(e.name))),
    [activeClassifyEmployees, nameTokens.length, matchName],
  );

  const updateOverride = useCallback((employeeId: string, patch: Partial<IEmployeeRewardOverride>, removeKeys: (keyof IEmployeeRewardOverride)[] = []) => {
    const nextOverrides = { ...store.overrides };
    const entry: IEmployeeRewardOverride = { ...(nextOverrides[employeeId] || {}), ...patch };
    for (const k of removeKeys) delete entry[k];
    if (Object.keys(entry).length) nextOverrides[employeeId] = entry;
    else delete nextOverrides[employeeId];
    persist({ ...store, overrides: nextOverrides });
  }, [store, persist]);

  const rulesTab = (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {monthPicker}
      <section className="shrink-0 rounded-md border border-border p-3 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-sm font-medium">规则数值</div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={resetRules} className="h-8 text-xs">恢复默认</Button>
            <Button size="sm" onClick={saveRules} className="h-8 text-xs">保存规则</Button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <NumField label="满勤基准" value={rulesDraft.fullBase} onChange={(v) => setRulesDraft({ ...rulesDraft, fullBase: v ?? 0 })} suffix="元" />
          <NumField label="满勤每次扣" value={rulesDraft.fullDeductPerTime} onChange={(v) => setRulesDraft({ ...rulesDraft, fullDeductPerTime: v ?? 0 })} suffix="元" />
          <NumField label="累计达到归零" value={rulesDraft.fullZeroAtTimes} onChange={(v) => setRulesDraft({ ...rulesDraft, fullZeroAtTimes: v ?? 1 })} suffix="次" />
          <NumField label="离职/入职折算" value={rulesDraft.fullProrateRate} onChange={(v) => setRulesDraft({ ...rulesDraft, fullProrateRate: v ?? 0.5 })} suffix="比例" step={0.05} />
          <NumField label="评优每次请假扣" value={rulesDraft.attendanceDeductPerTime} onChange={(v) => setRulesDraft({ ...rulesDraft, attendanceDeductPerTime: v ?? 0 })} suffix="分" />
          <NumField label="获奖最低总分" value={rulesDraft.evalThreshold} onChange={(v) => setRulesDraft({ ...rulesDraft, evalThreshold: v ?? 0 })} suffix="分" />
          <NumField label="候选名额" value={rulesDraft.candidateCount} onChange={(v) => setRulesDraft({ ...rulesDraft, candidateCount: v ?? 10 })} suffix="名" />
          <NumField label="入围名额" value={rulesDraft.shortlistCount} onChange={(v) => setRulesDraft({ ...rulesDraft, shortlistCount: v ?? 5 })} suffix="名" />
          <NumField label="获奖名额" value={rulesDraft.winnerCount} onChange={(v) => setRulesDraft({ ...rulesDraft, winnerCount: v ?? 3 })} suffix="名" />
          <NumField label="异常每条扣" value={rulesDraft.abnormalDeductPerTime} onChange={(v) => setRulesDraft({ ...rulesDraft, abnormalDeductPerTime: v ?? 0 })} suffix="分" />
          <NumField label="采收效率取前" value={rulesDraft.efficiencyRankCount} onChange={(v) => setRulesDraft({ ...rulesDraft, efficiencyRankCount: v ?? 5 })} suffix="名" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2 rounded border border-border p-2">
            <div className="text-xs font-medium">各车间奖励金额（元 / 人，固定金额不按名次分摊）</div>
            <div className="flex flex-wrap gap-3">
              {REWARD_WORKSHOPS.map((w) => (
                <NumField
                  key={w.key}
                  label={w.label}
                  value={rulesDraft.rewards[w.key]}
                  onChange={(v) => setRulesDraft({ ...rulesDraft, rewards: { ...rulesDraft.rewards, [w.key]: v ?? 0 } })}
                />
              ))}
            </div>
          </div>
          <div className="space-y-2 rounded border border-border p-2">
            <div className="text-xs font-medium">评分权重</div>
            <div className="flex flex-wrap gap-3">
              <NumField label="采收·品质与现场" value={rulesDraft.harvestWeights.qualitySite} onChange={(v) => setRulesDraft({ ...rulesDraft, harvestWeights: { ...rulesDraft.harvestWeights, qualitySite: v ?? 0 } })} suffix="分" />
              <NumField label="采收·效率" value={rulesDraft.harvestWeights.efficiency} onChange={(v) => setRulesDraft({ ...rulesDraft, harvestWeights: { ...rulesDraft.harvestWeights, efficiency: v ?? 0 } })} suffix="分" />
              <NumField label="采收·出勤" value={rulesDraft.harvestWeights.attendance} onChange={(v) => setRulesDraft({ ...rulesDraft, harvestWeights: { ...rulesDraft.harvestWeights, attendance: v ?? 0 } })} suffix="分" />
              <NumField label="采收·平时表现" value={rulesDraft.harvestWeights.presentation} onChange={(v) => setRulesDraft({ ...rulesDraft, harvestWeights: { ...rulesDraft.harvestWeights, presentation: v ?? 0 } })} suffix="分" />
              <NumField label="车间·异常报备" value={rulesDraft.workshopWeights.abnormal} onChange={(v) => setRulesDraft({ ...rulesDraft, workshopWeights: { ...rulesDraft.workshopWeights, abnormal: v ?? 0 } })} suffix="分" />
              <NumField label="车间·出勤" value={rulesDraft.workshopWeights.attendance} onChange={(v) => setRulesDraft({ ...rulesDraft, workshopWeights: { ...rulesDraft.workshopWeights, attendance: v ?? 0 } })} suffix="分" />
              <NumField label="车间·班长评议" value={rulesDraft.workshopWeights.presentationLeader} onChange={(v) => setRulesDraft({ ...rulesDraft, workshopWeights: { ...rulesDraft.workshopWeights, presentationLeader: v ?? 0 } })} suffix="%" />
              <NumField label="车间·主管评议" value={rulesDraft.workshopWeights.presentationManager} onChange={(v) => setRulesDraft({ ...rulesDraft, workshopWeights: { ...rulesDraft.workshopWeights, presentationManager: v ?? 0 } })} suffix="%" />
            </div>
          </div>
        </div>
      </section>

      <section className="flex min-h-0 flex-1 flex-col gap-2 rounded-md border border-border p-3">
        <div className="shrink-0 text-sm font-medium">人员归类（{monthKey} 在职鹿茸菇员工）</div>
        <div className="shrink-0 text-xs text-muted-foreground">
          默认：一阶段装袋 / 二阶段接种 / 四阶段采收为「计件」走优秀员工评选；三阶段搔菌为「按月 / 计时」走满勤。
          三阶段员工可单独切换为「参加优秀员工评选」。这里修改后立即参与计算。
        </div>
        <div className="min-h-0 flex-1 overflow-auto rounded border border-border">
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr>
                <th className={TH}>姓名</th>
                <th className={TH}>部门</th>
                <th className={TH}>岗位</th>
                <th className={TH}>所属车间</th>
                <th className={TH}>用工类型</th>
                <th className={TH}>三阶段归属</th>
              </tr>
            </thead>
            <tbody>
              {visibleClassifyEmployees.length === 0 ? (
                <tr>
                  <td className={TD} colSpan={6}>
                    <span className="text-muted-foreground">
                      {activeClassifyEmployees.length === 0 ? '当月没有在职的鹿茸菇生产部员工' : '没有匹配的姓名'}
                    </span>
                  </td>
                </tr>
              ) : visibleClassifyEmployees.map((e) => {
                const workshop = workshopOfDepartment(e.department) as RewardWorkshop;
                const override = store.overrides[e.id];
                const defaultType = workshopMetaOf(workshop).defaultType;
                const currentType = override?.employmentType ?? '';
                const isScratching = workshop === 'scratching';
                const curOptIn = override?.evalOptIn === true;
                return (
                  <tr key={e.id}>
                    <td className={TD}>{e.name}</td>
                    <td className={TD}>{e.department}</td>
                    <td className={TD}>{e.position}</td>
                    <td className={TD}>{workshopMetaOf(workshop).label}</td>
                    <td className={TD}>
                      <select
                        className="h-7 rounded-md border border-input bg-background px-1.5 text-xs"
                        value={currentType}
                        onChange={(ev) => {
                          const v = ev.target.value;
                          if (v === '') {
                            updateOverride(e.id, {}, ['employmentType']);
                          } else {
                            updateOverride(e.id, { employmentType: v as EmploymentType });
                          }
                        }}
                      >
                        <option value="">默认（{EMPLOYMENT_TYPE_LABELS[defaultType]}）</option>
                        <option value="monthly_hourly">{EMPLOYMENT_TYPE_LABELS.monthly_hourly}</option>
                        <option value="piece">{EMPLOYMENT_TYPE_LABELS.piece}</option>
                        <option value="other">{EMPLOYMENT_TYPE_LABELS.other}</option>
                      </select>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        当前：{EMPLOYMENT_TYPE_LABELS[effectiveEmploymentType(workshop, override)]}
                      </div>
                    </td>
                    <td className={TD}>
                      {isScratching ? (
                        <select
                          className="h-7 rounded-md border border-input bg-background px-1.5 text-xs"
                          value={curOptIn ? 'eval' : 'full'}
                          onChange={(ev) => {
                            const v = ev.target.value;
                            updateOverride(e.id, { evalOptIn: v === 'eval' }, []);
                          }}
                        >
                          <option value="full">走满勤</option>
                          <option value="eval">参加优秀员工评选</option>
                        </select>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="满勤评优"
        subtitle="满勤绩效与优秀员工评选（统一按次统计，有旷工归零，三阶段可切换评优）"
        deptLabel="鹿茸菇生产部"
        icon={<Award className="size-5" />}
        tone="indigo"
        tabs={
          <div className="flex items-center gap-1">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                  tab === t.key
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        }
        secondary={
          tab === 'full' ? (
            <Button size="sm" variant="outline" onClick={exportFull} className="h-8 text-xs">
              <Download className="size-3.5 mr-1" />导出满勤台账
            </Button>
          ) : tab === 'eval' ? (
            <Button size="sm" variant="outline" onClick={exportEval} className="h-8 text-xs">
              <Download className="size-3.5 mr-1" />导出评选结果
            </Button>
          ) : undefined
        }
      />
      <div className="flex-1 overflow-auto bg-muted/20 p-4">
        {tab === 'full' && fullTab}
        {tab === 'eval' && evalTab}
        {tab === 'ledger' && ledgerTab}
        {tab === 'rules' && rulesTab}
      </div>
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2">
      <div className="text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-sm font-semibold">{value}</div>
    </div>
  );
}
