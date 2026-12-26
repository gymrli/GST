/**
 * 应用内悬浮窗宿主（Web 端 / Electron 独立窗口不可用时的兜底形态）
 *
 * 由 Layout 渲染并托管「当前打开了哪个功能」，每个功能一个
 * 可拖动、可缩放、非模态的悬浮窗，互不阻塞主界面操作。
 *
 * 2026-12-12：双孢菇生产部复刻了「出勤查询 / 任务记录」两项。
 * 这里按功能键分流数据源——鹿茸菇取 PersonnelContext，双孢菇取 BsmContext，
 * 备忘录则按部门传不同的存储键，四项功能共用一个面板实现但数据完全隔离。
 */

import { CalendarCheck, ClipboardList } from 'lucide-react';
import FloatingWindow from './FloatingWindow';
import AttendanceQueryPanel from './AttendanceQueryPanel';
import TaskMemoPanel from './TaskMemoPanel';
import { usePersonnelData } from '@/context/PersonnelContext';
import { useBsmData } from '@/context/BsmContext';
import {
  FLOAT_FEATURES,
  getFloatMemoBaseKey,
  isAttendanceQueryKey,
  isBsmFloatKey,
  isTaskMemoKey,
  type FloatFeatureKey,
} from '@/services/floatWindowBridge';
import { BSM_TASK_MEMO_BASE_KEY } from '@/services/taskMemo';

interface FloatingFeatureHostProps {
  /** 当前展开的功能（null = 全部关闭） */
  active: FloatFeatureKey | null;
  onClose: () => void;
}

export default function FloatingFeatureHost({ active, onClose }: FloatingFeatureHostProps) {
  // 两个 Context 都无条件调用（hooks 规则），实际用哪一份由功能键决定
  const { employees, attendanceRecords } = usePersonnelData();
  const { bsmEmployees, bsmAttendanceRecords } = useBsmData();

  if (!active) return null;
  const meta = FLOAT_FEATURES[active];
  const isBsm = isBsmFloatKey(active);
  const isAttendance = isAttendanceQueryKey(active);

  return (
    <FloatingWindow
      open
      storageKey={`inline-${active}`}
      title={meta.label}
      subtitle={
        isAttendance
          ? `仅查询 · ${isBsm ? '双孢菇' : '鹿茸菇'}数据与「智能考勤」同源，不可修改`
          : `${isBsm ? '双孢菇' : '鹿茸菇'}生产部 · 记录项目内容与预计完成时间`
      }
      icon={
        isAttendance
          ? <CalendarCheck className="size-4" />
          : <ClipboardList className="size-4" />
      }
      defaultWidth={meta.width}
      defaultHeight={meta.height}
      onClose={onClose}
      headerExtra={
        <span className="text-2xs text-muted-foreground whitespace-nowrap mr-1">可拖动</span>
      }
    >
      {isAttendanceQueryKey(active) && (
        <AttendanceQueryPanel
          employees={isBsm ? bsmEmployees : employees}
          attendanceRecords={isBsm ? bsmAttendanceRecords : attendanceRecords}
        />
      )}
      {isTaskMemoKey(active) && (
        <TaskMemoPanel
          storageKey={getFloatMemoBaseKey(active) || BSM_TASK_MEMO_BASE_KEY}
        />
      )}
    </FloatingWindow>
  );
}
