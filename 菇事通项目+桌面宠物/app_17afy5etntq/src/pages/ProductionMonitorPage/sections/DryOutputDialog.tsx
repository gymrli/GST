/**
 * 干菇每日烘干产量 · 手动录入弹窗（2026-12-12 新增）
 *
 * 入口：生产监测-监测看板-生产数据统计「干菇数据」卡（点击卡片打开）。
 * 结构：表头 = 六类干菇等级（kg），左侧 = 日期（YYYY-MM-DD），每天一行。
 * 口径：烘干产量暂时没有系统数据源，先手工按天录入，等有来源后改为自动取数
 *       （届时只需替换 services/dryOutput 的取数，本表单可保留为补录/校对入口）。
 *
 * 权限：无「生产监测」编辑权时整表只读（数字照常展示）。
 */

import { useEffect, useMemo, useState } from 'react';
import { Thermometer, Info } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { MonthPicker } from '@/components/DatePicker';
import {
  DRY_GRADE_COLUMNS,
  dryDateKey,
  emptyDryRow,
  loadDryOutputs,
  setDryOutputCell,
  sumDryGradesForMonth,
  sumDryRow,
  type DryGradeKey,
  type DryOutputMap,
} from '@/services/dryOutput';

interface DryOutputDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 打开时定位的月份 YYYY-MM（默认跟随看板当前选择） */
  monthKey: string;
  /** 是否有编辑权（false → 只读） */
  editable: boolean;
}

export default function DryOutputDialog({
  open,
  onOpenChange,
  monthKey,
  editable,
}: DryOutputDialogProps) {
  const [map, setMap] = useState<DryOutputMap>(() => loadDryOutputs());
  const [year, setYear] = useState(() => Number(monthKey.slice(0, 4)) || new Date().getFullYear());
  const [month, setMonth] = useState(() => Number(monthKey.slice(5, 7)) || new Date().getMonth() + 1);

  // 每次打开都重新读盘 + 跟随看板月份（用户可能刚切了月）
  useEffect(() => {
    if (!open) return;
    setMap(loadDryOutputs());
    setYear(Number(monthKey.slice(0, 4)) || new Date().getFullYear());
    setMonth(Number(monthKey.slice(5, 7)) || new Date().getMonth() + 1);
  }, [open, monthKey]);

  const daysInMonth = useMemo(() => new Date(year, month, 0).getDate(), [year, month]);
  const monthTotals = useMemo(() => sumDryGradesForMonth(map, year, month), [map, year, month]);
  const monthGrand = useMemo(
    () => Math.round(DRY_GRADE_COLUMNS.reduce((s, c) => s + monthTotals[c.key], 0) * 100) / 100,
    [monthTotals],
  );

  const handleCell = (date: string, grade: DryGradeKey, raw: string) => {
    if (!editable) return;
    const value = Number(raw);
    setMap(setDryOutputCell(date, grade, Number.isFinite(value) ? value : 0));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[min(1100px,95vw)] max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Thermometer className="size-4 text-warning" />
            干菇每日烘干产量录入（kg）
          </DialogTitle>
          <DialogDescription>
            按天录入六类干菇重量（kg）。当前没有自动数据来源，先由人工填报；
            看板「干菇数据」卡按选定月 / 日汇总这里的录入值。录入即保存，换设备下载数据不会丢。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 py-1">
          <MonthPicker
            year={year}
            month={month}
            onMonthChange={({ year: y, month: m }) => {
              setYear(y);
              setMonth(m);
            }}
          />
          <span className="text-xs text-muted-foreground">
            本月合计 <span className="font-semibold text-foreground tabular-nums">{monthGrand.toLocaleString('zh-CN')}</span> kg
          </span>
          {!editable && (
            <span className="inline-flex items-center gap-1 text-2xs text-warning bg-warning/10 border border-warning/25 rounded px-2 py-0.5">
              <Info className="size-3" />
              当前账号无编辑权限，仅可查看
            </span>
          )}
          <div className="flex-1" />
          <span className="text-2xs text-muted-foreground">单位：kg · 日期：年-月-日</span>
        </div>

        <div className="flex-1 min-h-0 overflow-auto border border-border rounded-md">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
              <tr className="border-b border-border text-muted-foreground">
                <th className="text-left py-2 px-2 w-28 font-medium">日期</th>
                {DRY_GRADE_COLUMNS.map((c) => (
                  <th key={c.key} className="text-right py-2 px-2 font-medium">
                    {c.label}
                    <span className="ml-0.5 text-2xs font-normal">(kg)</span>
                  </th>
                ))}
                <th className="text-right py-2 px-2 w-20 font-medium">当日合计</th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                const date = dryDateKey(year, month, day);
                const row = map[date] || emptyDryRow();
                const dayTotal = sumDryRow(map[date]);
                return (
                  <tr key={date} className="border-b border-border/50 hover:bg-muted/20">
                    <td className="py-1 px-2 text-muted-foreground tabular-nums">{date}</td>
                    {DRY_GRADE_COLUMNS.map((c) => (
                      <td key={c.key} className="py-1 px-1 text-right">
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          inputMode="decimal"
                          disabled={!editable}
                          value={row[c.key] ? String(row[c.key]) : ''}
                          onChange={(e) => handleCell(date, c.key, e.target.value)}
                          placeholder="—"
                          className="w-[78px] h-7 rounded border border-input bg-background px-1.5 text-right text-xs tabular-nums outline-none focus:ring-1 focus:ring-primary/40 disabled:bg-muted/40 disabled:text-muted-foreground"
                          title={`${date} ${c.label}（kg）`}
                        />
                      </td>
                    ))}
                    <td className="py-1 px-2 text-right tabular-nums font-medium text-foreground">
                      {dayTotal > 0 ? dayTotal.toLocaleString('zh-CN') : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="sticky bottom-0 bg-muted/80 backdrop-blur">
              <tr className="border-t border-border text-foreground">
                <td className="py-2 px-2 font-medium">本月合计</td>
                {DRY_GRADE_COLUMNS.map((c) => (
                  <td key={c.key} className="py-2 px-2 text-right tabular-nums font-medium">
                    {monthTotals[c.key] > 0 ? monthTotals[c.key].toLocaleString('zh-CN') : '—'}
                  </td>
                ))}
                <td className="py-2 px-2 text-right tabular-nums font-bold">
                  {monthGrand > 0 ? monthGrand.toLocaleString('zh-CN') : '—'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="text-2xs text-muted-foreground bg-muted/40 border border-border rounded-md px-3 py-1.5">
          说明：留空视为 0，录入后立即保存；等烘干产量接入系统数据源后，本表自动停用为「补录 / 校对」入口。
        </div>
      </DialogContent>
    </Dialog>
  );
}
