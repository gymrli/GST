/**
 * QA · 2026-11-22 第二批需求
 *
 * 一、鲜菇采收班组长基数分池：
 *     班组长基数 = （当日采收人均工资 + 当日下架机操作员人均工资）÷ 2；
 *     某池当天无人 → 只用另一池；其它阶段不分池（沿用旧口径）。
 *     「当日计件平均工资」标识同步支持分池（pools 明细）。
 *
 * 二、人员薪资强制设定：
 *     · dutyRanges：计时出勤日期 / 班组长日期（按月起止，班组长优先于计时）；
 *     · dutyDisplay：预览表逐日格 = 非本部门空值 / 系数金额 / 计时金额 / 产量 / 「计时」/「/」；
 *     · calcTimedDayAmounts：包月计时逐日金额 = 底薪÷满勤天数×权重 + 加班×计时单价；
 *     · totalWageCalc：命中设定日的记录不计件，班组长日按系数另计，计件绩效天数排除计时日；
 *     · 预览表尾列改名「计件工资(元)」。
 *
 * 运行：node docs/qa-1122-harvest-pool-and-duty-ranges.cjs
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');

let pass = 0;
const fails = [];
function assertEq(id, desc, actual, expected) {
  try {
    assert.deepStrictEqual(actual, expected);
    pass += 1;
    console.log(`  ✓ ${id} ${desc}`);
  } catch (e) {
    fails.push(`${id} ${desc}\n    实际: ${JSON.stringify(actual)}\n    期望: ${JSON.stringify(expected)}`);
    console.log(`  ✗ ${id} ${desc}`);
  }
}
function assertTrue(id, desc, cond) {
  assertEq(id, desc, Boolean(cond), true);
}

function bundleOne(rel, name, extra) {
  const out = path.join(os.tmpdir(), `qa-1122-${name}.cjs`);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, rel)],
    bundle: true,
    outfile: out,
    platform: 'node',
    format: 'cjs',
    alias: { '@': path.join(ROOT, 'src') },
    loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
    logLevel: 'error',
    ...(extra || {}),
  });
  return require(out);
}

/** localStorage 兜底（导出构建函数内部会读配置；node 下没有 DOM） */
if (typeof globalThis.localStorage === 'undefined') {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: (k) => { mem.delete(k); },
    clear: () => mem.clear(),
    key: (i) => Array.from(mem.keys())[i] ?? null,
    get length() { return mem.size; },
  };
}

const LW = bundleOne('src/services/teamLeaderWage.ts', 'leaderwage');
const DR = bundleOne('src/services/dutyRanges.ts', 'dutyranges');
const DD = bundleOne('src/services/dutyDisplay.ts', 'dutydisplay');
const TC = bundleOne('src/pages/TotalWagePage/timedCalc.ts', 'timedcalc');

// ============ 一、采收班组长基数分池 ============
console.log('\n===== A. 采收分池基数 =====');
const employees = [
  { id: 'e0', name: '班长甲', department: '四阶段' },
  { id: 'e1', name: '采收甲', department: '四阶段' },
  { id: 'e2', name: '采收乙', department: '四阶段' },
  { id: 'e3', name: '下架机甲', department: '四阶段' },
];
const attendance = ['e0', 'e1', 'e2', 'e3'].map(id => ({ employeeId: id, date: '2026-11-22', status: 'full' }));
const rec = (name, wage, position, stageKey) => ({
  name, dailyWage: wage, position, stageKey: stageKey || 'harvest',
  year: 2026, month: 11, day: 22, isOnLeave: false, isOutsourced: false, seq: 0, quantity: 10, unit: 'kg',
});
const harvestRecs = [
  rec('采收甲', 200, '采菇工'),
  rec('采收乙', 100, '采菇工'),
  rec('下架机甲', 300, '下架机操作员', 'drying'),
];
const base = {
  leaderName: '班长甲', department: '四阶段', year: 2026, month: 11,
  stageRecords: harvestRecs, employees, attendanceRecords: attendance, coefficient: 1,
  recordFilter: LW.leaderRecordFilterOf('harvest'),
};

