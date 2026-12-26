/**
 * 考勤 Excel 导出/导入共用格式层（F4）
 *
 * 系统导出格式 = 可见「考勤表」sheet（格式不变）+ 隐藏 `__mogu_meta__` 元数据页。
 * 导入侧按 判别优先级 自动识别：meta（系统格式）> 旧模板正则（YYYY-MM-DD_出勤 双列头）> 报错。
 *
 * meta sheet 结构（首行键值对）：
 *   type        = 'mogu-attendance-export'
 *   version     = 1
 *   year        = 2026
 *   month       = 7
 *   exportedAt  = ISO 时间戳
 */

import * as XLSX from 'xlsx';

/** 隐藏元数据 sheet 名 */
export const ATTENDANCE_META_SHEET_NAME = '__mogu_meta__';

/** 系统导出格式标识 */
export const ATTENDANCE_EXPORT_TYPE = 'mogu-attendance-export';

/** 系统导出格式版本 */
export const ATTENDANCE_EXPORT_VERSION = 1;

/** 可见考勤表 sheet 名 */
export const ATTENDANCE_MAIN_SHEET_NAME = '考勤表';

/** 系统导出格式 meta */
export interface AttendanceExportMeta {
  type: string;
  version: number;
  year: number;
  month: number;
  exportedAt: string;
}

/**
 * 在导出工作簿中追加隐藏元数据 sheet（不动可见 sheet，满足"导出格式内容不变"）
 */
export function appendAttendanceMetaSheet(
  wb: XLSX.WorkBook,
  year: number,
  month: number,
): void {
  const meta: AttendanceExportMeta = {
    type: ATTENDANCE_EXPORT_TYPE,
    version: ATTENDANCE_EXPORT_VERSION,
    year,
    month,
    exportedAt: new Date().toISOString(),
  };
  const aoa: (string | number)[][] = Object.entries(meta).map(([k, v]) => [k, v]);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  XLSX.utils.book_append_sheet(wb, ws, ATTENDANCE_META_SHEET_NAME);
  // 隐藏 meta sheet（通过工作簿视图 SheetProps 隐藏）
  //
  // 2026-10-22 修复（用户反馈「导出后考勤表被自动隐藏」）：
  //   SheetJS 的 wb.Workbook.Sheets 是**按 SheetNames 下标对齐**的数组，
  //   旧实现只 push 一项 { name: meta, Hidden: 1 } → 落在下标 0，
  //   而序号 0 的 sheet 是「考勤表」→ Excel/WPS 打开时隐藏的是考勤表、meta 反而不隐藏。
  //   修复：先按 SheetNames 顺序补齐占位项，只把 meta 自己那一项置 Hidden = 1，
  //   确保可见 sheet（考勤表）永远是可见状态。
  try {
    const sheets: unknown[] = ((wb.Workbook ||= {}).Sheets ||= []) as unknown[];
    for (let i = 0; i < wb.SheetNames.length; i++) {
      const name = wb.SheetNames[i];
      const cur = sheets[i] as { name?: string; Hidden?: number } | undefined;
      if (!cur || typeof cur !== 'object') {
        sheets[i] = { name };
      } else if (!cur.name) {
        cur.name = name;
      }
      // 显式声明可见，避免残留的 Hidden 状态串到考勤表
      const entry = sheets[i] as { name?: string; Hidden?: number };
      if (entry.name !== ATTENDANCE_META_SHEET_NAME) entry.Hidden = 0;
    }
    const metaIdx = wb.SheetNames.indexOf(ATTENDANCE_META_SHEET_NAME);
    if (metaIdx >= 0) {
      const cur = sheets[metaIdx] as { name?: string; Hidden?: number } | undefined;
      if (cur && typeof cur === 'object') {
        cur.name = ATTENDANCE_META_SHEET_NAME;
        cur.Hidden = 1;
      } else {
        sheets[metaIdx] = { name: ATTENDANCE_META_SHEET_NAME, Hidden: 1 };
      }
    }
  } catch {
    // 隐藏失败不影响导出（meta sheet 可见也可接受；考勤表必须保持可见）
  }
}

/**
 * 读取并校验元数据 sheet
 *
 * @returns meta（type 校验通过时）；不存在或不匹配返回 null
 */
