/**
 * HRM 员工管理 · 汇报文件导出
 *
 * 2026-10-18 新增；2026-10-18 细化（与预览表完全同源）
 *
 * 输出一个工作簿（.xlsx），含 3 个子表：
 *   1. 人员明细表          —— 全部在职员工
 *   2. 间接生产员工明细表  —— 非生产部门（部门名不含「生产」）的在职员工
 *   3. 人员统计-透视表     —— 行=部门、计数项=姓名，含总计（静态汇总值，等价于透视结果）
 *
 * 细化后的口径（全部与员工管理预览表保持一致）：
 *   - **人员顺序** = sortHrmEmployees：部门先后取「部门管理」里的自定义顺序，
 *     部门内先后取「人员排序」里的自定义名单，名单外人员按录入顺序追加；
 *   - **表头** = 预览表当前展示的列（表头设置里的显隐 + 顺序 + 列名 label）；
 *   - **部门排序** = getDepartmentList()（即部门管理顺序），透视表同口径。
 *
 * 其它口径：
 *   - 在职 = resignationDate 为空；
 *   - 直接生产 = 部门名含「生产」（鹿茸菇生产部 / 双孢菇生产部 / 生产部 等）；
 *   - 间接生产 = 其余部门（总经办/仓储/质检/销售/财务/人事/行政…）；
 *   - 汇报文件展示完整值（身份证 / 银行账号不脱敏），便于归档核对。
 */
import { type IEmployee } from '@/data/personnel';
import { type ColumnConfig } from '@/components/hrm/ColumnConfigDialog';
import { getColumnDefs } from '@/services/hrmExcelService';
import { sortHrmEmployees } from '@/data/hrmSort';
import { getDepartmentList, normalizeDeptName } from '@/data/hrmService';
import { STANDARD_EMPLOYEE_COLUMNS } from '@/data/standardEmployeeColumns';
import {
  downloadStyledExcelMultiSheet,
  type StyledSheetPayload,
} from '@/utils/styledStageExport';
import { formatDateYmd } from '@/lib/dateFormat';

/** 列宽（按表头文字，命中则使用，否则默认 14） */
const COL_WIDTH: Record<string, number> = {
  序号: 6,
  姓名: 12,
  性别: 6,
  年龄: 6,
  联系电话: 15,
  身份证号码: 22,
  入职日期: 12,
  部门: 16,
  职位: 16,
  '职位/岗位': 16,
  直属主管: 12,
  银行账号: 22,
  开户行: 18,
  开户行名称: 18,
  是否转正: 9,
  转正时间: 12,
  离职日期: 12,
  办理手续状态: 12,
  通讯地址: 28,
  户籍地址: 28,
  紧急联系人: 12,
  紧急联系电话: 15,
  考勤机录入: 10,
  打卡开始: 12,
  打卡结束: 12,
  打卡开始时间: 12,
  打卡结束时间: 12,
  备注: 20,
};

export interface EmployeeReportResult {
  fileName: string;
  /** 在职总人数 */
  total: number;
  /** 直接生产人数 */
  direct: number;
  /** 间接生产人数 */
  indirect: number;
  /** 部门数 */
  deptCount: number;
  /** 导出的列数（= 预览表展示列数） */
  columnCount: number;
}

/** 在职判定：无离职日期 */
function isActive(e: IEmployee): boolean {
  return !String(e.resignationDate || '').trim();
}

/** 直接生产部门：部门名含「生产」 */
function isDirectProductionDept(department: string): boolean {
  return String(department || '').includes('生产');
}

/**
 * 解析导出列
 *
 * 优先用预览表当前展示的列（visible=true，顺序即展示顺序）；
 * 展示列意外为空（用户全部隐藏）时回退到标准列，避免导出空白表。
 */
export function resolveReportColumns(columns?: ColumnConfig[]): ColumnConfig[] {
  const shown = (columns || []).filter((c) => c && c.visible && c.label);
  if (shown.length > 0) return shown;
  return STANDARD_EMPLOYEE_COLUMNS.filter((c) => c.visible);
}

/** 单列取值（与表格同口径，但身份证/银行账号不脱敏；自定义列取 customValues） */
function cellValue(
  emp: IEmployee,
  col: ColumnConfig,
  index: number,
  defMap: Map<string, { getValue: (item: IEmployee, i: number, masked: boolean) => string | number }>
): string | number {
  if (col.key === 'index') return index + 1;
  const def = defMap.get(col.key);
  if (def) {
    const v = def.getValue(emp, index, false);
    return v ?? '';
  }
  // 表头设置里新增的自定义列
  return (emp.customValues || {})[col.key] ?? '';
}

/** 按展示列把员工列表转成 2D 数据（第一行为表头） */
function buildDetailRows(
  list: IEmployee[],
  columns: ColumnConfig[]
): {
  rows: (string | number)[][];
  widths: { width: number }[];
  headers: string[];
} {
  const defMap = new Map(getColumnDefs('employee').map((d) => [d.key, d]));
  const headers = columns.map((c) => c.label);
  const rows: (string | number)[][] = [
    headers,
    ...list.map((e, i) => columns.map((c) => cellValue(e, c, i, defMap))),
  ];
  const widths = headers.map((h) => ({ width: COL_WIDTH[h] ?? (h.length > 4 ? 16 : 14) }));
  return { rows, widths, headers };
}