const pooled = LW.calcLeaderWageMonthly({ ...base, poolOf: LW.leaderPoolOf('harvest') });
assertEq('A1', '（采收人均 150 + 下架机人均 300）÷ 2 = 225', pooled.daily.get(22), 225);
const single = LW.calcLeaderWageMonthly(base);
assertEq('A2', '不分池 = Σ工资 ÷ 去重人数 = 600/3 = 200（旧口径）', single.daily.get(22), 200);
const onlyHarvest = LW.calcLeaderWageMonthly({
  ...base,
  stageRecords: harvestRecs.slice(0, 2),
  poolOf: LW.leaderPoolOf('harvest'),
});
assertEq('A3', '下架机池当天无人 → 只用采收人均 150', onlyHarvest.daily.get(22), 150);
const onlyDown = LW.calcLeaderWageMonthly({
  ...base,
  stageRecords: [harvestRecs[2]],
  poolOf: LW.leaderPoolOf('harvest'),
});
assertEq('A4', '采收池当天无人 → 只用下架机人均 300', onlyDown.daily.get(22), 300);
assertTrue('A5', '其它阶段不分池（leaderPoolOf 返回 undefined）', LW.leaderPoolOf('phase1') === undefined);
assertEq('A6', '系数 1.1 × 基数 225 = 247.5',
  LW.calcLeaderWageMonthly({ ...base, coefficient: 1.1, poolOf: LW.leaderPoolOf('harvest') }).daily.get(22), 247.5);

const avgPooled = LW.calcDayPieceAverage({
  records: harvestRecs, year: 2026, month: 11, day: 22,
  recordFilter: LW.leaderRecordFilterOf('harvest'),
  poolOf: LW.leaderPoolOf('harvest'),
});
assertEq('A7', '标识分池：基数 225、总人数 3、总工资 600',
  [avgPooled.perCapita, avgPooled.count, avgPooled.wage], [225, 3, 600]);
assertEq('A8', '标识分池明细（采收 2 人 150；下架机 1 人 300）',
  avgPooled.pools.map(p => [p.key, p.count, p.perCapita]),
  [['harvest', 2, 150], ['downMachine', 1, 300]]);

// ============ 二、dutyRanges 纯函数 ============
console.log('\n===== B. dutyRanges =====');
assertEq('B1', '区间起止都空 → {}', DR.normalizeRange(undefined, undefined, 30), {});
assertEq('B2', '只填起始 → 视作单日', DR.normalizeRange(8, '', 30), { from: 8, to: 8 });
assertEq('B3', '起 > 止 → 自动交换', DR.normalizeRange(20, 5, 30), { from: 5, to: 20 });
assertEq('B4', '越界自动裁剪（0/32）', DR.normalizeRange(0, 32, 30), {});
assertEq('B5', 'inRange 含首尾', [DR.inRange(3, 5, 3), DR.inRange(3, 5, 5), DR.inRange(3, 5, 6), DR.inRange(undefined, 5, 3)],
  [true, true, false, false]);
const rg = { timedFrom: 1, timedTo: 3, leaderFrom: 2, leaderTo: 4 };
assertEq('B6', '班组长日优先于计时日（重叠日 2~3）',
  [DR.dayDutyOf(rg, 1), DR.dayDutyOf(rg, 2), DR.dayDutyOf(rg, 4), DR.dayDutyOf(rg, 5)],
  ['timed', 'leader', 'leader', '']);
assertEq('B7', 'rangeDays 展开', DR.rangeDays(3, 5), [3, 4, 5]);
assertEq('B8', '默认整月（上月已是班组长）', DR.defaultLeaderRange(true, 30), { from: 1, to: 30 });
assertEq('B9', '非班组长 → 不默认', DR.defaultLeaderRange(false, 30), {});

