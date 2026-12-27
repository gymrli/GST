/**
 * 跨用户只读数据桥接（2026-09-18 优化迭代 N3，PRD R1-2/3/4/5）
 *
 * 适配器降级链（架构 §3.5）：
 *   A) server_api       ：GET /api/data/query-aggregate?kind=...【待服务端支持，预留】
 *                         404/未实现时静默降级 B'，不 toast；
 *   B') clerk_snapshot  ：复用现有"按 user_id 取最新业务快照"下载端点
 *                         （GET /api/data/latest?user_id=<文员id>），本期主路径；
 *                         若服务端校验"仅本人可读"则自动落到 B；
 *   B)  clerk_snapshot-publish（兜底）：读取文员端随上传接口一并 POST 的公共快照
 *                         （GET /api/operation/log?user_id=<文员id>&data_type=ro_snapshot_*）。
 *
 * 数据落 ro_cache_* 独立命名空间（字面 key、非 user scope）：
 *   - 不做 getUserScopedKey（内容本身即跨用户只读快照）；
 *   - 不进 USER_SCOPED_KEYS、不进备份/恢复/重置枚举（userDataReset 已显式排除）。
 *
 * 事件：写入缓存后 dispatch window 事件 'mogu-ro-cache-change'（detail: {kind}），
 * 消费组件监听重算（同页写入不触发 storage 事件）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getCurrentUser, getSessionToken } from './authService';
import { normalizeRole } from './rolePermissions';
import type { AnyStagePieceworkRecord, DefaultQuantityMap, DryingRateMap, StagePositionPrices } from '@/data/stagePiecework';
import type { IPieceworkRecord, IEmployee, IFinishedProductRecord } from '@/data/personnel';
import type {
  IBsmHarvestRecord,
  IBsmPieceworkParams,
  IBsmWageManual,
  IBsmWarehouseMonth,
  IBsmWorkerMeta,
} from '@/data/bsmPiecework';
import type { IRoomCardsData } from './roomCards';
import type { LaborCostMonthlyMap } from './laborCost';
import { sanitizeBaggingDailyPlan } from './baggingDailyPlan';
import { sanitizeMonthPlanManual } from './monthPlanManual';
import type { IStagePieceworkSnapshot } from './monitorStats';
import { getServerBaseUrl } from './serverApi';
import { withAppKeyHeaders } from './appKey';

export type ReadonlyKind = 'stage_piecework' | 'capacity_data';
export type ReadonlyKindOrBoth = ReadonlyKind | 'both';
export type ReadonlyRoleTag = 'lr_view' | 'bsm_view' | 'boos_oa';
export type ReadonlySnapshotSource = 'server_api' | 'clerk_snapshot';

/** 只读数据快照（PRD §4 契约） */
export interface IReadonlyDataSnapshot<T = unknown> {
  role: ReadonlyRoleTag;
  kind: ReadonlyKindOrBoth;
  /** 数据截至时间 ISO */
  fetchedAt: string;
  source: ReadonlySnapshotSource;
  payload: T;
  /**
   * 文员端最近一次上传时间 ISO（2026-09-20 追加，可选）：
   * 取 /api/data/latest 响应中目标 data_type 条目的 upload_time；缺失时不出现在快照上，
   * 旧 ro_cache 无该字段不报错（只增不改，向后兼容）。
   */
  serverUploadedAt?: string;
}

/** 阶段计件全量快照 payload（复用 monitorStats 的统一形状） */
export type StagePieceworkPayload = IStagePieceworkSnapshot;

