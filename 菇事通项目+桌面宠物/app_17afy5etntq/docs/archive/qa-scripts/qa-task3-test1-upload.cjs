/**
 * QA task3 回归轮：用例 1（string map 修复版）——上传收集 + 显示名解析 + 存量兼容
 *
 * 本版基于 QA Round 1 的 qa-task3-test1-upload.cjs 更新：
 *   - 自定义列数值表已从 number map 改为 string map（支持汉字），断言同步更新；
 *   - 新增：汉字 round-trip、存量 number 兼容（String 规范化）、混合值、
 *     空串/纯空白删键语义、非法类型拒绝、RoomProduction 数值链路回归。
 *
 * 覆盖：
 *   A. getDisplayName 解析逻辑（不变）
 *   B. 存量兼容：localStorage 为空时 load 全部返回默认/空
 *   C. 非法 JSON 静默降级
 *   D. 结构校验（string map 版：字符串值合法，boolean/null/嵌套对象拒绝）
 *   E. save/load round-trip（汉字 + 整数混合）
 *   F. 上传收集：7 个新 data_type 进入载荷
 *   G. USER_SCOPED_KEYS 注册 + migrateLegacyKeysForUser 迁移
 *   H. string map 专项：存量 number 规范化 / 非法类型 / 空白删键 / 混合列
 *   I. RoomProduction 数值链路回归（parseNumberMap 语义不变）
 *
 * 运行：node docs/qa-task3-test1-upload.cjs
 */
'use strict';
const path = require('path');
const assert = require('assert');
const { installBrowserShims } = require(path.join(__dirname, 'qa-task2-shim.cjs'));

const store = installBrowserShims();

// ---- 登录态必须最先建立：getUserScopedKey 依据会话解析 mogu_u30_ 前缀 ----
const USER_ID = 30;
const P = `mogu_u${USER_ID}_`;
function setSession() {
  store.setItem('mogu_user_session', JSON.stringify({
    user: { id: USER_ID, username: 'qa_u30' },
    token: 'qa-token',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }));
}
setSession();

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

const colSettings = require('./qa-task3-bundle-colSettings.cjs');
const backup = require('./qa-task3-bundle-userDataBackup.cjs');
const userScoped = require('./qa-task3-bundle-userScoped.cjs');

const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); console.log(`  PASS  ${name}`); }
  catch (e) { results.push({ name, pass: false, err: e.message }); console.log(`  FAIL  ${name}\n        ${e.message}`); }
}

const {
  getDisplayName, loadColRenames, saveColRenames,
  loadSimpleCustomColumns, saveSimpleCustomColumns,
  loadColValueMap, saveColValueMap,
  loadRoomExtraColValues, saveRoomExtraColValues,
  loadRoomCustomColValues, saveRoomCustomColValues,
  DATA_TYPE_PIECEWORK_COL_RENAMES, DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS,
  DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, DATA_TYPE_ANALYSIS_COL_RENAMES,
  DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS, DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES,
  DATA_TYPE_ROOM_COL_RENAMES,
  DATA_TYPE_ROOM_EXTRA_COL_VALUES, DATA_TYPE_ROOM_CUSTOM_COL_VALUES,
} = colSettings;

const SEVEN_TYPES = [
  'piecework_col_renames', 'piecework_custom_columns', 'piecework_custom_col_values',
  'production_analysis_col_renames', 'production_analysis_custom_columns',
  'production_analysis_custom_col_values', 'room_production_col_renames',
];

