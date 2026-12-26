import React, { useEffect } from 'react';

interface ErrorFallbackProps {
  error: Error;
  resetErrorBoundary: () => void;
}

/** 分块（懒加载分包）加载失败：页面停留期间发布了新版本，旧 hash 文件已被删除 */
function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /dynamically imported module|Failed to fetch dynamically|Loading chunk|Importing a module script failed|error loading dynamically imported|ChunkLoadError|Failed to load module script/i.test(
    msg,
  );
}

const AUTO_RELOAD_KEY = 'mogu_chunk_error_auto_reload_at';
const AUTO_RELOAD_COOLDOWN = 60_000;

export const ErrorRender: React.FC<ErrorFallbackProps> = ({
  error,
  resetErrorBoundary,
}) => {
  const chunkError = isChunkLoadError(error);

  // 2026-11-06：分块 404（典型场景：页面开着的时候我们发布了新版本，
  // 点「关于」等懒加载弹窗时旧分包已 404）→ 自动整页强刷一次，
  // 刷新后拿到新 index 与新分包，用户不需要理解发生了什么。
  // 60 秒冷却避免「服务器本身 404」时反复刷新死循环。
  useEffect(() => {
    if (!chunkError) return;
    let last = 0;
    try {
      last = Number(sessionStorage.getItem(AUTO_RELOAD_KEY) || 0);
    } catch {
      /* 隐私模式禁用 sessionStorage */
    }
    if (Date.now() - last > AUTO_RELOAD_COOLDOWN) {
      try {
        sessionStorage.setItem(AUTO_RELOAD_KEY, String(Date.now()));
      } catch {
        /* ignore */
      }
      window.location.reload();
    }
  }, [chunkError]);

  const reload = () => {
    try {
      sessionStorage.removeItem(AUTO_RELOAD_KEY);
    } catch {
      /* ignore */
    }
    window.location.reload();
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '100vh',
        padding: '2rem',
        backgroundColor: '#f8fafc',
        fontFamily: "'Noto Sans SC', sans-serif",
      }}
    >
      <div
        style={{
          maxWidth: 600,
          width: '100%',
          padding: '2rem',
          borderRadius: 12,
          backgroundColor: '#fff',
          boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)',
          textAlign: 'center',
        }}
      >
        <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
        <h2
          style={{
            fontSize: 20,
            fontWeight: 600,
            color: '#1e293b',
            marginBottom: 12,
          }}
        >
          {chunkError ? '系统已更新' : '应用出现错误'}
        </h2>
        <p
          style={{
            fontSize: 14,
            color: '#64748b',
            marginBottom: 16,
          }}
        >
          {chunkError
            ? '检测到页面资源已过期，正在自动刷新以加载最新版本…（若未自动跳转，请点击下方按钮）'
            : error.message || '未知错误'}
        </p>
        <pre
          style={{
            fontSize: 12,
            color: '#94a3b8',
            backgroundColor: '#f1f5f9',
            padding: 12,
            borderRadius: 8,
            overflow: 'auto',
            maxHeight: 200,
            textAlign: 'left',
            marginBottom: 16,
          }}
        >
          {error.stack}
        </pre>
        <button
          onClick={reload}
          style={{
            padding: '8px 24px',
            borderRadius: 6,
            backgroundColor: '#2563eb',
            color: '#fff',
            border: 'none',
            fontSize: 14,
            cursor: 'pointer',
          }}
        >
          重新加载
        </button>
      </div>
    </div>
  );
};
