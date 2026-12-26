/**
 * 绩效核算独立页拆分 QA 测试脚本（第 1 轮）
 *
 * 运行方式：node docs/qa-perfpage-test1-round1.cjs > logs/qa-perfpage-round1.log 2>&1
 *
 * 背景：绩效核算从 DataVerification.tsx 抽出为独立 section（PerformanceAudit.tsx），
 *       PieceworkPage.tsx TABS 在 verify 后新增 performance 页签。
 *
 * 测试内容：
 *   A. 动态（esbuild 现打包 src/services/performanceCalc.ts，无陈旧产物）：
 *      A1. PRD §4.4.6 示例（入职9/12、P1=60、P2=70、结算9月 → 900/660/1330/770）
 *      A2. 边界：1月31日入职大日号溢出（平年/闰年）、d=1、half=0.5 口径、
 *          主管/班长/组长排除、满月老员工、入职晚于结算月跳过
 *   B. 静态源码级断言（拆分完整性）：
 *      B1. DataVerification.tsx 不得残留绩效核算相关代码/标识
 *      B2. PerformanceAudit.tsx 必须包含核算页全部关键实现点
 *      B3. PieceworkPage.tsx 页签注册与挂载逻辑
 *      B4. performanceExport.ts 9 列表头与 PRD §4.4.2 逐字一致 + 文件名
 *      B5. userScopedStorage.ts / userDataBackup.ts 持久化登记未被误改
 */
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUTDIR = path.join(__dirname, '.qa-perfpage-tmp');
if (!fs.existsSync(OUTDIR)) fs.mkdirSync(OUTDIR, { recursive: true });

