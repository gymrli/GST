import { useState, useEffect, useCallback, useRef } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Download, CheckCircle2, AlertCircle, Monitor, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

interface DownloadClientDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** 更新服务器地址（自动适配当前访问的主机名，Electron file:// 环境下回退到自有域名） */
const UPDATE_SERVER_URL = typeof window !== 'undefined' && window.location.hostname
  ? `${window.location.protocol}//${window.location.hostname}/updates`
  : 'https://liyuancan.cn/updates';

/** 是否在 Electron 环境中 */
function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}

interface LatestInfo {
  version: string;
  fileName: string;
  size: number;
  releaseDate: string;
}

export default function DownloadClientDialog({ open, onOpenChange }: DownloadClientDialogProps) {
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [latestInfo, setLatestInfo] = useState<LatestInfo | null>(null);
  const [error, setError] = useState<string>('');
  const [done, setDone] = useState(false);
  const progressCallbackRef = useRef<((e: any, data: any) => void) | null>(null);

  /** 获取最新版本信息 */
  const fetchLatestInfo = useCallback(async () => {
    setLoading(true);
    setError('');
    setLatestInfo(null);
    try {
      const resp = await fetch(`${UPDATE_SERVER_URL}/latest.yml`, { cache: 'no-cache' });
      if (!resp.ok) {
        throw new Error(`无法获取版本信息 (HTTP ${resp.status})`);
      }
      const text = await resp.text();
      // 解析 latest.yml（electron-builder 生成的 YAML 格式）
      const lines = text.split('\n');
      let version = '';
      let fileName = '';
      let size = 0;
      let releaseDate = '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('version:')) {
          version = trimmed.substring(8).trim();
        } else if (trimmed.startsWith('- url:')) {
          // files 列表中的 url 字段
          if (!fileName) fileName = trimmed.substring(6).trim();
        } else if (trimmed.startsWith('path:')) {
          // 顶层 path 字段（优先使用）
          fileName = trimmed.substring(5).trim();
        } else if (trimmed.startsWith('size:')) {
          size = parseInt(trimmed.substring(5).trim(), 10);
        } else if (trimmed.startsWith('releaseDate:')) {
          releaseDate = trimmed.substring(12).trim().replace(/['"]/g, '');
        }
      }
      if (!version || !fileName) {
        throw new Error('版本信息解析失败');
      }
      setLatestInfo({ version, fileName, size, releaseDate });
    } catch (err: any) {
      const msg = err?.message || '';
      if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('ERR_CONNECTION_REFUSED')) {
        setError('更新服务器未启动，无法获取下载信息。请先在「服务器管理」中启动更新服务器，或联系管理员获取安装包。');
      } else {
        setError(msg || '获取版本信息失败，请检查网络或服务器是否正常运行');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  /** 获取版本信息 */
  useEffect(() => {
    if (open) {
      fetchLatestInfo();
      setDone(false);
      setProgress(0);
      setDownloading(false);
    }
  }, [open, fetchLatestInfo]);

  /** 监听 Electron 下载进度 */
  useEffect(() => {
    if (!isElectron() || !(window as any).electronAPI?.onClientDownloadProgress) return;

    const callback = (_e: any, data: any) => {
      if (data?.percent !== undefined) {
        setProgress(data.percent);
        if (data.percent >= 100) {
          setDownloading(false);
          setDone(true);
        }
      }
    };
    progressCallbackRef.current = callback;
    (window as any).electronAPI.onClientDownloadProgress(callback);

    return () => {
      if ((window as any).electronAPI?.removeClientDownloadListeners) {
        (window as any).electronAPI.removeClientDownloadListeners();
      }
    };
  }, []);

  /** 格式化文件大小 */
  const formatSize = (bytes: number): string => {
    if (bytes === 0) return '0 MB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  };

  /** 下载客户端 */
  const handleDownload = useCallback(async () => {
    if (!latestInfo) return;

    const downloadUrl = `${UPDATE_SERVER_URL}/${latestInfo.fileName}`;

    if (isElectron() && (window as any).electronAPI?.downloadClient) {
      // Electron 环境：通过 IPC 下载，支持选择保存位置
      setDownloading(true);
      setProgress(0);
      setError('');

      try {
        const result = await (window as any).electronAPI.downloadClient({
          url: downloadUrl,
          fileName: latestInfo.fileName,
        });

        if (result?.success) {
          setProgress(100);
          setDone(true);
          toast.success(`客户端已下载到：${result.savePath}`);
        } else if (result?.canceled) {
          setDownloading(false);
          // 用户取消，不显示错误
        } else {
          setError(result?.message || '下载失败');
          setDownloading(false);
        }
      } catch (err: any) {
        setError(err?.message || '下载失败');
        setDownloading(false);
      }
    } else {
      // Web 环境：直接触发浏览器下载
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = latestInfo.fileName;
      link.target = '_blank';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setDone(true);
      toast.success('开始下载客户端，请在浏览器下载列表中查看');
    }
  }, [latestInfo]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[420px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Monitor className="size-5 text-primary" />
            下载客户端
          </DialogTitle>
        </DialogHeader>
        <div className="py-4 space-y-4">
          {/* 系统提示 */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-warning/10 border border-warning/25">
            <AlertCircle className="size-4 text-warning shrink-0" />
            <span className="text-xs text-warning">仅支持 Win64 位系统</span>
          </div>

          {/* 版本信息 */}
          {loading && (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="size-5 text-muted-foreground animate-spin" />
              <span className="ml-2 text-sm text-muted-foreground">正在获取版本信息...</span>
            </div>
          )}

          {error && !loading && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-md bg-destructive/10 border border-destructive/25">
              <AlertCircle className="size-4 text-destructive shrink-0 mt-0.5" />
              <span className="text-xs text-destructive">{error}</span>
            </div>
          )}

          {latestInfo && !loading && (
            <div className="space-y-3">
              <div className="flex items-center justify-between p-3 rounded-md bg-muted/50">
                <div className="flex items-center gap-3">
                  <div className="size-10 rounded-lg bg-gradient-to-br from-primary to-primary/70 text-primary-foreground flex items-center justify-center text-sm font-bold">
                    蘑
                  </div>
                  <div>
                    <p className="text-sm font-semibold">壹朵蘑菇 办公系统</p>
                    <p className="text-xs text-muted-foreground">版本 v{latestInfo.version}</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">文件大小</p>
                  <p className="text-sm font-medium">{formatSize(latestInfo.size)}</p>
                </div>
              </div>

              {/* 下载进度 */}
              {downloading && (
                <div className="space-y-1.5">
                  <div className="w-full h-2 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-primary rounded-full transition-all duration-300"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>正在下载...</span>
                    <span>{progress}%</span>
                  </div>
                </div>
              )}

              {/* 下载完成 */}
              {done && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-success/10 border border-success/25">
                  <CheckCircle2 className="size-4 text-success shrink-0" />
                  <span className="text-xs text-success">下载完成！请运行安装包进行安装。</span>
                </div>
              )}
            </div>
          )}

          {/* 操作按钮 */}
          <div className="flex items-center gap-2">
            {!done && (
              <button
                onClick={handleDownload}
                disabled={loading || downloading || !latestInfo}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Download className="size-4" />
                {downloading ? '下载中...' : '下载安装包'}
              </button>
            )}
            {done && (
              <button
                onClick={() => onOpenChange(false)}
                className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
              >
                关闭
              </button>
            )}
            {!done && (
              <button
                onClick={() => onOpenChange(false)}
                className="px-4 py-2 text-sm font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
              >
                取消
              </button>
            )}
          </div>

          {/* 说明 */}
          <div className="text-2xs text-muted-foreground/60 text-center leading-relaxed">
            下载后运行安装包即可安装客户端，安装时可选择安装目录。
            <br />
            安装不会影响已登录的账号和操作数据。
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
