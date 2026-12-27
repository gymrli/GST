/**
 * 双孢菇产能数据 · 「导出文件」（一个工作簿，两张子表）
 *
 *   子表1「每日明细」：日期 × 人 × 品种（kg）+ 当日总产量 + 计件金额（对应 Excel「每天采收数据」）；
 *   子表2「采菇工工资合计」：与 Excel《采菇工工资》同列序、同表头（含合计行）。
 *
 * 品种列表头使用当前自定义名称与单价；金额保留 2 位小数；天数保持 0.5 粒度原值。
 */
import * as XLSX from 'xlsx';
import type { IBsmHarvestRecord, IBsmPieceRate } from '@/data/bsmPiecework';
import type { IBsmWageRow, IBsmWageTotals } from './bsmPieceworkCalc';

/** 金额保留 2 位（避免浮点长尾） */
function money(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

/** 天数：0.5 粒度，最多 1 位小数 */
function days(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 10) / 10;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function weekdayOf(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? '' : WEEKDAYS[d.getDay()];
}

export interface IBsmWageExportMeta {
  month: string; // YYYY-MM
  totalTons: number;
  factor: number;
  sourceLabel: string;
}

export interface IBsmPieceworkExportInput {
  rows: IBsmWageRow[];
  totals: IBsmWageTotals;
  meta: IBsmWageExportMeta;
  /** 当月每日采收记录（IndexedDB） */
  records: IBsmHarvestRecord[];
  /** 计件品种（表头用当前名称/单价；仅出现在数据里的停用品种追加在表尾，避免丢数） */
  rates: IBsmPieceRate[];
  /** 人员（按展示顺序 = 在职在前、离职在后），决定每日明细的行序 */
  workers: Array<{ id: string; name: string; groupNo: string }>;
}

/** 子表1「每日明细」：日期 × 人 × 品种 */
function buildDailySheet(input: IBsmPieceworkExportInput): XLSX.WorkSheet {
  const { records, rates, workers, meta } = input;
  const priceOf = new Map<string, number>();
  for (const r of rates) priceOf.set(r.id, Number(r.price) || 0);

  const rateCols = rates.filter((r) => r.enabled);
  const seen = new Set(rateCols.map((r) => r.id));
  const extra: string[] = [];
  for (const rec of records) {
    for (const id of Object.keys(rec.quantities || {})) {
      if (!seen.has(id)) {
        seen.add(id);
        extra.push(id);
      }
    }
  }
  const cols = [...rateCols.map((r) => r.id), ...extra];
  const nameOfCol = (id: string) => rates.find((r) => r.id === id)?.name || id;

  const workerById = new Map(workers.map((w) => [w.id, w]));
  const byDate = new Map<string, Map<string, IBsmHarvestRecord>>();
  for (const rec of records) {
    if (!rec || !rec.date || !rec.date.startsWith(meta.month)) continue;
    let inner = byDate.get(rec.date);
    if (!inner) {
      inner = new Map();
      byDate.set(rec.date, inner);
    }
    inner.set(rec.employeeId, rec);
  }
  const dateList = [...byDate.keys()].sort();

  const header: Array<string | number> = [
    '日期', '星期', '姓名', '组别',
    ...cols.map(nameOfCol),
    '当日总产量（kg）', '计件金额（元）',
  ];
  const body: Array<Array<string | number>> = [];
  const totalsByCol: Record<string, number> = {};
  let totalKg = 0;
  let totalAmount = 0;
  for (const date of dateList) {
    const inner = byDate.get(date)!;
    // 行序：人员默认顺序在前，人员档案里已删除的记录追加在后
    const orderedIds = [...workers.map((w) => w.id), ...[...inner.keys()].filter((id) => !workerById.has(id))];
    for (const empId of orderedIds) {
      const rec = inner.get(empId);
      if (!rec) continue;
      const person = workerById.get(empId);
      const row: Array<string | number> = [date, weekdayOf(date), person?.name || '（未知人员）', person?.groupNo || ''];
      let kgSum = 0;
      let amount = 0;
      for (const id of cols) {
        const kg = Number(rec.quantities?.[id]) || 0;
        if (kg > 0) {
          totalsByCol[id] = (totalsByCol[id] || 0) + kg;
          kgSum += kg;
          amount += kg * (priceOf.get(id) ?? 0);
        }
        row.push(kg > 0 ? money(kg) : '');
      }
      totalKg += kgSum;
      totalAmount += amount;
      row.push(money(kgSum), money(amount));
      body.push(row);
    }
  }
  const totalRow: Array<string | number> = [
    '合计', '', '', '',
    ...cols.map((id) => (totalsByCol[id] ? money(totalsByCol[id]) : '')),
    money(totalKg), money(totalAmount),
  ];
  const aoa: Array<Array<string | number>> = [
    [`${meta.month} 每日采收明细`],
    header,
    ...body,
    totalRow,
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 11 }, { wch: 6 }, { wch: 10 }, { wch: 6 },
    ...cols.map(() => ({ wch: 11 })),
    { wch: 14 }, { wch: 13 },
  ];
  return ws;
}

