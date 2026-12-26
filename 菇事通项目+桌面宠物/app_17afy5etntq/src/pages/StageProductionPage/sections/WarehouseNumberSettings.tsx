import { useState, useCallback } from 'react';
import { useAppData } from '@/components/Layout';
import { confirmAction } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Trash2, Warehouse, List, Database, Trash } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';

function parsePattern(pattern: string): { num: number; suffix: string } | null {
  const m = pattern.match(/^(\d+)(.*)$/);
  if (!m) return null;
  return { num: parseInt(m[1], 10), suffix: m[2] || '' };
}

function generateBatchList(from: string, to: string): string[] {
  const fromP = parsePattern(from);
  const toP = parsePattern(to);
  if (!fromP || !toP) return [];
  const start = fromP.num;
  const end = toP.num;
  if (start > end || end - start > 500) return [];
  const suffix = fromP.suffix;
  const result: string[] = [];
  for (let i = start; i <= end; i++) {
    result.push(`${i}${suffix}`);
  }
  return result;
}

export default function WarehouseNumberSettings() {
  const { numberConfig, setNumberConfig } = useAppData();

  const [batchFrom, setBatchFrom] = useState('');
  const [batchTo, setBatchTo] = useState('');
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchPreview, setBatchPreview] = useState<string[]>([]);

  const cachedCount = numberConfig.warehouseNumbers.length;

  const handlePreviewBatch = useCallback(() => {
    const list = generateBatchList(batchFrom.trim(), batchTo.trim());
    if (list.length === 0) {
      toast.warning('请输入有效的起止范围，如 "1仓" → "50仓"');
      return;
    }
    setBatchPreview(list);
    setBatchOpen(true);
  }, [batchFrom, batchTo]);

  const handleConfirmBatch = useCallback(() => {
    const existing = new Set(numberConfig.warehouseNumbers);
    let added = 0;
    const newList = [...numberConfig.warehouseNumbers];
    batchPreview.forEach((wh) => {
      if (!existing.has(wh)) {
        newList.push(wh);
        added++;
      }
    });
    if (added === 0) {
      toast.warning('所有库房号已存在于缓存中');
      setBatchOpen(false);
      return;
    }
    setNumberConfig({
      ...numberConfig,
      warehouseNumbers: newList,
    });
    setBatchOpen(false);
    setBatchFrom('');
    setBatchTo('');
    toast.success(`已缓存 ${added} 个库房号`);
  }, [numberConfig, setNumberConfig, batchPreview]);

  const handleRemoveFromCache = useCallback((wh: string) => {
    setNumberConfig({
      ...numberConfig,
      warehouseNumbers: numberConfig.warehouseNumbers.filter((w) => w !== wh),
    });
    toast.success(`已从缓存移除：${wh}`);
  }, [numberConfig, setNumberConfig]);

  const handleClearCache = useCallback(async () => {
    const ok = await confirmAction({
      title: '清空库房编号缓存',
      description: '确定清空所有缓存的库房编号？',
      impact: '此操作不可恢复。',
      confirmText: '清空',
      danger: true,
    });
    if (!ok) return;
    setNumberConfig({
      ...numberConfig,
      warehouseNumbers: [],
    });
    toast.success('已清空所有库房编号缓存');
  }, [numberConfig, setNumberConfig]);

  return (
    <div className="flex flex-col h-full bg-background">
      {/* 顶部工具栏 */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          <Warehouse className="size-4 text-warning" />
          <h3 className="text-sm font-semibold text-foreground">库房编号设置</h3>
          <span className="text-xs text-muted-foreground">
            批量生成库房编号写入缓存，供其他模块下拉选择
          </span>
          <div className="flex-1" />
          {cachedCount > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs gap-1 text-destructive hover:text-destructive hover:bg-destructive/10 hover:border-destructive/25"
              onClick={() => { void handleClearCache(); }}
            >
              <Trash className="size-3.5" />
              清空缓存
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-4">
        {/* 缓存状态 */}
        <div className="flex items-center gap-2 px-3 py-2 rounded bg-warning/10 border border-warning/25">
          <Database className="size-3.5 text-warning shrink-0" />
          <span className="text-xs text-warning">
            当前缓存 <span className="font-bold">{cachedCount}</span> 个库房编号
          </span>
        </div>

        {/* 批量生成 */}
        <div className="rounded-lg border border-border bg-card">
          <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border bg-muted/30">
            <List className="size-4 text-success" />
            <h4 className="text-sm font-medium">批量生成（写入缓存）</h4>
          </div>
          <div className="p-3 space-y-2">
            <div className="text-xs text-muted-foreground mb-2">
              输入起止编号范围，批量生成后直接写入缓存，供下拉选择
            </div>
            <div className="flex items-center gap-2">
              <Warehouse className="size-3.5 text-warning shrink-0" />
              <input
                type="text"
                value={batchFrom}
                onChange={(e) => setBatchFrom(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handlePreviewBatch(); }}
                placeholder="起始，如 1仓"
                className="h-8 w-28 px-3 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <span className="text-xs text-muted-foreground shrink-0">→</span>
              <input
                type="text"
                value={batchTo}
                onChange={(e) => setBatchTo(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handlePreviewBatch(); }}
                placeholder="结束，如 50仓"
                className="h-8 w-28 px-3 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <Button
                size="sm"
                variant="outline"
                className="h-8 text-xs gap-1 shrink-0"
                onClick={handlePreviewBatch}
              >
                <List className="size-3" />
                批量生成
              </Button>
            </div>
            <div className="text-2xs text-muted-foreground">
              提示：支持数字+后缀格式，如 "1仓"→"50仓"、"A1"→"A100"
            </div>
          </div>
        </div>

        {/* 缓存列表 */}
        {cachedCount > 0 && (
          <div className="rounded-lg border border-border bg-card">
            <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border bg-muted/30">
              <Database className="size-4 text-warning" />
              <h4 className="text-sm font-medium">缓存的库房编号</h4>
              <span className="text-xs text-muted-foreground ml-auto">共 {cachedCount} 个</span>
            </div>
            <div className="p-3">
              <div className="grid grid-cols-4 gap-1.5 max-h-64 overflow-y-auto pr-1">
                {numberConfig.warehouseNumbers.map((wh) => (
                  <div
                    key={wh}
                    className="flex items-center gap-1 px-2 py-1 rounded border border-border bg-background group"
                  >
                    <Warehouse className="size-3 text-warning shrink-0" />
                    <span className="flex-1 text-xs text-foreground truncate">{wh}</span>
                    <button
                      onClick={() => handleRemoveFromCache(wh)}
                      className="p-0.5 text-muted-foreground hover:text-destructive transition-colors opacity-0 group-hover:opacity-100 shrink-0"
                      title="从缓存移除"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 批量生成预览弹窗 */}
      <Dialog open={batchOpen} onOpenChange={setBatchOpen}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="text-base">批量生成库房号预览</DialogTitle>
          </DialogHeader>
          <div className="max-h-60 overflow-y-auto">
            {batchPreview.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-4">暂无数据</p>
            ) : (
              <div className="grid grid-cols-5 gap-1.5">
                {batchPreview.map((item, idx) => (
                  <div
                    key={idx}
                    className="px-2 py-1 text-xs text-center rounded border border-border bg-background"
                  >
                    {item}
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="text-xs text-muted-foreground">
            共 {batchPreview.length} 个库房号，确认后写入缓存
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setBatchOpen(false)}>
              取消
            </Button>
            <Button size="sm" onClick={handleConfirmBatch}>
              确认写入缓存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
