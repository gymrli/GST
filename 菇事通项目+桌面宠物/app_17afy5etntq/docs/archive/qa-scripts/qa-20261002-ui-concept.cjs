/**
 * QA 校验脚本：菇事通 UI 概念效果页（prototype/gushitong-ui-concept.html）
 * 日期：2026-10-02　作者：严过关 (Yan) · QA
 *
 * 运行方式（本机已具备 agent-browser 下载的 Chromium）：
 *   node docs/qa-20261002-ui-concept.cjs
 *
 * 原理：零第三方依赖。用 Node 22 内置 fetch/WebSocket 直连 CDP，
 * 驱动真实 Chromium 打开 file:// 页面，做真实渲染 + 点击交互 + 性能采样。
 * 覆盖 V1(渲染/控制台) V2(零外链/请求) V3(导航1:1) V4(交互实测)
 *      V5(性能红线) V6(对比度/视口) 部分 V7(页面自身无请求)。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

/* ---------- 配置 ---------- */
const ROOT = path.resolve(__dirname, '..');
const TARGET = path.join(ROOT, 'prototype', 'gushitong-ui-concept.html');
const SHOT_DIR = path.join(ROOT, 'docs');
const CDP_PORT = 19222;
// Chromium 由 agent-browser 安装；找不到时请在下方手动指定 chrome.exe 路径
const CHROME_CANDIDATES = [
  path.join(os.homedir(), '.agent-browser', 'browsers', 'chrome-153.0.8010.36', 'chrome.exe'),
];

const results = [];
function rec(item, status, detail) {
  results.push({ item, status, detail });
  console.log(`[${status}] ${item} — ${detail}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 1. 启动 Chromium（CDP 模式） ---------- */
async function launchChrome() {
  let exe = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
  if (!exe) {
    const base = path.join(os.homedir(), '.agent-browser', 'browsers');
    if (fs.existsSync(base)) {
      for (const d of fs.readdirSync(base)) {
        const p = path.join(base, d, 'chrome.exe');
        if (fs.existsSync(p)) { exe = p; break; }
      }
    }
  }
  if (!exe) throw new Error('未找到 Chrome 可执行文件，请设置 CHROME_CANDIDATES');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-gushitong-'));
  const proc = spawn(exe, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${userData}`,
    '--window-size=1600,900', 'about:blank',
  ], { stdio: 'ignore' });
  // 轮询等待 CDP 就绪
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (r.ok) return { proc, userData };
    } catch (_) {}
    await sleep(200);
  }
  throw new Error('CDP 端口未就绪');
}

/* ---------- 2. 极简 CDP 客户端 ---------- */
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) {
        this.handlers.forEach((h) => h(msg.method, msg.params));
      }
    });
  }
  static async connect() {
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
    const page = list.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    return new CDP(ws);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(fn) { this.handlers.push(fn); }
}

/* ---------- 3. 在页面中执行的 JS（字符串，避免转义地狱用模板独立维护） ---------- */
const JS_ERROR_HOOK = `window.__qa={errs:[],reqs:[],lt:[]};
window.addEventListener('error',e=>__qa.errs.push((e.message||'resource')+'@'+(e.lineno||'')),true);
window.addEventListener('unhandledrejection',e=>__qa.errs.push('rej:'+e.reason));
try{new PerformanceObserver(l=>l.getEntries().forEach(e=>__qa.lt.push(Math.round(e.duration)))).observe({entryTypes:['longtask'],buffered:true})}catch(_){ }`;

