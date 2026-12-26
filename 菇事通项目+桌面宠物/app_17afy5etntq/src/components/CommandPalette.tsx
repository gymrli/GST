/**
 * 全局命令面板 - 轻量外壳（2026-12-18 UI 收口 · 交互增强）
 *
 * 唤起：Ctrl/Cmd + K（或点击侧栏的「快速跳转」入口）
 * 能力：模糊搜索并跳转到有权限的页面；展示最近访问（本地记忆，最多 5 条）。
 *
 * 性能约定：
 *   - 本文件**不 import cmdk / Radix Dialog**，重面板由 `CommandPaletteDialog` 动态加载，
 *     保证主入口 bundle 不因命令面板变重、页面切换不额外付代价；
 *   - 热键监听只在此处注册一次，面板未打开时不产生任何渲染；
 *   - 页面清单由 Layout 传入（已按角色权限过滤），本组件不重复做权限判定。
 */
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  COMMAND_PALETTE_OPEN_EVENT,
  type CommandPaletteItem,
} from './commandPaletteShared';

const CommandPaletteDialog = lazy(() => import('./CommandPaletteDialog'));

export type { CommandPaletteItem };

export interface CommandPaletteProps {
  items: CommandPaletteItem[];
  /** 是否允许使用（未登录时应禁用） */
  enabled?: boolean;
}

/** 供侧栏入口调用（避免把 open 状态提到 Layout） */
export function openCommandPalette(): void {
  window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
}

export function CommandPalette({ items, enabled = true }: CommandPaletteProps) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  // 热键与外部唤起：单一监听，组件存在期间只注册一次
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    const onInvoke = () => setOpen(true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener(COMMAND_PALETTE_OPEN_EVENT, onInvoke as EventListener);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(COMMAND_PALETTE_OPEN_EVENT, onInvoke as EventListener);
    };
  }, [enabled]);

  // 关闭时整体卸载：既没有 cmdk 的常驻订阅，也不保留 300+ 行列表节点
  if (!enabled || !open) return null;

  return (
    <Suspense fallback={null}>
      <CommandPaletteDialog items={items} onClose={close} />
    </Suspense>
  );
}

/** 侧栏入口：点击等同于 Ctrl+K */
export function CommandPaletteTrigger({ onClick, collapsed }: { onClick: () => void; collapsed: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="快速跳转（Ctrl+K）"
      className={cn(
        'w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-muted-foreground hover:bg-muted hover:text-foreground transition-colors',
      )}
    >
      <Search className="size-4 shrink-0" />
      {!collapsed && (
        <>
          <span>快速跳转</span>
          <kbd className="ml-auto rounded border border-border px-1 text-2xs text-muted-foreground">Ctrl K</kbd>
        </>
      )}
    </button>
  );
}

export default CommandPalette;
