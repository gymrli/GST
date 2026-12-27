/**
 * 并发测试 · 单客户端 400 人（两部门各 200）性能采样
 * 前置：静态服务器(8003)已启动；Edge headless 调试端口 9224 已启动。
 */
const PORT = 9224;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWsUrl() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  return page.webSocketDebuggerUrl;
}
const pending = new Map();
let seq = 0;
function send(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

(async () => {
  const ws = new WebSocket(await getWsUrl());
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m.result); pending.delete(m.id); }
  };
  const evalJs = async (expr) => {
    const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description || '').slice(0, 200));
    return r && r.result ? r.result.value : undefined;
  };
  const nav = async (url) => send(ws, 'Page.navigate', { url });
  await send(ws, 'Page.enable');

  // 1) 登录 + 注入 400 人
  await nav('http://127.0.0.1:8003/dev-login.html');
  await sleep(2500);
  await nav('http://127.0.0.1:8003/loadgen.html?bsm=200&lr=200&auto=1');
  let seedLogText = '';
  let seeded = false;
  for (let i = 0; i < 60; i += 1) {
    await sleep(500);
    const t = await evalJs('document.title');
    if (t === 'LOADGEN-DONE') { seeded = true; break; }
  }
  seedLogText = await evalJs('document.getElementById("log").textContent');
  if (!seeded) { console.log(JSON.stringify({ error: 'seed timeout', log: seedLogText })); process.exit(1); }

  // 2) 首载（带 400 人数据的启动）
  await nav('http://127.0.0.1:8003/#/piecework');
  await sleep(7000);
  const boot = await evalJs(`(() => {
    const n = performance.getEntriesByType('navigation')[0] || {};
    const res = performance.getEntriesByType('resource');
    const bytes = res.reduce((s, r) => s + (r.transferSize || 0), 0);
    const mem = performance.memory || {};
    return {
      domContentLoadedMs: Math.round(n.domContentLoadedEventEnd || 0),
      loadEventMs: Math.round(n.loadEventEnd || 0),
      resCount: res.length,
      resTransferBytes: bytes,
      heapUsedMB: mem.usedJSHeapSize ? +(mem.usedJSHeapSize / 1048576).toFixed(1) : null,
    };
  })()`);

  // 3) 页签操作耗时（点击 → 可见容器行数达标）
  await evalJs(`window.__visRows = () => { const tab = [...document.querySelectorAll('div.h-full.overflow-hidden')].find(d => d.style.display !== 'none' && d.querySelector('tbody')); return tab ? tab.querySelectorAll('tbody tr').length : 0; };
    window.__timeUntil = async (predSrc, timeout) => { const t0 = performance.now(); for (;;) { try { if (eval(predSrc)) return Math.round(performance.now() - t0); } catch (e) {} if (performance.now() - t0 > (timeout || 20000)) return -1; await new Promise(r => setTimeout(r, 50)); } }; 'ok'`);

  const clickTab = (label) => evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '${label}')?.click(); 'ok'`);

  const tabs = {};
  await clickTab('采菇工工资');
  tabs.wageRenderMs = await evalJs(`window.__timeUntil('window.__visRows() >= 200', 30000)`);
  tabs.wageRows = await evalJs('window.__visRows()');

  // 检索过滤耗时（不刷新页面）
  tabs.wageFilterMs = await evalJs(`(async () => {
    const inp = document.querySelector('input[aria-label="采菇工工资姓名检索"]');
    if (!inp) return -1;
    const t0 = performance.now();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, '采菇001');
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    for (;;) {
      const bar = inp.closest('div.shrink-0');
      if (bar && bar.textContent.includes('筛选出')) return Math.round(performance.now() - t0);
      if (performance.now() - t0 > 15000) return -1;
      await new Promise((r) => setTimeout(r, 40));
    }
  })()`);

  await clickTab('每日采收');
  tabs.dailyRenderMs = await evalJs(`window.__timeUntil('window.__visRows() >= 200', 30000)`);
  await clickTab('出勤明细');
  tabs.attendRenderMs = await evalJs(`window.__timeUntil('window.__visRows() >= 200', 30000)`);
  await clickTab('新人政策');
  tabs.newhireRenderMs = await evalJs(`window.__timeUntil('window.__visRows() >= 200', 30000)`);

  // 4) 智能考勤（双孢菇，5400 条考勤数据的页面）
  await nav('http://127.0.0.1:8003/#/bsm-attendance');
  await sleep(2500);
  tabs.bsmAttendance = await evalJs(`window.__timeUntil('window.__visRows() >= 200', 30000)`);

  // 5) 人员信息（400 人名单页）
  await nav('http://127.0.0.1:8003/#/personnel');
  await sleep(2500);
  const personnel = await evalJs(`(() => ({ href: location.hash, rows: window.__visRows ? window.__visRows() : 0 }))()`);

  // 6) 本地存储占用
  const storage = await evalJs(`(() => {
    let total = 0; const top = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i); const v = localStorage.getItem(k) || '';
      total += k.length + v.length; top.push([k, v.length]);
    }
    top.sort((a, b) => b[1] - a[1]);
    return { keys: localStorage.length, totalKB: Math.round(total / 1024), top: top.slice(0, 6).map(([k, n]) => [k.slice(0, 48), Math.round(n / 1024) + 'KB']) };
  })()`);

  const memAfter = await evalJs(`(() => { const m = performance.memory || {}; return m.usedJSHeapSize ? +(m.usedJSHeapSize / 1048576).toFixed(1) : null; })()`);

  console.log(JSON.stringify({ seedLog: seedLogText.split('\n').filter(Boolean), boot, tabs, personnel, storage, heapUsedMBAfterTabs: memAfter }, null, 1));
  process.exit(0);
})().catch((e) => { console.error('CLIENT TEST FAIL', e && e.message ? e.message : e); process.exit(1); });
