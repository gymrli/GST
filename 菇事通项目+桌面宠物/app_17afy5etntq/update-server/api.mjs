/**
 * 菇事通 - API 路由处理模块
 *
 * 提供 RESTful API 端点，接收客户端数据上传、日志、编辑记录等
 * 所有 /api/ 前缀的请求由本模块处理
 *
 * 主要端点：
 *   POST /api/upload          — 单条数据上传
 *   POST /api/upload/batch    — 批量数据上传（单事务）
 *   POST /api/logs            — 客户端日志上传（按用户去重）
 *   POST /api/edit-record     — 编辑模块修改记录上传
 *   POST /api/auth/token      — 启动口令换取短期 HMAC Token
 *   POST /api/auth/login      — 用户登录
 *   POST /api/auth/register   — 用户注册
 *   GET  /api/data            — 查询客户端数据（供管理看板使用）
 *   GET  /api/stats           — 数据库统计信息
 *   GET  /api/health          — 健康检查
 */

import crypto from 'node:crypto';
import {
  getDb,
  isDbAvailable,
  insertClientData,
  insertClientDataBatch,
  isDataHashExists,
  insertEditRecord,
  createUser,
  verifyUser,
  queryClientData,
  getDbStats,
  insertOperationLog,
  insertOperationLogBatch,
  queryOperationLogs,
} from './db.mjs';
import { issueToken, loadOrCreateSecretKey } from './auth.mjs';

const _secretKey = loadOrCreateSecretKey();

/**
 * 启动口令（签发更新 Token 的唯一凭据）
 *
 * 2026-12-26 修复：此前 /api/auth/token 只校验「startupKey 是非空字符串」，
 * 任意值都能换取 24h Token，与 Electron 侧 secrets.ts 的 STARTUP_SECRET 校验
 * 完全脱节。现改为与部署方约定的口令做定长哈希比较（可用环境变量覆盖）。
 */
const EXPECTED_STARTUP_KEY = process.env.STARTUP_SECRET || '742540124';

function isStartupKeyValid(input) {
  if (typeof input !== 'string' || !input) return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(EXPECTED_STARTUP_KEY).digest();
  return crypto.timingSafeEqual(a, b);
}

/** 规整 URL 里逐页参数为安全整数（非法值交给 db 层回退默认值） */
function parseLimitOffset(params, defaultLimit) {
  const rawLimit = params.get('limit');
  const rawOffset = params.get('offset');
  const limit = rawLimit === null ? defaultLimit : parseInt(rawLimit, 10);
  const offset = rawOffset === null ? 0 : parseInt(rawOffset, 10);
  return {
    limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 1000) : defaultLimit,
    offset: Number.isFinite(offset) && offset > 0 ? offset : 0,
  };
}

/** 数据库不可用时返回 503 */
function dbUnavailable(res) {
  sendJson(res, 503, { success: false, error: '数据库服务暂不可用，更新文件服务正常运行' });
  return true;
}

/** 解析 JSON 请求体 */
function parseBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('JSON 解析失败'));
      }
    });
    req.on('error', reject);
  });
}

/** 发送 JSON 响应 */
function sendJson(res, statusCode, data) {
  const json = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
  });
  res.end(json);
}

/** 获取客户端 IP */
function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) return forwarded.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

/** 计算数据哈希（用于去重） */
function computeHash(data) {
  const str = typeof data === 'string' ? data : JSON.stringify(data);
  return crypto.createHash('sha256').update(str).digest('hex');
}

/** 格式化当前时间 */
function now() {
  return new Date().toISOString();
}

/**
 * API 路由入口
 * @param {object} req - HTTP 请求对象
 * @param {object} res - HTTP 响应对象
 * @param {URL} urlObj - 已解析的 URL 对象
 * @returns {Promise<boolean>} 是否已处理（true=已处理，false=非API路由）
 */
