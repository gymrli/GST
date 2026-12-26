/**
 * 认证 / 业务 API 地址解析（2026-12-12 新增，从 main.ts 抽出便于单测）
 *
 * 自有域名拆成两个入口，各管一件事：
 *   - https://liyuancan.cn        → 更新包静态目录（nginx 的 /updates/ 直接映射磁盘）
 *   - https://api.liyuancan.cn    → 后端（/api/*：登录、数据、token）
 *
 * 之前取 Token 是拿「更新服务器地址 + /api/auth/token」拼出来的，
 * 请求打到了 liyuancan.cn/api/auth/token —— 那台只发静态文件，没有 /api，
 * 必然失败，客户端「关于」里就一直显示「Token 获取失败 / 已过期」。
 *
 * 规则：
 *   - 主域（liyuancan.cn / www.liyuancan.cn）→ 换成 API 子域；
 *   - 内网 / 自建服务器（IP、局域网域名、带端口）→ 原样使用（那台自己就有 /api）；
 *   - 解析不了 → 回落 API 子域。
 */

export const PUBLIC_API_BASE_URL = 'https://api.liyuancan.cn';

/** 主域集合：这些域名只承载静态更新包，认证请求必须换子域 */
const STATIC_ONLY_HOSTS = new Set(['liyuancan.cn', 'www.liyuancan.cn']);

export function resolveAuthApiBase(serverUrl: string): string {
  const trimmed = String(serverUrl || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/updates\/?$/, '');
  if (!trimmed) return PUBLIC_API_BASE_URL;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    if (STATIC_ONLY_HOSTS.has(host)) return PUBLIC_API_BASE_URL;
    return trimmed;
  } catch {
    return PUBLIC_API_BASE_URL;
  }
}
