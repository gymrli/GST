#!/usr/bin/env node
/**
 * 菇事通 - 一键版本迭代 / 打包 / 发布 / 部署
 *
 * 子命令：
 *   node scripts/release.mjs build    版本迭代（patch +1）+ 打包安装包到 release/
 *   node scripts/release.mjs publish  发布更新文件（exe/blockmap/latest.yml）到本地下载与更新目录
 *   node scripts/release.mjs cloud    直接上传安装包到云服务器（后端 /api/admin/publish，不走 OSS）
 *   node scripts/release.mjs deploy   部署网页端（dist → app-extracted → mogu + 补丁 + nginx reload）
 *   node scripts/release.mjs web      编译 + 部署 Web 前端（人工测试用，不打包 exe）
 *   node scripts/release.mjs all      依次执行 build → publish → cloud → deploy（不含 OSS）
 *
 * 可选环境变量 / 参数：
 *   --version x.y.z     指定版本号（默认 patch 自动 +1）
 *   --changelog "..."   cloud 发布时的更新说明（也可用环境变量 RELEASE_CHANGELOG）
 *   SKIP_BUMP=1         build 时不升版本，沿用 package.json 当前版本
 *   MOGU_CLOUD_API      云端地址，默认 https://liyuancan.cn
 *   MOGU_ADMIN_KEY      云端管理接口 Key（默认用内置的发布 Key）
 *
 * 产物与部署目标：
 *   release/菇事通V{x.y.z}.exe / .blockmap / latest.yml
 *   → D:/nginx/html/downloads/          （nginx /downloads/ 与 /updates/ 均指向此处）
 *   → update-server/www/updates/        （本地更新服务器兼容目录）
 *   → %APPDATA%/菇事通/updates/         （打包客户端共享更新目录）
 *   → D:/nginx/html/win-unpacked/resources/app-extracted/dist → D:/nginx/html/mogu（网页端）
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RELEASE_DIR = path.join(ROOT, 'release');
const DOWNLOADS_DIR = 'D:/nginx/html/downloads';
/** 管理门户 / 外部系统读取的版本摘要（每次 publish 覆盖写入，供 admin-portal 自动采集版本号） */
const MANIFEST_DIR = 'D:/nginx/html/manifest';
const EXTRACTED_DIST = 'D:/nginx/html/win-unpacked/resources/app-extracted/dist';
const UPDATES_STAGE_DIR = path.join(__dirname, '..', 'update-server', 'www', 'updates');
const APPDATA_DIR = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const SHARED_UPDATES_DIR = path.join(APPDATA_DIR, '菇事通', 'updates');
const DEPLOY_MOGU_PS1 = 'D:/app-server/deploy-mogu.ps1';
/** 人工测试通过标记文件（测试通过后放置，打包前强制校验） */
const TEST_GATE_FILE = 'D:/nginx/html/mogu/.test-passed';

const cmd = process.argv[2] || '';
const versionArgIdx = process.argv.indexOf('--version');
const explicitVersion = versionArgIdx !== -1 ? process.argv[versionArgIdx + 1] : null;
const changelogArgIdx = process.argv.indexOf('--changelog');
const explicitChangelog = changelogArgIdx !== -1 ? process.argv[changelogArgIdx + 1] : null;
/** 紧急旁路人工测试门禁（仅限紧急使用，会打印醒目 WARN） */
const skipTestGate = process.argv.includes('--skip-test-gate');

function log(step, msg) { console.log(`[${step}] ${msg}`); }
function ok(msg) { console.log(`  ✓ ${msg}`); }
function warn(msg) { console.log(`  ! ${msg}`); }
function die(msg) { console.error(`[错误] ${msg}`); process.exit(1); }

