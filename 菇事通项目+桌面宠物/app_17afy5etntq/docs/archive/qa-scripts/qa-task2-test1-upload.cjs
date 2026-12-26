/**
 * QA 用例 1：上传收集（uploadAllUserData）
 * 验证：4 个新 data_type 进入上报载荷；payload 取 user 作用域键值（非旧裸键值）；
 *       旧裸键→scoped 键迁移（loadColVisibility 回退迁移 + migrateLegacyKeysForUser 登录迁移）。
 * 运行：node docs/qa-task2-test1-upload.cjs
 */
'use strict';
const path = require('path');
const assert = require('assert');
const { installBrowserShims } = require(path.join(__dirname, 'qa-task2-shim.cjs'));

const store = installBrowserShims();

// ---- 假 fetch：模拟 /api/upload/batch 服务端 ----
const captured = [];
globalThis.fetch = async (url, options = {}) => {
  const bodyStr = typeof options.body === 'string' ? options.body : '';
  if (url.includes('/api/upload/batch')) {
    captured.push(JSON.parse(bodyStr));
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  }
  return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
};

// ---- bundle 加载（垫片必须先于 require 安装，已在上方完成）----
const backup = require('./qa-task2-bundle-userDataBackup.cjs');
const colSettings = require('./qa-task2-bundle-colSettings.cjs');

const USER_ID = 30;
const P = `mogu_u${USER_ID}_`;
const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); console.log(`  PASS  ${name}`); }
  catch (e) { results.push({ name, pass: false, err: e.message }); console.log(`  FAIL  ${name}\n        ${e.message}`); }
}

