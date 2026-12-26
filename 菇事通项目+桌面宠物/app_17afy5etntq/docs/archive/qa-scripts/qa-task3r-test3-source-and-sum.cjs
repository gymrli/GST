/**
 * QA task3 回归轮：用例 3——源码级断言 + 混合列合计求和（parseFloat 容错）
 *
 * 覆盖：
 *   A. 4 处自定义列「单元格值」输入框均为 type="text" + inputMode="text"
 *      （EP 2 处 + PA 2 处；任务描述中的"第 5 处"核实结果：EP/PA 其余 type="text"
 *      均为列名管理/搜索框等非单元格输入，自定义列单元格实际共 4 处）
 *   B. RoomProduction 自定义列/切根重量单元格输入框仍为 type="number"（未被误改）
 *   C. 其他数字输入框（菇类产量、日期、单价等）未被改为 text
 *   D. 导出写单元格直接用字符串值（row.push(monthVal)）
 *   E. useStringMap：空串/纯空白删键（源码级）
 *   F. 混合列合计求和：从源码中提取真实求和表达式并在 Node 中执行
 *      （["3","夜班","5"] → 8；纯文本列 → PA 合计 0 / EP 导出空串）
 *
 * 运行：node docs/qa-task3r-test3-source-and-sum.cjs
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const SRC = path.join(__dirname, '..', 'src');
const EP = fs.readFileSync(path.join(SRC, 'pages/PieceworkPage/sections/EmployeePiecework.tsx'), 'utf8');
const PA = fs.readFileSync(path.join(SRC, 'pages/PieceworkPage/sections/ProductionAnalysis.tsx'), 'utf8');
const RP = fs.readFileSync(path.join(SRC, 'pages/PieceworkPage/sections/RoomProduction.tsx'), 'utf8');
const HK = fs.readFileSync(path.join(SRC, 'hooks/useColSettings.ts'), 'utf8');
const SV = fs.readFileSync(path.join(SRC, 'services/pieceworkColSettings.ts'), 'utf8');

const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); console.log(`  PASS  ${name}`); }
  catch (e) { results.push({ name, pass: false, err: e.message }); console.log(`  FAIL  ${name}\n        ${e.message}`); }
}

/** 统计某片段中「type="text" 且 inputMode="text"」的输入框出现次数 */
function countTextInputWithMode(text) {
  const re = /<input\b[^>]*type="text"[^>]*inputMode="text"/gs;
  return (text.match(re) || []).length;
}

console.log('=== task3 回归用例3：源码级断言 + 混合列合计求和 ===');

// ---------- A. 自定义列单元格输入框 type="text" ----------
check('A1 EmployeePiecework：2 处单元格输入框 type="text" + inputMode="text"', () => {
  assert.strictEqual(countTextInputWithMode(EP), 2, `EP 应恰有 2 处 text+inputMode="text"`);
  assert.ok(EP.includes('handleCustomCellValue(`${s.employeeId}_${monthStr}`, c.id, e.target.value)'), '月模式 onChange');
  assert.ok(EP.includes('handleCustomCellValue(`${emp.id}_${dateStr}`, c.id, e.target.value)'), '日模式 onChange');
});
check('A2 ProductionAnalysis：2 处单元格输入框 type="text" + inputMode="text"', () => {
  assert.strictEqual(countTextInputWithMode(PA), 2, `PA 应恰有 2 处 text+inputMode="text"`);
  assert.ok(PA.includes('onCustomValueChange(row.date, c.id, e.target.value)'), 'onChange 传原始字符串');
});
check('A3 第 5 处核实：EP/PA 其余 type="text" 均为列名/搜索等非单元格输入（合计 4 处单元格输入）', () => {
  // EP 其余 text：搜索框(nameSearch) + 新增列名(newCustomColName) + 列名重命名(renameCustomCol)
  // PA 其余 text：新增列名 + 列名重命名。均为管理面板输入，非数据单元格。
  assert.ok(EP.includes('value={nameSearch}') && /type="text"\s*\n\s*value=\{nameSearch\}/.test(EP), 'EP 搜索框仍为 text');
  assert.ok(EP.includes('value={newCustomColName}'), 'EP 新增列名输入');
  assert.ok(EP.includes('onChange={(e) => renameCustomCol(col.id, e.target.value)}'), 'EP 列名重命名输入');
  assert.ok(PA.includes('value={newCustomColName}'), 'PA 新增列名输入');
  assert.ok(PA.includes('onChange={(e) => renameCustomCol(col.id, e.target.value)}'), 'PA 列名重命名输入');
  // 全仓库 PieceworkPage sections 中单元格值 text 输入 = EP2 + PA2 = 4 处
  assert.strictEqual(countTextInputWithMode(EP) + countTextInputWithMode(PA), 4, '自定义列单元格 text 输入框应为 4 处');
});

