import { useState, useMemo, useCallback } from 'react';
import { useAppData } from '@/components/Layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import MonthPicker from '@/components/MonthPicker';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import { Calculator, Download } from 'lucide-react';
import { toast } from 'sonner';
import {
  calcPerformance,
  type IPerformanceRow,
  type IPerformanceSettings,
} from '@/services/performanceCalc';
import { exportPerformanceDetail, PERFORMANCE_DETAIL_HEADERS } from '@/utils/performanceExport';
import { getUserScopedKey } from '@/services/userScopedStorage';
import { cn } from '@/lib/utils';
import { lazy, Suspense } from 'react';

// R4：产能补贴核算子 Tab（与现有绩效核算并存，独立设置与输出）
const SubsidyAudit = lazy(() => import('./SubsidyAudit'));

/** 子 Tab 定义：绩效核算（原有）/ 产能补贴核算（新增，R4） */
type AuditTab = 'performance' | 'subsidy';

/** 绩效核算设置持久化 key（经 getUserScopedKey 用户隔离；已在 USER_SCOPED_KEYS / BACKUP_ITEMS 登记） */
const PERF_SETTINGS_KEY = 'performance_calc_settings';

/** 读取持久化的绩效核算设置（缺失/非法时回退默认：当前年月、单价 0） */
function loadPerfSettings(): { month: string; priceFirst: string; priceSecond: string } {
  const now = new Date();
  const fallback = {
    month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
    priceFirst: '0',
    priceSecond: '0',
  };
  try {
    const raw = localStorage.getItem(getUserScopedKey(PERF_SETTINGS_KEY));
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<IPerformanceSettings>;
    if (!p || typeof p !== 'object') return fallback;
    const y = Number(p.settlementYear);
    const m = Number(p.settlementMonth);
    const month = y > 0 && m >= 1 && m <= 12
      ? `${y}-${String(m).padStart(2, '0')}`
      : fallback.month;
    const pf = Number(p.priceFirst);
    const ps = Number(p.priceSecond);
    return {
      month,
      priceFirst: isFinite(pf) && pf >= 0 ? String(pf) : fallback.priceFirst,
      priceSecond: isFinite(ps) && ps >= 0 ? String(ps) : fallback.priceSecond,
    };
  } catch {
    return fallback;
  }
}

/** 解析单价输入：非法（空/负数/非数字）返回 null */
function parsePrice(v: string): number | null {
  const trimmed = v.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  if (!isFinite(n) || n < 0) return null;
  return n;
}

/** 核算结果状态 */
interface PerfResult {
  rows: IPerformanceRow[];
  excludedManagers: number;
  skippedHiredAfter: number;
  settlementYear: number;
  settlementMonth: number;
}

