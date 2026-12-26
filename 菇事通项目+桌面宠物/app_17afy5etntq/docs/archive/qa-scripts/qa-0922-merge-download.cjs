/**
 * QA 验证脚本：「下载数据」改为本地优先合并新增（2026-09-22 用户反馈修复）
 *
 * 验证内容：
 *   A. 数组记录合并（本地优先）：同主键保本地、服务器独有追加、空值/无主键/库房号/年份主键
 *   B. 键值映射合并（本地优先）：人工成本月度录入等
 *   C. 载荷合并分派总入口：数组 / 对象 / 标量回退
 *   D. userDataBackup.downloadAllUserData 接线落盘核验（含设置项仍为服务器覆盖）
 *
 * 用法：node docs/qa-0922-merge-download.cjs
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy/qa_dataMerge.cjs');

// 1) esbuild 打包真实实现（交叉验证，避免测试代码自证）
// Windows 下 node_modules/.bin/esbuild 是 shell 包装，直接走 esbuild JS API
require(path.join(ROOT, 'node_modules/esbuild')).buildSync({
  entryPoints: [path.join(ROOT, 'src/services/dataMerge.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  tsconfig: path.join(ROOT, 'tsconfig.app.json'),
  outfile: OUT,
  logLevel: 'silent',
});
const { mergeRecordArraysLocalFirst, mergeKeyedMapsLocalFirst, mergeBusinessPayload, recordKeyOf } = require(OUT);

let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('  [PASS] ' + name); }
  catch (e) { fail++; console.log('  [FAIL] ' + name + ' -- ' + e.message); }
}
const src = fs.readFileSync(path.join(ROOT, 'src/services/userDataBackup.ts'), 'utf8');
const grepCount = (pattern) => (src.match(new RegExp(pattern, 'g')) || []).length;

console.log('===== A. 记录数组合并（本地优先） =====');
check('A1 同 id 冲突：保留本地版本，服务器版本不覆盖', () => {
  const local = [{ id: 'r1', name: '张三', qty: 10 }];
  const remote = [{ id: 'r1', name: '张三', qty: 999 }];
  const { merged, addedCount } = mergeRecordArraysLocalFirst(local, remote);
  assert.strictEqual(merged.length, 1);
  assert.strictEqual(merged[0].qty, 10, '本地 10 应保留');
  assert.strictEqual(addedCount, 0);
});
check('A2 服务器独有记录追加（本地在前，顺序稳定）', () => {
  const local = [{ id: 'a' }, { id: 'b' }];
  const remote = [{ id: 'b' }, { id: 'c' }, { id: 'd' }];
  const { merged, addedCount } = mergeRecordArraysLocalFirst(local, remote);
  assert.deepStrictEqual(merged.map(r => r.id), ['a', 'b', 'c', 'd']);
  assert.strictEqual(addedCount, 2);
});
check('A3 本地为空 → 全量取服务器', () => {
  const { merged, addedCount } = mergeRecordArraysLocalFirst([], [{ id: 'x' }, { id: 'y' }]);
  assert.strictEqual(merged.length, 2);
  assert.strictEqual(addedCount, 2);
});
check('A4 服务器为空 → 本地原样保留（不丢数据）', () => {
  const local = [{ id: 'x' }];
  const { merged, addedCount } = mergeRecordArraysLocalFirst(local, []);
  assert.strictEqual(merged.length, 1);
  assert.strictEqual(addedCount, 0);
});
check('A5 双方为空 / 入参 null → []（不抛错）', () => {
  assert.deepStrictEqual(mergeRecordArraysLocalFirst(null, undefined).merged, []);
  assert.deepStrictEqual(mergeRecordArraysLocalFirst([], []).merged, []);
});
check('A6 无主键记录：同内容 JSON 去重，不同内容追加', () => {
  const local = [{ k: 1 }];
  const remote = [{ k: 1 }, { k: 2 }];
  const { merged, addedCount } = mergeRecordArraysLocalFirst(local, remote);
  assert.strictEqual(merged.length, 2);
  assert.strictEqual(addedCount, 1);
});
check('A7 库房管理卡：roomNo 为主键（同房间号保本地）', () => {
  const local = [{ roomNo: '1号', inStockDate: '2026-09-01' }];
  const remote = [{ roomNo: '1号', inStockDate: '2026-08-01' }, { roomNo: '2号', inStockDate: '2026-08-02' }];
  const { merged, addedCount } = mergeRecordArraysLocalFirst(local, remote);
  assert.strictEqual(merged.length, 2);
  assert.strictEqual(merged[0].inStockDate, '2026-09-01', '1号保本地');
  assert.strictEqual(merged[1].roomNo, '2号');
  assert.strictEqual(addedCount, 1);
});
check('A8 每日装袋量：year 为主键', () => {
  const local = [{ year: 2026, dailyQty: 100 }];
  const remote = [{ year: 2026, dailyQty: 50 }, { year: 2025, dailyQty: 80 }];
  const { merged, addedCount } = mergeRecordArraysLocalFirst(local, remote);
  assert.strictEqual(merged.length, 2);
  assert.strictEqual(merged[0].dailyQty, 100);
  assert.strictEqual(addedCount, 1);
});
check('A9 纯函数：不修改传入数组（原引用内容不变）', () => {
  const local = [{ id: 'a' }];
  const remote = [{ id: 'b' }];
  mergeRecordArraysLocalFirst(local, remote);
  assert.strictEqual(local.length, 1);
  assert.strictEqual(remote.length, 1);
});
check('A10 考勤记录主键：employeeId|date|groupId 也能去重', () => {
  assert.strictEqual(recordKeyOf({ employeeId: 'e1', date: '2026-09-01', groupId: 'g1' }), 'ek:e1|2026-09-01|g1');
  const local = [{ employeeId: 'e1', date: '2026-09-01', groupId: 'g1', status: '出勤' }];
  const remote = [{ employeeId: 'e1', date: '2026-09-01', groupId: 'g1', status: '半天' }];
  const { merged, addedCount } = mergeRecordArraysLocalFirst(local, remote);
  assert.strictEqual(merged.length, 1);
  assert.strictEqual(merged[0].status, '出勤');
  assert.strictEqual(addedCount, 0);
});
check('A11 完整业务场景：本地新增不丢 + 服务器数据补齐', () => {
  const local = [{ id: '1' }, { id: '2' }, { id: '3', local: true }];
  const remote = [{ id: '1' }, { id: '2', edited: true }, { id: '4' }, { id: '5' }];
  const { merged, addedCount } = mergeRecordArraysLocalFirst(local, remote);
  assert.strictEqual(merged.length, 5, '本地 3 + 服务器独有 2');
  assert.strictEqual(addedCount, 2);
  assert.ok(merged.some(r => r.local === true), '本地新增记录必须保留');
  assert.strictEqual(merged.find(r => r.id === '2').edited, undefined, '同 id 保本地版本');
});

console.log('===== B. 键值映射合并（人工成本月度录入等） =====');
check('B1 同键保本地，服务器独有键追加', () => {
  const local = { '2026-08': { amount: 100 } };
  const remote = { '2026-08': { amount: 999 }, '2026-09': { amount: 200 } };
  const { merged, addedCount } = mergeKeyedMapsLocalFirst(local, remote);
  assert.strictEqual(merged['2026-08'].amount, 100);
  assert.strictEqual(merged['2026-09'].amount, 200);
  assert.strictEqual(addedCount, 1);
});
check('B2 非对象入参容错（null/字符串 → 空映射）', () => {
  const { merged, addedCount } = mergeKeyedMapsLocalFirst(null, 'oops');
  assert.deepStrictEqual(merged, {});
  assert.strictEqual(addedCount, 0);
  assert.deepStrictEqual(mergeKeyedMapsLocalFirst('x', { a: 1 }).merged, { a: 1 });
});

console.log('===== C. 载荷合并总入口分派 =====');
check('C1 服务器为数组 → mode=array（按主键合并）', () => {
  const r = mergeBusinessPayload([{ id: 'a' }], [{ id: 'a' }, { id: 'b' }]);
  assert.strictEqual(r.mode, 'array');
  assert.strictEqual(r.merged.length, 2);
  assert.strictEqual(r.addedCount, 1);
});
check('C2 服务器为对象 → mode=map（按键合并）', () => {
  const r = mergeBusinessPayload({ '2026-08': 1 }, { '2026-08': 2, '2026-09': 3 });
  assert.strictEqual(r.mode, 'map');
  assert.strictEqual(r.merged['2026-08'], 1);
  assert.strictEqual(r.addedCount, 1);
});
check('C3 服务器为标量/空值 → mode=replace（回退服务器值）', () => {
  assert.deepStrictEqual(mergeBusinessPayload('local', 'remote'), { merged: 'remote', addedCount: 0, mode: 'replace' });
  assert.strictEqual(mergeBusinessPayload({ a: 1 }, null).mode, 'replace');
});

console.log('===== D. userDataBackup 接线落盘核验 =====');
check('D1 已导入合并模块（合并两函数 + 上传风险检测函数）', () => {
  assert.ok(/import \{ mergeBusinessPayload, mergeRecordArraysLocalFirst, computeEliminatedRisk \} from '\.\/dataMerge'/.test(src));
});
check('D2 合并范围判定函数与三项录入数据白名单齐备', () => {
  assert.ok(/function isMergeableBusinessItem\(item: BackupItem\): boolean \{/.test(src));
  for (const t of ['production_room_cards', 'monitor_labor_cost_monthly', 'lr_bagging_daily_plan']) {
    assert.ok(new RegExp(`'${t}',`).test(src), t + ' 应在白名单');
  }
});
check('D3 裸字符串设置项不参与合并（localStorageRaw 直接 return false）', () => {
  assert.ok(/if \(item\.localStorageRaw\) return false;/.test(src));
});
check('D4 IndexedDB 数组表走本地优先合并（先读回本地再合并）', () => {
  assert.ok(/const localArr = extractAuthoritativeRecords\(\s*await adapter\.loadData\(dataType, ARRAY_TABLE_KEY\),\s*\)/.test(src));
  assert.ok(/mergeRecordArraysLocalFirst\(localArr, arr\)/.test(src));
});
check('D5 localStorage 业务表走载荷合并', () => {
  assert.ok(/mergeBusinessPayload\(localPayload, payload\)/.test(src));
});
check('D6 设置项仍以服务器为准（不可合并时原样写入服务器数组）', () => {
  assert.ok(/\? mergeRecordArraysLocalFirst\(localArr, arr\)\s*: \{ merged: arr, addedCount: 0 \}/.test(src));
  assert.ok(/if \(mergeableItem\) \{\s*const \{ merged, addedCount \} = mergeBusinessPayload/.test(src));
});
check('D7 合并新增统计与结果提示已接线', () => {
  assert.ok(/const mergedAddedCounts: Record<string, number> = \{\}/.test(src));
  assert.ok(/mergedAddedCounts\[dataType\] = addedCount/.test(src));
  assert.ok(/已按主键合并新增 \$\{mergedTotal\} 条/.test(src));
});
check('D8 下载哈希仍记录「服务器快照」哈希（保证合并并集能回传服务器）', () => {
  assert.ok(grepCount('downloadHashes\\[dataType\\] = computeHash\\(JSON\\.stringify\\(latest\\.payload\\)\\)') >= 1);
});
check('D9 「空快照不覆盖本地」保护仍在（前置 continue）', () => {
  assert.ok(grepCount('skippedEmpty\\.push\\(dataType\\)') >= 3);
});

console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
process.exit(fail > 0 ? 1 : 0);
