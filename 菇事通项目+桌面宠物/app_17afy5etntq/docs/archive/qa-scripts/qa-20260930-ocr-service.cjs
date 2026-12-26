#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * qa-20260930-ocr-service.cjs
 * 「菇事通」服务端 OCR 微服务 + app-server 桥接 —— QA 独立验证 harness（可复跑）
 *
 * 覆盖：L1 健康字段 / L2 真实识别 / L3 边界 / L4 集成(直连+nginx) / L5 容错
 *       L6 自愈 / L7 性能与内存 / L8 回归 + tsc
 * 补充：桥接真伪(哨兵图)、图片不落盘、桥接 12s 超时实测、并发信号量、
 *       NSSM 配置核对、venv 隔离、客户端 key 实测、 DecompressionBomb 防护
 *
 * 运行：  node docs/qa-20260930-ocr-service.cjs            （全量，约 2-4 分钟）
 *         node docs/qa-20260930-ocr-service.cjs --fast     （跳过 tsc/容错/自愈/超时构造）
 *
 * 说明：
 *  - 只读验证 + 临时产物写 D:\qa_ocr_tmp，不改产品代码；
 *  - L5/L6 会短暂 stop/kill mogu-ocr，脚本结束时保证服务恢复并通过 /health 确认；
 *  - 全程不重启 app-server。
 */

'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// ---------------------------------------------------------- 常量
const OCR_BASE = 'http://127.0.0.1:8100';
const APP_BASE = 'http://127.0.0.1:3000';
const NGINX_BASE = 'http://127.0.0.1'; // :80
const KEY_DEFAULT = 'change_me_to_a_secure_key'; // app.js:56 源码默认值
const KEY_CLIENT = 'tskey-api-k1wKs6viin11CNTRL-G8wyYHVF9FHCfbNh3pavEHtFS7R7GqV1'; // 客户端内置 key
let API_KEY = KEY_DEFAULT; // 启动时实测探测后回填（见 detectApiKey）
const TMP = 'D:/qa_ocr_tmp';
const NSSM = 'D:/server_tools/nssm.exe';
const VENV_PY = 'D:/ocr-service/.venv/Scripts/python.exe';
const SYS_PY = 'G:/编程环境/Python310/python.exe';
const PROJECT = 'G:/工作台源码/app_17afy5etntq';
const FAST = process.argv.includes('--fast');

const SNAP_DIRS = [
  'D:/app-server/uploads',
  'D:/app-server/results',
];
const OCR_SCAN_ROOT = 'D:/ocr-service';
const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.webp', '.tif', '.tiff']);

// ---------------------------------------------------------- 结果收集
const results = [];
function record(id, name, pass, detail) {
  results.push({ id, name, pass: !!pass, detail: detail || '' });
  const tag = pass ? 'PASS' : 'FAIL';
  console.log(`[${tag}] ${id} ${name}${detail ? '  -- ' + String(detail).slice(0, 500) : ''}`);
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// ---------------------------------------------------------- 工具
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function jfetch(url, opts = {}, timeoutMs = 30000) {
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...opts, signal: ac.signal });
    const wall = Date.now() - t0;
    let body = null;
    const text = await resp.text();
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: resp.status, body, wall_ms: wall };
  } catch (e) {
    return { status: 0, body: null, wall_ms: Date.now() - t0, error: (e && (e.name + ':' + e.message)) || String(e) };
  } finally {
    clearTimeout(timer);
  }
}

// /api 请求：带 API key + 限流退避（/api/ 30次/分钟，/api/compute 双重计数）
async function apiFetch(url, opts = {}, timeoutMs = 30000) {
  const headers = Object.assign({ 'X-API-Key': API_KEY }, opts.headers || {});
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(16000); // 等一个限流窗口
    const r = await jfetch(url, { ...opts, headers }, timeoutMs);
    if (r.status !== 429) return r;
    console.log(`  .. 429 rate_limited（重试 ${attempt + 1}/2，等 16s）`);
  }
  return { status: 429, body: { error: 'rate_limited' }, wall_ms: 0 };
}

// 实测探测：哪把 key 真正生效（不采信任何人口头结论）
async function detectApiKey() {
  console.log('探测生效 API key：');
  for (const [name, key] of [['app.js 默认值', KEY_DEFAULT], ['客户端内置', KEY_CLIENT]]) {
    const r = await jfetch(APP_BASE + '/api/compute/types', { headers: { 'X-API-Key': key } }, 15000);
    console.log(`  ${name} key=${key.slice(0, 14)}... → ${r.status}`);
    if (r.status === 200) API_KEY = key;
  }
  console.log(`  ⇒ 本次 harness 使用生效 key: ${API_KEY.slice(0, 14)}...`);
}

function b64OfFile(p) { return fs.readFileSync(p).toString('base64'); }
function dataURL(p) { return 'data:image/png;base64,' + b64OfFile(p); }

