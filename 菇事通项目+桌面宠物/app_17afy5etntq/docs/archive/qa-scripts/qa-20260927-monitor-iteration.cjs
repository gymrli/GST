/**
 * QA 交叉验证：2026-09-27 生产监测迭代（前段成本按部门 / 人工成本按部门 /
 * 生育室房号迁移 / 搔菌日报 OCR 解析 / 每日生产搔菌日口径）
 *
 * 用 esbuild buildSync 打包真实实现（src/services/*）后在 Node 中验证纯函数行为。
 * 运行：node docs/qa-20260927-monitor-iteration.cjs
 */

const { buildSync } = require('esbuild');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const outDir = path.join(__dirname, '.qa-tmp-20260927');
fs.mkdirSync(outDir, { recursive: true });

// localStorage / window shim（被测模块在 Node 无浏览器环境）
const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
global.window = { dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {} };

function bundle(entry, out) {
  buildSync({
    entryPoints: [path.join(root, entry)],
    outfile: path.join(outDir, out),
    bundle: true,
    format: 'cjs',
    platform: 'node',
    external: ['sonner', 'lucide-react', 'react', 'react-dom', 'xlsx', '@/components/*'],
    alias: { '@': path.join(root, 'src') },
    logLevel: 'silent',
  });
  return require(path.join(outDir, out));
}

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}${detail ? ` —— ${detail}` : ''}`);
  }
}

// ==================== 1. roomOcr：搔菌日报解析 ====================
console.log('\n[1] roomOcr.parseScratchReport / roomNoToIndex');
const roomOcr = bundle('src/services/roomOcr.ts', 'roomOcr.cjs');

const tpl = [
  '2026年09月27日鹿茸菇三阶段搔菌：',
  '总数量10000袋',
  '入102号生育室3500袋',
  '入103号生育室3000袋',
  '污染报废50袋',
  '未接种报废30袋',
  '总报废80袋',
  '报废率0.8%',
  '移出位置',
  '102-103',
  '接种日期',
  '7月20日3500袋培养周期69天',
  '7月25日3000袋培养周期64天',
  '8月1日3500袋培养周期57天',
].join('\n');

const p1 = roomOcr.parseScratchReport(tpl);
check('入库日期 yyyy年mm月dd日', p1.inStockDate === '2026-09-27', JSON.stringify(p1.inStockDate));
check('总数量 10000', p1.totalQty === 10000, String(p1.totalQty));
check('库房分配 2 条', p1.rooms.length === 2 && p1.rooms[0].roomNo === 102 && p1.rooms[0].qty === 3500, JSON.stringify(p1.rooms));
check('污染报废 50 / 未接种 30 / 总 80', p1.scrapPollution === 50 && p1.scrapUninoculated === 30 && p1.scrapTotal === 80);
check('报废率 0.8%', p1.scrapRate === '0.8%', String(p1.scrapRate));
check('移出位置 102-103', p1.moveOutPosition === '102-103', String(p1.moveOutPosition));
check('接种行 3 条', p1.inoculations.length === 3, JSON.stringify(p1.inoculations));
check('接种行1 = 7/20 3500袋 周期69', p1.inoculations[0].dateRaw === '7/20' && p1.inoculations[0].qty === 3500 && p1.inoculations[0].cycleDays === 69);

// 多格式日期 + 旧房号兜底 + 全角数字
const p2 = roomOcr.parseScratchReport('2026-9-27 三阶段搔菌\n入5号生育室 １２００ 袋\n接种日期\n6/11 1200袋培养周期 77 天');
check('日期 yyyy-m-d', p2.inStockDate === `${new Date().getFullYear()}-09-27`, JSON.stringify(p2.inStockDate));
check('旧编号 5号 兜底', p2.rooms.length === 1 && p2.rooms[0].roomNo === 5, JSON.stringify(p2.rooms));
check('接种行全角数字', p2.inoculations.length === 1 && p2.inoculations[0].qty === 1200 && p2.inoculations[0].dateRaw === '6/11');

const idx = roomOcr.roomNoToIndex;
check('roomNoToIndex 102→0', idx(102) === 0);
check('roomNoToIndex 137→35', idx(137) === 35);
check('roomNoToIndex 1→0（旧兜底）', idx(1) === 0);
check('roomNoToIndex 36→35（旧兜底）', idx(36) === 35);
check('roomNoToIndex 138→-1', idx(138) === -1);
check('roomNoToIndex 101→-1', idx(101) === -1);

// ==================== 2. frontCost：按部门工资合计 + 采收成本分项 ====================
console.log('\n[2] frontCost.calcStageWageSums / calcFrontUnitCost（采收成本）');
const frontCost = bundle('src/services/frontCost.ts', 'frontCost.cjs');

const recs = [
  { id: 'a', stageKey: 'phase1', year: 2026, month: 9, day: 1, dailyWage: 100 },
  { id: 'b', stageKey: 'phase2', year: 2026, month: 9, day: 2, dailyWage: 200 },
  { id: 'c', stageKey: 'freshPack', year: 2026, month: 9, day: 3, dailyWage: 50 },
  { id: 'd', stageKey: 'phase3', year: 2026, month: 9, day: 4, dailyWage: 300 },
  { id: 'e', stageKey: 'harvest', year: 2026, month: 9, day: 5, dailyWage: 400 },
  { id: 'f', stageKey: 'drying', year: 2026, month: 9, day: 6, dailyWage: 60 },
  { id: 'g', stageKey: 'harvest', year: 2026, month: 8, day: 5, dailyWage: 999 }, // 跨月不计
];
const sums = frontCost.calcStageWageSums(recs, { year: 2026, month: 9 });
check('phase1=100', sums.phase1 === 100, JSON.stringify(sums));
check('phase2=200（不含鲜菇包装）', sums.phase2 === 200);
check('freshPack=50', sums.freshPack === 50);
check('harvest=400 / drying=60', sums.harvest === 400 && sums.drying === 60);
check('跨月 999 不计入 harvest', sums.harvest === 400);

const snapshot = {
  stagePieceworkRecords: recs,
  defaultQuantities: {
    'phase1|2026-9-1': 1000,
    'phase2|2026-9-2': 800,
    'phase3|2026-9-4': 500,
  },
  roomCards: { version: 1, rooms: [], updatedAt: '' },
};
const uc = frontCost.calcFrontUnitCost(snapshot, { year: 2026, month: 9 });
check('单袋成本 4 个分项', uc.items.length === 4, String(uc.items.length));
const item4 = uc.items[3];
check('第 4 项 = 采收成本', item4.label === '采收成本', item4.label);
check('采收工资 = 400+60 = 460', item4.wage === 460, String(item4.wage));
check('分母 = 装袋产量 1000', item4.qty === 1000, String(item4.qty));
check('采收成本 = 0.46 元/袋', item4.value === 0.46, String(item4.value));
check('total 含采收成本', Math.abs(uc.total - (uc.items[0].value + uc.items[1].value + uc.items[2].value + item4.value)) < 1e-9);

// ==================== 3. laborCost：部门录入 sanitize / 读取 ====================
console.log('\n[3] laborCost 按部门录入');
const laborCost = bundle('src/services/laborCost.ts', 'laborCost.cjs');
const map = {
  '2026-09': {
    amount: 0,
    note: '',
    updatedAt: '2026-09-27T00:00:00Z',
    departments: {
      phase1: { amount: 1234.5, note: '计件合计', updatedAt: 'x' },
      phase2: { amount: -5, note: '非法应被丢弃', updatedAt: 'x' },
    },
  },
  bad: { amount: 1, note: '', updatedAt: '' },
};
store.set('gushitong:mogu:monitor_labor_cost_monthly', 'NEVER'); // 占位确认 getUserScopedKey 前缀不影响
store.clear();
store.set(Object.keys({ _: 1 }) && 'test-user-key', 'ignore');
// 直接写入（键名经 getUserScopedKey——shim 下无登录态，键为原始 key 或带前缀，均以 load 读回为准）
laborCost.saveLaborCostMonthly(map);
const loaded = laborCost.loadLaborCostMonthly();
const sep = loaded['2026-09'];
check('月份条目保留', !!sep);
check('departments.phase1 = 1234.5', sep && sep.departments && sep.departments.phase1.amount === 1234.5, JSON.stringify(sep));
check('departments.phase2 非法条目被丢弃', sep && sep.departments && !sep.departments.phase2);
const deptEntry = laborCost.getLaborCostDeptEntry(loaded, '2026-09', 'phase1');
check('getLaborCostDeptEntry 命中', deptEntry && deptEntry.amount === 1234.5);
check('getLaborCostDeptEntry 未命中 → null', laborCost.getLaborCostDeptEntry(loaded, '2026-09', 'phase3') === null);

// ==================== 4. planChain：每日生产搔菌日口径 ====================
console.log('\n[4] planChain.calcDailySojunRows（选定月搔菌逐日明细）');
const planChain = bundle('src/services/planChain.ts', 'planChain.cjs');
const snap2 = {
  stagePieceworkRecords: [
    // 9/2 无默认产量但有记录日总量（袋）；9/3 默认产量优先
    { id: 'r1', stageKey: 'phase3', year: 2026, month: 9, day: 2, quantity: 100, unit: '袋', dailyWage: 10 },
    // 9/3 多行同值（同日多行取一条）
    { id: 'r2', stageKey: 'phase3', year: 2026, month: 9, day: 3, quantity: 200, unit: '袋', dailyWage: 10 },
    { id: 'r3', stageKey: 'phase3', year: 2026, month: 9, day: 3, quantity: 200, unit: '袋', dailyWage: 10 },
    { id: 'r4', stageKey: 'phase3', year: 2026, month: 8, day: 5, quantity: 999, unit: '袋', dailyWage: 1 }, // 跨月不计
  ],
  defaultQuantities: { 'phase3|2026-9-5': 300 },
  roomCards: { version: 1, rooms: [], updatedAt: '' },
};
const dr = planChain.calcDailySojunRows(snap2, 2026, 9);
check('行数 = 3（9/2、9/3、9/5）', dr.rows.length === 3, JSON.stringify(dr.rows.map((r) => r.sojunDate)));
check('9/2 记录兜底 100', dr.rows[0].sojunQty === 100);
check('9/3 同日多行取一条 = 200', dr.rows[1].sojunQty === 200);
check('9/5 默认产量优先 = 300', dr.rows[2].sojunQty === 300);
check('预计采菇 = 搔菌日+28', dr.rows[0].harvestDate === '2026-09-30' && dr.rows[1].harvestDate === '2026-10-01');
check('预计采收 = 数量 × 0.793', dr.rows[0].expectedKg === 79.3);
check('合计 = 600', dr.totalSojunQty === 600);
const exp2 = planChain.buildDailySojunExport(snap2, ['2026-09', 'bad', '2026-09']);
check('导出去重月份且行数 3', exp2.length === 3 && exp2[0].月份 === '2026-09');

// ==================== 5. roomCards：房号迁移（sanitize 内 migrateRoomNo） ====================
console.log('\n[5] roomCards 房号迁移（1号→102号 … 36号→137号）');
const roomCards = bundle('src/services/roomCards.ts', 'roomCards.cjs');
store.clear();
store.set('production_room_cards', JSON.stringify({
  version: 1,
  updatedAt: '',
  rooms: Array.from({ length: 36 }, (_, i) => ({
    roomNo: `${i + 1}号`,
    inStockDate: null,
    batches: [{ inStockQtyBags: null, inoculationDateRaw: '' }],
  })),
}));
const loadedRc = roomCards.loadRoomCards();
check('1号 → 102号', loadedRc.rooms[0].roomNo === '102号', loadedRc.rooms[0].roomNo);
check('36号 → 137号', loadedRc.rooms[35].roomNo === '137号', loadedRc.rooms[35].roomNo);
// 已是 3 位编号的（含手动改过的 105 号）不二次迁移
store.set('production_room_cards', JSON.stringify({
  version: 1,
  updatedAt: '',
  rooms: [{ roomNo: '105号', inStockDate: null, batches: [] }],
}));
const loadedRc2 = roomCards.loadRoomCards();
check('105号 不迁移（幂等）', loadedRc2.rooms[0].roomNo === '105号', loadedRc2.rooms[0].roomNo);
// 空数据 → 新默认编号
store.clear();
const fresh = roomCards.loadRoomCards();
check('新默认 102号..137号', fresh.rooms[0].roomNo === '102号' && fresh.rooms[35].roomNo === '137号');

// ==================== 汇总 ====================
console.log(`\n========== 结果：${pass} 通过 / ${fail} 失败 ==========`);
process.exit(fail > 0 ? 1 : 0);
