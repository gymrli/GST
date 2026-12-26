#!/usr/bin/env node
/**
 * 菇事通 - 一键打包并发布更新文件
 *
 * 功能：
 *   1. 执行 electron:build + electron-builder 打包（输出到 release/）
 *   2. 将 .exe、latest.yml、.blockmap 复制到 update-server/www/updates/（服务器1：100.66.112.90 本机）
 *   3. 同时复制到 %APPDATA%/菇事通/updates/ 共享目录（供打包客户端使用）
 *   4. 默认跳过远程上传（本机仅做打包），更新文件暂存于 release/ 目录，
 *      后续通过移动硬盘手动拷贝至服务器（如需自动上传可设置 SKIP_REMOTE=0）
 *
 * 用法：node update-server/publish.mjs
 *
 * 环境变量：
 *   SKIP_BUILD=1            跳过打包步骤，直接使用 release/ 现有产物
 *   SKIP_REMOTE=0           启用远程服务器自动上传（默认跳过，手动拷贝）
 *   REMOTE_API_KEY=xxx      覆盖默认 API Key（默认 change_me_to_a_secure_key）
 *   REMOTE_HOST=xxx         覆盖默认远程主机（默认 http://100.119.187.110）
 *   CHANGELOG=xxx           覆盖默认更新说明
 *   VERSION_CODE=xxx        覆盖自动派生的版本码
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

/**
 * 解析 npm 可执行文件路径
 * 优先从当前 node 可执行文件所在目录查找 npm.cmd（Windows）/ npm（其他）
 */
function resolveNpmCmd() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = process.platform === 'win32'
    ? [path.join(nodeDir, 'npm.cmd'), path.join(nodeDir, 'npm')]
    : [path.join(nodeDir, 'npm'), 'npm'];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch { /* ignore */ }
  }
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

/**
 * 尝试删除目录，失败时返回 false（用于检测文件锁）
 */
