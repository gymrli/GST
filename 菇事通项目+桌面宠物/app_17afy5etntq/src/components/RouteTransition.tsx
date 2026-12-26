import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

interface RouteTransitionProps {
  children: React.ReactNode;
}

/**
 * 路由切换过渡
 *
 * 历史问题（反复快速切页后「不显示对应功能页」）：
 *   旧实现采用「先淡出 → setTimeout 150ms 后再换内容」的延迟切换，
 *   而定时器在每次 location/children 变化时都会被 cleanup 清掉。
 *   于是连续点击（间隔 < 150ms）会不断重置定时器，
 *   新页面永远不会被挂载，界面停留在上一页淡出后的空白状态。
 *
 * 现在改为：
 *   - 内容 **同步挂载**，不做任何延迟切换 → 点击后立即渲染目标页面
 *   - 过渡交给 Web Animations API，只做「淡入」（起始 opacity 0.85，不会全白）
 *   - 无 React 状态、无定时器 → 不存在被反复重置而卡死的路径
 */
export function RouteTransition({ children }: RouteTransitionProps) {
  const location = useLocation();
  const containerRef = useRef<HTMLDivElement>(null);
  const prevKeyRef = useRef(location.key);

  useEffect(() => {
    if (location.key === prevKeyRef.current) return;
    prevKeyRef.current = location.key;

    const el = containerRef.current;
    if (!el || typeof el.animate !== 'function') return;

    try {
      // 只做淡入：起始就不是全透明，即使掉帧也绝不会出现空白页
      el.animate(
        [
          { opacity: 0.85, transform: 'translateY(2px)' },
          { opacity: 1, transform: 'translateY(0)' },
        ],
        { duration: 140, easing: 'ease-out' },
      );
    } catch {
      // 动画失败不影响页面显示
    }
  }, [location.key]);

  return (
    <div ref={containerRef}>
      {children}
    </div>
  );
}
