/*
 * run-tests.js —— 用 mock 宿主验证 core.js 的四大算法
 * 运行： node test/run-tests.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { MockHost } = require('./mock-host');

/* ---- 在隔离上下文中加载 api.js + core.js，取得同一个 ETBOX 命名空间 ---- */
const sandbox = { console: console };
vm.createContext(sandbox);
['api.js', 'core.js'].forEach(function (f) {
  const p = path.join(__dirname, '..', 'addon', 'js', f);
  vm.runInContext(fs.readFileSync(p, 'utf8'), sandbox, { filename: f });
});
const ETBOX = sandbox.ETBOX;
const Core = ETBOX.Core;

/* ------------------------------- 测试框架 -------------------------------- */
let passed = 0, failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  \x1b[32m✓\x1b[0m ' + name);
  } catch (e) {
    failed++;
    failures.push({ name: name, error: e });
    console.log('  \x1b[31m✗\x1b[0m ' + name + '\n      ' + e.message);
  }
}

function eq(actual, expected, label) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error((label || '断言失败') + '\n      期望: ' + b + '\n      实际: ' + a);
}
function ok(cond, msg) { if (!cond) throw new Error(msg || '断言失败'); }
function rows(sheet) {
  // 用 grid.length 断言，保留尾部空行（与真实插入结果一致）
  const ur = sheet.getUsedRange();
  const total = sheet.grid.length;
  const out = [];
  for (let r = 1; r <= total; r++) {
    const line = [];
    for (let c = 1; c <= ur.lastCol; c++) {
      const v = sheet.getValue(r, c);
      line.push(v === undefined ? '' : String(v));
    }
    out.push(line.join('|'));
  }
  return out;
}

/* ======================================================================= */
console.log('\n【功能 2】一键生成工资条');

test('表头在 A1、数据 3 条：生成 表头/数据/表头/数据/表头/数据', () => {
  const h = new MockHost();
  h.addRaw('工资表', [
    ['姓名', '部门', '金额'],
    ['张三', '生产部', 5000],
    ['李四', '包装部', 4800],
    ['王五', '质检部', 5200]
  ]);
  const rep = Core.makeSalarySlip(h, { backup: false });
  ok(rep.ok, '报告应为成功：' + rep.error);
  eq(rows(h.getSheet('工资表')), [
    '姓名|部门|金额',
    '张三|生产部|5000',
    '姓名|部门|金额',
    '李四|包装部|4800',
    '姓名|部门|金额',
    '王五|质检部|5200'
  ], '工资条结果');
  eq(rep.stats.slips, 3, '工资条条数');
  eq(rep.stats.lastRow, 6, '结果末行');
});

test('插入位置确实从第 3 行上方开始（前两条记录位置不变）', () => {
  const h = new MockHost();
  h.addRaw('s', [['H'], ['D1'], ['D2'], ['D3']]);
  Core.makeSalarySlip(h, { backup: false });
  const s = h.getSheet('s');
  eq(s.getValue(1, 1), 'H');
  eq(s.getValue(2, 1), 'D1');   // 第 2 行仍是第一条数据
  eq(s.getValue(3, 1), 'H');    // 第 3 行是插入的表头
  eq(s.getValue(4, 1), 'D2');
  eq(s.getValue(5, 1), 'H');
  eq(s.getValue(6, 1), 'D3');
});

test('每条之间插入 1 行空行', () => {
  const h = new MockHost();
  h.addRaw('s', [['H'], ['D1'], ['D2'], ['D3']]);
  const rep = Core.makeSalarySlip(h, { gapRows: 1, backup: false });
  ok(rep.ok, rep.error);
  const s = h.getSheet('s');
  eq(s.getValue(1, 1), 'H');
  eq(s.getValue(2, 1), 'D1');
  eq(s.getValue(3, 1), 'H');
  eq(s.getValue(4, 1), '');
  eq(s.getValue(5, 1), 'D2');
  eq(s.getValue(6, 1), 'H');
  eq(s.getValue(7, 1), '');
  eq(s.getValue(8, 1), 'D3');
});

test('自定义表头行（表头在第 2 行）', () => {
  const h = new MockHost();
  h.addRaw('s', [['说明行'], ['H'], ['D1'], ['D2'], ['D3']]);
  const rep = Core.makeSalarySlip(h, { headerRow: 2, backup: false });
  ok(rep.ok, rep.error);
  const s = h.getSheet('s');
  eq(s.getValue(1, 1), '说明行');
  eq(s.getValue(2, 1), 'H');
  eq(s.getValue(3, 1), 'D1');
  eq(s.getValue(4, 1), 'H');
  eq(s.getValue(5, 1), 'D2');
  eq(s.getValue(6, 1), 'H');
  eq(s.getValue(7, 1), 'D3');
});

