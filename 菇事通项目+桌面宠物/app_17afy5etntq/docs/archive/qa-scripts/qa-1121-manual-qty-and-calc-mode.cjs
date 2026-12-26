/**
 * QA · 第一阶段/第二阶段个人产量手工修正 + 月度计件预览总表按「核算方式」显示（2026-11-21）
 *
 * 需求 1：阶段计件-前段-第一阶段/第二阶段：个人产量可手动修正（原只有第三阶段可改）。
 * 需求 2：总工资核算里把人员设为「计件」后，月度计件预览总表按计件口径显示；
 *        未人工设置 → 对应格子显示「计时」；班组长同理（计件显示金额）。
 *
 * 覆盖：
 *   A. loadMonthCalcModes 读取口径（未设置 / 有数据 / 月份键 / 脏数据）
 *   B. isPieceDisplayMode / nonPieceDisplayLabel 判定
 *   C. StagePieceworkTable 源码接线（人工产量放开到全部前段）
 *   D. MonthlySummaryTable 源码接线（行/班组长行/页面传参/导出）
 *   E. TotalWagePage 变更广播
 *
 * 运行：node docs/qa-1121-manual-qty-and-calc-mode.cjs
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');

/**
 * 2026-11-22：本项目已按用户要求「返回 0.3.76」，`src/services/wageCalcModes.ts` 与
 * `src/services/monthlyDisplayMode.ts` 已整体移除（需求 2 的自动显示口径不再存在）。
 * 本脚本仅保留需求 1（前段个人产量手改）的历史断言价值：
 * 模块缺失时直接跳过并退出 0，避免变成必红的崩溃脚本。
 * 需求 1 的现行回归见 `docs/qa-1122-front-manual-qty-avg-wage.cjs`。
 */
if (!fs.existsSync(path.join(ROOT, 'src/services/wageCalcModes.ts'))) {
  console.log('SKIP: src/services/wageCalcModes.ts 已移除（2026-11-22 回退 0.3.76），本脚本不再适用。');
  console.log('      需求 1 请运行：node docs/qa-1122-front-manual-qty-avg-wage.cjs');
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

// ===== localStorage 桩（模块读取在函数内，调用时生效） =====
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
};

// ===== 打包生产代码 =====
const bundle = path.join(os.tmpdir(), 'qa-1121-wageCalcModes.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/services/wageCalcModes.ts')],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'error',
});
const M = require(bundle);

console.log('\n===== A. loadMonthCalcModes 读取口径 =====');
assertTrue('A1', '导出 loadMonthCalcModes', typeof M.loadMonthCalcModes === 'function');
assertEq('A2', '月份键不补零（2026-11 → "2026-11"）', M.calcModeMonthKey(2026, 11), '2026-11');
assertEq('A3', '月份键不补零（2026-1）', M.calcModeMonthKey(2026, 1), '2026-1');
assertEq('A4', '无任何数据 → 空对象', M.loadMonthCalcModes(2026, 11), {});

store.set('total_wage_calc_modes', JSON.stringify({
  '2026-11': { 张三: 'piece', 李四: 'time', 王五: 'monthly', 赵六: 'mixed', 脏数据: 'oops' },
  '2026-10': { 张三: 'time' },
}));
assertEq('A5', '取当月键（非法值被过滤）', M.loadMonthCalcModes(2026, 11), {
  张三: 'piece', 李四: 'time', 王五: 'monthly', 赵六: 'mixed',
});
assertEq('A6', '月份隔离：10 月只读到 10 月数据', M.loadMonthCalcModes(2026, 10), { 张三: 'time' });
assertEq('A7', '没有该月 → 空对象', M.loadMonthCalcModes(2026, 9), {});
store.set('total_wage_calc_modes', 'not-json');
assertEq('A8', '脏数据（非 JSON）→ 空对象不抛错', M.loadMonthCalcModes(2026, 11), {});
store.set('total_wage_calc_modes', JSON.stringify(['x']));
assertEq('A9', '脏数据（数组）→ 空对象', M.loadMonthCalcModes(2026, 11), {});
store.set('total_wage_calc_modes', JSON.stringify({ '2026-11': 'oops' }));
assertEq('A10', '当月值不是对象 → 空对象', M.loadMonthCalcModes(2026, 11), {});
store.clear();

console.log('\n===== B. 显示判定 =====');
assertEq('B1', '未人工设置 → 显示「计时」', M.nonPieceDisplayLabel(undefined), '计时');
assertEq('B2', '计时 → 「计时」', M.nonPieceDisplayLabel('time'), '计时');
assertEq('B3', '包月 → 「包月」', M.nonPieceDisplayLabel('monthly'), '包月');
assertEq('B4', '混合 → 「混合」', M.nonPieceDisplayLabel('mixed'), '混合');
assertEq('B5', '计件 → 按计件口径展示（true）', M.isPieceDisplayMode('piece'), true);
assertEq('B6', '未设置 → 不按计件展示', M.isPieceDisplayMode(undefined), false);
assertEq('B7', '计时/包月/混合 → 不按计件展示', [M.isPieceDisplayMode('time'), M.isPieceDisplayMode('monthly'), M.isPieceDisplayMode('mixed')], [false, false, false]);

