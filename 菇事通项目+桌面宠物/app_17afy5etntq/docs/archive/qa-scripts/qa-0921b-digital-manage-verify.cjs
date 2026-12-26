/**
 * QA 独立验证脚本：数字化管理页 + 库房 4×9 网格回归（task #20，严过关，2026-09-21）
 *
 * 覆盖两项改动：
 *   A. 任务#1（数字化管理独立页 + 出库统计卡）——esbuild 打包 monitorStats.ts 真实实现，
 *      构造 roomCards 用例交叉验证 calcRoomOutStats 纯函数：
 *        A1 未出库数量 = isOut!==true（含旧数据缺省）且 inStockDate 本月的房间 inStockQtyBags 求和；
 *        A2 本月已出库 = isOut===true 且 outDate 本月；
 *        A3 本年度已出库 = isOut===true 且 outDate 本年（跨月计入、跨年排除）；
 *        A4 多批次槽位 inStockQtyBags 求和、history 归档不重复计数；
 *        A5 边界：空数组 / 无 inStockDate / 非法日期 / null outDate。
 *   B. 任务#19（库房 4×9 网格 + 点「否」记录）与任务#1 落盘核验（文件内容断言）：
 *        B1 digital-manage 三处登记（路由 / 导航 / 预加载）；
 *        B2 DigitalOverviewSection 挂载已移除、共享快照 Hook 两页共用（无复制两份）；
 *        B3 monitorStats 新纯函数未动 roomCards.ts 既有导出语义；
 *        B4 RoomCardsSection grid-cols-4 + min-w-0；点「否」5 参传当天日期 + saveRoomCards 落盘 + toast；
 *        B5 roomCards.ts 新字段 noOutRecordDate 全链路（sanitizeRooms/sanitizeHistory/
 *           clearRoomData/setRoomInStockDate/setRoomOutStatus 第 5 参）兼容。
 *
 * 打包（脚本内自动执行）：
 *   npx esbuild src/services/monitorStats.ts --bundle --format=cjs --platform=node \
 *     --tsconfig=tsconfig.app.json --outfile=.workbuddy/qa0921b_monitorStats.cjs
 * 运行：node docs/qa-0921b-digital-manage-verify.cjs   退出码 0=全过 / 1=有失败
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WB = path.join(ROOT, '.workbuddy');

// ---- 打包真实实现（同 qa-0921-dept6-verify.cjs 方式） ----
const bundleOut = path.join(WB, 'qa0921b_monitorStats.cjs');
execSync(
  `npx esbuild src/services/monitorStats.ts --bundle --format=cjs --platform=node --tsconfig=tsconfig.app.json --outfile="${bundleOut}"`,
  { cwd: ROOT, stdio: 'inherit' },
);
const __ls = {};
global.localStorage = {
  getItem: (k) => (k in __ls ? __ls[k] : null),
  setItem: (k, v) => { __ls[k] = String(v); },
  removeItem: (k) => { delete __ls[k]; },
  clear: () => { for (const k of Object.keys(__ls)) delete __ls[k]; },
};
global.window = { dispatchEvent: () => {} };
const monitor = require(bundleOut);
const { calcRoomOutStats } = monitor;

// ---- 测试框架 ----
const results = [];
function check(name, fn) {
  try { fn(); results.push({ name, pass: true }); }
  catch (e) { results.push({ name, pass: false, err: e.message }); }
}

/** 造一间房：slots 传数组（null=空槽位），其余字段可选 */
const mkRoom = (roomNo, inStockDate, slots, extra = {}) => ({
  roomNo,
  inStockDate,
  batches: slots.map((q) => ({ inStockQtyBags: q, inoculationDateRaw: '' })),
  ...extra,
});

// ====================================================================
// A. calcRoomOutStats 纯函数（真实实现，交叉验证口径）
// ====================================================================
console.log('\n=== A. 任务#1：calcRoomOutStats 生育室出库统计口径 ===');

// 用例主数据（所选月 2026-09）：
//  R1 旧数据未选择（isOut 缺省）+ 入库本月           → 未出库 100+200+null=300
//  R2 显式 isOut=false + 入库本月                   → 未出库 +50
//  R3 isOut=true, outDate 本月                      → 本月已出库 400 / 本年度 400
//  R4 isOut=true, outDate 本年其他月(2026-10)        → 本年度 +250（不计本月）
//  R5 isOut=true, outDate 跨年(2025-12-31)           → 全部排除
//  R6 isOut 缺省 + 入库上月(2026-08)                 → 排除
//  R7 isOut=true, outDate=null                      → 排除（无出库日期不计）
const ROOMS = [
  mkRoom('1号', '2026-09-10', [100, 200, null]),
  mkRoom('2号', '2026-09-15', [50], { isOut: false }),
  mkRoom('3号', '2026-08-01', [400], { isOut: true, outDate: '2026-09-20' }),
  mkRoom('4号', '2026-07-01', [250], { isOut: true, outDate: '2026-10-05' }),
  mkRoom('5号', '2025-11-01', [999], { isOut: true, outDate: '2025-12-31' }),
  mkRoom('6号', '2026-08-30', [777]), // 未出库但入库上月
  mkRoom('7号', '2026-06-01', [888], { isOut: true, outDate: null }),
];

