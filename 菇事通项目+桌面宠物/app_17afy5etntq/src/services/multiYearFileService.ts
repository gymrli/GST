/**
 * 多年文件管理服务
 *
 * 功能：
 *   1. 从文件名中识别年份（模式：*年*汇总表）
 *   2. 管理多年 Excel 文件的缓存（Web: File 对象内存缓存；Electron: 文件路径 localStorage）
 *   3. 提供按年份获取文件的 API，配合 readSummaryBatchForMonth 使用
 *
 * 文件名识别规则：
 *   - "2026年重庆玖耕培养汇总表.xlsx" → 2026
 *   - "2027年生产汇总表.xls" → 2027
 *   - "2025年度汇总表.xlsx" → 2025
 *   - 无年份的文件 → 忽略并提示用户
 */

/** localStorage key：存储年份→文件名映射 */
const YEAR_FILE_MAP_KEY = 'dashboard_year_file_map';

/** Web 环境下按年份缓存的 File 对象（内存中） */
const webYearFiles: Map<number, File> = new Map();

/** 是否为 Electron 环境 */
function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}

// ============== 年份识别 ==============

/**
 * 从文件名中识别年份
 *
 * 支持的格式：
 *   - 2026年...汇总表.xlsx
 *   - 2026年度...汇总表.xls
 *
 * @param fileName 文件名（含或不含扩展名）
 * @returns 识别到的年份，无法识别时返回 null
 */
export function parseYearFromFileName(fileName: string): number | null {
  if (!fileName) return null;

  // 移除路径前缀，只取文件名
  const baseName = fileName.split(/[\\/]/).pop() || fileName;

  // 匹配 4位数字 + "年" 或 "年度"
  const match = baseName.match(/(\d{4})\s*年/);
  if (match) {
    const year = parseInt(match[1], 10);
    // 合理年份范围检查
    if (year >= 2000 && year <= 2099) {
      return year;
    }
  }

  return null;
}

// ============== 文件映射管理 ==============

/** 年份→文件名映射项 */
export interface YearFileEntry {
  /** 年份 */
  year: number;
  /** 文件名（显示用） */
  fileName: string;
  /** Electron 环境下的文件路径 */
  filePath?: string;
  /** 上传时间戳 */
  uploadedAt: number;
}

/**
 * 获取所有年份文件映射
 */
