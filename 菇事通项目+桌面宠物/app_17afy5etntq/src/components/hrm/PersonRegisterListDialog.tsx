/**
 * 扫码登记记录（2026-10-18 新增，2026-10-18 增强）
 *
 * 展示「壹朵蘑菇入职登记表」扫码提交的记录（person_registrations），
 * 并支持把登记人员**一键转入意向人才库**。
 *
 * 数据流：
 *   手机扫码 → POST /api/public/register → MySQL person_registrations
 *   → 本弹窗/人才库页面拉取 → 写入本地人才库（hrm_talent_data）→ 标记 processed
 *
 * 弹窗打开期间每 15 秒自动刷新一次，外部扫码后无需手动点刷新。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { confirmAction } from '@/components/ConfirmDialog';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import {
  QrCode,
  Loader2,
  Check,
  Trash2,
  Phone,
  MapPin,
  IdCard,
  RefreshCw,
  UserPlus,
  Download,
  FileText,
} from 'lucide-react';
import PersonQrCode from '@/components/hrm/PersonQrCode';
import {
  fetchRegistrations,
  setRegistrationStatus,
  removeRegistration,
  importRegistrationsToTalents,
  downloadRegistrationResume,
  type RegisterItem,
} from '@/services/personRegisterService';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 转入人才库成功后回调（人才库页面用来刷新列表） */
  onImported?: () => void;
}

const STATUS_LABEL: Record<string, string> = {
  pending: '待处理',
  processed: '已处理',
  ignored: '已忽略',
};

/** 弹窗打开时的自动刷新间隔（毫秒） */
const AUTO_REFRESH_MS = 15_000;

