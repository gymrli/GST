/**
 * 菇事通 - 更新服务器 Token 鉴权模块
 *
 * 提供基于 HMAC-SHA256 的 Token 签发与验证，用于保护更新服务器的 API 端点。
 * 支持密钥文件自动生成、Token 过期机制以及服务器启动过渡期放行。
 *
 * 主要功能：
 *   loadOrCreateSecretKey  — 加载或生成 32 字节服务端密钥
 *   issueToken             — 签发新 Token
 *   verifyToken            — 验证 Token 完整性与有效期
 *   authMiddleware          — HTTP 请求鉴权中间件
 *   parseTokenFromUrl      — 从 URL 中提取 token 参数
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** 默认密钥文件路径 */
const DEFAULT_KEY_PATH = path.join(
  process.env.APPDATA || process.env.LOCALAPPDATA || '',
  '菇事通',
  'server-secret.key'
);

/** 默认 Token 有效期（24 小时） */
const DEFAULT_TTL_MS = 86400000;

/** 默认过渡期（10 分钟） */
const DEFAULT_GRACE_PERIOD_MS = 600000;

/**
 * 从指定路径读取密钥文件，若不存在则生成 32 字节随机密钥并写入文件。
 *
 * @param {string} [keyPath] - 密钥文件路径，默认 %APPDATA%/菇事通/server-secret.key
 * @returns {Buffer} 32 字节密钥
 */
export function loadOrCreateSecretKey(keyPath) {
  const targetPath = keyPath || DEFAULT_KEY_PATH;

  if (fs.existsSync(targetPath)) {
    const key = fs.readFileSync(targetPath);
    if (key.length === 32) {
      return key;
    }
  }

  const dirname = path.dirname(targetPath);
  if (!fs.existsSync(dirname)) {
    fs.mkdirSync(dirname, { recursive: true });
  }

  const key = crypto.randomBytes(32);
  fs.writeFileSync(targetPath, key);
  return key;
}

/**
 * 使用服务端密钥签发 Token。
 *
 * @param {Buffer} secretKey - 32 字节服务端密钥（由 loadOrCreateSecretKey 返回）
 * @param {number} [ttlMs] - Token 有效期（毫秒），默认 86400000（24小时）
 * @returns {{ id: string, createdAt: number, expiresAt: number, hmac: string }} Token 对象
 */
export function issueToken(secretKey, ttlMs) {
  const now = Date.now();
  const id = crypto.randomBytes(16).toString('hex');
  const createdAt = now;
  const expiresAt = now + (ttlMs || DEFAULT_TTL_MS);

  const hmacKey = crypto.createHash('sha256').update(secretKey).digest();
  const hmac = crypto
    .createHmac('sha256', hmacKey)
    .update(id + createdAt + expiresAt)
    .digest('hex');

  return { id, createdAt, expiresAt, hmac };
}

/**
 * 验证 Token 的 HMAC 完整性与有效期。
 *
 * @param {Buffer} secretKey - 32 字节服务端密钥
 * @param {{ id: string, createdAt: number, expiresAt: number, hmac: string }} tokenObj - 待验证的 Token 对象
 * @returns {{ valid: true } | { valid: false, reason: string }}
 */
export function verifyToken(secretKey, tokenObj) {
  if (!tokenObj || typeof tokenObj !== 'object') {
    return { valid: false, reason: 'invalid_format' };
  }

  const { id, createdAt, expiresAt, hmac } = tokenObj;

  if (typeof id !== 'string' || typeof createdAt !== 'number' ||
      typeof expiresAt !== 'number' || typeof hmac !== 'string') {
    return { valid: false, reason: 'invalid_format' };
  }

  if (Date.now() >= expiresAt) {
    return { valid: false, reason: 'token_expired' };
  }

  const hmacKey = crypto.createHash('sha256').update(secretKey).digest();
  const expectedHmac = crypto
    .createHmac('sha256', hmacKey)
    .update(id + createdAt + expiresAt)
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHmac, 'hex');
  const actualBuf = Buffer.from(hmac, 'hex');

  if (expectedBuf.length !== actualBuf.length) {
    return { valid: false, reason: 'hmac_mismatch' };
  }

  if (!crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return { valid: false, reason: 'hmac_mismatch' };
  }

  return { valid: true };
}

/**
 * 从请求 URL 中提取 token 查询参数。
 *
 * @param {string} reqUrl - 请求 URL（含查询字符串）
 * @returns {string|null} token 字符串或 null
 */
export function parseTokenFromUrl(reqUrl) {
  try {
    const url = new URL(`http://localhost${reqUrl}`);
    return url.searchParams.get('token');
  } catch {
    return null;
  }
}

/**
 * HTTP 请求鉴权中间件。
 *
 * 从 URL 查询参数提取 token，验证通过则放行，失败则返回 401。
 * 支持服务器启动过渡期（grace period），在过渡期内无 Token 请求也可放行。
 *
 * @param {Buffer} secretKey - 32 字节服务端密钥
 * @param {object} [options] - 中间件选项
 * @param {number} [options.startTime] - 服务器启动时间戳（毫秒）
 * @param {number} [options.gracePeriodMs] - 过渡期毫秒数，默认 600000（10分钟）
 * @returns {Function} 中间件函数 (req, res, next) => void
 */
export function authMiddleware(secretKey, options) {
  const startTime = options?.startTime || 0;
  const gracePeriodMs = options?.gracePeriodMs || DEFAULT_GRACE_PERIOD_MS;

  return (req, res, next) => {
    const tokenStr = parseTokenFromUrl(req.url);

    if (tokenStr) {
      try {
        const tokenObj = JSON.parse(
          Buffer.from(tokenStr, 'base64').toString('utf8')
        );
        const result = verifyToken(secretKey, tokenObj);
        if (result.valid) {
          return next();
        }
      } catch {
        // Token 解析失败，继续走过渡期检查
      }
    }

    // 过渡期检查：服务器启动初期允许无 Token 请求
    if (startTime && (Date.now() - startTime) < gracePeriodMs) {
      req.__bypassAuth = true;
      return next();
    }

    res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'invalid_token', message: 'Token 无效或已过期' }));
  };
}