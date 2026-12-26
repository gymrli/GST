/**
 * QA task3 回归轮：用例 2（string map 修复版）——下载还原 + 跨设备 round-trip
 *
 * 本版基于 QA Round 1 的 qa-task3-test2-download.cjs 更新：
 *   - 自定义列数值表断言从 number 更新为 string map（汉字支持）；
 *   - 新增：服务器返回存量 number 型 payload（今天已录入形态）→ 还原后
 *     loadColValueMap 返回 String，且回存 round-trip 后仍为字符串；
 *   - 新增：RoomProduction number 表还原回归（还原后仍为 number）。
 *
 * 覆盖：
 *   A. 下载还原：7 个新 data_type → 还原到 mogu_u30_ 前缀键（JSON 非 raw 分支）
 *   B. 还原消息文案
 *   C. 跨设备 round-trip：汉字值/整数字符串逐键一致
 *   D. 空快照保护
 *   E. LOCAL_DATA_RESTORED_EVENT 事件明细
 *   F. 存量 number payload 兼容（string map 规范化）
 *   G. RoomProduction 数值表还原回归
 *
 * 运行：node docs/qa-task3-test2-download.cjs
 */
'use strict';
const path = require('path');
const assert = require('assert');
const { installBrowserShims } = require(path.join(__dirname, 'qa-task2-shim.cjs'));

const store = installBrowserShims();

const USER_ID = 30;
const P = `mogu_u${USER_ID}_`;
const RESTORED_EVENT = 'mogu-local-data-restored';

let capturedUploads = []; // 设备 A 上报载荷
let latestData = [];      // /api/data/latest 返回的记录数组
let restoreEventDetail = null;

globalThis.fetch = async (url, options = {}) => {
  const bodyStr = typeof options.body === 'string' ? options.body : '';
  if (url.includes('/api/upload/batch')) {
    capturedUploads.push(JSON.parse(bodyStr));
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  }
  if (url.includes('/api/operation/log')) {
    return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
  }
  if (url.includes('/api/data/latest')) {
    return { ok: true, status: 200, json: async () => ({ success: true, data: latestData }) };
  }
  return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
};

const colSettings = require('./qa-task3-bundle-colSettings.cjs');
const backup = require('./qa-task3-bundle-userDataBackup.cjs');

const {
  getDisplayName, loadColRenames, saveColRenames,
  loadSimpleCustomColumns, saveSimpleCustomColumns,
  loadColValueMap, saveColValueMap,
  loadRoomExtraColValues, loadRoomCustomColValues,
  DATA_TYPE_PIECEWORK_COL_RENAMES, DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS,
  DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, DATA_TYPE_ANALYSIS_COL_RENAMES,
  DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS, DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES,
  DATA_TYPE_ROOM_COL_RENAMES,
} = colSettings;

const SEVEN_TYPES = [
  'piecework_col_renames', 'piecework_custom_columns', 'piecework_custom_col_values',
  'production_analysis_col_renames', 'production_analysis_custom_columns',
  'production_analysis_custom_col_values', 'room_production_col_renames',
];

const results = [];
async function check(name, fn) {
  try { await fn(); results.push({ name, pass: true }); console.log(`  PASS  ${name}`); }
  catch (e) { results.push({ name, pass: false, err: e.message }); console.log(`  FAIL  ${name}\n        ${e.message}`); }
}

function setSession() {
  store.setItem('mogu_user_session', JSON.stringify({
    user: { id: USER_ID, username: 'qa_u30' },
    token: 'qa-token',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }));
}