/** 子表2「采菇工工资合计」：与 Excel《采菇工工资》同列序、同表头（含合计行） */
function buildWageSheet(rows: IBsmWageRow[], totals: IBsmWageTotals, meta: IBsmWageExportMeta): XLSX.WorkSheet {
  const [year, monthNo] = meta.month.split('-');
  const title = `${year}年${Number(monthNo)}月采菇工工资合计`;

  const info = [
    ['', '', '', '', '', '', '', '一期', '', '', '二期', '', '', '全勤补贴', '', '出勤补贴合计', '手工奖励', '', '', ''],
    [
      '姓名', '组别', '入职日期', '离职日期', '一期截止日', '二期起算日',
      '计件工资（元）',
      '出勤天数（天）', '出勤补贴（元）', '产量补贴（元）',
      '出勤天数（天）', '出勤补贴（元）', '产量补贴（元）',
      '全勤补贴（元）', '总出勤（天）', '出勤补贴合计（元）',
      '优秀员工奖（元）', '班组品质奖（元）', '老带新（元）', '代理组长（元）',
      '合计（元）', '核对', '备注',
    ],
  ];

  const body = rows.map((r) => [
    r.name, r.groupNo, r.hireDate, r.resignDate, r.phase1End, r.phase2Start,
    money(r.pieceAmount),
    days(r.phase1Days), money(r.phase1AttendPay), money(r.phase1YieldPay),
    days(r.phase2Days), money(r.phase2AttendPay), money(r.phase2YieldPay),
    money(r.fullAttendBonus), days(r.totalDays), money(r.attendPayTotal),
    money(r.excellent), money(r.teamQuality), money(r.referral), money(r.actingLeader),
    money(r.total), r.warning, r.remark,
  ]);

  const totalRow = [
    '合计', '', '', '', '', '',
    money(totals.pieceAmount),
    days(totals.phase1Days), money(totals.phase1AttendPay), money(totals.phase1YieldPay),
    days(totals.phase2Days), money(totals.phase2AttendPay), money(totals.phase2YieldPay),
    money(totals.fullAttendBonus), days(totals.totalDays), money(totals.attendPayTotal),
    money(totals.excellent), money(totals.teamQuality), money(totals.referral), money(totals.actingLeader),
    money(totals.total), '', '',
  ];

  const aoa: Array<Array<string | number>> = [
    [title],
    [`当月总产量（${meta.sourceLabel}）：${meta.totalTons.toFixed(2)} 吨  ·  阶梯系数：${meta.factor}`],
    ...info,
    ...body,
    totalRow,
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 10 }, { wch: 6 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 11 },
    { wch: 12 },
    { wch: 12 }, { wch: 12 }, { wch: 12 },
    { wch: 12 }, { wch: 12 }, { wch: 12 },
    { wch: 12 }, { wch: 10 }, { wch: 14 },
    { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 12 },
    { wch: 12 }, { wch: 16 }, { wch: 20 },
  ];
  return ws;
}

/** 「导出文件」：每日明细（子表1）+ 采菇工工资合计（子表2），一个工作簿一次下载 */
export function exportBsmPieceworkFile(input: IBsmPieceworkExportInput): void {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, buildDailySheet(input), '每日明细');
  XLSX.utils.book_append_sheet(wb, buildWageSheet(input.rows, input.totals, input.meta), '采菇工工资合计');
  XLSX.writeFile(wb, `双孢菇产能数据_${input.meta.month}.xlsx`);
}
