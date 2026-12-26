// QA 交叉验证入口：聚合本轮 A/B 两条线的真实 TS 实现，供 esbuild 打成 CJS 后由 Node 驱动。
// 只 re-export 纯函数/常量，不修改任何业务源码。
export {
  buildStageDayAdditions,
  resolveStageDayDefaultQuantity,
  hasStageDayRecords,
} from '@/services/stageDayGeneration';

export {
  recalcHarvestWages,
  ensureFreshPackBuiltinPosition,
  loadPositionPrices,
  savePositionPrices,
  loadTeamLeaderSettings,
  saveTeamLeaderSettings,
  STAGE_TEAM_LEADER_KEY,
  DEFAULT_TEAM_LEADER_COEFFICIENT,
  FRESH_PACK_BUILTIN_MOVE_POSITION,
  calcFrontRowWage,
  calcDailyWage,
  calcHardShareWage,
  isHardSharePosition,
  loadDefaultQuantities,
  saveDefaultQuantities,
  makeDefaultQuantityKey,
  getInheritedPhase2Default,
  DEFAULT_POSITION_PRICES,
  STAGE_POSITION_PRICES_KEY,
} from '@/data/stagePiecework';

export {
  isEmployeeActiveOn,
  isEmployeePresentOn,
  NOT_PRESENT_STATUSES,
} from '@/data/personnel';

export {
  buildTotalWageRows,
  calcTeamLeaderMonthlyWage,
  genderFromIdCard,
} from '@/pages/TotalWagePage/totalWageCalc';

export {
  TOTAL_WAGE_COLUMNS,
  COLUMN_GROUP_LABELS,
  CALC_MODE_LABEL,
  loadColumnConfig,
  saveColumnConfig,
  resetColumnConfig,
  DEFAULT_COLUMN_CONFIG,
  NON_HIDEABLE_IDS,
  COLUMN_CONFIG_KEY,
  formatMoney,
  formatFloat1,
  formatInt,
} from '@/pages/TotalWagePage/wageColumns';

export {
  loadManualColumns,
  saveManualColumn,
  setManualValue,
  getManualValue,
  MANUAL_COLUMN_KEYS,
  MANUAL_COLUMN_IDS,
} from '@/pages/TotalWagePage/manualColumns';

export {
  buildExportMatrix,
  parseImportMatrix,
  createColMatch,
  normalizeHeader,
} from '@/pages/TotalWagePage/totalWageIO';

export {
  mergeBusinessPayload,
  mergeKeyedMapsLocalFirst,
  mergeRecordArraysLocalFirst,
} from '@/services/dataMerge';
