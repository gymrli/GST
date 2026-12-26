import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/**
 * 页面级状态缓存（2026-11-06 新增，用于「操作历史保留」）
 *
 * 背景：本项目是 react-router 的多页结构，路由切换会**卸载**页面组件，
 * 组件内的 useState 全部归零。于是会出现：
 *   智能考勤里查了某人的出勤 → 去阶段计件录产能 → 回到智能考勤，筛选和日期被重置。
 *
 * 方案：把这类「界面上下文」状态放进模块级 Map（随 JS 生命周期，不落盘、不跨标签页、
 * 刷新浏览器即清空），页面重建时按 key 取回。不改动任何业务数据与持久化结构，
 * 也不影响多窗口（每个窗口独立 JS 上下文）。
 *
 * 用法：
 *   const [year, setYear] = usePageState('attendance:year', () => new Date().getFullYear());
 */
const pageStateCache = new Map<string, unknown>();
const scrollStateCache = new Map<string, { top: number; left: number }>();

/**
 * 与 useState 用法完全一致的持久化状态。
 *
 * @param key     全局唯一缓存键（建议 `页面名:字段名`）
 * @param initial 初始值或惰性初始化函数（仅在缓存缺失时执行）
 */
export function usePageState<T>(
  key: string,
  initial: T | (() => T),
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    if (pageStateCache.has(key)) return pageStateCache.get(key) as T;
    const init = typeof initial === 'function' ? (initial as () => T)() : initial;
    pageStateCache.set(key, init);
    return init;
  });

  /** 包装 setState：同步写缓存，保证卸载瞬间取到的也是最新值 */
  const set = useCallback<React.Dispatch<React.SetStateAction<T>>>(
    (next) => {
      setValue((prev) => {
        const resolved =
          typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        pageStateCache.set(key, resolved);
        return resolved;
      });
    },
    [key],
  );

  return [value, set];
}

/** 读取/写入缓存（供非 Hook 场景，如事件回调里备份滚动位置） */
export function getPageState<T>(key: string): T | undefined {
  return pageStateCache.get(key) as T | undefined;
}

export function setPageState<T>(key: string, value: T): void {
  pageStateCache.set(key, value);
}

/** 清除某个前缀下的全部缓存（如「重置筛选」按钮） */
export function clearPageState(prefix: string): void {
  for (const k of Array.from(pageStateCache.keys())) {
    if (k.startsWith(prefix)) pageStateCache.delete(k);
  }
}

/**
 * 滚动位置记忆：给已有滚动容器 ref 恢复/记录 scrollTop 与 scrollLeft。
 *
 * - 页面重建后自动滚回上次位置（内容未渲染完时用两次 rAF + 120ms 重试兜底）；
 * - 滚动时按帧节流写入缓存，卸载时再写一次最终值。
 *
 * @param key 缓存键
 * @param ref 滚动容器（`overflow: auto/scroll` 的那个元素）
 */
export function useScrollMemory<T extends HTMLElement>(
  key: string,
  ref: RefObject<T | null>,
): void {
  const cacheKey = `scroll:${key}`;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    /** 恢复：等一帧让内容先布局（虚拟列表/分批渲染时高度可能还没撑开，再补一次） */
    const restore = () => {
      const saved = scrollStateCache.get(cacheKey);
      if (!saved) return;
      if (saved.top > 0) el.scrollTop = saved.top;
      if (saved.left > 0) el.scrollLeft = saved.left;
    };
    const raf1 = requestAnimationFrame(() => {
      restore();
      // 内容较晚才撑开时再补一次（不会覆盖用户的新滚动：只在仍为 0 时重试）
      window.setTimeout(() => {
        const saved = scrollStateCache.get(cacheKey);
        if (saved && el.scrollTop === 0 && saved.top > 0) el.scrollTop = saved.top;
      }, 120);
    });

    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        scrollStateCache.set(cacheKey, { top: el.scrollTop, left: el.scrollLeft });
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });

    return () => {
      el.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf1);
      scrollStateCache.set(cacheKey, { top: el.scrollTop, left: el.scrollLeft });
    };
  }, [cacheKey, ref]);
}
