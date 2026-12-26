/**
 * 格式保留 Excel 写入服务
 *
 * 核心思路：
 *   1. 渲染进程仍使用 xlsx (SheetJS) 读取/分析文件结构（SheetJS 读取完全没问题）
 *   2. 构建单元格操作列表（地址 → 值映射）
 *   3. 通过 IPC 将操作发送到主进程
 *   4. 主进程使用 exceljs 读取原文件，原位修改单元格值（保留全部格式），写回
 *
 * 为什么不用 xlsx 写回？
 *   SheetJS Community Edition 不支持单元格样式写入（字体/颜色/边框/数字格式等），
 *   读取→修改→写回会丢失全部原有格式。
 *   exceljs 完整支持样式读写，原位修改单元格值时保留原有格式。
 */

import * as XLSX from 'xlsx';

/** 单元格操作：A1地址 + 值 */
export interface CellWriteOp {
  /** A1 样式地址，如 "B5" */
  address: string;
  /** 要写入的值 */
  value: string | number | null;
  /** 值类型 */
  type?: 'string' | 'number';
}

/** 工作表操作 */
export interface SheetWriteOp {
  sheetName: string;
  cells: CellWriteOp[];
  /** 追加新行（人员文档场景） */
  appendRows?: Array<(string | number | null)[]>;
}

/** 向主进程发送格式保留写入请求的选项 */
export interface WritePreserveOptions {
  filePath: string;
  operations: SheetWriteOp[];
  retry?: boolean;
  retryIntervalMs?: number;
  timeoutMs?: number;
}

/** 格式保留写入结果 */
export interface WritePreserveResult {
  success: boolean;
  message?: string;
  locked?: boolean;
  filePath?: string;
}

/** 判断是否 Electron 环境 */
function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}

/**
 * 将 SheetJS 的 cell 对象转换为 CellWriteOp
 * 仅提取值信息，不传递格式（格式由 exceljs 保留）
 */
export function cellToWriteOp(
  sheet: XLSX.WorkSheet,
  r: number,
  c: number,
  newValue: string | number | null
): CellWriteOp {
  const address = XLSX.utils.encode_cell({ r, c });
  const existing = sheet[address];
  const type: 'string' | 'number' =
    existing?.t === 'n' || typeof newValue === 'number' ? 'number' : 'string';
  return { address, value: newValue, type };
}

/**
 * 从修改后的 SheetJS 工作表中提取所有变更的单元格
 * 对比原始值，只收集有变化的单元格
 */
export function extractCellOps(
  sheet: XLSX.WorkSheet,
  originalSheet: XLSX.WorkSheet,
  rowRange: [number, number],
  colRange: [number, number]
): CellWriteOp[] {
  const ops: CellWriteOp[] = [];
  for (let r = rowRange[0]; r <= rowRange[1]; r++) {
    for (let c = colRange[0]; c <= colRange[1]; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const current = sheet[addr];
      const original = originalSheet[addr];
      if (!current) continue;

      const newVal = current.v;
      const origVal = original?.v;

      if (newVal !== origVal) {
        ops.push({
          address: addr,
          value: newVal ?? '',
          type: current.t === 'n' ? 'number' : 'string',
        });
      }
    }
  }
  return ops;
}

/**
 * 构建考勤写入操作（从 processAttendanceWorkbook 的结果构建）
 */
export function buildAttendanceOps(
  sheetName: string,
  sheet: XLSX.WorkSheet,
  rows: any[][],
  headerRowIndex: number,
  dataStartRow: number,
  nameColIndex: number,
  dateColMap: Map<string, { attendCol: number; overtimeCol: number }>,
  recordMap: Map<string, Map<string, { status: string; overtimeHours: number }>>,
  employees: Array<{ id: string; name: string; department?: string; position?: string; resignationDate?: string; remarks?: string }>,
  otherColMap: Map<string, number>,
  ATTENDANCE_STATUS_CONFIG: Record<string, { symbol: string }>
): CellWriteOp[] {
  const ops: CellWriteOp[] = [];

  for (let r = dataStartRow; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    const empName = String(row[nameColIndex] ?? '').trim();
    if (!empName || empName === '合计' || empName === '总计' || empName === '小计') continue;

    // 多级模糊匹配员工
    let matchedEmp = employees.find((e) => e.name === empName);
    if (!matchedEmp) {
      matchedEmp = employees.find((e) => e.name.includes(empName) || empName.includes(e.name));
    }
    if (!matchedEmp) continue;

    // 写入其他纵坐标列数据
    if (otherColMap.size > 0) {
      const writeOtherCell = (field: string, value: string) => {
        const col = otherColMap.get(field);
        if (col === undefined) return;
        ops.push({
          address: XLSX.utils.encode_cell({ r, c: col }),
          value,
          type: 'string',
        });
      };
      writeOtherCell('department', matchedEmp.department || '');
      writeOtherCell('position', matchedEmp.position || '');
      writeOtherCell('employment', !matchedEmp.resignationDate ? '在职' : '已离职');
      writeOtherCell('remarks', matchedEmp.remarks || '');
    }

    // 写入每个日期的考勤数据
    for (const [dateStr, cols] of dateColMap) {
      const rec = recordMap.get(matchedEmp.id)?.get(dateStr);

      if (cols.attendCol >= 0) {
        const attendVal = rec && rec.status !== 'absent' ? ATTENDANCE_STATUS_CONFIG[rec.status].symbol : '';
        ops.push({
          address: XLSX.utils.encode_cell({ r, c: cols.attendCol }),
          value: attendVal,
          type: 'string',
        });
      }

      if (cols.overtimeCol >= 0) {
        const overtimeVal = rec && rec.overtimeHours > 0 ? rec.overtimeHours : '';
        ops.push({
          address: XLSX.utils.encode_cell({ r, c: cols.overtimeCol }),
          value: overtimeVal === '' ? '' : overtimeVal,
          type: overtimeVal === '' ? 'string' : 'number',
        });
      }
    }
  }

  return ops;
}

/**
 * 通过 IPC 发送格式保留写入请求
 * Electron 环境使用 exceljs 保留格式写入
 * Web 环境回退到原有 xlsx 写入（不保留格式，但 Web 环境本身无格式概念）
 */
export async function writeExcelPreserveFormat(
  options: WritePreserveOptions
): Promise<WritePreserveResult> {
  if (!isElectron() || !(window as any).electronAPI?.writeExcelPreserveFormat) {
    return { success: false, message: '格式保留写入仅在 Electron 环境下可用' };
  }

  try {
    const result = await (window as any).electronAPI.writeExcelPreserveFormat({
      filePath: options.filePath,
      operations: options.operations,
      retry: options.retry ?? true,
      retryIntervalMs: options.retryIntervalMs ?? 2000,
      timeoutMs: options.timeoutMs ?? 5 * 60 * 1000,
    });
    return result;
  } catch (err: any) {
    return { success: false, message: `格式保留写入失败: ${err.message}` };
  }
}

/**
 * Web 环境下的回退写入（不保留格式）
 * 仅用于无 Electron 的 Web 模式
 */
export function writeExcelFallback(
  workbook: XLSX.WorkBook,
  defaultName: string
): void {
  XLSX.writeFile(workbook, defaultName);
}
