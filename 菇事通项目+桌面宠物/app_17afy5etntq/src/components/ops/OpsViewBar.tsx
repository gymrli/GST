/**
 * 程序运维 · 只读查看指定用户数据（顶部操作条）（2026-12-20 新增）
 * 链路：登录【程序运维】→ 每个大模块顶部 → 单选用户名称 → 点击「获取数据」
 */
import { useEffect, useState } from 'react';
import { Eye, LogOut, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { fetchOpsUsers, type OpsUserItem } from '@/services/opsApi';
import { getOpsViewTarget, isOpsViewActive, isProgrammerAccount } from '@/services/opsView';
import { exitOpsView, loadOpsViewUser } from '@/services/opsDataViewer';

export default function OpsViewBar() {
  const [isProgrammer] = useState(() => isProgrammerAccount());
  const [active, setActive] = useState(() => isOpsViewActive());
  const [targetName, setTargetName] = useState(() => getOpsViewTarget()?.displayName || '');
  const [users, setUsers] = useState<OpsUserItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>(() => {
    const t = getOpsViewTarget();
    return t ? String(t.userId) : '';
  });
  const [usersLoading, setUsersLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState('');

  useEffect(() => {
    if (!isProgrammer && !active) return;
    let cancelled = false;
    setUsersLoading(true);
    fetchOpsUsers()
      .then((list) => {
        if (cancelled) return;
        // 隐藏受保护的「程序运维」本人，避免自己查看自己
        setUsers(list.filter((u) => u.role !== 'programmer' && u.username !== '程序运维'));
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : '获取用户列表失败';
        toast.error(msg);
      })
      .finally(() => {
        if (!cancelled) setUsersLoading(false);
      });
    return () => { cancelled = true; };
  }, [isProgrammer, active]);

  if (!isProgrammer && !active) return null;

  const handleFetch = async () => {
    if (loading) return;
    const user = users.find((u) => String(u.id) === selectedId);
    if (!user) {
      toast.error('请先单选一个用户名称');
      return;
    }
    if (active && targetName && getOpsViewTarget()?.userId === user.id) {
      toast.info(`当前已经在查看「${user.displayName}」的数据`);
      return;
    }
    setLoading(true);
    setLoadingMsg(`正在获取 ${user.displayName} 的数据...`);
    try {
      const res = await loadOpsViewUser(
        { userId: user.id, username: user.username, displayName: user.displayName },
        (msg) => setLoadingMsg(msg),
      );
      toast.success(`已加载「${user.displayName}」的数据（${res.restoredCount} 项，只读查看）`);
      window.setTimeout(() => window.location.reload(), 450);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '获取数据失败';
      toast.error(msg);
      setLoading(false);
      setLoadingMsg('');
    }
  };

  const handleExit = async () => {
    if (loading) return;
    setLoading(true);
    setLoadingMsg('正在退出只读查看...');
    try {
      await exitOpsView();
      toast.success('已退出只读查看，正在回到本人数据');
      window.setTimeout(() => window.location.reload(), 450);
    } catch {
      setLoading(false);
      setLoadingMsg('');
      window.location.reload();
    }
  };

  return (
    <div
      className="border-b border-border bg-card/95 px-4 py-2 flex flex-wrap items-center gap-2 text-sm shrink-0"
      /* 本操作条是只读查看的「控制台」，其中的「获取数据 / 退出查看」必须保持可点 */
      data-ro-allow="1"
    >
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
        <Eye className="size-4 text-primary" />
        程序运维 · 只读查看
      </span>

      <div className="flex items-center gap-1.5">
        <label className="text-muted-foreground" htmlFor="ops-view-user-select">选择用户：</label>
        <select
          id="ops-view-user-select"
          className="h-8 min-w-[200px] rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          disabled={loading || usersLoading}
        >
          <option value="">{usersLoading ? '正在加载用户列表...' : '请选择用户'}</option>
          {users.map((u) => (
            <option key={u.id} value={String(u.id)}>
              {u.displayName}{u.username && u.username !== u.displayName ? `（${u.username}）` : ''}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="h-8 px-3 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60 inline-flex items-center gap-1.5"
          onClick={handleFetch}
          disabled={loading || usersLoading || !selectedId}
        >
          {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          获取数据
        </button>
      </div>

      {active && (
        <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-amber-700 dark:text-amber-400">
          <span>
            只读查看中：{targetName || '指定用户'}
            （全部模块只读可见；新增 / 编辑 / 删除 / 导入 / 上传 / 一键生成 / 保存 已禁用，不会改动对方数据）
          </span>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded border border-amber-500/40 px-2 py-0.5 text-xs hover:bg-amber-500/15 disabled:opacity-60"
            onClick={handleExit}
            disabled={loading}
          >
            <LogOut className="size-3" />
            退出查看
          </button>
        </div>
      )}

      {loadingMsg && (
        <span className="text-xs text-muted-foreground">{loadingMsg}</span>
      )}
    </div>
  );
}
