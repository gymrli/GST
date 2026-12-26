import { useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import { Settings2, Pencil } from 'lucide-react';

/** 单个可配置列项（锁定列由各页不放入 groups 实现，本组件不感知锁定概念） */
export interface ColSettingItem {
  key: string;
  label: string;
  /** 可选说明（如「仅日模式显示」） */
  hint?: string;
  /** 改名键（列键或菇类组键）：提供且组件收到 onRename 时，该行渲染 ✎ 行内改名入口 */
  renameKey?: string;
  /** 菇类列改名时的 typeId，随 renameKey 一并传给 onRename */
  mushroomTypeId?: string;
  /** 是否已自定义名称（由页面侧对比默认名计算，用于「自定义」小圆点标识） */
  renamed?: boolean;
}

/** 分组（如 基础列 / 菇类产量 / 汇总列） */
export interface ColSettingGroup {
  title: string;
  items: ColSettingItem[];
}

interface ColumnSettingsPopoverProps {
  /** 分组列清单 */
  groups: ColSettingGroup[];
  /** 当前显隐值（缺键=显示） */
  value: Record<string, boolean>;
  /** 切换某列显隐（即时生效） */
  onToggle: (key: string) => void;
  /** 重置为默认全显 */
  onReset: () => void;
  /** 提交改名（name 为空串 = 清除该条映射恢复默认名）；不传则不渲染任何改名入口，行为与 v0.1.998 一致 */
  onRename?: (colKey: string, name: string, mushroomTypeId?: string) => void;
  /** 重置全部自定义名（恢复默认名）；不传不显示按钮 */
  onResetNames?: () => void;
  /** 触发按钮徽标数字（如 RoomProduction 自定义列数量），不传或 ≤0 不显示 */
  badgeCount?: number;
  /** 面板附加区块（渲染在分组列表下方，以分隔线隔开；RoomProduction 放自定义列管理） */
  children?: ReactNode;
}

/** 可改名行的 label：✎ 点击/双击进入行内编辑，失焦或回车提交、Esc 取消、空串=恢复默认名 */
function RenameableLabel({
  item,
  onRename,
}: {
  item: ColSettingItem;
  onRename: (colKey: string, name: string, mushroomTypeId?: string) => void;
}): ReactElement {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const startEdit = () => {
    setDraft(item.label);
    setEditing(true);
  };

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    // 与当前显示名相同则不提交，避免误清已保存映射
    if (trimmed !== item.label) {
      onRename(item.renameKey!, trimmed, item.mushroomTypeId);
    }
  };

  if (editing) {
    return (
      <input
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') setEditing(false);
        }}
        autoFocus
        className="flex-1 min-w-0 h-6 px-1 text-xs border rounded bg-background focus:outline-none focus:ring-1 focus:ring-primary"
      />
    );
  }

  return (
    <span className="flex items-center gap-1 min-w-0">
      <span className="text-xs truncate" onDoubleClick={startEdit}>{item.label}</span>
      {item.renamed && (
        <span className="size-1.5 rounded-full bg-primary/50 shrink-0" title="已自定义名称" />
      )}
      <button
        onClick={startEdit}
        className="text-muted-foreground hover:text-primary shrink-0"
        title="重命名"
      >
        <Pencil className="size-3" />
      </button>
    </span>
  );
}

/**
 * 通用「表头设置」Popover（产能数据三页共用）
 *
 * 交互对齐 RoomProduction 原有实现：Popover + align="end" w-72、Settings2 图标
 * 按钮「表头设置」、按组渲染 Checkbox、右上角「重置」、max-h-48 overflow-y-auto。
 *
 * task3 扩展（全部可选）：onRename + item.renameKey 提供时该行出现 ✎ 行内改名；
 * onResetNames 提供时在「重置」旁出现「恢复默认名」。不传新 props 时渲染与
 * v0.1.998 完全一致。
 */
export function ColumnSettingsPopover({
  groups,
  value,
  onToggle,
  onReset,
  onRename,
  onResetNames,
  badgeCount,
  children,
}: ColumnSettingsPopoverProps): ReactElement {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors">
          <Settings2 className="size-3.5" />表头设置
          {typeof badgeCount === 'number' && badgeCount > 0 && (
            <span className="ml-1 inline-flex items-center justify-center h-4 min-w-4 px-1 rounded-full bg-primary text-primary-foreground text-2xs font-bold">
              {badgeCount}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-3" align="end">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">表头显示设置</span>
            <div className="flex items-center gap-2">
              {onResetNames && (
                <button
                  onClick={onResetNames}
                  className="text-xs text-muted-foreground hover:text-primary"
                >恢复默认名</button>
              )}
              <button
                onClick={onReset}
                className="text-xs text-muted-foreground hover:text-primary"
              >重置</button>
            </div>
          </div>

          <div className="space-y-2.5 max-h-48 overflow-y-auto pr-1">
            {groups.map((group) => (
              <div key={group.title} className="space-y-1.5">
                <div className="text-2xs font-medium text-muted-foreground">{group.title}</div>
                {group.items.map((item) => {
                  const renameable = Boolean(onRename && item.renameKey);
                  // key 用 key+label 组合：菇类组逐菇类行共用同一显隐键但 label 不同
                  return (
                    <div key={`${item.key}_${item.label}`} className="flex items-center gap-2">
                      <Checkbox
                        checked={value[item.key] !== false}
                        onCheckedChange={() => onToggle(item.key)}
                      />
                      {renameable ? (
                        <RenameableLabel item={item} onRename={onRename!} />
                      ) : (
                        <span className="text-xs">{item.label}</span>
                      )}
                      {item.hint && (
                        <span className="text-2xs text-muted-foreground ml-auto">{item.hint}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {children && (
            <>
              <div className="border-t border-border pt-2" />
              {children}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
