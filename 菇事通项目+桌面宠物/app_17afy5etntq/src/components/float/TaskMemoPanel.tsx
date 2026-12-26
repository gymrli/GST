/**
 * 待完成任务备忘录面板
 *
 * 记录「项目内容 + 预计完成时间」，支持新增 / 编辑 / 完成勾选 / 删除 / 筛选。
 * 数据按用户隔离存于 localStorage，并登记进备份清单（下载数据后不丢）。
 * 面板在应用内悬浮窗与 Electron 独立窗口中通用；跨窗口变更靠全局修订号感知。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ClipboardList, Pencil, Plus, Search, Trash2, AlertTriangle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { confirmAction } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useDataRevision } from '@/hooks/useDataRevision';
import {
  TASK_MEMO_BASE_KEY,
  TASK_MEMO_PRIORITY_CONFIG,
  compareTaskMemo,
  createTaskMemoId,
  daysUntil,
  loadTaskMemos,
  saveTaskMemos,
  summarizeTaskMemos,
  type ITaskMemo,
  type TaskMemoPriority,
} from '@/services/taskMemo';

interface TaskMemoPanelProps {
  /**
   * 存储基础键（2026-12-12）
   *
   * 鹿茸菇用默认 `task_memo_items`；双孢菇传 `bsm_task_memo_items`。
   * 面板逻辑完全一致，靠这个键做数据隔离——同一台机器上两个部门各自一份清单。
   */
  storageKey?: string;
}

interface DraftState {
  content: string;
  dueDate: string;
  owner: string;
  priority: TaskMemoPriority;
  note: string;
}

const EMPTY_DRAFT: DraftState = {
  content: '',
  dueDate: '',
  owner: '',
  priority: 'normal',
  note: '',
};

type ListFilter = 'pending' | 'all' | 'done' | 'overdue';

