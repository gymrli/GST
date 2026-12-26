/**
 * QA：自定义计件分区「进入即崩」修复（2026-11-13）
 *
 * 故障：新增自定义计件分区后点进该页签，整页「页面出现问题」
 *       Cannot read properties of undefined (reading 'section')
 * 根因：StagePieceworkTable 用内置表 STAGE_PIECEWORK_CONFIGS.find(...)! 取配置，
 *       自定义 key（custom_*）查不到 → 非空断言骗过类型系统 → 运行期 cfg 为 undefined
 *
 * 断言策略：D/F 组用 esbuild 打包**生产代码**实测，不复制业务逻辑；
 *          其余组做源码接线与几何兜底检查。
 */
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');
const os = require('os');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const fails = [];

function assert(id, desc, ok, extra) {
  if (ok) { pass++; return; }
  fails.push(`${id} ${desc}${extra ? ` → ${extra}` : ''}`);
}
function assertEq(id, desc, actual, expected) {
  assert(id, `${desc}（期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}）`, actual === expected);
}

// ===== 生产函数装载（Node 里模拟 localStorage） =====
const ZONES = [
  { key: 'custom_1762900000000', label: '菌渣处理计件', section: 'back', mode: 'individual', createdAt: 1762900000000 },
  { key: 'custom_1762900000001', label: '菌种培养计件', section: 'front', mode: 'group', createdAt: 1762900000001 },
];
const store = new Map();
store.set('stage_custom_zones', JSON.stringify(ZONES));
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};

const bundle = path.join(os.tmpdir(), 'qa-1113-zone-section.cjs');
esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'src/data/stagePiecework.ts')],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'cjs',
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'error',
});
const sp = require(bundle);

// ===== A. 生产函数导出 =====
assert('A1', '导出 getStageConfigByKey', typeof sp.getStageConfigByKey === 'function');

// ===== B. 内置分区：行为不变 =====
const p1 = sp.getStageConfigByKey('phase1');
assertEq('B1', 'phase1 label', p1.label, '第一阶段计件');
assertEq('B2', 'phase1 section', p1.section, 'front');
assertEq('B3', 'harvest label', sp.getStageConfigByKey('harvest').label, '鲜菇采收计件');
assertEq('B4', 'harvest section', sp.getStageConfigByKey('harvest').section, 'back');

// ===== C. 自定义分区：能取到真实定义 =====
const z1 = sp.getStageConfigByKey('custom_1762900000000');
assertEq('C1', '自定义分区 label', z1.label, '菌渣处理计件');
assertEq('C2', '自定义分区 section（后段）', z1.section, 'back');
assertEq('C3', '自定义分区 key 原样返回', z1.key, 'custom_1762900000000');
assertEq('C4', '自定义分区 section（前段）', sp.getStageConfigByKey('custom_1762900000001').section, 'front');

// ===== D. 复现根因 + 修复对比 =====
let rootCause = '';
try {
  // 修复前的真实写法
  const cfg = sp.STAGE_PIECEWORK_CONFIGS.find((c) => c.key === 'custom_1762900000000');
  void cfg.section;
} catch (e) {
  rootCause = String(e && e.message);
}
assert('D1', "内置表裸 find 自定义 key 后读 section 抛错（复现故障）", /reading 'section'/.test(rootCause), rootCause);

let threw = false;
try { void sp.getStageConfigByKey('custom_1762900000000').section; } catch { threw = true; }
assert('D2', 'getStageConfigByKey 对自定义 key 不抛错', !threw);

// ===== E. 分区已删除（页签残留 key）也要兜底 =====
let ghost;
let ghostThrew = false;
try { ghost = sp.getStageConfigByKey('custom_9999999999999'); } catch { ghostThrew = true; }
assert('E1', '未知自定义 key 不抛错', !ghostThrew);
assert('E2', '未知 key 仍返回对象', !!ghost && typeof ghost === 'object');
assert('E3', '未知 key 的 section 合法', ghost && (ghost.section === 'front' || ghost.section === 'back'));
assertEq('E4', '未知 key 原样保留 key', ghost && ghost.key, 'custom_9999999999999');
assert('E5', '空字符串 key 不抛错', (() => { try { sp.getStageConfigByKey(''); return true; } catch { return false; } })());

