/**
 * 总工资核算页：一键导出「{月}月-鹿茸菇生产部-工资核算明细表」（2026-10-18 新增）
 *
 * 一个 xlsx 工作簿，包含（选定月度）：
 *   1. 考勤表            —— 与智能考勤页「导出Excel」同格式的日格矩阵（序号/姓名/阶段/职位岗位/在职情况/备注 + 每日出勤/加班 + 汇总列）
 *   2. 各阶段计件核算明细 —— 复用阶段计件「月度核算明细表」的各阶段子表（含鲜菇采收交叉表与班/组长行）
 *   3. 总工资核算        —— 本页三栏 27 列核算表（含合计行）
 *   4. 包月计时核算表     —— 2026-10-20 新增，核算方式 = 包月/计时/混合 人员的出勤与计时明细
 *
 * 文件名：{month}月-鹿茸菇生产部-工资核算明细表.xlsx
 *
 * 复用说明：阶段子表构建函数自 MonthlySummaryTable.tsx 导出（2026-10-18 起加 export）；
 * 考勤表矩阵按 AttendancePage 导出逻辑（两行表头 + 日期跨两列合并 + 汇总列）等价重建，
 * 数据源统一走 usePersonnelData（employees / attendanceRecords），保证与页面所见一致。
 */

import {
  ATTENDANCE_STATUS_CONFIG,
  getMonthDays,
  parseResignationDate,
  type IAttendanceRecord,
  type IEmployee,
} from '@/data/personnel';
import { isAbsentEmployee } from '@/services/absenceRule';
import { loadDutyRanges } from '@/services/dutyRanges';
import { buildDutyInfoMap } from '@/services/dutyInfoBuild';
import { loadTemporaryLeaderSettings } from '@/services/temporaryLeader';
import { loadTimedSettings } from './timedCalc';
import {
  getAllStagePieceworkConfigs,
  loadTeamLeaderSettings,
  loadWageCalcMode,
  loadHarvestGroups,
  type AnyStagePieceworkRecord,
  type StagePositionPrices,
} from '@/data/stagePiecework';
import {
  buildHarvestSheet,
  buildStageSheet,
  computeHarvestSummary,
  computeHarvestPositionDaily,
  computeStageSummary,
  computeLeaderRows,
  dropLeaderGhostRows,
  resolveHarvestExportPositions,
  resolveHarvestTotalColumns,
} from '@/pages/StageProductionPage/sections/MonthlySummaryTable';
import { computeWageAttendLookup } from './wageAttendLookup';
import {
  downloadStyledExcel,
  downloadStyledExcelMultiSheet,
  type StyledMerge,
  type StyledSheetPayload,
} from '@/utils/styledStageExport';
import { CALC_MODE_LABEL } from './wageColumns';
import { daysInMonth, type ITimedCalcResult } from './timedCalc';
import { NON_PIECE_TIMED_RATE, type INonPieceTimedRecord } from './nonPieceTimed';
import { NO_OUTPUT_TIMED_RATE, type INoOutputTimedResult } from '@/services/noOutputTimed';
import type { TotalWageRow } from './totalWageCalc';

/** 考勤表固定列（与 AttendancePage 导出一致） */
const ATT_FIXED_HEADERS = ['序号', '姓名', '阶段', '职位/岗位', '在职情况', '备注'];
/** 考勤表汇总列 */
const ATT_SUMMARY_HEADERS = ['出勤(天)', '基础工时', '加班(h)'];

