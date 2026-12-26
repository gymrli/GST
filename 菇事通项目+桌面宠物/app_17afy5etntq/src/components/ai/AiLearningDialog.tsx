/**
 * AI 助手 · 学习记忆管理弹窗（2026-12-20 新增）
 * 查看/删除云端学习文件条目，手动补充「教它一条」逻辑或操作
 */
import { useCallback, useEffect, useState } from 'react';
import { Brain, Loader2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { useDialogDrag } from '@/hooks/useDialogDrag';
import { confirmAction } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  AI_LEARNING_NOTICE,
  addAiLearningNote,
  deleteAiLearningNote,
  invalidateAiLearningCache,
  listAiLearningNotes,
  sanitizeLearningContent,
  type AiLearningNote,
} from '@/services/aiLearning';

interface AiLearningDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function AiLearningDialog({ open, onOpenChange }: AiLearningDialogProps) {
  const dragRef = useDialogDrag<HTMLDivElement>();
  const [notes, setNotes] = useState<AiLearningNote[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await listAiLearningNotes();
      setNotes(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : '获取学习文件失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void reload();
  }, [open, reload]);

  if (!open) return null;

  const handleAdd = async () => {
    if (saving) return;
    const clean = sanitizeLearningContent(content);
    if (!clean) {
      toast.warning('请填写要教给 AI 的逻辑或操作');
      return;
    }
    setSaving(true);
    try {
      const note = await addAiLearningNote({
        content: clean,
        title: sanitizeLearningContent(title, 120),
        category: 'manual',
        source: 'manual',
      });
      invalidateAiLearningCache();
      setNotes((prev) => [note, ...prev]);
      setTitle('');
      setContent('');
      toast.success('已记住这条逻辑/操作');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (deletingId != null) return;
    const ok = await confirmAction({
      title: '删除学习记忆',
      description: '确定删除这条学习记忆吗？',
      impact: '删除后 AI 将不再参考它。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    setDeletingId(id);
    try {
      await deleteAiLearningNote(id);
      invalidateAiLearningCache();
      setNotes((prev) => prev.filter((n) => n.id !== id));
      toast.success('已删除');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/50">
      <div
        ref={dragRef}
        className="w-[92%] max-w-2xl max-h-[88vh] overflow-y-auto rounded-lg border border-border bg-card p-6 shadow-xl space-y-4"
      >
        <div data-slot="dialog-header" className="flex cursor-move select-none items-center justify-between">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
            <Brain className="size-5 text-primary" />
            AI 学习记忆
          </h3>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="text-muted-foreground hover:text-foreground"
            title="关闭"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="rounded-md border border-primary/25 bg-primary/5 p-3 text-xs leading-relaxed text-muted-foreground space-y-1">
          <p className="font-medium text-foreground">{AI_LEARNING_NOTICE}</p>
          <p>只记忆程序逻辑与操作方法，不记忆任何业务数据（人名、工资、考勤、产量等）。学习文件缓存在云服务器数据库，仅本系统 AI 助手使用。</p>
        </div>

        {/* 手动补充一条 */}
        <div className="space-y-2 rounded-md border border-border p-3">
          <div className="text-sm font-medium text-foreground">教它一条（只写逻辑或操作，不写业务数据）</div>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={saving}
            maxLength={120}
            placeholder="标题（可选，如：总工资核算口径）"
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
          />
          <Textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            disabled={saving}
            rows={3}
            maxLength={2000}
            placeholder="例如：修改考勤前先确认日期范围；导出明细表时固定列顺序为……"
            className="min-h-[76px] text-sm"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted-foreground">手机号、身份证号、银行卡号会自动脱敏</span>
            <Button type="button" size="sm" className="h-8 px-3 text-xs" onClick={handleAdd} disabled={saving || !content.trim()}>
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              保存记忆
            </Button>
          </div>
        </div>

        {/* 学习文件列表 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">
              云端学习文件（共 {notes.length} 条）
            </span>
            <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => void reload()} disabled={loading}>
              {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              刷新
            </Button>
          </div>

          {error && (
            <div className="rounded-md border border-destructive/25 bg-destructive/10 p-2.5 text-xs text-destructive break-words">
              {error}
            </div>
          )}

          <div className="max-h-72 space-y-2 overflow-y-auto rounded-md border border-border p-2">
            {loading && notes.length === 0 ? (
              <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                正在读取学习文件...
              </div>
            ) : notes.length === 0 ? (
              <div className="p-3 text-xs text-muted-foreground">
                还没有学习记忆。对话后会自动提炼逻辑与操作要点，也可以在上方手动教它一条。
              </div>
            ) : (
              notes.map((note) => (
                <div key={note.id} className="group flex items-start gap-2 rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground">
                        {note.title || (note.source === 'auto' ? '自动提炼' : '手动补充')}
                      </span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {note.source === 'auto' ? '自动' : '手动'}
                      </span>
                      {note.createdByName && (
                        <span className="text-[10px] text-muted-foreground">{note.createdByName}</span>
                      )}
                    </div>
                    <div className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">
                      {note.content}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(note.id)}
                    disabled={deletingId === note.id}
                    className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                    title="删除这条记忆"
                  >
                    {deletingId === note.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <Button type="button" variant="outline" size="sm" className="h-8 px-4 text-xs" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </div>
      </div>
    </div>
  );
}
