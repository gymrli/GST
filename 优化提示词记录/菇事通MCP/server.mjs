#!/usr/bin/env node
/**
 * 菇事通（壹朵蘑菇办公系统）源码只读 MCP 服务
 * ------------------------------------------------------------------
 * 作用：让 AI 助手直接检索 / 阅读本项目的四个工作区源码与文档，
 *       不用每次重新摸索目录结构。
 *
 * 数据来源（默认，可用环境变量 GUSHITONG_BASE 覆盖父目录）：
 *   desktop  G:\工作台源码\app_17afy5etntq        桌面端 + 网页端
 *   mobile   G:\工作台源码\mogu-mobile             手机网页端 / App
 *   miniapp  G:\工作台源码\菇事通-小程序项目       微信小程序
 *   docs     G:\工作台源码\优化提示词记录          文档与优化提示词
 *
 * 安全边界：所有文件操作都被限制在上述根目录内，只读，不执行任何项目脚本。
 * 传输方式：stdio（MCP 标准），日志一律走 stderr，避免污染协议输出。
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const __filename = fileURLToPath(import.meta.url);
const BASE_DIR = process.env.GUSHITONG_BASE || 'G:\\工作台源码';

const ROOTS = [
  { id: 'desktop', label: '桌面端 + 网页端', dir: path.join(BASE_DIR, 'app_17afy5etntq') },
  { id: 'mobile', label: '手机网页端 / App', dir: path.join(BASE_DIR, 'mogu-mobile') },
  { id: 'miniapp', label: '微信小程序', dir: path.join(BASE_DIR, '菇事通-小程序项目') },
  { id: 'docs', label: '文档与优化提示词', dir: path.join(BASE_DIR, '优化提示词记录') },
];

// 遍历时跳过的重目录
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', 'dist', 'build', 'out', 'output', 'release', 'coverage',
  '.expo', '.next', '.cache', '.temp', '.tmp', 'uploads', 'logs', 'app-extracted',
  'backup-ocr-20260930', 'release-builds', '.screenshots', '.spark_project',
]);

// 历史备份 / 构建产物目录前缀（dist.bak-*、electron-dist.bak-*、.rollback-backup-* 等）
const SKIP_PREFIXES = [
  'dist.bak', 'electron-dist', '.rollback-backup', 'backup-ui-', 'release-', '.trae',
];

function shouldSkipDir(name) {
  return SKIP_DIRS.has(name) || SKIP_PREFIXES.some((prefix) => name.startsWith(prefix));
}

// 视为文本的文件扩展名
const TEXT_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.jsonc',
  '.md', '.mdx', '.txt', '.css', '.scss', '.less', '.html', '.htm',
  '.wxml', '.wxss', '.wxs', '.vue', '.sql', '.yml', '.yaml',
  '.bat', '.ps1', '.sh', '.env', '.example', '.gitignore', '.npmrc',
  '.toml', '.ini', '.conf', '.xml', '.svg',
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SCAN_FILES = 30000;

// ============================================================
// 基础工具
// ============================================================
function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function relToRoot(abs, root) {
  return toPosix(path.relative(root.dir, abs)) || '.';
}

function findRootById(id) {
  return ROOTS.find((r) => r.id === id) || null;
}

/** 把「绝对路径」或「root:相对路径」或「相对路径」解析到允许的根目录内 */
function resolveSpec(spec, rootId) {
  const raw = String(spec || '').trim();
  if (!raw) throw new Error('缺少文件路径');

  if (rootId) {
    const root = findRootById(rootId);
    if (!root) throw new Error(`未知项目根目录：${rootId}`);
    const abs = path.resolve(root.dir, raw.replace(/^[\\/]+/, ''));
    if (!isInside(abs, root.dir)) throw new Error('路径越界：不在该项目根目录内');
    return { abs, root };
  }

  if (path.isAbsolute(raw)) {
    for (const root of ROOTS) {
      if (isInside(raw, root.dir)) return { abs: path.resolve(raw), root };
    }
    throw new Error('路径越界：只能访问四个项目工作区内的文件');
  }

  for (const root of ROOTS) {
    const abs = path.resolve(root.dir, raw);
    if (fs.existsSync(abs)) return { abs, root };
  }
  throw new Error(`找不到路径：${raw}（可用 list_projects 查看项目根目录）`);
}

