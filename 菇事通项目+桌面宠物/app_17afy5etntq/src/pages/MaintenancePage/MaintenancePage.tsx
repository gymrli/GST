import { useState, useEffect } from 'react';
import { Server, Wrench, RefreshCw, Loader2, Monitor } from 'lucide-react';
import ServerManageDialog from '@/components/ServerManageDialog';
import { useServerStatus } from '@/hooks/useServerStatus';
import { isElectron } from '@/lib/platform';

/**
 * 功能维护中页面
 * 当本地开发服务器未启动时，向网页端用户展示此页面。
 *
 * - Electron 环境：包含"服务器管理"入口，管理员可输入密码启动/关闭服务器
 * - Web 环境：显示服务器地址未响应的提示，引导用户联系管理员通过桌面客户端启动服务器
 */
export default function MaintenancePage() {
  const [serverManageOpen, setServerManageOpen] = useState(false);
  const { isRunning, isChecking, refreshStatus } = useServerStatus();
  const inElectron = isElectron();
  const [localIP, setLocalIP] = useState<string>('');

  // Electron 环境下获取局域网 IP
  useEffect(() => {
    if (inElectron && (window as any).electronAPI?.getLocalIP) {
      (window as any).electronAPI.getLocalIP().then((result: { ip: string }) => {
        if (result?.ip) setLocalIP(result.ip);
      }).catch(() => {});
    }
  }, [inElectron]);

  // 服务器启动后自动刷新页面
  useEffect(() => {
    if (isRunning) {
      window.location.reload();
    }
  }, [isRunning]);

  const handleRefresh = async () => {
    await refreshStatus();
  };

  // 当前访问地址（用于展示给用户）
  const webHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const accessHost = inElectron ? (localIP || 'localhost') : (webHostname || 'localhost');
  const accessUrl = `http://${accessHost}:5173`;

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-gradient-to-br from-muted to-muted">
      <div className="flex flex-col items-center gap-6 max-w-md text-center px-6">
        {/* 图标 */}
        <div className="relative">
          <div className="size-20 rounded-2xl bg-warning/15 flex items-center justify-center">
            <Wrench className="size-10 text-warning" />
          </div>
          <div className="absolute -bottom-1 -right-1 size-7 rounded-full bg-destructive border-4 border-border flex items-center justify-center">
            <span className="text-2xs font-bold text-white">!</span>
          </div>
        </div>

        {/* 标题 */}
        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-foreground">服务未运行</h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            本地开发服务器尚未启动或已停止，系统功能暂时不可用。
            <br />
            {inElectron
              ? '请通过下方入口启动服务器。'
              : '请在任意已安装「壹朵蘑菇 办公系统」桌面客户端的电脑上启动服务器。'}
          </p>
        </div>

        {/* 状态卡片 */}
        <div className="w-full bg-card rounded-lg border border-border p-4 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Server className="size-4 text-muted-foreground/80" />
              <span className="text-sm font-medium text-foreground/85">服务器状态</span>
            </div>
            <span
              className={`text-xs px-2.5 py-1 rounded-full font-medium ${
                isChecking
                  ? 'bg-warning/10 text-warning border border-warning/25'
                  : 'bg-destructive/10 text-destructive border border-destructive/25'
              }`}
            >
              {isChecking ? '检测中...' : '未启动'}
            </span>
          </div>

          {/* 访问地址信息 */}
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground/80 bg-muted rounded px-3 py-2">
            <span className="text-muted-foreground">访问地址：</span>
            <code className="text-foreground font-mono">{accessUrl}</code>
          </div>

          {/* Web 环境额外提示 */}
          {!inElectron && (
            <div className="flex items-start gap-2 text-xs text-muted-foreground bg-info/10 rounded px-3 py-2 border border-info/25">
              <Monitor className="size-3.5 text-info shrink-0 mt-0.5" />
              <div className="text-left leading-relaxed">
                服务器需通过桌面客户端启动。请在局域网内任意已安装客户端的电脑上，
                打开「壹朵蘑菇 办公系统」→ 侧边栏「服务器管理」→ 输入密码 → 点击「启动」。
              </div>
            </div>
          )}
        </div>

        {/* 操作按钮 */}
        <div className="flex items-center gap-3 w-full">
          {inElectron && (
            <button
              onClick={() => setServerManageOpen(true)}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              <Server className="size-4" />
              服务器管理
            </button>
          )}
          <button
            onClick={handleRefresh}
            disabled={isChecking}
            className={`flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-border text-muted-foreground hover:bg-muted transition-colors ${
              inElectron ? '' : 'flex-1'
            } ${isChecking ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            {isChecking ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            {isChecking ? '检测中...' : '刷新状态'}
          </button>
        </div>

        {/* 底部信息 */}
        <div className="text-xs text-muted-foreground/80 pt-4 border-t border-border w-full">
          壹朵蘑菇 办公系统 &copy; {new Date().getFullYear()}
        </div>
      </div>

      {/* 服务器管理弹窗（仅 Electron 环境显示） */}
      {inElectron && (
        <ServerManageDialog open={serverManageOpen} onOpenChange={setServerManageOpen} />
      )}
    </div>
  );
}