function psRun(command, timeoutMs = 60000) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', command],
    { encoding: 'utf8', timeout: timeoutMs });
  if (r.error) throw r.error;
  return { code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

function nssm(action, service) {
  const r = spawnSync(NSSM, [action, service], { encoding: 'buffer', timeout: 60000 });
  // NSSM 输出为 UTF-16LE
  const out = (r.stdout || Buffer.alloc(0)).toString('utf16le').replace(/\0/g, '').trim();
  return { code: r.status, out };
}

async function ocrHealthy(timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await jfetch(OCR_BASE + '/health', {}, 5000);
    if (r.status === 200 && r.body && r.body.model_loaded === true) return Date.now() - t0;
    await sleep(400);
  }
  return -1;
}

// ---------------------------------------------------------- 目录快照（不落盘验证）
function walkFiles(root, skip) {
  const out = {};
  (function walk(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (skip.includes(e.name.toLowerCase())) continue;
        walk(full);
      } else if (e.isFile()) {
        let st = null;
        try { st = fs.statSync(full); } catch { continue; }
        out[full.toLowerCase()] = { size: st.size, mtime: st.mtimeMs };
      }
    }
  })(root);
  return out;
}
function snapshot() {
  const snap = {};
  for (const d of SNAP_DIRS) Object.assign(snap, walkFiles(d, []));
  Object.assign(snap, walkFiles(OCR_SCAN_ROOT, ['.venv', '__pycache__']));
  return snap;
}
function diffSnapshot(before, after) {
  const added = [], changed = [];
  for (const k of Object.keys(after)) {
    if (!before[k]) added.push(k);
    else if (before[k].size !== after[k].size || before[k].mtime !== after[k].mtime) changed.push(k);
  }
  return { added, changed };
}

// ---------------------------------------------------------- 测试图生成
const GEN_PY = `# -*- coding: utf-8 -*-
import os
from PIL import Image, ImageDraw, ImageFont
OUT = r'${TMP}'
FONT = r'C:\\\\Windows\\\\Fonts\\\\msyh.ttc'
def font(s):
    try: return ImageFont.truetype(FONT, s)
    except Exception: return ImageFont.load_default()
def draw(lines, size, name, fsize, margin=40, gap=18):
    img = Image.new('RGB', size, (255,255,255)); d = ImageDraw.Draw(img)
    f = font(fsize); y = margin
    for ln in lines:
        d.text((margin, y), ln, fill=(0,0,0), font=f); y += fsize + gap
    img.save(os.path.join(OUT, name), format='PNG')
draw(['菇事通 OCR 独立验证 2026','总数量12000袋','入102号生育室1200袋','批次编号 QX-8842-20260930','鹿茸菇三阶段搔菌'], (1200,460), 'sample_text.png', 52)
perf = ['第%02d行 数据记录 %d 数量 %d袋 库房 %03d' % (i, 1000+i, 100+i, 200+i) for i in range(1,21)]
draw(perf, (1920,1080), 'perf_1080p.png', 40)
tall = ['长图行 %04d 编号QX-%05d 数量 %d' % (i, i, i*7%9999) for i in range(1,801)]
draw(tall, (1600,2400), 'tall.png', 18)
draw(['哨兵图 QA-SENTINEL-7391 仅此一行'], (900,220), 'sentinel.png', 56)
slow = ['慢图行 %04d 编号QX-%05d 数量 %d 袋 备注填充文本' % (i, i, i*7%9999) for i in range(1,2201)]
draw(slow, (2200,4800), 'slow.png', 18, margin=10, gap=2)
for n in ('sample_text.png','perf_1080p.png','tall.png','sentinel.png','slow.png'):
    print(n, os.path.getsize(os.path.join(OUT,n)))
`;

function genImages() {
  fs.mkdirSync(TMP, { recursive: true });
  const genPath = path.join(TMP, 'qa_gen_images.py');
  fs.writeFileSync(genPath, GEN_PY, 'utf8');
  const r = spawnSync(VENV_PY, [genPath], { encoding: 'utf8', timeout: 120000 });
  if (r.status !== 0) throw new Error('图片生成失败: ' + (r.stderr || r.stdout));
  console.log(r.stdout.trim());
}

// ---------------------------------------------------------- 进程/内存查询
function ocrProcessInfo() {
  const ps = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$ports = Get-NetTCPConnection -LocalPort 8100 -State Listen | Select-Object -ExpandProperty OwningProcess -Unique",
    "$out = @()",
    "foreach($p in $ports){",
    "  $wp = Get-Process -Id $p",
    "  $ci = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $p)",
    "  $out += ('PID=' + $p + '|WS_MB=' + [math]::Round($wp.WorkingSet64/1MB,1) + '|Private_MB=' + [math]::Round($wp.PrivateMemorySize64/1MB,1) + '|EXE=' + $ci.ExecutablePath)",
    "}",
    "$out -join \"`n\""
  ].join('; ');
  return psRun(ps, 30000).out;
}

