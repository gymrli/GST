/**
 * QA 独立验证：2026-09-30「健康检查被限流导致误判离线」修复
 * =========================================================================
 * 目标：不采信工程师自述，用【真实实现】src/services/netStatus.ts 在 stub 环境中
 *      交叉验证 A1–A8，并附带静态落盘核验与额外怀疑点检查。
 *
 * 手法（遵守项目既有 QA 规范）：
 *   - esbuild JS API `buildSync`（Windows 下不调用 node_modules/.bin/esbuild）打包真实实现；
 *   - buildSync 不支持 plugins，且 alias 不接受相对路径，故：
 *       * 将 src/services/netStatus.ts 【逐字节复制】到临时目录（脚本内校验字节一致）；
 *       * 在同目录放置 stub 的 ./serverApi（探活可控）与 react（轻量）；
 *       * `react` 通过 buildSync 的 alias 重定向到 stub。
 *   - browser 全局（window/document/navigator/CustomEvent）与 setInterval/clearInterval
 *     在 bundle 加载前注入 stub，实现【确定性、无真实等待】的心跳节奏验证。
 *
 * 说明：A7/A8 为【harness 验证】（临时端口，复刻 app.js 同参数 limiter + skip 语义），
 *       非生产实测。生产 node 服务仍在跑旧内存代码，未重启（铁律）。
 *
 * 运行：node docs/qa-20260930-netstatus-failopen.cjs
 */
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(__dirname, '.qa-tmp-20260930-netstatus');
const REAL_NETSTATUS = path.join(ROOT, 'src', 'services', 'netStatus.ts');
const BUNDLE = path.join(TMP, 'netStatus.bundle.cjs');
const SERVER_DIR = 'D:/app-server';

let pass = 0, fail = 0, warn = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  [' + detail + ']' : '')); }
}
function note(name, ok, detail) {
  // 额外怀疑点：不计入 A 表 pass/fail，仅备注
  if (ok) { console.log('  ℹ️  ' + name); }
  else { warn++; console.log('  ⚠️  ' + name + (detail ? '  [' + detail + ']' : '')); }
}

