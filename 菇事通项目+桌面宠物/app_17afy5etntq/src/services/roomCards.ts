/**
 * 生育室管理卡服务（2026-09-18 优化迭代 N6，PRD R3-5 / D3-5..D3-7）
 *
 * 数据结构（PRD §4 契约）：36 间 × 每间 3 批次槽位，单 key 全量存储
 * （production_room_cards，经 getUserScopedKey 用户隔离，编辑者写入；
 * 只读者通过 ro_cache 快照的 roomCards 字段读取，不读本 key）。
 *
 * 计算字段（不落盘）：harvestDate = inStockDate + 28 天（生育养护），显示 'MM-dd'。
 */

import { getUserScopedKey } from './userScopedStorage';

/** 单批次槽位（2026-09-19 改版：入库日期上移至房间级，数量单位改为"袋"） */
export interface IRoomCardBatch {
  /** 入库数量（袋，非负整数）；空为 null */
  inStockQtyBags: number | null;
  /** 接种日期原始输入，支持 '6/11' | '6-11' | '6.11'；自由文本 */
  inoculationDateRaw: string;
}

/** 入库历史归档条目（2026-09-21 迭代：更换入库日期时自动归档旧数据，可在日期列表调回） */
export interface IRoomCardHistoryEntry {
  /** 该批数据对应的入库日期（= 归档 key，ISO yyyy-MM-dd） */
  inStockDate: string | null;
  /** 归档时的出库标记 */
  isOut: boolean;
  /** 归档时的出库日期 */
  outDate: string | null;
  /** 归档时的「未出库」记录日期（点「否」时落库；缺省 = 旧数据无此记录） */
  noOutRecordDate?: string;
  /** 归档时的批次数据快照 */
  batches: IRoomCardBatch[];
}

/** 单间生育室卡片 */
export interface IRoomCard {
  /** 生育室号，默认 '101号'..'118号' + '201号'..'218号'，手动可改 */
  roomNo: string;
  /** 入库日期 ISO yyyy-MM-dd（每间一个，日历式选择）；空为 null */
  inStockDate: string | null;
  /** 固定 3 个批次槽位 */
  batches: IRoomCardBatch[];
  /**
   * 是否已出库（2026-09-21 迭代新增）。
   * 缺省 undefined = 「未选择」——旧数据无此字段视为未选择，向后兼容不丢数据。
   * 录入入库数据（入库日期 / 入库数量）前必须先选择是/否。
   */
  isOut?: boolean;
  /** 出库日期 ISO yyyy-MM-dd（仅 isOut=true 时有意义；点「否」清除） */
  outDate?: string | null;
  /**
   * 「未出库」记录日期（2026-09-21 需求 3b：点「否」改为一次数据记录并持久化）。
   * 记录本次点「否」的日期（ISO yyyy-MM-dd）；缺省 undefined = 旧数据未记录，向后兼容。
   * 点「是」标记出库时清除。
   */
  noOutRecordDate?: string;
  /** 入库历史归档：key = 入库日期 yyyy-MM-dd，value = 该日完整数据快照 */
  history?: Record<string, IRoomCardHistoryEntry>;
}

/** 全量数据（单 key 存储） */
export interface IRoomCardsData {
  version: 1;
  rooms: IRoomCard[];   // 固定 36 项
  updatedAt: string;    // ISO
}

/** 存储 key（经 getUserScopedKey 隔离；已在 USER_SCOPED_KEYS 登记） */
export const ROOM_CARDS_KEY = 'production_room_cards';
/** 生育室总数 */
export const ROOM_COUNT = 36;
/** 每间批次槽位数 */
export const BATCHES_PER_ROOM = 3;
/** 新编号分界：前 18 间为一层 101~118 号，后 18 间为二层 201~218 号 */
const FLOOR_SIZE = 18;
/** 生育养护天数（采收日 = 入库日 + 28 天，D3-6：起算日取入库日期） */
export const INCUBATION_DAYS = 28;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * 生育室默认编号（2026-10-07 需求：生育室编号更正）。
 * 共 36 间：下标 0..17 → '101号'..'118号'（一层）；下标 18..35 → '201号'..'218号'（二层）。
 *
 * 说明：旧方案为 1 号起（1..36），后更正为 1 号→102 号…36 号→137 号（+101）。
 * 本次更正后一层新增 101 号、原上层区间整体改为 2xx。
 */
export function defaultRoomNo(index: number): string {
  const i = Math.max(0, Math.min(ROOM_COUNT - 1, Math.floor(index)));
  return i < FLOOR_SIZE ? `${101 + i}号` : `${201 + (i - FLOOR_SIZE)}号`;
}