export function getAllYearFiles(): YearFileEntry[] {
  try {
    const raw = localStorage.getItem(YEAR_FILE_MAP_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as YearFileEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * 获取已上传文件的年份列表（升序）
 */
export function getYearList(): number[] {
  return getAllYearFiles()
    .map((e) => e.year)
    .sort((a, b) => a - b);
}

/**
 * 检查某年份是否有已上传的文件
 */
export function hasYearFile(year: number): boolean {
  return getAllYearFiles().some((e) => e.year === year);
}

/**
 * 获取某年份的文件信息
 */
export function getYearFileInfo(year: number): YearFileEntry | null {
  return getAllYearFiles().find((e) => e.year === year) || null;
}

/**
 * 保存年份文件映射到 localStorage
 */
function saveYearFileMap(entries: YearFileEntry[]): void {
  try {
    localStorage.setItem(YEAR_FILE_MAP_KEY, JSON.stringify(entries));
  } catch {
    /* ignore */
  }
}

/**
 * 添加文件到年份映射
 *
 * Web 环境：传入 File 对象，缓存到内存
 * Electron 环境：传入 { filePath, fileName }，缓存路径到 localStorage
 *
 * @returns 添加的年份和文件名
 */
export function addYearFile(
  input: File | { filePath: string; fileName: string },
): { year: number; fileName: string } {
  let fileName = '';
  let filePath = '';

  if (input instanceof File) {
    fileName = input.name;
  } else {
    fileName = input.fileName;
    filePath = input.filePath;
  }

  const year = parseYearFromFileName(fileName);
  if (!year) {
    throw new Error(`文件名未识别到年份：${fileName}`);
  }

  if (input instanceof File) {
    // Web 环境：缓存 File 对象到内存
    webYearFiles.set(year, input);
  }

  // 更新映射
  const entries = getAllYearFiles();
  const existingIdx = entries.findIndex((e) => e.year === year);
  const newEntry: YearFileEntry = {
    year,
    fileName,
    filePath: filePath || undefined,
    uploadedAt: Date.now(),
  };

  if (existingIdx >= 0) {
    entries[existingIdx] = newEntry;
  } else {
    entries.push(newEntry);
  }

  saveYearFileMap(entries);

  return { year, fileName };
}

/**
 * 批量添加文件
 */
export function addYearFiles(
  inputs: (File | { filePath: string; fileName: string })[],
): { year: number; fileName: string }[] {
  return inputs.map((input) => addYearFile(input));
}

/**
 * 删除某年份的文件映射
 */
export function removeYearFile(year: number): void {
  const entries = getAllYearFiles().filter((e) => e.year !== year);
  saveYearFileMap(entries);
  webYearFiles.delete(year);
}

/**
 * 清除所有年份文件映射
 */
export function clearAllYearFiles(): void {
  localStorage.removeItem(YEAR_FILE_MAP_KEY);
  webYearFiles.clear();
}

// ============== 文件获取（供 readSummaryBatchForMonth 使用） ==============

/**
 * 获取某年份的 Web File 对象
 * 仅 Web 环境有效
 */
export function getWebFileForYear(year: number): File | null {
  return webYearFiles.get(year) || null;
}

/**
 * 获取某年份的文件路径
 * 仅 Electron 环境有效
 */
export function getFilePathForYear(year: number): string {
  const entry = getYearFileInfo(year);
  return entry?.filePath || '';
}

/**
 * 获取某年份的文件（Web: File 对象；Electron: 文件路径字符串）
 * 返回 null 表示该年份无文件
 */
export function getFileForYear(year: number): File | string | null {
  if (isElectron()) {
    const path = getFilePathForYear(year);
    return path || null;
  }
  return getWebFileForYear(year);
}

// ============== 多文件选择 ==============

/**
 * Web 环境下通过 <input type="file" multiple> 选择多个文件
 */
export function pickMultipleFilesViaInput(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.xls';
    input.multiple = true;
    input.style.display = 'none';
    document.body.appendChild(input);

    input.addEventListener('change', () => {
      const files = input.files ? Array.from(input.files) : [];
      document.body.removeChild(input);
      resolve(files);
    });

    // 用户取消时 change 不会触发，设置超时清理
    setTimeout(() => {
      if (document.body.contains(input)) {
        document.body.removeChild(input);
      }
      resolve([]);
    }, 5 * 60 * 1000);

    input.click();
  });
}

/**
 * 选择多个 Excel 文件并缓存到年份映射
 *
 * Electron 环境：使用原生对话框（支持多选）
 * Web 环境：使用 <input type="file" multiple>
 *
 * @returns { success, files: {year, fileName}[], error? }
 */
export async function selectAndCacheMultipleYearFiles(): Promise<{
  success: boolean;
  files: { year: number; fileName: string }[];
  error?: string;
}> {
  // Electron 环境
  if (isElectron() && (window as any).electronAPI?.selectExcelFiles) {
    const result = await (window as any).electronAPI.selectExcelFiles();
    if (!result?.success || !Array.isArray(result.filePaths) || result.filePaths.length === 0) {
      return { success: false, error: result?.canceled ? '取消' : '选择文件失败', files: [] };
    }
    const selectedFiles = result.filePaths.map((filePath: string) => ({
      filePath,
      fileName: filePath.split(/[\\/]/).pop() || filePath,
    }));
    const validFiles = selectedFiles.filter((item) => parseYearFromFileName(item.fileName) !== null);
    const invalidCount = selectedFiles.length - validFiles.length;
    if (validFiles.length === 0) {
      return { success: false, error: '未识别到年份，请选择文件名包含“2026年...汇总表”的 Excel 文件', files: [] };
    }
    const added = addYearFiles(validFiles);
    return {
      success: true,
      files: added,
      error: invalidCount > 0 ? `已忽略 ${invalidCount} 个未识别年份的文件` : undefined,
    };
  }

  if (isElectron() && (window as any).electronAPI?.selectExcelFile) {
    const result = await (window as any).electronAPI.selectExcelFile();
    if (!result?.success || !result.filePath) {
      return { success: false, error: result?.canceled ? '取消' : '选择文件失败', files: [] };
    }
    const fileName = result.filePath.split(/[\\/]/).pop() || result.filePath;
    const added = addYearFile({ filePath: result.filePath, fileName });
    return { success: true, files: [added] };
  }

  // Web 环境：多文件选择
  const files = await pickMultipleFilesViaInput();
  if (files.length === 0) {
    return { success: false, error: '取消', files: [] };
  }

  const validFiles = files.filter((file) => parseYearFromFileName(file.name) !== null);
  const invalidCount = files.length - validFiles.length;
  if (validFiles.length === 0) {
    return { success: false, error: '未识别到年份，请选择文件名包含“2026年...汇总表”的 Excel 文件', files: [] };
  }

  const added = addYearFiles(validFiles);
  return {
    success: true,
    files: added,
    error: invalidCount > 0 ? `已忽略 ${invalidCount} 个未识别年份的文件` : undefined,
  };
}
