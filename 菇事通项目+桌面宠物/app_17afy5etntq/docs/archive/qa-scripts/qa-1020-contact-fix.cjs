/**
 * QA：「联系方式识别不到」三处断链修复（2026-10-20）
 *
 * 用户反馈：HRM 员工管理 / 意向人才库，「联系方式」内容识别不到；截图里
 * Excel 的「联系方式」「身份证号码」两列显示成一串星号。
 *
 * 实测根因（三条，互相叠加）：
 *   ① 状态识别新建档案写入 `***********` / `******************` 占位符 —— 这是**真实
 *      落库的字符串**，不是显示掩码。补录逻辑 `!emp.phone` 判断时星号是 truthy →
 *      视为「已有内容」直接跳过，识别到的真实电话永远填不进去。
 *   ② 导出表头取用户改过的列名（label），用户在表头设置里改成「联系方式」后导出，
 *      文件表头就是「联系方式」；导入只认内置头「联系电话」，`normalizeHeaderKey`
 *      也救不了（「联系方式」不含「电话」子串）→ 整列读成空，导出→改→导入断裂。
 *   ③ 占位星号随导出写进 Excel，再导入回来又被当成真实内容。
 *
 * 运行：node docs/qa-1020-contact-fix.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1020cf-'));
const results = [];

function ok(id, name) {
  results.push({ id, name, pass: true });
}
function fail(id, name, detail) {
  results.push({ id, name, pass: false, detail });
}
function assert(id, name, cond, detail) {
  if (cond) ok(id, name);
  else fail(id, name, detail);
}
function assertEq(id, name, actual, expected) {
  assert(
    id,
    name,
    JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`
  );
}

// ============ 0. 环境准备 ============
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(
  entryFile,
  `
export { isPlaceholderValue, isBlankOrPlaceholder, PLACEHOLDER_PHONE, PLACEHOLDER_ID_CARD } from '@/services/personStatusParser';
export { importFromExcelFile, exportToExcel } from '@/services/hrmExcelService';
export { loadEmployees, saveEmployees, loadTalents, saveTalents } from '@/data/hrmService';
`,
  'utf8'
);

const bundlePath = path.join(tmpDir, 'bundle.cjs');
esbuild.buildSync({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  alias: { '@': path.join(root, 'src') },
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
});

const mod = require(bundlePath);
const XLSX = require(path.join(root, 'node_modules', 'xlsx'));

function makeFile(rows, name = 'import.xlsx') {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  return new File([buf], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function reset() {
  memStore.clear();
}

// ============ A. 占位符判定（纯函数） ============
assertEq('A1', 'PLACEHOLDER_PHONE 是 11 个星号（长度，不是 sizeof）', mod.PLACEHOLDER_PHONE.length, 11);
assertEq('A2', 'PLACEHOLDER_ID_CARD 是 18 个星号', mod.PLACEHOLDER_ID_CARD.length, 18);

assert('A3', '11 位星号 → 判定为占位', mod.isPlaceholderValue('***********'), '应为 true');
assert('A4', '18 位星号 → 判定为占位', mod.isPlaceholderValue('******************'), '应为 true');
assert('A5', '带分隔符的星号（***-****-****）→ 占位', mod.isPlaceholderValue('***-****-****'), '应为 true');
assert('A6', '空串不是「占位」（空是空、占位是占位）', !mod.isPlaceholderValue(''), '空串不应为 true');
assert('A7', '真实手机号不是占位', !mod.isPlaceholderValue('15025751826'), '真实号码不应为 true');
assert('A8', '带 X 的身份证不是占位', !mod.isPlaceholderValue('11010119900101123X'), '身份证不应为 true');
assert('A9', '普通姓名不是占位', !mod.isPlaceholderValue('邬菊平'), '姓名不应为 true');

assert('A10', 'isBlankOrPlaceholder：空串 → true', mod.isBlankOrPlaceholder(''), '应为 true');
assert('A11', 'isBlankOrPlaceholder：纯空白 → true', mod.isBlankOrPlaceholder('   '), '应为 true');
assert('A12', 'isBlankOrPlaceholder：星号占位 → true', mod.isBlankOrPlaceholder(mod.PLACEHOLDER_PHONE), '应为 true');
assert('A13', 'isBlankOrPlaceholder：真实号码 → false', !mod.isBlankOrPlaceholder('15025751826'), '应为 false');

// ============ B. 导入表头别名（真实 xlsx 文件跑真实导入） ============
// 员工的必填锚点是姓名；其余列按需给
const EMP_HEAD = ['姓名', '性别', '联系方式', '身份证号码', '部门'];
const EMP_ROW = ['邬菊平', '女', '15025751826', '513523197302156147', '双孢菇生产部'];

(async () => {
  // B1：表头叫「联系方式」（用户改过列名后导出的样子）→ 电话必须能读到
  reset();
  await mod.importFromExcelFile(makeFile([EMP_HEAD, EMP_ROW]), 'employee', 'dynamic');
  let employees = mod.loadEmployees();
  assertEq('B1', '表头是「联系方式」也能识别电话', employees[0] && employees[0].phone, '15025751826');

  // B2：旧表头「联系电话」行为不变
  reset();
  await mod.importFromExcelFile(
    makeFile([['姓名', '联系电话'], ['张三', '13800138000']]),
    'employee',
    'dynamic'
  );
  employees = mod.loadEmployees();
  assertEq('B2', '表头「联系电话」旧行为不变', employees[0] && employees[0].phone, '13800138000');

  // B3：常见别名「手机号」
  reset();
  await mod.importFromExcelFile(makeFile([['姓名', '手机号'], ['李四', '13900139000']]), 'employee', 'dynamic');
  employees = mod.loadEmployees();
  assertEq('B3', '别名「手机号」命中', employees[0] && employees[0].phone, '13900139000');

  // B4：身份证别名「身份证」
  reset();
  await mod.importFromExcelFile(
    makeFile([['姓名', '联系电话', '身份证'], ['王五', '13700137000', '110101199003033456']]),
    'employee',
    'dynamic'
  );
  employees = mod.loadEmployees();
  assertEq('B4', '别名「身份证」命中身份证号码', employees[0] && employees[0].idCard, '110101199003033456');

  // B5：Excel 里是占位星号 → 归一为空，不把星号存进档案
  reset();
  await mod.importFromExcelFile(
    makeFile([['姓名', '联系方式', '身份证号码'], ['赵六', '***********', '******************']]),
    'employee',
    'dynamic'
  );
  employees = mod.loadEmployees();
  assert('B5a', '占位星号电话不落库', employees[0] && employees[0].phone === '', `实际 ${JSON.stringify(employees[0] && employees[0].phone)}`);
  assert('B5b', '占位星号身份证不落库', employees[0] && employees[0].idCard === '', `实际 ${JSON.stringify(employees[0] && employees[0].idCard)}`);

  // B6：更新已有员工时，Excel 联系方式留空 → 保留档案原值（不被冲空）
  reset();
  mod.saveEmployees([
    { id: 'emp_seed', name: '孙七', phone: '13600136000', idCard: '110101199004044567', department: '总经办' },
  ]);
  await mod.importFromExcelFile(
    makeFile([['姓名', '联系方式', '部门'], ['孙七', '', '总经办']]),
    'employee',
    'dynamic'
  );
  employees = mod.loadEmployees();
  const sun = employees.find((e) => e.name === '孙七');
  assertEq('B6a', '空电话不覆盖已有号码', sun && sun.phone, '13600136000');
  assertEq('B6b', '空身份证不覆盖已有号码', sun && sun.idCard, '110101199004044567');

  // B7：占位星号所在行导入后，档案里仍是「待补录」语义 → 可被后续补录覆盖
  reset();
  mod.saveEmployees([{ id: 'emp_p', name: '周八', phone: mod.PLACEHOLDER_PHONE, idCard: mod.PLACEHOLDER_ID_CARD }]);
  await mod.importFromExcelFile(
    makeFile([['姓名', '联系方式'], ['周八', '13500135000']]),
    'employee',
    'dynamic'
  );
  employees = mod.loadEmployees();
  const zhou = employees.find((e) => e.name === '周八');
  assertEq('B7', '档案里是占位星号时，导入的真实电话能补进去', zhou && zhou.phone, '13500135000');

  // B8：人才库同一套表头别名
  reset();
  await mod.importFromExcelFile(
    makeFile([['姓名', '联系方式', '身份证'], ['钱九', '15012345678', '110101199005055678']]),
    'talent',
    'dynamic'
  );
  const talents = mod.loadTalents();
  assertEq('B8a', '人才库识别「联系方式」', talents[0] && talents[0].phone, '15012345678');
  assertEq('B8b', '人才库识别「身份证」别名', talents[0] && talents[0].idCard, '110101199005055678');

  // ============ C. 导出（占位星号不写进文件） ============
  const prevCwd = process.cwd();
  const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1020exp-'));
  process.chdir(exportDir);

  reset();
  const empList = [
    { id: 'e1', name: '占位甲', phone: mod.PLACEHOLDER_PHONE, idCard: mod.PLACEHOLDER_ID_CARD, department: '总经办' },
    { id: 'e2', name: '真实乙', phone: '15025751826', idCard: '513523197302156147', department: '总经办' },
  ];
  mod.exportToExcel(empList, 'employee', { useMasked: false });
  const exported = fs.readdirSync(exportDir).find((f) => f.endsWith('.xlsx'));
  const wb = XLSX.readFile(path.join(exportDir, exported));
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  const headerRow = aoa[0];
  const phoneIdx = headerRow.indexOf('联系电话');
  const idIdx = headerRow.indexOf('身份证号码');

  assert('C1', '导出表头含「联系电话」', phoneIdx >= 0, `表头：${JSON.stringify(headerRow)}`);
  assertEq('C2', '占位星号电话导出为空', aoa[1][phoneIdx], '');
  assertEq('C3', '占位星号身份证导出为空', aoa[1][idIdx], '');
  assertEq('C4', '真实电话导出为明文', aoa[2][phoneIdx], '15025751826');
  assertEq('C5', '真实身份证导出为明文（不脱敏）', aoa[2][idIdx], '513523197302156147');

  // C6：导出文件里表头被改名成「联系方式」时，导回来仍能识别（闭环）
  mod.exportToExcel(empList, 'employee', {
    useMasked: false,
    columns: [
      { key: 'name', label: '姓名' },
      { key: 'phone', label: '联系方式' },
      { key: 'idCard', label: '身份证号码' },
    ],
  });
  const exported2 = fs
    .readdirSync(exportDir)
    .filter((f) => f.endsWith('.xlsx'))
    .sort()
    .pop();
  const wb2 = XLSX.readFile(path.join(exportDir, exported2));
  const aoa2 = XLSX.utils.sheet_to_json(wb2.Sheets[wb2.SheetNames[0]], { header: 1, defval: '' });
  assertEq('C6', '改名后导出表头为「联系方式」', aoa2[0][1], '联系方式');

  reset();
  const buf2 = XLSX.write(XLSX.readFile(path.join(exportDir, exported2)), {
    type: 'buffer',
    bookType: 'xlsx',
  });
  await mod.importFromExcelFile(
    new File([buf2], 'roundtrip.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'employee',
    'dynamic'
  );
  const round = mod.loadEmployees().find((e) => e.name === '真实乙');
  assertEq('C7', '「导出→改→导入」闭环：联系方式能读回', round && round.phone, '15025751826');

  process.chdir(prevCwd);

  // ============ D. 落盘核验（源码接入点） ============
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

  const empPage = read('src/pages/HRMPage/EmployeeManagement.tsx');
  const talentPage = read('src/pages/HRMPage/TalentPool.tsx');
  const excelSvc = read('src/services/hrmExcelService.ts');
  const empDialog = read('src/components/hrm/EmployeeEditDialog.tsx');
  const talentDialog = read('src/components/hrm/TalentEditDialog.tsx');

  assert('D1', '员工管理补录改用「空或占位」判断', /isBlankOrPlaceholder\(emp\.phone\)/.test(empPage), '未接入');
  assert('D2', '员工管理身份证补录同上', /isBlankOrPlaceholder\(emp\.idCard\)/.test(empPage), '未接入');
  assert('D3', '人才库补录改用「空或占位」判断', /isBlankOrPlaceholder\(t\.phone\)/.test(talentPage), '未接入');
  assert('D4', '员工管理占位值显示「待补录」', /isPlaceholderValue\(emp\.phone\)[\s\S]{0,120}待补录/.test(empPage), '未接入');
  assert('D5', '人才库占位值显示「待补录」', /isPlaceholderValue\(talent\.phone\)[\s\S]{0,120}待补录/.test(talentPage), '未接入');
  assert('D6', '导出时占位星号写空', /sanitizeCell/.test(excelSvc), '未接入');
  assert('D7', '导入侧有表头别名表', /HEADER_ALIASES/.test(excelSvc) && /联系方式/.test(excelSvc), '未接入');
  assert('D8', '导入侧统一走 createRowGetter', (excelSvc.match(/createRowGetter\(row\)/g) || []).length >= 2, '未全部替换');
  assert('D9', '更新分支保护已有电话', /keepFilledContacts/.test(excelSvc), '未接入');
  assert('D10', '员工编辑弹窗打开时占位转空', /isPlaceholderValue\(employee\.phone\)/.test(empDialog), '未接入');
  assert('D11', '人才编辑弹窗打开时占位转空', /isPlaceholderValue\(talent\.phone\)/.test(talentDialog), '未接入');

  // ============ 汇总 ============
  const passed = results.filter((r) => r.pass).length;
  const failed = results.filter((r) => !r.pass);
  for (const r of results) {
    console.log(`${r.pass ? '✓' : '✗'} ${r.id.padEnd(5)} ${r.name}${r.pass ? '' : ' —— ' + r.detail}`);
  }
  console.log(`\n通过 ${passed}/${results.length}`);
  if (failed.length) {
    console.log(`失败项：${failed.map((f) => f.id).join(', ')}`);
    process.exitCode = 1;
  }
})();
