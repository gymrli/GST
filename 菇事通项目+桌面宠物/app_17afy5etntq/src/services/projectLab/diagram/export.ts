/**
 * 项目实验室 · 图形制作 —— 导出（SVG / PNG / JSON）与下载
 *
 * 导出复用 `layoutDiagram` 的结果，逐节点生成矢量图元，因此导出的 PNG/SVG
 * 与画布**像素级同构**（同一套尺寸度量、同一套主题色）。
 *
 * 注意：SVG 文本只写 `font-family`（不嵌入字体），中文依赖系统字体；
 * 导出 PNG 时由浏览器按本机字体栅格化，与画布一致。
 */

import {
  getTheme,
  type DiagramDoc,
  type DiagramThemePreset,
  type ResolvedNodeStyle,
} from './model';
import { layoutDiagram, type LaidNode, type LayoutResult } from './layout';

const FONT_STACK =
  '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Source Han Sans SC", "Noto Sans CJK SC", sans-serif';

function esc(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function r1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 形状图元 */
function shapeMarkup(n: LaidNode, s: ResolvedNodeStyle): string {
  const { w, h } = n;
  const stroke = s.borderColor;
  const sw = s.borderWidth;
  const fill = s.fill;
  const common = `fill="${esc(fill)}"`;
  const strokeAttr = sw > 0 ? ` stroke="${esc(stroke)}" stroke-width="${sw}"` : '';

  switch (s.shape) {
    case 'ellipse':
      return `<ellipse cx="${r1(w / 2)}" cy="${r1(h / 2)}" rx="${r1(w / 2)}" ry="${r1(h / 2)}" ${common}${strokeAttr}/>`;
    case 'diamond':
      return `<polygon points="${r1(w / 2)},0 ${w},${r1(h / 2)} ${r1(w / 2)},${h} 0,${r1(h / 2)}" ${common}${strokeAttr}/>`;
    case 'stadium':
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="${r1(h / 2)}" ry="${r1(h / 2)}" ${common}${strokeAttr}/>`;
    case 'rect':
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="2" ${common}${strokeAttr}/>`;
    case 'underline':
      return `<line x1="0" y1="${h - 1}" x2="${w}" y2="${h - 1}" stroke="${esc(stroke)}" stroke-width="${Math.max(1, sw)}"/>`;
    case 'plain':
      return '';
    default:
      return `<rect x="0" y="0" width="${w}" height="${h}" rx="10" ry="10" ${common}${strokeAttr}/>`;
  }
}

/** 文本图元（按折行逐行 tspan） */
function textMarkup(n: LaidNode, s: ResolvedNodeStyle): string {
  const { lines, lineHeight, padX, iconW } = n.metrics;
  const blockH = lines.length * lineHeight;
  const top = (n.h - blockH) / 2;
  const x = padX + iconW;
  const weight = s.bold ? 600 : 400;
  const styleAttr = s.italic ? ' font-style="italic"' : '';
  const tspans = lines
    .map(
      (line, i) =>
        `<tspan x="${r1(x)}" y="${r1(top + lineHeight * (i + 0.5))}">${esc(line) || ' '}</tspan>`,
    )
    .join('');
  return `<text font-family='${FONT_STACK}' font-size="${s.fontSize}" font-weight="${weight}"${styleAttr} fill="${esc(
    s.textColor,
  )}" dominant-baseline="central">${tspans}</text>`;
}

function iconMarkup(n: LaidNode, s: ResolvedNodeStyle): string {
  if (!s.icon) return '';
  const size = Math.round(s.fontSize * 1.05);
  return `<text x="${n.metrics.padX}" y="${r1(n.h / 2)}" font-size="${size}" dominant-baseline="central">${esc(
    s.icon,
  )}</text>`;
}

function tagMarkup(n: LaidNode, s: ResolvedNodeStyle, theme: DiagramThemePreset): string {
  if (!s.tag) return '';
  const font = Math.max(10, Math.round(s.fontSize * 0.72));
  const tw = n.metrics.tagW;
  const th = font + 8;
  const x = n.w - tw - 6;
  const y = 5;
  return (
    `<rect x="${r1(x)}" y="${y}" width="${tw}" height="${th}" rx="${th / 2}" fill="${esc(theme.bg)}" opacity="0.92" stroke="${esc(
      s.borderColor,
    )}" stroke-width="0.8"/>` +
    `<text x="${r1(x + tw / 2)}" y="${y + th / 2}" font-family='${FONT_STACK}' font-size="${font}" fill="${esc(
      s.textColor,
    )}" text-anchor="middle" dominant-baseline="central">${esc(s.tag)}</text>`
  );
}

/** 文档 → 独立 SVG 字符串 */
export function docToSvg(doc: DiagramDoc, layoutRes?: LayoutResult): { svg: string; width: number; height: number } {
  const theme = getTheme(doc.theme);
  const res = layoutRes ?? layoutDiagram(doc.root, { layout: doc.layout, theme, edgeLine: doc.edgeLine });
  const w = Math.ceil(res.width);
  const h = Math.ceil(res.height);

  const guides = res.guides
    .map(
      (d) =>
        `<path d="${d}" fill="none" stroke="${esc(theme.edge)}" stroke-width="${Math.max(1, doc.edgeWidth - 0.4)}" stroke-linecap="round" opacity="0.75"/>`,
    )
    .join('');

  const edges = res.edges
    .map(
      (e) =>
        `<path d="${e.d}" fill="none" stroke="${esc(theme.edge)}" stroke-width="${doc.edgeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
    .join('');

  const nodes = res.nodes
    .map((n) => {
      const s = n.style;
      const title = s.note ? `<title>${esc(s.note)}</title>` : '';
      return (
        `<g transform="translate(${r1(n.x)},${r1(n.y)})">${title}${shapeMarkup(n, s)}${iconMarkup(n, s)}${textMarkup(
          n,
          s,
        )}${tagMarkup(n, s, theme)}</g>`
      );
    })
    .join('');

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect width="${w}" height="${h}" fill="${esc(theme.bg)}"/>` +
    guides +
    edges +
    nodes +
    `</svg>`;
  return { svg, width: w, height: h };
}

// ============================================================
// 下载
// ============================================================

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function safeFilename(name: string): string {
  return (name || '图形').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
}

export function downloadSvg(doc: DiagramDoc): void {
  const { svg } = docToSvg(doc);
  triggerDownload(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${safeFilename(doc.name)}.svg`);
}

export function downloadJson(doc: DiagramDoc): void {
  triggerDownload(
    new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json;charset=utf-8' }),
    `${safeFilename(doc.name)}.json`,
  );
}

/** 导出 PNG（默认 2 倍图，最多 3 倍，避免超大画布爆内存） */
export function downloadPng(doc: DiagramDoc, scale = 2): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const { svg, width, height } = docToSvg(doc);
      const maxSide = 8000;
      const s = Math.max(1, Math.min(scale, maxSide / Math.max(width, height, 1)));
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(width * s);
          canvas.height = Math.round(height * s);
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('canvas 2d context 不可用');
          ctx.fillStyle = getTheme(doc.theme).bg;
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.setTransform(s, 0, 0, s, 0, 0);
          ctx.drawImage(img, 0, 0);
          canvas.toBlob((blob) => {
            if (!blob) {
              reject(new Error('PNG 生成失败'));
              return;
            }
            triggerDownload(blob, `${safeFilename(doc.name)}.png`);
            resolve();
          }, 'image/png');
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      };
      img.onerror = () => reject(new Error('SVG 转图片失败'));
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

/** 打印（新窗口直接打印 SVG，保持矢量清晰度） */
export function printDoc(doc: DiagramDoc): void {
  const { svg, width, height } = docToSvg(doc);
  const win = window.open('', '_blank', `width=${Math.min(width + 80, 1200)},height=${Math.min(height + 120, 900)}`);
  if (!win) return;
  win.document.write(
    `<!doctype html><html><head><meta charset="utf-8"><title>${esc(doc.name)}</title>` +
      `<style>@page{size:auto;margin:12mm}html,body{margin:0;padding:0}svg{display:block;max-width:100%;height:auto}</style>` +
      `</head><body>${svg}</body></html>`,
  );
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
}
