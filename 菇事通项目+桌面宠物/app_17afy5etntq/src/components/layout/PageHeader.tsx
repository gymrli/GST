/**
 * 页面头部（2026-12-18 UI 收口）
 *
 * 目的：把原先散落在各页的 6 种页头写法统一为一种形态，**保留渐变观感**
 * （人工决策：页头保留渐变）：
 *
 *   ┌ 渐变标题条 ─────────────────────────────────────────────┐
 *   │ [图标] 标题(18px/600) [部门] [徽标]        [元信息文本] │
 *   │        副标题(12px / white-75)                          │
 *   ├ 白底工具条 ─────────────────────────────────────────────┤
 *   │ [Tab 栏 或 左侧说明]          [刷新][次操作][主操作][更多]│
 *   └────────────────────────────────────────────────────────┘
 *
 * 设计约束（不得违反）：
 *   1. 纯展示组件：不持有任何业务 state、不发请求、不写数据；
 *   2. 只接收节点作为插槽，页面原有按钮/回调原样传入，行为零改动；
 *   3. 渐变只由 index.css 的 `.page-header-{tone}` 提供，组件内不写死颜色类。
 */
import type { ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export type PageHeaderTone = 'brand' | 'slate' | 'indigo' | 'teal';

export interface PageHeaderProps {
  /** 页面标题（唯一主标题，字号固定 text-lg） */
  title: string;
  /** 副标题：一句话说明本页用途 */
  subtitle?: ReactNode;
  /** 部门等从属信息，跟在标题右侧 */
  deptLabel?: string;
  /** 标题右侧徽标（如「只读」「已保存」） */
  badge?: ReactNode;
  /** 标题左侧图标 */
  icon?: ReactNode;
  /** 渐变色调，默认品牌绿 */
  tone?: PageHeaderTone;
  /** 左侧 Tab 栏（置于白底工具条左端） */
  tabs?: ReactNode;
  /** 工具条左端非 Tab 内容 */
  toolbarLeft?: ReactNode;
  /** 刷新等辅助入口（工具条最左） */
  refresh?: ReactNode;
  /** 次操作（outline / ghost） */
  secondary?: ReactNode;
  /** 主操作（primary，建议 ≤2 个） */
  primary?: ReactNode;
  /** 低频操作收纳（下拉菜单） */
  more?: ReactNode;
  /** 标题条右端只读元信息（如「数据截至 …」） */
  meta?: ReactNode;
  className?: string;
}

const TONE_CLASS: Record<PageHeaderTone, string> = {
  brand: 'page-header-brand',
  slate: 'page-header-slate',
  indigo: 'page-header-indigo',
  teal: 'page-header-teal',
};

export function PageHeader({
  title,
  subtitle,
  deptLabel,
  badge,
  icon,
  tone = 'brand',
  tabs,
  toolbarLeft,
  refresh,
  secondary,
  primary,
  more,
  meta,
  className,
}: PageHeaderProps) {
  const hasToolbar = !!(tabs || toolbarLeft || refresh || secondary || primary || more);

  return (
    <div className={cn('shrink-0', className)}>
      {/* 渐变标题条 */}
      <div className={cn(TONE_CLASS[tone], 'text-white px-6 py-3')}>
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 flex items-center gap-3">
            {icon && (
              <div className="size-9 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                {icon}
              </div>
            )}
            <div className="min-w-0">
              <h1 className="text-lg font-semibold leading-tight flex items-center gap-2 min-w-0">
                <span className="truncate">{title}</span>
                {deptLabel && (
                  <span className="text-xs font-normal text-white/70 shrink-0">{deptLabel}</span>
                )}
                {badge}
              </h1>
              {subtitle && (
                <p className="text-xs text-white/75 leading-tight mt-0.5 truncate">{subtitle}</p>
              )}
            </div>
          </div>
          {meta && <div className="flex items-center gap-2 shrink-0 text-xs text-white/80">{meta}</div>}
        </div>
      </div>

      {/* 白底工具条：动作按钮保持设计系统原生样式，避免渐变底上的对比度问题 */}
      {hasToolbar && (
        <div className="border-b border-border bg-card px-6">
          <div className="flex items-center gap-3 py-2 min-h-11 flex-wrap">
            {tabs}
            {toolbarLeft}
            <div className="flex-1" />
            {refresh}
            {secondary}
            {primary}
            {more}
          </div>
        </div>
      )}
    </div>
  );
}

export default PageHeader;

/* ============================================================
   「更多」收纳菜单
   用途：把低频操作（下载模板 / 写入本地文档 / 排序 / 导出字段…）
   收进下拉，避免工具条一行平铺十几个按钮。
   仅为视觉收纳：每个条目仍然直接调用页面原有回调，行为不变。
   ============================================================ */

export interface PageHeaderMoreItem {
  key: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** 在该项之前插入分隔线 */
  dividerBefore?: boolean;
}

export interface PageHeaderMoreMenuProps {
  items: PageHeaderMoreItem[];
  label?: string;
}

export function PageHeaderMoreMenu({ items, label = '更多操作' }: PageHeaderMoreMenuProps) {
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className="flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors shrink-0"
        >
          <MoreHorizontal className="size-3.5" />
          更多
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {items.map((item) => (
          <div key={item.key}>
            {item.dividerBefore && <DropdownMenuSeparator />}
            <DropdownMenuItem
              disabled={item.disabled}
              onSelect={() => item.onSelect()}
              className={cn('gap-2 text-xs', item.danger && 'text-destructive focus:text-destructive')}
            >
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
