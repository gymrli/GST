/**
 * QA 独立验证脚本：React #185 无限更新环修复回归验证（2026-09-21，task #19，严过关）
 *
 * 被验证实现：
 *   src/pages/StageProductionPage/StageProductionPage.tsx L139-158 的 setCommonRecords /
 *   setHarvestRecords 包装器新增「更新器返回原引用 → return prev 顶层 bail out」。
 *   背景：Effect B（StagePieceworkTable.tsx L313-317，deps 含 recordsByDate）+ 包装器无条件
 *   新数组 → 后段烘干包装/鲜菇包装切日期触发 React #185 无限循环。
 *
 * 断言矩阵：
 *   断言A（环阻断）：镜像修复后 setCommonRecords / setHarvestRecords 包装逻辑——
 *     更新器返回原引用 → 输出 === prev（顶层引用不变）；返回新数组 → 新数组且对方部分保留。
 *   断言B（环收敛模拟）：模拟完整触发链 records → commonRecords(filter) → recordsByDate(Map)
 *     → Effect B → setCommonRecords(recalcBackDayRows)，循环至多 50 轮，断言第 2 轮起顶层
 *     引用稳定不再变化（环断）；并用「未修复旧包装器」做反证（引用永不收敛，证明测试有效）。
 *   断言C（功能不回归）：drying 当日行 wage 落后于单价 → 更新器产出新数组、工资被重算
 *     （沿用 docs/qa-0920-backstage-recalc-verify.cjs 用例口径，esbuild 打包真实 stagePiecework.ts）。
 *   断言D（harvest 保全）：harvest 记录在 common 更新路径中始终原样保留（引用与内容）。
 *
 * 打包（脚本内自动执行）：
 *   npx esbuild src/data/stagePiecework.ts --bundle --format=cjs --platform=node \
 *     --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa_react185_stagePiecework.cjs
 * 运行：node docs/qa-0921-react185-loop-verify.cjs   退出码 0=全过 / 1=有失败
 */
'use strict';
const path = require('path');
const assert = require('assert');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');

// ---- 打包真实实现（工资计算真源 stagePiecework.ts）----
const bundleOut = path.join(WB, 'qa_react185_stagePiecework.cjs');
execSync(
  `npx esbuild src/data/stagePiecework.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile="${bundleOut}"`,
  { cwd: ROOT, stdio: 'inherit' },
);
// localStorage 桩（userScopedStorage 在函数内访问 localStorage）
const __ls = {};
global.localStorage = {
  getItem: (k) => (k in __ls ? __ls[k] : null),
  setItem: (k, v) => { __ls[k] = String(v); },
  removeItem: (k) => { delete __ls[k]; },
  clear: () => { for (const k of Object.keys(__ls)) delete __ls[k]; },
};
const sp = require(bundleOut);
const {
  calcDailyWage,
  calcPositionModeWage,
  isMultiHeadcountPosition,
} = sp;

// ====================================================================
// 镜像复刻 StageProductionPage.tsx L139-158 修复后的两个包装器
// ====================================================================
/** 修复后 setCommonRecords 的纯逻辑镜像（L139-148） */
function fixedSetCommonRecords(prev, updater) {
  const common = prev.filter((r) => r.stageKey !== 'harvest');
  const harvest = prev.filter((r) => r.stageKey === 'harvest');
  const nextCommon = typeof updater === 'function' ? updater(common) : updater;
  if (nextCommon === common) return prev; // 引用相等 bail out（修复点，L144）
  return [...nextCommon, ...harvest];
}
/** 修复后 setHarvestRecords 的纯逻辑镜像（L149-158） */
function fixedSetHarvestRecords(prev, updater) {
  const common = prev.filter((r) => r.stageKey !== 'harvest');
  const harvest = prev.filter((r) => r.stageKey === 'harvest');
  const nextHarvest = typeof updater === 'function' ? updater(harvest) : updater;
  if (nextHarvest === harvest) return prev; // 引用相等 bail out（修复点，L154）
  return [...common, ...nextHarvest];
}
/** 修复前旧包装器（无条件新数组）——仅作断言B反证对照 */
function buggySetCommonRecords(prev, updater) {
  const common = prev.filter((r) => r.stageKey !== 'harvest');
  const harvest = prev.filter((r) => r.stageKey === 'harvest');
  const nextCommon = typeof updater === 'function' ? updater(common) : updater;
  return [...nextCommon, ...harvest]; // 无 bail out → 每次必产新引用
}

