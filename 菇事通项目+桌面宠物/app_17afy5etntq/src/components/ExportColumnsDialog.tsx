import { useEffect, useState } from 'react';
import { Check, Columns3, Table2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type ExportColumnMode = 'all' | 'visible';

interface ExportColumnsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 弹窗标题，如「导出选项」 */
  title?: string;
  /** 全部表头列数 */
  allCount: number;
  /** 当前展示表头列数 */
  visibleCount: number;
  /** 默认选中项。默认「全部表头」——与升级前的导出结果保持一致，不改变老用户产出 */
  defaultMode?: ExportColumnMode;
  onConfirm: (mode: ExportColumnMode) => void;
}

/**
 * 导出表头选择弹窗
 *
 * 2026-10-17 新增：表头设置后，导出可二选一——
 *   「全部表头」= 该模块支持的所有列（含表格里被隐藏的列）
 *   「当前展示表头」= 列表中实际看得见的列（按用户排序、改名后的顺序与名称）
 */
export default function ExportColumnsDialog({
  open,
  onOpenChange,
  title = '导出选项',
  allCount,
  visibleCount,
  defaultMode = 'all',
  onConfirm,
}: ExportColumnsDialogProps) {
  const [mode, setMode] = useState<ExportColumnMode>(defaultMode);

  // 每次打开都回到默认选择，避免记住上一次的误触
  useEffect(() => {
    if (open) setMode(defaultMode);
  }, [open, defaultMode]);

  const handleConfirm = () => {
    onConfirm(mode);
    onOpenChange(false);
  };

  const options: {
    value: ExportColumnMode;
    icon: typeof Table2;
    label: string;
    desc: string;
    count: number;
  }[] = [
    {
      value: 'all',
      icon: Table2,
      label: '导出全部表头',
      desc: '导出该模块支持的所有列（含被隐藏的列）',
      count: allCount,
    },
    {
      value: 'visible',
      icon: Columns3,
      label: '导出当前展示表头',
      desc: '只导出列表中看得见的列，按你设置的顺序与列名',
      count: visibleCount,
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <div className="py-2 space-y-2">
          {options.map((opt) => {
            const active = mode === opt.value;
            const Icon = opt.icon;
            const disabled = opt.count === 0;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={disabled}
                onClick={() => setMode(opt.value)}
                className={cn(
                  'w-full flex items-start gap-3 rounded-lg border px-3 py-3 text-left transition-colors',
                  active
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-background hover:bg-accent/50',
                  disabled && 'opacity-50 cursor-not-allowed'
                )}
              >
                <Icon
                  className={cn(
                    'size-4 mt-0.5 shrink-0',
                    active ? 'text-primary' : 'text-muted-foreground'
                  )}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">{opt.label}</span>
                    <span className="text-xs text-muted-foreground">{opt.count} 列</span>
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">{opt.desc}</div>
                </div>
                {active && <Check className="size-4 text-primary shrink-0 mt-0.5" />}
              </button>
            );
          })}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={handleConfirm}>导出</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
