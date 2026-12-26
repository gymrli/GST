/**
 * 服务器 API 客户端
 *
 * 封装与服务器（端口 8000）的 HTTP 通信
 * 提供数据上传、日志上传、编辑记录上传、健康检查等功能
 *
 * 所有请求自动附带 client_id，支持自动重试
 *
 * 服务器地址策略（2026-11-29 跟随阿里云迁移更新）：
 *   - Electron 环境：先连公网 Funnel（任何有网的电脑都能上），心跳确认可达后
 *     探测 Tailscale 地址 http://100.71.118.3，通了就切到快通道
 *   - Web 环境（通过 Tailscale / nginx 访问）：使用与页面同源的服务器
 *     例如页面是 http://100.71.118.3/mogu，服务器就是 http://100.71.118.3
 *   - 两条通道指向同一台云端服务器（阿里云 ECS 8.160.172.34），数据不会分叉
 *   - 旧的本机 Tailscale 地址 100.119.187.110 已随迁移下线，不再作为候选
 */

import { getClientId } from './clientIdentity';
import { withAppKeyHeaders } from './appKey';
import { isElectron } from '@/lib/platform';
import { guardWrite } from './readonlyMode';

/** 默认服务器基础 URL（数据接口子域，2026-12-10 自有域名替换 Funnel） */
const DEFAULT_SERVER_BASE_URL = 'https://api.liyuancan.cn';

/**
 * 首选服务器：自有域名公网直连（2026-12-10 启用）
 *
 * `api.liyuancan.cn` 是阿里云 ECS（8.160.172.34）的数据接口子域，nginx 按 Host
 * 分发到 `/api/`（桌面后端 3000）与 `/mapi/`（移动后端 3100）。
 * 相比旧 Funnel 入口的 ~20 KB/s，公网直连走 ECS 真实带宽，登录/上传不再卡顿。
 * 旧 Funnel 与 Tailscale 内网通道均保留在候选列表末尾作回落。
 * 备份投递仍关闭（见 getMirrorBaseUrl：只有一台服务器时返回 null）。
 */
export const PRIMARY_SERVER_BASE_URL = 'https://api.liyuancan.cn';

/** 回落通道 1：Tailscale 组网直连（需登录 tailnet，未登录时不可达，故不做首选） */
const TAILSCALE_FALLBACK_BASE_URL = 'http://100.71.118.3';

/** 回落通道 2：旧 Funnel 入口（自有域名异常时保底，限速约 20 KB/s） */
const LEGACY_FUNNEL_BASE_URL = 'https://cqjxsc.tailf71302.ts.net';

/**
 * 备份投递开关（2026-11-26 用户定案）
 *
 * 办公室主机 jianji1（100.66.112.90）**暂停使用**：即使它开机、接口全通，
 * 客户端也不再向它上传任何数据。备份投递的代码与地址全部保留，
 * 将来要恢复「双服务器互为备份」，只把这个开关改回 `true` 即可。
 */
export const MIRROR_UPLOAD_ENABLED = false;

/**
 * 备份服务器：办公室主机（已停用，仅保留配置）
 *
 * `MIRROR_UPLOAD_ENABLED = false` 时不会产生任何请求；
 * 打开开关后才会按「主备互传」逻辑向这台投递静默备份。
 */
export const BACKUP_SERVER_BASE_URL = 'http://100.66.112.90';

/**
 * 桌面客户端指向「同一台云端服务器」的两条通道（2026-11-29 修订）
 *
 * 所有数据、登录、会话都落到阿里云 ECS 8.160.172.34 这一台：
 *   1) http://100.71.118.3               —— Tailscale 组网地址，登录 tailnet 的电脑直连（快）
 *   2) https://cqjxsc.tailf71302.ts.net  —— 同一台机器的公网 Funnel 入口，没装 Tailscale 也能用（仅约 24 KB/s）
 *
 * ⚠️ 100.71.118.3 是 Tailscale 私有地址，**没登录 tailnet 时不可达**：
 *    因此启动默认仍走 Funnel，只在 Funnel 健康后探测 100.71.118.3 并切过去（见 maybeRestorePrimaryServerBase）。
 * 已彻底移除：旧本机 Tailscale 地址 100.119.187.110、127.0.0.1:8000、办公室主机 jianji1。
 * 注意：10.8.0.1 是云端 WireGuard 内网地址，本机若无 WireGuard 隧道不可用，不作为客户端候选。
 */
