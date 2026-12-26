import { useState, useCallback } from 'react';
import { Upload, RefreshCw, AlertTriangle, CheckCircle2, FileSpreadsheet } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ImportMode } from '@/services/hrmExcelService';

interface ImportModeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fileName: string;
  onConfirm: (mode: ImportMode) => void;
  onDownloadTemplate: () => void;
}

export default function ImportModeDialog({
  open,
  onOpenChange,
  fileName,
  onConfirm,
  onDownloadTemplate,
}: ImportModeDialogProps) {
  const [mode, setMode] = useState<ImportMode>('dynamic');

  const handleConfirm = useCallback(() => {
    onConfirm(mode);
    onOpenChange(false);
  }, [mode, onConfirm, onOpenChange]);

  const handleCancel = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[480px]">
        <DialogHeader>
          <DialogTitle>选择导入模式</DialogTitle>
          <DialogDescription>
            即将导入文件：<span className="font-medium text-foreground">{fileName}</span>
          </DialogDescription>
        </DialogHeader>

        <div className="py-2 space-y-3">
          <button
            type="button"
            onClick={() => setMode('dynamic')}
            className={cn(
              'w-full flex items-start gap-3 p-4 rounded-lg border-2 transition-colors text-left',
              mode === 'dynamic'
                ? 'border-info bg-info/10'
                : 'border-border bg-background hover:bg-accent/50'
            )}
          >
            <div className={cn(
              'w-10 h-10 rounded-full flex items-center justify-center shrink-0',
              mode === 'dynamic' ? 'bg-info text-white' : 'bg-muted text-muted-foreground'
            )}>
              <RefreshCw className="size-5" />
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <span className="font-medium text-foreground">动态识别（推荐）</span>
                {mode === 'dynamic' && (
                  <CheckCircle2 className="size-4 text-info" />
                )}
              </div>
              <p className="text-sm text-muted-foreground mt-1">
                以身份证号码为唯一标识，已有记录自动更新，无记录自动新增
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setMode('overwrite')}
            className={cn(
              'w-full flex items-start gap-3 p-4 rounded-lg border-2 transition-colors text-left',
              mode === 'overwrite'
                ? 'border-destructive bg-destructive/10'
                : 'border-border bg-background hover:bg-accent/50'
            )}
          >
            <div className={cn(
              'w-10 h-10 rounded-full flex items-center justify-center shrink-0',
              mode === 'overwrite' ? 'bg-destructive text-white' : 'bg-muted text-muted-foreground'
            )}>
              <Upload className="size-5" />
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2">
                <span className="font-medium text-foreground">完全覆盖</span>
                {mode === 'overwrite' && (
                  <CheckCircle2 className="size-4 text-destructive" />
                )}
              </div>
              <p className="text-sm text-muted-foreground mt-1">
                清空现有数据，用文件数据完全替换
              </p>
              {mode === 'overwrite' && (
                <div className="flex items-center gap-2 mt-2 px-3 py-2 rounded-md bg-destructive/15 text-destructive text-sm">
                  <AlertTriangle className="size-4 shrink-0" />
                  <span>此操作将清空现有数据，且不可恢复！</span>
                </div>
              )}
            </div>
          </button>

          <div className="flex items-center gap-2 text-sm text-muted-foreground px-1 pt-1">
            <FileSpreadsheet className="size-4" />
            <span>如果没有模板文件，可以先</span>
            <button
              type="button"
              onClick={onDownloadTemplate}
              className="text-info hover:underline font-medium"
            >
              下载导入模板
            </button>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={handleCancel}>
            取消
          </Button>
          <Button
            variant={mode === 'overwrite' ? 'destructive' : 'default'}
            onClick={handleConfirm}
          >
            确认导入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}