export async function handleApiRequest(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method || 'GET';

  // 非 /api/ 前缀的请求，交给静态文件处理
  if (!pathname.startsWith('/api/')) {
    return false;
  }

  try {
    // === Token 获取（无需鉴权） ===
    if (pathname === '/api/auth/token' && method === 'POST') {
      const body = await parseBody(req);
      const { startupKey } = body;

      if (!isStartupKeyValid(startupKey)) {
        sendJson(res, 401, { success: false, error: 'invalid_startup_key' });
        return true;
      }

      const tokenObj = issueToken(_secretKey, 86400000);
      sendJson(res, 200, { success: true, token: tokenObj });
      return true;
    }

    // === 健康检查 ===
    if (pathname === '/api/health' && method === 'GET') {
      const dbOk = isDbAvailable();
      sendJson(res, 200, { status: 'ok', timestamp: now(), service: 'mogu-update-server', db: dbOk ? 'ok' : 'unavailable' });
      return true;
    }

    // === 以下端点需要数据库，检查可用性 ===
    if (!isDbAvailable()) {
      return dbUnavailable(res);
    }

    // === 数据库统计 ===
    if (pathname === '/api/stats' && method === 'GET') {
      const stats = getDbStats();
      sendJson(res, 200, { success: true, data: stats });
      return true;
    }

    // === 数据上传（单条） ===
    if (pathname === '/api/upload' && method === 'POST') {
      const body = await parseBody(req);
      const { client_id, data_type, payload, upload_time, user_id, username } = body;

      if (!client_id || !data_type || payload === undefined) {
        sendJson(res, 400, { success: false, error: '缺少必填字段: client_id, data_type, payload' });
        return true;
      }

      const dataHash = computeHash(payload);
      // 去重检查（按用户隔离）：如果该用户已有相同哈希数据，跳过
      if (isDataHashExists(dataHash, user_id ?? null)) {
        sendJson(res, 200, { success: true, message: '数据已存在（去重跳过）', duplicate: true });
        return true;
      }

      const id = insertClientData({
        client_id,
        client_ip: getClientIp(req),
        upload_time: upload_time || now(),
        data_type,
        payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
        data_hash: dataHash,
        user_id: user_id ?? null,
        username: username ?? null,
      });

      sendJson(res, 201, { success: true, id, message: '数据已接收' });
      return true;
    }

    // === 批量数据上传 ===
    if (pathname === '/api/upload/batch' && method === 'POST') {
      const body = await parseBody(req);
      const { client_id, items, user_id, username } = body;

      if (!client_id || !Array.isArray(items)) {
        sendJson(res, 400, { success: false, error: '缺少必填字段: client_id, items(数组)' });
        return true;
      }

      const clientIp = getClientIp(req);
      const batch = [];
      let errors = 0;

      for (const item of items) {
        try {
          if (!item || !item.data_type || item.payload === undefined) {
            errors++;
            continue;
          }
          // user_id 以请求体为准，兼容 item 级别覆盖
          batch.push({
            client_id,
            client_ip: clientIp,
            upload_time: item.upload_time || now(),
            data_type: item.data_type,
            payload: typeof item.payload === 'string' ? item.payload : JSON.stringify(item.payload),
            data_hash: computeHash(item.payload),
            user_id: item.user_id ?? user_id ?? null,
            username: item.username ?? username ?? null,
          });
        } catch {
          errors++;
        }
      }

      const { inserted, duplicates, errors: insertErrors } = insertClientDataBatch(batch);
      sendJson(res, 201, {
        success: true,
        inserted,
        duplicates,
        errors: errors + insertErrors,
        total: items.length,
      });
      return true;
    }

    // === 客户端日志上传 ===
    if (pathname === '/api/logs' && method === 'POST') {
      const body = await parseBody(req);
      const { client_id, logs, user_id, username } = body;

      if (!client_id || !Array.isArray(logs)) {
        sendJson(res, 400, { success: false, error: '缺少必填字段: client_id, logs(数组)' });
        return true;
      }

      const clientIp = getClientIp(req);
      const batch = [];

      for (const log of logs) {
        try {
          if (!log || typeof log !== 'object') continue;
          batch.push({
            client_id,
            client_ip: clientIp,
            upload_time: log.timestamp || now(),
            data_type: `log_${log.level || 'info'}`,
            payload: JSON.stringify(log),
            data_hash: computeHash(log),
            // 修复：此前去重未区分用户，不同用户的同内容日志会被误判重复跳过
            user_id: log.user_id ?? user_id ?? null,
            username: log.username ?? username ?? null,
          });
        } catch { /* ignore individual log errors */ }
      }

      const { inserted, duplicates } = insertClientDataBatch(batch);

      sendJson(res, 201, { success: true, inserted, duplicates, total: logs.length });
      return true;
    }

    // === 编辑模块修改记录上传 ===
    if (pathname === '/api/edit-record' && method === 'POST') {
      const body = await parseBody(req);
      const { client_id, module_name, action } = body;

      if (!client_id || !module_name || !action) {
        sendJson(res, 400, { success: false, error: '缺少必填字段: client_id, module_name, action' });
        return true;
      }

      const id = insertEditRecord({
        client_id,
        module_name,
        record_id: body.record_id || null,
        action,
        field_changes: body.field_changes || {},
        operator: body.operator || null,
        edit_time: body.edit_time || now(),
        client_ip: getClientIp(req),
      });

      sendJson(res, 201, { success: true, id, message: '编辑记录已保存' });
      return true;
    }

    // === 用户登录 ===
    if (pathname === '/api/auth/login' && method === 'POST') {
      const body = await parseBody(req);
      const { username, password } = body;

      if (!username || !password) {
        sendJson(res, 400, { success: false, error: '缺少用户名或密码' });
        return true;
      }

      const user = verifyUser(username, password);
      if (!user) {
        sendJson(res, 401, { success: false, error: '用户名或密码错误' });
        return true;
      }

      sendJson(res, 200, { success: true, user });
      return true;
    }

    // === 用户注册 ===
    if (pathname === '/api/auth/register' && method === 'POST') {
      const body = await parseBody(req);
      const { username, password, display_name, role, client_id } = body;

      if (!username || !password) {
        sendJson(res, 400, { success: false, error: '缺少用户名或密码' });
        return true;
      }

      // 安全：注册接口不允许由请求体提升为管理员角色，仅接受白名单内的普通角色
      const ALLOWED_REGISTER_ROLES = new Set(['operator', 'viewer', 'user']);
      const safeRole = typeof role === 'string' && ALLOWED_REGISTER_ROLES.has(role) ? role : 'operator';

      try {
        const id = createUser(username, password, { display_name, role: safeRole, client_id });
        sendJson(res, 201, { success: true, id, message: '用户创建成功' });
      } catch (err) {
        if (err.message.includes('UNIQUE')) {
          sendJson(res, 409, { success: false, error: '用户名已存在' });
        } else {
          sendJson(res, 500, { success: false, error: '创建用户失败' });
        }
      }
      return true;
    }

    // === 查询客户端数据（供管理看板/用户下载使用） ===
    // 传入 user_id 时严格按用户过滤（用户数据隔离）；不传则返回全量（仅管理用途）
    if (pathname === '/api/data' && method === 'GET') {
      const params = urlObj.searchParams;
      const paging = parseLimitOffset(params, 100);
      const rawUserId = params.get('user_id');
      const filters = {
        client_id: params.get('client_id') || undefined,
        user_id: rawUserId ? parseInt(rawUserId, 10) : undefined,
        username: params.get('username') || undefined,
        data_type: params.get('data_type') || undefined,
        start_date: params.get('start_date') || undefined,
        end_date: params.get('end_date') || undefined,
        limit: paging.limit,
        offset: paging.offset,
      };
      if (filters.user_id !== undefined && !Number.isFinite(filters.user_id)) delete filters.user_id;

      const rows = queryClientData(filters);

      // 解析 payload JSON
      const data = rows.map((row) => ({
        ...row,
        payload: (() => {
          try { return JSON.parse(row.payload); } catch { return row.payload; }
        })(),
      }));

      sendJson(res, 200, { success: true, data, count: data.length });
      return true;
    }

    // === 操作审计日志上传 ===
    if (pathname === '/api/operation/log' && method === 'POST') {
      const body = await parseBody(req);
      const { user_id, username, client_id, module, action } = body;

      if (!module || !action) {
        sendJson(res, 400, { success: false, error: '缺少必填字段: module, action' });
        return true;
      }

      const id = insertOperationLog({
        user_id: user_id ?? null,
        username: username ?? null,
        client_id: client_id ?? null,
        module,
        action,
        target_type: body.target_type || null,
        target_id: body.target_id || null,
        detail: body.detail || null,
        result: body.result || 'success',
        error_msg: body.error_msg || null,
        operation_time: body.operation_time || now(),
        client_ip: getClientIp(req),
      });

      sendJson(res, 201, { success: true, id, message: '操作日志已记录' });
      return true;
    }

    // === 批量操作日志上传 ===
    if (pathname === '/api/operation/log/batch' && method === 'POST') {
      const body = await parseBody(req);
      const { logs } = body;

      if (!Array.isArray(logs)) {
        sendJson(res, 400, { success: false, error: '缺少 logs 数组' });
        return true;
      }

      const clientIp = getClientIp(req);
      const batch = [];
      let errors = 0;

      for (const log of logs) {
        if (!log || !log.module || !log.action) { errors++; continue; }
        batch.push({
          user_id: log.user_id ?? null,
          username: log.username ?? null,
          client_id: log.client_id ?? null,
          module: log.module,
          action: log.action,
          target_type: log.target_type || null,
          target_id: log.target_id || null,
          detail: log.detail || null,
          result: log.result || 'success',
          error_msg: log.error_msg || null,
          operation_time: log.operation_time || now(),
          client_ip: clientIp,
        });
      }

      const { inserted, errors: insertErrors } = insertOperationLogBatch(batch);
      sendJson(res, 201, { success: true, inserted, errors: errors + insertErrors, total: logs.length });
      return true;
    }

    // === 查询操作日志 ===
    if (pathname === '/api/operation/log' && method === 'GET') {
      const params = urlObj.searchParams;
      const paging = parseLimitOffset(params, 200);
      const rawUserId = params.get('user_id');
      const parsedUserId = rawUserId ? parseInt(rawUserId, 10) : undefined;
      const filters = {
        user_id: Number.isFinite(parsedUserId) ? parsedUserId : undefined,
        username: params.get('username') || undefined,
        module: params.get('module') || undefined,
        start_time: params.get('start_time') || undefined,
        end_time: params.get('end_time') || undefined,
        limit: paging.limit,
        offset: paging.offset,
      };

      const rows = queryOperationLogs(filters);
      sendJson(res, 200, { success: true, data: rows, count: rows.length });
      return true;
    }


    // === 增量同步拉取（优雅实现：返回空数据而非 404，兼容前端降级） ===
    if (pathname === '/api/sync/pull' && method === 'POST') {
      const body = await parseBody(req);
      const tables = Array.isArray(body.tables) ? body.tables : [];
      const emptyData = { server_time: now() };
      for (const tbl of tables) {
        emptyData[tbl] = { items: [], update_time: null };
      }
      sendJson(res, 200, { success: true, data: emptyData });
      return true;
    }

    // === 冲突检测版本查询 ===
    if (pathname === '/api/sync/version' && method === 'GET') {
      sendJson(res, 200, {
        success: true,
        data: { update_time: null, server_time: now(), note: 'local server: sync returns empty, ok for update serving' },
      });
      return true;
    }    // === 未知 API 路由 ===
    sendJson(res, 404, { success: false, error: `API 路由不存在: ${method} ${pathname}` });
    return true;
  } catch (err) {
    console.error('[API] 处理请求异常:', err);
    const isBadRequest = err?.message === 'JSON 解析失败' || err?.message === '请求体过大';
    sendJson(res, isBadRequest ? 400 : 500, { success: false, error: isBadRequest ? err.message : '服务器内部错误' });
    return true;
  }
}
