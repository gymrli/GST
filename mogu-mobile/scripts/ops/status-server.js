'use strict';
/**
 * 菇事通运维监控页（轻量，无第三方依赖）
 * ------------------------------------------------------------------
 * 监听 127.0.0.1:8090，由 nginx 反代到 https://gushitong.liyuancan.cn/status/
 *   GET /      监控页面
 *   GET /api   采集数据（JSON）
 * 采集：CPU/内存/磁盘/负载/网络速率（每 2s 采样，保留 3 分钟历史画曲线）、
 *       systemd 服务状态、MySQL 库大小与最新快照时间、备份目录、nginx 今日访问量。
 * 所有会起子进程的采集都有缓存（5~60s），不拖慢请求。
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const PORT = 8090;
const MAXH = 90; // 2s × 90 = 3 分钟历史
const UNITS = ['mysqld', 'nginx', 'app-server', 'mogu-api', 'mogu-ocr', 'mogu-service-manager', 'mogu-files', 'mogu-status'];
const BACKUP_DIR = '/opt/backups/db';

function sh(cmd, timeout = 8000) {
  try {
    return execSync(cmd, { timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (e) {
    return '';
  }
}
function fmtBytes(n) {
  if (!Number.isFinite(n)) return '-';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? Math.round(n) : Math.round(n * 10) / 10) + ' ' + u[i];
}

/* ---------------- 采样 ---------------- */
const hist = { cpu: [], mem: [], rx: [], tx: [] };
let prev = null;

function readCpu() {
  const p = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
  const idle = (p[3] || 0) + (p[4] || 0);
  const total = p.slice(0, 8).reduce((a, b) => a + (b || 0), 0);
  return { idle, total };
}
function readNet() {
  let rx = 0, tx = 0;
  const lines = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2);
  for (const line of lines) {
    const m = line.trim().split(/[:\s]+/);
    if (!m[0] || m[0] === 'lo') continue;
    rx += Number(m[1]) || 0;
    tx += Number(m[9]) || 0;
  }
  return { rx, tx };
}
function readMem() {
  const d = {};
  for (const l of fs.readFileSync('/proc/meminfo', 'utf8').split('\n')) {
    const m = l.match(/^(\w+):\s+(\d+)/);
    if (m) d[m[1]] = Number(m[2]) * 1024;
  }
  const avail = d.MemAvailable != null ? d.MemAvailable : d.MemFree || 0;
  return { total: d.MemTotal || 0, used: (d.MemTotal || 0) - avail, avail };
}
function readDisk() {
  const s = fs.statfsSync('/');
  const total = s.blocks * s.bsize;
  const free = s.bavail * s.bsize;
  return { total, used: total - free, free };
}
function pushHist(arr, v) { arr.push(v); while (arr.length > MAXH) arr.shift(); }

let lastSample = null; // 最近一次采样结果（给 API 用）
function sample() {
  const now = Date.now();
  const cpu = readCpu();
  const net = readNet();
  const mem = readMem();
  let cpuPct = 0, rxRate = 0, txRate = 0;
  if (prev && now > prev.ts) {
    const dt = cpu.total - prev.cpu.total;
    const di = cpu.idle - prev.cpu.idle;
    cpuPct = dt > 0 ? Math.max(0, Math.min(100, 100 * (1 - di / dt))) : 0;
    const sec = (now - prev.ts) / 1000;
    rxRate = Math.max(0, (net.rx - prev.net.rx) / sec);
    txRate = Math.max(0, (net.tx - prev.net.tx) / sec);
    pushHist(hist.cpu, Math.round(cpuPct * 10) / 10);
    pushHist(hist.rx, Math.round(rxRate));
    pushHist(hist.tx, Math.round(txRate));
    pushHist(hist.mem, Math.round((mem.used / mem.total) * 1000) / 10);
  }
  prev = { ts: now, cpu, net };
  lastSample = { ts: now, cpuPct: Math.round(cpuPct * 10) / 10, rxRate: Math.round(rxRate), txRate: Math.round(txRate), mem };
}
sample();
setInterval(sample, 2000).unref();

/* ---------------- 带缓存的采集 ---------------- */
function cached(ttlMs, fn) {
  let at = 0, val = null;
  return () => {
    if (Date.now() - at > ttlMs) {
      try { val = fn(); } catch (e) { val = null; }
      at = Date.now();
    }
    return val;
  };
}