// ====================================================================
// 镜像复刻 recalcBackDayRows（StagePieceworkTable.tsx 后段当日重算，幂等口径，
// 与 docs/qa-0920-backstage-recalc-verify.cjs 镜像一致）
// ====================================================================
function mirrorRecalcBackDayRows(prev, ctx) {
  const { stageKey, year, month, day, wageCalcMode, wageFormula, prices } = ctx;
  const attend = new Map();
  for (const r of prev) {
    if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day || r.isOnLeave) continue;
    attend.set(r.position, (attend.get(r.position) || 0) + 1);
  }
  const stagePriceList = prices[stageKey] || [];
  let changed = false;
  const next = prev.map((r) => {
    if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day) return r;
    let wage = 0;
    if (!r.isOnLeave) {
      const posCfg = stagePriceList.find((p) => p.name === r.position);
      if (wageCalcMode === 'position' && isMultiHeadcountPosition(posCfg)) {
        wage = calcPositionModeWage({
          quantity: r.quantity, positionName: r.position, stageKey, prices,
          recordUnit: r.unit, attendCount: attend.get(r.position) || 0, formula: wageFormula,
        });
      } else {
        wage = calcDailyWage(r.quantity, r.position, stageKey, prices, r.unit);
      }
    }
    wage = Number(wage.toFixed(2));
    if (Math.abs(wage - r.dailyWage) > 0.004) {
      changed = true;
      return { ...r, dailyWage: wage };
    }
    return r;
  });
  return changed ? next : prev; // 无变化返回 prev 原引用（幂等，#185 修复依赖此语义）
}

// ---- 测试框架 ----
const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); }
  catch (e) { results.push({ name, pass: false, err: e.message }); }
}

// ---- 测试数据工厂 ----
const Y = 2026, M = 9, D = 21;
const mkRecord = (o) => Object.assign({
  id: `sp-${Math.random().toString(36).slice(2, 10)}`,
  stageKey: 'drying',
  year: Y, month: M, day: D,
  seq: 1,
  name: '',
  position: '烘干工',
  quantity: 0,
  unit: 'kg',
  dailyWage: 0,
  isOnLeave: false,
  isSubstitute: false,
}, o);
const mkHarvest = (o) => Object.assign({
  id: `hv-${Math.random().toString(36).slice(2, 10)}`,
  stageKey: 'harvest',
  year: Y, month: M, day: D,
  groupId: 'g1',
  name: '采菇工',
  quantity: 30,
  unit: 'kg',
  dailyWage: 45,
  isOnLeave: false,
}, o);
const mkPrices = (dryerPrice) => ({
  drying: [
    { id: 'd-1', name: '烘干工', price: dryerPrice, unit: 'kg', multiHeadcount: 2 },
    { id: 'd-2', name: '包装工', price: 1.0, unit: '袋' },
  ],
  freshPack: [
    { id: 'f-1', name: '包装工', price: 0.8, unit: '袋' },
  ],
});
const ctxFor = (wageCalcMode, prices, wageFormula = 'v2') => ({
  stageKey: 'drying', year: Y, month: M, day: D, wageCalcMode, wageFormula, prices,
});

