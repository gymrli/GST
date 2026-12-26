/**
 * QA 独立验证脚本：后段即时重算 recalcBackDayRows 回归验证（2026-09-20，task #27，严过关）
 *
 * 被验证实现：src/pages/StageProductionPage/sections/StagePieceworkTable.tsx 新增的
 * recalcBackDayRows（后段 drying/freshPack 切日期/编辑后当日行工资即时重算，纯函数更新器）。
 * 该函数为 React useCallback 产物，无法直接 import——本脚本用 esbuild 打包工资计算真源
 * src/data/stagePiecework.ts（calcDailyWage / calcPositionModeWage / isMultiHeadcountPosition /
 * convertQuantity），按实现注释逐条镜像复刻 recalcBackDayRows 的重算口径，再与手工推算的
 * 期望值（独立算术，不引用实现）交叉断言。
 *
 * 镜像口径（与 StagePieceworkTable.tsx L206-243 一致）：
 *   1. 先从 prev 统计当日(本阶段)各岗位非调休出勤人数（含顶岗）；
 *   2. 仅当日行参与重算；调休行 → dailyWage = 0；
 *   3. wageCalcMode='position' 且岗位启用一岗多人 → calcPositionModeWage（v2：单价÷在岗人数）；
 *   4. 其余 → calcDailyWage（产量 × 岗位单价，含单位换算）；
 *   5. Number(w.toFixed(2))，与原值差 > 0.004 才更新；无变化返回 prev 原引用（幂等）。
 *
 * 打包（脚本内自动执行）：
 *   npx esbuild src/data/stagePiecework.ts --bundle --format=cjs --platform=node \
 *     --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa_backstage_stagePiecework.cjs
 * 运行：node docs/qa-0920-backstage-recalc-verify.cjs   退出码 0=全过 / 1=有失败
 */
'use strict';
const path = require('path');
const assert = require('assert');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');

// ---- 打包真实实现 ----
const bundleOut = path.join(WB, 'qa_backstage_stagePiecework.cjs');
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
  calcDailyWageWithLeave,
  isMultiHeadcountPosition,
  convertQuantity,
} = sp;

// ====================================================================
// 镜像复刻 recalcBackDayRows（StagePieceworkTable.tsx L206-243）
// ====================================================================
/**
 * @param {Array} prev 全量记录
 * @param {object} ctx { stageKey, year, month, day, wageCalcMode, wageFormula, prices }
 */
