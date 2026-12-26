/**
 * 阶段计件导出统一格式化器（exceljs 实现）
 *
 * 全局样式契约（来自产品需求）：
 *   1. 文本对齐：水平居中 + 垂直居中
 *   2. 边框：直线（thin）、内框+外框、颜色天蓝色（SkyBlue #87CEEB）
 *
 * SheetJS Community Edition 不支持单元格样式写入（边框/颜色/对齐），
 * 因此阶段计件所有导出统一改走 exceljs（已在 package.json 声明依赖）。
 */

import type ExcelJS from 'exceljs';

/** 天蓝色 */
const BORDER_COLOR = '87CEEB';

/** 全局对齐样式：水平+垂直居中、自动换行 */
const BASE_ALIGNMENT: Partial<ExcelJS.Alignment> = {
  horizontal: 'center',
  vertical: 'middle',
  wrapText: true,
};

/** 全局边框样式：天蓝色细边（上下左右） */
const BASE_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: BORDER_COLOR } },
  left: { style: 'thin', color: { argb: BORDER_COLOR } },
  bottom: { style: 'thin', color: { argb: BORDER_COLOR } },
  right: { style: 'thin', color: { argb: BORDER_COLOR } },
};

/** 单元格样式枚举：基础 / 标题 / 表头 / 合计 */
type CellStyleKind = 'base' | 'title' | 'header' | 'total';

/** 应用样式到单元格（按 kind 选择字体/底色，对齐/边框统一） */
function applyCellStyle(cell: ExcelJS.Cell, kind: CellStyleKind): void {
  cell.alignment = BASE_ALIGNMENT;
  cell.border = BASE_BORDER;
  switch (kind) {
    case 'title':
      cell.font = { bold: true, size: 14 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'E6F6FF' },
      };
      break;
    case 'header':
      cell.font = { bold: true };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'D6ECFB' },
      };
      break;
    case 'total':
      cell.font = { bold: true };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF7E6' },
      };
      break;
    case 'base':
    default:
      // 仅应用对齐 + 边框，不设置字体/底色
      break;
  }
}

export interface StyledColumn {
  /** 列宽（字符数） */
  width?: number;
}

export interface StyledMerge {
  /** 起始行（基于 0 的 data 索引） */
  startRow: number;
  /** 起始列（基于 0 的 data 列索引） */
  startCol: number;
  /** 结束行 */
  endRow: number;
  /** 结束列 */
  endCol: number;
}

/** 单个工作表的样式化导出载荷（单表/多表导出共用） */
export interface StyledSheetPayload {
  /** 工作表名 */
  sheetName: string;
  /** 2D 数据数组，每个元素为单行数据 */
  data: (string | number | null | undefined)[][];
  /** 列宽配置（按列顺序） */
  columns?: StyledColumn[];
  /** 合并单元格 */
  merges?: StyledMerge[];
  /** 冻结窗格：起始行/列（基于 1 的工作表行/列号，含偏移） */
  freeze?: { xSplit: number; ySplit: number };
  /** 行索引集合（基于 0 的 data 行号），命中则使用标题样式 */
  titleRowIndices?: number[];
  /** 行索引集合，命中则使用表头样式 */
  headerRowIndices?: number[];
  /** 行索引集合，命中则使用合计样式 */
  totalRowIndices?: number[];
}

export interface StyledExportOptions extends StyledSheetPayload {
  /** 文件名（含扩展名 .xlsx） */
  fileName: string;
}

/** 将单个工作表载荷写入工作簿（单表/多表导出共用，2026-09-21 核算明细表多子表导出） */
function fillStyledWorksheet(wb: ExcelJS.Workbook, payload: StyledSheetPayload): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(payload.sheetName, {
    views: payload.freeze
      ? [{ state: 'frozen', xSplit: payload.freeze.xSplit, ySplit: payload.freeze.ySplit }]
      : undefined,
  });

  const totalRows = payload.data.length;
  const totalCols = payload.data.reduce((max, row) => Math.max(max, row.length), 0);
  const titleSet = new Set(payload.titleRowIndices ?? []);
  const headerSet = new Set(payload.headerRowIndices ?? []);
  const totalSet = new Set(payload.totalRowIndices ?? []);

  // 写入数据 + 应用样式
  for (let r = 0; r < totalRows; r++) {
    const row = payload.data[r];
    for (let c = 0; c < totalCols; c++) {
      const value = row[c] ?? '';
      const cell = ws.getCell(r + 1, c + 1);
      cell.value = value as string | number;
      // 行样式优先级：title > header > total > base
      let kind: CellStyleKind = 'base';
      if (titleSet.has(r)) kind = 'title';
      else if (headerSet.has(r)) kind = 'header';
      else if (totalSet.has(r)) kind = 'total';
      applyCellStyle(cell, kind);
    }
  }

  // 列宽
  if (payload.columns) {
    for (let i = 0; i < payload.columns.length; i++) {
      const col = ws.getColumn(i + 1);
      if (payload.columns[i].width != null) {
        col.width = payload.columns[i].width;
      }
    }
  }

  // 合并
  if (payload.merges) {
    for (const m of payload.merges) {
      ws.mergeCells(m.startRow + 1, m.startCol + 1, m.endRow + 1, m.endCol + 1);
    }
  }

  return ws;
}

/**
 * 在浏览器环境下生成并下载带样式的 xlsx 文件（单工作表）
 */
export async function downloadStyledExcel(options: StyledExportOptions): Promise<void> {
  await downloadStyledExcelMultiSheet({ fileName: options.fileName, sheets: [options] });
}

/**
 * 在浏览器环境下生成并下载带样式的多工作表 xlsx 文件（2026-09-21 月度核算明细表：每个阶段一个子表）
 */
export async function downloadStyledExcelMultiSheet(options: {
  fileName: string;
  sheets: StyledSheetPayload[];
}): Promise<void> {
  // exceljs 体积较大（约 0.9MB），改为点导出时才加载，避免打开页面就解析整个库
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  for (const sheet of options.sheets) {
    fillStyledWorksheet(wb, sheet);
  }

  // 生成 Blob 下载
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = options.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
