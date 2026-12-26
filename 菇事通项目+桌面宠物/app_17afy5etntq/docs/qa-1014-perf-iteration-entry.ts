// QA 交叉验证入口（由 qa-1014-perf-iteration-verify.cjs 自动生成/覆盖）
export {
  calcHolidayBonus,
  calcFullAttendance,
  hasHolidayConfig,
  hasFullAttendanceConfig,
  holidayDaySet,
  productionStageOf,
  FULL_ATTENDANCE_DEFAULT_BASE,
  FULL_ATTENDANCE_DEDUCT_PER_TIME,
  FULL_ATTENDANCE_MAX_VIOLATIONS,
  VIOLATION_STATUSES,
} from '../src/services/performanceSettings';

export {
  parseDeductionLine,
  parseDeductionText,
  applyParsedDeductions,
  getPerfDeduction,
  deductionMemoContent,
} from '../src/services/perfDeduction';

export {
  sumIncludedCustomColumns,
  getWageCustomValue,
  setWageCustomValue,
} from '../src/services/totalWageCustomColumns';

export { calcLeaderWageMonthly } from '../src/services/teamLeaderWage';

export {
  TEAM_LEADER_CHANGED_EVENT,
  DEFAULT_GROUP_LEADER_COEFFICIENT,
} from '../src/data/stagePiecework';