// ==================== 1. 打包真实实现 ====================
function prepareBundle() {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });

  // 逐字节复制真实实现（保真：断言复制体与原文件完全一致）
  const realSrc = fs.readFileSync(REAL_NETSTATUS);
  fs.writeFileSync(path.join(TMP, 'netStatus.ts'), realSrc);
  const copySrc = fs.readFileSync(path.join(TMP, 'netStatus.ts'));
  check('保真：打包源为 src/services/netStatus.ts 的逐字节副本',
    realSrc.equals(copySrc) && realSrc.length > 0, `len=${realSrc.length}`);

  // stub serverApi：探活结果完全由 globalThis.__qaProbe 控制
  fs.writeFileSync(path.join(TMP, 'serverApi.ts'), [
    `export function getServerBaseUrl() { return 'http://qa-server:3000'; }`,
    `export function fetchWithTimeout(url, options, timeout) {`,
    `  return globalThis.__qaProbe(url, options, timeout);`,
    `}`,
  ].join('\n'));

  // stub react：仅需存在，测试不调用 hook
  fs.writeFileSync(path.join(TMP, 'react.ts'), [
    `export function useEffect() {}`,
    `export function useState(init) { return [typeof init === 'function' ? init() : init, () => {}]; }`,
  ].join('\n'));

  esbuild.buildSync({
    entryPoints: [path.join(TMP, 'netStatus.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: BUNDLE,
    alias: { react: path.join(TMP, 'react.ts') },
    logLevel: 'silent',
  });

  // 反注入核验：产物必须真的来自真实实现（关键新增常量/语义出现）
  const code = fs.readFileSync(BUNDLE, 'utf8');
  check('反注入：bundle 含常量 HEARTBEAT_RETRY_INTERVAL_MS = 5000',
    /HEARTBEAT_RETRY_INTERVAL_MS\s*=\s*(5_?000|5e3)/.test(code));
  check('反注入：bundle 含常量 HEARTBEAT_TIMEOUT_MS = 10000',
    /HEARTBEAT_TIMEOUT_MS\s*=\s*(10_?000|1e4)/.test(code));
  check('反注入：bundle 含常量 OFFLINE_FAILURE_THRESHOLD = 2',
    /OFFLINE_FAILURE_THRESHOLD\s*=\s*2\b/.test(code));
  check('反注入：bundle 已剔除 checkHealthWithCache 依赖', !/checkHealthWithCache/.test(code));
  check('反注入：react 由 stub 提供（未打入真实 react）', !/react\.production|react\.development/.test(code));
}

// ==================== 2. browser 环境 + 假定时器 ====================
function resetTimers() {
  globalThis.__qaTimers = [];
  let seq = 0;
  globalThis.setInterval = (fn, ms) => { const t = { id: ++seq, fn, ms, active: true }; globalThis.__qaTimers.push(t); return t; };
  globalThis.clearInterval = (t) => { if (t) t.active = false; };
}
function activeTimers() { return globalThis.__qaTimers.filter((t) => t.active); }
function latestTimer() { const a = activeTimers(); return a.length ? a[a.length - 1] : null; }

function installBrowserEnv() {
  const win = new Map();
  const doc = new Map();
  const mk = (bucket) => ({
    addEventListener: (type, cb) => { if (!bucket.has(type)) bucket.set(type, []); bucket.get(type).push(cb); },
    removeEventListener: (type, cb) => { const a = bucket.get(type) || []; const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); },
    dispatchEvent: (ev) => { const a = (bucket.get(ev && ev.type) || []).slice(); for (const cb of a) { try { cb(ev); } catch { /* ignore */ } } return true; },
  });
  globalThis.window = Object.assign(mk(win), {
    location: { protocol: 'https:', hostname: 'qa-host' },
    electronAPI: undefined,
  });
  globalThis.document = Object.assign(mk(doc), { visibilityState: 'visible' });
  // 注意：Node 22 把 navigator 暴露为「只读 getter」全局（无 setter），
  // 直接赋值会静默失败，导致 bundle 读到 navigator.onLine=undefined → 误走离线分支。
  // 必须用 defineProperty 覆盖，否则整个 harness 会「假通过」。
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: true }, configurable: true, writable: true,
  });
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init) { this.type = type; this.detail = init && init.detail; }
  };
  return {
    fireWindow: (type) => globalThis.window.dispatchEvent({ type }),
    fireDocument: (type, extra) => globalThis.document.dispatchEvent(Object.assign({ type }, extra || {})),
    winListeners: (type) => (win.get(type) || []).length,
    docListeners: (type) => (doc.get(type) || []).length,
  };
}

// 探活控制器
globalThis.__qaProbeCalls = [];
globalThis.__qaProbeBehavior = 'throw';
globalThis.__qaProbe = async function (url, options, timeout) {
  globalThis.__qaProbeCalls.push({ url, timeout });
  const b = globalThis.__qaProbeBehavior;
  if (b === 'throw') throw new Error('qa-network-down');
  if (b === 'pending') return new Promise(() => { /* never */ });
  const status = typeof b === 'number' ? b : b.status;
  return { status, ok: status >= 200 && status < 300 };
};

// ==================== 3. 载入真实实现（每次复位模块级状态）====================
function loadModule() {
  delete require.cache[require.resolve(BUNDLE)];
  return require(BUNDLE);
}
function fresh() {
  const env = installBrowserEnv();
  resetTimers();
  globalThis.__qaProbeCalls = [];
  return env;
}
const flush = () => new Promise((r) => setImmediate(r));

