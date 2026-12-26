/**
 * QA：自定义列参与导出（2026-10-17）
 *
 * 背景：表头设置「新增表头」生成的列没有对应字段，值存在记录的 `customValues[key]`。
 * 此前导出遇到这类 key 一律跳过（skippedKeys 回报），导致「能填能看但导不出去」。
 * 本次改为按 customValues 正常导出。
 *
 * 校验方式（与项目既有 QA 规范一致）：
 *   1) esbuild 打包**真实实现**，在 node 里跑真实导出（写 xlsx 到临时目录再读回断言表头/单元格）；
 *   2) Grep 源码核验落盘（两页传 customColumns、列数计入自定义列、旧「已跳过」文案清除）。
 *
 * 运行：node docs/qa-1017-custom-export.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017ce-'));
const results = [];

function ok(id, name) {
  results.push({ id, name, pass: true });
}
function fail(id, name, detail) {
  results.push({ id, name, pass: false, detail });
}
function assert(id, name, cond, detail) {
  if (cond) ok(id, name);
  else fail(id, name, detail);
}
function assertEq(id, name, actual, expected) {
  assert(
    id,
    name,
    JSON.stringify(actual) === JSON.stringify(expected),
    `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`
  );
}

// ============ 0. 环境准备 ============
const memStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
  setItem: (k, v) => memStore.set(k, String(v)),
  removeItem: (k) => memStore.delete(k),
  clear: () => memStore.clear(),
};

const esbuild = require('esbuild');
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(
  entryFile,
  `
export { exportToExcel, getAllColumnHeaders, getColumnDefs } from '@/services/hrmExcelService';
`,
  'utf8'
);

const bundlePath = path.join(tmpDir, 'bundle.cjs');
esbuild.buildSync({
  entryPoints: [entryFile],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: bundlePath,
  alias: { '@': path.join(root, 'src') },
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
});

const mod = require(bundlePath);
const XLSX = require(path.join(root, 'node_modules', 'xlsx'));

function readBack(filePath) {
  const wb = XLSX.readFile(filePath);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
}

const EMP_COUNT = mod.getAllColumnHeaders('employee').length;
const TALENT_COUNT = mod.getAllColumnHeaders('talent').length;

const CUSTOM_COLS = [
  { key: 'custom_1729', label: '工位编号' },
  { key: 'custom_1730', label: '师傅姓名' },
];

const EMPLOYEES = [
  {
    id: 'e1',
    name: '张三',
    gender: '男',
    department: '鹿茸菇生产部',
    position: '切根分选工',
    idCard: '110101199001011234',
    customValues: { custom_1729: 'A-12', custom_1730: '李师傅' },
  },
  {
    id: 'e2',
    name: '王五',
    gender: '女',
    department: '总经办',
    position: '文员',
    idCard: '110101199202022345',
    // 老数据：没有 customValues 字段
  },
  {
    id: 'e3',
    name: '赵七',
    gender: '男',
    department: '生产部',
    position: '包装工',
    idCard: '110101199303033456',
    customValues: { custom_1729: 100 }, // 手工/历史数据里的数值
  },
];

const TALENTS = [
  {
    id: 't1',
    name: '钱八',
    idCard: '110101199404044567',
    registerDate: '2026-01-01',
    customValues: { custom_1729: 'B-07' },
  },
];

const originalCwd = process.cwd();
const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017ceout-'));
process.chdir(exportDir);
const clearXlsx = () =>
  fs.readdirSync(exportDir).forEach((f) => f.endsWith('.xlsx') && fs.unlinkSync(path.join(exportDir, f)));
const lastSheet = () => {
  const files = fs.readdirSync(exportDir).filter((f) => f.endsWith('.xlsx'));
  return readBack(path.join(exportDir, files[files.length - 1]));
};

try {
  // ============ A. 真实导出行为 ============
  // A1 全部表头 + customColumns → 内置全量 + 自定义追加末尾
  clearXlsx();
  const r1 = mod.exportToExcel(EMPLOYEES, 'employee', {
    useMasked: false,
    customColumns: CUSTOM_COLS,
  });
  const s1 = lastSheet();
  assertEq('A1a', '全部表头模式列数 = 内置 + 自定义', r1.columnCount, EMP_COUNT + 2);
  assertEq('A1b', '自定义列追加在末尾', s1[0].slice(-2), ['工位编号', '师傅姓名']);
  assertEq('A1c', '内置列顺序不变（首列仍是序号）', s1[0][0], '序号');
  assertEq('A1d', '自定义列取 customValues 值', [s1[1].slice(-2), s1[3].slice(-2)], [['A-12', '李师傅'], [100, '']]);
  assertEq('A1e', '缺 customValues 的老数据 → 空单元格', s1[2].slice(-2), ['', '']);
  assertEq('A1f', 'skippedKeys 为空', r1.skippedKeys, []);

  // A2 不传 customColumns → 老行为完全不变（只有内置列）
  clearXlsx();
  const r2 = mod.exportToExcel(EMPLOYEES, 'employee', { useMasked: false });
  const s2 = lastSheet();
  assertEq('A2a', '不传自定义列时列数 = 内置全量', r2.columnCount, EMP_COUNT);
  assertEq('A2b', '不传自定义列时表头无自定义列', s2[0], mod.getAllColumnHeaders('employee'));

  // A3 指定列（「导出当前展示表头」）→ 自定义列保持用户排序位置
  clearXlsx();
  const visibleCols = [
    { key: 'name', label: '姓名' },
    { key: 'custom_1729', label: '工位编号' },
    { key: 'department', label: '部门' },
  ];
  const r3 = mod.exportToExcel(EMPLOYEES, 'employee', { columns: visibleCols, useMasked: false });
  const s3 = lastSheet();
  assertEq('A3a', '展示表头模式列数 = 3', r3.columnCount, 3);
  assertEq('A3b', '自定义列按用户排序位置导出', s3[0], ['姓名', '工位编号', '部门']);
  assertEq('A3c', '同行取值正确', s3[1], ['张三', 'A-12', '鹿茸菇生产部']);
  assertEq('A3d', '展示模式 skippedKeys 为空', r3.skippedKeys, []);

  // A4 label 为空 → 用 key 兜底，不出现空表头
  clearXlsx();
  mod.exportToExcel(EMPLOYEES, 'employee', {
    columns: [{ key: 'custom_1729', label: '   ' }],
    useMasked: false,
  });
  assertEq('A4', '自定义列名空白时回退为 key', lastSheet()[0], ['custom_1729']);

  // A5 customColumns 传了内置 key → 不重复追加
  clearXlsx();
  const r5 = mod.exportToExcel(EMPLOYEES, 'employee', {
    useMasked: false,
    customColumns: [{ key: 'name', label: '重复列' }, ...CUSTOM_COLS],
  });
  assertEq('A5', '与内置列同 key 的自定义列不重复追加', r5.columnCount, EMP_COUNT + 2);

  // A6 意向人才库同样支持
  clearXlsx();
  const r6 = mod.exportToExcel(TALENTS, 'talent', {
    useMasked: false,
    customColumns: CUSTOM_COLS,
  });
  const s6 = lastSheet();
  assertEq('A6a', '意向人才库全量 + 自定义列数', r6.columnCount, TALENT_COUNT + 2);
  assertEq('A6b', '意向人才库自定义列取值', s6[1].slice(-2), ['B-07', '']);

  // A7 只有自定义列的导出不再报错（以前会被判「没有可导出的表头」）
  clearXlsx();
  const r7 = mod.exportToExcel(EMPLOYEES, 'employee', {
    columns: [{ key: 'custom_1729', label: '工位编号' }],
    useMasked: false,
  });
  assertEq('A7', '仅自定义列也能导出', [r7.columnCount, lastSheet()[1][0]], [1, 'A-12']);
} finally {
  process.chdir(originalCwd);
}

// ============ B. 源码落盘核验 ============
const readSrc = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const empSrc = readSrc('src/pages/HRMPage/EmployeeManagement.tsx');
const talentSrc = readSrc('src/pages/HRMPage/TalentPool.tsx');
const svcSrc = readSrc('src/services/hrmExcelService.ts');

assert(
  'B1',
  '员工管理导出传 customColumns（全部表头模式）',
  /customColumns:\s*mode === 'all'/.test(empSrc) &&
    /customColumns\.map\(\(c\) => \(\{ key: c\.key, label: c\.label \}\)\)/.test(empSrc),
  '未接入'
);
assert(
  'B2',
  '意向人才库导出传 customColumns（全部表头模式）',
  /customColumns:\s*mode === 'all'/.test(talentSrc) &&
    /customColumns\.map\(\(c\) => \(\{ key: c\.key, label: c\.label \}\)\)/.test(talentSrc),
  '未接入'
);
assert(
  'B3a',
  '员工管理「全部表头」列数计入自定义列',
  /allCount=\{getAllColumnHeaders\('employee'\)\.length \+ customColumns\.length\}/.test(empSrc),
  '列数未计入'
);
assert(
  'B3b',
  '意向人才库「全部表头」列数计入自定义列',
  /allCount=\{getAllColumnHeaders\('talent'\)\.length \+ customColumns\.length\}/.test(talentSrc),
  '列数未计入'
);
assert(
  'B4',
  '旧「自定义列无对应字段，已跳过」提示已移除',
  !empSrc.includes('无对应字段，已跳过') && !talentSrc.includes('无对应字段，已跳过'),
  '仍有旧文案'
);
assert(
  'B5',
  '导出服务对未知 key 走 customValues 取值',
  /customValues\?\.\[key\]/.test(svcSrc) && /customGetter/.test(svcSrc),
  '未实现'
);
const skipPushCount = (svcSrc.match(/skippedKeys\.push\(/g) || []).length;
assert(
  'B6',
  '导出服务仅对空 key 记跳过（自定义列不再跳过）',
  skipPushCount === 1 && /if \(!col\.key\) \{\s*skippedKeys\.push\(col\.key\)/.test(svcSrc),
  `skippedKeys.push 出现 ${skipPushCount} 次`
);
assert(
  'B7',
  '导出选项声明 customColumns 字段',
  /customColumns\?:\s*HrmExportColumn\[\]/.test(svcSrc),
  '未声明'
);
assert(
  'B8',
  '两页均已有 customColumns 计算（含隐藏列）',
  /columnConfigs\.filter\(\(c\) => c\.isCustom\)/.test(empSrc) &&
    /columnConfigs\.filter\(\(c\) => c\.isCustom\)/.test(talentSrc),
  '未计算自定义列'
);

// ============ 汇总 ============
const failed = results.filter((r) => !r.pass);
for (const r of results) {
  if (!r.pass) console.log(`❌ ${r.id} ${r.name} — ${r.detail}`);
}
console.log(`\n通过 ${results.length - failed.length}/${results.length}`);
if (failed.length > 0) {
  process.exitCode = 1;
} else {
  console.log('全部通过 ✅');
}