// ====================================================================
// 断言A：环阻断——更新器返回原引用 → 顶层 return prev
// ====================================================================
console.log('=== 断言A：环阻断（包装器顶层 bail out） ===');
check('A1 setCommonRecords：更新器返回原引用 → 输出 === prev（顶层引用不变）', () => {
  const h1 = mkHarvest({ id: 'h1' });
  const c1 = mkRecord({ id: 'c1', dailyWage: 150 });
  const prev = [c1, h1];
  const out = fixedSetCommonRecords(prev, (common) => common); // 幂等更新器：返回原引用
  assert.strictEqual(out, prev, '更新器返回原引用时必须 return prev（bail out），不应产生新数组');
});
check('A2 setCommonRecords：更新器返回新数组 → 输出新数组，harvest 部分保留', () => {
  const h1 = mkHarvest({ id: 'h1' });
  const c1 = mkRecord({ id: 'c1', dailyWage: 150 });
  const prev = [c1, h1];
  const edited = [{ ...c1, dailyWage: 200 }];
  const out = fixedSetCommonRecords(prev, () => edited);
  assert.notStrictEqual(out, prev, '真变化路径应产出新数组');
  assert.deepStrictEqual(out, [...edited, h1], '结构应为 [...nextCommon, ...harvest]');
  assert.strictEqual(out[out.length - 1], h1, 'harvest 行应原对象保留');
});
check('A3 setCommonRecords：非函数直传数组（值路径）正确合并', () => {
  const h1 = mkHarvest({ id: 'h1' });
  const c1 = mkRecord({ id: 'c1' });
  const prev = [c1, h1];
  // 值路径（非函数 updater）：新数组值 → 合并 harvest；行数与内容正确
  const outNew = fixedSetCommonRecords(prev, [{ ...c1, quantity: 9 }]);
  assert.strictEqual(outNew.length, 2, '直传新数组应合并 harvest');
  assert.strictEqual(outNew[0].quantity, 9, '新数组行生效');
  assert.strictEqual(outNew[1], h1, 'harvest 行原对象保留');
  // 语义对照：值路径下内容相同但引用不同（外部无法拿到内部 filter 引用）不 bail out，
  // 产出内容一致的新数组——与 React 同引用 setState 语义一致，非 Bug
  const outDiffRef = fixedSetCommonRecords(prev, [c1]);
  assert.notStrictEqual(outDiffRef, prev, '值路径引用不同即不 bail out（React 语义）');
  assert.deepStrictEqual(outDiffRef, prev, '但内容应与 prev 一致');
});
check('A4 setHarvestRecords：更新器返回原引用 → 输出 === prev（第二个包装器同样修复）', () => {
  const h1 = mkHarvest({ id: 'h1' });
  const c1 = mkRecord({ id: 'c1' });
  const prev = [c1, h1];
  const out = fixedSetHarvestRecords(prev, (harvest) => harvest);
  assert.strictEqual(out, prev, 'setHarvestRecords 更新器返回原引用时必须 return prev');
  const out2 = fixedSetHarvestRecords(prev, () => [{ ...h1, quantity: 99 }]);
  assert.notStrictEqual(out2, prev, '真变化路径应产出新数组');
  assert.strictEqual(out2[0], c1, 'harvest 更新路径中 common 行应原对象保留');
});

// ====================================================================
// 断言B：环收敛模拟——完整触发链 ≤50 轮，第 2 轮起顶层引用稳定
// ====================================================================
console.log('\n=== 断言B：环收敛模拟（Effect B 触发链） ===');
/**
 * 模拟 React 渲染循环：
 *   records(全量) --useMemo--> commonRecords(filter) --useMemo--> recordsByDate(Map)
 *   --deps 变化触发 Effect B--> setRecords = 包装器(recalcBackDayRows)
 * memo 语义：records 引用未变 → 缓存命中 → recordsByDate 引用未变 → Effect 不触发（环断判据）。
 * 返回 { refs, effectFires }：refs 为每轮顶层 records 引用序列，effectFires 为 Effect B 触发次数。
 */
function simulateLoop(records0, wrapper, ctx, maxRounds = 50) {
  const refs = [records0];
  let effectFires = 0;
  let lastRecords = records0;
  let cachedCommon = null;
  let cachedByDate = null;
  for (let round = 1; round <= maxRounds; round++) {
    // useMemo(commonRecords, [records])
    if (lastRecords !== refs[refs.length - 2] || cachedCommon === null) {
      cachedCommon = lastRecords.filter((r) => r.stageKey !== 'harvest');
      // useMemo(recordsByDate, [records])
      const byDate = new Map();
      for (const r of lastRecords) {
        const k = `${r.year}-${r.month}-${r.day}`;
        if (!byDate.has(k)) byDate.set(k, []);
        byDate.get(k).push(r);
      }
      cachedByDate = byDate;
      // Effect B 触发（recordsByDate 引用变化）
      effectFires++;
      const next = wrapper(lastRecords, (common) => mirrorRecalcBackDayRows(common, ctx));
      refs.push(next);
      if (next === lastRecords) {
        // setState 同引用 bail out → 不触发重渲染，环终止
        break;
      }
      lastRecords = next;
    } else {
      // memo 全命中 → Effect 不触发 → 环已断（防御性兜底分支，正常应走上一支 break）
      break;
    }
  }
  return { refs, effectFires, converged: refs[refs.length - 1] === refs[refs.length - 2] };
}