// ==================== 4. 行为断言（A1–A6）====================
async function runBehavior() {
  console.log('\n=== A1–A6：netStatus 真实实现行为（stub 环境，无真实等待）===');

  // ---- A1：探活返回 429 → 保持在线 ----
  {
    fresh();
    globalThis.__qaProbeBehavior = 429;
    const m = loadModule();
    m.subscribeNetStatus(() => {});
    await flush();
    const s = m.getNetStatus();
    const call = globalThis.__qaProbeCalls[0] || {};
    check('A1 探活 429 → online 保持 true', s.online === true);
    check('A1 429 视为可达 serverReachable=true', s.serverReachable === true);
    check('A1 探测已完成 lastCheckedAt 为数字', typeof s.lastCheckedAt === 'number');
    check('A1 心跳直连 /api/health', String(call.url).endsWith('/api/health'), String(call.url));
    check('A1 心跳超时 10000ms', call.timeout === 10000, 'timeout=' + call.timeout);
    check('A1 429 后心跳节奏维持 30s', latestTimer() && latestTimer().ms === 30000);
    for (let i = 0; i < 3; i++) { latestTimer().fn(); await flush(); }
    check('A1 连续多次 429 仍不判离线', m.getNetStatus().online === true);
  }

  // ---- A2：单次网络失败（未达阈值）→ 仍在线 ----
  {
    fresh();
    globalThis.__qaProbeBehavior = 'throw';
    const m = loadModule();
    m.subscribeNetStatus(() => {});
    await flush();
    const s = m.getNetStatus();
    check('A2 单次失败（未达阈值 2）仍 online=true', s.online === true);
    check('A2 单次失败 serverReachable=false', s.serverReachable === false);
    check('A2 单次失败未切换 5s（仍 30s）', latestTimer() && latestTimer().ms === 30000);
  }

  // ---- A3 + A4：连续 2 次失败判离线；离线后 5s 重探成功即恢复 ----
  {
    fresh();
    globalThis.__qaProbeBehavior = 'throw';
    const m = loadModule();
    m.subscribeNetStatus(() => {});
    await flush();                     // 第 1 次失败（cf=1）
    latestTimer().fn(); await flush(); // 第 2 次失败（cf=2 → 离线）
    let s = m.getNetStatus();
    check('A3 连续 2 次失败 → online=false', s.online === false);
    check('A3 判定离线后切换 5s 快速重探', latestTimer() && latestTimer().ms === 5000, 'ms=' + (latestTimer() && latestTimer().ms));

    globalThis.__qaProbeBehavior = 200; // 5s 重探成功
    latestTimer().fn(); await flush();
    s = m.getNetStatus();
    check('A4 离线后重探成功 → 立即恢复 online=true', s.online === true);
    check('A4 恢复后节奏回到 30s', latestTimer() && latestTimer().ms === 30000, 'ms=' + (latestTimer() && latestTimer().ms));
  }

  // ---- A5：首次探测完成前（未知态）不判离线 ----
  {
    fresh();
    globalThis.__qaProbeBehavior = 'pending'; // 探活永不返回
    const m = loadModule();
    const s0 = m.getNetStatus();
    check('A5 首次探测前 online=true（未知态不判离线）', s0.online === true);
    check('A5 首次探测前 lastCheckedAt=null', s0.lastCheckedAt === null);
    m.subscribeNetStatus(() => {});
    await flush();
    const s1 = m.getNetStatus();
    check('A5 探测进行中（未完成）仍不判离线', s1.online === true);
    check('A5 探测进行中 lastCheckedAt 仍 null（未把未完成当失败）', s1.lastCheckedAt === null);
  }

  // ---- A6：navigator.onLine=false → 立即离线 ----
  {
    fresh();
    globalThis.navigator.onLine = false;   // 加载时即断网
    globalThis.__qaProbeBehavior = 200;    // 即使探活本可成功
    const m = loadModule();
    check('A6 加载时 navigator.onLine=false → online=false', m.getNetStatus().online === false);
    m.subscribeNetStatus(() => {});
    await flush();
    check('A6 onLine=false 时不发心跳（直接判离线）', globalThis.__qaProbeCalls.length === 0, 'calls=' + globalThis.__qaProbeCalls.length);
    check('A6 onLine=false 切换 5s 重探', latestTimer() && latestTimer().ms === 5000);
  }

  // ---- A6b：window 'offline' 事件 → 立即离线（保持既有语义）----
  {
    const env = fresh();
    globalThis.__qaProbeBehavior = 200;
    const m = loadModule();
    m.subscribeNetStatus(() => {});
    await flush();
    check('A6b 前置：已在线', m.getNetStatus().online === true);
    globalThis.navigator.onLine = false;
    env.fireWindow('offline');
    check('A6b offline 事件 → 立即 online=false（未等心跳）', m.getNetStatus().online === false);
    check('A6b offline 事件后切换 5s 重探', latestTimer() && latestTimer().ms === 5000);
  }

  // ---- 边界：非 429 的 5xx 应算失败（计入阈值），不能误判为可达 ----
  {
    fresh();
    globalThis.__qaProbeBehavior = 503;
    const m = loadModule();
    m.subscribeNetStatus(() => {});
    await flush();
    latestTimer().fn(); await flush();
    check('边界 非 429 的 503 → 连续失败累计，第 2 次判离线', m.getNetStatus().online === false);
  }

  // ---- 额外怀疑点：定时器/订阅生命周期 ----
  console.log('\n=== 额外怀疑点：定时器与订阅生命周期 ===');
  {
    const env = fresh();
    globalThis.__qaProbeBehavior = 200;
    const m = loadModule();
    const u1 = m.subscribeNetStatus(() => {});
    const u2 = m.subscribeNetStatus(() => {});
    const u3 = m.subscribeNetStatus(() => {});
    await flush();
    note('多次订阅仅 1 个活动定时器（ensureStarted 幂等，无重复定时器）', activeTimers().length === 1, 'timers=' + activeTimers().length);
    note('window 监听器只注册一次（offline/online 各 1）',
      env.winListeners('offline') === 1 && env.winListeners('online') === 1,
      `offline=${env.winListeners('offline')} online=${env.winListeners('online')}`);
    note('document visibilitychange 只注册一次', env.docListeners('visibilitychange') === 1);
    u1(); u2(); u3();
    note('全部取消订阅后定时器是否被清理（=0 表示已清理；非 0 表示常驻后台心跳）',
      activeTimers().length === 0, 'activeTimers=' + activeTimers().length);
  }
}

