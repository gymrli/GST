/**
 * 项目实验室 —— 右键菜单（WPS 风格）
 * fixed 定位 + 视口边界翻转；点击外部 / Esc / 滚动 / 窗口缩放 关闭。
 */

import React, { useEffect, useLayoutEffect, useRef } from 'react';

export interface MenuItem {
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  title?: string;
  onClick?: () => void;
  /** 渲染为分隔线（忽略其它字段） */
  separator?: boolean;
}

interface Props {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}

export default function ContextMenu({ x, y, items, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const posRef = useRef({ x, y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let nx = x;
    let ny = y;
    if (x + rect.width > window.innerWidth - 8) nx = Math.max(8, window.innerWidth - rect.width - 8);
    if (y + rect.height > window.innerHeight - 8) ny = Math.max(8, window.innerHeight - rect.height - 8);
    posRef.current = { x: nx, y: ny };
    el.style.left = `${nx}px`;
    el.style.top = `${ny}px`;
  }, [x, y]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const onScroll = () => onClose();
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      style={{ left: x, top: y }}
      className="fixed z-[100] min-w-44 rounded-md border border-border bg-popover py-1 shadow-xl select-none"
    >
      {items.map((it, i) =>
        it.separator ? (
          <div key={`sep-${i}`} className="my-1 border-t border-border" />
        ) : (
          <button
            key={`${it.label}-${i}`}
            disabled={it.disabled}
            title={it.title}
            onClick={() => {
              onClose();
              it.onClick?.();
            }}
            className={[
              'flex w-full items-center justify-between gap-6 px-3 py-1.5 text-xs text-left',
              it.disabled
                ? 'text-muted-foreground/50 cursor-not-allowed'
                : it.danger
                  ? 'text-destructive hover:bg-destructive/10'
                  : 'text-foreground hover:bg-muted',
            ].join(' ')}
          >
            <span>{it.label}</span>
            {it.shortcut && <span className="text-2xs text-muted-foreground">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}
