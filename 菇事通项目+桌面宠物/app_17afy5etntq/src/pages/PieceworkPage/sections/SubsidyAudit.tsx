/**
 * 产能补贴核算预览表单（2026-09-18 优化迭代 N15，PRD R4 / D4-1..D4-5）
 *
 * PerformanceAudit 内独立子区块，与现有绩效核算（calcPerformance）完全并存：
 * 独立设置 key（subsidy_calc_settings）、独立纯函数（services/subsidyCalc.ts）、
 * 独立输出（一期/二期分列），互不影响对方计算结果。
 *
 * 列：序号 / 姓名 / 当月总产量（吨，3 位小数）/ 一期月度产能补贴金额 / 二期月度产能补贴金额
 * 行：当月有产量的在职人员（入职满 31 天走二期、入职 30 天内走一期，互斥）
 */

import { useMemo, useState } from 'react';
import { useAppData } from '@/components/Layout';
import { Button } from '@/components/ui/button';
import MonthPicker from '@/components/MonthPicker';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import { Calculator, Download, Settings2, BadgePercent } from 'lucide-react';
import { toast } from 'sonner';
import {
  calcSubsidy,
  loadSubsidySettings,
  saveSubsidySettings,
  DEFAULT_SUBSIDY_SETTINGS,
  type ISubsidyRow,
  type ISubsidySettings,
  type ISubsidyInputRow,
  type ISubsidyTier,
} from '@/services/subsidyCalc';
import { isEmployeeResigned } from '@/data/personnel';
import { downloadStyledExcel } from '@/utils/styledStageExport';
import { ReadOnlyGate } from '@/components/ReadOnlyGate';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function fmtTon(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 补贴核算表头（预览表与导出共用） */
const SUBSIDY_HEADERS = [
  '序号',
  '姓名',
  '当月总产量（吨）',
  '一期月度产能补贴金额',
  '二期月度产能补贴金额',
] as const;

export default function SubsidyAudit() {
  const { employees, pieceworkRecords } = useAppData();

  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad2(now.getMonth() + 1)}`);
  const [settings, setSettings] = useState<ISubsidySettings>(() => loadSubsidySettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rows, setRows] = useState<ISubsidyRow[] | null>(null);
  const [lastStats, setLastStats] = useState<{ phase1Count: number; phase2Count: number } | null>(null);

  /** 按月按人汇总产量 → 输入行（仅当月有产量的在职人员） */
  const buildInputs = useMemo(() => {
    const monthFirstDay = `${month}-01`;
    const y = Number(month.slice(0, 4));
    const m = Number(month.slice(5, 7));
    const daysInMonth = new Date(y, m, 0).getDate();
    const monthLastDay = `${month}-${pad2(daysInMonth)}`;

    // 当月有产量的人员 id（含多生育室分产量）
    const outputByEmployee = new Map<string, number>();
    for (const r of pieceworkRecords) {
      if (!r.date.startsWith(month)) continue;
      const maps = r.roomOutputs && r.roomOutputs.length > 0
        ? r.roomOutputs.map((ro) => ro.mushrooms)
        : [r.mushrooms];
      let sum = 0;
      for (const mp of maps) {
        for (const v of Object.values(mp || {})) sum += Number(v) || 0;
      }
      if (sum > 0) {
        outputByEmployee.set(r.employeeId, (outputByEmployee.get(r.employeeId) || 0) + sum);
      }
    }

    const inputs: ISubsidyInputRow[] = [];
    for (const emp of employees) {
      const kg = outputByEmployee.get(emp.id);
      if (!kg || kg <= 0) continue; // 仅当月有产量者
      // 在职判定：核算月开始前已离职 → 排除；月内离职仍参与核算
      if (emp.resignationDate && emp.resignationDate < monthFirstDay) continue;
      void monthLastDay;
      inputs.push({
        employeeId: emp.id,
        name: emp.name ?? '',
        hireDate: emp.hireDate ?? '',
        monthOutputKg: kg,
      });
    }
    inputs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    return inputs;
  }, [employees, pieceworkRecords, month]);

  // ===== 生成预览 =====
  const handleGenerate = () => {
    if (!/^\d{4}-\d{2}$/.test(month)) {
      toast.warning('请选择核算月份');
      return;
    }
    const y = Number(month.slice(0, 4));
    const m = Number(month.slice(5, 7));
    if (buildInputs.length === 0) {
      toast.info('当月没有有产量的在职人员，无法生成补贴核算预览');
      setRows([]);
      return;
    }
    const result = calcSubsidy(buildInputs, settings, y, m);
    setRows(result.rows);
    setLastStats({ phase1Count: result.phase1Count, phase2Count: result.phase2Count });
    toast.success(
      `补贴核算完成：共 ${result.rows.length} 人（一期 ${result.phase1Count} 人、二期 ${result.phase2Count} 人）`,
      { description: '一期/二期互斥：同一人同一核算月只落入其中一档' },
    );
  };

  // ===== 设置保存 =====
  const handleSaveSettings = (next: ISubsidySettings) => {
    setSettings(next);
    saveSubsidySettings(next);
    setSettingsOpen(false);
    toast.success('补贴核算设置已保存，重新「生成预览」后按新梯次计算');
  };

  // ===== 导出 =====
  const handleExport = async () => {
    if (!rows || rows.length === 0) {
      toast.info('暂无可导出的补贴核算结果，请先「生成预览」');
      return;
    }
    try {
      const data: (string | number | null)[][] = [SUBSIDY_HEADERS as unknown as string[]];
      rows.forEach((r, idx) => {
        data.push([
          idx + 1,
          r.name,
          fmtTon(r.monthOutputTon),
          fmtMoney(r.phase1Subsidy),
          fmtMoney(r.phase2Subsidy),
        ]);
      });
      await downloadStyledExcel({
        fileName: `产能补贴核算表_${month.replace('-', '')}.xlsx`,
        sheetName: '产能补贴核算',
        data,
        columns: [
          { width: 6 },   // 序号
          { width: 12 },  // 姓名
          { width: 16 },  // 当月总产量（吨）
          { width: 20 },  // 一期
          { width: 20 },  // 二期
        ],
        freeze: { xSplit: 0, ySplit: 1 },
        titleRowIndices: [],
        headerRowIndices: [0],
      });
      toast.success(`产能补贴核算表已导出（共 ${rows.length} 人）`);
    } catch {
      toast.error('补贴核算表导出失败，请重试');
    }
  };

  return (
    <div className="h-full overflow-auto p-4">
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="flex items-center gap-2 flex-wrap">
          <BadgePercent className="size-4 text-primary" />
          <h3 className="text-sm font-semibold text-foreground">产能补贴核算</h3>
          <span className="text-xs text-muted-foreground">
            入职满 31 天走二期（按梯次）、入职 30 天内走一期（固定单价），互斥；与现有绩效核算相互独立
          </span>
          <ReadOnlyGate areaKey="piecework">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1 ml-auto"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings2 className="size-3.5" />
              梯次与系数设置
            </Button>
          </ReadOnlyGate>
        </div>

        {/* 设置概览（只读展示） */}
        <div className="rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground space-y-1">
          <div>
            一期单价：<span className="text-foreground font-medium">{fmtMoney(settings.phase1PricePerTon)}</span> 元/吨
            （入职 {settings.phase1Days} 天内）；二期入职门槛：满 {settings.phase2Days} 天
          </div>
          <div>
            二期梯次：
            {settings.tiers.map((t, i) => (
              <span key={i} className="text-foreground font-medium">
                {i > 0 ? '；' : ''}
                {`${t.minTon}${t.maxTon === null ? ' 以上' : `-${t.maxTon}`} 吨 → ${t.pricePerTon} 元/吨`}
              </span>
            ))}
          </div>
        </div>

        {/* 月份选择 + 生成/导出 */}
        <div className="flex items-end gap-2 p-3 rounded-lg border border-border bg-card flex-wrap">
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">核算月份</label>
            <MonthPicker value={month} onChange={setMonth} placeholder="仅可选择年-月" />
          </div>
          <div className="flex-1" />
          <Button className="h-8 text-xs gap-1.5" onClick={handleGenerate}>
            <Calculator className="size-3.5" />
            生成预览
          </Button>
          <Button variant="outline" className="h-8 text-xs gap-1.5" onClick={handleExport} disabled={!rows || rows.length === 0}>
            <Download className="size-3.5" />
            导出
          </Button>
        </div>

        {/* 预览表 */}
        {rows === null ? (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-3">
            <Calculator className="size-10" />
            <p className="text-sm">选择核算月份后点击「生成预览」</p>
            <p className="text-xs text-muted-foreground/60">
              已识别当月有产量的在职人员 {buildInputs.length} 人
            </p>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-3">
            <Calculator className="size-10" />
            <p className="text-sm">当月没有有产量的在职人员</p>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-sm font-semibold text-foreground">
                产能补贴核算预览表（{month}）
              </h4>
              {lastStats && (
                <span className="text-xs text-muted-foreground">
                  一期 {lastStats.phase1Count} 人 · 二期 {lastStats.phase2Count} 人
                </span>
              )}
            </div>
            <div className="rounded-lg border border-border bg-card shadow-sm overflow-x-auto">
              <Table>
                <TableHeader className="bg-muted/40">
                  <TableRow className="border-b border-border">
                    {SUBSIDY_HEADERS.map((h) => (
                      <TableHead key={h} className="text-xs whitespace-nowrap">{h}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r, idx) => (
                    <TableRow key={idx} className="border-b border-border/40">
                      <TableCell className="text-xs text-center text-muted-foreground">{idx + 1}</TableCell>
                      <TableCell className="text-xs">{r.name}</TableCell>
                      <TableCell className="text-xs text-right tabular-nums">{fmtTon(r.monthOutputTon)}</TableCell>
                      <TableCell className="text-xs text-right tabular-nums">{fmtMoney(r.phase1Subsidy)}</TableCell>
                      <TableCell className="text-xs text-right tabular-nums">{fmtMoney(r.phase2Subsidy)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">
              当月总产量（吨）= 月产量 kg ÷ 1000，保留 3 位小数；补贴金额保留 2 位小数（元）。预览结果不落盘。
            </p>
          </div>
        )}
      </div>

      {/* 梯次与系数设置弹窗 */}
      {settingsOpen && (
        <SubsidySettingsDialog
          initial={settings}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
        />
      )}
    </div>
  );
}

/** 设置弹窗：梯次上限/单价 + 一期系数（D4-3 金额可自定义） */
function SubsidySettingsDialog({
  initial,
  onClose,
  onSave,
}: {
  initial: ISubsidySettings;
  onClose: () => void;
  onSave: (s: ISubsidySettings) => void;
}) {
  const [tiers, setTiers] = useState<ISubsidyTier[]>(() => initial.tiers.map((t) => ({ ...t })));
  const [phase1Price, setPhase1Price] = useState(String(initial.phase1PricePerTon));
  const [phase1Days, setPhase1Days] = useState(String(initial.phase1Days));
  const [phase2Days, setPhase2Days] = useState(String(initial.phase2Days));

  const handleSave = () => {
    const p1 = Number(phase1Price);
    const d1 = Number(phase1Days);
    const d2 = Number(phase2Days);
    if (!Number.isFinite(p1) || p1 < 0) {
      toast.warning('一期补贴单价须为不小于 0 的数字');
      return;
    }
    if (!Number.isFinite(d1) || d1 <= 0 || !Number.isFinite(d2) || d2 <= 0) {
      toast.warning('一期/二期天数须为正整数');
      return;
    }
    for (const t of tiers) {
      if (!Number.isFinite(t.pricePerTon) || t.pricePerTon < 0) {
        toast.warning('梯次单价须为不小于 0 的数字');
        return;
      }
    }
    onSave({
      tiers: tiers.map((t) => ({ minTon: Number(t.minTon), maxTon: t.maxTon === null ? null : Number(t.maxTon), pricePerTon: Number(t.pricePerTon) })),
      phase1PricePerTon: p1,
      phase1Days: Math.floor(d1),
      phase2Days: Math.floor(d2),
    });
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50">
      <div className="w-[92%] max-w-lg bg-card rounded-lg border border-border shadow-xl p-5 space-y-4 max-h-[85vh] overflow-auto">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">补贴核算设置</h3>
          <button onClick={onClose} className="text-muted-foreground hover:text-foreground">✕</button>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <label className="space-y-1 text-xs">
            <span className="text-muted-foreground">一期单价（元/吨）</span>
            <input
              type="number"
              min={0}
              step="0.01"
              value={phase1Price}
              onChange={(e) => setPhase1Price(e.target.value)}
              className="w-full h-8 px-2 border border-border rounded-md bg-background text-xs focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-muted-foreground">一期天数</span>
            <input
              type="number"
              min={1}
              value={phase1Days}
              onChange={(e) => setPhase1Days(e.target.value)}
              className="w-full h-8 px-2 border border-border rounded-md bg-background text-xs focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="text-muted-foreground">二期门槛天数</span>
            <input
              type="number"
              min={1}
              value={phase2Days}
              onChange={(e) => setPhase2Days(e.target.value)}
              className="w-full h-8 px-2 border border-border rounded-md bg-background text-xs focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </label>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">二期梯次（区间含头含尾按 (下限, 上限] 语义）</div>
          {tiers.map((t, i) => (
            <div key={i} className="flex items-center gap-2 text-xs">
              <span className="w-32 text-muted-foreground tabular-nums">
                ({t.minTon}, {t.maxTon === null ? '∞' : t.maxTon}] 吨
              </span>
              <input
                type="number"
                min={0}
                step="0.01"
                value={t.pricePerTon}
                onChange={(e) => setTiers((prev) => prev.map((x, xi) => (xi === i ? { ...x, pricePerTon: Number(e.target.value) } : x)))}
                className="w-28 h-7 px-2 border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                title="单价（元/吨）"
              />
              <span className="text-muted-foreground">元/吨</span>
            </div>
          ))}
        </div>

        <div className="flex gap-2 pt-1">
          <button
            onClick={handleSave}
            className="flex-1 h-9 px-4 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
          >
            保存
          </button>
          <button
            onClick={() => { setTiers(DEFAULT_SUBSIDY_SETTINGS.tiers.map((t) => ({ ...t }))); }}
            className="px-4 h-9 text-sm rounded-md border border-border text-muted-foreground hover:bg-muted transition-colors"
            title="恢复默认梯次（不关闭弹窗）"
          >
            恢复默认梯次
          </button>
          <button
            onClick={onClose}
            className="flex-1 h-9 px-4 text-sm font-medium rounded-md border border-border text-foreground hover:bg-muted transition-colors"
          >
            取消
          </button>
        </div>
      </div>
    </div>
  );
}
