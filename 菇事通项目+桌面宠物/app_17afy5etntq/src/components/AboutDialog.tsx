import { useState, useEffect, useCallback, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RefreshCw, CheckCircle2, ExternalLink, Download, AlertCircle, Rocket, WifiOff, Globe, Settings2, Server, Save, RotateCcw, XCircle, AlertTriangle, KeyRound, Clock, ArrowUpDown, Search } from 'lucide-react';
import { toast } from 'sonner';
// Vite 在构建时通过 define 注入该全局
declare const __APP_VERSION__: string;

interface AboutDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 2026-12-24：把侧栏「模块排序」「快速跳转」收进关于，保持左下角简洁 */
  onOpenNavOrder?: () => void;
  onOpenQuickJump?: () => void;
}

type UpdateStatus = 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'downloaded' | 'error';

interface UpdateInfo {
  version?: string;
  releaseDate?: string;
}

interface DownloadProgress {
  percent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
}

/** 是否在 Electron 环境中 */
function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}

/**
 * 网页端入口（公网）：与更新服务器同机 nginx。
 * 2026-12-11 用户定案：固定指向手机网页端登录页 https://api.liyuancan.cn/app-mobile/login
 * （api 子域与主域同一张通配符证书，指向具体登录页可省掉一次跳转）。
 */
const PUBLIC_WEB_URL = 'https://api.liyuancan.cn/app-mobile/login';

/**
 * 是否在「关于」里展示「更新服务器地址」配置块（2026-11-24 用户要求隐藏）。
 *
 * 隐藏的是 UI，不影响已保存的地址与更新探测逻辑；需要恢复时把这里改成 true 即可。
 */
const SHOW_UPDATE_SERVER_CONFIG = false;

/**
 * 由更新服务器地址推导网页端入口。
 * 更新包与网页端由同一台 nginx 提供，只取 origin（去掉 /updates 等路径）。
 * 局域网客户端配置了 http://192.168.x.x:8000/updates 时，自动打开该机的网页端。
 */
function resolveWebPortalURL(serverURL?: string): string {
  const raw = (serverURL || '').trim();
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === 'http:' || u.protocol === 'https:') return `${u.origin}/`;
    } catch {
      /* 非法地址，回退到公网入口 */
    }
  }
  return PUBLIC_WEB_URL;
}