test('只有 1 条数据时给出明确错误（不做破坏性操作）', () => {
  const h = new MockHost();
  h.addRaw('s', [['H'], ['D1']]);
  const rep = Core.makeSalarySlip(h, { backup: false });
  ok(!rep.ok && /数据不足/.test(rep.error), '应提示数据不足');
  eq(rows(h.getSheet('s')), ['H', 'D1'], '数据不应被改动');
});

test('操作前备份会生成 _备份_ 工作表', () => {
  const h = new MockHost();
  h.addRaw('s', [['H'], ['D1'], ['D2']]);
  const rep = Core.makeSalarySlip(h, { backup: true });
  ok(rep.ok, rep.error);
  const bak = h.sheetNames().filter(n => n.indexOf('_备份_s_') === 0);
  eq(bak.length, 1, '应存在 1 张备份表：' + h.sheetNames().join(','));
});

/* ======================================================================= */
console.log('\n【功能 4】隔行插入空行');

test('整表：表头下每行后插入 1 空行', () => {
  const h = new MockHost();
  h.addRaw('s', [['H'], ['A'], ['B'], ['C']]);
  const rep = Core.insertBlankRows(h, { scope: 'sheet', skipFirst: 1, everyN: 1, blankCount: 1 });
  ok(rep.ok, rep.error);
  eq(rows(h.getSheet('s')), ['H', 'A', '', 'B', '', 'C', '']);
  eq(rep.stats.inserted, 3, '插入空行数');
});

test('每隔 2 行插入 1 空行', () => {
  const h = new MockHost();
  h.addRaw('s', [['H'], ['A'], ['B'], ['C']]);
  const rep = Core.insertBlankRows(h, { scope: 'sheet', skipFirst: 1, everyN: 2, blankCount: 1 });
  ok(rep.ok, rep.error);
  eq(rows(h.getSheet('s')), ['H', 'A', 'B', '', 'C']);
});

test('每次插入 2 行空行', () => {
  const h = new MockHost();
  h.addRaw('s', [['H'], ['A'], ['B']]);
  const rep = Core.insertBlankRows(h, { scope: 'sheet', skipFirst: 1, everyN: 1, blankCount: 2 });
  ok(rep.ok, rep.error);
  eq(rows(h.getSheet('s')), ['H', 'A', '', '', 'B', '', '']);
  eq(rep.stats.inserted, 4, '插入空行总数');
});

test('选区模式只在选区内插入', () => {
  const h = new MockHost();
  h.addRaw('s', [['H'], ['A'], ['B'], ['C'], ['D']]);
  h.setSelection(3, 1, 4, 1);   // 选中第 3~4 行
  const rep = Core.insertBlankRows(h, { scope: 'selection', skipFirst: 0, everyN: 1, blankCount: 1 });
  ok(rep.ok, rep.error);
  eq(rows(h.getSheet('s')), ['H', 'A', 'B', '', 'C', '', 'D']);
});

/* ======================================================================= */
console.log('\n【功能 1】一键合并表格');

function buildMergeHost() {
  const h = new MockHost();
  h.addRaw('表A', [['姓名', '部门', '金额'], ['张三', '生产部', 5000], ['李四', '包装部', 4800]]);
  h.addRaw('表B', [['姓名', '部门', '金额'], ['王五', '质检部', 5200]]);
  h.addRaw('表C', [['姓名', '岗位', '金额'], ['赵六', '库管', 4000]]);   // 表头不一致
  h.addRaw('表D', [['姓名', '部门', '金额']]);                          // 只有表头
  h.addRaw('表E', [['姓名', '部门', '金额'], ['孙七', '生产部', 4600]], true); // 隐藏表
  return h;
}

test('合并同表头子表，自动跳过表头不一致 / 无数据 / 隐藏表', () => {
  const h = buildMergeHost();
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, '报告应为成功：' + rep.error);
  eq(rows(h.getSheet('合并结果')), [
    '姓名|部门|金额',
    '张三|生产部|5000',
    '李四|包装部|4800',
    '王五|质检部|5200'
  ], '合并结果');
  eq(rep.stats.rows, 3, '合并数据行数');
  eq(rep.stats.sheets, 2, '参与合并的表数');
  const skippedNames = rep.stats.skipped.map(s => s.name).sort();
  eq(skippedNames, ['表C', '表D', '表E'], '被跳过的表');
  ok(/表头不一致/.test(rep.stats.skipped.find(s => s.name === '表C').reason), '表C 应因表头不一致跳过');
});

