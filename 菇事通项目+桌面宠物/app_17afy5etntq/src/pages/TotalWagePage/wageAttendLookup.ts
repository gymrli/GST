/**
 * 核算明细表新增列取数（2026-12-20）
 *
 * 阶段计件「月度核算明细表」新增两列：
 *   - 当月计件出勤（天）：与总工资核算页「计件出勤（天）」完全同口径（复刻 TotalWagePage 的计算流程）；
 *   - 当月非计件计时（小时）：取「非计件计时录入」中该员工当月录入合计小时（原始合计，不扣包月覆盖）。
 *
 * 纯本地计算（所有设置为本地存储读取），不依赖页面组件，供月度预览表与各导出共用。
 */
import type { IEmployee, IAttendanceRecord } from '@/data/personnel';
import { sortEmployees, loadSortConfig } from '@/data/employeeSort';
import {
  loadHarvestGroups,
  loadTeamLeaderSettings,
  loadWageCalcMode,
  loadEmployeePerfSettings,
  positionPricesForMonth,
  type AnyStagePieceworkRecord,
  type StagePositionPrices,
  type IHarvestGroup,
} from '@/data/stagePiecework';
import { loadPhase3Groups } from '@/data/stagePhase3Groups';
import { getUserScopedKey } from '@/services/userScopedStorage';
import {
  loadHolidaySettings,
  loadFullAttendanceSettings,
  loadStopDates,
  loadTeamLeaderBonus,
} from '@/services/performanceSettings';
import { loadPerfDeductions } from '@/services/perfDeduction';
import { loadWageCustomColumns, loadWageCustomColValues } from '@/services/totalWageCustomColumns';
import { loadDutyRanges, rangeDays } from '@/services/dutyRanges';
import { loadTemporaryLeaderSettings } from '@/services/temporaryLeader';
import { isHarvestAbSplitEnabled } from '@/services/harvestAbSplit';
import type { StagePieceworkNames } from '@/services/stagePieceworkNames';
import { buildTotalWageRows, type CalcMode, type IBuildTotalWageParams } from './totalWageCalc';
import { collectAutoPieceDays } from './autoPieceDays';
import {
  computeTimedCalc,
  hasGenderBaseConfigured,
  loadTimedConfigs,
  loadTimedSettings,
  padMonthKey,
} from './timedCalc';
import { loadManualColumns } from './manualColumns';
import { loadNonPieceTimed, recordsOfMonth, summarizeNonPieceTimed } from './nonPieceTimed';

const MODES_KEY = 'total_wage_calc_modes';
const EXCLUDED_KEY = 'total_wage_excluded';
const GENDER_KEY = 'total_wage_gender_overrides';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(getUserScopedKey(key));
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as T) };
  } catch {
    return fallback;
  }
}

export interface WageAttendLookup {
  /** 姓名 → 当月计件出勤（天） */
  pieceAttendDays: Map<string, number>;
  /** 姓名 → 当月非计件计时录入合计（小时） */
  nonPieceHours: Map<string, number>;
}

export interface WageAttendLookupArgs {
  year: number;
  month: number;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  stageRecords: AnyStagePieceworkRecord[];
  /** 选项参数（缺省自动读取本地配置） */
  prices?: StagePositionPrices;
  harvestGroups?: IHarvestGroup[];
  names?: StagePieceworkNames;
}

