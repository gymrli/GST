/**
 * QA：电话识别修复 + 身份证明文导出 + 包月计时核算表导出/批量查询（2026-10-20）
 *
 * 需求：
 *   1) HRM 人才库 / 员工管理：联系方式中的电话号无法正常识别
 *      —— 兼容 150-2575-1826 / 150 2575 1826 / (150)25751826 / +86 / 0086 等写法
 *   2) 导出时身份证号码需正常显示（不再掩码）
 *   3) 总工资核算导出文件新增子表「包月计时核算表」
 *   4) 包月计时核算页新增「姓名批量查询」与「文件导出」
 *
 * 校验方式：esbuild 打包**真实实现**跑断言 + Grep 源码落盘核验。
 *
 * 运行：node docs/qa-1020-phone-timed.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1020pt-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) { if (cond) ok(id, name); else fail(id, name, detail); }
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(entryFile, `
export {
  parsePersonInfoLine,
  parsePersonInfoText,
  parseDepartmentBatchText,
  normalizePhoneCandidate,
  isPhoneFragment,
  matchDepartment,
} from '@/services/personBatchParser';
export { buildTimedCalcSheet } from '@/pages/TotalWagePage/wageDetailExport';
export { matchTimedNames, splitNameQuery } from '@/pages/TotalWagePage/timedCalc';
`, 'utf8');

const bundlePath = path.join(tmpDir, 'bundle.cjs');
esbuild.buildSync({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  alias: { '@': path.join(root, 'src') },
  // 真实实现链上会牵到 Layout 的静态资源引入（png/jpg/svg），QA 里不需要真图 → 空加载器
  loader: { '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.svg': 'empty', '.css': 'empty' },
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
});

const mod = require(bundlePath);

// ============ A. 电话识别（核心 bug 修复） ============
const PHONE = '15025751826';
const phoneCases = [
  ['张三 15025751826', '标准 11 位（回归）'],
  ['张三 150-2575-1826', '连字符分隔'],
  ['张三 150 2575 1826', '空格分隔（3 段）'],
  ['张三 150、2575、1826', '顿号分隔'],
  ['张三 (150)25751826', '括号区号'],
  ['张三 +8615025751826', '+86 前缀'],
  ['张三 +86 15025751826', '+86 空格'],
  ['张三 86-15025751826', '86 前缀连字符'],
  ['张三 0086-15025751826', '0086 前缀'],
  ['张三 150-2575-1826 110101199001011234', '连字符电话 + 身份证'],
];
for (const [line, desc] of phoneCases) {
  const r = mod.parsePersonInfoLine(line);
  assertEq(`A:${desc}`, `电话识别 ${desc}`, r && r.phone, PHONE);
}

assertEq('A1', '带电话 + 身份证时姓名/身份证都不丢',
  mod.parsePersonInfoLine('邬菊平 150-2575-1826 513523197302156147'),
  { name: '邬菊平', phone: '15025751826', idCard: '513523197302156147' });

assertEq('A2', '顺序颠倒（身份证在前）仍各归其位',
  mod.parsePersonInfoLine('110101199001011234 张三 138 0013 8000'),
  { name: '张三', phone: '13800138000', idCard: '110101199001011234' });

assert('A3', '电话不会被身份证「吞掉」（不拼成 29 位长串）',
  mod.parsePersonInfoLine('张三 13800138000 110101199001011234').idCard === '110101199001011234',
  '身份证被电话干扰');

assertEq('A4', '日期/纯数字不误判为电话',
  mod.parsePersonInfoLine('张三 2026-10-20 到岗').phone, '');

assertEq('A5', 'normalizePhoneCandidate：各类写法归一为 11 位',
  ['15025751826', '150-2575-1826', '+8615025751826', '0086-15025751826', '(150) 2575 1826']
    .map(mod.normalizePhoneCandidate),
  Array.from({ length: 5 }, () => PHONE));

assertEq('A6', 'normalizePhoneCandidate：非法号码返回空串',
  ['12345', '1502575182', '110101199001011234', ''].map(mod.normalizePhoneCandidate),
  ['', '', '', '']);

assert('A7', 'isPhoneFragment：数字/符号片段为真，中文为假',
  mod.isPhoneFragment('150') && mod.isPhoneFragment('+86') && mod.isPhoneFragment('150-2575') &&
  !mod.isPhoneFragment('张三') && !mod.isPhoneFragment(''),
  'isPhoneFragment 判定不符');

assertEq('A8', '部门模板里同样识别连字符电话',
  mod.parseDepartmentBatchText('鹿茸菇：张三 150-2575-1826 110101199001011234 李四 +86 13900139000 110101199002022345', ['鹿茸菇生产部'])
    .map((p) => p.phone),
  ['15025751826', '13900139000']);

assertEq('A9', '部门模板里同样识别空格分段电话',
  mod.parseDepartmentBatchText('双孢菇：王五 137 0013 7000 110101199003033456 赵六 13600136000', ['双孢菇生产部'])
    .map((p) => `${p.name}:${p.phone}`),
  ['王五:13700137000', '赵六:13600136000']);

// ============ B. 包月计时核算表导出矩阵 ============
/** 造一条包月计时结果（整月：1 日出勤+2h 加班、2 日半天；指定日期：仅 5 日） */
function mkResult(name, opts = {}) {
  const {
    mode = 'time', baseSalary = 3000, fullAttendDays = 26,
    scope = 'whole', dates = [], days = [], department = '鹿茸菇生产部：四阶段',
  } = opts;
  // 2026-10-21：结果新增 department / stopDays（部门列 + 停产日）
  return { name, mode, department, baseSalary, fullAttendDays, scope, dates, days, stopDays: [] };
}
function mkDays(totalDays, countedMap, pieceSet = new Set()) {
  return Array.from({ length: totalDays }, (_, i) => {
    const day = i + 1;
    return {
      day,
      status: countedMap.get(day)?.status ?? '',
      overtime: countedMap.get(day)?.overtime ?? 0,
      counted: countedMap.has(day),
      piece: pieceSet.has(day),
    };
  });
}