function readPkg() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
}
function writePkg(pkg) {
  fs.writeFileSync(path.join(ROOT, 'package.json'), JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

function resolveNpmCmd() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = process.platform === 'win32'
    ? [path.join(nodeDir, 'npm.cmd'), path.join(nodeDir, 'npm')]
    : [path.join(nodeDir, 'npm'), 'npm'];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

/** 解析 node_modules/.bin 下的可执行文件路径（跨平台） */
function resolveBinCmd(name) {
  const bin = process.platform === 'win32' ? `${name}.cmd` : name;
  return path.join(ROOT, 'node_modules', '.bin', bin);
}

/** 运行 node_modules/.bin 下的命令 */
function runBin(name, args) {
  const bin = resolveBinCmd(name);
  if (!fs.existsSync(bin)) die(`未找到 ${bin}，请先执行 npm install`);
  const r = spawnSync(bin, args, { stdio: 'inherit', shell: true, cwd: ROOT });
  if (r.status !== 0) die(`命令失败: ${name} ${args.join(' ')}`);
}

function runNpm(args) {
  const nodeDir = path.dirname(process.execPath);
  const envPath = process.env.PATH || '';
  const env = { ...process.env, PATH: envPath.includes(nodeDir) ? envPath : `${nodeDir}${path.delimiter}${envPath}` };
  const r = spawnSync(resolveNpmCmd(), args, { stdio: 'inherit', shell: true, cwd: ROOT, env });
  if (r.status !== 0) die(`命令失败: npm ${args.join(' ')}`);
}

/** 版本迭代：patch +1 或使用指定版本 */
function bumpVersion() {
  const pkg = readPkg();
  let next;
  if (explicitVersion) {
    next = explicitVersion.replace(/^v/i, '');
  } else {
    const parts = pkg.version.split('.').map((n) => parseInt(n, 10) || 0);
    parts[2] += 1;
    next = parts.join('.');
  }
  pkg.version = next;
  writePkg(pkg);
  ok(`版本迭代：${next}（已写入 package.json）`);
  return next;
}

/** 复制文件（目标目录自动创建），返回是否复制 */
function copyTo(srcFile, destDir, name) {
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
  fs.copyFileSync(srcFile, path.join(destDir, name));
}

// ============================================================
// 人工测试门禁：打包前检查 D:/nginx/html/mogu/.test-passed
// ============================================================

/**
 * 校验人工测试通过标记。
 * 标记文件由测试人员在 Web 前端人工测试通过后放置（内容需包含本次版本号）。
 * @param version 当前版本号
 * @returns 是否通过（未通过且未旁路时直接终止进程）
 */
function checkTestGate(version) {
  if (skipTestGate) {
    warn('==============================================================');
    warn('  !! 已使用 --skip-test-gate 旁路人工测试门禁（仅限紧急使用） !!');
    warn('==============================================================');
    return;
  }
  if (!fs.existsSync(TEST_GATE_FILE)) {
    die([
      `人工测试门禁未通过：未找到标记文件 ${TEST_GATE_FILE}`,
      '发布流程：1) npm run deploy:web 部署 Web 前端 → 2) 人工测试通过 → 3) 在上述路径放置含版本号的 .test-passed 文件 → 4) 重新执行打包',
      '紧急旁路：追加参数 --skip-test-gate（仅限紧急使用）',
    ].join('\n       '));
  }
  const content = fs.readFileSync(TEST_GATE_FILE, 'utf8');
  if (!content.includes(version)) {
    die(`人工测试门禁未通过：${TEST_GATE_FILE} 内容不含当前版本号 ${version}，请先完成 Web 前端人工测试后更新标记文件（紧急旁路：--skip-test-gate）`);
  }
  ok(`人工测试门禁通过（${TEST_GATE_FILE}，版本 ${version}）`);
}

// ============================================================
// build — 版本迭代 + 打包
// ============================================================
async function doBuild() {
  console.log('');
  console.log('========================================');
  console.log('  一键打包（版本迭代 + electron-builder）');
  console.log('========================================');

  let version;
  if (process.env.SKIP_BUMP === '1') {
    version = readPkg().version;
    ok(`SKIP_BUMP=1，沿用当前版本 ${version}`);
  } else {
    console.log('[1/4] 版本迭代...');
    version = bumpVersion();
  }

  console.log('[2/5] 类型检查（tsc -p tsconfig.app.json）...');
  runNpm(['run', 'typecheck']);

  console.log('[3/5] 构建前端 + Electron 主进程（vite + tsc）...');
  runNpm(['run', 'electron:build']);

  console.log('[4/5] 人工测试门禁校验...');
  checkTestGate(version);

  console.log('[5/5] electron-builder 打包安装包（约 5-15 分钟）...');
  runNpm(['run', 'electron:builder']);

  let exe = path.join(RELEASE_DIR, `MushroomTool-V${version}.exe`);
  if (!fs.existsSync(exe)) {
    // 兜底：取 release 里最新的 exe
    const exes = fs.existsSync(RELEASE_DIR)
      ? fs.readdirSync(RELEASE_DIR).filter((f) => f.endsWith('.exe'))
          .map((f) => ({ f, m: fs.statSync(path.join(RELEASE_DIR, f)).mtime }))
          .sort((a, b) => b.m - a.m)
      : [];
    if (!exes.length) die('release/ 中未找到安装包');
    exe = path.join(RELEASE_DIR, exes[0].f);
    warn(`未找到预期的 MushroomTool-V${version}.exe，使用最新产物 ${exes[0].f}`);
  }
  ok(`打包完成：${exe} (${(fs.statSync(exe).size / 1024 / 1024).toFixed(1)} MB)`);
  return version;
}

// ============================================================
// publish — 发布更新文件
// ============================================================

/** 列出目录下所有文件的相对路径（统一用 / 分隔） */
function listFilesRel(dir, prefix = '') {
  const result = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      result.push(...listFilesRel(path.join(dir, entry.name), rel));
    } else if (entry.isFile()) {
      result.push(rel);
    }
  }
  return result;
}

