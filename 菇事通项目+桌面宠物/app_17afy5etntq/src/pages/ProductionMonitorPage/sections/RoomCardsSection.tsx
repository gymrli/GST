/**
 * 生育室管理卡（2026-09-18 优化迭代 N12；2026-09-19 卡片改版；2026-09-21 出库管理迭代）
 *
 * 36 间独立卡片（固定 4 列 × 9 行网格直出，不横向溢出），卡片版式对照参考截图（五行表格式）：
 *   - 第 1 行：生育室号（手动输入，底色随出库状态切换：已出库=巧克力黄 40%、未出库=浅绿 25%）
 *              ｜采收日期（自动 = 入库日期 + 28 天，MM-dd）；
 *   - 第 2 行：入库日期（每间一个；点击弹窗选择，弹窗列出该库房已有数据的日期，
 *              点击日期可调取该库房该日期数据填充；换日期时旧数据自动归档可调回）；
 *   - 第 3 行：入库数量（3 个输入框，单位"袋"，非负整数；录入前必须先选择「是否出库」）；
 *   - 第 4 行：接种日期（3 个输入框，自由文本，支持 6/11、6-11、6.11）；
 *   - 第 5 行：是否出库（是/否；点「是」强制弹窗选出库日期，不选日期不能确认；
 *              点「否」记录为未出库并持久化——isOut=false + outDate=null +
 *              noOutRecordDate=当天，随 saveRoomCards 落库同步服务端）；
 *              行最右侧显示「库房总计：X 袋」= 该库房 3 个批次槽位入库数量之和（2026-09-22）。
 *
 * 数据源：canEdit && 非快照 → 本地 production_room_cards（user scope，编辑保存）；
 *         只读角色/Boos-OA → ro_cache 快照 payload.roomCards（只读渲染，无编辑控件）。
 * 持久化：出库字段（isOut/outDate/noOutRecordDate）与历史归档（history）随 IRoomCard 序列化，
 *         经 userScopedStorage → userDataBackup BACKUP_ITEMS 快照同步服务端数据库。
 */

import { useEffect, useMemo, useState } from 'react';
import { DoorOpen, Eraser, ScanLine } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  loadRoomCards,
  saveRoomCards,
  ensureDefaultRoomCards,
  clearRoomData,
  setRoomOutStatus,
  setRoomInStockDate,
  getRoomDataDates,
  parseInoculationDate,
  calcHarvestDateLabel,
  type IRoomCard,
  type IRoomCardsData,
  type IRoomCardBatch,
} from '@/services/roomCards';
import { readReadonlyCache, shouldUseBridgeData, type StagePieceworkPayload } from '@/services/readonlyDataBridge';
import RoomOcrDialog from './RoomOcrDialog';

interface RoomCardsSectionProps {
  /** 是否有编辑权限（编辑者：admin/sub_admin/鹿茸菇文员；只读角色一律 false） */
  canEdit: boolean;
}

/** 空数据（快照缺 roomCards 时的兜底展示） */
const EMPTY_DATA: IRoomCardsData = { version: 1, rooms: [], updatedAt: '' };

function defaultBatch(): IRoomCardBatch {
  return { inStockQtyBags: null, inoculationDateRaw: '' };
}

/** 库房号底色（需求 ④）：已出库 40% 巧克力黄 / 未出库 25% 浅绿，随 isOut 实时切换 */
function roomNoBg(room: IRoomCard): string {
  return room.isOut ? 'rgba(210,105,30,0.4)' : 'rgba(144,238,144,0.25)';
}

