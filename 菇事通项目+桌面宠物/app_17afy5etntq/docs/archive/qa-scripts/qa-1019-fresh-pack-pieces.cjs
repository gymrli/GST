/**
 * QA：鲜菇采收「鲜菇包装（件）」单组共享产量（2026-10-19）
 *
 * 需求：
 *   1) 采收组新增单组人员共享产量「鲜菇包装（件）」，填整数值；
 *   2) 可选择是否影响个人工资（提前下班等场景可剔除某人）；
 *   3) 岗位/单价中能识别到单价岗位字段「鲜菇包装」（元/件）。
 *
 * 校验方式：esbuild 打包**真实实现**（stagePiecework）跑断言 + Grep 源码落盘核验。
 *
 * 运行：node docs/qa-1019-fresh-pack-pieces.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1019fp-'));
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
  recalcHarvestWages,
  getFreshPackPiecePrice,
  ensureFreshPackPackagePosition,
  ensureFreshPackBuiltinPosition,
  loadPositionPrices,
  savePositionPrices,
  FRESH_PACK_PACKAGE_POSITION,
  DEFAULT_POSITION_PRICES,
  UNIT_VALUES,
  isIntegerCountUnit,
} from '@/data/stagePiecework';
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
});

const mod = require(bundlePath);

/** 造一条采收记录（只填与工资相关的字段） */
function mk(id, extra = {}) {
  return {
    id,
    stageKey: 'harvest',
    year: 2026, month: 10, day: 19,
    groupId: 'hg-1',
    seq: 1,
    name: '',
    position: '鲜菇采收工',
    unit: 'kg',
    hasLeave: false,
    isOnLeave: false,
    baseGroupYield: 0,
    personalYield: 0,
    overtimeTotalYield: 0,
    batchPrimaryTotalYield: 0,
    batchSecondaryTotalYield: 0,
    dailyWage: 0,
    ...extra,
  };
}

// ============ A. 单位与岗位：能识别「鲜菇包装」单价字段 ============
assert('A1', '计件单位新增「件」', mod.UNIT_VALUES.includes('件'), `实际 ${JSON.stringify(mod.UNIT_VALUES)}`);
assert('A2', '「件」按非负整数校验', mod.isIntegerCountUnit('件') === true, 'isIntegerCountUnit(件) 应为 true');
assertEq('A3', '岗位名常量为「鲜菇包装」', mod.FRESH_PACK_PACKAGE_POSITION, '鲜菇包装');

// 幂等注入：老用户本地配置里没有该岗位时自动补上
const oldPrices = {
  phase1: [], phase2: [], phase3: [],
  harvest: [{ id: 'h-1', name: '鲜菇采收工', price: 3.5, unit: 'kg' }],
  drying: [],
  freshPack: [{ id: 'f-1', name: '包装工', price: 0.8, unit: '袋' }],
};
const injected = mod.ensureFreshPackPackagePosition(oldPrices);
assert('A4', '老配置无「鲜菇包装」时幂等注入',
  (injected.prices.freshPack || []).some((p) => p.name === '鲜菇包装' && p.unit === '件'),
  `实际 ${JSON.stringify(injected.prices.freshPack)}`);
assertEq('A5', '注入返回 changed=true（首次）', injected.changed, true);
assertEq('A6', '重复注入幂等（changed=false，不重复添加）',
  (() => {
    const again = mod.ensureFreshPackPackagePosition(injected.prices);
    return [again.changed, again.prices.freshPack.filter((p) => p.name === '鲜菇包装').length];
  })(),
  [false, 1]);

// 取价：读取刚注入配置的单价
const withPrice = {
  ...injected.prices,
  freshPack: [
    ...injected.prices.freshPack.filter((p) => p.name !== '鲜菇包装'),
    { id: 'f-pack-1', name: '鲜菇包装', price: 0.6, unit: '件' },
  ],
};
assertEq('A7', '取「鲜菇包装」岗位单价（元/件）', mod.getFreshPackPiecePrice(withPrice), 0.6);
assertEq('A8', '未配置该岗位时单价为 0（不报错）', mod.getFreshPackPiecePrice({ freshPack: [] }), 0);

// loadPositionPrices：模拟老用户已存配置，仍能补出岗位
memStore.clear();
mod.savePositionPrices(oldPrices);
const loaded = mod.loadPositionPrices();
assert('A9', 'loadPositionPrices 对已存配置也会补出「鲜菇包装」',
  (loaded.freshPack || []).some((p) => p.name === '鲜菇包装'),
  `实际 ${JSON.stringify(loaded.freshPack)}`);
assert('A10', '同时仍保留「移库转运」内置岗位',
  (loaded.freshPack || []).some((p) => p.name === '移库转运'),
  '移库转运丢失');

// ============ B. 工资口径：共享件数按「计入人数」均分 ============
const P = 3.5;      // 元/kg
const PACK = 0.6;   // 元/件

