/**
 * 命令面板「重面板」实现（2026-12-18）
 *
 * 为什么单独拆文件：cmdk + Radix Dialog 只在**真正打开面板**时才需要，
 * 拆出来由 `CommandPalette` 动态 import，主入口不再携带这两个依赖，
 * 页面切换与首屏渲染不被牵连。
 *
 * 约束：只做导航，不写业务数据、不发请求。
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CornerDownLeft } from 'lucide-react';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { readRecent, writeRecent, type CommandPaletteItem } from './commandPaletteShared';

export interface CommandPaletteDialogProps {
  items: CommandPaletteItem[];
  onClose: () => void;
}

export default function CommandPaletteDialog({ items, onClose }: CommandPaletteDialogProps) {
  const navigate = useNavigate();
  const [recentKeys, setRecentKeys] = useState<string[]>(() => readRecent());

  // 每次打开只重算一次「最近访问」与分组，页面清单本身由 Layout 侧 memo 传入
  const recentItems = useMemo(
    () => recentKeys.map((k) => items.find((it) => it.key === k)).filter((x): x is CommandPaletteItem => !!x),
    [recentKeys, items],
  );

  const groups = useMemo(() => {
    const map = new Map<string, CommandPaletteItem[]>();
    for (const item of items) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return [...map.entries()];
  }, [items]);

  // 面板关闭后由父组件卸载（chunk 一并释放），再次打开重新挂载即可
  const go = (item: CommandPaletteItem) => {
    writeRecent(item.key);
    setRecentKeys(readRecent());
    onClose();
    navigate(item.to || `/${item.key}`);
  };

  return (
    <CommandDialog
      open
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
      className="max-h-[85vh] overflow-hidden outline-none focus:outline-none focus-visible:outline-none sm:max-w-[560px]"
    >
      <CommandInput
        placeholder="搜索页面名称或模块…（Ctrl+K）"
        className="h-11 focus:outline-none focus-visible:outline-none"
      />
      <CommandList className="max-h-[min(60vh,420px)] px-1.5 pb-1.5 [scrollbar-gutter:stable]">
        <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">没有匹配的页面</CommandEmpty>
        {recentItems.length > 0 && (
          <CommandGroup heading="最近访问">
            {recentItems.map((item) => (
              <CommandItem key={`recent-${item.key}`} value={`最近访问 ${item.label}`} onSelect={() => go(item)}>
                {item.icon && <item.icon className="size-4 text-muted-foreground" />}
                <span className="text-sm">{item.label}</span>
                <span className="ml-auto text-2xs text-muted-foreground">{item.group}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {groups.map(([group, list]) => (
          <CommandGroup key={group} heading={group}>
            {list.map((item) => (
              <CommandItem key={item.key} value={`${item.label} ${item.key}`} onSelect={() => go(item)}>
                {item.icon && <item.icon className="size-4 text-muted-foreground" />}
                <span className="text-sm">{item.label}</span>
                <CornerDownLeft className="ml-auto size-3.5 text-muted-foreground/60" />
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  );
}