/** 构建人员统计（透视）工作表：部门顺序 = 部门管理顺序 */
function buildPivotSheet(list: IEmployee[]): StyledSheetPayload {
  // 部门 → 人数（计数项:姓名）
  const counter = new Map<string, number>();
  list.forEach((e) => {
    const dept = String(e.department || '').trim() || '未填写部门';
    counter.set(dept, (counter.get(dept) || 0) + 1);
  });

  // 部门管理里的顺序（getDepartmentList 已应用用户自定义排序）
  const deptRank = new Map<string, number>();
  getDepartmentList().forEach((d, i) => deptRank.set(normalizeDeptName(d), i));
  const tail = deptRank.size;

  const depts = [...counter.keys()].sort((a, b) => {
    const ra = deptRank.get(normalizeDeptName(a)) ?? tail;
    const rb = deptRank.get(normalizeDeptName(b)) ?? tail;
    if (ra !== rb) return ra - rb;
    // 都不在部门列表里（或同名归一冲突）：按名称稳定排序
    return a.localeCompare(b, 'zh-CN');
  });

  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const rows: (string | number)[][] = [
    ['人员统计（数据透视表）', '', ''],
    [`统计日期：${stamp} ｜ 计数项：姓名 ｜ 行：部门`, '', ''],
    ['部门', '计数项:姓名', '占比'],
    ...depts.map((d) => [
      d,
      counter.get(d) || 0,
      list.length > 0 ? Number((((counter.get(d) || 0) / list.length) * 100).toFixed(1)) : 0,
    ]),
    ['总计', list.length, list.length > 0 ? 100 : 0],
  ];

  return {
    sheetName: '人员统计-透视表',
    data: rows,
    columns: [{ width: 22 }, { width: 16 }, { width: 10 }],
    merges: [
      { startRow: 0, startCol: 0, endRow: 0, endCol: 2 },
      { startRow: 1, startCol: 0, endRow: 1, endCol: 2 },
    ],
    titleRowIndices: [0],
    headerRowIndices: [2],
    totalRowIndices: [rows.length - 1],
    freeze: { xSplit: 0, ySplit: 3 },
  };
}

/**
 * 员工管理汇报文件 · 纯数据组装（不触发下载）
 *
 * 拆出来便于单测/预览：人员顺序、表头列、透视部门顺序都在这里决定。
 */
export function buildEmployeeReport(
  employees: IEmployee[],
  columns?: ColumnConfig[]
): {
  fileName: string;
  sheets: StyledSheetPayload[];
  result: EmployeeReportResult;
} {
  const active = employees.filter(isActive);
  if (active.length === 0) {
    throw new Error('暂无在职员工，无法导出');
  }

  // 与预览表同一排序：部门管理顺序 + 部门内人员排序
  const sorted = sortHrmEmployees(active);
  const indirect = sorted.filter((e) => !isDirectProductionDept(e.department));
  const directCount = sorted.length - indirect.length;

  const exportColumns = resolveReportColumns(columns);
  const main = buildDetailRows(sorted, exportColumns);
  const indirectSheet = buildDetailRows(indirect, exportColumns);

  const now = new Date();
  const fileName = `在职人员名单${now.getMonth() + 1}月${now.getDate()}日 更新.xlsx`;

  const sheets: StyledSheetPayload[] = [
    {
      sheetName: '人员明细表',
      data: main.rows,
      columns: main.widths,
      headerRowIndices: [0],
      freeze: { xSplit: 0, ySplit: 1 },
    },
    {
      sheetName: '间接生产员工明细表',
      // 无间接生产人员时保留表头 + 一行说明，避免空表被误认为导出失败
      data:
        indirectSheet.rows.length > 1
          ? indirectSheet.rows
          : [indirectSheet.headers, ['（暂无间接生产员工）']],
      columns: indirectSheet.widths,
      headerRowIndices: [0],
      freeze: { xSplit: 0, ySplit: 1 },
    },
    buildPivotSheet(sorted),
  ];

  return {
    fileName,
    sheets,
    result: {
      fileName,
      total: sorted.length,
      direct: directCount,
      indirect: indirect.length,
      deptCount: new Set(sorted.map((e) => String(e.department || '').trim() || '未填写部门')).size,
      columnCount: exportColumns.length,
    },
  };
}

/**
 * 导出员工管理汇报文件
 *
 * @param employees 员工全量（内部按在职过滤）
 * @param columns   预览表当前展示的列配置（表头设置的显隐/顺序/列名）
 * @returns 文件名与统计结果
 */
export async function exportEmployeeReport(
  employees: IEmployee[],
  columns?: ColumnConfig[]
): Promise<EmployeeReportResult> {
  const { fileName, sheets, result } = buildEmployeeReport(employees, columns);
  await downloadStyledExcelMultiSheet({ fileName, sheets });
  return result;
}

/** 供 UI 展示的默认文件名（与导出时同口径，便于提示） */
export function getEmployeeReportFileName(now = new Date()): string {
  return `在职人员名单${now.getMonth() + 1}月${now.getDate()}日 更新.xlsx`;
}

/** 最近一次导出的日期文案（yyyy-mm-dd） */
export function getEmployeeReportStamp(now = new Date()): string {
  return formatDateYmd(now);
}
