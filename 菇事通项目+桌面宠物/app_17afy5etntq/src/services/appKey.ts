/**
 * 数据同步端点 App Key（2026-12-06 服务端安全加固配套）
 *
 * 背景
 * ------------------------------------------------------------
 * /api/upload、/api/data* 等历史端点为了兼容不带密钥的存量客户端，服务端一直是免鉴权的，
 * 代价是「知道域名就能写数据、拉全量」。服务端已加入 App Key 门禁（app.js 的 dataApiGate）：
 *   DATA_API_AUTH=soft   —— 缺 Key 也放行，只统计（当前默认，给旧版本留兼容期）
 *   DATA_API_AUTH=strict —— 缺 Key / Key 错误一律 403
 *
 * 客户端 0.3.120 起在所有 /api/ 请求上附带 x-app-key，等旧版本占比降下来后
 * 把服务端切成 strict 即可收口。
 *
 * ⚠️ 这是「提高门槛」而不是「密码学防护」：Key 会打进前端产物，能被有心的攻击者提取。
 *    真正的防线是不再把身份证明写死在客户端（见 B 档：字段加密 / 会话鉴权）。
 *    但配合 nginx 限速与 fail2ban，能挡掉绝大多数扫描器与顺手牵羊的脚本。
 */

/** 请求头名（服务端 app.js 读取 x-app-key） */
export const APP_KEY_HEADER = 'x-app-key';

/** 与服务端 /etc/app-server.env 的 DATA_API_KEY 必须保持一致 */
export const APP_KEY = '9fbc2326a4b23b9a6ef8aeb68b8d91c925cedfb885e3c48926e5b61eb871886a';

/**
 * 给请求头补上 App Key（已存在则不覆盖，便于测试时临时替换）
 * 只对 `/api/` 路径生效，静态资源与第三方地址不加。
 */
export function withAppKeyHeaders(url: string, headers?: HeadersInit): Headers {
  const h = new Headers(headers || {});
  if (url.includes('/api/') && !h.has(APP_KEY_HEADER)) {
    h.set(APP_KEY_HEADER, APP_KEY);
  }
  return h;
}
