/**
 * 全量备份弹窗（指定账户【李远灿】）（2026-12-20 新增）
 * 一个用户一个备份文件夹，每点击一次备份生成一个只有菇事通能解码的备份包
 */
import { useEffect, useRef, useState } from 'react';
import { Archive, FolderOpen, Loader2, ShieldCheck, X } from 'lucide-react';
import { toast } from 'sonner';
import { useDialogDrag } from '@/hooks/useDialogDrag';
import {
  buildUserFullBackupPackage,
  encryptFullBackupPackage,
  fetchFullBackupUsers,
  getDefaultBackupRootFolder,
  pickBackupRootFolder,
  userBackupFolderName,
  writeUserBackupFile,
  type FullBackupUser,
} from '@/services/fullBackup';

interface FullBackupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface BackupResultItem {
  userId: number;
  name: string;
  ok: boolean;
  filePath?: string;
  recordCount?: number;
  message?: string;
}

/** 侧边栏入口（仅【李远灿】显示） */
export function FullBackupSidebarEntry({ collapsed, onOpen }: { collapsed: boolean; onOpen: () => void }) {
  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onOpen}
        className="flex h-9 w-full items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        title="全量备份（仅李远灿）"
        aria-label="全量备份"
      >
        <ShieldCheck className="size-4" />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
      title="全量备份（仅李远灿）"
    >
      <ShieldCheck className="size-4 shrink-0" />
      <span className="truncate">全量备份</span>
    </button>
  );
}

