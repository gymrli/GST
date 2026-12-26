/**
 * QA · 前段个人产量手改 + 当日计件平均工资标识（2026-11-22）
 *
 * 用户需求（在 V0.3.76 基础上重新落地）：
 *   ① 鹿茸菇生产部-阶段计件-前段：第一阶段/第二阶段计件的「个人产量」可手动修正；
 *   ③ 阶段计件新增「当日计件平均工资」金额标识（班组长工资 = 本值 × 系数，可当场核对）。
 *
 * 口径要点：
 *   - 前段手改个人产量 → 写入 manualQuantity，此后不再跟随「每日默认产量」，可一键 ↺ 恢复；
 *   - 第三阶段仍只收整数（qtyIntegerOnly），前段允许 0.01 步长（toNonNegativeQty 保留两位小数）；
 *   - 当日计件平均工资 = Σ当日计件工资 ÷ 当日计件人数（去重），与班组长基数同口径：
 *     排除调休 / 外包 / 勾选「① 不参与班组长每日平均值」的记录（分子分母都排除）。
 *
 * 运行：node docs/qa-1122-front-manual-qty-avg-wage.cjs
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

const bundle = path.join(os.tmpdir(), 'qa-1122-dayPieceAvg.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/services/teamLeaderWage.ts')],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'error',
});
const M = require(bundle);

const rec = (o) => ({
  stageKey: 'phase1', year: 2026, month: 11, day: 22,
  name: '', position: '装袋操作工', quantity: 0, dailyWage: 0, seq: 0, unit: '袋',
  ...o,
});

console.log('\n===== A. calcDayPieceAverage =====');
assertTrue('A1', '导出 calcDayPieceAverage', typeof M.calcDayPieceAverage === 'function');
assertEq('A2', '两人 100 + 200 → 合计 300 / 2 人 / 人均 150',
  M.calcDayPieceAverage({
    records: [rec({ name: '张三', dailyWage: 100 }), rec({ name: '李四', dailyWage: 200 })],
    year: 2026, month: 11, day: 22,
  }),
  { wage: 300, count: 2, perCapita: 150, pools: [] });
assertEq('A3', '调休行不进分子分母',
  M.calcDayPieceAverage({
    records: [rec({ name: '张三', dailyWage: 100 }), rec({ name: '李四', dailyWage: 0, isOnLeave: true })],
    year: 2026, month: 11, day: 22,
  }),
  { wage: 100, count: 1, perCapita: 100, pools: [] });
assertEq('A4', '外包人员不进分子分母',
  M.calcDayPieceAverage({
    records: [rec({ name: '张三', dailyWage: 100 }), rec({ name: '外包甲', dailyWage: 999, isOutsourced: true })],
    year: 2026, month: 11, day: 22,
  }),
  { wage: 100, count: 1, perCapita: 100, pools: [] });
assertEq('A5', '空姓名行不计',
  M.calcDayPieceAverage({
    records: [rec({ name: '  ', dailyWage: 88 }), rec({ name: '张三', dailyWage: 12 })],
    year: 2026, month: 11, day: 22,
  }),
  { wage: 12, count: 1, perCapita: 12, pools: [] });
assertEq('A6', '同一人当天多岗位 → 工资累加，人数按姓名去重只算 1 人',
  M.calcDayPieceAverage({
    records: [rec({ name: '张三', position: '装袋操作工', dailyWage: 50 }), rec({ name: '张三', position: '搔菌操作工', dailyWage: 70 })],
    year: 2026, month: 11, day: 22,
  }),
  { wage: 120, count: 1, perCapita: 120, pools: [] });
assertEq('A7', '「① 不参与班组长平均值」的记录分子分母都排除',
  M.calcDayPieceAverage({
    records: [rec({ name: '张三', dailyWage: 100 }), rec({ name: '李四', dailyWage: 500 })],
    year: 2026, month: 11, day: 22,
    isExcludedFromAvg: (r) => r.name === '李四',
  }),
  { wage: 100, count: 1, perCapita: 100, pools: [] });
assertEq('A8', '「② 不参与本人计件工资」的行工资为 0，仍计入分母',
  M.calcDayPieceAverage({
    records: [rec({ name: '张三', dailyWage: 100 }), rec({ name: '李四', dailyWage: 0 })],
    year: 2026, month: 11, day: 22,
  }),
  { wage: 100, count: 2, perCapita: 50, pools: [] });
assertEq('A9', '其它日期/月份的记录不计入',
  M.calcDayPieceAverage({
    records: [
      rec({ name: '张三', dailyWage: 100 }),
      rec({ name: '李四', dailyWage: 800, day: 21 }),
      rec({ name: '王五', dailyWage: 800, month: 10 }),
    ],
    year: 2026, month: 11, day: 22,
  }),
  { wage: 100, count: 1, perCapita: 100, pools: [] });
assertEq('A10', '无人计件 → 0 / 0 / 0（除零保护）',
  // 2026-11-22：返回值新增 pools（分池明细，不分池时为空数组）
  M.calcDayPieceAverage({ records: [], year: 2026, month: 11, day: 22 }),
  { wage: 0, count: 0, perCapita: 0, pools: [] });
assertEq('A11', '小数金额保留两位（100.5 + 0.25 → 人均 50.38）',
  M.calcDayPieceAverage({
    records: [rec({ name: '张三', dailyWage: 100.5 }), rec({ name: '李四', dailyWage: 0.25 })],
    year: 2026, month: 11, day: 22,
  }).perCapita, 50.38);

console.log('\n===== B. 与班组长工资口径一致（同基数） =====');
const employees = [
  { name: '班长甲', department: '一阶段', id: 'e0' },
  { name: '张三', department: '一阶段', id: 'e1' },
  { name: '李四', department: '一阶段', id: 'e2' },
  { name: '王五', department: '一阶段', id: 'e3' },
];
const attendance = [
  { employeeId: 'e0', date: '2026-11-22', status: 'full' },
  { employeeId: 'e1', date: '2026-11-22', status: 'full' },
  { employeeId: 'e2', date: '2026-11-22', status: 'full' },
  { employeeId: 'e3', date: '2026-11-22', status: 'full' },
];
const stageRecords = [
  rec({ name: '张三', dailyWage: 300 }),
  rec({ name: '李四', dailyWage: 200 }),
  rec({ name: '王五', dailyWage: 100 }),
];
const avg = M.calcDayPieceAverage({ records: stageRecords, year: 2026, month: 11, day: 22 });
assertEq('B1', '当日计件平均工资 = (300+200+100)/3 = 200', avg.perCapita, 200);
const leader = M.calcLeaderWageMonthly({
  leaderName: '班长甲', department: '一阶段', year: 2026, month: 11,
  stageRecords, employees, attendanceRecords: attendance, coefficient: 1.2,
  recordFilter: M.leaderRecordFilterOf('phase1'),
});
assertEq('B2', '班长当日工资 = 平均 200 × 系数 1.2 = 240', leader.daily.get(22), 240);
assertEq('B3', '班长工资 ÷ 系数 = 页面上展示的平均工资', Number((leader.daily.get(22) / 1.2).toFixed(2)), avg.perCapita);

console.log('\n===== C. 源码接线 =====');
const stageSrc = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/StagePieceworkTable.tsx'), 'utf8');
const checkSrc = fs.readFileSync(path.join(ROOT, 'src/services/harvestPieceCheck.ts'), 'utf8');

assertTrue('C1', '前段记录表开启行内人工产量', /renderRecordTable\(dayRecords, \{ stickyHeader: true, quantityEditable: isFrontStage \}\)/.test(stageSrc));
assertTrue('C2', '第三阶段仍只收整数（qtyIntegerOnly）', /qtyIntegerOnly=\{isPhase3Stage\}/.test(stageSrc));
assertTrue('C3', '人工产量取值覆盖全部阶段', /const manualQty = r\.manualQuantity === true;/.test(stageSrc));
assertTrue('C4', '前段人工产量保留两位小数', /function toNonNegativeQty\(v: number\): number \{/.test(stageSrc) && /toNonNegativeQty\(r\.quantity\)/.test(stageSrc));
assertTrue('C5', '产量输入框按阶段切换整数/小数', /inputMode=\{qtyIntegerOnly \? 'numeric' : 'decimal'\}/.test(stageSrc) && /step=\{qtyIntegerOnly \? 1 : 0\.01\}/.test(stageSrc));
assertTrue('C6', '行内改产量会固化人工值（manualQuantity=true）', /if \(field === 'quantity' && !r\.groupId\) \{\s*\r?\n\s*updated\.manualQuantity = true;/.test(stageSrc));
assertTrue('C7', '页面渲染「当日计件平均工资」标识', /当日计件平均工资/.test(stageSrc));
assertTrue('C8', '标识走纯函数（与班组长基数同口径）', /calcDayPieceAverage\(\{/.test(stageSrc) && /isRecordExcludedFromLeaderAvg\(/.test(stageSrc));
assertTrue('C9', '标识显示人数与合计金额，便于核对', /\{dayPieceAvg\.count\} 人 · 合计 \{dayPieceAvg\.wage\.toFixed\(2\)\} 元/.test(stageSrc));
assertTrue('C10', '检测计件不再回退内部组 id', !/groupNameById\.get\(id\) \|\| id/.test(checkSrc) && /groupNameById\.get\(id\) \|\| '已删除的小组'/.test(checkSrc));

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  fails.forEach(f => console.log(`\n✗ ${f}`));
  process.exit(1);
}
