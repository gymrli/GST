import { useState, useCallback } from 'react';
import { useAppData } from '@/components/Layout';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Save, Plus, Trash2, Warehouse, Building2, List, Database } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';

/** 解析编号模式：如 "1仓" → { num: 1, suffix: "仓" } */
function parsePattern(pattern: string): { num: number; suffix: string } | null {
  const m = pattern.match(/^(\d+)(.*)$/);
  if (!m) return null;
  return { num: parseInt(m[1], 10), suffix: m[2] || '' };
}

/** 批量生成编号列表 */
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

export default function NumberSettings() {
  const { numberConfig, setNumberConfig } = useAppData();

  const [editingWarehouses, setEditingWarehouses] = useState(() => [...numberConfig.manualWarehouseNumbers]);
  const [editingSingleRooms, setEditingSingleRooms] = useState(() => [...numberConfig.singleRooms]);

  const [newWarehouse, setNewWarehouse] = useState('');
  const [newSingleRoom, setNewSingleRoom] = useState('');

  // 批量生成 - 单库房号（缓存，不显示在上方列表）
  const [batchWareFrom, setBatchWareFrom] = useState('');
  const [batchWareTo, setBatchWareTo] = useState('');
  const [batchWareOpen, setBatchWareOpen] = useState(false);
  const [batchWarePreview, setBatchWarePreview] = useState<string[]>([]);

  // 批量生成 - 单生育室号（缓存，不显示在上方列表）
  const [batchRoomFrom, setBatchRoomFrom] = useState('');
  const [batchRoomTo, setBatchRoomTo] = useState('');
  const [batchRoomOpen, setBatchRoomOpen] = useState(false);
  const [batchRoomPreview, setBatchRoomPreview] = useState<string[]>([]);

  const hasChanges =
    editingWarehouses.length !== numberConfig.manualWarehouseNumbers.length ||
    editingSingleRooms.length !== numberConfig.singleRooms.length ||
    editingWarehouses.some((v, i) => v !== numberConfig.manualWarehouseNumbers[i]) ||
    editingSingleRooms.some((v, i) => v !== numberConfig.singleRooms[i]);

  // 缓存中的库房号和生育室号数量
  const cachedWarehouseCount = numberConfig.warehouseNumbers.length;
  const cachedRoomCount = numberConfig.roomNumbers.length;

  const handleSave = useCallback(() => {
    const nonEmptyWarehouses = editingWarehouses.filter((v) => v.trim() !== '');
    const nonEmptySingleRooms = editingSingleRooms.filter((v) => v.trim() !== '');
    // 合并手动添加 + 批量生成缓存，得到完整库房号列表（供下拉使用）
    const mergedWarehouses = [...nonEmptyWarehouses];
    numberConfig.warehouseNumbers.forEach((w) => {
      if (!mergedWarehouses.includes(w)) mergedWarehouses.push(w);
    });
    const mergedSingleRooms = [...nonEmptySingleRooms];
    numberConfig.singleRooms.forEach((r) => {
      if (!mergedSingleRooms.includes(r)) mergedSingleRooms.push(r);
    });
    setNumberConfig({
      ...numberConfig,
      manualWarehouseNumbers: nonEmptyWarehouses,
      warehouseNumbers: mergedWarehouses,
      singleRooms: mergedSingleRooms,
    });
    // 保存后同步编辑状态，使 hasChanges 正确归零
    setEditingWarehouses(nonEmptyWarehouses);
    setEditingSingleRooms(mergedSingleRooms);
    toast.success('编号设置已保存');
  }, [editingWarehouses, editingSingleRooms, numberConfig, setNumberConfig]);

  // 添加单库房号
  const handleAddWarehouse = useCallback(() => {
    const trimmed = newWarehouse.trim();
    if (!trimmed) return;
    if (editingWarehouses.includes(trimmed)) {
      toast.warning('该库房号已存在');
      return;
    }
    setEditingWarehouses((prev) => [...prev, trimmed].sort());
    setNewWarehouse('');
  }, [newWarehouse, editingWarehouses]);

  // 添加单生育室号
  const handleAddSingleRoom = useCallback(() => {
    const trimmed = newSingleRoom.trim();
    if (!trimmed) return;
    if (editingSingleRooms.includes(trimmed)) {
      toast.warning('该生育室号已存在');
      return;
    }
    setEditingSingleRooms((prev) => [...prev, trimmed].sort());
    setNewSingleRoom('');
  }, [newSingleRoom, editingSingleRooms]);

  const handleDeleteWarehouse = useCallback((index: number) => {
    setEditingWarehouses((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleDeleteSingleRoom = useCallback((index: number) => {
    setEditingSingleRooms((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const handleEditWarehouse = useCallback((index: number, value: string) => {
    setEditingWarehouses((prev) => prev.map((v, i) => (i === index ? value : v)));
  }, []);

  const handleEditSingleRoom = useCallback((index: number, value: string) => {
    setEditingSingleRooms((prev) => prev.map((v, i) => (i === index ? value : v)));
  }, []);

  // ====== 批量生成 - 单库房号（直接写入缓存） ======
  const handlePreviewBatchWare = useCallback(() => {
    const list = generateBatchList(batchWareFrom.trim(), batchWareTo.trim());
    if (list.length === 0) {
      toast.warning('请输入有效的起止范围，如 "1仓" → "50仓"');
      return;
    }
    setBatchWarePreview(list);
    setBatchWareOpen(true);
  }, [batchWareFrom, batchWareTo]);

  const handleConfirmBatchWare = useCallback(() => {
    const existing = new Set(numberConfig.warehouseNumbers);
    let added = 0;
    const newList = [...numberConfig.warehouseNumbers];
    batchWarePreview.forEach((wh) => {
      if (!existing.has(wh)) {
        newList.push(wh);
        added++;
      }
    });
    if (added === 0) {
      toast.warning('所有库房号已存在于缓存中');
      setBatchWareOpen(false);
      return;
    }
    setNumberConfig({
      ...numberConfig,
      warehouseNumbers: newList,
    });
    setBatchWareOpen(false);
    setBatchWareFrom('');
    setBatchWareTo('');
    toast.success(`已缓存 ${added} 个库房号`);
  }, [numberConfig, setNumberConfig, batchWarePreview]);

  // ====== 批量生成 - 单生育室号（直接写入缓存） ======
  const handlePreviewBatchRoom = useCallback(() => {
    const list = generateBatchList(batchRoomFrom.trim(), batchRoomTo.trim());
    if (list.length === 0) {
      toast.warning('请输入有效的起止范围，如 "1" → "50" 或 "1号" → "50号"');
      return;
    }
    setBatchRoomPreview(list);
    setBatchRoomOpen(true);
  }, [batchRoomFrom, batchRoomTo]);

  const handleConfirmBatchRoom = useCallback(() => {
    const existing = new Set(numberConfig.roomNumbers);
    let added = 0;
    const newList = [...numberConfig.roomNumbers];
    batchRoomPreview.forEach((rn) => {
      if (!existing.has(rn)) {
        newList.push(rn);
        added++;
      }
    });
    if (added === 0) {
      toast.warning('所有生育室号已存在于缓存中');
      setBatchRoomOpen(false);
      return;
    }
    setNumberConfig({
      ...numberConfig,
      roomNumbers: newList,
    });
    setBatchRoomOpen(false);
    setBatchRoomFrom('');
    setBatchRoomTo('');
    toast.success(`已缓存 ${added} 个生育室号`);
  }, [numberConfig, setNumberConfig, batchRoomPreview]);

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-background">
      {/* 顶部工具栏 */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground mr-1">编号设置</h3>
          <span className="text-xs text-muted-foreground">
            设置库房号或生育室号，保存后下拉列表将显示对应信息
          </span>
          <div className="flex-1" />
          <Button
            size="sm"
            className="h-7 text-xs gap-1"
            onClick={handleSave}
            disabled={!hasChanges}
          >
            <Save className="size-3.5" />
            保存
          </Button>
        </div>
      </div>

      <ScrollArea className="flex-1">
        <div className="p-4 space-y-6 max-w-3xl mx-auto">
          {/* ====== 库房间号设置（新增单库房号） ====== */}
          <div className="rounded-lg border border-border bg-card">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-muted/30">
              <Warehouse className="size-4 text-warning" />
              <h4 className="text-sm font-medium text-foreground">库房间号设置（新增单库房号）</h4>
              <span className="text-xs text-muted-foreground ml-auto">
                共 {editingWarehouses.length} 个
              </span>
            </div>
            <div className="p-3 space-y-2">
              {/* 添加单库房号 */}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 flex-1">
                  <Warehouse className="size-3.5 text-warning shrink-0" />
                  <input
                    type="text"
                    value={newWarehouse}
                    onChange={(e) => setNewWarehouse(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleAddWarehouse(); }}
                    placeholder="输入库房号，如 1仓、A1..."
                    className="flex-1 h-8 px-3 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs gap-1 shrink-0"
                  onClick={handleAddWarehouse}
                >
                  <Plus className="size-3" />
                  添加
                </Button>
              </div>

              {/* 库房号列表 */}
              {editingWarehouses.length === 0 ? (
                <div className="text-center py-6 text-xs text-muted-foreground">
                  暂无库房号，请添加
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-1">
                  {editingWarehouses.map((num, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-1 px-2 py-1.5 rounded border border-border bg-background group"
                    >
                      <Warehouse className="size-3 text-warning shrink-0" />
                      <input
                        type="text"
                        value={num}
                        onChange={(e) => handleEditWarehouse(idx, e.target.value)}
                        className="flex-1 text-xs bg-transparent border-none outline-none text-foreground"
                      />
                      <button
                        onClick={() => handleDeleteWarehouse(idx)}
                        className="p-0.5 text-muted-foreground hover:text-destructive transition-colors opacity-0 group-hover:opacity-100"
                        title="删除"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* ====== 单生育室号设置 ====== */}
          <div className="rounded-lg border border-border bg-card">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-muted/30">
              <Building2 className="size-4 text-info" />
              <h4 className="text-sm font-medium text-foreground">单生育室号设置</h4>
              <span className="text-xs text-muted-foreground ml-auto">
                共 {editingSingleRooms.length} 个
              </span>
            </div>
            <div className="p-3 space-y-2">
              {/* 添加单生育室号 */}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 flex-1">
                  <Building2 className="size-3.5 text-info shrink-0" />
                  <input
                    type="text"
                    value={newSingleRoom}
                    onChange={(e) => setNewSingleRoom(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleAddSingleRoom(); }}
                    placeholder="输入生育室号，如 1、2、3..."
                    className="flex-1 h-8 px-3 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs gap-1 shrink-0"
                  onClick={handleAddSingleRoom}
                >
                  <Plus className="size-3" />
                  添加
                </Button>
              </div>

              {/* 单生育室号列表 */}
              {editingSingleRooms.length === 0 ? (
                <div className="text-center py-6 text-xs text-muted-foreground">
                  暂无单生育室号，请添加
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-2 max-h-60 overflow-y-auto pr-1">
                  {editingSingleRooms.map((num, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-1 px-2 py-1.5 rounded border border-border bg-background group"
                    >
                      <Building2 className="size-3 text-info shrink-0" />
                      <input
                        type="text"
                        value={num}
                        onChange={(e) => handleEditSingleRoom(idx, e.target.value)}
                        className="flex-1 text-xs bg-transparent border-none outline-none text-foreground"
                      />
                      <button
                        onClick={() => handleDeleteSingleRoom(idx)}
                        className="p-0.5 text-muted-foreground hover:text-destructive transition-colors opacity-0 group-hover:opacity-100"
                        title="删除"
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* ====== 批量生成（缓存，不显示在列表中） ====== */}
          <div className="rounded-lg border border-border bg-card">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-muted/30">
              <Database className="size-4 text-success" />
              <h4 className="text-sm font-medium text-foreground">批量生成（缓存调用）</h4>
              <span className="text-xs text-muted-foreground ml-auto">
                批量生成的编号直接写入缓存，不在上方列表中显示，仅供其他功能下拉选择
              </span>
            </div>
            <div className="p-3 space-y-3">
              {/* 缓存状态提示 */}
              {(cachedWarehouseCount > 0 || cachedRoomCount > 0) && (
                <div className="flex items-center gap-4 px-3 py-2 rounded bg-success/10 border border-success/25">
                  <Database className="size-3.5 text-success shrink-0" />
                  <span className="text-xs text-success">
                    当前缓存：
                    {cachedWarehouseCount > 0 && (
                      <span className="font-medium">{cachedWarehouseCount} 个库房号</span>
                    )}
                    {cachedWarehouseCount > 0 && cachedRoomCount > 0 && '，'}
                    {cachedRoomCount > 0 && (
                      <span className="font-medium">{cachedRoomCount} 个生育室号</span>
                    )}
                  </span>
                </div>
              )}

              <div className="border-t border-dashed border-border pt-3">
                <div className="flex items-center gap-2 mb-2">
                  <List className="size-3.5 text-muted-foreground" />
                  <span className="text-xs font-medium text-muted-foreground">批量输入</span>
                </div>

                {/* 批量生成单库房号 */}
                <div className="flex items-center gap-2 mb-2">
                  <Warehouse className="size-3.5 text-warning shrink-0" />
                  <input
                    type="text"
                    value={batchWareFrom}
                    onChange={(e) => setBatchWareFrom(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handlePreviewBatchWare(); }}
                    placeholder="起始，如 1仓"
                    className="h-8 w-28 px-3 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <span className="text-xs text-muted-foreground shrink-0">→</span>
                  <input
                    type="text"
                    value={batchWareTo}
                    onChange={(e) => setBatchWareTo(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handlePreviewBatchWare(); }}
                    placeholder="结束，如 50仓"
                    className="h-8 w-28 px-3 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs gap-1 shrink-0"
                    onClick={handlePreviewBatchWare}
                  >
                    <List className="size-3" />
                    批量生成
                  </Button>
                </div>

                {/* 批量生成单生育室号 */}
                <div className="flex items-center gap-2">
                  <Building2 className="size-3.5 text-info shrink-0" />
                  <input
                    type="text"
                    value={batchRoomFrom}
                    onChange={(e) => setBatchRoomFrom(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handlePreviewBatchRoom(); }}
                    placeholder="起始，如 1 或 1号"
                    className="h-8 w-28 px-3 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <span className="text-xs text-muted-foreground shrink-0">→</span>
                  <input
                    type="text"
                    value={batchRoomTo}
                    onChange={(e) => setBatchRoomTo(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handlePreviewBatchRoom(); }}
                    placeholder="结束，如 50 或 50号"
                    className="h-8 w-28 px-3 text-xs border border-border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs gap-1 shrink-0"
                    onClick={handlePreviewBatchRoom}
                  >
                    <List className="size-3" />
                    批量生成
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </ScrollArea>

      {/* ====== 批量生成预览弹窗 - 单库房号 ====== */}
      <Dialog open={batchWareOpen} onOpenChange={setBatchWareOpen}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="text-base">批量生成单库房号预览</DialogTitle>
          </DialogHeader>
          <div className="max-h-60 overflow-y-auto">
            {batchWarePreview.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-4">暂无数据</p>
            ) : (
              <div className="grid grid-cols-5 gap-1.5">
                {batchWarePreview.map((item, idx) => (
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
            共 {batchWarePreview.length} 个库房号，确认后将直接写入缓存（不在列表中显示）
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setBatchWareOpen(false)}>
              取消
            </Button>
            <Button size="sm" onClick={handleConfirmBatchWare}>
              确认写入缓存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ====== 批量生成预览弹窗 - 单生育室号 ====== */}
      <Dialog open={batchRoomOpen} onOpenChange={setBatchRoomOpen}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle className="text-base">批量生成单生育室号预览</DialogTitle>
          </DialogHeader>
          <div className="max-h-60 overflow-y-auto">
            {batchRoomPreview.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-4">暂无数据</p>
            ) : (
              <div className="grid grid-cols-5 gap-1.5">
                {batchRoomPreview.map((item, idx) => (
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
            共 {batchRoomPreview.length} 个生育室号，确认后将直接写入缓存（不在列表中显示）
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setBatchRoomOpen(false)}>
              取消
            </Button>
            <Button size="sm" onClick={handleConfirmBatchRoom}>
              确认写入缓存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