/** 生成一张空批次槽位 */
function emptyBatch(): IRoomCardBatch {
  return { inStockQtyBags: null, inoculationDateRaw: '' };
}

/** 生成 36 张空卡（roomNo 预填 '101号'..'118号' + '201号'..'218号'，其余字段为空） */
function createDefaultRooms(): IRoomCard[] {
  const rooms: IRoomCard[] = [];
  for (let i = 0; i < ROOM_COUNT; i++) {
    rooms.push({
      roomNo: defaultRoomNo(i),
      inStockDate: null,
      batches: Array.from({ length: BATCHES_PER_ROOM }, () => emptyBatch()),
    });
  }
  return rooms;
}

/**
 * 库房编号更正迁移（2026-10-07 需求，幂等，按下标匹配历史默认值）：
 *   旧方案 A：'1号'..'36号'（下标 i → `${i + 1}号`）
 *   旧方案 B：'102号'..'137号'（下标 i → `${i + 102}号`，2026-09-27 +101 后的默认值）
 * 仅当存储编号仍等于该下标对应的历史默认值时才迁移为当前默认编号（defaultRoomNo(i)）；
 * 用户手动改过的自定义编号一律保留（不迁移）。
 */
function migrateRoomNo(roomNo: string, index: number): string {
  const raw = String(roomNo ?? '').trim();
  if (!raw) return roomNo;
  if (raw === `${index + 1}号` || raw === `${index + 102}号`) {
    return defaultRoomNo(index);
  }
  return roomNo;
}

