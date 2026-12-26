#!/usr/bin/env node
/**
 * 菇事通 - 本地更新服务器（含数据收集 API）
 *
 * 功能：
 *   1. 在 8000 端口提供静态文件服务，托管更新包（.exe）和版本清单（latest.yml）
 *   2. 提供 /api/ 前缀的 RESTful API，接收客户端数据上传、日志、编辑记录等
 *
 * 用法：node server.mjs
 *
 * 目录结构：
 *   update-server/
 *     server.mjs          ← 本文件
 *     api.mjs             ← API 路由处理
 *     db.mjs              ← SQLite 数据库管理
 *     www/
 *       updates/
 *         latest.yml      ← 版本清单（打包后自动复制）
 *         菇事通V0.1.8.exe ← 安装包（打包后自动复制）
 *     data/
 *       data.db           ← SQLite 数据库文件（自动创建）
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOrCreateSecretKey, authMiddleware } from './auth.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.UPDATE_SERVER_PORT) || 8000;
const HOST = '0.0.0.0'; // 监听所有网络接口
// 打包模式下从环境变量读取 Web 根目录（指向 %APPDATA%/菇事通/ 共享目录）
// 开发模式下回退到脚本同级的 www 目录
const WEB_ROOT = process.env.UPDATES_WEB_ROOT || path.join(__dirname, 'www');

let apiModulePromise = null;
let closeDbFn = null;

let secretKey = null;
let SERVER_START_TIME = 0;
let authMw = null;

/**
 * 懒加载 API/数据库模块。
 *
 * 更新服务器的核心职责是托管 /updates 下的安装包。旧版本在启动阶段立即加载
 * better-sqlite3，一旦原生模块在 Electron Node 环境中初始化失败，就会导致
 * 8000 端口完全无法监听。改为仅在访问 /api/ 时加载数据库，避免 API 子功能
 * 影响更新服务启动。
 */
async function getApiModule() {
  if (!apiModulePromise) {
    apiModulePromise = import('./api.mjs').then((mod) => {
      import('./db.mjs')
        .then((dbMod) => {
          closeDbFn = dbMod.closeDb;
        })
        .catch(() => {
          closeDbFn = null;
        });
      return mod;
    });
  }
  return apiModulePromise;
}

