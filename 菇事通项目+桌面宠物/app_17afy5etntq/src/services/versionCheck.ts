/**
 * 版本漂移检测（仅 Web 端）
 *
 * 场景：用户页面长时间停留，期间服务器发布了新版本——旧页面的懒加载分块
 * 已被新构建替换，点击其他页面会加载失败（白屏）。
 *
 * 方案：vite 构建时在产物根目录生成 version.json（含版本号+构建时间），
 * 本模块在窗口聚焦/切回前台/定时（5 分钟）时拉取比对；不一致则用 toast
 * 提示用户刷新（含「立即刷新」按钮），从源头避免分块 404。
 *
 * Electron 客户端（file:// 或本机自带服务）与开发模式自动跳过。
 */

import { toast } from 'sonner';

declare const __APP_VERSION__: string;

const TOAST_ID = 'mogu-version-update';
let started = false;

function shouldRun(): boolean {
  if (typeof window === 'undefined') return false;
  if (import.meta.env.DEV) return false;
  // file:// 协议（Electron 本地加载）无法 fetch，跳过
  if (window.location.protocol === 'file:') return false;
  return true;
}

async function checkOnce() {
  try {
    const res = await fetch(`./version.json?_t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const info = await res.json();
    if (info?.version && info.version !== __APP_VERSION__) {
      toast('系统已发布新版本，请刷新页面以继续使用', {
        id: TOAST_ID,
        description: `当前页面版本 ${__APP_VERSION__}，服务器最新版本 ${info.version}`,
        duration: Infinity,
        action: {
          label: '立即刷新',
          onClick: () => window.location.reload(),
        },
      });
    }
  } catch {
    // 网络异常时静默忽略（下个周期重试）
  }
}

export function startVersionCheck() {
  if (started || !shouldRun()) return;
  started = true;

  window.addEventListener('focus', checkOnce);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkOnce();
  });
  window.setInterval(checkOnce, 5 * 60 * 1000);
  // 启动后延迟首检，避开初始化网络高峰
  window.setTimeout(checkOnce, 15_000);
}
