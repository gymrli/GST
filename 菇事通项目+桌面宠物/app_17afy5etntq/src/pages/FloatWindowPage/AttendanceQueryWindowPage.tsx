/**
 * 人员出勤查询 · 独立窗口页面（Electron 系统窗口 / 浏览器标签直开）
 *
 * 与「应用内悬浮窗」共用 AttendanceQueryPanel，这里只负责：
 *   1. 独立窗口外壳（自绘标题栏，可拖动/置顶/最小化）
 *   2. 直接从存储层取人员与考勤快照（独立窗口不在 Layout 树内，
 *      拿不到 PersonnelContext），并跟随全局修订号自动刷新
 */

import { CalendarCheck } from 'lucide-react';
import FloatWindowShell from './FloatWindowShell';
import AttendanceQueryPanel from '@/components/float/AttendanceQueryPanel';
import { usePersonnelSnapshot } from '@/hooks/usePersonnelSnapshot';
import { Loader2 } from 'lucide-react';

export default function AttendanceQueryWindowPage() {
  const { employees, attendanceRecords, ready } = usePersonnelSnapshot();

  return (
    <FloatWindowShell
      title="人员出勤查询"
      subtitle="仅查询 · 数据与「智能考勤」同源，不可修改"
      icon={<CalendarCheck className="size-4" />}
    >
      {!ready ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2">
          <Loader2 className="size-5 text-primary animate-spin" />
          <span className="text-xs text-muted-foreground">正在读取人员与考勤数据...</span>
        </div>
      ) : (
        <AttendanceQueryPanel
          employees={employees}
          attendanceRecords={attendanceRecords}
          ready={ready}
        />
      )}
    </FloatWindowShell>
  );
}
