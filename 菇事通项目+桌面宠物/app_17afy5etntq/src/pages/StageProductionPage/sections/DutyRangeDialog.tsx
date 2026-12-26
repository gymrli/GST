/**
 * 人员薪资核算设定弹窗（2026-11-22 用户需求）
 *
 * 从「月度计件预览总表」或「总工资核算-工资核算总表」点击人员姓名打开：
 *   ① 计时出勤日期 *日 ~ *日 → 预览表这些天显示「包月计时逻辑金额」；
 *   ② 班组长日期 *日 ~ *日 → 预览表这些天显示「当日平均工资 × 小组长系数」金额，
 *      并且影响绩效天数口径（计件绩效按 计件日 + 班组长日 计）；
 *   ③ 上月已是班组长的人员，本月班组长日期默认整月（由调用方通过 `defaultLeader` 传入）。
 *
 * 同一天两边都填 → 按班组长算（避免同一天重复给钱）。
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import type { IDutyRange } from '@/services/dutyRanges';

export interface IDutyRangeDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 人员姓名 */
  name: string;
  year: number;
  month: number;
  daysInMonth: number;
  /** 当前已保存的设定 */
  range?: IDutyRange;
  /** 班组长日期的默认区间（上月已是班组长 → 整月）；仅在无已保存设定时使用 */
  defaultLeader?: { from?: number; to?: number };
  /** 当前模块名（如「第三阶段」「鲜菇采收」），只用于说明文案 */
  stageLabel?: string;
  /** 本人本月是否为班组长（用于提示文案） */
  isLeader?: boolean;
  onSave: (range: IDutyRange) => void;
}

/** 数字输入框（日号 1..daysInMonth；清空 = undefined） */
function DayInput({
  value,
  onChange,
  daysInMonth,
  name,
  label,
}: {
  value?: number;
  onChange: (v?: number) => void;
  daysInMonth: number;
  name: string;
  label: string;
}) {
  return (
    <Input
      type="number"
      name={name}
      aria-label={label}
      min={1}
      max={daysInMonth}
      step={1}
      value={value ?? ''}
      placeholder="—"
      onChange={e => {
        const raw = e.target.value;
        if (raw === '') { onChange(undefined); return; }
        const n = Math.floor(Number(raw));
        if (!Number.isFinite(n)) return;
        onChange(Math.min(daysInMonth, Math.max(1, n)));
      }}
      onWheel={e => { (e.target as HTMLInputElement).blur(); }}
      className="h-8 w-16 text-xs text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
    />
  );
}

export default function DutyRangeDialog({
  open,
  onOpenChange,
  name,
  year,
  month,
  daysInMonth,
  range,
  defaultLeader,
  stageLabel,
  isLeader,
  onSave,
}: IDutyRangeDialogProps) {
  const [timedFrom, setTimedFrom] = useState<number | undefined>();
  const [timedTo, setTimedTo] = useState<number | undefined>();
  const [leaderFrom, setLeaderFrom] = useState<number | undefined>();
  const [leaderTo, setLeaderTo] = useState<number | undefined>();

  /** 打开时回填：已保存值优先；无保存值时班组长日期按默认（整月）预填 */
  useEffect(() => {
    if (!open) return;
    const hasSaved = !!range && (range.timedFrom || range.timedTo || range.leaderFrom || range.leaderTo);
    setTimedFrom(range?.timedFrom);
    setTimedTo(range?.timedTo);
    if (hasSaved) {
      setLeaderFrom(range?.leaderFrom);
      setLeaderTo(range?.leaderTo);
    } else {
      setLeaderFrom(defaultLeader?.from);
      setLeaderTo(defaultLeader?.to);
    }
  }, [open, range, defaultLeader]);

  const summary = useMemo(() => {
    const fmt = (a?: number, b?: number) => {
      if (!a || !b) return '';
      return a === b ? `${a}日` : `${a}~${b}日`;
    };
    const t = fmt(timedFrom, timedTo);
    const l = fmt(leaderFrom, leaderTo);
    const parts: string[] = [];
    parts.push(t ? `计时：${t}` : '计时：未设');
    parts.push(l ? `班组长：${l}` : '班组长：未设');
    return parts.join(' · ');
  }, [timedFrom, timedTo, leaderFrom, leaderTo]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle>薪资核算设定 · {name || '未命名'}</DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {year}年{month}月{stageLabel ? ` · ${stageLabel}` : ''}
            {isLeader ? ' · 本人为班/组长' : ''}
            <br />
            计时出勤日期 → 当日按「包月计时」金额显示与核算；
            班组长日期 → 当日按「当日计件平均工资 × 小组长系数」核算（忽略当天本人计件记录），并影响绩效天数。
            同一天两边都填时按班组长算。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {/* 计时出勤日期 */}
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-center gap-2">
              <Label className="text-xs font-medium w-24 shrink-0">计时出勤日期</Label>
              <DayInput
                name="duty-timed-from"
                label="计时出勤起始日"
                value={timedFrom}
                onChange={setTimedFrom}
                daysInMonth={daysInMonth}
              />
              <span className="text-xs text-muted-foreground">日至</span>
              <DayInput
                name="duty-timed-to"
                label="计时出勤结束日"
                value={timedTo}
                onChange={setTimedTo}
                daysInMonth={daysInMonth}
              />
              <span className="text-xs text-muted-foreground">日</span>
              <div className="ml-auto flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 text-2xs px-2"
                  onClick={() => { setTimedFrom(1); setTimedTo(daysInMonth); }}
                >
                  整月
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 text-2xs px-2"
                  onClick={() => { setTimedFrom(undefined); setTimedTo(undefined); }}
                >
                  清空
                </Button>
              </div>
            </div>
            <p className="text-2xs text-muted-foreground">
              这些天按「底薪 ÷ 满勤天数 × 出勤权重 + 加班 × 计时单价」显示与核算；未出勤的日子照旧留空。
            </p>
          </div>

          {/* 班组长日期 */}
          <div className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-center gap-2">
              <Label className="text-xs font-medium w-24 shrink-0">班组长日期</Label>
              <DayInput
                name="duty-leader-from"
                label="班组长起始日"
                value={leaderFrom}
                onChange={setLeaderFrom}
                daysInMonth={daysInMonth}
              />
              <span className="text-xs text-muted-foreground">日至</span>
              <DayInput
                name="duty-leader-to"
                label="班组长结束日"
                value={leaderTo}
                onChange={setLeaderTo}
                daysInMonth={daysInMonth}
              />
              <span className="text-xs text-muted-foreground">日</span>
              <div className="ml-auto flex items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 text-2xs px-2"
                  onClick={() => { setLeaderFrom(1); setLeaderTo(daysInMonth); }}
                >
                  整月
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 text-2xs px-2"
                  onClick={() => { setLeaderFrom(undefined); setLeaderTo(undefined); }}
                >
                  清空
                </Button>
              </div>
            </div>
            <p className="text-2xs text-muted-foreground">
              这些天按「当日计件平均工资 × 小组长系数」核算，当天本人的计件记录不再计入；
              计件绩效按「计件日 + 班组长日」的天数计算。
            </p>
          </div>

          <div className={cn(
            'text-2xs rounded-md px-2 py-1.5 border',
            'bg-info/10 border-info/25 text-info',
          )}>
            当前：{summary}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>取消</Button>
          <Button
            size="sm"
            onClick={() => {
              onSave({
                timedFrom,
                timedTo,
                leaderFrom,
                leaderTo,
              });
              onOpenChange(false);
            }}
          >
            保存并重算
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