export default function PersonRegisterListDialog({ open, onOpenChange, onImported }: Props) {
  const [items, setItems] = useState<RegisterItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [filter, setFilter] = useState<'all' | 'pending' | 'processed'>('all');
  /** 正在下载简历的记录 id */
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  /** 防止并发请求（自动刷新与手动刷新撞在一起） */
  const inFlightRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    if (!silent) setLoading(true);
    try {
      const list = await fetchRegistrations(filter, 200);
      setItems(list);
    } catch (e: any) {
      if (!silent) toast.error(`加载登记记录失败：${e.message || '网络错误'}`);
    } finally {
      inFlightRef.current = false;
      if (!silent) setLoading(false);
    }
  }, [filter]);

  // 打开时立即加载 + 每 15 秒静默刷新
  useEffect(() => {
    if (!open) return;
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load(true);
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [open, load]);

  /** 单条转入人才库 */
  const importOne = async (item: RegisterItem) => {
    setImporting(true);
    try {
      const result = importRegistrationsToTalents([item]);
      await setRegistrationStatus(item.id, 'processed').catch(() => undefined);
      if (result.added > 0) {
        toast.success(`「${item.name}」已加入意向人才库`);
        onImported?.();
      } else {
        toast.info(`「${item.name}」已在人才库/员工库中，已标记为已处理`);
      }
      await load(true);
    } catch (e: any) {
      toast.error(`转入失败：${e.message || '网络错误'}`);
    } finally {
      setImporting(false);
    }
  };

  /** 全部待处理转入人才库 */
  const importAll = async () => {
    const pending = items.filter((it) => it.status === 'pending');
    if (pending.length === 0) {
      toast.info('没有待处理的登记记录');
      return;
    }
    setImporting(true);
    try {
      const result = importRegistrationsToTalents(pending);
      await Promise.allSettled(pending.map((it) => setRegistrationStatus(it.id, 'processed')));
      if (result.added > 0) {
        toast.success(
          `已转入人才库 ${result.added} 人${result.skipped > 0 ? `，${result.skipped} 人已存在跳过` : ''}`
        );
        onImported?.();
      } else {
        toast.info(`没有新增：${result.skipped} 人已在人才库/员工库中`);
      }
      await load(true);
    } catch (e: any) {
      toast.error(`批量转入失败：${e.message || '网络错误'}`);
    } finally {
      setImporting(false);
    }
  };

  const updateStatus = async (id: number, status: 'pending' | 'processed' | 'ignored') => {
    try {
      await setRegistrationStatus(id, status);
      toast.success('状态已更新');
      load();
    } catch (e: any) {
      toast.error(`更新失败：${e.message || '网络错误'}`);
    }
  };

  /** 下载/查阅简历附件（2026-10-18） */
  const downloadResume = async (item: RegisterItem) => {
    setDownloadingId(item.id);
    try {
      await downloadRegistrationResume(item);
      toast.success(`已下载「${item.name}」的简历`);
    } catch (e: any) {
      toast.error(`简历下载失败：${e.message || '网络错误'}`);
    } finally {
      setDownloadingId(null);
    }
  };

  const remove = async (id: number) => {
    const ok = await confirmAction({
      title: '删除登记记录',
      description: '确定删除这条登记记录吗？',
      impact: '删除后不可恢复',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await removeRegistration(id);
      toast.success('已删除');
      load();
    } catch (e: any) {
      toast.error(`删除失败：${e.message || '网络错误'}`);
    }
  };

  const pendingCount = items.filter((it) => it.status === 'pending').length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[960px] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="size-4" /> 扫码登记
          </DialogTitle>
          <DialogDescription>
            任何人微信扫描下方二维码填写「壹朵蘑菇入职登记表」，提交后会自动进入意向人才库（已存在的人员自动跳过）。
          </DialogDescription>
        </DialogHeader>

        {/* 二维码 + 操作说明 */}
        <div className="flex items-center gap-4 rounded-lg border border-border bg-muted/20 p-3">
          <PersonQrCode size={112} />
          <div className="text-xs text-muted-foreground space-y-1">
            <p className="text-sm font-medium text-foreground">壹朵蘑菇入职登记表</p>
            <p>· 微信扫码即可填写，无需登录；</p>
            <p>· 填写姓名、年龄、电话，可上传 Word/PDF 简历；</p>
            <p>· 提交后本页 15 秒内自动出现记录，简历可点「简历」下载查阅；</p>
            <p>· 人才库页面也会自动同步（无需手动刷新）。</p>
            <Button
              size="sm"
              className="mt-1 h-7 text-xs gap-1"
              disabled={importing || pendingCount === 0}
              onClick={importAll}
            >
              {importing ? <Loader2 className="size-3.5 animate-spin" /> : <UserPlus className="size-3.5" />}
              全部转入人才库（{pendingCount}）
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {(['all', 'pending', 'processed'] as const).map((f) => (
            <Button
              key={f}
              size="sm"
              variant={filter === f ? 'default' : 'outline'}
              className="h-7 text-xs"
              onClick={() => setFilter(f)}
            >
              {f === 'all' ? '全部' : f === 'pending' ? '待处理' : '已处理'}
            </Button>
          ))}
          <div className="ml-auto text-xs text-muted-foreground">共 {items.length} 条</div>
          <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={() => load()} disabled={loading}>
            {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            刷新
          </Button>
        </div>

        <div className="rounded-md border border-border overflow-hidden">
          {loading && items.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">加载中...</div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">
              暂无登记记录，分享二维码后即可收到填写。
            </div>
          ) : (
            <div className="max-h-[400px] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/40 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">姓名</th>
                    <th className="px-3 py-2 text-left font-medium">年龄</th>
                    <th className="px-3 py-2 text-left font-medium">联系电话</th>
                    <th className="px-3 py-2 text-left font-medium">身份证 / 地址</th>
                    <th className="px-3 py-2 text-left font-medium">提交时间</th>
                    <th className="px-3 py-2 text-left font-medium">状态</th>
                    <th className="px-3 py-2 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it) => (
                    <tr key={it.id} className="border-t border-border/60 align-top">
                      <td className="px-3 py-2 font-medium">{it.name}</td>
                      <td className="px-3 py-2 text-muted-foreground">{it.age ?? '-'}</td>
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1">
                          <Phone className="size-3 text-muted-foreground" />
                          {it.phone}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground space-y-0.5">
                        {it.idCard && (
                          <div className="flex items-center gap-1">
                            <IdCard className="size-3" /> {it.idCard}
                          </div>
                        )}
                        {it.address && (
                          <div className="flex items-center gap-1">
                            <MapPin className="size-3" /> {it.address}
                          </div>
                        )}
                        {!it.idCard && !it.address && '-'}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                        {String(it.createdAt || '').replace('T', ' ').slice(0, 16)}
                      </td>
                      <td className="px-3 py-2">
                        <Badge
                          variant={it.status === 'pending' ? 'secondary' : 'outline'}
                          className="text-2xs"
                        >
                          {STATUS_LABEL[it.status] || it.status}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {it.hasResume ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-1.5 text-2xs gap-0.5"
                            title={it.resumeName || '下载简历'}
                            disabled={downloadingId === it.id}
                            onClick={() => downloadResume(it)}
                          >
                            {downloadingId === it.id
                              ? <Loader2 className="size-3 animate-spin" />
                              : <FileText className="size-3" />} 简历
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5 text-2xs gap-0.5 text-primary"
                          disabled={importing}
                          onClick={() => importOne(it)}
                        >
                          <UserPlus className="size-3" /> 转入人才库
                        </Button>
                        {it.status === 'pending' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-1.5 text-2xs gap-0.5"
                            onClick={() => updateStatus(it.id, 'processed')}
                          >
                            <Check className="size-3" /> 已处理
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-1.5 text-2xs gap-0.5 text-destructive hover:text-destructive"
                          onClick={() => remove(it.id)}
                        >
                          <Trash2 className="size-3" /> 删除
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <DialogFooter>
          <div className="mr-auto flex items-center gap-1 text-2xs text-muted-foreground">
            <Download className="size-3" /> 二维码可保存后打印/分享
          </div>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
