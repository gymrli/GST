import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import {
  getDingTalkEnv,
  isDingTalkBrowser,
  dingTalkLogin,
  electronOAuthLogin,
  dingTalkBrowserLogin,
  redirectToDingTalkLogin,
} from '@/services/dingtalkAuth';

interface DingTalkLoginProps {
  onSuccess?: (authCode: string) => void;
  onError?: (error: string) => void;
  variant?: 'default' | 'outline' | 'ghost' | 'secondary';
  className?: string;
  label?: string;
  /** 自动登录（钉钉内置浏览器环境下自动触发） */
  auto?: boolean;
}

export function DingTalkLogin({
  onSuccess,
  onError,
  variant = 'default',
  className = '',
  label,
  auto = false,
}: DingTalkLoginProps) {
  const [loading, setLoading] = useState(false);
  const env = getDingTalkEnv();

  useEffect(() => {
    if (auto && env === 'dingtalk_browser') {
      handleLogin();
    }
  }, [auto, env]);

  const getLabel = () => {
    if (label) return label;
    if (env === 'dingtalk_browser') return '钉钉免登';
    if (env === 'electron') return '使用钉钉登录';
    return '钉钉扫码登录';
  };

  const handleLogin = async () => {
    if (loading) return;
    setLoading(true);

    try {
      // 环境1：钉钉内置浏览器 → JSAPI 免登（仅在此环境有效）
      if (env === 'dingtalk_browser') {
        toast.loading('正在通过钉钉免登...', { id: 'dingtalk-login' });
        const authCode = await dingTalkBrowserLogin();
        toast.success(`钉钉免登成功！`, { id: 'dingtalk-login' });
        onSuccess?.(authCode);
        return;
      }

      // 环境2：Electron 桌面端 → OAuth2 外部浏览器授权
      if (env === 'electron') {
        toast.loading('正在打开浏览器进行钉钉授权...', { id: 'dingtalk-login' });
        const authCode = await electronOAuthLogin();
        toast.success(`钉钉登录成功！`, { id: 'dingtalk-login' });
        onSuccess?.(authCode);
        return;
      }

      // 环境3：普通网页 → OAuth2 跳转登录
      toast.loading('正在跳转至钉钉登录...', { id: 'dingtalk-login' });
      setTimeout(() => {
        redirectToDingTalkLogin();
      }, 500);
    } catch (err: any) {
      const message = err?.message || '钉钉登录失败';
      toast.error(message, { id: 'dingtalk-login' });
      onError?.(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button
      variant={variant}
      className={className}
      onClick={handleLogin}
      disabled={loading}
    >
      <svg
        className="size-4"
        viewBox="0 0 24 24"
        fill="currentColor"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15.68-.72 2.88-.72 2.88h1.44s-1.2 3.84-1.8 4.8c-.12.24-.36.24-.48.12-.12-.12-.6-.48-.6-.48l.48-1.56h-1.8l.36-1.2h2.16c.12-.24.36-.84.48-1.2h-3.24l.6-1.92c0-.12.12-.24.24-.24h1.56zm-2.4 6h-1.44l-.36 1.2h-1.2l.36-1.2H9.6l.36-1.2h1.44l.36-1.2H10.2l.24-1.2h1.44l.36-1.2h-1.2l.24-1.2h1.44l.36-1.2H11.4l.24-1.2h2.64c.12-.12.24 0 .24.12l-.48 1.08h1.2l-.36 1.2h-1.2l-.36 1.2h1.2l-.24 1.2h-1.2l-.36 1.2h1.2l-.24 1.2h-1.2l-.36 1.2z" />
      </svg>
      {loading ? '钉钉登录中...' : getLabel()}
    </Button>
  );
}