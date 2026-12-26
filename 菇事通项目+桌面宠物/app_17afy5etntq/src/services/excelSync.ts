/**
 * Excel 文件同步服务
 *
 * 功能：将系统数据写入已有的 Excel 文件中指定工作表、指定日期行、指定列
 *
 * 流程：
 *   1. 选择 Excel 文件并缓存路径到 localStorage
 *   2. 读取 Excel 文件二进制
 *   3. 按系统月份匹配工作表名称（如 7 / 7月 / 2026年7月）
 *   4. 按系统日期匹配工作表中的日期行
 *   5. 按字段映射规则写入对应单元格
 *   6. 将修改后的文件写回原路径
 */

import * as XLSX from 'xlsx';
import { parseLocalDate } from '@/utils/dateParse';
import { writeExcelPreserveFormat, type CellWriteOp } from './excelPreserve';

/**
 * 文件缓存范围
 * - phase1: 第一阶段（日报表文件）
 * - phase2: 第二阶段/第三阶段（汇总表文件）
 */
export type FileScope = 'phase1' | 'phase2' | 'phase3';

/** localStorage key 前缀：缓存 Excel 文件路径 */
const EXCEL_PATH_KEY_PHASE1 = 'stage_excel_sync_filepath_phase1';
const EXCEL_PATH_KEY_PHASE2 = 'stage_excel_sync_filepath_phase2';

/** 兼容旧 key（迁移用） */
const EXCEL_PATH_KEY_LEGACY = 'stage_excel_sync_filepath';

/** Web 环境下缓存的 File 对象（按 scope 隔离，phase3 复用 phase2 的汇总表文件） */
const webCachedFiles: Record<FileScope, File | null> = {
  phase1: null,
  phase2: null,
  phase3: null,
};

/** 获取 Web 缓存的 File 对象（phase3 回退到 phase2） */
export function getWebCachedFile(scope: FileScope = 'phase2'): File | null {
  const file = webCachedFiles[scope];
  if (file) return file;
  // phase3 回退到 phase2 的文件
  if (scope === 'phase3') return webCachedFiles.phase2;
  return null;
}

/**
 * 单元格映射项
 * - headerKeywords: 用于在工作表表头中查找列的关键词（按优先级匹配）
 * - value: 要写入的值
 */
export interface CellMapping {
  /** 表头关键词数组（任一匹配即可） */
  headerKeywords: string[];
  /** 要写入的值 */
  value: string | number;
}

/** 同步结果 */
export interface SyncResult {
  success: boolean;
  sheetName?: string;
  dateRow?: number;
  writtenCells?: string[];
  error?: string;
}

// ============== 文件路径管理 ==============

/** 获取缓存的 Excel 文件路径 */
export function getCachedExcelPath(scope: FileScope = 'phase2'): string {
  try {
    const key = scope === 'phase1' ? EXCEL_PATH_KEY_PHASE1 : EXCEL_PATH_KEY_PHASE2;
    const val = localStorage.getItem(key);
    if (val) return val;
    // 迁移旧数据：如果新 key 为空，尝试从旧 key 读取（仅 phase2）
    if (scope === 'phase2') {
      const legacy = localStorage.getItem(EXCEL_PATH_KEY_LEGACY);
      if (legacy) {
        localStorage.setItem(EXCEL_PATH_KEY_PHASE2, legacy);
        return legacy;
      }
    }
    return '';
  } catch {
    return '';
  }
}

/** 缓存 Excel 文件路径 */
export function setCachedExcelPath(path: string, scope: FileScope = 'phase2'): void {
  try {
    const key = scope === 'phase1' ? EXCEL_PATH_KEY_PHASE1 : EXCEL_PATH_KEY_PHASE2;
    localStorage.setItem(key, path);
  } catch { /* ignore */ }
}

/** 清除缓存的 Excel 文件路径 */
export function clearCachedExcelPath(scope: FileScope = 'phase2'): void {
  try {
    const key = scope === 'phase1' ? EXCEL_PATH_KEY_PHASE1 : EXCEL_PATH_KEY_PHASE2;
    localStorage.removeItem(key);
  } catch { /* ignore */ }
}

/** 是否为 Electron 环境 */
function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}

// ============== 选择 Excel 文件 ==============

/**
 * Web 环境下通过 <input type="file"> 选择文件
 */