test('勾选「包含隐藏表」后隐藏表也参与合并', () => {
  const h = buildMergeHost();
  const rep = Core.mergeSheets(h, { includeHidden: true });
  ok(rep.ok, rep.error);
  eq(rep.stats.rows, 4, '合并数据行数应含隐藏表');
});

test('追加「来源工作表」列', () => {
  const h = buildMergeHost();
  const rep = Core.mergeSheets(h, { addSourceColumn: true });
  ok(rep.ok, rep.error);
  const g = rows(h.getSheet('合并结果'));
  eq(g[0], '姓名|部门|金额|来源工作表');
  eq(g[1], '张三|生产部|5000|表A');
  eq(g[3], '王五|质检部|5200|表B');
});

test('跳过完全空行', () => {
  const h = new MockHost();
  h.addRaw('表A', [['H1', 'H2'], ['a', 'b'], ['', ''], ['c', 'd']]);
  h.addRaw('表B', [['H1', 'H2'], ['e', 'f']]);
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  eq(rows(h.getSheet('合并结果')), ['H1|H2', 'a|b', 'c|d', 'e|f']);
});

test('跳过子表中重复出现的表头行', () => {
  const h = new MockHost();
  h.addRaw('表A', [['H1', 'H2'], ['a', 'b'], ['H1', 'H2'], ['c', 'd']]);
  h.addRaw('表B', [['H1', 'H2'], ['e', 'f']]);
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  eq(rows(h.getSheet('合并结果')), ['H1|H2', 'a|b', 'c|d', 'e|f']);
});

test('列数不一致（多出的列为空）仍可合并', () => {
  const h = new MockHost();
  h.addRaw('表A', [['H1', 'H2'], ['a', 'b']]);
  h.addRaw('表B', [['H1', 'H2', ''], ['c', 'd']]);
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  eq(rows(h.getSheet('合并结果')), ['H1|H2', 'a|b', 'c|d']);
});

test('目标表已存在时清空重写，不产生重复表', () => {
  const h = buildMergeHost();
  h.addRaw('合并结果', [['旧数据']]);
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  const names = h.sheetNames().filter(n => n.indexOf('合并结果') === 0);
  eq(names, ['合并结果'], '不应新建第二张合并结果表');
  eq(rows(h.getSheet('合并结果'))[0], '姓名|部门|金额');
});

test('基准表头取「多数表决」：夹带一张说明表不影响合并', () => {
  const h = new MockHost();
  h.addRaw('说明', [['使用说明'], ['请勿删除本表']]);
  h.addRaw('1月', [['姓名', '部门', '金额'], ['a', 'x', 1]]);
  h.addRaw('2月', [['姓名', '部门', '金额'], ['b', 'y', 2]]);
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  eq(rep.stats.refName, '1月', '基准表应为表头出现次数最多的表');
  eq(rows(h.getSheet('合并结果')), ['姓名|部门|金额', 'a|x|1', 'b|y|2']);
});

test('仅 1 张表匹配基准表头时仍合并，并提示其余表被跳过', () => {
  const h = new MockHost();
  h.addRaw('表A', [['A1'], ['x']]);
  h.addRaw('表B', [['B1'], ['y']]);
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, '应至少合并基准表：' + rep.error);
  eq(rows(h.getSheet('合并结果')), ['A1', 'x']);
  eq(rep.stats.skipped.map(s => s.name), ['表B']);
});

/* ---------------- 合并时的列格式（身份证 / 日期） ---------------- */

test('身份证列合并后为文本格式，18 位号码原样保留（末位 X）', () => {
  const h = new MockHost();
  const a = h.addRaw('1月', [['姓名', '身份证号码', '金额'], ['张三', '11010119900101123X', 5000]]);
  const b = h.addRaw('2月', [['姓名', '身份证号码', '金额'], ['李四', '110101199001011234', 4800]]);
  a.setNumberFormat(2, 2, 2, 2, '@');
  b.setNumberFormat(2, 2, 2, 2, '@');
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  const t = h.getSheet('合并结果');
  eq(t.getNumberFormat(2, 2), '@', '身份证列应为文本格式');
  eq(t.getValue(2, 2), '11010119900101123X', '18 位号码应原样保留');
  eq(t.getValue(3, 2), '110101199001011234');
  ok(rep.stats.columnFormats.some(f => f.col === 2 && f.kind === 'text'), '报告应记录文本格式列');
});