/** 产能数据全量快照 payload（PRD §4 契约 ICapacityDataSnapshot） */
export interface ICapacityDataSnapshot {
  /** 产能数据计件记录全量 */
  pieceworkRecords: IPieceworkRecord[];
  /** 双孢菇人员（部门清单/在职判定） */
  bsmEmployees: IEmployee[];
  /** 库房成品入库记录（finished_product_storage_data，实际采收口径） */
  finishedProductStorage: IFinishedProductRecord[];
  /**
   * 2026-12-27 新增：双孢菇产能数据（采菇工计件工资）随快照分发。
   * 全部为**可选**字段：旧快照没有这些 data_type 时按空值处理，只读端不报错。
   */
  bsmPieceworkRecords?: IBsmHarvestRecord[];
  bsmPieceworkParams?: IBsmPieceworkParams;
  bsmPieceworkWarehouse?: Record<string, IBsmWarehouseMonth>;
  bsmPieceworkWorkerMeta?: Record<string, IBsmWorkerMeta>;
  bsmPieceworkWageManual?: Record<string, IBsmWageManual>;
}

// ==================== ro_cache 读写 ====================

const RO_CACHE_PREFIX = 'ro_cache_';

/** 跨组件失效通知事件（detail: { kind }） */
export const RO_CACHE_CHANGE_EVENT = 'mogu-ro-cache-change';

function cacheKey(kind: ReadonlyKind): string {
  return `${RO_CACHE_PREFIX}${kind}`;
}