const S = calcRoomOutStats(ROOMS, 2026, 9);

check('A1 未出库数量 = isOut!==true（含旧数据缺省）且 inStockDate 本月求和 = 350', () => {
  assert.strictEqual(S.monthNotOutBags, 350, `actual ${S.monthNotOutBags}（R1:300 + R2:50；R6 入库上月须排除）`);
});

check('A2 本月已出库 = isOut===true 且 outDate 本月 = 400', () => {
  assert.strictEqual(S.monthOutBags, 400, `actual ${S.monthOutBags}（R4 出库 10 月不计本月）`);
});

check('A3 本年度已出库 = outDate 本年（跨月计入 R4、跨年排除 R5）= 650', () => {
  assert.strictEqual(S.yearOutBags, 650, `actual ${S.yearOutBags}（R3:400 + R4:250；R5 2025 跨年排除）`);
});

check('A4 多批次槽位求和；history 归档不参与计数（当前批次单算）', () => {
  const withHistory = [
    mkRoom('1号', '2026-09-01', [10, 20, 30], {
      // 历史归档里藏大量数据：若实现误读 history 会重复计数
      history: {
        '2026-08-01': { inStockDate: '2026-08-01', isOut: false, outDate: null, batches: [{ inStockQtyBags: 5000, inoculationDateRaw: '' }, { inStockQtyBags: null, inoculationDateRaw: '' }, { inStockQtyBags: null, inoculationDateRaw: '' }] },
      },
    }),
  ];
  const s = calcRoomOutStats(withHistory, 2026, 9);
  assert.strictEqual(s.monthNotOutBags, 60, `actual ${s.monthNotOutBags}（10+20+30；history 的 5000 不得计入）`);
});

check('A5 边界：空数组全 0；无 inStockDate / 非法日期格式 / null outDate 均排除', () => {
  assert.deepStrictEqual(calcRoomOutStats([], 2026, 9), { monthNotOutBags: 0, monthOutBags: 0, yearOutBags: 0 });
  // 契约：inStockDate/outDate 均为 ISO yyyy-MM-dd（roomCards.sanitizeRooms asIsoDate 严格校验 +
  // UI date input），故按前缀口径验证垃圾输入容差：
  //   - 非法分隔符/非零填充/空值不构成 'yyyy-MM' 月前缀 → 月桶排除；
  //   - '2026/09/20' 不构成 'yyyy-MM' 月前缀（月桶排除），但年段 '2026' 前缀命中 → 年桶计入（锁定前缀口径防漂移）。
  const edge = calcRoomOutStats([
    mkRoom('1号', null, [100]),                                  // 无入库日期
    mkRoom('2号', '2026/09/10', [100]),                          // 非法分隔符（月桶不匹配）
    mkRoom('3号', '2026-9-10', [100]),                           // 非零填充月份，前缀 '2026-09' 不匹配
    mkRoom('4号', '2026-09-10', [100], { isOut: true, outDate: 'not-a-date' }), // 出库日期完全非法
    mkRoom('5号', '2026-09-10', [100], { isOut: true, outDate: '2026/09/20' }), // 年段前缀命中 → 年桶
  ], 2026, 9);
  assert.strictEqual(edge.monthNotOutBags, 0, `actual ${edge.monthNotOutBags}`);
  assert.strictEqual(edge.monthOutBags, 0, `actual ${edge.monthOutBags}`);
  assert.strictEqual(edge.yearOutBags, 100, `actual ${edge.yearOutBags}（仅 '2026/09/20' 年段前缀命中）`);
  // 非 null/undefined 入参（null rooms）不抛异常
  assert.doesNotThrow(() => calcRoomOutStats(null, 2026, 9));
});

check('A6 月份选择器口径：所选月随 (year, month) 参数切换（同数据 8 月视角结果不同）', () => {
  const s8 = calcRoomOutStats(ROOMS, 2026, 8);
  // 8 月视角：R6（2026-08-30 入库、未出库）计入未出库 777；R3 出库日在 9 月不计
  assert.strictEqual(s8.monthNotOutBags, 777, `actual ${s8.monthNotOutBags}`);
  assert.strictEqual(s8.monthOutBags, 0, `actual ${s8.monthOutBags}`);
  assert.strictEqual(s8.yearOutBags, 650, `actual ${s8.yearOutBags}（R3+R4 出库均在 2026 年）`);
});