/** 当天本地日期（ISO yyyy-MM-dd），用于点「否」时的 noOutRecordDate 记录 */
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function RoomCardsSection({ canEdit }: RoomCardsSectionProps) {
  // 只读角色/Boos-OA 从 ro_cache 快照取数；编辑者读本地 user scope key
  const useSnapshot = shouldUseBridgeData('stage_piecework');
  const editable = canEdit && !useSnapshot;

  const [data, setData] = useState<IRoomCardsData>(EMPTY_DATA);
  const [tick, setTick] = useState(0);

  // 首次进入幂等生成 36 张空卡（仅编辑者写本地；只读者若快照无数据则展示空态）
  useEffect(() => {
    if (useSnapshot) {
      const snap = readReadonlyCache<StagePieceworkPayload>('stage_piecework');
      const rc = snap?.payload?.roomCards;
      setData(rc && Array.isArray(rc.rooms) ? rc : EMPTY_DATA);
      return;
    }
    setData(loadRoomCards());
    if (canEdit) {
      // ensureDefaultRoomCards 内部幂等：已有 36 间数据不覆盖
      setData(ensureDefaultRoomCards());
    }
    const handler = () => setTick((n) => n + 1);
    window.addEventListener('mogu-room-cards-change', handler);
    window.addEventListener('mogu-ro-cache-change', handler);
    return () => {
      window.removeEventListener('mogu-room-cards-change', handler);
      window.removeEventListener('mogu-ro-cache-change', handler);
    };
  }, [useSnapshot, canEdit, tick]);

  /** 更新单间某批次并保存（编辑者路径；需求 ⑤：录入入库数量前必须先选择是否出库） */
  const updateBatch = (roomIndex: number, batchIndex: number, patch: Partial<IRoomCardBatch>) => {
    if (patch.inStockQtyBags !== undefined && data.rooms[roomIndex]?.isOut === undefined) {
      toast.error('请先选择「是否出库」，再录入入库数量');
      return;
    }
    setData((prev) => {
      const rooms: IRoomCard[] = prev.rooms.map((room, ri) => {
        if (ri !== roomIndex) return room;
        const batches = room.batches.map((b, bi) => (bi === batchIndex ? { ...b, ...patch } : b));
        return { ...room, batches };
      });
      const next: IRoomCardsData = { version: 1, rooms, updatedAt: new Date().toISOString() };
      saveRoomCards(next); // 内部会 dispatch 事件 → tick 重挂同步
      return next;
    });
  };

  /** 更新单间字段（室号）并保存 */
  const updateRoom = (roomIndex: number, patch: Partial<Pick<IRoomCard, 'roomNo'>>) => {
    setData((prev) => {
      const rooms = prev.rooms.map((room, ri) => (ri === roomIndex ? { ...room, ...patch } : room));
      const next: IRoomCardsData = { version: 1, rooms, updatedAt: new Date().toISOString() };
      saveRoomCards(next);
      return next;
    });
  };

  /**
   * 设置出库状态并保存（需求 ①：是 → 弹窗选日期后回调；需求 3b：否 → 记录未出库并持久化）。
   * 两条路径均立即走 setRoomOutStatus → saveRoomCards 落库（广播刷新 + userDataBackup 同步服务端）。
   */
  const handleOutChange = (roomIndex: number, isOut: boolean, outDate: string | null) => {
    const roomNo = data.rooms[roomIndex]?.roomNo ?? '';
    setData((prev) => {
      const next = setRoomOutStatus(
        prev,
        roomIndex,
        isOut,
        outDate,
        isOut ? null : todayIso(), // 点「否」：记录本次操作日期到 noOutRecordDate
      );
      saveRoomCards(next); // 内部会 dispatch 事件 → tick 重挂同步
      return next;
    });
    if (isOut) toast.success(`${roomNo} 已标记出库（出库日期 ${outDate ?? ''}）`);
    else toast.success(`${roomNo} 已记录未出库`);
  };

  /** 设置入库日期并保存（需求 ③⑤：未选择是否出库时阻止；旧数据自动归档/历史日期自动调回） */
  const handleInStockDate = (roomIndex: number, date: string) => {
    if (!date) return;
    if (data.rooms[roomIndex]?.isOut === undefined) {
      toast.error('请先选择「是否出库」，再录入入库日期');
      return;
    }
    const roomNo = data.rooms[roomIndex]?.roomNo ?? '';
    // 是否调取历史归档（决定提示文案；服务层内部逻辑一致）
    const hasArchive = !!data.rooms[roomIndex]?.history?.[date];
    setData((prev) => {
      const next = setRoomInStockDate(prev, roomIndex, date);
      saveRoomCards(next);
      return next;
    });
    if (hasArchive) {
      toast.success(`${roomNo} 已调取 ${date} 的入库数据（原数据已归档，可在日期列表切回）`);
    } else {
      toast.success(`${roomNo} 入库日期已设为 ${date}（原数据已归档，可在日期列表调回）`);
    }
  };

  const rooms = useMemo(
    () => (data.rooms.length > 0 ? data.rooms : null),
    [data],
  );

  // ===== 一键清除（R2.1）：受控确认弹层 → clearRoomData → saveRoomCards（广播刷新） =====
  const [clearTarget, setClearTarget] = useState<number | null>(null);

  // ===== 文字识别（2026-09-27 新增）：弹窗解析搔菌日报 → 写入生育室卡 =====
  const [ocrOpen, setOcrOpen] = useState(false);

  const confirmClear = () => {
    if (clearTarget === null) return;
    const target = clearTarget;
    setClearTarget(null);
    setData((prev) => {
      const next = clearRoomData(prev, target);
      saveRoomCards(next); // 内部 dispatch mogu-room-cards-change → tick 重挂同步
      return next;
    });
    toast.success(`已清空 ${data.rooms[target]?.roomNo ?? ''}室 的入库日期、入库数量、接种日期`);
  };

  return (
    <section>
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <DoorOpen className="size-4 text-primary" />
          生育室管理卡（36 间）
        </h4>
        <span className="text-xs text-muted-foreground">
          采收日期 = 入库日期 + 28 天（生育养护，自动计算）；入库数量单位为袋（正整数）；接种日期支持 6/11、6-11、6.11 格式（当年月-日）；
          录入入库数据前须先选择「是否出库」；库房号底色：浅绿=未出库、巧克力黄=已出库
        </span>
        {editable && (
          <button
            onClick={() => setOcrOpen(true)}
            className="flex items-center gap-1.5 h-7 px-2.5 text-xs rounded-md border border-border bg-background hover:bg-accent transition-colors"
            title="上传日报图片或粘贴文本，按模板解析出入库日期、库房数量、接种日期后写入生育室卡"
          >
            <ScanLine className="size-3.5" />
            文字识别
          </button>
        )}
        {!editable && (
          <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded">只读</span>
        )}
      </div>

      {!rooms ? (
        <div className="bg-card border border-border rounded-lg p-8 text-center text-sm text-muted-foreground">
          {useSnapshot
            ? '暂无生育室管理卡数据（等待数据同步）'
            : '生育室管理卡尚未初始化'}
        </div>
      ) : (
        // 需求 3a：固定 4 列 × 9 行直出全部 36 卡，一屏纵向排布不横向溢出
        <div className="grid grid-cols-4 gap-2">
          {rooms.map((room, ri) => (
            <RoomCard
              key={ri}
              room={room}
              editable={editable}
              onRoomChange={(patch) => updateRoom(ri, patch)}
              onBatchChange={(bi, patch) => updateBatch(ri, bi, patch)}
              onOutChange={(isOut, outDate) => handleOutChange(ri, isOut, outDate)}
              onInStockDate={(date) => handleInStockDate(ri, date)}
              datesWithData={getRoomDataDates(room)}
              onClear={editable ? () => setClearTarget(ri) : undefined}
            />
          ))}
        </div>
      )}

      {/* 一键清除二次确认（R2.1；仅编辑者可见入口，弹层受控） */}
      <AlertDialog open={clearTarget !== null} onOpenChange={(open) => { if (!open) setClearTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>一键清除生育室数据</AlertDialogTitle>
            <AlertDialogDescription>
              将清空 {clearTarget !== null ? `${data.rooms[clearTarget]?.roomNo ?? ''}室` : ''} 的入库日期、入库数量、接种日期，不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmClear}>确认清除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 文字识别弹窗（2026-09-27 新增；仅编辑者可见入口） */}
      <RoomOcrDialog
        open={ocrOpen}
        onOpenChange={setOcrOpen}
        data={data}
        onApply={(next) => {
          setData(next);
          saveRoomCards(next); // 内部 dispatch mogu-room-cards-change → tick 重挂同步
        }}
      />
    </section>
  );
}

