import React from 'react';
import { Plus, Trash2, Pencil } from 'lucide-react';
import type { Workbook } from '@/services/projectLabStore';
import { confirmAction, promptAction } from '@/components/ConfirmDialog';

interface WorkbookSidebarProps {
  workbooks: Workbook[];
  activeWbId: string | null;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onNew: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}

export default function WorkbookSidebar(props: WorkbookSidebarProps) {
  const { workbooks, activeWbId, readOnly } = props;

  const handleNew = async () => {
    if (readOnly) return;
    const name = await promptAction({
      title: '新建实验区',
      description: '实验区用于分组管理多张工作表。',
      defaultValue: `实验区 ${workbooks.length + 1}`,
      placeholder: '请输入实验区名称',
    });
    if (name && name.trim()) props.onNew(name.trim());
  };

  const handleRename = async (wb: Workbook) => {
    if (readOnly) return;
    const name = await promptAction({
      title: '重命名实验区',
      defaultValue: wb.name,
      placeholder: '请输入新的名称',
    });
    if (name && name.trim() && name.trim() !== wb.name) props.onRename(wb.id, name.trim());
  };

  const handleDelete = async (wb: Workbook) => {
    if (readOnly) return;
    const ok = await confirmAction({
      title: '删除实验区',
      description: `确定删除实验区「${wb.name}」？其下所有工作表与数据将永久丢失。`,
      impact: '该操作不可撤销',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    props.onDelete(wb.id);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 flex items-center justify-between px-3 py-2 border-b border-border">
        <span className="text-xs font-semibold text-muted-foreground">实验区</span>
        {!readOnly && (
          <button
            onClick={handleNew}
            className="flex items-center gap-1 text-xs text-primary hover:underline"
            title="新建实验区"
          >
            <Plus className="size-3.5" /> 新建
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-1 space-y-0.5">
        {workbooks.length === 0 && (
          <div className="text-xs text-muted-foreground px-2 py-4 text-center">
            暂无实验区，点击「新建」开始
          </div>
        )}
        {workbooks.map((wb) => {
          const active = wb.id === activeWbId;
          return (
            <div
              key={wb.id}
              onClick={() => props.onSelect(wb.id)}
              className={[
                'group flex items-center gap-1 px-2 py-1.5 rounded-md cursor-pointer text-xs',
                active ? 'bg-primary/10 text-foreground font-medium' : 'text-muted-foreground hover:bg-muted',
              ].join(' ')}
            >
              <span className="flex-1 truncate">{wb.name}</span>
              <span className="text-2xs text-muted-foreground/70">{wb.sheets.length}表</span>
              {!readOnly && (
                <span className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5">
                  <button
                    onClick={(e) => { e.stopPropagation(); handleRename(wb); }}
                    className="hover:text-primary"
                    title="重命名"
                  >
                    <Pencil className="size-3" />
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDelete(wb); }}
                    className="hover:text-destructive"
                    title="删除"
                  >
                    <Trash2 className="size-3" />
                  </button>
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
