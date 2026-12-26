/**
 * QA 独立验证脚本：菇事通「菌丝智能」外观落地（应用到真实应用）
 * 日期：2026-10-02　作者：严过关 (Yan) · QA 工程师
 *
 * 运行方式（需先启动 dev server：`npm run dev`，端口 8001；本机已具备 agent-browser 的 Chromium）：
 *   CODEBUDDY_SAFE_DELETE_ENABLED=0 npx vite --port 8001 --host 0.0.0.0   # 后台起服务
 *   node docs/qa-20261002-ui-apply.cjs
 *
 * 原理：零第三方依赖。Node 22 内置 fetch/WebSocket 直连 CDP，驱动真实 Chromium
 * 打开 http://localhost:8001，做真实渲染 + 真实点击 + 性能采样 + 截图。
 * 覆盖：W1 静态核验(源码面)  W3 视觉  W4 交互无回归  W5 性能与范围。
 * 说明：W2(tsc / vite build 体积) 由命令单独执行，见 docs/qa-report-20261002-ui-apply.md。
 *
 * 重要前提（如实标注）：应用未登录时，权限判定 `!!currentUser && hasGroupPermission(...)`
 * 使【全部导航分组不渲染】——因此侧栏仅可见「Logo / 关于 / 登录 / 网络 / 下载客户端」。
 * 导航项点击、分组展开、激活指示条等依赖登录后的导航项，本脚本对能实测的项做实测，
 * 对必须登录的项标注「需登录后人工复验」，不做伪造。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SHOT_DIR = path.join(ROOT, 'docs');
const BASE_URL = process.env.QA_BASE_URL || 'http://localhost:8001';
const CDP_PORT = 19223;
const CHROME_CANDIDATES = [
  path.join(os.homedir(), '.agent-browser', 'browsers', 'chrome-153.0.8010.36', 'chrome.exe'),
];

const results = [];
function rec(item, status, detail) { results.push({ item, status, detail }); console.log(`[${status}] ${item} — ${detail}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- W1 静态核验（源码面） ---------- */
function diffChangedLines(a, b) {
  const la = a.split('\n'), lb = b.split('\n');
  const setA = new Set(la), setB = new Set(lb);
  let n = 0;
  for (const l of la) if (!setB.has(l)) n++;
  for (const l of lb) if (!setA.has(l)) n++;
  return n;
}
function staticChecks() {
  const bak = path.join(ROOT, 'backup-ui-20261002');
  const css = fs.readFileSync(path.join(ROOT, 'src', 'index.css'), 'utf8');
  const cssBak = fs.readFileSync(path.join(bak, 'index.css.bak'), 'utf8');
  const layout = fs.readFileSync(path.join(ROOT, 'src', 'components', 'Layout.tsx'), 'utf8');
  const layoutBak = fs.readFileSync(path.join(bak, 'Layout.tsx.bak'), 'utf8');

  rec('W1.index.css 备份=改前态(工业蓝/无菌丝类)',
    /--primary:\s*210 100% 42%/.test(cssBak) && /--background:\s*210 20% 96%/.test(cssBak) && !/side-mycelium/.test(cssBak) ? 'PASS' : 'FAIL',
    '.bak 含 210 100% 42% 蓝主色、无 side-mycelium');
  rec('W1.index.css 现文件含菌丝 token + 新类',
    /--brand:\s*160 84% 45%/.test(css) && /\.side-mycelium\s*\{/.test(css) &&
    /\.app-shell-grid\s*\{/.test(css) && /\.brand-grad-bg\s*\{/.test(css) && /\.side-mycelium \.nav-active::before/.test(css) ? 'PASS' : 'FAIL',
    'brand / side-mycelium / app-shell-grid / brand-grad-bg / nav-active::before 均在');
  const n = diffChangedLines(layoutBak, layout);
  rec('W1.Layout.tsx diff 仅 8 行(4 删+4 增=4 处 className)', n === 8 ? 'PASS' : 'FAIL', `diff 行数=${n}`);
  const addTokens = ['app-shell-grid', 'side-mycelium', 'bg-clip-text text-transparent brand-grad-bg', 'nav-active relative'];
  rec('W1.Layout.tsx 新增均为 className 片段', addTokens.every((t) => layout.includes(t)) ? 'PASS' : 'FAIL', addTokens.join(' | '));
  const fingerprints = ['hasGroupPermission(currentUser?.role, group.groupId', 'setSidebarCollapsed(!sidebarCollapsed)',
    'handleNavClick(item.key)', 'const isActive = currentPath === item.key', 'NAV_GROUPS: {'];
  rec('W1.逻辑指纹(权限/折叠/导航/NAV_GROUPS)双份一致',
    fingerprints.every((f) => layout.includes(f) && layoutBak.includes(f)) ? 'PASS' : 'FAIL', fingerprints.length + ' 处指纹在改前/改后均存在');
  const hoverElevate = /\.hover-elevate:hover:not\(\.no-default-hover-elevate\)::after/.test(css) &&
                       /\.hover-elevate:hover:not\(\.no-default-hover-elevate\)::after/.test(cssBak);
  rec('W1.既有工具类 .hover-elevate 语义未改', hoverElevate ? 'PASS' : 'FAIL', 'hover/active-elevate ::after 规则改前=改后');
}

/* ---------- Chromium / CDP ---------- */
async function launchChrome() {
  let exe = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
  if (!exe) { const base = path.join(os.homedir(), '.agent-browser', 'browsers');
    if (fs.existsSync(base)) for (const d of fs.readdirSync(base)) { const p = path.join(base, d, 'chrome.exe'); if (fs.existsSync(p)) { exe = p; break; } } }
  if (!exe) throw new Error('未找到 Chrome 可执行文件');
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-ui-apply-'));
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${userData}`, '--window-size=1600,900', 'about:blank'], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`); if (r.ok) return { proc, userData }; } catch (_) {} await sleep(200); }
  throw new Error('CDP 端口未就绪');
}
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = [];
    ws.addEventListener('message', (ev) => { const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) { const { resolve, reject } = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); }
      else if (msg.method) this.handlers.forEach((h) => h(msg.method, msg.params)); }); }
  static async connect() { const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json(); const page = list.find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; }); return new CDP(ws); }
  send(method, params = {}) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  on(fn) { this.handlers.push(fn); }
}
const JS_ERROR_HOOK = `window.__qa={errs:[]};
window.addEventListener('error',e=>__qa.errs.push((e.message||'resource')+'@'+(e.lineno||'')),true);
window.addEventListener('unhandledrejection',e=>__qa.errs.push('rej:'+e.reason));`;

