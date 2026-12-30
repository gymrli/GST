/**
 * 总工资核算页：纯聚合逻辑（2026-10-04 增量）
 *
 * 设计要点：
 *   - **单遍建 Map**：计件（工资/产量）、移库、部门日聚合、考勤（人+日去重）一次遍历建索引，
 *     禁止逐行重复扫描月份记录（避免 O(N×30)）。
 *   - **人员范围** = 选定月「有出勤 ∪ 有计件」，再按部门筛选、剔除已删除（排除）人员。
 *   - **除零保护**：一切除法先判分母 > 0，否则返回 0。
 *   - **移库**复用既有「硬共享产量」机制（unit='架'）：个人移库产量 = 当日总量 ÷ 当日该岗位出勤人数；
 *     移库金额 = Σ 每日 dailyWage。
 *   - **本月计件总产量** = 全部阶段当月 quantity 合计（无单位），**不含移库**；
 *     **例外**：「切根分选工」按「累计每日个人产量之和」计（共享产量按当日人数均分，用户 2026-10-14 定案）。
 *   - **计件工资** = 阶段计件当月 dailyWage 合计，**不含移库**（避免与「移库金额」列重复计数）。
 *   - **节假日绩效 / 满勤绩效**（2026-10-14 增量）：该月存在绩效设置配置时用自动值，否则回退历史手工录入值；
 *     满勤绩效 2026-10-21 起**只在选定月最后一天起结算显示**（未到月末一律 0.00），且不可手动修改。
 *   - **班组长**（2026-10-14 新口径）= 班长工资 + 小组长工资；
 *     单个角色日工资 = 本人所属部门当日计件员工平均日工资（不含本人）× 系数，前提为本人当日出勤/半天。
 *     2026-10-21：该金额**并入「计件工资（元）」**，不再单独成列。
 *   - **班长绩效（元）**（2026-10-21 新增列）= 绩效总金额 ÷ 当月总天数 × 本人当月出勤天数。
 *   - **计件绩效（元）**（2026-10-21 改口径）= 本人当月总出勤天数 × 本人主岗位的计件绩效（元/人·天）。
 *   - **绩效考核扣除**（2026-10-14 增量）：从「鹿茸菇合计工资」中减扣。
 *   - **自定义列**：默认只展示；勾选「计入合计」的列值计入鹿茸菇合计工资。
 *   - **鹿茸菇合计工资** = 移库金额 + 班长绩效 + 满勤绩效 + 计件绩效 + 节假日绩效 + 计件工资（含班组长金额）
 *                        + 鹿茸菇出勤 + 鹿茸菇计时 + 自定义列（计入合计） − 绩效考核扣除
 *   - **总工资** = 鹿茸菇合计工资 + 借调出勤（元）
 *   - **单小时金额** = 鹿茸菇计件工资（「计件工资（元）」列，不含移库/绩效/出勤/计时/自定义）÷ 合计出勤（小时）；
 *     合计出勤 = 计件出勤（天）× 8 + 出勤超时（小时）（2026-10-29 改口径：分子原为「鹿茸菇合计工资」）
 *   - **置灰规则**：核算方式 ∈ {计时, 包月} → 出勤信息栏 4 列值 = 0 且 grayAttendInfo = true。
 *   - **核算方式口径**（2026-10-22）：计件 = 只算计件（计时/出勤为 0）；混合 = 计件 + 包月计时；
 *     包月/计时 = 只算包月计时（计件产量/工资为 0）。其他阶段有计件产量 → 自动按混合核算。
 */

import type {
  AnyStagePieceworkRecord,
  IStagePieceworkRecord,
  IHarvestRecord,
  ITeamLeaderSettings,
  PieceworkUnit,
  StagePositionPrices,
  WageCalcMode,
} from '@/data/stagePiecework';
import { convertQuantity } from '@/data/stagePiecework';
import { isHarvestRecord, isHardSharePosition, isMultiHeadcountPosition, getPositionPerfBonus, isSamePositionCore, employeePerfDailyOf } from '@/data/stagePiecework';
import type { IEmployeePerfSetting } from '@/data/stagePiecework';
import { collectIndividualQtyKeys, makeQtyShareKey } from '@/data/stagePiecework';
import {
  isRecordExcludedFromLeaderAvg,
  isRecordExcludedFromPieceWage,
  isPhase3GroupPositionDisabled,
  isPhase3SharedPosition,
  leaderCoefficientOf,
  roleIncludesDownMachineAvg,
} from '@/data/stagePiecework';
import type { IPhase3Group } from '@/data/stagePhase3Groups';
import { DEFAULT_POSITION_PRICES } from '@/data/stagePiecework';
import {
  calcHarvestGroupWageDetail,
  getHarvestPackPiecePrice,
  HARVEST_MAIN_POSITION,
  type IHarvestGroup,
  type IHarvestPositionDetail,
} from '@/data/stagePiecework';
import type { IEmployee, IAttendanceRecord } from '@/data/personnel';
import type { ITimedCalcResult } from './timedCalc';
import { NON_PIECE_TIMED_RATE, effectiveNonPieceHours, type INonPieceTimedSummary } from './nonPieceTimed';
import { ATTENDANCE_DAY_WEIGHT } from '@/services/performanceCalc';
import { calcLeaderWageMonthly, getStageRecordsOfMonth } from '@/services/teamLeaderWage';
import {
  calcHarvestAbLeaderWageMonthly,
  harvestAbLeaderGroupOfEmployee,
} from '@/services/harvestAbSplit';
import { buildLeaderBaseExclusions } from '@/services/leaderBaseExclusions';
import { leaderPoolOf, leaderRecordFilterOf, STAGE_KEY_OF_STAGE_LABEL } from '@/services/teamLeaderWage';
import { dayDutyOf, inRange, type IDutyRange } from '@/services/dutyRanges';
import type { ITemporaryLeaderSettings } from '@/services/temporaryLeader';
import {
  temporaryLeaderDayMap,
  temporaryLeaderIncludesDownMachineAvg,
  temporaryPieceConflictDays,
} from '@/services/temporaryLeader';
import { resolveLeaderRoleConflicts } from '@/services/leaderRoleResolve';
import {
  calcHolidayBonus,
  calcFullAttendance,
  calcTeamLeaderBonus,
  daysInMonth,
  hasHolidayConfig,
  hasFullAttendanceConfig,
  hasTeamLeaderBonusConfig,
  isFullAttendanceSettled,
  productionStageOf,
  type HolidaySettingsStore,
  type FullAttendanceSettingsStore,
  type ProductionStopStore,
  type TeamLeaderBonusStore,
} from '@/services/performanceSettings';
import { type PerfDeductionStore, getPerfDeduction } from '@/services/perfDeduction';
import {
  type IWageCustomColumn,
  type WageCustomValueStore,
  activeWageCustomColumns,
  getWageCustomValue,
  sumIncludedCustomColumns,
} from '@/services/totalWageCustomColumns';
import {
  type ManualColumnStore,
  type ManualColumnId,
  getManualValue,
} from './manualColumns';
import { isAbsentEmployee } from '@/services/absenceRule';
import { hasPieceOutput } from '@/pages/TotalWagePage/autoPieceDays';
import { calcNoOutputTimed, emptyNoOutputTimed } from '@/services/noOutputTimed';

/** 核算方式 */
export type CalcMode = 'time' | 'piece' | 'mixed' | 'monthly';

/** 移库转运岗位名（与 stagePiecework.FRESH_PACK_BUILTIN_MOVE_POSITION 一致） */
const MOVE_POSITION = '移库转运';

/** 按「累计每日个人产量之和」计本月计件总产量的岗位（用户 2026-10-14 定案） */
const PERSONAL_QTY_POSITION = '切根分选工';

/** 一行总工资核算数据（27 列取值来源） */
export interface TotalWageRow {
  seq: number;
  name: string;
  /** 人员档案 id（2026-10-25：包月计时核算按 id 精确匹配考勤，避免同名串行） */
  employeeId: string;
  position: string;
  gender: '男' | '女' | '';
  department: string;
  /** 在职状态（2026-10-23：脱岗日期为真实日期 → 脱岗） */
  employmentStatus: '在职' | '离职' | '脱岗';
  autoMode: CalcMode;
  mode: CalcMode;
  /** 计件出勤（天） */
  pieceAttendDays: number;
  /** 出勤超时（小时） */
  overtimeHours: number;
  /** 合计出勤（小时）= 计件出勤（天）× 8 + 出勤超时（小时） */
  totalAttendHours: number;
  /** 单小时金额（元） */
  hourlyRate: number;
  /** 移库产量（架） */
  moveQuantity: number;
  /** 移库金额（元） */
  moveWage: number;
  /**
   * 原「班组长（元）」金额 = 班长 + 小组长（系数算法）。
   * 2026-10-21 起**不再单独成列**，金额已并入 `pieceWage`（计件工资）。
   */
  teamLeaderWage: number;
  /**
   * 班长绩效（元，2026-10-21 新增列）= 绩效总金额 ÷ 当月总天数 × 本人当月出勤天数。
   * 来源：绩效设置「④ 班长绩效设置」（每人一组，最多 10 组）。
   */
  teamLeaderBonus: number;
  fullAttendanceBonus: number;
  pieceBonus: number;
  holidayBonus: number;
  /** 绩效考核扣除（元，正数；从鹿茸菇合计工资中减扣） */
  perfDeduction: number;
  /**
   * 本月绩效合计（元，2026-12-21 新增只读汇总列）
   * = 管理绩效 + 满勤绩效 + 计件绩效 + 节假日绩效 − 绩效考核扣除
   * （所有绩效列之和，不含「绩效考核扣除」列本身，再减该列）
   */
  monthlyPerfTotal: number;
  /** 自定义列取值（colId(不含前缀) → 数值） */
  customValues: Record<string, number>;
  /** 本月计件总产量（无单位） */
  monthlyPieceQty: number;
  /** 计件工资（元） */
  pieceWage: number;
  /**
   * 鲜菇采收各岗位个人产量（2026-10-19）：key = 岗位名
   * 来源 = 记录上的 positionDetail.qty（个人分摊产量）
   */
  positionQty: Record<string, number>;
  /**
   * 计入「合计」的岗位产量（2026-12-03）：同一阶段同一天同一岗位只算一份
   *
   * 行上 `positionQty` 显示原值（5 人各 59208），本字段用于合计行去重
   * （各人累计 59208 ÷ 5，合计回到 59208/天）。
   */
  positionQtyDedup?: Record<string, number>;
  /** 鲜菇采收各岗位个人金额（2026-10-19）：key = 岗位名 */
  positionWage: Record<string, number>;
  lingguTimedDays: number;
  lingguTimedHours: number;
  lingguAttendPay: number;
  lingguTimedPay: number;
  /**
   * 无产量出勤日的计时天数（2026-12-15 需求 3）
   *
   * 当日出勤但当天没有任何产量、也没有其它计薪来源（计件 / 班组长系数 / 借调 / 强制设定 / 包月计时）
   * 时，改按 **13 元/小时** 计薪（出勤 1 天 = 8 小时，半天 = 4 小时）。
   */
  noOutputTimedDays: number;
  /** 无产量出勤日的计时小时 */
  noOutputTimedHours: number;
  /** 无产量出勤日的计时金额（元） */
  noOutputTimedPay: number;
  /** 无产量出勤日的逐日明细（日号 → 小时 / 金额），供导出明细使用 */
  noOutputTimedDetail: Array<{ day: number; hours: number; amount: number }>;
  /**
   * 2026-12-30：被按日剔除的非计件计时日号（包月已覆盖且当日无计件的日期）
   *
   * 口径与工资计算完全一致（当日有计件的日期不剔除）；
   * 供「非计件计时录入」面板提示与导出的「非计件计时记录表」共用。
   */
  nonPieceSkippedDays: number[];
  shuangbaoAttendDays: number;
  shuangbaoAttendPay: number;
  /** 鹿茸菇合计工资（元） */
  lingguTotalWage: number;
  /** 总工资（元） */
  totalWage: number;
  /** 出勤信息栏 4 列置灰（核算方式 = 计时/包月） */
  grayAttendInfo: boolean;
  /** 自动采集到的「其他阶段计件日」天数（2026-10-22，0 = 未触发自动混合） */
  autoPieceDays: number;
}

