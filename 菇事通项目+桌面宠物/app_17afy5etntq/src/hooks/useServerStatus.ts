import { useState, useEffect, useCallback, useRef } from 'react';
import { isElectron } from '@/lib/platform';

/**
 * 服务器运行状态管理 Hook
 *
 * - Electron 环境：通过 IPC 真正启停 Vite dev server / 更新服务器 进程
 * - Web 环境：通过 HTTP 探测真实检测服务器状态（不再依赖 localStorage 标记）
 *
 * localStorage key: `local_server_running`（仅作缓存，Electron 环境下使用）
 */

const STORAGE_KEY = 'local_server_running';
const STATUS_EVENT = 'server-status-change';
const PROBE_INTERVAL = 5000; // Electron 环境 IPC 轮询间隔（5秒，本地 IPC 开销极低）
const WEB_PROBE_INTERVAL = 60000; // Web 环境轮询探测间隔（60秒，避免公网限流）
const WEB_PROBE_TIMEOUT = 5000; // Web 探测超时（5秒：只探同源 /health，nginx 直答；下载大文件时 RTT 升高也够用）
const PROBE_FAIL_TOLERANCE = 2; // 连续失败多少次才判定为"未运行"（瞬时抖动/带宽占满不误判）

type ServerStatus = 'running' | 'stopped' | 'checking';

