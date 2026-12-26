/**
 * QA 独立验证脚本：2026-10-04「阶段计件生成逻辑改造 + 总工资核算表项修正」增量（Q1 轮）
 *
 * 方法（沿用本项目 QA 先例）：用 esbuild JS API buildSync 把【真实 TS 实现】
 * 打成临时 CJS，在 Node 中注入 localStorage 形状的真实数据结构驱动，自己复算期望值
 * 再与实现输出逐值比对。组件层（React/JSX）无法在 Node 渲染，改用【源码结构断言】
 * + 真实判定函数行为复现。
 *
 * 运行：node docs/qa-20261004-wage-stage.cjs
 */
const { buildSync, build } = require('esbuild');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const TMP = path.join(__dirname, '.qa-tmp-20261004-wage');
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0, warn = 0;
const failures = [];
const warns = [];
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else {
    fail++; failures.push(name + (detail ? ` :: ${detail}` : ''));
    console.log(`  FAIL  ${name}${detail ? '  → ' + detail : ''}`);
  }
}
function note(name) { warn++; warns.push(name); console.log(`  WARN  ${name}`); }
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}

// ===================== localStorage 形状 shim =====================
function makeLocalStorage() {
  const m = new Map();
  const ls = {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    key: (i) => Array.from(m.keys())[i] ?? null,
    get length() { return m.size; },
    clear: () => m.clear(),
    _map: m,
  };
  return ls;
}
let LS = makeLocalStorage();
globalThis.localStorage = LS;

// ===================== 打包真实实现 =====================
const entry = path.join(__dirname, 'qa-20261004-wage-stage-entry.ts');
const bundle = path.join(TMP, 'wage-stage.cjs');
buildSync({
  entryPoints: [entry],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundle,
  alias: { '@': path.join(ROOT, 'src') },
  logLevel: 'silent',
});
const M = require(bundle);

// ===================== 通用构造 =====================
const YEAR = 2026, MONTH = 10;
function emp(id, name, department, position, extra = {}) {
  return {
    id, name, department, position,
    gender: '男', phone: '', idCard: '', age: 30,
    supervisor: '', hireDate: '2020-01-01', education: '', address: '',
    householdAddress: '', bankAccount: '', bankName: '',
    emergencyContact: '', emergencyPhone: '', isRegularEmployee: true,
    resignationProcessStatus: '未办理', ...extra,
  };
}
function att(employeeId, day, status, overtimeHours = 0) {
  return { employeeId, date: `${YEAR}-${String(MONTH).padStart(2, '0')}-${String(day).padStart(2, '0')}`, status, overtimeHours };
}
const EMPTY_MANUAL = {};
function bw(rows, over = {}) {
  return M.buildTotalWageRows({
    year: YEAR, month: MONTH,
    employees: over.employees || [],
    attendanceRecords: over.attendanceRecords || [],
    stageRecords: over.stageRecords || [],
    manual: over.manual || EMPTY_MANUAL,
    modes: over.modes || {},
    genderOverrides: over.genderOverrides || {},
    attendanceOvertimeById: over.attendanceOvertimeById || new Map(),
    excludedNames: over.excludedNames || new Set(),
    teamLeader: over.teamLeader || { coefficient: M.DEFAULT_TEAM_LEADER_COEFFICIENT, leaders: [] },
    deptFilter: over.deptFilter || '',
  });
}
function recName(rows, name) { return rows.find(r => r.name === name); }

const results = { pass: 0, fail: 0, warn: 0, failures: [], warns: [] };

