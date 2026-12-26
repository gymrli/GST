/**
 * 数字化管理·每日生产（2026-09-20 迭代 R2.2；v0.3.4 反馈改版；2026-09-27 迭代改口径）
 *
 * 2026-09-27 迭代（用户口径确认）：选定月份后，下方预览表展示**选定月份内每个搔菌发生日**
 * 的搔菌产能明细——行 = 该月内「该日第三阶段（搔菌）产量 > 0」的日期（默认产量优先、
 * 该日记录日总量兜底），列 = 搔菌日期 / 搔菌数量（袋）/ 预计采菇日期（搔菌日 + 28）/
 * 预计采收 kg（数量 × 0.793）/ 实际采收 kg（预计采菇日当日鲜菇采收记录合计）。
 * 行锚点由旧版「接种批次」改为「搔菌发生日」（calcDailySojunRows，planChain.ts）。
 *
 * 其余保留：只读、不可编辑、不可增删行；粘性表头/底栏实色深底；「下载数据」
 * Popover 月份多选（候选 = 快照中第三阶段有产量的月份集合；默认勾选当前所选月），
 * 经 buildDailySojunExport 逐月取数后 xlsx 单 Sheet「每日生产」导出。
 */

import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Download } from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import {
  buildDailySojunExport,
  calcDailySojunRows,
} from '@/services/planChain';
import type { IStagePieceworkSnapshot } from '@/services/monitorStats';

interface DailyProductionSectionProps {
  /** 'YYYY-MM'（日粒度下 = 所选日所在月，仍展示整月） */
  month: string;
  /** 阶段计件快照（本地打包 / ro_cache 快照同形状） */
  snapshot: IStagePieceworkSnapshot;
}

