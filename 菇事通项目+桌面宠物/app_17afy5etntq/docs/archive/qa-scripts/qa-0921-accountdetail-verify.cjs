/**
 * QA 验证脚本：月度预览总表「一键导出核算明细表」+「是否在职」口径定稿
 * 日期：2026-09-21
 *
 * 验证内容：
 *   A. 是否在职新口径：人员信息未离职→是、已离职→否（旧「月内任一天在职」口径废弃）
 *   B. 一键导出核算明细表：6 个阶段各一个子表，文件名「{月}月核算明细表.xlsx」
 *   C. styledStageExport 多子表工具导出与单表委托
 *   D. ExcelJS 实测：6 个子表 sheet 名可共存（唯一、≤31 字符）
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const M = path.join(ROOT, 'src/pages/StageProductionPage/sections/MonthlySummaryTable.tsx');
const S = path.join(ROOT, 'src/utils/styledStageExport.ts');

let pass = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('  [PASS] ' + name); }
  catch (e) { fail++; console.log('  [FAIL] ' + name + ' -- ' + e.message); }
}
function readSrc(file) { return fs.readFileSync(file, 'utf8'); }
function grepCount(src, pattern) { return (src.match(new RegExp(pattern, 'g')) || []).length; }

console.log('===== A. 是否在职口径（未离职→是、已离职→否） =====');
const mSrc = readSrc(M);
check('A1 新函数 isEmployeeActive：!parseResignationDate 即「是」', () => {
  assert.ok(/function isEmployeeActive\(resignationDate: string \| undefined\): boolean \{\s*return !parseResignationDate\(resignationDate \|\| ''\);/.test(mSrc));
});
check('A2 旧函数 isEmployeeActiveInMonth 已完全移除', () => {
  assert.strictEqual(grepCount(mSrc, 'isEmployeeActiveInMonth'), 0);
});
check('A3 employeeStatusMap 调用 isEmployeeActive（不再按年月判定）', () => {
  assert.ok(grepCount(mSrc, 'map\\.set\\(emp\\.name, isEmployeeActive\\(emp\\.resignationDate\\)\\)') === 1);
});
check('A4 页面/导出共用「是/否/—」渲染口径', () => {
  // 2026-10-20：页面在职列改为富文本（「是（在职）」/「否（不在职）」带颜色），
  // 断言随之从「? '是' : '否'」改为「两种渲染都存在且口径一致」。
  assert.ok(grepCount(mSrc, "\\? '是' : '否'") >= 1, 'buildStageSheet 1 处');
  assert.ok(/是（在职）/.test(mSrc) && /否（不在职）/.test(mSrc), '页面表格的在职/不在职渲染');
});
check('A5 口径注释明确「未离职→是、已离职→否」', () => {
  assert.ok(/未离职（无有效离职日期）→ 是/.test(mSrc) && /已离职（有有效离职日期）→ 否/.test(mSrc));
});

console.log('===== B. 一键导出核算明细表 =====');
check('B1 handleExportAll 已用 useCallback 定义', () => {
  assert.ok(grepCount(mSrc, 'const handleExportAll = useCallback') === 1);
});
check('B2 遍历 STAGE_PIECEWORK_CONFIGS 构建全部阶段子表', () => {
  assert.ok(/for \(const cfg of STAGE_PIECEWORK_CONFIGS\) \{/.test(mSrc));
});
check('B3 harvest 走 buildHarvestSheet + computeHarvestSummary', () => {
  assert.ok(/cfg\.key === 'harvest'[\s\S]{0,60}buildHarvestSheet\(computeHarvestSummary\(records, prices, year, month\)/.test(mSrc));
});
check('B4 普通阶段走 computeStageSummary + buildStageSheet', () => {
  // 2026-10-20：computeStageSummary 新增第 6 参 calcMode（工资核算方式），断言放宽为可选尾参
  assert.ok(/computeStageSummary\(records, prices, cfg\.key, year, month(, calcMode)?\)/.test(mSrc));
});
check('B5 文件名为「{month}月核算明细表.xlsx」', () => {
  assert.ok(grepCount(mSrc, "fileName: `\\$\\{month\\}月核算明细表\\.xlsx`") === 1);
});
check('B6 调用 downloadStyledExcelMultiSheet', () => {
  assert.ok(grepCount(mSrc, 'downloadStyledExcelMultiSheet\\(\\{ fileName') === 1);
});
check('B7 工具栏按钮「一键导出核算明细表」存在', () => {
  assert.ok(grepCount(mSrc, '一键导出核算明细表') >= 2, '按钮文案 + 注释各 1 处');
});
check('B8 导出不受姓名搜索影响（全量核算数据）', () => {
  assert.ok(/与姓名搜索无关：始终导出所选月份全量核算数据/.test(mSrc));
});
check('B9 两个 sheet 构建函数已抽取并被复用（单表导出同样调用）', () => {
  assert.ok(grepCount(mSrc, 'buildStageSheet\\(') >= 3, '定义 + handleExportAll + exportStageCrossMonthly');
  assert.ok(grepCount(mSrc, 'buildHarvestSheet\\(') >= 3, '定义 + handleExportAll + exportHarvestMonthly');
});

console.log('===== C. styledStageExport 多子表工具 =====');
const sSrc = readSrc(S);
check('C1 downloadStyledExcelMultiSheet 已导出', () => {
  assert.ok(/export async function downloadStyledExcelMultiSheet/.test(sSrc));
});
check('C2 StyledSheetPayload 已导出（单表/多表共用载荷）', () => {
  assert.ok(/export interface StyledSheetPayload/.test(sSrc));
});
check('C3 downloadStyledExcel 单表委托多表实现（样式契约不变）', () => {
  assert.ok(/await downloadStyledExcelMultiSheet\(\{ fileName: options\.fileName, sheets: \[options\] \}\)/.test(sSrc));
});
check('C4 多表实现遍历 sheets 逐个写入工作簿', () => {
  assert.ok(/for \(const sheet of options\.sheets\) \{\s*fillStyledWorksheet\(wb, sheet\);\s*\}/.test(sSrc));
});

console.log('===== D. ExcelJS 实测：6 个子表 sheet 名共存 =====');
const ExcelJS = require(path.join(ROOT, 'node_modules/exceljs'));
const SHEET_NAMES = ['第一阶段', '第二阶段', '第三阶段', '鲜菇采收', '烘干包装', '鲜菇包装'];
check('D1 6 个 sheet 名唯一', () => {
  assert.strictEqual(new Set(SHEET_NAMES).size, 6);
});
check('D2 sheet 名均 ≤31 字符（ExcelJS 限制）', () => {
  for (const n of SHEET_NAMES) assert.ok(n.length <= 31, n + ' 长度 ' + n.length);
});
check('D3 ExcelJS 实建 6 子表工作簿成功且名称一致', () => {
  const wb = new ExcelJS.Workbook();
  for (const n of SHEET_NAMES) wb.addWorksheet(n, { views: [{ state: 'frozen', xSplit: 6, ySplit: 4 }] });
  assert.strictEqual(wb.worksheets.length, 6);
  assert.deepStrictEqual(wb.worksheets.map(w => w.name), SHEET_NAMES);
});
check('D4 子表顺序与 STAGE_PIECEWORK_CONFIGS 一致（第一阶段→鲜菇包装）', () => {
  const cfgSrc = readSrc(path.join(ROOT, 'src/data/stagePiecework.ts'));
  // 2026-10-20：原先用「名称在整份文件里的首次出现位置」比较，容易被常量/注释里的同名字样带偏。
  // 改为只截取 STAGE_PIECEWORK_CONFIGS 定义块，按 key 顺序校验。
  const blockStart = cfgSrc.indexOf('export const STAGE_PIECEWORK_CONFIGS');
  const blockEnd = cfgSrc.indexOf('];', blockStart);
  assert.ok(blockStart >= 0 && blockEnd > blockStart, '未找到 STAGE_PIECEWORK_CONFIGS 定义块');
  const block = cfgSrc.slice(blockStart, blockEnd);
  const expectedKeys = ['phase1', 'phase2', 'phase3', 'harvest', 'drying', 'freshPack'];
  const idx = expectedKeys.map(k => block.indexOf(`key: '${k}'`));
  assert.ok(idx.every(i => i >= 0), '配置块缺少某个阶段 key：' + expectedKeys.join('/'));
  for (let i = 1; i < idx.length; i++) assert.ok(idx[i] > idx[i - 1], expectedKeys[i] + ' 应排在 ' + expectedKeys[i - 1] + ' 之后');
});

console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
process.exit(fail > 0 ? 1 : 0);
