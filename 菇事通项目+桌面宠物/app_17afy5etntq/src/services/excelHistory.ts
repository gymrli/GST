/**
 * Excel 历史数据读取服务
 *
 * 功能：从用户上传的历史 Excel 文件中读取数据，填充到系统各阶段表格中
 *
 * 数据源：
 *   第一阶段：日报表（工作表按日期命名，如 "7.23"）
 *   第二阶段/第三阶段：汇总表（工作表按月份命名，如 "7月"；日期列为 Excel 序列号）
 */

import * as XLSX from 'xlsx';
import { parseLocalDate } from '@/utils/dateParse';
import { getCachedExcelPath, getWebCachedFile, type FileScope } from './excelSync';

/** 是否为 Electron 环境 */
function isElectron(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
}

/** 文件覆盖类型：Web 环境为 File 对象，Electron 环境为文件路径字符串 */
export type FileOverride = File | string;

/** 读取 Excel 文件为 WorkBook（支持 Electron 文件路径和 Web File 对象）
 *
 * @param filePath 缓存的文件路径
 * @param scope 文件缓存范围
 * @param fileOverride 文件覆盖：传入 File 对象（Web）或文件路径字符串（Electron）时，
 *                     优先使用该文件而非缓存文件。用于多年文件场景。
 */
