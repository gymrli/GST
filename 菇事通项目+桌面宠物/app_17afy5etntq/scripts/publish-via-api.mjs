/**
 * 菇事通 0.3.138 —— 通过云端 HTTP 发布接口完成发版（无需 SSH）
 *
 * 前置条件：服务器上 app-server 已能写 /opt/nginx/html 下的下载目录
 *          （用 scripts/fix-server-permissions.sh 一次性修复）。
 *
 * 做的事：
 *   1. 上传安装包到 /api/admin/publish（服务端自动落盘 + 写 app_versions + 生成 latest.yml + 更新 manifest）
 *   2. 若已存在同版本号记录，先删除旧记录再发布（保证幂等）
 *   3. 端到端校验：check-update / latest.yml / 安装包可下载 / blockmap / 热更新清单
 *
 * 用法：node scripts/publish-via-api.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PROJ = 'G:/工作台源码/菇事通项目+桌面宠物/app_17afy5etntq';
const API_BASE = 'https://liyuancan.cn';
const VER = '0.3.138';
const CODE = '3138';
const EXE_NAME = `MushroomTool-V${VER}.exe`;
const EXE_PATH = path.join(PROJ, 'release', EXE_NAME);
const CHANGELOG =
  '修复：鹿茸菇/双孢菇「耗材申购-物资库」输入延迟与打开卡顿。采购页不再连带读取约 9.7MB 全量考勤数据（此前产生最长 867ms 主线程阻塞）；' +
  '物资库表格行改为按行增量渲染，点选输入框不再整页重渲染。实测打开物资库 991ms→118ms、连续输入无长任务（原先 30 字符产生 4 个长任务共 234ms），' +
  '按键上屏 P95 由 74.9ms 降至 35.4ms。另：客户端 GPU 子进程沙箱兼容修复，避免在受限进程环境下启动即崩溃。';

const KEYS = [
  'tskey-api-k1wKs6viin11CNTRL-G8wyYHVF9FHCfbNh3pavEHtFS7R7GqV1',
  '9fbc2326a4b23b9a6ef8aeb68b8d91c925cedfb885e3c48926e5b61eb871886a',
];
const HEADERS = ['x-api-key', 'x-app-key'];

const log = (...a) => console.log(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function authedFetch(url, init = {}) {
  let lastErr = null;
  for (const key of KEYS) {
    for (const h of HEADERS) {
      try {
        const headers = { ...(init.headers || {}), [h]: key };
        const res = await fetch(url, { ...init, headers });
        if (res.status !== 401 && res.status !== 403) return res;
        lastErr = new Error(`鉴权失败 ${res.status} (${h})`);
      } catch (e) {
        lastErr = e;
      }
    }
  }
  throw lastErr || new Error('鉴权失败');
}

/** 计算本地 exe 哈希 */
function sha256File(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}

async function listVersions() {
  const res = await authedFetch(`${API_BASE}/api/admin/versions?platform=windows&limit=100`);
  const j = await res.json();
  return j.versions || j.data || [];
}

async function publish() {
  const stat = fs.statSync(EXE_PATH);
  const sha256 = sha256File(EXE_PATH);
  log(`安装包：${EXE_NAME}  ${stat.size} 字节  sha256=${sha256.slice(0, 16)}…`);

  // 幂等：若已存在同版本号记录，先删除（服务端会连带删掉旧文件）
  const versions = await listVersions();
  const dup = versions.find((v) => String(v.version_code) === CODE && v.platform === 'windows');
  if (dup) {
    log(`发现已存在版本号 ${CODE}（id=${dup.id}），先删除以保证幂等…`);
    const del = await authedFetch(`${API_BASE}/api/admin/versions/${dup.id}`, { method: 'DELETE' });
    log(`  删除结果：${del.status} ${(await del.text()).slice(0, 200)}`);
  }

  const fd = new FormData();
  const blob = await fs.openAsBlob(EXE_PATH);
  fd.set('file', blob, EXE_NAME);
  fd.set('version', VER); // 必须是纯 semver，否则 electron-updater 无法解析 latest.yml
  fd.set('version_code', CODE);
  fd.set('changelog', CHANGELOG);
  fd.set('platform', 'windows');
  fd.set('publish', 'true');
  fd.set('force_update', 'false');
  fd.set('min_required_version', '0');

  log('上传中（约 198MB，请稍候）…');
  const t0 = Date.now();
  const res = await authedFetch(`${API_BASE}/api/admin/publish`, { method: 'POST', body: fd });
  const text = await res.text();
  log(`发布接口返回 ${res.status}（耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s）`);
  log(text.slice(0, 600));
  if (res.status !== 200) throw new Error(`发布失败 HTTP ${res.status}`);
  return JSON.parse(text);
}