// ======================================================================
(function main() {
  console.log('\n==============================================================');
  console.log(' 菇事通 QA：2026-10-04 阶段计件生成 + 总工资核算（Q1 轮）');
  console.log('==============================================================');

  // ---------------------------------------------------------------
  console.log('\n=== A1. 鲜菇采收考勤跳过（源码结构 + 真实判定函数场景）===');
  {
    const src = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx'), 'utf8');
    check('A1-a 导入 isEmployeeActiveOn + isEmployeePresentOn', /import\s*\{\s*isEmployeeActiveOn\s*,\s*isEmployeePresentOn\s*\}\s*from\s*'@\/data\/personnel'/.test(src));
    check('A1-b useAppData 取出 attendanceRecords', /const\s*\{\s*employees\s*,\s*attendanceRecords\s*\}\s*=\s*useAppData\(\)/.test(src));

    // 抽出两个生成函数的函数体（以 useCallback( ... , [deps]) 为界，按注释定位起止）
    function bodyBetween(startMarker, endMarker) {
      const i = src.indexOf(startMarker);
      const j = src.indexOf(endMarker, i);
      return i >= 0 && j > i ? src.slice(i, j) : '';
    }
    const grp = bodyBetween('const ensureGroupRows = useCallback', 'const newRows: IHarvestRecord[] = names.slice(0, groupSize)');
    const all = bodyBetween('const generateAllGroupRows = useCallback', 'names.slice(0, groupSize).forEach');
    for (const [label, body] of [['生成本组当日记录(ensureGroupRows)', grp], ['一键生成当日记录(generateAllGroupRows)', all]]) {
      const iA = body.indexOf('isEmployeeActiveOn');
      const iP = body.indexOf('isEmployeePresentOn');
      check(`A1-c ${label} 叠加考勤判定`, iP >= 0);
      check(`A1-d ${label} 顺序=先离职后考勤`, iA >= 0 && iP > iA, `iActive=${iA} iPresent=${iP}`);
      check(`A1-e ${label} 无档案保留(未找到档案 return true)`, /if\s*\(\s*!emp\s*\)\s*return\s*true/.test(body));
      check(`A1-f ${label} 未出勤计数 skippedLeaveCount/Total`, /skippedLeave/.test(body));
    }
    // 渲染分母修正
    check('A1b 渲染人均产能分母改实际行数',
      /const groupSize = groupRows\.length > 0 \? groupRows\.length : \(group\.members\.length \|\| 3\)/.test(src));
    check('A1b-label 界面标签使用该 groupSize ÷N人', /÷\{groupSize\}人/.test(src));

    // 用真实判定函数复现生成场景（组件过滤链语义）
    const employees = [
      emp('a1', 'A1', '采收一组', '鲜菇采收工'),
      emp('a2', 'A2', '采收一组', '鲜菇采收工'),
      emp('a3', 'A3', '采收一组', '鲜菇采收工'),
      emp('r1', 'R1', '采收一组', '鲜菇采收工', { resignationDate: '2026-09-01' }),
    ];
    function harvestFilter(members, recs, y, m, d) {
      return members.filter((nm0) => {
        const nm = nm0.trim();
        if (!nm) return false;
        const e = employees.find(x => x.name === nm);
        if (!e) return true;                       // 无档案保留
        if (!M.isEmployeeActiveOn(e, y, m, d)) return false;
        if (!M.isEmployeePresentOn(e, recs, y, m, d)) return false;
        return true;
      });
    }
    // 场景1：A1 请假 → 只保留 A2/A3
    let recs = [att('a1', 10, 'leave'), att('a2', 10, 'full'), att('a3', 10, 'half')];
    eq('A1-g A1请假→只剩 A2/A3', harvestFilter(['A1', 'A2', 'A3'], recs, YEAR, MONTH, 10), ['A2', 'A3']);
    eq('A1-h A1缺勤→只剩 A2/A3', harvestFilter(['A1', 'A2', 'A3'], [att('a1', 10, 'absent'), att('a2', 10, 'full'), att('a3', 10, 'full')], YEAR, MONTH, 10), ['A2', 'A3']);
    eq('A1-i A1调休→只剩 A2/A3', harvestFilter(['A1', 'A2', 'A3'], [att('a1', 10, 'rest'), att('a2', 10, 'full'), att('a3', 10, 'full')], YEAR, MONTH, 10), ['A2', 'A3']);
    // 场景2：A1 无考勤记录 → 保留
    eq('A1-j 无考勤记录→保留', harvestFilter(['A1', 'A2'], [att('a2', 10, 'full')], YEAR, MONTH, 10), ['A1', 'A2']);
    // 场景3：离职 → 跳过
    eq('A1-k 已离职→跳过', harvestFilter(['R1', 'A2'], [], YEAR, MONTH, 10), ['A2']);
    // 场景4：不在档案 → 保留
    eq('A1-l 不在档案→保留', harvestFilter(['幽灵人', 'A2'], [], YEAR, MONTH, 10), ['幽灵人', 'A2']);
    check('A1-m NOT_PRESENT_STATUSES = rest/leave/absent', JSON.stringify(M.NOT_PRESENT_STATUSES) === JSON.stringify(['rest', 'leave', 'absent']));
  }

  // ---------------------------------------------------------------
  console.log('\n=== A1b. 分母口径：渲染行数 vs 工资分摊 recalcHarvestWages（N=rows.length）===');
  {
    // 3 人配置但只有 2 行：批次一总产量 300、单价 2 → 每人 300*2/2=300（按 2 分）
    const rows = [
      { id: 'r1', batchPrimaryTotalYield: 300, batchSecondaryTotalYield: 0, isOnLeave: false },
      { id: 'r2', batchPrimaryTotalYield: 300, batchSecondaryTotalYield: 0, isOnLeave: false },
    ];
    const w = M.recalcHarvestWages(rows, 2);
    check('A1b-N 每组工资按实际 2 行分摊 = 300', w.get('r1') === 300 && w.get('r2') === 300, `got ${w.get('r1')}/${w.get('r2')}`);
    // 若误按 3 人分摊则为 200
    check('A1b-反证 不是按 3 人分摊(≠200)', w.get('r1') !== 200);
  }

  // ---------------------------------------------------------------
  console.log('\n=== A2/A4. buildStageDayAdditions 前段一键生成（多岗位默认人员含离职/请假/无档案）===');
  {
    const employees = [
      emp('p1', '甲', '前段', '配料工'),
      emp('p2', '乙', '前段', '配料工'),
      emp('p3', '离职者', '前段', '配料工', { resignationDate: '2026-09-01' }),
      emp('p4', '缺勤者', '前段', '配料工'),
    ];
    const attendanceRecords = [att('p4', 10, 'leave')];
    const prices = {
      phase1: [
        { name: '配料工', unit: '袋', price: 0.5, defaultWorkers: ['甲', '离职者', '缺勤者', '无档案者', '乙'] },
        { name: '装袋工', unit: '袋', price: 0.3, defaultWorkers: [] },
      ],
    };
    const r = M.buildStageDayAdditions({
      stageKey: 'phase1', year: YEAR, month: MONTH, day: 10, prices,
      employees, attendanceRecords, existingNames: new Set(), defaultQuantity: 500,
    });
    eq('A2-a 生成人数=3（甲+无档案者+乙）', r.addedCount, 3);
    eq('A2-b 生成行姓名', r.additions.map(a => a.name), ['甲', '无档案者', '乙']);
    eq('A2-c 跳过已离职=1', r.skippedResigned, 1);
    eq('A2-d 跳过未出勤=1', r.skippedNotPresent, 1);
    eq('A2-e 无默认人员岗位=1', r.noDefaultWorkerPositions, 1);
    eq('A2-f 扫描岗位=2', r.scannedPositions, 2);
    check('A2-g 行产量=默认产量 500', r.additions.every(a => a.quantity === 500));
    check('A2-h 单位固定 袋 / 非调休', r.additions.every(a => a.unit === '袋' && a.isOnLeave === false));

    // 幂等：已存在甲 → 跳过，不重复
    const r2 = M.buildStageDayAdditions({
      stageKey: 'phase1', year: YEAR, month: MONTH, day: 10, prices,
      employees, attendanceRecords, existingNames: new Set(['甲']), defaultQuantity: 500,
    });
    eq('A2-i 已存在甲→跳过(不重复)', r2.addedCount, 2);
    eq('A2-j 已存在计数=1', r2.skippedExisting, 1);

    // A4：默认产量未设置时填 0
    const r3 = M.buildStageDayAdditions({
      stageKey: 'phase3', year: YEAR, month: MONTH, day: 10,
      prices: { phase3: [{ name: '搔菌工', unit: '袋', price: 0.5, defaultWorkers: ['甲'] }] },
      employees, attendanceRecords, existingNames: new Set(), defaultQuantity: 0,
    });
    check('A4-a 未设默认产量→行产量=0', r3.additions.length === 1 && r3.additions[0].quantity === 0);
  }

  // ---------------------------------------------------------------
  console.log('\n=== A3. 第二阶段自动生成：幂等 + 产量继承 ===');
  {
    // 幂等守卫（复现组件 prev 守卫模式）+ hasStageDayRecords
    const recs = [];
    const additions = [{ stageKey: 'phase2', year: YEAR, month: MONTH, day: 10, name: '甲' }];
    const applyGuard = (prev) => prev.some(r => r.stageKey === 'phase2' && r.year === YEAR && r.month === MONTH && r.day === 10) ? prev : [...prev, ...additions];
    const a = applyGuard(recs);
    const b = applyGuard(a); // 第二次（StrictMode 双调用/重复切换）
    check('A3-a 首次追加 1 行', a.length === 1);
    check('A3-b 二次触发不重复（守卫返回原引用）', b.length === 1 && b === a);
    check('A3-c hasStageDayRecords 命中', M.hasStageDayRecords(a, 'phase2', YEAR, MONTH, 10) === true);
    check('A3-d hasStageDayRecords 未命中', M.hasStageDayRecords(a, 'phase2', YEAR, MONTH, 11) === false);
    check('A3-e hasStageDayRecords 阶段区分', M.hasStageDayRecords(a, 'phase1', YEAR, MONTH, 10) === false);
    // buildStageDayAdditions 在已存在快照下不产出重复
    const rr = M.buildStageDayAdditions({
      stageKey: 'phase2', year: YEAR, month: MONTH, day: 10,
      prices: { phase2: [{ name: '接种工', unit: '袋', price: 0.4, defaultWorkers: ['甲'] }] },
      employees: [emp('p1', '甲', '前段', '接种工')], attendanceRecords: [],
      existingNames: new Set(['甲']), defaultQuantity: 100,
    });
    check('A3-f 快照含甲→additions=0（不覆盖人工行）', rr.addedCount === 0 && rr.skippedExisting === 1);
  }
  {
    // 产量继承：phase2 缺省继承 phase1 昨日（F1）
    LS.clear();
    // 昨日 = 2026-10-09
    M.saveDefaultQuantities({ [M.makeDefaultQuantityKey('phase1', YEAR, MONTH, 9)]: 800 });
    eq('A3-g phase2 缺省继承 phase1 昨日=800', M.resolveStageDayDefaultQuantity('phase2', YEAR, MONTH, 10), 800);
    const map = M.loadDefaultQuantities();
    eq('A3-h getInheritedPhase2Default=800', M.getInheritedPhase2Default(map, YEAR, MONTH, 10), 800);
    // phase2 自身有值时优先
    M.saveDefaultQuantities({
      ...M.loadDefaultQuantities(),
      [M.makeDefaultQuantityKey('phase2', YEAR, MONTH, 10)]: 300,
    });
    eq('A3-i phase2 自身有值(300)优先', M.resolveStageDayDefaultQuantity('phase2', YEAR, MONTH, 10), 300);
    // 无任何默认产量 → 0
    LS.clear();
    eq('A3-j 无默认产量→0', M.resolveStageDayDefaultQuantity('phase2', YEAR, MONTH, 10), 0);
    eq('A3-k phase1 无值→0', M.resolveStageDayDefaultQuantity('phase1', YEAR, MONTH, 10), 0);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B. 27 列结构（顺序 / 3 栏归属 / 第 23 列显示名 / 不可隐藏）===');
  {
    const cols = M.TOTAL_WAGE_COLUMNS;
    eq('B1-a 列数=27', cols.length, 27);
    const g = { basic: 0, attendance: 0, wage: 0 };
    cols.forEach(c => g[c.group]++);
    eq('B1-b 基础信息栏=7', g.basic, 7);
    eq('B1-c 出勤信息栏=4', g.attendance, 4);
    eq('B1-d 工资核算栏=16', g.wage, 16);
    // 顺序：前三栏连续
    eq('B1-e 列顺序=前7基础/再4出勤/再16工资',
      cols.map(c => c.group).join(','), [...Array(7).fill('basic'), ...Array(4).fill('attendance'), ...Array(16).fill('wage')].join(','));
    eq('B1-f 第23列显示名=鹿茸菇计时（元）', cols[22].label, '鹿茸菇计时（元）');
    eq('B1-g 第1列=序号', cols[0].label, '序号');
    eq('B1-h 第2列=姓名', cols[1].label, '姓名');
    check('B1-i 序号/姓名不可隐藏', cols.find(c => c.id === 'seq').hideable === false && cols.find(c => c.id === 'name').hideable === false);
    check('B1-j 其余列可隐藏', cols.filter(c => c.id !== 'seq' && c.id !== 'name').every(c => c.hideable === true));
    // 人工列（9 个）与列定义一致
    const editableIds = cols.filter(c => c.editable).map(c => c.id).sort();
    eq('B1-k 可编辑列=9 个人工列+核算方式(10)',
      editableIds, ['calcMode', 'fullAttendanceBonus', 'holidayBonus', 'lingguAttendPay', 'lingguTimedDays', 'lingguTimedHours', 'lingguTimedPay', 'pieceBonus', 'shuangbaoAttendDays', 'shuangbaoAttendPay'].sort());
  }

  // ---------------------------------------------------------------
  console.log('\n=== B2/9. 防重复计数：移库金额只计一次 & 第18列不含移库（数值级证据）===');
  {
    LS.clear();
    const e1 = emp('e1', '甲', '生产部', '包装工');
    // S1：仅移库
    const s1 = bw([], {
      employees: [e1],
      stageRecords: [{ stageKey: 'freshPack', position: '移库转运', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 55, dailyWage: 110, unit: '架' }],
    });
    const r1 = recName(s1.rows, '甲');
    eq('B9-a 仅移库：计件工资=0', r1.pieceWage, 0);
    eq('B9-b 仅移库：第18列产量=0（不含移库）', r1.monthlyPieceQty, 0);
    eq('B9-c 仅移库：移库金额=110', r1.moveWage, 110);
    eq('B9-d 仅移库：移库产量=55', r1.moveQuantity, 55);
    eq('B9-e 鹿茸菇合计工资=110（移库只计一次，非 220）', r1.lingguTotalWage, 110);
    check('B9-f 反证：合计 ≠ 220（未重复计入计件工资）', r1.lingguTotalWage !== 220);
    eq('B9-g 总工资=110（无孢菇）', r1.totalWage, 110);

    // S2：移库 + 普通计件
    const s2 = bw([], {
      employees: [e1],
      stageRecords: [
        { stageKey: 'freshPack', position: '移库转运', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 55, dailyWage: 110, unit: '架' },
        { stageKey: 'phase1', position: '配料工', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 100, dailyWage: 50, unit: '袋' },
      ],
    });
    const r2 = recName(s2.rows, '甲');
    eq('B9-h 第19列计件工资=50（不含移库）', r2.pieceWage, 50);
    eq('B9-i 第18列产量=100（不含移库 55）', r2.monthlyPieceQty, 100);
    eq('B9-j 移库金额=110', r2.moveWage, 110);
    eq('B9-k 鹿茸菇合计=160（110移库 + 50计件）', r2.lingguTotalWage, 160);
    check('B9-l 反证：合计 ≠ 270（移库未被计件工资重算）', r2.lingguTotalWage !== 270);
  }
  {
    // 移库产量按当日出勤人数均分（硬共享）
    const e1 = emp('e1', '甲', '生产部', '包装工');
    const e2 = emp('e2', '乙', '生产部', '包装工');
    const s = bw([], {
      employees: [e1, e2],
      stageRecords: [
        { stageKey: 'freshPack', position: '移库转运', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 55, dailyWage: 110, unit: '架' },
        { stageKey: 'freshPack', position: '移库转运', name: '乙', year: YEAR, month: MONTH, day: 1, quantity: 55, dailyWage: 110, unit: '架' },
      ],
    });
    eq('B2-a 移库产量均分 55/2=27.5（甲）', recName(s.rows, '甲').moveQuantity, 27.5);
    eq('B2-b 移库产量均分 55/2=27.5（乙）', recName(s.rows, '乙').moveQuantity, 27.5);
    eq('B2-c 每人移库金额=110', recName(s.rows, '甲').moveWage, 110);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B14. 班组长列（第14列）独立复算 ===');
  {
    const e1 = emp('e1', '甲', '生产部', '班长');
    const e2 = emp('e2', '乙', '生产部', '包装工');
    const records = [
      { stageKey: 'phase1', position: '配料工', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 1, dailyWage: 200 },
      { stageKey: 'phase1', position: '配料工', name: '乙', year: YEAR, month: MONTH, day: 1, quantity: 1, dailyWage: 100 },
    ];
    const s = bw([], {
      employees: [e1, e2], stageRecords: records,
      teamLeader: { coefficient: 1.1, leaders: ['甲'] },
    });
    // 独立复算：部门当日计件合计(不含班组长自身)=100；出勤人数=2 → 100/2=50；×1.1=55
    eq('B14-a 班组长(甲)=55', recName(s.rows, '甲').teamLeaderWage, 55);
    eq('B14-b 非班组长(乙)=0', recName(s.rows, '乙').teamLeaderWage, 0);
    check('B14-c 反证：不含班组长自身（若含则为 165）', recName(s.rows, '甲').teamLeaderWage !== 165);
    // 系数可改
    const s2 = bw([], {
      employees: [e1, e2], stageRecords: records,
      teamLeader: { coefficient: 2, leaders: ['甲'] },
    });
    eq('B14-d 系数=2 → 100/2×2=100', recName(s2.rows, '甲').teamLeaderWage, 100);
    // 部门取本人部门（与页面部门筛选无关）：deptFilter 变化不改变结果
    const s3 = bw([], {
      employees: [e1, e2], stageRecords: records, deptFilter: '生产部',
      teamLeader: { coefficient: 1.1, leaders: ['甲'] },
    });
    eq('B14-e 页面部门筛选不影响班组长口径', recName(s3.rows, '甲').teamLeaderWage, 55);
    // 半天计 1 人：丙 half 加一个 head
    const e3 = emp('e3', '丙', '生产部', '包装工');
    const s4 = bw([], {
      employees: [e1, e2, e3], stageRecords: records,
      attendanceRecords: [att('e3', 1, 'half')],
      teamLeader: { coefficient: 1.1, leaders: ['甲'] },
    });
    // heads={甲,乙,丙}=3 → 100/3×1.1=36.6667→36.67
    eq('B14-f 半天计 1 人（100/3×1.1=36.67）', recName(s4.rows, '甲').teamLeaderWage, 36.67);
    // 直接调用纯函数独立复算
    const direct = M.calcTeamLeaderMonthlyWage({
      leaderName: '甲', department: '生产部', year: YEAR, month: MONTH,
      stageRecords: records, employees: [e1, e2], attendanceRecords: [], coefficient: 1.1,
    });
    eq('B14-g calcTeamLeaderMonthlyWage 直接复算=55', direct, 55);
    // 非班组长恒为 0（按纯函数传非名单人无意义，此处验证 build 层）
    check('B14-h 非名单人不计班组长', recName(s.rows, '乙').teamLeaderWage === 0);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B11/B3. 单小时金额 + 除零保护 ===');
  {
    const e1 = emp('e1', '甲', '生产部', '包装工');
    const s = bw([], {
      employees: [e1],
      attendanceRecords: [att('e1', 1, 'full'), att('e1', 2, 'full', 4)],
      stageRecords: [{ stageKey: 'phase1', position: '配料工', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 1, dailyWage: 50 }],
    });
    const r = recName(s.rows, '甲');
    eq('B11-a 计件出勤(天)=2', r.pieceAttendDays, 2);
    eq('B11-b 出勤超时(小时)=4', r.overtimeHours, 4);
    eq('B11-c 合计出勤=2×8+4=20', r.totalAttendHours, 20);
    eq('B11-d 单小时金额=50/20=2.5', r.hourlyRate, 2.5);

    // 除零：有计件、无考勤、非置灰 → 合计出勤 0 → 单小时 0（非 NaN/Infinity）
    const s2 = bw([], {
      employees: [e1],
      stageRecords: [{ stageKey: 'phase1', position: '配料工', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 1, dailyWage: 50 }],
    });
    const r2 = recName(s2.rows, '甲');
    check('B11-e 合计出勤=0', r2.totalAttendHours === 0);
    check('B11-f 分母0→单小时=0（无 NaN/Infinity）', r2.hourlyRate === 0 && Number.isFinite(r2.hourlyRate));
    check('B11-g totals 单小时非 NaN', Number.isFinite(s2.totals.hourlyRateTotal));

    // 合计行单小时 = 总鹿茸菇合计工资 ÷ 总合计出勤（加权限值）
    const e2 = emp('e2', '乙', '生产部', '包装工');
    const s3 = bw([], {
      employees: [e1, e2],
      attendanceRecords: [att('e1', 1, 'full'), att('e2', 1, 'full')],
      stageRecords: [
        { stageKey: 'phase1', position: '配料工', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 1, dailyWage: 50 },
        { stageKey: 'phase1', position: '配料工', name: '乙', year: YEAR, month: MONTH, day: 1, quantity: 1, dailyWage: 150 },
      ],
    });
    // 总鹿茸菇合计=200，总合计出勤=16 → 12.5
    eq('B11-h 合计行单小时=200/16=12.5', s3.totals.hourlyRateTotal, 12.5);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B12. 置灰规则（计时/包月 → 出勤信息栏 4 列=0）===');
  {
    const e1 = emp('e1', '甲', '生产部', '包装工');
    const base = {
      employees: [e1],
      attendanceRecords: [att('e1', 1, 'full'), att('e1', 2, 'full', 4)],
      stageRecords: [{ stageKey: 'phase1', position: '配料工', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 1, dailyWage: 50 }],
    };
    const sm = bw([], { ...base, modes: { 甲: 'time' } });
    const rm = recName(sm.rows, '甲');
    check('B12-a time → grayAttendInfo', rm.grayAttendInfo === true);
    eq('B12-b time → 4 列全 0', [rm.pieceAttendDays, rm.overtimeHours, rm.totalAttendHours, rm.hourlyRate], [0, 0, 0, 0]);
    const smm = bw([], { ...base, modes: { 甲: 'monthly' } });
    check('B12-c monthly → grayAttendInfo', recName(smm.rows, '甲').grayAttendInfo === true);
    const sp = bw([], { ...base, modes: { 甲: 'piece' } });
    const rp = recName(sp.rows, '甲');
    check('B12-d piece → 不置灰', rp.grayAttendInfo === false);
    eq('B12-e piece → 正常出勤 2×8+4=20 小时', rp.totalAttendHours, 20);
    const smix = bw([], { ...base, modes: { 甲: 'mixed' } });
    check('B12-f mixed → 不置灰', recName(smix.rows, '甲').grayAttendInfo === false);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B14/26. 合计公式 + 人工列参与计算 ===');
  {
    const e1 = emp('e1', '甲', '生产部', '包装工');
    const manual = {
      fullAttendanceBonus: { '2026-10': { 甲: 30 } },
      lingguAttendPay: { '2026-10': { 甲: 20 } },
      shuangbaoAttendPay: { '2026-10': { 甲: 40 } },
    };
    const s = bw([], {
      employees: [e1], manual,
      stageRecords: [
        { stageKey: 'freshPack', position: '移库转运', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 55, dailyWage: 110, unit: '架' },
        { stageKey: 'phase1', position: '配料工', name: '甲', year: YEAR, month: MONTH, day: 1, quantity: 1, dailyWage: 50 },
      ],
    });
    const r = recName(s.rows, '甲');
    // 鹿茸菇合计 = 移库110 + 班组长0 + 满勤30 + 计件0 + 节假日0 + 计件工资50 + 茸菇出勤20 + 茸菇计时0 = 210
    eq('B14-i 鹿茸菇合计=210', r.lingguTotalWage, 210);
    eq('B14-j 总工资=210+双孢菇出勤40=250', r.totalWage, 250);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B15. 人员范围 = 有出勤 ∪ 有计件 ===');
  {
    const e1 = emp('e1', '甲', '生产部', '包装工');
    const e2 = emp('e2', '乙', '生产部', '包装工');
    const e3 = emp('e3', '丙', '生产部', '包装工');
    const s = bw([], {
      employees: [e1, e2, e3],
      attendanceRecords: [att('e1', 1, 'full')],                    // 甲：仅出勤
      stageRecords: [{ stageKey: 'phase1', position: '配料工', name: '乙', year: YEAR, month: MONTH, day: 1, quantity: 1, dailyWage: 50 }], // 乙：仅计件
    });
    const names = s.rows.map(r => r.name).sort();
    eq('B15-a 行=有出勤∪有计件（甲,乙）', names, ['乙', '甲'].sort());
    check('B15-b 丙(无出勤无计件)被排除', !names.includes('丙'));
  }

  // ---------------------------------------------------------------
  console.log('\n=== B16. 在职状态 + 性别推算 ===');
  {
    const e1 = emp('e1', '甲', '生产部', '包装工');
    const e2 = emp('e2', '乙', '生产部', '包装工', { resignationDate: '2026-10-15' });
    const s = bw([], {
      employees: [e1, e2],
      attendanceRecords: [att('e1', 1, 'full'), att('e2', 1, 'full')],
    });
    eq('B16-a 有离职日期→离职', recName(s.rows, '乙').employmentStatus, '离职');
    eq('B16-b 无离职日期→在职', recName(s.rows, '甲').employmentStatus, '在职');
    eq('B16-c 身份证第17位奇=男', M.genderFromIdCard('110101199003071234'), '男');
    eq('B16-d 身份证第17位偶=女', M.genderFromIdCard('11010119900307' + '2' + '34'), '女');
    eq('B16-e 无身份证→空', M.genderFromIdCard(''), '');
  }

  // ---------------------------------------------------------------
  console.log('\n=== B13. 显示格式（空→0；元2位/架天小时1位/序号整数）===');
  {
    eq('B13-a formatMoney(undefined)=0.00', M.formatMoney(undefined), '0.00');
    eq('B13-b formatMoney(NaN)=0.00', M.formatMoney(NaN), '0.00');
    eq('B13-c formatMoney(1234.5)=1234.50', M.formatMoney(1234.5), '1234.50');
    eq('B13-d formatFloat1(undefined)=0.0', M.formatFloat1(undefined), '0.0');
    eq('B13-e formatFloat1(Infinity)=0.0', M.formatFloat1(Infinity), '0.0');
    eq('B13-f formatFloat1(55.5)=55.5', M.formatFloat1(55.5), '55.5');
    eq('B13-g formatFloat1(0.04)=0.0', M.formatFloat1(0.04), '0.0');
    eq('B13-h formatInt(2.4)=2', M.formatInt(2.4), '2');
    // 各列 get 取值：无数据不返回空串（数值列）
    const e1 = emp('e1', '甲', '生产部', '包装工');
    const s = bw([], { employees: [e1], attendanceRecords: [att('e1', 1, 'full')] });
    const r = recName(s.rows, '甲');
    let anyBlank = false, anyDash = false;
    for (const c of M.TOTAL_WAGE_COLUMNS) {
      if (c.group === 'basic') continue; // 文本列除外
      const v = String(c.get(r));
      if (v === '' || v === '—' || v === 'NaN') anyBlank = true;
      if (v.includes('—')) anyDash = true;
    }
    check('B13-i 数值列无空白/无 —/无 NaN', !anyBlank && !anyDash);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B4. 列配置（显隐/排序/恢复默认/持久化/自愈）===');
  {
    LS.clear();
    const def = M.loadColumnConfig();
    eq('B4-a 默认=27 列全显示', [def.order.length, def.hidden.length], [27, 0]);
    // 保存往返
    const custom = { order: [...def.order].reverse(), hidden: ['position', 'gender'] };
    M.saveColumnConfig(custom);
    const loaded = M.loadColumnConfig();
    check('B4-b 持久化往返（顺序保留）', loaded.order[0] === def.order[26]);
    eq('B4-c 持久化往返（隐藏保留）', loaded.hidden.sort(), ['gender', 'position']);
    // 损坏数据自愈
    localStorage.setItem('total_wage_columns_v2', '{not json');
    const healed = M.loadColumnConfig();
    eq('B4-d 坏 JSON→回退默认（27 列）', healed.order.length, 27);
    // 未知 id + 缺失 id + 强制 seq/name 可见
    localStorage.setItem('total_wage_columns_v2', JSON.stringify({ order: ['name', 'bogus', 'seq'], hidden: ['seq', 'name', 'bogus'] }));
    const healed2 = M.loadColumnConfig();
    eq('B4-e 未知 id 剔除+缺失补全', healed2.order.length, 27);
    check('B4-f seq/name 强制可见', !healed2.hidden.includes('seq') && !healed2.hidden.includes('name'));
    check('B4-g 未知隐藏 id 剔除', !healed2.hidden.includes('bogus'));
    // 恢复默认
    const rd = M.resetColumnConfig();
    eq('B4-h 恢复默认=27', rd.order.length, 27);
    eq('B4-i 恢复默认后读回=27', M.loadColumnConfig().order.length, 27);
    const keys = M.MANUAL_COLUMN_KEYS;
    check('B4-j COLUMN_CONFIG_KEY=total_wage_columns_v2', M.COLUMN_CONFIG_KEY === 'total_wage_columns_v2');
  }

  // ---------------------------------------------------------------
  console.log('\n=== B17. 9 个人工列（可编辑 + 每列独立 key + 持久化 + 无数据显示 0）===');
  {
    LS.clear();
    const ids = M.MANUAL_COLUMN_IDS;
    eq('B17-a 人工列=9', ids.length, 9);
    const keySet = new Set(Object.values(M.MANUAL_COLUMN_KEYS));
    eq('B17-b 9 个 key 互不相同', keySet.size, 9);
    // 逐列写读
    let allOk = true;
    ids.forEach((id, i) => {
      const store = M.setManualValue({}, id, '2026-10', '甲', (i + 1) * 3);
      M.saveManualColumn(id, store[id]);
      const reload = M.loadManualColumns();
      if (M.getManualValue(reload, id, '2026-10', '甲') !== (i + 1) * 3) allOk = false;
    });
    check('B17-c 9 列逐列独立持久化往返正确', allOk);
    // 无数据显 0
    eq('B17-d 无数据 getManualValue=0', M.getManualValue(M.loadManualColumns(), 'pieceBonus', '2026-10', '不存在'), 0);
    eq('B17-e 无数据→build 行取 0', (() => {
      const s = bw([], { employees: [emp('e1', '甲', '生产部', '包装工')], attendanceRecords: [att('e1', 1, 'full')] });
      return recName(s.rows, '甲').pieceBonus;
    })(), 0);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B18. 导出矩阵（表头=当前列配置 + 三栏 merges）===');
  {
    const e1 = emp('e1', '甲', '生产部', '包装工');
    const s = bw([], { employees: [e1], attendanceRecords: [att('e1', 1, 'full')] });
    const cols = M.TOTAL_WAGE_COLUMNS;
    const mtx = M.buildExportMatrix({ year: YEAR, month: MONTH, rows: s.rows, columns: cols, totals: s.totals });
    eq('B18-a 表头行数=2 行', mtx.data.length - 1 - s.rows.length, 2); // group+header
    eq('B18-b 第0行分组表头', [mtx.data[0][0], mtx.data[0][7], mtx.data[0][11]], ['基础信息栏', '出勤信息栏', '工资核算栏']);
    eq('B18-c 第1行列名=列配置标签', mtx.data[1].slice(0, 3), ['序号', '姓名', '岗位']);
    eq('B18-d merges=3 段', mtx.merges, [
      { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
      { s: { r: 0, c: 7 }, e: { r: 0, c: 10 } },
      { s: { r: 0, c: 11 }, e: { r: 0, c: 26 } },
    ]);
    const totalRow = mtx.data[mtx.data.length - 1];
    check('B18-e 合计行姓名列=合计（1 人）', String(totalRow[1]).startsWith('合计（1 人）'));
    // 隐藏若干列后 merges 动态
    const vis = cols.filter(c => !['gender', 'moveQuantity', 'moveWage'].includes(c.id));
    const mtx2 = M.buildExportMatrix({ year: YEAR, month: MONTH, rows: s.rows, columns: vis, totals: s.totals });
    eq('B18-f 隐藏3列后列数=24', mtx2.data[1].length, 24);
    check('B18-g colSpan 随可见列动态（基础信息栏=6）', mtx2.merges[0].e.c - mtx2.merges[0].s.c + 1 === 6);
    check('B18-h 导出表头含 鹿茸菇计时（元）', mtx.data[1].includes('鹿茸菇计时（元）'));
  }

  // ---------------------------------------------------------------
  console.log('\n=== B20. 导入（按列名识别 9 人工列+核算方式；不覆盖计算列；跳过合计行；旧列提示）===');
  {
    const colMatch = M.createColMatch();
    const known = new Set(['甲', '乙']);
    const header = ['序号', '姓名', '核算方式', '满勤绩效（元）', '计件绩效(元)', '鹿茸菇计时（元）', '双孢菇出勤（天）', '本机计算列'];
    const table = [
      ['基础信息栏', '', '', '工资核算栏', '', '', '', ''],
      header,
      [1, '甲', '计件', 5, 6, 7, 8, 999],
      [2, '乙', '计时', 1, 2, 3, 4, 888],
      ['', '合计（2 人）', '', 6, 8, 10, 12, 1887],
    ];
    const res = M.parseImportMatrix(table, known, colMatch);
    check('B20-a 识别成功（非 error）', !('error' in res));
    eq('B20-b 覆盖人数=2', res.appliedCount, 2);
    eq('B20-c 甲 满勤绩效=5', res.manualPatch.fullAttendanceBonus['甲'], 5);
    eq('B20-d 乙 计件绩效=2（含半角括号容错）', res.manualPatch.pieceBonus['乙'], 2);
    eq('B20-e 甲 鹿茸菇计时(元)=7', res.manualPatch.lingguTimedPay['甲'], 7);
    eq('B20-f 甲 双孢菇出勤天=8', res.manualPatch.shuangbaoAttendDays['甲'], 8);
    eq('B20-g 核算方式覆盖 甲=piece', res.modePatch['甲'], 'piece');
    eq('B20-h 合计行不被写入', res.manualPatch.fullAttendanceBonus['合计（2 人）'], undefined);
    // 计算列不识别
    check('B20-i 计算列（本机计算列）未被识别覆盖', !('本机计算列' in (res.manualPatch.fullAttendanceBonus || {})));
    // 旧列提示
    const legacy = M.parseImportMatrix([
      ['姓名', '奖惩金额', '加班小时', '计时天数', '满勤绩效（元）'],
      ['甲', 1, 2, 3, 4],
    ], known, colMatch);
    check('B20-j 旧列命中提示（奖惩/加班小时/计时天数）', !('error' in legacy) && legacy.legacyColumnsDetected.length >= 3);
    // 未知人员
    const unk = M.parseImportMatrix([['姓名', '满勤绩效（元）'], ['幽灵', 5]], known, colMatch);
    eq('B20-k 未匹配人员计入 unknownNames', unk.unknownNames, ['幽灵']);
    // 缺姓名列报错
    const bad = M.parseImportMatrix([['foo'], [1]], known, colMatch);
    check('B20-l 无姓名列→error', 'error' in bad);
    // 归一化
    check('B20-m 全角括号归一化', M.normalizeHeader('满勤绩效（元）') === '满勤绩效(元)');
  }

  // ---------------------------------------------------------------
  console.log('\n=== B21/22. 内置「移库转运」岗位幂等注入 ===');
  {
    LS.clear();
    const base = M.DEFAULT_POSITION_PRICES;
    const before = (base.freshPack || []).length;
    const a = M.ensureFreshPackBuiltinPosition(base);
    check('B21-a 首次注入 changed=true', a.changed === true);
    eq('B21-b 注入后 freshPack 多 1 个岗位', a.prices.freshPack.length, before + 1);
    const move = a.prices.freshPack.find(p => p.name === '移库转运');
    check('B21-c 岗位名=移库转运', !!move);
    eq('B21-d 单位=架', move.unit, '架');
    eq('B21-e 单价留空=0', move.price, 0);
    const b = M.ensureFreshPackBuiltinPosition(a.prices);
    check('B21-f 幂等：重复注入 changed=false', b.changed === false);
    eq('B21-g 幂等：数量不变', b.prices.freshPack.length, before + 1);
    // 已存在同名岗位不重复
    const withMove = { ...base, freshPack: [...base.freshPack, { id: 'x', name: '移库转运', unit: '架', price: 9 }] };
    const c = M.ensureFreshPackBuiltinPosition(withMove);
    check('B21-h 已存在同名→不重复注入', c.changed === false && c.prices.freshPack.filter(p => p.name === '移库转运').length === 1);
    // loadPositionPrices 返回含移库转运
    const loaded = M.loadPositionPrices();
    check('B21-i loadPositionPrices 含移库转运', loaded.freshPack.some(p => p.name === '移库转运'));
  }

  // ---------------------------------------------------------------
  console.log('\n=== B7. 旧功能下线（旧列不出现；旧 key 保留；旧数据加载不抛错）===');
  {
    const page = fs.readFileSync(path.join(ROOT, 'src/pages/TotalWagePage/TotalWagePage.tsx'), 'utf8');
    // 剥离注释后再判定：旧列名只允许出现在文档注释中，不得出现在 UI / 列定义 / 取值逻辑
    const pageCode = page.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    for (const gone of ['借调工资', '奖惩金额', '加班工资']) {
      check(`B7-a 页面代码(去注释)不再出现旧列「${gone}」`, !pageCode.includes(gone));
    }
    check('B7-a2 旧列名仅存在于注释（原始文件含旧列名，去注释后消失）',
      /借调工资|奖惩金额|加班工资/.test(page) && !/借调工资|奖惩金额|加班工资/.test(pageCode));
    check('B7-b 旧「工资设定」UI 已下线（无该字样 UI）', !/工资设定/.test(page) || /旧「工资设定」/.test(page));
    // 旧 key 常量保留
    for (const k of ['total_wage_settings', 'total_wage_reward_penalties', 'total_wage_overtime_hours', 'total_wage_time_days']) {
      check(`B7-c 旧 key 常量保留 ${k}`, page.includes(k));
    }
    // 旧数据（含旧 key 脏数据）加载不抛错：写入后调用 buildTotalWageRows
    LS.clear();
    localStorage.setItem('total_wage_settings', '{bad json');
    localStorage.setItem('total_wage_reward_penalties', JSON.stringify({ '2026-10': { 甲: 'NaN' } }));
    localStorage.setItem('total_wage_time_days', JSON.stringify(['not-an-object']));
    let threw = false;
    try {
      bw([], { employees: [emp('e1', '甲', '生产部', '包装工')], attendanceRecords: [att('e1', 1, 'full')] });
    } catch (e) { threw = true; }
    check('B7-d 含旧 key 脏数据加载不抛错', !threw);
    // 旧 key 未被删除
    check('B7-e 旧 key 仍在 localStorage', localStorage.getItem('total_wage_settings') !== null);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B. userDataBackup 合并口径（9 人工列本地优先；纯设置为服务器覆盖）===');

  // 通过源码断言校验登记（运行时导出成员，避免重依赖）
  {
    const src = fs.readFileSync(path.join(ROOT, 'src/services/userDataBackup.ts'), 'utf8');
    const manualKeys = Object.values(M.MANUAL_COLUMN_KEYS);
    for (const k of manualKeys) {
      check(`B18-i 人工列登记 BACKUP_ITEMS: ${k}`, src.includes(`'${k}'`));
    }
    // MERGEABLE 白名单包含 9 个人工列
    const m = src.match(/const MERGEABLE_RECORD_DATA_TYPES = new Set<string>\(\[([\s\S]*?)\]\)/);
    const wl = m ? m[1] : '';
    let allIn = true;
    for (const k of manualKeys) { if (!wl.includes(`'${k}'`)) { allIn = false; console.log('       缺: ' + k); } }
    check('B18-j 9 个人工列加入本地优先合并白名单', allIn);
    // 纯设置为服务器覆盖（不在白名单）：列配置 / 班组长 / 性别覆盖
    check('B18-k total_wage_columns_v2 不在合并白名单（服务器覆盖）', !wl.includes('total_wage_columns_v2'));
    check('B18-l stage_team_leader_settings 不在合并白名单（服务器覆盖）', !wl.includes('stage_team_leader_settings'));
    check('B18-m total_wage_gender_overrides 不在合并白名单（服务器覆盖）', !wl.includes('total_wage_gender_overrides'));
  }

  // ---------------------------------------------------------------
  console.log('\n=== B27. 27 列结构总览（汇总）===');
  console.log(`  -> ${M.TOTAL_WAGE_COLUMNS.map(c => c.label).join(' | ')}`);

  // ---------------------------------------------------------------
  console.log('\n=== A5/结构. 回执文案三类分列 + 前段按钮/自动生成接线 + 隐藏整栏表头 ===');
  {
    const hsrc = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/HarvestPieceworkTable.tsx'), 'utf8');
    const i1 = hsrc.indexOf('const ensureGroupRows = useCallback');
    const i2 = hsrc.indexOf('const generateAllGroupRows = useCallback');
    const i3 = hsrc.indexOf('const applyPatchToGroup');
    const grp = hsrc.slice(i1, i2);
    const all = hsrc.slice(i2, i3);
    check('A5-a 生成本组回执含「已离职」「当日调休/请假/缺勤」', grp.includes('已离职') && grp.includes('当日调休/请假/缺勤'));
    check('A5-b 一键生成回执含「已离职」「当日调休/请假/缺勤」', all.includes('已离职') && all.includes('当日调休/请假/缺勤'));
    check('A5-c 一键生成回执含「已有记录未重新生成」提示', all.includes('已有记录未重新生成'));
    check('A5-d 单组回执含「未重新生成/请先清空本组」提示', grp.includes('未重新生成'));

    const ssrc = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/StagePieceworkTable.tsx'), 'utf8');
    check('A2-按钮 前段工具栏存在「一键生成当日记录」且绑定 handleOneClickGenerateDay',
      /一键生成当日记录/.test(ssrc) && /handleOneClickGenerateDay/.test(ssrc));
    check('A2-按钮 仅前段显示（isFrontStage && ...）', /isFrontStage && \([\s\S]{0,600}一键生成当日记录/.test(ssrc));
    check('A3-接线 handleSetDefaultQuantity 内含 phase1→phase2 生成分支',
      /const handleSetDefaultQuantity[\s\S]{0,900}stageKey === 'phase1' && qty > 0[\s\S]{0,600}buildStageDayAdditions/.test(ssrc));
    check('A3-接线 存在 phase2 挂载兜底 effect',
      /if \(stageKey !== 'phase2'\) return;[\s\S]{0,600}buildStageDayAdditions/.test(ssrc));
    check('A3-接线 幂等守卫（prev 内判当日 phase2 行）',
      /prev\.some\(r => r\.stageKey === 'phase2'[\s\S]{0,120}return prev/.test(ssrc));

    // buildStageDayAdditions 不改动 isOnLeave / 顶岗语义
    const r = M.buildStageDayAdditions({
      stageKey: 'phase1', year: YEAR, month: MONTH, day: 10,
      prices: { phase1: [{ name: '配料工', unit: '袋', price: 0.5, defaultWorkers: ['甲'] }] },
      employees: [emp('p1', '甲', '前段', '配料工')], attendanceRecords: [], existingNames: new Set(), defaultQuantity: 1,
    });
    check('A7-a 生成行 isOnLeave=false', r.additions.every(a => a.isOnLeave === false));
    check('A7-b 生成行 isSubstitute=false', r.additions.every(a => a.isSubstitute === false));

    // 隐藏整栏 → 该栏表头不渲染（复现 TotalWagePage.groupSegments 算法）
    const groupSegments = (cols) => {
      const segs = []; let i = 0;
      while (i < cols.length) {
        const g = cols[i].group; let j = i;
        while (j + 1 < cols.length && cols[j + 1].group === g) j += 1;
        segs.push({ group: g, span: j - i + 1 }); i = j + 1;
      }
      return segs;
    };
    const colsAll = M.TOTAL_WAGE_COLUMNS;
    const noWage = colsAll.filter(c => c.group !== 'wage');
    const segsNoWage = groupSegments(noWage);
    check('B16-a 隐藏整栏(工资核算栏)后该栏表头不渲染', !segsNoWage.some(s => s.group === 'wage'));
    eq('B16-b 剩余两栏 span=7/4', segsNoWage.map(s => s.span), [7, 4]);
    const onlyBasic = colsAll.filter(c => c.group === 'basic');
    check('B16-c 仅基础信息栏可见时只 1 段', groupSegments(onlyBasic).length === 1 && groupSegments(onlyBasic)[0].span === 7);
  }

  // ---------------------------------------------------------------
  console.log('\n=== B4/B5 结构. 列设置面板（拖拽/恢复默认/不可隐藏） + 班组长设置 UI ===');
  {
    const dlg = fs.readFileSync(path.join(ROOT, 'src/pages/TotalWagePage/ColumnSettingsDialog.tsx'), 'utf8');
    check('B4-drag1 使用原生 HTML5 draggable', /\bdraggable\b/.test(dlg));
    check('B4-drag2 有 onDragStart/onDrop 拖拽重排', /onDragStart=/.test(dlg) && /onDrop=/.test(dlg));
    check('B4-reset 一键恢复默认调用 resetColumnConfig', /resetColumnConfig/.test(dlg));
    check('B4-disable 姓名/序号勾选框禁用（disabled={!col.hideable}）', /disabled=\{!col\.hideable\}/.test(dlg));
    check('B4-group 按分组渲染（GROUP_ORDER basic/attendance/wage）', /\['basic', 'attendance', 'wage'\]/.test(dlg));

    const pps = fs.readFileSync(path.join(ROOT, 'src/pages/StageProductionPage/sections/PositionPriceSettings.tsx'), 'utf8');
    check('B5-a 班/组长系数区块存在', /班\/组长系数/.test(pps) && /coefficient/.test(pps));
    check('B5-b 班组长人员设置存在', /班组长人员设置/.test(pps) && /leaders/.test(pps));
    check('B5-c 系数默认 1.1（DEFAULT_TEAM_LEADER_COEFFICIENT 或 1.1 文案）', /1\.1/.test(pps));
    check('B5-d 改完即生效持久化 saveTeamLeaderSettings', /saveTeamLeaderSettings/.test(pps));
    check('B6-UI 岗位表按 STAGE_PIECEWORK_CONFIGS 渲染（含 freshPack，显示内置移库转运）',
      /STAGE_PIECEWORK_CONFIGS\.map/.test(pps) && /form\[cfg\.key\]\.map/.test(pps));
  }

  // ---------------------------------------------------------------
  results.pass = pass; results.fail = fail; results.warn = warn;
  results.failures = failures; results.warns = warns;
  fs.writeFileSync(path.join(TMP, 'result.json'), JSON.stringify(results, null, 2));

  console.log('\n==============================================================');
  console.log(` 结果：PASS ${pass} / FAIL ${fail} / WARN ${warn}`);
  console.log('==============================================================');
  fs.rmSync(bundle, { force: true });
})();

module.exports = { makeLocalStorage };