async function readExcelWorkbook(
  filePath: string,
  scope: FileScope = 'phase2',
  fileOverride?: FileOverride,
): Promise<XLSX.WorkBook> {
  // Web 环境：优先使用 fileOverride（File 对象），否则从缓存的 File 对象读取
  if (!isElectron() || !(window as any).electronAPI?.readExcelFile) {
    const file = fileOverride instanceof File
      ? fileOverride
      : getWebCachedFile(scope);
    if (!file) {
      throw new Error('文件已失效，请重新选择文件');
    }
    const arrayBuffer = await file.arrayBuffer();
    return XLSX.read(new Uint8Array(arrayBuffer), { type: 'array', cellDates: false });
  }

  // Electron 环境：优先使用 fileOverride（文件路径字符串）
  const effectivePath = typeof fileOverride === 'string' && fileOverride
    ? fileOverride
    : filePath;

  // Electron 环境：通过 IPC 读取文件（使用 effectivePath 支持文件覆盖）
  const readResult = await (window as any).electronAPI.readExcelFile({ filePath: effectivePath });
  if (!readResult?.success || !readResult.data) {
    throw new Error(readResult?.message || '读取 Excel 文件失败');
  }

  const binary = atob(readResult.data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return XLSX.read(bytes, { type: 'array', cellDates: false });
}

/**
 * 将 Excel 序列号日期转换为 YYYY-MM-DD
 * 使用 Date.UTC 避免本地时区偏移导致的日期偏移
 * 使用 Math.floor 处理含时间分量的浮点序列号
 */
function serialToDate(serial: number): string {
  if (serial <= 0) return '';
  // 取整数部分，忽略时间分量
  const intSerial = Math.floor(serial);
  // Excel epoch: 1899-12-30（UTC），避免本地时区在 1899 年的历史偏移
  const utcDays = intSerial - 25569; // 25569 = 1970-01-01 的 Excel 序列号
  const date = new Date(utcDays * 86400000);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

/** 将日期字符串规范化为 YYYY-MM-DD */
function normalizeDate(input: string, fallbackYear?: number, fallbackMonth?: number): string {
  if (!input) return '';
  const trimmed = String(input).trim();

  // YYYY-MM-DD or YYYY/MM/DD
  let m = trimmed.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;

  // YYYY年M月D日
  m = trimmed.match(/(\d{4})年(\d{1,2})月(\d{1,2})日?/);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;

  // M月D日（不含年份，补当前年）
  m = trimmed.match(/(\d{1,2})月(\d{1,2})日?/);
  if (m) {
    const year = fallbackYear ?? new Date().getFullYear();
    return `${year}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  }

  // 纯数字 YYYYMMDD（如 20260801）
  m = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  // M.D 或 M/D 格式（不含年份，补当前年）
  m = trimmed.match(/^(\d{1,2})[.\/](\d{1,2})$/);
  if (m) {
    const year = fallbackYear ?? new Date().getFullYear();
    return `${year}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
  }

  // 纯日序号（如 1、01、31），按当前选择的年月补齐
  m = trimmed.match(/^(\d{1,2})$/);
  if (m && fallbackYear && fallbackMonth) {
    return `${fallbackYear}-${String(fallbackMonth).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  }

  return trimmed;
}

/** 将汇总表日期单元格按目标年月规范化为 YYYY-MM-DD */
function normalizeSummaryDateCell(cellVal: unknown, year: number, month: number, formattedText?: string): string {
  if (cellVal === '' || cellVal === null || cellVal === undefined) return '';

  if (cellVal instanceof Date) {
    return `${cellVal.getFullYear()}-${String(cellVal.getMonth() + 1).padStart(2, '0')}-${String(cellVal.getDate()).padStart(2, '0')}`;
  }

  if (typeof cellVal === 'number') {
    // Excel 日期序列号通常远大于 31；小数字按“日”或“M.D”处理。
    if (cellVal > 31) return serialToDate(cellVal);
    if (Number.isInteger(cellVal)) {
      return `${year}-${String(month).padStart(2, '0')}-${String(cellVal).padStart(2, '0')}`;
    }
    // 小数格式（如 4.1 表示 4月1日，4.10 表示 4月10日）
    // 优先使用格式化文本（如 cell.w），它保留了原始的小数位数信息
    if (formattedText) {
      const textMatch = formattedText.trim().match(/^(\d{1,2})[.\/](\d{1,2})$/);
      if (textMatch) {
        const m = parseInt(textMatch[1], 10);
        const d = parseInt(textMatch[2], 10);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
      }
    }
    // 回退：通过数值解析，乘以 100 提取月和日
    // 注意：4.10 和 4.1 在 JS 中数值相同，需要依赖格式化文本区分
    const scaled = Math.round(cellVal * 100);
    const m = Math.floor(scaled / 100);
    const d = scaled % 100;
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  const strVal = formattedText || String(cellVal).trim();

  // 处理公式字符串（如 “=DATE(2026,4,1)”），提取日期结果
  // 当 Excel 文件未预计算公式时，raw:true 可能返回公式文本而非计算值
  if (strVal.startsWith('=')) {
    const dateMatch = strVal.match(/DATE\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i);
    if (dateMatch) {
      return `${dateMatch[1]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[3]).padStart(2, '0')}`;
    }
    // 无法解析的公式，返回空跳过该行
    return '';
  }

  // 处理字符串形式的 Excel 日期序列号（如 "46235"），避免被当成普通日期键缓存
  if (/^\d+(?:\.\d+)?$/.test(strVal) && !/^\d{8}$/.test(strVal)) {
    const numeric = Number(strVal);
    if (Number.isFinite(numeric) && numeric > 31) return serialToDate(numeric);
  }

  return normalizeDate(strVal, year, month);
}

/**
 * 动态检测数据起始行和日期列索引
 * 扫描前 10 行，查找包含"日期"的单元格，确定日期列和数据起始行
 *
 * @returns { dateCol, dataStartRow } 日期列索引和数据起始行索引
 */
function detectDateColumnAndDataStart(aoa: any[][]): { dateCol: number; dataStartRow: number } {
  const maxScan = Math.min(10, aoa.length);
  for (let r = 0; r < maxScan; r++) {
    const row = aoa[r] || [];
    for (let c = 0; c < row.length; c++) {
      const cellVal = String(row[c] ?? '').trim();
      if (cellVal === '日期' || cellVal.includes('日期')) {
        // 找到"日期"表头，数据从下一行开始
        return { dateCol: c, dataStartRow: r + 1 };
      }
    }
  }
  // 回退：默认第0列为日期列，数据从第1行开始
  return { dateCol: 0, dataStartRow: 1 };
}

// ============== 第一阶段：日报表 ==============

/** 系统原材料列表 */
const SYSTEM_MATERIALS = [
  '玉米芯', '棉籽壳', '甜菜渣', '玉米粉', '麸皮', '米糠',
  '杂木屑', '大豆皮', '豆粕粉', '轻质碳酸钙', '熟石灰',
];

/**
 * 指标行标签匹配规则（用于动态扫描 Excel 行标签）
 * patterns 为匹配关键词，只要列0的文本包含其中任一关键词即匹配
 */
const METRIC_LABELS: { metric: string; patterns: string[] }[] = [
  { metric: '批次', patterns: ['批次'] },
  { metric: '原料pH', patterns: ['原料pH', '原料PH', '原料Ph', '原料ph', '原料P'] },
  { metric: '原料水分', patterns: ['原料水分', '原料水份', '水分'] },
  { metric: '单搅标准', patterns: ['单搅标准'] },
  { metric: '实际重量', patterns: ['实际重量'] },
];

/**
 * 动态扫描 Excel AOA，建立指标→行索引映射
 * 扫描前 25 行的列0，查找包含指标关键词的行
 */
function scanMetricRows(aoa: any[][]): Record<string, number> {
  const result: Record<string, number> = {};
  const maxScan = Math.min(25, aoa.length);
  for (let r = 0; r < maxScan; r++) {
    const label = String(aoa[r]?.[0] ?? '').trim();
    if (!label) continue;
    for (const { metric, patterns } of METRIC_LABELS) {
      if (result[metric] !== undefined) continue;
      if (patterns.some((p) => label.includes(p))) {
        result[metric] = r;
      }
    }
  }
  return result;
}

/**
 * 动态查找材料列头所在行
 * 扫描前 10 行，查找包含材料名称（如"玉米芯"）的行
 */
function findHeaderRow(aoa: any[][]): number {
  const maxScan = Math.min(10, aoa.length);
  for (let r = 0; r < maxScan; r++) {
    const row = aoa[r] || [];
    for (let c = 1; c < row.length; c++) {
      const text = String(row[c] ?? '').trim();
      if (text.includes('玉米芯') || text.includes('棉籽壳')) {
        return r;
      }
    }
  }
  return 4; // 回退默认值
}

/** 读取第一阶段原材料数据 */
export async function readPhase1RawMaterial(
  filePath: string,
  dateStr: string,
  scope: FileScope = 'phase1'
): Promise<{ success: boolean; data?: string[][]; error?: string; sheetName?: string }> {
  try {
    const wb = await readExcelWorkbook(filePath, scope);

    // 匹配日期工作表（如 "7.23" / "7/23"）
    const targetDate = parseLocalDate(dateStr);
    const month = targetDate.getMonth() + 1;
    const day = targetDate.getDate();
    const sheetPatterns = [
      `${month}.${day}`,
      `${month}/${day}`,
      `${month}月${day}日`,
      `${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}`,
    ];

    let sheetName = '';
    for (const pattern of sheetPatterns) {
      const found = wb.SheetNames.find((name) => name.trim() === pattern);
      if (found) { sheetName = found; break; }
    }
    // 模糊匹配
    if (!sheetName) {
      const found = wb.SheetNames.find((name) => {
        const trimmed = name.trim();
        return trimmed.includes(`${month}.${day}`) || trimmed.includes(`${month}/${day}`);
      });
      if (found) sheetName = found;
    }

    if (!sheetName) {
      return { success: false, error: `未找到日期「${month}.${day}」对应的工作表` };
    }

    const ws = wb.Sheets[sheetName];
    const aoa: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });

    // 动态查找材料列头行
    const headerRowIndex = findHeaderRow(aoa);
    const headerRow = aoa[headerRowIndex] || [];
    const materialColMap: Record<string, number> = {};
    for (let c = 1; c < headerRow.length; c++) {
      const headerText = String(headerRow[c] ?? '').trim();
      for (const mat of SYSTEM_MATERIALS) {
        if (headerText.includes(mat) && !(mat in materialColMap)) {
          materialColMap[mat] = c;
          break;
        }
      }
    }

    // 动态扫描各行标签，建立指标→行索引映射
    const metricRowMap = scanMetricRows(aoa);

    // 构建矩阵：按系统 METRICS 顺序读取对应行
    const SYSTEM_METRICS = ['批次', '原料pH', '原料水分', '单搅标准', '实际重量'];
    const TOTAL_COLS = SYSTEM_MATERIALS.length + 1; // 12（11材料 + 备注）
    const matrix: string[][] = SYSTEM_METRICS.map((metric) => {
      const excelRow = metricRowMap[metric];
      const result: string[] = new Array(TOTAL_COLS).fill('');
      if (excelRow === undefined) return result; // 未找到该行，返回空行
      const row = aoa[excelRow] || [];
      for (let mi = 0; mi < SYSTEM_MATERIALS.length; mi++) {
        const mat = SYSTEM_MATERIALS[mi];
        if (mat in materialColMap) {
          const colIdx = materialColMap[mat];
          const val = row[colIdx];
          if (val !== '' && val !== null && val !== undefined) {
            result[mi] = String(val);
          }
        }
      }
      // 备注（最后一列）暂不读取
      return result;
    });

    return { success: true, data: matrix, sheetName };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/** 读取第一阶段装袋称重数据 */
export async function readPhase1Bagging(
  filePath: string,
  dateStr: string,
  scope: FileScope = 'phase1'
): Promise<{ success: boolean; data?: { height: string; machines: { max: string; min: string; diff: string }[] }[]; error?: string; sheetName?: string }> {
  try {
    const wb = await readExcelWorkbook(filePath, scope);

    const targetDate = parseLocalDate(dateStr);
    const month = targetDate.getMonth() + 1;
    const day = targetDate.getDate();
    const sheetPatterns = [
      `${month}.${day}`,
      `${month}/${day}`,
      `${month}月${day}日`,
      `${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}`,
    ];

    let sheetName = '';
    for (const pattern of sheetPatterns) {
      const found = wb.SheetNames.find((name) => name.trim() === pattern);
      if (found) { sheetName = found; break; }
    }
    if (!sheetName) {
      const found = wb.SheetNames.find((name) => {
        const trimmed = name.trim();
        return trimmed.includes(`${month}.${day}`) || trimmed.includes(`${month}/${day}`);
      });
      if (found) sheetName = found;
    }
    if (!sheetName) {
      return { success: false, error: `未找到日期「${month}.${day}」对应的工作表` };
    }

    const ws = wb.Sheets[sheetName];
    const aoa: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });

    // 动态检测表头结构
    // 1. 找到"装袋高度"锚点单元格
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
      return { success: false, error: '未找到"装袋高度"表头' };
    }

    // 2. 确定表头行数（通常为 2-3 行：机器名 + 最大值/最小值/差值）
    // 向下扫描，直到下一行不再包含机器名或度量名
    const METRIC_KEYWORDS = ['最大值', '最小值', '差值'];
    const MACHINE_NAMES = ['1#装袋机', '2#装袋机', '3#装袋机', '4#装袋机'];

    // 检查表头结构：anchorRow 到 anchorRow+2 行是否构成完整表头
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

    // 3. 动态查找各机器的最大值、最小值列
    // 构建前向填充的表头行，用于匹配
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

    // 4. 只读取前 14 行装袋数据（固定版式，超过 14 行的数据不读取）
    const dataStartRow = headerEndRow + 1;
    const BAGGING_ROW_COUNT = 14;
    const rows: { height: string; machines: { max: string; min: string; diff: string }[] }[] = [];

    // 检查 height 列是否为合并表头的子列，尝试 anchorCol 和 anchorCol+1
    const heightCol = anchorCol;
    const altHeightCol = anchorCol + 1;

    for (let r = dataStartRow; r < Math.min(dataStartRow + BAGGING_ROW_COUNT, aoa.length); r++) {
      const row = aoa[r] || [];

      // 优先读取 anchorCol，若为空则尝试 altHeightCol
      let height = String(row[heightCol] ?? '').trim();
      if (!height) height = String(row[altHeightCol] ?? '').trim();

      const machines = machineCols.map((m) => {
        const max = String(row[m.max] ?? '').trim();
        const min = String(row[m.min] ?? '').trim();
        const maxVal = Number(max);
        const minVal = Number(min);
        return {
          max,
          min,
          diff: max && min && Number.isFinite(maxVal) && Number.isFinite(minVal)
            ? String(Math.round((maxVal - minVal) * 100) / 100)
            : '',
        };
      });

      rows.push({ height, machines });
    }

    return { success: true, data: rows, sheetName };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

// ============== 第二阶段/第三阶段：汇总表 ==============

/**
 * 汇总表字段 → 表头关键词映射
 * 用于动态扫描表头行，按关键词查找列索引
 */
const SUMMARY_FIELD_MAP: { field: string; keywords: string[]; excludeKeywords?: string[] }[] = [
  // 通用
  { field: 'date', keywords: ['日期'] },

  // ===== 第二阶段字段（洁净区产量记录） =====
  // 冷却产量-数量 = 接种数量（独立列，非接种组下的"接种"子列）
  { field: 'coolingTotal', keywords: ['接种数量'] },
  // 实验袋数量 = 检测组下的"实验"子列（合并表头：检测-实验）
  { field: 'experimentalBags', keywords: ['检测-实验', '检测数量', '接种-检测'] },
  { field: 'remainingAfterInoculation', keywords: ['接种剩余', '剩余袋', '接种-剩余'] },
  { field: 'scrappedBeforeInoculation', keywords: ['接种前报废', '接种-报废前', '报废前'] },
  // 接种后报废袋数量 = 检测组>接种>下筐 子列（三级表头：检测-接种-下筐）
  // excludeKeywords 排除 "数量"，避免 '接种-接种' 误匹配到 "接种-接种数量"（冷却产量列）
  { field: 'scrappedAfterInoculation', keywords: ['检测-接种-下筐', '检测-接种-下框', '接种-下筐', '接种-下框', '下筐', '接种-倒框-接种', '接种-倒筐-接种', '接种-接种', '倒筐-接种', '倒筐接种', '倒框-接种', '倒框接种', '接种后报废', '接种-报废后'], excludeKeywords: ['数量'] },
  // 出炉产量-数量 = 装袋量（袋）/ 出炉量 / 灭菌量
  { field: 'furnaceTotal', keywords: ['装袋量', '装袋数量', '装袋', '出炉量', '出炉数量', '出炉', '灭菌量'] },
  // 出炉产量-产出袋
  { field: 'furnaceOutputBags', keywords: ['出炉-产出袋', '出炉产出袋', '产出袋', '产出'], excludeKeywords: ['装袋', '接种', '检测', '剩余', '报废'] },

  // ===== 第三阶段字段（产能信息记录表） =====
  // --- 汇总字段 ---
  { field: 'culture_moveCount', keywords: ['培养室移库数量', '培养室移库', '移库数量'] },
  { field: 'scratch_count', keywords: ['搔菌数量', '搔菌量', '搔菌'] },
  { field: 'culture_roomEntryCount', keywords: ['入培养室数量', '入培养室'] },
  { field: 'growth_storageCount', keywords: ['入库数量', '生育室入库'] },

  // --- 培养室明细项（12项）---
  // 带区域前缀优先匹配；无前缀时通过 excludeKeywords 排除搔菌/生育区域
  { field: 'culture_other', keywords: ['培养室-其它', '培养室-其他', '培养室其它', '培养室其他', '其它', '其他'], excludeKeywords: ['搔菌', '生育', '检测'] },
  { field: 'culture_abnormal', keywords: ['培养室-异常', '培养室异常', '异常'], excludeKeywords: ['搔菌', '生育'] },
  { field: 'culture_lidOff', keywords: ['掉盖子', '掉盖'] },
  { field: 'culture_bagOff', keywords: ['掉袋子', '坏袋子', '掉袋', '坏袋'] },
  { field: 'culture_notFull', keywords: ['培养室-未满袋', '培养室未满袋', '未满袋'], excludeKeywords: ['搔菌', '生育'] },
  { field: 'culture_notInoculated', keywords: ['培养室-未接种', '培养室未接种', '未接种'], excludeKeywords: ['搔菌', '生育'] },
  { field: 'culture_notPunched', keywords: ['未打孔'] },
  { field: 'culture_greenMold', keywords: ['培养室-青霉', '培养室青霉', '青霉'], excludeKeywords: ['搔菌', '生育'] },
  { field: 'culture_neurospora', keywords: ['培养室-链孢霉', '培养室链孢霉', '链孢霉'], excludeKeywords: ['搔菌', '生育'] },
  { field: 'culture_bacteria', keywords: ['培养室-细菌', '培养室细菌', '细菌'], excludeKeywords: ['搔菌', '生育'] },
  { field: 'culture_mite', keywords: ['培养室-螨虫', '培养室螨虫', '螨虫'], excludeKeywords: ['搔菌', '生育'] },
  { field: 'culture_contamination', keywords: ['培养室-污染量', '培养室污染量', '污染量'], excludeKeywords: ['搔菌', '生育', '总量'] },

  // --- 搔菌明细项（11项）---
  { field: 'scratch_greenMold', keywords: ['搔菌-青霉', '搔菌青霉', '青霉'], excludeKeywords: ['培养室', '生育'] },
  { field: 'scratch_neurospora', keywords: ['搔菌-链孢霉', '搔菌链孢霉', '链孢霉'], excludeKeywords: ['培养室', '生育'] },
  { field: 'scratch_abnormal', keywords: ['搔菌-异常', '搔菌异常', '异常'], excludeKeywords: ['培养室', '生育'] },
  { field: 'scratch_bacteria', keywords: ['搔菌-细菌', '搔菌细菌', '细菌'], excludeKeywords: ['培养室', '生育'] },
  { field: 'scratch_mite', keywords: ['搔菌-螨虫', '搔菌螨虫', '螨虫'], excludeKeywords: ['培养室', '生育'] },
  { field: 'scratch_totalContamination', keywords: ['污染总量'] },
  { field: 'scratch_notInoculated', keywords: ['搔菌-未接种', '搔菌未接种', '未接种'], excludeKeywords: ['培养室', '生育'] },
  { field: 'scratch_notFull', keywords: ['搔菌-未满袋', '搔菌未满袋', '未满袋'], excludeKeywords: ['培养室', '生育'] },
  { field: 'scratch_waterBag', keywords: ['进水袋'] },
  { field: 'scratch_shrinkage', keywords: ['缩水'] },
  { field: 'scratch_otherDetection', keywords: ['其它/检测', '其它检测', '搔菌-其它', '搔菌-其他'], excludeKeywords: ['培养室', '生育'] },

  // --- 生育室明细项（3项）---
  { field: 'growth_waterIn', keywords: ['生育室-进水', '生育室进水', '进水'], excludeKeywords: ['培养室', '搔菌', '袋'] },
  { field: 'growth_contamination', keywords: ['生育室-污染量', '生育室污染量', '污染量'], excludeKeywords: ['培养室', '搔菌', '总量'] },
  { field: 'growth_other', keywords: ['生育室-其它', '生育室-其他', '生育室其它', '生育室其他', '其它', '其他'], excludeKeywords: ['培养室', '搔菌', '检测'] },
];

/**
 * 动态扫描汇总表表头，构建 field → 列索引映射
 * 扫描前 5 行（多行表头），合并每列的文本后按关键词匹配
 */
function scanSummaryHeaders(aoa: any[][]): Record<string, number> {
  const result: Record<string, number> = {};
  const maxHeaderRow = Math.min(5, aoa.length);
  const colCount = Math.max(...Array.from({ length: maxHeaderRow }, (_, r) => aoa[r]?.length || 0), 0);

  for (let c = 0; c < colCount; c++) {
    // 合并该列所有表头行的文本
    const parts: string[] = [];
    for (let r = 0; r < maxHeaderRow; r++) {
      const val = String(aoa[r]?.[c] ?? '').trim();
      if (val && !parts.includes(val)) parts.push(val);
    }
    const mergedHeader = parts.join('-');

    // 按关键词匹配字段
    for (const { field, keywords, excludeKeywords } of SUMMARY_FIELD_MAP) {
      if (result[field] !== undefined) continue;
      // 如果 mergedHeader 包含任意 excludeKeywords，跳过此列
      if (excludeKeywords && excludeKeywords.some((ek) => mergedHeader.includes(ek))) continue;
      if (keywords.some((kw) => mergedHeader.includes(kw))) {
        result[field] = c;
      }
    }
  }
  return result;
}

/**
 * 动态检测生育室入库数据的两行表头结构
 *
 * 表头结构：
 *   Row 1: | 日期 | ... | 生育室 | ... |
 *   Row 2: | 日期 | ... | 入库数量 | ... |
 *   Data:  | 4.1  | ... | 123    | ... |
 *
 * 逻辑：
 * 1. 前向填充 Row 1 处理合并单元格
 * 2. 匹配 Row 1(前向填充) + Row 2 组合定位日期列和入库数量列
 */
interface GrowthStorageColumnStructure {
  dateCol: number;
  storageCol: number;
  headerRow1: number;
  headerRow2: number;
  dataStartRow: number;
}

function detectGrowthStorageColumnStructure(
  sheetValues: (string | number)[][],
  maxScanRows = 10,
): GrowthStorageColumnStructure | null {
  let anchorRow = -1;
  for (let r = 0; r < Math.min(maxScanRows, sheetValues.length); r++) {
    const row = sheetValues[r] || [];
    for (let c = 0; c < Math.min(40, row.length); c++) {
      const text = String(row[c] ?? '').replace(/\s+/g, '');
      if (text === '日期' || text === '生育室' || text === '入库数量') {
        anchorRow = r;
        break;
      }
    }
    if (anchorRow >= 0) break;
  }

  if (anchorRow < 0) return null;

  const headerRow1 = anchorRow;
  const headerRow2 = anchorRow + 1;
  if (headerRow2 >= sheetValues.length) return null;

  const maxCol = Math.max(
    sheetValues[headerRow1]?.length || 0,
    sheetValues[headerRow2]?.length || 0,
  );

  const forwardFilledRow1: string[] = [];
  let activeValue = '';
  for (let c = 0; c < maxCol; c++) {
    const val = String(sheetValues[headerRow1]?.[c] ?? '').trim();
    if (val) activeValue = val;
    forwardFilledRow1.push(activeValue);
  }

  let dateCol = -1;
  for (let c = 0; c < maxCol; c++) {
    const row1Val = forwardFilledRow1[c];
    const row2Val = String(sheetValues[headerRow2]?.[c] ?? '').trim();
    if (row1Val === '日期' || row2Val === '日期') {
      dateCol = c;
      break;
    }
  }

  let storageCol = -1;
  for (let c = 0; c < maxCol; c++) {
    const row1Val = forwardFilledRow1[c];
    const row2Val = String(sheetValues[headerRow2]?.[c] ?? '').trim();
    if (row1Val === '生育室' && row2Val === '入库数量') {
      storageCol = c;
      break;
    }
  }

  if (storageCol < 0) {
    for (let c = 0; c < maxCol; c++) {
      const row1Val = forwardFilledRow1[c];
      const row2Val = String(sheetValues[headerRow2]?.[c] ?? '').trim();
      if (row1Val.includes('生育室') && row2Val.includes('入库数量')) {
        storageCol = c;
        break;
      }
    }
  }

  if (storageCol < 0) {
    for (let c = 0; c < maxCol; c++) {
      const row1Val = forwardFilledRow1[c];
      const row2Val = String(sheetValues[headerRow2]?.[c] ?? '').trim();
      if (row2Val === '入库数量' || row2Val.includes('入库数量')) {
        if (row1Val.includes('生育室') || row1Val === '') {
          storageCol = c;
          break;
        }
      }
    }
  }

  if (dateCol < 0 || storageCol < 0) return null;

  return {
    dateCol,
    storageCol,
    headerRow1,
    headerRow2,
    dataStartRow: headerRow2 + 1,
  };
}

/** 在汇总表中查找指定日期的行索引（动态查找日期列和数据起始行） */
function findDateRow(aoa: any[][], dateStr: string, colMap: Record<string, number>, ws?: XLSX.WorkSheet): number {
  const normalizedTarget = normalizeDate(dateStr);
  const target = parseLocalDate(normalizedTarget);
  const targetYear = target.getFullYear();
  const targetMonth = target.getMonth() + 1;
  // 动态检测日期列和数据起始行
  const { dateCol: detectedDateCol, dataStartRow } = detectDateColumnAndDataStart(aoa);
  // 优先使用 colMap 中检测到的日期列，回退到动态检测结果，最后回退到第0列
  const dateCol = colMap['date'] ?? detectedDateCol ?? 0;
  // 从动态检测的数据起始行开始搜索（而非硬编码 row 5）
  for (let r = dataStartRow; r < aoa.length; r++) {
    const row = aoa[r] || [];

    // 跳过"月汇总/汇总/合计/总计"行：
    // 1. 优先检查日期列本身是否包含汇总关键词
    // 2. 仅当日期列无效（无日期值）时，才检查整行其他单元格
    const dateCellVal = row[dateCol];
    const dateCellStr = dateCellVal === '' || dateCellVal === null || dateCellVal === undefined
      ? ''
      : String(dateCellVal).trim();
    let isSummaryRow = /月汇总|汇总|合计|总计/.test(dateCellStr);
    if (!isSummaryRow) {
      let dateFormatted: string | undefined;
      if (ws) {
        const addr = XLSX.utils.encode_cell({ r, c: dateCol });
        dateFormatted = ws[addr]?.w;
      }
      const parsedDate = normalizeSummaryDateCell(dateCellVal, targetYear, targetMonth, dateFormatted);
      if (!parsedDate) {
        isSummaryRow = row.some((cell, ci) => {
          if (cell === '' || cell === null || cell === undefined) return false;
          if (typeof cell === 'number') return false;
          if (ci === dateCol) return false;
          return /月汇总|汇总|合计|总计/.test(String(cell).trim());
        });
      }
    }
    if (isSummaryRow) continue;

    const cellVal = row[dateCol];
    if (cellVal === '' || cellVal === null || cellVal === undefined) continue;

    // 从工作表单元格读取格式化文本（cell.w），保留 M.D 小数格式的尾部零
    let dateFormatted: string | undefined;
    if (ws) {
      const addr = XLSX.utils.encode_cell({ r, c: dateCol });
      dateFormatted = ws[addr]?.w;
    }

    const cellDateStr = normalizeSummaryDateCell(cellVal, targetYear, targetMonth, dateFormatted);

    if (cellDateStr === normalizedTarget) {
      return r;
    }
  }
  return -1;
}

/** 读取第二阶段数据（洁净区产量记录） */
export async function readPhase2History(
  filePath: string,
  dateStr: string,
  scope: FileScope = 'phase2'
): Promise<{ success: boolean; data?: Record<string, string>; error?: string; sheetName?: string }> {
  try {
    const wb = await readExcelWorkbook(filePath, scope);

    // 按月份匹配工作表
    const targetDate = parseLocalDate(dateStr);
    const month = targetDate.getMonth() + 1;
    const year = targetDate.getFullYear();
    const monthPatterns = [`${month}月`, `${year}年${month}月`, `${String(month).padStart(2, '0')}月`];

    let sheetName = '';
    for (const pattern of monthPatterns) {
      const found = wb.SheetNames.find((name) => name.trim() === pattern || name.trim().includes(pattern));
      if (found) { sheetName = found; break; }
    }
    if (!sheetName) {
      return { success: false, error: `未找到「${month}月」对应的工作表` };
    }

    const ws = wb.Sheets[sheetName];
    const aoa: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });

    // 动态扫描表头，建立 field → 列索引映射
    const colMap = scanSummaryHeaders(aoa);

    const rowIdx = findDateRow(aoa, dateStr, colMap, ws);
    if (rowIdx < 0) {
      return { success: false, error: `在工作表「${sheetName}」中未找到日期「${dateStr}」` };
    }

    const row = aoa[rowIdx] || [];
    const getVal = (field: string): string => {
      const col = colMap[field];
      if (col === undefined) return '';
      const v = row[col];
      if (v === '' || v === null || v === undefined) return '';
      return String(v);
    };

    const data: Record<string, string> = {
      coolingTotal: getVal('coolingTotal'),
      experimentalBags: getVal('experimentalBags'),
      remainingAfterInoculation: getVal('remainingAfterInoculation'),
      scrappedBeforeInoculation: getVal('scrappedBeforeInoculation'),
      scrappedAfterInoculation: getVal('scrappedAfterInoculation'),
      furnaceTotal: getVal('furnaceTotal'),
      furnaceOutputBags: getVal('furnaceOutputBags'),
    };

    return { success: true, data, sheetName };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/** 读取第三阶段数据（产能信息记录表） */
export async function readPhase3History(
  filePath: string,
  dateStr: string,
  scope: FileScope = 'phase2'
): Promise<{ success: boolean; data?: Record<string, string>; error?: string; sheetName?: string }> {
  try {
    const wb = await readExcelWorkbook(filePath, scope);

    const targetDate = parseLocalDate(dateStr);
    const month = targetDate.getMonth() + 1;
    const year = targetDate.getFullYear();
    const monthPatterns = [`${month}月`, `${year}年${month}月`, `${String(month).padStart(2, '0')}月`];

    let sheetName = '';
    for (const pattern of monthPatterns) {
      const found = wb.SheetNames.find((name) => name.trim() === pattern || name.trim().includes(pattern));
      if (found) { sheetName = found; break; }
    }
    if (!sheetName) {
      return { success: false, error: `未找到「${month}月」对应的工作表` };
    }

    const ws = wb.Sheets[sheetName];
    const aoa: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });

    // 动态扫描表头，建立 field → 列索引映射
    let colMap = scanSummaryHeaders(aoa);

    // 补充保障：生育室入库数据的两行表头检测
    // 表头结构：Row 1 = 日期/生育室，Row 2 = 日期/入库数量
    if (colMap['growth_storageCount'] === undefined) {
      const growthStructure = detectGrowthStorageColumnStructure(aoa);
      if (growthStructure) {
        colMap = { ...colMap, growth_storageCount: growthStructure.storageCol };
        if (colMap['date'] === undefined) {
          colMap = { ...colMap, date: growthStructure.dateCol };
        }
      }
    }

    // 补充保障：直接从工作表单元格扫描入库数量列
    if (colMap['growth_storageCount'] === undefined) {
      const storageCol = findColumnByDirectScan(ws, ['入库数量', '生育室入库'], 10);
      if (storageCol !== undefined) {
        colMap = { ...colMap, growth_storageCount: storageCol };
      }
    }

    const rowIdx = findDateRow(aoa, dateStr, colMap, ws);
    if (rowIdx < 0) {
      return { success: false, error: `在工作表「${sheetName}」中未找到日期「${dateStr}」` };
    }

    const row = aoa[rowIdx] || [];
    const getVal = (field: string): string => {
      const col = colMap[field];
      if (col === undefined) return '';
      const v = row[col];
      if (v === '' || v === null || v === undefined) return '';
      return String(v);
    };

    const data: Record<string, string> = {
      // 培养室明细项（12项）
      culture_other: getVal('culture_other'),
      culture_abnormal: getVal('culture_abnormal'),
      culture_lidOff: getVal('culture_lidOff'),
      culture_bagOff: getVal('culture_bagOff'),
      culture_notFull: getVal('culture_notFull'),
      culture_notInoculated: getVal('culture_notInoculated'),
      culture_notPunched: getVal('culture_notPunched'),
      culture_greenMold: getVal('culture_greenMold'),
      culture_neurospora: getVal('culture_neurospora'),
      culture_bacteria: getVal('culture_bacteria'),
      culture_mite: getVal('culture_mite'),
      culture_contamination: getVal('culture_contamination'),
      // 搔菌明细项（11项）
      scratch_greenMold: getVal('scratch_greenMold'),
      scratch_neurospora: getVal('scratch_neurospora'),
      scratch_abnormal: getVal('scratch_abnormal'),
      scratch_bacteria: getVal('scratch_bacteria'),
      scratch_mite: getVal('scratch_mite'),
      scratch_totalContamination: getVal('scratch_totalContamination'),
      scratch_notInoculated: getVal('scratch_notInoculated'),
      scratch_notFull: getVal('scratch_notFull'),
      scratch_waterBag: getVal('scratch_waterBag'),
      scratch_shrinkage: getVal('scratch_shrinkage'),
      scratch_otherDetection: getVal('scratch_otherDetection'),
      // 生育室明细项（3项）
      growth_waterIn: getVal('growth_waterIn'),
      growth_contamination: getVal('growth_contamination'),
      growth_other: getVal('growth_other'),
      // 汇总数量
      culture_moveCount: getVal('culture_moveCount'),
      scratch_count: getVal('scratch_count'),
      culture_roomEntryCount: getVal('culture_roomEntryCount'),
      growth_storageCount: getVal('growth_storageCount'),
    };

    return { success: true, data, sheetName };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

// ============== 便捷方法 ==============

/** 获取缓存的 Excel 路径（与 excelSync 共享） */
export { getCachedExcelPath };

// ============== 批量读取：按月读取汇总表所有日期数据 ==============

/**
 * 直接从工作表单元格中查找包含指定关键词的列索引
 * 扫描前 maxRow 行的所有列，直接访问单元格对象（不依赖 sheet_to_json）
 * 用于补充 scanSummaryHeaders 在多级表头/合并单元格场景下的不足
 */
function findColumnByDirectScan(
  ws: XLSX.WorkSheet,
  keywords: string[],
  maxRow = 8,
): number | undefined {
  const ref = ws['!ref'];
  if (!ref) return undefined;
  const range = XLSX.utils.decode_range(ref);
  const endRow = Math.min(range.e.r, maxRow - 1);

  for (let c = range.s.c; c <= range.e.c; c++) {
    for (let r = range.s.r; r <= endRow; r++) {
      const cellAddr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[cellAddr];
      if (!cell || cell.v === undefined || cell.v === null) continue;
      const text = String(cell.v).trim();
      if (text && keywords.some((kw) => text.includes(kw))) {
        return c;
      }
    }
  }
  return undefined;
}

/**
 * 直接从工作表单元格中查找"月汇总"行并读取所有字段值
 *
 * 作为 readSummaryBatchForMonth 主循环的补充保障：
 * 1. 直接访问单元格对象，读取 cell.v（公式缓存值），避免 raw:true 可能的异常
 * 2. 支持通过 colMap 或关键词动态查找列
 * 3. 专门保障 furnaceTotal（装袋量）、culture_roomEntryCount、growth_storageCount 的读取
 */
function findSummaryRowFromWorksheet(
  ws: XLSX.WorkSheet,
  colMap: Record<string, number>,
): Record<string, string> | undefined {
  const ref = ws['!ref'];
  if (!ref) return undefined;
  const range = XLSX.utils.decode_range(ref);

  for (let r = range.s.r; r <= range.e.r; r++) {
    let foundSummary = false;

    // 扫描整行所有列，查找"月汇总/汇总/合计/总计"文本
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cellAddr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[cellAddr];
      if (!cell) continue;
      const text = String(cell.v ?? '').trim();
      if (text && /月汇总|汇总|合计|总计/.test(text)) {
        foundSummary = true;
        break;
      }
    }

    if (!foundSummary) continue;

    // 找到月汇总行，读取所有字段
    const summary: Record<string, string> = {};
    const readCellAtCol = (col: number): string => {
      const cellAddr = XLSX.utils.encode_cell({ r, c: col });
      const cell = ws[cellAddr];
      if (!cell || cell.v === undefined || cell.v === null || cell.v === '') return '';
      return String(cell.v);
    };

    // 使用 colMap 读取已知字段
    for (const [field, col] of Object.entries(colMap)) {
      if (field === 'date') continue;
      const val = readCellAtCol(col);
      if (val) summary[field] = val;
    }

    // 保障：如果 furnaceTotal 为空，通过关键词直接搜索"装袋量"列
    if (!summary.furnaceTotal) {
      const furnaceCol = colMap['furnaceTotal'] ?? findColumnByDirectScan(ws, ['装袋量', '装袋'], 8);
      if (furnaceCol !== undefined) {
        const val = readCellAtCol(furnaceCol);
        if (val) summary.furnaceTotal = val;
      }
    }

    // 保障：如果 culture_roomEntryCount 为空，通过关键词直接搜索"入培养室"列
    if (!summary.culture_roomEntryCount) {
      const entryCol = colMap['culture_roomEntryCount'] ?? findColumnByDirectScan(ws, ['入培养室数量', '入培养室'], 8);
      if (entryCol !== undefined) {
        const val = readCellAtCol(entryCol);
        if (val) summary.culture_roomEntryCount = val;
      }
    }

    // 保障：如果 growth_storageCount 为空，通过关键词直接搜索"入库数量"列
    if (!summary.growth_storageCount) {
      let storageCol = colMap['growth_storageCount'] ?? findColumnByDirectScan(ws, ['入库数量', '生育室入库'], 8);
      // 补充保障：通过两行表头检测生育室入库列
      if (storageCol === undefined) {
        const aoaForDetection: (string | number)[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
        const growthStructure = detectGrowthStorageColumnStructure(aoaForDetection);
        if (growthStructure) storageCol = growthStructure.storageCol;
      }
      if (storageCol !== undefined) {
        const val = readCellAtCol(storageCol);
        if (val) summary.growth_storageCount = val;
      }
    }

    return summary;
  }

  return undefined;
}

/**
 * 直接从工作表单元格读取每日数据
 *
 * 作为 readSummaryBatchForMonth 主循环的补充保障：
 * 1. 直接访问单元格对象（ws[cellAddr].v），读取公式缓存值，避免 raw:true 异常
 * 2. 对已有 result 中的日期补充缺失字段
 * 3. 对主循环遗漏的日期行进行补充读取
 *
 * @param ws 工作表对象
 * @param colMap 字段→列索引映射
 * @param dateCol 日期列索引
 * @param dataStartRow 数据起始行（0-indexed）
 * @param year 目标年份
 * @param month 目标月份
 * @param existingResult 主循环已有的结果（用于补充缺失字段）
 * @returns 新增或补充的日期→字段映射
 */
function findDailyDataFromWorksheet(
  ws: XLSX.WorkSheet,
  colMap: Record<string, number>,
  dateCol: number,
  dataStartRow: number,
  year: number,
  month: number,
  existingResult: Record<string, Record<string, string>>,
): Record<string, Record<string, string>> {
  const ref = ws['!ref'];
  if (!ref) return {};
  const range = XLSX.utils.decode_range(ref);
  const supplemented: Record<string, Record<string, string>> = {};

  // 预查找关键列（兜底）
  const furnaceCol = colMap['furnaceTotal'] ?? findColumnByDirectScan(ws, ['装袋量', '装袋数量', '装袋'], 8);
  const entryCol = colMap['culture_roomEntryCount'] ?? findColumnByDirectScan(ws, ['入培养室数量', '入培养室'], 8);
  let storageCol = colMap['growth_storageCount'] ?? findColumnByDirectScan(ws, ['入库数量', '生育室入库'], 8);

  // 补充保障：通过两行表头检测生育室入库列
  if (storageCol === undefined) {
    const aoaForDetection: (string | number)[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    const growthStructure = detectGrowthStorageColumnStructure(aoaForDetection);
    if (growthStructure) {
      storageCol = growthStructure.storageCol;
    }
  }

  const coolingCol = colMap['coolingTotal'] ?? findColumnByDirectScan(ws, ['接种数量', '接种'], 8);

  const readCellAtRowCol = (r: number, c: number): string => {
    const cellAddr = XLSX.utils.encode_cell({ r, c });
    const cell = ws[cellAddr];
    if (!cell || cell.v === undefined || cell.v === null || cell.v === '') return '';
    return String(cell.v);
  };

  for (let r = dataStartRow; r <= range.e.r; r++) {
    // 跳过月汇总行：优先检查日期列，仅当日期无效时才检查整行
    const dateCellAddr = XLSX.utils.encode_cell({ r, c: dateCol });
    const dateCell = ws[dateCellAddr];
    const dateCellVal = dateCell?.v;
    const dateCellFormatted = dateCell?.w;

    let isSummary = false;
    const dateCellStr = dateCellVal === '' || dateCellVal === null || dateCellVal === undefined
      ? ''
      : String(dateCellVal).trim();
    if (/月汇总|汇总|合计|总计/.test(dateCellStr)) {
      isSummary = true;
    } else {
      const parsedDate = normalizeSummaryDateCell(dateCellVal, year, month, dateCellFormatted);
      if (!parsedDate) {
        for (let c = range.s.c; c <= range.e.c; c++) {
          const text = readCellAtRowCol(r, c);
          if (text && /月汇总|汇总|合计|总计/.test(text)) {
            isSummary = true;
            break;
          }
        }
      }
    }
    if (isSummary) continue;

    if (dateCellVal === '' || dateCellVal === null || dateCellVal === undefined) continue;

    let dateStr = normalizeSummaryDateCell(dateCellVal, year, month, dateCellFormatted);

    if (!dateStr) continue;

    // 读取该行所有字段
    const rowFields: Record<string, string> = {};
    for (const [field, col] of Object.entries(colMap)) {
      if (field === 'date') continue;
      const val = readCellAtRowCol(r, col);
      if (val) rowFields[field] = val;
    }

    // 兜底：通过关键词直接查找列
    if (!rowFields.furnaceTotal && furnaceCol !== undefined) {
      const val = readCellAtRowCol(r, furnaceCol);
      if (val) rowFields.furnaceTotal = val;
    }
    if (!rowFields.culture_roomEntryCount && entryCol !== undefined) {
      const val = readCellAtRowCol(r, entryCol);
      if (val) rowFields.culture_roomEntryCount = val;
    }
    if (!rowFields.growth_storageCount && storageCol !== undefined) {
      const val = readCellAtRowCol(r, storageCol);
      if (val) rowFields.growth_storageCount = val;
    }
    if (!rowFields.coolingTotal && coolingCol !== undefined) {
      const val = readCellAtRowCol(r, coolingCol);
      if (val) rowFields.coolingTotal = val;
    }

    // 如果已有该日期的数据，补充缺失字段
    if (existingResult[dateStr]) {
      let hasUpdate = false;
      for (const [key, val] of Object.entries(rowFields)) {
        if (val && !existingResult[dateStr][key]) {
          existingResult[dateStr][key] = val;
          hasUpdate = true;
        }
      }
      if (hasUpdate) supplemented[dateStr] = existingResult[dateStr];
    } else {
      // 新增日期数据（主循环遗漏的）
      if (Object.keys(rowFields).length > 0) {
        existingResult[dateStr] = rowFields;
        supplemented[dateStr] = rowFields;
      }
    }
  }

  return supplemented;
}

/**
 * 批量读取汇总表中指定月份的所有日期数据
 * 一次读取整个月份的工作表，返回 dateStr → 字段映射
 *
 * @param year 年份
 * @param month 月份
 * @param scope 文件缓存范围
 * @param fileOverride 文件覆盖：传入 File 对象（Web）或文件路径字符串（Electron）时，
 *                     优先使用该文件而非缓存文件。用于多年文件场景。
 * @returns { success, data?: Record<dateStr, Record<field, value>>, error? }
 */
export async function readSummaryBatchForMonth(
  year: number,
  month: number,
  scope: FileScope = 'phase2',
  fileOverride?: FileOverride,
): Promise<{ success: boolean; data?: Record<string, Record<string, string>>; monthlySummary?: Record<string, string>; error?: string; sheetName?: string }> {
  try {
    const filePath = getCachedExcelPath(scope);
    // fileOverride 存在时跳过缓存文件检查
    if (!fileOverride && !filePath && !getWebCachedFile(scope)) {
      return { success: false, error: '未选择文件' };
    }

    const wb = await readExcelWorkbook(filePath, scope, fileOverride);

    // 按月份匹配工作表
    const monthPatterns = [`${month}月`, `${year}年${month}月`, `${String(month).padStart(2, '0')}月`];
    let sheetName = '';
    for (const pattern of monthPatterns) {
      const found = wb.SheetNames.find((name) => name.trim() === pattern || name.trim().includes(pattern));
      if (found) { sheetName = found; break; }
    }
    if (!sheetName) {
      return { success: false, error: `未找到「${month}月」对应的工作表` };
    }

    const ws = wb.Sheets[sheetName];
    const aoa: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });

    // 动态扫描表头，建立 field → 列索引映射（与单日读取函数一致）
    let colMap = scanSummaryHeaders(aoa);
    // 动态检测日期列和数据起始行（替代硬编码 row 5）
    const { dateCol: detectedDateCol, dataStartRow } = detectDateColumnAndDataStart(aoa);
    const dateCol = colMap['date'] ?? detectedDateCol ?? 0;

    // 补充保障：生育室入库数据的两行表头检测
    // 表头结构：Row 1 = 日期/生育室，Row 2 = 日期/入库数量
    if (colMap['growth_storageCount'] === undefined) {
      const growthStructure = detectGrowthStorageColumnStructure(aoa);
      if (growthStructure) {
        colMap = { ...colMap, growth_storageCount: growthStructure.storageCol };
        if (colMap['date'] === undefined) {
          colMap = { ...colMap, date: growthStructure.dateCol };
        }
      }
    }

    // 补充保障：如果 scanSummaryHeaders 未找到 furnaceTotal 列，直接扫描工作表单元格
    // 处理多级表头（如"装袋"→"装袋量（袋）"）或合并单元格导致 scanSummaryHeaders 漏检的情况
    if (colMap['furnaceTotal'] === undefined) {
      const furnaceCol = findColumnByDirectScan(ws, ['装袋量', '装袋数量', '装袋'], 8);
      if (furnaceCol !== undefined) {
        colMap = { ...colMap, furnaceTotal: furnaceCol };
      }
    }

    // 补充保障：直接从工作表单元格扫描入库数量列
    if (colMap['growth_storageCount'] === undefined) {
      const storageCol = findColumnByDirectScan(ws, ['入库数量', '生育室入库'], 10);
      if (storageCol !== undefined) {
        colMap = { ...colMap, growth_storageCount: storageCol };
      }
    }

    const readRowFields = (row: any[]): Record<string, string> => {
      const getVal = (field: string): string => {
        const col = colMap[field];
        if (col === undefined) return '';
        const v = row[col];
        if (v === '' || v === null || v === undefined) return '';
        return String(v);
      };

      return {
        // 第二阶段字段
        coolingTotal: getVal('coolingTotal'),
        experimentalBags: getVal('experimentalBags'),
        remainingAfterInoculation: getVal('remainingAfterInoculation'),
        scrappedBeforeInoculation: getVal('scrappedBeforeInoculation'),
        scrappedAfterInoculation: getVal('scrappedAfterInoculation'),
        furnaceTotal: getVal('furnaceTotal'),
        furnaceOutputBags: getVal('furnaceOutputBags'),
        // 第三阶段-培养室明细项（12项）
        culture_other: getVal('culture_other'),
        culture_abnormal: getVal('culture_abnormal'),
        culture_lidOff: getVal('culture_lidOff'),
        culture_bagOff: getVal('culture_bagOff'),
        culture_notFull: getVal('culture_notFull'),
        culture_notInoculated: getVal('culture_notInoculated'),
        culture_notPunched: getVal('culture_notPunched'),
        culture_greenMold: getVal('culture_greenMold'),
        culture_neurospora: getVal('culture_neurospora'),
        culture_bacteria: getVal('culture_bacteria'),
        culture_mite: getVal('culture_mite'),
        culture_contamination: getVal('culture_contamination'),
        // 第三阶段-搔菌明细项（11项）
        scratch_greenMold: getVal('scratch_greenMold'),
        scratch_neurospora: getVal('scratch_neurospora'),
        scratch_abnormal: getVal('scratch_abnormal'),
        scratch_bacteria: getVal('scratch_bacteria'),
        scratch_mite: getVal('scratch_mite'),
        scratch_totalContamination: getVal('scratch_totalContamination'),
        scratch_notInoculated: getVal('scratch_notInoculated'),
        scratch_notFull: getVal('scratch_notFull'),
        scratch_waterBag: getVal('scratch_waterBag'),
        scratch_shrinkage: getVal('scratch_shrinkage'),
        scratch_otherDetection: getVal('scratch_otherDetection'),
        // 第三阶段-生育室明细项（3项）
        growth_waterIn: getVal('growth_waterIn'),
        growth_contamination: getVal('growth_contamination'),
        growth_other: getVal('growth_other'),
        // 第三阶段-汇总字段
        culture_moveCount: getVal('culture_moveCount'),
        scratch_count: getVal('scratch_count'),
        culture_roomEntryCount: getVal('culture_roomEntryCount'),
        growth_storageCount: getVal('growth_storageCount'),
      };
    };

    // 遍历所有数据行，构建 dateStr → 字段映射；同时识别“月汇总/合计/总计”行
    const result: Record<string, Record<string, string>> = {};
    let monthlySummary: Record<string, string> | undefined;

    for (let r = dataStartRow; r < aoa.length; r++) {
      const row = aoa[r] || [];

      // 检测"月汇总/汇总/合计/总计"行：
      // 1. 优先检查日期列本身是否包含汇总关键词
      // 2. 仅当日期列无效（无日期值）时，才检查整行其他单元格，避免数据行被误判
      const dateCellVal = row[dateCol];
      const dateCellStr = dateCellVal === '' || dateCellVal === null || dateCellVal === undefined
        ? ''
        : String(dateCellVal).trim();
      const dateCellIsSummary = /月汇总|汇总|合计|总计/.test(dateCellStr);

      let isSummaryRow = dateCellIsSummary;
      if (!isSummaryRow) {
        // 日期列不含汇总关键词，检查是否有效日期
        const dateFormatted = ws ? ws[XLSX.utils.encode_cell({ r, c: dateCol })]?.w : undefined;
        const parsedDate = normalizeSummaryDateCell(dateCellVal, year, month, dateFormatted);
        if (!parsedDate) {
          // 日期列无有效日期，检查整行是否有汇总关键词
          isSummaryRow = row.some((cell, ci) => {
            if (cell === '' || cell === null || cell === undefined) return false;
            if (typeof cell === 'number') return false;
            // 跳过日期列（已检查）
            if (ci === dateCol) return false;
            return /月汇总|汇总|合计|总计/.test(String(cell).trim());
          });
        }
      }

      if (isSummaryRow) {
        monthlySummary = readRowFields(row);
        continue;
      }

      const cellVal = row[dateCol];
      if (cellVal === '' || cellVal === null || cellVal === undefined) continue;

      // 优先从工作表单元格读取格式化文本（cell.w），保留 M.D 小数格式的尾部零
      const dateCellAddr = XLSX.utils.encode_cell({ r, c: dateCol });
      const rawDateCell = ws[dateCellAddr];
      const dateFormatted = rawDateCell?.w;

      const dateStr = normalizeSummaryDateCell(cellVal, year, month, dateFormatted);
      if (!dateStr) continue;

      // 合并第二阶段和第三阶段的字段映射（通过 field 名从 colMap 查找列）
      result[dateStr] = readRowFields(row);
    }

    // ===== 动态识别保障：直接从工作表单元格查找月汇总行 =====
    // 当主循环（基于 sheet_to_json + raw:true）未找到月汇总行，
    // 或找到但关键字段（furnaceTotal）为空时，
    // 直接访问工作表单元格对象读取数据，避免 raw:true / !ref 范围 / 公式缓存等问题
    if (!monthlySummary || !monthlySummary.furnaceTotal) {
      const directSummary = findSummaryRowFromWorksheet(ws, colMap);
      if (directSummary) {
        if (!monthlySummary) {
          monthlySummary = directSummary;
        } else {
          // 合并：补充主循环遗漏的字段
          for (const [key, val] of Object.entries(directSummary)) {
            if (val && !monthlySummary[key]) {
              monthlySummary[key] = val;
            }
          }
        }
      }
    }

    // ===== 动态识别保障：直接从工作表单元格补充每日数据 =====
    // 主循环基于 sheet_to_json + raw:true，可能因以下原因遗漏日数据：
    // 1. 日期单元格含公式，raw:true 返回公式文本而非缓存值
    // 2. 日期为 Excel 序列号但被误判为小数格式
    // 3. sheet_to_json 的 !ref 范围与实际数据不一致
    // 直接访问 ws[cellAddr].v 读取公式缓存值，确保每日数据完整采集
    findDailyDataFromWorksheet(ws, colMap, dateCol, dataStartRow, year, month, result);

    return { success: true, data: result, monthlySummary, sheetName };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}