export default function FullBackupDialog({ open, onOpenChange }: FullBackupDialogProps) {
  const dragRef = useDialogDrag<HTMLDivElement>();
  const [rootFolder, setRootFolder] = useState('');
  const [users, setUsers] = useState<FullBackupUser[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');
  const [running, setRunning] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [results, setResults] = useState<BackupResultItem[]>([]);
  const runningRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setUsersError('');
    setResults([]);
    setProgressText('');
    setUsersLoading(true);
    Promise.all([
      getDefaultBackupRootFolder().catch(() => ''),
      fetchFullBackupUsers().catch((err) => {
        if (!cancelled) setUsersError(err instanceof Error ? err.message : '获取用户列表失败');
        return [] as FullBackupUser[];
      }),
    ]).then(([folder, list]) => {
      if (cancelled) return;
      setRootFolder((prev) => prev || folder);
      setUsers(list.filter((u) => u.role !== 'programmer' && u.username !== '程序运维'));
      setUsersLoading(false);
    });
    return () => { cancelled = true; };
  }, [open]);

  if (!open) return null;

  const handlePickFolder = async () => {
    try {
      const res = await pickBackupRootFolder(rootFolder || undefined);
      if (!res.canceled && res.folderPath) {
        setRootFolder(res.folderPath);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '选择文件夹失败');
    }
  };

  const handleStartBackup = async () => {
    if (runningRef.current) return;
    if (!rootFolder.trim()) {
      toast.error('请先选择或填写备份主文件夹');
      return;
    }
    if (users.length === 0) {
      toast.error('没有可备份的用户');
      return;
    }
    runningRef.current = true;
    setRunning(true);
    setResults([]);
    const allResults: BackupResultItem[] = [];
    try {
      for (let i = 0; i < users.length; i++) {
        const user = users[i];
        const label = user.displayName || user.username || `用户${user.id}`;
        setProgressText(`正在备份（${i + 1}/${users.length}）：${label}`);
        try {
          const { pkg, recordCount } = await buildUserFullBackupPackage(user, '李远灿');
          const bytes = await encryptFullBackupPackage(pkg);
          const { filePath } = await writeUserBackupFile(rootFolder.trim(), user, bytes, new Date());
          allResults.push({ userId: user.id, name: label, ok: true, filePath, recordCount });
        } catch (err) {
          allResults.push({
            userId: user.id,
            name: label,
            ok: false,
            message: err instanceof Error ? err.message : '备份失败',
          });
        }
        setResults([...allResults]);
      }
      const okCount = allResults.filter((r) => r.ok).length;
      toast.success(`备份完成：成功 ${okCount} 个，失败 ${allResults.length - okCount} 个`);
    } finally {
      runningRef.current = false;
      setRunning(false);
      setProgressText('');
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50">
      <div
        ref={dragRef}
        className="w-[92%] max-w-xl bg-card rounded-lg border border-border shadow-xl p-6 space-y-4 max-h-[88vh] overflow-y-auto"
      >
        <div data-slot="dialog-header" className="flex items-center justify-between cursor-move select-none">
          <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <Archive className="size-5 text-primary" />
            全量备份
          </h3>
          <button
            onClick={() => { if (!running) onOpenChange(false); }}
            className="text-muted-foreground hover:text-foreground disabled:opacity-50"
            title="关闭"
            disabled={running}
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="rounded-md border border-primary/25 bg-primary/5 p-3 text-xs leading-relaxed text-muted-foreground space-y-1">
          <p className="text-foreground font-medium">仅【李远灿】账户可用</p>
          <p>备份包使用菇事通专属密钥加密，<span className="text-foreground font-medium">只有本程序能够解码</span>。</p>
          <p>一个用户一个备份文件夹，每点击一次备份生成一个备份包，自动保存到对应用户的备份文件夹中。</p>
        </div>

        {/* 主文件夹 */}
        <div className="space-y-1.5">
          <label className="text-sm font-medium text-foreground">备份主文件夹</label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={rootFolder}
              onChange={(e) => setRootFolder(e.target.value)}
              disabled={running}
              placeholder="请选择本地文件夹"
              className="flex-1 h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
            />
            <button
              type="button"
              onClick={handlePickFolder}
              disabled={running}
              className="h-9 px-3 rounded-md border border-input bg-background text-sm text-foreground hover:bg-muted disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <FolderOpen className="size-4" />
              选择文件夹
            </button>
          </div>
          <p className="text-xs text-muted-foreground">
            每个用户会在该主文件夹下自动建立独立子文件夹（如：{users[0] ? userBackupFolderName(users[0]) : '用户名_用户ID'}）。
          </p>
        </div>

        {/* 用户列表 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-foreground">备份用户（共 {users.length} 人）</span>
            {usersLoading && <span className="text-xs text-muted-foreground inline-flex items-center gap-1"><Loader2 className="size-3 animate-spin" />正在加载...</span>}
          </div>
          {usersError && (
            <div className="p-2.5 rounded-md border border-destructive/25 bg-destructive/10 text-destructive text-xs break-words">
              {usersError}
            </div>
          )}
          <div className="max-h-40 overflow-y-auto rounded-md border border-border divide-y divide-border">
            {users.length === 0 && !usersLoading && !usersError && (
              <div className="p-3 text-xs text-muted-foreground">暂无用户</div>
            )}
            {users.map((u) => {
              const result = results.find((r) => r.userId === u.id);
              return (
                <div key={u.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                  <span className="truncate text-foreground">
                    {u.displayName || u.username}
                    {u.username && u.username !== u.displayName ? `（${u.username}）` : ''}
                  </span>
                  <span className={result ? (result.ok ? 'text-emerald-600' : 'text-destructive') : 'text-muted-foreground'}>
                    {result
                      ? result.ok
                        ? `已备份（${result.recordCount ?? 0} 项）`
                        : `失败：${result.message || '未知错误'}`
                      : userBackupFolderName(u)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 进度与结果 */}
        {progressText && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {progressText}
          </div>
        )}
        {results.length > 0 && !running && (
          <div className="rounded-md border border-border bg-muted/30 p-3 text-xs space-y-1 max-h-40 overflow-y-auto">
            {results.map((r) => (
              <div key={r.userId} className="break-all">
                <span className={r.ok ? 'text-emerald-600' : 'text-destructive'}>
                  {r.ok ? '✓' : '✗'} {r.name}
                </span>
                {r.ok ? ` → ${r.filePath || ''}` : `：${r.message || '失败'}`}
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={running}
            className="h-9 px-4 rounded-md border border-input bg-background text-sm text-foreground hover:bg-muted disabled:opacity-60"
          >
            关闭
          </button>
          <button
            type="button"
            onClick={handleStartBackup}
            disabled={running || usersLoading || users.length === 0 || !rootFolder.trim()}
            className="h-9 px-4 rounded-md bg-primary text-primary-foreground text-sm hover:bg-primary/90 disabled:opacity-60 inline-flex items-center gap-1.5"
          >
            {running ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
            {running ? '正在备份...' : '开始备份全部用户'}
          </button>
        </div>
      </div>
    </div>
  );
}
