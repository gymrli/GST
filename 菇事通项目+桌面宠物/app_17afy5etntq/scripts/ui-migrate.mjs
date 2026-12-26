#!/usr/bin/env node
/**
 * UI 一次性迁移脚本（2026-12-18 UI 收口）
 *
 * 用法：
 *   node scripts/ui-migrate.mjs color --dry     # 预览颜色收口
 *   node scripts/ui-migrate.mjs color           # 执行颜色收口
 *   node scripts/ui-migrate.mjs font            # 执行字号收口
 *
 * 约定（不得违反）：
 *   - 只改类名 token（bg / text / border / ring / divide / from / to / via 前缀），
 *     不触碰任何 JS 逻辑、属性名、事件、文案；
 *   - 跳过 src/components/ui/**（设计系统源码禁止修改）与 src/index.css（令牌定义处）；
 *   - 带透明度后缀（如 bg-red-50/50）的写法不自动迁移，留作人工处理。
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');

const phase = process.argv[2];
const dry = process.argv.includes('--dry');
if (!['color', 'color2', 'color3', 'alpha-fix', 'dialog-width', 'font'].includes(phase)) {
  console.error('用法：node scripts/ui-migrate.mjs <color|color2|color3|alpha-fix|dialog-width|font> [--dry]');
  process.exit(1);
}

/** 语义色映射：调色板 → 语义 token */
const SEM = {
  amber: 'warning', yellow: 'warning', orange: 'warning',
  red: 'destructive', rose: 'destructive',
  green: 'success', emerald: 'success', lime: 'success',
  blue: 'info', sky: 'info', indigo: 'info', cyan: 'info',
  purple: 'primary', violet: 'primary', fuchsia: 'primary', pink: 'primary',
};
const NEUTRAL = ['slate', 'gray', 'grey', 'zinc', 'neutral', 'stone'];

/** 构建替换规则（顺序：先更具体的规则，避免前缀互相吃掉） */
function buildColorRules() {
  const rules = [];
  const add = (re, to, label) => rules.push({ re, to, label });

  // ── 中性色 ───────────────────────────────────────────────
  add(/(?<![\w-])bg-white(?![\w/-])/g, 'bg-card', 'bg-white → bg-card');
  const n = NEUTRAL.join('|');
  add(new RegExp(`\\b(bg)-(${n})-(50|100|200|300)(?![\\d/])`, 'g'), '$1-muted', 'bg-中性浅 → bg-muted');
  add(new RegExp(`\\b(text)-(${n})-(400)(?![\\d/])`, 'g'), '$1-muted-foreground/80', 'text-中性400 → muted-foreground/80');
  add(new RegExp(`\\b(text)-(${n})-(500|600)(?![\\d/])`, 'g'), '$1-muted-foreground', 'text-中性500/600 → muted-foreground');
  add(new RegExp(`\\b(text)-(${n})-(700)(?![\\d/])`, 'g'), '$1-foreground/85', 'text-中性700 → foreground/85');
  add(new RegExp(`\\b(text)-(${n})-(800|900)(?![\\d/])`, 'g'), '$1-foreground', 'text-中性800/900 → foreground');
  add(new RegExp(`\\b(border)-(${n})-(50|100|200|300)(?![\\d/])`, 'g'), '$1-border', 'border-中性 → border-border');
  add(new RegExp(`\\b(divide)-(${n})-(50|100|200|300)(?![\\d/])`, 'g'), '$1-border', 'divide-中性 → divide-border');
  add(new RegExp(`\\b(ring)-(${n})-(50|100|200|300)(?![\\d/])`, 'g'), '$1-border', 'ring-中性 → ring-border');

  // ── 语义色 ───────────────────────────────────────────────
  const sem = Object.keys(SEM).join('|');
  // 实心底色
  add(new RegExp(`\\b(bg)-(${sem})-(500|600|700)(?![\\d/])`, 'g'),
    (_m, p, fam) => `${p}-${SEM[fam]}`.replace(/^/, ''), 'bg-实心 → bg-语义');
  // 浅色底
  add(new RegExp(`\\b(bg)-(${sem})-(50)(?![\\d/])`, 'g'),
    (_m, p, fam) => `${p}-${SEM[fam]}/10`, 'bg-50 → bg-语义/10');
  add(new RegExp(`\\b(bg)-(${sem})-(100)(?![\\d/])`, 'g'),
    (_m, p, fam) => `${p}-${SEM[fam]}/15`, 'bg-100 → bg-语义/15');
  add(new RegExp(`\\b(bg)-(${sem})-(200)(?![\\d/])`, 'g'),
    (_m, p, fam) => `${p}-${SEM[fam]}/20`, 'bg-200 → bg-语义/20');
  // 文字
  add(new RegExp(`\\b(text)-(${sem})-(300|400|500|600|700|800|900)(?![\\d/])`, 'g'),
    (_m, p, fam) => `${p}-${SEM[fam]}`, 'text-调色板 → text-语义');
  // 描边
  add(new RegExp(`\\b(border)-(${sem})-(100|200|300|400)(?![\\d/])`, 'g'),
    (_m, p, fam) => `${p}-${SEM[fam]}/25`, 'border-调色板 → border-语义/25');
  // 环
  add(new RegExp(`\\b(ring)-(${sem})-(100|200|300|400|500)(?![\\d/])`, 'g'),
    (_m, p, fam) => `${p}-${SEM[fam]}/40`, 'ring-调色板 → ring-语义/40');
  // 渐变端点
  add(new RegExp(`\\b(from|to|via)-(${sem})-(50|100|200|300|400|500|600|700|800)(?![\\d/])`, 'g'),
    (_m, p, fam, shade) => `${p}-${SEM[fam]}${Number(shade) <= 200 ? '/10' : ''}`, 'from/to/via-调色板 → 语义');
  // 填充 / 描边（SVG）
  add(new RegExp(`\\b(fill|stroke)-(${sem})-(300|400|500|600|700)(?![\\d/])`, 'g'),
    (_m, p, fam) => `${p}-${SEM[fam]}`, 'fill/stroke-调色板 → 语义');

  return rules;
}

