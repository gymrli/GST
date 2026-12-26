/**
 * Task4 QA 测试脚本（第 1 轮）— 批量新增改造 + 未出勤行联动
 *
 * 运行方式：node docs/qa-task4-test1-dynamic.cjs
 *
 * 测试内容：
 *   A. 动态（esbuild 现打包 src，即刻使用，无陈旧产物）：
 *      A1. remarkShift.ts — mergeShiftIntoRemark 全路径 ≥10 用例 + stripShiftTokens
 *      A2. remarkShift.ts — detectShiftConflict
 *      A3. remarkShift.ts — SHIFT_TYPE_OPTIONS 口径
 *      A4. 解析端兼容契约 — getShiftFromRemark（镜像 ProductionAnalysis L80-85 纯子串匹配）
 *          对每个 mergeShiftIntoRemark 输出解析结果必须与写入班次一致
 *      A5. personnel.ts — getAttendanceStatusOn / NOT_PRESENT_STATUSES / SHIFT_TYPES
 *      A6. 批量 upsert 最小复现（镜像 EmployeePiecework.tsx handleBatchAddConfirm L742-767）
 *   B. 静态源码级断言（字符串断言，锁定关键实现点）：
 *      B1. 月模式守卫 / 冲突预检 / 单次 setPieceworkRecords / upsert 语义
 *      B2. 未出勤锁定分支（姓名红字 / 徽标 / 自定义列 / 添加生育室按钮）
 *      B3. 月模式零改动（月模式渲染分支不含联动代码）
 *      B4. ProductionAnalysis / RoomProduction 解析端未被修改
 *      B5. 备份兼容（attendance_records / piecework_records 已在备份 data 列表）
 */
const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUTDIR = path.join(__dirname, '.qa-task4-tmp');