let passed = 0, failed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push({ name, detail }); console.log(`  FAIL  ${name}\n        -> ${detail}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);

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

function readSrc(rel) {
  return fs.readFileSync(path.join(SRC, rel), 'utf8');
}

// ==================== 考勤记录工具 ====================
function rec(empId, y, m, d, status) {
  return { employeeId: empId, date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, status, overtimeHours: 0 };
}
function recsRange(empId, y, m, d1, d2, status) {
  const out = [];
  for (let d = d1; d <= d2; d++) out.push(rec(empId, y, m, d, status));
  return out;
}

// ==================== A. performanceCalc 纯函数回归 ====================
const perf = bundleSrc(path.join(SRC, 'services/performanceCalc.ts'), 'perf.cjs');

section('A1. PRD §4.4.6 示例（入职9月12日、P1=60、P2=70、结算9月）');
{
  const att = [
    // 区间① 9/12~9/30：19 天中 15 天全勤（4 天 rest/leave/absent）
    ...recsRange('e1', 2026, 9, 12, 14, 'full'),
    rec('e1', 2026, 9, 15, 'rest'), rec('e1', 2026, 9, 16, 'rest'),
    ...recsRange('e1', 2026, 9, 17, 19, 'full'),
    rec('e1', 2026, 9, 20, 'leave'),
    ...recsRange('e1', 2026, 9, 21, 24, 'full'),
    rec('e1', 2026, 9, 25, 'absent'),
    ...recsRange('e1', 2026, 9, 26, 30, 'full'),                    // 15 个 full
    ...recsRange('e1', 2026, 10, 1, 11, 'full'),                    // 区间② 11 天
    ...recsRange('e1', 2026, 10, 12, 19, 'full'),                   // 区间③ 18 full + 2 half = 19 天
    rec('e1', 2026, 10, 20, 'half'), rec('e1', 2026, 10, 21, 'half'),
    ...recsRange('e1', 2026, 10, 22, 31, 'full'),
    ...recsRange('e1', 2026, 11, 1, 11, 'full'),                    // 区间④ 11 天
    rec('e1', 2026, 11, 12, 'full'),                                // 干扰：区间④外
    rec('e1', 2026, 9, 11, 'full'),                                 // 干扰：入职前
  ];
  const r = perf.calcPerformance(
    [{ id: 'e1', name: '张三', position: '采菇工', hireDate: '2026-09-12' }],
    att,
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 60, priceSecond: 70 },
    '2026-12-01',
  );
  check('A1-1 纳入 1 人，无跳过/排除', r.rows.length === 1 && r.skippedHiredAfter === 0 && r.excludedManagers === 0,
    `rows=${r.rows.length} skip=${r.skippedHiredAfter} exc=${r.excludedManagers}`);
  const row = r.rows[0];
  check('A1-2 区间①：出勤 15 天 → 第一个月绩效 900', row.attendanceDays === 15 && row.firstMonthAmount === 900,
    `days=${row.attendanceDays} amount=${row.firstMonthAmount}`);
  check('A1-3 区间②：10/1~10/11 出勤 11 天 → 补充 660', row.firstMonthSupplement === 660, `supplement=${row.firstMonthSupplement}`);
  check('A1-4 区间③：10/12~10/31 出勤 19 天（含2半天）→ 1330', row.secondMonthAmount === 1330, `second=${row.secondMonthAmount}`);
  check('A1-5 区间④：11/1~11/11 出勤 11 天 → 补充 770', row.secondMonthSupplement === 770, `secondSup=${row.secondMonthSupplement}`);
  check('A1-6 today=12/1 时 isPartial=false', row.isPartial === false, `isPartial=${row.isPartial}`);
  check('A1-7 settlementMonth 字段 = 2026-09', row.settlementMonth === '2026-09', row.settlementMonth);

  const r2 = perf.calcPerformance(
    [{ id: 'e1', name: '张三', position: '采菇工', hireDate: '2026-09-12' }],
    att,
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 60, priceSecond: 70 },
    '2026-11-01',
  );
  check('A1-8 today=11/1（区间④未完整）isPartial=true', r2.rows[0].isPartial === true, `isPartial=${r2.rows[0].isPartial}`);
}

section('A2. 边界回归（函数层未改动，抽测证明无回归）');
{
  // A2-1 大日号溢出：1月31日入职
  check('A2-1a getFullMonthDate(2026-01-31) = 2026-02-28（平年）',
    perf.getFullMonthDate('2026-01-31') === '2026-02-28', perf.getFullMonthDate('2026-01-31'));
  check('A2-1b getFullMonthDate(2024-01-31) = 2024-02-29（闰年）',
    perf.getFullMonthDate('2024-01-31') === '2024-02-29', perf.getFullMonthDate('2024-01-31'));
  const att31 = [
    rec('e3', 2026, 1, 31, 'full'),
    ...recsRange('e3', 2026, 2, 1, 27, 'full'),
    rec('e3', 2026, 2, 28, 'full'),
    ...recsRange('e3', 2026, 3, 1, 30, 'full'),
    rec('e3', 2026, 3, 31, 'full'),
  ];
  const r31 = perf.calcPerformance(
    [{ id: 'e3', name: '王五', position: '工人', hireDate: '2026-01-31' }],
    att31, { settlementYear: 2026, settlementMonth: 1, priceFirst: 10, priceSecond: 20 }, '2026-12-01');
  const row31 = r31.rows[0];
  check('A2-1c 大日号溢出：① 10 / ② 270 / ③ 20 / ④ 600',
    row31.attendanceDays === 1 && row31.firstMonthAmount === 10 && row31.firstMonthSupplement === 270
    && row31.secondMonthAmount === 20 && row31.secondMonthSupplement === 600,
    JSON.stringify(row31));

  // A2-2 half=0.5 口径
  const halfAtt = [
    rec('e5', 2026, 9, 1, 'full'), rec('e5', 2026, 9, 2, 'half'), rec('e5', 2026, 9, 3, 'half'),
    rec('e5', 2026, 9, 4, 'rest'), rec('e5', 2026, 9, 5, 'leave'), rec('e5', 2026, 9, 6, 'absent'),
    rec('e5', 2026, 9, 7, 'half'), rec('e5', 2026, 9, 8, 'half'), rec('e5', 2026, 9, 9, 'half'),
  ];
  check('A2-2 calcAttendanceDays：1 full + 5 half = 3.5（1位小数）',
    perf.calcAttendanceDays(halfAtt, 'e5', '2026-09-01', '2026-09-30') === 3.5,
    perf.calcAttendanceDays(halfAtt, 'e5', '2026-09-01', '2026-09-30'));

  // A2-3 主管/班长/组长排除
  const rMgr = perf.calcPerformance(
    [
      { id: 'm1', name: '甲', position: '车间主管', hireDate: '2026-09-01' },
      { id: 'm2', name: '乙', position: '一班班长', hireDate: '2026-09-01' },
      { id: 'm3', name: '丙', position: '采收一组组组长', hireDate: '2026-09-01' },
      { id: 'm4', name: '丁', position: '副组长（代）', hireDate: '2026-09-01' },
      { id: 'm5', name: '戊', position: '组员', hireDate: '2026-09-01' },
    ],
    recsRange('m1', 2026, 9, 1, 30, 'full'),
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 10, priceSecond: 20 }, '2026-12-01');
  check('A2-3 排除 4 名管理岗，仅组员入表（关键词子串匹配）',
    rMgr.excludedManagers === 4 && rMgr.rows.length === 1 && rMgr.rows[0].employeeId === 'm5',
    `exc=${rMgr.excludedManagers} rows=${JSON.stringify(rMgr.rows.map((x) => x.employeeId))}`);

  // A2-4 满月老员工：仅结算月出勤 × P1，其余列为 0
  const rOld = perf.calcPerformance(
    [{ id: 'o1', name: '老张', position: '采菇工', hireDate: '2024-01-01' }],
    recsRange('o1', 2026, 9, 1, 30, 'full'),
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 10, priceSecond: 20 }, '2026-12-01');
  const oRow = rOld.rows[0];
  check('A2-4 满月老员工：① 300 / ②③④ = 0 / isPartial=false',
    oRow.firstMonthAmount === 300 && oRow.firstMonthSupplement === 0
    && oRow.secondMonthAmount === 0 && oRow.secondMonthSupplement === 0 && oRow.isPartial === false,
    JSON.stringify(oRow));

  // A2-5 入职晚于结算月：跳过并计数
  const rSkip = perf.calcPerformance(
    [
      { id: 's1', name: '晚到', position: '工人', hireDate: '2026-10-01' },
      { id: 's2', name: '正常', position: '工人', hireDate: '2026-09-15' },
    ],
    recsRange('s2', 2026, 9, 15, 30, 'full'),
    { settlementYear: 2026, settlementMonth: 9, priceFirst: 10, priceSecond: 20 }, '2026-12-01');
  check('A2-5 入职晚于结算月：skippedHiredAfter=1，仅正常员工入表',
    rSkip.skippedHiredAfter === 1 && rSkip.rows.length === 1 && rSkip.rows[0].employeeId === 's2',
    `skip=${rSkip.skippedHiredAfter} rows=${rSkip.rows.length}`);
}

// ==================== B. 静态拆分完整性断言 ====================

section('B1. DataVerification.tsx 绩效残留清除');
{
  const src = readSrc('pages/PieceworkPage/sections/DataVerification.tsx');
  const forbidden = [
    ['performanceCalc', '绩效核算函数 import'],
    ['performanceExport', '绩效导出 import'],
    ['MonthPicker', '月份选择器'],
    ['perfMonth', '绩效月份 state'],
    ['priceFirst', '第一单价 state'],
    ['priceSecond', '第二单价 state'],
    ['perfResult', '核算结果 state'],
    ['mainTab', '旧 mainTab 残留'],
    ['绩效审核预览', '绩效预览 UI'],
    ['PERFORMANCE_DETAIL_HEADERS', '9 列表头引用'],
    ['performance_calc_settings', '设置持久化 key'],
  ];
  for (const [kw, desc] of forbidden) {
    check(`B1 清除残留：不含 ${kw}（${desc}）`, !src.includes(kw), `DataVerification.tsx 中发现 "${kw}"`);
  }
  // 数据核对页自身功能保留
  check('B1 保留：根容器 overflow-y-auto 页面级滚动', /className="flex-1 min-h-0 overflow-y-auto"/.test(src),
    '未找到 flex-1 min-h-0 overflow-y-auto');
  check('B1 保留：单 table 4 列结构（w-[22%]/w-[28%] 表头）',
    src.includes('w-[22%]') && src.includes('w-[28%]') && src.includes('<table'), '单 table 4 列结构缺失');
  check('B1 保留：异常整行高亮（tr className bg-yellow）', /<tr\s*\n?\s*key=\{idx\}\s*\n?\s*className=\{isAnomaly \? 'bg-yellow-200\/50' : ''\}/.test(src) || /isAnomaly \? 'bg-yellow-200\/50'/.test(src),
    '整行高亮缺失');
  check('B1 保留：核对按钮与 runVerification 调用', src.includes('runVerification') && src.includes('核对'), '核对功能缺失');
}

section('B2. PerformanceAudit.tsx 关键实现点');
{
  const src = readSrc('pages/PieceworkPage/sections/PerformanceAudit.tsx');
  const required = [
    ['import MonthPicker', 'MonthPicker 结算月份选择'],
    ["from '@/components/MonthPicker'", 'MonthPicker 引入路径'],
    ['calcPerformance', '核算函数调用'],
    ['exportPerformanceDetail', '导出函数调用'],
    ['PERFORMANCE_DETAIL_HEADERS', '9 列表头来源（预览表复用导出表头）'],
    ["getUserScopedKey(PERF_SETTINGS_KEY)", '用户隔离持久化读写'],
    ["'performance_calc_settings'", '设置持久化 key'],
    ['开始核算', '开始核算按钮'],
    ['导出明细表', '导出明细表按钮'],
    ['主管/班长/组长', '排除管理岗说明'],
    ['isPartial', '未完整区间标注'],
    ['bg-amber', 'isPartial 琥珀底'],
    ['未完整', '未完整徽标文案'],
    ['w-80', '左侧固定设置面板'],
    ['flex-1', '右侧自适应预览区'],
    ['overflow-y-auto', '预览区滚动'],
    ['setPerfResult', '核算结果写入 state'],
    ['toast.success', '汇总 toast'],
    ['skippedHiredAfter', '跳过计数进入 toast'],
    ['excludedManagers', '排除计数进入 toast'],
  ];
  for (const [kw, desc] of required) {
    check(`B2 必须包含：${kw}（${desc}）`, src.includes(kw), `PerformanceAudit.tsx 中未找到 "${kw}"`);
  }
  check('B2 导出按钮无结果时 disabled', /disabled=\{!perfResult \|\| perfResult\.rows\.length === 0\}/.test(src),
    '导出按钮 disabled 守卫缺失');
  check('B2 预览表头用 PERFORMANCE_DETAIL_HEADERS.map 渲染 9 列',
    /PERFORMANCE_DETAIL_HEADERS\.map\(\(h\) =>/.test(src), '表头 map 渲染缺失');
  check('B2 排除职责委托 calcPerformance（函数层 isManagementPosition 生效）',
    src.includes('calcPerformance(employees, attendanceRecords'), '核算调用参数不完整');
  check('B2 持久化写回 localStorage.setItem', src.includes('localStorage.setItem(getUserScopedKey(PERF_SETTINGS_KEY)'),
    '设置持久化写回缺失');
}

section('B3. PieceworkPage.tsx 页签注册');
{
  const src = readSrc('pages/PieceworkPage/PieceworkPage.tsx');
  check('B3 import PerformanceAudit', src.includes("import PerformanceAudit from './sections/PerformanceAudit';"),
    'PerformanceAudit import 缺失');
  // TABS 顺序：verify 之后下一项是 performance 且 label=绩效核算
  const orderRe = /\{ key: 'verify', label: '数据核对' \},\s*\{ key: 'performance', label: '绩效核算' \},/;
  check("B3 TABS 顺序：verify 后紧接 performance（label='绩效核算'）", orderRe.test(src),
    'TABS 中 verify 与 performance 顺序/标签不符');
  check("B3 TAB_COMPONENTS.performance = PerformanceAudit",
    /performance: PerformanceAudit,/.test(src), 'TAB_COMPONENTS 缺少 performance 注册');
  check('B3 mountedTabs 惰性挂载逻辑保留',
    src.includes("useRef<Set<string>>(new Set(['employee']))") && src.includes('mountedTabs.current.has(tab.key)')
    && src.includes('mountedTabs.current.add(key)'), 'mountedTabs 惰性挂载逻辑被破坏');
  check('B3 TAB_COMPONENTS 8 个页签齐全', ['employee', 'room', 'analysis', 'storage', 'verify', 'performance', 'numbers', 'settings']
    .every((k) => new RegExp(`${k}: `).test(src)), 'TAB_COMPONENTS 页签不全');
}

section('B4. performanceExport.ts 表头与文件名');
{
  const src = readSrc('utils/performanceExport.ts');
  const EXPECT_HEADERS = [
    '序号', '姓名', '入职日期', '结算月份', '结算月份出勤天数',
    '第一个月绩效金额', '第一个月绩效补充金额', '第二个月绩效金额', '第二个月绩效补充金额',
  ];
  check('B4 PERFORMANCE_DETAIL_HEADERS 共 9 列', (src.match(/'/g) || []).length >= 18, '表头数量异常');
  EXPECT_HEADERS.forEach((h) => {
    check(`B4 表头逐字一致：${h}`, src.includes(`'${h}'`), `缺少表头 "${h}"`);
  });
  check('B4 表头数组顺序正确', new RegExp(EXPECT_HEADERS.map((h) => `'${h}'`).join(',\\s*')).test(src.replace(/\n\s*/g, '')),
    '表头顺序与 PRD §4.4.2 不一致');
  check('B4 文件名格式：绩效审核明细表_YYYYMM.xlsx',
    src.includes('`绩效审核明细表_${ym}.xlsx`') && src.includes('padStart(2, \'0\')'), '文件名格式不符');
  check('B4 冻结首行（ySplit: 1）', src.includes('ySplit: 1'), '冻结首行缺失');
  check('B4 首行为表头（headerRowIndices: [0]）', src.includes('headerRowIndices: [0]'), '表头行标识缺失');
}

section('B5. 持久化登记未被误改');
{
  const scoped = readSrc('services/userScopedStorage.ts');
  check("B5 userScopedStorage.ts USER_SCOPED_KEYS 含 'performance_calc_settings'",
    /USER_SCOPED_KEYS[\s\S]*'performance_calc_settings'/.test(scoped), 'USER_SCOPED_KEYS 登记缺失');
  const backup = readSrc('services/userUserDataBackup.ts'.replace('userUserDataBackup', 'userDataBackup'));
  check("B5 userDataBackup.ts BACKUP_ITEMS 含 performance_calc_settings 条目",
    /dataType: 'performance_calc_settings', storage: 'localstorage', localStorageKey: 'performance_calc_settings', localStorageScope: 'user'/.test(backup),
    'BACKUP_ITEMS 条目缺失或字段被改');
  check('B5 userDataBackup.ts 标签「绩效核算设置」保留', backup.includes("performance_calc_settings: '绩效核算设置'"),
    'DATA_TYPE_LABELS/RESTORE_LABELS 标签缺失');
  const audit = readSrc('pages/PieceworkPage/sections/PerformanceAudit.tsx');
  check('B5 PerformanceAudit 使用同一 key（与登记一致）', audit.includes("'performance_calc_settings'"), 'key 不一致');
}

// ==================== 汇总 ====================
console.log(`\n==================== 汇总 ====================`);
console.log(`通过: ${passed}  失败: ${failed}  总计: ${passed + failed}`);
if (failures.length) {
  console.log('\n失败用例明细：');
  failures.forEach((f, i) => console.log(`  ${i + 1}. ${f.name}\n     ${f.detail}`));
  process.exit(1);
}
console.log('全部通过 ✔');
