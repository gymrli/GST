/**
 * QA 用例 2：下载还原（downloadAllUserData）
 * 验证：/api/data/latest 含 4 个新 data_type 时还原到 mogu_u30_ 前缀键；
 *       空快照不覆盖非空本地；还原消息含「设置已同步」与 4 个设置名；
 *       LOCAL_DATA_RESTORED_EVENT 事件携带还原明细。
 * 运行：node docs/qa-task2-test2-download.cjs
 */
'use strict';
const path = require('path');
const assert = require('assert');
const { installBrowserShims } = require(path.join(__dirname, 'qa-task2-shim.cjs'));

const store = installBrowserShims();

const USER_ID = 30;
const P = `mogu_u${USER_ID}_`;
const serverPayloads = {
  'piecework_col_visibility': { department: true, shift: true, mushrooms: false, wage: true },
  'production_analysis_col_visibility': { factory: false, totalOutput: true, mushroomsKg: true, mushroomsPct: false },
  'room_production_col_visibility': { roomNumber: true, harvestDate: false, dayTotal: true, nightMushrooms: false, nightExtra: true },
  'room_production_custom_columns': [
    { id: 's1', name: '分级产量', shift: 'day', visible: true },
  ],
  'room_production_extra_col_values': { 'B-01_day': 8.8, 'B-02_night': 2 },
  'room_production_custom_col_values': { 'B-01_day_s1': 5 },
};
// 切根列名为裸字符串，单独放（不能进 JSON 化的 serverPayloads 校验）
const RAW_NAME_PAYLOAD = '切根重量(kg)synced';
const RESTORED_EVENT = 'mogu-local-data-restored';

const results = [];
async function check(name, fn) {
  try { await fn(); results.push({ name, pass: true }); console.log(`  PASS  ${name}`); }
  catch (e) { results.push({ name, pass: false, err: e.message }); console.log(`  FAIL  ${name}\n        ${e.message}`); }
}

let latestData = []; // /api/data/latest 返回的记录数组
let restoreEventDetail = null;

globalThis.fetch = async (url) => {
  if (url.includes('/api/operation/log')) {
    return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
  }
  if (url.includes('/api/data/latest')) {
    return { ok: true, status: 200, json: async () => ({ success: true, data: latestData }) };
  }
  return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
};

(async () => {
  console.log('=== 用例2：下载还原（含 4 个新 data_type） ===');

  const backup = require('./qa-task2-bundle-userDataBackup.cjs');

  // 登录态
  store.setItem('mogu_user_session', JSON.stringify({
    user: { id: USER_ID, username: 'qa_u30' },
    token: 'qa-token',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  }));

  // 订阅还原完成事件（验证 PRD「还原事件响应」）
  globalThis.window.addEventListener(RESTORED_EVENT, (e) => { restoreEventDetail = e.detail; });

  // 2.1 首次下载：7 个新 data_type 全量还原
  latestData = Object.keys(serverPayloads).map((t, i) => ({
    data_type: t,
    payload: serverPayloads[t],
    upload_time: new Date(Date.now() - (1000 - i) * 1000).toISOString(),
  }));
  latestData.push({ data_type: 'room_production_extra_col_name', payload: RAW_NAME_PAYLOAD, upload_time: new Date().toISOString() });

  const dl1 = await backup.downloadAllUserData();
  check('下载返回 success=true', () => assert.strictEqual(dl1.success, true, dl1.message));
  check('还原消息包含「设置已同步」', () => {
    assert.ok(dl1.message.includes('设置已同步'), `message=${dl1.message}`);
  });
  check('还原消息包含 7 个设置名（表头设置/自定义列/切根列名与数值）', () => {
    for (const n of ['员工计件表头设置', '产能集成表头设置', '厂房产能表头设置', '厂房产能自定义列',
      '厂房产能切根列名', '厂房产能切根数值', '厂房产能自定义列数值']) {
      assert.ok(dl1.message.includes(n), `缺少「${n}」，message=${dl1.message}`);
    }
  });
  check('6 个 JSON 设置还原到 mogu_u30_ 前缀键且值正确', () => {
    for (const t of Object.keys(serverPayloads)) {
      const raw = store.getItem(P + t);
      assert.ok(raw != null, `${P + t} 不存在`);
      assert.deepStrictEqual(JSON.parse(raw), serverPayloads[t], `${P + t} 值不等于服务端 payload`);
      assert.ok(dl1.restoredLocalKeys.includes(P + t), `restoredLocalKeys 缺少 ${P + t}`);
    }
  });
  check('切根列名还原为裸字符串（未被 JSON 引号包装）', () => {
    const raw = store.getItem(P + 'room_production_extra_col_name');
    assert.strictEqual(raw, RAW_NAME_PAYLOAD, `实际值=${raw}`);
    assert.ok(dl1.restoredLocalKeys.includes(P + 'room_production_extra_col_name'));
  });
  check('设置类不显示「N 条」且不出现在条数明细中', () => {
    assert.ok(!/表头设置 \d+ 条/.test(dl1.message), `message=${dl1.message}`);
  });
  check('LOCAL_DATA_RESTORED_EVENT 携带还原明细（含 scoped 键）', () => {
    assert.ok(restoreEventDetail, '事件未派发');
    for (const t of Object.keys(serverPayloads)) {
      assert.ok(restoreEventDetail.restoredLocalKeys.includes(P + t), `事件明细缺少 ${P + t}`);
    }
  });

  // 2.2 空快照保护：服务器某设置返回空对象且比本地新 → 不覆盖非空本地
  restoreEventDetail = null;
  latestData = [{
    data_type: 'piecework_col_visibility',
    payload: {},
    upload_time: new Date(Date.now() + 60_000).toISOString(), // 更新
  }];
  const dl2 = await backup.downloadAllUserData();
  check('空快照被跳过（skippedEmpty 含 piecework_col_visibility）', () => {
    assert.ok(dl2.skippedEmpty.includes('piecework_col_visibility'), `skippedEmpty=${JSON.stringify(dl2.skippedEmpty)}`);
  });
  check('空快照不覆盖非空本地（scoped 键值保持首次下载值）', () => {
    assert.deepStrictEqual(JSON.parse(store.getItem(P + 'piecework_col_visibility')), serverPayloads['piecework_col_visibility']);
  });
  check('空快照跳过项不出现在「设置已同步」名单', () => {
    assert.ok(!dl2.message.includes('员工计件表头设置'), `message=${dl2.message}`);
    assert.ok(dl2.message.includes('服务器快照为空'), `message=${dl2.message}`);
  });

  const failed = results.filter(r => !r.pass);
  console.log(`\n用例2 结果：${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(2); });
