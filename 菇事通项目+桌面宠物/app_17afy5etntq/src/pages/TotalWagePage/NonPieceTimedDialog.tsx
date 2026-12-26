/**
 * 非计件计时录入弹窗（2026-12-05 用户需求）
 *
 * 入口：总工资核算页顶部「非计件计时录入」（绩效考核录入旁）。
 * 录入：姓名 / 日期 / 计时出勤（小时）/ 备注说明。
 * 生效：小时叠加进该人「鹿茸菇计时（小时）」列，按 13 元/小时计入「鹿茸菇计时（元）」；
 *       每条记录同时写进任务备忘录留痕（一次保存合并成一条）。
 */

import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Clock, Plus, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  NON_PIECE_TIMED_RATE,
  addNonPieceTimedRecords,
  effectiveNonPieceHours,
  loadNonPieceTimed,
  recordsOfMonth,
  removeNonPieceTimedRecord,
  summarizeNonPieceTimed,
  type NonPieceTimedStore,
} from './nonPieceTimed';

interface NonPieceTimedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 归属月份 YYYY-MM */
  monthKey: string;
  /** 人员名单（用于姓名建议） */
  names: string[];
  /**
   * 2026-12-15：包月计时核算已覆盖的日期（姓名 → 日号[]）
   *
   * 这些天已发过「出勤工资 / 计时工资」，再录非计件计时会重复发钱 → 计算时自动忽略。
   * 面板据此对包月人员给出提示，并把被忽略的小时从汇总里扣掉。
   */
  coveredDaysByName?: Record<string, number[]>;
  /** 保存后回传最新存储（父页据此重算） */
  onSaved: (store: NonPieceTimedStore) => void;
}