/** 构建入参 */
export interface IBuildTotalWageParams {
  year: number;
  month: number;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  stageRecords: AnyStagePieceworkRecord[];
  manual: ManualColumnStore;
  /** 当月单人核算方式覆盖：{ [姓名]: CalcMode } */
  modes: Record<string, CalcMode>;
  /** 性别手动强制设定（按姓名全局生效） */
  genderOverrides: Record<string, '男' | '女'>;
  /** 复用现有派生：选定月各人加班小时合计（按 employeeId） */
  attendanceOvertimeById: Map<string, number>;
  /** 当月已删除（排除）人员姓名集合 */
  excludedNames: Set<string>;
  /** 班/组长设置（班长 + 小组长两套名单两系数） */
  teamLeader: ITeamLeaderSettings;
  /** 部门筛选（'' = 全部） */
  deptFilter: string;
  /** 岗位单价配置（判定共享产量岗位用；可选，缺省按内置默认） */
  positionPrices?: StagePositionPrices;
  /** 鲜菇采收组别配置（岗位显示设置，2026-10-19 新增；可选） */
  harvestGroups?: IHarvestGroup[];
  /** 第三阶段搔菌小组配置（2026-10-25：岗位设置 + ①不参与平均值 ②不参与本人计件工资） */
  phase3Groups?: IPhase3Group[];
  /** 当前核算方式（人员固定单价 / 岗位固定单价；影响一岗多人岗位是否按共享产量均分） */
  wageCalcMode?: WageCalcMode;
  /** 节假日绩效设置（按月） */
  holidaySettings?: HolidaySettingsStore;
  /** 满勤设置（按月） */
  fullAttendanceSettings?: FullAttendanceSettingsStore;
  /** 集体停产日期（按月、按阶段） */
  stopDates?: ProductionStopStore;
  /** 班长绩效设置（按月；2026-10-21 新增） */
  teamLeaderBonus?: TeamLeaderBonusStore;
  /** 绩效考核扣除记录（按月、按姓名） */
  perfDeductions?: PerfDeductionStore;
  /** 总工资核算自定义列定义 */
  customColumns?: IWageCustomColumn[];
  /** 自定义列数值表 */
  customValues?: WageCustomValueStore;
  /**
   * 包月计时核算结果（2026-10-19 需求 3.6；按姓名索引）
   *
   * 命中的人员，鹿茸菇四项数据（计时出勤天/计时小时/出勤元/计时元）直接取本表，
   * 不再读人工列——本页只读，修改统一在「包月计时核算」页进行。
   */
  timedCalc?: Map<string, ITimedCalcResult>;
  /**
   * 自动采集：其他阶段计件日（姓名 → 日号集合；2026-10-22 新增）
   *
   * 命中的人员：当日出勤/加班不计入包月计时，核算方式自动按「混合」处理，
   * 计件出勤天数与超时小时改按「计件日」统计。
   */
  autoPieceDays?: Map<string, Set<number>>;
  /**
   * 人员薪资强制设定（2026-11-22）：{ [姓名]: { timedFrom/To, leaderFrom/To } }
   *
   * 命中设定的人：
   *   - 计时日的计件记录不计入本表（当天改按包月计时核算）；
   *   - 班组长日的计件记录不计入，改按「当日计件平均工资 × 小组长系数」计；
   *   - 计件绩效天数只统计「计件日 + 班组长日」，计时日不再计计件绩效。
   */
  dutyRanges?: Record<string, IDutyRange>;
  /**
   * 临时班/组长任职（2026-12-07 新增）
   *
   * 临时任职期间、本人出勤的日期：
   *   - 当日工资 = 临时部门（四阶段之一）当日计件人均 × 个人系数；
   *   - 本人当日计件记录不计入计件工资（避免重复计酬）；
   *   - 与原「固定班/组长名单」「逐人班组长日期」并存，冲突由保存前拦截。
   */
  temporaryLeader?: ITemporaryLeaderSettings;
  /**
   * 员工绩效设置（2026-11-27 新增）
   *
   * 姓名 + 每日绩效金额；命中的人计件绩效按「每日金额 × 全天出勤天数」计算，
   * 完全替代岗位计件绩效（未命中的人仍走原岗位口径）。
   */
  employeePerfSettings?: IEmployeePerfSetting[];
  /**
   * 鲜菇采收 A/B 分组制度开关（2026-12-17 新增，默认 false）
   *
   * `true` = 档案部门属于「四阶段-A组 / 四阶段-B组」且岗位含「分拣班长」的人，
   *          第 14 列改为「本组员工每日平均工资 × 系数之和」（详见 services/harvestAbSplit.ts）；
   * `false` / 不传 = 完全维持原口径（三阶段、主管、四阶段普通班组长都不受影响）。
   */
  harvestAbSplitEnabled?: boolean;
  /**
   * 非计件计时录入汇总（2026-12-05 新增；按姓名索引）
   *
   * 绩效考核页签录入的「姓名 / 日期 / 小时 / 备注」，小时叠加到「鹿茸菇计时（小时）」，
   * 按 13 元/小时计入「鹿茸菇计时（元）」；完整记录由录入端写任务备忘录。
   */
  nonPieceTimed?: Map<string, INonPieceTimedSummary>;
}

/** 合计行数据 */
export interface TotalWageTotals {
  rowCount: number;
  /** 各数值列合计（比率列由页面用口径公式覆盖） */
  sumByColumn: Partial<Record<string, number>>;
  lingguTotalWageSum: number;
  /** 鹿茸菇计件工资合计（= 「计件工资（元）」列合计，单小时金额的分子） */
  pieceWageSum: number;
  totalAttendHoursSum: number;
  /** 单小时金额合计 = 总鹿茸菇计件工资 ÷ 总合计出勤（分母 0 → 0；2026-10-29 改分子口径） */
  hourlyRateTotal: number;
}

/** 按身份证号推算性别（第 17 位：奇=男、偶=女）；无有效身份证号返回 '' */
export function genderFromIdCard(idCard: string | undefined): '男' | '女' | '' {
  const s = (idCard ?? '').replace(/\s/g, '');
  if (s.length < 17) return '';
  const digits = s.slice(0, 17);
  if (!/^\d{17}$/.test(digits)) return '';
  return Number(digits[16]) % 2 === 1 ? '男' : '女';
}

/** 数字安全化（非有限数归 0） */
function n(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 四舍五入到 2 位 */
function r2(v: number): number {
  return Number(n(v).toFixed(2));
}

/** 四舍五入到 1 位 */
function r1(v: number): number {
  return Number(n(v).toFixed(1));
}

/** Map<string, number> → 取整后的普通对象（undefined → {}） */
function mapToRounded(m: Map<string, number> | undefined, digits: 1 | 2): Record<string, number> {
  if (!m) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of m) out[k] = Number(n(v).toFixed(digits));
  return out;
}

/** 脱岗人员需清零的数值字段（2026-10-23：脱岗日期为真实日期 → 工资核算所有数据为 0） */
const ABSENT_ZERO_FIELDS: Array<keyof TotalWageRow> = [
  'pieceAttendDays', 'overtimeHours', 'totalAttendHours', 'hourlyRate',
  'moveQuantity', 'moveWage', 'teamLeaderWage', 'teamLeaderBonus',
  'fullAttendanceBonus', 'pieceBonus', 'holidayBonus', 'perfDeduction', 'monthlyPerfTotal',
  'monthlyPieceQty', 'pieceWage', 'lingguTimedDays', 'lingguTimedHours',
  'lingguAttendPay', 'lingguTimedPay', 'shuangbaoAttendDays', 'shuangbaoAttendPay',
  'noOutputTimedDays', 'noOutputTimedHours', 'noOutputTimedPay',
  'lingguTotalWage', 'totalWage', 'autoPieceDays',
];

/** 脱岗行清零（保留姓名/部门/核算方式等基础信息，便于核对） */
export function zeroAbsentWageRow(row: TotalWageRow): void {
  for (const key of ABSENT_ZERO_FIELDS) {
    (row as unknown as Record<string, unknown>)[key as string] = 0;
  }
  for (const bag of [row.customValues, row.positionQty, row.positionWage]) {
    for (const k of Object.keys(bag)) bag[k] = 0;
  }
  // 2026-12-15 需求 3：无产量出勤明细一并清空
  row.noOutputTimedDetail = [];
  row.nonPieceSkippedDays = [];
  row.grayAttendInfo = true;
}

/**
 * 第 14 列纯函数：班组长月度补贴（2026-10-14 新口径）
 *
 * 口径（用户 2026-10-14 定案）：
 *   单个角色（班长 / 小组长）月工资 = Σ(每个「本人当日出勤/半天」的日子：
 *       本人所属部门当日计件员工平均日工资（不含本人）) × 系数
 *   - 部门 = 本人所在部门（不看页面部门筛选）；
 *   - 前提：本人当日考勤为 出勤(full) / 半天(half)，否则当日为 0；
 *   - 除零保护：当日该部门无计件员工 → 该日贡献 0。
 *
 * 实现落在纯函数模块 `services/teamLeaderWage.ts`，与「月度计件预览总表-班组长行」共用。
 */
/**
 * 月度考勤索引缓存（2026-12-19 性能优化）
 * 总工资核算里带「计时」设置时会连续算两遍，考勤记录上万条，按月建索引后第二遍直接复用。
 * 口径与原实现一致：同一人同一天多条以最后一条为准。
 */
const monthAttendanceByEmpCache = new WeakMap<
  IAttendanceRecord[],
  Map<string, Map<string, Map<string, { status: IAttendanceRecord['status']; overtimeHours: number }>>>
>();
function getMonthAttendanceByEmp(
  records: IAttendanceRecord[],
  monthPrefix: string,
): Map<string, Map<string, { status: IAttendanceRecord['status']; overtimeHours: number }>> {
  let byMonth = monthAttendanceByEmpCache.get(records);
  if (!byMonth) { byMonth = new Map(); monthAttendanceByEmpCache.set(records, byMonth); }
  let result = byMonth.get(monthPrefix);
  if (!result) {
    result = new Map();
    for (const a of records) {
      if (typeof a.date !== 'string' || !a.date.startsWith(monthPrefix)) continue;
      let em = result.get(a.employeeId);
      if (!em) { em = new Map(); result.set(a.employeeId, em); }
      em.set(a.date, { status: a.status, overtimeHours: a.overtimeHours || 0 });
    }
    byMonth.set(monthPrefix, result);
  }
  return result;
}