/** 读取只读缓存（无/损坏返回 null） */
export function readReadonlyCache<T = unknown>(kind: ReadonlyKind): IReadonlyDataSnapshot<T> | null {
  try {
    const raw = localStorage.getItem(cacheKey(kind));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as IReadonlyDataSnapshot<T>;
    if (!parsed || typeof parsed !== 'object' || !parsed.fetchedAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeReadonlyCache(kind: ReadonlyKind, snapshot: IReadonlyDataSnapshot): void {
  try {
    localStorage.setItem(cacheKey(kind), JSON.stringify(snapshot));
    window.dispatchEvent(new CustomEvent(RO_CACHE_CHANGE_EVENT, { detail: { kind } }));
  } catch { /* 存储失败静默 */ }
}

/** 数据截至时间的 HH:mm 展示文案（空缓存返回 ''） */
export function formatFetchedAt(kind: ReadonlyKind): string {
  const snap = readReadonlyCache(kind);
  if (!snap?.fetchedAt) return '';
  const d = new Date(snap.fetchedAt);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ==================== 文员账号 id 配置（B' 方案依赖） ====================

const RO_BRIDGE_SOURCE_IDS_KEY = 'ro_bridge_source_ids';

/** 文员账号 id 配置（管理员可配；本期由实施人员/管理员写入，配置入口待 PM 确认） */
export interface IBridgeSourceIds {
  /** 鹿茸菇生产文员（lr_clerk）的 user id */
  lr_clerk?: number | null;
  /** 双孢菇生产文员（sp_clerk）的 user id */
  sp_clerk?: number | null;
}

export function loadBridgeSourceIds(): IBridgeSourceIds {
  try {
    const raw = localStorage.getItem(RO_BRIDGE_SOURCE_IDS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as IBridgeSourceIds;
    return {
      lr_clerk: Number.isFinite(Number(parsed?.lr_clerk)) && parsed?.lr_clerk != null ? Number(parsed.lr_clerk) : null,
      sp_clerk: Number.isFinite(Number(parsed?.sp_clerk)) && parsed?.sp_clerk != null ? Number(parsed.sp_clerk) : null,
    };
  } catch {
    return {};
  }
}

export function saveBridgeSourceIds(ids: IBridgeSourceIds): void {
  try {
    localStorage.setItem(RO_BRIDGE_SOURCE_IDS_KEY, JSON.stringify(ids));
  } catch { /* ignore */ }
}

// ==================== 文员 id 自动发现（2026-09-19 修复） ====================
//
// 原实现依赖管理员手工写入 ro_bridge_source_ids，但该 key 从未有配置入口，
// 导致所有只读角色/Boos-OA 的桥接拉取静默失败 → 监测看板"鹿茸菇采收/生育室出库"
// 恒为 0（降级读本地：全局 key（默认产量/烘干率）有值，用户级 key（阶段计件记录）为空）。
//
// 自动发现链：
//   1) GET /api/auth/oa/users（需登录）按角色匹配 lr_clerk / sp_clerk 的 user id；
//   2) 兜底：轻量类型探测 /api/data/types?user_id=N（无鉴权直连，id 1..PROBE_MAX_USER_ID），
//      以"该用户是否存在所需 data_type"判定文员身份。
//      2026-11-06 修正：原实现走 /api/data/latest，每次返回全量 payload（实测单用户 9.45MB），
//      10 路并发 = 95MB 读取 + 约 6.7s 的 JSON 解析/序列化全部压在单个 Node 主线程，
//      事件循环被阻塞 → 表现为"上传时显示断网""整体偶发卡顿"。新端点只扫索引列，<1KB。
// 发现结果持久化到 ro_bridge_source_ids（与手工配置同 key，兼容）。

/** 直连探测的用户 id 上限（探测返回全量 payload，代价高，须限制范围） */
const PROBE_MAX_USER_ID = 10;

/** 文员 id 自动发现（一次进程内只执行一轮；失败不缓存可重试） */
let discoverIdsPromise: Promise<IBridgeSourceIds> | null = null;

async function discoverClerkIds(): Promise<IBridgeSourceIds> {
  const found: IBridgeSourceIds = {};

  // 1) 按角色发现（精确）
  try {
    const token = getSessionToken();
    if (token) {
      const resp = await fetch(`${getServerBaseUrl()}/api/auth/oa/users`, {
        headers: { 'x-session-token': token },
      });
      if (resp.ok) {
        const json = await resp.json();
        const users: any[] = Array.isArray(json?.users) ? json.users : [];
        for (const u of users) {
          const uid = Number(u?.id);
          if (!Number.isFinite(uid) || uid <= 0) continue;
          const r = normalizeRole(String(u?.role ?? ''));
          if (r === 'lr_clerk' && found.lr_clerk == null) found.lr_clerk = uid;
          if (r === 'sp_clerk' && found.sp_clerk == null) found.sp_clerk = uid;
        }
      }
    }
  } catch { /* 忽略，走兜底 */ }

  // 2) 兜底：轻量类型探测（无鉴权端点；以"是否存在业务 data_type"判定文员身份）
  //    单请求批量（?user_id=1,2,3...）：逐 id 发 10 个请求会吃掉全局限流配额
  //    （30 次/分钟/IP）的三分之一，批量后只占 1 次。
  if (found.lr_clerk == null && found.sp_clerk == null) {
    const probeIds = Array.from({ length: PROBE_MAX_USER_ID }, (_, i) => i + 1);
    const json = await fetchJson(
      `${getServerBaseUrl()}/api/data/types?user_id=${probeIds.join(',')}`,
      15000,
    );
    const rows: unknown[] = Array.isArray(json?.users) ? json.users : [];
    for (const row of rows) {
      const r = row as { user_id?: unknown; types?: unknown };
      const uid = Number(r?.user_id);
      if (!Number.isFinite(uid) || uid <= 0) continue;
      const list: unknown[] = Array.isArray(r?.types) ? r.types : [];
      const types = new Set(
        list.filter((t): t is string => typeof t === 'string' && t.length > 0),
      );
      if (found.lr_clerk == null && types.has('stage_piecework_records')) found.lr_clerk = uid;
      if (found.sp_clerk == null && types.has('bsm_employees') && types.has('piecework_records')) found.sp_clerk = uid;
    }
  }
  return found;
}

/**
 * 解析桥接源文员 id：优先用户已配置值；缺失时自动发现并持久化。
 * @param kind 需要哪路文员 id（stage_piecework → lr_clerk；capacity_data → sp_clerk）
 */
async function ensureBridgeSourceIds(kind: ReadonlyKind): Promise<IBridgeSourceIds> {
  const cached = loadBridgeSourceIds();
  const need = kind === 'stage_piecework' ? cached.lr_clerk : cached.sp_clerk;
  if (need != null) return cached;

  if (!discoverIdsPromise) {
    discoverIdsPromise = discoverClerkIds().then((foundRaw) => {
      const found = Object.fromEntries(
        Object.entries(foundRaw).filter(([, v]) => v != null),
      ) as IBridgeSourceIds;
      // 全部落空 → 不缓存结果，允许下次重试（如登录后权限变化）
      if (found.lr_clerk == null && found.sp_clerk == null) {
        discoverIdsPromise = null;
        return cached;
      }
      const merged: IBridgeSourceIds = { ...cached, ...found };
      saveBridgeSourceIds(merged);
      return merged;
    }).catch(() => {
      discoverIdsPromise = null;
      return cached;
    });
  }
  return discoverIdsPromise;
}

// ==================== 适配器链 ====================

interface RawServerRecord {
  data_type?: string;
  upload_time?: string;
  payload?: unknown;
}

interface FetchOk {
  payload: StagePieceworkPayload | ICapacityDataSnapshot;
  fetchedAt: string;
  source: ReadonlySnapshotSource;
  /** 目标业务 data_type 条目的 upload_time（ISO；缺失不写） */
  serverUploadedAt?: string;
}

/** 带超时的 fetch */
async function fetchJson(url: string, timeoutMs = 60000): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    // 2026-12-06：数据端点已加 App Key 门禁，只读桥接同样要带
    const resp = await fetch(url, { method: 'GET', headers: withAppKeyHeaders(url), signal: ctrl.signal });
    if (!resp.ok) return null;
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

/** 方案 A：服务器聚合接口（待服务端支持；任何失败返回 null 并静默降级） */
async function tryServerApi(kind: ReadonlyKind): Promise<FetchOk | null> {
  try {
    const json = await fetchJson(`${getServerBaseUrl()}/api/data/query-aggregate?kind=${kind}`, 20000);
    if (!json?.success || !json?.data) return null;
    const data = json.data as { payload?: unknown; upload_time?: string; fetched_at?: string };
    if (data.payload === undefined || data.payload === null) return null;
    return {
      payload: data.payload as StagePieceworkPayload | ICapacityDataSnapshot,
      fetchedAt: data.fetched_at || data.upload_time || new Date().toISOString(),
      source: 'server_api',
      serverUploadedAt: data.upload_time || undefined,
    };
  } catch {
    return null;
  }
}

/** 从记录列表中取每个 data_type 的最新 payload（服务端按 upload_time DESC 返回，显式比较取最大） */
function latestPayloadByType(records: RawServerRecord[]): Map<string, { payload: unknown; uploadTime: string }> {
  const latest = new Map<string, { payload: unknown; uploadTime: string }>();
  for (const record of records || []) {
    const dataType = record?.data_type;
    if (!dataType) continue;
    const uploadTime = String(record?.upload_time ?? '');
    const prev = latest.get(dataType);
    if (!prev || uploadTime > prev.uploadTime) {
      latest.set(dataType, { payload: record?.payload, uploadTime });
    }
  }
  return latest;
}

function safeArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

/** 从最新快照 map 组装阶段计件 payload */
function buildStagePieceworkPayload(latest: Map<string, { payload: unknown; uploadTime: string }>): StagePieceworkPayload {
  const roomCardsRaw = latest.get('production_room_cards')?.payload;
  const roomCards = (roomCardsRaw && typeof roomCardsRaw === 'object'
    ? roomCardsRaw
    : { version: 1, rooms: [], updatedAt: '' }) as IRoomCardsData;
  // 2026-09-20 迭代 R2.3：人工成本月度录入随快照分发（向后兼容追加字段；
  // 只读端缺失时按空对象处理 → UI 显示"未同步"空态，不报错）
  const laborCostRaw = latest.get('monitor_labor_cost_monthly')?.payload;
  const laborCostMonthly = (laborCostRaw && typeof laborCostRaw === 'object'
    ? laborCostRaw
    : {}) as LaborCostMonthlyMap;
  // 2026-09-20 迭代：每日装袋量随快照分发（向后兼容追加字段；
  // 只读端缺失时按空数组处理 → 计划反推基线为 0，不报错）
  const baggingDailyPlan = sanitizeBaggingDailyPlan(latest.get('lr_bagging_daily_plan')?.payload);
  // 2026-11-06 新增：搔菌 / 采收「当月总计划」手动设定随快照分发
  // （向后兼容追加字段；只读端缺失时按空数组处理 → 计划回落到自动推算，不报错）
  const monthPlanManual = sanitizeMonthPlanManual(latest.get('lr_month_plan_manual')?.payload);
  // 2026-09-21 迭代：岗位单价配置随快照分发（生育室出库「单价（元/框）」岗位识别依赖；
  // 向后兼容追加字段，缺失时统计侧按「记录单位=框」回退判定）
  const positionPrices = (latest.get('stage_position_prices')?.payload || {}) as StagePositionPrices;
  return {
    stagePieceworkRecords: safeArray<AnyStagePieceworkRecord>(latest.get('stage_piecework_records')?.payload),
    defaultQuantities: (latest.get('stage_piecework_default_quantities')?.payload || {}) as DefaultQuantityMap,
    dryingRates: (latest.get('stage_drying_rates')?.payload || {}) as DryingRateMap,
    roomCards,
    laborCostMonthly,
    baggingDailyPlan,
    monthPlanManual,
    positionPrices,
  };
}

/** 从最新快照 map 组装产能数据 payload */
function buildCapacityPayload(latest: Map<string, { payload: unknown; uploadTime: string }>): ICapacityDataSnapshot {
  return {
    pieceworkRecords: safeArray<IPieceworkRecord>(latest.get('piecework_records')?.payload),
    bsmEmployees: safeArray<IEmployee>(latest.get('bsm_employees')?.payload),
    finishedProductStorage: safeArray<IFinishedProductRecord>(latest.get('finished_product_storage')?.payload),
    // 2026-12-27 新增：双孢菇产能数据（缺快照时按空值，只读端不报错）
    bsmPieceworkRecords: safeArray<IBsmHarvestRecord>(latest.get('bsm_piecework_records')?.payload),
    bsmPieceworkParams: (latest.get('bsm_piecework_params')?.payload || undefined) as IBsmPieceworkParams | undefined,
    bsmPieceworkWarehouse: (latest.get('bsm_piecework_warehouse')?.payload || {}) as Record<string, IBsmWarehouseMonth>,
    bsmPieceworkWorkerMeta: (latest.get('bsm_piecework_worker_meta')?.payload || {}) as Record<string, IBsmWorkerMeta>,
    bsmPieceworkWageManual: (latest.get('bsm_piecework_manual_cols')?.payload || {}) as Record<string, IBsmWageManual>,
  };
}

/** 方案 B'：复用现有按 user_id 取最新快照端点（本期主路径；服务端校验归属时自动失效） */
async function tryClerkSnapshot(kind: ReadonlyKind): Promise<FetchOk | null> {
  try {
    const ids = await ensureBridgeSourceIds(kind);
    const clerkId = kind === 'stage_piecework' ? ids.lr_clerk : ids.sp_clerk;
    if (!clerkId) return null;
    const json = await fetchJson(`${getServerBaseUrl()}/api/data/latest?user_id=${clerkId}`, 60000);
    if (!json?.success || !Array.isArray(json?.data)) return null;
    const latest = latestPayloadByType(json.data as RawServerRecord[]);
    const needed = kind === 'stage_piecework'
      ? ['stage_piecework_records', 'stage_piecework_default_quantities', 'stage_drying_rates', 'production_room_cards', 'monitor_labor_cost_monthly', 'lr_bagging_daily_plan']
      : ['piecework_records', 'bsm_employees', 'finished_product_storage', 'bsm_piecework_records'];
    // 全部所需 data_type 均无快照 → 视为失败（可能服务端拒绝跨用户）
    if (!needed.some((t) => latest.has(t))) return null;
    let fetchedAt = '';
    for (const t of needed) {
      const u = latest.get(t)?.uploadTime || '';
      if (u > fetchedAt) fetchedAt = u;
    }
    const payload = kind === 'stage_piecework'
      ? buildStagePieceworkPayload(latest)
      : buildCapacityPayload(latest);
    // 目标业务 data_type 的上传时间（阶段计件 → stage_piecework_records；产能 → piecework_records）
    const targetUploadTime = latest.get(kind === 'stage_piecework' ? 'stage_piecework_records' : 'piecework_records')?.uploadTime || '';
    return {
      payload,
      fetchedAt: fetchedAt || new Date().toISOString(),
      source: 'clerk_snapshot',
      serverUploadedAt: targetUploadTime || undefined,
    };
  } catch {
    return null;
  }
}

/** 方案 B（兜底）：读取文员端上传的公共只读快照（data_type=ro_snapshot_*） */
async function tryClerkPublish(kind: ReadonlyKind): Promise<FetchOk | null> {
  try {
    const ids = await ensureBridgeSourceIds(kind);
    const clerkId = kind === 'stage_piecework' ? ids.lr_clerk : ids.sp_clerk;
    if (!clerkId) return null;
    const dataType = kind === 'stage_piecework' ? 'ro_snapshot_stage_piecework' : 'ro_snapshot_capacity_data';
    const json = await fetchJson(
      `${getServerBaseUrl()}/api/operation/log?user_id=${clerkId}&data_type=${dataType}&limit=1`,
      30000,
    );
    const rows = Array.isArray(json?.data) ? json.data as RawServerRecord[] : [];
    if (rows.length === 0) return null;
    const record = rows[0];
    const payloadRaw = (record as any)?.payload ?? (record as any)?.content;
    if (payloadRaw == null) return null;
    return {
      payload: payloadRaw as StagePieceworkPayload | ICapacityDataSnapshot,
      fetchedAt: String(record?.upload_time || new Date().toISOString()),
      source: 'clerk_snapshot',
      serverUploadedAt: record?.upload_time ? String(record.upload_time) : undefined,
    };
  } catch {
    return null;
  }
}

async function fetchOneKind(kind: ReadonlyKind): Promise<boolean> {
  // A → B' → B 降级链
  const ok = (await tryServerApi(kind))
    ?? (await tryClerkSnapshot(kind))
    ?? (await tryClerkPublish(kind));
  if (!ok) return false;

  const user = getCurrentUser();
  const role = normalizeRole(user?.role);
  const roleTag: ReadonlyRoleTag = role === 'boos_oa' ? 'boos_oa' : role === 'bsm_manager' ? 'bsm_view' : 'lr_view';
  const snapshot: IReadonlyDataSnapshot = {
    role: roleTag,
    kind,
    fetchedAt: ok.fetchedAt,
    source: ok.source,
    payload: ok.payload,
    ...(ok.serverUploadedAt ? { serverUploadedAt: ok.serverUploadedAt } : {}),
  };
  writeReadonlyCache(kind, snapshot);
  return true;
}

/**
 * 拉取只读快照并写入 ro_cache（A→B'→B 适配器链）
 * @returns ok = 全部目标 kind 是否成功；failedKinds = 失败的 kind 列表
 */
export async function fetchReadonlySnapshot(kind: ReadonlyKindOrBoth): Promise<{
  ok: boolean;
  failedKinds: ReadonlyKind[];
}> {
  const kinds: ReadonlyKind[] = kind === 'both' ? ['stage_piecework', 'capacity_data'] : [kind];
  const failedKinds: ReadonlyKind[] = [];
  for (const k of kinds) {
    const success = await fetchOneKind(k);
    if (!success) failedKinds.push(k);
  }
  return { ok: failedKinds.length === 0, failedKinds };
}

// ==================== 角色判定 ====================

/** 只读角色：lr_manager / bsm_manager / boos_oa（动态 permissions 为空的只读情形由 usePermission 补充判定） */
export function isReadonlyRole(): boolean {
  const role = normalizeRole(getCurrentUser()?.role);
  return role === 'lr_manager' || role === 'bsm_manager' || role === 'boos_oa';
}

/** 当前角色规范化编码（未登录 ''） */
export function currentBridgeRole(): string {
  return normalizeRole(getCurrentUser()?.role);
}

/**
 * 页面取数开关：只读角色/Boos-OA → 使用 ro_cache 快照渲染。
 *   - boos_oa：两路均走快照；
 *   - lr_manager：stage_piecework；bsm_manager：capacity_data。
 */
export function shouldUseBridgeData(kind: ReadonlyKind): boolean {
  const role = currentBridgeRole();
  if (role === 'boos_oa') return true;
  if (role === 'lr_manager') return kind === 'stage_piecework';
  if (role === 'bsm_manager') return kind === 'capacity_data';
  return false;
}

// ==================== Hooks ====================

/** 单路只读桥接 hook：消费 ro_cache + 事件驱动重算 + 手动 refresh */
export function useReadonlyBridge(kind: ReadonlyKind): {
  snapshot: IReadonlyDataSnapshot | null;
  refresh: () => Promise<void>;
  loading: boolean;
} {
  const [snapshot, setSnapshot] = useState<IReadonlyDataSnapshot | null>(() => readReadonlyCache(kind));
  const [loading, setLoading] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const sync = () => setSnapshot(readReadonlyCache(kind));
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ kind?: ReadonlyKind }>).detail;
      if (!detail?.kind || detail.kind === kind) sync();
    };
    window.addEventListener(RO_CACHE_CHANGE_EVENT, handler);
    window.addEventListener('storage', handler);
    sync();
    return () => {
      mountedRef.current = false;
      window.removeEventListener(RO_CACHE_CHANGE_EVENT, handler);
      window.removeEventListener('storage', handler);
    };
  }, [kind]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await fetchReadonlySnapshot(kind);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [kind]);

  return { snapshot, refresh, loading };
}

