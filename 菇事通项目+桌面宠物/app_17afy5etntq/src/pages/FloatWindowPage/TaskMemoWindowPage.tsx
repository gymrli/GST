/**
 * 待完成任务备忘录 · 独立窗口页面
 *
 * 与「应用内悬浮窗」共用 TaskMemoPanel；数据直接读写按用户隔离的 localStorage，
 * 并通过全局修订号与其它窗口保持同步。
 */

import { ClipboardList } from 'lucide-react';
import FloatWindowShell from './FloatWindowShell';
import TaskMemoPanel from '@/components/float/TaskMemoPanel';

export default function TaskMemoWindowPage() {
  return (
    <FloatWindowShell
      title="待完成任务备忘录"
      subtitle="记录项目内容与预计完成时间"
      icon={<ClipboardList className="size-4" />}
    >
      <TaskMemoPanel />
    </FloatWindowShell>
  );
}