function mirrorRecalcBackDayRows(prev, ctx) {
  const { stageKey, year, month, day, wageCalcMode, wageFormula, prices } = ctx;
  // 1) 先统计当日各岗位非调休出勤人数（含顶岗）
  const attend = new Map();
  for (const r of prev) {
    if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day || r.isOnLeave) continue;
    attend.set(r.position, (attend.get(r.position) || 0) + 1);
  }
  const stagePriceList = prices[stageKey] || [];
  let changed = false;
  // 2) 仅当日行参与重算
  const next = prev.map((r) => {
    if (r.stageKey !== stageKey || r.year !== year || r.month !== month || r.day !== day) return r;
    let wage = 0;
    if (!r.isOnLeave) {
      const posCfg = stagePriceList.find((p) => p.name === r.position);
      if (wageCalcMode === 'position' && isMultiHeadcountPosition(posCfg)) {
        wage = calcPositionModeWage({
          quantity: r.quantity,
          positionName: r.position,
          stageKey,
          prices,
          recordUnit: r.unit,
          attendCount: attend.get(r.position) || 0,
          formula: wageFormula,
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
  return changed ? next : prev;
}

// ---- 测试框架 ----
const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); }
  catch (e) { results.push({ name, pass: false, err: e.message }); }
}

// ---- 测试数据工厂 ----
const Y = 2026, M = 9, D = 20;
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

/** 岗位单价配置（烘干包装计件 drying） */
const mkPrices = (dryerPrice) => ({
  drying: [
    { id: 'd-1', name: '烘干工', price: dryerPrice, unit: 'kg', multiHeadcount: 2 },
    { id: 'd-2', name: '包装工', price: 1.0, unit: '袋' },
  ],
  freshPack: [
    { id: 'f-1', name: '包装工', price: 0.8, unit: '袋' },
    { id: 'f-2', name: '质检工', price: 0.5, unit: '袋' },
  ],
});

// 通用上下文：后段 drying 当日
const ctxFor = (wageCalcMode, prices, wageFormula = 'v2') => ({
  stageKey: 'drying', year: Y, month: M, day: D,
  wageCalcMode, wageFormula, prices,
});

console.log('=== 真源函数冒烟（打包后的 stagePiecework.ts 真实实现） ===');
check('S1 calcDailyWage 基本口径：产量×单价、保留2位', () => {
  const prices = mkPrices(1.5);
  assert.strictEqual(calcDailyWage(100, '烘干工', 'drying', prices, 'kg'), 150);
  assert.strictEqual(calcDailyWage(50, '包装工', 'drying', prices, '袋'), 50);
  assert.strictEqual(calcDailyWage(33.335, '烘干工', 'drying', prices, 'kg'), 50.0); // 33.335*1.5=50.0025 → 50
});
check('S2 calcDailyWage 单位换算：框→袋 ×12；无定义换算透传', () => {
  const prices = mkPrices(1.5);
  assert.strictEqual(calcDailyWage(1, '包装工', 'drying', prices, '框'), 12); // 1框=12袋 × 1.0
  assert.strictEqual(convertQuantity(2, '框', '袋'), 24);
  assert.strictEqual(convertQuantity(5, '袋', 'kg'), 5); // 无定义换算 → 原值
});
check('S3 calcPositionModeWage v2：单价÷在岗人数；v1：单价×配置人数÷在岗人数； attend<=0 → 0', () => {
  const prices = mkPrices(1.5);
  const base = { quantity: 200, positionName: '烘干工', stageKey: 'drying', prices, recordUnit: 'kg' };
  assert.strictEqual(calcPositionModeWage({ ...base, attendCount: 2, formula: 'v2' }), 150);   // 200*1.5/2
  assert.strictEqual(calcPositionModeWage({ ...base, attendCount: 1, formula: 'v2' }), 300);   // 200*1.5/1
  assert.strictEqual(calcPositionModeWage({ ...base, attendCount: 2, formula: 'v1' }), 300);   // 200*1.5*2/2
  assert.strictEqual(calcPositionModeWage({ ...base, attendCount: 0, formula: 'v2' }), 0);
});
check('S4 isMultiHeadcountPosition：2~10 生效，未设置/1/11 不生效', () => {
  assert.strictEqual(isMultiHeadcountPosition({ id: 'x', name: 'a', price: 1, unit: '袋', multiHeadcount: 2 }), true);
  assert.strictEqual(isMultiHeadcountPosition({ id: 'x', name: 'a', price: 1, unit: '袋', multiHeadcount: 10 }), true);
  assert.strictEqual(isMultiHeadcountPosition({ id: 'x', name: 'a', price: 1, unit: '袋', multiHeadcount: 1 }), false);
  assert.strictEqual(isMultiHeadcountPosition({ id: 'x', name: 'a', price: 1, unit: '袋', multiHeadcount: 11 }), false);
  assert.strictEqual(isMultiHeadcountPosition({ id: 'x', name: 'a', price: 1, unit: '袋' }), false);
  assert.strictEqual(isMultiHeadcountPosition(undefined), false);
});
check('S5 calcDailyWageWithLeave：调休 → 0', () => {
  assert.strictEqual(calcDailyWageWithLeave(100, '烘干工', 'drying', mkPrices(1.5), true, 'kg'), 0);
  assert.strictEqual(calcDailyWageWithLeave(100, '烘干工', 'drying', mkPrices(1.5), false, 'kg'), 150);
});

// ====================================================================
// 用例1：person 模式，两行不同岗位，改单价配置后重算，工资随新单价
// ====================================================================
console.log('\n=== 用例1：person 模式改单价后重算生效 ===');
check('用例1 person 模式：改单价后重算，工资随新单价、未改岗位行不变、含框→袋换算', () => {
  const prices1 = mkPrices(1.5);
  const ctx1 = ctxFor('person', prices1);
  const rowA = mkRecord({ id: 'rA', name: '张三', position: '烘干工', quantity: 100, unit: 'kg', dailyWage: 999 }); // 预填脏值
  const rowB = mkRecord({ id: 'rB', name: '李四', position: '包装工', quantity: 50, unit: '袋', dailyWage: 999 });
  const rowC = mkRecord({ id: 'rC', name: '王五', position: '包装工', quantity: 1, unit: '框', dailyWage: 999 }); // 1框=12袋→12元

  const out1 = mirrorRecalcBackDayRows([rowA, rowB, rowC], ctx1);
  // 手工期望：烘干工 100kg×1.5=150；包装工 50袋×1.0=50；1框=12袋×1.0=12
  assert.strictEqual(out1.find((r) => r.id === 'rA').dailyWage, 150, 'rA 应=100×1.5=150');
  assert.strictEqual(out1.find((r) => r.id === 'rB').dailyWage, 50, 'rB 应=50×1.0=50');
  assert.strictEqual(out1.find((r) => r.id === 'rC').dailyWage, 12, 'rC 应=12袋×1.0=12');

  // 改单价配置：烘干工 1.5 → 2.0，重算
  const prices2 = mkPrices(2.0);
  const ctx2 = ctxFor('person', prices2);
  const out2 = mirrorRecalcBackDayRows(out1, ctx2);
  assert.strictEqual(out2.find((r) => r.id === 'rA').dailyWage, 200, 'rA 应随新单价=100×2.0=200');
  assert.strictEqual(out2.find((r) => r.id === 'rB').dailyWage, 50, 'rB 单价未变，应保持 50');
  assert.strictEqual(out2.find((r) => r.id === 'rC').dailyWage, 12, 'rC 单价未变，应保持 12');

  // 与真源函数交叉：新配置下 calcDailyWage 同输入结果一致
  assert.strictEqual(calcDailyWage(100, '烘干工', 'drying', prices2, 'kg'), 200);
  assert.strictEqual(calcDailyWage(50, '包装工', 'drying', prices2, '袋'), 50);
});

// ====================================================================
// 用例2：position 模式一岗多人（multiHeadcount=2），同岗3人含1调休
//   → 在岗人数=2，工资=产量×单价÷2（v2）
// ====================================================================
console.log('\n=== 用例2：position 模式一岗多人含调休，v2 分摊 ===');
check('用例2 在岗人数=2（调休不计），工资=200kg×1.5÷2=150/人，总额守恒=产量×单价', () => {
  const prices = mkPrices(1.5);
  const ctx = ctxFor('position', prices, 'v2');
  const rows = [
    mkRecord({ id: 'm1', name: '张三', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 }),
    mkRecord({ id: 'm2', name: '李四', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 }),
    mkRecord({ id: 'm3', name: '王五', position: '烘干工', quantity: 0, unit: 'kg', dailyWage: 999, isOnLeave: true }), // 调休
  ];
  // 镜像统计的在岗人数（非调休）= 2
  const attend = rows.filter((r) => r.stageKey === 'drying' && r.year === Y && r.month === M && r.day === D && !r.isOnLeave).length;
  assert.strictEqual(attend, 2, '在岗人数应为 2（调休行不计）');

  const out = mirrorRecalcBackDayRows(rows, ctx);
  // 手工期望（v2）：单人单价 = 1.5 ÷ 2 = 0.75/kg → 200×0.75 = 150
  assert.strictEqual(out.find((r) => r.id === 'm1').dailyWage, 150, 'm1 应=200×1.5÷2=150');
  assert.strictEqual(out.find((r) => r.id === 'm2').dailyWage, 150, 'm2 应=200×1.5÷2=150');
  assert.strictEqual(out.find((r) => r.id === 'm3').dailyWage, 0, 'm3 调休应=0');
  // v2 守恒：总工资 = 产量 × 岗位单价（与出勤人数无关）
  const total = out.filter((r) => !r.isOnLeave).reduce((s, r) => s + r.dailyWage, 0);
  assert.strictEqual(Number(total.toFixed(2)), 300, '总额应=200×1.5=300（守恒）');

  // 与真源函数交叉：calcPositionModeWage v2 同输入
  assert.strictEqual(calcPositionModeWage({
    quantity: 200, positionName: '烘干工', stageKey: 'drying', prices, recordUnit: 'kg', attendCount: 2, formula: 'v2',
  }), 150);
  // 反证：若误用 v1 公式则为 200×1.5×2÷2=300，与期望 150 不同（确认测试口径是 v2）
  assert.notStrictEqual(calcPositionModeWage({
    quantity: 200, positionName: '烘干工', stageKey: 'drying', prices, recordUnit: 'kg', attendCount: 2, formula: 'v1',
  }), 150);
});

// ====================================================================
// 用例3：调休行工资=0；删除行后在岗人数变化 → 其余行工资联动
// ====================================================================
console.log('\n=== 用例3：调休行=0、删行后分摊联动 ===');
check('用例3 调休行=0；删除一行出勤行后在岗 2→1，剩余行工资联动 150→300', () => {
  const prices = mkPrices(1.5);
  const ctx = ctxFor('position', prices, 'v2');
  const rows = [
    mkRecord({ id: 'm1', name: '张三', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 }),
    mkRecord({ id: 'm2', name: '李四', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 }),
    mkRecord({ id: 'm3', name: '王五', position: '烘干工', quantity: 0, unit: 'kg', isOnLeave: true, dailyWage: 0 }),
  ];
  const out1 = mirrorRecalcBackDayRows(rows, ctx);
  assert.strictEqual(out1.find((r) => r.id === 'm3').dailyWage, 0, '调休行应=0');

  // 删除 m2（李四，出勤行）→ 模拟 handleDeleteRow：filter 后重算
  const afterDel = out1.filter((r) => r.id !== 'm2');
  const out2 = mirrorRecalcBackDayRows(afterDel, ctx);
  // 手工期望：在岗人数 2→1 → 单人单价 = 1.5÷1 = 1.5/kg → 张三 = 200×1.5 = 300
  assert.strictEqual(out2.find((r) => r.id === 'm1').dailyWage, 300, 'm1 删行后应=200×1.5÷1=300');
  assert.strictEqual(out2.find((r) => r.id === 'm3').dailyWage, 0, 'm3 调休仍=0');
  assert.strictEqual(out2.length, 2, '删除后应只剩 2 行');
  // 与真源函数交叉：attendCount=1 的 v2
  assert.strictEqual(calcPositionModeWage({
    quantity: 200, positionName: '烘干工', stageKey: 'drying', prices, recordUnit: 'kg', attendCount: 1, formula: 'v2',
  }), 300);

  // 反向联动：给 m3 取消调休（模拟 handleUpdateRecord isOnLeave=false）→ 在岗 1→2 → 张三回落 300→150
  const out3 = mirrorRecalcBackDayRows(out2.map((r) => (r.id === 'm3'
    ? { ...r, isOnLeave: false, quantity: 200 }
    : r)), ctx);
  assert.strictEqual(out3.find((r) => r.id === 'm1').dailyWage, 150, '取消调休后在岗=2，m1 应回落至 150');
  assert.strictEqual(out3.find((r) => r.id === 'm3').dailyWage, 150, 'm3 取消调休后应=150');
});

// ====================================================================
// 用例4：幂等——连续两次重算，第二次返回原引用/无变化
// ====================================================================
console.log('\n=== 用例4：幂等（二次重算无变化/返回原引用） ===');
check('用例4 幂等：首次重算收敛后，二次重算返回 prev 原引用（===）；脏值输入二次收敛', () => {
  const prices = mkPrices(1.5);
  const ctx = ctxFor('position', prices, 'v2');
  const rows = [
    mkRecord({ id: 'i1', name: '张三', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 150 }),
    mkRecord({ id: 'i2', name: '李四', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 150 }),
    mkRecord({ id: 'i3', name: '王五', position: '烘干工', quantity: 0, unit: 'kg', isOnLeave: true, dailyWage: 0 }),
  ];
  // 工资已是正确值 → 首次即无变化 → 返回原引用
  const out1 = mirrorRecalcBackDayRows(rows, ctx);
  assert.strictEqual(out1, rows, '无变化时应返回 prev 原引用（StrictMode 安全）');

  // 脏值 → 首次重算修正；第二次返回原引用
  //（两行同岗 → 在岗人数=2 → 100×1.5÷2=75）
  const dirty = [
    mkRecord({ id: 'i4', name: '赵六', position: '烘干工', quantity: 100, unit: 'kg', dailyWage: 1 }),
    mkRecord({ id: 'i6', name: '周八', position: '烘干工', quantity: 100, unit: 'kg', dailyWage: 999 }),
  ];
  const fixed = mirrorRecalcBackDayRows(dirty, ctx);
  assert.notStrictEqual(fixed, dirty, '有变化时应返回新数组');
  assert.strictEqual(fixed.find((r) => r.id === 'i4').dailyWage, 75, '应修正为 100×1.5÷2=75');
  assert.strictEqual(fixed.find((r) => r.id === 'i6').dailyWage, 75, 'i6 应同步修正为 75');
  const fixed2 = mirrorRecalcBackDayRows(fixed, ctx);
  assert.strictEqual(fixed2, fixed, '第二次重算应返回原引用（幂等）');
  assert.strictEqual(fixed2.find((r) => r.id === 'i4').dailyWage, 75);

  // 微小差异（<0.004）不触发更新：100.002 vs 100 差 0.002，不更新
  //（注：0.004 恰好边界在浮点下 100.004-100 略大于 0.004，会触发更新，属实现容差语义内的正确行为）
  const tiny = [mkRecord({ id: 'i5', name: '孙七', position: '包装工', quantity: 100, unit: '袋', dailyWage: 100.002 })];
  const tinyOut = mirrorRecalcBackDayRows(tiny, ctxFor('person', prices));
  assert.strictEqual(tinyOut, tiny, '差异 <0.004 不应触发更新（容差口径）');
});

// ====================================================================
// 用例5：非当日行、其他 stageKey 行不受影响
// ====================================================================
console.log('\n=== 用例5：非当日行、其他 stageKey 行不受影响 ===');
check('用例5 重算只作用于 本阶段+当日 行；昨日行/鲜菇包装行 引用与工资原样保留', () => {
  const prices = mkPrices(1.5);
  const ctx = ctxFor('position', prices, 'v2');
  const todayRow = mkRecord({ id: 't1', name: '张三', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999 });
  const todayRow2 = mkRecord({ id: 't2', name: '钱九', position: '烘干工', quantity: 200, unit: 'kg', dailyWage: 999, seq: 2 });
  const yesterdayRow = mkRecord({ id: 'y1', name: '李四', position: '烘干工', quantity: 500, unit: 'kg', dailyWage: 123.45, year: Y, month: M, day: D - 1 });
  const otherStageRow = mkRecord({ id: 'o1', name: '王五', position: '包装工', quantity: 30, unit: '袋', dailyWage: 7.77, stageKey: 'freshPack' });
  const otherStageLeave = mkRecord({ id: 'o2', name: '赵六', position: '质检工', quantity: 0, unit: '袋', dailyWage: 999, stageKey: 'freshPack', isOnLeave: true });

  const all = [todayRow, todayRow2, yesterdayRow, otherStageRow, otherStageLeave];
  const out = mirrorRecalcBackDayRows(all, ctx);

  // 当日行被重算（两行同岗 → 在岗人数=2 → 200×1.5÷2=150）
  assert.strictEqual(out.find((r) => r.id === 't1').dailyWage, 150, '当日行应被重算=150');
  assert.strictEqual(out.find((r) => r.id === 't2').dailyWage, 150, '当日第二行应被重算=150');
  // 非当日行 / 其他 stageKey 行：引用不变（原对象）、工资不变
  const yOut = out.find((r) => r.id === 'y1');
  assert.strictEqual(yOut, yesterdayRow, '昨日行应返回原对象引用');
  assert.strictEqual(yOut.dailyWage, 123.45, '昨日行工资不应被改动');
  const o1Out = out.find((r) => r.id === 'o1');
  assert.strictEqual(o1Out, otherStageRow, 'freshPack 行应返回原对象引用');
  assert.strictEqual(o1Out.dailyWage, 7.77, 'freshPack 行工资不应被改动');
  const o2Out = out.find((r) => r.id === 'o2');
  assert.strictEqual(o2Out, otherStageLeave, 'freshPack 调休行应返回原对象引用');
  assert.strictEqual(o2Out.dailyWage, 999, 'freshPack 调休行工资不应被改动（即使为脏值）');
  assert.strictEqual(out.length, 5, '行数不变');

  // 边界：当日仅剩其他阶段行 → 本阶段在岗统计为空，不报错、不误伤
  const onlyOther = [otherStageRow, otherStageLeave];
  const outOnly = mirrorRecalcBackDayRows(onlyOther, ctx);
  assert.strictEqual(outOnly, onlyOther, '无本阶段当日行时不应有任何改动');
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
process.exit(0);
