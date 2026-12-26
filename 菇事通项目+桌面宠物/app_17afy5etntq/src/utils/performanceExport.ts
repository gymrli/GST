/**
 * 绩效审核明细导出（P0-5 / P2-2）
 *
 * 将核算结果（9 列）导出为带样式 xlsx：
 *  - 首行含 9 列表头
 *  - 表头底色 + 冻结首行（复用 downloadStyledExcel 统一样式契约）
 *  - 文件名：绩效审核明细表_YYYYMM.xlsx
 */
import { downloadStyledExcel } from './styledStageExport';
import type { IPerformanceRow, IPerformanceSettings } from '@/services/performanceCalc';

/** 预览表/导出共用的 9 列表头（顺序与 PRD §4.4.2 一字不差） */
export const PERFORMANCE_DETAIL_HEADERS = [
  '序号',
  '姓名',
  '入职日期',
  '结算月份',
  '结算月份出勤天数',
  '第一个月绩效金额',
  '第一个月绩效补充金额',
  '第二个月绩效金额',
  '第二个月绩效补充金额',
] as const;

/** 金额/天数展示：金额两位小数、出勤天数保留 1 位小数（整数不带小数点） */
function fmtDays(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * 导出绩效审核明细表
 * @param rows 核算结果行（calcPerformance 输出）
 * @param settings 核算设置（用于文件名中的结算年月）
 */
export async function exportPerformanceDetail(
  rows: IPerformanceRow[],
  settings: IPerformanceSettings,
): Promise<void> {
  const ym = `${settings.settlementYear}${String(settings.settlementMonth).padStart(2, '0')}`;

  const data: (string | number | null)[][] = [PERFORMANCE_DETAIL_HEADERS as unknown as string[]];
  rows.forEach((r, idx) => {
    data.push([
      idx + 1,                       // 序号
      r.name,                        // 姓名
      r.hireDate,                    // 入职日期
      r.settlementMonth,             // 结算月份
      fmtDays(r.attendanceDays),     // 结算月份出勤天数
      r.firstMonthAmount,            // 第一个月绩效金额
      r.firstMonthSupplement,        // 第一个月绩效补充金额
      r.secondMonthAmount,           // 第二个月绩效金额
      r.secondMonthSupplement,       // 第二个月绩效补充金额
    ]);
  });

  await downloadStyledExcel({
    fileName: `绩效审核明细表_${ym}.xlsx`,
    sheetName: '绩效审核明细',
    data,
    columns: [
      { width: 6 },   // 序号
      { width: 10 },  // 姓名
      { width: 12 },  // 入职日期
      { width: 10 },  // 结算月份
      { width: 14 },  // 结算月份出勤天数
      { width: 14 },  // 第一个月绩效金额
      { width: 16 },  // 第一个月绩效补充金额
      { width: 14 },  // 第二个月绩效金额
      { width: 16 },  // 第二个月绩效补充金额
    ],
    freeze: { xSplit: 0, ySplit: 1 },
    titleRowIndices: [],
    headerRowIndices: [0],
  });
}
