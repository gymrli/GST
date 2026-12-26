/**
 * 意见反馈表单组件（共享业务逻辑）
 *
 * 入口：HelpDialog 内嵌的「意见反馈」tab（原悬浮按钮已移除）
 *
 * 提交目标：/api/opinion/submit（意见箱，李远灿等文员账号可在「意见箱」页面查阅）
 *   - 反馈类型以【类型】前缀并入内容，联系方式随单提交
 *   - Electron 走 IPC getAuthToken 取远程 token；Web 直接 localStorage 读
 */

import { useState } from 'react';
import { Send, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

export type FeedbackCategory = 'bug' | 'suggestion' | 'question' | 'other';

export const FEEDBACK_CATEGORIES: { value: FeedbackCategory; label: string; emoji: string; desc: string }[] = [
  { value: 'bug', label: '问题反馈', emoji: '🐛', desc: '程序错误 / 功能异常' },
  { value: 'suggestion', label: '功能建议', emoji: '💡', desc: '改进建议 / 新需求' },
  { value: 'question', label: '使用咨询', emoji: '❓', desc: '使用方法 / 操作疑问' },
  { value: 'other', label: '其他', emoji: '📌', desc: '其他需要沟通的事项' },
];

/** 获取会话 token（用于后端鉴权） */
async function getSessionToken(): Promise<string | null> {
  const w = window as any;
  if (w.electronAPI?.getAuthToken) {
    try {
      const r = await w.electronAPI.getAuthToken();
      return r?.token || null;
    } catch { /* ignore */ }
  }
  // 网页端：从 localStorage 取
  try {
    return localStorage.getItem('session_token');
  } catch {
    return null;
  }
}

interface FeedbackFormProps {
  /**
   * 表单提交成功后被父组件捕获（例如用于切换 HelpDialog 的 tab 重置）
   * 默认行为：toast.success 显示
   */
  onSubmitted?: () => void;
}

/**
 * 意见反馈纯表单（不含 Dialog 包装）。
 * 由父组件决定弹窗/嵌入形式。
 */
export default function FeedbackForm({ onSubmitted }: FeedbackFormProps) {
  const [feedbackCategory, setFeedbackCategory] = useState<FeedbackCategory>('suggestion');
  const [feedbackContent, setFeedbackContent] = useState('');
  const [feedbackContact, setFeedbackContact] = useState('');
  const [feedbackSubmitting, setFeedbackSubmitting] = useState(false);
  const [feedbackSent, setFeedbackSent] = useState(false);

  /** 重置反馈表单（供父组件在 tab 切换、关闭后再次进入时调用） */
  const reset = () => {
    setFeedbackSent(false);
    setFeedbackContent('');
    setFeedbackContact('');
    setFeedbackCategory('suggestion');
  };

  /** 提交反馈 */
  const handleSubmitFeedback = async () => {
    const text = feedbackContent.trim();
    if (text.length < 5) {
      toast.error('反馈内容至少 5 个字符');
      return;
    }
    const categoryLabel =
      FEEDBACK_CATEGORIES.find((c) => c.value === feedbackCategory)?.label || '其他';
    const finalContent = `【${categoryLabel}】${text}`;
    if (finalContent.length > 2000) {
      toast.error('反馈内容不能超过 2000 字符');
      return;
    }

    setFeedbackSubmitting(true);
    try {
      const token = await getSessionToken();
      if (!token) {
        toast.error('请先登录后再提交反馈');
        setFeedbackSubmitting(false);
        return;
      }
      const apiBase = (window as any).electronAPI
        ? '' // Electron 渲染进程的同源 API 通过 nginx 反代
        : (window.location.origin || '');

      const r = await fetch(`${apiBase}/api/opinion/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-Token': token,
        },
        body: JSON.stringify({
          source: (window as any).electronAPI ? 'desktop' : 'web',
          content: finalContent,
          contact: feedbackContact.trim(),
          anonymous: '0',
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.success) {
        if (r.status === 401) {
          toast.error('登录已失效，请重新登录后再提交');
        } else {
          toast.error('提交失败：' + (j.message || j.error || j.detail || r.status));
        }
        setFeedbackSubmitting(false);
        return;
      }
      setFeedbackSent(true);
      toast.success('反馈已提交，感谢您的支持');
      // 4 秒后允许再次提交
      setTimeout(() => {
        reset();
        onSubmitted?.();
      }, 4000);
    } catch (e: any) {
      toast.error('网络错误：' + (e?.message || String(e)));
    } finally {
      setFeedbackSubmitting(false);
    }
  };

  if (feedbackSent) {
    return (
      <div className="bg-success/10 border border-success/25 rounded-md p-5 text-center space-y-2">
        <div className="text-2xl">✅</div>
        <div className="text-sm font-medium text-success">反馈已提交，感谢您的支持！</div>
        <div className="text-xs text-success">管理员会尽快查阅您提交的内容</div>
      </div>
    );
  }

  return (
    <div className="bg-card border border-border rounded-md p-5 space-y-4">
      {/* 类别选择 */}
      <div>
        <label className="text-xs font-medium text-foreground mb-2 block">反馈类型</label>
        <div className="grid grid-cols-2 gap-2">
          {FEEDBACK_CATEGORIES.map((c) => (
            <button
              key={c.value}
              type="button"
              onClick={() => setFeedbackCategory(c.value)}
              className={`text-left px-3 py-2 rounded-md border transition-colors ${
                feedbackCategory === c.value
                  ? 'border-primary bg-info/10'
                  : 'border-border bg-background hover:border-primary/50'
              }`}
            >
              <div className="text-sm font-medium flex items-center gap-1.5">
                <span>{c.emoji}</span>
                <span className={feedbackCategory === c.value ? 'text-primary' : 'text-foreground'}>{c.label}</span>
              </div>
              <div className="text-2xs text-muted-foreground mt-0.5">{c.desc}</div>
            </button>
          ))}
        </div>
      </div>

      {/* 内容 */}
      <div>
        <label className="text-xs font-medium text-foreground mb-1.5 flex justify-between">
          <span>反馈内容 <span className="text-destructive">*</span></span>
          <span className="text-2xs text-muted-foreground font-normal">{feedbackContent.length} / 2000</span>
        </label>
        <textarea
          value={feedbackContent}
          onChange={(e) => setFeedbackContent(e.target.value.slice(0, 2000))}
          placeholder="请详细描述问题现象、复现步骤、期望效果等，便于管理员跟进..."
          rows={6}
          className="w-full bg-background border border-border rounded-md px-3 py-2 text-sm leading-6 resize-y focus:outline-none focus:border-primary placeholder:text-muted-foreground/60"
        />
      </div>

      {/* 联系方式 */}
      <div>
        <label className="text-xs font-medium text-foreground mb-1.5 block">
          联系方式 <span className="text-2xs text-muted-foreground font-normal">（可选，便于进一步沟通）</span>
        </label>
        <input
          type="text"
          value={feedbackContact}
          onChange={(e) => setFeedbackContact(e.target.value.slice(0, 100))}
          placeholder="手机号 / 微信号 / 邮箱"
          className="w-full bg-background border border-border rounded-md px-3 py-2 text-sm focus:outline-none focus:border-primary placeholder:text-muted-foreground/60"
        />
      </div>

      <Button
        type="button"
        onClick={handleSubmitFeedback}
        disabled={feedbackSubmitting || feedbackContent.trim().length < 5}
        className="w-full h-9 flex items-center justify-center gap-2"
      >
        {feedbackSubmitting ? (
          <>
            <Loader2 className="size-4 animate-spin" />
            提交中...
          </>
        ) : (
          <>
            <Send className="size-4" />
            提交反馈
          </>
        )}
      </Button>
    </div>
  );
}
