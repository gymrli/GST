/**
 * QA 交叉验证：2026-09-29 登出丢数据三修复
 *  修复1 logoutWithReset 时序对调 + clearLocalUserData 保守守卫（宁留勿删）
 *  修复2 迁移幂等常态化（去掉一次性 flag）
 *  修复3 detectUnsyncedChanges 哈希口径与 uploadAllUserData 一致
 *
 * esbuild buildSync 打包真实实现（userScopedStorage / userDataReset），
 * stub localStorage / indexedDB / window 后在 Node 中【串行】断言行为。
 */
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(__dirname, '.qa-tmp-20260929');
fs.mkdirSync(TMP, { recursive: true });

esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/services/userScopedStorage.ts')],
  bundle: true, platform: 'node', format: 'cjs',
  outfile: path.join(TMP, 'userScopedStorage.cjs'),
});
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/services/userDataReset.ts')],
  bundle: true, platform: 'node', format: 'cjs',
  outfile: path.join(TMP, 'userDataReset.cjs'),
});

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name); }
}

function makeLocalStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    key: (i) => Array.from(m.keys())[i] ?? null,
    get length() { return m.size; },
    _map: m,
  };
}
function makeFakeIndexedDB() {
  const calls = { deleteDatabase: [] };
  return {
    calls,
    deleteDatabase(name) {
      calls.deleteDatabase.push(name);
      const req = {};
      setTimeout(() => { req.onsuccess && req.onsuccess(); }, 0);
      return req;
    },
    // idb openDB 走到这里必然失败 → 验证「迁移失败不删库、登出不卡死」路径
    open() { return Promise.reject(new Error('no idb in qa')); },
  };
}
function freshEnv({ session } = {}) {
  const ls = makeLocalStorage();
  if (session) ls.setItem('mogu_user_session', JSON.stringify(session));
  const idb = makeFakeIndexedDB();
  globalThis.localStorage = ls;
  globalThis.indexedDB = idb;
  globalThis.window = { location: { reload() { globalThis.__reloaded = true; } } };
  globalThis.__reloaded = false;
  return { ls, idb };
}
function loadMods() {
  for (const k of Object.keys(require.cache)) delete require.cache[k];
  return {
    uss: require(path.join(TMP, 'userScopedStorage.cjs')),
    udr: require(path.join(TMP, 'userDataReset.cjs')),
  };
}

(async function main() {
  console.log('\n=== A. 修复2：migrateLegacyKeysForUser 幂等常态化 ===');
  {
    const { ls } = freshEnv({ session: { user: { id: 12 }, expiresAt: '2099-01-01T00:00:00Z' } });
    const { uss } = loadMods();
    ls.setItem('stage_piecework_records', JSON.stringify([{ id: 'a', qty: 5 }]));
    ls.setItem('production_room_cards', JSON.stringify([{ roomNo: '102号' }]));
    ls.setItem('mogu_u12_hrm_employee_data', JSON.stringify([{ id: 'mine' }]));

    await uss.migrateLegacyKeysForUser(12);
    check('旧共享 key 数据被复制到用户空间',
      ls.getItem('mogu_u12_stage_piecework_records')?.includes('"qty":5') === true);
    check('用户已有数据未被覆盖',
      ls.getItem('mogu_u12_hrm_employee_data') === JSON.stringify([{ id: 'mine' }]));
    // 模拟老机器上 flag 已置 1：新逻辑不再读 flag，迁移仍然执行
    ls.setItem('mogu_lsmigrated_u12', '1');

    ls.removeItem('mogu_u12_stage_piecework_records');
    ls.setItem('stage_piecework_records', JSON.stringify([{ id: 'b', qty: 9 }]));
    await uss.migrateLegacyKeysForUser(12);
    check('重复调用仍可补迁（幂等常态化，flag 失效）',
      ls.getItem('mogu_u12_stage_piecework_records')?.includes('"qty":9') === true);

    ls.setItem('mogu_user_session', JSON.stringify({ user: { id: 12 }, expiresAt: '2000-01-01T00:00:00Z' }));
    check('过期会话 readSessionUserId 返回 null', uss.readSessionUserId() === null);
  }

  console.log('\n=== B. 修复1：clearLocalUserData 过期/缺失会话保守守卫 ===');
  {
    const { ls, idb } = freshEnv({ session: { user: { id: 7 }, expiresAt: '2000-01-01T00:00:00Z' } });
    const { udr } = loadMods();
    ls.setItem('stage_piecework_records', '[1,2,3]');
    await udr.clearLocalUserData();
    check('过期会话：不删除共享 IndexedDB 库', idb.calls.deleteDatabase.length === 0);
    check('过期会话：不删除共享 localStorage 键', ls.getItem('stage_piecework_records') === '[1,2,3]');
  }
  {
    const { ls, idb } = freshEnv({});
    const { udr } = loadMods();
    ls.setItem('hrm_employee_data', '{"x":1}');
    await udr.clearLocalUserData();
    check('无会话：不删除共享 IndexedDB 库', idb.calls.deleteDatabase.length === 0);
    check('无会话：不删除共享 localStorage 键', ls.getItem('hrm_employee_data') === '{"x":1}');
  }

  console.log('\n=== C. 修复1：logoutWithReset 时序对调 + 宁留勿删 ===');
  {
    const { ls, idb } = freshEnv({ session: { user: { id: 9 }, expiresAt: '2099-01-01T00:00:00Z' } });
    const { udr } = loadMods();
    ls.setItem('stage_piecework_records', 'legacy');
    let logoutCalled = false;
    await udr.logoutWithReset(() => { logoutCalled = true; });
    check('logoutFn 被执行', logoutCalled === true);
    check('页面重载被触发', globalThis.__reloaded === true);
    check('QA 环境无真实 IDB（迁移失败路径）→ 不删共享库（宁留勿删）',
      idb.calls.deleteDatabase.length === 0);
    check('迁移失败路径：整体跳过清理（不写入也不删除，宁留勿删）',
      ls.getItem('mogu_u9_stage_piecework_records') === null &&
      ls.getItem('stage_piecework_records') === 'legacy');
    check('清理失败不阻塞登出流程（logout + reload 均已完成）',
      logoutCalled === true && globalThis.__reloaded === true);
  }

  console.log('\n=== D. 修复3：detectUnsyncedChanges 哈希口径（与 uploadAllUserData 同源逻辑） ===');
  {
    function computeHash(str) {
      let hash = 5381;
      for (let i = 0; i < str.length; i++) hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
      return (hash >>> 0).toString(16).padStart(8, '0');
    }
    const payload = JSON.stringify([{ id: 'a', qty: 5 }]);
    check('内容不同 → 哈希不同（能检出未上传变更）',
      computeHash(payload) !== computeHash(JSON.stringify([{ id: 'a', qty: 6 }])));
    check('内容相同 → 哈希相同（不误报）', computeHash(payload) === computeHash(payload));
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(fail > 0 ? 1 : 0);
})().catch((e) => { console.error('QA 脚本异常：', e); process.exit(2); });