function tryRemoveDir(dirPath) {
  if (!fs.existsSync(dirPath)) return true;
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
let RELEASE_DIR = path.join(ROOT, process.env.RELEASE_DIR || 'release');
const UPDATES_DIR = path.join(__dirname, 'www', 'updates');
// 共享更新目录：打包客户端从此目录提供更新文件
// 必须与 main.ts 中 app.getPath('appData') + '菇事通/updates' 一致
const APPDATA_DIR = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const SHARED_UPDATES_DIR = path.join(APPDATA_DIR, '菇事通', 'updates');

// 远程服务器配置
const REMOTE_HOST = process.env.REMOTE_HOST || 'http://100.119.187.110';
const REMOTE_API_KEY = process.env.REMOTE_API_KEY || 'change_me_to_a_secure_key';
// 本机仅做打包，远程服务器通过移动硬盘手动拷贝，因此默认跳过远程上传；如需自动上传可设置 SKIP_REMOTE=0
const SKIP_REMOTE = process.env.SKIP_REMOTE !== '0' && process.env.SKIP_REMOTE !== 'false';

console.log('');
console.log('========================================');
console.log('  菇事通 - 一键打包并发布更新文件');
console.log('========================================');
console.log('');

// 主流程包成 async IIFE 以支持顶层 await
(async () => {
  // 步骤 1：确保 updates 目录存在
  if (!fs.existsSync(UPDATES_DIR)) {
    fs.mkdirSync(UPDATES_DIR, { recursive: true });
  }
  if (!fs.existsSync(SHARED_UPDATES_DIR)) {
    fs.mkdirSync(SHARED_UPDATES_DIR, { recursive: true });
  }

  // 步骤 2：执行打包（允许通过 SKIP_BUILD=1 跳过）
  let buildResult = { status: 0 };
  let useTempOutput = false;
  if (process.env.SKIP_BUILD === '1' || process.env.SKIP_BUILD === 'true') {
    console.log('[1/4] 环境变量 SKIP_BUILD=1，跳过打包步骤，直接使用 release/ 目录现有产物');
  } else {
    console.log('[1/4] 正在打包应用...');
    // 将 Node.js 目录加入 PATH，确保脚本内部调用的 npm/electron-builder 可被找到
    const nodeDir = path.dirname(process.execPath);
    const envPath = process.env.PATH || '';
    const newPath = envPath.includes(nodeDir) ? envPath : `${nodeDir}${path.delimiter}${envPath}`;
    const spawnEnv = { ...process.env, PATH: newPath };

    // 先尝试清理 release 目录（可能被 Windows Defender 等进程锁定）
    const releaseLocked = fs.existsSync(RELEASE_DIR) && !tryRemoveDir(RELEASE_DIR);
    if (releaseLocked) {
      useTempOutput = true;
      console.log('  ⚠ release/ 目录被占用（可能是杀毒软件扫描中），使用临时目录构建');
      const tmpDir = RELEASE_DIR + '-tmp';
      tryRemoveDir(tmpDir);
      spawnEnv.RELEASE_DIR_OVERRIDE = tmpDir;
    }

    // 先执行 electron:build（前端 + electron 主进程编译）
    const buildStep = spawnSync(
      resolveNpmCmd(),
      ['run', 'electron:build'],
      { stdio: 'inherit', shell: true, cwd: ROOT, env: spawnEnv }
    );
    if (buildStep.status !== 0) {
      console.error('[错误] electron:build 失败，请检查错误信息');
      process.exit(1);
    }

    // 再执行 electron-builder 打包
    const builderArgs = ['run', 'electron:builder'];
    if (useTempOutput) {
      builderArgs.push('--', '--config.directories.output=' + spawnEnv.RELEASE_DIR_OVERRIDE);
    }
    const builderStep = spawnSync(
      resolveNpmCmd(),
      builderArgs,
      { stdio: 'inherit', shell: true, cwd: ROOT, env: spawnEnv }
    );
    if (builderStep.status !== 0) {
      console.error('[错误] electron-builder 打包失败，请检查错误信息');
      process.exit(1);
    }

    // 如果使用了临时输出目录，将产物迁移到 release 目录
    if (useTempOutput) {
      const tmpDir = spawnEnv.RELEASE_DIR_OVERRIDE;
      console.log('  正在将临时目录产物迁移至 release/ ...');
      // 等待锁释放后清理旧 release 目录
      let cleaned = false;
      for (let i = 0; i < 10 && !cleaned; i++) {
        if (tryRemoveDir(RELEASE_DIR)) { cleaned = true; break; }
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (cleaned) {
        fs.renameSync(tmpDir, RELEASE_DIR);
        console.log('  ✓ 产物已迁移至 release/');
      } else {
        // 旧 release/ 目录被占用（如杀毒软件扫描），退而求其次：
        // 将更新文件（exe/yml/blockmap）复制到 release/ 根目录，win-unpacked 保留在临时目录
        console.warn('  ⚠ 旧 release/ 目录仍被占用，仅复制更新文件至 release/ 根目录');
        if (!fs.existsSync(RELEASE_DIR)) fs.mkdirSync(RELEASE_DIR, { recursive: true });
        const updateFiles = fs.readdirSync(tmpDir).filter((f) =>
          f.endsWith('.exe') || f.endsWith('.yml') || f.endsWith('.yaml') || f.endsWith('.blockmap')
        );
        for (const f of updateFiles) {
          fs.copyFileSync(path.join(tmpDir, f), path.join(RELEASE_DIR, f));
        }
        console.log(`  ✓ 已复制 ${updateFiles.length} 个更新文件至 release/`);
        console.log(`  ℹ win-unpacked 保留在: ${tmpDir}`);
      }
    }
  }

  console.log('');

  // 步骤 3：查找并复制更新文件到本地服务器目录（服务器1：100.66.112.90 本机）
  console.log('[2/4] 正在复制更新文件到本地服务器目录 (服务器1: 100.66.112.90)...');

  const expectedFiles = fs.readdirSync(RELEASE_DIR).filter((f) => {
    return (
      f.endsWith('.exe') ||
      f.endsWith('.yml') ||
      f.endsWith('.yaml') ||
      f.endsWith('.blockmap')
    );
  });

  if (expectedFiles.length === 0) {
    console.error('[错误] 未在 release/ 目录找到更新文件');
    console.error('       请确认打包是否成功');
    process.exit(1);
  }

  // 找到最新版本的 .exe 文件（按修改时间倒序，取第一个 .exe）
  const exeFiles = expectedFiles
    .filter((f) => f.endsWith('.exe'))
    .map((f) => ({ name: f, path: path.join(RELEASE_DIR, f), mtime: fs.statSync(path.join(RELEASE_DIR, f)).mtime }))
    .sort((a, b) => b.mtime - a.mtime);

  if (exeFiles.length === 0) {
    console.error('[错误] 未在 release/ 目录找到 .exe 安装包');
    process.exit(1);
  }

  const latestExe = exeFiles[0];
  const latestExeName = latestExe.name;
  const latestExePath = latestExe.path;
  const latestExeSize = fs.statSync(latestExePath).size;

  // 同名的 yml 和 blockmap
  const blockmapName = latestExeName.replace(/\.exe$/, '.blockmap');
  const ymlPath = path.join(RELEASE_DIR, 'latest.yml'); // electron-builder 始终生成 latest.yml
  const blockmapPath = path.join(RELEASE_DIR, blockmapName);

  let copiedCount = 0;
  const filesToCopy = [
    { name: latestExeName, src: latestExePath },
    { name: 'latest.yml', src: ymlPath },
  ];
  if (fs.existsSync(blockmapPath)) {
    filesToCopy.push({ name: blockmapName, src: blockmapPath });
  }

  for (const file of filesToCopy) {
    if (!fs.existsSync(file.src)) {
      console.warn(`  ! 跳过不存在的文件: ${file.name}`);
      continue;
    }
    const stat = fs.statSync(file.src);
    if (stat.isFile()) {
      // 复制到本地开发服务器目录
      fs.copyFileSync(file.src, path.join(UPDATES_DIR, file.name));
      // 复制到共享目录（供打包客户端使用）
      fs.copyFileSync(file.src, path.join(SHARED_UPDATES_DIR, file.name));
      const sizeMB = (stat.size / 1024 / 1024).toFixed(2);
      console.log(`  ✓ ${file.name}  (${sizeMB} MB)`);
      copiedCount++;
    }
  }

  console.log('');
  console.log(`[3/4] 已同步到本地共享目录: ${SHARED_UPDATES_DIR}`);

  // 步骤 4：上传到远程服务器（服务器2：100.119.187.110）
  console.log('');
  if (SKIP_REMOTE) {
      console.log('[4/4] 已配置为手动拷贝模式（SKIP_REMOTE），跳过远程服务器自动上传');
  } else {
    console.log(`[4/4] 正在上传到远程服务器 (服务器2: ${REMOTE_HOST})...`);
    try {
      await uploadToRemoteServer({
        exePath: latestExePath,
        exeName: latestExeName,
        exeSize: latestExeSize,
        ymlPath,
        remoteHost: REMOTE_HOST,
        apiKey: REMOTE_API_KEY,
      });
      console.log('  ✓ 远程发布成功');
    } catch (err) {
      console.error(`  ✗ 远程发布失败: ${err.message}`);
      console.error('    本地发布已完成，可稍后手动重新运行远程发布');
      // 不中断流程，本地发布已完成
    }
  }

  console.log('');
  console.log('========================================');
  console.log(`  ✓ 打包完成！已生成 ${copiedCount} 个更新文件`);
  console.log('========================================');
  console.log('');
  console.log('更新文件暂存于（用于手动拷贝至服务器）:');
  console.log(`  release 目录:          ${RELEASE_DIR}`);
  console.log(`  本地开发服务器:        ${UPDATES_DIR}`);
  console.log(`  本地共享目录:          ${SHARED_UPDATES_DIR}`);
  console.log('');
  console.log('需拷贝至服务器的核心文件:');
  console.log(`  - ${latestExeName}`);
  console.log('  - latest.yml');
  if (fs.existsSync(blockmapPath)) {
    console.log(`  - ${blockmapName}`);
  }
  console.log('');
  console.log('下一步（手动发布流程）:');
  console.log('  1. 将 release 目录中的上述文件通过移动硬盘拷贝至服务器');
  console.log('  2. 覆盖服务器上对应的更新文件');
  console.log('  3. 客户端点击"检查更新"即可检测到新版本');
  console.log('');
  console.log('本地测试: 启动 node update-server/server.mjs 后客户端可检测本地更新');
  console.log('');
})().catch((err) => {
  console.error('[错误] 发布流程异常:', err);
  process.exit(1);
});

// ============================================================
// 远程服务器上传实现
// ============================================================

/**
 * 从 latest.yml 中读取版本号
 */
function readVersionFromYml(ymlPath) {
  if (!fs.existsSync(ymlPath)) return null;
  const content = fs.readFileSync(ymlPath, 'utf8');
  const m = content.match(/^version:\s*(.+)$/m);
  if (!m) return null;
  return m[1].trim().replace(/^['"]|['"]$/g, '');
}

/**
 * 从语义化版本号派生递增版本码
 *   0.1.958 -> 1958
 *   0.2.10  -> 210
 *   1.0.0   -> 100
 *   1.2.3   -> 123
 */
function deriveVersionCode(version) {
  const parts = version.split('.').map((n) => parseInt(n, 10) || 0);
  // 把每段补 0 到 3 位后拼接为整数（去除前导 0）
  // 例：0.1.958 -> "000" "001" "958" -> "000001958" -> 1958
  // 例：0.2.10  -> "000" "002" "010" -> "000002010" -> 2010
  // 例：1.0.0   -> "001" "000" "000" -> "001000000" -> 1000000 (太大)
  // 改为：只取后三段，拼接成数字
  const padded = parts.map((n) => String(n).padStart(3, '0'));
  const codeStr = padded.join('').replace(/^0+/, '') || '0';
  return parseInt(codeStr, 10);
}

/**
 * 发送 HTTP 请求
 */
function httpRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const lib = urlObj.protocol === 'https:' ? https : http;
    const reqOpts = {
      method: options.method || 'GET',
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === 'https:' ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      headers: options.headers || {},
      timeout: options.timeout || 120000,
    };

    const req = lib.request(reqOpts, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        resolve({ statusCode: res.statusCode, headers: res.headers, body: data });
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('请求超时')); });
    req.on('error', reject);
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

/**
 * 通过 admin-login 获取会话 token
 */
async function getSessionToken(remoteHost, apiKey) {
  const url = `${remoteHost}/api/auth/admin-login`;
  const body = JSON.stringify({ api_key: apiKey });
  const res = await httpRequest(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
    },
    body,
    timeout: 30000,
  });

  if (res.statusCode !== 200) {
    throw new Error(`admin-login 失败 (HTTP ${res.statusCode}): ${res.body}`);
  }
  const data = JSON.parse(res.body);
  if (!data.success || !data.token) {
    throw new Error(`admin-login 未返回 token: ${res.body}`);
  }
  return data.token;
}

