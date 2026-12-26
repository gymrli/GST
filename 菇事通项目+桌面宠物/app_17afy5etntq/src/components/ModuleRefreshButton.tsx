/**
 * 模块级「刷新」按钮（2026-12-17）
 *
 * 语义（硬约束，各页 onRefresh 必须遵守）：
 *   - 只按**当前本地记录**重算本模块的派生结果（汇总 / 交叉校验 / 图表 / 缓存）；
 *   - **绝不写入业务数据**：不调 set*Records、不写 IndexedDB、不触发 markDataChanged /
 *     自动上传，也不改动任何一条已录入记录的内容与字段；
 *   - 因此本按钮不产生任何持久化写回，关掉程序再打开，原始数据与刷新前逐字段一致。
 *
 * 每个模块自己决定「重算什么、清哪些缓存」（见各页 onRefresh 的实现与注释）。
 */
import { useCallback, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';

export interface ModuleRefreshButtonProps {
  /** 模块名（用于提示文案，如「智能考勤」） */
  moduleLabel: string;
  /** 重算回调：清本模块派生缓存 / 递增重算令牌；禁止在这里写业务数据 */
  onRefresh: () => void;
  /** 悬浮说明（默认解释「只重算、不改数据」） */
  title?: string;
  className?: string;
}

/**
 * 统一的模块刷新入口按钮。
 *
 * 视觉与其他工具条按钮一致（h-8、text-xs、边框），点击后图标短暂旋转 + toast 回执，
 * 让用户明确知道「刚刚按当前记录重算过」，而不是没有任何反馈。
 */
export function ModuleRefreshButton({
  moduleLabel,
  onRefresh,
  title = '按当前记录重算本模块的派生结果（不会修改或上传任何已录入数据）',
  className,
}: ModuleRefreshButtonProps) {
  const [busy, setBusy] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleClick = useCallback(() => {
    onRefresh();
    setBusy(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setBusy(false), 600);
    toast.success(`${moduleLabel}已按当前记录重算（已录入的数据未被改动）`);
  }, [moduleLabel, onRefresh]);

  return (
    <button
      type="button"
      onClick={handleClick}
      title={title}
      className={cn(
        'flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors shrink-0',
        className,
      )}
    >
      <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
      刷新
    </button>
  );
}

export default ModuleRefreshButton;
