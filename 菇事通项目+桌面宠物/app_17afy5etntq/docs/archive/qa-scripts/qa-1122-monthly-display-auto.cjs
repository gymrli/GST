/**
 * QA · 月度计件预览总表显示口径改为「自动判定」（2026-11-22）
 *
 * 用户定案（替代 2026-11-21 的「看总工资核算人工设置」口径）：
 *   判定链 = 是否班/组长 → 当月该阶段是否有计件产量 → 是否手动修正计件
 *   ① 班/组长（阶段计件-班/组长设置名单，且部门归口匹配当前阶段）
 *      · 有计件产量 → 按班组长计件逻辑显示金额
 *      · 无产量 but 有手动修正计件 → 按班组长计件逻辑显示金额
 *      · 无产量 and 无手动修正 → 显示「计时」
 *   ② 其他人员
 *      · 有计件产量 → 显示个人产量
 *      · 无计件产量 → 显示「计时」（手动编辑痕迹不参与判定）
 *
 * 覆盖：
 *   A. autoDisplayLabel 判定矩阵（纯函数）
 *   B. collectMonthDisplayFlags + monthlyDisplayLabelOf 实测（真实记录对象）
 *   C. MonthlySummaryTable 接线（名单 / 传参 / 导出）
 *   D. 导出与页面同口径；一键导出仍为纯数值
 *   E. 旧「人工设置」口径已从预览表移除（总工资核算自身逻辑保留）
 *
 * 运行：node docs/qa-1122-monthly-display-auto.cjs
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
// 2026-11-24：wageCalcModes.ts 自 2026-11-22 回退 0.3.76 起已不存在，本脚本随之失效（避免崩溃）。
if (!fs.existsSync(path.join(ROOT, 'src/services/wageCalcModes.ts'))) {
  console.log('SKIP: src/services/wageCalcModes.ts 已移除（2026-11-22 回退 0.3.76），本脚本不再适用。');
  process.exit(0);
}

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

// ===== localStorage 桩 =====
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
};

function bundleOf(entry, name) {
  const out = path.join(os.tmpdir(), name);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true,
    outfile: out,
    platform: 'node',
    format: 'cjs',
    alias: { '@': path.join(ROOT, 'src') },
    logLevel: 'error',
  });
  return require(out);
}

const M = bundleOf('src/services/wageCalcModes.ts', 'qa-1122-wageCalcModes.cjs');
const D = bundleOf('src/services/monthlyDisplayMode.ts', 'qa-1122-monthlyDisplayMode.cjs');

console.log('===== A. autoDisplayLabel 判定矩阵 =====');
assertEq('A1', '文字常量 = 计时', M.MONTHLY_TIME_LABEL, '计时');
assertEq('A2', '组长 + 有产量 + 无手动 → 显示金额', M.autoDisplayLabel({ isLeader: true, hasQty: true, hasManual: false }), '');
assertEq('A3', '组长 + 无产量 + 有手动修正 → 显示金额', M.autoDisplayLabel({ isLeader: true, hasQty: false, hasManual: true }), '');
assertEq('A4', '组长 + 无产量 + 无手动 → 计时', M.autoDisplayLabel({ isLeader: true, hasQty: false, hasManual: false }), '计时');
assertEq('A5', '组长 + 有产量 + 有手动 → 显示金额（产量优先）', M.autoDisplayLabel({ isLeader: true, hasQty: true, hasManual: true }), '');
assertEq('A6', '员工 + 有产量 → 显示个人产量', M.autoDisplayLabel({ isLeader: false, hasQty: true, hasManual: false }), '');
assertEq('A7', '员工 + 无产量 + 无手动 → 计时', M.autoDisplayLabel({ isLeader: false, hasQty: false, hasManual: false }), '计时');
assertEq('A8', '员工 + 无产量 + 有手动修正 → 仍显示计时（员工只看产量）', M.autoDisplayLabel({ isLeader: false, hasQty: false, hasManual: true }), '计时');

console.log('\n===== B. collectMonthDisplayFlags + monthlyDisplayLabelOf 实测 =====');
/** 普通阶段记录（只填判定用到的字段） */
const stageRec = (over = {}) => ({
  id: 'r1', name: '张三', stageKey: 'phase1', year: 2026, month: 11, day: 1,
  position: '上架机操作工', quantity: 0, unit: '袋', price: 0, wage: 0, ...over,
});
/** 采收记录（isHarvestRecord = stageKey === 'harvest' && groupId 为字符串） */
const harvestRec = (over = {}) => ({
  id: 'h1', name: '李四', stageKey: 'harvest', groupId: 'hg-1', year: 2026, month: 11, day: 1,
  batchPrimaryTotalYield: 0, batchSecondaryTotalYield: 0, ...over,
});

