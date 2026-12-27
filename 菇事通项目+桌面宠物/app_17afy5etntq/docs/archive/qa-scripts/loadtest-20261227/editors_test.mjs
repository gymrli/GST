/**
 * 并发测试 · 5 客户端同时编辑（代表"并发10以下"档）
 * 前置：5 个 Edge headless 实例（端口 9224-9228，独立 profile）已启动；静态服务器 8003 运行中。
 * 流程：逐个登录+注入数据（p1 已有则跳过种子）→ 5 客户端并行打开每日采收 → 各自编辑 10 个单元格 → 统计编辑到 UI 更新的延迟。
 */
const PORTS = [9224, 9225, 9226, 9227, 9228];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(port) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page on ' + port);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const pending = new Map();
  let seq = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m.result); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) throw new Error('page:' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text).slice(0, 200));
    return r && r.result ? r.result.value : undefined;
  };
  const nav = (url) => send('Page.navigate', { url });
  await send('Page.enable');
  return { port, evalJs, nav };
}

const EDIT_SNIPPET = `(async (k) => {
  const waitInputs = async (timeout) => {
    const t0 = performance.now();
    for (;;) {
      const tab = [...document.querySelectorAll('div.h-full.overflow-hidden')].find(d => d.style.display !== 'none' && d.querySelector('tbody input[type="number"]'));
      if (tab) return tab;
      if (performance.now() - t0 > timeout) return null;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const tab = await waitInputs(30000);
  if (!tab) {
    return {
      error: 'no inputs visible',
      diag: {
        href: location.hash,
        maint: document.body.innerText.slice(0, 120).includes('维护'),
        bodyHead: document.body.innerText.slice(0, 150),
      },
    };
  }
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const latencies = [];
  const details = [];
  for (let i = 0; i < 10; i += 1) {
    const inputs = [...tab.querySelectorAll('tbody input[type="number"]')];
    const inp = inputs[(k * 7 + i * 3) % inputs.length];
    const attached = inp.isConnected;
    const row = inp.closest('tr');
    const nCells = row.querySelectorAll('td').length;
    const before = row.querySelectorAll('td')[nCells - 2].textContent;
    const v = String(10 + Math.round(Math.random() * 800) / 10);
    const t0 = performance.now();
    inp.focus();
    setter.call(inp, v);
    // 无头窗口失焦时 Chromium 不派发原生 blur；合成 focusout（React onBlur 的委托事件）等价真实失焦提交
    inp.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    inp.blur();
    let ok = false;
    while (performance.now() - t0 < 5000) {
      const nowTxt = row.querySelectorAll('td')[nCells - 2].textContent;
      if (nowTxt !== before) { ok = true; break; }
      await new Promise((r) => setTimeout(r, 30));
    }
    const ms = Math.round(performance.now() - t0);
    latencies.push(ok ? ms : 5000);
    details.push({ i, attached, ok, ms, before, after: row.querySelectorAll('td')[nCells - 2].textContent });
    await new Promise((r) => setTimeout(r, 250));
  }
  const mem = performance.memory || {};
  return {
    edits: latencies.length,
    timeouts: details.filter((d) => !d.ok).length,
    avgMs: Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length),
    maxMs: Math.max(...latencies),
    heapMB: mem.usedJSHeapSize ? +(mem.usedJSHeapSize / 1048576).toFixed(1) : null,
    slow: details.filter((d) => !d.ok).slice(0, 3),
  };
})(${0})`;

(async () => {
  const clients = [];
  const results_login = [];
  for (const p of PORTS) {
    try { clients.push(await connect(p)); } catch (e) { console.error('connect fail ' + p + ': ' + e.message); }
  }
  if (clients.length === 0) { console.log(JSON.stringify({ error: 'no clients' })); process.exit(1); }

  // 逐个登录 + 注入（登录后数据写入 user 作用域库，必须每个客户端都注入）
  for (let i = 0; i < clients.length; i += 1) {
    const c = clients[i];
    let session = false;
    for (let attempt = 0; attempt < 2 && !session; attempt += 1) {
      await c.nav('http://127.0.0.1:8003/dev-login.html');
      await sleep(3000);
      session = await c.evalJs(`!!localStorage.getItem('mogu_user_session')`);
    }
    if (!session) { console.error('login failed on client ' + i); results_login[i] = false; continue; }
    await c.nav('http://127.0.0.1:8003/loadgen.html?bsm=200&lr=200&auto=1');
    let done = false;
    for (let t = 0; t < 40; t += 1) {
      await sleep(500);
      if ((await c.evalJs('document.title')) === 'LOADGEN-DONE') { done = true; break; }
    }
    if (!done) console.error('seed timeout on client ' + i);
    results_login[i] = done;
  }

  // 并行：打开每日采收 → 同时编辑
  const tStart = Date.now();
  await Promise.all(clients.map((c) => c.nav('http://127.0.0.1:8003/#/piecework')));
  await sleep(3500);
  await Promise.all(clients.map((c) => c.evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '每日采收')?.click(); 'ok'`)));
  await sleep(1200);

  const results = await Promise.all(clients.map((c, k) =>
    c.evalJs(EDIT_SNIPPET.replace('(${0})', `(${k})`)).catch((e) => ({ error: e.message })),
  ));

  const wallS = Math.round((Date.now() - tStart) / 1000);
  const summary = {
    clients: clients.length,
    logins: results_login,
    wallSeconds: wallS,
    perClient: results.map((r, i) => ({ port: PORTS[i], login: results_login[i] !== false, ...r })),
  };
  console.log(JSON.stringify(summary, null, 1));
  process.exit(0);
})().catch((e) => { console.error('EDITORS FAIL', e && e.message ? e.message : e); process.exit(1); });
