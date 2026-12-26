#!/usr/bin/env node
/**
 * UI 一致性审计（2026-12-18 UI 收口配套）
 *
 * 用途：把「视觉规范」里可量化的红线做成可重复执行的检查，
 *       每次改完 UI 跑一遍，作为验收证据（替代"凭感觉看截图"）。
 *
 * 用法：node scripts/ui-audit.mjs
 * 退出码：0 = 全部红线通过；1 = 存在超标项
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.(tsx?|css)$/.test(name)) files.push(p);
  }
})(SRC);

const PALETTE = '(?:blue|gray|grey|slate|zinc|neutral|stone|red|green|yellow|amber|orange|indigo|purple|pink|teal|cyan|lime|emerald|violet|fuchsia|rose|sky)';
// components/ui/** 为设计系统源码（README 明令禁止修改），不计入审计
const DS = /components[\\/]ui[\\/]/;
const RULES = [
  {
    key: '硬编码调色板类',
    re: new RegExp(`(?:bg|text|border|ring|divide|from|via|to|fill|stroke)-${PALETTE}-\\d{2,3}`, 'g'),
    allow: [DS, /index\.css$/],
    limit: 0,
  },
  {
    key: '小于 11px 的字号',
    re: /text-\[(?:[0-9]|10)px\]/g,
    allow: [DS],
    limit: 0,
  },
  {
    key: 'text-[Npx] 任意值字号',
    re: /text-\[[0-9]+px\]/g,
    allow: [DS],
    limit: 0,
  },
  {
    key: 'bg-white（实心白底；渐变上的 bg-white/NN 半透明白属于合法用法）',
    re: /\bbg-white(?![/-])/g,
    allow: [DS],
    limit: 0,
  },
  {
    key: 'window.confirm/alert/prompt',
    re: /window\.(?:confirm|alert|prompt)\s*\(/g,
    allow: [DS],
    limit: 0,
  },
];

const summary = [];
for (const rule of RULES) {
  let total = 0;
  const offenders = [];
  for (const file of files) {
    const rel = relative(ROOT, file).replace(/\\/g, '/');
    if (rule.allow.some((re) => re.test(rel))) continue;
    const text = readFileSync(file, 'utf8');
    const hits = text.match(rule.re);
    if (hits) {
      total += hits.length;
      offenders.push(`${rel} (${hits.length})`);
    }
  }
  summary.push({ key: rule.key, total, limit: rule.limit, offenders });
}

let failed = 0;
console.log('UI 一致性审计\n' + '='.repeat(52));
for (const s of summary) {
  const ok = s.total <= s.limit;
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${s.key}: ${s.total}（上限 ${s.limit}）`);
  if (!ok && s.offenders.length) {
    s.offenders.slice(0, 8).forEach((o) => console.log(`        - ${o}`));
    if (s.offenders.length > 8) console.log(`        … 其余 ${s.offenders.length - 8} 个文件`);
  }
}
console.log('='.repeat(52));
console.log(failed === 0 ? '结论：全部红线通过' : `结论：${failed} 项未达标`);
process.exit(failed === 0 ? 0 : 1);