const DESKTOP_SERVER_CANDIDATES = [
  PRIMARY_SERVER_BASE_URL,
  TAILSCALE_FALLBACK_BASE_URL,
  LEGACY_FUNNEL_BASE_URL,
];

/** localStorage：记住上次真正可用的通道，下次启动直接用，避免每次都先超时一轮 */
const ACTIVE_BASE_STORAGE_KEY = 'mogu_active_server_base_v1';

/** 地址是否属于已知服务器（防止 localStorage 被写脏后请求到奇怪的地方） */
function isKnownServerBase(base: string): boolean {
  return DESKTOP_SERVER_CANDIDATES.includes(base);
}

/**
 * 启动地址：沿用上次可用的通道；没有记录时**默认走公网 Funnel**
 *
 * 2026-11-29：默认值仍保留 Funnel 而不是 100.71.118.3。
 * 100.71.118.3 是 Tailscale 私有地址，没登录 tailnet 时不可达；若默认从它开始，
 * 没装客户端的电脑每次启动都要先超时（15s+）才切到 Funnel。先连上再优化：
 * 心跳确认健康后自动切到 100.71.118.3。
 * 旧版本可能存过 127.0.0.1:8000 或 100.119.187.110，不在候选内会被丢弃。
 */
function loadPersistedActiveBase(): string {
  if (typeof localStorage === 'undefined') return DEFAULT_SERVER_BASE_URL;
  try {
    const raw = localStorage.getItem(ACTIVE_BASE_STORAGE_KEY);
    if (raw && isKnownServerBase(raw)) return raw;
    localStorage.removeItem(ACTIVE_BASE_STORAGE_KEY);
  } catch { /* ignore */ }
  return DEFAULT_SERVER_BASE_URL;
}

let persistedBaseCache = '';
function persistActiveBase(base: string): void {
  if (base === persistedBaseCache) return;
  persistedBaseCache = base;
  try {
    localStorage.setItem(ACTIVE_BASE_STORAGE_KEY, base);
  } catch { /* ignore */ }
}

/** 一次业务请求成功后确认「这台能用」：落盘，下次启动直接用它 */
function rememberActiveBase(): void {
  if (isElectron()) persistActiveBase(activeDesktopBaseUrl);
}

/** 当前生效的桌面端服务器地址（恒为同一台云端服务器） */
let activeDesktopBaseUrl = loadPersistedActiveBase();

/** 上次尝试切回首选的时刻（避免每个心跳都探测） */
let lastPrimaryRetryAt = 0;
/** 切回首选的冷却期（2026-11-25：10min → 30min，减少来回横跳） */
const PRIMARY_RETRY_COOLDOWN_MS = 30 * 60 * 1000;

/**
 * 失败地址冷却表（2026-11-25）
 *
 * 探测/请求失败的地址进入 10 分钟冷却：冷却期内既不选它当候选，也不「切回首选」。
 * 之前的问题是 /api/health 偶尔能通（DERP 中继 RTT 530ms）就切回办公室主机，
 * 结果真实业务请求全部超时 → 再切回来 → 10 分钟后又切回去，来回刷错误。
 */
const BASE_FAIL_COOLDOWN_MS = 10 * 60 * 1000;
const baseCooldownUntil = new Map<string, number>();

/** 某个地址是否处于失败冷却期 */
export function isServerBaseCooling(base: string = activeDesktopBaseUrl): boolean {
  const until = baseCooldownUntil.get(normalizeServerBase(base));
  return typeof until === 'number' && until > Date.now();
}

/** 标记地址失败（进入冷却） */
function markServerBaseFailed(base: string): void {
  baseCooldownUntil.set(normalizeServerBase(base), Date.now() + BASE_FAIL_COOLDOWN_MS);
}

/** 地址恢复可用（清除冷却） */
function clearServerBaseFailure(base: string): void {
  baseCooldownUntil.delete(normalizeServerBase(base));
}