const samples = [
  mkResult('张三', {
    days: mkDays(30, new Map([[1, { status: 'full', overtime: 2 }], [2, { status: 'half', overtime: 0 }]])),
  }),
  mkResult('李四', {
    mode: 'monthly',
    scope: 'dates',
    dates: [5, 6],
    days: mkDays(30, new Map([[5, { status: 'full', overtime: 1 }]]), new Set([1, 2, 3, 4])),
  }),
];
// 手工给出 4 个关键数值字段参与合计校验
samples[0].attendDays = 1.5; samples[0].overtimeHours = 2; samples[0].attendPay = 173.08; samples[0].timedPay = 20;
samples[1].attendDays = 1; samples[1].overtimeHours = 1; samples[1].attendPay = 115.38; samples[1].timedPay = 10;

const sheet = mod.buildTimedCalcSheet({ year: 2026, month: 10, results: samples });

assertEq('B1', '子表名为「包月计时核算表」', sheet.sheetName, '包月计时核算表');
assertEq('B2', '表头 = 17 固定列 + 31 个日期列（2026-10 有 31 天）', sheet.data[0].length, 17 + 31);
// 2026-10-28 更新断言（实现演进：满勤核算新增「满勤差/抵扣加班/满勤折算」三列，固定列 14 → 17）
assertEq('B3', '固定列顺序（含「满勤差/抵扣加班/满勤折算」列）', sheet.data[0].slice(0, 17), [
  '序号', '姓名', '部门', '核算方式', '底薪（元）', '满勤天数', '出勤范围',
  '计时出勤（天）', '满勤差（天）', '抵扣加班（小时）', '满勤折算（小时）',
  '计时（小时）', '计件出勤（天）', '计件超时（小时）',
  '出勤工资（元）', '计时工资（元）', '出勤+计时（元）',
]);
assertEq('B4', '数据行数 = 2 人', sheet.data.length - 2, 2);
assertEq('B5', '首行列：序号/姓名/部门/核算方式标签', sheet.data[1].slice(0, 4), [1, '张三', '鹿茸菇生产部：四阶段', '计时']);
assertEq('B6', '整月人员「出勤范围」= 整月', sheet.data[1][6], '整月');
assertEq('B7', '指定日期人员展示所选日号', sheet.data[2][6], '指定 2 天（5、6）');
assertEq('B8', '日格：计入日期显示符号（含加班 h）', sheet.data[1][17], '√+2h');
assertEq('B9', '日格：非指定日期显示「计件」', sheet.data[2][17], '计件');
assertEq('B10', '日格：无考勤记录留空', sheet.data[1][19], '');
assertEq('B11', '合计行底薪 = 6000', sheet.data[3][4], 6000);
assertEq('B12', '合计行出勤工资 = 288.46', sheet.data[3][14], Math.round((173.08 + 115.38) * 100) / 100);
assertEq('B13', '合计行「出勤+计时」= 318.46', sheet.data[3][16], Math.round((173.08 + 115.38 + 20 + 10) * 100) / 100);
assertEq('B14', '合计行人数的行位置 = 表头 1 + 数据 2', sheet.totalRowIndices, [3]);
assert('B15', '冻结前三列（序号/姓名/部门）便于横向对照', sheet.freeze && sheet.freeze.xSplit === 3 && sheet.freeze.ySplit === 1,
  JSON.stringify(sheet.freeze));