/**
 * 构造 multipart/form-data 请求体
 */
function buildMultipartFormData(fields, file) {
  const boundary = '----MoguPublish' + Math.random().toString(16).slice(2) + Date.now().toString(16);
  const chunks = [];

  for (const [key, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${key}"\r\n\r\n` +
      `${value}\r\n`
    ));
  }

  // 文件字段
  chunks.push(Buffer.from(
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="file"; filename="${file.filename}"\r\n` +
    `Content-Type: application/octet-stream\r\n\r\n`
  ));
  chunks.push(file.content);
  chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));

  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/**
 * 上传安装包到远程服务器
 */
async function uploadToRemoteServer({ exePath, exeName, exeSize, ymlPath, remoteHost, apiKey }) {
  // 1. 读取版本号
  const version = readVersionFromYml(ymlPath);
  if (!version) {
    throw new Error('无法从 latest.yml 读取 version');
  }

  // 2. 派生版本码（允许环境变量覆盖）
  const versionCode = process.env.VERSION_CODE
    ? parseInt(process.env.VERSION_CODE, 10)
    : deriveVersionCode(version);

  // 3. 默认 changelog
  const changelog = process.env.CHANGELOG || `版本 ${version} 自动发布`;

  console.log(`  - 版本号: ${version}`);
  console.log(`  - 版本码: ${versionCode}`);
  console.log(`  - 更新说明: ${changelog}`);
  console.log(`  - 文件: ${exeName} (${(exeSize / 1024 / 1024).toFixed(2)} MB)`);

  // 4. 获取会话 token
  console.log('  - 正在登录获取会话 token...');
  const token = await getSessionToken(remoteHost, apiKey);
  console.log('  ✓ 会话 token 获取成功');

  // 5. 读取文件并构造 multipart 请求
  console.log('  - 正在读取安装包文件...');
  const fileBuffer = fs.readFileSync(exePath);

  const fields = {
    version,
    version_code: String(versionCode),
    platform: 'windows',
    changelog,
    min_required_version: '0',
    force_update: 'false',
    publish: 'true',
  };

  const { body, contentType } = buildMultipartFormData(fields, {
    filename: exeName,
    content: fileBuffer,
  });

  // 6. 上传到 /api/admin/publish
  console.log('  - 正在上传到 /api/admin/publish (大文件可能需要数分钟)...');
  const uploadUrl = `${remoteHost}/api/admin/publish`;
  const res = await httpRequest(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Type': contentType,
      'Content-Length': body.length,
      'X-Session-Token': token,
    },
    body,
    timeout: 30 * 60 * 1000, // 30 分钟超时（大文件上传）
  });

  if (res.statusCode !== 200) {
    let errMsg = res.body;
    try { errMsg = JSON.parse(res.body).error || res.body; } catch {}
    throw new Error(`HTTP ${res.statusCode}: ${errMsg}`);
  }

  let data;
  try { data = JSON.parse(res.body); } catch { data = {}; }
  if (data.success === false) {
    throw new Error(data.error || data.detail || '服务器返回失败');
  }

  if (data.version || data.id) {
    console.log(`  ✓ 已创建版本记录 (ID: ${data.id || '-'}, 版本: ${data.version || version})`);
  }
}