/** 行首标签单元格 */
function LabelCell({ children }: { children: React.ReactNode }) {
  return (
    <span className="w-11 shrink-0 flex items-center justify-center px-0.5 text-2xs text-foreground bg-muted/70 border-r border-success/25">
      {children}
    </span>
  );
}

/** 弹窗内日期输入统一样式 */
const dialogDateInputCls = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary';

/**
 * 单间生育室卡片（五行表格式版式；R2.1 右上角一键清除；2026-09-21 出库管理迭代；需求 3a 适配 4 列网格）
 *
 * 内含两个受控弹层（与页面现有 AlertDialog 写法一致）：
 *  - 出库日期弹层：点「是」强制弹出，未选日期不能确认；
 *  - 入库日期弹层：点击入库日期框弹出，列出该库房已有数据的日期供调取。
 * 根节点 min-w-0：4 列网格下允许内容自适应收窄，保证不横向溢出。
 */
function RoomCard({
  room,
  editable,
  onRoomChange,
  onBatchChange,
  onOutChange,
  onInStockDate,
  datesWithData,
  onClear,
}: {
  room: IRoomCard;
  editable: boolean;
  onRoomChange: (patch: Partial<Pick<IRoomCard, 'roomNo'>>) => void;
  onBatchChange: (batchIndex: number, patch: Partial<IRoomCardBatch>) => void;
  /** 出库标记回调：true=标记出库（须带日期），false=清除标记 */
  onOutChange: (isOut: boolean, outDate: string | null) => void;
  /** 入库日期设置回调（旧数据自动归档 / 历史日期调取由服务层处理） */
  onInStockDate: (date: string) => void;
  /** 该库房已有数据的日期列表（当前日期 + 历史归档日期） */
  datesWithData: {
    date: string;
    isCurrent: boolean;
    totalBags?: number;
    filledBatches?: number;
  }[];
  /** 一键清除回调（仅编辑者传入；只读角色/Boos-OA 不可见按钮） */
  onClear?: () => void;
}) {
  const harvestLabel = calcHarvestDateLabel(room.inStockDate);
  const inputCls = 'min-w-0 flex-1 h-6 px-1 text-2xs border-0 bg-transparent text-foreground focus:outline-none focus:ring-1 focus:ring-inset focus:ring-primary';
  const roCls = editable ? '' : 'opacity-80 cursor-default';

  // ===== 出库日期弹层（需求 ①：点「是」强制选择日期，不选不能确认） =====
  const [outDialogOpen, setOutDialogOpen] = useState(false);
  const [outDraft, setOutDraft] = useState('');

  const confirmOut = () => {
    if (!outDraft) return; // 双保险：未选日期不允许确认
    setOutDialogOpen(false);
    onOutChange(true, outDraft);
  };

  // ===== 入库日期弹层（需求 ③：列出已有数据日期，点击调取；也可选新日期） =====
  const [dateDialogOpen, setDateDialogOpen] = useState(false);
  const [dateDraft, setDateDraft] = useState('');

  /** 点击列表中的历史/当前日期 → 调取该库房该日期数据填充 */
  const pickListedDate = (date: string) => {
    setDateDialogOpen(false);
    // 2026-10-22 修复：不再因「点的是当前日期」直接早退 —— 当前数据被清空后
    // 再点当前日期即可从历史快照还原（服务层 setRoomInStockDate 内部幂等判断）。
    onInStockDate(date);
  };

  /** 手动输入新日期后确认 */
  const confirmDate = () => {
    if (!dateDraft) return;
    setDateDialogOpen(false);
    onInStockDate(dateDraft);
  };

  return (
    <div className="bg-card border border-success/30 rounded-md overflow-hidden min-w-0">
      {/* 第 1 行：生育室号（手动输入，底色随出库状态切换）｜采收日期标签｜自动计算值｜一键清除（仅编辑者） */}
      <div className="flex items-stretch border-b border-success/25">
        <input
          value={room.roomNo}
          onChange={(e) => editable && onRoomChange({ roomNo: e.target.value })}
          readOnly={!editable}
          style={{ backgroundColor: roomNoBg(room) }}
          className="w-11 shrink-0 h-7 px-1 text-2xs font-semibold text-foreground border-r border-success/25 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-primary"
          title={`生育室号（手动输入）${room.isOut ? '；已出库' : '；未出库'}`}
        />
        <span className="w-14 shrink-0 flex items-center justify-center px-0.5 text-2xs text-foreground bg-muted/70 border-r border-success/25">
          采收日期
        </span>
        <span
          className="flex-1 flex items-center justify-center px-1 text-2xs font-semibold text-success"
          title="搔菌入库起生育养护 28 天，自动计算"
        >
          {harvestLabel || ''}
        </span>
        {onClear && (
          <button
            onClick={onClear}
            className="w-6 shrink-0 flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors border-l border-success/25"
            title={`一键清除 ${room.roomNo} 的入库日期、入库数量、接种日期（不可撤销）`}
          >
            <Eraser className="size-3" />
          </button>
        )}
      </div>

      {/* 第 2 行：入库日期（点击弹窗选择；弹窗列出已有数据日期供调取） */}
      <div className="flex items-stretch border-b border-success/25">
        <LabelCell>入库日期</LabelCell>
        <input
          type="text"
          value={room.inStockDate ?? ''}
          readOnly
          onClick={() => {
            if (!editable) return;
            setDateDraft(room.inStockDate ?? '');
            setDateDialogOpen(true);
          }}
          placeholder={editable ? '点击选择' : ''}
          className={`${inputCls} ${roCls} ${editable ? 'cursor-pointer' : ''}`}
          title={editable ? '点击选择入库日期（可调取该库房历史日期数据）' : '入库日期'}
        />
      </div>

      {/* 第 3 行：入库数量（3 个输入框，单位：袋，正整数；录入前须先选择是否出库） */}
      <div className="flex items-stretch border-b border-success/25">
        <LabelCell>入库数量</LabelCell>
        {room.batches.map((b, bi) => (
          <input
            key={bi}
            type="number"
            min={1}
            step={1}
            value={b.inStockQtyBags ?? ''}
            onChange={(e) => {
              if (!editable) return;
              if (e.target.value === '') {
                onBatchChange(bi, { inStockQtyBags: null });
                return;
              }
              const n = Math.floor(Number(e.target.value));
              if (Number.isFinite(n) && n >= 0) onBatchChange(bi, { inStockQtyBags: n });
            }}
            readOnly={!editable}
            placeholder="袋"
            className={`${inputCls} text-center border-r border-success/30 last:border-r-0 ${roCls}`}
            title="入库数量（袋，正整数）"
          />
        ))}
      </div>

      {/* 第 4 行：接种日期（3 个输入框，支持 6/11、6-11、6.11） */}
      <div className="flex items-stretch border-b border-success/25">
        <LabelCell>接种日期</LabelCell>
        {room.batches.map((b, bi) => {
          const invalid = b.inoculationDateRaw.trim() !== '' && !parseInoculationDate(b.inoculationDateRaw);
          return (
            <input
              key={bi}
              value={b.inoculationDateRaw}
              onChange={(e) => editable && onBatchChange(bi, { inoculationDateRaw: e.target.value })}
              readOnly={!editable}
              placeholder="6/11"
              className={`${inputCls} text-center border-r border-success/30 last:border-r-0 ${invalid ? 'bg-warning/10' : ''} ${roCls}`}
              title="接种日期（支持 6/11、6-11、6.11）"
            />
          );
        })}
      </div>

      {/* 第 5 行：是否出库（是 → 弹窗选日期；否 → 记录未出库并持久化；未选择时两者均未高亮） */}
      <div className="flex items-stretch">
        <LabelCell>是否出库</LabelCell>
        <div className="flex-1 flex items-center gap-1 px-1 py-0.5 min-w-0">
          <button
            type="button"
            disabled={!editable}
            onClick={() => {
              if (!editable) return;
              setOutDraft(room.outDate ?? '');
              setOutDialogOpen(true);
            }}
            className={`h-5 px-2 text-2xs rounded border transition-colors ${
              room.isOut === true
                ? 'bg-success border-success text-white'
                : 'border-success/25 text-foreground hover:bg-success/10'
            } ${editable ? '' : 'cursor-default opacity-80'}`}
            title="标记出库（需选择出库日期）"
          >
            是
          </button>
          <button
            type="button"
            disabled={!editable}
            onClick={() => {
              if (!editable) return;
              onOutChange(false, null); // 需求 3b：立即落库 isOut=false + noOutRecordDate=当天
            }}
            className={`h-5 px-2 text-2xs rounded border transition-colors ${
              room.isOut === false
                ? 'bg-muted-foreground border-muted-foreground text-white'
                : 'border-success/25 text-foreground hover:bg-success/10'
            } ${editable ? '' : 'cursor-default opacity-80'}`}
            title="记录未出库（保存记录日期至数据库）"
          >
            否
          </button>
          {room.isOut === true && room.outDate && (
            <span className="text-2xs text-warning truncate" title={`出库日期 ${room.outDate}`}>
              出库 {room.outDate}
            </span>
          )}
          {room.isOut === false && room.noOutRecordDate && (
            <span className="text-2xs text-muted-foreground truncate" title={`未出库记录日期 ${room.noOutRecordDate}`}>
              记录 {room.noOutRecordDate}
            </span>
          )}
          {/* 库房总计（2026-09-22）：该库房 3 个批次槽位入库数量之和，随录入实时更新 */}
          <span
            className="ml-auto flex items-center gap-1 shrink-0 pl-1"
            title="库房总计：该库房当前入库数量之和（3 个批次槽位求和，袋）"
          >
            <span className="text-2xs text-muted-foreground">库房总计：</span>
            <span className="text-2xs font-semibold text-success tabular-nums">
              {room.batches.reduce((s, b) => s + (b.inStockQtyBags || 0), 0)}
            </span>
            <span className="text-2xs text-muted-foreground">袋</span>
          </span>
        </div>
      </div>

      {/* 出库日期弹层：未选日期不能确认（需求 ①） */}
      <AlertDialog open={outDialogOpen} onOpenChange={(open) => { if (!open) setOutDialogOpen(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>出库日期（{room.roomNo}）</AlertDialogTitle>
            <AlertDialogDescription>
              请选择出库日期；未选择日期不能确认。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <input
            type="date"
            value={outDraft}
            onChange={(e) => setOutDraft(e.target.value)}
            className={dialogDateInputCls}
            autoFocus
          />
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction disabled={!outDraft} onClick={confirmOut}>确认</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 入库日期弹层：已有数据的日期全部列出，点击调取该库房该日期数据（需求 ③） */}
      <AlertDialog open={dateDialogOpen} onOpenChange={(open) => { if (!open) setDateDialogOpen(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>选择入库日期（{room.roomNo}）</AlertDialogTitle>
            <AlertDialogDescription>
              该库房已有数据的日期如下，点击可直接调取该日期数据；也可选择新日期（原数据自动归档，可随时调回）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <input
            type="date"
            value={dateDraft}
            onChange={(e) => setDateDraft(e.target.value)}
            className={dialogDateInputCls}
          />
          <div className="max-h-32 overflow-y-auto border border-border rounded-md divide-y divide-border">
            {datesWithData.length === 0 ? (
              <div className="px-2 py-2 text-xs text-muted-foreground text-center">
                该库房暂无历史数据
              </div>
            ) : (
              datesWithData.map((d) => (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => pickListedDate(d.date)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-xs hover:bg-success/10 text-left transition-colors"
                  title={`调取 ${d.date} 的入库数据（${d.totalBags ?? 0} 袋）`}
                >
                  <span className="font-medium text-foreground">{d.date}</span>
                  <span className="text-2xs text-muted-foreground flex items-center gap-2 shrink-0">
                    <span>{(d.totalBags ?? 0) > 0 ? `${d.totalBags} 袋` : '无数量'}</span>
                    <span className={d.isCurrent ? 'text-success' : 'text-primary'}>
                      {d.isCurrent ? '当前（点击可还原）' : '点击调取'}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction disabled={!dateDraft} onClick={confirmDate}>确认</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