/**
 * 与 electron/webPatch.ts 的 computeMainHash 保持一致：
 * electron-dist 下所有 .js 的聚合哈希，用于判断主进程代码是否也变了。
 */
function hashElectronDist() {
  const dir = path.join(ROOT, 'electron-dist');
  if (!fs.existsSync(dir)) {
    warn('electron-dist 不存在，热更新清单的 mainHash 置空（客户端将跳过热更新）');
    return '';
  }
  const names = fs.readdirSync(dir).filter((name) => name.endsWith('.js')).sort();
  const hash = crypto.createHash('sha256');
  for (const name of names) {
    hash.update(name);
    hash.update('\0');
    hash.update(fs.readFileSync(path.join(dir, name)));
    hash.update('\n');
  }
  return hash.digest('hex');
}

/**
 * 发布网页资源热更新：
 *   dist 每个文件按 sha256 内容寻址存到 /updates/web/files/<sha256>（未变化的文件不重复上传）
 *   清单 /updates/web/latest.json 记录 版本 / buildId / mainHash / 文件表
 */
function publishWebPatch(version) {
  const distDir = path.join(ROOT, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    warn('dist/index.html 不存在，跳过网页资源热更新发布');
    return;
  }
  const webRoot = path.join(DOWNLOADS_DIR, 'web');
  const filesDir = path.join(webRoot, 'files');
  fs.mkdirSync(filesDir, { recursive: true });

  const files = [];
  let uploaded = 0;
  let totalBytes = 0;
  for (const rel of listFilesRel(distDir).sort()) {
    const src = path.join(distDir, rel);
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex');
    const size = fs.statSync(src).size;
    totalBytes += size;
    const dest = path.join(filesDir, sha256);
    if (!fs.existsSync(dest)) {
      fs.copyFileSync(src, dest);
      uploaded++;
    }
    files.push({ path: rel, size, sha256 });
  }

  const buildId = crypto
    .createHash('sha256')
    .update(files.map((f) => `${f.path}:${f.sha256}`).join('\n'))
    .digest('hex')
    .slice(0, 32);

  const manifest = {
    version,
    buildId,
    mainHash: hashElectronDist(),
    generatedAt: new Date().toISOString(),
    files,
  };
  fs.writeFileSync(path.join(webRoot, 'latest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  ok(`网页资源热更新清单已发布：${files.length} 个文件（新增 ${uploaded} 个，共 ${(totalBytes / 1024 / 1024).toFixed(1)} MB）`);
  console.log(`    buildId: ${buildId}`);
}

async function doPublish() {
  console.log('');
  console.log('========================================');
  console.log('  一键发布（更新文件 → 下载/更新目录）');
  console.log('========================================');

  const pkg = readPkg();
  const version = pkg.version;
  const exeName = `MushroomTool-V${version}.exe`;
  const expectedExePath = path.join(RELEASE_DIR, exeName);
  const ymlPath = path.join(RELEASE_DIR, 'latest.yml');

  // release 里最新的 exe（兜底用）：artifactName 与实际产物不一致时，以磁盘上的真实文件为准
  const exes = fs.existsSync(RELEASE_DIR)
    ? fs.readdirSync(RELEASE_DIR).filter((f) => f.endsWith('.exe'))
        .map((f) => ({ f, m: fs.statSync(path.join(RELEASE_DIR, f)).mtime }))
        .sort((a, b) => b.m - a.m)
    : [];

  if (!fs.existsSync(expectedExePath) && !exes.length) {
    die('release/ 中没有安装包，请先执行 一键打包');
  }
  const exePath = fs.existsSync(expectedExePath)
    ? expectedExePath
    : path.join(RELEASE_DIR, exes[0].f);
  if (exePath !== expectedExePath) {
    warn(`release/ 中未找到 ${exeName}，改用最新产物 ${path.basename(exePath)}（版本 ${version} 可能未重新打包）`);
  }

  // 兜底时 exe / blockmap 都按实际产物文件名取，避免指向不存在的旧命名文件
  const actualExeName = path.basename(exePath);
  const blockmapPath = path.join(RELEASE_DIR, actualExeName + '.blockmap');

  // 一致性自检：latest.yml 的 path 必须与实际安装包同名，否则客户端更新会 404
  if (fs.existsSync(ymlPath)) {
    const ymlPathName = (/^path:\s*['"]?([^'"\r\n]+)['"]?\s*$/m.exec(fs.readFileSync(ymlPath, 'utf8')) || [])[1];
    if (ymlPathName && ymlPathName.trim() !== actualExeName) {
      warn(`latest.yml 指向 ${ymlPathName.trim()}，与实际安装包 ${actualExeName} 不一致，请重新打包后再发布`);
    }
  }

  const targets = [DOWNLOADS_DIR, UPDATES_STAGE_DIR, SHARED_UPDATES_DIR];
  const files = [
    { src: exePath, name: null },
    { src: ymlPath, name: 'latest.yml' },
    { src: blockmapPath, name: null },
  ].filter((f) => f.src && fs.existsSync(f.src));

  if (!files.length) die('没有可发布的文件（exe/yml/blockmap 均缺失）');
  const publishedExeName = path.basename(exePath);

  console.log(`[1/2] 发布版本 ${version}，共 ${files.length} 个文件 → ${targets.length} 个目录`);
  for (const file of files) {
    const name = file.name || path.basename(file.src);
    const sizeMB = (fs.statSync(file.src).size / 1024 / 1024).toFixed(1);
    for (const dir of targets) {
      copyTo(file.src, dir, name);
    }
    ok(`${name} (${sizeMB} MB)`);
  }

  console.log('[2/2] 验证线上可访问性...');
  try {
    const resp = await fetch('http://127.0.0.1/updates/latest.yml');
    const text = await resp.text();
    if (resp.ok && text.includes(`version: ${version}`)) {
      ok(`latest.yml 已上线（version: ${version}）`);
    } else {
      warn(`latest.yml 校验异常：HTTP ${resp.status}，内容是否含 version: ${version} = ${text.includes(`version: ${version}`)}`);
    }
  } catch (e) {
    warn(`本地验证失败（nginx 未运行？）：${e.message}`);
  }

  // 3/3 版本摘要：让管理门户（/admin-portal.html 的生产管理系统角标）等外部系统自动采集到版本号，
  // 不再依赖手工改 HTML 里的硬编码常量。
  try {
    const exeFile = files.find((f) => f.src && f.src.endsWith('.exe'));
    const exeSize = exeFile ? fs.statSync(exeFile.src).size : 0;
    const manifest = {
      version,
      exe: publishedExeName,
      size: exeSize,
      download_url: `/downloads/${encodeURIComponent(publishedExeName)}`,
      updated_at: new Date().toISOString(),
      // 兼容旧消费方读 platforms.windows.latest_version 的写法
      platforms: {
        windows: {
          latest_version: version,
          download_url: `/downloads/${encodeURIComponent(publishedExeName)}`,
          file_size: exeSize,
        },
      },
    };
    fs.mkdirSync(MANIFEST_DIR, { recursive: true });
    fs.writeFileSync(path.join(MANIFEST_DIR, 'latest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    ok(`manifest/latest.json 已更新（version: ${version}）`);
  } catch (e) {
    warn(`manifest/latest.json 写入失败：${e.message}`);
  }

  // 4/4 网页资源热更新：客户端只下载变化的 dist 文件
  try {
    publishWebPatch(version);
  } catch (e) {
    warn(`网页资源热更新发布失败：${e.message}`);
  }

  console.log('');
  console.log('  下载地址:');
  console.log(`    局域网: http://192.168.1.125/downloads/${publishedExeName}`);
  console.log(`    公网:   https://cqjxsc.tailf71302.ts.net/downloads/${publishedExeName}`);
  console.log('  客户端更新: 优先下载变化的网页资源（秒级，无需重装）；主进程变更时走 latest.yml + blockmap 增量');
}

// ============================================================
// oss — 发布安装包到阿里云 OSS（云端唯一分发链路）
// ============================================================
/**
 * 安装包不再放服务器磁盘：OSS bucket `mogu-cq-download`（成都，公共读）。
 * 服务器 nginx 对 /updates/*.exe 返回 302 跳到 OSS，下载流量不经过 ECS。
 *
 * 本地安装包用中文名（菇事通V{x}.exe，与 latest.yml / AGENTS 一致）；
 * OSS 上改用英文文件名（MushroomTool-V{x}.exe），避免中文被编码成 %E8%8F%87 后
 * 个别下载器出问题；因此 latest.yml 里的 path 要同步改写成英文名，否则 302 会 404。
 */
async function doOss() {
  console.log('');
  console.log('========================================');
  console.log('  发布安装包 → 阿里云 OSS');
  console.log('========================================');

  const { putObject, PUBLIC_BASE } = await import('./oss-publish.mjs');
  const pkg = readPkg();
  const version = pkg.version;
  const exeName = `MushroomTool-V${version}.exe`;
  const exePath = path.join(RELEASE_DIR, exeName);
  const blockmapPath = path.join(RELEASE_DIR, exeName + '.blockmap');

  if (!fs.existsSync(exePath)) die(`未找到 ${exeName}，请先执行 npm run electron:package`);

  const remoteExeName = `MushroomTool-V${version}.exe`;
  const remoteExe = `downloads/${remoteExeName}`;
  const remoteMap = `${remoteExe}.blockmap`;
  const sizeMB = (fs.statSync(exePath).size / 1024 / 1024).toFixed(1);

  console.log(`[1/3] 上传安装包 ${exeName}（${sizeMB} MB）→ ${remoteExe}`);
  const up = await putObject(exePath, remoteExe);
  ok(`exe 已上传（${(up.size / 1048576).toFixed(1)} MB）`);

  if (fs.existsSync(blockmapPath)) {
    console.log('[2/3] 上传 blockmap（增量更新用）');
    await putObject(blockmapPath, remoteMap);
    ok('blockmap 已上传');
  } else {
    warn('未找到 blockmap，客户端这次只能全量下载');
  }

  console.log('[3/3] 生成指向 OSS 英文文件名的 latest.yml');
  const ymlPath = path.join(RELEASE_DIR, 'latest.yml');
  let ossYmlPath = '';
  if (fs.existsSync(ymlPath)) {
    const rewritten = fs.readFileSync(ymlPath, 'utf8').split(exeName).join(remoteExeName);
    ossYmlPath = path.join(RELEASE_DIR, 'latest.yml.oss');
    fs.writeFileSync(ossYmlPath, rewritten, 'utf8');
    ok(`已改写 → ${ossYmlPath}`);
    console.log(rewritten.trim());
  } else {
    warn('release/latest.yml 不存在，跳过（请先打包）');
  }

  console.log('');
  console.log('  公网下载地址:');
  console.log(`    ${PUBLIC_BASE}/${remoteExe}`);
  console.log('');
  console.log('  ⚠️ 还差两步（需要服务器权限，脚本不自动做）：');
  console.log('     1. 把 latest.yml.oss 覆盖到服务器 /opt/nginx/html/updates/latest.yml');
  console.log(`     2. app_versions 插入 version_code=${toVersionCode(version)}（is_published=1）`);
}

// ============================================================
// cloud — 直接上传安装包到云服务器（后端 /api/admin/publish，不走 OSS）
// ============================================================
/**
 * 2026-12-23 用户要求：不使用 OSS 上传，安装包直接上传到云服务器。
 * 走云端后端的发布接口（POST /api/admin/publish，multipart 单文件），
 * 服务端负责落盘、写 app_versions、生成 latest.yml 与 manifest。
 * 注意：云端 nginx 单次请求体上限（client_max_body_size）要大于安装包体积，
 *      否则接口会返回 413（需在服务器上执行 scripts/patch-cloud-upload-gate.sh）。
 */
const CLOUD_API_BASE = (process.env.MOGU_CLOUD_API || 'https://liyuancan.cn').replace(/\/+$/, '');
const CLOUD_ADMIN_KEYS = [
  process.env.MOGU_ADMIN_KEY,
  'tskey-api-k1wKs6viin11CNTRL-G8wyYHVF9FHCfbNh3pavEHtFS7R7GqV1',
  '9fbc2326a4b23b9a6ef8aeb68b8d91c925cedfb885e3c48926e5b61eb871886a',
].filter(Boolean);

async function cloudFetch(url, init = {}) {
  let lastErr = null;
  for (const key of CLOUD_ADMIN_KEYS) {
    for (const h of ['x-api-key', 'x-app-key']) {
      try {
        const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), [h]: key } });
        if (res.status !== 401 && res.status !== 403) return res;
        lastErr = new Error(`云端发布接口鉴权失败 HTTP ${res.status}（${h}）`);
      } catch (e) {
        lastErr = e;
      }
    }
  }
  throw lastErr || new Error('云端发布接口鉴权失败');
}

