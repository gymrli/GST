/**
 * 弹窗可拖动 hook（P1-8：所有弹窗标题栏可拖拽移动）
 *
 * 用法：在弹窗内容节点上挂 ref，并确保标题栏带 data-slot="dialog-header"：
 *   const dragRef = useDialogDrag<HTMLDivElement>();
 *   <div ref={dragRef}> <div data-slot="dialog-header">标题</div> ... </div>
 *
 * 行为约定（架构 §1.1 决策 5 / §7-8）：
 *  - 把手 = 标题栏（data-slot="dialog-header" / "alert-dialog-header" / data-drag-handle）；
 *  - 不引入第三方拖拽库，Pointer Events 实现；
 *  - 采用 callback ref：弹窗条件渲染（open && <div>）时也能在挂载瞬间绑定监听；
 *  - 同时兼容 Radix（fixed + translate 居中）与自建弹窗（flex 居中 / static）：
 *    首次拖动时读取实际位置并切换为 fixed + left/top；
 *  - 拖动量用 left/top 表达（不再依赖 transform），避免与 Tailwind translate / 打开动画冲突；
 *  - 拖动偏移仅会话内有效；弹窗重开复位居中；
 *  - 把手内的按钮/链接/输入框等交互元素不触发拖拽；
 *  - 拖动范围钳制在视口内（至少保留 48px 可见，防止拖丢）。
 */
import { useCallback, useRef } from 'react';

const HEADER_SELECTOR =
  '[data-slot="dialog-header"], [data-slot="alert-dialog-header"], [data-drag-handle]';
const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, [role="button"], [role="link"], [data-no-drag]';
/** 视口边缘最少保留可见像素 */
const MIN_VISIBLE = 48;

export function useDialogDrag<T extends HTMLElement = HTMLDivElement>() {
  const cleanupRef = useRef<(() => void) | null>(null);

  const attach = useCallback((el: T | null) => {
    // 节点切换/卸载时先清理上一次绑定
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (!el) return;

    // 重开复位：清除上一次拖动遗留的内联定位（forceMount 复用场景）
    el.style.left = '';
    el.style.top = '';
    el.style.transform = '';
    el.style.translate = '';
    el.style.position = '';
    el.style.width = '';
    el.style.margin = '';
    el.style.maxHeight = '';

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let baseLeft = 0;
    let baseTop = 0;

    const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const nextLeft = clamp(
        baseLeft + (e.clientX - startX),
        MIN_VISIBLE - rect.width,
        window.innerWidth - MIN_VISIBLE
      );
      const nextTop = clamp(
        baseTop + (e.clientY - startY),
        0,
        Math.max(0, window.innerHeight - MIN_VISIBLE)
      );
      el.style.left = `${nextLeft}px`;
      el.style.top = `${nextTop}px`;
    };

    const onPointerUp = () => {
      if (!dragging) return;
      dragging = false;
      el.style.cursor = '';
      el.style.userSelect = '';
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const header = target.closest(HEADER_SELECTOR);
      if (!header || !el.contains(header)) return;
      // 把手内的交互元素（关闭按钮/输入框等）不触发拖拽
      if (target.closest(INTERACTIVE_SELECTOR)) return;

      const rect = el.getBoundingClientRect();
      const cs = window.getComputedStyle(el);

      // 统一转为 fixed 定位：Radix 弹窗本身已是 fixed（仅需去掉 translate 居中），
      // 自建弹窗多为 flex 居中的 static 节点，需要显式固定尺寸与位置。
      if (cs.position !== 'fixed' && cs.position !== 'absolute') {
        el.style.position = 'fixed';
        el.style.margin = '0';
        el.style.width = `${rect.width}px`;
        el.style.maxHeight = `${rect.height}px`;
      }
      // 清除一切居中位移（Tailwind translate / transform 与打开动画）
      el.style.translate = 'none';
      el.style.transform = 'none';
      el.style.left = `${rect.left}px`;
      el.style.top = `${rect.top}px`;

      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      baseLeft = rect.left;
      baseTop = rect.top;
      el.style.cursor = 'move';
      el.style.userSelect = 'none';
      // 拖动中的弹窗置于最上层，避免被同级遮罩/弹窗盖住
      const z = parseInt(cs.zIndex, 10);
      if (!Number.isFinite(z) || z < 60) el.style.zIndex = '9999';

      e.preventDefault();

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    };

    el.addEventListener('pointerdown', onPointerDown);
    cleanupRef.current = () => {
      el.removeEventListener('pointerdown', onPointerDown);
      onPointerUp();
    };
  }, []);

  return attach;
}
