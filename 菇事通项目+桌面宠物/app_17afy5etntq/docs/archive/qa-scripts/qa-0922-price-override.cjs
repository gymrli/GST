/**
 * QA 脚本（2026-09-22）— 行级单价覆盖 + 烘干默认产量异常组扣除
 *
 * 运行方式：node docs/qa-0922-price-override.cjs
 *
 * 测试内容：
 *   A. 动态（esbuild 现打包 src/data/stagePiecework.ts，即刻使用真实实现）：
 *      A1. isValidOverridePrice 类型守卫（undefined/null/负数/NaN 拒绝；0 与正数接受）
 *      A2. calcDailyWage — 默认用岗位配置单价；overridePrice 生效；非法 override 回退默认；
 *          override=0 合法（工资为 0）
 *      A3. calcHardShareWage（元/架硬共享）— overridePrice 替代岗位单价后再均分
 *      A4. calcFrontRowWage — 普通岗位 override 生效；一岗多人岗位 override 被忽略（仍用岗位单价）
 *      A5. IHarvestGroup.isException — localStorage 往返持久化（saveHarvestGroups→loadHarvestGroups）
 *   B. 静态源码级断言（字符串断言，锁定关键实现点）：
 *      B1. stagePiecework.ts — IStagePieceworkRecord.unitPrice 字段、IHarvestGroup.isException 字段、
 *          calcPositionModeWage 不接收 overridePrice（一岗多人不受行级覆盖影响）
 *      B2. StagePieceworkTable.tsx — rowPriceOverride（一岗多人返回 undefined）、重算路径全接线、
 *          PieceworkRow onPriceOverride UI 接线（仅在普通岗位分支）、恢复默认按钮、
 *          烘干异常组扣除（Math.max(0, ...) 不扣负）、「已扣除未进行烘干的产量」提示、
 *          烘干默认产量联动仅对 kg 岗位生效
 *      B3. HarvestPieceworkTable.tsx — 组别配置对话框 isException 勾选开关、组卡片「异常组」徽章
 */
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUTDIR = path.join(__dirname, '.qa-0922-price-tmp');
if (!fs.existsSync(OUTDIR)) fs.mkdirSync(OUTDIR, { recursive: true });

