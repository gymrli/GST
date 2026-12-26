/**
 * 意见箱页（2026-11-26 新增）
 * ------------------------------------------------------------------
 * 位于「生产监测」组下方，收取三端（手机端 / 客户端 / 网页端）投递的投诉建议。
 *
 * 权限：文员（lr_clerk）及以上角色可查阅处理（后端 isOpinionReader 校验），
 * 前端不做角色硬编码拦截，仅负责展示后端返回数据；无权限时后端返回 403，页面提示。
 *
 * 匿名规则（2026-12-07）：匿名投递只保留内容与附件，后端不返回姓名/工号/部门/岗位；
 * 文员在任意设备登录都能看到全部匿名记录，但看不到身份字段，故本页不做额外隐藏。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Inbox, RefreshCw, Search, MessageSquare, Phone, Calendar, User, Building2, Tag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  opinionApi,
  attachmentUrl,
  SOURCE_LABEL,
  STATUS_LABEL,
  type OpinionMessage,
  type OpinionSource,
  type OpinionStatus,
} from '@/services/opinionBox';

const STATUS_TABS: { key: OpinionStatus | ''; label: string }[] = [
  { key: '', label: '全部' },
  { key: 'new', label: '待处理' },
  { key: 'read', label: '已查看' },
  { key: 'processing', label: '处理中' },
  { key: 'closed', label: '已办结' },
];

const STATUS_BADGE_CLASS: Record<OpinionStatus, string> = {
  new: 'bg-destructive/15 text-destructive',
  read: 'bg-warning/15 text-warning',
  processing: 'bg-info/15 text-info',
  closed: 'bg-success/15 text-success',
};

const SOURCE_BADGE_CLASS: Record<OpinionSource, string> = {
  mobile: 'bg-primary/15 text-primary',
  desktop: 'bg-info/15 text-info',
  web: 'bg-muted text-foreground/85',
};

function formatTime(s: string | null): string {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function OpinionBoxPage() {
  const [status, setStatus] = useState<OpinionStatus | ''>('');
  const [source, setSource] = useState<OpinionSource | ''>('');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState<OpinionMessage[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<{ new: number; read: number; processing: number; closed: number; total: number }>({
    new: 0, read: 0, processing: 0, closed: 0, total: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<OpinionMessage | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyNote, setReplyNote] = useState('');
  const [saving, setSaving] = useState(false);

  const pageSize = 20;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await opinionApi.list({ status, source, keyword, page, pageSize });
      setList(res.list);
      setTotal(res.total);
    } catch (e: any) {
      setError(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [status, source, keyword, page]);

  const loadStats = useCallback(async () => {
    try {
      const res = await opinionApi.stats();
      setStats(res.stats);
    } catch { /* 统计失败不阻塞主流程 */ }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadStats(); }, [loadStats]);

  // 筛选变化时回到第 1 页
  const changeStatus = (s: OpinionStatus | '') => { setStatus(s); setPage(1); };
  const changeSource = (s: OpinionSource | '') => { setSource(s); setPage(1); };

  const openDetail = async (id: number) => {
    try {
      const d = await opinionApi.detail(id);
      setDetail(d);
      setDetailOpen(true);
      setReplyNote(d.handleNote || '');
    } catch (e: any) {
      toast.error(e?.message || '加载详情失败');
    }
  };

  const submitReply = async () => {
    if (!detail) return;
    if (!replyNote.trim()) { toast.error('请填写处理备注'); return; }
    setSaving(true);
    try {
      await opinionApi.reply(detail.id, replyNote.trim());
      toast.success('已提交处理备注');
      setReplyOpen(false);
      setDetailOpen(false);
      load();
      loadStats();
    } catch (e: any) {
      toast.error(e?.message || '提交失败');
    } finally {
      setSaving(false);
    }
  };

  const changeDetailStatus = async (id: number, s: OpinionStatus) => {
    try {
      await opinionApi.updateStatus(id, s);
      toast.success(`已标记为「${STATUS_LABEL[s]}」`);
      setDetailOpen(false);
      load();
      loadStats();
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const statCards = useMemo(() => [
    { label: '待处理', value: stats.new, cls: 'text-destructive' },
    { label: '已查看', value: stats.read, cls: 'text-warning' },
    { label: '处理中', value: stats.processing, cls: 'text-info' },
    { label: '已办结', value: stats.closed, cls: 'text-success' },
  ], [stats]);

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      {/* 页头 */}
      <PageHeader
        title="意见箱"
        subtitle="收取手机端、客户端、网页端投递的投诉建议"
        icon={<Inbox className="size-5" />}
        tone="brand"
      />

      <div className="flex-1 overflow-auto p-6">
        {/* 统计卡片 */}
        <div className="grid grid-cols-4 gap-4 mb-5">
          {statCards.map((c) => (
            <div key={c.label} className="rounded-lg border border-border bg-card p-4">
              <div className="text-xs text-muted-foreground">{c.label}</div>
              <div className={`text-2xl font-bold mt-1 ${c.cls}`}>{c.value}</div>
            </div>
          ))}
        </div>

        {/* 筛选栏 */}
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <div className="flex items-center gap-1 rounded-lg border border-border bg-card p-1">
            {STATUS_TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => changeStatus(t.key)}
                className={`px-3 py-1.5 text-sm rounded-md transition-colors ${
                  status === t.key ? 'bg-primary text-primary-foreground font-medium' : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <select
            value={source}
            onChange={(e) => changeSource(e.target.value as OpinionSource | '')}
            className="h-9 rounded-md border border-border bg-card px-3 text-sm text-foreground"
          >
            <option value="">全部来源</option>
            <option value="mobile">手机端</option>
            <option value="desktop">客户端</option>
            <option value="web">网页端</option>
          </select>

          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { setPage(1); load(); } }}
              placeholder="搜索内容 / 姓名 / 工号"
              className="pl-8 w-60"
            />
          </div>

          <Button variant="outline" size="sm" onClick={() => { load(); loadStats(); }}>
            <RefreshCw className="size-4 mr-1" /> 刷新
          </Button>
        </div>

        {/* 列表 */}
        {error ? (
          <div className="rounded-lg border border-destructive/25 bg-destructive/10 p-6 text-center text-destructive text-sm">
            {error}
            {error.includes('无权') || error.includes('403') ? '（当前账号无意见箱查阅权限）' : ''}
          </div>
        ) : loading ? (
          <div className="text-center py-16 text-muted-foreground text-sm">加载中...</div>
        ) : list.length === 0 ? (
          <div className="rounded-lg border border-border bg-card py-16 text-center text-muted-foreground text-sm">
            暂无意见箱记录
          </div>
        ) : (
          <div className="space-y-3">
            {list.map((m) => (
              <div
                key={m.id}
                onClick={() => openDetail(m.id)}
                className="rounded-lg border border-border bg-card p-4 cursor-pointer hover:border-primary/40 hover:shadow-sm transition-all"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-xs px-2 py-0.5 rounded-full ${SOURCE_BADGE_CLASS[m.source]}`}>
                      {SOURCE_LABEL[m.source]}
                    </span>
                    <span className={`text-xs px-2 py-0.5 rounded-full ${STATUS_BADGE_CLASS[m.status]}`}>
                      {STATUS_LABEL[m.status]}
                    </span>
                    {m.anonymous && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">投递时选匿名</span>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground shrink-0">{formatTime(m.createdAt)}</span>
                </div>

                <div className="mt-2 flex items-center gap-2 text-sm">
                  <User className="size-3.5 text-muted-foreground" />
                  <span className="font-medium text-foreground">{m.name || '—'}</span>
                  {m.empId && <span className="text-xs text-muted-foreground">工号 {m.empId}</span>}
                  {m.dept && (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Building2 className="size-3" /> {m.dept}
                    </span>
                  )}
                </div>

                <p className="mt-2 text-sm text-foreground/90 line-clamp-2 whitespace-pre-wrap">{m.content}</p>

                <div className="mt-2 flex items-center gap-4 text-xs text-muted-foreground">
                  {m.images.length > 0 && <span>📷 {m.images.length} 张图片</span>}
                  {m.files.length > 0 && <span>📎 {m.files.length} 个文件</span>}
                  {m.contact && (
                    <span className="flex items-center gap-1"><Phone className="size-3" /> {m.contact}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 分页 */}
        {total > pageSize && (
          <div className="flex items-center justify-between mt-4 text-sm text-muted-foreground">
            <span>共 {total} 条</span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
              <span>{page} / {totalPages}</span>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>下一页</Button>
            </div>
          </div>
        )}
      </div>

      {/* 详情弹窗 */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="max-w-[720px] max-h-[85vh] overflow-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MessageSquare className="size-5" /> 意见详情
            </DialogTitle>
          </DialogHeader>

          {detail && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`text-xs px-2 py-0.5 rounded-full ${SOURCE_BADGE_CLASS[detail.source]}`}>
                  {SOURCE_LABEL[detail.source]}
                </span>
                <span className={`text-xs px-2 py-0.5 rounded-full ${STATUS_BADGE_CLASS[detail.status]}`}>
                  {STATUS_LABEL[detail.status]}
                </span>
                {detail.anonymous && <span className="text-xs text-muted-foreground">（匿名投递，不显示身份信息）</span>}
              </div>

              <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-1.5 text-sm">
                <div className="flex items-center gap-2">
                  <User className="size-4 text-muted-foreground" />
                  <span className="font-medium">{detail.name || '—'}</span>
                  {detail.empId && <span className="text-muted-foreground">工号 {detail.empId}</span>}
                  {detail.position && (
                    <span className="flex items-center gap-1 text-muted-foreground"><Tag className="size-3" /> {detail.position}</span>
                  )}
                </div>
                {detail.dept && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Building2 className="size-4" /> {detail.dept}
                  </div>
                )}
                {detail.contact && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Phone className="size-4" /> {detail.contact}
                  </div>
                )}
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Calendar className="size-4" /> {formatTime(detail.createdAt)}
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-muted-foreground mb-1.5">内容</div>
                <p className="text-sm whitespace-pre-wrap rounded-lg border border-border bg-card p-3">{detail.content}</p>
              </div>

              {detail.images.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1.5">图片（{detail.images.length}）</div>
                  <div className="flex flex-wrap gap-2">
                    {detail.images.map((img) => (
                      <a key={img.name} href={attachmentUrl(img.name)} target="_blank" rel="noreferrer">
                        <img src={attachmentUrl(img.name)} alt={img.original || img.name} className="h-24 w-24 object-cover rounded-md border border-border" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {detail.files.length > 0 && (
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1.5">附件（{detail.files.length}）</div>
                  <div className="space-y-1">
                    {detail.files.map((f) => (
                      <a key={f.name} href={attachmentUrl(f.name)} target="_blank" rel="noreferrer"
                        className="flex items-center gap-2 text-sm text-primary hover:underline">
                        📎 {f.original || f.name}
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {detail.handleNote && (
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1.5">
                    处理备注{detail.handledBy ? `（${detail.handledBy}）` : ''}
                  </div>
                  <p className="text-sm whitespace-pre-wrap rounded-lg border border-border bg-muted/40 p-3">{detail.handleNote}</p>
                </div>
              )}

              <div className="flex items-center gap-2 pt-2 border-t border-border">
                {detail.status !== 'processing' && (
                  <Button size="sm" variant="outline" onClick={() => changeDetailStatus(detail.id, 'processing')}>标记处理中</Button>
                )}
                {detail.status !== 'closed' && (
                  <Button size="sm" variant="outline" onClick={() => changeDetailStatus(detail.id, 'closed')}>标记已办结</Button>
                )}
                <Button size="sm" onClick={() => setReplyOpen(true)}>填写处理备注</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 处理备注弹窗 */}
      <Dialog open={replyOpen} onOpenChange={setReplyOpen}>
        <DialogContent className="max-w-[720px]">
          <DialogHeader>
            <DialogTitle>填写处理备注</DialogTitle>
          </DialogHeader>
          <textarea
            value={replyNote}
            onChange={(e) => setReplyNote(e.target.value)}
            placeholder="填写处理情况说明（不超过 2000 字）"
            rows={6}
            className="w-full rounded-md border border-border bg-card p-3 text-sm text-foreground resize-none"
          />
          <div className="flex justify-end gap-2 mt-3">
            <Button variant="ghost" onClick={() => setReplyOpen(false)}>取消</Button>
            <Button onClick={submitReply} disabled={saving}>{saving ? '提交中...' : '提交'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