// ---------- B. RoomProduction 未被误改 ----------
check('B1 RoomProduction：自定义列/切根重量单元格输入框仍为 type="number"', () => {
  assert.ok(RP.includes('type="number"'), 'RP 仍应存在 number 输入框');
  assert.ok(RP.includes('handleCustomColValueChange(s.roomNumber, c.id, Number(e.target.value))'), '自定义列值仍按 Number 解析');
  assert.ok(RP.includes('handleExtraValueChange(s.roomNumber, \'day\', Number(e.target.value))'), '白班切根仍按 Number 解析');
  assert.ok(RP.includes('handleExtraValueChange(s.roomNumber, \'night\', Number(e.target.value))'), '夜班切根仍按 Number 解析');
  assert.strictEqual(countTextInputWithMode(RP), 0, 'RP 单元格不应出现 text+inputMode="text"');
});
check('B2 pieceworkColSettings.ts：RoomProduction 数值链路未被改为 string（loadRoomExtraColValues/loadRoomCustomColValues 走 loadNumberMap）', () => {
  assert.ok(/export function loadRoomExtraColValues\(\): Record<string, number>/.test(SV), '切根数值表签名仍为 number');
  assert.ok(/export function loadRoomCustomColValues\(\): Record<string, number>/.test(SV), '自定义列数值表签名仍为 number');
  assert.ok(/loadRoomExtraColValues\(\)[^{]*\{\s*\n\s*return loadNumberMap\(/.test(SV), '切根数值表仍走 loadNumberMap');
  assert.ok(/loadRoomCustomColValues\(\)[^{]*\{\s*\n\s*return loadNumberMap\(/.test(SV), '自定义列数值表仍走 loadNumberMap');
});

// ---------- C. 其他数字输入框未被改 ----------
check('C1 EP 菇类产量单元格、PA 无其他数据单元格被改为 text；日期/单价等输入保持原类型', () => {
  // EP：菇类产量 daily 输入（type="number"）仍存在
  assert.ok(/type="number"/.test(EP), 'EP 仍应存在 number 输入框（菇类产量等）');
  // PieceworkSettings 单价输入保持 number
  const PS = fs.readFileSync(path.join(SRC, 'pages/PieceworkPage/sections/PieceworkSettings.tsx'), 'utf8');
  assert.ok(PS.includes('type="number"'), 'PieceworkSettings 单价输入保持 number');
  // RoomProduction 日期 dayInput 保持 number
  assert.ok(/type="number"[\s\S]{0,200}?value=\{dayInput\}/.test(RP), 'RoomProduction 日期输入保持 number');
});

// ---------- D. 导出直接写字符串 ----------
check('D1 EP 导出：月键命中直接 row.push(monthVal)（字符串原样写出）', () => {
  assert.ok(/const monthVal = customValues\[\`\$\{emp\.id\}_\$\{monthStr\}_\$\{c\.id\}\`\];\s*\n\s*if \(monthVal !== undefined\) \{\s*\n\s*row\.push\(monthVal\);/.test(EP),
    '导出应直接 push 字符串值');
});
check('D2 EP 导出回退链：日键 parseFloat 容错，整列无数字输出空串', () => {
  assert.ok(/const n = parseFloat\(dayVal\);\s*\n\s*if \(Number\.isFinite\(n\)\) \{\s*\n\s*hasAny = true;\s*\n\s*sum \+= n;/.test(EP), 'parseFloat + Number.isFinite 守卫');
  assert.ok(/row\.push\(hasAny \? Number\(sum\.toFixed\(2\)\) : ''\);/.test(EP), '无数字 → 空串');
});

// ---------- E. useStringMap 空白删键（源码级） ----------
check('E1 useStringMap：setValue 空串/纯空白 = 删键不落存储；签名 value: string', () => {
  assert.ok(/export function useStringMap\(dataType: string\)/.test(HK), 'hook 更名为 useStringMap');
  assert.ok(/setValue: \(rowKey: string, colId: string, value: string\) => void/.test(HK), 'setValue 签名为 string');
  assert.ok(/if \(value\.trim\(\) === ''\) \{[\s\S]{0,120}delete next\[key\];/.test(HK), '空串/纯空白删键');
});
check('E2 parseStringMap：值须 string，number 规范化 String(v)，其他类型拒绝', () => {
  assert.ok(/function parseStringMap\(raw: string\): Record<string, string> \| null/.test(SV), 'parseStringMap 存在');
  assert.ok(/if \(typeof v === 'string'\) \{\s*\n\s*out\[k\] = v;\s*\n\s*\} else if \(typeof v === 'number'\) \{\s*\n\s*out\[k\] = String\(v\);/.test(SV), 'number → String(v)');
  assert.ok(/\} else \{\s*\n\s*return null;\s*\n\s*\}/.test(SV), '其他类型 return null');
});

// ---------- F. 混合列合计求和（从源码提取真实求和块执行） ----------
/**
 * 从源码中提取真实求和代码块，注入最小夹具变量后在 Node 中执行，
 * 验证「文本跳过累加」语义（后续工程师改动求和逻辑时本用例随之失效，保证防回归）。
 */
function extractEpDaySumBlock(source) {
  const re = new RegExp(
    'const dayVal = customValues\\[`\\$\\{emp\\.id\\}_\\$\\{date\\}_\\$\\{c\\.id\\}`];\\s*\\n\\s*' +
    'if \\(dayVal === undefined\\) continue;\\s*\\n\\s*' +
    'const n = parseFloat\\(dayVal\\);\\s*\\n\\s*' +
    'if \\(Number\\.isFinite\\(n\\)\\) \\{\\s*\\n\\s*hasAny = true;\\s*\\n\\s*sum \\+= n;\\s*\\n\\s*\\}'
  );
  const m = source.match(re);
  assert.ok(m, 'EP 导出回退链中未找到日键求和块');
  return m[0];
}
function extractPaSumBlock(source) {
  // PA 的 4 处求和均为 reduce 回调形态：parseFloat → Number.isFinite 守卫 → s + n / s
  const re = /const n = parseFloat\(customValues\[`\$\{d\}_\$\{c\.id\}`\] \?\? ''\);\s*\n\s*return Number\.isFinite\(n\) \? s \+ n : s;/;
  const m = source.match(re);
  assert.ok(m, 'PA 合计求和中未找到 parseFloat 容错块');
  return m[0];
}
/** EP 日键求和块执行器：customValues 为 { `${empId}_${date}_${colId}`: value } 记录 */
function makeEpSumRunner(source) {
  const block = extractEpDaySumBlock(source);
  return new Function('valueByDate', 'colId', `
    const customValues = {};
    for (const [date, v] of Object.entries(valueByDate)) customValues[\`emp01_\${date}_\${colId}\`] = v;
    const emp = { id: 'emp01' };
    const c = { id: colId };
    const allDates = Object.keys(valueByDate);
    let sum = 0; let hasAny = false;
    for (const date of allDates) {
      ${block}
    }
    return { sum, hasAny };
  `);
}
/** PA 求和块执行器：customValues 为 { `${date}_${colId}`: value } 记录（包裹 reduce 回调） */
function makePaSumRunner(source) {
  const block = extractPaSumBlock(source);
  return new Function('valueByDate', 'colId', `
    const customValues = {};
    for (const [d, v] of Object.entries(valueByDate)) customValues[\`\${d}_\${colId}\`] = v;
    const c = { id: colId };
    const dates = Object.keys(valueByDate);
    return dates.reduce((s, d) => {
      ${block}
    }, 0);
  `);
}

check('F1 混合列求和：["3","夜班","5"] → 只累加数字 = 8（PA 真实源码块）', () => {
  const run = makePaSumRunner(PA);
  assert.strictEqual(run({ '2026-07-01': '3', '2026-07-02': '夜班', '2026-07-03': '5' }, 'cc_1'), 8);
});
check('F2 纯文本列求和：["夜班","白班补助"] → 合计 0（PA 真实源码块，非 NaN）', () => {
  const run = makePaSumRunner(PA);
  const s = run({ '2026-07-01': '夜班', '2026-07-02': '白班补助' }, 'cc_1');
  assert.strictEqual(s, 0);
  assert.strictEqual(Number.isFinite(s), true, '合计应为有限数字而非 NaN');
});
check('F3 PA 合计容错覆盖 4 处：reduce 守卫 ×4 + 合计 push ×2（月度/班次导出合计行）', () => {
  const reduces = PA.match(/return Number\.isFinite\(n\) \? s \+ n : s;/g) || [];
  assert.strictEqual(reduces.length, 4, `parseFloat 容错求和应为 4 处（月度合计行/班次合计行/月表合计/班次表合计），实际 ${reduces.length}`);
  const pushes = PA.match(/(monthlyTotalRow|totalRow)\.push\(Number\(sum\.toFixed\(2\)\)\);/g) || [];
  assert.strictEqual(pushes.length, 2, `导出合计行 push 应为 2 处，实际 ${pushes.length}`);
});
check('F4 EP 导出同语义：日键求和仅数字（["3","夜班","5"] → 8），无数字 hasAny=false → 输出空串', () => {
  const run = makeEpSumRunner(EP);
  const r = run({ '2026-07-01': '3', '2026-07-02': '夜班', '2026-07-03': '5' }, 'cc_1');
  assert.deepStrictEqual(r, { sum: 8, hasAny: true });
  const r2 = run({ '2026-07-01': '夜班' }, 'cc_1');
  assert.deepStrictEqual(r2, { sum: 0, hasAny: false });
  assert.ok(/row\.push\(hasAny \? Number\(sum\.toFixed\(2\)\) : ''\);/.test(EP), '无数字 → row.push(\'\') 空串');
});
check('F5 parseFloat 边界：前导空白/"5x" 前缀数字被累加（parseFloat 语义），非前导数字/纯文本跳过', () => {
  const run = makePaSumRunner(PA);
  assert.strictEqual(run({ '2026-07-01': '  4', '2026-07-02': '5x', '2026-07-03': '夜班' }, 'cc_1'), 9);
  assert.strictEqual(run({ '2026-07-01': 'x5' }, 'cc_1'), 0); // parseFloat('x5')=NaN → 跳过
  assert.strictEqual(run({ '2026-07-01': 'kg' }, 'cc_1'), 0);
});

const failed = results.filter(r => !r.pass);
console.log(`\n回归用例3 结果：${results.length - failed.length}/${results.length} 通过`);
process.exit(failed.length ? 1 : 0);