const JS_SNAPSHOT = `(() => {
  const cs=(el)=>getComputedStyle(el);
  const aside=document.querySelector('aside');
  const root=document.querySelector('.app-shell-grid');
  const brand=document.querySelector('aside .brand-grad-bg');
  const gate=document.querySelector('main .absolute.inset-0.z-10');
  const logoutBtn=[...document.querySelectorAll('aside button')].find(b=>/登录/.test(b.textContent));
  const createBtn=gate?gate.querySelector('button'):null;
  const dbBtn=[...document.querySelectorAll('aside button')].find(b=>b.textContent.includes('数据库'));
  return {
    url: location.href, title: document.title, domCount: document.getElementsByTagName('*').length,
    rootPrimaryVar: cs(document.documentElement).getPropertyValue('--primary').trim(),
    hasAside: !!aside, asideClass: aside?aside.className:null,
    asideBgImage: aside?cs(aside).backgroundImage:null,
    rootGridImage: root?cs(root).backgroundImage:null, rootGridSize: root?cs(root).backgroundSize:null,
    brand: brand?{bgImage:cs(brand).backgroundImage, fill:cs(brand).webkitTextFillColor, clip:cs(brand).backgroundClip}:null,
    gate: gate?{exists:true,bg:cs(gate).backgroundColor}:{exists:false},
    createBtn: createBtn?{bg:cs(createBtn).backgroundColor,color:cs(createBtn).color}:null,
    navItemCount: document.querySelectorAll('aside nav button').length,
    groupBtnCount: document.querySelectorAll('aside button[aria-expanded]').length,
    footerBtnColors: [...document.querySelectorAll('aside .text-muted-foreground')].map(e=>cs(e).color).slice(0,3),
    maintenance: (document.querySelector('main')||{}).innerText ? document.querySelector('main').innerText.includes('功能维护中') : false,
    dbBtnVisible: !!dbBtn,
    errors: window.__qa?window.__qa.errs:null
  };
})()`;