let passed = 0, failed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push({ name, detail }); console.log(`  FAIL  ${name}\n        -> ${detail}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);

// localStorage shim（Node 环境无 localStorage，A5 需要）
const memStore = new Map();
global.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => { memStore.set(k, String(v)); },
  removeItem: (k) => { memStore.delete(k); },
  clear: () => memStore.clear(),
};

function bundleSrc(entry, outName) {
  esbuild.buildSync({
    entryPoints: [entry],
    outfile: path.join(OUTDIR, outName),
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'es2020',
    alias: { '@': SRC },
    logLevel: 'silent',
  });
  delete require.cache[path.join(OUTDIR, outName)];
  return require(path.join(OUTDIR, outName));
}

const sp = bundleSrc(path.join(SRC, 'data/stagePiecework.ts'), 'stagePiecework.cjs');

// ==================== A1: isValidOverridePrice ====================
section('A1. isValidOverridePrice 类型守卫');
check('undefined 拒绝（使用默认单价）', sp.isValidOverridePrice(undefined) === false);
check('null 拒绝', sp.isValidOverridePrice(null) === false);
check('负数拒绝', sp.isValidOverridePrice(-0.01) === false);
check('NaN 拒绝', sp.isValidOverridePrice(NaN) === false);
check('Infinity 拒绝', sp.isValidOverridePrice(Infinity) === false);
check('0 接受（显式 0 单价合法）', sp.isValidOverridePrice(0) === true);
check('正数接受', sp.isValidOverridePrice(0.85) === true);

// ==================== A2: calcDailyWage 行级覆盖 ====================
section('A2. calcDailyWage — 默认/覆盖/回退');
const prices = {
  phase1: [], phase2: [], phase3: [],
  harvest: [],
  drying: [
    { id: 'p1', name: '烘干包装工', price: 0.5, unit: 'kg' },
    { id: 'p2', name: '挑选工', price: 0.3, unit: 'kg' },
  ],
  freshPack: [],
};
check('默认：用岗位配置单价 0.5（100kg → 50 元）',
  sp.calcDailyWage(100, '烘干包装工', 'drying', prices, 'kg') === 50);
check('覆盖 0.8：100kg → 80 元',
  sp.calcDailyWage(100, '烘干包装工', 'drying', prices, 'kg', 0.8) === 80);
check('覆盖 0：工资为 0（显式改 0 合法）',
  sp.calcDailyWage(100, '烘干包装工', 'drying', prices, 'kg', 0) === 0);
check('非法覆盖 -1：回退岗位默认单价（50 元）',
  sp.calcDailyWage(100, '烘干包装工', 'drying', prices, 'kg', -1) === 50);
check('非法覆盖 NaN：回退岗位默认单价（50 元）',
  sp.calcDailyWage(100, '烘干包装工', 'drying', prices, 'kg', NaN) === 50);
check('不同行互不影响（同岗位另一 override）',
  sp.calcDailyWage(100, '烘干包装工', 'drying', prices, 'kg', 1.2) === 120);

// ==================== A3: calcHardShareWage 硬共享（共享产量、不共享单价） ====================
section('A3. calcHardShareWage（元/架）— 共享产量 × 单价（单价可按行覆盖）');
const sharePrices = {
  phase1: [], phase2: [], phase3: [],
  harvest: [],
  drying: [],
  freshPack: [
    { id: 'f1', name: '上架工', price: 10, unit: '架' },
  ],
};
check('默认：共享产量 10 架 ÷ 2 人 × 10 元/架 = 50 元（单价不变）',
  sp.calcHardShareWage({ quantity: 10, positionName: '上架工', stageKey: 'freshPack', prices: sharePrices, attendCount: 2 }) === 50);
check('覆盖 20 元/架：共享产量 10 ÷ 2 × 20 = 100 元（单价按行修改生效）',
  sp.calcHardShareWage({ quantity: 10, positionName: '上架工', stageKey: 'freshPack', prices: sharePrices, attendCount: 2, overridePrice: 20 }) === 100);
check('非法覆盖：回退默认单价（50 元）',
  sp.calcHardShareWage({ quantity: 10, positionName: '上架工', stageKey: 'freshPack', prices: sharePrices, attendCount: 2, overridePrice: -5 }) === 50);
check('语义核对：共享产量口径（产量÷人数×单价）——3 人 10 架 × 7 元 = 23.33 元',
  sp.calcHardShareWage({ quantity: 10, positionName: '上架工', stageKey: 'freshPack', prices: sharePrices, attendCount: 3, overridePrice: 7 }) === 23.33);

// ==================== A4: calcFrontRowWage 前段透传 + 一岗多人豁免 ====================
section('A4. calcFrontRowWage — 普通岗位 override 生效 / 一岗多人忽略 override');
const frontPrices = {
  phase1: [
    { id: 'a1', name: '拌料工', price: 0.3, unit: '袋' },
    { id: 'a2', name: '装袋操作工', price: 90, unit: '袋', multiHeadcount: 3 },
  ],
  phase2: [], phase3: [], harvest: [], drying: [], freshPack: [],
};
check('普通岗位默认：0.3 × 100 = 30 元',
  sp.calcFrontRowWage({ quantity: 100, positionName: '拌料工', stageKey: 'phase1', prices: frontPrices, attendCount: 1 }) === 30);
check('普通岗位覆盖 0.5：0.5 × 100 = 50 元',
  sp.calcFrontRowWage({ quantity: 100, positionName: '拌料工', stageKey: 'phase1', prices: frontPrices, attendCount: 1, overridePrice: 0.5 }) === 50);
// 一岗多人 v2：单人单价 = 90 ÷ 3 人 = 30；工资 = 10 袋 × 30 = 300（总额守恒 900）
check('一岗多人默认：90 ÷ 3 人 × 10 袋 = 300 元',
  sp.calcFrontRowWage({ quantity: 10, positionName: '装袋操作工', stageKey: 'phase1', prices: frontPrices, attendCount: 3 }) === 300);
check('一岗多人 + override=999：仍 300 元（override 不生效）',
  sp.calcFrontRowWage({ quantity: 10, positionName: '装袋操作工', stageKey: 'phase1', prices: frontPrices, attendCount: 3, overridePrice: 999 }) === 300);

// ==================== A5: IHarvestGroup.isException 持久化往返 ====================
section('A5. IHarvestGroup.isException — localStorage 往返');
{
  const groups = sp.loadHarvestGroups();
  check('默认加载返回 12 组', Array.isArray(groups) && groups.length === 12);
  groups[0].isException = true;
  groups[1].isException = false;
  sp.saveHarvestGroups(groups);
  const reloaded = sp.loadHarvestGroups();
  check('isException=true 往返保留', reloaded[0].isException === true);
  check('isException=false 往返保留', reloaded[1].isException === false);
  check('未标记组 isException 为 undefined', reloaded[2].isException === undefined);
}

// ==================== B. 静态源码断言 ====================
const fStage = fs.readFileSync(path.join(SRC, 'data/stagePiecework.ts'), 'utf8');
const fTable = fs.readFileSync(path.join(SRC, 'pages/StageProductionPage/sections/StagePieceworkTable.tsx'), 'utf8');
const fHarvest = fs.readFileSync(path.join(SRC, 'pages/StageProductionPage/sections/HarvestPieceworkTable.tsx'), 'utf8');

section('B1. stagePiecework.ts — 字段与豁免');
check('IStagePieceworkRecord 定义 unitPrice?: number', /unitPrice\?:\s*number/.test(fStage));
check('IHarvestGroup 定义 isException?: boolean', /isException\?:\s*boolean/.test(fStage));
check('calcDailyWage 接收 overridePrice 参数', /export function calcDailyWage\([\s\S]{0,300}overridePrice\?: number/.test(fStage));
check('calcHardShareWage 接收 overridePrice 参数', /export function calcHardShareWage\(params: \{[\s\S]{0,500}overridePrice\?: number/.test(fStage));
check('calcFrontRowWage 接收 overridePrice 参数', /export function calcFrontRowWage\(params: \{[\s\S]{0,600}overridePrice\?: number/.test(fStage));
// 一岗多人豁免：calcPositionModeWage 的 params 中不得出现 overridePrice
{
  const fnMatch = fStage.match(/export function calcPositionModeWage\(params: \{([\s\S]*?)\}\): number/);
  check('calcPositionModeWage 不接收 overridePrice（一岗多人豁免）',
    !!fnMatch && !fnMatch[1].includes('overridePrice'),
    fnMatch ? 'params 中出现了 overridePrice' : '未匹配到函数签名');
}

section('B2. StagePieceworkTable.tsx — 接线与烘干扣除');
check('rowPriceOverride：一岗多人返回 undefined', /function rowPriceOverride[\s\S]{0,400}isMultiHeadcountPosition[\s\S]{0,200}return undefined/.test(fTable));
check('rowPriceOverride：普通岗位返回有效 unitPrice', /function rowPriceOverride[\s\S]{0,600}isValidOverridePrice\(r\.unitPrice\)/.test(fTable));
{
  const count = (fTable.match(/rowPriceOverride\(r, ?posCfg\)|rowPriceOverride\(r, ?stagePriceList\.find/g) || []).length;
  check(`工资重算路径全部接入行级覆盖（实际 ${count} 处 ≥ 6）`, count >= 6, `仅 ${count} 处`);
}
check('PieceworkRow 调用处传入 onPriceOverride', /onPriceOverride=\{handlePriceOverride\}/.test(fTable));
check('PieceworkRow props 接口含 onPriceOverride', /onPriceOverride: \(id: string, value: number \| null\) => void/.test(fTable));
{
  const wired = (fTable.match(/onCommit=\{v => onPriceOverride\(r\.id, v\)\}/g) || []).length;
  check(`普通/硬共享分支均接线 PriceOverrideCell（实际 ${wired} 处 ≥ 2）`, wired >= 2, `仅 ${wired} 处`);
}
check('PriceOverrideCell：点击就地编辑提交走 onCommit', /function PriceOverrideCell[\s\S]{0,2600}onCommit\(isNaN\(v\) \? null : v\)/.test(fTable));
check('PriceOverrideCell：Esc 取消不提交（skipCommitRef）', /function PriceOverrideCell[\s\S]{0,2600}skipCommitRef/.test(fTable));
check('0.3.11 版式还原：单价默认纯文本展示（常驻 Input 已移除）', !fTable.includes('value={effPrice}'));
check('提供「恢复默认单价」按钮（清除 override，≥2 处）', (fTable.match(/title="恢复默认单价"/g) || []).length >= 2 && /function PriceOverrideCell[\s\S]{0,2600}onCommit\(null\)/.test(fTable));
check('烘干异常组扣除：Math.max(0, ...) 不扣负', /Math\.max\(0, ?harvestDayTotalYield - dryingDeduction\)/.test(fTable));
check('「已扣除未进行烘干的产量」提示 badge', fTable.includes('已扣除未进行烘干的产量'));
check('扣除仅作用于烘干阶段（stageKey === \'drying\'）', /dryingDeduction = stageKey === 'drying'/.test(fTable));
check('一键应用默认产量：烘干阶段仅对 kg 单位岗位生效（非 kg 跳过）', /handleApplyDefaultToAll[\s\S]{0,1500}stageKey === 'drying'[\s\S]{0,300}posCfg\?\.unit !== 'kg'/.test(fTable));
{
  // 一岗多人：只读展示，不得包含单价编辑入口
  const multiBlock = fTable.match(/isMultiHeadcountPosition\(priceCfg\)\)[\s\S]{0,900}?return \(/);
  check('一岗多人分支为只读展示（无编辑 Input）', !!multiBlock && !multiBlock[0].includes('onPriceOverride'));
  // 硬共享分支（2026-09-22 口径）：单价可编辑 + 共享产量说明（窗口取到下一分支注释为止）
  const hardBlock2 = fTable.match(/isHardSharePosition\(priceCfg\)\)[\s\S]*?(?=\/\/ 普通岗位)/);
  check('硬共享分支单价可编辑（onPriceOverride Input）', !!hardBlock2 && hardBlock2[0].includes('onPriceOverride(r.id'));
  check('硬共享分支保留「共」徽章', !!hardBlock2 && />\s*共\s*<\/span>/.test(hardBlock2[0]));
  check('硬共享悬浮说明为「共享产量，不共享单价」口径', fTable.includes('共享产量，不共享单价'));
}

section('B3. HarvestPieceworkTable.tsx — 异常组配置入口');
check('组别配置对话框绑定 group.isException 勾选', /checked=\{!!group\.isException\}/.test(fHarvest));
check('勾选写入 editGroups（...g, isException: v === true）', /\.\.\.g, ?isException: v === true/.test(fHarvest));
check('组卡片头部「异常组」徽章', fHarvest.includes('异常组'));
check('说明文案含「鲜菇零售/赠送等」', fHarvest.includes('鲜菇零售/赠送等'));

// ==================== 汇总 ====================
console.log(`\n========== 结果：${passed} PASS / ${failed} FAIL ==========`);
if (failed > 0) {
  console.log('失败项：');
  failures.forEach(f => console.log(`  - ${f.name}: ${f.detail}`));
  process.exit(1);
}
