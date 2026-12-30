/**
 * 给 Expo Web 静态导出的每个 HTML 注入 <title> / 分享卡片 / 语言标记
 * ------------------------------------------------------------------
 * 为什么需要这个脚本：
 *   Expo Router(SDK 58) 的静态导出不写 <title>，浏览器标签页和微信/QQ 分享卡片
 *   只能退化成链接本身（微信里就显示「连接」）。`app/+html.tsx` 在本版本会触发
 *   SSR 渲染，导出的 HTML **不含任何 <script>**（页面变成死壳），因此改用它做
 *   导出后处理：只往 <head> 里插标签，不碰 body 与脚本，风险最低。
 *
 * 用法：
 *   node scripts/inject-head.mjs dist-app-os
 *   node scripts/inject-head.mjs dist-app-mobile
 *
 * 幂等：已注入过的文件（含 <!--mogu-head--> 标记）不会重复插入。
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('用法: node scripts/inject-head.mjs <导出目录>');
  process.exit(1);
}

const TITLE = '菇事通 · 移动端';
const DESC = '壹朵蘑菇·菇事通移动工作台：员工出勤与生产数据查询。';
const MARK = '<!--mogu-head-->';

/**
 * 分享卡片缩略图（2026-11-25 用户要求：微信/QQ 分享窗口右侧要显示 LOGO）
 * ------------------------------------------------------------------
 * 微信抓取规则：优先 og:image / twitter:image，必须是**绝对地址**且公网可访问，
 * 相对路径一律忽略；体积建议 ≤32KB（超过时微信常常直接放弃，分享卡片就空白）。
 * 图片实体在 apps/app/public/share-icon.png（512×512、白底、约 17KB），
 * 随 export 原样落到产物根目录，因此地址随导出目录（/app-os 或 /app-mobile）变化。
 */
/**
 * 2026-12-30 修正：原来的 `https://cqjxsc.tailf71302.ts.net` 是 Tailscale Funnel 临时域名，
 * 已停用解析 → og:image / favicon 全部抓不到，微信分享卡片 logo 显示空白、标签页也没有图标。
 * 现改用云服务器主域名 `https://liyuancan.cn`（nginx 静态根 /opt/nginx/html，/app-mobile/ 即本产物）。
 */
const SITE = 'https://liyuancan.cn';
/**
 * 2026-11-25 收敛：线上只剩 /app-mobile/ 一个入口，产物目录固定叫 `dist`。
 * 所以默认就是 /app-mobile，只有明确传 app-os 目录时才按 /app-os 处理
 * （旧的 dist-app-os 已下线移除）。原来的三元写反了默认值，`dist` 会被当成 /app-os。
 */
const basePath = /app-os/i.test(dir) ? '/app-os' : '/app-mobile';
/**
 * 2026-12-30 修正（微信卡片 logo 空白）：微信「转发链接默认卡片」的缩略图**不读 og:image**，
 * 而是取页面 <body> 内第一张尺寸 ≥ 300×300、且未被 display:none / visibility:hidden 的 <img>。
 * Expo 导出的 HTML 里一个 <img> 都没有 → 微信抓不到图 → 卡片 logo 空白。
 * 因此这里双管齐下：og:image 换成新文件名 share-cover.png（避开旧缓存），
 * 并在 <body> 开头注入一张离屏但非隐藏的 512×512 封面图。
 */
const SHARE_COVER = `${SITE}${basePath}/share-cover.jpg`;
const OG_IMAGE = SHARE_COVER;
/**
 * 2026-12-30 收尾结论：注入进 <body> 的封面图（离屏 / 视口内可见 / 缩放）多轮验证后
 * 微信默认转发卡片依然不取图，且可见方案会污染页面视觉 → 全部撤掉，body 保持 Expo 原生导出结果。
 * 仅保留 <head> 里的 title / description / og 等标准元信息。
 */
const SHARE_MARK = '<!--mogu-share-->';

const HEAD = `${MARK}<title>${TITLE}</title>
<meta name="description" content="${DESC}"/>
<meta name="theme-color" content="#006BD6"/>
<link rel="icon" href="${SITE}${basePath}/favicon.ico" sizes="any"/>
<link rel="icon" type="image/png" sizes="32x32" href="${SITE}${basePath}/favicon-32.png"/>
<link rel="icon" type="image/png" sizes="64x64" href="${SITE}${basePath}/favicon-64.png"/>
<link rel="apple-touch-icon" sizes="180x180" href="${SITE}${basePath}/apple-touch-icon.png"/>
<link rel="mask-icon" href="${SITE}${basePath}/favicon-64.png" color="#006BD6"/>
<link rel="shortcut icon" href="${SITE}${basePath}/favicon.ico"/>
<meta name="mobile-web-app-capable" content="yes"/>
<meta property="og:type" content="website"/>
<meta property="og:site_name" content="菇事通"/>
<meta property="og:title" content="${TITLE}"/>
<meta property="og:description" content="${DESC}"/>
<meta property="og:url" content="${SITE}${basePath}/login"/>
<meta property="og:image" content="${OG_IMAGE}"/>
<meta property="og:image:type" content="image/jpeg"/>
<meta property="og:image:width" content="512"/>
<meta property="og:image:height" content="512"/>
<meta property="og:image:alt" content="壹朵蘑菇 菇事通"/>
<meta name="twitter:card" content="summary"/>
<meta name="twitter:title" content="${TITLE}"/>
<meta name="twitter:description" content="${DESC}"/>
<meta name="twitter:image" content="${OG_IMAGE}"/>
<meta property="qq:image" content="${OG_IMAGE}"/>
<meta itemprop="image" content="${OG_IMAGE}"/>
<link rel="image_src" href="${OG_IMAGE}"/>
<meta name="apple-mobile-web-app-title" content="菇事通"/>
<meta name="apple-mobile-web-app-status-bar-style" content="default"/>
<meta name="format-detection" content="telephone=no"/>`;

function walk(root) {
  const out = [];
  for (const name of readdirSync(root)) {
    const p = join(root, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith('.html')) out.push(p);
  }
  return out;
}

const files = walk(dir);
let changed = 0;

for (const f of files) {
  let html = readFileSync(f, 'utf8');
  const before = html;

  if (!html.includes(MARK)) {
    // 语言标记：中文页面被标成 en 会影响断行与字体回退
    html = html.replace(/<html\s+lang="[^"]*"/i, '<html lang="zh-CN"');
    if (!/<html[^>]*lang=/.test(html)) html = html.replace(/<html/i, '<html lang="zh-CN"');

    if (html.includes('<head>')) {
      html = html.replace('<head>', `<head>${HEAD}`);
    } else {
      html = html.replace(/<head[^>]*>/, (m) => `${m}${HEAD}`);
    }
  }

  if (html !== before) {
    writeFileSync(f, html, 'utf8');
    changed++;
  }
}

console.log(`注入完成：${changed}/${files.length} 个 HTML（目录 ${dir}）`);