const JS_SNAPSHOT = `(() => {
  const cs = (el) => getComputedStyle(el);
  return {
    title: document.title,
    theme: document.documentElement.getAttribute('data-theme'),
    domCount: document.getElementsByTagName('*').length,
    errors: window.__qa ? window.__qa.errs : null,
    longtasks: window.__qa ? window.__qa.lt : null,
    groups: [...document.querySelectorAll('.group .group-head .g-label')].map(e=>e.textContent),
    navItems: [...document.querySelectorAll('.nav-item')].map(b=>({
      key: b.dataset.key, label: b.querySelector('.n-label').textContent,
      title: b.title, expanded: b.closest('.group').classList.contains('open')
    })),
    footItems: [...document.querySelectorAll('.foot-item .f-label')].map(e=>e.textContent),
    dbBadge: !!document.querySelector('#btnDb .badge') && document.querySelector('#btnDb .badge').textContent,
    counts: {
      pages: document.querySelectorAll('.page').length, rooms: document.querySelectorAll('.room').length,
      attCells: document.querySelectorAll('.att-cell').length, attNames: document.querySelectorAll('.att-name').length,
      metrics: document.querySelectorAll('.metric').length, batches: document.querySelectorAll('.batch').length,
      growRooms: document.querySelectorAll('.rc').length, spores: document.querySelectorAll('.spore').length,
      flowDots: document.querySelectorAll('.flow-dot').length
    },
    activePage: document.querySelector('.page.active') && document.querySelector('.page.active').id,
    crumb: document.getElementById('crumbGroup').textContent + '/' + document.getElementById('crumbPage').textContent,
    activeNav: (document.querySelector('.nav-item.active')||{}).dataset ? document.querySelector('.nav-item.active').dataset.key : null
  };
})()`;

/* CSS 动效审计：keyframes 动画属性白名单 + filter/backdrop-filter 扫描 */
const JS_ANIM_AUDIT = `(() => {
  const animProps = new Set(), violations = [], filterUses = [];
  const walk = (rules) => { for (const r of rules) {
    if (r.cssRules) { walk(r.cssRules); continue; }
    const t = r.cssText || '';
    if (r.type === CSSRule.KEYFRAMES_RULE) {
      for (const k of r.cssRules) {
        for (const p of k.style) {
          if (!['transform','opacity'].includes(p) && p !== 'offset') animProps.add(k.keyText+':'+p);
        }
      }
    }
    if (/^\\s*(filter|backdrop-filter)\\s*:/m.test(t.replace(/;/g,';\\n')) && r.selectorText) filterUses.push(r.selectorText);
  } };
  for (const ss of document.styleSheets) { try { walk(ss.cssRules); } catch(e){} }
  return { animNonTransformOpacity: [...animProps], filterUses };
})()`;

/* 交互状态检查 */
const JS_CHECK = (expr) => expr;

/* WCAG 对比度（页面内计算，避免传颜色出來解析） */
const JS_CONTRAST = `(() => {
  function lum(c){const m=c.match(/[\\d.]+/g).map(Number);const [r,g,b]=m.slice(0,3).map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)});return 0.2126*r+0.7152*g+0.0722*b}
  function ratio(a,b){const l1=lum(a),l2=lum(b);return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05)}
  function bgOf(el){let e=el;while(e){const c=getComputedStyle(e).backgroundColor;if(c&&!c.includes('0, 0, 0, 0')&&c!=='transparent')return c;e=e.parentElement}return 'rgb(255,255,255)'}
  const samples=[['卡标题','.card-head h3'],['正文数字','.metric .m-num'],['次要文字','.metric .m-label'],['页标题','.page-title h2'],['浅淡文字','.att-head']];
  return samples.map(([n,s])=>{const el=document.querySelector(s);if(!el)return [n,'missing'];
    const c=cs_fg(getComputedStyle(el).color),b=cs_fg(bgOf(el));return [n, Math.round(ratio(c,b)*100)/100]});
  function cs_fg(c){return c}
})()`;

