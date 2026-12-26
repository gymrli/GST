/**
 * QA 独立验证脚本：生产部 6 项需求回归（task #24，严过关，2026-09-21）
 *
 * 覆盖四项改动：
 *   A. 任务#21（重点，planChain 跨月导出重复行修复）——esbuild 打包真实实现，
 *      构造两相邻月份（2026-05/2026-06）均有多天接种默认产量、且 +73 落点跨月
 *      重叠同一批 phase3 候选日的合成快照，断言：
 *        A1 导出行数/列键/月份分段正确；
 *        A2 逐行五元组（搔菌日期,搔菌数量,预计采菇日期,预计采收,实际采收）无重复；
 *        A3 原 Bug 场景回归：候选日 (2026-08-14,1300,2026-09-11,1030.9,0) 至多出现一次
 *           （修复前 6 月独立分配会与 5 月 5/20 行完全撞车产生重复行）；
 *        A4 每条 phase3 候选记录日至多归一行（scratchQty>0 的行搔菌日互不相同且 ⊆ 候选集）；
 *        A5 顺延规则回归：非回退行 搔菌日 ≥ 接种+73 且 = 某候选日、采菇 = 搔菌+28；
 *           回退行（候选耗尽）搔菌日 = 接种+73、数量 0、采菇 = 接种+101；
 *        A6 逐行 预计采收 ≡ 搔菌数量 × 0.793（KG_PER_BAG_EXPECTED）；
 *        A7 单月接口行为严格不变：calcDailyProductionRows 单月结果与手算旧口径逐行全等
 *           （5 月 = 全局分配切片；6 月 = 全新分配状态下的旧口径独立分配，不共享全局指针）；
 *        B  无跨月争用快照：导出月份切片 ≡ 单月调用结果（看板不回归）；
 *        C  入参健壮性：重复/非法/空月份输入。
 *   D. 任务#20/#22/#23 落盘核验（文件内容断言，与 Grep 人工核验互为备份）。
 *
 * 打包（脚本内自动执行）：
 *   npx esbuild src/services/planChain.ts --bundle --format=cjs --platform=node \
 *     --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa0921_planChain.cjs
 * 运行：node docs/qa-0921-dept6-verify.cjs   退出码 0=全过 / 1=有失败
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');

// ---- 打包真实实现（同 qa-0920-daily-export-verify.cjs 方式） ----
const bundleOut = path.join(WB, 'qa0921_planChain.cjs');
execSync(
  `npx esbuild src/services/planChain.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile="${bundleOut}"`,
  { cwd: ROOT, stdio: 'inherit' },
);
const __ls = {};
global.localStorage = {
  getItem: (k) => (k in __ls ? __ls[k] : null),
  setItem: (k, v) => { __ls[k] = String(v); },
  removeItem: (k) => { delete __ls[k]; },
  clear: () => { for (const k of Object.keys(__ls)) delete __ls[k]; },
};
global.window = { dispatchEvent: () => {} };
const plan = require(bundleOut);
const { calcDailyProductionRows, buildDailyProductionExport } = plan;

// ---- 测试框架 ----
const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); }
  catch (e) { results.push({ name, pass: false, err: e.message }); }
}
const KG = 0.793;
const round2 = (n) => Number(n.toFixed(2));
const qk = (stage, y, m, d) => `${stage}|${y}-${m}-${d}`; // makeDefaultQuantityKey 同构（不补零）
const mkSnapshot = (qtyMap) => ({
  stagePieceworkRecords: [],
  defaultQuantities: qtyMap,
  dryingRates: {},
  roomCards: {},
});
const toExportRow = (r) => ({
  月份: r.inoculationDate.slice(0, 7),
  搔菌日期: r.scratchDate,
  '搔菌数量（袋）': r.scratchQty,
  预计采菇日期: r.harvestDate,
  '预计采收（kg）': r.expectedKg,
  '实际采收（kg）': r.actualHarvestKg,
});

// ====================================================================
// 合成快照 A（跨月争用）：接种批次 2026-05×5 + 2026-06×3，
// phase3 候选日 = 7/17, 7/22, 7/27, 8/14, 8/24（5 个）。
// 全局分配（共享指针，手算）：
//   5/05 →7/17(1000)  5/10 →7/22(1100)  5/15 →7/27(1200)
//   5/20 起点8/01，顺延取 8/14(1300)     5/25 起点8/06，顺延取 8/24(1400)
//   6/02 起点8/14（已被 5/20 占用）→ 候选耗尽回退：搔菌 8/14、数量 0
//   6/12 起点8/24（已被 5/25 占用）→ 回退：搔菌 8/24、数量 0
//   6/22 起点9/03 → 回退：搔菌 9/03、数量 0
// 修复前（逐月独立分配）6 月会取 8/14(1300)/8/24(1400)，与 5 月 5/20、5/25 行
// 五元组完全相同 → 重复行。本快照即原始 Bug 的最小复现场景。
// ====================================================================
const snapA = mkSnapshot({
  [qk('phase2', 2026, 5, 5)]: 100,
  [qk('phase2', 2026, 5, 10)]: 200,
  [qk('phase2', 2026, 5, 15)]: 300,
  [qk('phase2', 2026, 5, 20)]: 400,
  [qk('phase2', 2026, 5, 25)]: 500,
  [qk('phase2', 2026, 6, 2)]: 600,
  [qk('phase2', 2026, 6, 12)]: 700,
  [qk('phase2', 2026, 6, 22)]: 800,
  [qk('phase3', 2026, 7, 17)]: 1000,
  [qk('phase3', 2026, 7, 22)]: 1100,
  [qk('phase3', 2026, 7, 27)]: 1200,
  [qk('phase3', 2026, 8, 14)]: 1300,
  [qk('phase3', 2026, 8, 24)]: 1400,
});
const CANDIDATES_A = ['2026-07-17', '2026-07-22', '2026-07-27', '2026-08-14', '2026-08-24'];

/** 快照 A 全局分配的手算期望（8 行，实际采收无记录恒 0） */
const EXPECT_A = [
  ['2026-05', '2026-07-17', 1000, '2026-08-14', 793.00],
  ['2026-05', '2026-07-22', 1100, '2026-08-19', 872.30],
  ['2026-05', '2026-07-27', 1200, '2026-08-24', 951.60],
  ['2026-05', '2026-08-14', 1300, '2026-09-11', 1030.90],
  ['2026-05', '2026-08-24', 1400, '2026-09-21', 1110.20],
  ['2026-06', '2026-08-14', 0, '2026-09-11', 0],
  ['2026-06', '2026-08-24', 0, '2026-09-21', 0],
  ['2026-06', '2026-09-03', 0, '2026-10-01', 0],
].map(([月份, 搔菌日期, 搔菌数量, 预计采菇日期, 预计采收]) => ({
  月份, 搔菌日期, '搔菌数量（袋）': 搔菌数量, 预计采菇日期, '预计采收（kg）': 预计采收, '实际采收（kg）': 0,
}));