const prices = mkPrices(1.5);
const ctx = ctxFor('position', prices, 'v2');
const mkInitialRecords = () => [
  // drying 当日行：脏值 999 → 首轮重算应修正为 200×1.5÷2=150
  mkRecord({ id: 'r1', name: '张三', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 }),
  mkRecord({ id: 'r2', name: '李四', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 }),
  mkRecord({ id: 'h1', stageKey: 'harvest', groupId: 'g1', name: '采菇工', quantity: 30, unit: 'kg', dailyWage: 45 }),
];

check('B1 修复后包装器：脏值收敛 ≤50 轮，第 2 轮起顶层引用稳定（环断）', () => {
  const { refs, effectFires, converged } = simulateLoop(mkInitialRecords(), fixedSetCommonRecords, ctx);
  assert.ok(converged, '触发链应在 50 轮内收敛');
  assert.ok(refs.length <= 50, `轮数应 ≤50，实际 ${refs.length}`);
  assert.ok(effectFires <= 3, `Effect B 触发次数应有限（≤3），实际 ${effectFires}`);
  // 第 1 轮有变化 → 新引用；第 2 轮幂等返回 prev → 顶层引用与第 1 轮输出一致
  assert.notStrictEqual(refs[1], refs[0], '第 1 轮应产出新引用（工资被重算）');
  assert.strictEqual(refs[2], refs[1], '第 2 轮起顶层引用必须稳定（bail out 生效，环断）');
  // 收敛后工资为正确值
  const finalCommon = refs[refs.length - 1].filter((r) => r.stageKey !== 'harvest');
  assert.strictEqual(finalCommon.find((r) => r.id === 'r1').dailyWage, 150);
  assert.strictEqual(finalCommon.find((r) => r.id === 'r2').dailyWage, 150);
});
check('B2 反证（未修复旧包装器）：50 轮内引用永不收敛——证明本测试能捕获 #185 回归', () => {
  const { refs, converged } = simulateLoop(mkInitialRecords(), buggySetCommonRecords, ctx, 50);
  assert.ok(!converged, '旧包装器（无 bail out）应永不收敛：每轮必产新引用');
  assert.strictEqual(refs.length, 51, '旧包装器应跑满 50 轮仍不停');
  // 每轮引用都不同（无限环特征）
  for (let i = 1; i < refs.length; i++) {
    assert.notStrictEqual(refs[i], refs[i - 1], `第 ${i} 轮旧包装器又产出了新引用（预期持续翻新）`);
  }
});
check('B3 修复后包装器：已收敛数据再入环 → 第 1 轮即 bail out（切日期场景幂等）', () => {
  // 先跑一轮收敛
  const first = simulateLoop(mkInitialRecords(), fixedSetCommonRecords, ctx);
  const settled = first.refs[first.refs.length - 1];
  // 模拟切日期后再次触发 Effect B（数据已正确，无任何变化）
  const again = simulateLoop(settled, fixedSetCommonRecords, ctx);
  assert.strictEqual(again.refs[1], again.refs[0], '数据已正确时首轮即应 bail out（顶层引用不变）');
  assert.strictEqual(again.effectFires, 1, '仅触发一次即终止，无二次渲染');
});

