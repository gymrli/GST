#!/usr/bin/env node
/**
 * 把 OCR 能力接入 app-server 的运算链路（幂等补丁）。
 *
 * 改动两处：
 *   1) workers/compute-worker.js  → 注册 `ocr_image` 处理器（转发 127.0.0.1:8100）
 *   2) routes/compute.js         → 新增 `GET /api/compute/ocr/health` 透传
 *
 * 用法（在服务器上执行）：
 *   node scripts/apply-app-server-ocr.js                 # 只打补丁 + 语法检查
 *   node scripts/apply-app-server-ocr.js --restart       # 打补丁后重启 app-server
 *   APP_SERVER_DIR=/opt/app-server node scripts/apply-app-server-ocr.js
 *
 * 安全措施：
 *   * 改动前把两个文件备份到 <APP_SERVER_DIR>/backup-ocr-<时间戳>/
 *   * 已存在 `ocr_image` / `/ocr/health` 时跳过，不重复插入
 *   * 写入前用 node --check 校验语法，校验失败立即还原备份
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const APP_DIR = process.env.APP_SERVER_DIR || '/opt/app-server';
const WORKER_FILE = path.join(APP_DIR, 'workers', 'compute-worker.js');
const ROUTER_FILE = path.join(APP_DIR, 'routes', 'compute.js');
const SERVICE = process.env.APP_SERVICE || 'app-server';
const DO_RESTART = process.argv.includes('--restart');

function log(msg) { console.log(`[apply-ocr] ${msg}`); }
function fail(msg) { console.error(`[apply-ocr] 失败: ${msg}`); process.exit(1); }

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

if (!fs.existsSync(WORKER_FILE)) fail(`找不到 ${WORKER_FILE}（用 APP_SERVER_DIR 指定 app-server 目录）`);

const backupDir = path.join(APP_DIR, `backup-ocr-${stamp()}`);
fs.mkdirSync(backupDir, { recursive: true });

function backup(file) {
  if (!fs.existsSync(file)) return;
  const dest = path.join(backupDir, path.basename(file));
  fs.copyFileSync(file, dest);
  log(`已备份 ${file} -> ${dest}`);
}

function checkSyntax(file) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

// ---------------------------------------------------------------------------
// 1. workers/compute-worker.js
// ---------------------------------------------------------------------------
const WORKER_BLOCK = `
// ============================================================
// OCR 桥接 —— 转发至本机 OCR 微服务（127.0.0.1:8100，systemd: mogu-ocr）
// 图片只在 OCR 服务内存中处理，不落盘；此处仅做协议转换与超时保护，
// 对客户端保持 /api/compute/sync 的既有契约（result.text / result.lines）。
// 用 IIFE 包裹，避免与文件内既有变量重名。
// ============================================================
(function registerOcrBridge() {
const OCR_SERVICE_URL = process.env.OCR_SERVICE_URL || 'http://127.0.0.1:8100';
const OCR_TIMEOUT_MS = Number(process.env.OCR_TIMEOUT_MS || 13500); // 小于客户端 15s

function ocrPostJson(urlStr, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlStr);
    const lib = target.protocol === 'https:' ? require('https') : require('http');
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = lib.request(
      {
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: target.pathname + target.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body.length,
        },
        timeout: timeoutMs,
      },
      (resp) => {
        const chunks = [];
        resp.on('data', (c) => chunks.push(c));
        resp.on('end', () =>
          resolve({ status: resp.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
      },
    );
    req.on('timeout', () => req.destroy(new Error('ocr_timeout_' + timeoutMs + 'ms')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

registerHandler('ocr_image', async (input) => {
  const image = input && input.image;
  if (!image || typeof image !== 'string') {
    throw new Error('missing_image');
  }
  const { status, body } = await ocrPostJson(
    OCR_SERVICE_URL + '/ocr',
    { image, options: { return_lines: true } },
    OCR_TIMEOUT_MS,
  );
  if (status < 200 || status >= 300) {
    throw new Error('ocr_service_http_' + status + ': ' + body.slice(0, 200));
  }
  let data;
  try {
    data = JSON.parse(body);
  } catch (e) {
    throw new Error('ocr_service_bad_json');
  }
  if (!data || data.success !== true) {
    throw new Error('ocr_service_failed: ' + ((data && data.error) || 'unknown'));
  }
  return {
    text: data.text || '',
    lines: data.lines || [],
    elapsed_ms: data.elapsed_ms || 0,
    engine: data.engine || 'rapidocr-onnxruntime',
  };
});
})();
`;

function patchWorker() {
  const src = fs.readFileSync(WORKER_FILE, 'utf8');
  if (/registerHandler\(\s*['"]ocr_image['"]/.test(src)) {
    log('compute-worker.js 已存在 ocr_image，跳过');
    return false;
  }
  backup(WORKER_FILE);
  let out;
  const marker = 'module.exports';
  const idx = src.lastIndexOf(marker);
  if (idx >= 0) {
    out = src.slice(0, idx) + WORKER_BLOCK + '\n' + src.slice(idx);
  } else {
    out = src + '\n' + WORKER_BLOCK;
  }
  fs.writeFileSync(WORKER_FILE, out, 'utf8');
  log('compute-worker.js 已注册 ocr_image 处理器');
  return true;
}

// ---------------------------------------------------------------------------
// 2. routes/compute.js（可选：健康透传）
// ---------------------------------------------------------------------------
const ROUTER_BLOCK = `
// ============================================================
// GET /api/compute/ocr/health —— 透传 OCR 微服务健康状态
// 上游不可达时返回 200 + available:false，不污染客户端错误链路。
// ============================================================
(function registerOcrHealthRoute() {
router.get('/ocr/health', async (req, res) => {
  const OCR_URL = process.env.OCR_SERVICE_URL || 'http://127.0.0.1:8100';
  try {
    const target = new URL(OCR_URL + '/health');
    const lib = target.protocol === 'https:' ? require('https') : require('http');
    const upstream = await new Promise((resolve, reject) => {
      const req = lib.request(
        {
          hostname: target.hostname,
          port: target.port || 80,
          path: target.pathname + target.search,
          method: 'GET',
          timeout: 3000,
        },
        (resp) => {
          const chunks = [];
          resp.on('data', (c) => chunks.push(c));
          resp.on('end', () => resolve({ status: resp.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('timeout', () => req.destroy(new Error('ocr_health_timeout')));
      req.on('error', reject);
      req.end();
    });
    if (upstream.status < 200 || upstream.status >= 300) {
      return res.json({ available: false, error: 'ocr_service_http_' + upstream.status, upstream: null });
    }
    let parsed = null;
    try { parsed = JSON.parse(upstream.body); } catch (e) { /* ignore */ }
    return res.json({ available: true, upstream: parsed });
  } catch (err) {
    return res.json({ available: false, error: (err && err.message) || 'unreachable', upstream: null });
  }
});
})();
`;

function patchRouter() {
  if (!fs.existsSync(ROUTER_FILE)) {
    log('未找到 routes/compute.js，跳过健康透传补丁');
    return false;
  }
  const src = fs.readFileSync(ROUTER_FILE, 'utf8');
  if (/router\.get\(\s*['"]\/ocr\/health['"]/.test(src)) {
    log('routes/compute.js 已存在 /ocr/health，跳过');
    return false;
  }
  backup(ROUTER_FILE);
  const marker = 'module.exports = router;';
  const idx = src.lastIndexOf(marker);
  const out = idx >= 0
    ? src.slice(0, idx) + ROUTER_BLOCK + '\n' + src.slice(idx)
    : src + '\n' + ROUTER_BLOCK;
  fs.writeFileSync(ROUTER_FILE, out, 'utf8');
  log('routes/compute.js 已新增 /api/compute/ocr/health');
  return true;
}

// ---------------------------------------------------------------------------
// 执行
// ---------------------------------------------------------------------------
try {
  const changedWorker = patchWorker();
  const changedRouter = patchRouter();

  checkSyntax(WORKER_FILE);
  if (fs.existsSync(ROUTER_FILE)) checkSyntax(ROUTER_FILE);
  log('语法检查通过（node --check）');

  if (!changedWorker && !changedRouter) {
    log('无需改动，补丁已是最新状态');
  }

  if (DO_RESTART) {
    execFileSync('systemctl', ['restart', SERVICE], { stdio: 'inherit' });
    log(`已重启 ${SERVICE}`);
  } else {
    log(`请执行：systemctl restart ${SERVICE}`);
  }
} catch (err) {
  console.error('[apply-ocr] 补丁失败:', err && err.message);
  // 语法校验失败时还原备份
  for (const f of [WORKER_FILE, ROUTER_FILE]) {
    const b = path.join(backupDir, path.basename(f));
    if (fs.existsSync(b)) {
      fs.copyFileSync(b, f);
      console.error(`[apply-ocr] 已还原 ${f}`);
    }
  }
  process.exit(1);
}