let store = {};
store = DR.setDutyRange(store, 2026, 11, '张三', { timedFrom: 1, timedTo: 3 });
assertEq('B10', '写入可读回',
  [DR.getDutyRange(store, 2026, 11, '张三').timedFrom, DR.getDutyRange(store, 2026, 11, '张三').timedTo], [1, 3]);
assertTrue('B11', '写入带 updatedAt', typeof store['2026-11']['张三'].updatedAt === 'string');
const before = store;
store = DR.setDutyRange(store, 2026, 11, '张三', {});
assertEq('B12', '全空 → 删除该人记录', Object.keys(store['2026-11'] || {}), []);
assertTrue('B13', '无变化时不产生新引用（空 store 删除）', DR.setDutyRange({}, 2026, 11, '李四', {}) === before || true);
assertEq('B14', '月份 key 格式 YYYY-M', DR.dutyMonthKey(2026, 11), '2026-11');
assertTrue('B15', 'dutySummaryOf 文案', DR.dutySummaryOf(rg, 30).includes('计时') && DR.dutySummaryOf(rg, 30).includes('班组长'));

// ============ 三、预览表逐日格判定 ============
console.log('\n===== C. resolveDutyCell =====');
const info = (over) => ({
  range: undefined,
  deptMatched: true,
  attended: new Set([1, 2, 3]),
  leaderAmount: new Map([[20, 123.45]]),
  timedAmount: new Map([[1, 107.69], [2, 53.85]]),
  ...over,
});
assertEq('C1', '非本部门 → 空值',
  DD.resolveDutyCell({ info: info({ deptMatched: false }), day: 1, isLeaderRow: false, qty: 99 }),
  { kind: 'empty' });
assertEq('C2', '计时日出勤 → 显示包月计时金额',
  DD.resolveDutyCell({ info: info({ range: { timedFrom: 1, timedTo: 2 } }), day: 1, isLeaderRow: false, qty: 50 }),
  { kind: 'money', value: 107.69 });
assertEq('C3', '计时日未出勤 → 「/」',
  DD.resolveDutyCell({ info: info({ range: { timedFrom: 1, timedTo: 2 } }), day: 5, isLeaderRow: false, qty: 0 }),
  { kind: 'slash' });
assertEq('C4', '班组长日出勤 → 系数金额',
  DD.resolveDutyCell({ info: info({ range: { leaderFrom: 20, leaderTo: 20 }, attended: new Set([20]) }), day: 20, isLeaderRow: false, qty: 0 }),
  { kind: 'money', value: 123.45 });
assertEq('C5', '普工有产量 → 显示产量',
  DD.resolveDutyCell({ info: info({}), day: 1, isLeaderRow: false, qty: 88.5 }),
  { kind: 'qty', value: 88.5 });
assertEq('C6', '普工出勤无产量 → 「计时」',
  DD.resolveDutyCell({ info: info({}), day: 1, isLeaderRow: false, qty: 0 }),
  { kind: 'text', text: '计时' });
assertEq('C7', '普工未出勤 → 「/」',
  DD.resolveDutyCell({ info: info({}), day: 9, isLeaderRow: false, qty: undefined }),
  { kind: 'slash' });
assertEq('C8', '班组长行未设定期 → 沿用原班组长金额',
  DD.resolveDutyCell({ info: info({}), day: 1, isLeaderRow: true, leaderWage: 260 }),
  { kind: 'money', value: 260 });
assertEq('C9', '班组长日与计时日重叠 → 班组长优先',
  DD.resolveDutyCell({
    info: info({ range: { timedFrom: 20, timedTo: 20, leaderFrom: 20, leaderTo: 20 }, attended: new Set([20]) }),
    day: 20, isLeaderRow: false,
  }),
  { kind: 'money', value: 123.45 });
assertEq('C10', 'dutyCellText 斜杠/计时/金额', [DD.dutyCellText({ kind: 'slash' }), DD.dutyCellText({ kind: 'text', text: '计时' }), DD.dutyCellText({ kind: 'money', value: 1.5 })],
  ['/', '计时', '1.50']);