function pickFileViaInput(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.xls';
    input.style.display = 'none';
    document.body.appendChild(input);

    input.addEventListener('change', () => {
      const file = input.files?.[0] || null;
      document.body.removeChild(input);
      resolve(file);
    });

    // 用户取消时 change 不会触发，设置超时清理
    setTimeout(() => {
      if (document.body.contains(input)) {
        document.body.removeChild(input);
      }
      resolve(null);
    }, 5 * 60 * 1000);

    input.click();
  });
}

/**
 * 选择 Excel 文件并缓存路径
 * - Electron 环境：使用原生对话框，返回文件路径
 * - Web 环境：使用 <input type="file">，缓存 File 对象，返回文件名
 * @param scope 文件缓存范围（phase1=第一阶段日报表，phase2=第二/三阶段汇总表）
 * @returns 文件路径或文件名（失败返回空字符串）
 */
export async function selectAndCacheExcelFile(scope: FileScope = 'phase2'): Promise<{ success: boolean; filePath?: string; error?: string }> {
  // Electron 环境
  if (isElectron() && (window as any).electronAPI?.selectExcelFile) {
    const result = await (window as any).electronAPI.selectExcelFile();
    if (result?.success && result.filePath) {
      setCachedExcelPath(result.filePath, scope);
      return { success: true, filePath: result.filePath };
    }
    return { success: false, error: result?.canceled ? '用户取消了选择' : '选择文件失败' };
  }

  // Web 环境：使用 <input type="file">
  const file = await pickFileViaInput();
  if (!file) {
    return { success: false, error: '取消' };
  }

  webCachedFiles[scope] = file;
  const displayName = file.name;
  setCachedExcelPath(displayName, scope);
  return { success: true, filePath: displayName };
}

// ============== 日期/月份匹配工具 ==============

/**
 * 生成月份匹配模式
 * 如 7月 → ["7", "7月", "2026年7月"]
 */
function generateMonthPatterns(month: number, year: number): string[] {
  const m = String(month);
  const mp = String(month).padStart(2, '0');
  return [
    `${m}月`,
    `${mp}月`,
    `${year}年${m}月`,
    `${year}年${mp}月`,
    `${m}`,
    `${mp}`,
  ];
}

/**
 * 将日期字符串规范化为 YYYY-MM-DD
 * 支持解析：2026-07-31 / 2026/07/31 / 2026年7月31日 / 20260731 / 7.31 等
 */
function normalizeDate(input: string): string {
  if (!input) return '';
  const trimmed = String(input).trim();

  // YYYY-MM-DD or YYYY/MM/DD
  let m = trimmed.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
  if (m) {
    return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  }

  // YYYY年M月D日
  m = trimmed.match(/(\d{4})年(\d{1,2})月(\d{1,2})日?/);
  if (m) {
    return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  }

  // M月D日（不含年份，补当前年）
  m = trimmed.match(/(\d{1,2})月(\d{1,2})日?/);
  if (m) {
    const now = new Date();
    return `${now.getFullYear()}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  }

  // 纯数字如 20260731
  m = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) {
    return `${m[1]}-${m[2]}-${m[3]}`;
  }

  // M.D 或 M/D 格式（不含年份，补当前年）
  m = trimmed.match(/^(\d{1,2})[.\/](\d{1,2})$/);
  if (m) {
    const now = new Date();
    return `${now.getFullYear()}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  }

  return trimmed;
}

/**
 * 将 Excel 序列号日期转换为 YYYY-MM-DD
 * 使用 UTC 时间避免本地时区历史偏移导致的日期偏移
 * 使用 Math.floor 处理含时间分量的浮点序列号
 */
