/**
 * QA 交叉验证：2026-09-29 离线门禁 + .mogubak 备份包 + 考勤性能优化
 *
 * esbuild buildSync 打包【真实实现】（mogubak / userDataBackup / authService /
 * userScopedStorage），仅对重依赖（IndexedDB / 网络 / Electron）做 stub，
 * 在 Node 中串行断言行为。Windows 下不调用 node_modules/.bin/esbuild。
 *
 * 覆盖：
 *   A. authService 会话语义（valid/expired/missing、过期不删会话、宽限期、logout 删除）
 *   B. userScopedStorage.readSessionUserId 新口径（过期会话仍归属用户）
 *   C. mogubak 回环 + 校验（manifest 字段/entries/hash、篡改检测、格式/版本中文错误）
 *   D. restoreBusinessPayload 语义（'all'/'current' 键、forceOverwrite、空快照保护、
 *      localStorage 作用域/raw 字符串、散写键清理、设置项不合并）
 *   E. buildAutoBackupBaseName 兜底备份命名
 */
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const { zipSync, unzipSync, strFromU8, strToU8 } = require('fflate');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(__dirname, '.qa-tmp-20260929-ob');
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name); }
}

// ============== stub 模块 ==============

const storageAdapterStub = `
// 单例：userDataBackup.cjs 与 mogubak.cjs 各内嵌一份本 stub，
// 必须共享同一个 Map（否则两边写入互相不可见，测试断言会读到错误实例）
globalThis.__qaStores = globalThis.__qaStores || new Map();
const __stores = globalThis.__qaStores;
function getStore(n){ if(!__stores.has(n)) __stores.set(n,new Map()); return __stores.get(n); }
exports.getStorageAdapter = () => ({
  init: async () => {},
  saveData: async (s,k,d) => { getStore(s).set(k, JSON.parse(JSON.stringify(d))); },
  loadData: async (s,k) => {
    const v = getStore(s).get(k);
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  },
  deleteData: async (s,k) => { getStore(s).delete(k); },
  saveBatch: async (s,m) => { for (const [k,v] of m) getStore(s).set(k, JSON.parse(JSON.stringify(v))); },
  loadAll: async (s) => new Map(getStore(s)),
});
exports.resetStorageAdapter = () => {};
`;

const stubs = {
  './clientIdentity': `exports.getClientId = () => 'qa-client-id';`,
  './serverApi': [
    `exports.getServerBaseUrl = () => 'http://qa-server:8000';`,
    `exports.fetchWithTimeout = async () => { throw new Error('qa-no-network'); };`,
    `exports.checkHealthWithCache = async () => false;`,
  ].join('\n'),
  './userStorageManager': `exports.handleUserSessionChanged = (id) => { globalThis.__qaLastSessionUserId = id; };`,
  './userSessionStore': `exports.notifyUserSessionChanged = () => { globalThis.__qaNotifyCount = (globalThis.__qaNotifyCount || 0) + 1; };`,
  './operationLog': `exports.getOfflineQueueSize = () => 0;`,
  './readonlyDataBridge': [
    `exports.fetchReadonlySnapshot = async () => ({ ok: false, failedKinds: [] });`,
    `exports.currentBridgeRole = () => null;`,
    `exports.formatFetchedAt = () => '';`,
  ].join('\n'),
  './storageAdapter': storageAdapterStub,
};

function stubPlugin() {
  return {
    name: 'qa-stub',
    setup(build) {
      build.onResolve({ filter: /^(\.\/|@shared\/)/ }, (args) => {
        if (stubs[args.path]) return { path: args.path, namespace: 'qa-stub' };
        if (args.path === './userDataBackup') return { path: path.join(TMP, 'userDataBackup.cjs') };
        if (args.path === './authService') return { path: path.join(TMP, 'authService.cjs') };
        if (args.path.startsWith('@shared/')) {
          const base = args.path.slice('@shared/'.length).replace(/\.(ts|js)$/, '');
          return { path: path.join(ROOT, 'shared', `${base}.ts`) };
        }
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: 'qa-stub' }, (args) => ({
        contents: stubs[args.path], loader: 'js',
      }));
    },
  };
}

async function bundle(entry, outfile) {
  // 注：esbuild 同步 API（buildSync）不支持 plugins，因此这里用异步 build
  await esbuild.build({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true, platform: 'node', format: 'cjs',
    outfile: path.join(TMP, outfile),
    plugins: [stubPlugin()],
    logLevel: 'silent',
  });
}