const getServices = cached(5000, () => {
  const out = sh(`systemctl is-active ${UNITS.join(' ')} 2>/dev/null || true`);
  const lines = out.split('\n').map((s) => s.trim());
  return UNITS.map((name, i) => ({ name, active: lines[i] === 'active' }));
});

const getMysql = cached(60000, () => {
  const out = sh(
    `mysql -N -e "SELECT COUNT(*), ROUND(SUM(data_length+index_length)/1024/1024,1) FROM information_schema.tables WHERE table_schema='client_service'; ` +
    `SELECT data_type, DATE_FORMAT(MAX(upload_time),'%Y-%m-%d %H:%i') FROM client_service.client_data WHERE user_id='1' AND data_type IN ('employees','attendance_records','stage_piecework_records') GROUP BY data_type"`,
    15000,
  );
  if (!out) return null;
  const lines = out.split('\n').map((s) => s.trim()).filter(Boolean);
  const first = (lines[0] || '').split('\t');
  const snaps = {};
  for (const l of lines.slice(1)) {
    const [t, at] = l.split('\t');
    if (t) snaps[t] = at || '';
  }
  return { tables: Number(first[0]) || 0, sizeMB: Number(first[1]) || 0, snapshots: snaps };
});

const getBackups = cached(30000, () => {
  if (!fs.existsSync(BACKUP_DIR)) return { dir: BACKUP_DIR, exists: false, count: 0, total: 0, latest: null, items: [] };
  const items = fs.readdirSync(BACKUP_DIR)
    .filter((f) => !f.startsWith('.'))
    .map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { name: f, size: st.size, mtime: st.mtime.toISOString() };
    })
    .sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  const total = items.reduce((s, i) => s + i.size, 0);
  const dbItems = items.filter((i) => i.name.endsWith('.sql.gz'));
  return { dir: BACKUP_DIR, exists: true, count: items.length, total, latest: dbItems[0] || null, items: items.slice(0, 8) };
});

const getNginxToday = cached(60000, () => {
  const day = sh('date +%d/%b/%Y');
  if (!day) return null;
  const c = sh(`grep -c "\\[${day}:" /var/log/nginx/access.log 2>/dev/null || true`);
  return { log: '/var/log/nginx/access.log', todayRequests: Number(c) || 0 };
});

/* ---------------- API ---------------- */
function buildApi() {
  const s = lastSample || { cpuPct: 0, rxRate: 0, txRate: 0, mem: readMem() };
  const mem = readMem();
  const disk = readDisk();
  const load = os.loadavg();
  let selfRss = 0;
  try { selfRss = process.memoryUsage().rss; } catch (e) {}
  return {
    ts: Date.now(),
    host: os.hostname(),
    uptime: os.uptime(),
    load: load.map((x) => Math.round(x * 100) / 100),
    cpu: { pct: s.cpuPct || 0, cores: os.cpus().length, hist: hist.cpu.slice() },
    mem: { total: mem.total, used: mem.used, pct: Math.round((mem.used / mem.total) * 1000) / 10, hist: hist.mem.slice() },
    disk,
    net: { rxRate: s.rxRate || 0, txRate: s.txRate || 0, rxHist: hist.rx.slice(), txHist: hist.tx.slice() },
    services: getServices(),
    mysql: getMysql(),
    backups: getBackups(),
    nginx: getNginxToday(),
    selfRss,
  };
}

