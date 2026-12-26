/**
 * 任务备忘录弹窗（2026-10-14 增量，需求 4④）
 *
 * 在「总工资核算」页直接调取任务备忘录（复用独立窗口同款面板 TaskMemoPanel），
 * 支持新增 / 编辑 / 完成 / 删除 / 筛选 / 搜索；数据与独立窗口、备忘录页共用同一份存储。
 */

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import TaskMemoPanel from '@/components/float/TaskMemoPanel';

interface TaskMemoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function TaskMemoDialog({ open, onOpenChange }: TaskMemoDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[960px] p-0 overflow-hidden">
        <DialogHeader className="px-4 pt-4 pb-2 border-b border-border">
          <DialogTitle>任务备忘录</DialogTitle>
        </DialogHeader>
        <div className="h-[68vh] min-h-[380px] overflow-hidden">
          <TaskMemoPanel />
        </div>
      </DialogContent>
    </Dialog>
  );
}