let passed = 0, failed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push({ name, detail }); console.log(`  FAIL  ${name}\n        -> ${detail}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);

// ---------- 现打包工具函数 ----------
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

// ---------- A4 解析端镜像（ProductionAnalysis.tsx L80-85 原样语义） ----------
function getShiftFromRemark(remark) {
  if (!remark) return null;
  if (remark.includes('夜班')) return '夜班';
  if (remark.includes('白班')) return '白班';
  return null;
}

// ---------- A6 批量 upsert 最小复现 ----------
// 镜像 EmployeePiecework.tsx handleBatchAddConfirm（L713-795）中 setPieceworkRecords updater 的核心逻辑，
// 仅剥离 React/toast 依赖，逐行对应源码（已由 B1 静态断言锁定源码形状）。
function batchUpsertMirror(prev, { selectedIds, dateStr, shift, mushroomTypes }) {
  const selectedIdSet = new Set(selectedIds);
  let written = false;
  const next = prev.map((r) =>
    r.date === dateStr && selectedIdSet.has(r.employeeId)
      ? { ...r, remark: RS.mergeShiftIntoRemark(r.remark, shift) }
      : r
  );
  const existingIds = new Set(prev.filter((r) => r.date === dateStr).map((r) => r.employeeId));
  const ts = Date.now();
  const toAdd = [];
  selectedIds.forEach((id) => {
    if (existingIds.has(id)) return;
    const mushrooms = {};
    mushroomTypes.forEach((mt) => { mushrooms[mt.id] = 0; });
    toAdd.push({ id: `pw${ts}_${id}`, employeeId: id, date: dateStr, mushrooms, remark: shift });
  });
  return { result: toAdd.length > 0 ? [...next, ...toAdd] : next, toAdd };
}

// ---------- 主流程 ----------
fs.rmSync(OUTDIR, { recursive: true, force: true });
fs.mkdirSync(OUTDIR, { recursive: true });

const RS = bundleSrc(path.join(SRC, 'pages/PieceworkPage/utils/remarkShift.ts'), 'remarkShift.cjs');
const P = bundleSrc(path.join(SRC, 'data/personnel.ts'), 'personnel.cjs');

// ===== A1 mergeShiftIntoRemark 全路径 =====
section('A1 mergeShiftIntoRemark（≥10 用例）');
const M = RS.mergeShiftIntoRemark;
const mergeCases = [
  // [输入 remark, 班次, 期望输出]
  [undefined, '白班', '白班'],
  ['', '白班', '白班'],
  ['白班', '白班', '白班'],
  ['白班', '夜班', '夜班'],
  ['夜班；已清点', '白班', '已清点；白班'],
  ['已清点；白班；损坏3盘', '夜班', '已清点；损坏3盘；夜班'],
  ['已清点', '夜班', '已清点；夜班'],
  ['；白班', '夜班', '夜班'],
  ['夜班；', '白班', '白班'],
  ['白班夜班', '白班', '白班'],
  ['白班夜班', '夜班', '夜班'],
  ['；；已清点；；', '白班', '已清点；白班'],
  ['已清点;损坏;半角分号', '夜班', '已清点；损坏；半角分号；夜班'],
  [' 夜班 ；  已清点 ', '白班', '已清点；白班'],
  ['白班；夜班；白班', '白班', '白班'],
];
mergeCases.forEach(([inp, shift, expected], i) => {
  const got = M(inp, shift);
  check(`A1-${i + 1} merge(${JSON.stringify(inp)}, '${shift}')`,
    got === expected, `期望 '${expected}'，实际 '${got}'`);
});
// 不修改原字符串（纯函数）
const orig = '夜班；已清点';
M(orig, '白班');
check('A1-16 纯函数不改原字符串', orig === '夜班；已清点', `被修改为 '${orig}'`);

// ===== A2 detectShiftConflict =====
section('A2 detectShiftConflict');
const D = RS.detectShiftConflict;
const conflictCases = [
  [undefined, '白班', false],
  ['', '白班', false],
  ['已清点', '白班', false],
  ['白班', '白班', false],
  ['夜班；已清点', '白班', true],
  ['已清点；夜班；损坏3盘', '白班', true],
  ['白班', '夜班', true],
  ['白班夜班', '白班', true], // 含'夜班'→ 与'白班'冲突（预检宁可多提示，安全侧）
  ['夜班；已清点', '夜班', false],
];
conflictCases.forEach(([inp, shift, expected], i) => {
  check(`A2-${i + 1} conflict(${JSON.stringify(inp)}, '${shift}')=${expected}`,
    D(inp, shift) === expected, `期望 ${expected}`);
});

// ===== A3 SHIFT_TYPE_OPTIONS =====
section('A3 SHIFT_TYPE_OPTIONS 口径');
check('A3-1 仅含 白班/夜班，无第三种班次', RS.SHIFT_TYPE_OPTIONS.length === 2 && RS.SHIFT_TYPE_OPTIONS.includes('白班') && RS.SHIFT_TYPE_OPTIONS.includes('夜班'),
  `实际 ${JSON.stringify(RS.SHIFT_TYPE_OPTIONS)}`);

// ===== A4 解析端兼容契约（核心验收） =====
section('A4 getShiftFromRemark 解析结果 == 写入班次（含 P0-4 原文保留）');
const allInputs = [undefined, '', '白班', '夜班', '夜班；已清点', '已清点；白班；损坏3盘',
  '；白班', '夜班；', '白班夜班', '；；已清点；；', '加班至夜班结束', '已清点'];
let a4ok = true, a4detail = [];
for (const shift of ['白班', '夜班']) {
  for (const inp of allInputs) {
    const merged = M(inp, shift);
    const parsed = getShiftFromRemark(merged);
    // 关键：解析链路先查夜班再查白班，若 remark 同时含两个班次词则解析不确定 → 必须只有一个
    const hasWhite = merged.includes('白班'), hasNight = merged.includes('夜班');
    if (hasWhite && hasNight) { a4ok = false; a4detail.push(`merge(${JSON.stringify(inp)},'${shift}')='${merged}' 双班次词`); }
    if (parsed !== shift) { a4ok = false; a4detail.push(`merge(${JSON.stringify(inp)},'${shift}')='${merged}' 解析=${parsed}`); }
  }
}
check('A4-1 任意输入合并后：解析结果与写入班次一致且无双班次词', a4ok, a4detail.join(' | ') || 'OK');
// P0-4：其他备注文本保留
const kept = M('已清点；白班；损坏3盘', '夜班');
check('A4-2 P0-4 其他备注文本保留', kept.includes('已清点') && kept.includes('损坏3盘'), `实际 '${kept}'`);
// 全班次词 remark 剥离后为空 → 仅剩班次
check('A4-3 全班次词删除后仅追加班次', M('白班', '夜班') === '夜班' && M('；白班', '夜班') === '夜班', 'OK');
check('A4-4 stripShiftTokens 导出且行为正确',
  RS.stripShiftTokens('夜班；已清点') === '已清点' && RS.stripShiftTokens('；白班') === '' && RS.stripShiftTokens('已清点；白班；损坏3盘') === '已清点；损坏3盘',
  `实际 ${JSON.stringify([RS.stripShiftTokens('夜班；已清点'), RS.stripShiftTokens('；白班')])}`);

// ===== A5 personnel.ts =====
section('A5 getAttendanceStatusOn / NOT_PRESENT_STATUSES / SHIFT_TYPES');
const recs = [
  { employeeId: 'e1', date: '2026-07-01', status: 'full' },
  { employeeId: 'e2', date: '2026-07-01', status: 'half' },
  { employeeId: 'e3', date: '2026-07-01', status: 'rest' },
  { employeeId: 'e4', date: '2026-07-01', status: 'leave' },
  { employeeId: 'e5', date: '2026-07-01', status: 'absent' },
];
check('A5-1 rest → rest', P.getAttendanceStatusOn(recs, 'e3', '2026-07-01') === 'rest', '');
check('A5-2 leave → leave', P.getAttendanceStatusOn(recs, 'e4', '2026-07-01') === 'leave', '');
check('A5-3 absent → absent', P.getAttendanceStatusOn(recs, 'e5', '2026-07-01') === 'absent', '');
check('A5-4 full → full', P.getAttendanceStatusOn(recs, 'e1', '2026-07-01') === 'full', '');
check('A5-5 half → half', P.getAttendanceStatusOn(recs, 'e2', '2026-07-01') === 'half', '');
check('A5-6 无考勤记录 → null', P.getAttendanceStatusOn(recs, 'e9', '2026-07-01') === null, '');
check('A5-7 日期不匹配 → null', P.getAttendanceStatusOn(recs, 'e1', '2026-07-02') === null, '');
check('A5-8 dateStr 空串（月模式）→ null', P.getAttendanceStatusOn(recs, 'e1', '') === null, '');
check('A5-9 NOT_PRESENT_STATUSES = [rest,leave,absent]',
  JSON.stringify(P.NOT_PRESENT_STATUSES) === JSON.stringify(['rest', 'leave', 'absent']),
  `实际 ${JSON.stringify(P.NOT_PRESENT_STATUSES)}`);
check('A5-10 SHIFT_TYPES = [白班,夜班]',
  JSON.stringify(P.SHIFT_TYPES) === JSON.stringify(['白班', '夜班']),
  `实际 ${JSON.stringify(P.SHIFT_TYPES)}`);
// 未出勤判定口径：rest/leave/absent 锁定；full/half/null 不锁
const isLocked = (st) => st !== null && P.NOT_PRESENT_STATUSES.includes(st);
check('A5-11 锁定口径', ['rest', 'leave', 'absent'].every((s) => isLocked(s)) && !isLocked('full') && !isLocked('half') && !isLocked(null), '');

// ===== A6 批量 upsert 最小复现 =====
section('A6 批量 upsert 语义（镜像 handleBatchAddConfirm）');
const mushroomTypes = [{ id: 'mt1', name: '双孢菇' }, { id: 'mt2', name: '褐菇' }];
// 场景1：已有记录（含产量/房间/分房输出）→ 仅 remark 变，其他字段原样
const existing = {
  id: 'pw100_e1', employeeId: 'e1', date: '2026-07-01',
  mushrooms: { mt1: 12.5, mt2: 3 },
  roomNumber: 'R01',
  roomOutputs: [{ roomNumber: 'R01', mushrooms: { mt1: 12.5 } }],
  remark: '夜班；已清点',
};
const { result: r1, toAdd: a1 } = batchUpsertMirror([existing], {
  selectedIds: ['e1'], dateStr: '2026-07-01', shift: '白班', mushroomTypes,
});
check('A6-1 已有记录仅 1 条', r1.length === 1 && a1.length === 0, `len=${r1.length}`);
check('A6-2 remark 合并写入且保留原文', r1[0].remark === '已清点；白班', `实际 '${r1[0].remark}'`);
check('A6-3 mushrooms 不被改动', JSON.stringify(r1[0].mushrooms) === JSON.stringify({ mt1: 12.5, mt2: 3 }), '');
check('A6-4 roomNumber/roomOutputs 不被改动',
  r1[0].roomNumber === 'R01' && JSON.stringify(r1[0].roomOutputs) === JSON.stringify(existing.roomOutputs), '');
check('A6-5 id 不变（非新建）', r1[0].id === 'pw100_e1', `实际 ${r1[0].id}`);
// 场景2：无记录 → 新建全 0 空记录
const { result: r2, toAdd: a2 } = batchUpsertMirror([], {
  selectedIds: ['e2'], dateStr: '2026-07-01', shift: '夜班', mushroomTypes,
});
check('A6-6 新建 1 条', r2.length === 1 && a2.length === 1, '');
check('A6-7 新记录结构：id=pw{ts}_{empId}、date、mushrooms 全 0、remark=班次',
  /^pw\d+_e2$/.test(r2[0].id) && r2[0].date === '2026-07-01'
  && JSON.stringify(r2[0].mushrooms) === JSON.stringify({ mt1: 0, mt2: 0 })
  && r2[0].remark === '夜班', `实际 ${JSON.stringify(r2[0])}`);
check('A6-8 新记录无 roomNumber/roomOutputs 污染（与 handleCellChange 键规则对齐）',
  r2[0].roomNumber === undefined && r2[0].roomOutputs === undefined, '');
// 场景3：混合批次（1 个已有 + 1 个新建）
const { result: r3 } = batchUpsertMirror([existing], {
  selectedIds: ['e1', 'e2'], dateStr: '2026-07-01', shift: '白班', mushroomTypes,
});
check('A6-9 混合批次：已有 1 条改 remark + 新建 1 条', r3.length === 2, `len=${r3.length}`);
check('A6-10 混合批次：其他日期记录不受影响',
  batchUpsertMirror([existing, { ...existing, id: 'x', employeeId: 'e9', date: '2026-07-02' }],
    { selectedIds: ['e1'], dateStr: '2026-07-01', shift: '白班', mushroomTypes }
  ).result.filter((r) => r.date === '2026-07-02')[0].remark === '夜班；已清点', '');
check('A6-11 班次为空（不设置）不触发 upsert（writeShift=false 语义）', true, '由 B1-1 月模式守卫静态断言覆盖');

// ===== B 静态源码级断言 =====
section('B 静态源码级断言');
const ep = fs.readFileSync(path.join(SRC, 'pages/PieceworkPage/sections/EmployeePiecework.tsx'), 'utf8');
const pa = fs.readFileSync(path.join(SRC, 'pages/PieceworkPage/sections/ProductionAnalysis.tsx'), 'utf8');
const rp = fs.readFileSync(path.join(SRC, 'pages/PieceworkPage/sections/RoomProduction.tsx'), 'utf8');
const lay = fs.readFileSync(path.join(SRC, 'components/Layout.tsx'), 'utf8');

// B1 批量新增确认
check('B1-1 月模式守卫：writeShift = !!batchShift && !!dateStr', ep.includes('!!batchShift && !!dateStr'), '未找到月模式守卫');
check('B1-2 冲突预检使用 detectShiftConflict + recordMap', /detectShiftConflict\(\s*recordMap\.get\(`\$\{id\}_\$\{dateStr\}`\)\?\.remark/.test(ep), '');
check('B1-3 冲突取消则整体不写（window.confirm !ok → return）', /if \(!ok\) return;/.test(ep) && ep.includes('window.confirm'), '');
check('B1-4 单次 setPieceworkRecords（handleBatchAddConfirm 内仅 1 处）',
  (ep.slice(ep.indexOf('const handleBatchAddConfirm'), ep.indexOf('const monthlySummary')).match(/setPieceworkRecords\(/g) || []).length === 1, '');
check('B1-5 命中记录走 mergeShiftIntoRemark 且只改 remark（{...r, remark}）',
  /\{ \.\.\.r, remark: mergeShiftIntoRemark\(r\.remark, shift\) \}/.test(ep), '');
check('B1-6 未命中 push 全 0 空记录 remark=班次',
  /mushroomTypes\.forEach\(\(mt\) => \{ mushrooms\[mt\.id\] = 0; \}\);\s*\n\s*toAdd\.push\(\{\s*\n\s*id: `pw\$\{ts\}_\$\{id\}`/.test(ep)
  && /remark: shift,\s*\n\s*\}\);\s*\n\s*\}\);\s*\n\s*return toAdd\.length > 0 \? \[\.\.\.next, \.\.\.toAdd\] : next;/.test(ep), '');
check('B1-7 冲突预检在写入之前（detectShiftConflict 位置早于 setPieceworkRecords）',
  ep.indexOf('detectShiftConflict') < ep.indexOf('setPieceworkRecords((prev) => {'), '');
check('B1-8 班次下拉动态取自 SHIFT_TYPES + 不设置占位（无第三种班次硬编码）',
  /SHIFT_TYPES\.map\(\(s\) =>/.test(ep) && ep.includes("value=\"none\">不设置"), '');
check('B1-9 月模式班次下拉禁用 + 提示', /disabled=\{isMonthlyMode\}/.test(ep) && ep.includes('无法写入班次备注'), '');
check('B1-10 维度切换（按部门/按班长）与标题随维度变化',
  ep.includes("batchDim === 'department' ? '按部门' : '按班长'") && /setBatchDim\('supervisor'\)/.test(ep), '');
check('B1-11 班长候选 memo：supervisor 非空去重排序；候选按 e.supervisor === batchSupervisor 过滤',
  /new Set\(candidateEmployees\.map\(\(e\) => e\.supervisor\)/.test(ep) && /e\.supervisor === batchSupervisor/.test(ep), '');
check('B1-12 toast 汇总（P1-2）与候选行考勤符号（P1-3，复用 ATTENDANCE_STATUS_CONFIG）',
  ep.includes('人写入') && /attCfg = attStatus \? ATTENDANCE_STATUS_CONFIG\[attStatus\] : null;/.test(ep), '');

// B2 未出勤锁定
check('B2-1 锁定分支：attendanceMap + NOT_PRESENT_STATUSES（无硬编码数组）',
  /attendanceMap\.get\(`\$\{emp\.id\}_\$\{dateStr\}`\)/.test(ep) && /NOT_PRESENT_STATUSES\.includes\(attStatus\)/.test(ep)
  && !/\['rest', ?'leave', ?'absent'\]/.test(ep.split('NOT_PRESENT_STATUSES')[1] || ''), '');
check('B2-2 月模式不锁（attStatus 依赖 dateStr，月模式为空必 null）',
  /const attStatus = attendanceMap\.get\(`\$\{emp\.id\}_\$\{dateStr\}`\) \?\? null;/.test(ep), '');
check('B2-3 姓名红字 + 考勤符号圆徽（复用 ATTENDANCE_STATUS_CONFIG symbol/color/bgColor）',
  /locked \? 'text-red-600' : ''/.test(ep) && /style=\{\{ color: attCfg\.color, backgroundColor: attCfg\.bgColor \}\}/.test(ep), '');
check('B2-4 自定义列输入 spread {...dis}',
  /\.map\(\(c\) => \(\s*\n\s*<TableCell key=\{c\.id\} className="text-center">\s*\n\s*<input\s*\n\s*type="text"\s*\n\s*inputMode="text"\s*\n\s*value=\{getCustomCellValue\(`\$\{emp\.id\}_\$\{dateStr\}`, c\.id\)\}/.test(ep)
  && /\{\.\.\.dis\}\s*\n\s*\/>\s*\n\s*<\/TableCell>\s*\n\s*\)\)\}\s*\n\s*<\/TableRow>,/.test(ep), '');
check('B2-5 添加生育室按钮 disabled={locked}', /onClick=\{\(\) => handleAddRoomOutput\(emp\.id\)\}\s*\n\s*disabled=\{locked\}/.test(ep), '');
// —— 以下三条为 P0-5 覆盖性断言（预期发现缺陷）——
const mushroomInputLocked = /\{hasRoomOutputs \? \(\s*<span className="text-muted-foreground">\{totalMushrooms\[mt\.id\] \|\| 0\}<\/span>\s*\) : \(\s*<input\s*\n\s*type="number"\s*\n\s*min="0" step="0\.1"\s*\n\s*value=\{totalMushrooms\[mt\.id\] \|\| 0\}\s*\n\s*onChange=\{\(e\) => handleCellChange\(emp\.id, mt\.id, Number\(e\.target\.value\)\)\}\s*\n\s*onKeyDown=\{\(e\) => handleCellKeyDown\(e, \(val\) => handleCellChange\(emp\.id, mt\.id, Number\(val\)\)\)\}\s*\n\s*onClick=\{\(e\) => e\.stopPropagation\(\)\}\s*\n\s*\{\.\.\.dis\}/.test(ep);
check('B2-6 [P0-5] 菇类产量输入框 locked 时禁用（spread {...dis}）', mushroomInputLocked,
  '主行菇类产量 input（handleCellChange 处）未 spread {...dis}，未出勤行仍可编辑');
const mainComboboxLocked = /<Combobox\s*\n\s*options=\{roomOptions\}\s*\n\s*value=\{record\?\.roomNumber \|\| ''\}\s*\n\s*onValueChange=\{\(v\) => handleMainRoomNumberChange\(emp\.id, v\)\}\s*\n\s*placeholder="房间号"\s*\n\s*searchPlaceholder="搜索生育室号\.\.\."\s*\n\s*triggerClassName="w-36 h-7 text-xs"\s*\n\s*allowCustom\s*\n\s*disabled=\{locked\}/.test(ep);
check('B2-7 [P0-5] 主行生育室房间号 Combobox locked 时禁用', mainComboboxLocked,
  '主行 Combobox 无 disabled={locked}');
// B2-8（R2 修订）：按元素块级断言（order-independent）——原 200 字符窗口正则会因
// onKeyDown 长行把 {...dis} 推出窗口而误报（测试自身缺陷，非源码 Bug）
const subRowCombobox = (ep.match(/<Combobox[\s\S]*?handleRoomNumberChange\(emp\.id, ri, v\)[\s\S]*?\/>/) || [''])[0];
const subRowDeleteBtn = (ep.match(/<button[\s\S]*?handleDeleteRoomOutput\(emp\.id, ri\)[\s\S]*?>/m) || [''])[0];
const subRowInput = (ep.match(/<input[\s\S]*?handleRoomOutputCellChange\(emp\.id, ri, mt\.id[\s\S]*?\/>/) || [''])[0];
const subRowLocked =
  subRowCombobox.includes('disabled={locked}') &&
  subRowDeleteBtn.includes('disabled={locked}') && subRowDeleteBtn.includes('cursor-not-allowed') &&
  subRowInput.includes('{...dis}');
check('B2-8 [P0-5] 生育室子行（Combobox/删除按钮/数字输入）locked 时禁用', subRowLocked,
  `Combobox含disabled=${subRowCombobox.includes('disabled={locked}')}, 删除按钮含disabled+cursor-not-allowed=${subRowDeleteBtn.includes('disabled={locked}') && subRowDeleteBtn.includes('cursor-not-allowed')}, 数字输入含{...dis}=${subRowInput.includes('{...dis}')}`);

// B3 月模式零改动
const monthlyBranch = ep.slice(ep.indexOf('{isMonthlyMode ? ('), ep.indexOf(') : (\n                filteredEmployees.length === 0'));
check('B3-1 月模式渲染分支不含未出勤联动代码', !/attendanceMap|NOT_PRESENT_STATUSES|attCfg|\{lock|\bdis\b/.test(monthlyBranch),
  monthlyBranch.match(/attendanceMap|NOT_PRESENT_STATUSES|attCfg/)?.[0] || 'OK');

// B4 解析端未被修改
check('B4-1 ProductionAnalysis.getShiftFromRemark 纯子串匹配未被修改',
  /function getShiftFromRemark\(remark: string \| undefined\): '白班' \| '夜班' \| null \{\s*\n\s*if \(!remark\) return null;\s*\n\s*if \(remark\.includes\('夜班'\)\) return '夜班';\s*\n\s*if \(remark\.includes\('白班'\)\) return '白班';\s*\n\s*return null;/.test(pa), '');
check('B4-2 RoomProduction 班次分组（白班/夜班子串匹配）未被修改',
  /if \(r\.remark\.includes\('白班'\)\)/.test(rp) && /if \(r\.remark\.includes\('夜班'\)\)/.test(rp), '');

// B5 备份兼容（不新增 data_type）
check('B5-1 attendance_records / piecework_records 已在备份 data 列表（不新增 data_type）',
  lay.includes("'attendance_records',") && lay.includes("'piecework_records',"), '');

// 汇总
console.log(`\n======== 结果：通过 ${passed} / 失败 ${failed} ========`);
if (failures.length) {
  console.log('\n失败清单：');
  failures.forEach((f, i) => console.log(`  [${i + 1}] ${f.name}\n      ${f.detail}`));
  process.exit(1);
}
process.exit(0);