console.log('\n===== C. 需求 1 · 个人产量手工修正（前段全阶段） =====');
const tablePath = path.join(ROOT, 'src/pages/StageProductionPage/sections/StagePieceworkTable.tsx');
const tableSrc = fs.readFileSync(tablePath, 'utf8');
assertTrue('C1', '人工产量判定不再限定 phase3', /const manualQty = r\.manualQuantity === true;/.test(tableSrc));
assertTrue('C2', '旧写法（仅第三阶段）已移除', !/const manualQty = stageKey === 'phase3' && r\.manualQuantity === true;/.test(tableSrc));
assertTrue('C3', '行内改产量即标记人工值（全前段）', /if \(field === 'quantity' && !r\.groupId\) \{\s*\r?\n\s*updated\.manualQuantity = true;/.test(tableSrc));
assertTrue('C4', '共享产量同步后也标记人工值（全前段）', /const manual = !r\.groupId \? \{ manualQuantity: true as const \} : \{\};/.test(tableSrc));
assertTrue('C5', '第一阶段/第二阶段表格传入可编辑开关', /renderRecordTable\(dayRecords, \{ stickyHeader: true, quantityEditable: isFrontStage \}\)/.test(tableSrc));
assertTrue('C6', '个人产量输入框 + 「默认」恢复按钮仍在', /onQuantityReset\?\.\(r\.id\)/.test(tableSrc) && /placeholder=\{r\.isOnLeave \? '0' : \(r\.manualQuantity \? '0' : '默认'\)\}/.test(tableSrc));
assertTrue('C7', '「应用默认产量」清除人工标记并重算工资', /quantity: effectiveDefaultQuantity, manualQuantity: false/.test(tableSrc) && /isFrontStage \? recalcFrontDayRows\(mapped\) : recalcBackDayRows\(mapped\)/.test(tableSrc));

console.log('\n===== D. 需求 2 · 月度计件预览总表 =====');
const summaryPath = path.join(ROOT, 'src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
const summarySrc = fs.readFileSync(summaryPath, 'utf8');
assertTrue('D1', '页面不再订阅人工核算方式（2026-11-22 改为自动判定，见 qa-1122-monthly-display-auto）', !/useMonthCalcModes/.test(summarySrc));
assertTrue('D2', '两个表都接收显示判定 labelsOf（2026-11-22）', (summarySrc.match(/labelsOf=\{labelOf\}/g) || []).length === 2);
assertTrue('D3', '员工行计算显示文字', /const modeLabel = modeLabelOf\(r\.name\);/.test(summarySrc));
assertTrue('D4', '员工行日期格按核算方式切换', /modeLabel\s*\r?\n?\s*\? <span className="text-\[10px\] text-muted-foreground">\{modeLabel\}<\/span>/.test(summarySrc));
assertTrue('D5', '班组长行传入核算方式文字', /modeLabel=\{modeLabelOf\(lr\.name\)\}/.test(summarySrc));
assertTrue('D6', 'LeaderRowCells 支持 modeLabel', /modeLabel = '',/.test(summarySrc) && /modeLabel\?: string;/.test(summarySrc));
assertTrue('D7', '数据行与合计行口径分离（合计仍按全员数值）', /const grandWage = allRows\.reduce\(\(s, r\) => s \+ r\.totalWage, 0\);/.test(summarySrc));
assertTrue('D8', '导出函数支持 labels（页面导出与页面一致，2026-11-22）', /labels\?: Record<string, string>,/.test(summarySrc));
assertTrue('D9', "导出取值 = labels[name] 缺失即空串（2026-11-22）", /const modeLabelOf = \(name: string\): string => labels\?\.\[name\] \|\| '';/.test(summarySrc));
assertTrue('D10', '页面导出传入 exportLabels', /harvestExportPositions, exportLabels\)/.test(summarySrc) && /leaderRows, exportLabels\)/.test(summarySrc));
assertTrue('D11', '一键导出核算明细表保持纯数值（不传 modes）', /buildStageSheet\(cfg\.key, computeStageSummary\([^)]*\), year, month, employeeStatusMap, stageDisplayName\(cfg\.key\), leaderRowsForStage\(cfg\.key\)\)/.test(summarySrc));

console.log('\n===== E. 变更广播 =====');
const wagePath = path.join(ROOT, 'src/pages/TotalWagePage/TotalWagePage.tsx');
const wageSrc = fs.readFileSync(wagePath, 'utf8');
assertTrue('E1', '写核算方式时广播事件', /if \(key === MODES_KEY\) notifyWageCalcModesChanged\(\);/.test(wageSrc));
assertTrue('E2', '已引入广播函数', /import \{ notifyWageCalcModesChanged \} from '@\/services\/wageCalcModes';/.test(wageSrc));
assertTrue('E3', '核算方式 4 个写入点全部走 saveJson', (wageSrc.match(/saveJson\(MODES_KEY, next\)/g) || []).length === 4);
const modesSrc = fs.readFileSync(path.join(ROOT, 'src/services/wageCalcModes.ts'), 'utf8');
assertTrue('E4', 'hook 同时监听自定义事件与 storage', /addEventListener\(WAGE_CALC_MODES_CHANGED_EVENT/.test(modesSrc) && /addEventListener\('storage'/.test(modesSrc));

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  fails.forEach(f => console.log(`\n✗ ${f}`));
  process.exit(1);
}