/** MIME 类型映射 */
const MIME_TYPES = {
  '.yml': 'text/yaml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.exe': 'application/octet-stream',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.blockmap': 'application/octet-stream',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

/** 获取文件 MIME 类型 */
function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

/** URL 安全解码 */
function safeDecodeURIComponent(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

const server = http.createServer(async (req, res) => {
  const method = req.method || 'GET';

  // CORS 支持：允许网页端跨域请求
  res.setHeader('Access-Control-Allow-Origin', '*');
  // 仅保留实际使用的 GET/HEAD/POST/OPTIONS（原 PUT/DELETE 无对应路由，放宽无收益）
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, Authorization, x-app-key, x-session-token');

  // 处理 CORS 预检请求
  if (method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // 解析 URL（含查询参数）
  const fullUrl = `http://${req.headers.host || 'localhost'}${req.url || '/'}`;
  const urlObj = new URL(fullUrl);
  const urlPath = urlObj.pathname;
  const decodedPath = safeDecodeURIComponent(urlPath);

  // === 鉴权检查 ===
  const needsAuth = (() => {
    if (decodedPath.startsWith('/api/')) {
      // 免鉴权：健康检查、token 获取、同步拉取（只读无敏感数据）
      if (
        decodedPath === '/api/auth/token' ||
        decodedPath === '/api/health' ||
        decodedPath === '/api/sync/pull' ||
        decodedPath === '/api/sync/version'
      ) {
        return false;
      }
      return true;
    }
    if (decodedPath.startsWith('/updates/')) {
      const ext = path.extname(decodedPath).toLowerCase();
      if (['.yml', '.yaml', '.exe', '.blockmap'].includes(ext)) {
        return true;
      }
    }
    return false;
  })();

  if (needsAuth) {
    let authPassed = false;
    authMw(req, res, () => { authPassed = true; });
    if (!authPassed) return;
  }

  // === API 路由：/api/ 前缀的请求交给 API 处理器 ===
  // /api/health 与 /api/auth/token 不依赖数据库；其余数据端点由 db.mjs 的
  // DATA_API_ENABLED 开关控制（默认停用，返回 503），不影响安装包分发。
  if (decodedPath.startsWith('/api/')) {
    try {
      const { handleApiRequest } = await getApiModule();
      const handled = await handleApiRequest(req, res, urlObj);
      if (handled) return;
    } catch (err) {
      console.error('[Server] API 模块加载失败:', err);
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ success: false, error: 'API 服务暂不可用，更新文件服务仍在运行' }));
      return;
    }
  }

  // 静态文件服务：仅允许 GET 和 HEAD
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('405 Method Not Allowed');
    return;
  }

  // 安全：防止路径遍历攻击
  const normalizedPath = path.normalize(decodedPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(WEB_ROOT, normalizedPath);

  // 确保文件路径在 Web 根目录内（用 path.relative 判断，避免前缀相同的兄弟目录绕过）
  const relativeToRoot = path.relative(WEB_ROOT, filePath);
  if (relativeToRoot.startsWith('..') || path.isAbsolute(relativeToRoot)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }

  // SPA 路由回退函数：/app/ 和 /mobile/ 下的非文件请求回退到各自的 index.html
  const spaFallbackMap = [
    { prefix: '/app/', exact: '/app', indexFile: path.join(WEB_ROOT, 'app', 'index.html') },
    { prefix: '/mobile/', exact: '/mobile', indexFile: path.join(WEB_ROOT, 'mobile', 'index.html') },
  ];
  function trySpaFallback() {
    for (const spa of spaFallbackMap) {
      if (decodedPath.startsWith(spa.prefix) || decodedPath === spa.exact) {
        if (fs.existsSync(spa.indexFile)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          const stream = fs.createReadStream(spa.indexFile);
          stream.pipe(res);
          stream.on('error', () => {
            res.writeHead(500);
            res.end('500 Internal Server Error');
          });
          return true;
        }
      }
    }
    return false;
  }

  // 如果是目录，尝试访问其中的 index.html 或返回目录列表
  let targetPath = filePath;
  try {
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      // 尝试 index.html
      const indexFile = path.join(filePath, 'index.html');
      if (fs.existsSync(indexFile)) {
        targetPath = indexFile;
      } else {
        // 返回简单的目录列表（文件名与路径均做 HTML 转义，防止恶意文件名造成 XSS）
        const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
        const files = fs.readdirSync(filePath);
        const list = files
          .map((f) => {
            const fstat = fs.statSync(path.join(filePath, f));
            const size = fstat.isFile() ? ` (${(fstat.size / 1024 / 1024).toFixed(2)} MB)` : '/';
            const href = path.posix.join(decodedPath, encodeURIComponent(f));
            return `<li><a href="${esc(href)}">${esc(f)}</a>${size}</li>`;
          })
          .join('\n');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>目录列表</title><style>body{font-family:sans-serif;max-width:800px;margin:40px auto;padding:0 20px}li{padding:4px 0}a{color:#0066cc}</style></head><body><h1>目录: ${esc(decodedPath)}</h1><ul>${list}</ul></body></html>`);
        return;
      }
    }
  } catch {
    // 文件不存在：尝试 SPA 回退，失败再返回 404
    if (trySpaFallback()) return;
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }

  // 检查文件是否存在
  fs.stat(targetPath, (err, stat) => {
    if (err || !stat.isFile()) {
      if (trySpaFallback()) return;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }

    const mimeType = getMimeType(targetPath);
    const fileSize = stat.size;
    // 安装包/差分块体积大且内容寻址不变，可短时缓存；版本清单保持 no-cache 以便及时获取更新
    const targetExt = path.extname(targetPath).toLowerCase();
    const cacheControl = (targetExt === '.exe' || targetExt === '.blockmap')
      ? 'public, max-age=3600'
      : 'no-cache';

    // 处理 Range 请求（支持断点续传，大文件下载必需）
    const rangeHeader = req.headers['range'];
    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (match) {
        // 支持 bytes=start-end、bytes=start- 与 bytes=-suffix（末尾 N 字节）
        let start;
        let end;
        if (!match[1] && match[2]) {
          const suffix = parseInt(match[2], 10);
          start = Math.max(0, fileSize - suffix);
          end = fileSize - 1;
        } else {
          start = match[1] ? parseInt(match[1], 10) : 0;
          end = match[2] ? parseInt(match[2], 10) : fileSize - 1;
        }

        // 边界检查
        if (start >= fileSize || end >= fileSize || start > end) {
          res.writeHead(416, {
            'Content-Range': `bytes */${fileSize}`,
          });
          res.end();
          return;
        }

        const chunkSize = end - start + 1;
        const stream = fs.createReadStream(targetPath, { start, end });

        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize,
          'Content-Type': mimeType,
          'Cache-Control': cacheControl,
        });

        if (method === 'HEAD') {
          res.end();
          return;
        }

        stream.pipe(res);
        stream.on('error', () => {
          res.writeHead(500);
          res.end('500 Internal Server Error');
        });
        return;
      }
    }

    // 普通完整文件响应
    res.writeHead(200, {
      'Content-Type': mimeType,
      'Content-Length': fileSize,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
    });

    if (method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(targetPath);
    stream.pipe(res);
    stream.on('error', () => {
      res.writeHead(500);
      res.end('500 Internal Server Error');
    });
  });
});

