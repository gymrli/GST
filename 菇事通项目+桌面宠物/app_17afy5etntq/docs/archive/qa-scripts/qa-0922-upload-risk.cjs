/**
 * QA 验证脚本：上传「历史数据（跨月）覆盖/消除」风险检测 + 弹窗确认（2026-09-22 用户需求）
 *
 * 验证内容：
 *   A. computeEliminatedRisk 纯函数（esbuild 打包真实实现交叉验证）
 *   B. userDataBackup 上传链路接线（风险扫描 + 确认门闩 + 取消中止）
 *   C. Layout.tsx 弹窗接线落盘
 *   D. 端到端场景串联（含「先下载合并后上传可解除风险」）
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.workbuddy/qa_dataMerge.cjs');

// esbuild JS API 打包真实实现（Windows 下 .bin/esbuild 是 shell 包装，不要调用）
require(path.join(ROOT, 'node_modules/esbuild')).buildSync({
  entryPoints: [path.join(ROOT, 'src/services/dataMerge.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  tsconfig: path.join(ROOT, 'tsconfig.app.json'),
  outfile: OUT,
  logLevel: 'silent',
});
const { computeEliminatedRisk, mergeRecordArraysLocalFirst, mergeKeyedMapsLocalFirst } = require(OUT);

let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('  [PASS] ' + name); }
  catch (e) { fail++; console.log('  [FAIL] ' + name + ' -- ' + e.message); }
}
const backupSrc = fs.readFileSync(path.join(ROOT, 'src/services/userDataBackup.ts'), 'utf8');
const layoutSrc = fs.readFileSync(path.join(ROOT, 'src/components/Layout.tsx'), 'utf8');
const grep = (src, pattern) => (src.match(new RegExp(pattern, 'g')) || []).length;

console.log('===== A. computeEliminatedRisk 纯函数 =====');
check('A1 服务器有本地没有的跨月记录 → 计数与月份正确', () => {
  const local = [{ id: 'a', year: 2026, month: 9 }];
  const server = [
    { id: 'a', year: 2026, month: 9 },
    { id: 'h1', year: 2026, month: 6 },
    { id: 'h2', year: 2026, month: 7 },
    { id: 'h3', year: 2026, month: 6 },
  ];
  const risk = computeEliminatedRisk(local, server);
  assert.strictEqual(risk.missingCount, 3);
  assert.deepStrictEqual(risk.missingMonths, ['2026-06', '2026-07']);
});
check('A2 本地全量包含服务器 → 零消除（正常上传）', () => {
  const local = [{ id: 'a', year: 2026, month: 8 }, { id: 'b', year: 2026, month: 9 }];
  const server = [{ id: 'a', year: 2026, month: 8 }];
  const risk = computeEliminatedRisk(local, server);
  assert.strictEqual(risk.missingCount, 0);
  assert.deepStrictEqual(risk.missingMonths, []);
});
check('A3 同 id 内容不同 → 本地版本取代，不算消除（删除/修正合法）', () => {
  const local = [{ id: 'a', year: 2026, month: 9, qty: 5 }];
  const server = [{ id: 'a', year: 2026, month: 9, qty: 999 }];
  const risk = computeEliminatedRisk(local, server);
  assert.strictEqual(risk.missingCount, 0);
});
check('A4 键值映射：服务器月份键本地缺失 → 计数 + 月份（人工成本）', () => {
  const local = { '2026-09': { amount: 100 } };
  const server = { '2026-08': { amount: 50 }, '2026-09': { amount: 100 } };
  const risk = computeEliminatedRisk(local, server);
  assert.strictEqual(risk.missingCount, 1);
  assert.deepStrictEqual(risk.missingMonths, ['2026-08']);
});
check('A5 容错：null/标量入参不抛错', () => {
  assert.strictEqual(computeEliminatedRisk(null, null).missingCount, 0);
  assert.strictEqual(computeEliminatedRisk('x', [{ id: 'a' }]).missingCount, 1);
  assert.strictEqual(computeEliminatedRisk([{ id: 'a' }], 'str').missingCount, 0);
});
check('A6 月份提取：date 字符串字段（YYYY-MM-DD）与 year/month 数值字段都支持', () => {
  const risk = computeEliminatedRisk([], [{ date: '2026-05-11' }, { year: 2026, month: 4 }, { id: 'x' }]);
  assert.strictEqual(risk.missingCount, 3);
  assert.deepStrictEqual(risk.missingMonths, ['2026-04', '2026-05']);
});

console.log('===== B. userDataBackup 上传链路接线 =====');
check('B1 uploadAllUserData 增加 options.onRiskConfirm 参数', () => {
  assert.ok(/options\?: \{/.test(backupSrc));
  assert.ok(/onRiskConfirm\?: \(report: UploadRiskReport\) => Promise<boolean>;/.test(backupSrc));
});
check('B2 风险扫描函数存在且请求服务器最新快照', () => {
  assert.ok(/async function collectUploadRiskReport\(/.test(backupSrc));
  assert.ok(/\/api\/data\/latest\?user_id=\$\{userId\}/.test(backupSrc));
});
check('B3 仅对「有变更且将被上传」的业务数据项检测（设置项/配置表跳过）', () => {
  assert.ok(/if \(!item \|\| !isMergeableBusinessItem\(item\)\) continue;/.test(backupSrc));
});
check('B4 风险门闩在上传循环前，取消则中止且零上传', () => {
  assert.ok(/const riskReport = await collectUploadRiskReport\(userId, changedBusinessItems\);/.test(backupSrc));
  assert.ok(/if \(riskReport\.totalMissing > 0 && options\?\.onRiskConfirm\) \{/.test(backupSrc));
  assert.ok(/if \(!confirmed\) \{[\s\S]{0,400}uploadedCount: 0,\s*skippedCount: 0,/.test(backupSrc));
});
check('B5 扫描失败不阻塞上传（try/catch 返回空报告）', () => {
  assert.ok(/风险扫描失败不阻塞上传/.test(backupSrc));
});
check('B6 「空快照不覆盖」等既有保护仍在', () => {
  assert.ok(grep(backupSrc, 'skippedEmpty\\.push\\(dataType\\)') >= 3);
});

console.log('===== C. Layout.tsx 弹窗接线 =====');
check('C1 导入 UploadRiskReport 类型', () => {
  assert.ok(/type UploadRiskReport,/.test(layoutSrc));
});
check('C2 uploadRiskState 状态与 resolveUploadRisk 处理器', () => {
  assert.ok(/const \[uploadRiskState, setUploadRiskState\] = useState<\{/.test(layoutSrc));
  assert.ok(/const resolveUploadRisk = useCallback\(\(ok: boolean\) =>/.test(layoutSrc));
});
check('C3 onRiskConfirm 接线到上传调用（Promise 化弹窗确认）', () => {
  assert.ok(/onRiskConfirm: \(report\) => new Promise<boolean>\(\(resolve\) => \{\s*setUploadRiskState\(\{ report, resolve \}\);/.test(layoutSrc));
});
check('C4 弹窗渲染：风险明细列表 + 「仍要上传（覆盖）」与「取消上传（推荐）」双按钮', () => {
  assert.ok(/uploadRiskState && \(/.test(layoutSrc));
  assert.ok(/仍要上传（覆盖）/.test(layoutSrc));
  assert.ok(/取消上传（推荐）/.test(layoutSrc));
  assert.ok(/entry\.missingMonths/.test(layoutSrc));
});

console.log('===== D. 端到端场景串联 =====');
check('D1 场景：本机只剩 9 月数据、服务器有 8+9 月 → 检出 2 条跨月消除风险', () => {
  const local = [{ id: 's1', year: 2026, month: 9 }];
  const server = [{ id: 's1', year: 2026, month: 9 }, { id: 's2', year: 2026, month: 8 }, { id: 's3', year: 2026, month: 8 }];
  const risk = computeEliminatedRisk(local, server);
  assert.strictEqual(risk.missingCount, 2);
  assert.deepStrictEqual(risk.missingMonths, ['2026-08']);
});
check('D2 场景：先「下载数据」合并（本地优先）后再上传 → 消除风险归零', () => {
  const local = [{ id: 's1', year: 2026, month: 9 }];
  const server = [{ id: 's1', year: 2026, month: 9 }, { id: 's2', year: 2026, month: 8 }];
  const { merged } = mergeRecordArraysLocalFirst(local, server);
  const risk = computeEliminatedRisk(merged, server);
  assert.strictEqual(risk.missingCount, 0, '合并后的并集上传不会消除任何数据');
  assert.strictEqual(merged.length, 2);
});
check('D3 场景：映射类（人工成本）同样「先合并后上传」风险归零', () => {
  const local = { '2026-09': { amount: 100 } };
  const server = { '2026-08': { amount: 50 }, '2026-09': { amount: 100 } };
  const { merged } = mergeKeyedMapsLocalFirst(local, server);
  const risk = computeEliminatedRisk(merged, server);
  assert.strictEqual(risk.missingCount, 0);
});

console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
process.exit(fail > 0 ? 1 : 0);