// ===== F. 月度汇总：分区删除后残留记录不产生 NaN =====
const records = [
  { id: 'r1', stageKey: 'custom_1762900000000', year: 2026, month: 11, day: 13, name: '张三', position: '菌渣工', quantity: 10, dailyWage: 12.345, isSubstitute: false, isOnLeave: false },
  { id: 'r2', stageKey: 'custom_deleted_zone', year: 2026, month: 11, day: 13, name: '张三', position: '菌渣工', quantity: 3, dailyWage: 1.5, isSubstitute: false, isOnLeave: false },
  { id: 'r3', stageKey: 'phase1', year: 2026, month: 11, day: 13, name: '李四', position: '装袋工', quantity: 5, dailyWage: 2, isSubstitute: false, isOnLeave: false },
];
const summary = sp.calcMonthlySummary(records, 2026, 11);
assertEq('F1', '月度汇总返回 2 行', summary.length, 2);
const zhangsan = summary.find((r) => r.name === '张三');
const lisi = summary.find((r) => r.name === '李四');
assert('F2', '残留分区记录数量不产生 NaN', !!zhangsan && Number.isFinite(zhangsan.quantities['custom_deleted_zone']), zhangsan && String(zhangsan.quantities['custom_deleted_zone']));
assert('F3', '残留分区记录工资不产生 NaN', !!zhangsan && Number.isFinite(zhangsan.wages['custom_deleted_zone']));
assert('F4', '有效自定义分区数量按两位小数', !!zhangsan && zhangsan.quantities['custom_1762900000000'] === 10);
assert('F5', '有效自定义分区工资保留两位', !!zhangsan && zhangsan.wages['custom_1762900000000'] === 12.35);
assert('F6', '内置分区聚合不受影响', !!lisi && lisi.quantities['phase1'] === 5);
assert('F7', '总工资为有限数', !!zhangsan && Number.isFinite(zhangsan.totalWage));

// ===== G. 源码接线 =====
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const spSrc = read('src/data/stagePiecework.ts');
const tblSrc = read('src/pages/StageProductionPage/sections/StagePieceworkTable.tsx');
const pageSrc = read('src/pages/StageProductionPage/StageProductionPage.tsx');

assert('G1', 'stagePiecework 定义 getStageConfigByKey', /export function getStageConfigByKey\(key: StageKey\): IStagePieceworkConfig \{/.test(spSrc));
assert('G2', 'getStageConfigByKey 先查内置表', /const builtin = STAGE_PIECEWORK_CONFIGS\.find\(c => c\.key === key\);/.test(spSrc));
assert('G3', 'getStageConfigByKey 再查自定义分区', /const zone = getCustomStageZone\(key\);/.test(spSrc));
assert('G4', 'StagePieceworkTable 用 getStageConfigByKey 取 cfg', /const cfg = getStageConfigByKey\(stageKey\);/.test(tblSrc));
assert('G5', 'StagePieceworkTable 不再有内置表裸 find + 非空断言', !/STAGE_PIECEWORK_CONFIGS\.find\([^)]*\)!/.test(tblSrc));
assert('G6', 'StagePieceworkTable 不再依赖 STAGE_PIECEWORK_CONFIGS 导入', !/\bSTAGE_PIECEWORK_CONFIGS,/.test(tblSrc));
assert('G7', '跨阶段重名提示走带兜底的查找', /const cfg2 = getStageConfigByKey\(dup\.stageKey\);/.test(tblSrc));
assert('G8', 'StageProductionPage 有无效页签回退 effect', /!frontSubTabs\.some\(t => t\.key === activeFrontTab\)/.test(pageSrc) && /!backSubTabs\.some\(t => t\.key === activeBackTab\)/.test(pageSrc));
assert('G9', '月度汇总用 allStageConfigs 初始化各分区', /allStageConfigs\.forEach\(c => \{\s*emptyQ\[c\.key\] = 0;/.test(spSrc));
assert('G10', '全仓无 STAGE_PIECEWORK_CONFIGS.find(...)! 裸断言', (() => {
  const files = [];
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(f)) files.push(p);
    }
  };
  walk(path.join(ROOT, 'src'));
  return files.every((f) => !/STAGE_PIECEWORK_CONFIGS\.find\([^)]*\)!/.test(fs.readFileSync(f, 'utf8')));
})());

// ===== 结果 =====
console.log(`\n通过 ${pass} / 失败 ${fails.length}`);
if (fails.length) {
  console.log('\n失败项：');
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('全部通过');