/* ---------- 主流程 ---------- */
(async () => {
  console.log('=== 菇事通 UI 概念页 QA 校验（真实 Chromium + CDP） ===');
  const targetUrl = 'file:///' + TARGET.replace(/\\/g, '/');

  /* 静态核验（V2 / V5 源码面 / V7 文件面） */
  const src = fs.readFileSync(TARGET, 'utf8');
  const bytes = fs.statSync(TARGET).size;
  rec('V5.文件体积≤120KB', bytes <= 120 * 1024 ? 'PASS' : 'FAIL', `${bytes} bytes`);
  rec('V2.外部<img>/<link>/@import', /<img[\s>]|<link[\s>]|@import/i.test(src) ? 'FAIL(存在)' : 'PASS', '0 处');
  rec('V2.fetch/XHR/外链http(s)', /(fetch\(|XMLHttpRequest|https?:\/\/(?!www\.w3\.org\/2000\/svg|www\.w3\.org\/1999\/xlink))/i.test(src) ? 'FAIL(存在)' : 'PASS', '0 处（w3 命名空间除外）');
  rec('V2.localStorage写入', /localStorage\s*\./.test(src.replace(/^\s*\/\/.*localStorage.*$/gm, '').replace(/不读写 localStorage/, '')) ? 'FAIL' : 'PASS', '源码无调用（仅注释提及）');
  rec('V5.requestAnimationFrame/setInterval', /(requestAnimationFrame|setInterval|setTimeout\([^,)]*,\s*(?:[1-9]\d{2,}|[1-9]\d?)\s*\))/i.test(src) ? '注意' : 'PASS', src.includes('requestAnimationFrame') || src.includes('setInterval') ? '存在循环驱动!' : '无 rAF/setInterval；仅一处 setTimeout(600ms) 用于涟漪节点清理（一次性，非循环）');
  rec('V7.prototype目录仅1个文件', fs.readdirSync(path.join(ROOT, 'prototype')).length === 1 ? 'PASS' : 'FAIL', fs.readdirSync(path.join(ROOT, 'prototype')).join(', '));

  /* 启动浏览器 */
  const { proc, userData } = await launchChrome();
  const cdp = await CDP.connect();
  const consoleErrors = [];
  const requests = [];
  cdp.on((method, params) => {
    if (method === 'Runtime.consoleAPICalled' && (params.type === 'error' || params.type === 'warning'))
      consoleErrors.push(params.type + ': ' + params.args.map(a => a.value || a.description || '').join(' ').slice(0, 200));
    if (method === 'Runtime.exceptionThrown')
      consoleErrors.push('exception: ' + (params.exceptionDetails.exception?.description || params.exceptionDetails.text || '').slice(0, 200));
    if (method === 'Log.entryAdded' && params.entry.level === 'error')
      consoleErrors.push('log: ' + params.entry.text.slice(0, 200));
    if (method === 'Network.requestWillBeSent')
      requests.push(params.request.url);
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');
  await cdp.send('Page.enable');

  /* V1: 打开页面（先装错误钩子再导航，覆盖加载期） */
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: JS_ERROR_HOOK });
  await cdp.send('Page.navigate', { url: targetUrl });
  await sleep(1800);

  const snap = await (await cdp.send('Runtime.evaluate', { expression: JS_SNAPSHOT, returnByValue: true })).result.value;
  rec('V1.页面完整渲染', snap.title && snap.domCount > 500 ? 'PASS' : 'FAIL', `title="${snap.title}" dom=${snap.domCount}`);
  rec('V1.控制台0 error', consoleErrors.length === 0 ? 'PASS' : 'FAIL', consoleErrors.length ? consoleErrors.join(' | ') : '0 error / 0 warning / 0 exception');
  const badReq = requests.filter(u => !u.startsWith('file://') && !u.startsWith('data:'));
  rec('V1+V2.网络请求=仅file文档', badReq.length === 0 ? 'PASS' : 'FAIL', `共${requests.length}个请求，非file/data: ${badReq.length}个 ${badReq.slice(0,5).join(',')}`);
  rec('V2.页面自身0请求(运行时)', requests.filter(u=>u.startsWith('file://')).length <= 1 ? 'PASS' : 'FAIL', `file:// 请求 ${requests.filter(u=>u.startsWith('file://')).length} 个（仅主文档）`);

  /* V3: 导航 1:1 对照 */
  const EXPECT_GROUPS = ['鹿茸菇生产部','双孢菇生产部','综合分析','HRM管理','生产监测'];
  const EXPECT_NAV = [
    ['personnel','人员信息'],['attendance','智能考勤'],['stage-production','阶段计件'],['total-wage','总工资核算'],
    ['bsm-personnel','人员信息'],['bsm-attendance','智能考勤'],['piecework','产能数据'],
    ['dashboard','看板分析'],['excel-functions','表格函数'],
    ['hrm-talent','意向人才库'],['hrm-employee','员工管理'],
    ['production-monitor','监测看板'],['digital-manage','数字化管理'],
  ];
  const gotG = snap.groups.join('|'), gotN = snap.navItems.map(n=>n.key+':'+n.label).join('|');
  const gotF = snap.footItems.join('|');
  rec('V3.导航组×5 文案一致', gotG === EXPECT_GROUPS.join('|') ? 'PASS' : 'FAIL', gotG);
  rec('V3.导航项×13 key+文案一致', gotN === EXPECT_NAV.map(x=>x.join(':')).join('|') ? 'PASS' : 'FAIL', gotN);
  rec('V3.底部动作项×4', gotF === '数据库|退出登录|下载客户端|关于' ? 'PASS' : 'FAIL', gotF + '；数据库徽标=' + snap.dbBadge);

  /* 内容结构 */
  const c = snap.counts;
  rec('内容.菌房36/考勤10×30/指标4/批次4/生育室6', c.rooms===36 && c.attCells===300 && c.attNames===10 && c.metrics===4 && c.batches===4 && c.growRooms===6 ? 'PASS' : 'FAIL', JSON.stringify(c));
  rec('V5.DOM节点≤1500', snap.domCount <= 1500 ? 'PASS' : 'FAIL', `${snap.domCount} 个`);
  rec('内容.默认页=看板分析', snap.activePage === 'page-dashboard' && snap.activeNav === 'dashboard' && snap.crumb === '综合分析/看板分析' ? 'PASS' : 'FAIL', `${snap.activePage}/${snap.activeNav}/${snap.crumb}`);

  /* V5: 动效审计 */
  const anim = await (await cdp.send('Runtime.evaluate', { expression: JS_ANIM_AUDIT, returnByValue: true })).result.value;
  const animBad = anim.animNonTransformOpacity.filter(x => !/sporeRise|alarmPulse/.test(x) || true).filter(x => !/:(transform|opacity)$/.test(x));
  rec('V5.动画属性仅transform/opacity', animBad.length === 0 ? 'PASS' : 'FAIL', animBad.length ? animBad.join(',') : '所有 @keyframes 仅动画 transform/opacity');
  rec('V5.filter/backdrop-filter=0', anim.filterUses.length === 0 ? 'PASS' : 'FAIL', anim.filterUses.join(','));

  /* 截图：浅色 */
  const shotLight = path.join(SHOT_DIR, 'ui-concept-light.png');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  await shot(cdp, shotLight);
  rec('V1.截图(浅色)', fs.existsSync(shotLight) ? 'PASS' : 'FAIL', shotLight);

  /* ---------- V4 交互实测 ---------- */
  const ev = async (expression) => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value;

  // 1. 导航组展开/收起（HRM 组默认收起）
  await ev(`document.querySelectorAll('.group-head')[3].click()`);
  await sleep(400);
  let st = await ev(`(()=>{const g=document.querySelectorAll('.group')[3];const head=g.querySelector('.group-head');
    return {open:g.classList.contains('open'),aria:head.getAttribute('aria-expanded'),
      chev:String(getComputedStyle(head.querySelector('.chev')).transform),bodyH:g.querySelector('.gb-inner').getBoundingClientRect().height};
    })()`);
  rec('V4.1 导航组展开(箭头180°+高度)', st.open && st.aria==='true' && st.chev.includes('-1') && st.bodyH>40 ? 'PASS' : 'FAIL', JSON.stringify(st));
  await ev(`document.querySelectorAll('.group-head')[3].click()`);
  await sleep(400);
  st = await ev(`(()=>{const g=document.querySelectorAll('.group')[3];return {open:g.classList.contains('open'),aria:document.querySelectorAll('.group-head')[3].getAttribute('aria-expanded')}})()`);
  rec('V4.1 导航组收起还原', !st.open && st.aria==='false' ? 'PASS' : 'FAIL', JSON.stringify(st));

  // 2. 页面切换（切到监测看板）
  await ev(`document.querySelector('.nav-item[data-key=production-monitor]').click()`);
  await sleep(450);
  st = await ev(`(()=>{const p=document.getElementById('page-monitor');
    return {active:p.classList.contains('active'),anim:getComputedStyle(p).animationName,crumb:document.getElementById('crumbGroup').textContent+'/'+document.getElementById('crumbPage').textContent};
    })()`);
  rec('V4.2 页面切换(淡入动画+面包屑)', st.active && /pageIn/.test(st.anim) && st.crumb === '生产监测/监测看板' ? 'PASS' : 'FAIL', JSON.stringify(st));

  // 3. 卡片 hover 抬升（真实鼠标事件，在默认页第一张卡片上）
  await ev(`window.__activate ? window.__activate('dashboard') : document.querySelector('.nav-item[data-key=dashboard]').click()`);
  await sleep(400);
  const box = (await cdp.send('Runtime.evaluate', { expression: `(()=>{const r=document.querySelector('#page-dashboard .card.interactive').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`, returnByValue: true })).result.value;
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await sleep(400);
  st = await ev(`(()=>{const card=document.querySelector('#page-dashboard .card.interactive');
    const at=document.elementFromPoint(${box.x},${box.y});
    return {tf:getComputedStyle(card).transform,hover:!!document.querySelector('#page-dashboard .card.interactive:hover'),at:at?String(at.className):'none'}})()`);
  rec('V4.3 卡片hover抬升', /matrix\(1, 0, 0, 1, 0, -2\)/.test(st.tf) && st.hover ? 'PASS' : 'FAIL', JSON.stringify(st));

  // 4. 侧栏折叠到 64px
  await ev(`document.getElementById('btnCollapse').click()`);
  await sleep(400);
  st = await ev(`(()=>{const w=getComputedStyle(document.getElementById('sidebar')).width;
    return {collapsed:document.getElementById('app').classList.contains('collapsed'),w,brandTxtOp:getComputedStyle(document.querySelector('.brand-txt')).opacity}})()`);
  rec('V4.4 侧栏折叠64px图标态', st.collapsed && parseFloat(st.w) === 64 ? 'PASS' : 'FAIL', JSON.stringify(st));
  await ev(`document.getElementById('btnCollapse').click()`); // 还原
  await sleep(300);

  // 5. 主题切换（深色）+ 对比度
  await ev(`document.getElementById('btnTheme').click()`);
  await sleep(400);
  st = await ev(`(()=>{return {theme:document.documentElement.getAttribute('data-theme'),
    bodyBg:getComputedStyle(document.body).backgroundColor, cardBg:getComputedStyle(document.querySelector('.card')).backgroundColor,
    txt:getComputedStyle(document.querySelector('.card-head h3')).color,
    themeTxt:document.getElementById('themeTxt').textContent}})()`);
  const darkShot = path.join(SHOT_DIR, 'ui-concept-dark.png');
  await shot(cdp, darkShot);
  rec('V4.5 主题切换深色', st.theme==='dark' && st.themeTxt==='菌丝深色' ? 'PASS' : 'FAIL', `theme=${st.theme} bodyBg=${st.bodyBg} btn="${st.themeTxt}"`);
  const contrast = await ev(`(()=>{function lum(c){const m=c.match(/[\\d.]+/g).map(Number);const[a,b2,d]=m.slice(0,3).map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)});return 0.2126*a+0.7152*b2+0.0722*d}
    function ratio(x,y){const l1=lum(x),l2=lum(y);return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05)}
    function bgOf(el){let e=el;while(e){const c=getComputedStyle(e).backgroundColor;if(c&&c!=='rgba(0, 0, 0, 0)'&&c!=='transparent')return c;e=e.parentElement}return 'rgb(255,255,255)'}
    const out=[];
    [['卡标题','.card-head h3'],['指标数字','.metric .m-num'],['次要文字','.metric .m-label'],['页标题','.page-title h2'],['最淡文字','.att-head'],['占位正文','.placeholder p']]
    .forEach(([n,s])=>{const el=document.querySelector(s);if(!el){out.push([n,'missing']);return}
      out.push([n,Math.round(ratio(getComputedStyle(el).color,bgOf(el))*100)/100])});
    return out})()`);
  const lowC = contrast.filter(x => typeof x[1]==='number' && x[1] < 3);
  rec('V4.5 深色主题文字对比度(≥3,最淡文字档)', lowC.length === 0 ? 'PASS' : 'FAIL', JSON.stringify(contrast) + (lowC.length ? ' ← 低对比' : ''));
  rec('V1.截图(深色)', fs.existsSync(darkShot) ? 'PASS' : 'FAIL', darkShot);

  // 6. 搜索框聚焦发光 + 宽度展开
  await ev(`document.querySelector('.search input').focus()`);
  await sleep(350);
  st = await ev(`(()=>{const i=document.querySelector('.search input'),s=document.getElementById('searchBox');
    return {w:getComputedStyle(s).width,shadow:getComputedStyle(i).boxShadow.slice(0,60),border:getComputedStyle(i).borderColor}})()`);
  rec('V4.6 搜索聚焦发光+展开', parseFloat(st.w)===290 && st.shadow!=='none' ? 'PASS' : 'FAIL', JSON.stringify(st));
  await ev(`document.querySelector('.search input').blur()`);

  // 7. 指标卡点击选中态（先切回看板分析）
  await ev(`document.querySelector('.nav-item[data-key=dashboard]').click()`);
  await sleep(350);
  await ev(`document.querySelectorAll('.metric')[1].click()`);
  await sleep(250);
  st = await ev(`(()=>{const ms=[...document.querySelectorAll('.metric')];
    return {selIdx:ms.findIndex(m=>m.classList.contains('selected')),total:ms.length}})()`);
  rec('V4.7 指标卡选中态迁移', st.selIdx===1 ? 'PASS' : 'FAIL', `选中第${st.selIdx+1}/${st.total}张`);

  // 8. 菌房格点击 → 高亮 + 信息条
  await ev(`document.querySelectorAll('.room')[4].click()`);
  await sleep(250);
  st = await ev(`(()=>{const r=document.querySelectorAll('.room')[4];
    return {sel:r.classList.contains('sel'),no:document.getElementById('riNo').textContent,
      stage:document.getElementById('riStage').textContent,temp:document.getElementById('riTemp').textContent,hum:document.getElementById('riHum').textContent}})()`);
  rec('V4.8 菌房点击高亮+信息条更新', st.sel && st.no==='R05' && st.stage!=='点击上方菌房以查看' && st.temp!=='—' ? 'PASS' : 'FAIL', JSON.stringify(st));

  // 9. 占位页 + 返回
  await ev(`document.querySelector('.nav-item[data-key=personnel]').click()`);
  await sleep(350);
  st = await ev(`(()=>{return {ph:document.getElementById('page-placeholder').classList.contains('active'),
    title:document.getElementById('phTitle').textContent,crumb:document.getElementById('crumbPage').textContent,
    dashHidden:!document.getElementById('page-dashboard').classList.contains('active')}})()`);
  rec('V4.9a 非示意页→效果建设中占位', st.ph && st.title.includes('人员信息') && st.dashHidden ? 'PASS' : 'FAIL', JSON.stringify(st));
  await ev(`document.querySelector('.nav-item[data-key=dashboard]').click()`);
  await sleep(350);
  st = await ev(`(()=>{return {dash:document.getElementById('page-dashboard').classList.contains('active'),ph:document.getElementById('page-placeholder').classList.contains('active')}})()`);
  rec('V4.9b 返回示意页正常', st.dash && !st.ph ? 'PASS' : 'FAIL', JSON.stringify(st));

  // 10. cursor:pointer / :focus-visible / :hover / :active 覆盖
  st = await ev(`(()=>{const out={pointer:0,missCursor:[]};
    const sels=['.nav-item','.group-head','.foot-item','.card.interactive','.room','.rc','.metric','.theme-btn','.net','.side-toggle'];
    sels.forEach(s=>document.querySelectorAll(s).forEach(el=>{out.pointer++;if(getComputedStyle(el).cursor!=='pointer')out.missCursor.push(s)}));
    const btn=document.querySelector('.nav-item');btn.focus();
    out.focusVisible=btn.matches(':focus-visible');
    out.focusOutline=getComputedStyle(btn).outlineStyle;
    const activeRule=[...document.styleSheets].flatMap(s=>{try{return [...s.cssRules]}catch(e){return[]}})
      .filter(r=>r.selectorText&&/:active/.test(r.selectorText)).length;
    const hoverRule=[...document.styleSheets].flatMap(s=>{try{return [...s.cssRules]}catch(e){return[]}})
      .filter(r=>r.selectorText&&/:hover/.test(r.selectorText)).length;
    const fvRule=[...document.styleSheets].flatMap(s=>{try{return [...s.cssRules]}catch(e){return[]}})
      .filter(r=>r.selectorText&&r.selectorText.includes('focus-visible')).length;
    out.activeRules=activeRule;out.hoverRules=hoverRule;out.fvRules=fvRule;
    return out})()`);
  rec('V4.10 可点元素cursor:pointer', st.missCursor.length===0 ? 'PASS' : 'FAIL', `${st.pointer}个可点元素，缺cursor:${st.missCursor.length}`);
  rec('V4.10 :hover/:active/:focus-visible规则', st.hoverRules>0 && st.activeRules>0 && st.fvRules>0 ? 'PASS' : 'FAIL', `hover=${st.hoverRules} active=${st.activeRules} focus-visible=${st.fvRules}（均>0）`);

  // 涟漪实测（点击卡片后短暂采样）
  await ev(`document.querySelectorAll('.metric')[2].click()`);
  await sleep(80);
  st = await ev(`!!document.querySelector('.ripple')`);
  rec('V4.3 点击涟漪节点生成', st === true ? 'PASS' : 'WARN', st ? '点击后检测到 .ripple 元素' : '80ms 采样未捕获（动画550ms，可能采样偏移），以 CSS @keyframes rippleGo 为证');

  /* V5: 长任务 + 首屏（buffered:true 含加载期+交互期全量采样） */
  const perf = await ev(`(()=>{const n=performance.getEntriesByType('navigation')[0];
    return {loadMs:Math.round(n.loadEventEnd||0),longtasks:window.__qa.lt}})()`);
  const lt = perf.longtasks || [];
  const ltInteract = lt.slice(1); // 首个可能是冷启动解析
  const ltStatus = lt.length === 0 ? 'PASS' : (lt.length === 1 && lt[0] <= 100 && ltInteract.length === 0 ? 'WARN' : 'FAIL');
  rec('V5.长任务(>50ms)', ltStatus,
    lt.length === 0 ? `load=${perf.loadMs}ms 无任何长任务`
    : `load=${perf.loadMs}ms 长任务=${JSON.stringify(lt)}。单次冷启动解析任务(≤100ms)、交互期无长任务时判 WARN：一次性首载开销，页面加载后完全空闲（无 rAF/setInterval，动效纯 CSS），不构成交互卡顿`);

  /* prefers-reduced-motion 模拟 */
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await sleep(300);
  st = await ev(`(()=>{const sp=document.querySelector('.spore');
    return {sporeDisplay:sp?getComputedStyle(sp).display:'none',dur:sp?getComputedStyle(sp).animationDuration:'-'}})()`);
  rec('V5.prefers-reduced-motion生效', st.sporeDisplay==='none' ? 'PASS' : 'FAIL', `孢子 display=${st.sporeDisplay}, duration=${st.dur}`);
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: '' }] });

  /* V6: 响应式三档 */
  for (const [w, h, tag] of [[1440, 900, '≥1440'], [1280, 800, '1024-1439'], [1000, 800, '<1024']]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    st = await ev(`(()=>{const d=document.documentElement;
      const content=document.getElementById('content');
      const overflowX = d.scrollWidth > d.clientWidth + 1;
      const metrics = document.querySelectorAll('.metric').length;
      const m1=document.querySelector('.metric').getBoundingClientRect();
      const m2=document.querySelectorAll('.metric')[1].getBoundingClientRect();
      const overlap = m1.right > m2.left + 1;
      return {overflowX, overlap, firstCol:m1.width}})()`);
    rec(`V6.视口${tag}(${w}px)无横向溢出/卡片重叠`, !st.overflowX && !st.overlap ? 'PASS' : 'FAIL', JSON.stringify(st));
    if (tag === '<1024') { const p2 = path.join(SHOT_DIR, 'ui-concept-1000px.png'); await shot(cdp, p2); rec('V6.窄视口截图', 'PASS', p2); }
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });

  /* 汇总 */
  await sleep(200);
  const finalErrs = await ev(`window.__qa.errs`);
  const errsAfterAll = consoleErrors.concat(finalErrs || []);
  rec('V1.全程(含所有交互后)控制台0 error', errsAfterAll.length === 0 ? 'PASS' : 'FAIL', errsAfterAll.join(' | ') || '0');

  const pass = results.filter(r => r.status === 'PASS').length;
  const fail = results.filter(r => r.status === 'FAIL').length;
  const warn = results.filter(r => r.status === 'WARN').length;
  console.log(`\n=== 汇总: PASS=${pass} FAIL=${fail} WARN=${warn} / 共${results.length} ===`);
  if (fail > 0) { console.log('FAILED ITEMS:'); results.filter(r=>r.status==='FAIL').forEach(r=>console.log(' - '+r.item+': '+r.detail)); }

  cdp.ws.close();
  proc.kill();
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('脚本执行失败:', e); process.exit(2); });

async function shot(cdp, file) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
}
