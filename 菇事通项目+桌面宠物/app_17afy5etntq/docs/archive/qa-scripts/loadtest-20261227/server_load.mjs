/**
 * 并发测试 · 服务器承载（静态资源）
 * 阶段1 单次全量首载字节数；阶段2 100 并发全量下载×2轮；阶段3 20 秒持续 ~200rps。
 */
import { promises as fs } from 'node:fs';

const BASE = 'http://127.0.0.1:8003';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function assetList() {
  const html = await (await fetch(BASE + '/')).text();
  const urls = new Set(['/']);
  // 构建产物使用相对路径（./assets/...）
  for (const m of html.matchAll(/(?:src|href)="\.?\/([^"]+)"/g)) urls.add('/' + m[1]);
  return [...urls];
}

async function fullLoad(urls, tag) {
  const t0 = Date.now();
  let bytes = 0;
  let errors = 0;
  for (const u of urls) {
    try {
      const r = await fetch(BASE + u + (u.endsWith('.html') || u === '/' ? `?t=${tag}` : ''), {
        headers: { 'accept-encoding': 'gzip' },
      });
      const buf = await r.arrayBuffer();
      bytes += buf.byteLength;
      if (!r.ok) errors += 1;
    } catch {
      errors += 1;
    }
  }
  return { ms: Date.now() - t0, bytes, errors };
}

function pct(arr, p) {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length * p) / 100))];
}

(async () => {
  const out = {};
  const urls = await assetList();
  out.assetCount = urls.length;

  // 阶段1：单次全量首载
  const one = await fullLoad(urls, Date.now());
  out.firstLoad = { assets: urls.length, bytesKB: Math.round(one.bytes / 1024), ms: one.ms, errors: one.errors };

  // 阶段2：100 并发 × 2 轮全量下载（模拟 100 人同时冷启动；外推 1000）
  const burst = { rounds: [] };
  for (let round = 0; round < 2; round += 1) {
    const t0 = Date.now();
    let errors = 0;
    let bytes = 0;
    const workers = [];
    for (let i = 0; i < 100; i += 1) {
      workers.push(fullLoad(urls, `${Date.now()}_${round}_${i}`).then((r) => {
        bytes += r.bytes;
        errors += r.errors;
      }));
    }
    await Promise.all(workers);
    burst.rounds.push({ wallS: +((Date.now() - t0) / 1000).toFixed(1), users: 100, bytesMB: +(bytes / 1048576).toFixed(1), errors });
  }
  out.burst100 = burst;

  // 阶段3：20 秒持续 ~200 rps（模拟在线用户零散请求）
  const lat = [];
  let errors3 = 0;
  let count3 = 0;
  const t0 = Date.now();
  const timer = setInterval(() => {
    for (let i = 0; i < 200; i += 1) {
      const u = urls[Math.floor(Math.random() * urls.length)];
      const s = Date.now();
      fetch(BASE + u)
        .then((r) => {
          lat.push(Date.now() - s);
          count3 += 1;
          if (!r.ok) errors3 += 1;
        })
        .catch(() => {
          errors3 += 1;
        });
    }
  }, 1000);
  await sleep(20000);
  clearInterval(timer);
  await sleep(1500);
  out.sustained = {
    seconds: 20,
    targetRps: 200,
    actualRps: Math.round(count3 / 20),
    requests: count3,
    errors: errors3,
    p50Ms: pct(lat, 50),
    p95Ms: pct(lat, 95),
    p99Ms: pct(lat, 99),
  };

  const stats = await (await fetch(BASE + '/__stats')).json();
  out.serverStats = stats;
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})().catch((e) => {
  console.error('LOAD FAIL', e && e.message ? e.message : e);
  process.exit(1);
});