function isTextFile(file) {
  const ext = path.extname(file).toLowerCase();
  if (!ext) {
    const base = path.basename(file);
    return base === 'LICENSE' || base === 'AGENTS.md' || !base.includes('.');
  }
  return TEXT_EXT.has(ext);
}

async function* walkFiles(dir, state) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (state.count >= MAX_SCAN_FILES) return;
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (shouldSkipDir(entry.name)) continue;
      yield* walkFiles(full, state);
    } else if (entry.isFile()) {
      state.count += 1;
      yield full;
    }
  }
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

// ============================================================
// 工具实现
// ============================================================
const TOOLS = [
  {
    name: 'get_project_overview',
    description:
      '读取项目入口文档 AGENTS.md（架构、四端说明、常用命令、部署流程、高频坑），返回完整内容。开始了解菇事通项目时先调用它。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_projects',
    description: '列出四个项目工作区（桌面端/手机端/小程序/文档）的根目录、是否存在及顶层条目。',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_modules',
    description: '列出各端的关键模块目录（页面、服务、数据层、小程序 pages 等），快速了解代码组织。',
    inputSchema: {
      type: 'object',
      properties: {
        project: {
          type: 'string',
          enum: ['desktop', 'mobile', 'miniapp', 'docs'],
          description: '只看某个端；不传则返回全部',
        },
      },
    },
  },
  {
    name: 'search_code',
    description:
      '在四个工作区源码中搜索关键字（默认不区分大小写），返回「文件:行号 + 命中行」。支持正则、按项目/目录/扩展名过滤。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键字或正则' },
        regex: { type: 'boolean', description: '是否按正则解析 query，默认 false' },
        ignore_case: { type: 'boolean', description: '是否忽略大小写，默认 true' },
        project: {
          type: 'string',
          enum: ['desktop', 'mobile', 'miniapp', 'docs'],
          description: '限定项目；不传则搜索全部',
        },
        path_prefix: {
          type: 'string',
          description: '限定子目录（相对项目根，如 src/pages）',
        },
        extension: {
          type: 'string',
          description: '限定扩展名，如 .tsx（含点）',
        },
        max_results: {
          type: 'number',
          description: '最多返回多少条命中，默认 60，上限 200',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'read_file',
    description: '读取工作区内某个源码/文档文件，可指定起止行；默认从第 1 行读 400 行。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '文件路径（绝对路径或相对项目根路径）' },
        project: {
          type: 'string',
          enum: ['desktop', 'mobile', 'miniapp', 'docs'],
          description: '当 path 是相对路径时，指定所属项目',
        },
        start_line: { type: 'number', description: '起始行（1 开始），默认 1' },
        end_line: { type: 'number', description: '结束行（含），默认 start_line + 399' },
      },
      required: ['path'],
    },
  },
  {
    name: 'list_dir',
    description: '以树形列出某个目录（默认列出四个项目根的顶层），可控制深度。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目录路径；不传则列出所有项目根' },
        project: {
          type: 'string',
          enum: ['desktop', 'mobile', 'miniapp', 'docs'],
          description: '当 path 是相对路径时，指定所属项目',
        },
        depth: { type: 'number', description: '递归深度，默认 1，最大 3' },
      },
    },
  },
  {
    name: 'find_files',
    description: '按文件名通配符查找文件（支持 * 与 ?），可限定项目、子目录、扩展名。',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: '文件名通配符，如 *Purchase* 或 *notice*' },
        project: {
          type: 'string',
          enum: ['desktop', 'mobile', 'miniapp', 'docs'],
          description: '限定项目；不传则搜索全部',
        },
        path_prefix: { type: 'string', description: '限定子目录（相对项目根）' },
        extension: { type: 'string', description: '限定扩展名，如 .tsx' },
        max_results: { type: 'number', description: '最多返回条数，默认 80' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'get_business_rules',
    description:
      '读取 .workbuddy/memory/MEMORY.md（业务口径铁律：合并策略、生成口径、导出列定义等）。修改业务逻辑前应先看。',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function toolGetProjectOverview() {
  const root = findRootById('desktop');
  const candidates = [
    path.join(root.dir, 'AGENTS.md'),
    path.join(BASE_DIR, '优化提示词记录', 'AGENTS.md'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const text = await fsp.readFile(file, 'utf8');
      return `# 项目入口文档：${file}\n\n${text}`;
    }
  }
  return [
    '# 菇事通项目概览（未找到 AGENTS.md，以下为内置摘要）',
    '',
    '- 业务：食用菌（鹿茸菇 / 双孢菇）生产管理工作台：智能考勤、阶段计件、鲜菇采收、总工资核算、人员档案、生产监测看板。',
    '- 形态：一套前端同时产出 Electron 桌面客户端与网页端；另有手机端站点与微信小程序。',
    '- 桌面/网页：G:\\工作台源码\\app_17afy5etntq',
    '- 手机端：G:\\工作台源码\\mogu-mobile',
    '- 小程序：G:\\工作台源码\\菇事通-小程序项目',
    '- 后端：Express + MySQL（本机 D:\\app-server，端口 3000，库 client_service）。',
    '- 类型检查：npm run typecheck；网页部署：node scripts/release.mjs web。',
  ].join('\n');
}

async function toolListProjects() {
  const lines = [];
  for (const root of ROOTS) {
    const exists = fs.existsSync(root.dir);
    lines.push(`## ${root.id} · ${root.label}`);
    lines.push(root.dir);
    if (!exists) {
      lines.push('  （目录不存在）', '');
      continue;
    }
    let entries = [];
    try {
      entries = await fsp.readdir(root.dir, { withFileTypes: true });
    } catch {
      /* ignore */
    }
    const shown = entries
      .filter((e) => !shouldSkipDir(e.name))
      .slice(0, 30)
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
    lines.push(`  ${shown.join('  ') || '（空目录）'}`, '');
  }
  return lines.join('\n');
}

const MODULE_DIRS = {
  desktop: [
    'src/pages',
    'src/services',
    'src/data',
    'src/components',
    'src/hooks',
    'src/context',
    'electron',
    'scripts',
    'docs',
  ],
  mobile: ['apps/app/app', 'apps/app/src/components', 'apps/app/src/lib', 'apps/app/src/context'],
  miniapp: ['pages', 'utils', 'components', 'templates'],
  docs: [''],
};

async function toolListModules({ project }) {
  const roots = project ? [findRootById(project)].filter(Boolean) : ROOTS;
  const lines = [];
  for (const root of roots) {
    lines.push(`## ${root.id} · ${root.label}  (${root.dir})`);
    if (!fs.existsSync(root.dir)) {
      lines.push('  （目录不存在）', '');
      continue;
    }
    for (const rel of MODULE_DIRS[root.id] || []) {
      const dir = path.join(root.dir, rel);
      if (!fs.existsSync(dir)) continue;
      let entries = [];
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch {
        /* ignore */
      }
      const dirs = entries.filter((e) => e.isDirectory() && !shouldSkipDir(e.name)).map((e) => e.name);
      lines.push(`  ${rel || '.'}/  ${dirs.join(', ') || '（无子目录）'}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

async function toolSearchCode(args) {
  const query = String(args.query || '');
  if (!query) throw new Error('query 不能为空');

  const maxResults = Math.min(200, Math.max(1, Number(args.max_results) || 60));
  const useRegex = args.regex === true;
  const ignoreCase = args.ignore_case !== false;
  const roots = args.project ? [findRootById(args.project)].filter(Boolean) : ROOTS;
  if (roots.length === 0) throw new Error(`未知项目：${args.project}`);

  let matcher;
  if (useRegex) {
    try {
      matcher = new RegExp(query, ignoreCase ? 'i' : '');
    } catch (err) {
      throw new Error(`正则无效：${err.message}`);
    }
  } else {
    const needle = ignoreCase ? query.toLowerCase() : query;
    matcher = {
      test(line) {
        return (ignoreCase ? line.toLowerCase() : line).includes(needle);
      },
    };
  }

  const extFilter = args.extension
    ? String(args.extension).startsWith('.')
      ? String(args.extension).toLowerCase()
      : `.${String(args.extension).toLowerCase()}`
    : '';

  const matches = [];
  const scanned = { files: 0, textFiles: 0 };

  for (const root of roots) {
    if (!fs.existsSync(root.dir)) continue;
    const start = args.path_prefix ? path.resolve(root.dir, args.path_prefix) : root.dir;
    if (!isInside(start, root.dir)) continue;

    const state = { count: 0 };
    for await (const file of walkFiles(start, state)) {
      scanned.files += 1;
      if (extFilter && path.extname(file).toLowerCase() !== extFilter) continue;
      if (!isTextFile(file)) continue;

      let buf;
      try {
        const stat = await fsp.stat(file);
        if (stat.size > MAX_FILE_BYTES) continue;
        buf = await fsp.readFile(file);
      } catch {
        continue;
      }
      scanned.textFiles += 1;

      const text = buf.toString('utf8');
      if (!text) continue;
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (!matcher.test(line)) continue;
        matches.push({
          project: root.id,
          file: relToRoot(file, root),
          line: i + 1,
          text: truncate(line.trim(), 240),
        });
        if (matches.length >= maxResults) break;
      }
      if (matches.length >= maxResults) break;
    }
    if (matches.length >= maxResults) break;
  }

  if (matches.length === 0) {
    return `未找到匹配「${query}」。\n已扫描 ${scanned.files} 个文件（其中文本 ${scanned.textFiles} 个）。`;
  }

  const body = matches
    .map((m) => `[${m.project}] ${m.file}:${m.line}\n  ${m.text}`)
    .join('\n\n');
  return [
    `匹配「${query}」：返回 ${matches.length} 条（上限 ${maxResults}）。`,
    `已扫描 ${scanned.files} 个文件（其中文本 ${scanned.textFiles} 个）。`,
    '',
    body,
  ].join('\n');
}

async function toolReadFile({ path: filePath, project, start_line, end_line }) {
  const { abs, root } = resolveSpec(filePath, project);
  const stat = await fsp.stat(abs);
  if (!stat.isFile()) throw new Error('目标不是文件');
  if (!isTextFile(abs)) throw new Error('只支持读取文本文件（源码 / 文档 / 配置）');
  if (stat.size > 5 * 1024 * 1024) throw new Error('文件超过 5MB，拒绝读取');

  const text = await fsp.readFile(abs, 'utf8');
  const lines = text.split(/\r?\n/);
  const start = Math.max(1, Number(start_line) || 1);
  const end = Math.min(
    lines.length,
    Number(end_line) || Math.min(lines.length, start + 399),
  );
  if (end < start) throw new Error('end_line 不能小于 start_line');

  const width = String(end).length;
  const body = lines
    .slice(start - 1, end)
    .map((line, idx) => `${String(start + idx).padStart(width, ' ')}\t${line}`)
    .join('\n');

  return [
    `# [${root.id}] ${relToRoot(abs, root)}  (第 ${start}-${end} 行 / 共 ${lines.length} 行)`,
    '',
    body,
  ].join('\n');
}

async function renderTree(dir, depthLeft, prefix, lines) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const visible = entries
    .filter((e) => !shouldSkipDir(e.name))
    .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
    .slice(0, 60);

  for (const entry of visible) {
    lines.push(`${prefix}${entry.name}${entry.isDirectory() ? '/' : ''}`);
    if (entry.isDirectory() && depthLeft > 1) {
      await renderTree(path.join(dir, entry.name), depthLeft - 1, `${prefix}  `, lines);
    }
  }
}

async function toolListDir({ path: dirPath, project, depth }) {
  const depthNum = Math.min(3, Math.max(1, Number(depth) || 1));
  if (!dirPath) {
    const lines = [];
    for (const root of ROOTS) {
      lines.push(`## ${root.id} · ${root.label}`);
      if (!fs.existsSync(root.dir)) {
        lines.push('（目录不存在）', '');
        continue;
      }
      await renderTree(root.dir, depthNum, '  ', lines);
      lines.push('');
    }
    return lines.join('\n');
  }

  const { abs, root } = resolveSpec(dirPath, project);
  const stat = await fsp.stat(abs);
  if (!stat.isDirectory()) throw new Error('目标不是目录');
  const lines = [`# [${root.id}] ${relToRoot(abs, root)}/`];
  await renderTree(abs, depthNum, '  ', lines);
  return lines.join('\n');
}

async function toolFindFiles(args) {
  const pattern = String(args.pattern || '*');
  const maxResults = Math.min(300, Math.max(1, Number(args.max_results) || 80));
  const roots = args.project ? [findRootById(args.project)].filter(Boolean) : ROOTS;
  const extFilter = args.extension
    ? String(args.extension).startsWith('.')
      ? String(args.extension).toLowerCase()
      : `.${String(args.extension).toLowerCase()}`
    : '';

  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`^${escaped.replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');

  const results = [];
  for (const root of roots) {
    if (!fs.existsSync(root.dir)) continue;
    const start = args.path_prefix ? path.resolve(root.dir, args.path_prefix) : root.dir;
    if (!isInside(start, root.dir)) continue;
    const state = { count: 0 };
    for await (const file of walkFiles(start, state)) {
      if (extFilter && path.extname(file).toLowerCase() !== extFilter) continue;
      if (!regex.test(path.basename(file))) continue;
      results.push(`[${root.id}] ${relToRoot(file, root)}`);
      if (results.length >= maxResults) break;
    }
    if (results.length >= maxResults) break;
  }

  if (results.length === 0) return `未找到文件名匹配「${pattern}」的文件。`;
  return `文件名匹配「${pattern}」：返回 ${results.length} 条\n\n${results.join('\n')}`;
}

async function toolGetBusinessRules() {
  const desktop = findRootById('desktop');
  const memoryDir = path.join(desktop.dir, '.workbuddy', 'memory');
  const memo = path.join(memoryDir, 'MEMORY.md');
  if (fs.existsSync(memo)) {
    const text = await fsp.readFile(memo, 'utf8');
    return `# 业务口径铁律（${memo}）\n\n${text}`;
  }
  if (fs.existsSync(memoryDir)) {
    const files = await fsp.readdir(memoryDir);
    return `未找到 MEMORY.md。memory 目录现有文件：\n${files.join('\n')}`;
  }
  return `未找到 .workbuddy/memory 目录。请确认项目根目录：${desktop.dir}`;
}

const HANDLERS = {
  get_project_overview: toolGetProjectOverview,
  list_projects: toolListProjects,
  list_modules: toolListModules,
  search_code: toolSearchCode,
  read_file: toolReadFile,
  list_dir: toolListDir,
  find_files: toolFindFiles,
  get_business_rules: toolGetBusinessRules,
};

// ============================================================
// MCP Server
// ============================================================
const server = new Server(
  { name: 'gushitong-mcp', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params || {};
  const handler = HANDLERS[name];
  if (!handler) {
    return {
      content: [{ type: 'text', text: `未知工具：${name}` }],
      isError: true,
    };
  }
  try {
    const text = await handler(args || {});
    return { content: [{ type: 'text', text }] };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `执行失败：${err?.message || String(err)}` }],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[gushitong-mcp] ready, base=${BASE_DIR}`);
  console.error(`[gushitong-mcp] entry=${__filename}`);
}

main().catch((err) => {
  console.error('[gushitong-mcp] fatal:', err);
  process.exit(1);
});