// ==================== 5. 静态落盘核验 ====================
function runStatic() {
  console.log('\n=== 静态落盘核验（读真实源码文件）===');
  const layout = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Layout.tsx'), 'utf8');
  const net = fs.readFileSync(path.join(ROOT, 'src', 'services', 'netStatus.ts'), 'utf8');
  const banner = fs.readFileSync(path.join(ROOT, 'src', 'components', 'OfflineBanner.tsx'), 'utf8');

  check('Layout：不存在 disabled={!netStatus.online}（上传/下载硬禁用已移除）',
    !/disabled=\{!netStatus\.online\}/.test(layout));
  check('Layout：存在「当前离线，仍可尝试」容错文案',
    layout.includes('当前离线，仍可尝试'));
  check('Layout：不再出现旧文案「离线不可用」', !layout.includes('离线不可用'));
  const dbSeg = layout.slice(layout.indexOf('选择要执行的数据操作'), layout.indexOf('备份包（导出/导入）'));
  check('Layout：数据库菜单内上传/下载入口无 disabled 属性（fail-open）',
    dbSeg.length > 0 && !/\bdisabled=\{/.test(dbSeg), 'segLen=' + dbSeg.length);
  check('netStatus.ts：无 import checkHealthWithCache（不复用共享健康缓存）',
    !/import[\s\S]*?checkHealthWithCache[\s\S]*?from/.test(net));
  check('netStatus.ts：常量 HEARTBEAT_RETRY_INTERVAL_MS=5000 存在',
    /HEARTBEAT_RETRY_INTERVAL_MS\s*=\s*5_?000/.test(net));
  check('netStatus.ts：常量 HEARTBEAT_TIMEOUT_MS=10000 存在',
    /HEARTBEAT_TIMEOUT_MS\s*=\s*10_?000/.test(net));
  check('netStatus.ts：常量 OFFLINE_FAILURE_THRESHOLD=2 存在',
    /OFFLINE_FAILURE_THRESHOLD\s*=\s*2\b/.test(net));
  check('netStatus.ts：429 显式 return "rate_limited"（429≠离线）',
    /status\s*===\s*429[\s\S]{0,40}rate_limited/.test(net));
  check('OfflineBanner：离线文案与「仍可尝试」一致',
    banner.includes('仍可尝试上传/下载'));
}

// ==================== 6. 后端限流 harness（A7/A8）====================
function httpGet(port, p) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout: 4000 }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', () => resolve(-1));
    req.on('timeout', () => { req.destroy(); resolve(-1); });
  });
}