// ====================================================================
// 断言C：功能不回归——工资落后单价时仍被重算（真源打包函数交叉）
// ====================================================================
console.log('\n=== 断言C：功能不回归（重算路径不受 bail out 影响） ===');
check('C1 drying 当日行 wage 落后单价 → 经包装器更新后产出新数组、工资=产量×单价÷在岗人数', () => {
  const h1 = mkHarvest({ id: 'h1' });
  const prev = [
    mkRecord({ id: 'r1', name: '张三', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 }),
    mkRecord({ id: 'r2', name: '李四', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 }),
    h1,
  ];
  const out = fixedSetCommonRecords(prev, (common) => mirrorRecalcBackDayRows(common, ctx));
  assert.notStrictEqual(out, prev, '有真实重算变化时必须产出新数组（bail out 不应误伤功能）');
  const r1 = out.find((r) => r.id === 'r1');
  const r2 = out.find((r) => r.id === 'r2');
  assert.strictEqual(r1.dailyWage, 150, 'r1 应=200×1.5÷2=150（落后工资被重算）');
  assert.strictEqual(r2.dailyWage, 150, 'r2 应同步重算=150');
  // 与真源函数交叉验证（独立算术口径）
  assert.strictEqual(calcPositionModeWage({
    quantity: 200, positionName: '烘干工', stageKey: 'drying', prices, recordUnit: 'kg', attendCount: 2, formula: 'v2',
  }), 150);
  assert.strictEqual(calcDailyWage(100, '包装工', 'drying', prices, '袋'), 100);
});
check('C2 person 模式单价变更后重算随新单价（含调休行=0），harvest 不受牵连', () => {
  const prices2 = mkPrices(2.0);
  const ctx2 = ctxFor('person', prices2);
  const h1 = mkHarvest({ id: 'h1', dailyWage: 45 });
  const prev = [
    mkRecord({ id: 'p1', name: '张三', position: '烘干工', quantity: 100, unit: 'kg', dailyWage: 999 }),
    mkRecord({ id: 'p2', name: '王五', position: '烘干工', quantity: 0, unit: 'kg', dailyWage: 999, isOnLeave: true }),
    h1,
  ];
  const out = fixedSetCommonRecords(prev, (common) => mirrorRecalcBackDayRows(common, ctx2));
  assert.strictEqual(out.find((r) => r.id === 'p1').dailyWage, 200, 'person 模式应=100×2.0=200');
  assert.strictEqual(out.find((r) => r.id === 'p2').dailyWage, 0, '调休行应=0');
  assert.strictEqual(out.find((r) => r.id === 'h1'), h1, 'harvest 行原对象保留');
});

// ====================================================================
// 断言D：harvest 记录在 common 更新路径中始终原样保留
// ====================================================================
console.log('\n=== 断言D：harvest 保全 ===');
check('D1 common 重算路径：harvest 行引用与内容逐字段不变', () => {
  const h1 = mkHarvest({ id: 'h1', quantity: 30, dailyWage: 45, groupId: 'g1' });
  const h2 = mkHarvest({ id: 'h2', quantity: 20, dailyWage: 30, groupId: 'g2' });
  const snapshot = JSON.parse(JSON.stringify([h1, h2]));
  const prev = [
    mkRecord({ id: 'r1', name: '张三', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 }),
    h1, h2,
  ];
  const out = fixedSetCommonRecords(prev, (common) => mirrorRecalcBackDayRows(common, ctx));
  const outH = out.filter((r) => r.stageKey === 'harvest');
  assert.strictEqual(outH.length, 2, 'harvest 行数不变');
  assert.strictEqual(outH[0], h1, 'h1 引用不变');
  assert.strictEqual(outH[1], h2, 'h2 引用不变');
  assert.deepStrictEqual(outH.map((r) => ({ ...r })), snapshot, 'harvest 内容逐字段不变');
});
check('D2 bail out 路径：harvest 完全不被触碰（输出 === prev）', () => {
  const h1 = mkHarvest({ id: 'h1' });
  // 工资已正确的行：quantity=0 → 正确工资=0 → 无变化 → 更新器幂等返回原引用
  const prev = [mkRecord({ id: 'r1', dailyWage: 0 }), h1];
  const out = fixedSetCommonRecords(prev, (common) => mirrorRecalcBackDayRows(common, ctx));
  assert.strictEqual(out, prev, '无变化时 return prev，harvest 连同全量记录原样保留');
});
check('D3 多轮收敛后 harvest 仍为初始对象引用（环收敛不换 harvest）', () => {
  const h1 = mkHarvest({ id: 'h1', quantity: 30, dailyWage: 45 });
  const initial = mkInitialRecords();
  initial[2] = h1;
  const { refs, converged } = simulateLoop(initial, fixedSetCommonRecords, ctx);
  assert.ok(converged, '应收敛');
  const finalHarvest = refs[refs.length - 1].filter((r) => r.stageKey === 'harvest');
  assert.strictEqual(finalHarvest.length, 1);
  assert.strictEqual(finalHarvest[0], h1, '收敛后 harvest 行仍是初始对象引用');
  assert.strictEqual(finalHarvest[0].quantity, 30, 'harvest 内容不变');
});

// ====================================================================
// 汇总
// ====================================================================
const failed = results.filter((r) => !r.pass);
console.log(`\n========== QA 验证结果：${results.length - failed.length}/${results.length} 通过 ==========`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL  ${f.name}\n        ${f.err}`);
  process.exit(1);
}
console.log('IS_PASS: YES');
process.exit(0);