// === 进程退出时清理数据库连接 ===
function gracefulShutdown(signal) {
  console.log(`\n[Server] 收到 ${signal} 信号，正在关闭...`);
  if (closeDbFn) {
    closeDbFn();
  }
  server.close(() => {
    console.log('[Server] 服务器已关闭');
    process.exit(0);
  });
  // 强制退出超时
  setTimeout(() => process.exit(0), 3000);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

// === 初始化鉴权模块 ===
secretKey = loadOrCreateSecretKey();
SERVER_START_TIME = Date.now();
authMw = authMiddleware(secretKey, { startTime: SERVER_START_TIME, gracePeriodMs: 600000 });
console.log(`[Auth] 密钥加载成功，启动时间戳: ${SERVER_START_TIME}`);
console.log(`[Auth] 过渡期 10 分钟（${SERVER_START_TIME + 600000} 后结束）`);
setTimeout(() => {
  console.log('[Auth] 过渡期已结束，鉴权正式生效');
}, 600000);

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════════╗');
  console.log('║     菇事通 - 本地更新服务器 (含数据收集API)      ║');
  console.log('╠══════════════════════════════════════════════════╣');
  console.log(`║  监听地址: http://${HOST}:${PORT}                    ║`);
  console.log(`║  Web根目录: ${WEB_ROOT.padEnd(38).substring(0, 38)}║`);
  console.log(`║  更新清单: http://localhost:${PORT}/updates/         ║`);
  console.log(`║  API健康检查: http://localhost:${PORT}/api/health    ║`);
  console.log(`║  API统计: http://localhost:${PORT}/api/stats         ║`);
  console.log('║                                                  ║');
  console.log('║  按 Ctrl+C 停止服务器                             ║');
  console.log('╚══════════════════════════════════════════════════╝');
  console.log('');

  // 检查 updates 目录是否存在
  const updatesDir = path.join(WEB_ROOT, 'updates');
  if (!fs.existsSync(updatesDir)) {
    console.log('[提示] updates 目录不存在，正在创建...');
    fs.mkdirSync(updatesDir, { recursive: true });
    console.log('[提示] 请将打包生成的 .exe 和 latest.yml 复制到 www/updates/ 目录');
  } else {
    // 列出更新目录中的文件
    const files = fs.readdirSync(updatesDir);
    if (files.length === 0) {
      console.log('[提示] updates 目录为空，请先运行打包并复制更新文件');
    } else {
      console.log('[更新文件列表]');
      for (const f of files) {
        const fpath = path.join(updatesDir, f);
        const stat = fs.statSync(fpath);
        if (stat.isFile()) {
          const sizeMB = (stat.size / 1024 / 1024).toFixed(2);
          console.log(`  ${f}  (${sizeMB} MB)`);
        }
      }
    }
  }
  console.log('');
});