/** 构建「考勤表」子表（两行表头 + 每日出勤/加班 + 汇总 + 合计行） */
export function buildAttendanceSheet(args: {
  year: number;
  month: number;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
}): StyledSheetPayload {
  const { year, month, employees, attendanceRecords } = args;
  const monthDays = getMonthDays(year, month);

  // 按员工索引当月考勤记录（同日多条时后写覆盖，与考勤页口径一致）
  const recordMap = new Map<string, Map<string, { status: string; overtimeHours: number }>>();
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  for (const r of attendanceRecords) {
    if (typeof r.date !== 'string' || !r.date.startsWith(monthPrefix)) continue;
    let em = recordMap.get(r.employeeId);
    if (!em) { em = new Map(); recordMap.set(r.employeeId, em); }
    em.set(r.date, { status: r.status, overtimeHours: r.overtimeHours || 0 });
  }

  // 两行表头
  const headerRow1: (string | number)[] = [...ATT_FIXED_HEADERS];
  for (const day of monthDays) {
    const date = new Date(day);
    const dow = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()];
    headerRow1.push(`${day}(${dow})`, '');
  }
  headerRow1.push(...ATT_SUMMARY_HEADERS);

  const headerRow2: (string | number)[] = ATT_FIXED_HEADERS.map(() => '');
  for (let d = 0; d < monthDays.length; d++) headerRow2.push('出勤', '加班');
  for (let i = 0; i < ATT_SUMMARY_HEADERS.length; i++) headerRow2.push('');

  // 合并：固定列跨两行；汇总列跨两行；每个日期跨两列
  const merges: StyledMerge[] = [];
  const fixedCount = ATT_FIXED_HEADERS.length;
  for (let i = 0; i < fixedCount; i++) {
    merges.push({ startRow: 0, startCol: i, endRow: 1, endCol: i });
  }
  const summaryStartCol = fixedCount + monthDays.length * 2;
  for (let i = 0; i < ATT_SUMMARY_HEADERS.length; i++) {
    merges.push({ startRow: 0, startCol: summaryStartCol + i, endRow: 1, endCol: summaryStartCol + i });
  }
  for (let d = 0; d < monthDays.length; d++) {
    const col = fixedCount + d * 2;
    merges.push({ startRow: 0, startCol: col, endRow: 0, endCol: col + 1 });
  }

  // 数据行 + 汇总
  let totalPresent = 0;
  let totalBaseHours = 0;
  let totalOvertime = 0;
  const body: (string | number)[][] = employees.map((emp, idx) => {
    const resigned = !!parseResignationDate(emp.resignationDate || '');
    // 2026-10-23：脱岗（备注含「脱岗」且脱岗日期有效）→ 在职情况显示「脱岗」
    const absent = isAbsentEmployee(emp);
    const row: (string | number)[] = [
      idx + 1,
      emp.name,
      emp.department,
      emp.position,
      absent ? '脱岗' : resigned ? '已离职' : '在职',
      (emp as { remarks?: string }).remarks || '',
    ];
    const empMap = recordMap.get(emp.id);
    let presentDays = 0;
    let overtime = 0;
    for (const day of monthDays) {
      const rec = empMap?.get(day);
      row.push(rec && rec.status !== 'absent' ? ATTENDANCE_STATUS_CONFIG[rec.status as keyof typeof ATTENDANCE_STATUS_CONFIG]?.symbol ?? '' : '');
      row.push(rec?.overtimeHours || '');
      if (rec) {
        if (rec.status === 'full') presentDays += 1;
        if (rec.status === 'half') presentDays += 0.5;
        overtime += rec.overtimeHours || 0;
      }
    }
    const baseHours = presentDays * 8;
    totalPresent += presentDays;
    totalBaseHours += baseHours;
    totalOvertime += overtime;
    row.push(presentDays || '', baseHours || '', overtime || '');
    return row;
  });

  const totalRow: (string | number)[] = ['合计', '', '', '', '', ''];
  for (let d = 0; d < monthDays.length; d++) totalRow.push('', '');
  totalRow.push(
    totalPresent ? String(totalPresent) : '',
    totalBaseHours ? String(totalBaseHours) : '',
    totalOvertime ? String(totalOvertime) : '',
  );

  // 列宽：固定列 + 日期双列 + 汇总列
  const columns = [
    { width: 5 }, { width: 10 }, { width: 12 }, { width: 14 }, { width: 9 }, { width: 12 },
    ...monthDays.map(() => ({ width: 5.5 })),
    { width: 9 }, { width: 9 }, { width: 9 },
  ];

  return {
    sheetName: '考勤表',
    data: [headerRow1, headerRow2, ...body, totalRow],
    columns,
    merges,
    freeze: { xSplit: 2, ySplit: 2 },
    headerRowIndices: [0, 1],
    totalRowIndices: [2 + body.length],
  };
}

