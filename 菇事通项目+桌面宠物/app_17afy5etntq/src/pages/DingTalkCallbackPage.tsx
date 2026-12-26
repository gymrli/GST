import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, CheckCircle2, XCircle } from 'lucide-react';
import { toast } from 'sonner';

export default function DingTalkCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('');

  useEffect(() => {
    const code = searchParams.get('code');
    const state = searchParams.get('state');

    if (!code) {
      setStatus('error');
      setMessage('未获取到授权码，登录失败');
      return;
    }

    if (state !== 'dingtalk_login') {
      setStatus('error');
      setMessage('状态校验失败，可能是非法请求');
      return;
    }

    // Store the auth code for later use
    try {
      const authData = {
        authCode: code,
        receivedAt: new Date().toISOString(),
      };
      localStorage.setItem('dingtalk_auth_callback', JSON.stringify(authData));
      setStatus('success');
      setMessage('钉钉授权成功！正在跳转回应用...');
      toast.success('钉钉授权成功！');

      setTimeout(() => {
        navigate('/personnel', { replace: true });
      }, 1500);
    } catch (err: any) {
      setStatus('error');
      setMessage('保存授权信息失败：' + (err?.message || '未知错误'));
    }
  }, [searchParams, navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-muted to-muted p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          {status === 'loading' && (
            <>
              <Loader2 className="mx-auto size-8 text-primary animate-spin mb-2" />
              <CardTitle>正在处理钉钉授权</CardTitle>
              <CardDescription>请稍候...</CardDescription>
            </>
          )}
          {status === 'success' && (
            <>
              <CheckCircle2 className="mx-auto size-8 text-success mb-2" />
              <CardTitle>授权成功</CardTitle>
              <CardDescription>{message}</CardDescription>
            </>
          )}
          {status === 'error' && (
            <>
              <XCircle className="mx-auto size-8 text-destructive mb-2" />
              <CardTitle>授权失败</CardTitle>
              <CardDescription>{message}</CardDescription>
            </>
          )}
        </CardHeader>
        {status === 'error' && (
          <CardContent className="text-center">
            <button
              onClick={() => navigate('/personnel', { replace: true })}
              className="text-sm text-primary hover:underline"
            >
              返回首页
            </button>
          </CardContent>
        )}
      </Card>
    </div>
  );
}