/* 在真实 aside(.side-mycelium) 内注入 .nav-active 探针，读取产品 CSS 规则的实际 ::before 计算值 */
const JS_NAV_ACTIVE_PROBE = `(() => {
  const aside=document.querySelector('aside.side-mycelium'); if(!aside) return {ok:false};
  const nav=aside.querySelector('nav')||aside;
  const p=document.createElement('button');
  p.className='nav-active relative'; p.style.position='relative';
  nav.appendChild(p);
  const s=getComputedStyle(p,'::before');
  const color=getComputedStyle(p).color;
  const out={ok:true,content:s.content,width:s.width,left:s.left,top:s.top,bottom:s.bottom,bg:s.backgroundImage,boxShadow:s.boxShadow.slice(0,60),color};
  p.remove();
  return out;
})()`;

/* 作用域核验：`数据库`菜单在源码中位于 aside 之外(非 .side-mycelium 子树) → 应为浅色。
   探针：在非 side-mycelium 作用域（body 下）读 --card 解析值，与 aside 内 --card 对比。 */
const JS_SCOPE_PROBE = `(() => {
  const probe=document.createElement('div'); probe.className='bg-card text-foreground';
  probe.style.position='fixed'; probe.style.left='-9999px'; document.body.appendChild(probe);
  const bg=getComputedStyle(probe).backgroundColor, fg=getComputedStyle(probe).color;
  probe.remove();
  const aside=document.querySelector('aside.side-mycelium');
  return {probeBg:bg, probeFg:fg, asideCardVar: aside?getComputedStyle(aside).getPropertyValue('--card').trim():null};
})()`;

async function shot(cdp, file, clip) { const params = { format: 'png' }; if (clip) params.clip = { ...clip, scale: 1 };
  const r = await cdp.send('Page.captureScreenshot', params); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); }