/** 自动静默获取是否已失败过（首次失败轻提示，之后只更新"数据截至"徽标） */
let autoFetchWarned = false;

/**
 * Boos-OA 网页端静默获取（D1-8/D1-11；2026-09-20 修复滞后）：
 * enabled 时在登录后 / 每次窗口 focus / 每分钟定时检查 ro_cache——
 * 缺失或超过 5 分钟则静默 fetch both（页面持续开着也会定期刷新，避免长期展示旧值）。
 * 失败静默（仅首次轻 toast），不弹窗打断。
 */
export function useReadonlyBridgeAutoFetch(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const STALE_MS = 5 * 60 * 1000;

    const maybeFetch = async () => {
      const sp = readReadonlyCache('stage_piecework');
      const cp = readReadonlyCache('capacity_data');
      const spStale = !sp || Date.now() - new Date(sp.fetchedAt).getTime() > STALE_MS;
      const cpStale = !cp || Date.now() - new Date(cp.fetchedAt).getTime() > STALE_MS;
      if (!spStale && !cpStale) return;
      const res = await fetchReadonlySnapshot('both');
      if (!res.ok && !autoFetchWarned) {
        autoFetchWarned = true;
        toast.warning('查阅数据自动获取失败，将展示上次缓存数据', {
          description: `失败项：${res.failedKinds.join('、')}`,
        });
      }
    };

    void maybeFetch();
    const onFocus = () => { void maybeFetch(); };
    window.addEventListener('focus', onFocus);
    // 每分钟静默检查一次（组件卸载时清理）
    const timer = setInterval(() => { void maybeFetch(); }, 60 * 1000);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
    };
  }, [enabled]);
}
