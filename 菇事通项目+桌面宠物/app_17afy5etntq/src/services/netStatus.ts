/**
 * 网络状态服务（离线门禁专用）
 *
 * 与简单监听 navigator.onLine 的旧方案不同，本服务引入「服务端心跳」：
 *   - navigator.onLine = false → 立即判定离线（本地网络断开）
 *   - navigator.onLine = true  → 必须心跳（服务器健康检查）成功才算在线，
 *     防止「假在线 Wi-Fi」（连了路由器但出不了网）导致离线模式误判
 *
 * 对外能力：
 *   - getNetStatus()      ：同步读取当前状态
 *   - subscribeNetStatus(cb)：订阅状态变化，返回取消订阅函数
 *   - useNetStatus()      ：React Hook（内部基于订阅）
 *   - 状态变化时在 window 上派发 CustomEvent('mogu-net-status-changed')，
 *     供非 React 模块（如服务层）监听
 *
 * 心跳策略（2026-09-30 修复「有网络却被误判离线」）：
 *   - 通过 fetchWithTimeout 直接请求 `${getServerBaseUrl()}/api/health`，
 *     **不再复用** serverApi.checkHealthWithCache（其 429 指数退避会把限流误判为服务器不健康，
 *     并污染共享健康缓存，影响其他业务模块；该函数语义保持不变）。
 *   - 429（服务器在线但限流）视为可达，保持 online = true。
 *   - 连续 2 次探测失败才判定离线（防抖），任意一次成功（含 429）立即恢复在线。
 *   - 判定离线后改用 5s 短间隔快速重探，恢复后回到 30s。
 *   - 首次探测完成前（未知态）online 跟随 navigator.onLine，绝不提前置 false。
 */

import { useEffect, useState } from 'react';
import {
  SERVER_BASE_CHANGED_EVENT,
  fetchWithTimeout,
  getServerBaseUrl,
  isServerBaseCooling,
  maybeRestorePrimaryServerBase,
  switchServerBaseOnFailure,
} from './serverApi';

/** 网络状态快照 */
export interface NetStatus {
  /** 综合判定：是否在线（navigator.onLine 且心跳可达） */
  online: boolean;
  /** 最近一次心跳是否可达服务器 */
  serverReachable: boolean;
  /** 最近一次心跳完成时间戳（ms），null 表示尚未探测过 */
  lastCheckedAt: number | null;
}

/** 网络状态变化事件名（window CustomEvent） */
export const NET_STATUS_CHANGED_EVENT = 'mogu-net-status-changed';

/** 在线状态下的心跳间隔（毫秒）
 *  2026-12-24：30 秒 → 半小时（云服务器已稳定，降低轮询频率） */
const HEARTBEAT_INTERVAL_MS = 30 * 60 * 1000;

/** 判定离线后的快速重探间隔（毫秒） */
const HEARTBEAT_RETRY_INTERVAL_MS = 5_000;

/** 连续不可达时重探间隔的上限（毫秒）
 *  2026-11-08：离线后每 5s 无限重探，遇到「连接被拒绝」（立即失败）的地址会在控制台
 *  刷出成百上千条 ERR_CONNECTION_REFUSED。改为 5s→10s→20s→40s→60s 指数退避，
 *  任意一次恢复即回到 30s。 */
const HEARTBEAT_RETRY_MAX_MS = 60_000;

/** 单次心跳请求超时（毫秒）：无线网 / Tailscale HTTPS 首次握手较慢，放宽到 15s
 *  （2026-11-06：实测 Funnel 冷连接 TLS 握手 1~7s，10s 会把「慢」误判成「断」）
 *  2026-11-27：15s → 10s。默认通道改为 Funnel 后不再有必然超时的地址，
 *  10s 足以容纳冷握手，同时让真正的断线更快进入切换/恢复流程。 */
const HEARTBEAT_TIMEOUT_MS = 10_000;

/** 连续失败阈值：达到该次数才判定离线（防抖，避免单次抖动/超时误判） */
const OFFLINE_FAILURE_THRESHOLD = 2;

/** 当前状态（模块级单例） */
let netState: NetStatus = {
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  serverReachable: false,
  lastCheckedAt: null,
};

/** 订阅者集合 */
const subscribers = new Set<(s: NetStatus) => void>();

/** 是否已启动事件监听与心跳 */
let started = false;