test('身份证被存成数值时：输出完整数字串（不再科学计数）并给出精度警告', () => {
  const h = new MockHost();
  h.addRaw('1月', [['姓名', '身份证号码'], ['张三', 110101199001011234]]);
  h.addRaw('2月', [['姓名', '身份证号码'], ['李四', 110101199001011235]]);
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  const t = h.getSheet('合并结果');
  eq(t.getNumberFormat(2, 2), '@');
  const v = String(t.getValue(2, 2));
  ok(/^\d{18}$/.test(v), '应输出 18 位完整数字串，实际：' + v);
  ok(rep.warnings.some(w => /按数值存储/.test(w)), '应提示源表数值存储导致精度风险');
});

test('日期列合并后为 yyyy-mm-dd 格式，仍保持真正的日期（序列号）', () => {
  const h = new MockHost();
  const a = h.addRaw('1月', [['姓名', '入职日期'], ['张三', 45292]]);
  const b = h.addRaw('2月', [['姓名', '入职日期'], ['李四', 45300]]);
  a.setNumberFormat(2, 2, 2, 2, 'yyyy-mm-dd');
  b.setNumberFormat(2, 2, 2, 2, 'yyyy-mm-dd');
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  const t = h.getSheet('合并结果');
  eq(t.getNumberFormat(2, 2), 'yyyy-mm-dd', '日期列格式');
  eq(t.getValue(2, 2), 45292, '值应仍是日期序列号（可参与排序/计算）');
});

test('金额等普通数值列不受影响（仍为 General / 数值）', () => {
  const h = new MockHost();
  h.addRaw('1月', [['姓名', '身份证号码', '金额'], ['张三', '110101199001011234', 5000]]);
  h.addRaw('2月', [['姓名', '身份证号码', '金额'], ['李四', '110101199001011235', 4800]]);
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  const t = h.getSheet('合并结果');
  eq(t.getNumberFormat(2, 3), 'General', '金额列应保持 General');
  eq(typeof t.getValue(2, 3), 'number', '金额应仍是数值');
});

test('前导零文本列（编号 0001）按源表文本格式保留', () => {
  const h = new MockHost();
  const a = h.addRaw('1月', [['编号', '名称'], ['0001', '甲']]);
  const b = h.addRaw('2月', [['编号', '名称'], ['0002', '乙']]);
  a.setNumberFormat(2, 1, 2, 1, '@');
  b.setNumberFormat(2, 1, 2, 1, '@');
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  const t = h.getSheet('合并结果');
  eq(t.getNumberFormat(2, 1), '@');
  eq(t.getValue(2, 1), '0001');
});

test('写后修复：WPS 把身份证字符串转成数值后，自动逐格改回文本', () => {
  const h = new MockHost();
  h.coerceOnWrite = true;                    // 模拟「整块赋值把数字样字符串数字化」
  const a = h.addRaw('1月', [['姓名', '身份证号码'], ['张三', '110101199001011234']]);
  const b = h.addRaw('2月', [['姓名', '身份证号码'], ['李四', '110101199001011235']]);
  a.setNumberFormat(2, 2, 2, 2, '@');
  b.setNumberFormat(2, 2, 2, 2, '@');
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  const t = h.getSheet('合并结果');
  eq(typeof t.getValue(2, 2), 'string', '应被修复回字符串');
  ok(/^\d{18}$/.test(String(t.getValue(2, 2))), '应为 18 位完整数字串');
  ok(rep.warnings.some(w => /被 WPS 自动转成了数值/.test(w)), '应提示已自动修复');
});

test('「身份证有效期」这类列名：日期优先于证件（按 yyyy-mm-dd 输出）', () => {
  const h = new MockHost();
  h.addRaw('1月', [['姓名', '身份证有效期'], ['张三', 45800]]);
  h.addRaw('2月', [['姓名', '身份证有效期'], ['李四', 45900]]);
  const rep = Core.mergeSheets(h, {});
  ok(rep.ok, rep.error);
  const t = h.getSheet('合并结果');
  eq(t.getNumberFormat(2, 2), 'yyyy-mm-dd', '应按日期处理');
});

test('preserveFormats=false 时不设置任何列格式', () => {
  const h = new MockHost();
  h.addRaw('1月', [['姓名', '身份证号码'], ['张三', '110101199001011234']]);
  h.addRaw('2月', [['姓名', '身份证号码'], ['李四', '110101199001011235']]);
  const rep = Core.mergeSheets(h, { preserveFormats: false });
  ok(rep.ok, rep.error);
  const t = h.getSheet('合并结果');
  eq(t.getNumberFormat(2, 2), 'General');
  eq(rep.stats.columnFormats.length, 0);
});

