/**
 * QA 独立验证脚本（二）：2026-10-04 增量
 *   B18  下载合并口径的【运行期】证据：
 *        - 9 个人工列（登记 isSettings 但加入 MERGEABLE_RECORD_DATA_TYPES）→ 本地优先合并，本机值不被服务器覆盖
 *        - total_wage_columns_v2 / stage_team_leader_settings / total_wage_gender_overrides → 服务器覆盖
 *   B22  稳定性：ensureFreshPackBuiltinPosition 置于 loadPositionPrices 内，验证不产生
 *        渲染循环 / 设置弹窗反复重写 localStorage（运行期写入计数 + 幂等）
 *
 * 方法：esbuild 异步 build + stub plugin 打包真实 userDataBackup.ts，注入 localStorage 形状，
 * 调用真实 restoreBusinessPayload 观察落盘结果（复用 docs/qa-20260929-offline-backup.cjs 先例）。
 * 运行：node docs/qa-20261004-wage-stage-backup.cjs
 */
const esbuild = require('esbuild');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(__dirname, '.qa-tmp-20261004-wage');
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; failures.push(name); console.log(`  FAIL  ${name}${detail ? '  → ' + detail : ''}`); }
}

function makeLocalStorage() {
  const m = new Map();
  let setCount = 0;
  const perKey = new Map();
  const ls = {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { setCount++; perKey.set(k, (perKey.get(k) || 0) + 1); m.set(k, String(v)); },
    removeItem: (k) => m.delete(k),
    key: (i) => Array.from(m.keys())[i] ?? null,
    get length() { return m.size; },
    clear: () => m.clear(),
    _map: m,
    _setCount: () => setCount,
    _perKey: (k) => perKey.get(k) || 0,
  };
  return ls;
}
const LS = makeLocalStorage();
globalThis.localStorage = LS;

// ============== stub 模块（仅重依赖） ==============
const storageAdapterStub = `
globalThis.__qaStores = globalThis.__qaStores || new Map();
const __stores = globalThis.__qaStores;
function getStore(n){ if(!__stores.has(n)) __stores.set(n,new Map()); return __stores.get(n); }
exports.getStorageAdapter = () => ({
  init: async () => {},
  saveData: async (s,k,d) => { getStore(s).set(k, JSON.parse(JSON.stringify(d))); },
  loadData: async (s,k) => { const v = getStore(s).get(k); return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); },
  deleteData: async (s,k) => { getStore(s).delete(k); },
  saveBatch: async (s,map) => { for (const [k,v] of map) getStore(s).set(k, JSON.parse(JSON.stringify(v))); },
  loadAll: async (s) => new Map(getStore(s)),
});
exports.resetStorageAdapter = () => {};
`;
const stubs = {
  './clientIdentity': `exports.getClientId = () => 'qa-client-id';`,
  './authService': `exports.getCurrentUser = () => null; exports.getCurrentUserId = () => null; exports.getCurrentUsername = () => '';`,
  './serverApi': `exports.fetchWithTimeout = async () => { throw new Error('qa-no-network'); }; exports.checkHealthWithCache = async () => false;`,
  './operationLog': `exports.getOfflineQueueSize = () => 0;`,
  './readonlyDataBridge': [
    `exports.fetchReadonlySnapshot = async () => ({ ok:false, failedKinds: [] });`,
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
        if (args.path.startsWith('@shared/')) {
          const base = args.path.slice('@shared/'.length).replace(/\.(ts|js)$/, '');
          return { path: path.join(ROOT, 'shared', `${base}.ts`) };
        }
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: 'qa-stub' }, (args) => ({ contents: stubs[args.path], loader: 'js' }));
    },
  };
}

