/**
 * 渲染层（dist）热更新
 *
 * 背景：安装包里 97% 是 Electron 运行时，只有约 4.8 MB 是网页代码。
 * 发版时先把 dist 按文件发布到 `/updates/web/`（内容寻址，未变化的文件不重复上传），
 * 客户端按 sha256 只下载有变化的文件，落到 `%APPDATA%/菇事通/web/<buildId>/`，
 * 下次加载窗口时直接使用该目录，无需重装、无需重启进程。
 *
 * 安全闸门：
 *   1. 清单里的 mainHash 与本机 `electron-dist/*.js` 的哈希不一致时视为「主进程也变了」，
 *      不应用热更新，交给 electron-updater 走安装包更新；
 *   2. 每个文件下载后校验 sha256，校验失败整体放弃，继续使用旧目录；
 *   3. 新版本目录完整落盘后才原子切换 active.json，切换失败自动回退内置 dist。
 */

import crypto from 'crypto';
import type { Hash } from 'crypto';
import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import { app } from 'electron';

export interface WebPatchFile {
  path: string;
  size: number;
  sha256: string;
}

export interface WebPatchManifest {
  version: string;
  buildId: string;
  mainHash: string;
  files: WebPatchFile[];
}

interface ActiveWebPatch {
  buildId: string;
  version: string;
  files: WebPatchFile[];
}

export interface WebPatchCheckOptions {
  /** 更新根地址，如 https://cqjxsc.tailf71302.ts.net/updates */
  feedBaseUrl: string;
  onAvailable?: (info: { version: string; changedFiles: number; total: number }) => void;
  onProgress?: (info: { percent: number; transferred: number; total: number }) => void;
}

export interface WebPatchCheckResult {
  /**
   * applied            已下载并切换到新版本
   * up-to-date         已是最新资源
   * requires-installer 主进程也变了，必须走安装包更新
   * none               无法热更新（无清单 / 网络失败 / 内容一致）
   */
  status: 'applied' | 'up-to-date' | 'requires-installer' | 'none';
  version?: string;
  transferred?: number;
}

const HTTP_TIMEOUT_MS = 15000;
const DOWNLOAD_CONCURRENCY = 4;
/** 本地保留的热更新目录数量（当前版本 + 上一版本，便于回滚） */
const KEEP_BUILDS = 2;

function hashChunk(hash: Hash, value: string | Buffer): void {
  hash.update(value);
}

/** 计算目录内所有 .js 的聚合哈希；必须与 scripts/release.mjs 中 hashElectronDist 保持一致 */
export function computeMainHash(): string {
  const dir = __dirname;
  try {
    const names = fs.readdirSync(dir).filter((name) => name.endsWith('.js')).sort();
    const hash = crypto.createHash('sha256');
    for (const name of names) {
      hashChunk(hash, name);
      hashChunk(hash, '\0');
      hashChunk(hash, fs.readFileSync(path.join(dir, name)));
      hashChunk(hash, '\n');
    }
    return hash.digest('hex');
  } catch {
    return '';
  }
}

function getWebDir(): string {
  return path.join(app.getPath('userData'), 'web');
}

function getActiveStatePath(): string {
  return path.join(getWebDir(), 'active.json');
}

function getPackagedDistRoot(): string {
  return path.join(__dirname, '..', 'dist');
}

function readJson<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

/** 归一化清单里的相对路径，拒绝绝对路径与路径穿越 */
function safeRelativePath(rel: string): string | null {
  const normalized = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) return null;
  return normalized;
}

function sha256File(filePath: string): string | null {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return null;
  }
}

function fileExistsWithSize(filePath: string, size: number): boolean {
  try {
    return fs.statSync(filePath).isFile() && fs.statSync(filePath).size === size;
  } catch {
    return false;
  }
}

/** 只允许加载「全部文件都在、index.html 存在」的补丁目录 */
function isUsableBuildDir(buildDir: string, files: WebPatchFile[]): boolean {
  if (!fs.existsSync(path.join(buildDir, 'index.html'))) return false;
  return files.every((file) => {
    const rel = safeRelativePath(file.path);
    return !!rel && fileExistsWithSize(path.join(buildDir, rel), file.size);
  });
}

function getActiveState(): ActiveWebPatch | null {
  const state = readJson<ActiveWebPatch>(getActiveStatePath());
  if (!state || !state.buildId || !Array.isArray(state.files)) return null;
  return state;
}