export function calcTeamLeaderMonthlyWage(args: {
  leaderName: string;
  department: string;
  year: number;
  month: number;
  stageRecords: AnyStagePieceworkRecord[];
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  coefficient: number;
  /** 2026-10-24：①不参与平均值的记录判定 */
  isExcludedFromAvg?: (record: AnyStagePieceworkRecord) => boolean;
  /** 2026-11-14：取样范围（采收 = 采收+下架机；其它阶段 = 本阶段） */
  recordFilter?: (record: AnyStagePieceworkRecord) => boolean;
  /** 2026-11-22：分池规则（采收 = 采收池 + 下架机池各自求人均再平均） */
  poolOf?: (record: AnyStagePieceworkRecord) => string;
  /** 2026-12-09：按记录所在阶段归属（跨部门计件进「干活部门」基数） */
  recordStageOnly?: boolean;
}): number {
  return calcLeaderWageMonthly(args).total;
}

/** 构建总工资核算行（单遍建 Map 聚合） */
export function buildTotalWageRows(p: IBuildTotalWageParams): {
  rows: TotalWageRow[];
  missingIdCardNames: string[];
  totals: TotalWageTotals;
} {
  const {
    year, month, employees, attendanceRecords, stageRecords, manual, modes, genderOverrides,
    attendanceOvertimeById, excludedNames, teamLeader, deptFilter,
    positionPrices, harvestGroups, phase3Groups, wageCalcMode, holidaySettings, fullAttendanceSettings, stopDates,
    teamLeaderBonus: teamLeaderBonusStore,
    perfDeductions, customColumns, customValues, timedCalc, autoPieceDays, dutyRanges,
    employeePerfSettings, nonPieceTimed, temporaryLeader, harvestAbSplitEnabled,
  } = p;
  const monthKey = `${year}-${month}`;
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  /** 当月总天数（班长绩效 ÷ 分母）；当月已走完才结算满勤 */
  const monthDays = daysInMonth(year, month);
  const fullAttSettled = isFullAttendanceSettled(year, month);
  /** 岗位单价配置（计件绩效取值用；缺省用内置默认） */
  const prices = positionPrices ?? DEFAULT_POSITION_PRICES;
  const allPricePositions = Object.values(prices).filter(Array.isArray).flat();
  /** 本月计件记录（按月缓存，避免下方多轮核算反复全表筛选） */
  const monthStageRecords = getStageRecordsOfMonth(stageRecords, year, month);
  /**
   * 2026-10-24 用户需求：岗位/后段组别勾选的「不参与工资核算」两项
   *   ① excludeLeaderAvg → 不计入班组长每日平均值（分子与分母都排除）
   *   ② excludePieceWage → 本人计件工资恒为 0（产量照常记录与展示）
   */
  // 同一条记录在一次核算里会被班组长基数、人员循环反复判定，按记录引用缓存结果
  const excludedFromAvgCache = new WeakMap<AnyStagePieceworkRecord, boolean>();
  const excludedFromAvg = (r: AnyStagePieceworkRecord): boolean => {
    let v = excludedFromAvgCache.get(r);
    if (v === undefined) {
      v = isRecordExcludedFromLeaderAvg(r, prices, harvestGroups, phase3Groups);
      excludedFromAvgCache.set(r, v);
    }
    return v;
  };
  const excludedFromPieceWageCache = new WeakMap<AnyStagePieceworkRecord, boolean>();
  const excludedFromPieceWage = (r: AnyStagePieceworkRecord): boolean => {
    let v = excludedFromPieceWageCache.get(r);
    if (v === undefined) {
      v = isRecordExcludedFromPieceWage(r, prices, harvestGroups, phase3Groups)
        // 2026-10-25：第三阶段小组「岗位设置」未勾选的岗位 → 不参与计件核算
        || isPhase3GroupPositionDisabled(r, phase3Groups);
      excludedFromPieceWageCache.set(r, v);
    }
    return v;
  };
  /** 本月班长绩效组 */
  const bonusGroups = teamLeaderBonusStore?.[monthKey];
  /**
   * 2026-11-24：一人只能担任一个角色。
   *
   * 历史数据里若某人同时进了「班长」和「小组长」两个名单，旧实现在这里会
   * `teamLeaderWage = 班长金额 + 小组长金额` **叠加两份**（用户报「金额偏大」）。
   * 统一先归一（档案岗位含「班长」→ 保留班长，否则保留小组长），再判定角色。
   */
  const teamLeaderResolved = resolveLeaderRoleConflicts(teamLeader, employees).settings;
  /**
   * 2026-12-09 用户定案：临时组长 / 固定组长不影响当前阶段班长的工资计算。
   *
   * 阶段 → 「本阶段在册班/组长」排除表（固定整月、临时仅任职日），
   * 用于算第 14 列（班组长）、班组长日、临时任职的当日人均基数。
   */
  const leaderBaseExclusions = buildLeaderBaseExclusions({
    year,
    month,
    employees,
    teamLeader: teamLeaderResolved,
    temporaryLeader,
  });
  /**
   * 2026-12-07：临时班/组长任职日（姓名 → 日号 → 任职）。
   * 任职日本人的计件记录改为按「临时部门当日人均 × 系数」计，不再计本人计件工资。
   */
  const tempLeaderDaysByName = temporaryLeaderDayMap(temporaryLeader, year, month);
  /**
   * 2026-12-09 用户定案：原部门计件 与 临时任职 **只能保持一个**，冲突时**原部门计件优先**。
   *
   * `tempPieceConflictDays` = 任职期间「本人又在原部门（非临时部门）干了活」的日期。
   * 这些日期：
   *   - 临时任职金额不计算（下方 temporaryLeaderWage 跳过）；
   *   - 本人当天的原部门计件记录**照常计入**计件工资与班组长基数（下方循环不再跳过）。
   */
  const tempPieceConflictDays = temporaryPieceConflictDays({
    settings: temporaryLeader,
    records: stageRecords as never,
    year,
    month,
  });

  // ============ 单遍建索引 ============
  const empById = new Map<string, IEmployee>();
  const empByName = new Map<string, IEmployee>();
  for (const e of employees) {
    if (e.id && !empById.has(e.id)) empById.set(e.id, e);
    const nm = (e.name || '').trim();
    if (nm && !empByName.has(nm)) empByName.set(nm, e);
  }

  const pieceWageByName = new Map<string, number>();  // 计件工资（不含移库）
  const pieceQtyByName = new Map<string, number>();   // 本月计件总产量（不含移库）
  /**
   * 2026-12-15 需求 3：姓名 → 日号 → 当天该人已计入的计件/移库金额
   *
   * 用于「出勤当日无产量 → 按计时计算」的判定：
   * 当天已经有计件/移库金额 → 已计薪，不再叠加计时。
   */
  const pieceWageByNameDay = new Map<string, Map<number, number>>();
  const moveByName = new Map<string, { qty: number; wage: number }>(); // 移库（产量/金额）
  const moveDayCount = new Map<string, number>();     // 移库当日出勤人数（按 y-m-d）
  /** 鲜菇采收各岗位（2026-10-19）：姓名 → 岗位 → 个人产量 / 金额 */
  const posQtyByName = new Map<string, Map<string, number>>();
  const posWageByName = new Map<string, Map<string, number>>();
  /**
   * 计入「合计」的岗位产量（2026-12-03 按天去重）
   *
   * 行上显示的是原值（当日车间该岗位的实际产量，多人各显示一份），
   * 合计只该算一次，这里按「原值 ÷ 当日同岗位记录条数」累计，与 `posQtyByName` 并行。
   */
  const posQtyDedupByName = new Map<string, Map<string, number>>();

  // 先统计移库各日出勤人数（用于个人产量均分）
  // 2026-11-11：仅「共享产量」口径的移库行需要均分；切换为「各自产量」的日子各行独立，不计入分母
  const individualQtyKeys = collectIndividualQtyKeys(monthStageRecords);
  const isIndividualQtyRow = (r: AnyStagePieceworkRecord): boolean =>
    individualQtyKeys.has(makeQtyShareKey(r.year, r.month, r.day, r.position));
  for (const r of monthStageRecords) {
    if (r.stageKey !== 'freshPack' || r.position !== MOVE_POSITION) continue;
    if (r.isOnLeave) continue;
    if (isIndividualQtyRow(r)) continue;
    const k = `${r.year}-${r.month}-${r.day}`;
    moveDayCount.set(k, (moveDayCount.get(k) || 0) + 1);
  }

  // ===== 「切根分选工」个人产量均分准备（2026-10-14 需求 4①）=====
  const curCalcMode: WageCalcMode = wageCalcMode ?? 'person';
  const isSharePosOf = (stageKey: AnyStagePieceworkRecord['stageKey'], position: string): boolean => {
    const pos = (positionPrices?.[stageKey] || []).find((x) => x.name === position);
    // 第三阶段（2026-10-25）：一岗多人 / 元·架岗位按共享产量核算，且不受「核算方式」开关影响（与工资口径一致）
    if (stageKey === 'phase3') return isPhase3SharedPosition(pos);
    return isHardSharePosition(pos) || (curCalcMode === 'position' && isMultiHeadcountPosition(pos));
  };
  /** 小组行（第三阶段搔菌 / 自定义小组分区）：个人产量已在组内均分，任何地方都不再二次均分 */
  const isGroupModeRow = (r: AnyStagePieceworkRecord): boolean =>
    !!(r as { groupId?: string }).groupId;
  /** 采收组级元数据：个人产量 = 每组批一总量均分 + 批二总量在岗均分 */
  const harvestDayMeta = new Map<string, { groupSize: number; remainingCount: number; secondaryTotal: number }>();
  /** 非采收共享岗位：阶段|日|岗位 → 出勤行数（用于个人产量均分） */
  const shareDayRows = new Map<string, number>();
  for (const r of monthStageRecords) {
    if ((r.position || '') !== PERSONAL_QTY_POSITION) continue;
    if (isHarvestRecord(r)) {
      const hr = r as IHarvestRecord;
      const k = `${hr.year}-${hr.month}-${hr.day}__${hr.groupId}`;
      const m = harvestDayMeta.get(k) || { groupSize: 0, remainingCount: 0, secondaryTotal: 0 };
      m.groupSize += 1;
      if (!hr.isOnLeave) {
        m.secondaryTotal = hr.batchSecondaryTotalYield || 0;
        m.remainingCount += 1;
      }
      harvestDayMeta.set(k, m);
    } else if (!r.isOnLeave && !isGroupModeRow(r) && isSharePosOf(r.stageKey, r.position) && !isIndividualQtyRow(r)) {
      const k = `${r.stageKey}|${r.year}-${r.month}-${r.day}|${r.position}`;
      shareDayRows.set(k, (shareDayRows.get(k) || 0) + 1);
    }
  }
  /**
   * 记录对应的「当月产量」计入值：
   *   - 默认 = 记录 quantity（个人直接产量）；
   *   - 「切根分选工」= 当日个人产量（采收组共享 / 共享岗位按当日人数均分），用户 2026-10-14 定案。
   */
  const personalQtyOf = (r: AnyStagePieceworkRecord): number => {
    if ((r.position || '') !== PERSONAL_QTY_POSITION) return n((r as IStagePieceworkRecord).quantity);
    if (isHarvestRecord(r)) {
      const hr = r as IHarvestRecord;
      const meta = harvestDayMeta.get(`${hr.year}-${hr.month}-${hr.day}__${hr.groupId}`);
      const primaryShare = meta && meta.groupSize > 0 ? (hr.batchPrimaryTotalYield || 0) / meta.groupSize : 0;
      let personal = primaryShare;
      if (!hr.isOnLeave && meta && meta.remainingCount > 0) {
        personal += (meta.secondaryTotal || 0) / meta.remainingCount;
      }
      return personal;
    }
    const qty = n((r as IStagePieceworkRecord).quantity);
    // 第三阶段小组行：quantity 已是组内均分后的个人产量，不再二次均分
    // 2026-11-11：「各自产量」模式的共享岗位（移库转运）产量即个人产量，同样不再均分
    if (isGroupModeRow(r) || isIndividualQtyRow(r) || !isSharePosOf(r.stageKey, r.position)) return qty;
    const k = `${r.stageKey}|${r.year}-${r.month}-${r.day}|${r.position}`;
    return qty / Math.max(1, shareDayRows.get(k) || 1);
  };

  /**
   * 「按天去重」产量口径（2026-12-03 用户定案）
   *
   * 背景：一 / 二阶段的「每日默认产量」会把同一个数写进当天每个人的记录，
   * 5 个人都录 59208 时，产量列按人累加会变成 296040（虚高 5 倍）。
   *
   * 用户口径：
   *  - 二阶段整个车间当天产量就是 59208（不论接种工、叉车工，记录上都是 59208）；
   *  - **每个人行仍显示 59208**（个人产量口径不变）；
   *  - **合计只算一份 59208**（当日车间总产量）。
   *
   * 判定：同一阶段 + 同一天 + **产量数值完全相同** 的记录视为「同一次共享录入」，
   * 计入合计的量 = 该值 ÷ 同值记录条数（即每个不同数值只算一次）。
   * 落点：`posQtyDedupByName` → `TotalWageRow.positionQtyDedup` → 列定义的 `totalGet`。
   *
   * 不参与去重（产量本身逐人独立或已均分）：
   *  - 鲜菇采收（走 positionDetail）、移库（有专用列）、
   *  - 第三阶段小组行（quantity 已是组内均分）、
   *  - 「各自产量」录入的行、共享岗位（personalQtyOf 已按人数均分）。
   */
  const isQtyDedupeEligible = (r: AnyStagePieceworkRecord): boolean => {
    if (isHarvestRecord(r)) return false;
    if (r.stageKey === 'freshPack' && r.position === MOVE_POSITION) return false;
    if (isGroupModeRow(r) || isIndividualQtyRow(r)) return false;
    if (isSharePosOf(r.stageKey, r.position)) return false;
    return true;
  };
  /** key = 阶段|日期|产量数值 → 同值记录条数 */
  const qtyDedupeOf = new Map<string, number>();
  for (const r of monthStageRecords) {
    if (r.isOnLeave) continue;
    if (!isQtyDedupeEligible(r)) continue;
    const q = n((r as IStagePieceworkRecord).quantity);
    if (!(q > 0)) continue;
    const k = `${r.stageKey}|${r.year}-${r.month}-${r.day}|${q.toFixed(3)}`;
    qtyDedupeOf.set(k, (qtyDedupeOf.get(k) || 0) + 1);
  }

  // ===== 鲜菇采收岗位明细（2026-10-19）：按当前岗位配置实时重算，避免历史记录缺 positionDetail =====
  const derivedHarvestDetail = new Map<string, Record<string, IHarvestPositionDetail>>();
  if (positionPrices) {
    const hp = positionPrices.harvest || [];
    const mainPrice = hp.find(x => x.name === HARVEST_MAIN_POSITION)?.price
      ?? hp.find(x => x.unit === 'kg')?.price ?? 0;
    const packFallback = getHarvestPackPiecePrice(positionPrices);
    const byGroupDay = new Map<string, IHarvestRecord[]>();
    for (const r of monthStageRecords) {
      if (!isHarvestRecord(r)) continue;
      const k = `${r.groupId}__${r.day}`;
      if (!byGroupDay.has(k)) byGroupDay.set(k, []);
      byGroupDay.get(k)!.push(r);
    }
    for (const [key, rows] of byGroupDay) {
      const gid = key.split('__')[0];
      const grp = (harvestGroups || []).find(g => g.id === gid);
      const wm = calcHarvestGroupWageDetail(rows, mainPrice, {
        prices: hp,
        enabledPositions: grp?.enabledPositions,
        group: grp,
        packPrice: packFallback,
      });
      for (const [rid, v] of wm) derivedHarvestDetail.set(rid, v.detail);
    }
  }

  /** 2026-10-24：统计「有计件记录的人」与「存在未被②排除的记录的人」，用于人员级判定 */
  const seenPieceNames = new Set<string>();
  const normalPieceNames = new Set<string>();

  for (const r of monthStageRecords) {
    const nm = (r.name || '').trim();
    if (!nm) continue;
    const isMove = r.stageKey === 'freshPack' && r.position === MOVE_POSITION;
    /**
     * 2026-10-24：②不参与本人计件工资计算（岗位 ∪ 组别勾选）
     * 该记录金额一律按 0 计，产量仍计入「本月计件总产量」，用于数据记录与监测展示。
     *
     * 2026-10-25 修正（用户）：勾选②后，**工资核算总表不再展示产量信息** ——
     * 产量（本月计件总产量 / 各岗位产量列）同样不计入本表，仅保留在数据记录与监测模块。
     */
    const wageOff = excludedFromPieceWage(r);
    if (!isMove) {
      seenPieceNames.add(nm);
      if (!wageOff) normalPieceNames.add(nm);
    }
    /**
     * 2026-11-22：命中「计时出勤日期 / 班组长日期」的记录不再计入计件工资与计件产量
     * （那些天按包月计时 / 班组长系数另行核算），但本人依然算「有计件记录」，
     * 否则核算方式会被判成「计时」，班组长金额与产量口径都会跑掉。
     */
    if (dutyRanges && dutyRanges[nm] && dayDutyOf(dutyRanges[nm], r.day)) continue;
    /**
     * 2026-12-07：临时班/组长任职日 → 本人计件记录不计入计件工资（含移库与产量），
     * 当日改按「临时部门当日人均 × 系数」单独计，避免重复计酬。
     *
     * 2026-12-09 用户定案：若当天本人又在原部门干了活（`tempPieceConflictDays`），
     * **原部门计件优先** —— 记录照常计入计件工资，临时任职当日作废（二选一，不重复计酬）。
     */
    const tempDaysOf = tempLeaderDaysByName.get(nm);
    if (tempDaysOf?.has(r.day) && !tempPieceConflictDays.get(nm)?.has(r.day)) continue;
    if (isMove) {
      const k = `${r.year}-${r.month}-${r.day}`;
      // 2026-11-11：「各自产量」的移库行产量即个人产量，不再按当日人数均分
      const qty = isIndividualQtyRow(r)
        ? n((r as IStagePieceworkRecord).quantity)
        : n((r as IStagePieceworkRecord).quantity) / (moveDayCount.get(k) || 1);
      const cur = moveByName.get(nm) ?? { qty: 0, wage: 0 };
      // 2026-12-21：勾选②不参与本人计件工资 → 移库产量同样不计入工资核算总表
      if (!wageOff) cur.qty += qty;
      if (!wageOff) cur.wage += n(r.dailyWage);
      moveByName.set(nm, cur);
      // 2026-12-15 需求 3：移库也算「当天已有计薪来源」
      if (!wageOff && n(r.dailyWage) > 0) {
        let dm = pieceWageByNameDay.get(nm);
        if (!dm) { dm = new Map<number, number>(); pieceWageByNameDay.set(nm, dm); }
        dm.set(r.day, n(dm.get(r.day)) + n(r.dailyWage));
      }
    } else {
      // 鲜菇采收岗位明细（2026-10-19）：按岗位累计个人产量/金额（优先用实时重算结果）
      const posDetail = isHarvestRecord(r)
        ? (derivedHarvestDetail.get(r.id) || r.positionDetail)
        : undefined;
      // 计件工资口径 = 各岗位金额之和（与「计件总金额=已设置显示的计件岗位总金额」一致）
      const recordWage = wageOff
        ? 0
        : posDetail
          ? Object.values(posDetail).reduce((s, d) => s + n(d.wage), 0)
          : n(r.dailyWage);
      pieceWageByName.set(nm, n(pieceWageByName.get(nm)) + recordWage);
      // 2026-12-15 需求 3：记录「当天该人已计入的计件金额」（用于无产量出勤日判计时）
      if (recordWage > 0) {
        let dm = pieceWageByNameDay.get(nm);
        if (!dm) { dm = new Map<number, number>(); pieceWageByNameDay.set(nm, dm); }
        dm.set(r.day, n(dm.get(r.day)) + recordWage);
      }
      // 2026-10-25：②不参与本人计件工资计算 → 总工资核算不展示产量（产量只留在记录/监测模块）
      if (!wageOff) {
        pieceQtyByName.set(nm, n(pieceQtyByName.get(nm)) + personalQtyOf(r));
        /**
         * 2026-12-03（用户需求）：**所有阶段**都按「岗位」累计产量/金额，
         * 供工资核算总表动态生成「装袋 / 接种 / 搔菌 / 喷水 / 上架 / 鲜菇采收 / 鲜菇包装 / 切根包装…」等计件产量列。
         *  - 鲜菇采收：继续用 positionDetail（一个组一天可能同时有采收 + 包装岗位）；
         *  - 其余阶段：一条记录就是一个岗位，qty 取「个人产量」口径（组内均分 / 共享岗位已折算）。
         */
        const perPos: Record<string, { qty: number; wage: number }> = posDetail ?? (() => {
          const rawQty = personalQtyOf(r);
          /**
           * 统一到「岗位单价的单位」再进列（2026-12-03）：
           * 第三阶段按「袋」录入、单价按「框」配置时，列头写的是 框，数值也要换算成框，
           * 否则「产量 × 单价」对不上。
           */
          const cfgUnit = Object.values(prices).flat().find(p => p && p.name === r.position)?.unit;
          const rowUnit = (r as IStagePieceworkRecord).unit;
          const qty = rowUnit && cfgUnit && rowUnit !== cfgUnit
            ? convertQuantity(rawQty, rowUnit as PieceworkUnit, cfgUnit as PieceworkUnit)
            : rawQty;
          return { [r.position]: { qty, wage: recordWage } };
        })();
        /**
         * 按天去重的产量（2026-12-03 用户口径）：
         *  **行上显示原值**（二阶段 5 人各显示 59208），但「合计」这天只算一份 59208，
         *  所以这里单独累计一份「计入合计的产量」= 原值 ÷ 同值记录条数。
         *  采收岗位（positionDetail）本身逐人独立，不做去重。
         */
        const srcQty = n((r as IStagePieceworkRecord).quantity);
        const dedupeCount = (!posDetail && srcQty > 0 && isQtyDedupeEligible(r))
          ? (qtyDedupeOf.get(`${r.stageKey}|${r.year}-${r.month}-${r.day}|${srcQty.toFixed(3)}`) || 0)
          : 0;
        let qm = posQtyByName.get(nm);
        if (!qm) { qm = new Map(); posQtyByName.set(nm, qm); }
        let wm = posWageByName.get(nm);
        if (!wm) { wm = new Map(); posWageByName.set(nm, wm); }
        let dm = posQtyDedupByName.get(nm);
        if (!dm) { dm = new Map(); posQtyDedupByName.set(nm, dm); }
        for (const [pos, d] of Object.entries(perPos)) {
          qm.set(pos, n(qm.get(pos)) + n(d.qty));
          wm.set(pos, n(wm.get(pos)) + n(d.wage));
          const countedQty = dedupeCount > 1 ? n(d.qty) / dedupeCount : n(d.qty);
          dm.set(pos, n(dm.get(pos)) + countedQty);
        }
      }
    }
  }

  /**
   * 2026-10-24：人员级 ② 判定 —— 本人有计件记录且**全部**记录被排除
   * → 「计件工资」整列归零（含班组长系数并入的金额），
   *   符合用户「仅限数据记录与其他数据监测模块展示，不参与工资核算逻辑」。
   */
  const pieceWageExcludedNames = new Set<string>();
  for (const nm of seenPieceNames) {
    if (!normalPieceNames.has(nm)) pieceWageExcludedNames.add(nm);
  }
  /**
   * 主岗位（员工档案 position）在任一阶段配置了② → 同样视为不参与计件工资（无记录也有保护）
   *
   * 2026-10-29：档案岗位名常写简称（装袋工 / 铲车工），设置里是全称（装袋操作工 / 铲车司机），
   * 精确匹配不到时会漏判。**仅当精确匹配完全无命中**时，才用核心词归一做兜底，
   * 避免把两个真实存在但核心词相近的不同岗位误判。
   */
  const isMainPositionPieceOff = (positionName: string): boolean => {
    const pn = (positionName || '').trim();
    if (!pn) return false;
    const exact = allPricePositions.filter(p => p.name === pn);
    if (exact.length > 0) return exact.some(p => p.excludePieceWage === true);
    return allPricePositions.some(p => p.excludePieceWage === true && isSamePositionCore(p.name, pn));
  };

  // 考勤：按「人员 + 日期」去重（同日多条以最后一条为准）
  const monthAttendanceByEmp = getMonthAttendanceByEmp(attendanceRecords, monthPrefix);

  const dailyWeight = ATTENDANCE_DAY_WEIGHT;
  const out: TotalWageRow[] = [];
  const missingIdCard: string[] = [];

  /**
   * 2026-12-15 需求 3：姓名 → 当日「本人有产量」的日号集合。
   *
   * 用于「出勤当日无产量 → 按计时计算」的判定：有产量当天已按计件计薪，不再叠加计时。
   * 口径：任一阶段当天的记录存在产量/金额即算「有产量」（含移库）；调休行不算。
   */
  const ownOutputDaysByName = new Map<string, Set<number>>();
  for (const r of monthStageRecords) {
    const nm = (r.name || '').trim();
    if (!nm) continue;
    // 2026-12-21：勾选②不参与本人计件工资 → 该记录不参与工资核算，不算「当日有产量」
    if (excludedFromPieceWage(r)) continue;
    if (!hasPieceOutput(r)) continue;
    const day = Number(r.day);
    if (!Number.isFinite(day) || day <= 0) continue;
    let set = ownOutputDaysByName.get(nm);
    if (!set) { set = new Set<number>(); ownOutputDaysByName.set(nm, set); }
    set.add(day);
  }

  /**
   * 2026-12-15 需求 3：姓名 → 临时班/组长任职日 → 当日金额。
   *
   * 用于「出勤当日无产量 → 按计时计算」时排除这些天：
   * 临时任职当天已有金额（借调出勤（元））就不再叠加计时。
   */
  const tempLeaderDayAmount = new Map<string, Map<number, number>>();

  // ============ 人员范围 = 有出勤 ∪ 有计件 ============
  for (const emp of employees) {
    const name = (emp.name || '').trim();
    if (!name) continue;
    /** 2026-11-22：本人当月的薪资强制设定（计时出勤日期 / 班组长日期） */
    const duty = dutyRanges?.[name];
    /** 2026-12-07：本人当月临时班/组长任职日（姓名 → 日号 → 任职） */
    const tempDayMap = tempLeaderDaysByName.get(name);
    const hasAttendance = monthAttendanceByEmp.has(emp.id);
    const move = moveByName.get(name);
    const hasPiece =
      pieceWageByName.has(name) ||
      pieceQtyByName.has(name) ||
      (!!move && (move.wage > 0 || move.qty > 0));
    /**
     * 非计件计时录入（2026-12-05）：有计时记录但既无考勤也无计件的辅助人员，
     * 也必须出现在总表里（否则录入的小时会无处体现）。
     */
    const hasNonPieceTimed = nonPieceTimed?.has(name) === true;
    if (!hasAttendance && !hasPiece && !hasNonPieceTimed) continue;
    if (deptFilter && (emp.department ?? '') !== deptFilter) continue;
    if (excludedNames.has(name)) continue;

    // 出勤天数（半天 0.5）
    let days = 0;
    const empAtt = monthAttendanceByEmp.get(emp.id);
    if (empAtt) {
      for (const rec of empAtt.values()) days += dailyWeight[rec.status] ?? 0;
    }
    days = r1(days);

    // 出勤超时（小时）：优先复用外部派生，其次内部合计
    let derivedOt = 0;
    if (empAtt) {
      for (const rec of empAtt.values()) derivedOt += n(rec.overtimeHours);
    }
    const otRaw = attendanceOvertimeById.get(emp.id);
    const overtimeHours = r1(typeof otRaw === 'number' && Number.isFinite(otRaw) ? otRaw : derivedOt);

    // 计件 / 移库
    const pieceWageRaw = r2(n(pieceWageByName.get(name)));
    const monthlyPieceQtyRaw = r1(n(pieceQtyByName.get(name)));
    const moveWage = r2(move ? move.wage : 0);
    const moveQuantity = r1(move ? move.qty : 0);

    // 自动识别：当月有计件工资（含移库 / 临时班组长任职）→ 混合，否则 → 计时
    const autoMode: CalcMode = (pieceWageRaw > 0 || moveWage > 0 || (tempDayMap?.size ?? 0) > 0) ? 'mixed' : 'time';
    /**
     * 自动采集（2026-10-22）：本阶段人员在其他阶段有计件产量 → 自动按「混合」核算。
     * 手工设定的「包月 / 计时」会被自动纠正为混合（需求：将核算方式填写为混合）。
     */
    const autoDaySet = autoPieceDays?.get(name);
    const hasCrossStagePiece = !!autoDaySet && autoDaySet.size > 0;
    let mode: CalcMode = modes[name] ?? autoMode;
    if (hasCrossStagePiece && (mode === 'monthly' || mode === 'time')) mode = 'mixed';
    /**
     * 2026-10-25（用户需求 4）：本人计件记录（或员工档案主岗位）勾选「②不参与本人计件工资计算」
     * → 核算方式统一设为「包月」：本表不展示产量/计件工资，出勤与计时走包月计时核算。
     */
    const pieceWageOff = pieceWageExcludedNames.has(name) || isMainPositionPieceOff(emp.position ?? '');
    if (pieceWageOff) mode = 'monthly';

    /**
     * 列显示口径（2026-10-22）：
     *   计件   → 只显示/计算计件产量与计件工资，计时与出勤为 0；
     *   混合   → 计件 + 包月计时（出勤/计时取包月计时核算）；
     *   包月/计时 → 只显示包月计时，计件产量/工资为 0。
     */
    const showPiece = mode === 'piece' || mode === 'mixed';
    const showTimed = mode === 'monthly' || mode === 'time' || mode === 'mixed';
    // 2026-10-21：原「班组长（元）」并入计件工资，基准值先算，待班组长金额算出后再叠加
    const pieceWageBase = showPiece ? pieceWageRaw : 0;
    const monthlyPieceQty = showPiece ? monthlyPieceQtyRaw : 0;

    // 人工列（9 个）
    const readManual = (id: ManualColumnId) => r2(getManualValue(manual, id, monthKey, name));
    const fullAttendanceManual = readManual('fullAttendanceBonus');
    const pieceBonusManual = readManual('pieceBonus');
    const holidayManual = readManual('holidayBonus');
    // 鹿茸菇四项：命中「包月计时核算」结果时只读取值（3.6），否则沿用历史人工录入；
    // 2026-10-22：核算方式=计件 → 计时与出勤一律为 0。
    const timed = showTimed ? timedCalc?.get(name) : undefined;
    const lingguTimedDaysBase = showTimed
      ? (timed ? r1(timed.attendDays) : r1(getManualValue(manual, 'lingguTimedDays', monthKey, name)))
      : 0;
    const lingguTimedHoursBase = showTimed
      // 2026-10-28：满勤核算开启后计时小时 = 加班 + 超出满勤折算 × 8（totalHours）
      ? (timed ? r1(timed.totalHours ?? timed.overtimeHours) : r1(getManualValue(manual, 'lingguTimedHours', monthKey, name)))
      : 0;
    const lingguAttendPay = showTimed
      ? (timed ? r2(timed.attendPay) : r2(getManualValue(manual, 'lingguAttendPay', monthKey, name)))
      : 0;
    /**
     * 非计件计时录入（2026-12-05 用户口径）：小时累加进「鹿茸菇计时（小时）」，
     * 按 13 元/小时计入「鹿茸菇计时（元）」，与包月计时核算的小时/金额**叠加**（不同来源）。
     *
     * 2026-12-15 修正（按日去重，防重复发薪）：包月员工的出勤日已被「包月计时核算」
     * 计薪（出勤工资 + 计时小时 / 计时金额），这些天若再录非计件计时就会同一天拿两份钱。
     * 这里把包月计时已 `counted` 的日期从非计件计时里剔除，只对其余日期（包月未覆盖的）
     * 照常按 13 元/小时补录。
     */
    const nonPiece = nonPieceTimed?.get(name);
    /**
     * 2026-12-15：包月计时核算**实际已计薪**的日期
     *
     * 只有核算真的发了钱（出勤工资 `attendPay` 或 计时工资 `timedPay` > 0）才算覆盖；
     * 只配了核算范围但底薪/单价都为 0 的人（attendPay = 0）不算覆盖，避免把他的钱吞掉。
     */
    const timedCoveredDays = new Set<number>();
    if (timed && (r2(timed.attendPay) > 0 || r2(timed.timedPay) > 0)) {
      for (const cell of timed.days) if (cell.counted) timedCoveredDays.add(cell.day);
    }
    /**
     * 2026-12-21 修复：包月计时核算已计入出勤（counted）的日期集合（不看是否已发钱）
     *
     * 原先「无产量出勤按计时」只排除已发钱的日期；底薪/单价为 0 的包月员工出勤日
     * 未被排除，又被重复计一次，导致「鹿茸菇计时出勤（天）」翻倍（21 天显示 42 天）
     * 并多发 13 元/小时。包月计时已接管的出勤日一律不再走无产量兜底。
     */
    const timedCountedDays = new Set<number>();
    if (timed) {
      for (const cell of timed.days) if (cell.counted) timedCountedDays.add(cell.day);
    }
    /**
     * 2026-12-30 用户口径：**当日有计件**（本人有计件产量或计件工资）时，人工录入的「非计件计时」
     * 照常计入并发放 13 元/小时计时工资，不再因「包月计时已覆盖」被剔除；
     * 无计件的已覆盖日仍保持按日剔除（防与包月出勤工资的日薪重复）。
     */
    const ownOutputDays = ownOutputDaysByName.get(name);
    const dayPieceAmount = pieceWageByNameDay.get(name);
    const nonPieceCovered = new Set<number>();
    for (const d of timedCoveredDays) {
      if (ownOutputDays?.has(d)) continue;
      if ((dayPieceAmount?.get(d) ?? 0) > 0) continue;
      nonPieceCovered.add(d);
    }
    const nonPieceEff = effectiveNonPieceHours(nonPiece, nonPieceCovered);
    const nonPieceHours = r1(nonPieceEff.hours);
    /**
     * 2026-12-30：计时工资按**界面显示的小时**（1 位小数）计算，
     * 避免录入 1.25h 时出现「显示 1.3 小时、金额却按 1.25×13=16.25」的对不上。
     */
    const nonPiecePay = r2(nonPieceHours * NON_PIECE_TIMED_RATE);
    /**
     * 2026-12-15 需求 3：`timedHoursTotal` / `lingguTimedPay` 先留基础值，
     * 「出勤当日无产量」的计时在拿到班组长逐日金额之后再叠加（见下方 noOutputTimed 块）。
     */
    let timedHoursTotal = r1(lingguTimedHoursBase + nonPieceHours);
    let lingguTimedPay = r2(
      (showTimed
        ? (timed ? r2(timed.timedPay) : r2(getManualValue(manual, 'lingguTimedPay', monthKey, name)))
        : 0) + nonPiecePay,
    );
    /**
     * 借调出勤（天 / 元）（2026-12-08 改口径）
     *
     * 原「双孢菇出勤（天 / 元）」是人工录入列；用户明确改为：
     *   借调出勤（天）= 临时班/组长任职期间本人实际出勤的天数（半天 0.5）；
     *   借调出勤（元）= 同期间的临时班/组长工资（当日车间人均 × 系数）。
     * 天数在拿到当日考勤状态后统计，金额直接用下面算出的 temporaryLeaderWage。
     */

    // 当日考勤状态（日号 → 状态），供节假日绩效 / 满勤自动计算
    const dayStatus = new Map<number, IAttendanceRecord['status']>();
    if (empAtt) {
      for (const [dateStr, rec] of empAtt) {
        const day = Number(dateStr.slice(8, 10));
        if (Number.isFinite(day) && day > 0) dayStatus.set(day, rec.status);
      }
    }

    /** 借调出勤天数：临时班/组长任职日 ∩ 本人出勤日（半天按 0.5 天） */
    let borrowAttendDays = 0;
    if (tempDayMap && tempDayMap.size > 0) {
      /**
       * 2026-12-09：冲突日（本人在原部门有计件）按原部门计件计发，不算借调出勤天数，
       * 否则「借调出勤（天）」会和原部门计件同时出现，看着像多上了一天班。
       */
      const conflictDaysOf = tempPieceConflictDays.get(name);
      for (const [day, st] of dayStatus) {
        if (!tempDayMap.has(day)) continue;
        if (conflictDaysOf?.has(day)) continue;
        borrowAttendDays += dailyWeight[st] ?? 0;
      }
      borrowAttendDays = r1(borrowAttendDays);
    }

    // 节假日绩效：该月有配置 → 自动值（节假日出勤天数 × 每人每天金额）；否则回退历史手填值
    const holidaySetting = holidaySettings?.[monthKey];
    const holidayBonus = hasHolidayConfig(holidaySetting)
      ? calcHolidayBonus(holidaySetting, dayStatus)
      : holidayManual;

    // 满勤绩效（2026-10-21 修正）：**选定月最后一天才计算并显示**，未到月末一律 0.00；
    // 已结算月份：该月有配置（全勤奖基准 或 集体停产日期）→ 自动值，否则回退历史手填值。
    const faSetting = fullAttendanceSettings?.[monthKey];
    const stageLabel = productionStageOf(emp.department);
    const stopDays = (stopDates?.[monthKey] || {})[stageLabel] || [];
    const fullAttendanceBonus = !fullAttSettled
      ? 0
      : hasFullAttendanceConfig(faSetting, stopDays)
        ? calcFullAttendance(faSetting, stopDays, dayStatus).bonus
        : fullAttendanceManual;

    // 计件绩效（2026-10-21）：本人当月总出勤天数 × 本人**主岗位**的计件绩效（元/人·天）。
    // 岗位未配置（≤0）→ 回退历史人工录入值，保证老数据不丢。
    // 2026-10-29：补传姓名，档案岗位名与设置里的岗位名不一致时（铲车工/铲车司机、
    //   装袋工/装袋操作工…）靠「默认人员」名单与核心词归一兜底，避免整列漏算。
    const perfBonusPerDay = getPositionPerfBonus(prices, emp.position ?? '', name);
    /**
     * 计件绩效天数（2026-11-22 强制设定影响）：设置过计时/班组长日期的人，
     * 只把「计件日 + 班组长日」的出勤算进计件绩效，计时日不再计（那些天按包月计时发薪）。
     * 未设置的人保持原口径（当月总出勤天数）。
     */
    let perfDays = days;
    if (duty && (duty.timedFrom || duty.timedTo || duty.leaderFrom || duty.leaderTo)) {
      let d2 = 0;
      for (const [day, st] of dayStatus) {
        if (st !== 'full' && st !== 'half') continue;
        if (dayDutyOf(duty, day) === 'timed') continue;
        d2 += st === 'half' ? 0.5 : 1;
      }
      perfDays = r1(d2);
    }
    /**
     * 2026-11-27 新增「员工绩效设置」（岗位/计件设置 → 班/组长设置下方）：
     *   命中名单的人 → 计件绩效 = 每日金额 × 当月「全天出勤」天数
     *     · 半天 / 请假 / 调休：不累计（只在 dayStatus === 'full' 时 +1）
     *     · 计时日：不累计（当天已按包月计时发薪）
     *     · 班组长日：照常累计
     *     · 完全替代岗位计件绩效，不叠加
     *   未命中名单的人 → 保持原口径（主岗位计件绩效 × 计件绩效天数，半天计 0.5）
     */
    const employeePerfDaily = employeePerfDailyOf(employeePerfSettings, name);
    let pieceBonus: number;
    if (employeePerfDaily > 0) {
      let fullDays = 0;
      for (const [day, st] of dayStatus) {
        if (st !== 'full') continue;
        if (duty && dayDutyOf(duty, day) === 'timed') continue;
        fullDays += 1;
      }
      pieceBonus = r2(fullDays * employeePerfDaily);
    } else {
      pieceBonus = perfBonusPerDay > 0 ? r2(perfDays * perfBonusPerDay) : pieceBonusManual;
    }

    // 班长绩效（2026-10-21 新增列）= 绩效总金额 ÷ 当月总天数 × 本人当月出勤天数
    const teamLeaderBonus = hasTeamLeaderBonusConfig(bonusGroups)
      ? calcTeamLeaderBonus(bonusGroups, name, monthDays, dayStatus)
      : 0;

    // 班组长（第 14 列）= 班长 + 小组长（2026-10-14 合并为一列，各自名单与系数）
    const dept = emp.department ?? '';
    /**
     * 2026-11-14：取样规则与「月度计件预览总表」统一
     *  - 四阶段（采收）→ 采收记录 +「下架机操作员」（烘干包装）合并取平均；
     *  - 一/二/三阶段 → 只看本阶段。
     * 外包人员与调休行在 calcLeaderWageMonthly 内部已排除。
     *
     * 2026-11-22 复核：班长、小组长统一沿用本口径（当日人均工资 × 系数），不回退 3.73。
     */
    const leaderStageKey = STAGE_KEY_OF_STAGE_LABEL[productionStageOf(dept)];
    /**
     * 2026-12-05 用户开关：鲜菇采收班/组长基数「包含 / 不包含下架平均值」。
     * 班长与小组长各自独立设置（默认包含，与老口径一致）。
     */
    const monitorIncludeDown = roleIncludesDownMachineAvg(teamLeaderResolved.monitor);
    const groupLeaderIncludeDown = roleIncludesDownMachineAvg(teamLeaderResolved.groupLeader);
    const leaderFilterOf = (includeDown: boolean) =>
      (leaderStageKey ? leaderRecordFilterOf(leaderStageKey, includeDown) : undefined);
    /** 2026-11-22：采收分池（采收人均 + 下架机人均）÷ 2；不包含下架时不分池 */
    const leaderPoolOfRole = (includeDown: boolean) =>
      (leaderStageKey ? leaderPoolOf(leaderStageKey, includeDown) : undefined);
    /** 2026-12-09：本阶段在册班/组长不进基数（固定整月、临时仅任职日） */
    const leaderExclusion = leaderStageKey ? leaderBaseExclusions.get(leaderStageKey) : undefined;
    /**
     * 2026-11-24 修复（与「月度计件预览总表」对齐）：
     * 强制设定了「计时 / 班组长日期」的人，那些日子由下面的计时金额与 dutyLeaderWage 单独计，
     * 这里不能再把整月都按「基数 × 系数」算一遍（否则班组长日金额被算两次，金额虚高）。
     * 只累计**未被强制设定**的默认日；没有设定的执行原口径（段外 = 全部）。
     */
    const defaultDaysOnly = (daily: Map<number, number>, excludeDays?: Set<number>): number => {
      let s = 0;
      for (const [d, v] of daily) {
        if (duty && dayDutyOf(duty, d)) continue;
        if (excludeDays?.has(d)) continue;
        s += v;
      }
      return r2(s);
    };
    /** 2026-12-07：临时任职日（这些天已由临时班/组长工资单独计，固定班组长金额不再重复累计） */
    const tempDaySet = new Set<number>(tempDayMap ? tempDayMap.keys() : []);
    /**
     * 2026-11-25 用户定案（22:54 最终口径）：
     *   组长当日 = （采收人均 + 采收下架人均）÷ 2 × 组长系数
     *   班长当日 = （采收人均 + 采收下架人均）÷ 2 × 班长系数
     * 两者都直接乘各自系数，班长不再叠乘组长系数。
     * 系数优先取「本人逐人系数」（班/组长设置里一行一位），未配置回退角色级系数。
     */
    const monitorDaily = teamLeaderResolved.monitor.leaders.includes(name)
      ? calcLeaderWageMonthly({          leaderName: name,
          department: dept,
          year, month,
          stageRecords,
          employees,
          attendanceRecords,
          coefficient: leaderCoefficientOf(teamLeaderResolved.monitor, name),
          isExcludedFromAvg: excludedFromAvg,
          recordFilter: leaderFilterOf(monitorIncludeDown),
          poolOf: leaderPoolOfRole(monitorIncludeDown),
          leaderExclusion,
          // 2026-12-09：按记录所在阶段归属（跨部门计件进「干活部门」基数）
          recordStageOnly: true,
        }).daily
      : new Map<number, number>();
    /**
     * 2026-12-17 新增（默认关闭）：鲜菇采收 A/B 分组制度
     *
     * 开关打开时，档案部门属于「四阶段-A组 / 四阶段-B组」且岗位含「分拣班长」的人，
     * 第 14 列改为「**本人所属小组**员工每日平均工资 × 系数之和」：
     *   - 分拣班长A = 鲜菇采收A组（四阶段-A组）员工的每日平均工资 × 系数，逐出勤日累加；
     *   - 分拣班长B 同理针对 B 组；
     *   - 「保留下架平均开关」= 班/组长设置 → 班长 → 包含下架平均值。
     * 其余人（含主管、三阶段班组长、四阶段普通班组长）仍走下面的原口径，不受影响。
     */
    const abGroup = harvestAbSplitEnabled
      ? harvestAbLeaderGroupOfEmployee(emp, teamLeaderResolved.monitor.leaders)
      : null;
    const abDaily = abGroup
      ? calcHarvestAbLeaderWageMonthly({
          leaderName: name,
          group: abGroup,
          year, month,
          stageRecords,
          employees,
          attendanceRecords,
          coefficient: leaderCoefficientOf(teamLeaderResolved.monitor, name),
          includeDownMachineAvg: monitorIncludeDown,
          isExcludedFromAvg: excludedFromAvg,
          teamLeader: teamLeaderResolved,
        }).daily
      : new Map<number, number>();
    const groupLeaderDaily = teamLeaderResolved.groupLeader.leaders.includes(name)
      ? calcLeaderWageMonthly({
          leaderName: name,
          department: dept,
          year, month,
          stageRecords,
          employees,
          attendanceRecords,
          coefficient: leaderCoefficientOf(teamLeaderResolved.groupLeader, name),
          isExcludedFromAvg: excludedFromAvg,
          recordFilter: leaderFilterOf(groupLeaderIncludeDown),
          poolOf: leaderPoolOfRole(groupLeaderIncludeDown),
          leaderExclusion,
          // 2026-12-09：按记录所在阶段归属
          recordStageOnly: true,
        }).daily
      : new Map<number, number>();
    const teamLeaderWage = abGroup
      // 2026-12-17：A/B 分拣班长只按本组人均口径结算，不再叠加原「班长 + 小组长」两份
      ? r2(defaultDaysOnly(abDaily, tempDaySet))
      : r2(
        defaultDaysOnly(monitorDaily, tempDaySet) + defaultDaysOnly(groupLeaderDaily, tempDaySet),
      );
    /**
     * 班组长日期（2026-11-22 强制设定）
     *
     * 用户把某人某段日期强制设为「班组长」：这些天的计件记录已在上面排除，
     * 改为 当日计件平均工资（采收 = 采收+下架机两池平均）× 小组长系数。
     * 本人当天必须出勤（calcLeaderWageMonthly 内部已按考勤过滤），否则当天为 0。
     */
    let dutyLeaderWage = 0;
    if (duty?.leaderFrom && duty?.leaderTo && dept) {
      const base = calcLeaderWageMonthly({
        leaderName: name,
        department: dept,
        year,
        month,
        stageRecords,
        employees,
        attendanceRecords,
        coefficient: 1,
        isExcludedFromAvg: excludedFromAvg,
        // 班组长日按「小组长系数」结算 → 基数口径跟随小组长的开关
        recordFilter: leaderFilterOf(groupLeaderIncludeDown),
        poolOf: leaderPoolOfRole(groupLeaderIncludeDown),
        leaderExclusion,
        // 2026-12-09：按记录所在阶段归属
        recordStageOnly: true,
      });
      let sum = 0;
      for (const [d, v] of base.daily) {
        if (tempDaySet.has(d)) continue;
        if (inRange(duty.leaderFrom, duty.leaderTo, d)) sum += v;
      }
      dutyLeaderWage = r2(sum * (leaderCoefficientOf(teamLeaderResolved.groupLeader, name) || 0));
    }
    /**
     * 临时班/组长（2026-12-07 新增）
     *
     * 临时任职期间、本人出勤的日期：当日工资 = 临时部门（四阶段之一）当日计件人均 × 系数。
     * 本人当天的计件记录已在上面排除，这里只把临时任职日的人均 × 系数补回来。
     */
    let temporaryLeaderWage = 0;
    if (tempDayMap && tempDayMap.size > 0) {
      // 2026-12-07：四阶段临时任职基数是否包含下架机（默认含）
      const tempIncludeDown = temporaryLeaderIncludesDownMachineAvg(temporaryLeader);
      /** 2026-12-09：当天在原部门有计件 → 原部门计件优先，临时任职作废 */
      const conflictDaysOf = tempPieceConflictDays.get(name);
      const dayAmount = new Map<number, number>();
      for (const te of new Set(tempDayMap.values())) {
        const stageLabel = te.entry.department;
        const tempStageKey = STAGE_KEY_OF_STAGE_LABEL[stageLabel];
        const res = calcLeaderWageMonthly({
          leaderName: name,
          department: stageLabel,
          // 临时部门按「阶段」匹配人员部门（兼容「鹿茸菇生产部：四阶段」等写法）
          departmentMatcher: (d) => productionStageOf(d) === stageLabel,
          year,
          month,
          stageRecords,
          employees,
          attendanceRecords,
          coefficient: te.entry.coefficient,
          isExcludedFromAvg: excludedFromAvg,
          recordFilter: tempStageKey ? leaderRecordFilterOf(tempStageKey, tempIncludeDown) : undefined,
          poolOf: tempStageKey ? leaderPoolOf(tempStageKey, tempIncludeDown) : undefined,
          // 2026-12-09：临时部门在册班/组长不进基数（含当天其它在任的临时/固定组长）
          leaderExclusion: tempStageKey ? leaderBaseExclusions.get(tempStageKey) : undefined,
          // 2026-12-09：临时任职基数按「临时部门当日实际计件的人」算（跨部门来帮工的一并计入）
          recordStageOnly: true,
        });
        for (const [d, v] of res.daily) {
          if (d < te.fromDay || d > te.toDay) continue;
          if (conflictDaysOf?.has(d)) continue;
          dayAmount.set(d, v);
        }
      }
      let sum = 0;
      for (const v of dayAmount.values()) sum += v;
      temporaryLeaderWage = r2(sum);
      // 2026-12-15 需求 3：留存逐日金额，供「无产量出勤日」判定排除这些天
      tempLeaderDayAmount.set(name, dayAmount);
    }

    /**
     * 2026-12-15 需求 3：出勤当日无产量 → 按计时计算（13 元/小时）
     *
     * 用户口径：「班长当日出勤对应阶段无产量时进行计时计算，员工出勤当日无产量时也为计时计算（其他阶段也是一样）」。
     * 计算方式：把本人的出勤日逐天过一遍，**当天没有任何其它计薪来源**的日子按计时计薪
     * （出勤 1 天 = 8 小时 = 104 元，半天 = 4 小时 = 52 元），并入「鹿茸菇计时」小时 / 天数 / 金额。
     *
     * 排除（当天已有其它计薪来源，不重复发）：
     *   ① 本人当天有计件产量（自己干了活 → 计件）
     *   ② 本人当天有计件 / 移库金额
     *   ③ 班长 / 小组长当天有系数金额（当日人均基数 > 0 → 已按系数算）
     *   ④ 临时任职当天有金额（→ 借调出勤）
     *   ⑤ 薪资强制设定日（班组长日 / 计时出勤日 → 各自另有口径）
     *   ⑥ 包月计时已覆盖当天（→ 出勤工资 / 计时工资已发）
     *   ⑦ 非计件计时录入当天（→ 已人工发过）
     */
    const noOutputAttended = new Map<number, number>();
    for (const [d, st] of dayStatus) {
      if (st === 'full') noOutputAttended.set(d, 1);
      else if (st === 'half') noOutputAttended.set(d, 0.5);
    }
    const noOutputCovered = new Set<number>();
    // ① 本人当天有产量
    if (ownOutputDays) for (const d of ownOutputDays) noOutputCovered.add(d);
    // ② 本人当天有计件 / 移库金额
    if (dayPieceAmount) {
      for (const [d, v] of dayPieceAmount) if (v > 0) noOutputCovered.add(d);
    }
    // ③ 班长 / 小组长当天有系数金额（当天无系数金额 = 当日阶段无产量 → 改按计时）
    for (const [d, v] of monitorDaily) if (v > 0) noOutputCovered.add(d);
    for (const [d, v] of groupLeaderDaily) if (v > 0) noOutputCovered.add(d);
    // ③-b 2026-12-17：A/B 分拣班长当天有本组人均金额，同属「已有计薪来源」，不再按无产量计时
    for (const [d, v] of abDaily) if (v > 0) noOutputCovered.add(d);
    // ④ 临时任职当天有金额
    const tempDayAmounts = tempLeaderDayAmount.get(name);
    if (tempDayAmounts) {
      for (const [d, v] of tempDayAmounts) if (v > 0) noOutputCovered.add(d);
    }
    // ⑤ 薪资强制设定日
    if (duty) {
      for (const d of noOutputAttended.keys()) {
        if (dayDutyOf(duty, d)) noOutputCovered.add(d);
      }
    }
    // ⑥ 包月计时核算已计入出勤的当天（2026-12-21 修复：按 counted 覆盖，避免重复计天/重复发计时）
    for (const d of timedCountedDays) noOutputCovered.add(d);
    // ⑦ 非计件计时录入当天
    if (nonPiece) {
      for (const d of nonPiece.days) noOutputCovered.add(d);
    }
    /**
     * 2026-12-15 需求 3：人工已填「鹿茸菇出勤（元）/ 鹿茸菇计时（元）」且**没有**包月计时核算结果
     * → 说明该员工本月的计时是人工算过的，本月不再叠加「无产量出勤」的自动计时（避免重复发放）。
     */
    const manualTimedInUse = showTimed && !timed
      && (
        r2(getManualValue(manual, 'lingguAttendPay', monthKey, name)) > 0
        || r2(getManualValue(manual, 'lingguTimedPay', monthKey, name)) > 0
      );
    // 2026-12-30 修复：当包月计时核算已存在时，所有出勤日已由 timed.attendDays 计入，
    // noOutputTimed 不应再叠加，否则同一出勤日既算「计时出勤天数」又算「无产量计时」，导致重复显示。
    const noOutputTimed = (!timed && noOutputAttended.size > 0 && !manualTimedInUse)
      ? calcNoOutputTimed({ attended: noOutputAttended, covered: noOutputCovered })
      : emptyNoOutputTimed();
    if (noOutputTimed.amount > 0) {
      lingguTimedPay = r2(lingguTimedPay + noOutputTimed.amount);
      timedHoursTotal = r1(timedHoursTotal + noOutputTimed.hours);
    }
    /**
     * 2026-12-30 修复（显示重复）：无产量出勤日只按小时计薪（8h/天 × 13 元），
     * **不再**累加到「鹿茸菇计时出勤（天）」。
     * 原先 `+ noOutputTimed.days` 会把同一天同时显示成「计时出勤 1.0 天」与「计时 8 小时」：
     * 计件员工的该列本无出勤工资对应（鹿茸菇出勤（元）= 0），看起来就是同一天被算了两次。
     * 无产量出勤天数仍保留在 `noOutputTimedDays` / 无产量计时明细子表里供核对。
     */
    const lingguTimedDays = r1(lingguTimedDaysBase);
    // 2026-10-21（用户定案）：取消「班组长（元）」列，系数算出的金额并入「计件工资（元）」
    // 2026-10-24：勾选「②不参与本人计件工资计算」的人员，本列恒为 0（含量班组系数金额）
    const pieceWage = showPiece && !pieceWageOff
      ? r2(pieceWageBase + teamLeaderWage + dutyLeaderWage)
      : 0;

    /**
     * 借调出勤（元）= 临时班/组长任职期间的工资（2026-12-08 改口径）。
     * 原先这笔钱并入「计件工资（元）」，现在单独走「借调出勤（元）」再计入总工资，
     * 两边只能出现一次，否则总额翻倍。
     */
    const borrowAttendPay = r2(temporaryLeaderWage);

    // 绩效考核扣除（元，正数；从鹿茸菇合计工资中减扣）
    const perfDeduction = r2(getPerfDeduction(perfDeductions ?? {}, monthKey, name));

    // 自定义列取值 + 「计入合计」部分（2026-12-21：过滤掉已被系统内置列替代的同名「本月绩效合计」自定义列）
    const effectiveCustomColumns = activeWageCustomColumns(customColumns ?? []);
    const rowCustomValues: Record<string, number> = {};
    for (const c of effectiveCustomColumns) {
      rowCustomValues[c.id] = r2(getWageCustomValue(customValues ?? {}, monthKey, name, c.id));
    }
    const customIncluded = r2(
      sumIncludedCustomColumns(effectiveCustomColumns, customValues ?? {}, monthKey, name),
    );

    // 2026-12-21：本月绩效合计 = 所有绩效列之和（管理/满勤/计件/节假日绩效，不含绩效考核扣除列）− 绩效考核扣除
    const monthlyPerfTotal = r2(
      teamLeaderBonus + fullAttendanceBonus + pieceBonus + holidayBonus - perfDeduction,
    );

    // 鹿茸菇合计工资 / 总工资
    // 2026-10-21：班组长系数金额已并入 pieceWage，此处不再重复相加；新增班长绩效（元）。
    const lingguTotalWage = r2(
      moveWage + teamLeaderBonus + fullAttendanceBonus + pieceBonus + holidayBonus +
      pieceWage + lingguAttendPay + lingguTimedPay + customIncluded - perfDeduction,
    );
    const totalWage = r2(lingguTotalWage + borrowAttendPay);

    // 出勤信息栏（2026-10-22 口径）
    //   计件 → 全部考勤日/超时；混合 → 仅「计件日」的天数与超时；包月/计时 → 4 列显示 0。
    const grayAttendInfo = !showPiece;
    let pieceAttendDays = 0;
    let outOvertime = 0;
    let totalAttendHours = 0;
    let hourlyRate = 0;
    if (showPiece) {
      if (mode === 'piece') {
        pieceAttendDays = days;
        outOvertime = overtimeHours;
      } else if (timed) {
        /**
         * 2026-10-25（用户需求 2）：计件天数/超时**直接取包月计时核算页的结果**，
         * 保证「包月计时核算」与「总工资核算」两处完全一致（原先用 max(总考勤−计时出勤, …)
         * 会在停产日/仅加班日等场景下与页面不一致）。
         */
        pieceAttendDays = r1(timed.pieceAttendDays);
        outOvertime = r1(timed.pieceOvertimeHours);
      } else if (autoDaySet && autoDaySet.size > 0) {
        // 混合但未在包月计时核算中生效：直接按自动采集日统计
        let dsum = 0;
        let osum = 0;
        let missing = 0;
        if (empAtt) {
          for (const [dateStr, rec] of empAtt) {
            const d = Number(dateStr.slice(8, 10));
            if (!autoDaySet.has(d)) continue;
            dsum += dailyWeight[rec.status] ?? 0;
            osum += n(rec.overtimeHours);
          }
          for (const d of autoDaySet) {
            if (!empAtt.has(`${monthPrefix}-${String(d).padStart(2, '0')}`)) missing += 1;
          }
        } else {
          missing = autoDaySet.size;
        }
        pieceAttendDays = r1(dsum + missing);
        outOvertime = r1(osum);
      } else {
        pieceAttendDays = days;
        outOvertime = overtimeHours;
      }
      totalAttendHours = r1(pieceAttendDays * 8 + outOvertime);
      // 单小时金额（2026-10-29 用户口径）= 鹿茸菇计件工资 ÷ 合计出勤（小时）
      hourlyRate = r2(totalAttendHours > 0 ? pieceWage / totalAttendHours : 0);
    }

    // 性别
    const gender = genderOverrides[name] ?? genderFromIdCard(emp.idCard);
    if (!gender) missingIdCard.push(name);

    /**
     * 脱岗（2026-10-23 用户定案）：脱岗日期为真实日期 → 在职状态「脱岗」，
     * 且工资核算所有数据展示为 0（人员仍保留在表中，便于核对）。
     */
    const absent = isAbsentEmployee(emp);
    const row: TotalWageRow = {
      seq: 0,
      name,
      employeeId: emp.id,
      position: emp.position ?? '',
      gender,
      department: emp.department ?? '',
      employmentStatus: absent ? '脱岗' : emp.resignationDate ? '离职' : '在职',
      autoMode,
      mode,
      pieceAttendDays,
      overtimeHours: outOvertime,
      totalAttendHours,
      hourlyRate,
      moveQuantity,
      moveWage,
      teamLeaderWage,
      teamLeaderBonus,
      fullAttendanceBonus,
      pieceBonus,
      holidayBonus,
      perfDeduction,
      monthlyPerfTotal,
      customValues: rowCustomValues,
      monthlyPieceQty,
      pieceWage,
      // 2026-12-05：产量保留 2 位小数（原 1 位），与「金额 = 产量 × 单价」对得上
      positionQty: showPiece ? mapToRounded(posQtyByName.get(name), 2) : {},
      positionQtyDedup: showPiece ? mapToRounded(posQtyDedupByName.get(name), 2) : {},
      positionWage: showPiece ? mapToRounded(posWageByName.get(name), 2) : {},
      lingguTimedDays,
      lingguTimedHours: timedHoursTotal,
      lingguAttendPay,
      lingguTimedPay,
      // 2026-12-15 需求 3：无产量出勤日的计时（天数 / 小时 / 金额 / 逐日明细）
      noOutputTimedDays: noOutputTimed.days,
      noOutputTimedHours: noOutputTimed.hours,
      noOutputTimedPay: noOutputTimed.amount,
      noOutputTimedDetail: noOutputTimed.detail,
      nonPieceSkippedDays: nonPieceEff.skippedDays,
      shuangbaoAttendDays: borrowAttendDays,
      shuangbaoAttendPay: borrowAttendPay,
      lingguTotalWage,
      totalWage,
      grayAttendInfo,
      autoPieceDays: autoDaySet ? autoDaySet.size : 0,
    };
    if (absent) zeroAbsentWageRow(row);
    out.push(row);
  }

  // ============ 排序 ============
  // 离职 / 脱岗排最后；同部门聚在一起（部门升序）；部门内班组长在前；同组按姓名拼音升序
  const isLeaderRow = (r: TotalWageRow) =>
    r.position.trim() === '班长' ||
    teamLeaderResolved.monitor.leaders.includes(r.name) ||
    teamLeaderResolved.groupLeader.leaders.includes(r.name);
  out.sort((a, b) => {
    const aResigned = a.employmentStatus !== '在职';
    const bResigned = b.employmentStatus !== '在职';
    if (aResigned !== bResigned) return aResigned ? 1 : -1;
    if (a.department !== b.department) return a.department.localeCompare(b.department, 'zh');
    const aLead = isLeaderRow(a);
    const bLead = isLeaderRow(b);
    if (aLead !== bLead) return aLead ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh');
  });
  out.forEach((r, i) => { r.seq = i + 1; });

  // ============ 合计 ============
  const sumByColumn: Partial<Record<string, number>> = {};
  const sumCols: Array<[string, (r: TotalWageRow) => number]> = [
    ['pieceAttendDays', r => r.pieceAttendDays],
    ['overtimeHours', r => r.overtimeHours],
    ['totalAttendHours', r => r.totalAttendHours],
    ['moveQuantity', r => r.moveQuantity],
    ['moveWage', r => r.moveWage],
    ['teamLeaderWage', r => r.teamLeaderWage],
    ['teamLeaderBonus', r => r.teamLeaderBonus],
    ['fullAttendanceBonus', r => r.fullAttendanceBonus],
    ['pieceBonus', r => r.pieceBonus],
    ['holidayBonus', r => r.holidayBonus],
    ['perfDeduction', r => r.perfDeduction],
    ['monthlyPerfTotal', r => r.monthlyPerfTotal],
    ['monthlyPieceQty', r => r.monthlyPieceQty],
    ['pieceWage', r => r.pieceWage],
    ['lingguTimedDays', r => r.lingguTimedDays],
    ['lingguTimedHours', r => r.lingguTimedHours],
    ['lingguAttendPay', r => r.lingguAttendPay],
    ['lingguTimedPay', r => r.lingguTimedPay],
    // 2026-12-15 需求 3：无产量出勤日的计时
    ['noOutputTimedDays', r => r.noOutputTimedDays],
    ['noOutputTimedHours', r => r.noOutputTimedHours],
    ['noOutputTimedPay', r => r.noOutputTimedPay],
    ['shuangbaoAttendDays', r => r.shuangbaoAttendDays],
    ['shuangbaoAttendPay', r => r.shuangbaoAttendPay],
    ['lingguTotalWage', r => r.lingguTotalWage],
    ['totalWage', r => r.totalWage],
  ];
  for (const [id, get] of sumCols) {
    sumByColumn[id] = r2(out.reduce((s, r) => s + n(get(r)), 0));
  }
  const lingguTotalWageSum = r2(out.reduce((s, r) => s + r.lingguTotalWage, 0));
  const pieceWageSum = r2(out.reduce((s, r) => s + r.pieceWage, 0));
  const totalAttendHoursSum = r1(out.reduce((s, r) => s + r.totalAttendHours, 0));
  // 合计行单小时金额按加权限值：总鹿茸菇计件工资 ÷ 总合计出勤（2026-10-29 改分子口径）
  const hourlyRateTotal = r2(totalAttendHoursSum > 0 ? pieceWageSum / totalAttendHoursSum : 0);

  return {
    rows: out,
    missingIdCardNames: missingIdCard,
    totals: { rowCount: out.length, sumByColumn, lingguTotalWageSum, pieceWageSum, totalAttendHoursSum, hourlyRateTotal },
  };
}
