/**
 * 待完成任务备忘录 · 双孢菇生产部独立窗口页面（2026-12-12）
 *
 * 与鹿茸菇版共用 TaskMemoPanel，仅存储键不同（bsm_task_memo_items），
 * 两个部门的清单各自独立、互不覆盖。
 */

import { ClipboardList } from 'lucide-react';
import FloatWindowShell from './FloatWindowShell';
import TaskMemoPanel from '@/components/float/TaskMemoPanel';
import { BSM_TASK_MEMO_BASE_KEY } from '@/services/taskMemo';

export default function BsmTaskMemoWindowPage() {
  return (
    <FloatWindowShell
      title="待完成任务备忘录 · 双孢菇生产部"
      subtitle="双孢菇生产部 · 记录项目内容与预计完成时间"
      icon={<ClipboardList className="size-4" />}
    >
      <TaskMemoPanel storageKey={BSM_TASK_MEMO_BASE_KEY} />
    </FloatWindowShell>
  );
}