test('格式判定工具函数：@ 为文本、yyyy-mm-dd 为日期、0.00 不是日期', () => {
  const I = Core._internal;
  ok(I.isTextFormat('@'), '@ 应判定为文本');
  ok(!I.isTextFormat('General'), 'General 不是文本');
  ok(I.isDateFormat('yyyy-mm-dd'));
  ok(I.isDateFormat('yyyy"年"m"月"d"日"'));
  ok(I.isDateFormat('m/d/yy h:mm'));
  ok(!I.isDateFormat('0.00'), '0.00 不是日期');
  ok(!I.isDateFormat('#,##0;[Red]-#,##0'), '含 [Red] 的数值格式不是日期');
  ok(I.looksLikeId('110101199001011234'));
  ok(I.looksLikeId(110101199001011234));
  ok(!I.looksLikeId('13800138000'), '11 位手机号不算身份证');
  eq(I.toTextCell(110101199001011234).length, 18, '大整数转文本应补满 18 位');
});

/* ======================================================================= */
console.log('\n【功能 3】一键生成导航目录');

test('生成目录表，收录全部可见工作表并建立超链接', () => {
  const h = new MockHost();
  h.addRaw('数据1', [['H'], ['a'], ['b']]);
  h.addRaw('数据2', [['H'], ['c']]);
  h.addRaw('隐藏表', [['H'], ['d']], true);
  const rep = Core.buildNavigation(h, {});
  ok(rep.ok, rep.error);
  eq(h.sheetNames()[0], '目录', '目录应放在最前');
  const g = rows(h.getSheet('目录'));
  eq(g[0], '序号|工作表名称|状态|数据行数|数据列数|快速跳转');
  eq(g[1], '1|数据1|正常|2|1|→ 进入');
  eq(g[2], '2|数据2|正常|1|1|→ 进入');
  eq(g.length, 3, '不应收录隐藏表');
  const links = h.getSheet('目录').hyperlinks;
  eq(links.length, 4, '超链接数量（2 行 × 2 列）');
  eq(links[0].sheet, '数据1');
});

test('includeHidden 收录隐藏表', () => {
  const h = new MockHost();
  h.addRaw('数据1', [['H'], ['a']]);
  h.addRaw('隐藏表', [['H'], ['b']], true);
  const rep = Core.buildNavigation(h, { includeHidden: true });
  ok(rep.ok, rep.error);
  eq(rows(h.getSheet('目录')).length, 3);
});

test('重复生成时刷新目录而不是新建', () => {
  const h = new MockHost();
  h.addRaw('数据1', [['H'], ['a']]);
  h.addRaw('数据2', [['H'], ['b']]);
  Core.buildNavigation(h, {});
  h.addRaw('数据3', [['H'], ['c']]);
  const rep = Core.buildNavigation(h, {});
  ok(rep.ok, rep.error);
  eq(h.sheetNames().filter(n => n === '目录').length, 1, '只应有一张目录表');
  eq(rows(h.getSheet('目录')).length, 4, '刷新后应含 3 张表');
});

test('backLinks：各子表插入「返回目录」链接', () => {
  const h = new MockHost();
  h.addRaw('数据1', [['H'], ['a']]);
  h.addRaw('数据2', [['H'], ['b']]);
  const rep = Core.buildNavigation(h, { backLinks: true });
  ok(rep.ok, rep.error);
  eq(rep.stats.backLinks, 2);
  eq(h.getSheet('数据1').getValue(1, 2), '返回目录');
});

/* ======================================================================= */
console.log('\n【附加】删除空行');

test('删除整表中的空行，保留表头', () => {
  const h = new MockHost();
  h.addRaw('s', [['H'], ['a'], ['', ''], ['b'], ['', ''], ['c']]);
  const rep = Core.deleteBlankRows(h, { scope: 'sheet' });
  ok(rep.ok, rep.error);
  eq(rows(h.getSheet('s')), ['H', 'a', 'b', 'c']);
});

/* ======================================================================= */
console.log('\n————————————————————————————————————————');
console.log('通过 ' + passed + ' 项，失败 ' + failed + ' 项');
if (failed) {
  failures.forEach(function (f) { console.log('\n失败用例：' + f.name + '\n' + f.error.stack); });
  process.exit(1);
} else {
  console.log('\x1b[32m全部通过 ✔\x1b[0m');
}