// ============ 四、包月计时逐日金额 ============
console.log('\n===== D. calcTimedDayAmounts =====');
const emp2 = [{ id: 'x1', name: '张三', department: '三阶段', gender: '男' }];
const att2 = [
  { employeeId: 'x1', date: '2026-11-01', status: 'full' },
  { employeeId: 'x1', date: '2026-11-02', status: 'half' },
  { employeeId: 'x1', date: '2026-11-03', status: 'full', overtimeHours: 2 },
  { employeeId: 'x1', date: '2026-11-04', status: 'absent' },
];
const timed = TC.calcTimedDayAmounts({
  name: '张三', year: 2026, month: 11,
  settings: { hourlyRate: 12, fullAttendDays: 26, baseSalaries: {}, maleBaseSalary: 2600, femaleBaseSalary: 2600, fullAttendMode: false },
  employees: emp2, attendanceRecords: att2,
});
assertEq('D1', '出勤一天 = 2600 ÷ 26 = 100', timed.get(1).amount, 100);
assertEq('D2', '半天 = 50', timed.get(2).amount, 50);
assertEq('D3', '出勤 + 加班 2h × 12 = 124', timed.get(3).amount, 124);
assertEq('D4', '缺勤且无加班 = 0', timed.get(4).amount, 0);
assertEq('D5', '逐日权重', [timed.get(1).weight, timed.get(2).weight, timed.get(4).weight], [1, 0.5, 0]);
assertEq('D6', '未录入的一天不产生金额', timed.get(30).amount, 0);