/** 心跳定时器句柄 */
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

/** 当前心跳间隔（毫秒），用于按需切换快/慢节奏 */
let currentIntervalMs = HEARTBEAT_INTERVAL_MS;

/** 心跳请求去重（上一次未完成时不重复发） */
let heartbeatInFlight = false;

/** 连续探测失败次数（任意一次成功即清零） */
let consecutiveFailures = 0;

/** 离线状态下的当前重探间隔（指数退避，恢复后重置） */
let retryBackoffMs = HEARTBEAT_RETRY_INTERVAL_MS;

/** 更新状态；仅当 online / serverReachable 实际变化时通知订阅者并派发 window 事件
 *  （lastCheckedAt 每次心跳都会变，不作为通知条件，避免 30s 空渲染） */
function setNetState(patch: Partial<NetStatus>): void {
  const prev = netState;
  const next: NetStatus = { ...prev, ...patch };
  const changed = next.online !== prev.online || next.serverReachable !== prev.serverReachable;
  netState = next;
  if (!changed) return;
  for (const cb of subscribers) {
    try {
      cb(netState);
    } catch {
      /* 单个订阅者异常不影响其他订阅者 */
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(NET_STATUS_CHANGED_EVENT, { detail: { ...netState } }));
    } catch {
      /* 事件派发失败无碍 */
    }
  }
}

/** 以指定间隔（重）启动心跳定时器 */
function startTimer(intervalMs: number): void {
  if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
  currentIntervalMs = intervalMs;
  heartbeatTimer = setInterval(() => {
    void heartbeat();
  }, intervalMs);
}

/** 仅在间隔发生变化时切换心跳节奏（在线 30s / 离线 5s 快速重探） */
function ensureInterval(intervalMs: number): void {
  if (intervalMs === currentIntervalMs && heartbeatTimer !== null) return;
  startTimer(intervalMs);
}

/** 单次探测结果 */
type ProbeResult = 'reachable' | 'rate_limited' | 'unreachable';

/**
 * 直接请求探活端点（不复用共享健康缓存）
 * @returns reachable=服务器正常；rate_limited=服务器在线但被限流(429)；unreachable=网络/超时失败
 */
async function probeServer(): Promise<ProbeResult> {
  try {
    const response = await fetchWithTimeout(
      `${getServerBaseUrl()}/api/health`,
      {},
      HEARTBEAT_TIMEOUT_MS,
    );
    // 429：服务器在线但限流 → 视为可达，绝不当作离线
    if (response.status === 429) return 'rate_limited';
    return response.ok ? 'reachable' : 'unreachable';
  } catch {
    return 'unreachable';
  }
}

/** 应用一次探测结果：更新状态与重探节奏 */
function applyProbeResult(result: ProbeResult): void {
  const now = Date.now();

  if (result === 'reachable' || result === 'rate_limited') {
    // 任意一次成功（含「服务器在线但限流」）→ 立即恢复在线，节奏回到 30s
    consecutiveFailures = 0;
    retryBackoffMs = HEARTBEAT_RETRY_INTERVAL_MS;
    setNetState({ online: true, serverReachable: true, lastCheckedAt: now });
    ensureInterval(HEARTBEAT_INTERVAL_MS);
    return;
  }

  // 探测失败：累计连续失败次数
  consecutiveFailures += 1;
  if (consecutiveFailures >= OFFLINE_FAILURE_THRESHOLD) {
    // 已确认不可达 → 判定离线
    setNetState({ online: false, serverReachable: false, lastCheckedAt: now });
    if (consecutiveFailures === OFFLINE_FAILURE_THRESHOLD) {
      // 刚判离线：先用 5s 快速重探争取尽快恢复
      retryBackoffMs = HEARTBEAT_RETRY_INTERVAL_MS;
    } else {
      // 仍然不可达：指数退避，避免对「连接被拒绝」的地址高频刷请求
      retryBackoffMs = Math.min(retryBackoffMs * 2, HEARTBEAT_RETRY_MAX_MS);
    }
    ensureInterval(retryBackoffMs);
  } else {
    // 未达阈值（未知/单次抖动）→ 维持现状，仅记录探测时间，避免首帧或偶发失败闪离线
    setNetState({ lastCheckedAt: now });
  }
}