// ====================================================================
// B. 落盘核验（文件内容断言，与 Grep 人工核验互为备份）
// ====================================================================
console.log('\n=== B. 任务#1/#19 落盘核验 ===');
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const appTsx = readSrc('src/app.tsx');
const layout = readSrc('src/components/Layout.tsx');
const preload = readSrc('src/hooks/useSmartPreload.ts');

check('B1 digital-manage 三处登记：路由 + Layout 导航（监测看板之后、Sprout 图标）+ 智能预加载', () => {
  assert.ok(/path="digital-manage"/.test(appTsx), 'app.tsx 缺 digital-manage 路由');
  assert.ok(/DigitalManagementPage\s*\/>/.test(appTsx), 'app.tsx 路由未挂 DigitalManagementPage');
  // 导航项在监测看板之后、同分组内
  const monitorIdx = layout.indexOf("key: 'production-monitor', label: '监测看板'");
  const digitalIdx = layout.indexOf("key: 'digital-manage', label: '数字化管理', icon: Sprout");
  assert.ok(monitorIdx >= 0, 'Layout 缺监测看板导航项');
  assert.ok(digitalIdx > monitorIdx, '数字化管理导航项应在监测看板之后');
  assert.ok(/'digital-manage': \(\) => import\('@\/pages\/DigitalManagementPage'\)/.test(preload), 'useSmartPreload 缺 digital-manage 登记');
});

const monitorPage = readSrc('src/pages/ProductionMonitorPage/ProductionMonitorPage.tsx');
const digitalPage = readSrc('src/pages/DigitalManagementPage.tsx');
const snapshotHook = readSrc('src/services/monitorSnapshot.ts');

