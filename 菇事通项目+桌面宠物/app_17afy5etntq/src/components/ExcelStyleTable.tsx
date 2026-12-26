/**
 * Excel 风格网格表格组件（F3）
 *
 * 纯展示层组件：为常规 <table> 增加 Excel 视觉特性——
 *  - 细网格线（border-collapse + 1px 单元格边框）
 *  - Excel 风格列标行（A / B / C … AA / AB …）
 *  - 行号列（可开关，默认显示，sticky 左侧固定）
 *  - 类 Excel 表头底色、行 hover 高亮
 *  - 列标行 sticky 顶部固定 + 表头行支持自定义 sticky 偏移
 *
 * 2026-12-17：移除原先挂在 `<tr>` 上的 content-visibility:auto。
 * `contain` 对表格内部元素（display: table-row）不生效，Chromium 会直接忽略，
 * 这条「优化」从未产生收益，只是给每行多写了一层内联样式。
 *
 * 设计约束：不引入虚拟滚动库、不接管数据与交互——单元格内容由调用方通过
 * renderRowCells / headerRows / footer 传入，原有编辑、筛选、导出等行为不受影响。
 */

import { memo, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** 将 0 起始的列索引转换为 Excel 列标（0→A, 25→Z, 26→AA …） */
export function getExcelColumnLetter(index: number): string {
  let n = index;
  let label = '';
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

export interface ExcelStyleTableProps {
  /** 数据列总数（不含行号列） */
  columnCount: number;
  /** 各列宽度（px，可选，用于列标行对齐；缺省均分） */
  columnWidths?: number[];
  /** 数据行数 */
  rowCount: number;
  /** 行渲染函数：返回该行的 <td> 序列（不含行号单元格） */
  renderRowCells: (rowIndex: number) => ReactNode;
  /** 行 key 生成器（缺省用行号） */
  getRowKey?: (rowIndex: number) => React.Key;
  /** 行类名生成器（如离职行高亮） */
  getRowClassName?: (rowIndex: number) => string;
  /** 附加表头行（渲染在列标行之下，如双行日期表头；传 <tr> 序列） */
  headerRows?: ReactNode;
  /** 附加表头行外层 <thead> 的类名（如 sticky） */
  headerTheadClassName?: string;
  /** 附加表头行外层 <thead> 的样式（如 top 偏移） */
  headerTheadStyle?: CSSProperties;
  /** 页脚内容（渲染在 <tfoot> 内原样输出；如需行号单元格由调用方自行补充） */
  footer?: ReactNode;
  /** 空数据提示（rowCount === 0 时显示） */
  emptyText?: ReactNode;
  /** 是否显示 Excel 列标行（默认 true） */
  showColumnLetters?: boolean;
  /** 是否显示行号列（默认 true） */
  showRowNumbers?: boolean;
  /** 行号列宽（px，默认 36） */
  rowNumberWidth?: number;
  /** 单元格交互扩展位（P2：区域框选复制预留） */
  onCellMouseDown?: (e: React.MouseEvent<HTMLTableElement>) => void;
  onCellMouseOver?: (e: React.MouseEvent<HTMLTableElement>) => void;
  /** 表级键盘事件（事件委托：无记录单元格以 data 属性标识，键盘语义由调用方统一处理） */
  onTableKeyDown?: (e: React.KeyboardEvent<HTMLTableElement>) => void;
  className?: string;
}

/** 列标行高度（px）：附加表头 sticky top 需要偏移此高度 */
export const EXCEL_LETTER_ROW_HEIGHT = 22;

function ExcelStyleTableImpl({
  columnCount,
  columnWidths,
  rowCount,
  renderRowCells,
  getRowKey,
  getRowClassName,
  headerRows,
  headerTheadClassName,
  headerTheadStyle,
  footer,
  emptyText,
  showColumnLetters = true,
  showRowNumbers = true,
  rowNumberWidth = 36,
  onCellMouseDown,
  onCellMouseOver,
  onTableKeyDown,
  className,
}: ExcelStyleTableProps) {
  const totalColumns = columnCount + (showRowNumbers ? 1 : 0);

  return (
    <table
      className={cn('mogu-excel-table w-max text-sm border-collapse border-spacing-0', className)}
      onMouseDown={onCellMouseDown}
      onMouseOver={onCellMouseOver}
      onKeyDown={onTableKeyDown}
    >
      {/* Excel 风格列标行（A/B/C…），sticky 顶部固定 */}
      {showColumnLetters && (
        <thead>
          <tr
            className="bg-muted/80 select-none"
            style={{ position: 'sticky', top: 0, zIndex: 40, height: EXCEL_LETTER_ROW_HEIGHT }}
          >
            {showRowNumbers && (
              <th
                className="border-b border-r border-border text-center text-2xs font-medium text-muted-foreground/70 bg-muted/80"
                style={{ width: rowNumberWidth, minWidth: rowNumberWidth, position: 'sticky', left: 0, zIndex: 41 }}
              >
                #
              </th>
            )}
            {Array.from({ length: columnCount }, (_, i) => (
              <th
                key={`letter-${i}`}
                className="border-b border-r border-border text-center text-2xs font-medium text-muted-foreground/70 bg-muted/80 px-0.5"
                style={columnWidths?.[i] ? { width: columnWidths[i], minWidth: columnWidths[i] } : undefined}
              >
                {getExcelColumnLetter(i)}
              </th>
            ))}
          </tr>
        </thead>
      )}

      {/* 附加表头行（如双行日期表头） */}
      {headerRows && (
        <thead className={headerTheadClassName} style={headerTheadStyle}>
          {headerRows}
        </thead>
      )}

      <tbody>
        {rowCount === 0 ? (
          <tr>
            <td colSpan={totalColumns} className="text-center text-muted-foreground py-16">
              {emptyText}
            </td>
          </tr>
        ) : (
          Array.from({ length: rowCount }, (_, i) => (
            <tr
              key={getRowKey ? getRowKey(i) : i}
              className={cn('hover:bg-muted/40 transition-colors', getRowClassName?.(i))}
            >
              {showRowNumbers && (
                <td
                  className="border-b border-r border-border text-center text-2xs text-muted-foreground/60 bg-muted/20 tabular-nums"
                  style={{ width: rowNumberWidth, minWidth: rowNumberWidth, position: 'sticky', left: 0, zIndex: 10 }}
                >
                  {i + 1}
                </td>
              )}
              {renderRowCells(i)}
            </tr>
          ))
        )}
      </tbody>

      {footer && <tfoot>{footer}</tfoot>}
    </table>
  );
}

/** memo 化：长表场景避免父级无关重渲染拖累滚动 */
const ExcelStyleTable = memo(ExcelStyleTableImpl);
export default ExcelStyleTable;
