/**
 * 页面现场保留容器（Keep-Alive，2026-11-06 新增）
 *
 * 背景（用户 2026-11-06 需求）：
 *   「在智能考勤里查了某个人的出勤 → 切到阶段计件录入产能 → 回到智能考勤，
 *     希望还是刚才查的那个人的现场；而且不止这两页，整个程序都要这样。」
 *
 * 旧行为：主界面用 `<Routes>` 按路由挂载/卸载页面，一旦切走页面组件被卸载，
 * 其内的查询条件、姓名搜索、所选日期、Tab、表头设置、滚动位置全部丢失。
 *
 * 现行为：把主界面所有页面收进**一个 catch-all 路由**（`path="*"`），由本组件
 * 统一渲染并维护一份「已访问页面」缓存：
 *   - 首次访问某页 → 挂载并加入缓存；
 *   - 切走 → 该页只是 `display:none` 隐藏，**DOM 与 React 状态都不销毁**，
 *     所以查询条件 / 搜索词 / 日期 / Tab / 弹窗外的分页 / 滚动位置原样保留；
 *   - 切回 → 直接显示原来那棵 DOM，等同于「最小化再还原窗口」。
 *
 * 关键实现点：
 *   1. 路由表收成单一 `*` 路由后，React Router 认为匹配结果未变，元素实例不会被
 *      重建 → 本组件自身与缓存列表得以跨路由存活（这是 keep-alive 成立的前提）。
 *   2. 缓存上限 `maxCached`（默认 8）：超出后按「最久未访问」淘汰并卸载，
 *      避免访问页面过多把 Electron 内存吃满；被淘汰的页面下次进入重新挂载。
 *   3. 每个页面包一层 `PageActiveContext`，页面可用 `usePageActive()` 感知
 *      「我是否正被显示」，用于隐藏时停掉轮询、恢复时刷新只读快照等。
 *   4. 未命中缓存表的路径（钉钉回调、404）按「一次性页面」实时渲染，不进缓存。
 *
 * 注意：
 *   - `display:none` 的页面里若有 ResizeObserver，会读到 0×0；恢复显示时浏览器会再次
 *     触发回调，虚拟列表 / 表格会自行重算，无需额外处理；
 *   - 滚动位置：Chromium/Edge 在 `display:none` 期间会把 scrollTop 记为 0，但**恢复显示
 *     时自动还原**到离开前的位置（已在 Edge 实测 600 → 返回 600），因此无需手工记滚动；
 *   - 不加 `aria-hidden`：`display:none` 本身已把子树移出无障碍树，再加 `aria-hidden`
 *     反而可能在「焦点仍在被隐藏页面内」时触发浏览器
 *     「Blocked aria-hidden because its descendant retained focus」告警。
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { PageActiveProvider } from '@/hooks/usePageActive';

export interface IKeepAlivePage {
  /** 路由路径（不含前导斜杠，如 'attendance'） */
  path: string;
  /** 页面元素 */
  element: ReactNode;
}

interface KeepAliveRoutesProps {
  /** 需要保留现场的页面（主界面全部路由） */
  pages: IKeepAlivePage[];
  /** 不进缓存的一次性页面（回调页等），仅在命中时实时渲染 */
  extras?: IKeepAlivePage[];
  /** 根路径重定向目标（与登录状态相关，由调用方计算后传入） */
  indexRedirect: string;
  /** 未命中任何路径时的兜底页面（404） */
  notFound: ReactNode;
  /** 最多同时保留多少个页面现场（默认 8） */
  maxCached?: number;
}

/** 规范化路径：去掉尾部斜杠、去前导斜杠（根路径 → ''） */
function normalizePath(raw: string): string {
  const p = (raw || '').split('?')[0].split('#')[0];
  const trimmed = p.replace(/^\/+/, '').replace(/\/+$/, '');
  return trimmed;
}

export default function KeepAliveRoutes({
  pages,
  extras = [],
  indexRedirect,
  notFound,
  maxCached = 8,
}: KeepAliveRoutesProps) {
  const location = useLocation();
  const pathname = normalizePath(location.pathname);

  /** 已挂载页面的路径（按插入顺序，保持 DOM 顺序稳定，避免重排导致滚动复位） */
  const [cached, setCached] = useState<string[]>(() =>
    pages.some((p) => p.path === pathname) ? [pathname] : [],
  );

  /** 访问序号（用于 LRU 淘汰：数值越小越久没看） */
  const accessSeqRef = useRef(0);
  const lastAccessRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (!pages.some((p) => p.path === pathname)) return;
    lastAccessRef.current.set(pathname, ++accessSeqRef.current);
    setCached((prev) => {
      const next = prev.includes(pathname) ? prev : [...prev, pathname];
      if (next.length <= maxCached) return next;
      // 淘汰「最久未访问且不是当前页」的一页
      let victim: string | null = null;
      let minSeq = Infinity;
      for (const p of next) {
        if (p === pathname) continue;
        const seq = lastAccessRef.current.get(p) ?? 0;
        if (seq < minSeq) {
          minSeq = seq;
          victim = p;
        }
      }
      if (!victim) return next;
      lastAccessRef.current.delete(victim);
      return next.filter((p) => p !== victim);
    });
  }, [pathname, pages, maxCached]);

  /** 路径 → 页面元素（缓存页 / 一次性页） */
  const pageMap = new Map(pages.map((p) => [p.path, p]));
  const extraMap = new Map(extras.map((p) => [p.path, p]));
  const activeMain = pageMap.get(pathname);
  const activeExtra = activeMain ? undefined : extraMap.get(pathname);
  const isRoot = pathname === '';

  return (
    <>
      {/* 已访问页面：全部保持挂载，仅切换显示 */}
      {cached.map((path) => {
        const page = pageMap.get(path);
        if (!page) return null;
        const active = path === pathname;
        return (
          <div
            key={path}
            data-keepalive-page={path}
            data-active={active ? 'true' : 'false'}
            className={active ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : 'hidden'}
          >
            <PageActiveProvider active={active}>{page.element}</PageActiveProvider>
          </div>
        );
      })}

      {/* 一次性页面（钉钉回调等）：不进缓存，离开即卸载 */}
      {activeExtra && (
        <div data-keepalive-extra={pathname} className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <PageActiveProvider active>{activeExtra.element}</PageActiveProvider>
        </div>
      )}

      {/* 未命中：404 */}
      {!isRoot && !activeMain && !activeExtra && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{notFound}</div>
      )}

      {/* 根路径 → 按登录状态重定向 */}
      {isRoot && <Navigate to={indexRedirect} replace />}
    </>
  );
}
