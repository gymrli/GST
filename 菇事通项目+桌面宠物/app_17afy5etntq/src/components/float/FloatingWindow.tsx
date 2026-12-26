/**
 * 应用内可拖动悬浮窗（非模态）
 *
 * 用途：Web 端（或 Electron 不可用时）承载「人员出勤查询」「任务备忘录」，
 *      与桌面端系统级独立窗口保持一致的交互：可拖到任意位置、可缩放、
 *      可收起，**不遮挡、不阻塞主界面其它操作**（无遮罩层、非模态）。
 *
 * 特性：
 *   - 头部拖动（pointer 事件 + 全局监听，鼠标移出窗口不丢拖拽）
 *   - 右下角缩放
 *   - 位置与尺寸持久化到 localStorage（按功能 key 区分）
 *   - 视口变化/越界自动夹回可视区
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Minus, Maximize2, X } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface FloatingWindowProps {
  open: boolean;
  /** 标题 */
  title: string;
  /** 副标题（口径说明等） */
  subtitle?: string;
  /** 标题图标 */
  icon?: ReactNode;
  /** 位置/尺寸持久化 key */
  storageKey: string;
  defaultWidth?: number;
  defaultHeight?: number;
  onClose: () => void;
  /** 头部右侧附加内容（如「仅查询」提示） */
  headerExtra?: ReactNode;
  children: ReactNode;
}

const POSITION_PREFIX = 'mogu_float_win_rect_';
const MIN_WIDTH = 380;
const MIN_HEIGHT = 260;
const HEADER_HEIGHT = 44;

function loadRect(storageKey: string): Rect | null {
  try {
    const raw = localStorage.getItem(POSITION_PREFIX + storageKey);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<Rect>;
    if (
      typeof p.top === 'number' && typeof p.left === 'number' &&
      typeof p.width === 'number' && typeof p.height === 'number' &&
      Number.isFinite(p.top) && Number.isFinite(p.left) &&
      Number.isFinite(p.width) && Number.isFinite(p.height)
    ) {
      return { top: p.top, left: p.left, width: p.width, height: p.height };
    }
  } catch {
    /* ignore */
  }
  return null;
}

function saveRect(storageKey: string, rect: Rect): void {
  try {
    localStorage.setItem(POSITION_PREFIX + storageKey, JSON.stringify(rect));
  } catch {
    /* ignore */
  }
}

/** 默认位置：右上方偏中（避开左侧导航与右上角工具栏） */
function defaultRect(width: number, height: number): Rect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  const w = Math.min(width, Math.max(MIN_WIDTH, vw - 120));
  const h = Math.min(height, Math.max(MIN_HEIGHT, vh - 100));
  return {
    width: w,
    height: h,
    left: Math.max(16, Math.round(vw - w - 40)),
    top: Math.max(16, Math.round((vh - h) / 2) - 20),
  };
}

/** 夹回可视区（保留完整窗体；窗体比视口大时贴边） */
function clampRect(rect: Rect): Rect {
  if (typeof window === 'undefined') return rect;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(MIN_WIDTH, rect.width), Math.max(MIN_WIDTH, vw - 16));
  const height = Math.min(Math.max(MIN_HEIGHT, rect.height), Math.max(MIN_HEIGHT, vh - 16));
  const maxLeft = Math.max(8, vw - width - 8);
  const maxTop = Math.max(8, vh - height - 8);
  return {
    width,
    height,
    left: Math.min(Math.max(8, rect.left), maxLeft),
    top: Math.min(Math.max(8, rect.top), maxTop),
  };
}