const flagOf = (records, name) => D.collectMonthDisplayFlags(records, 'phase1', 2026, 11).get(name);

// 员工有产量
let f = flagOf([stageRec({ name: '员工A', quantity: 120 })], '员工A');
assertEq('B1', '员工有产量 → {qty:true, manual:false}', f, { qty: true, manual: false });
assertEq('B2', '员工有产量 → 不显示「计时」', D.monthlyDisplayLabelOf(f, false), '');

// 员工无产量（默认产量 0 的行）
f = flagOf([stageRec({ name: '员工B', quantity: 0 })], '员工B');
assertEq('B3', '员工无产量 → {qty:false, manual:false}', f, { qty: false, manual: false });
assertEq('B4', '员工无产量 → 「计时」', D.monthlyDisplayLabelOf(f, false), '计时');

// 员工有手动修正痕迹但产量 0
f = flagOf([stageRec({ name: '员工C', quantity: 0, manualQuantity: true })], '员工C');
assertEq('B5', '员工手动修正但无产量 → 仍「计时」', D.monthlyDisplayLabelOf(f, false), '计时');

// 组长无任何记录
f = flagOf([stageRec({ name: '员工A', quantity: 120 })], '组长X');
assertEq('B6', '组长无记录 → 无 flag', f, undefined);
assertEq('B7', '组长无产量无手动 → 「计时」', D.monthlyDisplayLabelOf(f, true), '计时');

// 组长手动修正（产量 0）
f = flagOf([stageRec({ name: '组长X', quantity: 0, manualQuantity: true })], '组长X');
assertEq('B8', '组长手动修正 → {qty:false, manual:true}', f, { qty: false, manual: true });
assertEq('B9', '组长手动修正 → 显示金额（无文字）', D.monthlyDisplayLabelOf(f, true), '');

// 组长有产量
f = flagOf([stageRec({ name: '组长X', quantity: 80 })], '组长X');
assertEq('B10', '组长有产量 → 显示金额（无文字）', D.monthlyDisplayLabelOf(f, true), '');

// 第三阶段小组卡片手改组产量
f = flagOf([stageRec({ name: '组长Y', stageKey: 'phase1', quantity: 0, groupYieldManual: true })], '组长Y');
assertEq('B11', 'groupYieldManual 视为手动修正', f, { qty: false, manual: true });
assertEq('B12', 'groupYieldManual + 组长 → 显示金额', D.monthlyDisplayLabelOf(f, true), '');

// 阶段 / 年月隔离
assertEq('B13', '其他阶段记录不计入', flagOf([stageRec({ name: '员工A', stageKey: 'phase2', quantity: 50 })], '员工A'), undefined);
assertEq('B14', '其他月份记录不计入', flagOf([stageRec({ name: '员工A', month: 10, quantity: 50 })], '员工A'), undefined);

// 采收
const hFlags = D.collectMonthDisplayFlags([harvestRec({ name: '采收A', batchPrimaryTotalYield: 0 })], 'harvest', 2026, 11);
assertEq('B15', '采收批一/批二为 0 → 无产量', hFlags.get('采收A'), { qty: false, manual: false });
assertEq('B16', '采收无产量 + 组长 → 「计时」', D.monthlyDisplayLabelOf(hFlags.get('采收A'), true), '计时');
const hFlags2 = D.collectMonthDisplayFlags([harvestRec({ name: '采收B', batchPrimaryTotalYield: 320 })], 'harvest', 2026, 11);
assertEq('B17', '采收批一 > 0 → 有产量', hFlags2.get('采收B'), { qty: true, manual: false });
assertEq('B18', '采收有产量 + 员工 → 显示个人产量', D.monthlyDisplayLabelOf(hFlags2.get('采收B'), false), '');
assertEq(
  'B19',
  '采收页签不吃普通阶段记录',
  D.collectMonthDisplayFlags([stageRec({ name: '员工A', quantity: 99 })], 'harvest', 2026, 11).get('员工A'),
  undefined,
);