// ============== 测试环境 ==============

function makeLocalStorage() {
  const m = new Map();
  const ls = {
    removeCalls: 0,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => { ls.removeCalls++; m.delete(k); },
    key: (i) => Array.from(m.keys())[i] ?? null,
    get length() { return m.size; },
    _map: m,
  };
  return ls;
}

const DAY = 24 * 3600 * 1000;
function sessionJson(opts = {}) {
  const {
    id = 42, username = 'qauser', display_name = 'QA用户',
    expiresAt = new Date(Date.now() + 30 * DAY).toISOString(),
    source = 'remote', token = 'tok-1',
  } = opts;
  return JSON.stringify({
    user: { id, username, display_name, role: 'worker' },
    loginAt: new Date().toISOString(), token, expiresAt, source,
  });
}

function freshEnv({ session } = {}) {
  const ls = makeLocalStorage();
  if (session !== undefined) ls.setItem('mogu_user_session', session);
  globalThis.localStorage = ls;
  return ls;
}

function loadMods() {
  for (const k of Object.keys(require.cache)) delete require.cache[k];
  return {
    auth: require(path.join(TMP, 'authService.cjs')),
    udb: require(path.join(TMP, 'userDataBackup.cjs')),
    mogu: require(path.join(TMP, 'mogubak.cjs')),
    uss: require(path.join(TMP, 'userScopedStorage.cjs')),
  };
}

function expectThrow(fn, name, substr) {
  try {
    fn();
    check(`${name}（应抛错但未抛）`, false);
  } catch (e) {
    check(`${name}：${(e.message || '').slice(0, 60)}`, e.message.includes(substr));
  }
}

