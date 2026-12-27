/**
 * 并发测试 · 静态服务器（模拟 nginx/OSS 静态托管，端口 8003）
 * 仅测试用：gzip + 指纹资源长缓存 + index.html no-cache。
 */
import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = 'e:/git/菇事通项目+桌面宠物/app_17afy5etntq/dist'.replace(/\\/g, '/');
const EXTRA = { '/loadgen.html': 'E:/git/_loadtest/loadgen.html' };
const PORT = 8003;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};
const GZIP = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.webmanifest']);

/** 汇总统计（供压测脚本读 /__stats） */
const stats = { requests: 0, bytes: 0, errors: 0, usTotal: 0 };

const server = http.createServer(async (req, res) => {
  const t0 = process.hrtime.bigint();
  let bytes = 0;
  let code = 200;
  try {
    if (req.url === '/__stats') {
      const body = JSON.stringify({ ...stats, avgMs: stats.requests ? +(stats.usTotal / stats.requests / 1000).toFixed(2) : 0 });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    let file;
    if (EXTRA[urlPath]) file = EXTRA[urlPath];
    else {
      file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath);
      if (!path.resolve(file).startsWith(path.resolve(ROOT))) {
        code = 403; res.writeHead(403); res.end(); return;
      }
    }
    const data = await fs.readFile(file).catch(() => null);
    if (!data) {
      code = 404;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found: ' + urlPath);
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    headers['Cache-Control'] = ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable';
    const accept = String(req.headers['accept-encoding'] || '');
    if (GZIP.has(ext) && accept.includes('gzip')) {
      const gz = zlib.gzipSync(data, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = gz.length;
      code = 200; bytes = gz.length;
      res.writeHead(200, headers);
      res.end(gz);
    } else {
      headers['Content-Length'] = data.length;
      code = 200; bytes = data.length;
      res.writeHead(200, headers);
      res.end(data);
    }
  } catch (err) {
    code = 500;
    if (!res.headersSent) res.writeHead(500);
    res.end('ERR ' + (err && err.message ? err.message : err));
  } finally {
    const us = Number(process.hrtime.bigint() - t0) / 1000;
    stats.requests += 1;
    stats.bytes += bytes;
    stats.usTotal += us;
    if (code >= 400) stats.errors += 1;
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`[loadtest] static server on http://127.0.0.1:${PORT} root=${ROOT}`));