console.log('\n=== A. 任务#21：buildDailyProductionExport 跨月重复行修复（快照 A） ===');
const EXP_A = buildDailyProductionExport(snapA, ['2026-05', '2026-06']);
const EXP_COLS = ['月份', '搔菌日期', '搔菌数量（袋）', '预计采菇日期', '预计采收（kg）', '实际采收（kg）'];

check('A1 导出 8 行 = 5月5 + 6月3；列键与顺序正确；月份升序分段', () => {
  assert.strictEqual(EXP_A.length, 8, `rows ${EXP_A.length}`);
  for (const row of EXP_A) assert.deepStrictEqual(Object.keys(row), EXP_COLS);
  assert.deepStrictEqual(EXP_A.slice(0, 5).map((r) => r.月份), Array(5).fill('2026-05'));
  assert.deepStrictEqual(EXP_A.slice(5).map((r) => r.月份), Array(3).fill('2026-06'));
});

check('A2 全部 8 行与手算全局分配期望逐行全等（含跨月顺延与回退）', () => {
  assert.deepStrictEqual(EXP_A, EXPECT_A);
});

check('A3 原 Bug 场景回归：(8/14,1300,9/11,1030.9,0) 五元组至多出现一次（修复前 6/2 独立分配会重复）', () => {
  const key = (r) => [r.搔菌日期, r['搔菌数量（袋）'], r.预计采菇日期, r['预计采收（kg）'], r['实际采收（kg）']].join('|');
  const hits = EXP_A.filter((r) => key(r) === '2026-08-14|1300|2026-09-11|1030.9|0');
  assert.strictEqual(hits.length, 1, `命中 ${hits.length} 次`);
  // 6/2 行必须因跨月共享分配回退（数量 0），而非重复占用 5/20 已消费的 8/14
  const jun2 = EXP_A.find((r) => r.月份 === '2026-06' && r.搔菌日期 === '2026-08-14');
  assert.ok(jun2, '6 月 8/14 回退行缺失');
  assert.strictEqual(jun2['搔菌数量（袋）'], 0, '6/2 应回退（数量 0），却占用了已被 5/20 消费的候选日');
});