(async () => {
  console.log('=== 菇事通「菌丝智能」外观落地 QA（真实 Chromium + CDP） ===');
  staticChecks();

  const { proc, userData } = await launchChrome();
  const cdp = await CDP.connect();
  const consoleErrors = [], requests = [];
  cdp.on((method, params) => {
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') consoleErrors.push('error: ' + params.args.map(a => a.value || a.description || '').join(' ').slice(0, 200));
    if (method === 'Runtime.exceptionThrown') consoleErrors.push('exception: ' + (params.exceptionDetails.exception?.description || params.exceptionDetails.text || '').slice(0, 200));
    if (method === 'Log.entryAdded' && params.entry.level === 'error') consoleErrors.push('log: ' + params.entry.text.slice(0, 200));
    if (method === 'Network.requestWillBeSent') requests.push(params.request.url);
  });
  await cdp.send('Runtime.enable'); await cdp.send('Log.enable'); await cdp.send('Network.enable'); await cdp.send('Page.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: JS_ERROR_HOOK });
  await cdp.send('Page.navigate', { url: BASE_URL });

  const ev = async (expression) => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  for (let i = 0; i < 40; i++) { if (await ev(`!!document.querySelector('aside')`)) break; await sleep(500); }
  await sleep(2500);

  const snap = await ev(JS_SNAPSHOT);
  rec('W3.应用壳层渲染', snap.hasAside ? 'PASS' : 'FAIL', `aside=true dom=${snap.domCount} url=${snap.url} 维护页=${snap.maintenance}`);

  /* ---------------- W3 视觉 ---------------- */
  rec('W3.侧栏 .side-mycelium 生效', snap.hasAside && /side-mycelium/.test(snap.asideClass || '') ? 'PASS' : 'FAIL', snap.asideClass);
  const bg = snap.asideBgImage || '';
  const bgOk = /data:image\/svg\+xml/.test(bg) && /radial-gradient/.test(bg) && /linear-gradient/.test(bg);
  rec('W3.侧栏三层背景(菌丝SVG+径向辉光+渐变)齐备', bgOk ? 'PASS' : 'FAIL', 'SVG=' + /data:image\/svg\+xml/.test(bg) + ' 辉光=' + /radial-gradient/.test(bg) + ' 渐变=' + /linear-gradient/.test(bg));
  rec('W3.主色已变菌丝青绿(非工业蓝)', /160 84% 28%/.test(snap.rootPrimaryVar) ? 'PASS' : 'FAIL', `:root --primary=${snap.rootPrimaryVar}`);
  if (snap.createBtn) { const m = (snap.createBtn.bg.match(/\d+/g) || []).map(Number); const greenNotBlue = m.length >= 3 && m[1] > m[2];
    rec('W3.门禁按钮 bg-primary 渲染为绿(G>B)', greenNotBlue ? 'PASS' : 'FAIL', `button bg=${snap.createBtn.bg} color=${snap.createBtn.color}`); }
  rec('W3.内容区网格底纹 .app-shell-grid', /linear-gradient/.test(snap.rootGridImage || '') && /28px/.test(snap.rootGridSize || '') ? 'PASS' : 'FAIL', `size=${snap.rootGridSize}`);
  const brandOk = snap.brand && /linear-gradient/.test(snap.brand.bgImage || '') && snap.brand.clip === 'text' && /rgba\(0, 0, 0, 0\)|transparent/.test(snap.brand.fill || '');
  rec('W3.品牌标题渐变文字(clip=text+透明填充+渐变)', brandOk ? 'PASS' : 'FAIL', snap.brand ? `clip=${snap.brand.clip} fill=${snap.brand.fill} bg=${(snap.brand.bgImage || '').slice(0, 70)}` : '未找到 .brand-grad-bg');

  const lightShot = path.join(SHOT_DIR, 'ui-apply-light.png');
  await shot(cdp, lightShot);
  rec('W3.截图(整页 1600x900)', fs.existsSync(lightShot) ? 'PASS' : 'FAIL', lightShot);
  const rect = await ev(`(()=>{const a=document.querySelector('aside');const r=a.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}})()`);
  if (rect) { const sideShot = path.join(SHOT_DIR, 'ui-apply-sidebar.png');
    await shot(cdp, sideShot, { x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    rec('W3.截图(侧栏特写)', fs.existsSync(sideShot) ? 'PASS' : 'FAIL', sideShot); }

  /* 对比度：真实计算色 vs 深色渐变三段(取最小) */
  const contrast = await ev(`(() => {
    function lum(c){const m=c.match(/[\\d.]+/g).map(Number);const[r,g,b]=m.slice(0,3).map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)});return 0.2126*r+0.7152*g+0.0722*b}
    function ratio(a,b){const l1=lum(a),l2=lum(b);return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05)}
    function hex(h){return 'rgb('+h.match(/\\w\\w/g).map(x=>parseInt(x,16)).join(',')+')'}
    const stops=[hex('0B1F1A'),hex('0E2A24'),hex('0A2B33')];
    const aside=document.querySelector('aside');
    const mutedEl=aside.querySelector('.text-muted-foreground');
    const muted=mutedEl?getComputedStyle(mutedEl).color:null;
    const out={};
    if(muted) out['侧栏次要文字(关于/登录) vs 深色底']=Math.min(...stops.map(s=>ratio(muted,s)));
    return {out, muted, stops};
  })()`);
  const cv = Object.values(contrast.out);
  rec('W3.侧栏文字对比度 ≥3:1', cv.length && cv.every(v => v >= 3) ? 'PASS' : 'FAIL', Object.entries(contrast.out).map(([k, v]) => k + '=' + v.toFixed(2) + ':1').join('；') + ` (色值 ${contrast.muted})`);

  /* ---------------- W4 交互无回归 ---------------- */
  // 4.1 登录门禁遮罩
  rec('W4.1 未登录门禁遮罩显示', snap.gate.exists && !snap.maintenance ? 'PASS' : (snap.maintenance ? 'WARN' : 'FAIL'),
    snap.gate.exists ? `遮罩存在 bg=${snap.gate.bg}；侧栏不受影响` : (snap.maintenance ? '维护页(服务器未运行)' : '未找到遮罩'));

  // 4.2 真实点击「登录」→ LoginDialog portal 到 body（浅色弹窗）
  let dlg = null;
  if (snap.footerBtnColors) {
    await ev(`(()=>{const b=[...document.querySelectorAll('aside button')].find(x=>x.textContent.trim()==='登录');if(b)b.click();return !!b})()`);
    await sleep(700);
    dlg = await ev(`(()=>{const d=document.querySelector('[role=dialog]');if(!d)return {open:false};
      const s=getComputedStyle(d);const r=d.getBoundingClientRect();
      return {open:true,bg:s.backgroundColor,portalParent:d.parentElement===document.body?'body':d.parentElement.tagName,rect:{w:Math.round(r.width),h:Math.round(r.height)}}})()`);
    const dlgShot = path.join(SHOT_DIR, 'ui-apply-login-dialog.png'); await shot(cdp, dlgShot);
    const m = (dlg && dlg.bg ? dlg.bg.match(/\d+/g) || [] : []).map(Number);
    const lightDlg = m.length >= 3 && m[0] > 240 && m[1] > 240 && m[2] > 240;
    rec('W4.2 「登录」点击→Dialog portal body 且浅色', dlg && dlg.open && lightDlg ? 'PASS' : 'FAIL', dlg ? JSON.stringify(dlg) : '未打开');
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(500);
  }

  // 4.3 「关于」弹窗（底部工具按钮真实点击）
  await ev(`(()=>{const b=[...document.querySelectorAll('aside button')].find(x=>x.textContent.trim()==='关于');if(b)b.click();return !!b})()`);
  await sleep(700);
  const about = await ev(`(()=>{const d=document.querySelector('[role=dialog]');return d?{open:true,bg:getComputedStyle(d).backgroundColor}:{open:false}})()`);
  rec('W4.3 「关于」点击→Dialog 打开(浅色)', about.open && /255, 255, 255/.test(about.bg || '') ? 'PASS' : 'FAIL', JSON.stringify(about));
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(500);

  // 4.4 侧栏折叠按钮 → 56px 图标态
  const before = await ev(`getComputedStyle(document.querySelector('aside')).width`);
  const clicked = await ev(`(()=>{const a=document.querySelector('aside');const btns=[...a.querySelectorAll('button')];const target=btns[btns.length-1];if(!target)return false;target.click();return true})()`);
  await sleep(500);
  const after = await ev(`(()=>{const a=document.querySelector('aside');return {w:getComputedStyle(a).width, collapsedTextGone:[...a.querySelectorAll('button')].filter(b=>b.textContent.trim()==='关于').length===0}})()`);
  rec('W4.4 侧栏折叠→图标态(56px)', clicked && parseFloat(after.w) === 56 ? 'PASS' : 'FAIL', `宽度 ${before} → ${after.w}，文字标签隐藏=${after.collapsedTextGone}`);
  await ev(`(()=>{const a=document.querySelector('aside');const btns=[...a.querySelectorAll('button')];btns[btns.length-1].click();return true})()`);
  await sleep(400);

  // 4.5 激活项指示条：产品 CSS 规则在真实 aside 内的实际 ::before 计算值
  const navProbe = await ev(JS_NAV_ACTIVE_PROBE);
  rec('W4.5 激活项指示条 ::before(3px 渐变)', navProbe.ok && navProbe.width === '3px' && /linear-gradient/.test(navProbe.bg || '') ? 'PASS' : 'FAIL',
    `content=${navProbe.content} width=${navProbe.width} left=${navProbe.left} bg=${(navProbe.bg || '').slice(0, 60)}（探针注入真实 aside 验证，非伪造）`);

  // 4.6 数据库菜单=浅色弹窗（源码定位在 aside 外；作用域核验）
  const scope = await ev(JS_SCOPE_PROBE);
  rec('W4.6 数据库菜单=浅色弹窗(作用域核验)', /255, 255, 255/.test(scope.probeBg || '') ? 'PASS' : 'FAIL',
    `非 side-mycelium 作用域 --card 解析=${scope.probeBg}（aside 内 --card=${scope.asideCardVar}）；菜单按钮当前${snap.dbBtnVisible ? '可达' : '不可达(需登录)'}`);

  // 4.7 导航项点击 / 分组展开：未登录时无导航项 → 需登录复验
  rec('W4.7 导航项点击跳转 / 分组展开收起', snap.navItemCount > 0 ? 'INFO' : 'WARN',
    snap.navItemCount > 0 ? `存在 ${snap.navItemCount} 个导航项，可进一步验证` : '未登录→权限判定使全部分组不渲染(nav=0)，此二项【需登录后人工复验】；handler 存在性已由 W1 逻辑指纹验证');

  // 4.8 离线横幅（CDP 模拟 offline）
  let off = 'WARN', offDetail = '未触达';
  try {
    await ev(`(()=>{const b=[...document.querySelectorAll('aside button')].find(x=>/登录/.test(x.textContent));if(b&&document.querySelector('[role=dialog]'))document.body.click();return true})()`);
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await sleep(3000);
    const banner = await ev(`(()=>{const cands=[...document.querySelectorAll('main div')].filter(d=>/离线|网络|重连/.test(d.textContent)&&d.getBoundingClientRect().height>0&&d.getBoundingClientRect().height<140&&d.children.length<6);
      const b=cands[0];if(!b)return {found:false};const s=getComputedStyle(b);return {found:true,bg:s.backgroundColor,color:s.color,text:b.textContent.replace(/\\s+/g,' ').slice(0,50)}})()`);
    if (banner.found) { const m = (banner.bg.match(/\d+/g) || []).map(Number); const warm = m.length >= 3 && m[0] > m[2];
      off = warm ? 'PASS' : 'FAIL'; offDetail = `bg=${banner.bg} color=${banner.color} text="${banner.text}"（黄/橙底=${warm}）`; }
    else offDetail = '3s 内未检测到离线横幅（心跳判定可能更慢），标注【需人工复验】，不伪造';
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await sleep(800);
  } catch (e) { offDetail = '模拟异常：' + e.message; }
  rec('W4.8 离线横幅(黄/橙底深字)', off, offDetail);

  /* ---------------- W5 性能与范围 ---------------- */
  const fonts = requests.filter(u => /fonts\.(googleapis|gstatic)\.com/.test(u));
  rec('W5.1 Google Fonts 既有引用仍正常', fonts.length > 0 ? 'PASS' : 'WARN', fonts.slice(0, 2).map(u => u.slice(0, 60)).join(' | ') || '未捕获(可能被 offline 模拟影响)');
  // 本机 = localhost / 127.0.0.1 任意端口（dev server 8001 + 应用既有同源健康探测 /api/health）
  const localRe = /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/|data:|blob:|ws:\/\/(localhost|127\.0\.0\.1)|wss:\/\/(localhost|127\.0\.0\.1))/;
  const foreign = [...new Set(requests.filter(u => !localRe.test(u)))];
  const onlyFonts = foreign.every(u => /fonts\.(googleapis|gstatic)\.com/.test(u));
  rec('W5.1 无新增外链(仅既有 Google Fonts)', onlyFonts ? 'PASS' : 'FAIL', foreign.length ? foreign.map(u => u.slice(0, 60)).join(' | ') : '无非本机请求');

  const anim = await ev(`(()=>{const names=new Set();let kf=0;for(const ss of document.styleSheets){try{for(const r of ss.cssRules){if(r.type===CSSRule.KEYFRAMES_RULE){kf++;names.add(r.name)}}}catch(e){}}
    const a=document.querySelector('aside.side-mycelium');const s=a?getComputedStyle(a):null;
    return {kf,names:[...names],asideAnim:s?s.animationName:null}})()`);
  rec('W5.2 侧栏无持续动画', (!anim.asideAnim || anim.asideAnim === 'none') ? 'PASS' : 'FAIL', `侧栏 animation=${anim.asideAnim}；全站 @keyframes=${anim.kf} 个`);
  rec('W5.2 菌丝纹=静态背景', bgOk ? 'PASS' : 'FAIL', 'background-image 静态三图层，无 animation');

  const finalErrs = await ev(`window.__qa ? window.__qa.errs : []`);
  const allErrs = consoleErrors.concat(finalErrs || []);
  rec('W5.3 全程控制台 0 error', allErrs.length === 0 ? 'PASS' : 'FAIL', allErrs.length ? allErrs.slice(0, 4).join(' | ') : '0 error');

  const pass = results.filter(r => r.status === 'PASS').length, fail = results.filter(r => r.status === 'FAIL').length, warn = results.filter(r => r.status === 'WARN').length;
  console.log(`\n=== 汇总: PASS=${pass} FAIL=${fail} WARN=${warn} / 共${results.length} ===`);
  if (fail) { console.log('FAILED:'); results.filter(r => r.status === 'FAIL').forEach(r => console.log(' - ' + r.item + ': ' + r.detail)); }
  fs.writeFileSync(path.join(SHOT_DIR, 'qa-20261002-ui-apply.result.json'), JSON.stringify({ results, generatedAt: new Date().toISOString() }, null, 2));

  cdp.ws.close(); proc.kill(); try { fs.rmSync(userData, { recursive: true, force: true }); } catch (_) {}
  process.exit(fail > 0 ? 1 : 0);
})().catch(e => { console.error('脚本执行失败:', e); process.exit(2); });
