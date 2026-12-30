/**
 * Web 端 Service Worker 注册
 * ---------------------------------------------------------------
 * 只在 Web 生产构建里注册：
 *   - 必须是安全上下文（https / localhost），局域网 http 会静默跳过
 *   - base 从导出产物里的资源绝对路径反推（等价于 app.json 的 baseUrl），
 *     sw.js 与它同目录，作用域精确锁在 /app-os/ 或 /app-mobile/ 下
 *   - 注册失败一律吞掉，绝不影响页面本身
 */
export function registerServiceWorker(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (typeof navigator === 'undefined') return;
  if (process.env.NODE_ENV !== 'production') return;

  const sw = (navigator as any).serviceWorker;
  if (!sw) return;

  const { protocol, hostname, pathname } = window.location;
  const secure =
    protocol === 'https:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]';
  if (!secure) return;

  const base = resolveBase(pathname);

  const onReady = () => {
    sw.register(`${base}sw.js`, { scope: base }).catch(() => {
      /* 注册失败（如服务器未放行 sw.js）不影响页面使用 */
    });
  };

  if (document.readyState === 'complete') onReady();
  else window.addEventListener('load', onReady, { once: true });
}

/** 计算应用根路径，始终以 / 结尾，例如 /app-os/ */
function resolveBase(pathname: string): string {
  // ① 从产物里的 /_expo/ 绝对路径反推，最贴合实际部署前缀
  const el = document.querySelector(
    'link[rel="preload"][href*="/_expo/"], script[src*="/_expo/"]',
  ) as HTMLElement | null;
  const asset = el?.getAttribute('href') || el?.getAttribute('src') || '';
  const idx = asset.indexOf('/_expo/');
  if (idx >= 0) return asset.slice(0, idx + 1) || '/';

  // ② 兜底：构建期注入的 baseUrl
  const env = (typeof process !== 'undefined' && process?.env?.EXPO_BASE_URL) || '';
  if (env) return env === '/' ? '/' : env.replace(/\/+$/, '') + '/';

  // ③ 再兜底：取路径首段（/app-os/login → /app-os/）
  const m = /^\/([^/]+)/.exec(pathname);
  return m ? `/${m[1]}/` : '/';
}
