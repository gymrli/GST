/**
 * 生育室管理·文字识别弹窗（2026-09-27 新增）
 *
 * 流程：上传图片（走 recognizeImage 远程 OCR）或直接粘贴文本 → 解析（parseScratchReport）
 * → 预览确认（入库日期 / 各库房入库数量可改）→ 写入生育室卡（入库日期 + 批次槽位）。
 *
 * 写入口径：
 *   - 入库日期 = 模板首行日期（识别为「入库日期」，可改）；
 *   - 各库房入库数量 = 「入xxx号生育室****袋」（预览中可改；库房号按更正后编号 102..137
 *     映射房间下标，旧编号 1..36 兜底）；
 *   - 批次槽位：按「接种日期」行的 mm月dd日/数量/培养周期 顺序填入 3 个槽位
 *     （接种日期 raw 写入 inoculationDateRaw，数量写入 inStockQtyBags）；
 *     无接种日期行时槽位 0 填库房数量、日期留空；
 *   - 污染报废/未接种报废/总报废/报废率/移出位置/培养周期 仅作识别参考展示，
 *     本期不落库（生育室卡无对应字段）；
 *   - 未选择「是否出库」的库房跳过写入并提示（与手工录入同一道守卫）。
 */

import { useId, useMemo, useState } from 'react';
import { ScanLine, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { recognizeImage } from '@/services/ocrService';
import { parseScratchReport, roomNoToIndex, type IScratchReport } from '@/services/roomOcr';
import { archiveRoomSnapshot, type IRoomCard, type IRoomCardsData } from '@/services/roomCards';

interface RoomOcrDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 当前生育室卡全量数据（读取房间信息做守卫与映射） */
  data: IRoomCardsData;
  /** 确认写入回调（调用方负责 saveRoomCards 落盘） */
  onApply: (next: IRoomCardsData) => void;
}

/** 预览行：库房号 + 可编辑的入库数量 */
interface IRoomDraftRow {
  roomNo: number;
  roomIndex: number;
  qty: number;
  skipped: boolean; // 未选择「是否出库」→ 确认时跳过
}