check('B2 DigitalOverviewSection 挂载已从监测看板移除；共享 Hook useMonitorSnapshot 两页共用（无复制两份）', () => {
  assert.ok(!/DigitalOverviewSection/.test(monitorPage), 'ProductionMonitorPage 仍引用/挂载 DigitalOverviewSection');
  const HOOK_IMPORT = "import { useMonitorSnapshot } from '@/services/monitorSnapshot'";
  assert.ok(monitorPage.includes(HOOK_IMPORT), '监测看板未接入共享 Hook');
  assert.ok(digitalPage.includes(HOOK_IMPORT), '数字化管理页未接入共享 Hook');
  // 共享实现仅一份（services/monitorSnapshot.ts 定义 Hook；两页不得自带 useReadonlyBridge/本地打包逻辑）
  assert.ok(/export function useMonitorSnapshot/.test(snapshotHook), '共享 Hook 定义缺失');
  for (const [name, src] of [['监测看板', monitorPage], ['数字化管理页', digitalPage]]) {
    assert.ok(!/useReadonlyBridge\(/.test(src), `${name} 自行调用 useReadonlyBridge（应走共享 Hook）`);
    assert.ok(!/loadLocalStagePieceworkSnapshot\(/.test(src), `${name} 自行打包快照（应走共享 Hook）`);
  }
  // 快照合并口径：桥接优先、否则本地打包（与原 ProductionMonitorPage L124-153 一致）
  assert.ok(/if \(useBridge\)\s*\{[\s\S]*?payload[\s\S]*?return payload[\s\S]*?\}\s*return loadLocalStagePieceworkSnapshot\(\)/.test(snapshotHook), '共享 Hook 合并口径与原实现不符');
});

const monitorStatsSrc = readSrc('src/services/monitorStats.ts');
check('B3 monitorStats 新增 calcRoomOutStats 纯函数；既有导出语义未被修改', () => {
  assert.ok(/export function calcRoomOutStats\(rooms: IRoomCard\[\], year: number, month: number\)/.test(monitorStatsSrc), 'calcRoomOutStats 签名不符');
  // 既有导出保持
  for (const exp of ['export function calcMonitorProductionStats', 'export function loadLocalStagePieceworkSnapshot', 'export interface IStagePieceworkSnapshot']) {
    assert.ok(monitorStatsSrc.includes(exp), `既有导出丢失：${exp}`);
  }
  // 纯函数只读入参 rooms（无 loadRoomCards/setRoomCards 调用混入）
  const body = monitorStatsSrc.slice(monitorStatsSrc.indexOf('export function calcRoomOutStats'));
  assert.ok(!/loadRoomCards\(|saveRoomCards\(|localStorage/.test(body), 'calcRoomOutStats 内出现读写副作用');
});

const roomCardsSrc = readSrc('src/services/roomCards.ts');
const roomSectionSrc = readSrc('src/pages/ProductionMonitorPage/sections/RoomCardsSection.tsx');

check('B4 RoomCardsSection：固定 grid-cols-4（4×9）+ 根节点 min-w-0；点「否」第 5 参传当天日期', () => {
  assert.ok(/className="grid grid-cols-4 gap-2"/.test(roomSectionSrc), '未固定 grid-cols-4 网格');
  assert.ok(/min-w-0/.test(roomSectionSrc), '缺 min-w-0 防溢出');
  // 需求 3b：点「否」必须把当天 ISO 日期作为 setRoomOutStatus 第 5 参传入（todayIso 已定义则必须被使用）
  assert.ok(/todayIso\(\)/.test(roomSectionSrc), 'todayIso 定义后未被使用（点「否」未传 noOutRecordDate）');
  assert.ok(/setRoomOutStatus\([^)]*todayIso\(\)/.test(roomSectionSrc), 'setRoomOutStatus 调用未传第 5 参 todayIso()');
});

check('B5 点「否」链路：立即 saveRoomCards 持久化 + toast；「记录日期」徽标渲染', () => {
  // handleOutChange 内部走 saveRoomCards
  assert.ok(/const handleOutChange[\s\S]{0,400}setRoomOutStatus\([\s\S]{0,200}saveRoomCards\(next\)/.test(roomSectionSrc), 'handleOutChange 未走 saveRoomCards 落盘');
  assert.ok(/toast\.success\(`\$\{roomNo\} 已记录未出库`/.test(roomSectionSrc), '点「否」缺 toast 反馈');
  assert.ok(/room\.isOut === false && room\.noOutRecordDate/.test(roomSectionSrc), '「记录日期」徽标渲染缺失');
});

check('B6 roomCards.ts：noOutRecordDate 全链路兼容（sanitize×2 / setRoomOutStatus 第 5 参 / setRoomInStockDate / IRoomCard 类型）', () => {
  assert.ok(/noOutRecordDate\?: string;/.test(roomCardsSrc), 'IRoomCard 缺 noOutRecordDate 类型声明');
  assert.ok(/noOutRecordDate\?: string;/.test(roomCardsSrc.split('IRoomCardHistoryEntry')[1]?.split('export interface IRoomCard ')[0] || ''), 'IRoomCardHistoryEntry 缺 noOutRecordDate');
  // setRoomOutStatus 5 参签名
  assert.ok(/setRoomOutStatus\(\s*data[\s\S]{0,120}noOutRecordDate\?: string \| null,?[\s\S]{0,400}\): IRoomCardsData/.test(roomCardsSrc), 'setRoomOutStatus 未提供第 5 参 noOutRecordDate');
  // sanitizeRooms / sanitizeHistory 保留新字段（非法/缺省不落字段）
  const sanitizeRoomsBody = roomCardsSrc.slice(roomCardsSrc.indexOf('function sanitizeRooms'), roomCardsSrc.indexOf('function sanitizeRooms') + 4500);
  assert.ok(sanitizeRoomsBody.includes('noOutRecordDate'), 'sanitizeRooms 未兼容 noOutRecordDate');
  const sanitizeHistoryBody = roomCardsSrc.slice(roomCardsSrc.indexOf('function sanitizeHistory'), roomCardsSrc.indexOf('function sanitizeHistory') + 2800);
  assert.ok(sanitizeHistoryBody.includes('noOutRecordDate'), 'sanitizeHistory 未兼容 noOutRecordDate');
  // setRoomInStockDate：归档与调取均携带 noOutRecordDate
  const sisIdx = roomCardsSrc.indexOf('export function setRoomInStockDate');
  const sisBody = roomCardsSrc.slice(sisIdx, roomCardsSrc.indexOf('export function getRoomDataDates'));
  assert.ok(sisBody.includes('noOutRecordDate'), 'setRoomInStockDate 未兼容 noOutRecordDate');
  // clearRoomData 一键清除保留出库标记；出库标记保留时 noOutRecordDate 也应保留（否则「记录」痕迹丢失）
  const clearIdx = roomCardsSrc.indexOf('export function clearRoomData');
  const clearBody = roomCardsSrc.slice(clearIdx, roomCardsSrc.indexOf('export function setRoomOutStatus'));
  assert.ok(clearBody.includes('isOut'), 'clearRoomData 未保留出库标记');
  assert.ok(clearBody.includes('noOutRecordDate'), 'clearRoomData 保留了 isOut 却丢弃 noOutRecordDate（点「否」记录痕迹丢失）');
});

check('B7 数字化管理页：农业科技风页头 + 只读展示（不写本地库房数据）', () => {
  assert.ok(/from-green-700 to-emerald-500/.test(digitalPage), '缺农业科技风渐变页头');
  assert.ok(!/saveRoomCards|setRoomOutStatus|setRoomInStockDate/.test(digitalPage), '数字化管理页出现库房写入调用（应只读展示）');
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
