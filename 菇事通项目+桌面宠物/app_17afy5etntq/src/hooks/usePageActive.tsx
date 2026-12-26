/**
 * 页面激活状态（配合 components/KeepAliveRoutes 使用，2026-11-06 新增）
 *
 * Keep-Alive 之后主界面页面不再随路由卸载，「停留在后台」的页面如果还开着轮询、
 * 或依赖 localStorage 打包的数据，就会出现「后台继续干活 / 回到页面数据偏旧」。
 * 这里提供两个出口：
 *
 *   - `usePageActive()`     → 当前页面是否正被显示（不在 Keep-Alive 容器内恒为 true）；
 *   - `usePageActivation(fn)` → 每次「从后台切回前台」时执行一次 fn（首次挂载不触发）。
 *
 * 用法示例：
 *   1) 停掉后台轮询：`const active = usePageActive(); if (!active) return;`
 *   2) 切回时刷新只读快照：`usePageActivation(() => refreshBridge());`
 */

import { createContext, useContext, useEffect, useRef } from 'react';

/** 页面是否处于激活（可见）状态；默认 true（独立窗口页等不在容器内的场景） */
export const PageActiveContext = createContext(true);

/** 以 Provider 形式包裹页面，Keep-Alive 容器内部使用 */
export function PageActiveProvider({ active, children }: { active: boolean; children: React.ReactNode }) {
  return <PageActiveContext.Provider value={active}>{children}</PageActiveContext.Provider>;
}

/** 当前页面是否正被显示（被 Keep-Alive 隐藏时为 false） */
export function usePageActive(): boolean {
  return useContext(PageActiveContext);
}

/**
 * 页面「从后台切回前台」时执行一次回调（首次挂载不触发；repeated 切换每次都会触发）。
 * 注意：回调需自行保持稳定（useCallback），否则每次渲染都会重新登记。
 */
export function usePageActivation(onActivate: () => void): void {
  const active = usePageActive();
  const prevRef = useRef(active);
  useEffect(() => {
    if (active && !prevRef.current) onActivate();
    prevRef.current = active;
  }, [active, onActivate]);
}