/** 包月计时核算表固定列（2026-10-20 新增） */
const TIMED_FIXED_HEADERS = [
  '序号', '姓名', '部门', '核算方式', '底薪（元）', '满勤天数', '出勤范围',
  '计时出勤（天）',
  // 2026-10-28：满勤核算（开启后才有值，未开启为空）
  //   满勤差 = 计时出勤 − 满勤天数（负数 = 缺口，正数 = 超出）
  //   抵扣加班 = 用于补缺口的加班小时（按 4 小时/半天向下取整）
  //   满勤折算 = 超出天数 × 8
  '满勤差（天）', '抵扣加班（小时）', '满勤折算（小时）',
  '计时（小时）', '计件出勤（天）', '计件超时（小时）',
  '出勤工资（元）', '计时工资（元）', '出勤+计时（元）',
];

/**
 * 构建「包月计时核算表」子表（2026-10-20 新增）
 *
 * 结构：固定信息列 + 当月逐日格 + 合计行；日格与页面 DayGrid 口径一致：
 *   - 计入计时的日期：出勤符号（出勤 √ / 半天 △ …）+ 加班小时
 *   - 非指定日期（scope='dates' 时未选中的日）：显示「计件」
 *   - 无考勤记录：留空
 *
 * 纯函数（不读存储），供「一键导出明细表」与包月计时页单独导出共用。
 */
export function buildTimedCalcSheet(args: {
  year: number;
  month: number;
  results: ITimedCalcResult[];
}): StyledSheetPayload {
  const { year, month, results } = args;
  const totalDays = daysInMonth(year, month);

  const headerRow: (string | number)[] = [...TIMED_FIXED_HEADERS];
  for (let d = 1; d <= totalDays; d++) {
    const dow = ['日', '一', '二', '三', '四', '五', '六'][new Date(year, month - 1, d).getDay()];
    headerRow.push(`${d}(${dow})`);
  }

  const fixedCount = TIMED_FIXED_HEADERS.length;
  let sumBase = 0;
  let sumDays = 0;
  let sumHours = 0;
  let sumAttPay = 0;
  let sumTimedPay = 0;
  let sumPieceDays = 0;
  let sumPieceHours = 0;
  let sumOverDays = 0;
  let sumFullHours = 0;
  let sumOffsetHours = 0;

  const body: (string | number)[][] = results.map((r, idx) => {
    const scopeText = r.scope === 'whole'
      ? `整月${r.autoPieceCount > 0 ? `（自动扣除计件 ${r.autoPieceCount} 天）` : ''}`
      : `指定 ${r.dates.length} 天（${r.dates.join('、')}）`;
    const rowTotal = Math.round((r.attendPay + r.timedPay) * 100) / 100;
    sumBase += r.baseSalary;
    sumDays += r.attendDays;
    sumHours += r.totalHours;
    sumAttPay += r.attendPay;
    sumTimedPay += r.timedPay;
    sumPieceDays += r.pieceAttendDays;
    sumPieceHours += r.pieceOvertimeHours;
    sumOverDays += r.fullAttendGap || 0;
    sumFullHours += r.fullAttendHours || 0;
    sumOffsetHours += r.offsetHours || 0;

    const dayCells: (string | number)[] = r.days.map((d) => {
      const symbol = d.status
        ? ATTENDANCE_STATUS_CONFIG[d.status as keyof typeof ATTENDANCE_STATUS_CONFIG]?.symbol ?? ''
        : '';
      // 2026-10-23：停产日按当日有无计件记录分别记为「停产计件」/ 正常考勤
      if (d.stop) {
        if (d.piece) return '停产计件';
        if (!d.counted) return '停产';
        return d.overtime > 0 ? `停产${symbol}+${d.overtime}h` : `停产${symbol || '√'}`;
      }
      if (d.piece) return '计件';
      if (!d.counted) return '';
      return d.overtime > 0 ? `${symbol}+${d.overtime}h` : symbol || '√';
    });

    return [
      idx + 1,
      r.name,
      r.department || '',
      CALC_MODE_LABEL[r.mode as keyof typeof CALC_MODE_LABEL] ?? r.mode,
      r.baseSalary || '',
      r.fullAttendDays || '',
      scopeText,
      r.attendDays || '',
      // 2026-10-28：满勤核算（未开启时为空，保持旧表观感）
      r.fullAttendGap || '',
      r.offsetHours || '',
      r.fullAttendHours || '',
      r.totalHours || '',
      r.pieceAttendDays || '',
      r.pieceOvertimeHours || '',
      r.attendPay || '',
      r.timedPay || '',
      rowTotal || '',
      ...dayCells,
    ];
  });

  const r2 = (v: number) => Math.round(v * 100) / 100;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const totalRow: (string | number)[] = [
    '合计', `${results.length} 人`, '', '', r2(sumBase), '', '',
    r1(sumDays) || '',
    r1(sumOverDays) || '', r1(sumOffsetHours) || '', r1(sumFullHours) || '',
    r1(sumHours) || '',
    r1(sumPieceDays) || '', r1(sumPieceHours) || '',
    r2(sumAttPay) || '', r2(sumTimedPay) || '', r2(sumAttPay + sumTimedPay) || '',
  ];
  for (let d = 0; d < totalDays; d++) totalRow.push('');

  const columns = [
    { width: 5 }, { width: 10 }, { width: 20 }, { width: 10 }, { width: 11 }, { width: 9 }, { width: 20 },
    { width: 12 }, { width: 11 }, { width: 13 }, { width: 13 }, { width: 11 }, { width: 12 }, { width: 13 },
    { width: 13 }, { width: 13 }, { width: 14 },
    ...Array.from({ length: totalDays }, () => ({ width: 6 })),
  ];

  return {
    sheetName: '包月计时核算表',
    data: [headerRow, ...body, totalRow],
    columns,
    freeze: { xSplit: 3, ySplit: 1 },
    headerRowIndices: [0],
    totalRowIndices: [1 + body.length],
  };
}

