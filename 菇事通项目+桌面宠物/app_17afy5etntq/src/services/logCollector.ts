/**
 * 客户端日志收集器
 *
 * 拦截 console.error/console.warn，收集应用运行日志
 * 定时批量上传至服务器，支持 BUG 诊断
 */

import { uploadLogs, checkServerHealth, type LogItem } from './serverApi';

/** 日志缓冲区 */
const logBuffer: LogItem[] = [];

/** 最大缓冲区大小 */
const MAX_BUFFER_SIZE = 200;

/** 上传间隔（毫秒） */
const UPLOAD_INTERVAL = 2 * 60 * 1000; // 2 分钟

/** 定时器 */
let uploadTimer: ReturnType<typeof setInterval> | null = null;

/** 是否已初始化 */
let initialized = false;

/** 原始 console 方法引用 */
const originalConsole = {
  error: console.error,
  warn: console.warn,
};

/**
 * 添加日志到缓冲区
 */
function addLog(level: LogItem['level'], message: string, module?: string, extra?: Record<string, unknown>): void {
  const item: LogItem = {
    level,
    message,
    timestamp: new Date().toISOString(),
    module,
    extra,
  };

  // 添加调用栈（仅 error 级别）
  if (level === 'error') {
    try {
      item.stack = new Error().stack;
    } catch { /* ignore */ }
  }

  logBuffer.push(item);

  // 缓冲区满时移除最早的日志
  if (logBuffer.length > MAX_BUFFER_SIZE) {
    logBuffer.shift();
  }
}

/**
 * 手动记录日志
 */
export function log(level: LogItem['level'], message: string, module?: string, extra?: Record<string, unknown>): void {
  addLog(level, message, module, extra);
}

/** 记录 info 日志 */
export function logInfo(message: string, module?: string, extra?: Record<string, unknown>): void {
  addLog('info', message, module, extra);
}

/** 记录 warn 日志 */
export function logWarn(message: string, module?: string, extra?: Record<string, unknown>): void {
  addLog('warn', message, module, extra);
}

/** 记录 error 日志 */
export function logError(message: string, module?: string, extra?: Record<string, unknown>): void {
  addLog('error', message, module, extra);
}

/** 上传日志到服务器 */
async function flushLogs(): Promise<void> {
  if (logBuffer.length === 0) return;

  const healthy = await checkServerHealth();
  if (!healthy) return;

  // 取出当前所有日志
  const logsToSend = [...logBuffer];
  logBuffer.length = 0; // 清空缓冲区

  try {
    const result = await uploadLogs(logsToSend);
    if (!result.success) {
      // 上传失败，将日志放回缓冲区
      logBuffer.unshift(...logsToSend.slice(-MAX_BUFFER_SIZE));
    }
  } catch {
    // 上传异常，将日志放回缓冲区
    logBuffer.unshift(...logsToSend.slice(-MAX_BUFFER_SIZE));
  }
}

/**
 * 初始化日志收集器
 * 拦截 console.error 和 console.warn
 */
export function initLogCollector(): void {
  if (initialized) return;
  initialized = true;

  // 拦截 console.error
  console.error = (...args: unknown[]) => {
    originalConsole.error(...args);
    const message = args.map((a) => (typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ');
    addLog('error', message, 'console');
  };

  // 拦截 console.warn
  console.warn = (...args: unknown[]) => {
    originalConsole.warn(...args);
    const message = args.map((a) => (typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' ');
    addLog('warn', message, 'console');
  };

  // 全局错误捕获
  window.addEventListener('error', (event) => {
    addLog('error', event.message || '未知错误', 'global', {
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  });

  // 未处理的 Promise 拒绝
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const message = reason instanceof Error ? reason.message : String(reason);
    addLog('error', `未处理的 Promise 拒绝: ${message}`, 'promise', {
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });

  // 启动定时上传
  uploadTimer = setInterval(flushLogs, UPLOAD_INTERVAL);

  // 页面卸载时尝试上传
  window.addEventListener('beforeunload', () => {
    flushLogs();
  });

  console.log('[LogCollector] 日志收集器已初始化');
}

/** 停止日志收集器 */
export function stopLogCollector(): void {
  if (uploadTimer) {
    clearInterval(uploadTimer);
    uploadTimer = null;
  }
  // 恢复原始 console 方法
  console.error = originalConsole.error;
  console.warn = originalConsole.warn;
  initialized = false;
}

/** 手动触发日志上传 */
export async function flushLogBuffer(): Promise<void> {
  await flushLogs();
}

/** 获取当前缓冲区日志数量 */
export function getLogBufferSize(): number {
  return logBuffer.length;
}