export default function TaskMemoPanel({ storageKey = TASK_MEMO_BASE_KEY }: TaskMemoPanelProps) {
  const [list, setList] = useState<ITaskMemo[]>(() => loadTaskMemos(storageKey));
  const [draft, setDraft] = useState<DraftState>(EMPTY_DRAFT);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<DraftState>(EMPTY_DRAFT);
  const [filter, setFilter] = useState<ListFilter>('pending');
  const [keyword, setKeyword] = useState('');
  const revision = useDataRevision(3000);

  // 其它窗口/标签页写入后同步（本窗口写入也会 bump，但内容一致，重读无副作用）
  useEffect(() => {
    setList(loadTaskMemos(storageKey));
  }, [revision, storageKey]);

  const persist = useCallback(
    (next: ITaskMemo[]) => {
      const sorted = [...next].sort(compareTaskMemo);
      setList(sorted);
      saveTaskMemos(sorted, storageKey);
    },
    [storageKey],
  );

  const stats = useMemo(() => summarizeTaskMemos(list), [list]);

  const visibleList = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return list.filter((m) => {
      if (filter === 'pending' && m.done) return false;
      if (filter === 'done' && !m.done) return false;
      if (filter === 'overdue') {
        const d = daysUntil(m.dueDate);
        if (m.done || d === null || d >= 0) return false;
      }
      if (!kw) return true;
      return (
        m.content.toLowerCase().includes(kw) ||
        (m.owner || '').toLowerCase().includes(kw) ||
        (m.note || '').toLowerCase().includes(kw)
      );
    });
  }, [list, filter, keyword]);

  /** 新增任务 */
  const handleAdd = useCallback(() => {
    const content = draft.content.trim();
    if (!content) return;
    const item: ITaskMemo = {
      id: createTaskMemoId(),
      content,
      dueDate: draft.dueDate,
      owner: draft.owner.trim(),
      priority: draft.priority,
      note: draft.note.trim(),
      done: false,
      createdAt: new Date().toISOString(),
    };
    persist([...list, item]);
    setDraft({ ...EMPTY_DRAFT, priority: draft.priority });
  }, [draft, list, persist]);

  /** 勾选完成 / 取消完成 */
  const handleToggleDone = useCallback(
    (id: string) => {
      persist(
        list.map((m) =>
          m.id === id
            ? { ...m, done: !m.done, doneAt: !m.done ? new Date().toISOString() : undefined }
            : m,
        ),
      );
    },
    [list, persist],
  );

  /** 删除（需二次确认，避免误删） */
  const handleDelete = useCallback(
    async (item: ITaskMemo) => {
      const ok = await confirmAction({
        title: '删除任务',
        description: `确定删除任务「${item.content.slice(0, 20)}」？`,
        impact: '此操作不可撤销',
        confirmText: '删除',
        danger: true,
      });
      if (!ok) return;
      persist(list.filter((m) => m.id !== item.id));
    },
    [list, persist],
  );

  const startEdit = useCallback((item: ITaskMemo) => {
    setEditingId(item.id);
    setEditDraft({
      content: item.content,
      dueDate: item.dueDate,
      owner: item.owner || '',
      priority: item.priority,
      note: item.note || '',
    });
  }, []);

  const commitEdit = useCallback(() => {
    if (!editingId) return;
    const content = editDraft.content.trim();
    if (!content) return;
    persist(
      list.map((m) =>
        m.id === editingId
          ? {
              ...m,
              content,
              dueDate: editDraft.dueDate,
              owner: editDraft.owner.trim(),
              priority: editDraft.priority,
              note: editDraft.note.trim(),
            }
          : m,
      ),
    );
    setEditingId(null);
  }, [editingId, editDraft, list, persist]);

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* 新增区 */}
      <div className="px-3 py-2 shrink-0 border-b border-border bg-muted/20 space-y-2">
        <textarea
          value={draft.content}
          onChange={(e) => setDraft((d) => ({ ...d, content: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder="项目内容（必填）"
          rows={2}
          className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs resize-none outline-none focus:ring-1 focus:ring-primary/40"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <label className="text-2xs text-muted-foreground">预计完成时间</label>
          <input
            type="date"
            value={draft.dueDate}
            onChange={(e) => setDraft((d) => ({ ...d, dueDate: e.target.value }))}
            className="h-7 rounded-md border border-input bg-background px-1.5 text-xs"
            title="预计完成时间"
          />
          <button
            type="button"
            className="h-7 rounded-md border border-input px-2 text-2xs text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
            onClick={() => setDraft((d) => ({ ...d, dueDate: '' }))}
            title="清除预计完成时间"
          >
            未定
          </button>
          <select
            className="h-7 rounded-md border border-input bg-background px-1.5 text-xs"
            value={draft.priority}
            onChange={(e) => setDraft((d) => ({ ...d, priority: e.target.value as TaskMemoPriority }))}
            title="优先级"
          >
            {(['high', 'normal', 'low'] as TaskMemoPriority[]).map((p) => (
              <option key={p} value={p}>{TASK_MEMO_PRIORITY_CONFIG[p].label}</option>
            ))}
          </select>
          <Input
            value={draft.owner}
            onChange={(e) => setDraft((d) => ({ ...d, owner: e.target.value }))}
            placeholder="负责人"
            className="h-7 w-24 text-xs"
          />
          <div className="flex-1" />
          <Button
            size="sm"
            className="h-7 text-xs"
            onClick={handleAdd}
            disabled={!draft.content.trim()}
            title="添加任务（Ctrl+Enter）"
          >
            <Plus className="size-3.5 mr-1" />
            添加
          </Button>
        </div>
        <textarea
          value={draft.note}
          onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
          placeholder="备注（可选，支持多行）"
          rows={2}
          className="w-full resize-y rounded-md border border-input bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </div>

      {/* 汇总 + 筛选 */}
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 shrink-0 border-b border-border">
        <FilterButton active={filter === 'pending'} onClick={() => setFilter('pending')}>
          待完成 {stats.pending}
        </FilterButton>
        <FilterButton active={filter === 'overdue'} onClick={() => setFilter('overdue')} tone="danger">
          已逾期 {stats.overdue}
        </FilterButton>
        <FilterButton active={filter === 'done'} onClick={() => setFilter('done')}>
          已完成 {stats.done}
        </FilterButton>
        <FilterButton active={filter === 'all'} onClick={() => setFilter('all')}>
          全部 {stats.total}
        </FilterButton>
        {stats.dueToday > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs bg-warning/10 text-warning border border-warning/25">
            <AlertTriangle className="size-3" />
            今日到期 {stats.dueToday}
          </span>
        )}
        <div className="flex-1" />
        <div className="relative">
          <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索"
            className="h-7 w-32 pl-7 text-xs"
          />
        </div>
      </div>

      {/* 列表 */}
      <div className="flex-1 min-h-0 overflow-auto px-3 py-2 space-y-1.5">
        {visibleList.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-10 gap-2 text-center">
            <ClipboardList className="size-6 text-muted-foreground/60" />
            <span className="text-xs text-muted-foreground">
              {list.length === 0 ? '暂无任务，在上方添加项目内容与预计完成时间' : '当前筛选下没有任务'}
            </span>
          </div>
        ) : (
          visibleList.map((item) =>
            editingId === item.id ? (
              <div key={item.id} className="rounded-md border border-primary/40 bg-accent/20 p-2 space-y-1.5">
                <textarea
                  value={editDraft.content}
                  onChange={(e) => setEditDraft((d) => ({ ...d, content: e.target.value }))}
                  rows={2}
                  className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs resize-none outline-none"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="date"
                    value={editDraft.dueDate}
                    onChange={(e) => setEditDraft((d) => ({ ...d, dueDate: e.target.value }))}
                    className="h-7 rounded-md border border-input bg-background px-1.5 text-xs"
                  />
                  <button
                    type="button"
                    className="h-7 rounded-md border border-input px-2 text-2xs text-muted-foreground hover:bg-accent"
                    onClick={() => setEditDraft((d) => ({ ...d, dueDate: '' }))}
                  >
                    未定
                  </button>
                  <select
                    className="h-7 rounded-md border border-input bg-background px-1.5 text-xs"
                    value={editDraft.priority}
                    onChange={(e) => setEditDraft((d) => ({ ...d, priority: e.target.value as TaskMemoPriority }))}
                  >
                    {(['high', 'normal', 'low'] as TaskMemoPriority[]).map((p) => (
                      <option key={p} value={p}>{TASK_MEMO_PRIORITY_CONFIG[p].label}</option>
                    ))}
                  </select>
                  <Input
                    value={editDraft.owner}
                    onChange={(e) => setEditDraft((d) => ({ ...d, owner: e.target.value }))}
                    placeholder="负责人"
                    className="h-7 w-24 text-xs"
                  />
                  <div className="flex-1" />
                  <Button size="sm" className="h-7 text-xs" onClick={commitEdit} disabled={!editDraft.content.trim()}>
                    保存
                  </Button>
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditingId(null)}>
                    取消
                  </Button>
                </div>
                <textarea
                  value={editDraft.note}
                  onChange={(e) => setEditDraft((d) => ({ ...d, note: e.target.value }))}
                  placeholder="备注（可选，支持多行）"
                  rows={2}
                  className="w-full resize-y rounded-md border border-input bg-background px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
            ) : (
              <MemoRow
                key={item.id}
                item={item}
                onToggleDone={() => handleToggleDone(item.id)}
                onEdit={() => startEdit(item)}
                onDelete={() => handleDelete(item)}
              />
            ),
          )
        )}
      </div>
    </div>
  );
}