console.log('\n===== C. 页面接线 =====');
const summaryPath = path.join(ROOT, 'src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
const summarySrc = fs.readFileSync(summaryPath, 'utf8');
const modesSrc = fs.readFileSync(path.join(ROOT, 'src/services/wageCalcModes.ts'), 'utf8');
assertTrue('C1', '不再订阅「总工资核算」人工设置', !/useMonthCalcModes/.test(summarySrc));
assertTrue('C2', '班/组长名单复用 computeLeaderRows 结果', /const leaderNameSet = useMemo\(\(\) => new Set\(leaderRows\.map\(r => r\.name\)\), \[leaderRows\]\);/.test(summarySrc));
assertTrue('C3', '页面调用 collectMonthDisplayFlags(records, activeStage, year, month)', /collectMonthDisplayFlags\(records, activeStage, year, month\)/.test(summarySrc));
// 2026-11-22 晚：labelOf 改为先合并「出勤计时设定-人工计件日」再判定，断言同步（见 qa-1122-leader-legacy-and-timed-piece）
assertTrue('C4', '页面逐行调 monthlyDisplayLabelOf(合并后的 flag, isLeader)',
  /monthlyDisplayLabelOf\(merged, leaderNameSet\.has\(name\)\)/.test(summarySrc) && /monthlyDisplayLabelOf\(monthFlags\.get\(name\)/.test(summarySrc) === false);
assertTrue('C5', '两个表都接收 labelsOf={labelOf}', (summarySrc.match(/labelsOf=\{labelOf\}/g) || []).length === 2);
assertTrue('C6', 'StageCrossTable / HarvestTable 接收 labelsOf', (summarySrc.match(/labelsOf\?: \(name: string\) => string;/g) || []).length === 2);
assertTrue('C7', '表格内部文字取值走 labelsOf', /\(name: string\): string => labelsOf\?\.\(name\) \?\? '',/.test(summarySrc));
assertTrue('C8', '判定随 records / 年月 / 阶段实时重算', /\[records, activeStage, year, month\],/.test(summarySrc));

console.log('\n===== D. 导出与页面同口径 =====');
assertTrue('D1', '导出用姓名 → 文字映射（只收录需替换的人）', /const lab = labelOf\(n\);\s*\r?\n\s*if \(lab\) out\[n\] = lab;/.test(summarySrc));
assertTrue('D2', '「导出当前表」传 exportLabels（阶段 + 采收）', (summarySrc.match(/exportLabels\)/g) || []).length >= 2);
assertTrue('D3', 'buildStageSheet 参数改为 labels', /labels\?: Record<string, string>,\s*\r?\n\): StyledSheetPayload \{/.test(summarySrc));
assertTrue('D4', 'sheet 内取值 = labels[name] || ""', /const modeLabelOf = \(name: string\): string => labels\?\.\[name\] \|\| '';/.test(summarySrc));
assertTrue('D5', '一键导出核算明细表仍为纯数值（不传 labels）', /buildStageSheet\(cfg\.key, computeStageSummary\([^)]*\), year, month, employeeStatusMap, stageDisplayName\(cfg\.key\), leaderRowsForStage\(cfg\.key\)\)/.test(summarySrc));
assertTrue('D6', '导出依赖已换 exportLabels', /harvestExportPositions, exportLabels\)/.test(summarySrc) && /leaderRows, exportLabels\)/.test(summarySrc));

console.log('\n===== E. 旧口径退场 / 总工资核算保留 =====');
assertTrue('E1', '预览表不再引用 isPieceDisplayMode / nonPieceDisplayLabel', !/isPieceDisplayMode|nonPieceDisplayLabel/.test(summarySrc));
assertTrue('E2', '旧 helper 保留（标注 deprecated，供历史 QA 调用）', /@deprecated/.test(modesSrc) && /export function isPieceDisplayMode/.test(modesSrc));
assertTrue('E3', '总工资核算仍能读写人工设置', /export function loadMonthCalcModes/.test(modesSrc) && /export function notifyWageCalcModesChanged/.test(modesSrc));
assertTrue('E4', '表头徽标提示改为「当月无计件产量」口径', /当月无计件产量（班\/组长亦无手动修正计件）/.test(summarySrc));

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  fails.forEach(f => console.log(`\n  ✗ ${f}`));
  process.exit(1);
}