/** 绩效核算独立功能页：左侧设置面板 + 右侧审核预览表（含产能补贴核算子 Tab，R4） */
export default function PerformanceAudit() {
  const { employees, attendanceRecords } = useAppData();
  const [auditTab, setAuditTab] = useState<AuditTab>('performance');

  const initialPerf = useMemo(() => loadPerfSettings(), []);
  const [perfMonth, setPerfMonth] = useState(initialPerf.month);
  const [priceFirstInput, setPriceFirstInput] = useState(initialPerf.priceFirst);
  const [priceSecondInput, setPriceSecondInput] = useState(initialPerf.priceSecond);
  const [perfResult, setPerfResult] = useState<PerfResult | null>(null);

  // ===== 开始核算 =====
  const handleCalcPerformance = useCallback(() => {
    if (!perfMonth) {
      toast.warning('请选择结算月份');
      return;
    }
    const priceFirst = parsePrice(priceFirstInput);
    const priceSecond = parsePrice(priceSecondInput);
    if (priceFirst === null || priceSecond === null) {
      toast.warning('请输入有效的绩效金额（不小于 0 的数字）');
      return;
    }

    const [yearStr, monthStr] = perfMonth.split('-');
    const settings: IPerformanceSettings = {
      settlementYear: Number(yearStr),
      settlementMonth: Number(monthStr),
      priceFirst,
      priceSecond,
    };

    const result = calcPerformance(employees, attendanceRecords, settings);
    setPerfResult({
      rows: result.rows,
      excludedManagers: result.excludedManagers,
      skippedHiredAfter: result.skippedHiredAfter,
      settlementYear: settings.settlementYear,
      settlementMonth: settings.settlementMonth,
    });

    // 记忆核算设置（P2-1：下次打开自动回填）
    try {
      localStorage.setItem(getUserScopedKey(PERF_SETTINGS_KEY), JSON.stringify(settings));
    } catch { /* 持久化失败不影响本次核算 */ }

    // 汇总 toast（禁止循环逐条弹）
    const partialCount = result.rows.filter((r) => r.isPartial).length;
    if (result.rows.length === 0) {
      toast.info('未核算到可纳入的人员', {
        description: '请检查人员入职日期是否早于结算月末，且对应月份已有考勤数据',
      });
      return;
    }
    toast.success(
      `绩效核算完成：纳入 ${result.rows.length} 人` +
      (result.excludedManagers > 0 ? `，排除主管/班长/组长 ${result.excludedManagers} 人` : '') +
      (result.skippedHiredAfter > 0 ? `，跳过晚于结算月入职 ${result.skippedHiredAfter} 人` : '') +
      (partialCount > 0 ? `，${partialCount} 人存在未完整区间` : ''),
    );
  }, [perfMonth, priceFirstInput, priceSecondInput, employees, attendanceRecords]);

  // ===== 导出明细表 =====
  const handleExportPerformance = useCallback(async () => {
    if (!perfResult || perfResult.rows.length === 0) {
      toast.info('暂无可导出的绩效核算结果，请先「开始核算」');
      return;
    }
    try {
      await exportPerformanceDetail(perfResult.rows, {
        settlementYear: perfResult.settlementYear,
        settlementMonth: perfResult.settlementMonth,
        priceFirst: parsePrice(priceFirstInput) ?? 0,
        priceSecond: parsePrice(priceSecondInput) ?? 0,
      });
      toast.success(`绩效审核明细表已导出（共 ${perfResult.rows.length} 人）`);
    } catch {
      toast.error('绩效明细表导出失败，请重试');
    }
  }, [perfResult, priceFirstInput, priceSecondInput]);

  // R4：产能补贴核算为独立子 Tab，自行取数与计算（与绩效核算完全隔离）
  if (auditTab === 'subsidy') {
    return (
      <div className="h-full flex flex-col bg-background">
        <div className="shrink-0 border-b border-border bg-card px-4 py-2 flex items-center gap-1">
          <AuditTabSwitch value={auditTab} onChange={setAuditTab} />
        </div>
        <div className="flex-1 min-h-0 overflow-hidden">
          <Suspense fallback={<div className="h-full flex items-center justify-center text-sm text-muted-foreground">加载中...</div>}>
            <SubsidyAudit />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 bg-background overflow-hidden flex flex-col">
      {/* 子 Tab 切换（R4） */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-2 flex items-center gap-1">
        <AuditTabSwitch value={auditTab} onChange={setAuditTab} />
      </div>
      <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* ===== 左侧：绩效核算设置面板（固定宽度） ===== */}
      <aside className="w-80 shrink-0 border-r border-border bg-card flex flex-col overflow-y-auto">
        <div className="px-4 py-3 border-b border-border flex items-center gap-2">
          <Calculator className="size-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">绩效核算</h3>
        </div>

        <div className="p-4 space-y-4">
          {/* 结算月份（日历式，仅选年-月） */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">结算月份</label>
            <MonthPicker value={perfMonth} onChange={setPerfMonth} placeholder="仅可选择年-月" />
          </div>

          {/* 绩效金额设置 */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">第一个月绩效金额（元/天）</label>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={priceFirstInput}
              onChange={(e) => setPriceFirstInput(e.target.value)}
              className="h-8 text-xs"
              placeholder="如：60"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">第二个月绩效金额（元/天）</label>
            <Input
              type="number"
              min={0}
              step="0.01"
              value={priceSecondInput}
              onChange={(e) => setPriceSecondInput(e.target.value)}
              className="h-8 text-xs"
              placeholder="如：70"
            />
          </div>

          {/* 操作按钮 */}
          <div className="space-y-2 pt-1">
            <Button className="w-full h-8 text-xs gap-1.5" onClick={handleCalcPerformance}>
              <Calculator className="size-3.5" />
              开始核算
            </Button>
            <Button
              variant="outline"
              className="w-full h-8 text-xs gap-1.5"
              onClick={handleExportPerformance}
              disabled={!perfResult || perfResult.rows.length === 0}
            >
              <Download className="size-3.5" />
              导出明细表
            </Button>
          </div>

          {/* 说明 */}
          <div className="rounded-md bg-muted/50 border border-border p-2.5 text-2xs leading-relaxed text-muted-foreground">
            <p>· 人员来自当前部门人员信息，自动排除职位含「主管/班长/组长」的人员</p>
            <p>· 出勤口径：出勤=1 天，半天=0.5 天，调休/请假/缺勤=0 天</p>
            <p>· 未满月人员按四段区间自动拆分核算；导出明细首行含表头</p>
          </div>
        </div>
      </aside>

      {/* ===== 右侧：审核预览区（页面级滚动） ===== */}
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto">
        <div className="p-4">
          {perfResult
            ? <PerformancePreviewTable result={perfResult} />
            : (
              <div className="flex flex-col items-center justify-center py-20 text-muted-foreground gap-3">
                <Calculator className="size-12" />
                <p className="text-sm">请选择结算月份并填写绩效金额后点击"开始核算"</p>
                <p className="text-xs text-muted-foreground/60">核算结果将在此处预览，可导出绩效审核明细表</p>
              </div>
            )}
        </div>
      </div>
      </div>
    </div>
  );
}

/** 子 Tab 切换（绩效核算 / 产能补贴核算，R4 D4-1 并存不替换） */
function AuditTabSwitch({ value, onChange }: { value: AuditTab; onChange: (v: AuditTab) => void }) {
  return (
    <>
      <button
        onClick={() => onChange('performance')}
        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
          value === 'performance'
            ? 'bg-primary text-primary-foreground'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
        }`}
      >
        绩效核算
      </button>
      <button
        onClick={() => onChange('subsidy')}
        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
          value === 'subsidy'
            ? 'bg-primary text-primary-foreground'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
        }`}
      >
        产能补贴核算
      </button>
    </>
  );
}

/** 绩效审核预览表（固定 9 列，列头与 PRD §4.4.2 一字不差） */
function PerformancePreviewTable({ result }: { result: PerfResult }) {
  if (result.rows.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-muted-foreground gap-3">
        <Calculator className="size-12" />
        <p className="text-sm">未核算到可纳入的人员</p>
        <p className="text-xs text-muted-foreground/60">请检查人员入职日期与考勤数据</p>
      </div>
    );
  }

  const partialCount = result.rows.filter((r) => r.isPartial).length;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <h4 className="text-sm font-semibold text-foreground">
          绩效审核预览表（{result.settlementYear}年{result.settlementMonth}月）
        </h4>
        {partialCount > 0 && (
          <span className="text-xs text-warning bg-warning/15 px-2 py-0.5 rounded-full">
            {partialCount} 人存在未完整区间（后续区间考勤尚未录入完整）
          </span>
        )}
      </div>

      <div className="rounded-lg border border-border bg-card shadow-sm overflow-x-auto">
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="border-b border-border">
              {PERFORMANCE_DETAIL_HEADERS.map((h) => (
                <TableHead key={h} className="text-xs whitespace-nowrap">{h}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.rows.map((r, idx) => (
              <TableRow key={r.employeeId} className={cn('border-b border-border/40', r.isPartial && 'bg-warning/5')}>
                <TableCell className="text-xs text-center text-muted-foreground">{idx + 1}</TableCell>
                <TableCell className="text-xs">{r.name}</TableCell>
                <TableCell className="text-xs tabular-nums">{r.hireDate}</TableCell>
                <TableCell className="text-xs tabular-nums">{r.settlementMonth}</TableCell>
                <TableCell className="text-xs text-right tabular-nums">
                  {Math.round(r.attendanceDays * 10) / 10}
                </TableCell>
                <TableCell className="text-xs text-right tabular-nums">{r.firstMonthAmount.toFixed(2)}</TableCell>
                <TableCell className="text-xs text-right tabular-nums">{r.firstMonthSupplement.toFixed(2)}</TableCell>
                <TableCell className="text-xs text-right tabular-nums">{r.secondMonthAmount.toFixed(2)}</TableCell>
                <TableCell className="text-xs text-right tabular-nums">{r.secondMonthSupplement.toFixed(2)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