check('A4 五元组全局无重复；每条 phase3 候选记录日至多归一行（跨月）', () => {
  const key = (r) => [r.搔菌日期, r['搔菌数量（袋）'], r.预计采菇日期, r['预计采收（kg）'], r['实际采收（kg）']].join('|');
  assert.strictEqual(new Set(EXP_A.map(key)).size, EXP_A.length, '存在完全相同的两行');
  const consumed = EXP_A.filter((r) => r['搔菌数量（袋）'] > 0).map((r) => r.搔菌日期);
  assert.strictEqual(new Set(consumed).size, consumed.length, 'scratchQty>0 的行搔菌日被重复占用');
  for (const d of consumed) assert.ok(CANDIDATES_A.includes(d), `搔菌日 ${d} 不是候选记录日`);
  assert.strictEqual(consumed.length, CANDIDATES_A.length, '5 个候选日应被恰好消费 5 次');
});

check('A5 顺延规则回归：非回退行 搔菌日 ≥ 接种+73、采菇 = 搔菌+28；回退行 搔菌日 = 接种+73、数量 0、采菇 = 接种+101', () => {
  const addDays = (ymd, n) => {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + n);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };
  const rows = EXP_A.map((r, i) => ({ ...r, inoc: ['2026-05-05', '2026-05-10', '2026-05-15', '2026-05-20', '2026-05-25', '2026-06-02', '2026-06-12', '2026-06-22'][i] }));
  for (const r of rows) {
    const earliest = addDays(r.inoc, 73);
    assert.ok(r.搔菌日期 >= earliest, `${r.inoc} 搔菌日 ${r.搔菌日期} 早于机械起点 ${earliest}`);
    if (r['搔菌数量（袋）'] > 0) {
      assert.strictEqual(r.搔菌日期 > earliest || CANDIDATES_A.includes(r.搔菌日期), true, `${r.inoc} 非回退行校验`);
      assert.strictEqual(r.预计采菇日期, addDays(r.搔菌日期, 28), `${r.inoc} 采菇 ≠ 搔菌+28`);
    } else {
      assert.strictEqual(r.搔菌日期, earliest, `${r.inoc} 回退行搔菌日 ≠ 接种+73`);
      assert.strictEqual(r.预计采菇日期, addDays(r.inoc, 101), `${r.inoc} 回退行采菇 ≠ 接种+101`);
      assert.strictEqual(r['预计采收（kg）'], 0, `${r.inoc} 回退行预计采收应为 0`);
    }
  }
});

check('A6 逐行 预计采收 ≡ 搔菌数量 × 0.793（导出面独立复算）', () => {
  for (const r of EXP_A) {
    assert.strictEqual(r['预计采收（kg）'], round2(r['搔菌数量（袋）'] * KG),
      `${r.月份} ${r.搔菌日期}`);
  }
});

check('A7 单月接口行为严格不变（看板不回归）：5 月 = 全局切片；6 月 = 全新状态旧口径独立分配（6/2→8/14/1300、6/12→8/24/1400、6/22 回退）', () => {
  const R5 = calcDailyProductionRows(snapA, 2026, 5);
  const R6 = calcDailyProductionRows(snapA, 2026, 6);
  // 5 月：单月结果与全局分配 5 月切片逐行全等
  assert.strictEqual(R5.rows.length, 5);
  EXP_A.slice(0, 5).forEach((e, i) => assert.deepStrictEqual(toExportRow(R5.rows[i]), e, `5月#${i}`));
  assert.strictEqual(R5.totalBags, 1500);
  assert.strictEqual(R5.totalScratchQty, 6000);
  // 6 月：单月调用使用全新分配状态（旧行为），不继承全局指针
  const expectJuneSingle = [
    ['2026-06-02', 1300, '2026-08-14', '2026-09-11', 1030.90],
    ['2026-06-12', 1400, '2026-08-24', '2026-09-21', 1110.20],
    ['2026-06-22', 0, '2026-09-03', '2026-10-01', 0],
  ];
  assert.strictEqual(R6.rows.length, 3);
  R6.rows.forEach((r, i) => {
    const [inoc, qty, scratch, harvest, expected] = expectJuneSingle[i];
    assert.strictEqual(r.inoculationDate, inoc, `6月#${i} 接种日`);
    assert.strictEqual(r.scratchDate, scratch, `6月#${i} 搔菌日`);
    assert.strictEqual(r.scratchQty, qty, `6月#${i} 搔菌数量`);
    assert.strictEqual(r.harvestDate, harvest, `6月#${i} 采菇日`);
    assert.strictEqual(r.expectedKg, expected, `6月#${i} 预计采收`);
  });
});

