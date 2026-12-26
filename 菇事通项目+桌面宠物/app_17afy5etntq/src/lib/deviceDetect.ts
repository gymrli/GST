/**
 * 设备类型检测工具
 *
 * 基于 User-Agent + 触摸能力判断当前设备是手机/平板还是桌面电脑。
 * 用于在页面加载时自动跳转到对应的前端（PC 端 / 移动端）。
 */

/**
 * 判断当前设备是否为移动设备（手机或平板）
 *
 * 判断依据：
 *   1. User-Agent 中包含明确的移动设备关键词
 *   2. iPad（iOS 13+ 伪装为 Macintosh，但支持多点触摸）
 *   3. 小屏触摸设备（宽度 < 768 且 UA 含 Mobi）
 */
export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;

  const ua = navigator.userAgent || '';

  // 1. 明确的手机/平板 UA 关键词
  const mobileKeywords = /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini|Windows Phone|Silk|Kindle/i;
  if (mobileKeywords.test(ua)) return true;

  // 2. iPad（iOS 13 之前 UA 含 iPad；iOS 13+ 伪装为 MacIntel，但 maxTouchPoints > 1）
  if (/iPad/.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;

  // 3. 小屏 + 触摸 + UA 含 Mobi
  if (window.innerWidth < 768 && /Mobi/i.test(ua) && navigator.maxTouchPoints > 0) {
    return true;
  }

  return false;
}

/**
 * 获取移动端前端的 URL
 *
 * 生产环境：同域名下的 /mobile/ 路径
 * 开发环境：移动端 dev server 地址（http://localhost:5174/）
 */
export function getMobileAppUrl(): string {
  const isDev = import.meta.env.DEV;
  if (isDev) {
    return 'http://localhost:5174/';
  }
  return `${window.location.origin}/mobile/`;
}

/**
 * 获取 PC 端前端的 URL
 *
 * 生产环境：同域名下的 /app/ 路径
 * 开发环境：PC 端 dev server 地址（http://localhost:8001/）
 */
export function getDesktopAppUrl(): string {
  const isDev = import.meta.env.DEV;
  if (isDev) {
    return 'http://localhost:8001/';
  }
  return `${window.location.origin}/app/`;
}
