/**
 * 「人工成本」（按部门阶段）默认值核算 —— 复用总工资核算结果（2026-11-11 需求）
 *
 * 需求：生产监测-监测看板-「人工成本计算」中，四个阶段的**人工成本默认值** =
 *   选定月的「总工资核算」里，部门为「鹿茸菇生产部：X阶段」的**所有人员总工资之和**
 *   （包含已离职但当月有工资金额的人员）。
 *
 * 实现要点（关键：不引入第二套工资口径）：
 *   1) 完全复用 `buildTotalWageRows`（总工资核算页同一函数、同一入参装配方式），
 *      因此「总工资（元）」列与本函数取的 `row.totalWage` 逐行一致；
 *   2) 装配参数按总工资核算页的顺序读取同一批存储（人工列 / 核算方式 / 排除名单 /
 *      性别覆盖 / 班组长 / 岗位单价 / 节假日 / 满勤 / 停产日 / 绩效 / 自定义列 /
 *      包月计时核算 timedCalc）——任一处缺失都会让金额偏离总表，故逐项对齐；
 *   3) 归口：`productionStageOf(department)` 得到「一阶段/二阶段/三阶段/四阶段」，
 *      仅统计部门以「鹿茸菇生产部」开头的人员（双孢菇不计）；
 *   4) 已离职人员：buildTotalWageRows 的人员范围 = 当月有出勤 ∪ 当月有计件，
 *      只要当月有工时/计件就会生成行且带工资，**不做在职过滤**，满足需求「含离职有工资人员」。
 *
 * 纯函数（除读取本地设置外无副作用），供看板前端 memo 调用。
 */

import {
  loadHarvestGroups,
  positionPricesForMonth,
  loadStagePieceworkRecordsV2,
  loadTeamLeaderSettings,
  loadWageCalcMode,
  type AnyStagePieceworkRecord,
} from '@/data/stagePiecework';
import { loadPhase3Groups } from '@/data/stagePhase3Groups';
import type { IAttendanceRecord, IEmployee } from '@/data/personnel';
import { getUserScopedKey } from '@/services/userScopedStorage';
import {
  PRODUCTION_STAGES,
  loadFullAttendanceSettings,
  loadHolidaySettings,
  loadStopDates,
  loadTeamLeaderBonus,
  productionStageOf,
} from '@/services/performanceSettings';
import { loadPerfDeductions } from '@/services/perfDeduction';
import { loadTemporaryLeaderSettings } from '@/services/temporaryLeader';
import { loadWageCustomColValues, loadWageCustomColumns } from '@/services/totalWageCustomColumns';
import { loadStagePieceworkNames } from '@/services/stagePieceworkNames';
import { buildTotalWageRows, type CalcMode } from './totalWageCalc';
import { collectAutoPieceDays } from './autoPieceDays';
import {
  computeTimedCalc,
  hasGenderBaseConfigured,
  loadTimedConfigs,
  loadTimedSettings,
  padMonthKey,
} from './timedCalc';
import { loadManualColumns } from './manualColumns';

/** 阶段名（与 performanceSettings.PRODUCTION_STAGES 同源） */
export type ProductionStageName = (typeof PRODUCTION_STAGES)[number];

/** 单阶段人工成本 */
export interface IStageLaborItem {
  /** 阶段名：一阶段 / 二阶段 / 三阶段 / 四阶段 */
  stage: ProductionStageName;
  /** 该阶段所有人员「总工资」之和（元，2 位小数） */
  amount: number;
  /** 该阶段参与核算的人数（当月有出勤或计件） */
  personCount: number;
}

/** 核算结果 */
export interface IStageLaborCostResult {
  /** 固定四项（一~四阶段），无数据的阶段为 0 */
  items: IStageLaborItem[];
  /** 四阶段合计（元） */
  total: number;
  /** 参与核算的鹿茸菇生产部总人数 */
  personCount: number;
}

/** 读取 JSON 对象型设置（与总工资核算页 loadJson 同口径：{...fallback, ...parsed}） */
function loadJsonObject<T extends Record<string, unknown>>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(getUserScopedKey(key));
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as T) };
  } catch {
    return fallback;
  }
}

/** 保留 2 位小数 */
function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

/** 部门是否属于鹿茸菇生产部（含「鹿茸菇生产部：X阶段」子部门写法） */
function isLrDepartment(department: string | undefined): boolean {
  return (department || '').trim().startsWith('鹿茸菇生产部');
}

/**
 * 按部门阶段汇总「总工资」。
 *
 * @param p.employees 人员档案；p.attendanceRecords 智能考勤；p.stageRecords 阶段计件全量记录
 *   （未传则从本地读取，便于调用方复用快照）
 */