/** 单独导出「包月计时核算表」（包月计时核算页「导出文件」按钮用） */
export async function exportTimedCalcWorkbook(args: {
  year: number;
  month: number;
  results: ITimedCalcResult[];
}): Promise<void> {
  const sheet = buildTimedCalcSheet(args);
  await downloadStyledExcel({
    fileName: `${args.month}月-包月计时核算表.xlsx`,
    sheetName: sheet.sheetName,
    data: sheet.data,
    columns: sheet.columns,
    freeze: sheet.freeze,
    headerRowIndices: sheet.headerRowIndices,
    totalRowIndices: sheet.totalRowIndices,
  });
}

/**
 * 构建「非计件计时记录表」子表（2026-12-15 新增）
 *
 * 内容：当月所有「非计件计时」录入明细，一行一条记录。
 * 列：序号 / 日期 / 星期 / 姓名 / 计时出勤（小时）/ 单价（元/小时）/ 计时金额（元）/ 是否计入工资 / 备注 / 录入时间
 * 末尾追加「合计」行（只合计**计入工资**的小时数 + 金额）。
 *
 * 口径与非计件计时录入面板一致：小时 × NON_PIECE_TIMED_RATE = 金额。
 * 2026-12-15（按日去重）：若某条记录的日期已被「包月计时核算」覆盖（该月该人 counted），
 * 这一天已发过出勤工资 / 计时工资 → 该条标记「忽略（包月已覆盖）」且金额记 0，避免重复发放。
 */
