/**
 * 编辑提交诊断（单客户端）：native blur vs 合成 focusout，收集控制台错误。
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
  const consoleErrors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m.result); pending.delete(m.id); }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push(m.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 200));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      consoleErrors.push('EXC: ' + (m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description || m.params.exceptionDetails.text).slice(0, 200));
    }
  };
  const evalJs = async (expr) => {
    const r = await send(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r && r.result ? r.result.value : undefined;
  };
  const nav = (url) => send(ws, 'Page.navigate', { url });
  await send(ws, 'Page.enable');
  await send(ws, 'Runtime.enable');

  await nav('http://127.0.0.1:8003/#/piecework');
  await sleep(4000);
  await evalJs(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '每日采收')?.click(); 'ok'`);
  await sleep(1500);

  const diag = await evalJs(`(async () => {
    const tab = [...document.querySelectorAll('div.h-full.overflow-hidden')].find(d => d.style.display !== 'none' && d.querySelector('tbody input[type="number"]'));
    if (!tab) return { error: 'no inputs', body: document.body.innerText.slice(0, 200) };
    const inputs = [...tab.querySelectorAll('tbody input[type="number"]')];
    const inp = inputs[0];
    const row = inp.closest('tr');
    const n = row.querySelectorAll('td').length;
    const totalCell = () => row.querySelectorAll('td')[n - 2].textContent;
    const before = totalCell();
    const hasFocusBefore = document.hasFocus();
    inp.focus();
    const activeAfterFocus = document.activeElement === inp;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(inp, '77.7');

    // 路径A：native blur
    inp.blur();
    await new Promise((r) => setTimeout(r, 800));
    const afterBlur = totalCell();
    const inpValueAfterBlur = tab.querySelectorAll('tbody input[type="number"]')[0].value;

    // 路径B：合成 focusout（React onBlur 的委托事件）
    const inp2 = [...tab.querySelectorAll('tbody input[type="number"]')][5];
    const row2 = inp2.closest('tr');
    const n2 = row2.querySelectorAll('td').length;
    const before2 = row2.querySelectorAll('td')[n2 - 2].textContent;
    inp2.focus();
    setter.call(inp2, '55.5');
    inp2.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 800));
    const afterFocusout = row2.querySelectorAll('td')[n2 - 2].textContent;

    return {
      hasFocusBefore, activeAfterFocus,
      before, afterBlur, inpValueAfterBlur,
      before2, afterFocusout,
      daySummary: (tab.querySelector('div.shrink-0') || {}).textContent ? tab.querySelector('div.shrink-0').textContent.slice(0, 120) : '',
    };
  })()`);

  console.log(JSON.stringify({ diag, consoleErrors: consoleErrors.slice(0, 6) }, null, 1));
  process.exit(0);
})().catch((e) => { console.error('DEBUG FAIL', e && e.message ? e.message : e); process.exit(1); });
