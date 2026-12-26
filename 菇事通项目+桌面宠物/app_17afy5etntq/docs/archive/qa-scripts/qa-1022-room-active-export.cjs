/**
 * QA：生育室调取历史入库 / 考勤导出不隐藏考勤表 / 在职人员名单导出（2026-10-22）
 *
 * 覆盖用户本轮三条修复需求：
 *   1、生产监测-生育室管理：新入库后调取不了之前入库的数据信息
 *      → 文字识别覆盖式写入前先归档 history；空数据不覆盖有效归档；
 *        允许「同日期重新调取」；日期列表显示该日入库总量便于辨认。
 *   2、智能考勤-导出Excel：取消自动隐藏考勤表
 *      → SheetJS 的 wb.Workbook.Sheets 按 SheetNames 下标对齐，旧实现只 push 一项
 *        导致 Hidden=1 落在下标 0（考勤表）上；改为逐项对齐、仅 meta 置隐藏。
 *   3、鹿茸菇生产部、双孢菇生产部：人员信息-新增导出在职人员名单
 *      → 人员信息「导出在职人员」= 当前筛选结果中离职日期为空的人员。
 *
 * 运行：node docs/qa-1022-room-active-export.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1022ra-'));
const results = [];

function ok(id, name) { results.push({ id, name, pass: true }); }
function fail(id, name, detail) { results.push({ id, name, pass: false, detail }); }
function assert(id, name, cond, detail) {
  if (cond) ok(id, name); else fail(id, name, detail);
}
function assertEq(id, name, actual, expected) {
  assert(id, name, JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}

// ============ 0. 环境准备 ============
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};
globalThis.window = globalThis.window || {
  addEventListener() {}, removeEventListener() {}, localStorage: globalThis.localStorage,
  dispatchEvent() {},
};
globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(t) { this.type = t; } };

const XLSX = require('xlsx');
const esbuild = require('esbuild');

const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(entryFile, `
export {
  archiveRoomSnapshot, isBlankBatches, setRoomInStockDate, getRoomDataDates,
  loadRoomCards, ROOM_COUNT,
} from '@/services/roomCards';
export { appendAttendanceMetaSheet, ATTENDANCE_META_SHEET_NAME, ATTENDANCE_MAIN_SHEET_NAME, readAttendanceMetaSheet } from '@/services/attendanceExcelFormat';
`, 'utf8');

// 产物放项目根目录：bundle 内 require('xlsx') 才能解析到项目的 node_modules
const bundlePath = path.join(root, `.qa-tmp-1022-${process.pid}.cjs`);
esbuild.buildSync({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  alias: { '@': path.join(root, 'src') },
  external: ['xlsx'],
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.png': 'empty', '.jpg': 'empty', '.svg': 'empty', '.css': 'empty' },
});

const mod = require(bundlePath);
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

console.log('\n==============================================================');
console.log(' 菇事通 QA：2026-10-22 生育室历史调取 / 考勤导出可见 / 在职名单');
console.log('==============================================================\n');

// ============ A. 生育室：新入库后仍可调取旧数据 ============
console.log('=== A. 生育室：新入库后仍可调取旧数据 ===');

let data = mod.loadRoomCards();
assertEq('A1', '生育室默认 36 间', data.rooms.length, mod.ROOM_COUNT);

// A1：10-01 入库 100 袋（room0）
data = {
  ...data,
  rooms: data.rooms.map((r, i) => (i === 0
    ? {
        ...r,
        inStockDate: '2026-10-01',
        isOut: false,
        batches: [
          { inStockQtyBags: 100, inoculationDateRaw: '10/1' },
          { inStockQtyBags: null, inoculationDateRaw: '' },
          { inStockQtyBags: null, inoculationDateRaw: '' },
        ],
      }
    : r),
  ),
};

// 新一批入库：改成 10-10（全新日期）
const afterNew = mod.setRoomInStockDate(data, 0, '2026-10-10');
const room0New = afterNew.rooms[0];
assertEq('A2', '新入库后入库日期切到新日期', room0New.inStockDate, '2026-10-10');
assertEq('A3', '新入库后当前批次清空（新一批）',
  room0New.batches.map((b) => b.inStockQtyBags), [null, null, null]);
assert('A4', '旧日期已归档到 history（不再被覆盖丢失）',
  !!room0New.history?.['2026-10-01'],
  `history keys = ${Object.keys(room0New.history || {}).join(',') || '空'}`);
assertEq('A5', '归档快照保留旧入库数量与接种日期',
  [room0New.history['2026-10-01'].batches[0].inStockQtyBags, room0New.history['2026-10-01'].batches[0].inoculationDateRaw],
  [100, '10/1']);

// 关键回归：调取旧日期
const restored = mod.setRoomInStockDate(afterNew, 0, '2026-10-01');
const room0Back = restored.rooms[0];
assertEq('A6', '点旧日期可调取回之前入库的数据（本次需求）',
  [room0Back.inStockDate, room0Back.batches[0].inStockQtyBags, room0Back.batches[0].inoculationDateRaw],
  ['2026-10-01', 100, '10/1']);
assert('A7', '调取后新日期也进 history（可来回切）',
  !!room0Back.history?.['2026-10-10'], 'history 缺 2026-10-10');

// A8：空数据不覆盖有效归档
const blankRoom = {
  roomNo: '101号',
  inStockDate: '2026-10-01',
  isOut: false,
  batches: [
    { inStockQtyBags: null, inoculationDateRaw: '' },
    { inStockQtyBags: null, inoculationDateRaw: '' },
    { inStockQtyBags: null, inoculationDateRaw: '' },
  ],
  history: room0Back.history,
};
const archivedBlank = mod.archiveRoomSnapshot(blankRoom);
assertEq('A8', '空数据不覆盖已有有效归档（防冲成空表）',
  archivedBlank['2026-10-01'].batches[0].inStockQtyBags, 100);
assert('A9', 'isBlankBatches 判空正确',
  mod.isBlankBatches(blankRoom.batches) === true &&
  mod.isBlankBatches([{ inStockQtyBags: 0, inoculationDateRaw: '' }]) === false,
  '判空口径异常');

// A10：同日期 + 当前为空 → 可从归档还原（旧版被 sameDate 早退挡住）
const clearedSameDate = {
  ...blankRoom,
  history: { '2026-10-05': { inStockDate: '2026-10-05', isOut: false, outDate: null, batches: [{ inStockQtyBags: 50, inoculationDateRaw: '' }] } },
  inStockDate: '2026-10-05',
};
const restoredSame = mod.setRoomInStockDate(
  { version: 1, rooms: [clearedSameDate, ...data.rooms.slice(1)], updatedAt: '' }, 0, '2026-10-05');
assertEq('A10', '同日期再点一次也能从归档还原（一键清除后可救回）',
  restoredSame.rooms[0].batches[0].inStockQtyBags, 50);

// A11：日期列表带入库总量
const dates = mod.getRoomDataDates(room0Back);
assert('A11', '入库日期列表带该日入库总量（便于辨认要调取的批次）',
  dates.length >= 2 && dates.every((d) => typeof d.totalBags === 'number'),
  JSON.stringify(dates));
const d100 = dates.find((d) => d.date === '2026-10-01');
assertEq('A12', '列表总量与实际一致（10-01 = 100 袋）', d100?.totalBags, 100);

// A13：源码侧——文字识别写入前先归档
const ocrSrc = read('src/pages/ProductionMonitorPage/sections/RoomOcrDialog.tsx');
assert('A13', '文字识别写入前调用 archiveRoomSnapshot（覆盖式写入不再丢旧数据）',
  /archiveRoomSnapshot\(room\)/.test(ocrSrc) && /import \{[^}]*archiveRoomSnapshot[^}]*\} from '@\/services\/roomCards'/.test(ocrSrc),
  '未接线归档');
assert('A14', '文字识别写入结果携带归档后的 history',
  /\.\.\.\(history && Object\.keys\(history\)\.length > 0 \? \{ history \}/.test(ocrSrc),
  '写入对象未带 history');

const cardSrc = read('src/pages/ProductionMonitorPage/sections/RoomCardsSection.tsx');
assert('A15', '日期列表点击不再因「当前日期」早退（可重新调取）',
  !/if \(date === room\.inStockDate\) return;/.test(cardSrc),
  '仍存在 sameDate 早退');
assert('A16', '调取成功提示区分「调取历史」与「新入库」',
  cardSrc.includes('已调取') && cardSrc.includes('可在日期列表切回'),
  '提示文案未区分');
assert('A17', '日期列表展示该日袋数',
  cardSrc.includes('totalBags') && cardSrc.includes('袋'), '列表未显示袋数');

// ============ B. 考勤导出：考勤表不被隐藏 ============
console.log('\n=== B. 考勤导出：考勤表不被隐藏 ===');

const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['序号', '姓名'], [1, '张三']]), mod.ATTENDANCE_MAIN_SHEET_NAME);
mod.appendAttendanceMetaSheet(wb, 2026, 10);

assertEq('B1', 'sheet 顺序：考勤表在前、meta 在后',
  wb.SheetNames, [mod.ATTENDANCE_MAIN_SHEET_NAME, mod.ATTENDANCE_META_SHEET_NAME]);

const props = wb.Workbook?.Sheets ?? [];
const mainProp = props.find((p) => p && p.name === mod.ATTENDANCE_MAIN_SHEET_NAME);
const metaProp = props.find((p) => p && p.name === mod.ATTENDANCE_META_SHEET_NAME);
assert('B2', 'Workbook.Sheets 为每个 sheet 都建了条目（按名称可查）',
  !!mainProp && !!metaProp,
  JSON.stringify(props));
assert('B3', '考勤表 Hidden 明确为 0（本次需求：不自动隐藏考勤表）',
  mainProp && (mainProp.Hidden === 0 || mainProp.Hidden === undefined),
  `考勤表 Hidden = ${mainProp && mainProp.Hidden}`);
assert('B4', 'meta 页自身隐藏（Hidden = 1）',
  metaProp && metaProp.Hidden === 1,
  `meta Hidden = ${metaProp && metaProp.Hidden}`);

// 写出真实 xlsx 再读回，验证 Excel 侧看到的隐藏状态
const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
const backFull = XLSX.read(buf, { type: 'buffer' });
const back = backFull;
const backProps = back.Workbook?.Sheets ?? [];
const backMain = backProps.find((p) => p && p.name === mod.ATTENDANCE_MAIN_SHEET_NAME);
const backMeta = backProps.find((p) => p && p.name === mod.ATTENDANCE_META_SHEET_NAME);
assert('B5', '真实写出再读回：考勤表可见',
  !!backMain && (backMain.Hidden === 0 || backMain.Hidden === undefined),
  `读回 Workbook.Sheets = ${JSON.stringify(backProps)}`);
assert('B6', '真实写出再读回：meta 仍隐藏（导入判别不受影响）',
  !!backMeta && backMeta.Hidden === 1,
  `读回 Workbook.Sheets = ${JSON.stringify(backProps)}`);

const backFull2 = backFull;

const metaRead = mod.readAttendanceMetaSheet(backFull);
assert('B7', 'meta 可正常读回（导入链路未受影响）',
  metaRead && metaRead.year === 2026 && metaRead.month === 10,
  JSON.stringify(metaRead));

const fmtSrc = read('src/services/attendanceExcelFormat.ts');
assert('B8', '隐藏逻辑按 SheetNames 下标逐项对齐（不再 push 单项）',
  fmtSrc.includes('wb.SheetNames.indexOf') && /entry\.Hidden = 0/.test(fmtSrc),
  '未按索引对齐');

// ============ C. 人员信息：导出在职人员名单 ============
console.log('\n=== C. 人员信息：导出在职人员名单 ===');
const detailSrc = read('src/pages/PersonnelPage/sections/EmployeeDetail.tsx');
assert('C1', '导出目标新增 active（在职）',
  /useState<'list' \| 'resigned' \| 'active' \| null>/.test(detailSrc),
  "exportTarget 未含 'active'");
assert('C2', '在职口径 = 离职日期为空',
  /filteredEmployees\.filter\(\(emp\) => !emp\.resignationDate\)/.test(detailSrc),
  '未按离职日期过滤');
assert('C3', '在职名单独立文件名与 sheet 名',
  detailSrc.includes("'在职人员名单'") && detailSrc.includes('在职人员名单_${dateStr}.xlsx'),
  '缺少在职名单导出');
assert('C4', '工具栏新增「导出在职人员」按钮',
  detailSrc.includes('导出在职人员') && /setExportTarget\('active'\)/.test(detailSrc),
  '未找到按钮');
assert('C5', '导出弹窗标题区分在职名单',
  detailSrc.includes('导出在职人员名单'), '标题未区分');
assert('C6', '空名单时提示「暂无在职人员」',
  detailSrc.includes('暂无在职人员'), '缺少空态提示');
assert('C7', '在职与离职名单互斥（同一人不会同时出现在两张表）',
  /!!emp\.resignationDate/.test(detailSrc) && /!emp\.resignationDate/.test(detailSrc),
  '两个过滤条件不互补');

// ============ 结果 ============
const pass = results.filter((r) => r.pass).length;
const failed = results.filter((r) => !r.pass);
for (const r of results) {
  console.log(`${r.pass ? '✓' : '✗'} ${r.id.padEnd(4)} ${r.name}${r.pass ? '' : ` —— ${r.detail}`}`);
}
console.log(`\n===== 结果：${pass} 通过 / ${failed.length} 失败 =====`);
if (failed.length > 0) {
  console.log(`失败项：${failed.map((r) => r.id).join(', ')}`);
  process.exitCode = 1;
}

// 清理临时 bundle
try { fs.unlinkSync(bundlePath); } catch { /* ignore */ }