/**
 * 通道变化事件（window CustomEvent）
 *
 * 网络状态服务订阅它：通道切换后立即用新地址复探，横幅不用等下一轮心跳（最长 60s）才消失。
 */
export const SERVER_BASE_CHANGED_EVENT = 'mogu-server-base-changed';

/** 切换生效地址（统一入口：写内存 + 落盘 + 清冷却 + 通知状态服务） */
function applyActiveBase(base: string): void {
  activeDesktopBaseUrl = base;
  persistActiveBase(base);
  clearServerBaseFailure(base);
  lastPrimaryRetryAt = Date.now();
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(SERVER_BASE_CHANGED_EVENT, { detail: { base } }));
    } catch { /* ignore */ }
  }
}


/**
 * 外部指定生效地址（2026-11-27）
 *
 * 登录兜底会在多个候选地址间试通（本机回环 / Tailscale IP / 公网域名），
 * 试通的那台必须成为后续所有请求的地址，否则会出现「登录成功、业务请求打不通」。
 */
export function setActiveServerBase(base: string): void {
  const target = normalizeServerBase(base);
  if (!isKnownServerBase(target)) return;
  applyActiveBase(target);
}

/** 旧版服务器端口（nginx 兼容监听，仅作候选兜底） */
const SERVER_PORT = 8000;

/** 获取服务器基础 URL（供其他服务复用） */
export function getServerBaseUrl(): string {
  // Electron 环境：使用当前生效的远程服务器地址（可能已自动回退到内网/本机）
  if (isElectron()) {
    return activeDesktopBaseUrl;
  }

  // Web 环境：优先使用与页面同源的服务器地址（nginx 已在 80 / 8000 端口代理 /api/）
  if (typeof window !== 'undefined' && window.location) {
    const { protocol, hostname, port } = window.location;
    // 通过 Tailscale / nginx / 局域网访问时，使用相同协议 + 主机 + **端口**（同源）
    //
    // 2026-11-27：此前只用 hostname，端口被丢弃——页面开在 `http://127.0.0.1:8000/mogu`
    // 时上传/下载会打到 `http://127.0.0.1`（80 端口）。只要 80 与 8000 的放通情况不一致
    // （防火墙、端口映射、只启动了其中一个），就会出现「页面能打开、上传和登录全部失败」。
    // 现在保留端口，请求永远回到页面自己的那台 / 那个端口。
    if (protocol.startsWith('http') && hostname) {
      return port ? `${protocol}//${hostname}:${port}` : `${protocol}//${hostname}`;
    }
  }

  // 兜底：本地
  return DEFAULT_SERVER_BASE_URL;
}

/** 服务器基础 URL（兼容旧代码引用） */
export const SERVER_BASE_URL = DEFAULT_SERVER_BASE_URL;

/**
 * 面向用户的服务器地址文案
 *
 * 同一台服务器可能有 Tailscale / 公网两条通道，但对用户只暴露唯一标识
 * （100.71.118.3），避免出现「数据传到了别的服务器」的误解。
 */
export function getServerDisplayAddress(): string {
  try {
    return new URL(normalizeServerBase(PRIMARY_SERVER_BASE_URL)).host;
  } catch {
    return PRIMARY_SERVER_BASE_URL;
  }
}

/** 同一台服务器的可用通道（桌面端两条；Web 端只有同源一条） */
export function getServerRouteCandidates(): string[] {
  if (isElectron()) return [...DESKTOP_SERVER_CANDIDATES];
  try {
    return [normalizeServerBase(getServerBaseUrl())];
  } catch {
    return [getServerBaseUrl()];
  }
}

/** 当前所有可用候选地址（桌面端按优先级；Web 端只有同源一个） */
export function getServerBaseCandidates(): string[] {
  if (isElectron()) return [...DESKTOP_SERVER_CANDIDATES];
  return [getServerBaseUrl()];
}

/** 规范化服务器根地址（去掉末尾斜杠，便于比较） */
export function normalizeServerBase(base: string): string {
  return base.replace(/\/+$/, '');
}