(async () => {
  console.log('=== 用例1：上传收集（含 4 个新 data_type + 旧裸键迁移） ===');

  // 1. 登录态：user 30
  store.setItem('mogu_user_session', JSON.stringify({
    user: { id: USER_ID, username: 'qa_u30' },
    token: 'qa-token',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }));

  // 2. 写入 7 个配置键：scoped（新值）+ 裸键（旧值，内容不同以便区分取哪份）
  const scopedVals = {
    'piecework_col_visibility': { department: true, shift: false, mushrooms: true, wage: false },
    'production_analysis_col_visibility': { factory: true, mushroomsKg: false, mushroomsPct: true },
    'room_production_col_visibility': { roomNumber: true, dayMushrooms: false, nightExtra: true },
    'room_production_custom_columns': [
      { id: 'c1', name: '莫氏硬度', shift: 'day', visible: true },
      { id: 'c2', name: '含水率', shift: 'night', visible: false },
    ],
    'room_production_extra_col_values': { 'A-01_day': 12.5, 'A-02_night': 3 },
    'room_production_custom_col_values': { 'A-01_day_c1': 7, 'A-02_night_c2': 0.5 },
  };
  const legacyVals = {
    'piecework_col_visibility': { department: false, LEGACY: true },
    'production_analysis_col_visibility': { factory: false, LEGACY: true },
    'room_production_col_visibility': { roomNumber: false, LEGACY: true },
    'room_production_custom_columns': [{ id: 'legacy', name: '旧列', shift: 'base', visible: true }],
    'room_production_extra_col_values': { LEGACY: 1 },
    'room_production_custom_col_values': { LEGACY: 2 },
  };
  for (const k of Object.keys(scopedVals)) {
    store.setItem(P + k, JSON.stringify(scopedVals[k]));
    if (legacyVals[k] !== undefined) store.setItem(k, JSON.stringify(legacyVals[k]));
  }
  // 切根列名为裸字符串（非 JSON）：scoped 新值 + 裸键旧值
  store.setItem(P + 'room_production_extra_col_name', '切根重量(kg)v2');
  store.setItem('room_production_extra_col_name', '旧列名');

  // 3. 上传
  const up = await backup.uploadAllUserData();
  const uploadedTypes = captured.flatMap(r => r.items.map(i => i.data_type));
  const payloadByType = {};
  for (const r of captured) for (const it of r.items) payloadByType[it.data_type] = it.payload;

  check('上传返回 success=true', () => assert.strictEqual(up.success, true, up.message));
  check('上报载荷包含 7 个新 data_type', () => {
    for (const t of ['piecework_col_visibility', 'production_analysis_col_visibility',
      'room_production_col_visibility', 'room_production_custom_columns',
      'room_production_extra_col_name', 'room_production_extra_col_values',
      'room_production_custom_col_values']) {
      assert.ok(uploadedTypes.includes(t), `缺少 ${t}，实际：${JSON.stringify(uploadedTypes)}`);
    }
  });
  check('payload 内容 = scoped 键值（非旧裸键 LEGACY 值）', () => {
    for (const t of Object.keys(scopedVals)) {
      assert.deepStrictEqual(payloadByType[t], scopedVals[t], `${t} payload 不等于 scoped 值`);
      assert.ok(!JSON.stringify(payloadByType[t]).includes('LEGACY'), `${t} 混入了旧裸键数据`);
    }
  });
  check('切根列名 payload = 裸字符串（未被 JSON 包装）', () => {
    assert.strictEqual(payloadByType['room_production_extra_col_name'], '切根重量(kg)v2');
  });
  check('载荷 user_id 正确（30）', () => {
    assert.ok(captured.every(r => r.user_id === USER_ID), 'user_id 非 30');
  });

  // 4. 旧裸键迁移一：业务读取路径 loadColVisibility（scoped 缺失→回退裸键并幂等写回）
  store.removeItem(P + 'piecework_col_visibility'); // 模拟升级时序：scoped 还没生成
  const loaded = colSettings.loadColVisibility('piecework_col_visibility', {
    department: true, shift: true, roomNumber: true, mushrooms: true, output: true, wage: true,
  });
  check('loadColVisibility 回退旧裸键并迁移写回 scoped 键', () => {
    assert.strictEqual(loaded.LEGACY, true, '未回退读到旧裸键数据');
    const migrated = JSON.parse(store.getItem(P + 'piecework_col_visibility'));
    assert.strictEqual(migrated.LEGACY, true, 'scoped 键未生成迁移副本');
    assert.strictEqual(store.getItem('piecework_col_visibility'), JSON.stringify(legacyVals['piecework_col_visibility']),
      '旧裸键应保留（不删除，向后兼容）');
  });

  // 5. 旧裸键迁移二：登录路径 migrateLegacyKeysForUser（对 7 个新键一次性迁移）
  store.reset();
  for (const k of Object.keys(legacyVals)) store.setItem(k, JSON.stringify(legacyVals[k]));
  store.setItem('room_production_extra_col_name', '旧列名');
  const userScoped = require('./qa-task2-bundle-userScoped.cjs');
  await userScoped.migrateLegacyKeysForUser(USER_ID);
  check('migrateLegacyKeysForUser 将 7 个旧裸键复制到 mogu_u30_ 前缀', () => {
    for (const k of Object.keys(legacyVals)) {
      assert.strictEqual(store.getItem(P + k), JSON.stringify(legacyVals[k]), `${P + k} 未迁移`);
    }
    assert.strictEqual(store.getItem(P + 'room_production_extra_col_name'), '旧列名', '切根列名裸字符串未按原样迁移');
    assert.strictEqual(store.getItem('mogu_lsmigrated_u30'), '1', '迁移幂等标记未写入');
  });
  check('迁移幂等：scoped 已有值时不覆盖', async () => {
    store.setItem(P + 'room_production_custom_columns', '{"id":"new"}');
    store.removeItem('mogu_lsmigrated_u30'); // 清掉幂等标记重新触发一次迁移
    await userScoped.migrateLegacyKeysForUser(USER_ID);
    assert.strictEqual(store.getItem(P + 'room_production_custom_columns'), '{"id":"new"}',
      '已存在的 scoped 值被旧裸键覆盖');
  });

  const failed = results.filter(r => !r.pass);
  console.log(`\n用例1 结果：${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