/** 校验 ISO 日期字符串（yyyy-MM-dd） */
function asIsoDate(v: unknown): string | null {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

/** 校验/修复一份入库历史归档（key 必须是合法日期；非法条目丢弃；空则返回 undefined） */
function sanitizeHistory(v: unknown): Record<string, IRoomCardHistoryEntry> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const src = v as Record<string, unknown>;
  const out: Record<string, IRoomCardHistoryEntry> = {};
  for (const key of Object.keys(src)) {
    if (!asIsoDate(key)) continue;
    const e = src[key] && typeof src[key] === 'object' ? (src[key] as Record<string, unknown>) : {};
    const batchesSrc = Array.isArray(e.batches) ? e.batches : [];
    const batches: IRoomCardBatch[] = [];
    for (let b = 0; b < BATCHES_PER_ROOM; b++) {
      const raw = batchesSrc[b] && typeof batchesSrc[b] === 'object' ? batchesSrc[b] : {};
      const qtyRaw = raw.inStockQtyBags ?? raw.inStockQtyKg;
      const qty = Number(qtyRaw);
      batches.push({
        inStockQtyBags: Number.isFinite(qty) && qty >= 0 ? Math.floor(qty) : null,
        inoculationDateRaw: typeof raw.inoculationDateRaw === 'string' ? raw.inoculationDateRaw : '',
      });
    }
    out[key] = {
      inStockDate: asIsoDate(e.inStockDate) ?? key,
      isOut: typeof e.isOut === 'boolean' ? e.isOut : false,
      outDate: asIsoDate(e.outDate),
      // 需求 3b：保留归档快照中的「未出库」记录日期（非法/缺省不落字段，兼容旧数据）
      ...(asIsoDate(e.noOutRecordDate) ? { noOutRecordDate: asIsoDate(e.noOutRecordDate) as string } : {}),
      batches,
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 校验/修复一份房间数据（槽位数不足补空、字段类型归一；兼容迁移旧版批次级结构） */
function sanitizeRooms(rooms: any): IRoomCard[] {
  const source = Array.isArray(rooms) ? rooms : [];
  const out: IRoomCard[] = [];
  for (let i = 0; i < ROOM_COUNT; i++) {
    const r = source[i] && typeof source[i] === 'object' ? source[i] : {};
    const batchesSrc = Array.isArray(r.batches) ? r.batches : [];
    const batches: IRoomCardBatch[] = [];
    // 旧版兼容：入库日期原存于批次级，迁移取首个合法值作为房间级入库日期
    let legacyDate = asIsoDate(r.inStockDate);
    if (!legacyDate) {
      for (const b of batchesSrc) {
        legacyDate = asIsoDate(b?.inStockDate);
        if (legacyDate) break;
      }
    }
    for (let b = 0; b < BATCHES_PER_ROOM; b++) {
      const raw = batchesSrc[b] && typeof batchesSrc[b] === 'object' ? batchesSrc[b] : {};
      // 旧版字段 inStockQtyKg（kg 数值）迁移为 inStockQtyBags（袋，取整）
      const qtyRaw = raw.inStockQtyBags ?? raw.inStockQtyKg;
      const qty = Number(qtyRaw);
      batches.push({
        inStockQtyBags: Number.isFinite(qty) && qty >= 0 ? Math.floor(qty) : null,
        inoculationDateRaw: typeof raw.inoculationDateRaw === 'string' ? raw.inoculationDateRaw : '',
      });
    }
    // 2026-09-21 迭代：保留新增的出库字段与历史归档（旧数据缺省 = 未出库，不丢字段）
    const isOut = typeof r.isOut === 'boolean' ? r.isOut : undefined;
    const outDate = asIsoDate(r.outDate);
    const history = sanitizeHistory(r.history);
    out.push({
      // 2026-10-07 需求：生育室编号更正（历史默认 1..36 / 102..137 → 101~118 + 201~218；
      // 缺失/非法回退到当前默认编号）
      roomNo: migrateRoomNo(
        typeof r.roomNo === 'string' && r.roomNo.trim() ? r.roomNo : defaultRoomNo(i),
        i,
      ),
      inStockDate: legacyDate,
      batches,
      ...(isOut !== undefined ? { isOut } : {}),
      outDate,
      // 需求 3b：保留「未出库」记录日期（非法/缺省不落字段，兼容旧数据）
      ...(asIsoDate(r.noOutRecordDate) ? { noOutRecordDate: asIsoDate(r.noOutRecordDate) as string } : {}),
      ...(history ? { history } : {}),
    });
  }
  return out;
}

/** 幂等初始化：无数据/结构不完整时生成 36 张空卡；已有完整数据不覆盖（D3-7） */
export function ensureDefaultRoomCards(): IRoomCardsData {
  const existing = loadRoomCards();
  if (existing.rooms.length === ROOM_COUNT) return existing;
  const data: IRoomCardsData = {
    version: 1,
    rooms: createDefaultRooms(),
    updatedAt: new Date().toISOString(),
  };
  saveRoomCards(data);
  return data;
}

/** 读取生育室卡数据（经 getUserScopedKey；无数据时返回未落盘的默认结构） */
export function loadRoomCards(): IRoomCardsData {
  try {
    const raw = localStorage.getItem(getUserScopedKey(ROOM_CARDS_KEY));
    if (!raw) {
      return { version: 1, rooms: createDefaultRooms(), updatedAt: '' };
    }
    const parsed = JSON.parse(raw) as any;
    return {
      version: 1,
      rooms: sanitizeRooms(parsed?.rooms),
      updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return { version: 1, rooms: createDefaultRooms(), updatedAt: '' };
  }
}

/** 保存生育室卡数据（仅 edit 权限入口可调，UI 层 ReadOnlyGate 把关；经 getUserScopedKey 隔离） */
export function saveRoomCards(data: IRoomCardsData): void {
  const payload: IRoomCardsData = {
    version: 1,
    rooms: sanitizeRooms(data.rooms),
    updatedAt: new Date().toISOString(),
  };
  try {
    localStorage.setItem(getUserScopedKey(ROOM_CARDS_KEY), JSON.stringify(payload));
    // 同页写入不触发 storage 事件，统一用 window 事件通知消费方
    window.dispatchEvent(new CustomEvent('mogu-room-cards-change'));
  } catch { /* 存储失败静默 */ }
}

/**
 * 一键清除单间全部数据（2026-09-20 迭代 R2.1，纯函数不落盘）
 *
 * 置 inStockDate=null、全部批次 inStockQtyBags=null / inoculationDateRaw=''，
 * 保留 roomNo，刷新 updatedAt。调用方拿到返回值后走 saveRoomCards 落盘
 * （内部广播 mogu-room-cards-change 刷新）。
 *
 * @param data 全量房间数据
 * @param roomIndex 房间下标（0..35）
 * @returns 清除后的新数据对象（原对象不变）
 */
export function clearRoomData(data: IRoomCardsData, roomIndex: number): IRoomCardsData {
  const rooms: IRoomCard[] = data.rooms.map((room, ri) => {
    if (ri !== roomIndex) return room;
    return {
      roomNo: room.roomNo,
      inStockDate: null,
      batches: room.batches.map(() => emptyBatch()),
      // 2026-09-21 迭代：一键清除只清入库日期/数量/接种日期，出库标记保留
      ...(room.isOut !== undefined ? { isOut: room.isOut } : {}),
      outDate: room.outDate ?? null,
      ...(room.history ? { history: room.history } : {}),
    };
  });
  return { version: 1, rooms, updatedAt: new Date().toISOString() };
}

/**
 * 设置单间出库状态（2026-09-21 迭代；需求 3b 扩展「未出库」记录，纯函数不落盘）
 *
 * - isOut=true：须同时传入 outDate（UI 弹窗强制选择）；同时清除 noOutRecordDate（已出库，
 *   未出库记录不再有意义）；
 * - isOut=false：清除出库标记（outDate 置 null），并记录本次点「否」的日期到
 *   noOutRecordDate（调用方传入当天 ISO 日期；未传时保留旧记录，不丢历史痕迹）。
 * 调用方拿到返回值后走 saveRoomCards 落盘（production_room_cards → userDataBackup 同步服务端）。
 */
export function setRoomOutStatus(
  data: IRoomCardsData,
  roomIndex: number,
  isOut: boolean,
  outDate: string | null = null,
  noOutRecordDate?: string | null,
): IRoomCardsData {
  const rooms: IRoomCard[] = data.rooms.map((room, ri) => {
    if (ri !== roomIndex) return room;
    if (!isOut) {
      // 点「否」：清除出库标记 + 记录本次「未出库」操作日期（需求 3b）
      return {
        ...room,
        isOut: false,
        outDate: null,
        ...(noOutRecordDate ? { noOutRecordDate } : {}),
      };
    }
    // 点「是」：标记出库，显式重建字段以清除残留的 noOutRecordDate
    return {
      roomNo: room.roomNo,
      inStockDate: room.inStockDate,
      batches: room.batches,
      isOut: true,
      outDate: outDate ?? null,
      ...(room.history ? { history: room.history } : {}),
    };
  });
  return { version: 1, rooms, updatedAt: new Date().toISOString() };
}

/** 判断一份批次快照是否「空数据」（数量全空、接种日期全空） */
export function isBlankBatches(batches: IRoomCardBatch[] | undefined): boolean {
  if (!Array.isArray(batches)) return true;
  return !batches.some(
    (b) => (b?.inStockQtyBags ?? null) !== null || String(b?.inoculationDateRaw ?? '').trim() !== '',
  );
}

/**
 * 把房间当前数据快照归档进 history（2026-10-22 修复「新入库后调取不了之前入库数据」）。
 *
 * 供两条写入口径共用，保证任何一次「覆盖式写入」都不会丢掉旧数据：
 *   1. 手动更换入库日期（setRoomInStockDate 内部调用）；
 *   2. 文字识别批量写入（RoomOcrDialog 确认写入前调用）。
 *
 * 规则：
 *   - 房间无入库日期 → 无处归档，原样返回；
 *   - 有入库日期 → history[入库日期] = 当前完整快照（批次 / 出库状态 / 未出库记录日期）；
 *   - **空数据不覆盖有效归档**：当前批次全空、而该日期已有非空归档时保留旧归档，
 *     避免「先清空再改日期」把历史数据冲成空表（这是旧版另一处丢失成因）。
 *
 * @returns 新的 history（无内容时返回 undefined）；纯函数，不修改入参
 */
export function archiveRoomSnapshot(room: IRoomCard): Record<string, IRoomCardHistoryEntry> | undefined {
  const date = asIsoDate(room?.inStockDate);
  if (!date) return room?.history;
  const history: Record<string, IRoomCardHistoryEntry> = { ...(room.history ?? {}) };
  const blank = isBlankBatches(room.batches);
  if (blank && history[date] && !isBlankBatches(history[date].batches)) {
    return history; // 空数据不覆盖已有有效归档
  }
  history[date] = {
    inStockDate: date,
    isOut: room.isOut ?? false,
    outDate: room.outDate ?? null,
    ...(room.noOutRecordDate ? { noOutRecordDate: room.noOutRecordDate } : {}),
    batches: (room.batches ?? []).map((b) => ({ ...b })),
  };
  return Object.keys(history).length > 0 ? history : undefined;
}

/**
 * 更换单间入库日期（2026-09-21 迭代，纯函数不落盘）：
 *
 * 1. 旧入库日期非空时，先将当前完整数据（入库数量/接种日期/出库状态）归档到
 *    history[旧日期]，历史数据可随时调回（「保留现有库房所有数据」）；
 * 2. 若新日期在 history 中已有归档 → 直接调取该日数据填充（含批次与出库状态）；
 * 3. 若是全新日期 → 入库数量/接种日期清空（新一批入库），出库状态保持不变。
 *
 * 2026-10-22 修复：允许「同日期重新调取」——当前数据被清空（一键清除/误删）后，
 *   再点该库房列表里的当前日期，即可从 history 快照还原，不再被旧的 `sameDate` 早退挡住。
 *
 * @returns 更新后的新数据对象（原对象不变）
 */
export function setRoomInStockDate(
  data: IRoomCardsData,
  roomIndex: number,
  newDate: string,
): IRoomCardsData {
  const rooms: IRoomCard[] = data.rooms.map((room, ri) => {
    if (ri !== roomIndex) return room;
    if (!newDate) return room;
    const sameDate = room.inStockDate === newDate;
    // 同日期：当前批次非空 → 已是最新，无需还原；当前为空 → 从归档快照还原
    if (sameDate && !isBlankBatches(room.batches)) return room;
    // 1. 归档当前数据（有入库日期才归档；空数据不覆盖有效归档，见 archiveRoomSnapshot）
    const history = archiveRoomSnapshot(room) ?? {};
    const restored = history[newDate];
    if (restored) {
      // 2. 调取历史归档填充
      return {
        roomNo: room.roomNo,
        inStockDate: newDate,
        isOut: restored.isOut,
        outDate: restored.outDate,
        ...(restored.noOutRecordDate ? { noOutRecordDate: restored.noOutRecordDate } : {}),
        batches: restored.batches.map((b) => ({ ...b })),
        ...(Object.keys(history).length > 0 ? { history } : {}),
      };
    }
    if (sameDate) return room;
    // 3. 全新日期：批次清空，出库状态与「未出库」记录保持
    return {
      roomNo: room.roomNo,
      inStockDate: newDate,
      ...(room.isOut !== undefined ? { isOut: room.isOut } : {}),
      outDate: room.outDate ?? null,
      ...(room.noOutRecordDate ? { noOutRecordDate: room.noOutRecordDate } : {}),
      batches: Array.from({ length: BATCHES_PER_ROOM }, () => emptyBatch()),
      ...(Object.keys(history).length > 0 ? { history } : {}),
    };
  });
  return { version: 1, rooms, updatedAt: new Date().toISOString() };
}

/**
 * 列出该库房「已有数据的日期」（2026-09-21 迭代）：
 * 当前入库日期（标记当前）+ 全部历史归档日期，按日期升序。
 * 供入库日期弹窗列表展示，点击日期可调取该库房该日期数据。
 *
 * 2026-10-22：每项附带该日期快照的「入库总量（袋）」与「已填接种日期数」，
 * 便于用户在列表里辨认要调取的是哪一批（旧版只有日期，调取时无法确认内容）。
 */
export function getRoomDataDates(room: IRoomCard): {
  date: string;
  isCurrent: boolean;
  totalBags: number;
  filledBatches: number;
}[] {
  const summarize = (batches: IRoomCardBatch[]) => {
    let totalBags = 0;
    let filledBatches = 0;
    for (const b of batches ?? []) {
      if ((b?.inStockQtyBags ?? null) !== null) {
        totalBags += Number(b.inStockQtyBags) || 0;
        filledBatches += 1;
      } else if (String(b?.inoculationDateRaw ?? '').trim() !== '') {
        filledBatches += 1;
      }
    }
    return { totalBags, filledBatches };
  };
  const out: {
    date: string;
    isCurrent: boolean;
    totalBags: number;
    filledBatches: number;
  }[] = [];
  if (room.inStockDate) {
    out.push({ date: room.inStockDate, isCurrent: true, ...summarize(room.batches) });
  }
  const history = room.history ?? {};
  for (const key of Object.keys(history).sort()) {
    if (key !== room.inStockDate) {
      out.push({ date: key, isCurrent: false, ...summarize(history[key]?.batches ?? []) });
    }
  }
  return out;
}

/**
 * 解析接种日期自由文本（D3-5）：
 * 合法格式 '6/11' | '6-11' | '6.11'（容忍空白）→ 当年 { month: 6, day: 11 }；
 * 两位年份段不参与。非法返回 null（UI 行内提示但不阻断输入）。
 */
export function parseInoculationDate(raw: string): { month: number; day: number } | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})\s*[/\-.]\s*(\d{1,2})$/);
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { month, day };
}

/**
 * 采收日推算：对应批次搔菌入库之日（本期取入库日期，D3-6）+ 28 天。
 * @param inStockDate 'yyyy-MM-dd'；空/非法返回 ''（无入库日期不显示）
 * @returns 'MM-dd'（如 '09-16'；跨年仍按 +28 自然日，年份段不显示）
 */
export function calcHarvestDateLabel(inStockDate: string | null): string {
  if (!inStockDate) return '';
  const m = String(inStockDate).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() + INCUBATION_DAYS);
  return `${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
