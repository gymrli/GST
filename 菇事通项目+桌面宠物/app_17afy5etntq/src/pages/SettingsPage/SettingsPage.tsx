/**
 * 设置页（2026-12-07 新增）
 * ------------------------------------------------------------------
 * 四项：
 *   1. 修改密码
 *   2. 绑定手机（提交后由所属部门生产文员审批）
 *   3. 消息通知（桌面端走 Electron 系统通知）
 *   4. 用户协议 / 隐私政策（复用小程序全文）
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Clock,
  KeyRound,
  LogOut,
  Palette,
  ScrollText,
  Send,
  Settings as SettingsIcon,
  ShieldAlert,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { useDialogs } from '@/components/Layout';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  changePassword,
  fetchMyPhoneChange,
  fetchSettingsProfile,
  sendSystemNotification,
  submitPhoneChange,
  type PhoneChangeRequest,
  type SettingsProfile,
} from '@/services/settingsService';
import {
  ICP_LICENSE,
  PRIVACY_CHECKLIST,
  PRIVACY_FOOTER,
  PRIVACY_INTRO,
  PRIVACY_SECTIONS,
  PRIVACY_TITLE,
  PRIVACY_UPDATED_AT,
  PRIVACY_VERSION,
  PROTOCOL_ACCEPT_NOTE,
  PROTOCOL_INTRO,
  PROTOCOL_SECTIONS,
  PROTOCOL_TITLE,
  PROTOCOL_VERSION,
} from '@/data/agreements';

const NOTIFICATION_KEY = 'mogu_settings_notifications_enabled_v1';

type AgreementKey = 'protocol' | 'privacy' | null;

function formatTime(value: string | null | undefined): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function statusMeta(status: PhoneChangeRequest['status']) {
  switch (status) {
    case 'pending':
      return { label: '待审批', className: 'text-warning bg-warning/10 border-warning/25', Icon: Clock };
    case 'approved':
      return { label: '已通过', className: 'text-success bg-success/10 border-success/25', Icon: CheckCircle2 };
    case 'rejected':
      return { label: '已驳回', className: 'text-destructive bg-destructive/10 border-destructive/25', Icon: XCircle };
    default:
      return { label: '已回滚', className: 'text-foreground/85 bg-muted border-border', Icon: ShieldAlert };
  }
}

function readNotificationEnabled(): boolean {
  try {
    const raw = localStorage.getItem(NOTIFICATION_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

function SectionCard({
  icon,
  title,
  desc,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  desc?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="flex items-start gap-3 mb-4">
        <div className="size-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
          {icon}
        </div>
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {desc && <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

export default function SettingsPage() {
  // 外观主题：复用侧栏已挂载的 ThemeDialog（2026-12-18 打通入口）
  const { setThemeOpen, logout, isLoggedIn } = useDialogs();
  const [profile, setProfile] = useState<SettingsProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [myRequest, setMyRequest] = useState<PhoneChangeRequest | null>(null);

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);

  const [newPhone, setNewPhone] = useState('');
  const [phoneSaving, setPhoneSaving] = useState(false);

  const [notificationEnabled, setNotificationEnabled] = useState(readNotificationEnabled);
  const [agreement, setAgreement] = useState<AgreementKey>(null);

  const refreshProfile = useCallback(async () => {
    setProfileLoading(true);
    try {
      const [p, req] = await Promise.all([
        fetchSettingsProfile(),
        fetchMyPhoneChange().catch(() => null),
      ]);
      setProfile(p);
      setMyRequest(req);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载个人资料失败');
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);

  const handleChangePassword = async () => {
    if (!oldPassword || !newPassword) {
      toast.error('请输入当前密码和新密码');
      return;
    }
    if (newPassword.length < 6) {
      toast.error('新密码至少 6 位');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('两次输入的新密码不一致');
      return;
    }
    setPasswordSaving(true);
    try {
      await changePassword(oldPassword, newPassword);
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('密码已修改，其它设备已退出登录');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改密码失败');
    } finally {
      setPasswordSaving(false);
    }
  };

  const handleSubmitPhone = async () => {
    const value = newPhone.replace(/\s|-/g, '');
    if (!/^1[3-9]\d{9}$/.test(value)) {
      toast.error('请输入正确的 11 位手机号');
      return;
    }
    setPhoneSaving(true);
    try {
      await submitPhoneChange(value);
      setNewPhone('');
      toast.success('已提交，等待所属部门生产文员审批');
      await refreshProfile();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '提交失败');
    } finally {
      setPhoneSaving(false);
    }
  };

  const handleToggleNotification = (checked: boolean) => {
    setNotificationEnabled(checked);
    try { localStorage.setItem(NOTIFICATION_KEY, checked ? '1' : '0'); } catch { /* ignore */ }
  };

  const handleTestNotification = async () => {
    if (!notificationEnabled) {
      toast.error('请先开启系统通知');
      return;
    }
    const ok = await sendSystemNotification(
      '壹朵蘑菇 办公系统',
      '这是一条测试通知。后续企业通知、审批提醒将通过系统通知推送。',
    );
    if (ok) toast.success('测试通知已发送');
    else toast.error('系统通知发送失败，请检查系统通知权限');
  };

  const pending = myRequest?.status === 'pending';
  const status = myRequest ? statusMeta(myRequest.status) : null;
  const StatusIcon = status?.Icon ?? Clock;
  const canSubmitPhone = !profileLoading
    && !!profile?.department
    && !!profile?.target_role
    && profile?.target_role !== 'sp_clerk';

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      <PageHeader
        title="设置"
        subtitle="账号安全、手机号绑定、消息通知与协议"
        icon={<SettingsIcon className="size-5" />}
        tone="slate"
      />

      <div className="flex-1 overflow-auto p-6">
        <div className="mx-auto max-w-4xl space-y-5">
          <SectionCard icon={<KeyRound className="size-4" />} title="修改密码" desc="修改成功后，其它设备上的登录会话将自动失效">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1.5">
                <Label className="text-xs">当前密码</Label>
                <Input
                  type="password"
                  autoComplete="current-password"
                  value={oldPassword}
                  onChange={(e) => setOldPassword(e.target.value)}
                  placeholder="请输入当前密码"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">新密码</Label>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="至少 6 位"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">确认新密码</Label>
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="再次输入新密码"
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <Button onClick={handleChangePassword} disabled={passwordSaving}>
                {passwordSaving ? '保存中...' : '保存新密码'}
              </Button>
            </div>
          </SectionCard>

          <SectionCard icon={<Smartphone className="size-4" />} title="绑定手机" desc="默认使用人员档案中的手机号；变更需生产文员审批">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <div className="text-xs text-muted-foreground">当前手机号</div>
                <div className="text-base font-semibold mt-1">
                  {profileLoading ? '加载中...' : profile?.phone || '未绑定'}
                </div>
                <div className="text-xs text-muted-foreground mt-2">
                  所属部门：{profileLoading ? '加载中...' : profile?.department || '未识别'}
                </div>
                {profile?.employee_name && (
                  <div className="text-xs text-muted-foreground mt-1">
                    员工档案：{profile.employee_name}{profile.employee_id ? `（${profile.employee_id}）` : ''}
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">新手机号</Label>
                <Input
                  inputMode="numeric"
                  maxLength={11}
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value.replace(/\D/g, ''))}
                  placeholder="请输入 11 位手机号"
                  disabled={pending || !canSubmitPhone}
                />
                <p className="text-2xs text-muted-foreground">
                  提交后由所属部门生产文员审批；审批通过后写回该文员的员工数据，并保留旧数据备份。
                </p>
                {!profileLoading && profile?.target_role === 'sp_clerk' && (
                  <p className="text-2xs text-warning">
                    双孢菇生产部的手机号变更暂不支持，请联系管理员。
                  </p>
                )}
                {!profileLoading && profile?.target_role !== 'sp_clerk' && !canSubmitPhone && (
                  <p className="text-2xs text-warning">
                    未识别到所属生产部门或对应文员，暂时无法提交；请联系管理员维护人员档案。
                  </p>
                )}
              </div>
            </div>

            {myRequest && status && (
              <div className={`mt-4 rounded-lg border px-3 py-2 text-xs flex items-start gap-2 ${status.className}`}>
                <StatusIcon className="size-4 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-medium">
                    {status.label}：{myRequest.old_phone || '未绑定'} → {myRequest.new_phone}
                  </div>
                  <div className="opacity-80">
                    提交时间：{formatTime(myRequest.requested_at)}
                    {myRequest.reviewed_at ? ` · 处理时间：${formatTime(myRequest.reviewed_at)}` : ''}
                    {myRequest.reviewer_name ? ` · 处理人：${myRequest.reviewer_name}` : ''}
                  </div>
                  {myRequest.reject_reason && <div className="opacity-80">驳回原因：{myRequest.reject_reason}</div>}
                </div>
              </div>
            )}

            <div className="mt-4 flex justify-end">
              <Button onClick={handleSubmitPhone} disabled={phoneSaving || pending || !canSubmitPhone}>
                {pending ? '等待审批' : phoneSaving ? '提交中...' : '提交变更'}
              </Button>
            </div>
          </SectionCard>

          <SectionCard icon={<Bell className="size-4" />} title="消息通知" desc="桌面客户端使用 Windows 系统通知">
            <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
              <div>
                <div className="text-sm font-medium">启用系统通知</div>
                <div className="text-xs text-muted-foreground mt-0.5">企业通知、审批结果等消息将通过系统通知提醒</div>
              </div>
              <Switch checked={notificationEnabled} onCheckedChange={handleToggleNotification} />
            </div>
            <div className="mt-3 flex justify-end">
              <Button variant="outline" onClick={handleTestNotification} disabled={!notificationEnabled}>
                <Send className="size-4 mr-1.5" />
                发送测试通知
              </Button>
            </div>
          </SectionCard>

          <SectionCard icon={<Palette className="size-4" />} title="外观主题" desc="背景色 / 字体色 / 显示字体，仅影响界面外观，不影响任何数据与导出内容">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
              <div className="min-w-0">
                <div className="text-sm font-medium">主题与字体</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  共 6 套背景色、10 种字体色、4 种字体；选择后立即预览，确认保存后长期生效
                </div>
              </div>
              <Button variant="outline" onClick={() => setThemeOpen(true)}>
                <Palette className="size-4 mr-1.5" />
                打开外观设置
              </Button>
            </div>
          </SectionCard>

          <SectionCard icon={<ScrollText className="size-4" />} title="用户协议 / 隐私政策" desc="内容与小程序端保持一致">
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setAgreement('protocol')}>查看用户协议</Button>
              <Button variant="outline" onClick={() => setAgreement('privacy')}>查看隐私政策</Button>
            </div>
            <p className="text-2xs text-muted-foreground mt-3">{ICP_LICENSE}</p>
          </SectionCard>

          {/* 2026-12-24：退出登录从左下角移入设置页 */}
          {isLoggedIn && (
            <SectionCard icon={<LogOut className="size-4" />} title="退出登录" desc="退出当前账号；退出前会自动检查是否有未上传的数据">
              <Button variant="destructive" onClick={() => void logout()}>
                <LogOut className="size-4 mr-1.5" />
                退出登录
              </Button>
            </SectionCard>
          )}
        </div>
      </div>

      <Dialog open={agreement !== null} onOpenChange={(open) => { if (!open) setAgreement(null); }}>
        <DialogContent className="max-w-[960px] max-h-[85vh] overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>{agreement === 'privacy' ? PRIVACY_TITLE : PROTOCOL_TITLE}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[65vh] overflow-y-auto pr-1 text-sm leading-6 space-y-4">
            {agreement === 'privacy' ? (
              <>
                <div className="text-xs text-muted-foreground">
                  {PRIVACY_VERSION} · 更新日期：{PRIVACY_UPDATED_AT}
                </div>
                <p>{PRIVACY_INTRO}</p>
                {PRIVACY_SECTIONS.map((section) => (
                  <div key={section.heading}>
                    <h3 className="font-semibold">{section.heading}</h3>
                    <div className="mt-1 space-y-1">
                      {section.items.map((item) => <p key={item}>{item}</p>)}
                    </div>
                  </div>
                ))}
                <div>
                  <h3 className="font-semibold">个人信息收集清单</h3>
                  <div className="mt-2 overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-muted/50">
                        <tr>
                          <th className="text-left p-2 border-b border-border">信息项</th>
                          <th className="text-left p-2 border-b border-border">来源</th>
                          <th className="text-left p-2 border-b border-border">用途</th>
                          <th className="text-left p-2 border-b border-border">必需</th>
                          <th className="text-left p-2 border-b border-border">保存期限</th>
                          <th className="text-left p-2 border-b border-border">存储方式</th>
                        </tr>
                      </thead>
                      <tbody>
                        {PRIVACY_CHECKLIST.map((item) => (
                          <tr key={item.name} className="border-b border-border/60 last:border-b-0">
                            <td className="p-2">{item.name}</td>
                            <td className="p-2">{item.source}</td>
                            <td className="p-2">{item.purpose}</td>
                            <td className="p-2">{item.required}</td>
                            <td className="p-2">{item.keep}</td>
                            <td className="p-2">{item.store}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <p>{PRIVACY_FOOTER}</p>
                <p className="text-xs text-muted-foreground">{ICP_LICENSE}</p>
              </>
            ) : (
              <>
                <div className="text-xs text-muted-foreground">{PROTOCOL_VERSION}</div>
                <p>{PROTOCOL_INTRO}</p>
                {PROTOCOL_SECTIONS.map((section) => (
                  <div key={section.heading}>
                    <h3 className="font-semibold">{section.heading}</h3>
                    <div className="mt-1 space-y-1">
                      {section.items.map((item) => <p key={item}>{item}</p>)}
                    </div>
                  </div>
                ))}
                <p className="font-medium">{PROTOCOL_ACCEPT_NOTE}</p>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
