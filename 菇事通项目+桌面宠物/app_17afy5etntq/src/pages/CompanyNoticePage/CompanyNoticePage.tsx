/**
 * 通知管理页（原「企业通知」，2026-12-07 新增页面骨架，2026-12-08 补公告管理）
 * ------------------------------------------------------------------
 * 内容：
 *   1) 公告管理：新建 / 编辑 / 发布 / 下线 / 删除，保存到 `company_notices`（user 作用域，随备份同步）；
 *   2) 员工信息变更申请：手机号变更的审批 / 驳回 / 回滚。
 *
 * 权限：
 *   - 页面本身不裁剪（company_notice 对所有登录账号可见，只读浏览已发布公告）；
 *   - 公告编辑与手机号审批仅 lr_clerk / sp_clerk / admin / sub_admin / programmer 可用；
 *   - 审批范围：生产文员只看本部门，管理员看全部（后端校验）。
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Clock,
  Megaphone,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Undo2,
  User,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { confirmAction } from '@/components/ConfirmDialog';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useUserSession } from '@/hooks/useUserSession';
import { normalizeRole } from '@/services/rolePermissions';
import {
  fetchPhoneChangeRequests,
  reviewPhoneChange,
  rollbackPhoneChange,
  type PhoneChangeRequest,
} from '@/services/settingsService';
import {
  fetchActiveNotices,
  noticeApi,
  type ICompanyNotice,
} from '@/services/companyNotices';

const APPROVER_ROLES = new Set(['lr_clerk', 'sp_clerk', 'admin', 'sub_admin', 'programmer']);
const ADMIN_ROLES = new Set(['admin', 'sub_admin', 'programmer']);

function formatTime(value: string | null | undefined): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function targetRoleLabel(role: string): string {
  if (role === 'lr_clerk') return '鹿茸菇生产文员';
  if (role === 'sp_clerk') return '双孢菇生产文员';
  return role;
}

export default function CompanyNoticePage() {
  const user = useUserSession();
  const role = normalizeRole(user?.role || '');
  const canApprove = APPROVER_ROLES.has(role);
  const isAdmin = ADMIN_ROLES.has(role);

  const [status, setStatus] = useState<'pending' | 'all'>('pending');
  const [list, setList] = useState<PhoneChangeRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actingId, setActingId] = useState<number | null>(null);

  const [rejectTarget, setRejectTarget] = useState<PhoneChangeRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // ===== 公告管理（2026-12-08 新增，数据存服务端）=====
  const [notices, setNotices] = useState<ICompanyNotice[]>([]);
  const [noticeLoading, setNoticeLoading] = useState(false);
  const [noticeError, setNoticeError] = useState('');
  const [noticeOpen, setNoticeOpen] = useState(false);
  /** 正在编辑的公告 id（空串 = 新建） */
  const [editingId, setEditingId] = useState('');
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeContent, setNoticeContent] = useState('');
  const [noticeSaving, setNoticeSaving] = useState(false);

  const reloadNotices = useCallback(async () => {
    setNoticeLoading(true);
    setNoticeError('');
    try {
      // 有管理权限的看全部（含草稿），只读账号看已发布（公开接口）
      const data = canApprove ? await noticeApi.list() : await fetchActiveNotices();
      setNotices(data);
    } catch (err) {
      setNoticeError(err instanceof Error ? err.message : '公告加载失败');
    } finally {
      setNoticeLoading(false);
    }
  }, [canApprove]);

  useEffect(() => {
    void reloadNotices();
  }, [reloadNotices]);

  const openNewNotice = () => {
    setEditingId('');
    setNoticeTitle('');
    setNoticeContent('');
    setNoticeOpen(true);
  };

  const openEditNotice = (notice: ICompanyNotice) => {
    setEditingId(notice.id);
    setNoticeTitle(notice.title);
    setNoticeContent(notice.content);
    setNoticeOpen(true);
  };

  /** 保存草稿（发布由列表上的「发布」按钮触发） */
  const saveNoticeDraft = async () => {
    if (!noticeTitle.trim() && !noticeContent.trim()) {
      toast.error('请填写公告标题或内容');
      return;
    }
    setNoticeSaving(true);
    try {
      await noticeApi.save({
        id: editingId || undefined,
        title: noticeTitle.trim(),
        content: noticeContent,
      });
      setNoticeOpen(false);
      await reloadNotices();
      toast.success('公告已保存为草稿');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '公告保存失败');
    } finally {
      setNoticeSaving(false);
    }
  };

  const toggleNoticePublish = async (notice: ICompanyNotice) => {
    const publish = notice.status !== 'published';
    try {
      if (publish) await noticeApi.publish(notice.id);
      else await noticeApi.unpublish(notice.id);
      await reloadNotices();
      toast.success(publish ? '公告已发布，手机端将显示条幅' : '公告已下线');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败');
    }
  };

  const deleteNotice = async (notice: ICompanyNotice) => {
    const ok = await confirmAction({
      title: '删除公告',
      description: `确定删除公告「${notice.title || '未命名公告'}」？删除后手机端 / 小程序顶部条幅将不再显示。`,
      impact: '删除后不可恢复',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await noticeApi.remove(notice.id);
      await reloadNotices();
      toast.success('公告已删除');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const load = useCallback(async () => {
    if (!canApprove) return;
    setLoading(true);
    setError('');
    try {
      const data = await fetchPhoneChangeRequests(status);
      setList(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [canApprove, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleApprove = async (item: PhoneChangeRequest) => {
    setActingId(item.id);
    try {
      await reviewPhoneChange(item.id, 'approve');
      toast.success(`已通过：${item.employee_name || item.display_name || item.username}`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '审批失败');
    } finally {
      setActingId(null);
    }
  };

  const handleReject = async () => {
    if (!rejectTarget) return;
    setActingId(rejectTarget.id);
    try {
      await reviewPhoneChange(rejectTarget.id, 'reject', rejectReason.trim() || undefined);
      toast.success('已驳回');
      setRejectTarget(null);
      setRejectReason('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '驳回失败');
    } finally {
      setActingId(null);
    }
  };

  const handleRollback = async (item: PhoneChangeRequest) => {
    const ok = await confirmAction({
      title: '回滚手机号变更',
      description: '确定回滚这条手机号变更？将恢复变更前的手机号并追加一条旧数据快照。',
      confirmText: '回滚',
    });
    if (!ok) return;
    setActingId(item.id);
    try {
      await rollbackPhoneChange(item.id);
      toast.success('已回滚');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '回滚失败');
    } finally {
      setActingId(null);
    }
  };

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      <PageHeader
        title="通知管理"
        subtitle="员工信息变更审批 · 公告编辑与发布"
        icon={<Megaphone className="size-5" />}
        tone="indigo"
      />

      <div className="flex-1 overflow-auto p-6">
        <div className="mx-auto max-w-5xl space-y-5">
          <section className="rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2">
                <Megaphone className="size-4 text-primary" />
                <h2 className="text-sm font-semibold">公告管理</h2>
                <span className="text-xs text-muted-foreground">
                  发布后手机端 / 小程序顶部条幅同步显示
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => void reloadNotices()} disabled={noticeLoading}>
                  <RefreshCw className={`size-3.5 mr-1 ${noticeLoading ? 'animate-spin' : ''}`} />
                  刷新
                </Button>
                {canApprove && (
                  <Button size="sm" onClick={openNewNotice}>
                    <Plus className="size-3.5 mr-1" /> 新建公告
                  </Button>
                )}
              </div>
            </div>

            {noticeError && (
              <div className="mb-3 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {noticeError}
              </div>
            )}

            {notices.length === 0 ? (
              <div className="rounded-lg border border-border bg-muted/30 px-4 py-8 text-center text-xs text-muted-foreground">
                {noticeLoading ? '正在读取公告…' : '暂无公告，点右上角「新建公告」开始编辑'}
              </div>
            ) : (
              <div className="space-y-3">
                {notices.map((notice) => (
                  <div key={notice.id} className="rounded-lg border border-border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-2xs px-2 py-0.5 rounded-full ${
                              notice.status === 'published'
                                ? 'bg-success/15 text-success'
                                : 'bg-warning/15 text-warning'
                            }`}
                          >
                            {notice.status === 'published' ? '已发布' : '草稿'}
                          </span>
                          <span className="text-sm font-semibold truncate">
                            {notice.title || '未命名公告'}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground whitespace-pre-wrap line-clamp-3">
                          {notice.content || '（暂无内容）'}
                        </p>
                        <div className="text-2xs text-muted-foreground">
                          {notice.author ? `${notice.author} · ` : ''}
                          更新于 {formatTime(notice.updatedAt)}
                          {notice.status === 'published' && notice.publishedAt
                            ? ` · 发布于 ${formatTime(notice.publishedAt)}`
                            : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {canApprove && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => openEditNotice(notice)}>
                              <Pencil className="size-3.5 mr-1" /> 编辑
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => toggleNoticePublish(notice)}>
                              {notice.status === 'published' ? (
                                <>
                                  <Undo2 className="size-3.5 mr-1" /> 下线
                                </>
                              ) : (
                                <>
                                  <Send className="size-3.5 mr-1" /> 发布
                                </>
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="text-destructive hover:text-destructive"
                              onClick={() => deleteNotice(notice)}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {canApprove && (
            <section className="rounded-xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2">
                  <Clock className="size-4 text-primary" />
                  <h2 className="text-sm font-semibold">员工信息变更申请（手机号）</h2>
                  <span className="text-xs text-muted-foreground">
                    {isAdmin ? '管理员可见全部' : '仅本部门'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center rounded-lg border border-border bg-background p-0.5">
                    {(['pending', 'all'] as const).map((key) => (
                      <button
                        key={key}
                        onClick={() => setStatus(key)}
                        className={`px-3 py-1 text-xs rounded-md transition-colors ${
                          status === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {key === 'pending' ? '待审批' : '全部'}
                      </button>
                    ))}
                  </div>
                  <Button variant="outline" size="sm" onClick={load} disabled={loading}>
                    <RefreshCw className={`size-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} />
                    刷新
                  </Button>
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {error}
                </div>
              )}

              {!error && !loading && list.length === 0 && (
                <div className="rounded-lg border border-border bg-muted/30 px-4 py-8 text-center text-xs text-muted-foreground">
                  暂无{status === 'pending' ? '待审批' : ''}手机号变更申请
                </div>
              )}

              <div className="space-y-3">
                {list.map((item) => {
                  const busy = actingId === item.id;
                  const unsupported = item.target_role === 'sp_clerk' || item.target_data_type === 'bsm_employees';
                  return (
                    <div key={item.id} className="rounded-lg border border-border p-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 text-sm font-medium">
                            <User className="size-3.5 text-muted-foreground" />
                            {item.employee_name || item.display_name || item.username}
                            <span className="text-xs font-normal text-muted-foreground">
                              {item.username}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <Building2 className="size-3.5" />
                              {item.department || '未识别部门'}
                            </span>
                            <span>提交：{formatTime(item.requested_at)}</span>
                            <span>审批人：{targetRoleLabel(item.target_role)}</span>
                          </div>
                          <div className="text-sm">
                            <span className="text-muted-foreground">{item.old_phone || '未绑定'}</span>
                            <span className="mx-2 text-muted-foreground">→</span>
                            <span className="font-semibold">{item.new_phone}</span>
                          </div>
                          {item.status === 'rejected' && item.reject_reason && (
                            <div className="text-xs text-destructive">驳回原因：{item.reject_reason}</div>
                          )}
                          {unsupported && (
                            <div className="text-xs text-warning">
                              双孢菇生产部暂不支持手机号变更写回；可驳回清理该申请。
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          {item.status === 'pending' && (
                            <>
                              {unsupported ? (
                                <Button size="sm" variant="outline" disabled>
                                  暂不支持
                                </Button>
                              ) : (
                                <Button size="sm" onClick={() => handleApprove(item)} disabled={busy}>
                                  <Check className="size-3.5 mr-1" />
                                  通过
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => { setRejectTarget(item); setRejectReason(''); }}
                                disabled={busy}
                              >
                                <X className="size-3.5 mr-1" />
                                驳回
                              </Button>
                            </>
                          )}
                          {item.status !== 'pending' && (
                            <span className="text-xs text-muted-foreground">
                              {item.status === 'approved' ? '已通过' : item.status === 'rejected' ? '已驳回' : '已回滚'}
                            </span>
                          )}
                          {isAdmin && item.status === 'approved' && (
                            <Button size="sm" variant="outline" onClick={() => handleRollback(item)} disabled={busy}>
                              回滚
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* 公告编辑弹窗（2026-12-08） */}
      <Dialog open={noticeOpen} onOpenChange={(open) => { if (!open) setNoticeOpen(false); }}>
        <DialogContent className="max-w-[720px]">
          <DialogHeader>
            <DialogTitle>{editingId ? '编辑公告' : '新建公告'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs">公告标题</Label>
              <Input
                value={noticeTitle}
                onChange={(e) => setNoticeTitle(e.target.value)}
                placeholder="例如：12 月排班调整通知"
                maxLength={120}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">公告内容</Label>
              <textarea
                value={noticeContent}
                onChange={(e) => setNoticeContent(e.target.value)}
                placeholder="填写公告正文（可分段）"
                rows={10}
                className="w-full rounded-md border border-border bg-card p-3 text-sm text-foreground resize-y"
              />
            </div>
            <p className="text-2xs text-muted-foreground">
              保存后默认为草稿，需在列表点「发布」才会标记为已发布。
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNoticeOpen(false)}>取消</Button>
            <Button onClick={saveNoticeDraft} disabled={noticeSaving}>
              {noticeSaving ? '保存中…' : '保存草稿'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectTarget !== null} onOpenChange={(open) => { if (!open) setRejectTarget(null); }}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>驳回手机号变更</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <p className="text-xs text-muted-foreground">
              {rejectTarget?.employee_name || rejectTarget?.display_name}：{rejectTarget?.old_phone || '未绑定'} → {rejectTarget?.new_phone}
            </p>
            <Label className="text-xs">驳回原因（可选）</Label>
            <Input
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="例如：手机号与本人不符"
              maxLength={255}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)}>取消</Button>
            <Button onClick={handleReject} disabled={actingId === rejectTarget?.id}>确认驳回</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