export function buildNonPieceTimedSheet(args: {
  records: INonPieceTimedRecord[];
  /** 包月计时已覆盖的日期（姓名 → 日号[]）；未提供 = 不去重 */
  coveredDaysByName?: Record<string, number[]>;
}): StyledSheetPayload {
  const { records, coveredDaysByName } = args;
  const r2 = (v: number) => Math.round(v * 100) / 100;

  const header: (string | number)[] = [
    '序号', '日期', '星期', '姓名', '计时出勤（小时）',
    '单价（元/小时）', '计时金额（元）', '是否计入工资', '备注', '录入时间',
  ];

  let sumHours = 0;
  let sumPay = 0;
  let countedCount = 0;
  let ignoredCount = 0;
  const body: (string | number)[][] = records.map((rec, idx) => {
    const hours = r2(rec.hours);
    const dayNo = Number((rec.date || '').slice(8, 10));
    const covered = (coveredDaysByName?.[(rec.name || '').trim()] ?? []).includes(dayNo);
    if (covered) ignoredCount += 1;
    else countedCount += 1;
    const pay = covered ? 0 : r2(hours * NON_PIECE_TIMED_RATE);
    if (!covered) {
      sumHours += hours;
      sumPay += pay;
    }
    const dow = (() => {
      const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(rec.date || '');
      if (!m) return '';
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    })();
    return [
      idx + 1,
      rec.date || '',
      dow,
      rec.name || '',
      hours,
      NON_PIECE_TIMED_RATE,
      pay,
      covered ? '忽略（包月已覆盖）' : '计入',
      rec.note || '',
      rec.createdAt ? rec.createdAt.replace('T', ' ').slice(0, 19) : '',
    ];
  });

  const totalRow: (string | number)[] = [
    '合计', '', '', `计入 ${countedCount} 条 / 忽略 ${ignoredCount} 条`, r2(sumHours), '', r2(sumPay), '', '', '',
  ];

  return {
    sheetName: '非计件计时记录表',
    data: [header, ...body, totalRow],
    columns: [
      { width: 6 }, { width: 12 }, { width: 6 }, { width: 12 }, { width: 14 },
      { width: 14 }, { width: 14 }, { width: 18 }, { width: 26 }, { width: 20 },
    ],
    freeze: { xSplit: 0, ySplit: 1 },
    headerRowIndices: [0],
    totalRowIndices: [1 + body.length],
  };
}

/**
 * 构建「无产量计时明细」子表（2026-12-15 需求 3）
 *
 * 内容：当月所有「出勤当日无产量 → 按 13 元/小时计时」的逐日明细，一行一天。
 * 列：序号 / 日期 / 星期 / 姓名 / 部门 / 岗位 / 计时出勤（小时）/ 单价（元/小时）/ 计时金额（元）
 * 末尾追加「合计」行（小时数 + 金额）。
 */
export function buildNoOutputTimedSheet(args: {
  year: number;
  month: number;
  rows: TotalWageRow[];
}): StyledSheetPayload {
  const { year, month, rows } = args;
  const r2 = (v: number) => Math.round(v * 100) / 100;

  const header: (string | number)[] = [
    '序号', '日期', '星期', '姓名', '部门', '岗位',
    '计时出勤（小时）', '单价（元/小时）', '计时金额（元）',
  ];

  let sumHours = 0;
  let sumPay = 0;
  let seq = 0;
  const body: (string | number)[][] = [];
  for (const row of rows) {
    const detail = row.noOutputTimedDetail;
    if (!detail || detail.length === 0) continue;
    for (const d of detail) {
      seq += 1;
      sumHours += d.hours;
      sumPay += d.amount;
      const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
      const dow = (() => {
        const dt = new Date(year, month - 1, d.day);
        return ['日', '一', '二', '三', '四', '五', '六'][dt.getDay()];
      })();
      body.push([
        seq,
        dateStr,
        dow,
        row.name,
        row.department,
        row.position,
        r2(d.hours),
        NO_OUTPUT_TIMED_RATE,
        r2(d.amount),
      ]);
    }
  }

  const totalRow: (string | number)[] = [
    '合计', '', '', `${seq} 条`, '', '', r2(sumHours), '', r2(sumPay),
  ];

  return {
    sheetName: '无产量计时明细',
    data: [header, ...body, totalRow],
    columns: [
      { width: 6 }, { width: 12 }, { width: 6 }, { width: 12 }, { width: 20 },
      { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 },
    ],
    freeze: { xSplit: 0, ySplit: 1 },
    headerRowIndices: [0],
    totalRowIndices: [1 + body.length],
  };
}

/**
 * 一键导出「{month}月-鹿茸菇生产部-工资核算明细表.xlsx」
 * 子表顺序：考勤表 → 各阶段计件核算明细（配置顺序）→ 总工资核算 → 包月计时核算表 → 非计件计时记录表 → 无产量计时明细
 */
