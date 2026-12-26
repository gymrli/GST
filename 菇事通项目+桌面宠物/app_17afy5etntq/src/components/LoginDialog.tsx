import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { login, register } from '@/services/authService';
import { logLogin, syncOperationsOnLogin } from '@/services/operationLog';

interface LoginDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLoginSuccess?: () => void;
}

export function LoginDialog({ open, onOpenChange, onLoginSuccess }: LoginDialogProps) {
  const navigate = useNavigate();
  const [isRegister, setIsRegister] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  /** 注册码（仅注册模式；与网页端注册逻辑一致：6 位数字，服务器校验有效性） */
  const [regCode, setRegCode] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    if (!username.trim() || !password.trim()) {
      toast.error('请输入账号和密码');
      return;
    }

    setLoading(true);
    try {
      if (isRegister) {
        // 注册码校验（与网页端一致：必填 6 位数字，服务器端验证有效性与是否已被使用）
        if (!/^\d{6}$/.test(regCode.trim())) {
          toast.error('请输入 6 位数字注册码');
          setLoading(false);
          return;
        }
        // 远程注册（注册成功后会自动登录并返回 token）
        await register(username, password, displayName || undefined, regCode.trim());
        toast.success('注册成功，已自动登录');
        logLogin();
        // 登录后从服务器拉取用户的历史操作记录（双向同步）
        syncOperationsOnLogin().catch(() => {});
        onOpenChange(false);
        onLoginSuccess?.();
        // 注册并登录后跳转到 excel-functions（保留操作记录的入口页）
        navigate('/excel-functions', { replace: true });
      } else {
        // 统一登录入口（优先远程，兜底本地）
        await login(username, password);
        toast.success('登录成功');
        logLogin();
        // 登录后从服务器拉取用户的历史操作记录（双向同步）
        syncOperationsOnLogin().catch(() => {});
        onOpenChange(false);
        onLoginSuccess?.();
        // 登录后跳转到 excel-functions（保留操作记录的入口页）
        navigate('/excel-functions', { replace: true });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '操作失败';
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const toggleMode = () => {
    setIsRegister(!isRegister);
    setUsername('');
    setPassword('');
    setDisplayName('');
    setRegCode('');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[380px]">
        <DialogHeader>
          <DialogTitle>{isRegister ? '注册账号' : '账号登录'}</DialogTitle>
        </DialogHeader>
        <div className="py-4 space-y-4">
          <p className="text-xs text-muted-foreground text-center">
            登录后所有操作数据将记录至服务器，多端登录自动同步最新操作记录。
          </p>
          {isRegister && (
            <div className="space-y-2">
              <Label className="text-center block">显示名（可选）</Label>
              <Input
                className="text-center"
                placeholder="请输入显示名"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
              />
            </div>
          )}
          <div className="space-y-2">
            <Label className="text-center block">账号</Label>
            <Input
              className="text-center"
              placeholder="请输入账号"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
            />
          </div>
          <div className="space-y-2">
            <Label className="text-center block">密码</Label>
            <Input
              className="text-center"
              type="password"
              placeholder="请输入密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
            />
          </div>
          {isRegister && (
            <div className="space-y-2">
              <Label className="text-center block">注册码</Label>
              <Input
                className="text-center font-mono tracking-[0.3em]"
                placeholder="6位数字注册码"
                maxLength={6}
                inputMode="numeric"
                autoComplete="off"
                value={regCode}
                onChange={(e) => setRegCode(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => { if (e.key === 'Enter') handleSubmit(); }}
              />
            </div>
          )}
        </div>
        <DialogFooter className="flex-col gap-2">
          <Button onClick={handleSubmit} className="w-full" disabled={loading}>
            {loading ? '处理中...' : (isRegister ? '注册并登录' : '登录')}
          </Button>
          <Button variant="ghost" className="w-full" onClick={toggleMode} disabled={loading}>
            {isRegister ? '已有账号？去登录' : '没有账号？去注册'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