/**
 * 2026-10-20 适配：鲜菇采收已改为**多岗位模型**（calcHarvestGroupWageDetail），
 * recalcHarvestWages 必须通过第 4 参 ctx 传入岗位单价表与启用岗位，否则无岗位可算 → 工资全 0。
 */
const PRICES = [
  { id: 'h-main', name: '鲜菇采收', price: P, unit: 'kg' },
  { id: 'h-pack', name: '鲜菇包装', price: PACK, unit: '件' },
];
const ENABLED = ['鲜菇采收', '鲜菇包装'];
const ctx = { prices: PRICES, enabledPositions: ENABLED };
/** 默认带 ctx 调用；packPrice 传 0 时用「包装价为 0」的岗位表，模拟未配置包装单价 */
const recalc = (rows, packPrice = PACK) =>
  packPrice > 0
    ? mod.recalcHarvestWages(rows, P, packPrice, ctx)
    : mod.recalcHarvestWages(rows, P, 0, {
        prices: [
          { id: 'h-main', name: '鲜菇采收', price: P, unit: 'kg' },
          { id: 'h-pack', name: '鲜菇包装', price: 0, unit: '件' },
        ],
        enabledPositions: ENABLED,
      });

// B1：3 人都计入 → 每人各得 总件数/3 的包装工资
{
  const rows = [
    mk('a', { batchPrimaryTotalYield: 300, freshPackPieces: 30, freshPackAffectsWage: true }),
    mk('b', { freshPackPieces: 30, freshPackAffectsWage: true }),
    mk('c', { freshPackPieces: 30, freshPackAffectsWage: true }),
  ];
  const m = recalc(rows);
  // 批次一：300*3.5/3 = 350；包装：30*0.6/3 = 6
  assertEq('B1', '3 人全计入：每人 = 批次一 350 + 包装 6', [m.get('a'), m.get('b'), m.get('c')], [356, 356, 356]);
}

// B2：1 人取消「影响个人工资」→ 只有 2 人分摊，且第三人不拿包装钱
{
  const rows = [
    mk('a', { batchPrimaryTotalYield: 300, freshPackPieces: 30, freshPackAffectsWage: true }),
    mk('b', { freshPackPieces: 30, freshPackAffectsWage: true }),
    mk('c', { freshPackPieces: 30, freshPackAffectsWage: false }),
  ];
  const m = recalc(rows);
  // 包装：30*0.6/2 = 9
  assertEq('B2', '剔除 1 人后：其余 2 人各得 9，被剔除者只有批次工资',
    [m.get('a'), m.get('b'), m.get('c')], [359, 359, 350]);
}

// B3：提前下班（isOnLeave）的人不拿批次二，但仍可按开关拿包装工资
{
  const rows = [
    mk('a', { batchPrimaryTotalYield: 300, batchSecondaryTotalYield: 60, freshPackPieces: 30, freshPackAffectsWage: true }),
    mk('b', { isOnLeave: true, freshPackPieces: 30, freshPackAffectsWage: true }),
  ];
  const m = recalc(rows);
  // a：300*3.5/2=525 + 60*3.5/1=210 + 30*0.6/2=9 → 744
  // b：525 + 0 + 9 → 534
  assertEq('B3', '提前下班者不参与批次二，但勾选后仍参与包装均分', [m.get('a'), m.get('b')], [744, 534]);
}

// B4：件数为 0 / 未填 → 无包装工资（不影响原工资）
{
  const rows = [
    mk('a', { batchPrimaryTotalYield: 300, freshPackPieces: 0, freshPackAffectsWage: true }),
    mk('b', { freshPackAffectsWage: true }),
  ];
  const m = recalc(rows);
  assertEq('B4', '件数为 0 时不产生包装工资', [m.get('a'), m.get('b')], [525, 525]);
}

// B5：不传 packPrice 时行为与旧版一致（向后兼容）
{
  const rows = [
    mk('a', { batchPrimaryTotalYield: 300, freshPackPieces: 30, freshPackAffectsWage: true }),
    mk('b', { freshPackPieces: 30, freshPackAffectsWage: true }),
  ];
  const m = recalc(rows, 0);
  assertEq('B5', '未传包装单价时沿用旧口径（不加包装工资）', [m.get('a'), m.get('b')], [525, 525]);
}

// B6：小数件数按整数处理（UI 只允许整数，函数层再兜一次底）
{
  const rows = [mk('a', { freshPackPieces: 12.7, freshPackAffectsWage: true })];
  const m = recalc(rows);
  // floor(12.7)=12 → 12*0.6 = 7.2
  assertEq('B6', '小数件数向下取整后再核算', m.get('a'), 7.2);
}

