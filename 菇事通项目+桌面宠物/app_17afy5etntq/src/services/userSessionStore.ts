/**
 * 用户会话订阅中心
 *
 * 目的：让「账号权限动态刷新」能真正驱动 UI 重渲染。
 *
 * 背景：管理员在后台修改用户角色/角色权限后，客户端需要在不重新登录的前提下
 * 立即刷新菜单与页面权限。此前权限刷新只存在于 Layout 的局部 state 中，
 * 任何其它模块（会话校验、登录、登出）刷新会话后都无法通知 UI。
 *
 * 使用：
 *   const user = useUserSession();            // React 组件内订阅（自动重渲染）
 *   notifyUserSessionChanged();               // 会话写入/清除/权限刷新后调用
 */

import { getCurrentUser, type UserInfo } from './authService';
import { SESSION_STORAGE_KEY } from './sessionKey';

const SESSION_KEY = SESSION_STORAGE_KEY;

type Listener = () => void;

const listeners = new Set<Listener>();

/** 当前用户快照（引用稳定：未变化时返回同一对象，供 useSyncExternalStore 使用） */
let snapshot: UserInfo | null = null;
/** 上一次已同步的会话原始串，用于快速判重 */
let lastRaw: string | null = null;
/** 快照是否已初始化（首次读取时同步一次） */
let snapshotReady = false;
/** storage 监听是否已挂载 */
let listenerBound = false;

function readRaw(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

/** 从 localStorage 重算快照（返回是否发生变化） */
export function syncUserSessionSnapshot(): boolean {
  const raw = readRaw();
  if (raw === lastRaw) return false;
  lastRaw = raw;
  const next = getCurrentUser();
  const changed = JSON.stringify(next) !== JSON.stringify(snapshot);
  snapshot = next;
  return changed;
}

/**
 * 通知会话已变更（登录 / 登出 / 权限刷新后调用）
 * 仅在内容真正变化时触发监听者，避免无谓重渲染
 */
export function notifyUserSessionChanged(): void {
  const changed = syncUserSessionSnapshot();
  if (!changed) return;
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* 单个监听者异常不影响其它订阅 */
    }
  });
}

/** 订阅会话变化，返回取消订阅函数 */
export function subscribeUserSession(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 读取当前用户快照（同步，不触发重算） */
export function getUserSessionSnapshot(): UserInfo | null {
  if (!snapshotReady) {
    snapshotReady = true;
    syncUserSessionSnapshot();
  }
  return snapshot;
}

/**
 * 初始化：监听跨标签页 storage 变化（同标签页变化由 authService 主动 notify）
 * 幂等，可重复调用
 */
export function initUserSessionStore(): void {
  if (!snapshotReady) {
    snapshotReady = true;
    syncUserSessionSnapshot();
  }
  if (listenerBound) return;
  listenerBound = true;
  try {
    window.addEventListener('storage', (e) => {
      if (e.key === SESSION_KEY) notifyUserSessionChanged();
    });
  } catch {
    /* 非浏览器环境忽略 */
  }
}
