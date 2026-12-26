/**
 * QA：假勤统计（calcMonthlyAttendance）与智能考勤汇总列（employeeSummaries）口径一致性验证
 * 场景：同一员工同一天存在重复记录（文本识别/导入/合并历史产物）时，两处统计必须一致。
 * 运行：node docs/qa-20260929-leave-attendance-consistency.cjs
 */
const { buildSync } = require('esbuild');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const outfile = path.join(__dirname, '.tmp-leave-attendance-bundle.cjs');

buildSync({
  entryPoints: [path.join(root, 'src/data/personnel.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile,
  alias: { '@': path.join(root, 'src') },
  logLevel: 'silent',
});

const { calcMonthlyAttendance, getMonthDays } = require(outfile);

let pass = 0, fail = 0;
function assert(name, cond) {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name}`); }
}

/** 智能考勤页 employeeSummaries 的镜像实现（AttendancePage.tsx:1615-1632 同逻辑） */
function attendancePageSummary(records, employees, year, month) {
  const monthDays = getMonthDays(year, month);
  const out = new Map();
  for (const emp of employees) {
    const empMap = new Map();
    for (const r of records) {
      if (r.employeeId === emp.id) empMap.set(r.date, { status: r.status, overtimeHours: r.overtimeHours });
    }
    let presentDays = 0, overtime = 0;
    for (const day of monthDays) {
      const rec = empMap.get(day);
      if (rec) {
        if (rec.status === 'full') presentDays += 1;
        if (rec.status === 'half') presentDays += 0.5;
        overtime += rec.overtimeHours;
      }
    }
    out.set(emp.id, { presentDays, overtime });
  }
  return out;
}

const employees = [
  { id: 'e1', name: '张三', department: '生产部' },
  { id: 'e2', name: '李四', department: '生产部' },
];

// 场景1：重复记录——2026-09-01 有两条（后写者 status=full/overtime=2 应生效）
const records = [
  { employeeId: 'e1', date: '2026-09-01', status: 'full', overtimeHours: 0 },
  { employeeId: 'e1', date: '2026-09-01', status: 'full', overtimeHours: 2 }, // 重复
  { employeeId: 'e1', date: '2026-09-02', status: 'full', overtimeHours: 1 },
  { employeeId: 'e1', date: '2026-09-03', status: 'half', overtimeHours: 0.5 },
  { employeeId: 'e1', date: '2026-09-04', status: 'rest', overtimeHours: 0 },
  { employeeId: 'e1', date: '2026-09-05', status: 'leave', overtimeHours: 0 },
  // 跨月记录不应计入 9 月
  { employeeId: 'e1', date: '2026-08-06', status: 'full', overtimeHours: 8 },
  { employeeId: 'e2', date: '2026-09-01', status: 'full', overtimeHours: 3 },
];

console.log('场景1：重复记录 + 跨月记录隔离');
const stats = calcMonthlyAttendance(records, employees, 2026, 9);
const page = attendancePageSummary(records, employees, 2026, 9);

const s1 = stats.find(s => s.employeeId === 'e1');
const p1 = page.get('e1');
assert('出勤天数一致（页面=卡片区）', s1.presentDays === p1.presentDays);
assert('出勤天数 = 2.5（9/1、9/2 全天 + 9/3 半天，重复记录去重后不重复累加）', s1.presentDays === 2.5);
assert('加班小时一致', s1.totalOvertimeHours === p1.overtime);
assert('加班 = 3.5（2 + 1 + 0.5，重复记录取后写者的 2）', s1.totalOvertimeHours === 3.5);
assert('调休 = 1 天', s1.restDays === 1);
assert('请假 = 1 天', s1.leaveDays === 1);

const s2 = stats.find(s => s.employeeId === 'e2');
const p2 = page.get('e2');
assert('e2 出勤一致', s2.presentDays === p2.presentDays && s2.presentDays === 1);
assert('e2 加班一致', s2.totalOvertimeHours === p2.overtime && s2.totalOvertimeHours === 3);

console.log('场景2：确定性（无随机数，两次计算结果相同）');
const again = calcMonthlyAttendance(records, employees, 2026, 9);
assert('两次结果完全一致（去除 Math.random 后确定性）', JSON.stringify(stats) === JSON.stringify(again));

console.log('场景3：空记录员工显示 0');
const s3 = stats.find(s => s.employeeId === 'e0');
assert('不存在员工不产生记录', s3 === undefined);

fs.rmSync(outfile, { force: true });
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
