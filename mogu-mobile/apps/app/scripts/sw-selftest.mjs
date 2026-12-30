/**
 * Service Worker 逻辑自测（不是部署产物，跑完即弃）
 * 用最小桩模拟 self / caches / fetch，验证 sw.js 的四类分支：
 *   1. 静态资源 → cache-first，二次请求应命中本地缓存（断网也能返回）
 *   2. sw.js 自身 → 不拦截
 *   3. /mapi/ 接口 → 不拦截
 *   4. 页面导航 → 拦截（network-first）
 */
import fs from 'fs';
import vm from 'vm';

const SRC = 'G:/工作台源码/mogu-mobile/apps/app/public/sw.js';
const ORIGIN = 'http://127.0.0.1';
const SCOPE = `${ORIGIN}/app-os/`;
const src = fs.readFileSync(SRC, 'utf8');

const store = new Map(); // cacheName -> Map(href -> {status, headers, body})

function toHref(req) {
  if (typeof req === 'string') return new URL(req, SCOPE).href;
  if (req && typeof req.url === 'string') return req.url;
  return String(req);
}

function makeResp(rec) {
  return new Response(rec.body, {
    status: rec.status,
    headers: rec.headers,
  });
}

function makeCache(name) {
  if (!store.has(name)) store.set(name, new Map());
  const m = store.get(name);
  return {
    async match(req) {
      const rec = m.get(toHref(req));
      return rec ? makeResp(rec) : undefined;
    },
    async put(req, res) {
      const body = Buffer.from(await res.arrayBuffer());
      m.set(toHref(req), {
        status: res.status,
        headers: [...res.headers.entries()],
        body,
      });
    },
    async add(req) {
      const href = toHref(req);
      const res = await fetchImpl(href);
      await this.put({ url: href }, res);
    },
    async keys() {
      return [...m.keys()].map((u) => ({ url: u }));
    },
    async delete(req) {
      return m.delete(toHref(req));
    },
    get size() {
      return m.size;
    },
  };
}

let offline = false;
let netHits = 0;
async function fetchImpl(input) {
  const href = typeof input === 'string' ? input : toHref(input);
  if (offline) throw new Error('offline(simulated)');
  netHits += 1;
  return fetch(href);
}

const caches = {
  async open(name) {
    return makeCache(name);
  },
  async keys() {
    return [...store.keys()];
  },
  async delete(name) {
    return store.delete(name);
  },
  async match(req) {
    for (const name of store.keys()) {
      const hit = await makeCache(name).match(req);
      if (hit) return hit;
    }
    return undefined;
  },
};

const handlers = {};
const ctx = {
  caches,
  fetch: fetchImpl,
  Request,
  Response,
  URL,
  console,
  setTimeout,
  registration: { scope: SCOPE },
  location: { origin: ORIGIN },
  clients: { claim: async () => {} },
  skipWaiting: async () => {},
  addEventListener: (t, fn) => {
    handlers[t] = fn;
  },
};
ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(src, ctx);

// install
const installEv = { waitUntil: (p) => (installEv.p = p) };
handlers.install(installEv);
await installEv.p;

// activate
const actEv = { waitUntil: (p) => (actEv.p = p) };
handlers.activate(actEv);
await actEv.p;

/** 派发一次 fetch，返回 {intercepted, res} */
async function dispatch(url, mode = 'cors') {
  const req = { method: 'GET', url: new URL(url, SCOPE).href, mode };
  const ev = { request: req, respondWith: (p) => (ev.p = p) };
  handlers.fetch(ev);
  if (!ev.p) return { intercepted: false };
  try {
    return { intercepted: true, res: await ev.p };
  } catch (err) {
    return { intercepted: true, error: String(err) };
  }
}

// 从线上 HTML 取真实的 hash 资源名，避免硬编码过期
const html = await (await fetch(`${SCOPE}`)).text();
const m = html.match(/\/app-os\/_expo\/static\/js\/web\/entry-[a-f0-9]+\.js/);
const entryUrl = m ? `${ORIGIN}${m[0]}` : `${SCOPE}_expo/static/js/web/entry.js`;
const ttfUrl = `${SCOPE}assets/node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/Fonts/Ionicons.b4eb097d35f44ed943676fd56f6bdc51.ttf`;
console.log('测试资源：', entryUrl.replace(ORIGIN, ''));

const results = [];
function check(name, ok, extra = '') {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  → ' + extra : ''}`);
}

// ① 静态 JS：首次走网络并落缓存
let r1 = await dispatch(entryUrl);
// 生产代码里 put 是 fire-and-forget（不拖慢响应），这里等它落盘
await new Promise((res) => setTimeout(res, 400));
check('静态 JS 被拦截', r1.intercepted && r1.res?.status === 200, `status=${r1.res?.status}`);

// ② 断网后再次请求同一 JS → 应命中缓存
offline = true;
const hitsBefore = netHits;
let r2 = await dispatch(entryUrl);
check(
  '断网后 JS 命中缓存',
  r2.intercepted && r2.res?.status === 200 && netHits === hitsBefore,
  r2.error ? r2.error : `status=${r2.res?.status}`,
);

// ③ 字体同样缓存
offline = false;
let r3 = await dispatch(ttfUrl);
await new Promise((res) => setTimeout(res, 400));
offline = true;
let r4 = await dispatch(ttfUrl);
check('断网后字体命中缓存', r4.intercepted && r4.res?.status === 200, r4.error ? r4.error : `status=${r4.res?.status}`);
offline = false;

// ④ sw.js 自身不拦截
let r5 = await dispatch(`${SCOPE}sw.js`);
check('sw.js 自身不被缓存', !r5.intercepted);

// ⑤ 接口不拦截
let r6 = await dispatch(`${ORIGIN}/mapi/health`);
check('/mapi/ 接口不拦截', !r6.intercepted);

// ⑥ 页面导航被拦截
let r7 = await dispatch(`${SCOPE}login`, 'navigate');
check('页面导航被拦截', r7.intercepted && r7.res.status === 200, `status=${r7.res?.status}`);

// ⑦ 跨域不拦截
let r8 = await dispatch('http://example.com/app-os/x.js');
check('跨域请求不拦截', !r8.intercepted);

// ⑧ 缓存条目统计
await new Promise((res) => setTimeout(res, 400));
const staticName = [...store.keys()].find((n) => n.includes('-static'));
const pageName = [...store.keys()].find((n) => n.includes('-page'));
console.log('\n缓存区：', staticName, '条数', store.get(staticName)?.size, '|', pageName, '条数', store.get(pageName)?.size);
console.log('网络请求总次数：', netHits);

const failed = results.filter((x) => !x.ok);
console.log(`\n结果：${results.length - failed.length}/${results.length} 通过`);
process.exit(failed.length ? 1 : 0);