async function doCloudPublish() {
  console.log('');
  console.log('========================================');
  console.log('  直接上传安装包 → 云服务器（不经 OSS）');
  console.log('========================================');

  const pkg = readPkg();
  const version = pkg.version;
  const code = String(toVersionCode(version));
  const exeName = `MushroomTool-V${version}.exe`;
  const exePath = path.join(RELEASE_DIR, exeName);
  if (!fs.existsSync(exePath)) {
    die(`未找到 ${exeName}，请先执行打包（node scripts/release.mjs build）`);
  }
  const exeSize = fs.statSync(exePath).size;
  const changelog = explicitChangelog
    || process.env.RELEASE_CHANGELOG
    || `菇事通 V${version} 更新`;

  // 版本号重复检查（不自动删除线上已有版本，避免误删）
  const listRes = await cloudFetch(`${CLOUD_API_BASE}/api/admin/versions?platform=windows&limit=100`);
  const listJson = await listRes.json();
  const versions = listJson.versions || listJson.data || [];
  const dup = versions.find((v) => String(v.version_code) === code);
  if (dup) {
    die(`云端已存在同版本记录（version_code=${code}，id=${dup.id}）；请先升版本号再上传`);
  }

  const buildForm = async () => {
    const fd = new FormData();
    const blob = await fs.openAsBlob(exePath);
    fd.set('file', blob, exeName);
    fd.set('version', version); // 必须是纯 semver，否则 electron-updater 无法解析 latest.yml
    fd.set('version_code', code);
    fd.set('changelog', changelog);
    fd.set('platform', 'windows');
    fd.set('publish', 'true');
    fd.set('force_update', 'false');
    fd.set('min_required_version', '0');
    return fd;
  };

  console.log(`[1/3] 上传 ${exeName}（${(exeSize / 1024 / 1024).toFixed(1)} MB，version_code=${code}）...`);
  const t0 = Date.now();
  let res;
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      res = await cloudFetch(`${CLOUD_API_BASE}/api/admin/publish`, {
        method: 'POST',
        body: await buildForm(),
      });
      break;
    } catch (e) {
      lastErr = e;
      warn(`上传失败（第 ${attempt} 次）：${e.message}`);
    }
  }
  if (!res) die(`上传失败：${lastErr ? lastErr.message : '未知错误'}`);
  const text = await res.text();
  if (res.status === 413) {
    die([
      `上传失败：HTTP 413 Request Entity Too Large（云服务器 nginx 上传门禁拦截）`,
      `请先在云服务器上放宽上传门禁（把 client_max_body_size 调到 300m 并 reload nginx）：`,
      `  bash scripts/patch-cloud-upload-gate.sh`,
      `（阿里云控制台「云助手」以 root 执行同一份脚本即可）`,
    ].join('\n       '));
  }
  if (res.status !== 200) {
    die(`上传失败 HTTP ${res.status}：${text.slice(0, 500)}`);
  }
  ok(`已上传到云服务器（耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s）`);

  console.log('[2/3] 校验云端版本清单...');
  try {
    const cu = await (await fetch(`${CLOUD_API_BASE}/api/check-update`)).json();
    ok(`check-update：${cu.latest_version}（code=${cu.version_code}）`);
    if (String(cu.version_code) !== code) warn(`check-update 版本码不是 ${code}，请检查云端记录`);
  } catch (e) {
    warn(`check-update 校验失败：${e.message}`);
  }
  try {
    const yml = await (await fetch(`${CLOUD_API_BASE}/updates/latest.yml`)).text();
    const ver = (yml.match(/^version:\s*(.+)$/m) || [])[1];
    ok(`latest.yml 版本：${String(ver).trim()}`);
  } catch (e) {
    warn(`latest.yml 校验失败：${e.message}`);
  }
  try {
    const mf = await (await fetch(`${CLOUD_API_BASE}/manifest/latest.json`)).json();
    ok(`manifest/latest.json 版本：${mf.version}`);
  } catch (e) {
    warn(`manifest 校验失败：${e.message}`);
  }

  console.log('[3/3] 提示');
  warn('网页端静态文件与网页热更新清单（dist / updates/web）本次脚本未上传，仍需 SSH 同步到服务器');
  console.log(`  云端安装包地址：${CLOUD_API_BASE}/updates/${exeName}`);
}