assertEq('B16', '列宽数量与表头一致', sheet.columns.length, 17 + 31);

const emptySheet = mod.buildTimedCalcSheet({ year: 2026, month: 2, results: [] });
assertEq('B17', '空名单仍产出表头 + 合计行（2026-02 = 28 天）',
  [emptySheet.data.length, emptySheet.data[0].length], [2, 17 + 28]);

// 2026-10-21：停产日在导出表中标记为「停产」
// 2026-10-24 更新断言（实现演进：2026-10-23 停产日按有无计件分别标记）
samples[1].days = samples[1].days.map((d) => (d.day === 4 ? { ...d, stop: true } : d));
const stopSheet = mod.buildTimedCalcSheet({ year: 2026, month: 10, results: samples });
assertEq('B18', '停产日 + 当日计件 → 导出标记「停产计件」', stopSheet.data[2][17 + 3], '停产计件');

samples[1].days = samples[1].days.map((d) => (d.day === 4 ? { ...d, piece: false } : d));
const stopSheet2 = mod.buildTimedCalcSheet({ year: 2026, month: 10, results: samples });
assertEq('B18b', '停产日无计件（且未计入出勤）→ 导出标记「停产」', stopSheet2.data[2][17 + 3], '停产');

// ============ C. 姓名批量查询（纯函数） ============
const NAMES = ['张三', '李四', '王五', '赵六', '张三'];
assertEq('C1', '空查询返回全部名单', mod.matchTimedNames(['张三', '李四'], '').matched, ['张三', '李四']);
assertEq('C2', '逗号分隔批量查询', mod.matchTimedNames(['张三', '李四', '王五'], '张三,王五').matched, ['张三', '王五']);
assertEq('C3', '空格分隔批量查询', mod.matchTimedNames(['张三', '李四', '王五'], '张三 王五').matched, ['张三', '王五']);
assertEq('C4', '换行分隔批量查询', mod.matchTimedNames(['张三', '李四'], '张三\n李四').matched, ['张三', '李四']);
assertEq('C5', '未命中关键词进入 missing',
  mod.matchTimedNames(['张三'], '张三,不存在的人').missing, ['不存在的人']);
assertEq('C6', '包含匹配（关键词是姓名的一部分）',
  mod.matchTimedNames(['张三丰', '李四'], '张三').matched, ['张三丰']);
assertEq('C7', '保持名单原顺序输出', mod.matchTimedNames(['王五', '张三', '李四'], '李四 张三').matched, ['张三', '李四']);
assertEq('C8', 'splitNameQuery：多种分隔符',
  mod.splitNameQuery('张三, 李四、王五;赵六/钱七|孙八 周九'),
  ['张三', '李四', '王五', '赵六', '钱七', '孙八', '周九']);
assertEq('C9', 'splitNameQuery：空串返回空数组', mod.splitNameQuery('   '), []);

// ============ D. 源码落盘核验 ============
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const empPage = read('src/pages/HRMPage/EmployeeManagement.tsx');
const talentPage = read('src/pages/HRMPage/TalentPool.tsx');
const wageExport = read('src/pages/TotalWagePage/wageDetailExport.ts');
const totalPage = read('src/pages/TotalWagePage/TotalWagePage.tsx');
const timedPage = read('src/pages/TotalWagePage/MonthlyTimedCalcPage.tsx');
const timedCalc = read('src/pages/TotalWagePage/timedCalc.ts');
const ocrDialog = read('src/components/hrm/IdCardOcrDialog.tsx');

