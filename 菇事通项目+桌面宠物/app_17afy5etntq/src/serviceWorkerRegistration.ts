/**
 * ServiceWorker 清理（2026-09-15）
 *
 * 背景：历史版本的 sw.js（根作用域「/」离线缓存）在部分环境会以失效的
 * Response 对象应答请求（DevTools 报 "The FetchEvent ... resulted in a network
 * error response: the object was used after its context was freed" / 
 * "TypeError: Failed to convert value to \"Response\""），造成页面偶发加载失败；
 * 且缓存优先策略在频繁发版下容易向用户吐旧资源。
 *
 * 决策：应用始终在线使用，离线缓存无收益——彻底停止注册，并在启动时
 * 注销所有遗留 SW、清理其缓存；若页面此前受 SW 控制，注销后整页刷新一次
 * 以彻底脱离控制（sessionStorage 防刷新循环）。
 */

const SW_RELOAD_FLAG = 'mogu_sw_cleanup_reloaded';

export function cleanupServiceWorkers(): void {
  if (typeof window === 'undefined' || (window as any).electronAPI) {
    return;
  }
  if (!('serviceWorker' in navigator)) {
    return;
  }

  const hadController = !!navigator.serviceWorker.controller;

  navigator.serviceWorker.getRegistrations()
    .then((regs) => {
      if (regs.length > 0) {
        for (const reg of regs) {
          reg.unregister().catch(() => {});
        }
        console.log(`[SW] 已注销 ${regs.length} 个遗留 Service Worker（应用已改为纯在线模式，不再使用离线缓存）`);
      }

      // 页面此前受 SW 控制：注销后整页刷新一次，彻底脱离 SW 接管
      if (hadController) {
        try {
          if (!sessionStorage.getItem(SW_RELOAD_FLAG)) {
            sessionStorage.setItem(SW_RELOAD_FLAG, '1');
            window.location.reload();
            return;
          }
          sessionStorage.removeItem(SW_RELOAD_FLAG);
        } catch { /* ignore */ }
      }
    })
    .catch(() => {});

  // 清理 SW 遗留的缓存存储
  if ('caches' in window) {
    caches.keys()
      .then((names) => {
        for (const name of names) {
          if (name.startsWith('mogu-app')) {
            caches.delete(name).catch(() => {});
          }
        }
      })
      .catch(() => {});
  }
}