// ====================================================================
// B. 无跨月争用快照：导出月份切片 ≡ 单月调用结果（看板不回归）
// ====================================================================
console.log('\n=== B. 无争用快照：跨月共享分配切片 ≡ 单月独立调用 ===');
const snapB = mkSnapshot({
  [qk('phase2', 2026, 5, 5)]: 100,
  [qk('phase2', 2026, 6, 5)]: 200,
  [qk('phase3', 2026, 7, 17)]: 1000, // = 5/5 + 73
  [qk('phase3', 2026, 8, 17)]: 1100, // = 6/5 + 73
});
const EXP_B = buildDailyProductionExport(snapB, ['2026-05', '2026-06']);

check('B1 两月份切片分别与单月 calcDailyProductionRows 结果逐行全等（行数/六字段）', () => {
  assert.strictEqual(EXP_B.length, 2);
  const R5 = calcDailyProductionRows(snapB, 2026, 5);
  const R6 = calcDailyProductionRows(snapB, 2026, 6);
  assert.deepStrictEqual(EXP_B[0], toExportRow(R5.rows[0]), '5 月切片');
  assert.deepStrictEqual(EXP_B[1], toExportRow(R6.rows[0]), '6 月切片');
  // 独立复算：各行搔菌日恰好命中各自 +73 候选日（无顺延、无回退）
  assert.strictEqual(EXP_B[0].搔菌日期, '2026-07-17');
  assert.strictEqual(EXP_B[1].搔菌日期, '2026-08-17');
});

check('B2 顺延命中：预计采菇 = 搔菌+28（7/17→8/14、8/17→9/14）、预计采收 = 搔菌数量×0.793', () => {
  assert.strictEqual(EXP_B[0].预计采菇日期, '2026-08-14');
  assert.strictEqual(EXP_B[1].预计采菇日期, '2026-09-14');
  assert.strictEqual(EXP_B[0]['预计采收（kg）'], round2(1000 * KG));
  assert.strictEqual(EXP_B[1]['预计采收（kg）'], round2(1100 * KG));
});

// ====================================================================
// C. buildDailyProductionExport 入参健壮性
// ====================================================================
console.log('\n=== C. 入参健壮性 ===');
check('C1 重复/乱序/非法月份被去重过滤，结果与规范入参全等；空数组 → 空导出', () => {
  const messy = buildDailyProductionExport(snapA, ['2026-06', '2026-05', '2026-06', '2026-5', 'bad', '2026-13']);
  assert.deepStrictEqual(messy, EXP_A);
  assert.deepStrictEqual(buildDailyProductionExport(snapA, []), []);
});

