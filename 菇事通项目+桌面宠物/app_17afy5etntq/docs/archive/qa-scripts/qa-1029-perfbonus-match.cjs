/**
 * QA：计件绩效（perfBonus）岗位匹配修复（2026-10-29）
 *
 * 用户反馈：岗位单价设置里已填「计件绩效（元）」（铲车司机 20 / 叉车司机 10 / 配料工 10 /
 * 搅拌加水工 10），但总工资核算「计件绩效」列大面积 0.00，只有岗位名完全一致的人有值。
 *
 * 根因：getPositionPerfBonus 只做「档案岗位名 === 设置岗位名」精确匹配，而人员档案常写简称：
 *   铲车工 / 铲车司机、叉车工 / 叉车司机、装袋工 / 装袋操作工、搅拌工 / 搅拌加水工。
 *
 * 修复后取值优先级：① 精确 → ② 岗位「默认人员」名单 → ③ 鲜菇采收/包装前缀归一 → ④ 核心词宽松匹配。
 *
 * 运行：node docs/qa-1029-perfbonus-match.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1029pb-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) {
  if (cond) ok(id, name); else fail(id, name, detail);
}
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function assertNear(id, name, actual, expected) {
  const a = Number(Number(actual).toFixed(2));
  const e = Number(Number(expected).toFixed(2));
  assert(id, name, a === e, `期望 ${e}，实际 ${a}`);
}

// ============ 0. 环境准备 ============
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};
globalThis.window = globalThis.window || {
  addEventListener() {}, removeEventListener() {}, localStorage: globalThis.localStorage,
};

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(entryFile, `
export {
  getPositionPerfBonus, positionCoreName, isSamePositionCore, parsePerfBonus,
} from '@/data/stagePiecework';
export { buildTotalWageRows } from '@/pages/TotalWagePage/totalWageCalc';
`, 'utf8');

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
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('\n==============================================================');
console.log(' 菇事通 QA：2026-10-29 计件绩效岗位匹配修复');
console.log('==============================================================\n');

// ============ A. 岗位名核心词归一 ============
console.log('=== A. positionCoreName / isSamePositionCore ===');

assertEq('A1', '铲车工 → 核心词「铲车」', mod.positionCoreName('铲车工'), '铲车');
assertEq('A2', '铲车司机 → 核心词「铲车」', mod.positionCoreName('铲车司机'), '铲车');
assertEq('A3', '装袋操作工 → 核心词「装袋」', mod.positionCoreName('装袋操作工'), '装袋');
assertEq('A4', '搅拌加水工 → 核心词「搅拌加水」', mod.positionCoreName('搅拌加水工'), '搅拌加水');
assertEq('A5', '质量抽检（无后缀）→ 原样', mod.positionCoreName('质量抽检'), '质量抽检');

assert('A6', '铲车工 ↔ 铲车司机', mod.isSamePositionCore('铲车工', '铲车司机'));
assert('A7', '叉车工 ↔ 叉车司机', mod.isSamePositionCore('叉车工', '叉车司机'));
assert('A8', '装袋工 ↔ 装袋操作工', mod.isSamePositionCore('装袋工', '装袋操作工'));
assert('A9', '搅拌工 ↔ 搅拌加水工（前缀）', mod.isSamePositionCore('搅拌工', '搅拌加水工'));
assert('A10', '挑选工 ↔ 质量抽检 不相等', !mod.isSamePositionCore('挑选工', '质量抽检'));
assert('A11', '叉车工 ↔ 铲车司机 不相等（防误判）', !mod.isSamePositionCore('叉车工', '铲车司机'));
assert('A12', '空串不匹配', !mod.isSamePositionCore('', '配料工'));

// ============ B. getPositionPerfBonus 取值优先级 ============
console.log('\n=== B. getPositionPerfBonus 取值（截图场景） ===');

const PRICES = {
  phase1: [
    { id: 'p1', name: '铲车司机', price: 0.034, unit: '框', perfBonus: 20, defaultWorkers: ['李泽伟'] },
    { id: 'p2', name: '叉车司机', price: 0.035, unit: '框', perfBonus: 10, defaultWorkers: ['孙文亮', '刘威应', '郑守飞', '姜明亮'] },
    { id: 'p3', name: '配料工', price: 0.09, unit: '框', perfBonus: 10, defaultWorkers: ['秦志国', '李方松', '向国福'], multiHeadcount: 3, excludePieceWage: true },
    { id: 'p4', name: '装袋操作工', price: 0.09, unit: '框', perfBonus: 0, defaultWorkers: ['任毫', '冉小洪', '刘婉琴'], multiHeadcount: 3, excludePieceWage: true },
    { id: 'p5', name: '质量抽检', price: 0.03, unit: '框', perfBonus: 0, defaultWorkers: ['陈裕', '张三'] },
    { id: 'p6', name: '搅拌加水工', price: 0.03, unit: '框', perfBonus: 10, defaultWorkers: ['白开祥', '张三'] },
  ],
  phase2: [], phase3: [], phase4: [], drying: [], freshPack: [],
  harvest: [
    { id: 'h1', name: '鲜菇采收', price: 0.5, unit: 'kg', perfBonus: 5 },
  ],
};

assertEq('B1', '①精确：配料工 → 10', mod.getPositionPerfBonus(PRICES, '配料工'), 10);
assertEq('B2', '④核心词：铲车工 → 铲车司机 20', mod.getPositionPerfBonus(PRICES, '铲车工'), 20);
assertEq('B3', '④核心词：叉车工 → 叉车司机 10', mod.getPositionPerfBonus(PRICES, '叉车工'), 10);
assertEq('B4', '④核心词：搅拌工 → 搅拌加水工 10', mod.getPositionPerfBonus(PRICES, '搅拌工'), 10);
assertEq('B5', '④核心词命中 0 元岗位：装袋工 → 装袋操作工 0（不被高绩效岗位抢）',
  mod.getPositionPerfBonus(PRICES, '装袋工'), 0);
assertEq('B6', '②名单兜底：粉碎工 + 李方松（配料工名单）→ 10',
  mod.getPositionPerfBonus(PRICES, '粉碎工', '李方松'), 10);
assertEq('B7', '②名单兜底：挑选工 + 陈裕（质量抽检 0 元）→ 0',
  mod.getPositionPerfBonus(PRICES, '挑选工', '陈裕'), 0);
assertEq('B8', '无名单且核心词无命中：粉碎工（不传姓名）→ 0',
  mod.getPositionPerfBonus(PRICES, '粉碎工'), 0);
assertEq('B9', '②一人在多个名单 → 取有绩效的岗位（质量抽检 0 / 搅拌加水工 10）→ 10',
  mod.getPositionPerfBonus(PRICES, '未知岗位', '张三'), 10);
assertEq('B10', '岗位名为空但名单命中 → 10',
  mod.getPositionPerfBonus(PRICES, '', '白开祥'), 10);
assertEq('B11', '③前缀归一：鲜菇采收工人 → 鲜菇采收 5',
  mod.getPositionPerfBonus(PRICES, '鲜菇采收工人'), 5);
assertEq('B12', '完全未知岗位 → 0', mod.getPositionPerfBonus(PRICES, '不存在岗位'), 0);
assertEq('B13', '空价格表不报错', mod.getPositionPerfBonus({}, '配料工'), 0);

// ============ C. buildTotalWageRows 端到端（21 人 → 4 个代表） ============
console.log('\n=== C. 总工资核算端到端 ===');

const employees = [
  { id: 'e1', name: '李泽伟', position: '铲车工', department: '鹿茸菇生产部：一阶段', gender: '男', idCard: '110101199001010001' },
  { id: 'e2', name: '孙文亮', position: '叉车工', department: '鹿茸菇生产部：一阶段', gender: '男', idCard: '110101199001010002' },
  { id: 'e3', name: '李方松', position: '粉碎工', department: '鹿茸菇生产部：一阶段', gender: '男', idCard: '110101199001010003' },
  { id: 'e4', name: '陈裕', position: '挑选工', department: '鹿茸菇生产部：一阶段', gender: '男', idCard: '110101199001010004' },
  { id: 'e5', name: '王元阳', position: '叉车工', department: '鹿茸菇生产部：一阶段', gender: '男', idCard: '110101199001010005' },
];

// 每人 10-01 ~ 10-26 共 26 天出勤
const att = [];
for (const e of employees) {
  for (let d = 1; d <= 26; d++) {
    att.push({
      id: `a-${e.id}-${d}`,
      employeeId: e.id,
      date: `2026-10-${String(d).padStart(2, '0')}`,
      status: 'full',
      overtimeHours: 0,
    });
  }
}

const baseParams = {
  year: 2026, month: 10,
  employees,
  attendanceRecords: att,
  stageRecords: [],
  manual: {},
  modes: {},
  genderOverrides: {},
  attendanceOvertimeById: new Map(),
  excludedNames: new Set(),
  teamLeader: { monitor: { coefficient: 1.1, leaders: [] }, groupLeader: { coefficient: 1.1, leaders: [] } },
  deptFilter: '',
  positionPrices: PRICES,
  harvestGroups: [],
  teamLeaderBonus: {},
  fullAttendanceSettings: {},
};

const built = mod.buildTotalWageRows(baseParams);
const byName = (nm) => built.rows.find((r) => r.name === nm);
const w = (nm) => byName(nm)?.pieceBonus;

assertNear('C1', '李泽伟（档案「铲车工」）26 天 × 20 = 520', w('李泽伟'), 520);
assertNear('C2', '孙文亮（档案「叉车工」）26 天 × 10 = 260', w('孙文亮'), 260);
assertNear('C3', '李方松（档案「粉碎工」，配料工默认人员）26 天 × 10 = 260', w('李方松'), 260);
assertNear('C4', '陈裕（档案「挑选工」，质量抽检 0 元）→ 0', w('陈裕'), 0);
assertNear('C5', '王元阳（档案「叉车工」，不在名单）核心词兜底 26 天 × 10 = 260', w('王元阳'), 260);

const zong = byName('李泽伟')?.totalWage ?? 0;
assert('C6', '计件绩效已并入合计工资链路（合计 ≥ 520）', zong >= 520, `实际 ${zong}`);

// ============ D. ②不参与计件工资：主岗位核心词兜底 ============
console.log('\n=== D. ②勾选的主岗位判定（核心词兜底） ===');

// 装袋操作工勾了②；档案写「装袋工」→ 精确匹配不到 → 核心词命中 → 核算方式自动转「包月」
const empD = [
  { id: 'd1', name: '刘婉琴', position: '装袋工', department: '鹿茸菇生产部：一阶段', gender: '女', idCard: '110101199001010011' },
  { id: 'd2', name: '李泽伟', position: '铲车工', department: '鹿茸菇生产部：一阶段', gender: '男', idCard: '110101199001010012' },
];
const attD = [
  { id: 'ad1', employeeId: 'd1', date: '2026-10-01', status: 'full', overtimeHours: 0 },
  { id: 'ad2', employeeId: 'd2', date: '2026-10-01', status: 'full', overtimeHours: 0 },
];
const builtD = mod.buildTotalWageRows({
  ...baseParams,
  employees: empD,
  attendanceRecords: attD,
  stageRecords: [],
});
const d1 = builtD.rows.find((r) => r.name === '刘婉琴');
const d2 = builtD.rows.find((r) => r.name === '李泽伟');
assertEq('D1', '档案「装袋工」→ 命中「装袋操作工」② → 核算方式自动转「包月」', d1?.mode, 'monthly');
assert('D2', '档案「铲车工」未勾② → 不会被误判为排除', d2?.mode !== 'monthly', `实际 ${d2?.mode}`);

// ============ E. 源码接线 ============
console.log('\n=== E. 源码接线 ===');
const stageSrc = read('src/data/stagePiecework.ts');
const calcSrc = read('src/pages/TotalWagePage/totalWageCalc.ts');

assert('E1', 'stagePiecework 导出 positionCoreName', /export function positionCoreName/.test(stageSrc));
assert('E2', 'stagePiecework 导出 isSamePositionCore', /export function isSamePositionCore/.test(stageSrc));
assert('E3', 'getPositionPerfBonus 新增第 3 个参数 workerName',
  /export function getPositionPerfBonus\([\s\S]{0,160}workerName\?: string/.test(stageSrc));
assert('E4', '匹配顺序包含「默认人员名单」（defaultWorkers）',
  /const roster = all\.filter\(p => \(p\.defaultWorkers \|\| \[\]\)\.some/.test(stageSrc));
assert('E5', '核心词兜底在精确/名单/别名之后',
  stageSrc.indexOf('// ④ 核心词宽松匹配') > stageSrc.indexOf('// ② 岗位「默认人员」名单归属'),
  '顺序不符合预期');
assert('E6', 'totalWageCalc 调用处传入员工姓名',
  /getPositionPerfBonus\(prices, emp\.position \?\? '', name\)/.test(calcSrc));
assert('E7', '主岗位②判定有核心词兜底（精确无命中时才启用）',
  /const exact = all\.filter\(p => p\.name === pn\);[\s\S]{0,220}isSamePositionCore/.test(calcSrc));

// ============ 汇总 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log('\n--------------------------------------------------------------');
console.log(`结果：${passed} / ${results.length} 通过`);
if (failed.length) {
  console.log('\n失败项：');
  for (const f of failed) console.log(`  ✗ ${f.id} ${f.name} → ${f.detail || ''}`);
}
console.log('--------------------------------------------------------------\n');

try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
process.exit(failed.length ? 1 : 0);