export function calcStageLaborCostByDept(p: {
  year: number;
  month: number;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  stageRecords?: AnyStagePieceworkRecord[];
}): IStageLaborCostResult {
  const { year, month, employees, attendanceRecords } = p;
  const stageRecords = p.stageRecords ?? loadStagePieceworkRecordsV2(loadHarvestGroups());
  const monthKey = `${year}-${month}`;

  // ===== 与总工资核算页同源读取各项设置 =====
  const modes = loadJsonObject<Record<string, Record<string, CalcMode>>>('total_wage_calc_modes', {});
  const excluded = loadJsonObject<Record<string, Record<string, boolean>>>('total_wage_excluded', {});
  const genderOverrides = loadJsonObject<Record<string, '男' | '女'>>('total_wage_gender_overrides', {});
  const manual = loadManualColumns();
  const excludedNames = new Set(Object.keys(excluded[monthKey] || {}));
  const stageNames = loadStagePieceworkNames();

  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;

  // 智能考勤按「人员 + 日期」去重后，选定月各人加班小时合计（按 employeeId）
  const seen = new Map<string, Map<string, number>>();
  for (const r of attendanceRecords) {
    if (typeof r.date !== 'string' || !r.date.startsWith(monthPrefix)) continue;
    let em = seen.get(r.employeeId);
    if (!em) { em = new Map(); seen.set(r.employeeId, em); }
    em.set(r.date, r.overtimeHours || 0);
  }
  const attendanceOvertimeById = new Map<string, number>();
  for (const [empId, em] of seen) {
    let sum = 0;
    for (const v of em.values()) sum += v || 0;
    attendanceOvertimeById.set(empId, sum);
  }

  const holidaySettings = loadHolidaySettings();
  const fullAttendanceSettings = loadFullAttendanceSettings();
  const stopDates = loadStopDates();
  const teamLeaderBonus = loadTeamLeaderBonus();
  const perfDeductions = loadPerfDeductions();
  const customColumns = loadWageCustomColumns();
  const customValues = loadWageCustomColValues();

  // 自动采集：其他阶段计件日 / 任意阶段计件日（停产日判定）
  const autoPieceDays = collectAutoPieceDays({ year, month, employees, stageRecords, names: stageNames });
  const anyPieceDays = collectAutoPieceDays({
    year, month, employees, stageRecords, names: stageNames, includeOwnStage: true,
  });

  const buildParams = {
    year,
    month,
    employees,
    attendanceRecords,
    stageRecords,
    manual,
    modes: modes[monthKey] || {},
    genderOverrides,
    attendanceOvertimeById,
    excludedNames,
    teamLeader: loadTeamLeaderSettings(),
    // 2026-12-07：临时班/组长任职
    temporaryLeader: loadTemporaryLeaderSettings(),
    deptFilter: '',
    positionPrices: positionPricesForMonth(year, month),
    harvestGroups: loadHarvestGroups(),
    phase3Groups: loadPhase3Groups(),
    wageCalcMode: loadWageCalcMode(),
    holidaySettings,
    fullAttendanceSettings,
    stopDates,
    teamLeaderBonus,
    perfDeductions,
    customColumns,
    customValues,
    autoPieceDays,
  };

  const { rows: baseRows } = buildTotalWageRows(buildParams);

  // 包月计时核算（与总工资核算页同一接管条件：本人月度设定 / 底薪 / 计时单价 / 性别底薪）
  const timedSettings = loadTimedSettings();
  const timedConfigs = loadTimedConfigs();
  // 包月计时配置按月键已统一补零（YYYY-MM）
  const monthCfg = timedConfigs[padMonthKey(monthKey)] || {};
  const timedList = computeTimedCalc({
    year,
    month,
    rows: baseRows.map((r) => ({ name: r.name, mode: r.mode, employeeId: r.employeeId })),
    employees,
    attendanceRecords,
    settings: timedSettings,
    configs: timedConfigs,
    stopDates,
    autoPieceDays,
    pieceDays: anyPieceDays,
  });
  const hourlyRate = Number(timedSettings.hourlyRate) || 0;
  const genderBaseOn = hasGenderBaseConfigured(timedSettings);
  const timedCalc = new Map(
    timedList
      .filter((r) => monthCfg[r.name] !== undefined
        || (Number(timedSettings.baseSalaries[r.name]) || 0) > 0
        || hourlyRate > 0
        || genderBaseOn)
      .map((r) => [r.name, r]),
  );

  const rows = timedCalc.size === 0
    ? baseRows
    : buildTotalWageRows({ ...buildParams, timedCalc }).rows;

  // ===== 归口到四阶段并求和 =====
  const amountByStage = new Map<string, number>();
  const countByStage = new Map<string, number>();
  for (const stage of PRODUCTION_STAGES) {
    amountByStage.set(stage, 0);
    countByStage.set(stage, 0);
  }

  let total = 0;
  let personCount = 0;
  for (const row of rows) {
    const dept = row.department ?? '';
    if (!isLrDepartment(dept)) continue;
    const stage = productionStageOf(dept);
    if (!amountByStage.has(stage)) continue;
    const wage = Number.isFinite(row.totalWage) ? row.totalWage : 0;
    amountByStage.set(stage, (amountByStage.get(stage) || 0) + wage);
    countByStage.set(stage, (countByStage.get(stage) || 0) + 1);
    total += wage;
    personCount += 1;
  }

  return {
    items: PRODUCTION_STAGES.map((stage) => ({
      stage,
      amount: round2(amountByStage.get(stage) || 0),
      personCount: countByStage.get(stage) || 0,
    })),
    total: round2(total),
    personCount,
  };
}