export async function exportWageDetailWorkbook(args: {
  year: number;
  month: number;
  /** 本页工资核算矩阵（buildExportMatrix 结果） */
  wageSheet: {
    sheetName: string;
    data: (string | number)[][];
    columns: { width: number }[];
    merges: { s: { r: number; c: number }; e: { r: number; c: number } }[];
  };
  /** 与工资表同名册的员工（已按部门/姓名过滤） */
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  stageRecords: AnyStagePieceworkRecord[];
  prices: StagePositionPrices;
  /** 阶段显示名（useStagePieceworkNames） */
  stageDisplayName: (key: string) => string;
  /**
   * 包月计时核算明细（2026-10-20 新增）
   * 为空/未提供时不生成该子表，保证旧行为不变。
   */
  timedResults?: ITimedCalcResult[];
  /**
   * 非计件计时记录明细（2026-12-15 新增）
   * 为空/未提供时不生成该子表，保证旧行为不变。
   */
  nonPieceTimedRecords?: INonPieceTimedRecord[];
  /**
   * 无产量出勤日的计时明细（2026-12-15 需求 3）
   * 当月没有这类明细时不生成子表，保证旧行为不变。
   */
  noOutputTimedRows?: TotalWageRow[];
  /**
   * 2026-12-15：包月计时已覆盖的日期（姓名 → 日号[]）
   * 供「非计件计时记录表」标注哪些记录被忽略（不重复发放）。
   */
  coveredDaysByName?: Record<string, number[]>;
}): Promise<void> {
  const { year, month, wageSheet, employees, attendanceRecords, stageRecords, prices, stageDisplayName, timedResults, nonPieceTimedRecords, noOutputTimedRows, coveredDaysByName } = args;

  // 姓名 → 是否在职（重名以先录入者为准；与月度核算预览表口径一致）
  const employeeStatusMap = new Map<string, boolean>();
  for (const emp of employees) {
    if (!emp.name || employeeStatusMap.has(emp.name)) continue;
    employeeStatusMap.set(emp.name, !parseResignationDate(emp.resignationDate || ''));
  }

  const teamLeader = loadTeamLeaderSettings();
  // 2026-12-07：临时班/组长任职（导出与页面显示同口径；2026-12-08：也进表尾班组长行）
  const temporaryLeader = loadTemporaryLeaderSettings();
  const calcMode = loadWageCalcMode();
  const leaderRowsForStage = (stageKey: string) => computeLeaderRows({
    stageKey: stageKey as Parameters<typeof computeLeaderRows>[0]['stageKey'],
    year,
    month,
    employees,
    attendanceRecords,
    records: stageRecords,
    teamLeader,
    temporaryLeader,
  });

  const sheets: StyledSheetPayload[] = [];

  // 1. 考勤表
  sheets.push(buildAttendanceSheet({ year, month, employees, attendanceRecords }));

  // 2026-11-22：人员薪资强制设定 → 子表按页面显示口径导出（计时金额 / 系数金额 /「计时」/「/」/ 空值）
  const dutyMonth = loadDutyRanges()[`${year}-${month}`] || {};
  const timedSettings = loadTimedSettings();
  const groupLeaderCoefficient = Number(teamLeader.groupLeader.coefficient) || 0;

  // 2026-12-20：核算明细表新增列（当月计件出勤天 / 当月非计件计时小时），与页面同口径
  let wageAttendLookup: ReturnType<typeof computeWageAttendLookup> | undefined;
  try {
    wageAttendLookup = computeWageAttendLookup({ year, month, employees, attendanceRecords, stageRecords, prices });
  } catch (err) {
    console.error('核算明细表新增列取数失败', err);
  }
  const harvestTotalColumns = resolveHarvestTotalColumns(prices);

  // 2. 各阶段计件核算明细（与阶段计件页「一键导出核算明细表」同构建逻辑）
  for (const cfg of getAllStagePieceworkConfigs()) {
    const stageLeaderRows = leaderRowsForStage(cfg.key);
    const isHarvest = cfg.key === 'harvest';
    const harvestGroups = loadHarvestGroups();
    // 2026-11-24：已是班/组长的人，明细里零产量残留行不再重复占一行（与页面同口径）
    const stageRows = isHarvest
      ? dropLeaderGhostRows(
          computeHarvestSummary(stageRecords, prices, year, month, harvestGroups),
          stageLeaderRows,
          r => Array.from(r.dailyYield.values()).reduce((s, v) => s + v, 0),
        )
      : dropLeaderGhostRows(
          computeStageSummary(stageRecords, prices, cfg.key, year, month, calcMode),
          stageLeaderRows,
          r => Array.from(r.dailyQuantity.values()).reduce((s, v) => s + v, 0),
        );
    const names = new Set<string>();
    for (const r of stageRows) names.add(r.name);
    for (const l of stageLeaderRows) names.add(l.name);
    const info = buildDutyInfoMap({
      stageKey: cfg.key,
      year,
      month,
      names,
      dutyMonth,
      employees,
      attendanceRecords,
      records: stageRecords,
      prices,
      harvestGroups,
      groupLeaderCoefficient,
      timedSettings,
      temporaryLeader,
    });
    if (isHarvest) {
      // 2026-10-22：传入组别配置 → 子表每个日期按「已设置显示的岗位」分列
      const harvestPositions = resolveHarvestExportPositions(harvestGroups, prices);
      /**
       * 2026-11-24：单价区按岗位各出一列（鲜菇采收 / 鲜菇包装 / 切根包装 …），
       * 与阶段计件页的月度预览总表完全一致。
       */
      const harvestPositionInfos = harvestPositions.map(name => {
        const meta = (prices.harvest || []).find(p2 => p2.name === name);
        return { name, price: meta?.price ?? 0, unit: meta?.unit || 'kg' };
      });
      sheets.push(buildHarvestSheet(
        stageRows as ReturnType<typeof computeHarvestSummary>,
        year,
        month,
        stageLeaderRows,
        computeHarvestPositionDaily(stageRecords, harvestGroups, prices, year, month),
        harvestPositions,
        info,
        harvestPositionInfos,
        harvestTotalColumns,
        wageAttendLookup,
      ));
    } else {
      sheets.push(buildStageSheet(
        cfg.key,
        stageRows as ReturnType<typeof computeStageSummary>,
        year,
        month,
        employeeStatusMap,
        stageDisplayName(cfg.key),
        stageLeaderRows,
        info,
        wageAttendLookup,
      ));
    }
  }

  // 3. 总工资核算（本页矩阵；合并单元格格式转换）
  sheets.push({
    sheetName: wageSheet.sheetName,
    data: wageSheet.data,
    columns: wageSheet.columns,
    merges: wageSheet.merges.map(m => ({
      startRow: m.s.r, startCol: m.s.c, endRow: m.e.r, endCol: m.e.c,
    })),
    freeze: { xSplit: 0, ySplit: 2 },
    headerRowIndices: [0, 1],
    totalRowIndices: [wageSheet.data.length - 1],
  });

  // 4. 包月计时核算表（2026-10-20 新增；仅在有名单时追加）
  if (timedResults && timedResults.length > 0) {
    sheets.push(buildTimedCalcSheet({ year, month, results: timedResults }));
  }

  // 5. 非计件计时记录表（2026-12-15 新增；仅在当月有录入时追加）
  if (nonPieceTimedRecords && nonPieceTimedRecords.length > 0) {
    sheets.push(buildNonPieceTimedSheet({ records: nonPieceTimedRecords, coveredDaysByName }));
  }

  // 6. 无产量计时明细（2026-12-15 需求 3；仅在当月有此类明细时追加）
  if (noOutputTimedRows && noOutputTimedRows.length > 0) {
    const sheet = buildNoOutputTimedSheet({ year, month, rows: noOutputTimedRows });
    if (sheet.data.length > 2) sheets.push(sheet);
  }

  await downloadStyledExcelMultiSheet({
    fileName: `${month}月-鹿茸菇生产部-工资核算明细表.xlsx`,
    sheets,
  });
}