/**
 * 静默备份目标（2026-11-26：备份投递已关闭）
 *
 * 总开关 `MIRROR_UPLOAD_ENABLED = false` → 直接返回 null，
 * `uploadBackupMirror()` 首行即跳过，**不会向办公室主机发任何请求**。
 * 双服务器代码保留：把开关改回 true 后，本函数恢复「取 pool 中非当前地址」的原逻辑。
 */
export function getMirrorBaseUrl(): string | null {
  // 2026-11-26：备份投递总开关（办公室主机停用期间恒为 false）
  if (!MIRROR_UPLOAD_ENABLED) return null;
  const active = normalizeServerBase(
    isElectron() ? activeDesktopBaseUrl : getServerBaseUrl(),
  );
  const pool = [PRIMARY_SERVER_BASE_URL, BACKUP_SERVER_BASE_URL].map(normalizeServerBase);
  const target = pool.find((base) => base !== active);
  if (!target) return null;
  if (
    !isElectron() &&
    typeof window !== 'undefined' &&
    window.location?.protocol === 'https:' &&
    target.startsWith('http:')
  ) {
    return null;
  }
  return target;
}

/** 桌面端唯一服务器（不再有可切换的备用地址） */
async function resolveDesktopCandidates(): Promise<string[]> {
  return [...DESKTOP_SERVER_CANDIDATES];
}

/** 探测某个地址是否可达（/api/health；429 视为可达） */
export async function probeServerBase(base: string, timeout = 2000): Promise<boolean> {
  try {
    const response = await fetchWithTimeout(
      `${base.replace(/\/+$/, '')}/api/health`,
      { method: 'GET' },
      timeout,
    );
    return response.ok || response.status === 429;
  } catch {
    return false;
  }
}

/**
 * 当前通道不可达时，换到**同一台服务器**的另一条通道（Tailscale ↔ Funnel）
 * @returns 切换后的地址；没有可用通道时返回 null
 */
export async function switchServerBaseOnFailure(): Promise<string | null> {
  if (!isElectron()) return null;
  const current = normalizeServerBase(activeDesktopBaseUrl);
  markServerBaseFailed(current);
  const candidates = (await resolveDesktopCandidates()).filter(
    (base) => normalizeServerBase(base) !== current && !isServerBaseCooling(base),
  );
  if (candidates.length === 0) return null;
  // 并行探测，取最先响应的那台；5s 足够覆盖 Funnel 首次 TLS 握手
  const probed = await Promise.all(
    candidates.map(async (base) => ({ base, ok: await probeServerBase(base, 5000) })),
  );
  const winner = probed.find((r) => r.ok);
  if (winner) {
    // 对用户是同一台服务器，仅在调试日志里记录通道变化，避免被误判成「连到了别的服务器」
    console.debug('[serverApi] 通道切换:', activeDesktopBaseUrl, '→', winner.base);
    applyActiveBase(winner.base);
    return winner.base;
  }
  return null;
}

/**
 * 「切回 Tailscale 快通道」入口
 *
 * 启动默认仍走公网 Funnel（任何有网的电脑都能先连上，避免没登录 tailnet 时启动卡 15 秒）；
 * 心跳确认 Funnel 健康后，用 1.5 秒探测 100.71.118.3，通了就切到快通道，后续上传/拉取走内网。
 * 没装 Tailscale 的电脑探测失败，保持在 Funnel，不会产生 15 秒级超时请求。
 */
export async function maybeRestorePrimaryServerBase(): Promise<void> {
  if (!isElectron()) return;
  const primary = normalizeServerBase(PRIMARY_SERVER_BASE_URL);
  if (normalizeServerBase(activeDesktopBaseUrl) === primary) return;
  if (isServerBaseCooling(primary)) return;
  if (Date.now() - lastPrimaryRetryAt < PRIMARY_RETRY_COOLDOWN_MS) return;
  lastPrimaryRetryAt = Date.now();
  if (await probeServerBase(primary, 1500)) {
    applyActiveBase(primary);
  }
}


/** API 基础路径（动态获取，确保 Web 环境下使用正确的主机地址） */
function getApiBase(): string {
  return `${getServerBaseUrl()}/api`;
}