/** 设备 A 的完整配置（含菇类两层映射 + 日/月两套行键 + 汉字值） */
const deviceA = {
  renames: {
    piecework: {
      columns: { department: '车间', shift: '班别', roomNumber: '生育室', output: '当月产量', wage: '当月工资' },
      mushrooms: { mushrooms: { mt_001: '香菇重量', mt_002: '平菇重量' } },
    },
    analysis: {
      columns: { factory: '大棚', totalOutput: '月总产(kg)' },
      mushrooms: { mushroomsKg: { mt_001: '香菇(kg)', mt_002: '平菇(kg)' }, mushroomsPct: { mt_001: '香菇占比' } },
    },
    room: {
      columns: { harvestDate: '采收日', totalOutput: '合计产量', dayTotal: '白班产量', dayExtra: '修脚重', nightTotal: '夜班产量', nightExtra: '修脚重' },
      mushrooms: { dayMushrooms: { mt_001: '白班香菇(kg)' }, nightMushrooms: { mt_001: '夜班香菇(kg)' } },
    },
  },
  pieceworkCols: [
    { id: 'cc_1', name: '夜班补助', visible: true },
    { id: 'cc_2', name: '水质记录', visible: false },
  ],
  pieceworkValues: {
    'emp01_2026-07-15_cc_1': '夜班补助',  // 日模式行键，汉字值
    'emp01_2026-07-16_cc_1': '张三班',    // 汉字值
    'emp01_2026-07_cc_1': '1200',         // 月模式行键，整数字符串
    'emp02_2026-07_cc_1': '800',
  },
  analysisCols: [{ id: 'cc_9', name: '水电费', visible: true }],
  analysisValues: { '2026-07-15_cc_9': '夜班', '2026-07-20_cc_9': '66' },
};