/** 字号收口：11px 为全站下限 */
function buildFontRules() {
  return [
    { re: /text-\[(?:8|9|10|11)px\]/g, to: 'text-2xs', label: 'text-[8~11px] → text-2xs' },
    { re: /text-\[12px\]/g, to: 'text-xs', label: 'text-[12px] → text-xs' },
    { re: /text-\[13px\]/g, to: 'text-sm', label: 'text-[13px] → text-sm' },
    { re: /text-\[14px\]/g, to: 'text-sm', label: 'text-[14px] → text-sm' },
    { re: /text-\[15px\]/g, to: 'text-base', label: 'text-[15px] → text-base' },
  ];
}

/** 第二轮：带透明度后缀、渐变端点与中间色阶（第一轮按设计跳过的形态） */
function buildColorAlphaRules() {
  const rules = [];
  const sem = Object.keys(SEM).join('|') + '|teal';
  const SEM2 = { ...SEM, teal: 'info' };
  const n = NEUTRAL.join('|');
  const fam = `(${sem})`;
  const semOf = (f) => SEM2[f];

  // 浅色底 + 透明度：bg-X-50/40 → bg-语义/5（透明度按比例压到 3~12）
  rules.push({
    re: new RegExp(`\\b(bg)-${fam}-(50|100)/(\\d+)`, 'g'),
    to: (_m, p, f, _s, a) => `${p}-${semOf(f)}/${Math.max(3, Math.min(12, Math.round(Number(a) / 8)))}`,
    label: 'bg-浅色/α → bg-语义/3~12',
  });
  // 文字 + 透明度：保留原透明度
  rules.push({
    re: new RegExp(`\\b(text)-${fam}-(300|400|500|600|700|800|900)/(\\d+)`, 'g'),
    to: (_m, p, f, _s, a) => `${p}-${semOf(f)}/${a}`,
    label: 'text-调色板/α → text-语义/α',
  });
  // 描边 + 透明度：压到不超过 30
  rules.push({
    re: new RegExp(`\\b(border|divide|ring)-${fam}-(100|200|300|400|500|600)/(\\d+)`, 'g'),
    to: (_m, p, f, _s, a) => `${p}-${semOf(f)}/${Math.min(Number(a), 30)}`,
    label: 'border-调色板/α → border-语义/≤30',
  });
  // 渐变端点 + 透明度
  rules.push({
    re: new RegExp(`\\b(from|to|via)-${fam}-(50|100|200|300|400)/(\\d+)`, 'g'),
    to: (_m, p, f, _s, a) => `${p}-${semOf(f)}/${Math.max(5, Math.min(20, Math.round(Number(a) / 5)))}`,
    label: 'from/to/via-浅色/α → 语义/α',
  });
  // 中间色阶（无透明度）
  rules.push({
    re: new RegExp(`\\b(bg)-${fam}-(300|400)(?![\\d/])`, 'g'),
    to: (_m, p, f) => `${p}-${semOf(f)}/60`,
    label: 'bg-300/400 → bg-语义/60',
  });
  rules.push({
    re: new RegExp(`\\b(bg)-${fam}-(800|900|950)(?![\\d/])`, 'g'),
    to: (_m, p, f) => `${p}-${semOf(f)}`,
    label: 'bg-800/900 → bg-语义',
  });
  rules.push({
    re: new RegExp(`\\b(border|divide|ring)-${fam}-(400|500|600|700)(?![\\d/])`, 'g'),
    to: (_m, p, f) => `${p}-${semOf(f)}`,
    label: 'border-深色阶 → border-语义',
  });
  rules.push({
    re: new RegExp(`\\b(text)-${fam}-(100|200)(?![\\d/])`, 'g'),
    to: () => 'text-white/80',
    label: 'text-浅色(彩色底上) → text-white/80',
  });
  // 中性色渐变端点
  rules.push({
    re: new RegExp(`\\b(from|to|via)-(${n})-(50|100|200|300)(?![\\d/])`, 'g'),
    to: (_m, p) => `${p}-muted`,
    label: 'from/to/via-中性浅 → muted',
  });
  rules.push({
    re: new RegExp(`\\b(from|to|via)-(${n})-(800|900|950)(?![\\d/])`, 'g'),
    to: (_m, p) => `${p}-foreground`,
    label: 'from/to/via-中性深 → foreground',
  });
  return rules;
}

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.tsx$/.test(name)) files.push(p);
  }
})(SRC);