const todayStr = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export default function NonPieceTimedDialog({
  open, onOpenChange, monthKey, names, coveredDaysByName, onSaved,
}: NonPieceTimedDialogProps) {
  const [store, setStore] = useState<NonPieceTimedStore>(() => loadNonPieceTimed());
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const [hours, setHours] = useState('');
  const [note, setNote] = useState('');
  /** 姓名检索（2026-12-17）：过滤已录入明细与按人汇总 */
  const [keyword, setKeyword] = useState('');

  // 打开时重读（可能与其它窗口/上传同步过）
  useEffect(() => {
    if (!open) return;
    setStore(loadNonPieceTimed());
    setKeyword('');
    const now = new Date();
    const isCurrentMonth = monthKey === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    setDate(isCurrentMonth ? todayStr() : `${monthKey}-01`);
  }, [open, monthKey]);

  const records = useMemo(() => recordsOfMonth(store, monthKey), [store, monthKey]);
  const kw = keyword.trim();
  const filteredRecords = useMemo(
    () => (kw ? records.filter(r => r.name.includes(kw)) : records),
    [records, kw],
  );
  const summary = useMemo(() => summarizeNonPieceTimed(records), [records]);
  const summaryEntries = useMemo(() => {
    const entries = [...summary.entries()];
    return kw ? entries.filter(([nm]) => nm.includes(kw)) : entries;
  }, [summary, kw]);
  /** 某人的「包月已覆盖日」集合 */
  const coveredOf = (nm: string): Set<number> | undefined => {
    const arr = coveredDaysByName?.[nm];
    return arr && arr.length > 0 ? new Set(arr) : undefined;
  };
  const totalHours = useMemo(
    () => Math.round(records.reduce((s, r) => s + r.hours, 0) * 100) / 100,
    [records],
  );
  /** 生效小时 / 被忽略小时（包月已覆盖的天）——与工资核算同一口径 */
  const { totalEffectiveHours, totalSkippedHours } = useMemo(() => {
    let kept = 0;
    let skipped = 0;
    for (const [nm, s] of summary) {
      const eff = effectiveNonPieceHours(s, coveredOf(nm));
      kept += eff.hours;
      skipped += eff.skippedHours;
    }
    return {
      totalEffectiveHours: Math.round(kept * 100) / 100,
      totalSkippedHours: Math.round(skipped * 100) / 100,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary, coveredDaysByName]);
  const totalPay = Math.round(totalEffectiveHours * NON_PIECE_TIMED_RATE * 100) / 100;

  /** 当前输入的人是否已有包月计时覆盖（提示用） */
  const inputCoveredDays = useMemo(
    () => coveredDaysByName?.[name.trim()] ?? [],
    [coveredDaysByName, name],
  );

  const handleAdd = () => {
    const nm = name.trim();
    const h = Number(hours);
    if (!nm) { toast.error('请填写姓名'); return; }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast.error('请选择日期'); return; }
    if (!date.startsWith(monthKey)) { toast.error(`日期需在 ${monthKey} 当月`); return; }
    if (!Number.isFinite(h) || h <= 0) { toast.error('计时出勤需大于 0 小时'); return; }
    const dayNo = Number(date.slice(8, 10));
    const covered = (coveredDaysByName?.[nm] ?? []).includes(dayNo);
    const next = addNonPieceTimedRecords(store, monthKey, [{ date, name: nm, hours: h, note: note.trim() }]);
    setStore(next);
    onSaved(next);
    setName('');
    setHours('');
    setNote('');
    if (covered) {
      toast.warning(
        `已记录 ${nm} ${date} ${h} 小时；但该日已被「包月计时核算」覆盖，不会重复计入工资`,
      );
    } else {
      toast.success(`已录入 ${nm} ${date} ${h} 小时（按 ${NON_PIECE_TIMED_RATE} 元/小时计入鹿茸菇计时）`);
    }
  };

  const handleRemove = (id: string) => {
    const next = removeNonPieceTimedRecord(store, monthKey, id);
    setStore(next);
    onSaved(next);
    toast.success('已删除该条记录');
  };

  const list = Array.from(names).sort((a, b) => a.localeCompare(b, 'zh-CN'));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[960px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3 pr-8">
            <DialogTitle className="flex items-center gap-2">
              <Clock className="size-4" /> 非计件计时录入 · {monthKey}
            </DialogTitle>
            <div className="relative w-52 shrink-0">
              <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
              <Input
                value={keyword}
                onChange={e => setKeyword(e.target.value)}
                placeholder="姓名检索"
                className="h-8 pl-7 pr-7 text-xs"
              />
              {keyword && (
                <button
                  type="button"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  title="清空检索"
                  onClick={() => setKeyword('')}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>
        </DialogHeader>

        <div className="text-xs text-muted-foreground">
          适用于没有计件产量的辅助/临时人员。小时累加到「鹿茸菇计时（小时）」列，按
          <span className="font-medium text-foreground"> {NON_PIECE_TIMED_RATE} 元/小时 </span>
          计入「鹿茸菇计时（元）」，完整记录写入任务备忘录。
        </div>

        {/* 2026-12-15：包月人员录入提示（按日去重，避免重复发薪） */}
        {inputCoveredDays.length > 0 && (
          <div className="text-xs bg-warning/10 text-warning border border-warning/25 rounded-md px-3 py-2">
            ⚠ 「{name.trim()}」核算方式为包月，包月计时核算已覆盖 {inputCoveredDays.length} 天
            {inputCoveredDays.length > 0 && `（${inputCoveredDays.slice(0, 8).join('、')}${inputCoveredDays.length > 8 ? '…' : ''}）`}
            ：这些天再录非计件计时会<strong>自动忽略</strong>（不重复发放）；未覆盖的日期仍照常按{' '}
            {NON_PIECE_TIMED_RATE} 元/小时补录。
          </div>
        )}

        {/* 录入表单 */}
        <div className="grid grid-cols-[1.2fr_1fr_0.7fr_1.6fr_auto] gap-2 items-end">
          <div>
            <label className="text-2xs text-muted-foreground">姓名</label>
            <Input
              list="npt-name-list"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="输入或选择姓名"
              className="h-8 text-xs"
            />
            <datalist id="npt-name-list">
              {list.map(n => <option key={n} value={n} />)}
            </datalist>
          </div>
          <div>
            <label className="text-2xs text-muted-foreground">日期</label>
            <Input
              type="date"
              value={date}
              min={`${monthKey}-01`}
              max={`${monthKey}-31`}
              onChange={e => setDate(e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div>
            <label className="text-2xs text-muted-foreground">计时出勤（小时）</label>
            <Input
              type="number"
              min={0}
              step={0.5}
              value={hours}
              onChange={e => setHours(e.target.value)}
              placeholder="0"
              className="h-8 text-xs"
            />
          </div>
          <div>
            <label className="text-2xs text-muted-foreground">备注说明</label>
            <Input
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="如：设备检修、临时补班"
              className="h-8 text-xs"
            />
          </div>
          <Button size="sm" className="h-8 text-xs" onClick={handleAdd}>
            <Plus className="size-3.5 mr-1" /> 添加
          </Button>
        </div>

        {/* 已录入明细 */}
        <div className="border border-border rounded-md overflow-hidden">
          <div className="max-h-[42vh] overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 sticky top-0">
                <tr>
                  <th className="text-left px-2 py-1.5 font-medium">日期</th>
                  <th className="text-left px-2 py-1.5 font-medium">姓名</th>
                  <th className="text-right px-2 py-1.5 font-medium">计时（小时）</th>
                  <th className="text-left px-2 py-1.5 font-medium">备注说明</th>
                  <th className="text-right px-2 py-1.5 font-medium">金额（元）</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {filteredRecords.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-2 py-6 text-center text-muted-foreground">
                      {records.length === 0
                        ? '本月还没有非计件计时记录'
                        : `未找到姓名包含「${kw}」的记录`}
                    </td>
                  </tr>
                )}
                {filteredRecords.map(r => (
                  <tr key={r.id} className="border-t border-border/60">
                    <td className="px-2 py-1.5">{r.date}</td>
                    <td className="px-2 py-1.5">{r.name}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{r.hours}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">{r.note || '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">
                      {(Math.round(r.hours * NON_PIECE_TIMED_RATE * 100) / 100).toFixed(2)}
                    </td>
                    <td className="px-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-6 text-muted-foreground hover:text-destructive"
                        onClick={() => handleRemove(r.id)}
                        title="删除该条记录"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* 按人汇总（2026-12-15：按日去重后显示「生效小时」，被忽略的另标注） */}
        {summary.size > 0 && (
          <div className="text-xs text-muted-foreground space-y-0.5">
            {summaryEntries.length === 0 && (
              <div>按人汇总中未找到姓名包含「{kw}」的人员</div>
            )}
            {summaryEntries.map(([nm, s]) => {
              const eff = effectiveNonPieceHours(s, coveredOf(nm));
              return (
                <div key={nm}>
                  <span className="text-foreground font-medium">{nm}</span>：{eff.hours} 小时 →{' '}
                  {(Math.round(eff.hours * NON_PIECE_TIMED_RATE * 100) / 100).toFixed(2)} 元
                  {eff.skippedHours > 0 && (
                    <span className="ml-1 text-warning">
                      （包月已覆盖 {eff.skippedDays.length} 天，已忽略 {eff.skippedHours} 小时，不参与工资）
                    </span>
                  )}
                  <span className="ml-1">（{s.note}）</span>
                </div>
              );
            })}
          </div>
        )}

        <DialogFooter className="items-center justify-between sm:justify-between">
          <div className="text-xs">
            本月合计 <span className="font-medium text-foreground">{totalEffectiveHours}</span> 小时 ·{' '}
            <span className="font-medium text-foreground">{totalPay.toFixed(2)}</span> 元
            {totalSkippedHours > 0 && (
              <span className="ml-2 text-warning">
                （另有 {totalSkippedHours} 小时因包月已覆盖被忽略）
              </span>
            )}
            {totalSkippedHours > 0 && totalHours !== totalEffectiveHours && (
              <span className="ml-1 text-muted-foreground">｜录入合计 {totalHours} 小时</span>
            )}
          </div>
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => onOpenChange(false)}>
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