// ======================================================================
(async function main() {
  // 先打包真实实现（esbuild 同步 API 不支持 plugins，改用异步 build）
  await bundle('src/services/authService.ts', 'authService.cjs');
  await bundle('src/services/userDataBackup.ts', 'userDataBackup.cjs');
  await bundle('src/services/mogubak.ts', 'mogubak.cjs');
  await bundle('src/services/userScopedStorage.ts', 'userScopedStorage.cjs');

  // ============ A. authService 会话语义 ============
  console.log('\n=== A. authService 会话语义（过期不删会话 / 宽限期 / logout）===');
  {
    // A1. valid
    const ls = freshEnv({ session: sessionJson() });
    const { auth } = loadMods();
    check('valid：getCurrentUser 返回用户', auth.getCurrentUser()?.id === 42);
    check('valid：getSessionValidityState = valid', auth.getSessionValidityState() === 'valid');
    check('valid：getSessionToken 返回 token', auth.getSessionToken() === 'tok-1');

    // A2. expired（3 天前）→ 返回 null 但【会话仍在、零删除】
    const raw3d = sessionJson({ expiresAt: new Date(Date.now() - 3 * DAY).toISOString() });
    const ls2 = freshEnv({ session: raw3d });
    const m2 = loadMods();
    check('expired：getCurrentUser 返回 null', m2.auth.getCurrentUser() === null);
    check('expired：getSessionToken 返回 null', m2.auth.getSessionToken() === null);
    check('expired：getSessionValidityState = expired', m2.auth.getSessionValidityState() === 'expired');
    check('expired：readRawSession 仍可读到过期会话', m2.auth.readRawSession()?.user?.id === 42);
    check('expired：localStorage 会话原样保留（未被删除）',
      ls2.getItem('mogu_user_session') === raw3d);
    check('expired：全程零 removeItem 调用', ls2.removeCalls === 0);
    const expiredMs = m2.auth.getSessionExpiredMs();
    check('宽限判定：过期 3 天 < SESSION_GRACE_MS(7天)，getSessionExpiredMs 在 (0, 7d] 内',
      typeof expiredMs === 'number' && expiredMs > 0 && expiredMs <= m2.auth.SESSION_GRACE_MS);

    // A3. expired（8 天前）→ 超出宽限期
    freshEnv({ session: sessionJson({ expiresAt: new Date(Date.now() - 8 * DAY).toISOString() }) });
    const m3 = loadMods();
    check('宽限判定：过期 8 天 > SESSION_GRACE_MS',
      (m3.auth.getSessionExpiredMs() ?? 0) > m3.auth.SESSION_GRACE_MS);

    // A4. missing
    freshEnv({});
    const m4 = loadMods();
    check('missing：getCurrentUser = null 且 validity = missing',
      m4.auth.getCurrentUser() === null && m4.auth.getSessionValidityState() === 'missing');

    // A5. logout 删除会话（source=local 避免触发真实网络 fetch）
    const ls5 = freshEnv({ session: sessionJson({ source: 'local', token: '' }) });
    const m5 = loadMods();
    check('logout 前会话存在', ls5.getItem('mogu_user_session') !== null);
    m5.auth.logout();
    check('logout：会话被删除', ls5.getItem('mogu_user_session') === null);
  }

  // ============ B. userScopedStorage.readSessionUserId 新口径 ============
  console.log('\n=== B. userScopedStorage.readSessionUserId（过期会话仍归属用户）===');
  {
    freshEnv({ session: sessionJson({ expiresAt: new Date(Date.now() - 3 * DAY).toISOString() }) });
    const { uss } = loadMods();
    check('过期会话仍返回 userId（新口径，不再视为未登录）', uss.readSessionUserId() === 42);
    check('getUserScopedKey 用过期会话 id 造用户前缀',
      uss.getUserScopedKey('stage_piecework_records') === 'mogu_u42_stage_piecework_records');
    freshEnv({});
    const m2 = loadMods();
    check('无会话返回 null', m2.uss.readSessionUserId() === null);
  }

  // ============ C. mogubak 回环 + 校验 ============
  console.log('\n=== C. mogubak 回环（build → parse / 篡改检测 / 格式与版本错误）===');
  {
    const ls = freshEnv({ session: sessionJson() });
    const { mogu, udb } = loadMods();

    // 种子数据：IndexedDB 数组表 / 配置表 + localStorage 用户作用域 / 操作日志
    const stores = globalThis.__qaStores;
    const emp = new Map();
    emp.set('all', [
      { id: 'qa-record-1', name: '张三' },
      { id: 'qa-record-2', name: '李四' },
      { id: 'qa-record-3', name: '王五' },
    ]);
    stores.set('employees', emp);
    const cfg = new Map();
    cfg.set('current', { mushroom: '鹿茸菇', temp: 22 });
    stores.set('mushroom_config', cfg);
    ls.setItem('mogu_u42_stage_piecework_records', JSON.stringify([{ id: 'p1' }, { id: 'p2' }]));
    ls.setItem('mogu_u42_mogu_offline_operation_logs', JSON.stringify([{ id: 'log1' }]));
    ls.setItem('mogu_u42_mogu_user_operations_cache', JSON.stringify([{ id: 'log2' }]));

    const built = await mogu.buildBackupPackage();
    check('文件名：菇事通备份_QA用户_yyyyMMdd-HHmm.mogubak',
      /^菇事通备份_QA用户_\d{8}-\d{4}\.mogubak$/.test(built.filename));
    const manifest = built.manifest;
    check('manifest.format = mogubak', manifest.format === 'mogubak');
    check('manifest.formatVersion = 1', manifest.formatVersion === 1);
    check('manifest.schemaVersion = 1', manifest.schemaVersion === 1);
    check('manifest.userId = 42（来自真实 authService 会话）', manifest.userId === 42);
    check('manifest.username = qauser', manifest.username === 'qauser');
    check('manifest.exportedAt 可解析', !Number.isNaN(new Date(manifest.exportedAt).getTime()));

    const entryBy = (t) => manifest.entries.find((e) => e.dataType === t);
    check('entries：employees count=3，hash 与 computeHash(JSON) 一致', (() => {
      const e = entryBy('employees');
      if (!e) return false;
      const payload = emp.get('all');
      return e.count === 3 && e.hash === udb.computeHash(JSON.stringify(payload));
    })());
    check('entries：mushroom_config count=2（对象取键数）', entryBy('mushroom_config')?.count === 2);
    check('entries：stage_piecework_records count=2', entryBy('stage_piecework_records')?.count === 2);
    check('entries：operation_logs count=2（离线1+缓存1）', entryBy('operation_logs')?.count === 2);

    // 回环：parse 校验逐条 hash，通过即说明 manifest/data 一致
    const parsed = mogu.parseBackupPackage(built.bytes);
    check('回环：parseBackupPackage 成功且 payloads.employees 3 条',
      parsed.payloads.employees.length === 3);
    check('回环：logs 离线1/缓存1',
      parsed.logs.offlineLogs.length === 1 && parsed.logs.cachedLogs.length === 1);
    check('回环：manifest 往返一致（exportedAt）',
      parsed.manifest.exportedAt === manifest.exportedAt);

    // 篡改 data.json 任一字节 → hash 校验必须报错
    const files = unzipSync(built.bytes);
    const dataStr = strFromU8(files['data.json']);
    const tampered = dataStr.replace('qa-record-1', 'qa-record-Z');
    check('前置：篡改确实生效', tampered !== dataStr && tampered.includes('qa-record-Z'));
    const tamperBytes = zipSync({
      'manifest.json': files['manifest.json'],
      'data.json': strToU8(tampered),
    });
    expectThrow(() => mogu.parseBackupPackage(tamperBytes), '篡改 data.json → hash 校验报错', '校验失败');

    // 篡改 manifest.format → 中文错误
    const m2 = JSON.parse(strFromU8(files['manifest.json']));
    m2.format = 'other-format';
    expectThrow(
      () => mogu.parseBackupPackage(zipSync({ 'manifest.json': strToU8(JSON.stringify(m2)), 'data.json': files['data.json'] })),
      'format 错误 → 中文报错', '格式不正确',
    );

    // formatVersion 过高 → 中文错误
    const m3 = JSON.parse(strFromU8(files['manifest.json']));
    m3.formatVersion = 99;
    expectThrow(
      () => mogu.parseBackupPackage(zipSync({ 'manifest.json': strToU8(JSON.stringify(m3)), 'data.json': files['data.json'] })),
      'formatVersion 过高 → 中文报错（提示升级客户端）', '格式版本过新',
    );

    // 缺少 data.json
    expectThrow(
      () => mogu.parseBackupPackage(zipSync({ 'manifest.json': files['manifest.json'] })),
      '缺少 data.json → 中文报错', '缺少 data.json',
    );

    // 归属不一致（expected.userId）
    expectThrow(
      () => mogu.parseBackupPackage(built.bytes, { userId: 7 }),
      'expected.userId 不一致 → 中文报错', '与当前登录用户不一致',
    );

    // schemaVersion 过高
    const m4 = JSON.parse(strFromU8(files['manifest.json']));
    m4.schemaVersion = 99;
    expectThrow(
      () => mogu.parseBackupPackage(zipSync({ 'manifest.json': strToU8(JSON.stringify(m4)), 'data.json': files['data.json'] })),
      'schemaVersion 过高 → 中文报错', '结构版本过新',
    );

    // 完全不是 zip 的文件
    expectThrow(
      () => mogu.parseBackupPackage(new TextEncoder().encode('this is not a zip')),
      '非 zip 文件 → 中文报错', '不是有效的 .mogubak',
    );
  }

  // ============ D. restoreBusinessPayload 语义 ============
  console.log('\n=== D. restoreBusinessPayload（all/current 键、forceOverwrite、空快照保护）===');
  {
    // D1. 数组表写 'all' 键 + 散写键清理
    let ls = freshEnv({ session: sessionJson() });
    let { udb } = loadMods();
    let stores = globalThis.__qaStores;
    stores.clear();
    let empStore = new Map();
    empStore.set('all', [{ id: 'L1' }, { id: 'L2' }]);
    empStore.set('rec9', { id: 'scatter' }); // 旧版还原遗留的散写键
    stores.set('employees', empStore);

    let r = await udb.restoreBusinessPayload('employees', [{ id: 'S1' }]);
    check('数组表：合并语义（本地优先），本地2条+快照1条=3条',
      r.restored === true && r.restoredCount === 3 && r.addedCount === 1);
    check('数组表：仅写单键 all，且散写键被清理',
      empStore.size === 1 && empStore.has('all') && empStore.get('all').length === 3);

    // D2. forceOverwrite=true → 整体覆盖，不合并
    empStore.set('all', [{ id: 'L1' }, { id: 'L2' }]);
    r = await udb.restoreBusinessPayload('employees', [{ id: 'S1' }], { forceOverwrite: true });
    check('forceOverwrite=true：快照整体覆盖本地（2条→1条，addedCount=0）',
      r.restoredCount === 1 && r.addedCount === 0 && empStore.get('all').length === 1);

    // D3. 空快照不覆盖非空本地
    empStore.set('all', [{ id: 'L1' }]);
    r = await udb.restoreBusinessPayload('employees', []);
    check('空快照：skippedEmpty=true 且本地数据保留',
      r.skippedEmpty === true && r.restored === false && empStore.get('all').length === 1);
    r = await udb.restoreBusinessPayload('employees', null);
    check('null 快照：同样命中空快照保护', r.skippedEmpty === true);

    // D4. 配置类表写 'current' 键
    let cfgStore = new Map();
    stores.set('mushroom_config', cfgStore);
    r = await udb.restoreBusinessPayload('mushroom_config', { mushroom: '鹿茸菇' });
    check('配置表：写 current 键，restoredCount=1',
      r.restored === true && r.restoredCount === 1 && cfgStore.size === 1 &&
      cfgStore.has('current') && cfgStore.get('current').mushroom === '鹿茸菇');
    r = await udb.restoreBusinessPayload('mushroom_config', {});
    check('配置表：空对象 → skippedEmpty', r.skippedEmpty === true);

    // D5. localStorage 项：user 作用域真实键
    r = await udb.restoreBusinessPayload('hrm_employee_data', [{ id: 1 }]);
    check('localStorage user 作用域：写入 mogu_u42_hrm_employee_data',
      r.restored === true && r.restoredLocalKey === 'mogu_u42_hrm_employee_data' &&
      JSON.parse(ls.getItem('mogu_u42_hrm_employee_data'))[0].id === 1);

    // D6. global 作用域设置项 + 设置项不参与本地合并（整体覆盖）
    ls.setItem('stage_position_prices', JSON.stringify({ A: 1 }));
    r = await udb.restoreBusinessPayload('stage_position_prices', { A: 5 });
    check('global 设置项：写原始 key 且覆盖', JSON.parse(ls.getItem('stage_position_prices')).A === 5);
    r = await udb.restoreBusinessPayload('stage_position_prices', { A: 9 });
    check('设置项不合并：第二次快照整体覆盖（A=9）', JSON.parse(ls.getItem('stage_position_prices')).A === 9);

    // D7. raw 字符串设置项：裸字符串写回（无 JSON 引号）
    r = await udb.restoreBusinessPayload('stage_wage_formula_mode', 'v2');
    check('raw 设置项：裸字符串写回（无引号）',
      ls.getItem('stage_wage_formula_mode') === 'v2' && r.restoredLocalKey === 'stage_wage_formula_mode');

    // D8. 未知 dataType 不写任何存储
    const sizeBefore = stores.size;
    r = await udb.restoreBusinessPayload('__not_registered__', [{ x: 1 }]);
    check('未知 dataType：restored=false，不写存储',
      r.restored === false && stores.size === sizeBefore);

    // D9. restore 结果可被 computeHash 指纹闭环（备份包 → 导入 → 再导出 hash 一致）
    ls = freshEnv({ session: sessionJson() });
    const mods2 = loadMods();
    stores = globalThis.__qaStores;
    stores.clear();
    stores.set('employees', new Map([['all', [{ id: 'R1' }, { id: 'R2' }]]]));
    const built = await mods2.mogu.buildBackupPackage();
    const parsed = mods2.mogu.parseBackupPackage(built.bytes);
    await mods2.udb.restoreBusinessPayload('employees', parsed.payloads.employees, { forceOverwrite: true });
    const rebuilt = await mods2.mogu.buildBackupPackage();
    const e1 = rebuilt.manifest.entries.find((e) => e.dataType === 'employees');
    const e0 = built.manifest.entries.find((e) => e.dataType === 'employees');
    check('闭环：导入后再导出，employees 条目 hash 与原包一致', e1.hash === e0.hash && e1.count === e0.count);
  }

  // ============ E. buildAutoBackupBaseName ============
  console.log('\n=== E. buildAutoBackupBaseName（导入前兜底备份命名）===');
  {
    freshEnv({});
    const { mogu } = loadMods();
    const name = mogu.buildAutoBackupBaseName('菇事通备份_qauser_20260929-1200.mogubak');
    check('兜底备份名：去 .mogubak 后缀 + .autobak-yyyyMMdd-HHmmss',
      /^菇事通备份_qauser_20260929-1200\.autobak-\d{8}-\d{6}$/.test(name));
    check('无后缀文件名也可生成兜底名',
      /^菇事通备份\.autobak-\d{8}-\d{6}$/.test(mogu.buildAutoBackupBaseName('')));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
})().then(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fail > 0 ? 1 : 0);
}).catch((e) => {
  console.error('QA 脚本异常：', e);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(2);
});