/** 第三轮：把上一步算出的非标透明度（3/4/6/7/8/9/11/12）落回 Tailwind 合法档位 */
function buildAlphaFixRules() {
  const sem = '(success|warning|info|destructive|primary)';
  return [
    { re: new RegExp(`-${sem}/(3|4)(?![0-9])`, 'g'), to: '-$1/5', label: '/3|/4 → /5' },
    { re: new RegExp(`-${sem}/(6|7|8|9)(?![0-9])`, 'g'), to: '-$1/10', label: '/6|/7|/8|/9 → /10' },
    { re: new RegExp(`-${sem}/(11|12)(?![0-9])`, 'g'), to: '-$1/10', label: '/11|/12 → /10' },
  ];
}

/** 第四轮：逐条收尾（字面量精确替换，避免正则误伤） */
function buildColorTailRules() {
  const pairs = [
    ['to-emerald-950', 'to-success'],
    ['bg-emerald-400/10', 'bg-success/10'],
    ['text-emerald-200/70', 'text-white/70'],
    ['from-teal-300 to-success/10', 'from-success/60 to-success/10'],
    ['from-success to-teal-300', 'from-success to-success/60'],
    ['from-success to-teal-600', 'from-success to-success'],
    ['bg-slate-200/70', 'bg-muted'],
    ['bg-slate-50/60', 'bg-muted/60'],
    ['bg-gray-50/60', 'bg-muted/60'],
    ['bg-slate-600 text-white', 'bg-foreground/70 text-white'],
    ['bg-blue-500/10', 'bg-info/10'],
    ['bg-amber-500/10', 'bg-warning/10'],
    ['bg-amber-500/15', 'bg-warning/15'],
    ['bg-yellow-200/50', 'bg-warning/20'],
    ['text-purple-100/80', 'text-white/80'],
    ['bg-slate-800', 'bg-foreground'],
    ['text-teal-600 bg-teal-50', 'text-info bg-info/10'],
    ['bg-stone-500 border-stone-500', 'bg-muted-foreground border-muted-foreground'],
    ['border-sky-500', 'border-info'],
    ['divide-amber-200/60', 'divide-warning/25'],
  ];
  return pairs.map(([from, to]) => ({
    re: new RegExp(from.replace(/[/.]/g, (c) => `\\${c}`), 'g'),
    to,
    label: `${from} → ${to}`,
  }));
}

/** 第五轮：弹窗宽度收敛为 4 档（仅处理 <DialogContent ...> 同一行内的 max-w-*） */
function buildDialogWidthRules() {
  const map = { sm: 480, md: 480, lg: 720, xl: 720, '2xl': 720, '3xl': 960, '4xl': 960, '5xl': 960, '6xl': 960 };
  return Object.entries(map).map(([k, px]) => ({
    re: new RegExp(`(<DialogContent[^\\n]*?)max-w-${k}(?![\\w-])`, 'g'),
    to: `$1max-w-[${px}px]`,
    label: `弹窗 max-w-${k} → ${px}px`,
  }));
}

const rules = phase === 'color' ? buildColorRules()
  : phase === 'color2' ? buildColorAlphaRules()
  : phase === 'color3' ? buildColorTailRules()
  : phase === 'alpha-fix' ? buildAlphaFixRules()
  : phase === 'dialog-width' ? buildDialogWidthRules()
  : buildFontRules();
const totals = new Map();
const changedFiles = [];
let changedCount = 0;

for (const file of files) {
  const rel = relative(ROOT, file).replace(/\\/g, '/');
  if (rel.includes('components/ui/')) continue;
  const before = readFileSync(file, 'utf8');
  let text = before;
  for (const rule of rules) {
    const hit = text.match(rule.re);
    if (hit) {
      totals.set(rule.label, (totals.get(rule.label) || 0) + hit.length);
      text = text.replace(rule.re, rule.to);
    }
  }
  if (text !== before) {
    changedFiles.push(rel);
    changedCount += 1;
    if (!dry) writeFileSync(file, text, 'utf8');
  }
}

console.log(`阶段：${phase}${dry ? '（预览，未写入）' : ''}`);
console.log('='.repeat(56));
[...totals.entries()].sort((a, b) => b[1] - a[1]).forEach(([label, count]) => {
  console.log(`${String(count).padStart(5)}  ${label}`);
});
console.log('='.repeat(56));
console.log(`受影响文件：${changedCount} 个`);