export default function AboutDialog({ open, onOpenChange, onOpenNavOrder, onOpenQuickJump }: AboutDialogProps) {
  const [appVersion, setAppVersion] = useState<string>(typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0');
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>('idle');
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const listenersSetup = useRef(false);

  // Token 状态
  const [tokenStatus, setTokenStatus] = useState<{
    valid: boolean;
    remainingMs: number;
    remainingLabel: string;
    expiresAt: number | null;
    hasToken: boolean;
  } | null>(null);

  // 更新服务器地址配置
  const [updateServerURL, setUpdateServerURL] = useState<string>('');
  const [urlDialogOpen, setUrlDialogOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');

  /** 加载当前更新服务器地址 */
  useEffect(() => {
    if (open && isElectron() && (window as any).electronAPI?.getUpdateServerURL) {
      (window as any).electronAPI.getUpdateServerURL().then((result: { url: string }) => {
        if (result?.url) setUpdateServerURL(result.url);
      }).catch(() => {});
    }
    if (open) {
      loadTokenStatus();
    }
  }, [open]);

  /** 获取应用版本号 */
  useEffect(() => {
    if (open && isElectron() && (window as any).electronAPI?.getAppVersion) {
      (window as any).electronAPI.getAppVersion().then((result: { version: string }) => {
        if (result?.version) {
          setAppVersion(result.version);
        }
      }).catch(() => {});
    }
  }, [open]);

  /** 设置更新事件监听 */
  useEffect(() => {
    if (!isElectron() || !(window as any).electronAPI?.onUpdateMessage) return;
    if (listenersSetup.current) return;

    listenersSetup.current = true;

    (window as any).electronAPI.onUpdateMessage(
      (_event: any, channel: string, data: any) => {
        switch (channel) {
          case 'update-available':
            setUpdateStatus('downloading');
            setUpdateInfo(data);
            setErrorMessage('');
            break;
          case 'update-not-available':
            setUpdateStatus('latest');
            setUpdateInfo(data);
            setErrorMessage('');
            break;
          case 'download-progress':
            setUpdateStatus('downloading');
            setDownloadProgress(data);
            break;
          case 'update-downloaded':
            setUpdateStatus('downloaded');
            setUpdateInfo(data);
            setDownloadProgress(null);
            break;
          case 'update-error':
            setUpdateStatus('error');
            setErrorMessage(data?.message || '检查更新时发生错误');
            setDownloadProgress(null);
            break;
        }
      }
    );

    return () => {
      if ((window as any).electronAPI?.removeUpdateListeners) {
        (window as any).electronAPI.removeUpdateListeners();
      }
      listenersSetup.current = false;
    };
  }, []);

  /** 检查更新 */
  const handleCheckUpdate = useCallback(async () => {
    if (!isElectron()) {
      setErrorMessage('请在桌面客户端中使用检查更新功能');
      setUpdateStatus('error');
      return;
    }

    await loadTokenStatus();

    setUpdateStatus('checking');
    setErrorMessage('');
    setDownloadProgress(null);

    try {
      const result = await (window as any).electronAPI.checkForUpdates();
      if (!result?.success) {
        setUpdateStatus('error');
        setErrorMessage(result?.message || '检查更新失败');
      }
      // 成功时，等待主进程通过事件推送结果
    } catch (err: any) {
      setUpdateStatus('error');
      setErrorMessage(err?.message || '检查更新时发生错误');
    }
  }, []);

  /** 安装更新 */
  const handleInstallUpdate = useCallback(async () => {
    if (!isElectron()) return;

    try {
      await (window as any).electronAPI.installUpdate();
    } catch (err: any) {
      setErrorMessage(err?.message || '安装更新失败');
      setUpdateStatus('error');
    }
  }, []);

  /** 打开地址配置 */
  const handleOpenUrlConfig = useCallback(() => {
    setUrlInput(updateServerURL || 'https://liyuancan.cn');
    setUrlDialogOpen(true);
  }, [updateServerURL]);

  /** 保存更新服务器地址 */
  const handleSaveUrlConfig = useCallback(async () => {
    if (!isElectron()) return;
    const trimmed = urlInput.trim();
    if (!trimmed) {
      toast.warning('请输入更新服务器地址');
      return;
    }
    if (!/^https?:\/\//.test(trimmed)) {
      toast.warning('地址必须以 http:// 或 https:// 开头');
      return;
    }
    try {
      const result = await (window as any).electronAPI.setUpdateServerURL(trimmed);
      if (result?.success) {
        setUpdateServerURL(result.url);
        setUrlDialogOpen(false);
        toast.success('更新服务器地址已保存');
      } else {
        toast.error(result?.error || '保存失败');
      }
    } catch (err: any) {
      toast.error(err?.message || '保存失败');
    }
  }, [urlInput]);

  /** 重置为默认地址 */
  const handleResetUrlConfig = useCallback(async () => {
    const defaultUrl = 'https://liyuancan.cn';
    setUrlInput(defaultUrl);
    if (isElectron() && (window as any).electronAPI?.setUpdateServerURL) {
      try {
        const result = await (window as any).electronAPI.setUpdateServerURL(defaultUrl);
        if (result?.success) {
          setUpdateServerURL(result.url);
          toast.success('已重置为默认地址');
        }
      } catch {
        toast.error('重置失败');
      }
    }
  }, []);

  /** 加载 Token 状态 */
  const loadTokenStatus = useCallback(async () => {
    if (!isElectron() || !(window as any).electronAPI?.getAuthToken) return;
    try {
      const result = await (window as any).electronAPI.getAuthToken();
      if (result) setTokenStatus(result);
    } catch {
      // ignore
    }
  }, []);

  /** 刷新 Token */
  const handleRefreshToken = useCallback(async () => {
    if (!isElectron() || !(window as any).electronAPI?.refreshAuthToken) {
      toast.error('仅桌面客户端支持此操作');
      return;
    }
    const result = await (window as any).electronAPI.refreshAuthToken();
    if (result?.success) {
      toast.success('Token 已刷新');
      await loadTokenStatus();
      // 重新检查更新
      handleCheckUpdate();
    } else {
      toast.error(result?.message || 'Token 刷新失败');
    }
  }, [loadTokenStatus]);

  /** 格式化字节大小 */
  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  /**
   * 点击品牌区域：Electron 环境下用系统默认浏览器打开**默认公网入口**
   * （2026-11-24 用户定案：固定为 https://liyuancan.cn/，不再跟随「更新服务器地址」推导，
   *  避免局域网客户端被带到 http://192.168.x.x:8000 这类内网地址）。
   */
  const handleBrandClick = useCallback(async () => {
    if (!isElectron()) return;

    const url = PUBLIC_WEB_URL;
    try {
      const api = (window as any).electronAPI;
      if (api?.openExternal) {
        await api.openExternal(url);
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
      toast.success(`已在浏览器中打开壹朵蘑菇网页：${url}`);
    } catch (err: any) {
      toast.error(`打开网页失败: ${err.message}`);
    }
  }, []);

  /** 渲染状态图标和文字 */
  const renderStatus = () => {
    switch (updateStatus) {
      case 'checking':
        return (
          <>
            <RefreshCw className="size-4 text-info animate-spin" />
            <span className="text-xs text-info">正在检查更新...</span>
          </>
        );
      case 'latest':
        return (
          <>
            <CheckCircle2 className="size-4 text-success" />
            <span className="text-xs text-success">当前为最新版本</span>
          </>
        );
      case 'available':
      case 'downloading':
        return (
          <>
            <Download className="size-4 text-info animate-bounce" />
            <span className="text-xs text-info">
              正在下载新版本 {updateInfo?.version ? `v${updateInfo.version}` : ''}
            </span>
          </>
        );
      case 'downloaded':
        return (
          <>
            <Rocket className="size-4 text-warning" />
            <span className="text-xs text-warning">
              新版本 v{updateInfo?.version} 已下载，等待安装
            </span>
          </>
        );
      case 'error':
        return (
          <>
            <AlertCircle className="size-4 text-destructive" />
            <span className="text-xs text-destructive">{errorMessage || '检查更新失败'}</span>
          </>
        );
      default:
        return (
          <>
            <CheckCircle2 className="size-4 text-muted-foreground" />
            <span className="text-xs text-muted-foreground">点击检查是否有新版本</span>
          </>
        );
    }
  };

  /** 渲染操作按钮 */
  const renderActionButton = () => {
    if (updateStatus === 'downloaded') {
      return (
        <button
          onClick={handleInstallUpdate}
          className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
        >
          <Rocket className="size-3" />
          立即安装
        </button>
      );
    }

    if (updateStatus === 'downloading') {
      return (
        <button
          disabled
          className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md border border-border bg-background opacity-50 cursor-not-allowed"
        >
          <Download className="size-3 animate-bounce" />
          下载中...
        </button>
      );
    }

    return (
      <button
        onClick={handleCheckUpdate}
        disabled={updateStatus === 'checking'}
        className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors disabled:opacity-50"
      >
        <RefreshCw className={`size-3 ${updateStatus === 'checking' ? 'animate-spin' : ''}`} />
        {updateStatus === 'checking' ? '检查中...' : '检查更新'}
      </button>
    );
  };

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[400px]">
        <DialogHeader>
          <DialogTitle>关于</DialogTitle>
        </DialogHeader>
        <div className="py-4 space-y-4">
          {/* 品牌区域：Electron 客户端中点击打开默认浏览器进入局域网网页 */}
          <div
            onClick={handleBrandClick}
            className={`flex items-center justify-center gap-3 ${isElectron() ? 'cursor-pointer rounded-md p-2 -m-2 hover:bg-accent transition-colors group' : ''}`}
            title={isElectron() ? '点击在浏览器中打开壹朵蘑菇网页' : undefined}
          >
            <div className="size-10 rounded-lg bg-gradient-to-br from-primary to-primary/70 text-primary-foreground flex items-center justify-center text-lg font-bold">
              蘑
            </div>
            <div className="text-center">
              <h3 className="font-semibold flex items-center gap-1.5 justify-center">
                壹朵蘑菇 办公系统
                {isElectron() && <Globe className="size-3 text-muted-foreground group-hover:text-primary transition-colors" />}
              </h3>
              <p className="text-xs text-muted-foreground">版本 {appVersion}</p>
            </div>
          </div>

          {/* 快捷入口：模块排序 / 快速跳转（2026-12-24 从左下角收纳到关于） */}
          {(onOpenNavOrder || onOpenQuickJump) && (
            <div className="border rounded-md p-2 grid grid-cols-2 gap-2">
              {onOpenNavOrder && (
                <button
                  type="button"
                  onClick={onOpenNavOrder}
                  className="flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                  title="调整侧边栏各分组内功能模块的显示顺序"
                >
                  <ArrowUpDown className="size-3.5" />
                  模块排序
                </button>
              )}
              {onOpenQuickJump && (
                <button
                  type="button"
                  onClick={onOpenQuickJump}
                  className="flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                  title="快速跳转到任意功能页（Ctrl+K）"
                >
                  <Search className="size-3.5" />
                  快速跳转
                </button>
              )}
            </div>
          )}

          {/* 检查更新 */}
          <div className="border rounded-md p-3 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {renderStatus()}
              </div>
              {renderActionButton()}
            </div>

            {/* 更新服务器地址配置（仅 Electron 桌面端；2026-11-24 起默认隐藏，见 SHOW_UPDATE_SERVER_CONFIG） */}
            {SHOW_UPDATE_SERVER_CONFIG && isElectron() && (
              <div className="border-t border-border/60 pt-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                    <Server className="size-3" />
                    <span>更新服务器地址</span>
                  </div>
                  <button
                    onClick={handleOpenUrlConfig}
                    className="flex items-center gap-1 px-2 py-0.5 text-2xs text-primary hover:bg-primary/10 rounded transition-colors"
                  >
                    <Settings2 className="size-3" />
                    配置
                  </button>
                </div>
                <div className="text-2xs text-muted-foreground/80 font-mono truncate bg-muted/40 px-2 py-1 rounded border border-border/50">
                  {updateServerURL || 'https://liyuancan.cn'}
                </div>
                <p className="text-2xs text-muted-foreground/70 leading-relaxed">
                  局域网其他客户端需填写服务器所在电脑的 IP 地址，如 <span className="font-mono">http://192.168.1.125:8000</span>
                </p>
              </div>
            )}

            {/* Token 鉴权状态（仅 Electron 桌面端） */}
            {isElectron() && (
              <div className="border-t border-border/60 pt-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                    <KeyRound className="size-3" />
                    <span>鉴权 Token</span>
                  </div>
                  <button
                    onClick={handleRefreshToken}
                    disabled={updateStatus === 'checking' || updateStatus === 'downloading'}
                    className="flex items-center gap-1 px-2 py-0.5 text-2xs text-primary hover:bg-primary/10 rounded transition-colors disabled:opacity-50"
                  >
                    <RefreshCw className="size-3" />
                    刷新 Token
                  </button>
                </div>

                {tokenStatus ? (
                  <div className={`flex items-center gap-1.5 text-2xs px-2 py-1.5 rounded border ${
                    tokenStatus.valid
                      ? 'text-success bg-success/10 border-success/25'
                      : tokenStatus.hasToken
                        ? 'text-warning bg-warning/10 border-warning/25'
                        : 'text-destructive bg-destructive/10 border-destructive/25'
                  }`}>
                    {tokenStatus.valid ? (
                      <>
                        <CheckCircle2 className="size-3 shrink-0" />
                        <span>Token 有效 · 剩余 {tokenStatus.remainingLabel}</span>
                      </>
                    ) : tokenStatus.hasToken ? (
                      <>
                        <AlertTriangle className="size-3 shrink-0" />
                        <span>Token 即将过期 · 剩余 {tokenStatus.remainingLabel}</span>
                      </>
                    ) : (
                      <>
                        <XCircle className="size-3 shrink-0" />
                        <span>Token 已过期，请刷新</span>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="text-2xs text-muted-foreground/70 bg-muted/40 px-2 py-1.5 rounded border border-border/50 flex items-center gap-1.5">
                    <Clock className="size-3 shrink-0" />
                    <span>点击「检查更新」自动获取 Token</span>
                  </div>
                )}

                <p className="text-2xs text-muted-foreground/70 leading-relaxed">
                  Token 用于验证客户端身份，有效期 24 小时，过期后自动刷新。
                </p>
              </div>
            )}

            {/* 下载进度条 */}
            {updateStatus === 'downloading' && downloadProgress && (
              <div className="space-y-1.5">
                <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary rounded-full transition-all duration-300"
                    style={{ width: `${downloadProgress.percent}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-2xs text-muted-foreground">
                  <span>{downloadProgress.percent}%</span>
                  <span>
                    {formatBytes(downloadProgress.transferred)} / {formatBytes(downloadProgress.total)}
                    {downloadProgress.bytesPerSecond > 0 && (
                      <span className="ml-1">({formatBytes(downloadProgress.bytesPerSecond)}/s)</span>
                    )}
                  </span>
                </div>
              </div>
            )}

            {/* 非 Electron 提示 */}
            {!isElectron() && (
              <div className="flex items-start gap-1.5 text-2xs text-warning/80 leading-relaxed">
                <WifiOff className="size-3 shrink-0 mt-0.5" />
                <span>当前为网页版，请使用桌面客户端体验自动更新功能。</span>
              </div>
            )}

            <div className="flex items-start gap-1.5 text-2xs text-muted-foreground/70 leading-relaxed">
              <ExternalLink className="size-3 shrink-0 mt-0.5" />
              <span>更新说明：安装至原文件夹后，系统将自动保留您的人员、考勤、计件等所有操作数据，仅替换程序文件。</span>
            </div>
          </div>

          <div className="bg-muted/50 rounded-md p-3 text-xs text-muted-foreground space-y-1 text-center">
            <p className="font-medium text-foreground">仅限企业内部使用</p>
            <p>本系统用于行政工作及产能管理</p>
          </div>
          <div className="text-xs text-muted-foreground/60 text-center">
            壹朵蘑菇 &copy; {new Date().getFullYear()}
          </div>
        </div>
      </DialogContent>
    </Dialog>

    {/* 更新服务器地址配置弹窗 */}
    <Dialog open={urlDialogOpen} onOpenChange={setUrlDialogOpen}>
      <DialogContent className="w-[420px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Server className="size-4 text-primary" />
            配置更新服务器地址
          </DialogTitle>
        </DialogHeader>
        <div className="py-4 space-y-3">
          <p className="text-xs text-muted-foreground leading-relaxed">
            本机使用默认地址即可。局域网内其他客户端需要填写<b>运行更新服务器的电脑</b>的 IP 地址。
          </p>

          <div className="space-y-2">
            <label className="text-xs font-medium text-foreground">服务器地址</label>
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://liyuancan.cn"
              className="w-full px-3 py-2 text-sm rounded-md border border-input bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <p className="text-2xs text-muted-foreground">
              填写服务器连接地址（http:// 或 https:// 开头），系统会自动定位更新文件，无需手动加 /updates
            </p>
          </div>

          <div className="bg-muted/50 rounded-md p-2.5 space-y-1">
            <p className="text-2xs font-medium text-foreground">示例</p>
            <div className="flex items-center gap-2 text-2xs text-muted-foreground">
              <span className="font-mono bg-background px-1.5 py-0.5 rounded border border-border">https://liyuancan.cn</span>
              <span>服务器默认地址</span>
            </div>
            <div className="flex items-center gap-2 text-2xs text-muted-foreground">
              <span className="font-mono bg-background px-1.5 py-0.5 rounded border border-border">http://192.168.1.125:8000</span>
              <span>局域网客户端</span>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              onClick={handleResetUrlConfig}
              className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-md border border-border hover:bg-accent transition-colors"
            >
              <RotateCcw className="size-3" />
              恢复默认
            </button>
            <button
              onClick={handleSaveUrlConfig}
              className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              <Save className="size-3" />
              保存
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
