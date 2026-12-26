/**
 * QA · 2026-11-24 阶段计件记录「本地存储配额」保护
 *
 * 报障：下载数据后计件记录缺失。
 *
 * 根因链：
 *   1. stage_piecework_records 已达 2.1M 字符（≈4.3MB），逼近 Chromium 单 origin 约 5MB 配额；
 *   2. 工资公式 v1→v2 迁移时把整份原记录备份到 stage_piecework_records_backup_wagev1，
 *      与主记录同等体积且**从不清理**，白占配额；
 *   3. `saveStagePieceworkRecordsV2` / 下载还原的 localStorage.setItem 都只 `catch { ignore }`，
 *      QuotaExceeded 被静默吞掉 → 表现就是「下载完成但计件记录没写进来」。
 *
 * 修复：启动/下载前释放迁移备份；写入失败先释放再重试；仍失败则广播事件 + 下载结果明确提示。
 *
 * 运行：node docs/qa-1124-piecework-storage-quota.cjs
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');

let pass = 0;
const fails = [];
function assertEq(id, desc, actual, expected) {
  try {
    assert.deepStrictEqual(actual, expected);
    pass += 1;
    console.log(`  ✓ ${id} ${desc}`);
  } catch (e) {
    fails.push(`${id} ${desc}\n    实际: ${JSON.stringify(actual)}\n    期望: ${JSON.stringify(expected)}`);
    console.log(`  ✗ ${id} ${desc}`);
  }
}
function assertTrue(id, desc, cond) {
  assertEq(id, desc, Boolean(cond), true);
}
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}
function bundleOne(rel, name) {
  const out = path.join(os.tmpdir(), `qa-1124q-${name}.cjs`);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, rel)],
    bundle: true,
    outfile: out,
    platform: 'node',
    format: 'cjs',
    alias: { '@': path.join(ROOT, 'src') },
    loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
    logLevel: 'error',
  });
  return require(out);
}

// ===== localStorage / window 桩：可切换「配额不足」模式 =====
const store = new Map();
let quotaLimit = Infinity;
function storageChars() {
  let n = 0;
  for (const [k, v] of store) n += k.length + String(v).length;
  return n;
}
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    const next = store.has(k) ? storageChars() - String(store.get(k)).length - k.length : storageChars();
    if (next + String(v).length > quotaLimit) {
      const err = new Error('QuotaExceededError: exceeded the quota.');
      err.name = 'QuotaExceededError';
      throw err;
    }
    store.set(k, String(v));
  },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const dispatched = [];
globalThis.CustomEvent = class {
  constructor(type, opts) { this.type = type; this.detail = opts && opts.detail; }
};
globalThis.window = {
  dispatchEvent: (e) => { dispatched.push(e); return true; },
  addEventListener: () => {},
  removeEventListener: () => {},
};

const SP = bundleOne('src/data/stagePiecework.ts', 'sp');

const MAIN_KEY = 'stage_piecework_records';      // 游客作用域下的真实 key
const BACKUP_KEY = 'stage_piecework_records_backup_wagev1';
const VERSION_KEY = 'stage_wage_formula_version';

function reset() {
  store.clear();
  quotaLimit = Infinity;
  dispatched.length = 0;
}

// ============ A. 释放迁移备份 ============
console.log('\n===== A. releaseStalePieceworkBackup =====');
{
  reset();
  store.set(VERSION_KEY, 'v2-recalc-1');
  store.set(BACKUP_KEY, 'x'.repeat(5000));
  const r = SP.releaseStalePieceworkBackup();
  assertEq('A1', '迁移标记存在 → 删除备份并返回释放量', [r.removed, r.freedChars], [true, 5000]);
  assertEq('A2', '备份键已从 localStorage 移除', store.has(BACKUP_KEY), false);
}
{
  reset();
  store.set(BACKUP_KEY, 'x'.repeat(5000));
  const r = SP.releaseStalePieceworkBackup();
  assertEq('A3', '未见迁移标记 → 不删（保留回退能力）',
    [r.removed, store.has(BACKUP_KEY)], [false, true]);
}
{
  reset();
  store.set(VERSION_KEY, 'v2-recalc-1');
  const r = SP.releaseStalePieceworkBackup();
  assertEq('A4', '无备份 → removed=false', r.removed, false);
}

// ============ B. 写入配额保护 ============
console.log('\n===== B. 写入失败不再静默 =====');
{
  reset();
  const recs = [{ id: 'a', name: '张三' }];
  SP.saveStagePieceworkRecordsV2(recs);
  assertEq('B1', '正常写入成功', JSON.parse(store.get(MAIN_KEY)), recs);
  assertEq('B2', '正常写入不广播错误', dispatched.length, 0);
}
{
  reset();
  // 占用 9000 字符，配额 10000；备份占 4000 → 主记录需要 3000，先失败再释放后成功
  store.set(VERSION_KEY, 'v2-recalc-1');
  store.set(BACKUP_KEY, 'b'.repeat(4000));
  quotaLimit = 10000;
  // 7020 字符 > 剩余空间（10000 - 4000 备份 - 键名），首次必失败；释放备份后才写得下
  const recs = [{ id: 'a', name: '张三', pad: 'p'.repeat(7000) }];
  SP.saveStagePieceworkRecordsV2(recs);
  const saved = store.get(MAIN_KEY);
  assertEq('B3', '配额不足时先释放迁移备份再重试成功',
    [!!saved, JSON.parse(saved || '[]').length], [true, 1]);
  assertEq('B4', '重试成功后不再广播错误', dispatched.length, 0);
  assertEq('B5', '备份已被释放', store.has(BACKUP_KEY), false);
}
{
  reset();
  quotaLimit = 100;   // 极小配额，怎么都写不下
  const recs = [{ id: 'a', name: '张三', pad: 'p'.repeat(500) }];
  SP.saveStagePieceworkRecordsV2(recs);
  assertEq('B6', '彻底写不下时不静默：广播错误事件',
    [dispatched.length, dispatched[0]?.type], [1, SP.PIECEWORK_STORAGE_ERROR_EVENT]);
  assertTrue('B7', '事件里带字符数，便于提示体积', (dispatched[0]?.detail?.chars || 0) > 500);
}
{
  reset();
  quotaLimit = 100;
  SP.saveStagePieceworkRecords([{ id: 'x', name: '李四', pad: 'p'.repeat(500) }]);
  assertEq('B8', '旧版 saveStagePieceworkRecords 同样受保护', dispatched.length, 1);
}

// ============ C. 占用诊断 ============
console.log('\n===== C. getPieceworkStorageUsage =====');
{
  reset();
  store.set(MAIN_KEY, 'a'.repeat(1000));
  store.set(BACKUP_KEY, 'b'.repeat(500));
  const u = SP.getPieceworkStorageUsage();
  assertEq('C1', '返回主记录/备份字符数', [u.chars, u.backupChars], [1000, 500]);
  assertEq('C2', '近似 MB 按 UTF-16 估算', u.approxMB, Number(((1000 * 2) / 1024 / 1024).toFixed(2)));
}

// ============ D. 下载链路接线 ============
console.log('\n===== D. 下载/启动接线 =====');
const backupSrc = read('src/services/userDataBackup.ts');
const idxSrc = read('src/index.tsx');
const layoutSrc = read('src/components/Layout.tsx');

assertTrue('D1', '下载还原写入失败 → 标记 quotaExceeded（不再吞异常）',
  backupSrc.includes('quotaExceeded: true'));
assertTrue('D2', '还原时先释放可回收备份再重试',
  backupSrc.includes('const freed = freeReclaimableLocalStorage();')
  && backupSrc.includes('localStorage.setItem(scopedKey, serialized);'));
assertTrue('D3', '下载开始前主动腾空间',
  backupSrc.includes('const freedChars = freeReclaimableLocalStorage();'));
assertTrue('D4', '下载结果明确提示未写入项',
  backupSrc.includes('本地存储空间不足，以下数据未能写入'));
assertTrue('D5', '可回收键清单含工资公式迁移备份',
  backupSrc.includes('stage_piecework_records_backup_wagev1')
  && backupSrc.includes('stage_wage_formula_version'));
assertTrue('D6', '启动时释放迁移备份', idxSrc.includes('releaseStalePieceworkBackup()'));
assertTrue('D7', 'Layout 监听写入失败并提示用户',
  layoutSrc.includes('PIECEWORK_STORAGE_ERROR_EVENT') && layoutSrc.includes('计件记录未能保存到本机'));
assertTrue('D8', '主记录写入已统一收口（两处 save 都走 writePieceworkRecords）',
  read('src/data/stagePiecework.ts').includes('writePieceworkRecords(records);')
  && !read('src/data/stagePiecework.ts').match(/setItem\(getUserScopedKey\(STAGE_PIECEWORK_RECORDS_KEY\)/));

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  console.log('\n失败明细：');
  fails.forEach(f => console.log(' - ' + f));
  process.exit(1);
}