function buildHarnessApp({ withSkip }) {
  const { createRequire } = require('module');
  const req = createRequire(path.join(SERVER_DIR, 'package.json'));
  const express = req('express');
  const rateLimit = req('express-rate-limit');
  const app = express();
  app.set('trust proxy', 1);
  // 与 D:/app-server/app.js:79-84 同参数、同 skip 结构
  const limiter = rateLimit(Object.assign({
    windowMs: 60 * 1000,
    max: 30,
    message: { error: 'rate_limited' },
    validate: false,
  }, withSkip ? { skip: (r) => r.path === '/health' } : {}));
  app.use('/api/', limiter);
  app.get('/api/health', (rq, rs) => rs.json({ status: 'ok' }));
  app.get('/api/ping', (rq, rs) => rs.json({ ok: true }));
  return app;
}

function listen(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function runBackend() {
  console.log('\n=== A7/A8：后端限流 harness 验证（临时端口，非生产实测）===');
  console.log('  说明：以与 app.js 同结构/同参数（30 次/分钟）复刻 limiter，验证 skip 语义。');

  // ---- 敏感性对照：无 skip 的旧代码，健康探活第 31 次必 429 ----
  {
    const { server, port } = await listen(buildHarnessApp({ withSkip: false }));
    const rs = [];
    for (let i = 0; i < 35; i++) rs.push(await httpGet(port, '/api/health'));
    await new Promise((r) => server.close(r));
    const all200 = rs.every((s) => s === 200);
    const first30 = rs.slice(0, 30).every((s) => s === 200);
    const last5 = rs.slice(30).every((s) => s === 429);
    check('对照（无 skip，复刻旧代码）：/api/health 前 30 次 200、第 31 次起 429（harness 敏感有效）',
      first30 && last5, 'all200=' + all200 + ' last5=' + JSON.stringify(rs.slice(30)));
  }

  // ---- A7：有 skip 的新代码，/api/health 连发 35 次全部 200 ----
  const app = buildHarnessApp({ withSkip: true });
  const { server, port } = await listen(app);
  const health = [];
  for (let i = 0; i < 35; i++) health.push(await httpGet(port, '/api/health'));
  check('A7 /api/health 连发 35 次全部 200（无 429）', health.every((s) => s === 200),
    'statuses=' + JSON.stringify(health));

  // ---- A8：其他 /api/ 端点仍按 30 次/分钟限流（不回归）----
  const ping = [];
  for (let i = 0; i < 35; i++) ping.push(await httpGet(port, '/api/ping'));
  check('A8 其他端点(/api/ping) 前 30 次 200', ping.slice(0, 30).every((s) => s === 200));
  check('A8 其他端点(/api/ping) 第 31 次起 429（限流未回归）', ping.slice(30).every((s) => s === 429),
    'statuses=' + JSON.stringify(ping));
  await new Promise((r) => server.close(r));
}

// ==================== main ====================
(async function main() {
  prepareBundle();
  await runBehavior();
  runStatic();
  await runBackend();

  console.log(`\n结果：${pass} 通过 / ${fail} 失败` + (warn ? ` / ${warn} 额外关注` : ''));
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('QA 脚本异常：', e);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(2);
});
