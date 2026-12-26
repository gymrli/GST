/**
 * QA：导入识别自定义列（2026-10-17）
 *
 * 背景：自定义列的值存在 `entity.customValues[key]`。此前导入只按内置表头映射，
 * Excel 里的自定义列被忽略 → 「导出 → 改 → 再导入」断裂。本次补上识别。
 *
 * 校验方式（与项目既有 QA 规范一致）：
 *   1) esbuild 打包**真实实现**，在 node 里构造真实 xlsx 文件跑真实导入；
 *   2) 覆盖表头匹配规则、取值规则、新增/更新合并语义、导出→导入闭环、模板列对齐；
 *   3) Grep 源码核验落盘（两页接入点）。
 *
 * 运行：node docs/qa-1017-custom-import.cjs
 */

const fs = require('fs');
const path = require('path');
const os = require('os');

const root = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017ci-'));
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
export {
  importFromExcelFile,
  exportToExcel,
  downloadExcelTemplate,
  matchCustomColumns,
  pickCustomValues,
  addCustomValues,
  getAllColumnHeaders,
} from '@/services/hrmExcelService';
export { loadEmployees, saveEmployees, loadTalents, saveTalents } from '@/data/hrmService';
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

const CUSTOM = [
  { key: 'custom_1729', label: '工位编号' },
  { key: 'custom_1730', label: '师傅姓名' },
];