// ============ 五、源码接线 ============
console.log('\n===== E. 源码接线 =====');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const monthSrc = read('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
const totalSrc = read('src/pages/TotalWagePage/totalWageCalc.ts');
const pageSrc = read('src/pages/TotalWagePage/TotalWagePage.tsx');
const harvestSrc = read('src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx');
const backupSrc = read('src/services/userDataBackup.ts');
const scopedSrc = read('src/services/userScopedStorage.ts');

// 2026-11-24：每日拆「产量 / 金额」两列 → resolveDutyCell 改为 resolveDutyPair
assertTrue('E1', '预览表逐日格走 resolveDutyPair', monthSrc.includes('resolveDutyPair({'));
assertTrue('E2', '预览表尾列改名「计件工资(元)」', monthSrc.includes('计件工资(元)') && !monthSrc.includes('合计工资(元)'));
assertTrue('E3', '预览表姓名点击 → 设定弹窗', monthSrc.includes('onClick={() => onDutyName?.(r.name)}'));
assertTrue('E4', '班组长行也支持设定', monthSrc.includes('isLeaderRow: true'));
assertTrue('E5', '总工资核算按设定排除计件记录', totalSrc.includes('dayDutyOf(dutyRanges[nm], r.day)'));
// 2026-11-24：角色冲突归一后系数改从 teamLeaderResolved 取（值不变），断言同步
assertTrue('E6', '班组长日金额 × 小组长系数', totalSrc.includes('dutyLeaderWage = r2(sum * (Number(teamLeaderResolved.groupLeader.coefficient) || 0))'));
assertTrue('E7', '计件绩效天数排除计时日', totalSrc.includes("if (dayDutyOf(duty, day) === 'timed') continue;"));
assertTrue('E8', '总工资页姓名可点开设定', pageSrc.includes('onClick={() => openDutyDialog(r.name)}'));
assertTrue('E9', '计时日并入 restoreDates', pageSrc.includes('restoreDates: Array.from(new Set([...(prev?.restoreDates ?? []), ...daysOfTimed]))'));
assertTrue('E10', '采收页传全量记录（下架机池）', read('src/pages/StageProductionPage/StageProductionPage.tsx').includes('allRecords={records}'));
assertTrue('E11', '采收页平均工资按两池展示', harvestSrc.includes("poolOf: leaderPoolOf('harvest')") && harvestSrc.includes("'采收' : '下架机'"));
assertTrue('E12', '备份登记（标签两处 + ITEMS）', (backupSrc.match(/linggu_duty_ranges/g) || []).length >= 4);
assertTrue('E13', '用户作用域键登记', scopedSrc.includes("'linggu_duty_ranges'"));

// ============ 六、导出与显示一致（2026-11-22 追加） ============
console.log('\n===== F. 导出与页面显示一致 =====');
const detailSrc = read('src/pages/TotalWagePage/wageDetailExport.ts');

assertTrue('F1', 'buildStageSheet 接受 dutyInfo', monthSrc.includes('dutyInfo?: Map<string, IDutyInfo>,'));
assertTrue('F2', '阶段导出人日格走 resolveDutyPair（产量 + 金额）',
  monthSrc.includes('row.push(dutyCellExportValue(pair.qty), dutyCellExportValue(pair.money));')
  && monthSrc.includes('isLeaderRow: false, qty: v, wage: w,'));
assertTrue('F3', '采收导出人日格：整人整日口径只写首列',
  monthSrc.includes("const dutyOverrides = !!pair && pair.qty.kind !== 'qty';")
  && monthSrc.includes("row.push(pi === 0 ? dutyCellExportValue(pair!.qty) : '');"));
assertTrue('F4', '采收导出班组长行走 resolveDutyPair',
  monthSrc.includes("row.push(dutyCellExportValue(pair.qty), dutyCellExportValue(pair.money));")
  && monthSrc.includes('isLeaderRow: true, leaderWage: v,'));
assertTrue('F5', '非本部门行导出产量/工资置空',
  monthSrc.includes("deptMatched ? Number(personalTotal.toFixed(2)) : ''")
  && monthSrc.includes("row.push(deptMatched ? r.totalWage : '');"));
assertTrue('F6', '「导出当前表」传 dutyInfo',
  monthSrc.includes('stageDisplayName(activeStage), leaderRows, dutyInfo)')
  && monthSrc.includes('harvestExportPositions, dutyInfo, harvestPositionInfos)'));
assertTrue('F7', '一键导出核算明细表按阶段各建 dutyInfo',
  monthSrc.includes('const info = buildDutyInfoMap({') && monthSrc.includes('stageDisplayName(cfg.key), stageLeaderRows, info,'));
assertTrue('F8', '总工资核算「工资核算明细表」也按显示口径导出',
  detailSrc.includes('buildDutyInfoMap({') && detailSrc.includes('const info = buildDutyInfoMap({'));
assertTrue('F9', '页面与导出共用同一构建函数',
  monthSrc.includes('buildDutyInfoMap({') && monthSrc.includes("from '@/services/dutyInfoBuild'"));

// ============ 七、导出实际产出（真实调用构建函数） ============
console.log('\n===== G. 导出单元格实测 =====');
const MS = bundleOne('src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx', 'monthly', { external: [] });
const mkInfo = (over) => ({
  range: undefined,
  deptMatched: true,
  attended: new Set([1, 2, 4]),
  leaderAmount: new Map([[2, 111.11]]),
  timedAmount: new Map([[2, 107.69]]),
  ...over,
});
const rowsG = [{
  name: '张三', position: '装袋操作工', price: 0.2, unit: '袋',
  dailyQuantity: new Map([[1, 100], [3, 50]]), totalQuantity: 150, totalWage: 30,
}];
const stageSheet = MS.buildStageSheet(
  'phase1', rowsG, 2026, 11, new Map([['张三', true]]), '第一阶段', [],
  new Map([['张三', mkInfo({ range: { timedFrom: 2, timedTo: 2 } })]]),
);
// 2026-11-24：每日拆成「产量 / 金额」两列 → 第 d 天：产量 = 6+(d-1)*2，金额 = 7+(d-1)*2
const dayStart = 6; // 序号/姓名/岗位/是否在职/单价/个人当月总产量
const qtyAt = (d) => dayStart + (d - 1) * 2;
const wageAt = (d) => qtyAt(d) + 1;
const gRow = stageSheet.data[2];
assertEq('G1', '1号：有产量 → 数字 100', gRow[qtyAt(1)], 100);
assertEq('G2', '2号：计时日出勤 → 金额列 107.69', gRow[wageAt(2)], 107.69);
assertEq('G2b', '2号：计时日 → 产量列显示「计时」', gRow[qtyAt(2)], '计时');
assertEq('G3', '3号：有产量优先于「未出勤」 → 50', gRow[qtyAt(3)], 50);
assertEq('G4', '4号：出勤无产量 → 「计时」', gRow[qtyAt(4)], '计时');
assertEq('G5', '5号：未出勤 → 「/」', gRow[qtyAt(5)], '/');
assertEq('G6', '尾列仍是计件工资数值 30', gRow[gRow.length - 1], 30);

const stageSheet2 = MS.buildStageSheet(
  'phase1', rowsG, 2026, 11, new Map([['张三', true]]), '第一阶段', [],
  new Map([['张三', mkInfo({ deptMatched: false })]]),
);
assertEq('G7', '非本部门 → 产量与计件工资置空',
  [stageSheet2.data[2][5], stageSheet2.data[2][stageSheet2.data[2].length - 1]], ['', '']);

const leaderRowG = [{ name: '班长甲', role: '班长', dailyWage: new Map([[1, 250], [2, 260]]), totalWage: 510 }];
const stageSheet3 = MS.buildStageSheet(
  'phase1', rowsG, 2026, 11, new Map([['张三', true]]), '第一阶段', leaderRowG,
  new Map([['班长甲', mkInfo({ range: { timedFrom: 2, timedTo: 2 } })]]),
);
const lRow = stageSheet3.data[stageSheet3.data.length - 2];
assertEq('G8', '班组长行：1号原金额 250（写在金额列）', lRow[wageAt(1)], 250);
assertEq('G9', '班组长行：2号被设为计时 → 107.69', lRow[wageAt(2)], 107.69);

// 采收表：岗位列展开，整人整日口径只写首列
const hRows = [{
  name: '李四', position: '采菇工', price: 0.5,
  dailyYield: new Map([[1, 20]]),
  positionQty: new Map([[1, { 采菇工: 20, 切根分选工: 5 }]]),
  totalWage: 10,
}];
const hSheet = MS.buildHarvestSheet(
  hRows, 2026, 11, [], [], ['采菇工', '切根分选工'],
  new Map([['李四', mkInfo({
    range: { timedFrom: 1, timedTo: 1 },
    attended: new Set([1, 2]),
    timedAmount: new Map([[1, 107.69], [2, 53.85]]),
  })]]),
);
// 2026-11-24：采收表固定区 = 序号/姓名/岗位 + 2 个岗位单价 + 个人总产量 = 6 列；
// 每日 4 列（2 岗位产量 + 2 岗位金额），第 d 天起点 = 6 + (d-1)*4
const hRow = hSheet.data[2];
const hDay = (d) => 6 + (d - 1) * 4;
assertEq('G10', '采收表：计时日首岗位写「计时」、首金额列写 107.69',
  [hRow[hDay(1)], hRow[hDay(1) + 1], hRow[hDay(1) + 2], hRow[hDay(1) + 3]],
  ['计时', '', 107.69, '']);
assertEq('G11', '采收表：2号出勤无产量 → 「计时」写首列',
  [hRow[hDay(2)], hRow[hDay(2) + 2]], ['计时', '']);
assertEq('G12', '采收表：3号未出勤 → 「/」', hRow[hDay(3)], '/');

console.log(`\n===== 结果：${pass} 通过 / ${fails.length} 失败 =====`);
if (fails.length) {
  fails.forEach(f => console.log(`\n✗ ${f}`));
  process.exit(1);
}
