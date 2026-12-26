import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import {
  Server,
  Lock,
  Play,
  Square,
  ShieldCheck,
  Loader2,
  Wifi,
  Monitor,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { useServerStatus } from '@/hooks/useServerStatus';

/** 是否在 Electron 桌面环境中 */
function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}

const CORRECT_PASSWORD = '742540124';

interface ServerManageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function ServerManageDialog({ open, onOpenChange }: ServerManageDialogProps) {
  const {
    isViteRunning,
    isViteChecking,
    startViteServer,
    stopViteServer,
    isUpdateRunning,
    isUpdateChecking,
    startUpdateServer,
    stopUpdateServer,
    refreshAllStatus,
  } = useServerStatus();

  const [password, setPassword] = useState('');
  const [verified, setVerified] = useState(false);
  const [viteActionLoading, setViteActionLoading] = useState(false);
  const [updateActionLoading, setUpdateActionLoading] = useState(false);
  const [localIP, setLocalIP] = useState<string>('');

  // 获取本机局域网 IP（Electron 环境下通过 IPC 获取，Web 环境下用 hostname）
  useEffect(() => {
    if (open && isElectron() && (window as any).electronAPI?.getLocalIP) {
      (window as any).electronAPI
        .getLocalIP()
        .then((result: { ip: string }) => {
          if (result?.ip) setLocalIP(result.ip);
        })
        .catch(() => {});
    }
  }, [open]);

  // 计算显示用的访问地址
  const webHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const isLocal = webHostname === 'localhost' || webHostname === '127.0.0.1' || webHostname === '';
  // Electron 环境下优先使用 IPC 获取的局域网 IP；Web 环境下用当前 hostname
  const accessHost = isElectron() ? localIP || 'localhost' : isLocal ? 'localhost' : webHostname;

  // 每次打开弹窗时刷新状态
  useEffect(() => {
    if (open) {
      refreshAllStatus();
    }
  }, [open, refreshAllStatus]);

  const handleVerify = () => {
    if (password === CORRECT_PASSWORD) {
      setVerified(true);
      refreshAllStatus();
      toast.success('密码验证通过');
    } else {
      toast.error('密码错误');
      setVerified(false);
    }
  };

  // === Vite 服务器操作 ===
  const handleStartVite = async () => {
    setViteActionLoading(true);
    const result = await startViteServer();
    setViteActionLoading(false);
    if (result.success) {
      toast.success(result.message || 'Vite 开发服务器已启动');
      refreshAllStatus();
    } else {
      if (!isElectron()) {
        toast.error('网页端无法启动服务器，请通过桌面客户端启动');
      } else {
        toast.error(result.message || 'Vite 服务器启动失败，请检查项目环境');
      }
    }
  };

  const handleStopVite = async () => {
    setViteActionLoading(true);
    const result = await stopViteServer();
    setViteActionLoading(false);
    if (result.success) {
      toast.success(result.message || 'Vite 开发服务器已关闭');
      refreshAllStatus();
    } else {
      if (!isElectron()) {
        toast.error('网页端无法关闭服务器，请通过桌面客户端操作');
      } else {
        toast.error(result.message || 'Vite 服务器关闭失败');
      }
    }
  };

  // === 更新服务器操作 ===
  const handleStartUpdate = async () => {
    setUpdateActionLoading(true);
    const result = await startUpdateServer();
    setUpdateActionLoading(false);
    if (result.success) {
      toast.success(result.message || '更新服务器已启动');
      refreshAllStatus();
    } else {
      if (!isElectron()) {
        toast.error('网页端无法启动服务器，请通过桌面客户端启动');
      } else {
        toast.error(result.message || '更新服务器启动失败，请检查项目环境');
      }
    }
  };

  const handleStopUpdate = async () => {
    setUpdateActionLoading(true);
    const result = await stopUpdateServer();
    setUpdateActionLoading(false);
    if (result.success) {
      toast.success(result.message || '更新服务器已关闭');
      refreshAllStatus();
    } else {
      if (!isElectron()) {
        toast.error('网页端无法关闭服务器，请通过桌面客户端操作');
      } else {
        toast.error(result.message || '更新服务器关闭失败');
      }
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setPassword('');
      setVerified(false);
      setViteActionLoading(false);
      setUpdateActionLoading(false);
    }
    onOpenChange(open);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="w-[480px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Server className="size-4 text-primary" />
            服务器管理
          </DialogTitle>
        </DialogHeader>
        <div className="py-4 space-y-4">
          {!verified ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 rounded-md p-2">
                <Lock className="size-3.5 shrink-0" />
                <span>请输入管理密码以继续操作</span>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">管理密码</Label>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  className="h-9 text-sm"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleVerify();
                  }}
                />
              </div>
              <Button onClick={handleVerify} className="w-full">
                验证密码
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs text-success bg-success/10 rounded-md p-2 border border-success/25">
                <ShieldCheck className="size-3.5 shrink-0" />
                <span>密码验证通过，可进行服务器操作</span>
              </div>