function makeFile(rows, name = 'import.xlsx') {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  return new File([buf], name, {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
function readBack(filePath) {
  const wb = XLSX.readFile(filePath);
  const sheet = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
}

// ============ A. 表头匹配规则 ============
const m1 = mod.matchCustomColumns(['姓名', '工位编号', '部门'], CUSTOM);
assertEq('A1a', '按自定义列名命中', m1.map((m) => [m.key, m.rawHeader]), [['custom_1729', '工位编号']]);

const m2 = mod.matchCustomColumns(['姓名', 'custom_1730'], CUSTOM);
assertEq('A2', '按列 key 也能命中', m2.map((m) => m.key), ['custom_1730']);

const m3 = mod.matchCustomColumns(['工位 编号'], CUSTOM);
assertEq('A3', '表头含空格也能命中（忽略空白）', m3.map((m) => m.rawHeader), ['工位 编号']);

const m4 = mod.matchCustomColumns(['备注'], [{ key: 'custom_1', label: '备注' }]);
assertEq('A4', '与内置表头同名 → 内置优先，不接管', m4, []);

const m5 = mod.matchCustomColumns(['工位编号'], [
  { key: 'custom_1', label: '工位编号' },
  { key: 'custom_2', label: '工位编号' },
]);
assertEq('A5', '同一表头只被一个自定义列占用', m5.map((m) => m.key), ['custom_1']);

assertEq('A6', '不传自定义列 → 空结果', mod.matchCustomColumns(['工位编号']), []);
assertEq('A7', '列名为空时用 key 兜底匹配', mod.matchCustomColumns(['custom_9'], [{ key: 'custom_9' }]).length, 1);

// ============ B. 取值规则 ============
const b1Matched = mod.matchCustomColumns(['工位编号', '师傅姓名'], CUSTOM);
assertEq(
  'B1',
  '正常取值',
  mod.pickCustomValues({ 工位编号: 'A-12', 师傅姓名: '李师傅' }, b1Matched),
  { custom_1729: 'A-12', custom_1730: '李师傅' }
);
assertEq(
  'B2',
  '空单元格不写入（导入时保留原值）',
  mod.pickCustomValues({ 工位编号: '', 师傅姓名: '   ' }, b1Matched),
  undefined
);
assertEq(
  'B3',
  '数字单元格转字符串',
  mod.pickCustomValues({ 工位编号: 100 }, b1Matched),
  { custom_1729: '100' }
);
const b4Parsed = mod.addCustomValues({ 工位编号: 'A-1' }, { name: '张三' }, b1Matched);
assertEq('B4', 'addCustomValues 挂到解析结果上', b4Parsed.customValues, { custom_1729: 'A-1' });
assertEq('B5', 'parsed 为 null 时原样返回', mod.addCustomValues({}, null, b1Matched), null);

// ============ C. 端到端导入 ============
const originalCwd = process.cwd();
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa1017ciout-'));
process.chdir(workDir);

(async () => {
  try {
    // C1 新增记录带自定义列
    memStore.clear();
    const file1 = makeFile([
      ['身份证号码', '姓名', '部门', '工位编号', '师傅姓名'],
      ['110101199001011234', '张三', '鹿茸菇生产部', 'A-12', '李师傅'],
      ['110101199202022345', '王五', '总经办', '', ''],
    ]);
    const r1 = await mod.importFromExcelFile(file1, 'employee', 'dynamic', { customColumns: CUSTOM });
    const emps1 = mod.loadEmployees();
    assertEq('C1a', '导入新增 2 条', [r1.added, r1.updated, r1.failed], [2, 0, 0]);
    assertEq('C1b', '自定义列值落到 customValues', emps1[0].customValues, {
      custom_1729: 'A-12',
      custom_1730: '李师傅',
    });
    assertEq('C1c', '空自定义单元格不产生键', emps1[1].customValues, undefined);
    assertEq('C1d', '回报识别到的自定义列', r1.customColumns, ['工位编号', '师傅姓名']);

    // C2 更新已有记录：空单元格保留原值，有值覆盖
    memStore.clear();
    mod.saveEmployees([
      {
        id: 'emp_1',
        name: '张三',
        gender: '男',
        phone: '',
        idCard: '110101199001011234',
        age: 35,
        department: '鹿茸菇生产部',
        position: '',
        supervisor: '',
        hireDate: '',
        education: '',
        address: '',
        householdAddress: '',
        bankAccount: '',
        bankName: '',
        emergencyContact: '',
        emergencyPhone: '',
        isRegularEmployee: false,
        regularizationDate: '',
        resignationDate: '',
        resignationProcessStatus: '未办理',
        remarks: '',
        customValues: { custom_1729: 'OLD', custom_1730: '老师傅' },
      },
    ]);
    const file2 = makeFile([
      ['身份证号码', '姓名', '工位编号', '师傅姓名'],
      ['110101199001011234', '张三', 'NEW-1', ''],
    ]);
    const r2 = await mod.importFromExcelFile(file2, 'employee', 'dynamic', { customColumns: CUSTOM });
    const emp2 = mod.loadEmployees()[0];
    assertEq('C2a', '更新计入 updated', [r2.added, r2.updated], [0, 1]);
    assertEq('C2b', '有值覆盖、空值保留原值', emp2.customValues, {
      custom_1729: 'NEW-1',
      custom_1730: '老师傅',
    });
    assertEq('C2c', '内置字段照常更新', emp2.name, '张三');

    // C3 不传自定义列 → 完全保持旧行为
    memStore.clear();
    const file3 = makeFile([
      ['身份证号码', '姓名', '工位编号'],
      ['110101199001011234', '张三', 'A-12'],
    ]);
    const r3 = await mod.importFromExcelFile(file3, 'employee', 'dynamic');
    assertEq('C3a', '不传配置时不写 customValues', mod.loadEmployees()[0].customValues, undefined);
    assertEq('C3b', '不传配置时回报为空', r3.customColumns, undefined);

    // C4 意向人才库同样生效
    memStore.clear();
    const file4 = makeFile([
      ['身份证号码', '姓名', '工位编号'],
      ['110101199404044567', '钱八', 'B-07'],
    ]);
    const r4 = await mod.importFromExcelFile(file4, 'talent', 'dynamic', { customColumns: CUSTOM });
    assertEq('C4', '人才库导入自定义列', [
      r4.added,
      mod.loadTalents()[0].customValues,
    ], [1, { custom_1729: 'B-07' }]);

    // C5 导出 → 导入 闭环（不脱敏导出，保证身份证可用于匹配）
    memStore.clear();
    const seed = [
      {
        id: 'emp_a',
        name: '甲',
        gender: '男',
        phone: '13800000001',
        idCard: '110101199001011234',
        age: 30,
        department: '生产部',
        position: '包装工',
        supervisor: '',
        hireDate: '2024-01-01',
        education: '高中',
        address: '',
        householdAddress: '',
        bankAccount: '',
        bankName: '',
        emergencyContact: '',
        emergencyPhone: '',
        isRegularEmployee: true,
        regularizationDate: '',
        resignationDate: '',
        resignationProcessStatus: '未办理',
        remarks: '',
        customValues: { custom_1729: 'A-12', custom_1730: '李师傅' },
      },
      {
        id: 'emp_b',
        name: '乙',
        gender: '女',
        phone: '13800000002',
        idCard: '110101199202022345',
        age: 28,
        department: '总经办',
        position: '文员',
        supervisor: '',
        hireDate: '2024-02-01',
        education: '本科',
        address: '',
        householdAddress: '',
        bankAccount: '',
        bankName: '',
        emergencyContact: '',
        emergencyPhone: '',
        isRegularEmployee: false,
        regularizationDate: '',
        resignationDate: '',
        resignationProcessStatus: '未办理',
        remarks: '',
        customValues: { custom_1729: 'B-03' },
      },
    ];
    fs.readdirSync(workDir).forEach((f) => f.endsWith('.xlsx') && fs.unlinkSync(path.join(workDir, f)));
    mod.exportToExcel(seed, 'employee', { useMasked: false, customColumns: CUSTOM });
    const exported = fs.readdirSync(workDir).filter((f) => f.endsWith('.xlsx'))[0];
    const exportedSheet = readBack(path.join(workDir, exported));
    assert('C5a', '导出文件末尾是自定义列', exportedSheet[0].slice(-2).join('|') === '工位编号|师傅姓名', '列位置不符');

    const exportBuffer = fs.readFileSync(path.join(workDir, exported));
    const reopenFile = new File([exportBuffer], exported, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    memStore.clear(); // 模拟新设备空库
    const r5 = await mod.importFromExcelFile(reopenFile, 'employee', 'dynamic', { customColumns: CUSTOM });
    const afterImport = mod.loadEmployees();
    assertEq('C5b', '闭环导入 2 条', [r5.added, r5.failed], [2, 0]);
    assertEq('C5c', '闭环后自定义列值一致', afterImport.map((e) => e.customValues), [
      { custom_1729: 'A-12', custom_1730: '李师傅' },
      { custom_1729: 'B-03' },
    ]);

    // C6 模板：含自定义列，且示例行列数与表头对齐
    fs.readdirSync(workDir).forEach((f) => f.endsWith('.xlsx') && fs.unlinkSync(path.join(workDir, f)));
    mod.downloadExcelTemplate('employee', { customColumns: CUSTOM });
    const tplFile = fs.readdirSync(workDir).filter((f) => f.endsWith('.xlsx'))[0];
    const tpl = readBack(path.join(workDir, tplFile));
    assertEq('C6a', '模板末尾追加自定义列', tpl[0].slice(-2), ['工位编号', '师傅姓名']);
    assertEq('C6b', '模板示例行与表头列数一致（修掉历史错位）', tpl[1].length, tpl[0].length);
    assertEq('C6c', '模板示例行按表头映射（姓名列正确）', tpl[1][tpl[0].indexOf('姓名')], '张三');
    assertEq('C6d', '模板自定义列留空待填', tpl[1].slice(-2), ['', '']);
  } finally {
    process.chdir(originalCwd);
  }

  // ============ D. 源码落盘核验 ============
  const readSrc = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const empSrc = readSrc('src/pages/HRMPage/EmployeeManagement.tsx');
  const talentSrc = readSrc('src/pages/HRMPage/TalentPool.tsx');
  const svcSrc = readSrc('src/services/hrmExcelService.ts');

  assert(
    'D1',
    '员工管理导入传入 customColumns',
    /importFromExcelFile\(importFile, 'employee', mode,\s*\{/.test(empSrc) &&
      /customColumns: customColumns\.map/.test(empSrc),
    '未接入'
  );
  assert(
    'D2',
    '意向人才库导入传入 customColumns',
    /importFromExcelFile\(importFile, 'talent', mode,\s*\{/.test(talentSrc) &&
      /customColumns: customColumns\.map/.test(talentSrc),
    '未接入'
  );
  assert(
    'D3',
    '两页导出模板也带自定义列',
    /downloadExcelTemplate\('employee',\s*\{/.test(empSrc) &&
      /downloadExcelTemplate\('talent',\s*\{/.test(talentSrc),
    '模板未带自定义列'
  );
  assert(
    'D4',
    '导入结果回报自定义列名',
    /customColumns\?:\s*string\[\]/.test(svcSrc) && /已识别自定义列/.test(empSrc + talentSrc),
    '未回报'
  );
  assert(
    'D5',
    '导入不再按位置数组生成模板示例行',
    !/const sampleData: \(string \| number\)\[\] = type === 'talent'/.test(svcSrc),
    '仍是位置数组'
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
})();
