/**
 * 鹿茸菇人员日报·复制弹窗（2026-10-14 新增）
 *
 * 入口：生产监测-监测看板「员工一览」卡右上角「复制日报」按钮。
 * 交互：先选日期（默认北京时间今天）→ 实时预览报表文本 → 「复制」写入剪贴板。
 *
 * 口径与生成逻辑见同级 staffDailyReport.ts（纯函数，可交叉验证）。
 */

import { useMemo, useState } from 'react';
import { Copy, CalendarDays } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import DatePicker from '@/components/DatePicker';
import type { IAttendanceRecord, IEmployee } from '@/data/personnel';
import { buildStaffDailyReport } from '../staffDailyReport';

interface StaffDailyReportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 鹿茸菇人员档案（人员信息页同源） */
  employees: IEmployee[];
  /** 鹿茸菇考勤记录 */
  attendanceRecords: IAttendanceRecord[];
}

/** 复制文本到剪贴板：优先 Async Clipboard API，失败回退 textarea + execCommand */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 回退到 execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export default function StaffDailyReportDialog({
  open,
  onOpenChange,
  employees,
  attendanceRecords,
}: StaffDailyReportDialogProps) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [day, setDay] = useState(now.getDate());

  const report = useMemo(
    () => buildStaffDailyReport({ employees, attendanceRecords, year, month, day }),
    [employees, attendanceRecords, year, month, day],
  );

  const handleCopy = async () => {
    const ok = await copyToClipboard(report.text);
    if (ok) {
      toast.success('鹿茸菇人员日报已复制到剪贴板');
    } else {
      toast.error('复制失败，请手动选中文本复制');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <CalendarDays className="size-4 text-primary" />
            鹿茸菇人员日报
          </DialogTitle>
          <DialogDescription>
            统计范围：鹿茸菇生产部；脱岗以当日考勤「缺勤」判定；如需其它日期可在下方切换。
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-muted-foreground">日报日期：</span>
          <DatePicker
            year={year}
            month={month}
            day={day}
            onDateChange={({ year: y, month: m, day: d }) => {
              setYear(y);
              setMonth(m);
              setDay(d);
            }}
          />
          <span className="text-xs text-muted-foreground">
            昨日在职 {report.yesterdayActive} 人 · 异动 {report.changeTotal} 人 · 新入职{' '}
            {report.newHireTotal} 人 · 今日在职 {report.todayActive} 人 · 男 {report.maleCount} / 女{' '}
            {report.femaleCount}
          </span>
        </div>

        <textarea
          readOnly
          value={report.text}
          rows={14}
          spellCheck={false}
          className="w-full resize-none rounded-md border border-border bg-muted/30 p-3 text-xs leading-6 font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
        />

        <DialogFooter className="gap-2">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
          <Button size="sm" onClick={handleCopy}>
            <Copy className="size-3.5" />
            复制
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
