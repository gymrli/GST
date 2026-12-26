import React from 'react';
import { Plus, X } from 'lucide-react';
import type { Sheet } from '@/services/projectLabStore';
import { confirmAction, promptAction } from '@/components/ConfirmDialog';

interface SheetTabsProps {
  sheets: Sheet[];
  activeSheetId: string | null;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}

export default function SheetTabs(props: SheetTabsProps) {
  const { sheets, activeSheetId, readOnly } = props;

  const handleRename = async (s: Sheet) => {
    if (readOnly) return;
    const name = await promptAction({
      title: '重命名工作表',
      defaultValue: s.name,
      placeholder: '请输入新的名称',
    });
    if (name && name.trim() && name.trim() !== s.name) props.onRename(s.id, name.trim());
  };

  const handleDelete = async (s: Sheet) => {
    if (readOnly) return;
    const ok = await confirmAction({
      title: '删除工作表',
      description: `确定删除工作表「${s.name}」？`,
      impact: '该表数据将永久丢失',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    props.onDelete(s.id);
  };

  return (
    <div className="shrink-0 flex items-center gap-1 px-2 py-1.5 border-b border-border bg-card overflow-x-auto">
      {sheets.map((s) => {
        const active = s.id === activeSheetId;
        return (
          <div
            key={s.id}
            onClick={() => props.onSelect(s.id)}
            onDoubleClick={() => handleRename(s)}
            className={[
              'group flex items-center gap-1 px-3 py-1 rounded-t-md text-xs cursor-pointer border border-b-0 whitespace-nowrap',
              active
                ? 'bg-background text-foreground border-border font-medium'
                : 'bg-muted/40 text-muted-foreground border-transparent hover:bg-muted',
            ].join(' ')}
            title="单击切换，双击重命名"
          >
            <span className="max-w-[140px] truncate">{s.name}</span>
            {!readOnly && sheets.length > 1 && (
              <button
                onClick={(e) => { e.stopPropagation(); handleDelete(s); }}
                className="opacity-0 group-hover:opacity-60 hover:!opacity-100 text-muted-foreground hover:text-destructive"
                title="删除工作表"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
        );
      })}
      {!readOnly && (
        <button
          onClick={props.onAdd}
          className="flex items-center gap-1 px-2 py-1 rounded text-xs text-muted-foreground hover:bg-muted"
          title="新建工作表"
        >
          <Plus className="size-3.5" /> 工作表
        </button>
      )}
    </div>
  );
}