/** 执行一次服务端心跳（navigator.onLine=false 时跳过，直接按离线处理） */
async function heartbeat(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    // 本地网络断开 → 立即离线，并切换为 5s 快速重探
    consecutiveFailures = OFFLINE_FAILURE_THRESHOLD;
    setNetState({ online: false, serverReachable: false, lastCheckedAt: Date.now() });
    ensureInterval(HEARTBEAT_RETRY_INTERVAL_MS);
    return;
  }
  // 上一次心跳未完成时不重复发，避免并发挤占
  if (heartbeatInFlight) return;
  heartbeatInFlight = true;
  try {
    /**
     * 2026-11-25：当前地址刚失败过（冷却期）→ 先换一台再探，
     * 避免每次心跳都对着已确认不通的地址发 15s 超时请求（控制台一片超时）。
     */
    if (isServerBaseCooling()) {
      const switched = await switchServerBaseOnFailure();
      if (switched) {
        applyProbeResult(await probeServer());
        return;
      }
    }
    const result = await probeServer();
    if (result === 'unreachable') {
      // 2026-11-06：主地址（公网 Funnel）不可达时，桌面端先尝试切换备用地址
      // （Tailscale 内网 IP / 本机 8000），切换成功用新地址重探一次。
      // 这样链路抖动不会再直接表现为「断网」并把上传/更新一起带崩。
      const switchedBase = await switchServerBaseOnFailure();
      if (switchedBase) {
        applyProbeResult(await probeServer());
        return;
      }
    } else {
      // 已回退到备用地址且冷却期已过 → 尝试切回公网首选
      void maybeRestorePrimaryServerBase();
    }
    applyProbeResult(result);
  } finally {
    heartbeatInFlight = false;
  }
}

/** 启动事件监听与心跳（懒启动，首个订阅者出现时触发一次） */
function ensureStarted(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  window.addEventListener('offline', () => {
    // 本地网络断开 → 立即离线，不等心跳
    consecutiveFailures = OFFLINE_FAILURE_THRESHOLD;
    setNetState({ online: false, serverReachable: false, lastCheckedAt: Date.now() });
    ensureInterval(HEARTBEAT_RETRY_INTERVAL_MS);
  });
  window.addEventListener('online', () => {
    // 本地网络恢复 → 立即探测一次（防假在线），成功才算在线
    void heartbeat();
  });
  document.addEventListener('visibilitychange', () => {
    // 回到前台立即探测一次，缩短离线/恢复的感知时延
    if (document.visibilityState === 'visible') void heartbeat();
  });
  /**
   * 通道切换（Tailscale ↔ Funnel）后立即用新地址复探：
   * 否则横幅要等下一轮心跳（离线时最长 60s）才消失，看起来像「明明传上去了还显示离线」。
   */
  window.addEventListener(SERVER_BASE_CHANGED_EVENT, () => {
    void heartbeat();
  });

  startTimer(HEARTBEAT_INTERVAL_MS);

  // 启动后尽快探测一次，消除初始「未知」状态
  void heartbeat();
}

/** 读取当前网络状态（同步） */
export function getNetStatus(): NetStatus {
  return { ...netState };
}

/**
 * 业务请求已成功 → 立即判定在线（2026-11-27）
 *
 * 上传/下载成功后调用：避免「数据已经传上去了，顶部还挂着离线横幅」。
 */
export function markServerReachable(): void {
  consecutiveFailures = 0;
  retryBackoffMs = HEARTBEAT_RETRY_INTERVAL_MS;
  setNetState({ online: true, serverReachable: true, lastCheckedAt: Date.now() });
  ensureInterval(HEARTBEAT_INTERVAL_MS);
}

/** 订阅网络状态变化；返回取消订阅函数。首个订阅者会触发服务启动。 */
export function subscribeNetStatus(cb: (s: NetStatus) => void): () => void {
  ensureStarted();
  subscribers.add(cb);
  // 立即回放当前状态，避免订阅者错过此前发生的变化
  try {
    cb(netState);
  } catch {
    /* ignore */
  }
  return () => {
    subscribers.delete(cb);
  };
}

/** React Hook：以状态形式消费网络状态（状态变化触发重渲染） */
export function useNetStatus(): NetStatus {
  const [state, setState] = useState<NetStatus>(() => getNetStatus());
  useEffect(() => {
    return subscribeNetStatus(setState);
  }, []);
  return state;
}
