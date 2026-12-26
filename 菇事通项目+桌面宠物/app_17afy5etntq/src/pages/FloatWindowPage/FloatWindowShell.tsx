/**
 * 独立悬浮窗口外壳（Electron 系统级窗口专用）
 *
 * Electron 侧以 frame:false 创建窗口，因此这里自绘标题栏：
 *   - 标题栏可拖动 → 窗口可拖到桌面任意位置（-webkit-app-region: drag）
 *   - 置顶 / 最小化 / 关闭 按钮（no-drag 区域）
 *   - Web 端直接以浏览器标签打开该路由时自动退化为「普通标题栏 + 内容」，
 *     不显示窗口控制按钮（避免出现点了没反应的假按钮）
 *
 * 仅承载 UI 外壳，数据由各窗口页面自行提供（独立窗口不在 Layout 树内，
 * 无法复用 PersonnelContext，见 usePersonnelSnapshot）。
 */

import { useEffect, useState, type ReactNode } from 'react';
import { Minus, Pin, PinOff, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { applyTheme, loadTheme } from '@/services/themeService';
import {
  closeSelfFloatWindow,
  isElectronEnv,
  minimizeSelfFloatWindow,
  setSelfAlwaysOnTop,
} from '@/services/floatWindowBridge';

interface FloatWindowShellProps {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  children: ReactNode;
  /** 窗口创建时是否默认置顶（AI 助手悬浮窗默认置顶） */
  defaultPinned?: boolean;
}

export default function FloatWindowShell({ title, subtitle, icon, children, defaultPinned = false }: FloatWindowShellProps) {
  const inElectron = isElectronEnv();
  const [pinned, setPinned] = useState(defaultPinned);

  // 独立窗口不在 Layout 树内，需自行应用用户主题，保证与主界面观感一致
  useEffect(() => {
    try {
      applyTheme(loadTheme());
    } catch {
      /* 主题应用失败不影响功能 */
    }
    try {
      document.title = subtitle ? `${title} - ${subtitle}` : title;
    } catch {
      /* ignore */
    }
  }, [title, subtitle]);

  const handleTogglePin = async () => {
    const next = !pinned;
    const applied = await setSelfAlwaysOnTop(next);
    setPinned(applied ? next : false);
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-background text-foreground overflow-hidden">
      <header
        className={cn(
          'flex items-center gap-2 h-11 px-3 shrink-0 border-b border-border bg-muted/40 select-none',
          inElectron && 'float-window-drag cursor-grab active:cursor-grabbing',
        )}
      >
        {icon && <span className="text-primary shrink-0">{icon}</span>}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-foreground truncate leading-tight">{title}</div>
          {subtitle && (
            <div className="text-2xs text-muted-foreground truncate leading-tight">{subtitle}</div>
          )}
        </div>

        {inElectron && (
          <div className="flex items-center gap-0.5 shrink-0 float-window-no-drag">
            <button
              type="button"
              className={cn(
                'size-7 inline-flex items-center justify-center rounded-md transition-colors',
                pinned ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
              title={pinned ? '取消置顶' : '窗口置顶'}
              onClick={handleTogglePin}
            >
              {pinned ? <Pin className="size-3.5" /> : <PinOff className="size-3.5" />}
            </button>
            <button
              type="button"
              className="size-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              title="最小化"
              onClick={() => void minimizeSelfFloatWindow()}
            >
              <Minus className="size-3.5" />
            </button>
            <button
              type="button"
              className="size-7 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
              title="关闭"
              onClick={() => void closeSelfFloatWindow()}
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}
      </header>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
    </div>
  );
}