export function readAttendanceMetaSheet(
  wb: XLSX.WorkBook,
): AttendanceExportMeta | null {
  const ws = wb.Sheets[ATTENDANCE_META_SHEET_NAME];
  if (!ws) return null;
  try {
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(ws, { header: 1 });
    const map: Record<string, string | number> = {};
    for (const row of rows || []) {
      if (Array.isArray(row) && row.length >= 2) {
        map[String(row[0])] = row[1];
      }
    }
    if (String(map.type) !== ATTENDANCE_EXPORT_TYPE) return null;
    const year = parseInt(String(map.year), 10);
    const month = parseInt(String(map.month), 10);
    if (!year || !month) return null;
    return {
      type: ATTENDANCE_EXPORT_TYPE,
      version: parseInt(String(map.version), 10) || 1,
      year,
      month,
      exportedAt: String(map.exportedAt || ''),
    };
  } catch {
    return null;
  }
}

/** 系统导出格式的表头解析结果 */
export interface SystemFormatHeader {
  /** 格式标识：system = 系统导出格式；legacy = 旧模板格式；none = 无法识别 */
  format: 'system' | 'legacy' | 'none';
  /** 系统格式时的年/月（用于 M月D日 → YYYY-MM-DD 还原） */
  year?: number;
  month?: number;
  /** 日期列：{ 出勤列索引, 完整日期 } */
  dateColumns: { attendCol: number; date: string }[];
  /** 姓名列 / 部门列索引（旧模板：0/1；系统格式：1/2） */
  nameCol: number;
  deptCol: number;
}

/**
 * 判别工作簿的考勤格式（判别优先级：meta > 旧模板正则 > 无法识别）
 *
 * 系统导出格式表头（第 1 行）：序号 | 姓名 | 阶段 | 职位/岗位 | 在职情况 | 备注 | 7月3日(四) | (空) | … | 出勤(天)…
 * 第 2 行：出勤 / 加班 交替。
 * 旧模板表头（第 1 行）：姓名 | 部门 | 2026-07-01_出勤 | …（每 2 列一个日期块）。
 */
export function detectAttendanceWorkbookFormat(
  rows: unknown[][],
  wb: XLSX.WorkBook,
): SystemFormatHeader {
  // 1) 系统导出格式：隐藏 meta sheet 存在且 type 匹配
  const meta = readAttendanceMetaSheet(wb);
  if (meta) {
    const headerRow = rows[0] || [];
    // 第 2 行为 出勤/加班 交替（跳过固定列区与汇总列区）
    const subRow = rows[1] || [];
    const dateColumns: { attendCol: number; date: string }[] = [];
    for (let c = 0; c < headerRow.length; c++) {
      const text = String(headerRow[c] ?? '').trim();
      // P1-9 新格式：形如 "2026-07-03(四)"（yyyy-mm-dd 统一后的导出表头）
      const mYmd = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
      // 旧格式（兼容存量导出文件）：形如 "7月3日(四)" / "12月28日(日)"
      const m = text.match(/^(\d{1,2})月(\d{1,2})日/);
      if (!mYmd && !m) continue;
      // 校验第 2 行该列为"出勤"（且下一列为"加班"），避免汇总列误匹配
      if (String(subRow[c] ?? '').trim() !== '出勤') continue;
      if (mYmd) {
        dateColumns.push({ attendCol: c, date: `${mYmd[1]}-${mYmd[2]}-${mYmd[3]}` });
      } else if (m) {
        const day = parseInt(m[2], 10);
        dateColumns.push({
          attendCol: c,
          date: `${meta.year}-${String(meta.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        });
      }
    }
    if (dateColumns.length > 0) {
      return { format: 'system', year: meta.year, month: meta.month, dateColumns, nameCol: 1, deptCol: 2 };
    }
  }

  // 2) 旧模板格式：^(\d{4}-\d{2}-\d{2})_出勤$ 双列头
  const headerRow = rows[0] || [];
  const legacyColumns: { attendCol: number; date: string }[] = [];
  for (let c = 0; c < headerRow.length; c++) {
    const text = String(headerRow[c] ?? '').trim();
    const m = text.match(/^(\d{4}-\d{2}-\d{2})_出勤$/);
    if (m) {
      legacyColumns.push({ attendCol: c, date: m[1] });
    }
  }
  if (legacyColumns.length > 0) {
    return { format: 'legacy', dateColumns: legacyColumns, nameCol: 0, deptCol: 1 };
  }

  // 3) 无法识别
  return { format: 'none', dateColumns: [], nameCol: 0, deptCol: 1 };
}

/** 无法识别格式时的报错提示文案（含两种期望表头示例） */
export const ATTENDANCE_FORMAT_ERROR_TEXT = [
  '无法识别的考勤表格式，不产生任何数据变更。支持以下两种表头：',
  '① 系统导出格式：用本系统「导出Excel」导出的考勤表（含隐藏元数据页，请勿删除工作表）；',
  '② 旧模板格式：第 1 行为 姓名、部门、2026-07-01_出勤、2026-07-01_加班 …（每 2 列一个日期块）。',
].join('\n');
