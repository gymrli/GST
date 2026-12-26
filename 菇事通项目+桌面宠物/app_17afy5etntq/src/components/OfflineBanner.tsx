import { useEffect, useState } from 'react';
import { AlertTriangle, WifiOff } from 'lucide-react';
import {
  getNetStatus,
  subscribeNetStatus,
  type NetStatus,
} from '@/services/netStatus';
import { getServerDisplayAddress } from '@/services/serverApi';
import {
  getSessionExpiredMs,
  getSessionValidityState,
  readRawSession,
  SESSION_GRACE_MS,
} from '@/services/authService';

/**
 * 全局离线状态横幅
 *
 * 三种状态：
 *   1. 离线（橙条）：**本机没网** 与 **服务器不可达** 分开提示，
 *      服务器固定为唯一一台云端（Tailscale 100.71.118.3 / Funnel），本机有网却连不上时不再误报「没有网络」；
 *   2. 离线 + 会话过期宽限中（黄色警示条）：会话已过期 X 天，宽限期内可继续使用，
 *      请尽快联网重新校验（不阻断使用）；
 *   3. 在线：不渲染。
 *
 * 组件自订阅 netStatus 服务与会话存储变化，无需外部传参。
 */
export default function OfflineBanner() {
  const [net, setNet] = useState<NetStatus>(() => getNetStatus());

  useEffect(() => subscribeNetStatus(setNet), []);

  // 会话过期状态是低频变化量（过期时刻 / 重新登录），订阅 storage 事件刷新即可
  const [sessionSnapshot, setSessionSnapshot] = useState(() => readSessionSnapshot());

  useEffect(() => {
    const refresh = () => setSessionSnapshot(readSessionSnapshot());
    window.addEventListener('storage', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  if (net.online) return null;

  const { expiredMs, hasSession } = sessionSnapshot;
  // 离线 + 过期但在宽限期内 → 黄色宽限警示（优先于普通离线提示，信息量更大）
  const inGrace = hasSession && expiredMs !== null && expiredMs <= SESSION_GRACE_MS;
  const graceDays = expiredMs !== null ? Math.max(1, Math.floor(expiredMs / (24 * 3600 * 1000))) : 0;
  /**
   * 本机是否有网（浏览器层面）与「服务器是否可达」是两回事：
   * 员工电脑有网但访问不到服务器（如 Tailscale 未连接）时，旧文案统一说「离线」，
   * 用户会误以为是自己断网。
   */
  const browserOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const serverAddr = getServerDisplayAddress();

  if (inGrace) {
    return (
      <div
        role="status"
        data-testid="offline-banner-grace"
        className="flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-medium bg-warning/15 text-warning border-b border-warning/25 shrink-0"
      >
        <AlertTriangle className="size-3.5 shrink-0" />
        <span>
          无法连接服务器 {serverAddr}，且登录会话已过期 {graceDays} 天：宽限期内（{SESSION_GRACE_MS / (24 * 3600 * 1000)} 天）可继续使用本机数据，请尽快联网重新校验
        </span>
      </div>
    );
  }

  return (
    <div
      role="status"
      data-testid="offline-banner-offline"
      className="flex items-center justify-center gap-2 px-4 py-1.5 text-xs font-medium bg-warning/15 text-warning border-b border-warning/25 shrink-0"
    >
      <WifiOff className="size-3.5 shrink-0" />
      <span>
        {browserOnline
          ? `无法连接服务器 ${serverAddr}：数据保存在本机，连接恢复后自动同步（若经 Tailscale 访问，请确认已登录）`
          : '本机网络已断开：数据保存在本机，联网后自动同步'}
      </span>
    </div>
  );
}

/** 读取会话过期快照（供横幅判定使用） */
function readSessionSnapshot(): { hasSession: boolean; expiredMs: number | null } {
  try {
    const validity = getSessionValidityState();
    if (validity === 'missing') return { hasSession: false, expiredMs: null };
    return {
      hasSession: !!readRawSession(),
      expiredMs: validity === 'expired' ? getSessionExpiredMs() : null,
    };
  } catch {
    return { hasSession: false, expiredMs: null };
  }
}