type ServerActionResult = {
  success: boolean;
  message?: string;
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise
      .then((value) => {
        clearTimeout(timer);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}

/** 从 localStorage 读取状态（仅用于 Electron 环境缓存） */
function readStatusFromStorage(): ServerStatus {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'true' ? 'running' : 'stopped';
  } catch {
    return 'stopped';
  }
}

/** 写入 localStorage 并派发自定义事件（同标签页通知） */
function writeStatusToStorage(status: ServerStatus) {
  try {
    if (status === 'checking') return;
    localStorage.setItem(STORAGE_KEY, status === 'running' ? 'true' : 'false');
    window.dispatchEvent(new CustomEvent(STATUS_EVENT, { detail: { status } }));
  } catch {
    // ignore
  }
}

/**
 * 同源 /health 探活（Web 环境唯一探测方式）
 *
 * 只要拿到 HTTP 响应（200 / 404 / 502 都算）就说明承载页面的服务器可达。
 * 2026-12-02：删除了 host:5173 / host:8000 的固定端口回退探测——
 *   1) 生产网络只放通 443（Funnel）或 80，这两个端口必然连不上；
 *   2) 每次回退都要等浏览器 TCP 超时（每个端口最长一次探测超时），两个串行叠加上去，
 *      并且控制台会刷 ERR_CONNECTION_TIMED_OUT；
 *   3) 这段时间整个 Web 门禁停在「正在检测服务器状态…」，用户表现为「跳转很慢」。
 */
async function probeSameOriginHealth(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (!window.location.protocol.startsWith('http') || !window.location.hostname) return false;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), WEB_PROBE_TIMEOUT);
  try {
    await fetch(`${window.location.origin}/health`, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-cache',
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Web 环境下检测 Vite 服务器是否运行
 *
 * 1. 页面本身就从 Vite dev server 加载（5173 / 8001）→ 必然在运行
 * 2. 否则只探同源 /health（生产部署由 nginx/Funnel 托管）
 */
async function probeViteServerRunning(): Promise<boolean> {
  if (
    typeof window !== 'undefined' &&
    window.location.protocol.startsWith('http') &&
    (window.location.port === '5173' || window.location.port === '8001')
  ) {
    return true;
  }
  return probeSameOriginHealth();
}

/**
 * Web 环境下检测更新服务器是否运行
 *
 * 网页端与更新服务同源（同一台 nginx），因此与 Vite 探测共用同源 /health。
 */
async function probeUpdateServerRunning(): Promise<boolean> {
  return probeSameOriginHealth();
}

export function useServerStatus() {
  // === Vite 开发服务器状态 ===
  const [viteStatus, setViteStatus] = useState<ServerStatus>(() => {
    if (isElectron() && (window as any).electronAPI?.getServerStatus) {
      const stored = readStatusFromStorage();
      (window as any).electronAPI.getServerStatus().then((result: { running: boolean }) => {
        const newStatus: ServerStatus = result?.running ? 'running' : 'stopped';
        setViteStatus(newStatus);
        writeStatusToStorage(newStatus);
      }).catch(() => {});
      return stored;
    }
    // Web 环境：页面能加载出来就说明承载它的服务器已应答，
    // 直接按「运行中」渲染首屏；真不可达由后台轮询翻转，不再用 checking 卡住门禁。
    if (!isElectron()) {
      return 'running';
    }
    return readStatusFromStorage();
  });

  // === 更新服务器状态 ===
  const [updateStatus, setUpdateStatus] = useState<ServerStatus>(() => {
    if (isElectron() && (window as any).electronAPI?.getUpdateServerStatus) {
      (window as any).electronAPI.getUpdateServerStatus().then((result: { running: boolean }) => {
        const newStatus: ServerStatus = result?.running ? 'running' : 'stopped';
        setUpdateStatus(newStatus);
      }).catch(() => {});
      return 'checking';
    }
    // Web 环境：同源部署，网页端可访问即视为更新服务可用（后台轮询纠正）
    return 'running';
  });

  // Web 环境轮询探测
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (isElectron()) {
      // Electron 环境：监听自定义事件（同标签页）和 storage 事件（跨标签页）
      const customHandler = (e: Event) => {
        const detail = (e as CustomEvent).detail;
        if (detail?.status) {
          setViteStatus(detail.status);
        }
      };
      const storageHandler = (e: StorageEvent) => {
        if (e.key === STORAGE_KEY) {
          setViteStatus(readStatusFromStorage());
        }
      };
      window.addEventListener(STATUS_EVENT, customHandler);
      window.addEventListener('storage', storageHandler);

      // 定时轮询检测服务状态（确保自动启动的服务能被检测到）
      // 服务在主进程异步启动，初始 IPC 检查可能返回"未运行"，需要轮询补充
      const pollElectronStatus = async () => {
        // 检测 Vite 服务器
        if ((window as any).electronAPI?.getServerStatus) {
          try {
            const result = await (window as any).electronAPI.getServerStatus();
            const newStatus: ServerStatus = result?.running ? 'running' : 'stopped';
            setViteStatus((prev) => {
              if (prev !== newStatus) {
                writeStatusToStorage(newStatus);
                return newStatus;
              }
              return prev;
            });
          } catch {
            /* ignore */
          }
        }
        // 检测更新服务器
        if ((window as any).electronAPI?.getUpdateServerStatus) {
          try {
            const result = await (window as any).electronAPI.getUpdateServerStatus();
            const newStatus: ServerStatus = result?.running ? 'running' : 'stopped';
            setUpdateStatus((prev) => (prev !== newStatus ? newStatus : prev));
          } catch {
            /* ignore */
          }
        }
      };

      // 初始延迟 3 秒后开始轮询（给服务启动时间），之后每 5 秒轮询一次
      const initialDelay = setTimeout(pollElectronStatus, 3000);
      const pollInterval = setInterval(pollElectronStatus, PROBE_INTERVAL);

      return () => {
        window.removeEventListener(STATUS_EVENT, customHandler);
        window.removeEventListener('storage', storageHandler);
        clearTimeout(initialDelay);
        clearInterval(pollInterval);
      };
    }

    // Web 环境：立即探测一次，然后定时轮询
    // 容错策略：探测成功立即置为 running；失败需连续 PROBE_FAIL_TOLERANCE 次才置为 stopped。
    // 原因：用户下载安装包等大流量操作会占满带宽，导致瞬时探测超时，
    // 若立即翻转为 stopped 会错误显示「服务未运行」维护页。
    let cancelled = false;
    let viteFailCount = 0;
    let updateFailCount = 0;

    const doProbe = async () => {
      const [viteRunning, updateRunning] = await Promise.all([
        probeViteServerRunning(),
        probeUpdateServerRunning(),
      ]);
      if (cancelled) return;

      viteFailCount = viteRunning ? 0 : viteFailCount + 1;
      updateFailCount = updateRunning ? 0 : updateFailCount + 1;

      setViteStatus((prev) => {
        if (viteRunning) return 'running';
        if (prev === 'running' && viteFailCount < PROBE_FAIL_TOLERANCE) return prev; // 容错期，保持在线
        return 'stopped';
      });
      setUpdateStatus((prev) => {
        if (updateRunning) return 'running';
        if (prev === 'running' && updateFailCount < PROBE_FAIL_TOLERANCE) return prev;
        return 'stopped';
      });
    };

    doProbe();

    pollTimerRef.current = setInterval(doProbe, WEB_PROBE_INTERVAL);

    // 页面重新可见时立即探测一次
    const visibilityHandler = () => {
      if (!document.hidden && !cancelled) {
        doProbe();
      }
    };
    document.addEventListener('visibilitychange', visibilityHandler);

    return () => {
      cancelled = true;
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', visibilityHandler);
    };
  }, []);

  // === Vite 服务器操作 ===

  /** 启动 Vite 开发服务器（仅 Electron 环境有效） */
  const startViteServer = useCallback(async (): Promise<ServerActionResult> => {
    try {
      if (isElectron() && (window as any).electronAPI?.startServer) {
        const result = await withTimeout<ServerActionResult>((window as any).electronAPI.startServer(), 15000, 'Vite 服务器启动超时');
        if (result?.success) {
          writeStatusToStorage('running');
          setViteStatus('running');
          return { success: true, message: result.message };
        }
        return { success: false, message: result?.message || 'Vite 服务器启动失败' };
      }
      return { success: false, message: '当前环境不支持启动 Vite 服务器' };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Vite 服务器启动失败' };
    }
  }, []);

  /** 关闭 Vite 开发服务器（仅 Electron 环境有效） */
  const stopViteServer = useCallback(async (): Promise<ServerActionResult> => {
    try {
      if (isElectron() && (window as any).electronAPI?.stopServer) {
        const result = await withTimeout<ServerActionResult>((window as any).electronAPI.stopServer(), 10000, 'Vite 服务器关闭超时');
        if (result?.success) {
          writeStatusToStorage('stopped');
          setViteStatus('stopped');
          return { success: true, message: result.message };
        }
        return { success: false, message: result?.message || 'Vite 服务器关闭失败' };
      }
      return { success: false, message: '当前环境不支持关闭 Vite 服务器' };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Vite 服务器关闭失败' };
    }
  }, []);

  // === 更新服务器操作 ===

  /** 启动更新服务器（仅 Electron 环境有效） */
  const startUpdateServer = useCallback(async (): Promise<ServerActionResult> => {
    try {
      if (isElectron() && (window as any).electronAPI?.startUpdateServer) {
        const result = await withTimeout<ServerActionResult>((window as any).electronAPI.startUpdateServer(), 15000, '更新服务器启动超时');
        if (result?.success) {
          setUpdateStatus('running');
          return { success: true, message: result.message };
        }
        return { success: false, message: result?.message || '更新服务器启动失败' };
      }
      return { success: false, message: '当前环境不支持启动更新服务器' };
    } catch (err: any) {
      return { success: false, message: err?.message || '更新服务器启动失败' };
    }
  }, []);

  /** 关闭更新服务器（仅 Electron 环境有效） */
  const stopUpdateServer = useCallback(async (): Promise<ServerActionResult> => {
    try {
      if (isElectron() && (window as any).electronAPI?.stopUpdateServer) {
        const result = await withTimeout<ServerActionResult>((window as any).electronAPI.stopUpdateServer(), 10000, '更新服务器关闭超时');
        if (result?.success) {
          setUpdateStatus('stopped');
          return { success: true, message: result.message };
        }
        return { success: false, message: result?.message || '更新服务器关闭失败' };
      }
      return { success: false, message: '当前环境不支持关闭更新服务器' };
    } catch (err: any) {
      return { success: false, message: err?.message || '更新服务器关闭失败' };
    }
  }, []);

  /** 手动刷新所有服务器状态 */
  const refreshAllStatus = useCallback(async () => {
    if (isElectron()) {
      // 刷新 Vite 服务器状态
      if ((window as any).electronAPI?.getServerStatus) {
        try {
          const result = await (window as any).electronAPI.getServerStatus();
          const newStatus: ServerStatus = result?.running ? 'running' : 'stopped';
          setViteStatus(newStatus);
          writeStatusToStorage(newStatus);
        } catch {
          setViteStatus(readStatusFromStorage());
        }
      }

      // 刷新更新服务器状态
      if ((window as any).electronAPI?.getUpdateServerStatus) {
        try {
          const result = await (window as any).electronAPI.getUpdateServerStatus();
          setUpdateStatus(result?.running ? 'running' : 'stopped');
        } catch {
          setUpdateStatus('stopped');
        }
      }
    } else {
      // Web 环境：立即探测
      setViteStatus('checking');
      setUpdateStatus('checking');
      const [viteRunning, updateRunning] = await Promise.all([
        probeViteServerRunning(),
        probeUpdateServerRunning(),
      ]);
      setViteStatus(viteRunning ? 'running' : 'stopped');
      setUpdateStatus(updateRunning ? 'running' : 'stopped');
    }
  }, []);

  // 为了向后兼容，保留原有的单一服务器状态返回值（指向 Vite 服务器）
  return {
    // === Vite 开发服务器状态 ===
    status: viteStatus,
    isRunning: viteStatus === 'running',
    isChecking: viteStatus === 'checking',
    startServer: startViteServer,
    stopServer: stopViteServer,
    refreshStatus: refreshAllStatus,

    // === 独立的双服务器状态（新）===
    viteStatus,
    isViteRunning: viteStatus === 'running',
    isViteChecking: viteStatus === 'checking',
    startViteServer,
    stopViteServer,

    updateStatus,
    isUpdateRunning: updateStatus === 'running',
    isUpdateChecking: updateStatus === 'checking',
    startUpdateServer,
    stopUpdateServer,

    refreshAllStatus,
  };
}