/** 兼容旧代码的静态 API_BASE（仅用于无法动态获取的场景） */
const API_BASE = `${DEFAULT_SERVER_BASE_URL}/api`;

/** 请求超时时间（毫秒） */
const REQUEST_TIMEOUT = 15000;

/** 最大重试次数 */
const MAX_RETRIES = 2;

/** 重试延迟（毫秒） */
const RETRY_DELAY = 2000;

/** 健康检查结果缓存 */
interface HealthCacheEntry {
  /** true=健康，false=不健康 */
  healthy: boolean;
  /** 缓存生成时间戳 */
  ts: number;
  /** 429 退避到期时间戳（在此时间前直接认为不健康） */
  backoffUntil: number;
}

/** 共享健康检查缓存（按 URL 维度） */
const healthCache = new Map<string, HealthCacheEntry>();

/** 健康检查缓存有效期（毫秒） */
const HEALTH_CACHE_TTL = 30_000;

/** 429 基础退避时间（毫秒） */
const HEALTH_429_BACKOFF = 60_000;

/** 429 最大退避时间（毫秒） */
const HEALTH_MAX_BACKOFF = 300_000;

/** 当前 429 退避倍数（每次连续 429 翻倍） */
let health429BackoffMultiplier = 1;

/**
 * 获取缓存的健康检查结果
 * @param url 完整健康检查 URL
 * @returns 缓存有效时返回结果，否则返回 null
 */
function getCachedHealth(url: string): boolean | null {
  const entry = healthCache.get(url);
  if (!entry) return null;
  const now = Date.now();
  // 429 退避期内：直接按不健康处理，不再发请求
  if (now < entry.backoffUntil) {
    return false;
  }
  // 正常 TTL 内：复用结果
  if (now - entry.ts < HEALTH_CACHE_TTL) {
    return entry.healthy;
  }
  return null;
}

/**
 * 设置健康检查缓存
 * @param url 完整健康检查 URL
 * @param healthy 是否健康
 * @param is429 本次请求是否收到 429
 */
function setCachedHealth(url: string, healthy: boolean, is429 = false): void {
  const now = Date.now();
  if (is429) {
    // 连续 429 指数退避：1min -> 2min -> 4min -> 5min(max)
    const backoff = Math.min(
      HEALTH_429_BACKOFF * health429BackoffMultiplier,
      HEALTH_MAX_BACKOFF,
    );
    healthCache.set(url, {
      healthy: false,
      ts: now,
      backoffUntil: now + backoff,
    });
    health429BackoffMultiplier = Math.min(health429BackoffMultiplier * 2, HEALTH_MAX_BACKOFF / HEALTH_429_BACKOFF);
    return;
  }
  // 非 429：重置退避倍数
  health429BackoffMultiplier = 1;
  healthCache.set(url, {
    healthy,
    ts: now,
    backoffUntil: 0,
  });
}

/**
 * 通用健康检查（带缓存和 429 退避）
 * @param url 完整健康检查 URL
 */
export async function checkHealthWithCache(url: string): Promise<boolean> {
  const cached = getCachedHealth(url);
  if (cached !== null) return cached;

  try {
    const response = await fetchWithTimeout(url, {}, 5000);
    if (response.status === 429) {
      setCachedHealth(url, false, true);
      return false;
    }
    const healthy = response.ok;
    setCachedHealth(url, healthy);
    return healthy;
  } catch {
    setCachedHealth(url, false);
    return false;
  }
}

/** 上传数据项 */
export interface UploadItem {
  data_type: string;
  payload: unknown;
  upload_time?: string;
}

/** 日志项 */
export interface LogItem {
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  timestamp: string;
  module?: string;
  stack?: string;
  extra?: Record<string, unknown>;
}

/** 编辑记录项 */
export interface EditRecordItem {
  module_name: string;
  record_id?: string;
  action: string;
  field_changes?: Record<string, unknown>;
  operator?: string;
  edit_time?: string;
}

/** API 响应通用结构 */
interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

/** 带超时的 fetch 请求 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeout = REQUEST_TIMEOUT,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, {
      ...options,
      // 2026-12-06：所有 /api/ 请求统一附带 App Key（服务端 dataApiGate 门禁）
      headers: withAppKeyHeaders(url, options.headers),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** 带重试的 API 请求 */
