/**
 * AI 助手 · 悬浮窗模式（2026-12-24 新增）
 *
 * 用户需求：AI 助手支持「悬浮窗」与「程序内聊天框（AI 助手页面）」双模式键入；
 * 悬浮窗不弹遮罩、不抢焦点、不拦截页面操作，可以一边聊天一边继续使用其它功能。
 *
 * 实现要点：
 *  - 固定在页面最上层（z-index 低于 Dialog 弹窗），仅面板区域可点击，其它区域完全穿透；
 *  - 顶部标题条可拖动，右下角可拖拽调整大小；
 *  - 面板内复用 AiChatPanel 的紧凑模式，与「AI 助手」页面共用同一份对话记录 / 模型配置。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Maximize2, Minus, Sparkles } from 'lucide-react';
import AiChatPanel from '@/components/ai/AiChatPanel';
import { openFloatFeature } from '@/services/floatWindowBridge';

/** 其它页面/入口通知打开悬浮窗的自定义事件名 */
export const AI_OPEN_FLOATING_EVENT = 'mogu-ai-open-floating';

const PANEL_DEFAULT_WIDTH = 420;
const PANEL_DEFAULT_HEIGHT = 560;
const PANEL_MIN_WIDTH = 320;
const PANEL_MIN_HEIGHT = 360;

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), Math.max(min, max));
}

export default function AiFloatingAssistant() {
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = typeof window !== 'undefined' ? window.innerHeight : 800;
    return {
      x: Math.max(12, w - PANEL_DEFAULT_WIDTH - 24),
      y: Math.max(12, h - PANEL_DEFAULT_HEIGHT - 24),
    };
  });
  const [size, setSize] = useState({ w: PANEL_DEFAULT_WIDTH, h: PANEL_DEFAULT_HEIGHT });

  const dragRef = useRef<{ startX: number; startY: number; originX: number; originY: number } | null>(null);
  const resizeRef = useRef<{ startX: number; startY: number; originW: number; originH: number } | null>(null);

  /**
   * 打开 AI 悬浮窗：
   *  - Electron 桌面端：打开程序窗体之外的系统级独立窗口（可拖到桌面任意位置、默认置顶）；
   *  - 网页端：没有系统窗口概念，退化为应用内悬浮窗。
   */
  const openFloating = useCallback(async () => {
    const mode = await openFloatFeature('ai-assistant');
    if (mode === 'inline') setOpen(true);
  }, []);

  /** 其它入口（如 AI 助手页面的「悬浮窗模式」按钮）请求打开悬浮窗 */
  useEffect(() => {
    const onOpen = () => void openFloating();
    window.addEventListener(AI_OPEN_FLOATING_EVENT, onOpen);
    return () => window.removeEventListener(AI_OPEN_FLOATING_EVENT, onOpen);
  }, [openFloating]);

  /** 窗口尺寸变化时把面板拉回可视区域 */
  useEffect(() => {
    const onResize = () => {
      setPos((p) => ({
        x: clamp(p.x, 0, window.innerWidth - 120),
        y: clamp(p.y, 0, window.innerHeight - 48),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const onDragStart = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startY: e.clientY, originX: pos.x, originY: pos.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, [pos.x, pos.y]);

  const onDragMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setPos({
      x: clamp(d.originX + (e.clientX - d.startX), 0, window.innerWidth - 120),
      y: clamp(d.originY + (e.clientY - d.startY), 0, window.innerHeight - 48),
    });
  }, []);

  const onDragEnd = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }, []);

  const onResizeStart = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    resizeRef.current = { startX: e.clientX, startY: e.clientY, originW: size.w, originH: size.h };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, [size.w, size.h]);

  const onResizeMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const r = resizeRef.current;
    if (!r) return;
    const maxW = Math.max(PANEL_MIN_WIDTH, window.innerWidth - pos.x - 8);
    const maxH = Math.max(PANEL_MIN_HEIGHT, window.innerHeight - pos.y - 8);
    setSize({
      w: clamp(r.originW + (e.clientX - r.startX), PANEL_MIN_WIDTH, Math.min(760, maxW)),
      h: clamp(r.originH + (e.clientY - r.startY), PANEL_MIN_HEIGHT, Math.min(860, maxH)),
    });
  }, [pos.x, pos.y]);

  const onResizeEnd = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    resizeRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }, []);

  // AI 助手页面已经是完整的程序内聊天框，不在该页面叠悬浮窗/悬浮球
  if (location.pathname === '/ai-assistant') return null;

  return (
    <>
      {open && (
        <div
          className="fixed z-40 flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
          style={{
            left: pos.x,
            top: pos.y,
            width: size.w,
            height: size.h,
            maxWidth: 'calc(100vw - 16px)',
            maxHeight: 'calc(100vh - 16px)',
          }}
          data-ai-floating-panel
        >
          {/* 拖动标题条 */}
          <div
            className="flex h-8 shrink-0 cursor-move touch-none select-none items-center gap-1.5 border-b bg-muted/70 px-2.5"
            onPointerDown={onDragStart}
            onPointerMove={onDragMove}
            onPointerUp={onDragEnd}
            onPointerCancel={onDragEnd}
            title="按住可拖动悬浮窗位置"
          >
            <Sparkles className="size-3.5 shrink-0 text-primary" />
            <span className="text-xs font-medium text-foreground">AI 助手 · 悬浮窗</span>
            <span className="truncate text-[10px] text-muted-foreground">可继续操作其他功能</span>
            <div className="ml-auto flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate('/ai-assistant');
                }}
                className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                title="展开为程序内页面"
                aria-label="展开为程序内页面"
              >
                <Maximize2 className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                title="收起悬浮窗"
                aria-label="收起悬浮窗"
              >
                <Minus className="size-3.5" />
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            <AiChatPanel compact />
          </div>
          {/* 右下角拖拽调整大小 */}
          <div
            className="absolute bottom-0 right-0 size-4 cursor-nwse-resize"
            onPointerDown={onResizeStart}
            onPointerMove={onResizeMove}
            onPointerUp={onResizeEnd}
            onPointerCancel={onResizeEnd}
            title="拖动调整悬浮窗大小"
          />
        </div>
      )}

      {/* 悬浮球入口（打开悬浮窗 / 不影响其它操作） */}
      {!open && (
        <button
          type="button"
          onClick={() => void openFloating()}
          className="fixed bottom-6 right-6 z-40 flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 active:scale-95"
          title="打开 AI 助手悬浮窗（程序窗体外，可继续操作其它功能）"
          aria-label="打开 AI 助手悬浮窗"
        >
          <Sparkles className="size-5" />
        </button>
      )}
    </>
  );
}