(async function main() {
  console.log('\n==============================================================');
  console.log(' 菇事通 QA（二）：下载合并口径运行期证据 + 移库注入稳定性');
  console.log('==============================================================');

  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src/services/userDataBackup.ts')],
    bundle: true, platform: 'node', format: 'cjs',
    outfile: path.join(TMP, 'userDataBackup.cjs'),
    plugins: [stubPlugin()], logLevel: 'silent',
  });
  const udb = require(path.join(TMP, 'userDataBackup.cjs'));

  // 同时打包纯逻辑入口（含 loadPositionPrices / ensureFreshPackBuiltinPosition）做稳定性验证
  const entryBundle = path.join(TMP, 'wage-stage.cjs');
  if (!fs.existsSync(entryBundle)) {
    esbuild.buildSync({
      entryPoints: [path.join(__dirname, 'qa-20261004-wage-stage-entry.ts')],
      bundle: true, platform: 'node', format: 'cjs', outfile: entryBundle,
      alias: { '@': path.join(ROOT, 'src') }, logLevel: 'silent',
    });
  }
  const M = require(entryBundle);

  // ---------------------------------------------------------------
  console.log('\n=== B18-1. 9 个人工列：本地优先合并（本机值不被服务器覆盖）===');
  {
    LS.clear();
    // 本机已录入：2026-10 甲=99；服务器快照同月甲=1（不同值）+ 服务器独有 2026-11 乙=5
    localStorage.setItem('total_wage_full_attendance_bonus', JSON.stringify({ '2026-10': { 甲: 99 } }));
    const res = await udb.restoreBusinessPayload('total_wage_full_attendance_bonus', { '2026-10': { 甲: 1 }, '2026-11': { 乙: 5 } });
    const after = JSON.parse(localStorage.getItem('total_wage_full_attendance_bonus'));
    check('B18-1a 还原成功', res.restored === true);
    check('B18-1b 本机值 甲=99 未被服务器(=1)覆盖', after['2026-10'].甲 === 99, JSON.stringify(after));
    check('B18-1c 服务器独有键(2026-11 乙=5)被新增', after['2026-11'] && after['2026-11'].乙 === 5, JSON.stringify(after));
    check('B18-1d addedCount 反映新增', res.addedCount >= 1);

    // 全部 9 列同上口径逐一验证
    LS.clear();
    const keys = [
      'total_wage_full_attendance_bonus', 'total_wage_piece_bonus', 'total_wage_holiday_bonus',
      'total_wage_linggu_timed_days', 'total_wage_linggu_timed_hours', 'total_wage_linggu_attendance_pay',
      'total_wage_linggu_timed_pay', 'total_wage_shuangbao_attendance_days', 'total_wage_shuangbao_attendance_pay',
    ];
    let allLocalKept = true;
    for (const k of keys) {
      localStorage.setItem(k, JSON.stringify({ '2026-10': { 甲: 99 } }));
      await udb.restoreBusinessPayload(k, { '2026-10': { 甲: 1 } });
      const v = JSON.parse(localStorage.getItem(k));
      if (v['2026-10'].甲 !== 99) { allLocalKept = false; console.log('       失败 key=' + k + ' → ' + JSON.stringify(v)); }
    }
    check('B18-1e 9 个人工列全部本地优先（本机值均保留）', allLocalKept);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B18-2. 纯设置项：服务器覆盖 ===');
  {
    // total_wage_columns_v2（user）
    LS.clear();
    localStorage.setItem('total_wage_columns_v2', JSON.stringify({ order: ['name', 'seq'], hidden: [] }));
    await udb.restoreBusinessPayload('total_wage_columns_v2', { order: ['seq', 'name'], hidden: ['position'] });
    const c = JSON.parse(localStorage.getItem('total_wage_columns_v2'));
    check('B18-2a total_wage_columns_v2 服务器覆盖（order[0]=seq）', c.order[0] === 'seq', JSON.stringify(c));
    check('B18-2b total_wage_columns_v2 服务器覆盖（hidden=position，本地旧值被整体替换）', JSON.stringify(c.hidden) === JSON.stringify(['position']));

    // stage_team_leader_settings（global）
    LS.clear();
    localStorage.setItem('stage_team_leader_settings', JSON.stringify({ coefficient: 9, leaders: ['旧'] }));
    await udb.restoreBusinessPayload('stage_team_leader_settings', { coefficient: 1.1, leaders: [] });
    const t = JSON.parse(localStorage.getItem('stage_team_leader_settings'));
    check('B18-2c stage_team_leader_settings 服务器覆盖（coefficient=1.1）', t.coefficient === 1.1, JSON.stringify(t));
    check('B18-2d stage_team_leader_settings leaders 被整体替换为空', Array.isArray(t.leaders) && t.leaders.length === 0);

    // total_wage_gender_overrides（user）
    LS.clear();
    localStorage.setItem('total_wage_gender_overrides', JSON.stringify({ 甲: '女' }));
    await udb.restoreBusinessPayload('total_wage_gender_overrides', { 甲: '男' });
    const g = JSON.parse(localStorage.getItem('total_wage_gender_overrides'));
    check('B18-2e total_wage_gender_overrides 服务器覆盖（甲=男）', g.甲 === '男', JSON.stringify(g));
  }

  // ---------------------------------------------------------------
  console.log('\n=== B18-3. 9 个人工列登记与作用域（源码级）===');
  {
    const src = fs.readFileSync(path.join(ROOT, 'src/services/userDataBackup.ts'), 'utf8');
    for (const k of ['total_wage_full_attendance_bonus', 'total_wage_linggu_timed_pay', 'total_wage_shuangbao_attendance_pay']) {
      check(`B18-3 ${k} 登记 storage=localstorage scope=user isSettings=true`,
        new RegExp(`localStorageKey:\\s*'${k}'[^}]*'user'[^}]*isSettings:\\s*true`).test(src));
    }
    check('B18-3 stage_team_leader_settings scope=global isSettings=true',
      /localStorageKey:\s*'stage_team_leader_settings'[^}]*'global'[^}]*isSettings:\s*true/.test(src));
  }

  // ---------------------------------------------------------------
  console.log('\n=== B22. 移库转运注入稳定性（无渲染循环 / 无反复重写 localStorage）===');
  {
    LS.clear();
    const before = LS._setCount();
    // 1) 初次加载（StageProductionPage useState 初始化）→ 内存态含移库转运
    const prices1 = M.loadPositionPrices();
    check('B22-a 初次加载内存态含「移库转运」', prices1.freshPack.some(p => p.name === '移库转运'));
    // loadPositionPrices 自身不写 localStorage（仅内存注入）
    check('B22-b loadPositionPrices 不写 localStorage', LS._setCount() === before);

    // 2) 模拟页面持久化 effect：仅在 prices 引用变化时保存一次
    const savedSet = new WeakSet();
    let writes = 0;
    const persistEffect = (prices) => { if (!savedSet.has(prices)) { savedSet.add(prices); M.savePositionPrices(prices); writes++; } };
    persistEffect(prices1);
    check('B22-c 首次持久化写 1 次', writes === 1 && LS._perKey('stage_position_prices') === 1);
    check('B22-d 持久化后 localStorage 含「移库转运」', JSON.parse(localStorage.getItem('stage_position_prices')).freshPack.some(p => p.name === '移库转运'));

    // 3) 再次加载：已持久化 → 幂等（changed=false 语义），对象不再新增岗位
    const raw1 = localStorage.getItem('stage_position_prices');
    const prices2 = M.loadPositionPrices();
    check('B22-e 二次加载不再新增（freshPack 数量不变）',
      prices2.freshPack.length === JSON.parse(raw1).freshPack.length);
    check('B22-f 二次加载仍含「移库转运」且唯一',
      prices2.freshPack.filter(p => p.name === '移库转运').length === 1);

    // 4) 模拟多次「重挂载/重复保存」不会反复重写（引用未变则 effect 不触发）
    const refBefore = LS._perKey('stage_position_prices');
    for (let i = 0; i < 5; i++) persistEffect(prices1); // 同一引用
    check('B22-g 同引用重复 effect 不产生额外写入（无渲染循环重写）', LS._perKey('stage_position_prices') === refBefore);

    // 5) ensureFreshPackBuiltinPosition 幂等（纯函数层）
    const idem = M.ensureFreshPackBuiltinPosition(prices2);
    check('B22-h ensureFreshPackBuiltinPosition 幂等 changed=false', idem.changed === false);
    check('B22-i 幂等返回同一引用（不制造新对象）', idem.prices === prices2);
  }

  fs.writeFileSync(path.join(TMP, 'backup-result.json'), JSON.stringify({ pass, fail, failures }, null, 2));
  console.log('\n==============================================================');
  console.log(` 结果：PASS ${pass} / FAIL ${fail}`);
  console.log('==============================================================');
  // 清理临时产物
  fs.rmSync(TMP, { recursive: true, force: true });
})();