export function computeWageAttendLookup(args: WageAttendLookupArgs): WageAttendLookup {
  const { year, month, employees: rawEmployees, attendanceRecords, stageRecords } = args;
  const employees = sortEmployees(rawEmployees, loadSortConfig());
  const monthKey = `${year}-${month}`;
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;

  // ---- 总工资页同款取数 ----
  const modes = loadJson<Record<string, Record<string, CalcMode>>>(MODES_KEY, {});
  const excluded = loadJson<Record<string, Record<string, boolean>>>(EXCLUDED_KEY, {});
  const genderOverrides = loadJson<Record<string, '男' | '女'>>(GENDER_KEY, {});
  const excludedNames = new Set(Object.keys(excluded[monthKey] || {}));

  const attendanceOvertimeById = new Map<string, number>();
  {
    const seen = new Map<string, Map<string, number>>();
    for (const r of attendanceRecords) {
      if (typeof r.date !== 'string' || !r.date.startsWith(monthPrefix)) continue;
      let em = seen.get(r.employeeId);
      if (!em) { em = new Map(); seen.set(r.employeeId, em); }
      em.set(r.date, r.overtimeHours || 0);
    }
    for (const [empId, em] of seen) {
      let sum = 0;
      for (const v of em.values()) sum += v || 0;
      attendanceOvertimeById.set(empId, sum);
    }
  }

  const autoPieceDays = collectAutoPieceDays({ year, month, employees, stageRecords, names: args.names });
  const anyPieceDays = collectAutoPieceDays({ year, month, employees, stageRecords, names: args.names, includeOwnStage: true });

  const dutyStore = loadDutyRanges();
  const dutyMonth = dutyStore[`${year}-${month}`] || {};
  const nonPieceMonthKey = `${year}-${String(month).padStart(2, '0')}`;
  const nonPieceSummary = summarizeNonPieceTimed(recordsOfMonth(loadNonPieceTimed(), nonPieceMonthKey));

  const buildParams: IBuildTotalWageParams = {
    year,
    month,
    employees,
    attendanceRecords,
    stageRecords,
    manual: loadManualColumns(),
    modes: modes[monthKey] || {},
    genderOverrides,
    attendanceOvertimeById,
    excludedNames,
    teamLeader: loadTeamLeaderSettings(),
    deptFilter: '',
    positionPrices: args.prices ?? positionPricesForMonth(year, month),
    harvestGroups: args.harvestGroups ?? loadHarvestGroups(),
    phase3Groups: loadPhase3Groups(),
    wageCalcMode: loadWageCalcMode(),
    holidaySettings: loadHolidaySettings(),
    fullAttendanceSettings: loadFullAttendanceSettings(),
    stopDates: loadStopDates(),
    teamLeaderBonus: loadTeamLeaderBonus(),
    perfDeductions: loadPerfDeductions(),
    customColumns: loadWageCustomColumns(),
    customValues: loadWageCustomColValues(),
    autoPieceDays,
    dutyRanges: dutyMonth,
    temporaryLeader: loadTemporaryLeaderSettings(),
    employeePerfSettings: loadEmployeePerfSettings(),
    nonPieceTimed: nonPieceSummary,
    harvestAbSplitEnabled: isHarvestAbSplitEnabled(),
  };

  const { rows: baseRows } = buildTotalWageRows(buildParams);

  // 包月计时核算（复刻总工资页第二遍重算逻辑）
  const settings = loadTimedSettings();
  const configs = loadTimedConfigs();
  const timedMonthKey = padMonthKey(`${year}-${month}`);
  const monthCfg = configs[timedMonthKey] || {};
  for (const [nm, rng] of Object.entries(dutyMonth)) {
    const daysOfTimed = rangeDays(rng.timedFrom, rng.timedTo);
    if (daysOfTimed.length === 0) continue;
    const prev = monthCfg[nm];
    monthCfg[nm] = {
      scope: prev?.scope ?? 'whole',
      dates: prev?.dates ?? [],
      ...prev,
      restoreDates: Array.from(new Set([...(prev?.restoreDates ?? []), ...daysOfTimed])).sort((a, b) => a - b),
    };
  }
  configs[timedMonthKey] = monthCfg;
  const list = computeTimedCalc({
    year,
    month,
    rows: baseRows.map(r => ({ name: r.name, mode: r.mode, employeeId: r.employeeId })),
    employees,
    attendanceRecords,
    settings,
    configs,
    stopDates: buildParams.stopDates as ReturnType<typeof loadStopDates>,
    autoPieceDays,
    pieceDays: anyPieceDays,
  });
  const hourlyRate = Number(settings.hourlyRate) || 0;
  const genderBaseOn = hasGenderBaseConfigured(settings);
  const timedCalc = new Map(
    list
      .filter(r => monthCfg[r.name] !== undefined || (Number(settings.baseSalaries[r.name]) || 0) > 0 || hourlyRate > 0 || genderBaseOn)
      .map(r => [r.name, r]),
  );
  const rows = timedCalc.size === 0 ? baseRows : buildTotalWageRows({ ...buildParams, timedCalc }).rows;

  const pieceAttendDays = new Map<string, number>();
  for (const r of rows) pieceAttendDays.set(r.name, r.pieceAttendDays);

  const nonPieceHours = new Map<string, number>();
  for (const [nm, s] of nonPieceSummary) nonPieceHours.set(nm, s.hours);

  return { pieceAttendDays, nonPieceHours };
}