function serialToDate(serial: number): string {
  if (serial <= 0) return '';
  // 取整数部分，忽略时间分量
  const intSerial = Math.floor(serial);
  // 25569 = 1970-01-01 的 Excel 序列号，使用 UTC 避免时区问题
  const utcDays = intSerial + 25569;
  const date = new Date(utcDays * 86400000);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

// ============== 核心同步函数 ==============

/**
 * 将数据同步写入已有 Excel 文件
 *
 * @param dateStr 系统日期 YYYY-MM-DD
 * @param mappings 字段映射列表（每个映射指定表头关键词和值）
 * @param scope 文件缓存范围（phase1=第一阶段，phase2=第二/三阶段）
 * @returns 同步结果
 */
export async function syncToExcel(
  dateStr: string,
  mappings: CellMapping[],
  scope: FileScope = 'phase2'
): Promise<SyncResult> {
  const filePath = getCachedExcelPath(scope);
  if (!filePath) {
    return { success: false, error: '请先选择 Excel 文件' };
  }

  // 1. 读取 Excel 文件
  let wb: XLSX.WorkBook;
  try {
    if (isElectron() && (window as any).electronAPI?.readExcelFile) {
      // Electron 环境：通过 IPC 读取文件
      const readResult = await (window as any).electronAPI.readExcelFile({ filePath });
      if (!readResult?.success || !readResult.data) {
        return { success: false, error: readResult?.message || '读取 Excel 文件失败' };
      }
      const binary = atob(readResult.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      wb = XLSX.read(bytes, { type: 'array', cellDates: false });
    } else {
      // Web 环境：从缓存的 File 对象读取
      const file = getWebCachedFile(scope);
      if (!file) {
        return { success: false, error: '文件已失效，请重新选择' };
      }
      const arrayBuffer = await file.arrayBuffer();
      wb = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array', cellDates: false });
    }
  } catch (err: any) {
    return { success: false, error: `解析 Excel 失败: ${err.message}` };
  }

  // 3. 按月份匹配工作表
  const targetDate = parseLocalDate(dateStr);
  const year = targetDate.getFullYear();
  const month = targetDate.getMonth() + 1;
  const day = targetDate.getDate();
  const monthPatterns = generateMonthPatterns(month, year);

  let targetSheetName = '';
  for (const pattern of monthPatterns) {
    const found = wb.SheetNames.find(
      (name) => name.trim() === pattern || name.trim().includes(pattern)
    );
    if (found) {
      targetSheetName = found;
      break;
    }
  }

  // 回退：模糊匹配
  if (!targetSheetName) {
    for (const name of wb.SheetNames) {
      const nameLower = name.trim();
      if (
        (nameLower.includes(String(month)) || nameLower.includes(String(month).padStart(2, '0'))) &&
        (nameLower.includes('月') || nameLower.includes(String(year)))
      ) {
        targetSheetName = name;
        break;
      }
    }
  }

  if (!targetSheetName) {
    return {
      success: false,
      error: `未找到匹配月份「${month}月」的工作表，可用工作表：${wb.SheetNames.join(', ')}`,
    };
  }

  const ws = wb.Sheets[targetSheetName];
  if (!ws) {
    return { success: false, error: `工作表「${targetSheetName}」不存在` };
  }

  // 4. 读取工作表数据为 AOA
  const aoa: any[][] = XLSX.utils.sheet_to_json(ws, {
    header: 1,
    raw: true,
    defval: '',
  });

  if (aoa.length === 0) {
    return { success: false, error: '工作表为空' };
  }

  // 5. 在前几行中查找日期列（扫描前5行的所有单元格）
  let dateColIndex = -1;
  let headerRowCount = 1; // 表头占多少行
  for (let r = 0; r < Math.min(5, aoa.length); r++) {
    for (let c = 0; c < (aoa[r]?.length || 0); c++) {
      const cellVal = String(aoa[r][c] ?? '').trim();
      if (cellVal === '日期' || cellVal.includes('日期')) {
        dateColIndex = c;
        // 表头行 = 当前行 + 1（数据从下一行开始）
        headerRowCount = r + 1;
        break;
      }
    }
    if (dateColIndex >= 0) break;
  }

  if (dateColIndex < 0) {
    // 回退：默认第0列为日期列
    dateColIndex = 0;
    headerRowCount = 1;
  }

  // 6. 在日期列中查找匹配的行
  const normalizedTarget = normalizeDate(dateStr);
  let targetRowIndex = -1;

  for (let r = headerRowCount; r < aoa.length; r++) {
    const cellVal = aoa[r]?.[dateColIndex];
    if (cellVal === '' || cellVal === null || cellVal === undefined) continue;

    let cellDateStr = '';
    if (typeof cellVal === 'number') {
      // Excel 日期序列号
      cellDateStr = serialToDate(cellVal);
    } else {
      cellDateStr = normalizeDate(String(cellVal));
    }

    if (cellDateStr === normalizedTarget) {
      targetRowIndex = r;
      break;
    }
  }

  if (targetRowIndex < 0) {
    return {
      success: false,
      error: `在工作表「${targetSheetName}」中未找到日期「${dateStr}」对应的行`,
    };
  }

  // 7. 收集表头文本（合并多行表头）
  const headerTexts: string[] = [];
  const colCount = Math.max(...aoa.slice(0, headerRowCount).map((r) => r.length || 0));
  for (let c = 0; c < colCount; c++) {
    const parts: string[] = [];
    for (let r = 0; r < headerRowCount; r++) {
      const val = String(aoa[r]?.[c] ?? '').trim();
      if (val && !parts.includes(val)) parts.push(val);
    }
    headerTexts.push(parts.join('-'));
  }

  // 8. 按映射写入单元格
  const writtenCells: string[] = [];
  const cellOps: CellWriteOp[] = [];

  for (const mapping of mappings) {
    if (mapping.value === '' || mapping.value === undefined || mapping.value === null) continue;

    // 在表头中查找匹配的列
    let targetCol = -1;
    for (let c = 0; c < headerTexts.length; c++) {
      const header = headerTexts[c];
      if (mapping.headerKeywords.some((kw) => header.includes(kw))) {
        // 排除日期列
        if (c === dateColIndex) continue;
        targetCol = c;
        break;
      }
    }

    if (targetCol < 0) continue;

    // 构建单元格地址
    const cellAddr = XLSX.utils.encode_cell({ r: targetRowIndex, c: targetCol });
    cellOps.push({
      address: cellAddr,
      value: mapping.value,
      type: typeof mapping.value === 'number' ? 'number' : 'string',
    });

    const colLetter = XLSX.utils.encode_col(targetCol);
    writtenCells.push(`${colLetter}${targetRowIndex + 1}=${mapping.value}`);
  }

  // 9. 写回文件（格式保留）
  if (isElectron() && (window as any).electronAPI?.writeExcelPreserveFormat) {
    const writeResult = await writeExcelPreserveFormat({
      filePath,
      operations: [{ sheetName: targetSheetName, cells: cellOps }],
    });
    if (!writeResult.success) {
      return { success: false, error: writeResult.message || '写入文件失败' };
    }
  } else {
    // Web 环境回退：写回文件（不保留格式）
    for (const op of cellOps) {
      const addr = op.address;
      ws[addr] = {
        t: op.type === 'number' ? 'n' : 's',
        v: op.value,
      };
    }
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbout], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filePath || 'export.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return {
    success: true,
    sheetName: targetSheetName,
    dateRow: targetRowIndex + 1,
    writtenCells,
  };
}

// ============== 矩阵写入：工作表→日期→行名→列头交叉定位 ==============

/**
 * 矩阵同步结果
 */
export interface MatrixSyncResult {
  success: boolean;
  sheetName?: string;
  writtenCells?: string[];
  cellCount?: number;
  error?: string;
}

export interface Phase1BaggingRow {
  height: string;
  machines: { max: string; min: string; diff: string }[];
}

function toWritableExcelCell(value: string | number): XLSX.CellObject {
  if (value === '') {
    return { t: 's', v: '' };
  }
  if (typeof value === 'number') {
    return { t: 'n', v: value };
  }
  const text = String(value);
  const num = Number(text);
  if (text.trim() !== '' && Number.isFinite(num)) {
    return { t: 'n', v: num };
  }
  return { t: 's', v: text };
}

function calcBaggingDiff(max: string, min: string): string {
  const maxText = String(max ?? '').trim();
  const minText = String(min ?? '').trim();
  if (!maxText || !minText) return '';
  const maxVal = Number(maxText);
  const minVal = Number(minText);
  if (!Number.isFinite(maxVal) || !Number.isFinite(minVal)) return '';
  return String(Math.round((maxVal - minVal) * 100) / 100);
}

/**
 * 将矩阵数据写入已有 Excel 文件
 *
 * 流程：
 *   1. 选定工作表（phase1 按日期匹配如"8.4"，phase2 按月份匹配如"8月"）
 *   2. 识别写入日期（phase2 在日期列中查找行，phase1 工作表即日期无需查找）
 *   3. 识别对应内容（匹配行名称和列标题）
 *   4. 定位单元格（行名×列头交叉定位）
 *   5. 写入系统数据
 *
 * @param dateStr 系统日期 YYYY-MM-DD
 * @param headers 横向表头数组（第一个元素可为空，表示行名称列占位）
 * @param rows 数据行二维数组，每行第一个元素为纵向行名称
 * @param scope 文件缓存范围（phase1=第一阶段日报表，phase2=第二/三阶段汇总表）
 * @returns 矩阵同步结果
 */
export async function syncMatrixToExcel(
  dateStr: string,
  headers: string[],
  rows: (string | number)[][],
  scope: FileScope = 'phase1'
): Promise<MatrixSyncResult> {
  const filePath = getCachedExcelPath(scope);
  if (!filePath) {
    return { success: false, error: '请先选择 Excel 文件' };
  }

  // 1. 读取 Excel 文件
  let wb: XLSX.WorkBook;
  try {
    if (isElectron() && (window as any).electronAPI?.readExcelFile) {
      const readResult = await (window as any).electronAPI.readExcelFile({ filePath });
      if (!readResult?.success || !readResult.data) {
        return { success: false, error: readResult?.message || '读取 Excel 文件失败' };
      }
      const binary = atob(readResult.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      wb = XLSX.read(bytes, { type: 'array', cellDates: false });
    } else {
      const file = getWebCachedFile(scope);
      if (!file) {
        return { success: false, error: '文件已失效，请重新选择' };
      }
      const arrayBuffer = await file.arrayBuffer();
      wb = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array', cellDates: false });
    }
  } catch (err: any) {
    return { success: false, error: `解析 Excel 失败: ${err.message}` };
  }

  const targetDate = parseLocalDate(dateStr);
  const year = targetDate.getFullYear();
  const month = targetDate.getMonth() + 1;
  const day = targetDate.getDate();

  // 2. 选定工作表
  let targetSheetName = '';

  if (scope === 'phase1') {
    // phase1：按日期匹配工作表名（如 "8.4" / "8/4" / "8月4日"）
    const datePatterns = [
      `${month}.${day}`,
      `${month}/${day}`,
      `${month}月${day}日`,
      `${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}`,
      `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`,
    ];
    for (const pattern of datePatterns) {
      const found = wb.SheetNames.find(
        (name) => name.trim() === pattern || name.trim().includes(pattern),
      );
      if (found) { targetSheetName = found; break; }
    }
    // 模糊匹配
    if (!targetSheetName) {
      const found = wb.SheetNames.find((name) => {
        const trimmed = name.trim();
        return trimmed.includes(`${month}.${day}`) || trimmed.includes(`${month}/${day}`);
      });
      if (found) targetSheetName = found;
    }
  } else {
    // phase2：按月份匹配工作表名
    const monthPatterns = generateMonthPatterns(month, year);
    for (const pattern of monthPatterns) {
      const found = wb.SheetNames.find(
        (name) => name.trim() === pattern || name.trim().includes(pattern),
      );
      if (found) { targetSheetName = found; break; }
    }
    if (!targetSheetName) {
      for (const name of wb.SheetNames) {
        const nameLower = name.trim();
        if (
          (nameLower.includes(String(month)) || nameLower.includes(String(month).padStart(2, '0'))) &&
          (nameLower.includes('月') || nameLower.includes(String(year)))
        ) {
          targetSheetName = name;
          break;
        }
      }
    }
  }

  if (!targetSheetName) {
    return {
      success: false,
      error: scope === 'phase1'
        ? `未找到日期「${month}.${day}」对应的工作表，可用：${wb.SheetNames.join(', ')}`
        : `未找到月份「${month}月」对应的工作表，可用：${wb.SheetNames.join(', ')}`,
    };
  }

  const ws = wb.Sheets[targetSheetName];
  if (!ws) {
    return { success: false, error: `工作表「${targetSheetName}」不存在` };
  }

  // 3. 读取工作表数据为 AOA
  const aoa: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
  if (aoa.length === 0) {
    return { success: false, error: '工作表为空' };
  }

  // 4. 识别写入日期（phase2 需要查找日期行；phase1 工作表即日期）
  let targetRowIndex = -1;

  if (scope === 'phase2') {
    // 在前 5 行中查找日期列
    let dateColIndex = -1;
    let headerRowCount = 1;
    for (let r = 0; r < Math.min(5, aoa.length); r++) {
      for (let c = 0; c < (aoa[r]?.length || 0); c++) {
        const cellVal = String(aoa[r][c] ?? '').trim();
        if (cellVal === '日期' || cellVal.includes('日期')) {
          dateColIndex = c;
          headerRowCount = r + 1;
          break;
        }
      }
      if (dateColIndex >= 0) break;
    }
    if (dateColIndex < 0) {
      dateColIndex = 0;
      headerRowCount = 1;
    }

    // 在日期列中查找匹配行
    const normalizedTarget = normalizeDate(dateStr);
    for (let r = headerRowCount; r < aoa.length; r++) {
      const cellVal = aoa[r]?.[dateColIndex];
      if (cellVal === '' || cellVal === null || cellVal === undefined) continue;
      let cellDateStr = '';
      if (typeof cellVal === 'number') {
        cellDateStr = serialToDate(cellVal);
      } else {
        cellDateStr = normalizeDate(String(cellVal));
      }
      if (cellDateStr === normalizedTarget) {
        targetRowIndex = r;
        break;
      }
    }
    if (targetRowIndex < 0) {
      return { success: false, error: `在工作表「${targetSheetName}」中未找到日期「${dateStr}」对应的行` };
    }
  }

  // 5. 识别对应内容 + 定位单元格 + 写入
  // 基础匹配表头与横坐标匹配项（批次、原料pH等）仅用于定位，不写入
  // 只写入操作数据信息（表头行和行名列之外的交叉单元格）
  // 收集工作表中的行名（第一列文本）和列头（第一行或前几行合并）
  const sheetRowNames: string[] = aoa.map((r) => String(r[0] ?? '').trim());
  const sheetHeaderRow = aoa[0] || [];
  const sheetColHeaders: string[] = sheetHeaderRow.map((v) => String(v ?? '').trim());

  const writtenCells: string[] = [];
  const cellOps: CellWriteOp[] = [];
  let cellCount = 0;

  for (const row of rows) {
    const rowName = String(row[0] ?? '').trim();
    if (!rowName) continue;

    // 匹配行位置
    let sheetRowIdx = -1;
    if (scope === 'phase2' && targetRowIndex >= 0) {
      // phase2：数据写入日期行，行名用于在表头中匹配列
      sheetRowIdx = targetRowIndex;
    } else {
      // phase1：在工作表第一列中查找匹配的行名（跳过第0行表头行）
      sheetRowIdx = sheetRowNames.findIndex((sr, idx) => idx > 0 && sr === rowName);
      if (sheetRowIdx < 0) {
        sheetRowIdx = sheetRowNames.findIndex(
          (sr, idx) => idx > 0 && (sr.includes(rowName) || rowName.includes(sr)),
        );
      }
    }
    // 跳过表头行 — 表头仅用于匹配定位，不进行写入
    if (sheetRowIdx <= 0) continue;

    // 匹配列位置并写入
    for (let colIdx = 1; colIdx < headers.length; colIdx++) {
      const headerName = String(headers[colIdx] ?? '').trim();
      if (!headerName) continue;

      const value = row[colIdx];
      if (value === '' || value === undefined || value === null) continue;

      // 在工作表表头中查找匹配的列（跳过第0列行名称列）
      let sheetColIdx = -1;
      // 第一轮：精确匹配
      sheetColIdx = sheetColHeaders.findIndex((sh, ci) => ci > 0 && sh === headerName);
      // 第二轮：包含匹配
      if (sheetColIdx < 0) {
        sheetColIdx = sheetColHeaders.findIndex(
          (sh, ci) => ci > 0 && (sh.includes(headerName) || headerName.includes(sh)),
        );
      }
      // 跳过行名称列 — 行名仅用于匹配定位，不进行写入
      if (sheetColIdx <= 0) continue;

      // 收集单元格操作
      const cellAddr = XLSX.utils.encode_cell({ r: sheetRowIdx, c: sheetColIdx });
      cellOps.push({
        address: cellAddr,
        value,
        type: typeof value === 'number' ? 'number' : 'string',
      });

      const colLetter = XLSX.utils.encode_col(sheetColIdx);
      writtenCells.push(`${rowName}→${headerName}(${colLetter}${sheetRowIdx + 1})=${value}`);
      cellCount++;
    }
  }

  if (cellCount === 0) {
    return { success: false, error: '未匹配到任何可写入的单元格，请检查工作表表头和行名是否与页面一致' };
  }

  // 6. 写回文件（格式保留）
  if (isElectron() && (window as any).electronAPI?.writeExcelPreserveFormat) {
    const writeResult = await writeExcelPreserveFormat({
      filePath,
      operations: [{ sheetName: targetSheetName, cells: cellOps }],
    });
    if (!writeResult.success) {
      return { success: false, error: writeResult.message || '写入文件失败' };
    }
  } else {
    // Web 环境回退
    for (const op of cellOps) {
      ws[op.address] = { t: op.type === 'number' ? 'n' : 's', v: op.value };
    }
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbout], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filePath || 'export.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return {
    success: true,
    sheetName: targetSheetName,
    writtenCells,
    cellCount,
  };
}

/**
 * 第一阶段装袋称重记录专用写入。
 *
 * 该表是固定 14 行的明细表，行名（装袋高度）允许为空，因此不能使用通用的“行名×列头”匹配写入。
 * 写入坐标与历史读取坐标保持一致：Row 24 起，装袋高度在 K 列，1#~4# 装袋机数据在 O:Z 列。
 * 所有单元格都会覆盖写入，空字符串也会写入为空，用于清空模板中的旧值。
 */
export async function syncPhase1BaggingToExcel(
  dateStr: string,
  rows: Phase1BaggingRow[],
): Promise<MatrixSyncResult> {
  const filePath = getCachedExcelPath('phase1');
  if (!filePath) {
    return { success: false, error: '请先选择 Excel 文件' };
  }

  let wb: XLSX.WorkBook;
  try {
    if (isElectron() && (window as any).electronAPI?.readExcelFile) {
      const readResult = await (window as any).electronAPI.readExcelFile({ filePath });
      if (!readResult?.success || !readResult.data) {
        return { success: false, error: readResult?.message || '读取 Excel 文件失败' };
      }
      const binary = atob(readResult.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      wb = XLSX.read(bytes, { type: 'array', cellDates: false });
    } else {
      const file = getWebCachedFile('phase1');
      if (!file) {
        return { success: false, error: '文件已失效，请重新选择' };
      }
      const arrayBuffer = await file.arrayBuffer();
      wb = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array', cellDates: false });
    }
  } catch (err: any) {
    return { success: false, error: `解析 Excel 失败: ${err.message}` };
  }

  const targetDate = parseLocalDate(dateStr);
  const month = targetDate.getMonth() + 1;
  const day = targetDate.getDate();
  const datePatterns = [
    `${month}.${day}`,
    `${month}/${day}`,
    `${month}月${day}日`,
    `${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}`,
    `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`,
  ];

  let targetSheetName = '';
  for (const pattern of datePatterns) {
    const found = wb.SheetNames.find((name) => name.trim() === pattern || name.trim().includes(pattern));
    if (found) { targetSheetName = found; break; }
  }
  if (!targetSheetName) {
    const found = wb.SheetNames.find((name) => {
      const trimmed = name.trim();
      return trimmed.includes(`${month}.${day}`) || trimmed.includes(`${month}/${day}`);
    });
    if (found) targetSheetName = found;
  }

  if (!targetSheetName) {
    return { success: false, error: `未找到日期「${month}.${day}」对应的工作表，可用：${wb.SheetNames.join(', ')}` };
  }

  const ws = wb.Sheets[targetSheetName];
  if (!ws) {
    return { success: false, error: `工作表「${targetSheetName}」不存在` };
  }

  // ===== 动态检测表头结构 =====
  const aoa: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });

  // 1. 找到"装袋高度"锚点
  let anchorRow = -1;
  let anchorCol = -1;
  for (let r = 0; r < Math.min(40, aoa.length); r++) {
    const row = aoa[r] || [];
    for (let c = 0; c < Math.min(30, row.length); c++) {
      const text = String(row[c] ?? '').replace(/\s+/g, '');
      if (text.includes('装袋高度')) {
        anchorRow = r;
        anchorCol = c;
        break;
      }
    }
    if (anchorRow >= 0) break;
  }

  if (anchorRow < 0) {
    return { success: false, error: '未找到"装袋高度"表头，无法定位写入区域' };
  }

  // 2. 确定表头结束行
  const METRIC_KEYWORDS = ['最大值', '最小值', '差值'];
  const MACHINE_NAMES = ['1#装袋机', '2#装袋机', '3#装袋机', '4#装袋机'];

  let headerEndRow = anchorRow;
  for (let r = anchorRow + 1; r < Math.min(anchorRow + 4, aoa.length); r++) {
    const row = aoa[r] || [];
    const rowText = row.map((c) => String(c ?? '').replace(/\s+/g, '')).join('|');
    if (METRIC_KEYWORDS.some((kw) => rowText.includes(kw))) {
      headerEndRow = r;
    } else {
      break;
    }
  }

  // 3. 动态查找各机器的 max/min/diff 列
  const maxScanCol = Math.min(60, Math.max(anchorCol + 20, ...aoa.slice(anchorRow, headerEndRow + 1).map((r) => (r || []).length)));

  function getForwardFilledHeader(col: number): string {
    let active = '';
    for (let c = anchorCol; c <= col; c++) {
      const val = String(aoa[anchorRow]?.[c] ?? '').trim();
      if (val) active = val;
    }
    return active;
  }

  function findMachineColumn(machineName: string, metricName: string): number {
    const machineKey = machineName.replace(/\s+/g, '').toLowerCase();
    const metricKey = metricName.replace(/\s+/g, '').toLowerCase();
    for (let c = anchorCol + 1; c < maxScanCol; c++) {
      const headerParts: string[] = [];
      for (let r = anchorRow; r <= headerEndRow; r++) {
        const direct = String(aoa[r]?.[c] ?? '').trim();
        if (direct) headerParts.push(direct);
      }
      const forwardFilled = getForwardFilledHeader(c);
      if (forwardFilled && forwardFilled !== headerParts[0]) {
        headerParts.unshift(forwardFilled);
      }
      const combined = headerParts.join('|').replace(/\s+/g, '').toLowerCase();
      if (combined.includes(machineKey) && combined.includes(metricKey)) {
        return c;
      }
    }
    return -1;
  }

  const machineCols = MACHINE_NAMES.map((name) => ({
    max: findMachineColumn(name, '最大值'),
    min: findMachineColumn(name, '最小值'),
    diff: findMachineColumn(name, '差值'),
  }));

  const dataStartRow = headerEndRow + 1;
  const WRITE_ROW_COUNT = Math.max(rows.length, 14);
  const normalizedRows = rows.slice(0, WRITE_ROW_COUNT);
  while (normalizedRows.length < WRITE_ROW_COUNT) {
    normalizedRows.push({ height: '', machines: MACHINE_NAMES.map(() => ({ max: '', min: '', diff: '' })) });
  }

  // ===== 写入数据 =====
  const cellOps: CellWriteOp[] = [];

  normalizedRows.forEach((row, rowIdx) => {
    const targetRow = dataStartRow + rowIdx;

    // 写入装袋高度
    const heightVal = row.height ?? '';
    const heightAddr = XLSX.utils.encode_cell({ r: targetRow, c: anchorCol });
    cellOps.push({ address: heightAddr, value: heightVal, type: typeof heightVal === 'number' ? 'number' : 'string' });

    // 写入每台机器的最大值和最小值（差值留空，由 Excel 公式自行计算）
    machineCols.forEach((cols, machineIdx) => {
      const machine = row.machines?.[machineIdx] || { max: '', min: '', diff: '' };

      if (cols.max >= 0) {
        const addr = XLSX.utils.encode_cell({ r: targetRow, c: cols.max });
        cellOps.push({ address: addr, value: machine.max ?? '', type: 'string' });
      }
      if (cols.min >= 0) {
        const addr = XLSX.utils.encode_cell({ r: targetRow, c: cols.min });
        cellOps.push({ address: addr, value: machine.min ?? '', type: 'string' });
      }
      // 差值列：写入空字符串，由在线文档的公式自行计算
      if (cols.diff >= 0) {
        const addr = XLSX.utils.encode_cell({ r: targetRow, c: cols.diff });
        cellOps.push({ address: addr, value: '', type: 'string' });
      }
    });
  });

  // 写回文件（格式保留）
  if (isElectron() && (window as any).electronAPI?.writeExcelPreserveFormat) {
    const writeResult = await (window as any).electronAPI.writeExcelPreserveFormat({
      filePath,
      operations: [{ sheetName: targetSheetName, cells: cellOps }],
    });
    if (!writeResult.success) {
      return { success: false, error: writeResult.message || '写入文件失败' };
    }
  } else {
    // Web 环境回退
    for (const op of cellOps) {
      ws[op.address] = toWritableExcelCell(op.value);
    }
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbout], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filePath || 'export.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const colLetters = machineCols.map((c, i) => {
    const parts: string[] = [];
    if (c.max >= 0) parts.push(`max:${XLSX.utils.encode_col(c.max)}`);
    if (c.min >= 0) parts.push(`min:${XLSX.utils.encode_col(c.min)}`);
    return `${MACHINE_NAMES[i]}(${parts.join(',')})`;
  }).join('; ');

  return {
    success: true,
    sheetName: targetSheetName,
    writtenCells: [`已动态定位表头，写入 ${WRITE_ROW_COUNT} 行装袋称重记录。列映射：${colLetters}`],
    cellCount: cellOps.length,
  };
}

/**
 * 打开文件（在默认应用程序中打开）
 * Electron 环境通过 IPC 调用 shell.openPath
 * Web 环境不支持，返回提示
 */
export async function openExcelFile(scope: FileScope = 'phase1'): Promise<{ success: boolean; error?: string }> {
  const filePath = getCachedExcelPath(scope);
  if (!filePath) {
    return { success: false, error: '未选择文件' };
  }

  if (isElectron() && (window as any).electronAPI?.openFile) {
    return await (window as any).electronAPI.openFile(filePath);
  }

  // Web 环境不支持打开本地文件
  return { success: false, error: 'Web 环境不支持打开本地文件' };
}
