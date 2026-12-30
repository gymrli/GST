/* 菇事通移动端 Service Worker
 * ---------------------------------------------------------------
 * 目标：第一次访问照常联网，之后 JS / 字体 / 图片直接走本地缓存，秒开。
 *
 * 缓存策略（按 URL 分三类）：
 *   1. 页面导航 (mode === 'navigate')  → network-first，断网回落缓存首页
 *   2. 静态资源 (/_expo/static/、/assets/、hash 化 js/css/字体/图片)
 *                                     → cache-first（文件名带 hash，可长期缓存）
 *   3. 接口 (/mapi/、/api/)            → 不拦截，直连后端（业务数据必须实时）
 *
 * 版本：改了策略记得把 VERSION 加一，激活时会清掉旧缓存。
 */

const VERSION = 'mogu-sw-v1';

/** 注册作用域，形如 /app-os/ 或 /app-mobile/，由浏览器根据 sw.js 位置给出 */
const SCOPE = new URL(self.registration.scope).pathname;
const SCOPE_KEY = SCOPE.replace(/[^a-z0-9]+/gi, '_') || '_root_';
const STATIC_CACHE = `${VERSION}-static${SCOPE_KEY}`;
const PAGE_CACHE = `${VERSION}-page${SCOPE_KEY}`;
/** 应用首页（离线兜底页） */
const HOME = SCOPE;
/** 本 SW 管理的缓存前缀，用于激活时清理旧版本 */
const PREFIX = 'mogu-sw-';
/** 静态缓存最多保留条数（一次发版约 50 个文件，留两版余量） */
const STATIC_MAX_ENTRIES = 120;

/* 接口路径不缓存：数据必须直连 */
const API_RE = /^\/(mapi|api|compute)\//;

/* 可长期缓存的静态资源 */
const STATIC_RE =
  /\/_expo\/static\/|\/assets\/|\.(js|css|mjs|ttf|otf|woff2?|eot|png|jpe?g|gif|svg|ico|webp)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(PAGE_CACHE);
        await cache.add(new Request(HOME, { cache: 'reload' }));
      } catch {
        /* 首装拿不到首页不算失败，后续导航会补上 */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, PAGE_CACHE]);
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.startsWith(PREFIX) && !keep.has(n))
          .map((n) => caches.delete(n)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  /* 跨域（后端域名、CDN）一律不插手 */
  if (url.origin !== self.location.origin) return;
  /* 接口直连 */
  if (API_RE.test(url.pathname)) return;
  /* 只接管本应用作用域内的请求，避免影响主系统其它页面 */
  if (!url.pathname.startsWith(SCOPE)) return;
  /* SW 自身绝不缓存，否则浏览器永远检查不到新版本 */
  if (url.pathname.endsWith('/sw.js')) return;

  if (req.mode === 'navigate') {
    event.respondWith(networkFirst(req));
    return;
  }
  if (STATIC_RE.test(url.pathname)) {
    event.respondWith(cacheFirst(req));
  }
});

/** 静态资源：命中缓存直接返回，否则下载并存入缓存 */
async function cacheFirst(req) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;

  try {
    const res = await fetch(req);
    if (res && (res.ok || res.type === 'opaque')) {
      /* clone 一份写缓存，原响应直接返回给页面 */
      cache.put(req, res.clone()).catch(() => {});
      /* 每次发版会换一整套 hash 文件名，旧文件会不断堆积。
         写入后顺手按条数裁剪，只保留最近 max 条（不阻塞响应）。 */
      trim(cache, STATIC_MAX_ENTRIES);
    }
    return res;
  } catch (err) {
    /* 断网又没缓存：交给浏览器报错 */
    throw err;
  }
}

/** 缓存条数超限时删掉最早的若干条 */
async function trim(cache, max) {
  try {
    const keys = await cache.keys();
    if (keys.length <= max) return;
    const excess = keys.slice(0, keys.length - max);
    await Promise.all(excess.map((k) => cache.delete(k)));
  } catch {
    /* 裁剪失败不影响功能 */
  }
}

/** 页面导航：先联网，成功则顺手缓存；失败回落缓存页面 */
async function networkFirst(req) {
  const pageCache = await caches.open(PAGE_CACHE);
  try {
    const res = await fetch(req);
    const type = res.headers.get('content-type') || '';
    if (res.ok && type.includes('text/html')) {
      pageCache.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch (err) {
    const hit = (await pageCache.match(req)) || (await pageCache.match(HOME));
    if (hit) return hit;
    throw err;
  }
}