(async () => {
  console.log('=== task3 回归用例2：下载还原 + 跨设备 round-trip（string map 汉字支持） ===');

  globalThis.window.addEventListener(RESTORED_EVENT, (e) => { restoreEventDetail = e.detail; });

  // ---------- 设备 A：写配置并上传 ----------
  setSession();
  saveColRenames(DATA_TYPE_PIECEWORK_COL_RENAMES, deviceA.renames.piecework);
  saveColRenames(DATA_TYPE_ANALYSIS_COL_RENAMES, deviceA.renames.analysis);
  saveColRenames(DATA_TYPE_ROOM_COL_RENAMES, deviceA.renames.room);
  saveSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS, deviceA.pieceworkCols);
  saveColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, deviceA.pieceworkValues);
  saveSimpleCustomColumns(DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS, deviceA.analysisCols);
  saveColValueMap(DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES, deviceA.analysisValues);

  capturedUploads = [];
  await backup.uploadAllUserData();
  const payloadByType = {};
  for (const r of capturedUploads) for (const it of r.items) payloadByType[it.data_type] = it.payload;

  // ---------- 设备 B：同账号、全新本地环境 ----------
  store.reset();
  setSession();
  latestData = SEVEN_TYPES.map((t, i) => ({
    data_type: t,
    payload: payloadByType[t],
    upload_time: new Date(Date.now() - (1000 - i) * 1000).toISOString(),
  }));

  const dl1 = await backup.downloadAllUserData();
  await check('A1 下载返回 success=true', () => assert.strictEqual(dl1.success, true, dl1.message));
  await check('A2 7 个新 data_type 还原到 mogu_u30_ 前缀键且值与设备 A 一致', () => {
    for (const t of SEVEN_TYPES) {
      const raw = store.getItem(P + t);
      assert.ok(raw != null, `${P + t} 不存在`);
      assert.deepStrictEqual(JSON.parse(raw), payloadByType[t], `${P + t} 值不一致`);
      assert.ok(dl1.restoredLocalKeys.includes(P + t), `restoredLocalKeys 缺少 ${P + t}`);
    }
  });
  await check('A3 非 raw 分支：localStorage 落盘为 JSON 文本（无双引号二次包装）', () => {
    const raw = store.getItem(P + 'piecework_col_renames');
    const parsed = JSON.parse(raw);
    assert.strictEqual(typeof parsed, 'object', '应为对象');
    assert.strictEqual(parsed.columns.department, '车间', '值应可直接解析');
  });
  await check('B1 还原消息包含「设置已同步」与 7 个新设置中文名', () => {
    assert.ok(dl1.message.includes('设置已同步'), `message=${dl1.message}`);
    for (const n of ['员工计件列名映射', '员工计件自定义列', '员工计件自定义列数值',
      '产能集成列名映射', '产能集成自定义列', '产能集成自定义列数值', '厂房产能列名映射']) {
      assert.ok(dl1.message.includes(n), `缺少「${n}」，message=${dl1.message}`);
    }
  });
  await check('B2 设置类不显示「N 条」', () => {
    assert.ok(!/列名映射 \d+ 条/.test(dl1.message), `message=${dl1.message}`);
  });
  await check('E1 LOCAL_DATA_RESTORED_EVENT 携带还原明细（含 7 个 scoped 键）', () => {
    assert.ok(restoreEventDetail, '事件未派发');
    for (const t of SEVEN_TYPES) {
      assert.ok(restoreEventDetail.restoredLocalKeys.includes(P + t), `事件明细缺少 ${P + t}`);
    }
  });

  // ---------- 设备 B：用业务读取侧验证 round-trip 无损 ----------
  await check('C1 renames round-trip：菇类两层映射逐 typeId 一致', () => {
    const rp = loadColRenames(DATA_TYPE_PIECEWORK_COL_RENAMES);
    assert.deepStrictEqual(rp, deviceA.renames.piecework);
    assert.strictEqual(getDisplayName('香菇(kg)', rp, 'mushrooms', 'mt_001'), '香菇重量');
    assert.strictEqual(getDisplayName('香菇(kg)', rp, 'mushrooms', 'mt_999'), '香菇(kg)'); // 增删菇类后孤儿键无害
  });
  await check('C2 三页 renames（含 RoomProduction dayExtra=修脚重）全部还原', () => {
    assert.deepStrictEqual(loadColRenames(DATA_TYPE_ANALYSIS_COL_RENAMES), deviceA.renames.analysis);
    const rr = loadColRenames(DATA_TYPE_ROOM_COL_RENAMES);
    assert.strictEqual(getDisplayName('切根重量(kg)', rr, 'dayExtra'), '修脚重');
    assert.deepStrictEqual(rr, deviceA.renames.room);
  });
  await check('C3 自定义列定义 round-trip（列名含汉字，含 visible=false）', () => {
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_PIECEWORK_CUSTOM_COLUMNS), deviceA.pieceworkCols);
    assert.deepStrictEqual(loadSimpleCustomColumns(DATA_TYPE_ANALYSIS_CUSTOM_COLUMNS), deviceA.analysisCols);
  });
  await check('C4 字符串表 round-trip：汉字「夜班补助」「张三班」与整数字符串逐键一致且为 string', () => {
    const v = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
    assert.strictEqual(v['emp01_2026-07-15_cc_1'], '夜班补助');
    assert.strictEqual(v['emp01_2026-07-16_cc_1'], '张三班');
    assert.strictEqual(v['emp01_2026-07_cc_1'], '1200');
    assert.strictEqual(typeof v['emp01_2026-07-15_cc_1'], 'string');
    assert.strictEqual(typeof v['emp01_2026-07_cc_1'], 'string');
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_ANALYSIS_CUSTOM_COL_VALUES), deviceA.analysisValues);
  });
  await check('C5 删除列清数值：移除 cc_1 后仅 _cc_1 结尾键被清理', () => {
    // 复现 hook removeByColId 的清理语义（后缀 `_`+colId）
    const v = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
    const suffix = '_cc_1';
    const next = {};
    for (const [k, val] of Object.entries(v)) {
      if (!k.endsWith(suffix)) next[k] = val;
    }
    saveColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, next);
    const after = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
    assert.deepStrictEqual(after, {}, 'cc_1 的日/月数值应全部被清理');
  });

  // ---------- D. 空快照保护（在后续 F/G 重置环境前执行） ----------
  restoreEventDetail = null;
  latestData = [{
    data_type: 'piecework_col_renames',
    payload: {},
    upload_time: new Date(Date.now() + 60_000).toISOString(), // 比本地新
  }];
  const dl2 = await backup.downloadAllUserData();
  await check('D1 空快照被跳过（skippedEmpty 含 piecework_col_renames）', () => {
    assert.ok(dl2.skippedEmpty.includes('piecework_col_renames'), `skippedEmpty=${JSON.stringify(dl2.skippedEmpty)}`);
  });
  await check('D2 空快照不覆盖非空本地（还原值保持设备 A 配置）', () => {
    assert.deepStrictEqual(loadColRenames(DATA_TYPE_PIECEWORK_COL_RENAMES), deviceA.renames.piecework);
  });

  // ---------- F. 存量 number payload 兼容（今天已录入的数据形态） ----------
  store.reset();
  setSession();
  const legacyNumberPayload = {
    'emp01_2026-07-15_cc_1': 50,   // 旧版本按 number 录入
    'emp01_2026-07_cc_1': 1200,
  };
  latestData = [{
    data_type: 'piecework_custom_col_values',
    payload: legacyNumberPayload,
    upload_time: new Date(Date.now()).toISOString(),
  }];
  const dl3 = await backup.downloadAllUserData();
  await check('F1 存量 number payload 还原成功', () => {
    assert.strictEqual(dl3.success, true, dl3.message);
    assert.strictEqual(store.getItem(P + 'piecework_custom_col_values'), '{"emp01_2026-07-15_cc_1":50,"emp01_2026-07_cc_1":1200}',
      '还原落盘应保留原样（规范化只发生在业务读取侧 parseStringMap）');
  });
  await check('F2 存量 number → loadColValueMap 返回 String 且回存 round-trip 后仍为字符串', () => {
    const v = loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES);
    assert.strictEqual(v['emp01_2026-07-15_cc_1'], '50');
    assert.strictEqual(v['emp01_2026-07_cc_1'], '1200');
    assert.strictEqual(typeof v['emp01_2026-07-15_cc_1'], 'string');
    // 模拟 hook 持久化 effect 回存
    saveColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES, v);
    assert.strictEqual(store.getItem(P + 'piecework_custom_col_values'),
      '{"emp01_2026-07-15_cc_1":"50","emp01_2026-07_cc_1":"1200"}',
      '回存后存储应已规范化为字符串');
    assert.deepStrictEqual(loadColValueMap(DATA_TYPE_PIECEWORK_CUSTOM_COL_VALUES), {
      'emp01_2026-07-15_cc_1': '50', 'emp01_2026-07_cc_1': '1200',
    }, 'round-trip 后仍为字符串');
  });

  // ---------- G. RoomProduction 数值表还原回归（number 校验不变） ----------
  store.reset();
  setSession();
  latestData = [
    { data_type: 'room_production_extra_col_values', payload: { 'A01_day': 12.5, 'A01_night': 8 }, upload_time: new Date(Date.now()).toISOString() },
    { data_type: 'room_production_custom_col_values', payload: { 'A01_day_cc_1': 3 }, upload_time: new Date(Date.now()).toISOString() },
  ];
  const dl4 = await backup.downloadAllUserData();
  await check('G1 RoomProduction 数值表还原后 loadRoomExtraColValues 仍为 number', () => {
    assert.strictEqual(dl4.success, true, dl4.message);
    const v = loadRoomExtraColValues();
    assert.deepStrictEqual(v, { 'A01_day': 12.5, 'A01_night': 8 });
    assert.strictEqual(typeof v['A01_day'], 'number');
    assert.strictEqual(typeof v['A01_night'], 'number');
    const c = loadRoomCustomColValues();
    assert.deepStrictEqual(c, { 'A01_day_cc_1': 3 });
    assert.strictEqual(typeof c['A01_day_cc_1'], 'number');
  });

  const failed = results.filter(r => !r.pass);
  console.log(`\n回归用例2 结果：${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