/* ---------------- 页面 ---------------- */
const HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>菇事通 · 服务器监控</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{background:#0f1117;color:#e6e8ee;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;padding:18px}
.wrap{max-width:1180px;margin:0 auto}
header{display:flex;align-items:center;gap:12px;margin-bottom:16px;flex-wrap:wrap}
h1{font-size:18px;font-weight:600}
.sub{color:#8b93a7;font-size:12px}
.btn{margin-left:auto;background:#1e2330;border:1px solid #2c3345;color:#cfd5e3;border-radius:8px;padding:6px 12px;cursor:pointer}
.btn:hover{background:#262d3d}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px}
.card{background:#161a24;border:1px solid #242a38;border-radius:12px;padding:14px 16px}
.card h2{font-size:12px;color:#8b93a7;font-weight:500;letter-spacing:.5px;margin-bottom:8px}
.big{font-size:26px;font-weight:600}
.row{display:flex;justify-content:space-between;gap:8px;font-size:13px;margin-top:4px;color:#aeb6c8}
.bar{height:6px;background:#242a38;border-radius:3px;overflow:hidden;margin:8px 0 4px}
.bar i{display:block;height:100%;border-radius:3px;background:#4f8cff;transition:width .4s}
.bar.warn i{background:#f59e0b}.bar.bad i{background:#ef4444}
canvas{width:100%;height:52px;display:block;margin-top:6px}
.svc{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px}
.svc div{display:flex;align-items:center;gap:7px;font-size:13px;color:#c3cadb}
.dot{width:8px;height:8px;border-radius:50%;background:#ef4444;flex:0 0 auto}
.dot.ok{background:#22c55e}
.tbl{width:100%;border-collapse:collapse;font-size:12.5px}
.tbl td{padding:3px 0;color:#aeb6c8;vertical-align:top}
.tbl td:last-child{text-align:right;color:#e6e8ee}
.foot{margin-top:14px;color:#6b7387;font-size:12px;display:flex;gap:14px;flex-wrap:wrap}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div><h1 id="host">服务器监控</h1><div class="sub" id="sub">加载中…</div></div>
    <button class="btn" id="refresh">立即刷新</button>
  </header>

  <div class="grid">
    <div class="card">
      <h2>CPU</h2>
      <div class="big" id="cpuPct">–</div>
      <div class="row"><span>负载 1/5/15 分钟</span><span id="load">–</span></div>
      <canvas id="cCpu" width="600" height="120"></canvas>
    </div>
    <div class="card">
      <h2>内存</h2>
      <div class="big" id="memPct">–</div>
      <div class="bar" id="memBar"><i style="width:0"></i></div>
      <div class="row"><span id="memUsed">–</span><span id="memTotal">–</span></div>
      <canvas id="cMem" width="600" height="120"></canvas>
    </div>
    <div class="card">
      <h2>系统盘</h2>
      <div class="big" id="diskPct">–</div>
      <div class="bar" id="diskBar"><i style="width:0"></i></div>
      <div class="row"><span id="diskUsed">–</span><span id="diskTotal">–</span></div>
    </div>
    <div class="card">
      <h2>网络（出/入）</h2>
      <div class="big" id="netTx">–</div>
      <div class="row"><span>入站速率</span><span id="netRx">–</span></div>
      <canvas id="cNet" width="600" height="120"></canvas>
    </div>
  </div>

  <div class="grid" style="margin-top:12px">
    <div class="card">
      <h2>服务状态（systemd）</h2>
      <div class="svc" id="svc"></div>
    </div>
    <div class="card">
      <h2>数据库 client_service</h2>
      <table class="tbl" id="dbTbl"></table>
    </div>
    <div class="card">
      <h2>nginx 今日访问</h2>
      <div class="big" id="ngReq">–</div>
      <div class="sub" style="margin-top:6px" id="ngSub">–</div>
    </div>
    <div class="card">
      <h2>备份（/opt/backups/db）</h2>
      <table class="tbl" id="bkTbl"></table>
    </div>
  </div>

  <div class="foot"><span id="foot1"></span><span id="foot2"></span></div>
</div>
<script>
const $ = (id) => document.getElementById(id);
function bytes(n){if(!isFinite(n))return '-';const u=['B','KB','MB','GB','TB'];let i=0;while(n>=1024&&i<u.length-1){n/=1024;i++}return (i===0?Math.round(n):Math.round(n*10)/10)+' '+u[i]}
function rate(n){return bytes(n)+'/s'}
function dur(s){const d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);return (d?d+'天 ':'')+h+'小时 '+m+'分'}
function spark(id, arr, color, maxOpt){
  const c = $(id); if(!c) return; const dpr = window.devicePixelRatio||1;
  const w = c.clientWidth*dpr||600, h = c.clientHeight*dpr||120;
  if(c.width!==w) c.width=w; if(c.height!==h) c.height=h;
  const ctx=c.getContext('2d'); ctx.clearRect(0,0,w,h);
  if(!arr||!arr.length) return;
  const max = maxOpt||Math.max.apply(null,arr.concat([1e-9]))*1.15;
  ctx.strokeStyle='#242a38'; ctx.lineWidth=1*dpr; ctx.beginPath(); ctx.moveTo(0,h-1); ctx.lineTo(w,h-1); ctx.stroke();
  ctx.beginPath(); ctx.strokeStyle=color; ctx.lineWidth=1.6*dpr;
  arr.forEach((v,i)=>{ const x=i*(w/(arr.length-1||1)); const y=h-2-(Math.min(v,max)/max)*(h-6); i?ctx.lineTo(x,y):ctx.moveTo(x,y); });
  ctx.stroke();
  ctx.lineTo(w,h); ctx.lineTo(0,h); ctx.closePath(); ctx.fillStyle=color+'22'; ctx.fill();
}
function setBar(id, pct){
  const b=$(id); b.querySelector('i').style.width=Math.min(100,pct)+'%';
  b.className='bar'+(pct>=90?' bad':pct>=75?' warn':'');
}
let timer=null;
async function tick(){
  try{
    const r=await fetch('api',{cache:'no-store'}); const d=await r.json();
    $('host').textContent=d.host+' · 服务器监控';
    $('sub').textContent='已运行 '+dur(d.uptime)+' · 更新于 '+new Date(d.ts).toLocaleTimeString('zh-CN')+' · 每 5 秒自动刷新';
    $('cpuPct').textContent=d.cpu.pct.toFixed(1)+'%';
    $('load').textContent=d.load.join(' / ');
    spark('cCpu', d.cpu.hist, '#4f8cff', 100);
    $('memPct').textContent=d.mem.pct.toFixed(1)+'%';
    setBar('memBar', d.mem.pct);
    $('memUsed').textContent='已用 '+bytes(d.mem.used);
    $('memTotal').textContent='总量 '+bytes(d.mem.total);
    spark('cMem', d.mem.hist, '#22c55e', 100);
    const dp = d.disk.total? d.disk.used/d.disk.total*100:0;
    $('diskPct').textContent=dp.toFixed(1)+'%';
    setBar('diskBar', dp);
    $('diskUsed').textContent='已用 '+bytes(d.disk.used);
    $('diskTotal').textContent='剩余 '+bytes(d.disk.free);
    $('netTx').textContent=rate(d.net.txRate);
    $('netRx').textContent=rate(d.net.rxRate);
    const all = d.net.rxHist.concat(d.net.txHist); const mx = Math.max.apply(null, all.concat([1024]))*1.2;
    spark('cNet', d.net.txHist, '#f59e0b', mx);
    $('svc').innerHTML = d.services.map(s=>'<div><span class="dot'+(s.active?' ok':'')+'"></span>'+s.name+'</div>').join('');
    if(d.mysql){
      const nm={employees:'员工',attendance_records:'考勤',stage_piecework_records:'计件'};
      const sn=d.mysql.snapshots||{};
      $('dbTbl').innerHTML =
        '<tr><td>数据表</td><td>'+d.mysql.tables+' 张</td></tr>'+
        '<tr><td>库大小（含索引）</td><td>'+d.mysql.sizeMB.toFixed(1)+' MB</td></tr>'+
        Object.keys(nm).map(k=>'<tr><td>最新快照 · '+nm[k]+'</td><td>'+(sn[k]||'—')+'</td></tr>').join('');
    } else { $('dbTbl').innerHTML='<tr><td>查询失败（mysqld 未运行？）</td><td>—</td></tr>'; }
    $('ngReq').textContent = d.nginx? (d.nginx.todayRequests+' 次') : '—';
    $('ngSub').textContent = d.nginx? d.nginx.log : '';
    if(d.backups && d.backups.exists){
      const items = d.backups.items.slice(0,6).map(it=>'<tr><td>'+it.name+'</td><td>'+bytes(it.size)+' · '+new Date(it.mtime).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})+'</td></tr>').join('');
      $('bkTbl').innerHTML='<tr><td>最新</td><td>'+(d.backups.latest? (d.backups.latest.name+' · '+bytes(d.backups.latest.size)) : '暂无')+'</td></tr>'+items;
    } else { $('bkTbl').innerHTML='<tr><td>暂无备份</td><td>—</td></tr>'; }
    $('foot1').textContent='监控进程内存 '+bytes(d.selfRss);
    $('foot2').textContent='数据条数 '+d.cpu.hist.length+'（约 '+(d.cpu.hist.length*2)+' 秒历史）';
  }catch(e){ $('sub').textContent='刷新失败：'+e.message; }
}
$('refresh').onclick=()=>{ clearInterval(timer); tick(); timer=setInterval(tick,5000); };
tick(); timer=setInterval(tick,5000);
</script>
</body>
</html>`;

/* ---------------- HTTP ---------------- */
http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/api' || url === '/api/') {
    try {
      const body = JSON.stringify(buildApi());
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(e && e.message || e) }));
    }
    return;
  }
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(HTML);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
}).listen(PORT, '127.0.0.1', () => console.log('status server on 127.0.0.1:' + PORT));