/**
 * 当前应加载的网页根目录：优先使用已应用的热更新目录，否则回退安装包内置 dist。
 * 启动、悬浮窗、内置 http 服务都走这里，保证三者一致。
 */
export function resolveWebRoot(): string {
  const state = getActiveState();
  if (state) {
    const buildDir = path.join(getWebDir(), state.buildId);
    if (isUsableBuildDir(buildDir, state.files)) return buildDir;
    console.warn('[WebPatch] 热更新目录不完整，回退内置 dist:', buildDir);
  }
  return getPackagedDistRoot();
}

/** 当前已应用的热更新版本（没有则返回 null），用于日志与状态展示 */
export function getActiveWebVersion(): string | null {
  const state = getActiveState();
  if (!state) return null;
  const buildDir = path.join(getWebDir(), state.buildId);
  return isUsableBuildDir(buildDir, state.files) ? state.version : null;
}

function requestStream(urlStr: string, redirects = 0): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    let url: URL;
    try {
      url = new URL(urlStr);
    } catch {
      reject(new Error(`非法地址: ${urlStr}`));
      return;
    }
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search,
        method: 'GET',
        timeout: HTTP_TIMEOUT_MS,
        headers: { 'User-Agent': `MoguAdmin/${app.getVersion()}` },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location && redirects < 5) {
          res.resume();
          resolve(requestStream(new URL(res.headers.location, url).toString(), redirects + 1));
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${status}: ${urlStr}`));
          return;
        }
        resolve(res);
      },
    );
    req.on('timeout', () => { req.destroy(new Error('请求超时')); });
    req.on('error', reject);
    req.end();
  });
}

async function fetchJson<T>(urlStr: string): Promise<T> {
  const res = await requestStream(urlStr);
  const chunks: Buffer[] = [];
  for await (const chunk of res) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf-8')) as T;
}

async function downloadTo(urlStr: string, destPath: string): Promise<void> {
  const res = await requestStream(urlStr);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmp = `${destPath}.${process.pid}.part`;
  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(tmp);
    res.pipe(out);
    out.on('finish', () => out.close(() => resolve()));
    out.on('error', (err) => {
      out.close(() => reject(err));
    });
    res.on('error', (err) => {
      out.close(() => reject(err));
    });
  });
  fs.renameSync(tmp, destPath);
}

function compareVersion(a: string, b: string): number {
  const pa = String(a || '').split(/[.-]/).map((v) => parseInt(v, 10) || 0);
  const pb = String(b || '').split(/[.-]/).map((v) => parseInt(v, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function removeDirSafe(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // 目录被占用时忽略，下次启动再清理
  }
}

/** 保留当前版本 + 最近一个旧版本，其余清理 */
function cleanupOldBuilds(currentBuildId: string): void {
  try {
    const webDir = getWebDir();
    const entries = fs.readdirSync(webDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => ({
        name: entry.name,
        mtime: (() => {
          try {
            return fs.statSync(path.join(webDir, entry.name)).mtimeMs;
          } catch {
            return 0;
          }
        })(),
      }))
      .filter((entry) => entry.name !== currentBuildId)
      .sort((a, b) => b.mtime - a.mtime);
    for (const entry of entries.slice(KEEP_BUILDS - 1)) {
      removeDirSafe(path.join(webDir, entry.name));
    }
  } catch {
    // 清理失败不影响主流程
  }
}

/** 并发执行，最多 limit 个同时进行 */
async function runWithConcurrency<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await task(items[index]);
    }
  });
  await Promise.all(workers);
}

/**
 * 检查并应用渲染层热更新。
 * 失败一律返回非 applied 状态（不抛异常），调用方继续走安装包更新即可。
 */
export async function checkWebPatch(options: WebPatchCheckOptions): Promise<WebPatchCheckResult> {
  const base = options.feedBaseUrl.replace(/\/+$/, '');
  let manifest: WebPatchManifest;
  try {
    manifest = await fetchJson<WebPatchManifest>(`${base}/web/latest.json`);
  } catch (err) {
    console.log('[WebPatch] 未获取到热更新清单（跳过）:', (err as Error).message);
    return { status: 'none' };
  }
  if (!manifest || !manifest.buildId || !Array.isArray(manifest.files) || !manifest.files.length) {
    return { status: 'none' };
  }

  const active = getActiveState();
  if (active && active.buildId === manifest.buildId && getActiveWebVersion() === active.version) {
    return { status: 'up-to-date', version: active.version };
  }

  const packagedMainHash = computeMainHash();
  if (manifest.mainHash && packagedMainHash && manifest.mainHash !== packagedMainHash) {
    console.log('[WebPatch] 主进程代码也发生变化，需走安装包更新');
    return { status: 'requires-installer', version: manifest.version };
  }

  if (active && compareVersion(manifest.version, active.version) < 0) {
    console.log(`[WebPatch] 服务器资源版本 ${manifest.version} 低于本地 ${active.version}，跳过`);
    return { status: 'none' };
  }

  // 以「当前实际加载的目录」为基线，只取真正变化的文件
  const activeUsable = !!active && isUsableBuildDir(path.join(getWebDir(), active.buildId), active.files);
  const sourceDir = activeUsable ? path.join(getWebDir(), active!.buildId) : getPackagedDistRoot();
  const activeSha = new Map<string, string>();
  for (const file of active?.files || []) {
    const rel = safeRelativePath(file.path);
    if (rel) activeSha.set(rel, file.sha256);
  }

  const changed: WebPatchFile[] = [];
  for (const file of manifest.files) {
    const rel = safeRelativePath(file.path);
    if (!rel) continue;
    const dest = path.join(sourceDir, rel);
    if (activeSha.get(rel) === file.sha256 && fileExistsWithSize(dest, file.size)) continue;
    const localSha = sha256File(dest);
    if (localSha === file.sha256) continue;
    changed.push({ ...file, path: rel });
  }

  if (!changed.length) {
    // 本地内容已经与清单一致（例如客户端本身就是最新安装包），无需落盘
    return { status: 'none', version: manifest.version };
  }

  const total = changed.reduce((sum, file) => sum + file.size, 0);
  console.log(`[WebPatch] 发现资源更新 ${manifest.version}：${changed.length}/${manifest.files.length} 个文件，共 ${(total / 1048576).toFixed(2)} MB`);
  options.onAvailable?.({ version: manifest.version, changedFiles: changed.length, total });

  const webDir = getWebDir();
  const stagingDir = path.join(webDir, `.staging-${manifest.buildId}`);
  const finalDir = path.join(webDir, manifest.buildId);
  removeDirSafe(stagingDir);

  try {
    fs.mkdirSync(stagingDir, { recursive: true });

    // 未变化的文件从当前加载目录复制过去，保证新目录是完整快照
    const changedSet = new Set(changed.map((file) => file.path));
    for (const file of manifest.files) {
      const rel = safeRelativePath(file.path);
      if (!rel || changedSet.has(rel)) continue;
      const src = path.join(sourceDir, rel);
      if (fileExistsWithSize(src, file.size)) {
        const dest = path.join(stagingDir, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(src, dest);
      }
    }

    let transferred = 0;
    await runWithConcurrency(changed, DOWNLOAD_CONCURRENCY, async (file) => {
      const dest = path.join(stagingDir, file.path);
      await downloadTo(`${base}/web/files/${file.sha256}`, dest);
      if (sha256File(dest) !== file.sha256) {
        throw new Error(`文件校验失败: ${file.path}`);
      }
      transferred += file.size;
      options.onProgress?.({
        percent: total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : 100,
        transferred,
        total,
      });
    });

    if (!isUsableBuildDir(stagingDir, manifest.files)) {
      throw new Error('热更新文件不完整');
    }

    removeDirSafe(finalDir);
    fs.renameSync(stagingDir, finalDir);
    writeJsonAtomic(getActiveStatePath(), {
      buildId: manifest.buildId,
      version: manifest.version,
      files: manifest.files,
    });
    cleanupOldBuilds(manifest.buildId);
    console.log(`[WebPatch] 资源更新已就绪: ${manifest.version}（${(total / 1048576).toFixed(2)} MB）`);
    return { status: 'applied', version: manifest.version, transferred: total };
  } catch (err) {
    console.warn('[WebPatch] 应用热更新失败，继续使用当前版本:', (err as Error).message);
    removeDirSafe(stagingDir);
    return { status: 'none', version: manifest.version };
  }
}