export default function RoomOcrDialog({ open, onOpenChange, data, onApply }: RoomOcrDialogProps) {
  /** 表单 id 前缀（2026-11-11）：修复 label 未关联控件导致的 DevTools 警告 */
  const uid = useId();
  const [textDraft, setTextDraft] = useState('');
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [recognizing, setRecognizing] = useState(false);
  const [result, setResult] = useState<IScratchReport | null>(null);
  const [roomDrafts, setRoomDrafts] = useState<IRoomDraftRow[]>([]);
  const [dateDraft, setDateDraft] = useState('');

  const reset = () => {
    setTextDraft('');
    setImagePreview(null);
    setResult(null);
    setRoomDrafts([]);
    setDateDraft('');
  };

  const handleClose = (open: boolean) => {
    if (!open) reset();
    onOpenChange(open);
  };

  /** 图片 → OCR → 文本 → 自动解析 */
  const handleImage = async (file: File) => {
    setRecognizing(true);
    try {
      setImagePreview(URL.createObjectURL(file));
      const text = await recognizeImage(file);
      setTextDraft(text);
      applyParse(text);
      toast.success('识别完成，请核对解析结果');
    } catch {
      // recognizeImage 内部已 toast 错误
    } finally {
      setRecognizing(false);
    }
  };

  /** 解析文本 → 预览（库房行 + 日期草稿） */
  const applyParse = (text: string) => {
    const parsed = parseScratchReport(text);
    const hasAnything =
      parsed.inStockDate !== null ||
      parsed.rooms.length > 0 ||
      parsed.inoculations.length > 0 ||
      parsed.totalQty !== null;
    if (!hasAnything) {
      toast.warning('未解析出有效内容，请检查文本格式');
      return;
    }
    setResult(parsed);
    setDateDraft(parsed.inStockDate ?? '');
    setRoomDrafts(
      parsed.rooms.map((r) => ({
        roomNo: r.roomNo,
        roomIndex: roomNoToIndex(r.roomNo),
        qty: r.qty,
        skipped: false,
      })),
    );
  };

  const handleParse = () => {
    if (!textDraft.trim()) {
      toast.warning('请先上传图片识别或粘贴文本');
      return;
    }
    applyParse(textDraft);
  };

  /** 接种日期行摘要（预览展示 + 写入槽位） */
  const inocSummary = useMemo(
    () =>
      (result?.inoculations ?? [])
        .map((x) => `${x.dateRaw} ${x.qty}袋${x.cycleDays != null ? `（周期${x.cycleDays}天）` : ''}`)
        .join('；'),
    [result],
  );

  /** 确认写入生育室卡 */
  const handleApply = () => {
    if (!result) return;
    if (!dateDraft) {
      toast.warning('请填写入库日期');
      return;
    }
    const validRows = roomDrafts.filter((r) => r.roomIndex >= 0 && r.qty > 0);
    if (validRows.length === 0) {
      toast.warning('没有可写入的库房（请核对库房号）');
      return;
    }
    let skippedCount = 0;
    const rooms: IRoomCard[] = data.rooms.map((room, ri) => {
      const row = validRows.find((r) => r.roomIndex === ri);
      if (!row) return room;
      if (room.isOut === undefined) {
        skippedCount++;
        return room; // 与手工录入同一道守卫：未选择是否出库不写入
      }
      // 批次槽位：接种日期行顺序填入（≤3）；无接种行时槽位 0 = 库房数量
      const lines = result.inoculations;
      const batches = [0, 1, 2].map((bi) => {
        if (lines.length > 0) {
          const ln = lines[bi];
          if (!ln) return { inStockQtyBags: null, inoculationDateRaw: '' };
          return { inStockQtyBags: ln.qty, inoculationDateRaw: ln.dateRaw };
        }
        return bi === 0
          ? { inStockQtyBags: row.qty, inoculationDateRaw: '' }
          : { inStockQtyBags: null, inoculationDateRaw: '' };
      });
      // 2026-10-22 修复（用户反馈「新入库后调取不了之前入库的数据」）：
      // 识别写入属于覆盖式写入，必须先归档该库房当前数据到 history，
      // 否则旧一批的入库数量/接种日期被直接冲掉，日期列表里也找不到旧日期可调回。
      const history = archiveRoomSnapshot(room);
      return {
        ...room,
        inStockDate: dateDraft,
        batches,
        ...(history && Object.keys(history).length > 0 ? { history } : { history: undefined }),
      };
    });
    if (skippedCount > 0) {
      toast.warning(`${skippedCount} 间库房未选择「是否出库」，已跳过写入`);
    }
    onApply({ version: 1, rooms, updatedAt: new Date().toISOString() });
    toast.success(`已按识别结果写入 ${validRows.length - skippedCount} 间库房（入库日期 ${dateDraft}）`);
    reset();
    onOpenChange(false);
  };

  const inputCls =
    'h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary';

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-[720px] max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScanLine className="size-4 text-primary" />
            文字识别（搔菌入库日报）
          </DialogTitle>
          <DialogDescription>
            上传日报图片或粘贴文本，按模板解析出入库日期、各库房入库数量、接种日期等，核对后写入生育室卡。
          </DialogDescription>
        </DialogHeader>

        {!result ? (
          <div className="space-y-3">
            {/* 图片上传（远程 OCR） */}
            <div className="flex items-center gap-2 flex-wrap">
              <label className="inline-flex items-center gap-1.5 h-8 px-3 text-xs rounded-md border border-border bg-background hover:bg-accent cursor-pointer transition-colors">
                <Upload className="size-3.5" />
                {recognizing ? '识别中…' : '上传图片识别'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={recognizing}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImage(f);
                    e.target.value = '';
                  }}
                />
              </label>
              {imagePreview && <img src={imagePreview} alt="" className="h-10 rounded border border-border" />}
              {recognizing && <span className="text-xs text-muted-foreground">OCR 服务识别中，请稍候…</span>}
            </div>

            {/* 文本粘贴 / OCR 结果（可改） */}
            <textarea
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
              placeholder={'粘贴日报文本，模板示例：\n2026年09月27日鹿茸菇三阶段搔菌：\n总数量10000袋\n入101号生育室3500袋\n污染报废50袋\n未接种报废30袋\n总报废80袋\n报废率0.8%\n移出位置\n101-102\n接种日期\n7月20日3500袋培养周期69天'}
              className="min-h-[140px] w-full rounded-md border border-input bg-background px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
            <div className="flex items-center gap-2">
              <button
                onClick={handleParse}
                className="h-8 px-3 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90"
              >
                解析
              </button>
              <button
                onClick={reset}
                className="h-8 px-3 text-xs rounded-md border border-border text-muted-foreground hover:bg-muted"
              >
                清空
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* 识别参考信息（不落库） */}
            <div className="rounded-md bg-muted/40 border border-border p-2 text-xs space-y-1">
              <div>
                <span className="text-muted-foreground">总数量：</span>
                <span className="text-foreground">{result.totalQty != null ? `${result.totalQty} 袋` : '未识别'}</span>
                <span className="text-muted-foreground ml-3">入库日期：</span>
                <span className="text-foreground">{result.inStockDate ?? '未识别'}</span>
              </div>
              <div>
                <span className="text-muted-foreground">报废：</span>
                <span className="text-foreground">
                  污染 {result.scrapPollution ?? '—'} / 未接种 {result.scrapUninoculated ?? '—'} / 总 {result.scrapTotal ?? '—'} 袋
                  {result.scrapRate ? `（${result.scrapRate}）` : ''}
                </span>
                {result.moveOutPosition && (
                  <span className="ml-3 text-muted-foreground">移出位置：{result.moveOutPosition}</span>
                )}
              </div>
              <div>
                <span className="text-muted-foreground">接种日期行：</span>
                <span className="text-foreground">{inocSummary || '未识别（将仅写入库数量）'}</span>
              </div>
              <div className="text-2xs text-muted-foreground">
                报废/移出位置/培养周期仅作参考展示，本期不写入生育室卡。
              </div>
            </div>

            {/* 入库日期（可改） */}
            <div className="space-y-1">
              <label htmlFor={`${uid}-date`} className="text-xs text-muted-foreground">入库日期（识别自模板首行日期，可修改）</label>
              <input
                id={`${uid}-date`}
                type="date"
                value={dateDraft}
                onChange={(e) => setDateDraft(e.target.value)}
                className={inputCls}
              />
            </div>

            {/* 库房分配预览（数量可改） */}
            <div className="rounded-md border border-border overflow-hidden">
              <div className="px-2 py-1.5 bg-muted text-xs font-medium text-foreground border-b border-border">
                各库房入库数量（袋）
              </div>
              {roomDrafts.length === 0 ? (
                <div className="p-3 text-xs text-muted-foreground text-center">未识别到「入xxx号生育室」行</div>
              ) : (
                <div className="divide-y divide-border max-h-44 overflow-y-auto">
                  {roomDrafts.map((row, i) => (
                    <div key={`${row.roomNo}-${i}`} className="flex items-center gap-2 px-2 py-1.5 text-xs">
                      <span className={`w-20 shrink-0 ${row.roomIndex < 0 ? 'text-destructive' : 'text-foreground'}`}>
                        {row.roomNo} 号
                        {row.roomIndex < 0 && <span className="ml-1 text-2xs">（无此库房）</span>}
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={row.qty}
                        onChange={(e) => {
                          const n = Math.floor(Number(e.target.value));
                          setRoomDrafts((prev) =>
                            prev.map((r, ri) => (ri === i ? { ...r, qty: Number.isFinite(n) && n >= 0 ? n : 0 } : r)),
                          );
                        }}
                        className="h-7 w-24 rounded-md border border-input bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                      />
                      <span className="text-2xs text-muted-foreground">
                        {row.roomIndex >= 0 && data.rooms[row.roomIndex]?.isOut === undefined
                          ? '⚠ 未选择「是否出库」，确认时将跳过'
                          : ''}
                      </span>
                      <button
                        onClick={() => setRoomDrafts((prev) => prev.filter((_, ri) => ri !== i))}
                        className="ml-auto text-muted-foreground hover:text-destructive"
                        title="移除此行"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <DialogFooter>
              <button
                onClick={() => { setResult(null); setRoomDrafts([]); }}
                className="h-8 px-3 text-xs rounded-md border border-border text-muted-foreground hover:bg-muted"
              >
                返回修改
              </button>
              <button
                onClick={handleApply}
                className="h-8 px-3 text-xs rounded-md bg-primary text-primary-foreground hover:bg-primary/90"
              >
                确认写入生育室卡
              </button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
