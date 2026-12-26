/**
 * 路由级错误边界
 *
 * 解决「网页端/客户端长时间停留后，点击进入各功能页面白屏/无反应」：
 *  1. 懒加载代码块加载失败（典型场景：页面停留期间服务器发布了新版本，
 *     旧页面引用的分块文件 hash 已被新构建替换 → 动态 import 404 → 白屏）：
 *     自动整页强刷一次（带时间戳防循环），刷新后从服务器取到新 index.html 与新分块。
 *  2. 其他渲染错误：显示友好错误卡片（含错误信息与「刷新页面」按钮），不再白屏。
 */

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

/** 上次因分块失效而自动强刷的时间戳（60 秒内不重复强刷，防循环） */
const AUTO_RELOAD_KEY = 'mogu_chunk_error_auto_reload_at';
const AUTO_RELOAD_COOLDOWN = 60_000;

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /dynamically imported module|Failed to fetch dynamically|Loading chunk|Importing a module script failed|error loading dynamically imported|ChunkLoadError|Failed to load module script/i.test(
    msg,
  );
}

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export default class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[RouteErrorBoundary] 页面渲染异常：', error, info.componentStack);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    // 场景 1：分块加载失败（通常是停留期间系统发布了新版本）→ 自动强刷一次
    if (isChunkLoadError(error)) {
      const last = Number(sessionStorage.getItem(AUTO_RELOAD_KEY) || 0);
      if (Date.now() - last > AUTO_RELOAD_COOLDOWN) {
        sessionStorage.setItem(AUTO_RELOAD_KEY, String(Date.now()));
        window.location.reload();
        return null;
      }
      return (
        <div className="flex items-center justify-center h-full p-8">
          <div className="max-w-md text-center space-y-4 bg-card border border-border rounded-lg p-8 shadow-sm">
            <RefreshCw className="mx-auto size-10 text-primary" />
            <h2 className="text-base font-semibold text-foreground">系统已更新</h2>
            <p className="text-sm text-muted-foreground">
              页面停留期间系统发布了新版本，当前页面需要刷新后才能继续打开其他功能。
            </p>
            <button
              onClick={this.handleReload}
              className="px-4 py-1.5 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              立即刷新
            </button>
          </div>
        </div>
      );
    }

    // 场景 2：其他渲染错误 → 友好提示（不白屏），未保存的数据在 IndexedDB 中不受影响
    return (
      <div className="flex items-center justify-center h-full p-8">
        <div className="max-w-md text-center space-y-4 bg-card border border-border rounded-lg p-8 shadow-sm">
          <AlertTriangle className="mx-auto size-10 text-warning" />
          <h2 className="text-base font-semibold text-foreground">页面出现问题</h2>
          <p className="text-sm text-muted-foreground break-all">
            {error.message || '未知错误'}
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              onClick={() => this.setState({ error: null })}
              className="px-4 py-1.5 text-sm font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
            >
              重试
            </button>
            <button
              onClick={this.handleReload}
              className="px-4 py-1.5 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              刷新页面
            </button>
          </div>
        </div>
      </div>
    );
  }
}