              {/* === Vite 开发服务器状态卡片 === */}
              <div className="border rounded-md p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Wifi className="size-4 text-muted-foreground" />
                    <span className="text-sm font-medium">Vite 开发服务器</span>
                  </div>
                  <span
                    className={`text-xs px-2.5 py-1 rounded-full font-medium ${
                      isViteChecking
                        ? 'bg-warning/10 text-warning border border-warning/25'
                        : isViteRunning
                          ? 'bg-success/15 text-success border border-success/25'
                          : 'bg-muted text-muted-foreground border border-border'
                    }`}
                  >
                    {isViteChecking ? '检测中...' : isViteRunning ? '运行中' : '未启动'}
                  </span>
                </div>

                {isViteRunning && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground bg-muted/40 rounded px-2 py-1.5 flex-wrap">
                    <span className="text-muted-foreground">访问地址：</span>
                    <code className="text-foreground">http://{accessHost}:5173</code>
                    {isElectron() && localIP && localIP !== 'localhost' && (
                      <>
                        <span className="text-muted-foreground/60">|</span>
                        <code className="text-foreground">http://localhost:5173</code>
                      </>
                    )}
                  </div>
                )}

                {/* Vite 启动/关闭按钮 */}
                {isViteRunning ? (
                  <Button
                    onClick={handleStopVite}
                    disabled={viteActionLoading}
                    variant="destructive"
                    className="w-full flex items-center gap-1.5"
                  >
                    {viteActionLoading ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Square className="size-3.5" />
                    )}
                    {viteActionLoading ? '关闭中...' : '关闭 Vite 开发服务器'}
                  </Button>
                ) : (
                  <Button
                    onClick={handleStartVite}
                    disabled={viteActionLoading}
                    className="w-full flex items-center gap-1.5"
                  >
                    {viteActionLoading ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Play className="size-3.5" />
                    )}
                    {viteActionLoading ? '启动中...' : '启动 Vite 开发服务器'}
                  </Button>
                )}
              </div>

              {/* === 更新服务器状态卡片 === */}
              <div className="border rounded-md p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <RefreshCw className="size-4 text-muted-foreground" />
                    <span className="text-sm font-medium">更新服务器</span>
                  </div>
                  <span
                    className={`text-xs px-2.5 py-1 rounded-full font-medium ${
                      isUpdateChecking
                        ? 'bg-warning/10 text-warning border border-warning/25'
                        : isUpdateRunning
                          ? 'bg-success/15 text-success border border-success/25'
                          : 'bg-muted text-muted-foreground border border-border'
                    }`}
                  >
                    {isUpdateChecking ? '检测中...' : isUpdateRunning ? '运行中' : '未启动'}
                  </span>
                </div>

                {isUpdateRunning && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground bg-muted/40 rounded px-2 py-1.5 flex-wrap">
                    <span className="text-muted-foreground">访问地址：</span>
                    <code className="text-foreground">http://{accessHost}:8000</code>
                    {isElectron() && localIP && localIP !== 'localhost' && (
                      <>
                        <span className="text-muted-foreground/60">|</span>
                        <code className="text-foreground">http://localhost:8000</code>
                      </>
                    )}
                  </div>
                )}

                {/* 更新服务器启动/关闭按钮 */}
                {isUpdateRunning ? (
                  <Button
                    onClick={handleStopUpdate}
                    disabled={updateActionLoading}
                    variant="destructive"
                    className="w-full flex items-center gap-1.5"
                  >
                    {updateActionLoading ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Square className="size-3.5" />
                    )}
                    {updateActionLoading ? '关闭中...' : '关闭更新服务器'}
                  </Button>
                ) : (
                  <Button
                    onClick={handleStartUpdate}
                    disabled={updateActionLoading}
                    className="w-full flex items-center gap-1.5"
                  >
                    {updateActionLoading ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Play className="size-3.5" />
                    )}
                    {updateActionLoading ? '启动中...' : '启动更新服务器'}
                  </Button>
                )}
              </div>

              {/* Web 环境提示 */}
              {!isElectron() && (
                <div className="flex items-start gap-2 text-xs text-info bg-info/10 rounded px-2.5 py-2 border border-info/25">
                  <Monitor className="size-3.5 text-info shrink-0 mt-0.5" />
                  <div className="text-left leading-relaxed">
                    网页端仅支持查看服务器状态，无法启动/关闭服务器。
                    请在已安装桌面客户端的电脑上执行此操作。
                  </div>
                </div>
              )}

              {/* 自动启动提示 */}
              <div className="flex items-start gap-2 text-xs text-info bg-info/10 rounded px-2.5 py-2 border border-info/25">
                <ShieldCheck className="size-3.5 text-info shrink-0 mt-0.5" />
                <div className="text-left leading-relaxed">
                  应用启动时将自动启动以下服务：Vite 开发服务器、更新服务器、OCR 加速服务。
                  如需手动重启，可使用上方按钮操作。
                </div>
              </div>

              {/* 提示信息 */}
              <div className="text-xs text-muted-foreground/70 leading-relaxed space-y-1">
                <p>
                  {isViteRunning
                    ? 'Vite 开发服务器运行中，局域网内其他设备可通过 http://{IP}:5173 访问系统。'
                    : 'Vite 开发服务器未启动，网页端用户将看到「服务未运行」页面。'}
                </p>
                <p>
                  {isUpdateRunning
                    ? '更新服务器运行中，客户端可通过 http://{IP}:8000 检查并下载更新。'
                    : '更新服务器未启动，客户端将无法进行在线更新检测。'}
                </p>
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