// B7：全部取消勾选 → 无人分摊，包装工资为 0（不会除零）
{
  const rows = [
    mk('a', { freshPackPieces: 30, freshPackAffectsWage: false }),
    mk('b', { freshPackPieces: 30, freshPackAffectsWage: false }),
  ];
  const m = recalc(rows);
  assertEq('B7', '全员取消勾选时包装工资为 0（不除零、不报错）', [m.get('a'), m.get('b')], [0, 0]);
}

// B8：未设置 freshPackAffectsWage（老数据）视为计入
{
  const rows = [
    mk('a', { batchPrimaryTotalYield: 100, freshPackPieces: 10 }),
    mk('b', { freshPackPieces: 10 }),
  ];
  const m = recalc(rows);
  // 100*3.5/2=175 + 10*0.6/2=3
  assertEq('B8', '老数据（无该字段）默认计入包装工资', [m.get('a'), m.get('b')], [178, 178]);
}

// ============ C. 源码落盘核验 ============
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const dataFile = read('src/data/stagePiecework.ts');
const tableFile = read('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');

assert('C1', 'IHarvestRecord 新增 freshPackPieces / freshPackAffectsWage 可选字段',
  /freshPackPieces\?: number;/.test(dataFile) && /freshPackAffectsWage\?: boolean;/.test(dataFile),
  '字段缺失');
assert('C2', 'recalcHarvestWages 支持 packPrice，且包装工资按「计入人数」均分',
  /packPrice: number = 0/.test(dataFile) &&
    /packAffectRows = rows\.filter\(r => r\.freshPackAffectsWage !== false\)/.test(dataFile) &&
    /const M = Math\.max\(1, packAffectRows\.length\)/.test(dataFile) &&
    /packPieces \/ M/.test(dataFile),
  '计算口径未落盘');
assert('C3', 'loadPositionPrices 串联注入「鲜菇包装」岗位',
  /ensureFreshPackPackagePosition\(ensureFreshPackBuiltinPosition\(base\)\.prices\)/.test(dataFile),
  '未在加载链路注入');
assert('C4', '表格新增「鲜菇包装(件)」与「影响个人工资」两列',
  /鲜菇包装\(件\)/.test(tableFile) && /影响个人工资/.test(tableFile),
  '表头缺失');
assert('C5', '件数为组级输入并调用 setFreshPackPieces（组内同步）',
  /const setFreshPackPieces = useCallback/.test(tableFile) &&
    /applyPatchToGroup\(groupId, \(\) => \(\{ freshPackPieces: v \}\)\)/.test(tableFile),
  '组级同步缺失');
assert('C6', '行级开关写入 freshPackAffectsWage',
  /updateField\(r\.id, \{ freshPackAffectsWage: !!v \}\)/.test(tableFile),
  '行级开关未接线');
// 2026-10-20 适配：鲜菇采收改为多岗位模型后，工资计算改走 calcHarvestGroupWageDetail，
// 两处调用都必须带上岗位单价表（否则多岗位无法计价）与 packPrice。
assert('C7', '工资计算调用均传入岗位单价表与包月包装单价（多岗位模型）',
  (tableFile.match(/calcHarvestGroupWageDetail\(/g) || []).length >= 2 &&
    /calcHarvestGroupWageDetail\(groupRows, pricePerKg, \{[\s\S]{0,300}?packPrice/.test(tableFile) &&
    /calcHarvestGroupWageDetail\(rows, pricePerKg, \{[\s\S]{0,300}?packPrice/.test(tableFile),
  `实际 ${(tableFile.match(/calcHarvestGroupWageDetail\(/g) || []).length} 处调用`);
// 注意：仓库文件可能是 CRLF，跨行断言统一用 \s* 而不是 \n\s*
assert('C8', '三处新行构造都补了默认值',
  (tableFile.match(/freshPackPieces: 0,\s*freshPackAffectsWage: true,/g) || []).length === 3,
  `实际 ${(tableFile.match(/freshPackPieces: 0,\s*freshPackAffectsWage: true,/g) || []).length} 处`);
assert('C9', '导出明细包含鲜菇包装两列',
  /'鲜菇包装\(件\)', '包装影响个人工资'/.test(tableFile),
  '导出未带新列');
// 2026-10-20：列数随「动态岗位列 + 鲜菇包装两列」变化，colSpan 改为表达式拼接
assert('C10', '组小计 colSpan 已随动态岗位列数调整',
  /const dynamicColSpan = extraPositions\.length \+ \(showPackCol \? 2 : 0\)/.test(tableFile) &&
    /colSpan=\{6 \+ dynamicColSpan\}/.test(tableFile),
  'colSpan 未同步');

// ============ 汇总 ============
const passed = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
console.log('');
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id}  ${r.name}${r.pass ? '' : ` —— ${r.detail}`}`);
}
console.log('');
console.log(`通过 ${passed}/${results.length}`);
if (failed.length > 0) {
  console.log('失败项：' + failed.map((f) => f.id).join(', '));
  process.exitCode = 1;
}