assert('D1', '员工管理导出改为身份证明文（useMasked: false）',
  /useMasked: false/.test(empPage) && !/useMasked: true/.test(empPage),
  '员工页仍未改');
assert('D2', '意向人才库导出改为身份证明文（useMasked: false）',
  /useMasked: false/.test(talentPage) && !/useMasked: true/.test(talentPage),
  '人才库页仍未改');
assert('D3', '导出层：useMasked=false 时身份证原样输出',
  /\(m \? maskIdCard\(t\.idCard\) : t\.idCard \?\? ''\)/.test(read('src/services/hrmExcelService.ts')) &&
  /\(m \? maskIdCard\(e\.idCard\) : e\.idCard \?\? ''\)/.test(read('src/services/hrmExcelService.ts')),
  '导出层取值不符');

assert('D4', '新增 buildTimedCalcSheet 纯函数', /export function buildTimedCalcSheet/.test(wageExport), '缺少构建函数');
assert('D5', '工作簿按条件追加「包月计时核算表」子表',
  /buildTimedCalcSheet\(\{ year, month, results: timedResults \}\)/.test(wageExport) &&
  /timedResults && timedResults\.length > 0/.test(wageExport),
  '未串入工作簿');
assert('D6', '子表参数可选（旧行为不受影响）', /timedResults\?: ITimedCalcResult\[\]/.test(wageExport), '参数非可选');
assert('D7', 'TotalWagePage 计算并传入 timedResults',
  /computeTimedCalc\(\{[\s\S]*rows: timedTargets,/.test(totalPage) && /timedResults,/.test(totalPage),
  '页面未接线');
assert('D8', '导出提示包含新子表', /\+ 包月计时核算表/.test(totalPage), '提示文案未更新');

assert('D9', '包月计时页提供「导出文件」按钮并调用导出',
  /导出文件/.test(timedPage) && /exportTimedCalcWorkbook\(\{ year, month, results: visibleResults \}\)/.test(timedPage),
  '导出按钮未接线');
assert('D10', '包月计时页提供「姓名批量查询」输入框',
  /姓名查询/.test(timedPage) && /nameQuery/.test(timedPage) && /可粘贴多个姓名/.test(timedPage),
  '查询框未接入');
assert('D11', '查询命中数 / 未命中提示已接线',
  /\{visibleResults\.length\}\/\{results\.length\} 人/.test(timedPage) &&
  /nameQueryResult\.missing\.length/.test(timedPage),
  '缺少命中/未命中提示');
assert('D12', '合计与表格都以查询结果为准',
  /for \(const r of visibleResults\) \{/.test(timedPage) && /visibleResults\.map\(\(r, idx\)/.test(timedPage),
  '合计/表格未跟随查询');
assert('D13', '新增 matchTimedNames / splitNameQuery 纯函数',
  /export function matchTimedNames/.test(timedCalc) && /export function splitNameQuery/.test(timedCalc),
  '缺少查询纯函数');

assert('D14', 'OCR 电话手填框支持粘贴多种写法（归一后校验）',
  /const phone = normalizePhoneCandidate\(rawPhone\)/.test(ocrDialog) &&
  /maxLength=\{20\}/.test(ocrDialog),
  'OCR 电话框未放宽');

assert('D15', '电话滑动合并逻辑落盘（tryCollectPhone + 片段合并）',
  /function tryCollectPhone/.test(read('src/services/personBatchParser.ts')) &&
  /MAX_PHONE_FRAGMENTS/.test(read('src/services/personBatchParser.ts')),
  '缺少滑动合并实现');

// ============ 汇总 ============
console.log('');
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id}  ${r.name}${r.pass ? '' : ` —— ${r.detail}`}`);
}
const pass = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass).map((r) => r.id);
console.log(`\n===== 结果：${pass} 通过 / ${failed.length} 失败 =====`);
if (failed.length > 0) console.log(`失败项：${failed.join(', ')}`);
process.exit(failed.length > 0 ? 1 : 0);