async function requestWithRetry<T>(
  path: string,
  options: RequestInit = {},
  retries = MAX_RETRIES,
): Promise<T> {
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetchWithTimeout(`${getApiBase()}${path}`, {
        ...options,
        headers: {
          'Content-Type': 'application/json',
          ...options.headers,
        },
      });

      const result = await response.json();
      rememberActiveBase();
      return result as T;
    } catch (err) {
      lastError = err as Error;
      /**
       * 2026-11-25：地址已在失败冷却期 → 不再重试。
       * 否则一次上传会连发 3 次（首次 + 2 次重试），控制台就会出现
       * 「三条一模一样的 ERR_CONNECTION_TIMED_OUT」。
       */
      if (isServerBaseCooling()) break;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY * (attempt + 1)));
      }
    }
  }

  throw lastError || new Error('请求失败');
}

/** 检查服务器是否可用（带 30s 共享缓存 + 429 退避） */
export async function checkServerHealth(): Promise<boolean> {
  return checkHealthWithCache(`${getApiBase()}/health`);
}

/** 上传单条数据 */
export async function uploadData(
  dataType: string,
  payload: unknown,
  uploadTime?: string,
): Promise<ApiResponse> {
  // 只读会话兜底：任何业务数据都不允许上传（防止把别人的数据传成自己的）
  if (!guardWrite('上传接口.uploadData', dataType)) {
    return { success: false, message: '只读查看模式：禁止上传数据' };
  }
  return requestWithRetry<ApiResponse>('/upload', {
    method: 'POST',
    body: JSON.stringify({
      client_id: getClientId(),
      data_type: dataType,
      payload,
      upload_time: uploadTime || new Date().toISOString(),
    }),
  });
}

/** 批量上传数据（可附带当前登录用户，便于服务器按用户隔离数据） */
export async function uploadBatchData(
  items: UploadItem[],
  owner?: { user_id?: number | string; username?: string | null },
): Promise<ApiResponse> {
  if (!guardWrite('上传接口.uploadBatchData', `${items.length} 项`)) {
    return { success: false, message: '只读查看模式：禁止上传数据' };
  }
  return requestWithRetry<ApiResponse>('/upload/batch', {
    method: 'POST',
    body: JSON.stringify({
      client_id: getClientId(),
      user_id: owner?.user_id,
      username: owner?.username,
      items: items.map((item) => ({
        ...item,
        upload_time: item.upload_time || new Date().toISOString(),
      })),
    }),
  });
}

/** 上传客户端日志 */
export async function uploadLogs(logs: LogItem[]): Promise<ApiResponse> {
  return requestWithRetry<ApiResponse>('/logs', {
    method: 'POST',
    body: JSON.stringify({
      client_id: getClientId(),
      logs,
    }),
  });
}

/** 上传编辑记录 */
export async function uploadEditRecord(record: EditRecordItem): Promise<ApiResponse> {
  return requestWithRetry<ApiResponse>('/edit-record', {
    method: 'POST',
    body: JSON.stringify({
      client_id: getClientId(),
      ...record,
      edit_time: record.edit_time || new Date().toISOString(),
    }),
  });
}

/** 查询服务器数据（供管理看板使用） */
export async function queryData(params: {
  client_id?: string;
  data_type?: string;
  start_date?: string;
  end_date?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<ApiResponse> {
  const searchParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      searchParams.append(key, String(value));
    }
  });
  return requestWithRetry<ApiResponse>(`/data?${searchParams.toString()}`, {
    method: 'GET',
  });
}

/** 获取服务器统计信息 */
export async function getServerStats(): Promise<ApiResponse> {
  return requestWithRetry<ApiResponse>('/stats', {
    method: 'GET',
  });
}

/** 用户登录 */
export async function login(username: string, password: string): Promise<ApiResponse> {
  return requestWithRetry<ApiResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

/** 用户注册 */
export async function register(
  username: string,
  password: string,
  displayName?: string,
): Promise<ApiResponse> {
  return requestWithRetry<ApiResponse>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      username,
      password,
      display_name: displayName,
    }),
  });
}