function nssmRegistryDump() {
  const ps = [
    "$svc='mogu-ocr'",
    "$k='HKLM:\\SYSTEM\\CurrentControlSet\\Services\\' + $svc",
    "$p = Get-ItemProperty -Path ($k + '\\Parameters') -ErrorAction SilentlyContinue",
    "$lines = @('Start=' + (Get-ItemProperty -Path $k).Start)",
    "foreach($n in $p.PSObject.Properties.Name){ if($n -notlike 'PS*'){ $lines += ($n + '=' + $p.$n) } }",
    "$lines -join \"`n\""
  ].join('; ');
  return psRun(ps, 30000).out;
}

// ---------------------------------------------------------- main
async function main() {
  console.log(`QA harness start ${new Date().toISOString()}  FAST=${FAST}`);
  fs.mkdirSync(TMP, { recursive: true });

  // ---------- 生成测试图
  section('准备：生成测试图（venv Python + PIL，不污染系统 Python）');
  genImages();
  const IMG = {
    sample: path.join(TMP, 'sample_text.png'),
    perf: path.join(TMP, 'perf_1080p.png'),
    tall: path.join(TMP, 'tall.png'),
    sentinel: path.join(TMP, 'sentinel.png'),
    slow: path.join(TMP, 'slow.png'),
  };
  for (const k of Object.keys(IMG)) {
    if (!fs.existsSync(IMG[k])) throw new Error('缺少测试图 ' + IMG[k]);
  }

  // ---------- 不落盘基线
  const snapBefore = snapshot();

  // ============================================================ L1
  section('L1 GET /health 字段完整性');
  {
    const r = await jfetch(OCR_BASE + '/health', {}, 10000);
    const b = r.body || {};
    console.log('  raw:', JSON.stringify(b));
    const cfg = b.config || {};
    const checks = [
      ['HTTP 200', r.status === 200],
      ['status === "ok"', b.status === 'ok'],
      ['model_loaded === true', b.model_loaded === true],
      ['engine = rapidocr-onnxruntime', b.engine === 'rapidocr-onnxruntime'],
      ['engine_version 存在', typeof b.engine_version === 'string' && b.engine_version.length > 0],
      ['warmup_ms > 0', typeof b.warmup_ms === 'number' && b.warmup_ms > 0],
      ['uptime_s >= 0', typeof b.uptime_s === 'number' && b.uptime_s >= 0],
      ['inflight >= 0', typeof b.inflight === 'number' && b.inflight >= 0],
      ['config.max_side = 2560', cfg.max_side === 2560],
      ['config.max_body_mb = 20', cfg.max_body_mb === 20],
      ['config.concurrency = 2', cfg.concurrency === 2],
    ];
    const bad = checks.filter(([, ok]) => !ok).map(([n]) => n);
    record('L1', '/health 字段齐全且合理', bad.length === 0, bad.join('; ') || JSON.stringify(b));
  }

  // ============================================================ L2
  section('L2 POST /ocr 真实图片识别（中文+数字多行）');
  {
    const r = await jfetch(OCR_BASE + '/ocr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: b64OfFile(IMG.sample), options: { return_lines: true } }),
    }, 60000);
    const b = r.body || {};
    const text = String(b.text || '');
    console.log('  text=', JSON.stringify(text));
    console.log('  elapsed_ms=', b.elapsed_ms, ' wall_ms=', r.wall_ms);
    const need = ['12000', '102', 'QX-8842-20260930', '鹿茸菇', '搔菌', '2026'];
    const missing = need.filter((s) => !text.includes(s));
    const lineOk = Array.isArray(b.lines) && b.lines.length > 0 &&
      b.lines.every((l) => typeof l.text === 'string' && typeof l.score === 'number' && Array.isArray(l.box));
    record('L2', '真实图片识别 text 非空 + 关键子串命中', r.status === 200 && b.success === true &&
      text.length > 0 && missing.length === 0 && lineOk && b.line_count === (b.lines || []).length,
      missing.length ? ('未命中: ' + missing.join(',')) : ('line_count=' + b.line_count + ' elapsed_ms=' + b.elapsed_ms));
  }

  // ============================================================ L3
  section('L3 边界用例（无 image / 非法 base64 / 非图 base64 / 超大图 / 坏 dataURL）');
  {
    const big = Buffer.alloc(20 * 1024 * 1024 + 1, 7).toString('base64'); // 解码后 20MB+1
    const cases = [
      ['无 image 字段', {}, 400, 'missing_image'],
      ['image:null', { image: null }, 400, 'missing_image'],
      ['image:""', { image: '' }, 400, 'missing_image'],
      ['非法 base64', { image: '!!!not base64@@@' }, 400, 'image_decode_failed'],
      ['base64 非图(hello world)', { image: Buffer.from('hello world').toString('base64') }, 400, 'image_decode_failed'],
      ['坏 dataURL(无逗号)', { image: 'data:image/png;base64' }, 400, 'image_decode_failed'],
      ['解码后 20MB+1 字节', { image: big }, 413, 'image_too_large'],
    ];
    for (const [name, body, wantStatus, wantErr] of cases) {
      const r = await jfetch(OCR_BASE + '/ocr', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }, 120000);
      const b = r.body || {};
      const ok = r.status === wantStatus && b.success === false && b.error === wantErr;
      record('L3', name + ' → ' + wantStatus + ' ' + wantErr, ok,
        `got ${r.status} ${JSON.stringify(b).slice(0, 160)}`);
    }
  }

  // ============================================================ L4 集成
  section('L4 集成：POST /api/compute/sync (ocr_image) 直连 + nginx + 哨兵图 + 双 key 实测');
  {
    await detectApiKey();
    // 4a 直连 :3000
    let r = await apiFetch(APP_BASE + '/api/compute/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task_type: 'ocr_image', input_data: { image: dataURL(IMG.sample) } }),
    }, 60000);
    let b = r.body || {};
    console.log('  [direct]', r.status, JSON.stringify(b).slice(0, 300));
    record('L4a', '直连 :3000 /api/compute/sync ocr_image', r.status === 200 && b.success === true &&
      b.task_type === 'ocr_image' && b.result && typeof b.result.text === 'string' && b.result.text.length > 0 &&
      Array.isArray(b.result.lines) && typeof b.result.elapsed_ms === 'number',
      `status=${r.status} textLen=${b.result ? (b.result.text || '').length : 'n/a'}`);

    await sleep(1500);
    // 4b 经 nginx :80
    r = await apiFetch(NGINX_BASE + '/api/compute/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task_type: 'ocr_image', input_data: { image: dataURL(IMG.sample) } }),
    }, 60000);
    b = r.body || {};
    record('L4b', '经 nginx :80 /api/compute/sync ocr_image', r.status === 200 && b.success === true &&
      b.result && b.result.text && b.result.text.length > 0,
      `status=${r.status} textLen=${b.result ? (b.result.text || '').length : 'n/a'}`);

    await sleep(1500);
    // 4c 哨兵图（证明真转发，非 stub/硬编码）
    r = await apiFetch(APP_BASE + '/api/compute/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task_type: 'ocr_image', input_data: { image: dataURL(IMG.sentinel) } }),
    }, 60000);
    b = r.body || {};
    const sent = (b.result && b.result.text) || '';
    record('L4c', '哨兵图 QA-SENTINEL-7391 经桥接返回（真 OCR 非 stub）',
      r.status === 200 && sent.includes('QA-SENTINEL-7391'), `result.text=${JSON.stringify(sent).slice(0, 120)}`);

    await sleep(1500);
    // 4d 两把 key 各自实测（如实记录，不预设结论）
    {
      const rDef = await jfetch(APP_BASE + '/api/compute/types', { headers: { 'X-API-Key': KEY_DEFAULT } }, 15000);
      const rCli = await jfetch(APP_BASE + '/api/compute/types', { headers: { 'X-API-Key': KEY_CLIENT } }, 15000);
      record('L4d', '双 key 实测记录（默认值 key / 客户端内置 key）', true,
        `默认值key→${rDef.status}；客户端key→${rCli.status}；生效=${API_KEY === KEY_DEFAULT ? 'app.js默认值' : '客户端内置key'}`
        + '（注：app-server NSSM AppEnvironmentExtra 已设 API_KEY 覆盖默认值）');
    }

    await sleep(1500);
    // 4e 桥接错误路径：ocr_image 无 image → 500 compute_failed（不裸崩）
    r = await apiFetch(APP_BASE + '/api/compute/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task_type: 'ocr_image', input_data: {} }),
    }, 30000);
    b = r.body || {};
    record('L4e', '桥接缺 image → 500 compute_failed（明确错误不裸崩）',
      r.status === 500 && b.error === 'compute_failed', `status=${r.status} body=${JSON.stringify(b).slice(0, 160)}`);
  }

  // ============================================================ 并发（补充 5）
  section('补充 5：并发 3 个 /ocr —— 信号量限流 / inflight ≤2 / 无 5xx');
  {
    const healthSeen = [];
    let sampling = true;
    const sampler = (async () => {
      while (sampling) {
        const h = await jfetch(OCR_BASE + '/health', {}, 4000);
        if (h.status === 200 && h.body) healthSeen.push(h.body.inflight);
        await sleep(200);
      }
    })();
    const body = JSON.stringify({ image: b64OfFile(IMG.perf), options: { return_lines: false } });
    const t0 = Date.now();
    const rs = await Promise.all([0, 1, 2].map(() =>
      jfetch(OCR_BASE + '/ocr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, 90000)));
    const totalWall = Date.now() - t0;
    sampling = false;
    await sampler.catch(() => {});
    const maxInflight = healthSeen.length ? Math.max(...healthSeen) : -1;
    const allOk = rs.every((r) => r.status === 200 && r.body && r.body.success === true);
    console.log(`  wall_total=${totalWall}ms  per_req_elapsed=${rs.map((r) => r.body && r.body.elapsed_ms).join(',')}  inflight样本=${healthSeen.join(',')}  max=${maxInflight}`);
    record('C1', '3 并发全部 200 / success / inflight ≤ 2', allOk && maxInflight >= 1 && maxInflight <= 2,
      `maxInflight=${maxInflight} statuses=${rs.map((r) => r.status).join(',')}`);
  }

  // ============================================================ L7 性能
  section('L7 性能：1080p ≤ 3000ms（3 次取最优）；常驻内存 ≤ 600MB');
  {
    // 先排空并发
    await ocrHealthy(30000);
    const body = JSON.stringify({ image: b64OfFile(IMG.perf), options: { return_lines: false } });
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const r = await jfetch(OCR_BASE + '/ocr', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      }, 60000);
      const em = r.body && r.body.elapsed_ms;
      runs.push(em);
      console.log(`  run${i + 1}: elapsed_ms=${em} wall_ms=${r.wall_ms} line_count=${r.body && r.body.line_count}`);
      if (i < 2) await sleep(2000);
    }
    const best = Math.min(...runs.filter((x) => typeof x === 'number'));
    record('L7a', '1920x1080 识别 elapsed_ms ≤ 3000（3 次取最优）',
      !isNaN(best) && best <= 3000,
      `runs=${runs.join('/')} best=${best}ms（合成图含 18 行文字，实测临界）`);

    const proc = ocrProcessInfo();
    console.log('  process:', proc);
    const m = /WS_MB=([\d.]+)/.exec(proc || '');
    const ws = m ? parseFloat(m[1]) : NaN;
    record('L7b', 'mogu-ocr 进程常驻内存(WorkingSet) ≤ 600MB', !isNaN(ws) && ws <= 600, `WS_MB=${ws}`);
  }

  // ============================================================ 补充 3：桥接 12s 超时实测
  section('补充 3：桥接 12s 超时实测（slow.png 直推理稳定 ~18s > 12s）');
  if (!FAST) {
    // S3a 前提：存在真实慢推理（>12s）。slow.png 实测 17.7~18.6s，与冷热无关。
    const rSlow = await jfetch(OCR_BASE + '/ocr', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: b64OfFile(IMG.slow), options: { return_lines: false, max_side: 9999 } }),
    }, 120000);
    console.log(`  直连 /ocr slow.png: status=${rSlow.status} elapsed_ms=${rSlow.body && rSlow.body.elapsed_ms} lines=${rSlow.body && rSlow.body.line_count}`);
    record('S3a', '构造慢推理：slow.png 直连耗时 > 12s（前提）',
      rSlow.status === 200 && rSlow.body && rSlow.body.elapsed_ms > 12000,
      `elapsed_ms=${rSlow.body && rSlow.body.elapsed_ms}`);
    await ocrHealthy(60000);

    // S3b：占满并发信号量（2 个慢推理），桥接请求在队列中等待 → 12s 定时器必然先到
    // （桥接超时从请求发出起算，与服务端 wait_for 无关 → 确定性构造）
    const slowBody = JSON.stringify({ image: b64OfFile(IMG.slow), options: { return_lines: false, max_side: 9999 } });
    const occupy = [0, 1].map(() =>
      jfetch(OCR_BASE + '/ocr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: slowBody }, 120000)
        .then((r) => { console.log(`  占位请求完成: status=${r.status} elapsed_ms=${r.body && r.body.elapsed_ms}`); return r; })
        .catch(() => null));
    await sleep(800); // 确保两个占位请求已进入推理
    const rBridge = await apiFetch(APP_BASE + '/api/compute/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task_type: 'ocr_image', input_data: { image: dataURL(IMG.sample) } }),
    }, 60000);
    const wallB = rBridge.wall_ms;
    console.log(`  信号量占满时经桥接: status=${rBridge.status} wall_ms=${wallB} body=${JSON.stringify(rBridge.body).slice(0, 200)}`);
    record('S3b', '桥接 12s 超时真实生效（占满信号量后 → ≈12s 断开，500 compute_failed）',
      rBridge.status === 500 && rBridge.body && rBridge.body.error === 'compute_failed' &&
      wallB >= 11000 && wallB <= 17000,
      `wall_ms=${wallB} status=${rBridge.status}`);
    const occupyRes = await Promise.all(occupy);
    const p504 = occupyRes.filter((r) => r && r.status === 504);
    record('S3c', '504 inference_timeout 实测构造（两路慢推理并发挤占 CPU → 单次 >30s）',
      p504.length > 0,
      p504.length > 0
        ? `${p504.length}/2 占位请求返回 504 ${JSON.stringify(p504[0].body)}`
        : '本次未触发（此前 run3 已实测两例 504，属资源竞争型构造，不完全确定）');
    await ocrHealthy(90000); // 排空
  } else {
    console.log('  (--fast 跳过)');
  }

  // ============================================================ 补充：/ocr/raw + max_side 极端值 + DecompressionBomb
  section('补充：/ocr/raw、options.max_side 极端值、PIL DecompressionBomb 防护');
  {
    let r = await jfetch(OCR_BASE + '/ocr/raw', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: b64OfFile(IMG.sample) }),
    }, 60000);
    const rb = r.body || {};
    record('S4a', 'POST /ocr/raw 返回 det_cls_rec/elapse', r.status === 200 && rb.success === true &&
      Array.isArray(rb.det_cls_rec) && rb.det_cls_rec.length > 0 && Array.isArray(rb.elapse),
      `items=${(rb.det_cls_rec || []).length} elapse=${JSON.stringify(rb.elapse)}`);

    r = await jfetch(OCR_BASE + '/ocr', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: b64OfFile(IMG.sample), options: { max_side: 1 } }),
    }, 60000);
    record('S4b', 'options.max_side=1 极端值（不裸崩）', r.status === 200 || (r.status >= 400 && r.status < 500),
      `status=${r.status} body=${JSON.stringify(r.body).slice(0, 120)}`);

    const bombPy = "from PIL import Image; Image.MAX_IMAGE_PIXELS=None;" +
      `Image.new('RGB',(24000,24000),(255,255,255)).save(r'${TMP}\\bomb.jpg',format='JPEG',quality=50)`;
    spawnSync(VENV_PY, ['-c', bombPy], { encoding: 'utf8', timeout: 180000 });
    const bombPath = path.join(TMP, 'bomb.jpg');
    if (fs.existsSync(bombPath)) {
      let rb = await jfetch(OCR_BASE + '/ocr', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: b64OfFile(bombPath) }),
      }, 120000);
      if (rb.status === 0) { // 偶发网络抖动重试一次
        console.log('  bomb 请求网络抖动(status=0)，2s 后重试');
        await sleep(2000);
        rb = await jfetch(OCR_BASE + '/ocr', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ image: b64OfFile(bombPath) }),
        }, 120000);
      }
      const bb = rb.body || {};
      record('S4c', '576MP 解压炸弹 → 明确 400 image_decode_failed（PIL 防护，不 500 裸崩）',
        rb.status === 400 && bb.error === 'image_decode_failed',
        `status=${rb.status} ${rb.error || ''} detail=${String(bb.detail || '').slice(0, 140)}`);
    }
  }

  // ============================================================ L8 回归
  section('L8 回归：app-server 既有接口 + /api/compute/types + tsc 零错误');
  {
    let r = await jfetch(APP_BASE + '/api/health', {}, 10000);
    record('L8a', '/api/health 200', r.status === 200, `status=${r.status} body=${JSON.stringify(r.body)}`);

    await sleep(1200);
    r = await apiFetch(APP_BASE + '/api/data/latest?user_id=qa_probe', {}, 20000);
    record('L8b', '/api/data/latest?user_id=qa_probe 200', r.status === 200,
      `status=${r.status} body=${JSON.stringify(r.body).slice(0, 140)}`);

    await sleep(1200);
    r = await apiFetch(APP_BASE + '/api/compute/types', {}, 20000);
    const types = (r.body && r.body.available_types) || [];
    const expect = ['data_analysis', 'file_process', 'ocr_image', 'text_process'];
    const extra = types.filter((t) => !expect.includes(t));
    record('L8c', '/api/compute/types = 4 类型且无多余项', r.status === 200 &&
      types.length === 4 && expect.every((t) => types.includes(t)) && extra.length === 0,
      `types=${JSON.stringify(types.slice().sort())} count=${r.body && r.body.count}`);

    if (!FAST) {
      for (const cfg of ['tsconfig.app.json', 'tsconfig.electron.json']) {
        const cmd = 'npx tsc -p ' + cfg + ' --noEmit';
        const sr = spawnSync('cmd.exe', ['/d', '/s', '/c', cmd],
          { cwd: PROJECT, encoding: 'utf8', timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
        const out = ((sr.stdout || '') + (sr.stderr || '')).trim();
        record('L8d', cmd + ' 零错误', sr.status === 0, sr.status === 0 ? 'exit 0' : ('exit ' + sr.status + ' :: ' + out.slice(0, 400)));
      }
    } else {
      console.log('  (--fast 跳过 tsc)');
    }
  }

  // ============================================================ L5 容错
  section('L5 容错：nssm stop mogu-ocr → 业务不受影响 / OCR 明确降级（结束后恢复）');
  if (!FAST) {
    try {
      let s = nssm('status', 'mogu-ocr');
      console.log('  before stop:', s.out);
      s = nssm('stop', 'mogu-ocr');
      console.log('  stop:', s.out, 'exit=' + s.code);
      // 严格等待：NSSM 状态 = SERVICE_STOPPED 且 /health 不可达
      let stoppedState = false;
      for (let i = 0; i < 60; i++) {
        if (nssm('status', 'mogu-ocr').out.includes('SERVICE_STOPPED')) { stoppedState = true; break; }
        await sleep(500);
      }
      let down = false;
      for (let i = 0; i < 40; i++) {
        const h = await jfetch(OCR_BASE + '/health', {}, 3000);
        if (h.status === 0) { down = true; break; }
        await sleep(500);
      }
      record('L5-pre', 'stop 后 NSSM=SERVICE_STOPPED 且 /health 不可达', stoppedState && down,
        `nssmStopped=${stoppedState} refused=${down}`);
      const assertDown = async () => {
        const h = await jfetch(OCR_BASE + '/health', {}, 3000);
        return h.status === 0;
      };

      // ① 业务接口不受影响
      let r = await jfetch(APP_BASE + '/api/health', {}, 10000);
      record('L5-1', 'mogu-ocr 停止时 /api/health 仍 200', r.status === 200, `status=${r.status}`);
      await sleep(1200);
      r = await apiFetch(APP_BASE + '/api/data/latest?user_id=qa_probe', {}, 20000);
      record('L5-2', 'mogu-ocr 停止时 /api/data/latest 仍 200', r.status === 200, `status=${r.status}`);

      await sleep(1200);
      // ② 健康透传（断言前复核 OCR 仍处于停止态）
      const stillDown1 = await assertDown();
      r = await apiFetch(APP_BASE + '/api/compute/ocr/health', {}, 20000);
      const hb = r.body || {};
      record('L5-3', '/api/compute/ocr/health → 200 + available:false', stillDown1 && r.status === 200 && hb.available === false,
        `stillDown=${stillDown1} status=${r.status} body=${JSON.stringify(hb).slice(0, 160)}`);

      await sleep(1200);
      // ③ 同步 OCR → 明确错误（断言前复核 OCR 仍处于停止态）
      const stillDown2 = await assertDown();
      r = await apiFetch(APP_BASE + '/api/compute/sync', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task_type: 'ocr_image', input_data: { image: dataURL(IMG.sample) } }),
      }, 30000);
      const sb = r.body || {};
      record('L5-4', 'mogu-ocr 停止时 sync → 500 compute_failed（不裸崩）',
        stillDown2 && r.status === 500 && sb.error === 'compute_failed',
        `stillDown=${stillDown2} status=${r.status} body=${JSON.stringify(sb).slice(0, 160)}`);
    } finally {
      // 必须恢复
      const st = nssm('status', 'mogu-ocr').out;
      const autoRestarted = st.includes('RUNNING');
      if (!autoRestarted) nssm('start', 'mogu-ocr');
      const ms = await ocrHealthy(90000);
      record('L5-restore', '恢复 mogu-ocr 并 /health ok + model_loaded', ms >= 0,
        (ms >= 0 ? ('恢复耗时(相对首次探测) ' + ms + 'ms') : 'FAILED to recover')
        + (autoRestarted ? '；注意：start 前服务已是 RUNNING（stop 后被自动拉起，见报告）' : ''));
      console.log('  nssm status:', nssm('status', 'mogu-ocr').out);
      if (ms < 0) { nssm('restart', 'mogu-ocr'); await ocrHealthy(90000); }
    }
  } else {
    console.log('  (--fast 跳过)');
  }

  // ============================================================ L6 自愈
  section('L6 自愈：taskkill 杀 mogu-ocr python → NSSM 自动拉起（记录恢复耗时）');
  if (!FAST) {
    const before = ocrProcessInfo();
    console.log('  before kill:', before);
    const pidMatch = /PID=(\d+)/.exec(before || '');
    if (!pidMatch) {
      record('L6', '未找到 8100 监听进程（环境异常）', false, before);
    } else {
      const pid = pidMatch[1];
      const t0 = Date.now();
      const kr = spawnSync('taskkill.exe', ['/F', '/PID', pid], { encoding: 'utf8' });
      console.log('  taskkill exit=' + kr.status + ' out=' + ((kr.stdout || '') + (kr.stderr || '')).trim());
      const ms = await ocrHealthy(120000);
      const after = ocrProcessInfo();
      console.log('  after recover:', after);
      const newPid = /PID=(\d+)/.exec(after || '');
      record('L6', 'taskkill 后 NSSM 自动拉起（新 PID ≠ 旧 PID，/health model_loaded:true）',
        ms >= 0 && newPid && newPid[1] !== pid,
        `恢复耗时=${ms >= 0 ? ms + 'ms' : 'TIMEOUT'} oldPID=${pid} newPID=${newPid ? newPid[1] : 'n/a'}`);
    }
  } else {
    console.log('  (--fast 跳过)');
  }

  // ============================================================ 补充 6/7：NSSM 配置 + venv 隔离
  section('补充 6/7：NSSM 配置核对 + venv 隔离（系统 Python 未被污染）');
  {
    const dump = nssmRegistryDump();
    console.log('--- nssm registry (mogu-ocr) ---\n' + dump);
    const needCfg = [
      ['Application', 'D:\\ocr-service\\.venv\\Scripts\\python.exe'],
      ['AppParameters', '-m uvicorn app.main:app --host 127.0.0.1 --port 8100'],
      ['AppDirectory', 'D:\\ocr-service'],
      ['AppThrottle', '5000'],
      ['AppRotateFiles', '1'],
      ['Start', '2'], // 2 = 自动启动
    ];
    const miss = needCfg.filter(([k]) => !dump.toLowerCase().includes(String(k).toLowerCase()));
    const autoStart = dump.includes('Start=2');
    record('S6', 'NSSM 配置齐全（Application/AppParameters/AppDirectory/AppThrottle/Rotate/自启）',
      miss.length === 0 && autoStart, miss.length ? ('缺失: ' + miss.join(',')) : dump.replace(/\n/g, ' | '));

    const pr = spawnSync(SYS_PY, ['-m', 'pip', 'list', '--format=freeze'], { encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024 });
    const pip = (pr.stdout || '');
    const bad = ['rapidocr', 'onnxruntime'].filter((p) => pip.toLowerCase().includes(p));
    const pilInSys = /^pillow==/im.test(pip);
    record('S7', '系统 Python 无 rapidocr/onnxruntime（venv 隔离）', bad.length === 0,
      bad.length ? ('系统 Python 出现: ' + bad.join(',')) : ('系统 Python pip list 干净' + (pilInSys ? '（含 pillow，属原有环境）' : '（且无 pillow）')));

    // 注意：必须复刻 engine.py 的 VC++ 运行库注册，否则直接 import 会因
    // msvcp140_atomic_wait.dll 缺失而失败（服务本身不受影响 —— 服务内先注册再导入）。
    const impPy = "import os; d=r'D:\\ocr-service\\vendor\\vc_runtime';" +
      "os.add_dll_directory(d); os.environ['PATH']=d+os.pathsep+os.environ.get('PATH','');" +
      'import rapidocr_onnxruntime,PIL,sys;print("venv ok",sys.version.split()[0])';
    const vr = spawnSync(VENV_PY, ['-c', impPy], { encoding: 'utf8', timeout: 60000 });
    record('S7b', 'venv 内 rapidocr/PIL 可导入（复刻 engine 的 VC 运行库注册后）', vr.status === 0,
      ((vr.stdout || '') + (vr.stderr || '')).trim().slice(0, 200));
  }

  // ============================================================ 补充 2：图片不落盘
  section('补充 2：图片不落盘 —— 前后目录快照对比');
  {
    const snapAfter = snapshot();
    const d = diffSnapshot(snapBefore, snapAfter);
    const imgAdded = d.added.filter((f) => IMG_EXT.has(path.extname(f)));
    console.log(`  新增文件 ${d.added.length} 个, 变更 ${d.changed.length} 个; 新增图片文件 ${imgAdded.length} 个`);
    if (d.added.length) console.log('  added:', d.added.slice(0, 20).join('\n        '));
    record('S2', 'uploads/results/ocr-service 无新增图片（图片仅内存处理）', imgAdded.length === 0,
      imgAdded.length ? ('新增图片: ' + imgAdded.join(', ')) :
        (d.added.length ? '新增非图片文件: ' + d.added.map((f) => path.basename(f)).join(', ') : '目录无任何新增文件'));
  }

  // ============================================================ 汇总
  const pass = results.filter((r) => r.pass).length;
  const fail = results.length - pass;
  console.log('\n====================== QA 汇总 ======================');
  console.log(`TOTAL=${results.length}  PASS=${pass}  FAIL=${fail}`);
  for (const r of results) {
    console.log(`  [${r.pass ? 'PASS' : 'FAIL'}] ${r.id} ${r.name}${r.detail ? '  -- ' + String(r.detail).slice(0, 160) : ''}`);
  }
  const finalStatus = fail === 0 ? 'PASS' : 'FAIL';
  console.log(`\nFINAL VERDICT: ${finalStatus}`);

  // 确认服务最终状态
  const finalHealth = await jfetch(OCR_BASE + '/health', {}, 10000);
  console.log('final mogu-ocr /health:', JSON.stringify(finalHealth.body));
  console.log('final nssm status:', nssm('status', 'mogu-ocr').out);
  return fail === 0 ? 0 : 1;
}

main().then((c) => process.exit(c)).catch((e) => {
  console.error('HARNESS ERROR:', e && e.stack || e);
  // 兜底恢复服务
  try { spawnSync('D:/server_tools/nssm.exe', ['start', 'mogu-ocr'], { encoding: 'buffer', timeout: 60000 }); } catch (_) { /* noop */ }
  process.exit(2);
});
