/**
 * 人员出勤查询 · 双孢菇生产部独立窗口页面（2026-12-12）
 *
 * 与鹿茸菇版完全同构，唯一区别是取数作用域：`usePersonnelSnapshot('bsm')`
 * 只读 bsm_employees / bsm_attendance_records，不会碰到鹿茸菇的人员与考勤。
 */

import { CalendarCheck, Loader2 } from 'lucide-react';
import FloatWindowShell from './FloatWindowShell';
import AttendanceQueryPanel from '@/components/float/AttendanceQueryPanel';
import { usePersonnelSnapshot } from '@/hooks/usePersonnelSnapshot';

export default function BsmAttendanceQueryWindowPage() {
  const { employees, attendanceRecords, ready } = usePersonnelSnapshot('bsm');

  return (
    <FloatWindowShell
      title="人员出勤查询 · 双孢菇生产部"
      subtitle="仅查询 · 数据与双孢菇「智能考勤」同源，不可修改"
      icon={<CalendarCheck className="size-4" />}
    >
      {!ready ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2">
          <Loader2 className="size-5 text-primary animate-spin" />
          <span className="text-xs text-muted-foreground">正在读取双孢菇人员与考勤数据...</span>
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
