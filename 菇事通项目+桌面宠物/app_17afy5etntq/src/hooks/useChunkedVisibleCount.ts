import { useEffect, useRef, useState } from 'react';

/**
 * 分批可见行数 Hook（长表首屏性能优化）
 *
 * 大表格（如智能考勤 300 行 × ~68 列 ≈ 2 万 DOM 节点）一次性挂载会造成
 * 明显卡顿。本 Hook 让组件先只渲染前 initial 行，随后利用浏览器空闲时间
 * （requestIdleCallback，降级 setTimeout）按 batch 逐批追加至全量。
 *
 * 特性：
 *   - 返回值单调递增至 total，追加批次不会重渲染已挂载的行（配合 memo 子组件）
 *   - total 变化（筛选/换月导致行数变化）时自动重置为 initial
 *   - 组件卸载或 total 变化时取消未执行的空闲回调，避免卸载后 setState
 *
 * @param total   目标总行数
 * @param initial 首帧渲染行数（默认 30）
 * @param batch   每批追加行数（默认 30）
 * @param paused  暂停追加（2026-11-05：弹窗打开时暂停，把主线程让给交互）
 * @param cap     追加上限（2026-11-06：滚动驱动加载用。只挂到 cap 行为止，
 *                由调用方在「滚动接近底部」时抬高 cap，避免后台把整表一次性挂满）
 * @returns 当前应渲染的行数（≤ total）
 */
export function useChunkedVisibleCount(
  total: number,
  initial = 30,
  batch = 30,
  paused = false,
  cap: number = Number.POSITIVE_INFINITY,
): number {
  const limit = Math.max(0, Math.min(total, cap));
  const [count, setCount] = useState(() => Math.max(0, Math.min(initial, limit)));
  const totalRef = useRef(total);
  totalRef.current = total;
  const limitRef = useRef(limit);
  limitRef.current = limit;

  // total / initial 变化（筛选 / 换月 / 换批）→ 回到首屏，重新分批
  useEffect(() => {
    const first = Math.max(0, Math.min(initial, total, limitRef.current));
    setCount(first);
  }, [total, initial]);

  // cap 被调低（如取消筛选后上限变小）→ 收敛到上限，不多渲染
  useEffect(() => {
    setCount((prev) => (prev > limit ? limit : prev));
  }, [limit]);

  // 未达上限时按批次追加（paused 期间不排程，恢复后继续）
  useEffect(() => {
    if (paused) return;
    if (count >= limit) return;

    let cancelled = false;
    let idleId: number | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const appendBatch = () => {
      if (cancelled) return;
      setCount((prev) => {
        const target = Math.min(totalRef.current, limitRef.current);
        if (prev >= target) return prev;
        return Math.min(prev + batch, target);
      });
    };

    const schedule = () => {
      if (cancelled) return;
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        idleId = window.requestIdleCallback(() => {
          if (!cancelled) {
            appendBatch();
            schedule();
          }
        });
      } else {
        timeoutId = setTimeout(() => {
          if (!cancelled) {
            appendBatch();
            schedule();
          }
        }, 50);
      }
    };

    schedule();

    return () => {
      cancelled = true;
      if (idleId !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId !== null) clearTimeout(timeoutId);
    };
  }, [count, total, batch, paused, limit]);

  return Math.min(count, limit);
}