function MemoRow({
  item,
  onToggleDone,
  onEdit,
  onDelete,
}: {
  item: ITaskMemo;
  onToggleDone: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const p = TASK_MEMO_PRIORITY_CONFIG[item.priority] ?? TASK_MEMO_PRIORITY_CONFIG.normal;
  const diff = daysUntil(item.dueDate);
  const overdue = !item.done && diff !== null && diff < 0;
  const dueToday = !item.done && diff === 0;

  let dueText = '未定完成时间';
  let dueTone = 'text-muted-foreground';
  if (item.done) {
    dueText = item.dueDate ? `完成于 ${(item.doneAt || '').slice(0, 10)}` : '已完成';
    dueTone = 'text-muted-foreground';
  } else if (diff !== null) {
    if (diff < 0) {
      dueText = `逾期 ${Math.abs(diff)} 天（${item.dueDate}）`;
      dueTone = 'text-destructive font-medium';
    } else if (diff === 0) {
      dueText = `今天到期（${item.dueDate}）`;
      dueTone = 'text-warning font-medium';
    } else if (diff <= 3) {
      dueText = `${diff} 天后到期（${item.dueDate}）`;
      dueTone = 'text-warning';
    } else {
      dueText = `${diff} 天后到期（${item.dueDate}）`;
      dueTone = 'text-muted-foreground';
    }
  }

  return (
    <div
      className={cn(
        'group rounded-md border p-2 transition-colors',
        overdue ? 'border-destructive/25 bg-destructive/5' : dueToday ? 'border-warning/25 bg-warning/5' : 'border-border hover:bg-muted/30',
        item.done && 'opacity-70',
      )}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          className={cn(
            'mt-0.5 size-4 shrink-0 rounded border flex items-center justify-center transition-colors',
            item.done ? 'bg-success border-success text-white' : 'border-input hover:border-primary',
          )}
          onClick={onToggleDone}
          title={item.done ? '标记为未完成' : '标记为已完成'}
        >
          {item.done && <Check className="size-3" />}
        </button>
        <div className="min-w-0 flex-1">
          <div className={cn('text-xs text-foreground break-words', item.done && 'line-through text-muted-foreground')}>
            {item.content}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-2xs">
            <span
              className="inline-flex items-center rounded px-1.5 py-0.5 font-medium"
              style={{ backgroundColor: p.bgColor, color: p.color }}
            >
              {p.label}
            </span>
            <span className={dueTone}>{dueText}</span>
            {item.owner && <span className="text-muted-foreground">· 负责人 {item.owner}</span>}
          </div>
          {item.note && (
            <div className="mt-1 whitespace-pre-line text-2xs leading-relaxed text-muted-foreground break-words">
              备注：{item.note}
            </div>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            type="button"
            className="size-6 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={onEdit}
            title="编辑"
          >
            <Pencil className="size-3.5" />
          </button>
          <button
            type="button"
            className="size-6 inline-flex items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={onDelete}
            title="删除"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

function FilterButton({
  active,
  onClick,
  children,
  tone = 'default',
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  tone?: 'default' | 'danger';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs border transition-colors',
        active
          ? tone === 'danger'
            ? 'bg-destructive/10 text-destructive border-destructive/25 font-medium'
            : 'bg-primary/10 text-primary border-primary/30 font-medium'
          : 'text-muted-foreground border-border hover:bg-accent hover:text-foreground',
      )}
    >
      {children}
    </button>
  );
}