export default function FloatingWindow({
  open,
  title,
  subtitle,
  icon,
  storageKey,
  defaultWidth = 900,
  defaultHeight = 620,
  onClose,
  headerExtra,
  children,
}: FloatingWindowProps) {
  const [rect, setRect] = useState<Rect | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  const dragRef = useRef<{
    mode: 'move' | 'resize' | null;
    startX: number;
    startY: number;
    origin: Rect | null;
  }>({ mode: null, startX: 0, startY: 0, origin: null });

  // 打开时初始化位置：已保存坐标优先
  useEffect(() => {
    if (!open) return;
    const saved = loadRect(storageKey);
    setRect(clampRect(saved ?? defaultRect(defaultWidth, defaultHeight)));
  }, [open, storageKey, defaultWidth, defaultHeight]);

  // 视口变化 → 夹回可视区
  useEffect(() => {
    if (!open) return;
    const onResize = () => setRect((r) => (r ? clampRect(r) : r));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  /** 统一处理拖动/缩放（pointer 全局监听，鼠标移出窗体不丢） */
  const startInteraction = useCallback(
    (e: React.PointerEvent<HTMLElement>, mode: 'move' | 'resize') => {
      if (!rect) return;
      e.preventDefault();
      e.stopPropagation();
      dragRef.current = { mode, startX: e.clientX, startY: e.clientY, origin: rect };
      try {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }

      const onMove = (ev: PointerEvent) => {
        const s = dragRef.current;
        if (!s.mode || !s.origin) return;
        const dx = ev.clientX - s.startX;
        const dy = ev.clientY - s.startY;
        if (s.mode === 'move') {
          setRect(clampRect({ ...s.origin, left: s.origin.left + dx, top: s.origin.top + dy }));
        } else {
          setRect(clampRect({ ...s.origin, width: s.origin.width + dx, height: s.origin.height + dy }));
        }
      };

      const onUp = () => {
        const s = dragRef.current;
        s.mode = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        setRect((cur) => {
          if (cur) saveRect(storageKey, cur);
          return cur;
        });
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [rect, storageKey],
  );

  const style = useMemo<React.CSSProperties | undefined>(() => {
    if (!rect) return undefined;
    return {
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: collapsed ? `${HEADER_HEIGHT}px` : `${rect.height}px`,
    };
  }, [rect, collapsed]);

  if (!open || !rect) return null;

  return (
    <div
      className={cn(
        'fixed z-[60] flex flex-col rounded-lg border border-border bg-card shadow-2xl overflow-hidden',
        'ring-1 ring-black/5',
      )}
      style={style}
      role="dialog"
      aria-label={title}
    >
      {/* 头部：拖动区 */}
      <div
        className="flex items-center gap-2 h-11 px-3 shrink-0 border-b border-border bg-muted/40 cursor-grab active:cursor-grabbing select-none"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          // 按钮区域不触发拖动
          if ((e.target as HTMLElement).closest('[data-no-drag]')) return;
          startInteraction(e, 'move');
        }}
      >
        {icon && <span className="text-primary shrink-0">{icon}</span>}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-foreground truncate leading-tight">{title}</div>
          {subtitle && (
            <div className="text-2xs text-muted-foreground truncate leading-tight">{subtitle}</div>
          )}
        </div>
        {headerExtra}
        <div className="flex items-center gap-0.5 shrink-0" data-no-drag>
          <button
            type="button"
            className="size-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
            title={collapsed ? '展开' : '收起'}
            onClick={() => setCollapsed((c) => !c)}
          >
            {collapsed ? <Maximize2 className="size-3.5" /> : <Minus className="size-3.5" />}
          </button>
          <button
            type="button"
            className="size-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
            title="关闭"
            onClick={onClose}
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {/* 内容区 */}
      {!collapsed && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
      )}

      {/* 右下角缩放把手 */}
      {!collapsed && (
        <div
          className="absolute bottom-0 right-0 size-4 cursor-nwse-resize"
          style={{ touchAction: 'none' }}
          onPointerDown={(e) => startInteraction(e, 'resize')}
          title="拖动调整大小"
        >
          <svg viewBox="0 0 16 16" className="size-4 text-muted-foreground/50">
            <path d="M15 6 L6 15 M15 11 L11 15" stroke="currentColor" strokeWidth="1.4" fill="none" />
          </svg>
        </div>
      )}
    </div>
  );
}
