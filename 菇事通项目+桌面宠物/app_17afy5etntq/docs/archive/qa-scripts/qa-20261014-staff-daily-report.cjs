/**
 * QA 交叉验证：2026-10-14 生产监测「员工一览」鹿茸菇人员日报
 *
 * 用 esbuild buildSync 打包真实实现（src/pages/ProductionMonitorPage/staffDailyReport.ts），
 * 在 Node 中对真实数据（.workbuddy/tmp_snapshot.json 的 employees / attendance_records）
 * 生成日报，并与脚本内独立实现的同口径重算结果逐项比对。
 *
 * 运行：node docs/qa-20261014-staff-daily-report.cjs
 */

const { buildSync } = require('esbuild');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const outDir = path.join(__dirname, '.qa-tmp-20261014');
fs.mkdirSync(outDir, { recursive: true });

function bundle(entry, out) {
  buildSync({
    entryPoints: [path.join(root, entry)],
    outfile: path.join(outDir, out),
    bundle: true,
    format: 'cjs',
    platform: 'node',
    external: ['sonner', 'lucide-react', 'react', 'react-dom', 'xlsx'],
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

const mod = bundle('src/pages/ProductionMonitorPage/staffDailyReport.ts', 'staffDailyReport.cjs');

// ==================== 数据加载 ====================
const snapPath = path.join(root, '.workbuddy', 'tmp_snapshot.json');
if (!fs.existsSync(snapPath)) {
  console.log('⚠ 未找到 .workbuddy/tmp_snapshot.json，跳过真实数据比对');
  process.exit(0);
}
const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
const pick = (t) => {
  const it = (snap.data || []).find((x) => x.data_type === t);
  return it ? it.payload : null;
};
const employees = pick('employees') || [];
const attendanceRecords = pick('attendance_records') || [];
console.log(`数据：employees=${employees.length}，attendance_records=${attendanceRecords.length}`);

// ==================== 独立重算（与实现同口径，用于交叉验证） ====================
const pad = (n) => String(n).padStart(2, '0');
const dk = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const validDate = (s) => (/^\d{4}-\d{2}-\d{2}$/.test((s || '').trim()) ? s.trim() : null);

function lrScope(emps) {
  return emps.filter((e) => (e.department || '').trim().startsWith('鹿茸菇生产部'));
}
function employedOn(e, dayKey) {
  const hire = validDate(e.hireDate);
  if (hire && hire > dayKey) return false;
  const resign = validDate(e.resignationDate);
  if (resign && resign <= dayKey) return false;
  return true;
}
function statusOn(recs, id, dayKey) {
  const r = recs.find((x) => x.employeeId === id && x.date === dayKey);
  return r ? r.status : null;
}
function groupOf(dept, pos) {
  const d = (dept || '').trim();
  const p = (pos || '').trim();
  if (d.includes('四阶段')) return /烘干|包装|下架机|破碎机/.test(p) ? 'st4_dry' : 'st4_harvest';
  if (d.includes('三阶段')) return 'st3';
  if (d.includes('二阶段')) return 'st2';
  if (d.includes('一阶段')) return 'st1';
  return null;
}
function independentReport(y, m, d) {
  const scope = lrScope(employees);
  const dayKey = dk(y, m, d);
  const yKey = dk(...(() => { const t = new Date(y, m - 1, d - 1); return [t.getFullYear(), t.getMonth() + 1, t.getDate()]; })());
  const resigned = scope.filter((e) => validDate(e.resignationDate) === dayKey).map((e) => e.name);
  const absent = scope
    .filter((e) => employedOn(e, dayKey) && statusOn(attendanceRecords, e.id, dayKey) === 'absent')
    .map((e) => e.name);
  const hired = scope.filter((e) => validDate(e.hireDate) === dayKey).map((e) => e.name);
  const yActive = scope.filter((e) => employedOn(e, yKey)).length;
  const stage = { st4_harvest: 0, st4_dry: 0, st3: 0, st2: 0, st1: 0 };
  let ungrouped = 0;
  for (const e of scope) {
    if (!employedOn(e, dayKey)) continue;
    if (statusOn(attendanceRecords, e.id, dayKey) === 'absent') continue;
    const g = groupOf(e.department, e.position);
    if (g) stage[g] += 1; else ungrouped += 1;
  }
  return {
    dayKey,
    yesterdayActive: yActive,
    resigned,
    absent,
    hired,
    changeTotal: resigned.length + absent.length,
    newHireTotal: hired.length,
    todayActive: yActive - (resigned.length + absent.length) + hired.length,
    stage,
    ungrouped,
  };
}

// ==================== 1. 分组归口（真实岗位名） ====================
console.log('\n[1] classifyStageGroup 部门+岗位归口');
{
  const cases = [
    ['鹿茸菇生产部：四阶段', '切根分选工', 'st4_harvest'],
    ['鹿茸菇生产部：四阶段', '切菇数据统计', 'st4_harvest'],
    ['鹿茸菇生产部：四阶段', '菇根搬运员', 'st4_harvest'],
    ['鹿茸菇生产部：四阶段', '普工', 'st4_harvest'],
    ['鹿茸菇生产部：四阶段', '班长', 'st4_harvest'],
    ['鹿茸菇生产部：四阶段', '叉车工', 'st4_harvest'],
    ['鹿茸菇生产部：四阶段', '烘干包装工', 'st4_dry'],
    ['鹿茸菇生产部：四阶段', '下架机操作员', 'st4_dry'],
    ['鹿茸菇生产部：四阶段', '破碎机操作员', 'st4_dry'],
    ['鹿茸菇生产部：三阶段', '搔菌普工', 'st3'],
    ['鹿茸菇生产部：二阶段', '接种工', 'st2'],
    ['鹿茸菇生产部：一阶段', '装袋工', 'st1'],
    ['鹿茸菇生产部', '鹿茸菇生产厂长', null],
    ['鹿茸菇生产部', '生产文员', null],
    ['双孢菇生产部', '装袋工', null],
  ];
  let ok = true;
  for (const [dept, pos, expect] of cases) {
    const got = mod.classifyStageGroup(dept, pos);
    if (got !== expect) {
      ok = false;
      console.log(`     ✗ ${dept} / ${pos} → ${got}（期望 ${expect}）`);
    }
  }
  check('15 条归口用例全部命中', ok);
}

// ==================== 2. 真实数据：多日期交叉比对 ====================
console.log('\n[2] 真实数据生成与独立重算比对');
{
  // 选取：今天 + 考勤数据中的最近日期 + 一个离职/入职发生日
  const today = new Date();
  // 考勤数据可能存在非法日期（如 2026-09-31），仅保留真实存在的日历日
  const isRealDay = (key) => {
    const [y, m, d] = key.split('-').map(Number);
    const t = new Date(y, m - 1, d);
    return t.getFullYear() === y && t.getMonth() + 1 === m && t.getDate() === d;
  };
  const dateKeysInAtt = [...new Set(attendanceRecords.map((r) => r.date))].filter(isRealDay).sort();
  const lastAtt = dateKeysInAtt[dateKeysInAtt.length - 1] || dk(today.getFullYear(), today.getMonth() + 1, today.getDate());
  const resignDates = [...new Set(employees.map((e) => validDate(e.resignationDate)).filter(Boolean))].sort();
  const hireDates = [...new Set(employees.map((e) => validDate(e.hireDate)).filter(Boolean))].sort();

  const probes = [
    dk(today.getFullYear(), today.getMonth() + 1, today.getDate()),
    lastAtt,
    resignDates[resignDates.length - 1],
    hireDates[hireDates.length - 1],
  ].filter(Boolean);

  for (const key of [...new Set(probes)]) {
    const [y, m, d] = key.split('-').map(Number);
    const got = mod.buildStaffDailyReport({ employees, attendanceRecords, year: y, month: m, day: d });
    const exp = independentReport(y, m, d);

    check(`${key} 昨日在职一致 (${got.yesterdayActive})`, got.yesterdayActive === exp.yesterdayActive,
      `实现=${got.yesterdayActive} 独立=${exp.yesterdayActive}`);
    check(`${key} 离职名单一致 (${got.resignedNames.length}人)`,
      JSON.stringify([...got.resignedNames].sort()) === JSON.stringify([...exp.resigned].sort()));
    check(`${key} 脱岗名单一致 (${got.absentNames.length}人)`,
      JSON.stringify([...got.absentNames].sort()) === JSON.stringify([...exp.absent].sort()));
    check(`${key} 新入职名单一致 (${got.newHireNames.length}人)`,
      JSON.stringify([...got.newHireNames].sort()) === JSON.stringify([...exp.hired].sort()));
    check(`${key} 今日在职 = 昨日在职 - 异动 + 新入职`,
      got.todayActive === exp.todayActive &&
      got.todayActive === got.yesterdayActive - got.changeTotal + got.newHireTotal,
      `实现=${got.todayActive} 独立=${exp.todayActive}`);
    const sumStage = Object.values(got.stageCounts).reduce((s, v) => s + v, 0);
    check(`${key} 各阶段合计 + 未归口 = 今日在职`,
      sumStage + exp.ungrouped === got.todayActive,
      `阶段合计=${sumStage} 未归口=${exp.ungrouped} 今日在职=${got.todayActive}`);
    check(`${key} 阶段计数逐项一致`,
      ['st4_harvest', 'st4_dry', 'st3', 'st2', 'st1'].every((k) => got.stageCounts[k] === exp.stage[k]));
    check(`${key} 离职名单与脱岗名单无交集（不重复扣减）`,
      got.resignedNames.every((n) => !got.absentNames.includes(n)));
  }
}

// ==================== 3. 文本格式 ====================
console.log('\n[3] 报表文本格式（模板逐行）');
{
  const today = new Date();
  const r = mod.buildStaffDailyReport({
    employees, attendanceRecords,
    year: today.getFullYear(), month: today.getMonth() + 1, day: today.getDate(),
  });
  const lines = r.text.split('\n');
  console.log('----- 预览 -----');
  console.log(r.text);
  console.log('----------------');
  check('共 13 行', lines.length === 13, `实际 ${lines.length} 行`);
  check('首行 = 年/月/日｜鹿茸菇人员日报', /^\d{4}\/\d{2}\/\d{2}｜鹿茸菇人员日报$/.test(lines[0]), lines[0]);
  check('第 2 行 = 昨日在职：N 人', /^昨日在职：\d+ 人$/.test(lines[1]), lines[1]);
  check('第 3 行 = 离职 & 异动（…）', /^📌离职 & 异动（具体人员姓名：离职：.*脱岗：.*）$/.test(lines[2]), lines[2]);
  check('第 4 行 = 离职 & 异动：合计：N人', /^离职 & 异动：合计：\d+人$/.test(lines[3]), lines[3]);
  check('第 5 行 = 新入职（入职：N人；新入职：…）', /^📌新入职（入职：\d+人；新入职：.*）$/.test(lines[4]), lines[4]);
  check('第 6 行 = 新入职合计：N人；', /^新入职合计：\d+人；$/.test(lines[5]), lines[5]);
  check('第 7 行 = ✅今日在职 = …', /^✅今日在职 = 昨日在职 - 异动合计 \+ 新入职合计 = \d+人$/.test(lines[6]), lines[6]);
  check('第 8 行 = 各阶段在职人员数量：', lines[7] === '各阶段在职人员数量：', lines[7]);
  check('阶段 5 行顺序与名称正确',
    lines[8] === `四阶段采收：${r.stageCounts.st4_harvest}人` &&
    lines[9] === `四阶段烘干/包装：${r.stageCounts.st4_dry}人` &&
    lines[10] === `三阶段搔菌：${r.stageCounts.st3}人` &&
    lines[11] === `二阶段接种：${r.stageCounts.st2}人` &&
    lines[12] === `一阶段装袋：${r.stageCounts.st1}人`);
}

console.log(`\n结果：通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail === 0 ? 0 : 1);