async function verify() {
  const checks = [];
  const ok = (name, pass, detail = '') => {
    checks.push({ name, pass, detail });
    log(`${pass ? '✔' : '✘'} ${name}${detail ? '  ' + detail : ''}`);
  };

  // 1) check-update
  const cu = await (await fetch(`${API_BASE}/api/check-update`)).json();
  ok('check-update 版本号', String(cu.version_code) === CODE, `version_code=${cu.version_code} latest=${cu.latest_version}`);
  ok('check-update 下载地址', String(cu.download_url || '').includes(EXE_NAME), String(cu.download_url));
  ok('check-update 文件大小', Number(cu.file_size) === fs.statSync(EXE_PATH).size, `${cu.file_size}`);

  // 2) latest.yml
  const ymlRes = await fetch(`${API_BASE}/updates/latest.yml`);
  const yml = await ymlRes.text();
  const ver = (yml.match(/^version:\s*(.+)$/m) || [])[1];
  const url = (yml.match(/^\s*-\s*url:\s*(.+)$/m) || [])[1];
  const sha512 = (yml.match(/^\s*sha512:\s*(.+)$/m) || [])[1];
  const size = Number((yml.match(/^size:\s*(\d+)$/m) || [])[1]);
  ok('latest.yml 可读', ymlRes.status === 200, `HTTP ${ymlRes.status}`);
  ok('latest.yml 版本', String(ver).trim() === VER, `version=${ver}`);
  ok('latest.yml 文件名', String(url).trim() === EXE_NAME, `url=${url}`);
  ok('latest.yml 大小', size === fs.statSync(EXE_PATH).size, `size=${size}`);
  const localSha512 = crypto.createHash('sha512').update(fs.readFileSync(EXE_PATH)).digest('base64');
  ok('latest.yml sha512 与本地一致', String(sha512).trim() === localSha512);

  // 3) 安装包可下载
  const head = await fetch(`${API_BASE}/updates/${EXE_NAME}`, { headers: { Range: 'bytes=0-1023' } });
  ok('安装包可下载', head.status === 206 || head.status === 200, `HTTP ${head.status}`);

  // 4) blockmap
  const bm = await fetch(`${API_BASE}/updates/${EXE_NAME}.blockmap`, { headers: { Range: 'bytes=0-255' } });
  ok('blockmap 可下载', bm.status === 206 || bm.status === 200, `HTTP ${bm.status}`);

  // 5) 网页热更新清单
  try {
    const wj = await (await fetch(`${API_BASE}/updates/web/latest.json`)).json();
    ok('热更新清单版本', String(wj.version) === VER, `version=${wj.version} buildId=${wj.buildId}`);
  } catch (e) {
    ok('热更新清单可读', false, e.message);
  }

  const failed = checks.filter((c) => !c.pass);
  log('');
  log(failed.length === 0 ? `全部 ${checks.length} 项校验通过 ✅` : `${failed.length}/${checks.length} 项校验失败 ❌`);
  return failed.length === 0;
}

(async () => {
  try {
    const r = await publish();
    log('');
    log('发布接口返回的下载地址：' + (r?.version?.download_url || '(无)'));
    log('');
    await sleep(1500);
    const allOk = await verify();
    process.exit(allOk ? 0 : 1);
  } catch (e) {
    console.error('发布失败：' + e.message);
    process.exit(2);
  }
})();
