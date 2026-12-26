import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, GripVertical, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { sortByNavOrder, type NavOrderState } from '@/services/navOrder';

interface NavOrderGroup {
  groupId: string;
  label: string;
  items: Array<{ key: string; label: string }>;
}

interface NavOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: NavOrderGroup[];
  order: NavOrderState;
  onSave: (next: NavOrderState) => void;
  onReset: () => void;
}

/**
 * 侧边栏功能模块排序（2026-11-29）
 *
 * 每个分组内的模块用「上移 / 下移」调整顺序；保存后写入 localStorage，
 * 并随备份包导出/导入。分组顺序、模块显隐不在此处调整。
 */
export default function NavOrderDialog({
  open,
  onOpenChange,
  groups,
  order,
  onSave,
  onReset,
}: NavOrderDialogProps) {
  /** 草稿：groupId → 已排序的模块 key 列表 */
  const [draft, setDraft] = useState<Record<string, string[]>>({});

  // 每次打开时按当前记忆重建草稿
  useEffect(() => {
    if (!open) return;
    const next: Record<string, string[]> = {};
    for (const group of groups) {
      next[group.groupId] = sortByNavOrder(group.items, order.groups[group.groupId]).map((item) => item.key);
    }
    setDraft(next);
    // 只在打开瞬间同步草稿，避免编辑过程中被外部 order 覆盖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const labelOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of groups) {
      for (const item of group.items) map.set(`${group.groupId}|${item.key}`, item.label);
    }
    return map;
  }, [groups]);

  const move = (groupId: string, index: number, delta: number) => {
    setDraft((prev) => {
      const list = [...(prev[groupId] || [])];
      const target = index + delta;
      if (target < 0 || target >= list.length) return prev;
      [list[index], list[target]] = [list[target], list[index]];
      return { ...prev, [groupId]: list };
    });
  };

  const handleSave = () => {
    onSave({ version: 1, groups: draft });
    onOpenChange(false);
  };

  const handleReset = () => {
    onReset();
    const next: Record<string, string[]> = {};
    for (const group of groups) next[group.groupId] = group.items.map((item) => item.key);
    setDraft(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[720px] max-h-[80vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>侧边栏功能模块排序</DialogTitle>
          <DialogDescription>
            调整各分组内功能模块的显示顺序；保存后本机记住，并随备份包导出/导入。
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto -mx-2 px-2 space-y-4 py-1">
          {groups.map((group) => {
            const keys = draft[group.groupId] || group.items.map((item) => item.key);
            if (keys.length === 0) return null;
            return (
              <div key={group.groupId}>
                <div className="text-xs font-semibold text-muted-foreground mb-1.5">{group.label}</div>
                <div className="rounded-lg border border-border overflow-hidden">
                  {keys.map((key, index) => (
                    <div
                      key={key}
                      className="flex items-center gap-2 px-2.5 py-1.5 text-sm border-b border-border last:border-b-0 bg-card"
                    >
                      <GripVertical className="size-3.5 text-muted-foreground/60 shrink-0" />
                      <span className="flex-1 min-w-0 truncate">
                        {labelOf.get(`${group.groupId}|${key}`) || key}
                      </span>
                      <button
                        type="button"
                        onClick={() => move(group.groupId, index, -1)}
                        disabled={index === 0}
                        className="size-6 inline-flex items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent disabled:opacity-30 disabled:cursor-not-allowed"
                        title="上移"
                      >
                        <ChevronUp className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => move(group.groupId, index, 1)}
                        disabled={index === keys.length - 1}
                        className="size-6 inline-flex items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent disabled:opacity-30 disabled:cursor-not-allowed"
                        title="下移"
                      >
                        <ChevronDown className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={handleReset} className="gap-1.5 mr-auto">
            <RotateCcw className="size-4" />
            恢复默认
          </Button>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={handleSave}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