function fmtKg(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 导出文件名的当日日期 'YYYYMMDD' */
function todayKey(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
}

/** 候选月份 = 快照中第三阶段（搔菌）有产量的月份集合（默认产量 ∪ 计件记录日） */
function listSojunMonths(snapshot: IStagePieceworkSnapshot): string[] {
  const set = new Set<string>();
  for (const [key, qty] of Object.entries(snapshot.defaultQuantities || {})) {
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (!key.startsWith('phase3|')) continue;
    const parts = key.slice('phase3|'.length).split('-');
    if (parts.length === 3) set.add(`${parts[0]}-${String(Number(parts[1])).padStart(2, '0')}`);
  }
  for (const r of snapshot.stagePieceworkRecords || []) {
    if (r.stageKey !== 'phase3' || r.isOnLeave === true) continue;
    set.add(`${r.year}-${String(r.month).padStart(2, '0')}`);
  }
  return Array.from(set).sort();
}

export default function DailyProductionSection({ month, snapshot }: DailyProductionSectionProps) {
  const { year, month: m } = useMemo(() => {
    const [y, mm] = month.split('-');
    return { year: Number(y), month: Number(mm) };
  }, [month]);

  const result = useMemo(
    () => calcDailySojunRows(snapshot, year, m),
    [snapshot, year, m],
  );

  // ---- 多月份下载状态：候选月份 = 快照中搔菌（第三阶段）有产量的月份集合；默认勾选当前所选月 ----
  const monthOptions = useMemo(() => listSojunMonths(snapshot), [snapshot]);
  const [selectedMonths, setSelectedMonths] = useState<string[]>([month]);
  useEffect(() => {
    setSelectedMonths([month]);
  }, [month]);

  const toggleMonth = (key: string) => {
    setSelectedMonths((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key].sort(),
    );
  };

  /** 导出 Excel：单 Sheet「每日生产」，Blob + a.click 下载 */
  const handleExport = () => {
    if (selectedMonths.length === 0) return;
    const rows = buildDailySojunExport(snapshot, selectedMonths);
    const ws = XLSX.utils.json_to_sheet(rows);
    // 列宽（数值列留两位小数余量，日期列对齐 YYYY-MM-DD）
    ws['!cols'] = [{ wch: 10 }, { wch: 12 }, { wch: 14 }, { wch: 12 }, { wch: 14 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '每日生产');
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `每日生产明细_${todayKey()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(`已导出 ${selectedMonths.length} 个月份共 ${rows.length} 行数据`);
  };

  return (
    <div className="rounded-lg border border-border bg-card overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border flex-wrap">
        <CalendarDays className="size-3.5 text-primary" />
        <span className="text-xs font-medium text-foreground">{month} 每日生产明细（按搔菌日）</span>
        <span className="text-2xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">只读</span>
        <span className="ml-auto text-2xs text-muted-foreground">
          行 = 选定月份内每个搔菌发生日（该日第三阶段产量：每日默认产量优先、否则该日计件记录日总量兜底）；预计采菇日期 = 搔菌日期 + 28 天；预计采收 = 搔菌数量 × 0.793；实际采收 = 预计采菇日当日鲜菇采收记录合计
        </span>
        {/* 多月份下载：Popover 月份多选，至少勾选 1 个月才能导出 */}
        <Popover>
          <PopoverTrigger asChild>
            <button className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors shrink-0">
              <Download className="size-3.5" />
              下载数据
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-3" align="end">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">选择导出月份</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setSelectedMonths(monthOptions)}
                    className="text-xs text-muted-foreground hover:text-primary"
                  >
                    全选
                  </button>
                  <button
                    onClick={() => setSelectedMonths([])}
                    className="text-xs text-muted-foreground hover:text-primary"
                  >
                    清空
                  </button>
                </div>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {monthOptions.length === 0 ? (
                  <div className="text-xs text-muted-foreground py-2 text-center">快照中无搔菌数据月份</div>
                ) : (
                  monthOptions.map((key) => (
                    <div key={key} className="flex items-center gap-2">
                      <Checkbox
                        checked={selectedMonths.includes(key)}
                        onCheckedChange={() => toggleMonth(key)}
                      />
                      <span className="text-xs">{key}</span>
                    </div>
                  ))
                )}
              </div>
              <button
                onClick={handleExport}
                disabled={selectedMonths.length === 0}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:pointer-events-none transition-colors"
              >
                <Download className="size-3.5" />
                导出 Excel（{selectedMonths.length} 个月）
              </button>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {result.rows.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">当月无搔菌产量数据</div>
      ) : (
        <div className="overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 z-10 bg-muted">
              <tr className="border-b border-border">
                <th className="px-3 py-2 text-left font-semibold text-foreground">搔菌日期</th>
                <th className="px-3 py-2 text-right font-semibold text-foreground">搔菌数量（袋）</th>
                <th className="px-3 py-2 text-left font-semibold text-foreground">预计采菇日期</th>
                <th className="px-3 py-2 text-right font-semibold text-foreground">预计采收（kg）</th>
                <th className="px-3 py-2 text-right font-semibold text-foreground">实际采收（kg）</th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, i) => (
                <tr key={row.seq} className={`border-b border-border/40 last:border-0 ${i % 2 === 1 ? 'bg-muted/20' : ''}`}>
                  <td className="px-3 py-1.5 text-foreground">{row.sojunDate}</td>
                  <td className="px-3 py-1.5 text-right text-foreground tabular-nums">{row.sojunQty.toLocaleString('zh-CN')}</td>
                  <td className="px-3 py-1.5 text-foreground">{row.harvestDate}</td>
                  <td className="px-3 py-1.5 text-right text-foreground tabular-nums">{fmtKg(row.expectedKg)}</td>
                  <td className="px-3 py-1.5 text-right text-foreground tabular-nums">{fmtKg(row.actualHarvestKg)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="sticky bottom-0 z-10 bg-muted">
              <tr className="border-t border-border">
                <td className="px-3 py-1.5 font-semibold text-foreground">合计</td>
                <td className="px-3 py-1.5 text-right font-semibold text-foreground tabular-nums">{result.totalSojunQty.toLocaleString('zh-CN')}</td>
                <td className="px-3 py-1.5"></td>
                <td className="px-3 py-1.5 text-right font-semibold text-foreground tabular-nums">{fmtKg(result.totalExpectedKg)}</td>
                <td className="px-3 py-1.5 text-right font-semibold text-foreground tabular-nums">{fmtKg(result.totalActualHarvestKg)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
