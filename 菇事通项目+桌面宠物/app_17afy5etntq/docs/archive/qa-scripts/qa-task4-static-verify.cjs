/**
 * Task4 静态断言自验脚本（绕过环境 stdout 吞没问题：结果直接写文件）
 * 复刻 docs/qa-task4-test1-dynamic.cjs 的 B2-4/B2-5/B2-6/B2-7/B2-8 断言
 * 及 B1/B3 关键项，验证本轮 3 个 P0 修复未引入回归。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const ep = fs.readFileSync(path.join(SRC, 'pages/PieceworkPage/sections/EmployeePiecework.tsx'), 'utf8');

let passed = 0, failed = 0;
const lines = [];
function check(name, cond, detail) {
  if (cond) { passed++; lines.push(`PASS  ${name}`); }
  else { failed++; lines.push(`FAIL  ${name}\n      -> ${detail}`); }
}

// B2-4 自定义列输入 spread {...dis}
check('B2-4 自定义列输入 spread {...dis}',
  /\.map\(\(c\) => \(\s*\n\s*<TableCell key=\{c\.id\} className="text-center">\s*\n\s*<input\s*\n\s*type="text"\s*\n\s*inputMode="text"\s*\n\s*value=\{getCustomCellValue\(`\$\{emp\.id\}_\$\{dateStr\}`, c\.id\)\}/.test(ep)
  && /\{\.\.\.dis\}\s*\n\s*\/>\s*\n\s*<\/TableCell>\s*\n\s*\)\)\}\s*\n\s*<\/TableRow>,/.test(ep), 'regex 不匹配');

// B2-5 添加生育室按钮
check('B2-5 添加生育室按钮 disabled={locked}', /onClick=\{\(\) => handleAddRoomOutput\(emp\.id\)\}\s*\n\s*disabled=\{locked\}/.test(ep), 'regex 不匹配');

// B2-6 菇类产量输入框 spread {...dis}（本轮修复）
const mushroomInputLocked = /\{hasRoomOutputs \? \(\s*<span className="text-muted-foreground">\{totalMushrooms\[mt\.id\] \|\| 0\}<\/span>\s*\) : \(\s*<input\s*\n\s*type="number"\s*\n\s*min="0" step="0\.1"\s*\n\s*value=\{totalMushrooms\[mt\.id\] \|\| 0\}\s*\n\s*onChange=\{\(e\) => handleCellChange\(emp\.id, mt\.id, Number\(e\.target\.value\)\)\}\s*\n\s*onKeyDown=\{\(e\) => handleCellKeyDown\(e, \(val\) => handleCellChange\(emp\.id, mt\.id, Number\(val\)\)\)\}\s*\n\s*onClick=\{\(e\) => e\.stopPropagation\(\)\}\s*\n\s*\{\.\.\.dis\}/.test(ep);
check('B2-6 菇类产量输入框 locked 时禁用（spread {...dis}）', mushroomInputLocked, 'regex 不匹配');

// B2-7 主行 Combobox disabled={locked}（本轮修复）
const mainComboboxLocked = /<Combobox\s*\n\s*options=\{roomOptions\}\s*\n\s*value=\{record\?\.roomNumber \|\| ''\}\s*\n\s*onValueChange=\{\(v\) => handleMainRoomNumberChange\(emp\.id, v\)\}\s*\n\s*placeholder="房间号"\s*\n\s*searchPlaceholder="搜索生育室号\.\.\."\s*\n\s*triggerClassName="w-36 h-7 text-xs"\s*\n\s*allowCustom\s*\n\s*disabled=\{locked\}/.test(ep);
check('B2-7 主行生育室房间号 Combobox locked 时禁用', mainComboboxLocked, 'regex 不匹配');

// B2-8 生育室子行三处禁用（本轮修复）
const subRowLocked = /handleRoomNumberChange\(emp\.id, ri, v\)[\s\S]{0,200}disabled=\{locked\}/.test(ep)
  && /handleDeleteRoomOutput\(emp\.id, ri\)[\s\S]{0,200}disabled=\{locked\}/.test(ep)
  && /handleRoomOutputCellChange\(emp\.id, ri, mt\.id, Number\(e\.target\.value\)\)\}[\s\S]{0,200}\{\.\.\.dis\}/.test(ep);
check('B2-8 生育室子行（Combobox/删除按钮/数字输入）locked 时禁用', subRowLocked, 'regex 不匹配');

// 回归保护：B1 关键项 + B3 月模式零改动
check('B1-1 月模式守卫', ep.includes('!!batchShift && !!dateStr'), 'missing');
check('B1-5 命中走 mergeShiftIntoRemark', /\{ \.\.\.r, remark: mergeShiftIntoRemark\(r\.remark, shift\) \}/.test(ep), 'missing');
check('B1-6 未命中 push 全 0 空记录', /mushroomTypes\.forEach\(\(mt\) => \{ mushrooms\[mt\.id\] = 0; \}\);\s*\n\s*toAdd\.push\(\{\s*\n\s*id: `pw\$\{ts\}_\$\{id\}`/.test(ep), 'missing');
check('B2-1 锁定分支无硬编码数组',
  /attendanceMap\.get\(`\$\{emp\.id\}_\$\{dateStr\}`\)/.test(ep) && /NOT_PRESENT_STATUSES\.includes\(attStatus\)/.test(ep)
  && !/\['rest', ?'leave', ?'absent'\]/.test(ep.split('NOT_PRESENT_STATUSES')[1] || ''), 'check failed');
const monthlyBranch = ep.slice(ep.indexOf('{isMonthlyMode ? ('), ep.indexOf(') : (\n                filteredEmployees.length === 0'));
check('B3-1 月模式分支不含联动代码', !/attendanceMap|NOT_PRESENT_STATUSES|attCfg|\{lock|\bdis\b/.test(monthlyBranch), 'leaked');

lines.push(`\n======== 静态断言结果：通过 ${passed} / 失败 ${failed} ========`);
fs.writeFileSync(path.join(__dirname, 'qa-task4-static-result.log'), lines.join('\n'), 'utf8');
process.exit(failed > 0 ? 1 : 0);