// ============================================================
// deploy — 部署网页端（mogu）
// ============================================================
async function doDeploy() {
  console.log('');
  console.log('========================================');
  console.log('  一键部署（网页端 mogu）');
  console.log('========================================');
  warn('注意：本命令只写本机 D:/nginx/html（迁移前的本机 nginx）。');
  warn('云端主站是 100.71.118.3 上的 /opt/nginx/html，需另行同步（OSS 或 rsync/ssh）。');

  const distClient = path.join(ROOT, 'dist');
  if (!fs.existsSync(path.join(distClient, 'index.html'))) {
    die('dist/index.html 不存在，请先执行 一键打包（或 npm run electron:build）');
  }

  // robocopy 用全路径：沙箱/精简环境下子进程 PATH 可能解析不到
  const ROBOCOPY = 'C:\\Windows\\System32\\robocopy.exe';
  const MOGU_DIR = 'D:/nginx/html/mogu';
  const runRobocopy = (src, dest, label) => {
    const r = spawnSync(ROBOCOPY, [src, dest, '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], { stdio: 'ignore' });
    if (r.error) die(`robocopy 执行失败（${label}）: ${r.error.message}`);
    if (r.status >= 8) die(`robocopy 失败（${label}，exit ${r.status}）`);
    ok(label);
  };

  console.log('[1/4] 同步 dist → app-extracted/dist ...');
  runRobocopy(distClient, EXTRACTED_DIST, 'dist 已同步到 app-extracted');

  console.log('[2/4] 镜像 app-extracted/dist → mogu ...');
  runRobocopy(EXTRACTED_DIST, MOGU_DIR, 'mogu 已镜像更新');

  console.log('[3/4] 执行部署脚本补丁（端口/SW/缓存 + nginx reload）...');
  const ps = spawnSync('powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', DEPLOY_MOGU_PS1, '-FrontendOnly', '-SkipSync'],
    { stdio: 'inherit', env: process.env });
  if (ps.status !== 0) die(`deploy-mogu.ps1 失败（exit ${ps.status}）`);

  console.log('[4/4] 验证线上页面...');
  try {
    const resp = await fetch('http://127.0.0.1/mogu/index.html');
    ok(resp.ok ? `mogu 网页端 HTTP ${resp.status}` : `mogu 异常 HTTP ${resp.status}`);
  } catch (e) {
    warn(`验证失败：${e.message}`);
  }
}

// ============================================================
// web — 编译 + 部署 Web 前端（不打包 exe），供人工测试
// ============================================================
async function doWeb() {
  console.log('');
  console.log('========================================');
  console.log('  Web 前端编译 + D 盘部署（人工测试用，不打包 exe）');
  console.log('========================================');

  console.log('[1/3] 类型检查（tsc）...');
  runNpm(['run', 'typecheck']);

  console.log('[2/3] 构建前端（vite build）...');
  runBin('vite', ['build']);

  console.log('[3/3] 部署到 D 盘 nginx ...');
  await doDeploy();

  const version = readPkg().version;
  const deployedAt = new Date().toLocaleString('zh-CN', { hour12: false });
  console.log('');
  console.log('========================================');
  console.log(`  ✓ Web 前端部署完成（版本 ${version}）`);
  console.log(`  部署时间：${deployedAt}`);
  console.log('  测试地址:');
  console.log('    本机:   http://127.0.0.1/mogu/index.html');
  console.log('    局域网: http://192.168.1.125/mogu/index.html');
  console.log('  人工测试通过后，请放置门禁标记文件:');
  console.log(`    ${TEST_GATE_FILE}（内容含版本号 ${version}）`);
  console.log('  测试清单参见 docs/release-checklist.md');
  console.log('========================================');
}

/** 版本号 → 整数 code（与 app_versions.version_code 约定一致：minor*1000 + patch） */
function toVersionCode(version) {
  const [major, minor, patch] = String(version).split('.').map((n) => parseInt(n, 10) || 0);
  return major * 1000000 + minor * 1000 + patch;
}

// ============================================================
// 主入口
// ============================================================
(async () => {
  switch (cmd) {
    case 'build':
      await doBuild();
      break;
    case 'publish':
      await doPublish();
      break;
    case 'oss':
      await doOss();
      break;
    case 'cloud':
      await doCloudPublish();
      break;
    case 'deploy':
      await doDeploy();
      break;
    case 'web':
      await doWeb();
      break;
    case 'all': {
      await doBuild();
      await doPublish();
      await doCloudPublish();
      await doDeploy();
      console.log('');
      console.log('========================================');
      console.log('  ✓ 全部完成：版本迭代 + 打包 + 本地发布 + 直传云服务器 + 本机网页端部署（未走 OSS）');
      console.log('========================================');
      break;
    }
    default:
      console.log('用法: node scripts/release.mjs <build|publish|cloud|oss|deploy|web|all> [--version x.y.z] [--changelog "..."] [--skip-test-gate]');
      process.exit(cmd ? 1 : 0);
  }
})().catch((e) => { console.error('[错误]', e); process.exit(1); });