(async () => {
  console.log('=== task3 回归用例1：string map 汉字支持 + 存量 number 兼容 + 上传收集 ===');

  // ---------- A. getDisplayName ----------
  const R = {
    columns: { department: '车间', output: '当月产量', empty: '', blank: '   ' },
    mushrooms: { mushrooms: { mt_001: '香菇重量' }, mushroomsKg: { mt_001: '香菇(kg)' } },
  };
  check('A1 renames=null/undefined → 默认名', () => {
    assert.strictEqual(getDisplayName('总产量(kg)', null, 'output'), '总产量(kg)');
    assert.strictEqual(getDisplayName('总产量(kg)', undefined, 'output'), '总产量(kg)');
  });
  check('A2 固定列自定义名生效（整串替换含单位）', () => {
    assert.strictEqual(getDisplayName('总产量(kg)', R, 'output'), '当月产量');
    assert.strictEqual(getDisplayName('部门', R, 'department'), '车间');
  });
  check('A3 空串映射 → 恢复默认名', () => {
    assert.strictEqual(getDisplayName('默认名', R, 'empty'), '默认名');
  });
  check('A4 纯空白映射 → 恢复默认名', () => {
    assert.strictEqual(getDisplayName('默认名', R, 'blank'), '默认名');
  });
  check('A5 菇类两层映射：组键→typeId 生效', () => {
    assert.strictEqual(getDisplayName('香菇(kg)', R, 'mushrooms', 'mt_001'), '香菇重量');
    assert.strictEqual(getDisplayName('香菇(kg)', R, 'mushroomsKg', 'mt_001'), '香菇(kg)');
  });
  check('A6 菇类未知 typeId / 未知组键 → 默认名', () => {
    assert.strictEqual(getDisplayName('香菇(kg)', R, 'mushrooms', 'mt_999'), '香菇(kg)');
    assert.strictEqual(getDisplayName('香菇(kg)', R, 'noSuchGroup', 'mt_001'), '香菇(kg)');
  });
  check('A7 未知固定列键 → 默认名', () => {
    assert.strictEqual(getDisplayName('默认名', R, 'noSuchKey'), '默认名');
  });
  check('A8 自定义名首尾空白被 trim', () => {
    const r2 = { columns: { output: '  香菇重量  ' }, mushrooms: {} };
    assert.strictEqual(getDisplayName('默认', r2, 'output'), '香菇重量');
  });

  // ---------- B. 存量兼容（空 localStorage） ----------
  store.reset();
  setSession();
  check('B1 空 localStorage：loadColRenames 返回空映射', () => {
    assert.deepStrictEqual(loadColRenames(DATA_TYPE_PIECEWORK_COL_RENAMES), { columns: {}, mushrooms: {} });
  });
  check('B2 空 localStorage：loadSimpleCustomColumns 返回 []', () => {
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS), []);
  });
  check('B3 空 localStorage：loadColValueMap 返回 {}', () => {
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), {});
  });
  check('B4 空 localStorage：三页 7 个键全部读取不抛错且为默认', () => {
    for (const t of SEVEN_TYPES) {
      if (t.includes('col_renames')) assert.deepStrictEqual(loadColRenames(t), { columns: {}, mushrooms: {} });
      else if (t.includes('_custom_columns')) assert.deepStrictEqual(loadSimpleCustomColumns(t), []);
      else assert.deepStrictEqual(loadColValueMap(t), {});
    }
  });

  // ---------- C. 非法 JSON 降级 ----------
  store.setItem(P + 'piecework_col_renames', '{not-json');
  store.setItem(P + 'production_analysis_custom_columns', '{bad');
  store.setItem(P + 'piecework_custom_col_values', '[[[');
  check('C1 非法 JSON：renames 降级为空映射', () => {
    assert.deepStrictEqual(loadColRenames(DATA_TYPE_PIECEWORK_COL_RENAMES), { columns: {}, mushrooms: {} });
  });
  check('C2 非法 JSON：custom columns 降级为 []', () => {
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS), []);
  });
  check('C3 非法 JSON：字符串表降级为 {}（不抛错）', () => {
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), {});
  });

  // ---------- D. 结构校验（string map 版） ----------
  check('D1 元素缺 visible / id 非串 → 整体降级 []', () => {
    store.setItem(P + 'piecework_custom_columns', JSON.stringify([{ id: 'c1', name: '加班补助' }]));
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS), []);
    store.setItem(P + 'piecework_custom_columns', JSON.stringify([{ id: 1, name: 'x', visible: true }]));
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS), []);
  });
  check('D2 非数组（对象/字符串）→ []', () => {
    store.setItem(P + 'piecework_custom_columns', '{"id":"c1"}');
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS), []);
    store.setItem(P + 'piecework_custom_columns', '"abc"');
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS), []);
  });
  check('D3 合法结构通过且字段收敛为 id/name/visible', () => {
    store.setItem(P + 'piecework_custom_columns', JSON.stringify([
      { id: 'cc_1', name: '加班补助', visible: true, extra: '冗余字段' },
      { id: 'cc_2', name: '水质记录', visible: false },
    ]));
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS), [
      { id: 'cc_1', name: '加班补助', visible: true },
      { id: 'cc_2', name: '水质记录', visible: false },
    ]);
  });
  check('D4 string map：字符串值合法（含 "abc"/空串），boolean/null/嵌套对象 → 拒绝返回 {}', () => {
    store.setItem(P + 'piecework_custom_col_values', '{"k1":"abc","k2":""}');
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), { k1: 'abc', k2: '' });
    store.setItem(P + 'piecework_custom_col_values', '{"k1":true}');
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), {});
    store.setItem(P + 'piecework_custom_col_values', '{"k1":null}');
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), {});
    store.setItem(P + 'piecework_custom_col_values', '{"k1":{"nested":1}}');
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), {});
  });

  // ---------- E. save/load round-trip（汉字 + 整数混合） ----------
  store.reset();
  setSession();
  const renamesA = {
    columns: { department: '车间', output: '当月产量', wage: '当月工资' },
    mushrooms: {
      mushrooms: { mt_001: '香菇重量', mt_002: '平菇重量' },
      mushroomsKg: { mt_001: '香菇(kg)' },
      mushroomsPct: { mt_001: '香菇占比' },
      dayMushrooms: { mt_001: '白班香菇' },
      nightMushrooms: {},
    },
  };
  saveColRenames(DATA_TYPE_PIECEWORK_COL_RENAMES, renamesA);
  check('E1 renames round-trip：三层组键 + 逐 typeId 无损', () => {
    assert.deepStrictEqual(loadColRenames(DATA_TYPE_PIECEWORK_COL_RENAMES), renamesA);
  });
  saveSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS, [
    { id: 'cc_1', name: '夜班补助', visible: true },
    { id: 'cc_2', name: '水质记录', visible: false },
  ]);
  check('E2 custom columns round-trip 无损（列名可含汉字）', () => {
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS), [
      { id: 'cc_1', name: '夜班补助', visible: true },
      { id: 'cc_2', name: '水质记录', visible: false },
    ]);
  });
  const valuesA = {
    'emp01_2026-07-15_cc_1': '夜班补助',   // 日模式行键 ${empId}_${yyyy-MM-dd}，汉字值
    'emp01_2026-07-16_cc_1': '张三班',     // 汉字值 2
    'emp01_2026-07_cc_1': '1200',          // 月模式行键 ${empId}_${yyyy-MM}，整数字符串
    'emp02_2026-07_cc_1': '800',
    '2026-07-15_cc_1': '30',               // ProductionAnalysis 行键 ${date}
  };
  saveColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, valuesA);
  check('E3 字符串表 round-trip：汉字「夜班补助」「张三班」与整数字符串无损', () => {
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), valuesA);
    const v = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
    assert.strictEqual(typeof v['emp01_2026-07-15_cc_1'], 'string');
    assert.strictEqual(v['emp01_2026-07-15_cc_1'], '夜班补助');
    assert.strictEqual(v['emp01_2026-07-16_cc_1'], '张三班');
  });
  check('E4 保存落到 user 作用域键（mogu_u30_ 前缀）', () => {
    assert.ok(store.getItem(P + 'piecework_col_renames') != null, 'scoped 键不存在');
    assert.strictEqual(store.getItem('piecework_col_renames'), null, '不应写裸键');
  });

  // ---------- F. 上传收集：7 个新 data_type ----------
  saveSimpleCustomColumns(DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS, [{ id: 'cc_9', name: '水电费', visible: true }]);
  saveColValueMap(DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES, { '2026-07-20_cc_9': '夜班', '2026-07-21_cc_9': '66' });
  saveColRenames(DATA_TYPE_ANALYSIS_COL_RENAMES, { columns: { factory: '大棚' }, mushrooms: { mushroomsKg: { mt_001: '香菇(kg)' }, mushroomsPct: { mt_001: '香菇占比' } } });
  saveColRenames(DATA_TYPE_ROOM_COL_RENAMES, { columns: { dayExtra: '修脚重' }, mushrooms: { dayMushrooms: { mt_001: '白班香菇(kg)' } } });

  const up = await backup.uploadAllUserData();
  const payloadByType = {};
  for (const r of captured) for (const it of r.items) payloadByType[it.data_type] = it.payload;

  check('F1 上传返回 success=true', () => {
    assert.strictEqual(up.success, true, up.message);
  });
  check('F2 上报载荷包含全部 7 个新 data_type', () => {
    const types = Object.keys(payloadByType);
    for (const t of SEVEN_TYPES) assert.ok(types.includes(t), `缺少 ${t}`);
  });
  check('F3 payload 内容 = user 作用域键值（汉字值原样上报，deep-equal）', () => {
    assert.deepStrictEqual(payloadByType['piecework_col_renames'], renamesA);
    assert.deepStrictEqual(payloadByType['piecework_custom_columns'], [
      { id: 'cc_1', name: '夜班补助', visible: true },
      { id: 'cc_2', name: '水质记录', visible: false },
    ]);
    assert.deepStrictEqual(payloadByType['piecework_custom_col_values'], valuesA);
    assert.deepStrictEqual(payloadByType['production_analysis_custom_columns'], [{ id: 'cc_9', name: '水电费', visible: true }]);
    assert.deepStrictEqual(payloadByType['production_analysis_custom_col_values'], { '2026-07-20_cc_9': '夜班', '2026-07-21_cc_9': '66' });
    assert.deepStrictEqual(payloadByType['room_production_col_renames'], { columns: { dayExtra: '修脚重' }, mushrooms: { dayMushrooms: { mt_001: '白班香菇(kg)' } } });
  });
  check('F4 新键为 JSON 非 raw：payload 为对象（服务端解包后可直接用）', () => {
    for (const t of SEVEN_TYPES) {
      assert.strictEqual(typeof payloadByType[t], 'object', `${t} payload 应为对象而非字符串`);
    }
  });
  check('F5 载荷 user_id 正确（30）', () => {
    assert.ok(captured.every(r => r.user_id === USER_ID), 'user_id 非 30');
  });

  // ---------- G. USER_SCOPED_KEYS + 迁移 ----------
  check('G1 USER_SCOPED_KEYS 包含 7 个新键', () => {
    for (const k of SEVEN_TYPES) {
      assert.ok(userScoped.USER_SCOPED_KEYS.includes(k), `USER_SCOPED_KEYS 缺少 ${k}`);
    }
  });
  check('G2 migrateLegacyKeysForUser 将裸键迁移到 scoped（登录时序覆盖）', async () => {
    store.reset();
    store.setItem('piecework_col_renames', '{"columns":{"department":"裸键车间"},"mushrooms":{}}');
    store.setItem('piecework_custom_columns', '[{"id":"cc_l","name":"旧列","visible":true}]');
    store.setItem('piecework_custom_col_values', '{"emp01_2026-07-15_cc_l":"汉字值"}');
    await userScoped.migrateLegacyKeysForUser(USER_ID);
    assert.strictEqual(store.getItem(P + 'piecework_col_renames'), '{"columns":{"department":"裸键车间"},"mushrooms":{}}');
    assert.strictEqual(store.getItem(P + 'piecework_custom_columns'), '[{"id":"cc_l","name":"旧列","visible":true}]');
    assert.strictEqual(store.getItem(P + 'piecework_custom_col_values'), '{"emp01_2026-07-15_cc_l":"汉字值"}');
  });

  // ---------- H. string map 专项 ----------
  store.reset();
  setSession();
  check('H1 存量 number 兼容：预置今天已录入的 number 型 JSON → loadColValueMap 返回 String', () => {
    // 模拟旧版本按 number 落盘的数据形态
    store.setItem(P + 'piecework_custom_col_values',
      '{"emp01_2026-07-15_cc_1":50,"emp01_2026-07_cc_1":1200,"2026-07-15_cc_9":3.5}');
    const v = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
    assert.strictEqual(v['emp01_2026-07-15_cc_1'], '50');
    assert.strictEqual(v['emp01_2026-07_cc_1'], '1200');
    assert.strictEqual(v['2026-07-15_cc_9'], '3.5');
    for (const k of Object.keys(v)) assert.strictEqual(typeof v[k], 'string', `${k} 应被规范化为 string`);
  });
  check('H2 存量 number 兼容：规范化后 save→load round-trip 恒为字符串（不回退 number）', () => {
    const v = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
    saveColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, v);
    const raw = store.getItem(P + 'piecework_custom_col_values');
    assert.ok(!/"emp01_2026-07-15_cc_1":50(?!\d)/.test(raw), '存储中不应再有裸 number：' + raw);
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), {
      'emp01_2026-07-15_cc_1': '50', 'emp01_2026-07_cc_1': '1200', '2026-07-15_cc_9': '3.5',
    });
  });
  check('H3 混合列：同一列部分汉字部分整数字符串共存且类型保持', () => {
    saveColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, {
      'emp01_2026-07-01_cc_1': '3',
      'emp01_2026-07-02_cc_1': '夜班',
      'emp01_2026-07-03_cc_1': '5',
      'emp01_2026-07-04_cc_1': '白班补助',
    });
    const v = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
    assert.deepStrictEqual(v, {
      'emp01_2026-07-01_cc_1': '3', 'emp01_2026-07-02_cc_1': '夜班',
      'emp01_2026-07-03_cc_1': '5', 'emp01_2026-07-04_cc_1': '白班补助',
    });
  });
  check('H4 空串/纯空白删键语义：模拟 useStringMap.setValue 后键不落存储', () => {
    // 复刻 hook 约定：value.trim()==='' → 删键（src/hooks/useColSettings.ts useStringMap）
    saveColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, { 'emp01_2026-07-01_cc_1': '3' });
    const del = (rowKey, colId, value) => {
      const key = `${rowKey}_${colId}`;
      const cur = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
      if (value.trim() === '') { if (key in cur) delete cur[key]; }
      else cur[key] = value;
      saveColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, cur);
    };
    del('emp01_2026-07-01', 'cc_1', '   ');  // 纯空白 → 删
    del('emp01_2026-07-02', 'cc_1', '');     // 空串 → 删（本就不存在的键，幂等）
    const after = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
    assert.deepStrictEqual(after, {}, '纯空白置空后键应被删除、不落存储');
    const raw = store.getItem(P + 'piecework_custom_col_values');
    assert.ok(!Object.prototype.hasOwnProperty.call(JSON.parse(raw), 'emp01_2026-07-01_cc_1'), '空值不应落存储');
  });
  check('H5 非法类型混合：整表任一值非法 → 整表降级 {}（静默，不抛错）', () => {
    store.setItem(P + 'piecework_custom_col_values', '{"a":"汉字","b":true}');
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), {});
    store.setItem(P + 'piecework_custom_col_values', '{"a":"汉字","b":null}');
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), {});
  });

  // ---------- I. RoomProduction 数值链路回归（parseNumberMap 语义不变） ----------
  store.reset();
  setSession();
  check('I1 切根重量表：number round-trip 无损，仍为 number 类型', () => {
    saveRoomExtraColValues({ 'A01_day': 12.5, 'A01_night': 8, 'B02_day': 0 });
    const v = loadRoomExtraColValues();
    assert.deepStrictEqual(v, { 'A01_day': 12.5, 'A01_night': 8, 'B02_day': 0 });
    assert.strictEqual(typeof v['A01_day'], 'number');
    assert.strictEqual(typeof v['A01_night'], 'number');
  });
  check('I2 切根重量表：字符串/汉字值 → parseNumberMap 拒绝 → 降级 {}（不混入 string map 语义）', () => {
    store.setItem(P + 'room_production_extra_col_values', '{"A01_day":"12.5","A01_night":"夜班"}');
    assert.deepStrictEqual(loadRoomExtraColValues(), {});
  });
  check('I3 自定义列数值表：number 校验保持，汉字值拒绝', () => {
    saveRoomCustomColValues({ 'A01_day_cc_1': 3, 'A01_night_cc_2': 7.25 });
    assert.deepStrictEqual(loadRoomCustomColValues(), { 'A01_day_cc_1': 3, 'A01_night_cc_2': 7.25 });
    store.setItem(P + 'room_production_custom_col_values', '{"A01_day_cc_1":"汉字"}');
    assert.deepStrictEqual(loadRoomCustomColValues(), {});
  });
  check('I4 RoomProduction 存量裸键迁移：旧 number 裸键 → scoped 迁移后仍为 number', () => {
    store.reset();
    setSession();
    store.setItem('room_production_extra_col_values', '{"A01_day":9}');
    store.setItem('room_production_custom_col_values', '{"A01_day_cc_1":4}');
    const a = loadRoomExtraColValues();
    const b = loadRoomCustomColValues();
    assert.strictEqual(a['A01_day'], 9);
    assert.strictEqual(typeof a['A01_day'], 'number');
    assert.strictEqual(b['A01_day_cc_1'], 4);
    assert.strictEqual(store.getItem(P + 'room_production_extra_col_values'), '{"A01_day":9}', '应幂等迁移到 scoped 键');
  });
  check('I5 RoomProduction 非法 JSON → 空对象不抛错', () => {
    store.reset(); setSession();
    store.setItem(P + 'room_production_extra_col_values', '{bad json');
    store.setItem(P + 'room_production_custom_col_values', 'not json');
    assert.deepStrictEqual(loadRoomExtraColValues(), {});
    assert.deepStrictEqual(loadRoomCustomColValues(), {});
  });

  const failed = results.filter(r => !r.pass);
  console.log(`\n回归用例1 结果：${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