// ====================================================================
// D. 任务#20/#22/#23 落盘核验（文件内容断言，与 Grep 人工核验互为备份）
// ====================================================================
console.log('\n=== D. 任务#20/#22/#23 落盘核验 ===');
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const monthly = readSrc('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
check('D1 任务#20：总产量后缀固定「袋」（仅文字，数值未 ×12）', () => {
  assert.ok(/{personalTotals\[i\]\.toFixed\(1\)}[\s\S]{0,200}>袋<\/span>/.test(monthly), '未找到「袋」后缀渲染');
  assert.ok(!/personalTotals\[i\]\s*\*\s*12/.test(monthly), '数值被 ×12 换算');
  assert.ok(/个人当月总产量\(kg\)/.test(monthly), '鲜菇采收 kg 表应保持不动');
});

check('D2 任务#20：「是否在职」列位于岗位列右侧；导出 headerRow 含「是否在职」；交叉表冻结 xSplit=6、采收表 xSplit=5 不变', () => {
  assert.ok(monthly.indexOf('>岗位<') < monthly.indexOf('>是否在职<'), '在职列应在岗位列右侧');
  assert.ok(/isEmployeeActiveInMonth/.test(monthly), '在职口径函数缺失');
  assert.ok(/const headerRow[^]*?'是否在职'/.test(monthly), '导出 headerRow 未加「是否在职」');
  assert.ok(/freeze: \{ xSplit: 6, ySplit: 4 \}/.test(monthly), '交叉表导出冻结列应为 6');
  assert.ok(/freeze: \{ xSplit: 5, ySplit: 4 \}/.test(monthly), '采收表导出冻结列应保持 5');
});

const attendance = readSrc('src/pages/AttendancePage/AttendancePage.tsx');
check('D3 任务#22：考勤导出文件名 = `鹿茸菇${month}月考勤表-${exportDate.getDate()}.xlsx`；「_已写入」文件名未动', () => {
  assert.ok(attendance.includes('`鹿茸菇${month}月考勤表-${exportDate.getDate()}.xlsx`'), '导出文件名模板不符');
  assert.ok(attendance.includes('`考勤表_${dateStr}_已写入.xlsx`'), '「_已写入」文件名被改动');
});

const monitor = readSrc('src/pages/ProductionMonitorPage/ProductionMonitorPage.tsx');
check('D4 任务#22：员工一览卡 3 统计项 + staffOverviewStats memo；出勤口径含 full/half', () => {
  assert.ok(/staffOverviewStats = useMemo/.test(monitor), 'staffOverviewStats memo 缺失');
  for (const label of ['当月离职人数', '当前在职人数', '今日出勤人数']) {
    assert.ok(monitor.includes(label), `缺统计项 ${label}`);
  }
  assert.ok(/>员工一览</.test(monitor), '员工一览卡标题缺失');
  assert.ok(/full\(出勤\) 或 half\(半天\)|full\/half|'full'|'half'/.test(monitor), '出勤口径应含 full/half');
});

const roomCards = readSrc('src/services/roomCards.ts');
const roomSection = readSrc('src/pages/ProductionMonitorPage/sections/RoomCardsSection.tsx');
check('D5 任务#23：roomCards.ts 新字段与三个新纯函数 + sanitizeHistory；旧数据缺省向后兼容', () => {
  assert.ok(/isOut\?: boolean/.test(roomCards) && /outDate\?: string \| null/.test(roomCards) && /history\?: Record</.test(roomCards), '新字段缺失');
  for (const fn of ['export function setRoomOutStatus', 'export function setRoomInStockDate', 'export function getRoomDataDates', 'function sanitizeHistory']) {
    assert.ok(roomCards.includes(fn), `缺 ${fn}`);
  }
  // 旧数据缺省 isOut → undefined（未选择），不丢数据
  assert.ok(/typeof r\.isOut === 'boolean' \? r\.isOut : undefined/.test(roomCards), 'isOut 旧数据兼容缺失');
});

check('D6 任务#23：RoomCardsSection——出库日期 AlertDialog 强制选择、库房号双色、录入前 isOut===undefined 阻止+toast、已有日期列表', () => {
  assert.ok(roomSection.includes("room.isOut ? 'rgba(210,105,30,0.4)' : 'rgba(144,238,144,0.25)'"), '库房号背景色不符');
  assert.ok(/isOut === undefined[\s\S]{0,120}toast\.error\('请先选择「是否出库」，再录入入库数量'/.test(roomSection), '入库数量前置校验缺失');
  assert.ok(/isOut === undefined[\s\S]{0,120}toast\.error\('请先选择「是否出库」，再录入入库日期'/.test(roomSection), '入库日期前置校验缺失');
  assert.ok(/disabled=\{!outDraft\}/.test(roomSection), '出库弹窗未选日期应不能确认');
  assert.ok(roomSection.includes('datesWithData={getRoomDataDates(room)}'), '入库日期弹窗已有日期列表缺失');
  assert.ok(roomSection.includes('setRoomOutStatus') && roomSection.includes('setRoomInStockDate'), '纯函数接入缺失');
});

// ====================================================================
// 汇总
// ====================================================================
const failed = results.filter((r) => !r.pass);
console.log(`\n========== QA 验证结果：${results.length - failed.length}/${results.length} 通过 ==========`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL  ${f.name}\n        ${f.err}`);
  process.exit(1);
}
process.exit(0);
