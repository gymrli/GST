/**
 * 总工资核算页（2026-10-04 重构：16 列固定 → 3 栏 27 列、表头可自定义、列可拖拽排序）
 *
 * 导航：鹿茸菇生产部 → 总工资核算
 *
 * 结构：基础信息栏 7 + 出勤信息栏 4 + 工资核算栏 16 = 27 列（PRD §5）。
 * 数据来源：buildTotalWageRows（单遍建 Map 聚合，见 totalWageCalc.ts）。
 * 列配置：wageColumns.ts（持久化 total_wage_columns_v2，设置项，随上传/下载同步）。
 * 人工列：manualColumns.ts（9 个人工列，各列一个 key，本地优先合并）。
 * 导入导出：totalWageIO.ts（导出=当前列配置；导入按列名识别覆盖 9 人工列 + 核算方式）。
 *
 * 本轮下线（旧列/旧设定，localStorage key 保留不删）：
 *   借调工资 / 奖惩金额 / 加班工资 / 旧「工资设定」UI（total_wage_settings / reward_penalties /
 *   overtime_hours / time_days）。旧 key 仍在 localStorage 与 userDataBackup 清单中，仅不再驱动表格。
 *
 * 旧 key 禁止删除/改名：total_wage_settings、total_wage_reward_penalties、
 *   total_wage_overtime_hours、total_wage_time_days、total_wage_calc_modes、total_wage_excluded、
 *   total_wage_gender_overrides（保留现场，加载不报错）。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ClipboardList, Clock, Download, QrCode, RefreshCw, Settings2, SlidersHorizontal, Upload, UserMinus, Wand2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import { Button } from '@/components/ui/button';
import { ModuleRefreshButton } from '@/components/ModuleRefreshButton';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { MonthPicker } from '@/components/DatePicker';
import { usePersonnelData } from '@/components/Layout';
import { getUserScopedKey } from '@/services/userScopedStorage';
import { loadStagePieceworkRecordsV2, loadHarvestGroups, loadTeamLeaderSettings, positionPricesForMonth, loadWageCalcMode, loadEmployeePerfSettings, EMPLOYEE_PERF_CHANGED_EVENT } from '@/data/stagePiecework';
import type { IEmployeePerfSetting } from '@/data/stagePiecework';
import { loadPhase3Groups } from '@/data/stagePhase3Groups';
import { usePageActivation } from '@/hooks/usePageActive';
import { exportWageDetailWorkbook } from './wageDetailExport';
import { useStagePieceworkNames } from '@/services/stagePieceworkNames';
import type { AnyStagePieceworkRecord } from '@/data/stagePiecework';
import { buildTotalWageRows, type CalcMode, type TotalWageTotals } from './totalWageCalc';
// 2026-12-12：与人员信息 / 智能考勤共用同一套默认排序（主部门 → 子部门 → 岗位 → 入职日期）
import { sortEmployees, loadSortConfig } from '@/data/employeeSort';
import MonthlyTimedCalcPage from './MonthlyTimedCalcPage';
import { collectAutoPieceDays } from './autoPieceDays';
import {
  computeTimedCalc,
  hasGenderBaseConfigured,
  loadTimedConfigs,
  loadTimedSettings,
  padMonthKey,
  TIMED_CALC_MODES,
} from './timedCalc';
import {
  loadHolidaySettings,
  loadFullAttendanceSettings,
  loadStopDates,
  loadTeamLeaderBonus,
  productionStageOf,
  type HolidaySettingsStore,
  type FullAttendanceSettingsStore,
  type ProductionStopStore,
  type TeamLeaderBonusStore,
} from '@/services/performanceSettings';
import { loadPerfDeductions, type PerfDeductionStore } from '@/services/perfDeduction';
import {
  activeWageCustomColumns,
  loadWageCustomColumns,
  loadWageCustomColValues,
  saveWageCustomColumns,
  saveWageCustomColValues,
  setWageCustomValue,
  type IWageCustomColumn,
  type WageCustomValueStore,
} from '@/services/totalWageCustomColumns';
import {
  TOTAL_WAGE_COLUMNS,
  COLUMN_GROUP_LABELS,
  CALC_MODE_LABEL,
  loadColumnConfig,
  saveColumnConfig,
  formatMoney,
  formatFloat1,
  formatQtyAuto,
  buildCustomColumnDefs,
  buildGroupedPositionColumnDefs,
  isPositionColumnId,
  isCustomWageColumn,
  customColIdOf,
  type IColumnConfig,
  type ITotalWageColumnDef,
} from './wageColumns';
import { buildPositionQtyGroups, QTY_STAGE_ORDER } from './positionQtyColumns';
import {
  loadManualColumns,
  saveManualColumn,
  setManualValue,
  MANUAL_COLUMN_IDS,
  type ManualColumnStore,
  type ManualColumnId,
} from './manualColumns';
import ColumnSettingsDialog from './ColumnSettingsDialog';
// 2026-12-29：离职人员处理（离职删除 + 已删除名单单选/多选恢复）
import ResignedHandlingDialog from './ResignedHandlingDialog';
import PerformanceSettingsDialog from './PerformanceSettingsDialog';
import PerfDeductionDialog from './PerfDeductionDialog';
import TaskMemoDialog from './TaskMemoDialog';
import PayslipDialog from './PayslipDialog';
import { buildExportMatrix, parseImportMatrix, createColMatch } from './totalWageIO';
import DutyRangeDialog from '../StageProductionPage/sections/DutyRangeDialog';
import {
  DUTY_RANGES_CHANGED_EVENT,
  defaultLeaderRange,
  getDutyRange,
  isEmptyRange,
  loadDutyRanges,
  notifyDutyRangesChanged,
  saveDutyRanges,
  setDutyRange,
  type IDutyRange,
  type IDutyRangeStore,
} from '@/services/dutyRanges';
import { calcLeaderWageMonthly, leaderPoolOf, leaderRecordFilterOf, STAGE_KEY_OF_STAGE_LABEL } from '@/services/teamLeaderWage';
import { HARVEST_AB_SPLIT_CHANGED_EVENT, isHarvestAbSplitEnabled } from '@/services/harvestAbSplit';
import {
  TEMPORARY_LEADER_CHANGED_EVENT,
  loadTemporaryLeaderSettings,
  type ITemporaryLeaderSettings,
} from '@/services/temporaryLeader';
import { prevMonthOf } from './timedCalc';
import { rangeDays } from '@/services/dutyRanges';
import {
  loadNonPieceTimed,
  recordsOfMonth,
  summarizeNonPieceTimed,
  type NonPieceTimedStore,
} from './nonPieceTimed';
import NonPieceTimedDialog from './NonPieceTimedDialog';

/** 保留的旧 localStorage key（禁止删除/改名；本轮仅不再驱动表格） */
const SETTINGS_KEY = 'total_wage_settings';            // 旧「工资设定」（下线）
const OVERTIME_KEY = 'total_wage_overtime_hours';      // 旧加班小时（下线，语义并入出勤超时）
const REWARDS_KEY = 'total_wage_reward_penalties';     // 旧奖惩金额（下线）
const TIMEDAYS_KEY = 'total_wage_time_days';           // 旧计时天数（下线）
const MODES_KEY = 'total_wage_calc_modes';             // 单人核算方式（保留使用）
const EXCLUDED_KEY = 'total_wage_excluded';            // 已删除（排除）人员（保留使用）
const GENDER_KEY = 'total_wage_gender_overrides';      // 性别手动强制设定（保留使用）

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(getUserScopedKey(key));
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as T) };
  } catch { return fallback; }
}
function saveJson(key: string, value: unknown): void {
  try { localStorage.setItem(getUserScopedKey(key), JSON.stringify(value)); } catch { /* ignore */ }
}

/** 总表勾选框列宽（px，恒冻结在最左） */
const WAGE_CHECKBOX_WIDTH = 40;

/**
 * 总表最小列宽（px）
 *
 * 2026-11-06：工资核算总表改为「各列等宽（水平平均分布）、内容居中」。
 * 列数很多（30+）时容器必然放不下，统一锁到该值后横向滚动；
 *100px ≈ 8 个 12px 汉字，「计件出勤（天）」这类 7 字表头可单行显示，
 * 金额（12,345.67）/ 姓名 / 岗位都有余量。
 */
const WAGE_MIN_COLUMN_WIDTH = 100;

export default function TotalWagePage() {
  const { employees, attendanceRecords } = usePersonnelData();
  /**
   * 排序后的人员（2026-12-12）
   *
   * 工资表按 employees 顺序生成行：不排序的话，工资表顺序与人员信息 /
   * 智能考勤对不上（同一个人三个页面三个位置）。这里用同一个 sortEmployees，
   * 手动排序（人员信息里设过）也一并生效，三页始终一致。
   */
  const sortedEmployees = useMemo(
    () => sortEmployees(employees, loadSortConfig()),
    [employees],
  );
  // 阶段显示名（工资核算明细表各阶段子表命名用）
  const { displayName: stageDisplayName, names: stageNames } = useStagePieceworkNames();

  // 部门筛选：只识别/选择当前生产部「人员信息」中实际录入的主部门（去重升序）；'' = 全部主部门
  const [deptFilter, setDeptFilter] = useState('');
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  /** 2026-10-19：新增「包月计时核算」功能页（与总表并列） */
  const [tab, setTab] = useState<'wage' | 'timed'>('wage');
  /** 包月计时核算设定变更计数（触发总表重算） */
  const [timedTick, setTimedTick] = useState(0);
  const [modes, setModes] = useState<Record<string, Record<string, CalcMode>>>(() => loadJson(MODES_KEY, {}));
  const [excluded, setExcluded] = useState<Record<string, Record<string, boolean>>>(() => loadJson(EXCLUDED_KEY, {}));
  const [genderOverrides, setGenderOverrides] = useState<Record<string, '男' | '女'>>(() => loadJson(GENDER_KEY, {}));
  const [genderDrafts, setGenderDrafts] = useState<Record<string, '' | '男' | '女'>>({});
  const [manual, setManual] = useState<ManualColumnStore>(() => loadManualColumns());
  const [columnConfig, setColumnConfig] = useState<IColumnConfig>(() => loadColumnConfig());
  /**
   * 非计件计时录入（2026-12-05）：绩效考核旁入口，按月份归档。
   * 小时叠加到「鹿茸菇计时（小时）」、按 13 元/小时计薪，记录写任务备忘录。
   */
  const [nonPieceStore, setNonPieceStore] = useState<NonPieceTimedStore>(() => loadNonPieceTimed());
  const [nonPieceOpen, setNonPieceOpen] = useState(false);
  const [columnDialogOpen, setColumnDialogOpen] = useState(false);
  /** 2026-12-29：离职人员处理弹窗（离职删除 + 已删除名单恢复） */
  const [resignedDialogOpen, setResignedDialogOpen] = useState(false);

  // 手动/外部数据变更触发重算的计数器（修复②：阶段计件记录实时刷新）
  const [dataTick, setDataTick] = useState(0);

  // ===== 2026-10-14 增量：绩效设置 / 绩效考核扣除 / 自定义列 / 任务备忘 =====
  const [perfSettingsOpen, setPerfSettingsOpen] = useState(false);
  const [perfDeductionOpen, setPerfDeductionOpen] = useState(false);
  const [memoOpen, setMemoOpen] = useState(false);
  /** 2026-12-24：工资条（微信扫码查看）弹窗 */
  const [payslipOpen, setPayslipOpen] = useState(false);
  const [holidaySettings, setHolidaySettings] = useState<HolidaySettingsStore>(() => loadHolidaySettings());
  const [fullAttendanceSettings, setFullAttendanceSettings] = useState<FullAttendanceSettingsStore>(() => loadFullAttendanceSettings());
  const [stopDates, setStopDates] = useState<ProductionStopStore>(() => loadStopDates());
  // 2026-10-21：班长绩效设置（每人一组，最多 10 组）
  const [teamLeaderBonus, setTeamLeaderBonus] = useState<TeamLeaderBonusStore>(() => loadTeamLeaderBonus());
  const [perfDeductions, setPerfDeductions] = useState<PerfDeductionStore>(() => loadPerfDeductions());
  const [customColumns, setCustomColumns] = useState<IWageCustomColumn[]>(() => loadWageCustomColumns());
  const [customColValues, setCustomColValues] = useState<WageCustomValueStore>(() => loadWageCustomColValues());

  /** 绩效设置 / 考核扣除弹窗保存后重读存储，触发重算 */
  const reloadPerfData = () => {
    setHolidaySettings(loadHolidaySettings());
    setFullAttendanceSettings(loadFullAttendanceSettings());
    setStopDates(loadStopDates());
    setTeamLeaderBonus(loadTeamLeaderBonus());
    setPerfDeductions(loadPerfDeductions());
  };
  const [nameQuery, setNameQuery] = useState('');
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set());
  const [batchMode, setBatchMode] = useState<CalcMode | ''>('');
  const [batchNamesText, setBatchNamesText] = useState('');

  const monthKey = `${year}-${month}`;

  // 人员信息中实际录入的主部门（去重升序）
  const departmentOptions = useMemo(
    () => Array.from(new Set(employees.map(e => e.department).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'zh')),
    [employees],
  );

  // ============ 阶段计件记录（当月聚合数据源；year/month 变化时重读） ============
  // 修复②：依赖 dataTick，使同端其他入口写入 / 服务端同步合入 / 备份恢复 / 浮窗录入后页面停留期间也能重算。
  const stageRecords = useMemo<AnyStagePieceworkRecord[]>(() => {
    try { return loadStagePieceworkRecordsV2(loadHarvestGroups()); } catch { return []; }
  }, [year, month, dataTick]);

  // 修复②：监听跨标签页 storage、项目内 capacity 数据变更自定义事件、以及回到前台时的可见性变化，任一触发即重算计件数据。
  // 注意 attendanceRecords 来自 usePersonnelData 上下文，本身响应式，不在此处理。
  // 2026-11-06 Keep-Alive：页面不再随路由卸载，从阶段计件等页面切回时重读计件记录
  usePageActivation(() => {
    setDataTick(t => t + 1);
    // 2026-12-21：基础台账处罚联动会写入绩效考核扣除，切回本页时重读
    setPerfDeductions(loadPerfDeductions());
  });

  useEffect(() => {
    const bump = () => setDataTick(t => t + 1);
    const onVisibility = () => { if (document.visibilityState === 'visible') bump(); };
    window.addEventListener('storage', bump);
    window.addEventListener('mogu-capacity-data-change', bump);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('storage', bump);
      window.removeEventListener('mogu-capacity-data-change', bump);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;

  /**
   * 自动采集：其他阶段计件日（2026-10-22）
   *
   * 本阶段人员在其他阶段有计件产量的日期 → 当日出勤/加班不计入包月计时，
   * 自动按「混合」核算，并把天数/超时计入出勤信息栏。
   */
  const autoPieceDays = useMemo(
    () => collectAutoPieceDays({ year, month, employees, stageRecords, names: stageNames }),
    [year, month, employees, stageRecords, stageNames],
  );

  /**
   * 停产日判定（2026-10-23）：任意阶段（含本人所属阶段）有计件产量的日期。
   *
   * 停产日若当日有计件记录 → 该日按计件核算；无计件记录 → 正常计入计时出勤/计时小时。
   */
  const anyPieceDays = useMemo(
    () => collectAutoPieceDays({ year, month, employees, stageRecords, names: stageNames, includeOwnStage: true }),
    [year, month, employees, stageRecords, stageNames],
  );

  // 智能考勤按「人员 + 日期」去重后，选定月各人加班小时合计（按 employeeId）
  const attendanceOvertimeById = useMemo(() => {
    const seen = new Map<string, Map<string, number>>();
    for (const r of attendanceRecords) {
      if (typeof r.date !== 'string' || !r.date.startsWith(monthPrefix)) continue;
      let em = seen.get(r.employeeId);
      if (!em) { em = new Map(); seen.set(r.employeeId, em); }
      em.set(r.date, r.overtimeHours || 0);
    }
    const map = new Map<string, number>();
    for (const [empId, em] of seen) {
      let sum = 0;
      for (const v of em.values()) sum += v || 0;
      map.set(empId, sum);
    }
    return map;
  }, [attendanceRecords, monthPrefix]);

  const excludedNames = useMemo(
    () => new Set(Object.keys(excluded[monthKey] || {})),
    [excluded, monthKey],
  );

  // ============ 聚合行（单遍建 Map） ============
  // ========== 人员薪资强制设定（2026-11-22） ==========
  /**
   * 员工绩效设置（2026-11-27 新增）：姓名 + 每日绩效金额。
   * 与「人员薪资强制设定」同款监听，设置页改完立即反映到本表。
   */
  const [employeePerfSettings, setEmployeePerfSettings] = useState<IEmployeePerfSetting[]>(
    () => loadEmployeePerfSettings(),
  );
  /**
   * 鲜菇采收 A/B 分组制度开关（2026-12-17，默认关闭）
   *
   * 开关在「阶段计件 → 后段 → 鲜菇采收计件 → 组别配置」里切换，
   * 保存后广播事件，本页立即按新口径重算第 14 列（班组长）。
   */
  const [harvestAbSplitEnabled, setHarvestAbSplitEnabled] = useState<boolean>(
    () => isHarvestAbSplitEnabled(),
  );
  useEffect(() => {
    const reload = () => setHarvestAbSplitEnabled(isHarvestAbSplitEnabled());
    window.addEventListener(HARVEST_AB_SPLIT_CHANGED_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(HARVEST_AB_SPLIT_CHANGED_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);
  useEffect(() => {
    const reload = () => setEmployeePerfSettings(loadEmployeePerfSettings());
    window.addEventListener(EMPLOYEE_PERF_CHANGED_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(EMPLOYEE_PERF_CHANGED_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);

  const [dutyStore, setDutyStore] = useState<IDutyRangeStore>(() => loadDutyRanges());
  useEffect(() => {
    const reload = () => setDutyStore(loadDutyRanges());
    window.addEventListener(DUTY_RANGES_CHANGED_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(DUTY_RANGES_CHANGED_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);
  const dutyMonth = useMemo(() => dutyStore[`${year}-${month}`] || {}, [dutyStore, year, month]);
  /** 临时班/组长任职（2026-12-07）：设置页保存后本表自动按新口径重算 */
  const [temporaryLeader, setTemporaryLeader] = useState<ITemporaryLeaderSettings>(
    () => loadTemporaryLeaderSettings(),
  );
  useEffect(() => {
    const reload = () => setTemporaryLeader(loadTemporaryLeaderSettings());
    window.addEventListener(TEMPORARY_LEADER_CHANGED_EVENT, reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(TEMPORARY_LEADER_CHANGED_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);
  const [dutyName, setDutyName] = useState<string | null>(null);
  const [dutyDefaultLeader, setDutyDefaultLeader] = useState<{ from?: number; to?: number }>({});
  const dutyDaysInMonth = new Date(year, month, 0).getDate();

  /**
   * 打开设定弹窗（2026-11-22）：无已保存设定时，上月已是班组长 → 班组长日期默认整月。
   */
  const openDutyDialog = (name: string) => {
    setDutyName(name);
    const saved = getDutyRange(dutyStore, year, month, name);
    if (!isEmptyRange(saved)) { setDutyDefaultLeader({}); return; }
    const tl = loadTeamLeaderSettings();
    let was = tl.monitor.leaders.includes(name) || tl.groupLeader.leaders.includes(name);
    if (was) {
      const prev = prevMonthOf(year, month);
      const emp = employees.find(e => (e.name || '').trim() === name);
      const stageKey = emp ? STAGE_KEY_OF_STAGE_LABEL[productionStageOf(emp.department || '')] : '';
      const res = calcLeaderWageMonthly({
        leaderName: name,
        department: emp?.department || '',
        year: prev.year,
        month: prev.month,
        stageRecords,
        employees,
        attendanceRecords,
        coefficient: 1,
        recordFilter: stageKey ? leaderRecordFilterOf(stageKey) : undefined,
        poolOf: stageKey ? leaderPoolOf(stageKey) : undefined,
        // 2026-12-09：与工资核算同口径（按记录所在阶段归属）
        recordStageOnly: true,
      });
      was = res.total > 0;
    }
    setDutyDefaultLeader(defaultLeaderRange(was, dutyDaysInMonth));
  };

  /** 保存设定：写存储 + 广播，两页同时按新口径重算 */
  const handleDutySave = (range: IDutyRange) => {
    if (!dutyName) return;
    const next = setDutyRange(dutyStore, year, month, dutyName, range);
    setDutyStore(next);
    saveDutyRanges(next);
    notifyDutyRangesChanged();
    toast.success(`已保存「${dutyName}」的薪资设定，工资核算已按新口径重算`);
  };

  /** 非计件计时录入：当前月的按人汇总（小时 + 明细备注） */
  const nonPieceMonthKey = `${year}-${String(month).padStart(2, '0')}`;
  const nonPieceSummary = useMemo(
    () => summarizeNonPieceTimed(recordsOfMonth(nonPieceStore, nonPieceMonthKey)),
    [nonPieceStore, nonPieceMonthKey],
  );

  const buildParams = useMemo(() => ({
    year,
    month,
    // 行顺序 = 排序结果（与人员信息 / 智能考勤同口径）
    employees: sortedEmployees,
    attendanceRecords,
    stageRecords,
    manual,
    modes: modes[monthKey] || {},
    genderOverrides,
    attendanceOvertimeById,
    excludedNames,
    teamLeader: loadTeamLeaderSettings(),
    deptFilter,
    positionPrices: positionPricesForMonth(year, month),
    harvestGroups: loadHarvestGroups(),
    // 2026-10-25：第三阶段搔菌小组（岗位设置 / ①不参与平均值 / ②不参与本人计件工资）
    phase3Groups: loadPhase3Groups(),
    wageCalcMode: loadWageCalcMode(),
    holidaySettings,
    fullAttendanceSettings,
    stopDates,
    teamLeaderBonus,
    perfDeductions,
    customColumns,
    customValues: customColValues,
    autoPieceDays,
    // 2026-11-22：人员薪资强制设定（计时出勤日期 / 班组长日期）
    dutyRanges: dutyMonth,
    // 2026-12-07：临时班/组长任职（临时部门 + 起止时间 + 系数）
    temporaryLeader,
    // 2026-11-27：员工绩效设置（姓名 + 每日绩效金额）
    employeePerfSettings,
    // 2026-12-05：非计件计时录入（小时叠加到鹿茸菇计时）
    nonPieceTimed: nonPieceSummary,
    // 2026-12-17：鲜菇采收 A/B 分组制度（默认关闭；关闭时口径与原来完全一致）
    harvestAbSplitEnabled,
  }), [year, month, sortedEmployees, attendanceRecords, stageRecords, manual, modes, genderOverrides, attendanceOvertimeById, excludedNames, deptFilter, monthKey, holidaySettings, fullAttendanceSettings, stopDates, teamLeaderBonus, perfDeductions, customColumns, customColValues, autoPieceDays, dutyMonth, employeePerfSettings, nonPieceSummary, temporaryLeader, harvestAbSplitEnabled]);

  const { rows: baseRows, missingIdCardNames } = useMemo(
    () => buildTotalWageRows(buildParams),
    [buildParams],
  );

  /**
   * 包月计时核算（2026-10-19 需求 3.6）：名单从总工资核算行中取，
   * 命中的人员鹿茸菇四项只读取值；未命中（纯计件）的人员保留历史人工值。
   */
  const timedCalc = useMemo(() => {
    const settings = loadTimedSettings();
    const configs = loadTimedConfigs();
    // 包月计时配置按月键已统一补零（YYYY-MM），避免与历史 YYYY-M 写法混用
    const timedMonthKey = padMonthKey(`${year}-${month}`);
    const monthCfg = configs[timedMonthKey] || {};
    /**
     * 2026-11-22：人员薪资设定里「计时出勤日期」→ 这些天必须按计时核算，
     * 把日号并入 restoreDates（覆盖「其他阶段计件日自动扣除」）。
     */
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
    // 月份键原本不存在时也要挂回去，否则上面的注入会被丢掉
    configs[timedMonthKey] = monthCfg;
    const list = computeTimedCalc({
      year,
      month,
      rows: baseRows.map(r => ({ name: r.name, mode: r.mode, employeeId: r.employeeId })),
      employees,
      attendanceRecords,
      settings,
      configs,
      stopDates,
      autoPieceDays,
      pieceDays: anyPieceDays,
    });
    /**
     * 只接管「已配置」的人员：本人有月度设定、或填过底薪、或已设计时单价。
     * 未配置的沿用总表原有手工录入值，避免升级后历史计时数据被 0 覆盖。
     */
    const hourlyRate = Number(settings.hourlyRate) || 0;
    // 2026-10-24：设置过男/女工底薪 → 全员按性别底薪接管
    const genderBaseOn = hasGenderBaseConfigured(settings);
    return new Map(
      list
        .filter(r => monthCfg[r.name] !== undefined || (Number(settings.baseSalaries[r.name]) || 0) > 0 || hourlyRate > 0 || genderBaseOn)
        .map(r => [r.name, r]),
    );
    // timedTick：包月计时核算页改动后重算
  }, [baseRows, employees, attendanceRecords, year, month, timedTick, stopDates, autoPieceDays, anyPieceDays, dutyMonth]);

  const rows = useMemo(
    () => (timedCalc.size === 0 ? baseRows : buildTotalWageRows({ ...buildParams, timedCalc }).rows),
    [baseRows, buildParams, timedCalc],
  );

  /**
   * 2026-12-15：包月计时核算已覆盖的日期（姓名 → 日号[]）
   *
   * 这些天已发过「出勤工资 / 计时工资」；「非计件计时录入」若落在这些天会重复发薪
   * → 工资核算里按日去重，录入面板据此提示并扣掉被忽略的小时。
   */
  const timedCoveredDaysByName = useMemo(() => {
    const out: Record<string, number[]> = {};
    for (const [nm, r] of timedCalc) {
      // 与工资核算同口径：只有包月真的发了钱（出勤工资 / 计时工资 > 0）才算覆盖
      if (!(Number(r.attendPay) > 0 || Number(r.timedPay) > 0)) continue;
      const days = r.days.filter(c => c.counted).map(c => c.day);
      if (days.length > 0) out[nm] = days;
    }
    return out;
  }, [timedCalc]);

  // 姓名模糊查询过滤（双向包含），表格展示与导出均使用过滤结果
  const displayRows = useMemo(() => {
    const q = nameQuery.trim();
    if (!q) return rows;
    return rows.filter(r => r.name.includes(q) || q.includes(r.name));
  }, [rows, nameQuery]);

  // 显示列（按列配置 order 过滤 hidden；计算恒按 column.id 绑定；自定义列自动追加到末尾）
  /**
   * 计件产量 / 金额列（2026-12-03 改为**按阶段归并**）
   *
   * 口径（用户定案）：
   *   一阶段 → 装袋产量；二阶段 → 接种产量、转库产量；
   *   三阶段 → 搔菌产量（上架人员的上架产量并入）、喷水产量；
   *   四阶段 → 鲜菇采收、鲜菇包装、切根包装、下架产量。
   * 归并规则见 `positionQtyColumns.ts`：一列可由多个岗位合并（列值 = 组内岗位之和），
   * 阶段内未命中规则的岗位单独兜底成列，保证数据不丢。
   * 只在当月出现过数据的岗位才成列；显隐 / 排序在「列设置」里按阶段勾选。
   */
  const positionColumnDefs = useMemo(() => {
    const dataNames = new Set<string>();
    for (const r of rows) {
      Object.keys(r.positionQty || {}).forEach(n => dataNames.add(n));
      Object.keys(r.positionWage || {}).forEach(n => dataNames.add(n));
    }
    if (dataNames.size === 0) return [];
    const store = positionPricesForMonth(year, month);
    const ordered: Array<{ name: string; unit: string; stage: string }> = [];
    const seen = new Set<string>();
    // 阶段顺序按业务顺序（一 → 二 → 三 → 四 → 烘干 → 鲜菇包装），同阶段内按岗位设置顺序
    const stageKeys = [
      ...QTY_STAGE_ORDER.filter(k => (store as Record<string, unknown>)[k] !== undefined),
      ...Object.keys(store).filter(k => !QTY_STAGE_ORDER.includes(k)),
    ];
    for (const key of stageKeys) {
      for (const p of (store as Record<string, Array<{ name: string; unit: string }>>)[key] || []) {
        if (!p?.name || seen.has(p.name) || !dataNames.has(p.name)) continue;
        seen.add(p.name);
        ordered.push({ name: p.name, unit: p.unit, stage: key });
      }
    }
    // 价格配置里已删除、但当月仍有记录的岗位：单位用「件」占位，保证历史数据可见
    for (const n of dataNames) {
      if (seen.has(n)) continue;
      ordered.push({ name: n, unit: '件', stage: '' });
    }
    return buildGroupedPositionColumnDefs(buildPositionQtyGroups(ordered));
  }, [rows]);

  /**
   * 2026-12-05：岗位列默认顺序**一次性迁移**
   *
   * 用户定案：计件产量列按「装袋 → 接种 → 搔菌 → 三阶段新增 → 下架 → 鲜菇采收 → 鲜菇包装
   * → 切根包装 → 切根袋装 → 四阶段新增」排完，再依次排对应金额列，整体紧跟出勤信息栏。
   * 老配置里岗位列散落在「计件工资」之后，这里只迁移一次（版本标记），之后保留用户拖拽结果。
   */
  const POSITION_ORDER_VER_KEY = 'total_wage_position_order_ver';
  useEffect(() => {
    if (positionColumnDefs.length === 0) return;
    const key = getUserScopedKey(POSITION_ORDER_VER_KEY);
    let cur = '0';
    try { cur = localStorage.getItem(key) || '0'; } catch { /* ignore */ }
    if (cur === '2') return;
    const posIds = positionColumnDefs.map(d => d.id as string);
    const rest = (columnConfig.order as string[]).filter(id => !isPositionColumnId(id));
    const anchor = rest.indexOf('moveQuantity');
    const order = anchor >= 0
      ? [...rest.slice(0, anchor), ...posIds, ...rest.slice(anchor)]
      : [...rest, ...posIds];
    const next: IColumnConfig = { order: order as IColumnConfig['order'], hidden: columnConfig.hidden };
    setColumnConfig(next);
    saveColumnConfig(next);
    try { localStorage.setItem(key, '2'); } catch { /* ignore */ }
  }, [positionColumnDefs, columnConfig]);

  const orderedColumns = useMemo<ITotalWageColumnDef[]>(() => {
    const defById = new Map<string, ITotalWageColumnDef>(
      TOTAL_WAGE_COLUMNS.map(c => [c.id as string, c]),
    );
    for (const d of buildCustomColumnDefs(customColumns)) defById.set(d.id as string, d);
    for (const d of positionColumnDefs) defById.set(d.id as string, d);
    const hidden = new Set<string>(columnConfig.hidden as string[]);
    let order = [...columnConfig.order] as string[];
    // 2026-12-21：同名「本月绩效合计」自定义列已由系统内置只读列替代，不再参与排序/显示
    for (const c of activeWageCustomColumns(customColumns)) {
      const id = `custom:${c.id}`;
      if (!order.includes(id)) order.push(id);
    }
    /**
     * 当月新出现的岗位列：产量列插到最后一个产量列之后，金额列插到最后一个金额列之后；
     * 尚无岗位列时分别插在「移库产量 / 移库金额」之前（保持产量区、金额区各自连续）。
     * 2026-12-05：原先把缺失列统一插到「计件工资」之后，导致新列跑到工资区中段。
     */
    const missingPos = positionColumnDefs.map(d => d.id as string).filter(id => !order.includes(id));
    if (missingPos.length > 0) {
      const next = [...order];
      const insertGroup = (ids: string[], isQty: boolean) => {
        if (ids.length === 0) return;
        let last = -1;
        next.forEach((id, i) => { if (id.startsWith(isQty ? 'hp:' : 'hw:')) last = i; });
        let at = next.length;
        if (last >= 0) at = last + 1;
        else {
          const anchor = next.indexOf(isQty ? 'moveQuantity' : 'moveWage');
          if (anchor >= 0) at = anchor;
        }
        next.splice(at, 0, ...ids);
      };
      insertGroup(missingPos.filter(i => i.startsWith('hp:')), true);
      insertGroup(missingPos.filter(i => i.startsWith('hw:')), false);
      order = next;
    }
    return order
      .filter(id => !hidden.has(id))
      .map(id => defById.get(id))
      .filter((c): c is ITotalWageColumnDef => !!c);
  }, [columnConfig, customColumns, positionColumnDefs]);

  // 分组表头分段（colSpan = 当前连续同组列数）
  const groupSegments = useMemo(() => {
    const segs: Array<{ group: string; label: string; span: number }> = [];
    let i = 0;
    while (i < orderedColumns.length) {
      const g = orderedColumns[i].group;
      let j = i;
      while (j + 1 < orderedColumns.length && orderedColumns[j + 1].group === g) j += 1;
      segs.push({ group: g, label: COLUMN_GROUP_LABELS[g], span: j - i + 1 });
      i = j + 1;
    }
    return segs;
  }, [orderedColumns]);

  // ============ 修复①：基础信息栏冻结列（Excel 冻结窗格效果） ============
  // 冻结范围 = 勾选框列（恒冻结） + orderedColumns 中从第 0 列开始的连续 group==='basic' 前缀列（遇首个非 basic 即停）。
  const freezeCount = useMemo(() => {
    let n = 0;
    for (const c of orderedColumns) {
      if (c.group === 'basic') n += 1; else break;
    }
    return n;
  }, [orderedColumns]);

  // 分组表头是否整段冻结：仅当该段完全落在冻结前缀内（segStart + span <= freezeCount）才冻结段头；
  // 横跨冻结/非冻结的段头不冻结（符合需求：段头不串位）。
  const segInfo = useMemo(() => {
    let start = 0;
    return groupSegments.map(seg => {
      const end = start + seg.span;
      const frozen = end <= freezeCount;
      const isRightEdge = frozen && end === freezeCount; // 段头右缘=最右冻结列
      const info = { seg, start, frozen, isRightEdge };
      start = end;
      return info;
    });
  }, [groupSegments, freezeCount]);

  // 冻结列左偏移（相对 table，运行时测量；列宽由内容决定，无固定宽度）  // 2026-10-19 修复：改为测量「实际 left 宽度」，不再用 getBoundingClientRect().left。
  // 原因：冻结列本身 position:sticky，横向滚动后其 left 已经被固定在吸附位置上，
  // 拿到的偏移量会「塌成 0」→ 后续冻结列全部叠在第 0 列位置，表现为基础信息栏文字互相叠字、竖线错位。
  // 改用 offsetWidth / getBoundingClientRect().width 后结果与滚动位置无关，任何横向位置都稳定。
  // ============ 各列等宽（2026-11-06 用户口径：各列之间水平平均分布、单项列居中） ============
  // 列宽不再由字段类型/内容决定：容器够宽时按可见列数均分并铺满（右侧不留空白），
  // 不够宽时统一锁最小列宽，超出部分交给外层唯一的横向滚动条；
  // 冻结列左偏移仍在运行时测量（列宽变了也会自动重算）。
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [tableViewportWidth, setTableViewportWidth] = useState(0);

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const measure = () => setTableViewportWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  /** 等宽列宽：容器宽 − 左右内边距(px-4) − 勾选框列，再按可见列数均分 */
  const wageColumnWidth = useMemo(() => {
    const available = tableViewportWidth - 32 - WAGE_CHECKBOX_WIDTH;
    if (tableViewportWidth <= 0 || orderedColumns.length === 0 || available <= 0) return WAGE_MIN_COLUMN_WIDTH;
    return Math.max(WAGE_MIN_COLUMN_WIDTH, Math.floor(available / orderedColumns.length));
  }, [tableViewportWidth, orderedColumns.length]);

  /** 表格总宽（勾选框列 + 各可见列等宽） */
  const wageTableWidth = WAGE_CHECKBOX_WIDTH + orderedColumns.length * wageColumnWidth;

  const tableRef = useRef<HTMLTableElement>(null);
  const [colLeft, setColLeft] = useState<number[]>([]);
  const rafRef = useRef<number>(0);

  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    const measure = () => {
      const headerCells = table.querySelectorAll<HTMLTableCellElement>('thead tr:nth-of-type(2) th');
      if (headerCells.length === 0) return;
      // 2026-10-22 修复「基础信息栏自动折叠」：
      // 第 2 行表头不含勾选框列（它 rowSpan=2 只在第 1 行），若从 0 开始累加，
      // 首列会正好压在勾选框上、后续每列都左移一个列宽 → 冻结列互相叠字。
      // 因此累加起点必须加上勾选框列宽度。
      const firstCell = table.querySelector<HTMLTableCellElement>('thead tr:nth-of-type(1) th');
      let acc = firstCell ? firstCell.getBoundingClientRect().width : 0;
      const lefts: number[] = [];
      headerCells.forEach(th => {
        lefts.push(Math.round(acc));
        acc += th.getBoundingClientRect().width;
      });
      setColLeft(prev => {
        if (prev.length === lefts.length && prev.every((v, i) => v === lefts[i])) return prev;
        return lefts;
      });
    };
    // RAF 防抖，避免每次渲染/ResizeObserver 抖动
    const schedule = () => {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(measure);
    };
    schedule();
    const ro = new ResizeObserver(schedule);
    ro.observe(table);
    // 内容宽度变化（如字体/窗口缩放）也重测
    window.addEventListener('resize', schedule);
    // 字体加载完成后再测一次：字体度量变化会改变列宽，漏测会导致偏移量前后不一致
    let cancelled = false;
    document.fonts?.ready.then(() => { if (!cancelled) schedule(); }).catch(() => {});
    const retry = window.setTimeout(schedule, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(retry);
      ro.disconnect();
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(rafRef.current);
    };
  }, [orderedColumns, displayRows]);

  // 勾选框列恒冻结（left:0）。列配置变化 / 数据变化已触发上面重测；这里仅算「最右冻结列」用于分隔线。
  // 冻结前缀为空（freezeCount===0，即用户把工资列拖到最前）时，勾选框列即为最右冻结列。
  const checkboxIsRightEdge = freezeCount === 0;
  // 第 i 列（orderedColumns 索引）的冻结左偏移
  const frozenLeft = (i: number): number => colLeft[i] ?? 0;

  // 合计（按当前显示行；比率列单小时金额按加权限值：总鹿茸菇计件工资 ÷ 总合计出勤）
  const displayTotals: TotalWageTotals = useMemo(() => {
    const lingguTotalWageSum = Number(displayRows.reduce((s, r) => s + r.lingguTotalWage, 0).toFixed(2));
    // 单小时金额分子（2026-10-29 用户口径）= 鹿茸菇计件工资
    const pieceWageSum = Number(displayRows.reduce((s, r) => s + r.pieceWage, 0).toFixed(2));
    const totalAttendHoursSum = Number(displayRows.reduce((s, r) => s + r.totalAttendHours, 0).toFixed(1));
    const hourlyRateTotal = Number((totalAttendHoursSum > 0 ? pieceWageSum / totalAttendHoursSum : 0).toFixed(2));
    return {
      rowCount: displayRows.length,
      sumByColumn: {},
      lingguTotalWageSum,
      pieceWageSum,
      totalAttendHoursSum,
      hourlyRateTotal,
    };
  }, [displayRows]);

  /** 合计行单元格取值（比率列单小时金额用加权限值） */
  const colTotalValue = (col: ITotalWageColumnDef): string | number => {
    if (col.id === 'seq') return '';
    if (col.id === 'name') return `合计（${displayRows.length} 人）`;
    if (col.id === 'hourlyRate') return formatMoney(displayTotals.hourlyRateTotal);
    if (col.type === 'text' || col.type === 'edit-text') return '';
    // 产量列按天去重：合计取「计入合计的产量」，而不是各行显示值相加（2026-12-03）
    if (col.totalGet) {
      const sum = displayRows.reduce((s, r) => s + (Number(col.totalGet!(r)) || 0), 0);
      // 2026-12-05：产量可为分摊小数（3.33 袋），合计按自适应小数显示，不再一律取整
      return formatQtyAuto(sum);
    }
    const sum = displayRows.reduce((s, r) => s + (Number(col.get(r)) || 0), 0);
    if (col.decimals === 2) return formatMoney(sum);
    if (col.decimals === 1) return formatFloat1(sum);
    return String(Math.round(sum));
  };

  // ============ 核算方式 / 删除 / 人工列 ============
  const updateMode = (name: string, mode: CalcMode) => {
    const next = { ...modes, [monthKey]: { ...(modes[monthKey] || {}), [name]: mode } };
    setModes(next);
    saveJson(MODES_KEY, next);
  };

  const applyBatchMode = () => {
    if (!batchMode || rows.length === 0) return;
    const nextMap = { ...(modes[monthKey] || {}) };
    for (const r of rows) nextMap[r.name] = batchMode as CalcMode;
    const next = { ...modes, [monthKey]: nextMap };
    setModes(next);
    saveJson(MODES_KEY, next);
    toast.success(`已将当前部门 ${rows.length} 名人员核算方式整体调整为「${CALC_MODE_LABEL[batchMode as CalcMode]}」`);
    setBatchMode('');
  };

  const batchNames = useMemo(
    () => Array.from(new Set(batchNamesText.split(/[\s,，、;；/|]+/).map(s => s.trim()).filter(Boolean))),
    [batchNamesText],
  );

  const applyBatchModeByNames = () => {
    if (!batchMode || batchNames.length === 0) return;
    const knownNames = new Set(employees.map(e => (e.name ?? '').trim()).filter(Boolean));
    const matched: string[] = [];
    const unknown: string[] = [];
    const nextMap = { ...(modes[monthKey] || {}) };
    for (const n of batchNames) {
      if (knownNames.has(n)) { nextMap[n] = batchMode as CalcMode; matched.push(n); }
      else unknown.push(n);
    }
    if (matched.length === 0) {
      toast.error(`未匹配到人员：${unknown.join('、')}`);
      return;
    }
    const next = { ...modes, [monthKey]: nextMap };
    setModes(next);
    saveJson(MODES_KEY, next);
    if (unknown.length > 0) {
      toast.warning(`已将 ${matched.length} 名人员核算方式设为「${CALC_MODE_LABEL[batchMode as CalcMode]}」；未匹配到人员：${unknown.join('、')}`);
    } else {
      toast.success(`已将 ${matched.length} 名人员核算方式设为「${CALC_MODE_LABEL[batchMode as CalcMode]}」`);
    }
    setBatchNamesText('');
  };

  const deleteSelected = () => {
    if (selectedNames.size === 0) return;
    const nextMap = { ...(excluded[monthKey] || {}) };
    for (const n of selectedNames) nextMap[n] = true;
    const next = { ...excluded, [monthKey]: nextMap };
    setExcluded(next);
    saveJson(EXCLUDED_KEY, next);
    toast.success(`已删除 ${selectedNames.size} 名人员（可在「离职人员处理」弹窗中单选/多选恢复）`);
    setSelectedNames(new Set());
  };

  /**
   * 2026-12-29：离职人员处理弹窗 → 删除（写入当月排除名单）
   *
   * 与「删除所选」同一份存储（total_wage_excluded，按 monthKey 归档），
   * 只是入口换成「当月离职人员」自动名单，避免人工逐行勾选。
   */
  const handleResignedDelete = (targetMonthKey: string, names: string[]) => {
    if (names.length === 0) return;
    const nextMap = { ...(excluded[targetMonthKey] || {}) };
    for (const n of names) nextMap[n] = true;
    const next = { ...excluded, [targetMonthKey]: nextMap };
    setExcluded(next);
    saveJson(EXCLUDED_KEY, next);
    // 被删人员若当前正被勾选，同步清掉，避免残留选中态
    setSelectedNames(prev => {
      const nextSel = new Set(prev);
      names.forEach(n => nextSel.delete(n));
      return nextSel;
    });
  };

  /**
   * 2026-12-29：离职人员处理弹窗 → 恢复（从各月份排除名单移除）
   *
   * 只删 total_wage_excluded 里的姓名标记，不动考勤 / 计件 / 人工列任何数据；
   * 恢复后该人员只要当月有出勤或计件，就会重新出现在工资核算总表里。
   */
  const handleResignedRestore = (targets: Record<string, string[]>) => {
    const next: Record<string, Record<string, boolean>> = { ...excluded };
    let changed = false;
    for (const [mk, names] of Object.entries(targets)) {
      const map = next[mk];
      if (!map || names.length === 0) continue;
      const nextMap = { ...map };
      for (const n of names) {
        if (nextMap[n] !== undefined) { delete nextMap[n]; changed = true; }
      }
      // 空月份键直接移除，避免遗留 { '2026-3': {} } 这种脏数据
      if (Object.keys(nextMap).length === 0) delete next[mk];
      else next[mk] = nextMap;
    }
    if (!changed) return;
    setExcluded(next);
    saveJson(EXCLUDED_KEY, next);
  };

  const toggleRowSelected = (name: string) => {
    setSelectedNames(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  };

  /** 人工列逐格编辑：写入内存 + 持久化该列（本地优先合并） */
  const handleManualChange = (col: ManualColumnId, name: string, value: number) => {
    const next = setManualValue(manual, col, monthKey, name, value);
    setManual(next);
    saveManualColumn(col, next[col]);
  };

  /** 自定义列逐格编辑（2026-10-14 需求 4②） */
  const handleCustomColumnValueChange = (colId: string, name: string, value: number) => {
    const next = setWageCustomValue(customColValues, monthKey, name, colId, value);
    setCustomColValues(next);
    saveWageCustomColValues(next);
  };

  /** 自定义列定义变更（新增/删除/改名/计入合计） */
  const handleCustomColumnsChange = (cols: IWageCustomColumn[]) => {
    setCustomColumns(cols);
    saveWageCustomColumns(cols);
  };

  const handleColumnConfigChange = (next: IColumnConfig) => {
    setColumnConfig(next);
    saveColumnConfig(next);
  };

  // 性别异常弹窗打开时重置草稿；保存手动设定的性别（按姓名全局生效）
  const saveGenderOverrides = () => {
    const entries = Object.entries(genderDrafts).filter(([, v]) => v === '男' || v === '女');
    if (entries.length === 0) { toast.error('请先为人员选择性别'); return; }
    const next = { ...genderOverrides };
    for (const [n, v] of entries) next[n] = v as '男' | '女';
    setGenderOverrides(next);
    saveJson(GENDER_KEY, next);
    setGenderDrafts({});
    toast.success(`已手动设定 ${entries.length} 名人员性别`);
  };

  // 选择框：全选/全不选（针对当前筛选后列表）
  const allDisplayedSelected = displayRows.length > 0 && displayRows.every(r => selectedNames.has(r.name));
  const toggleSelectAll = () => {
    setSelectedNames(prev => {
      const next = new Set(prev);
      if (allDisplayedSelected) displayRows.forEach(r => next.delete(r.name));
      else displayRows.forEach(r => next.add(r.name));
      return next;
    });
  };
  useEffect(() => { setSelectedNames(new Set()); }, [deptFilter, year, month]);

  // 无身份证信息提示弹窗
  const [idCardWarnOpen, setIdCardWarnOpen] = useState(false);
  const [idCardWarnDismissed, setIdCardWarnDismissed] = useState(false);
  useEffect(() => { setIdCardWarnDismissed(false); }, [deptFilter, year, month]);
  useEffect(() => {
    if (missingIdCardNames.length === 0) setIdCardWarnOpen(false);
    else if (!idCardWarnDismissed) setIdCardWarnOpen(true);
    setGenderDrafts({});
  }, [missingIdCardNames.length, idCardWarnDismissed]);

  // ============ 导出（2026-10-18：一键导出「{月}月-鹿茸菇生产部-工资核算明细表」多子表工作簿） ============
  // 子表：考勤表 + 各阶段计件核算明细 + 总工资核算；导入兼容：总工资核算子表按名称识别
  const handleExport = async () => {
    if (displayRows.length === 0) { toast.error('当前（筛选后）暂无可核算人员'); return; }
    const matrix = buildExportMatrix({
      year, month,
      rows: displayRows,
      columns: orderedColumns,
      totals: displayTotals,
    });
    // 与工资表同名册的员工（考勤表人员范围 / 阶段子表在职状态与班组长核算）
    const wageNames = new Set(displayRows.map(r => r.name));
    const wageEmployees = employees.filter(e => wageNames.has(e.name));
    // 2026-10-20：追加「包月计时核算表」子表（核算方式 = 包月/计时/混合 且出现在当前工资表名单里的人员）
    const timedTargets = rows
      .filter(r => wageNames.has(r.name) && TIMED_CALC_MODES.has(r.mode))
      .map(r => ({ name: r.name, mode: r.mode }));
    const timedResults = timedTargets.length > 0
      ? computeTimedCalc({
          year,
          month,
          rows: timedTargets,
          employees,
          attendanceRecords,
          settings: loadTimedSettings(),
          configs: loadTimedConfigs(),
          stopDates,
          autoPieceDays,
          pieceDays: anyPieceDays,
        })
      : [];
    try {
      await exportWageDetailWorkbook({
        year, month,
        wageSheet: matrix,
        employees: wageEmployees,
        attendanceRecords,
        stageRecords,
        prices: positionPricesForMonth(year, month),
        stageDisplayName,
        timedResults,
        // 2026-12-15：非计件计时记录表（当月有录入时追加子表）
        nonPieceTimedRecords: recordsOfMonth(nonPieceStore, nonPieceMonthKey),
        // 2026-12-15 需求 3：无产量出勤日的计时明细（当月有此类明细时追加子表）
        noOutputTimedRows: displayRows,
        // 2026-12-15：包月已覆盖日 → 非计件计时子表标注「忽略（包月已覆盖）」
        coveredDaysByName: timedCoveredDaysByName,
      });
      toast.success(
        `${month}月-鹿茸菇生产部-工资核算明细表已导出（考勤表 + 各阶段计件 + 总工资核算${
          timedResults.length > 0 ? ' + 包月计时核算表' : ''
        }${
          recordsOfMonth(nonPieceStore, nonPieceMonthKey).length > 0 ? ' + 非计件计时记录表' : ''
        }${
          displayRows.some(r => (r.noOutputTimedDetail?.length ?? 0) > 0) ? ' + 无产量计时明细' : ''
        }）`
      );
    } catch (err) {
      console.error('工资核算明细表导出失败', err);
      toast.error('导出失败，请重试');
    }
  };

  // ============ 导入覆盖（按列名识别 9 个人工列 + 核算方式） ============
  const fileInputRef = useRef<HTMLInputElement>(null);
  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = evt => {
      try {
        const wb = XLSX.read(evt.target?.result, { type: 'array' });
        // 2026-10-18：工资核算明细表为多子表工作簿，按名称定位「总工资核算」子表；旧单表文件回退首表
        const wageSheetName = wb.SheetNames.find(n => n.includes('总工资核算')) || wb.SheetNames[0];
        const sheet = wb.Sheets[wageSheetName];
        const table: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });
        const knownNames = new Set(rows.map(r => r.name));
        const result = parseImportMatrix(table, knownNames, createColMatch());
        if ('error' in result) { toast.error(result.error); return; }
        if (result.appliedCount === 0) {
          toast.error(result.unknownNames.length > 0
            ? `未匹配到当前核算名单中的人员：${result.unknownNames.slice(0, 5).join('、')}${result.unknownNames.length > 5 ? ` 等 ${result.unknownNames.length} 人` : ''}`
            : '未找到可覆盖的数据，请检查表格内容');
          return;
        }
        // 核算方式覆盖
        if (Object.keys(result.modePatch).length > 0) {
          const next = { ...modes, [monthKey]: { ...(modes[monthKey] || {}), ...result.modePatch } };
          setModes(next);
          saveJson(MODES_KEY, next);
        }
        // 9 个人工列覆盖
        let nextManual = manual;
        let touchedManual = false;
        for (const id of MANUAL_COLUMN_IDS) {
          const patch = result.manualPatch[id];
          if (!patch || Object.keys(patch).length === 0) continue;
          const cur = nextManual[id] || {};
          nextManual = { ...nextManual, [id]: { ...cur, [monthKey]: { ...(cur[monthKey] || {}), ...patch } } };
          saveManualColumn(id, nextManual[id]);
          touchedManual = true;
        }
        if (touchedManual) setManual(nextManual);

        const legacyTip = result.legacyColumnsDetected.length > 0
          ? `；${result.legacyColumnsDetected.join('、')} 列已下线，未覆盖`
          : '';
        if (result.unknownNames.length > 0) {
          toast.warning(`已从表格覆盖 ${result.appliedCount} 名人员数据${legacyTip}；未匹配到当前核算名单：${result.unknownNames.slice(0, 5).join('、')}${result.unknownNames.length > 5 ? ` 等 ${result.unknownNames.length} 人` : ''}`);
        } else {
          toast.success(`已从表格覆盖 ${result.appliedCount} 名人员数据（9 个人工列 + 核算方式按列名识别）${legacyTip}`);
        }
      } catch {
        toast.error('文件解析失败，请确认为 .xlsx/.xls 格式的本页导出表格');
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  };

  /** 渲染单元格（按列 id 绑定，与列位置无关） */
  const renderCell = (col: ITotalWageColumnDef, r: typeof displayRows[number]) => {
    const gray = col.group === 'attendance' && r.grayAttendInfo;

    // 自定义列：逐格录入，取值来自 row.customValues
    if (isCustomWageColumn(col.id)) {
      const colId = customColIdOf(col.id);
      const raw = r.customValues?.[colId] ?? 0;
      return (
        <Input
          type="number"
          name={`custom-${colId}-${r.name}`}
          aria-label={`${r.name} ${colId}`}
          step="0.01"
          value={raw || ''}
          onChange={e => handleCustomColumnValueChange(colId, r.name, parseFloat(e.target.value) || 0)}
          className="h-6 text-center text-xs w-full min-w-0"
          placeholder="0.00"
        />
      );
    }

    if (col.type === 'edit-text') {
      // 核算方式：单人可改
      return (
        <select
          name={`calc-mode-${r.name}`}
          aria-label={`${r.name} 核算方式`}
          className="h-6 w-full min-w-0 rounded border border-input bg-transparent px-1 text-xs text-center"
          value={r.mode}
          onChange={e => updateMode(r.name, e.target.value as CalcMode)}
          title={
            r.autoPieceDays > 0
              ? `其他阶段有计件产量 ${r.autoPieceDays} 天：当日出勤/加班不计入包月计时，自动按「混合」核算`
              : r.mode !== r.autoMode
                ? `已手动修改（自动识别为：${CALC_MODE_LABEL[r.autoMode]}）`
                : '自动识别'
          }
        >
          <option value="time" disabled={r.autoPieceDays > 0}>计时</option>
          <option value="piece">计件</option>
          <option value="mixed">混合</option>
          <option value="monthly" disabled={r.autoPieceDays > 0}>包月</option>
        </select>
      );
    }

    if (col.type === 'edit-money' || col.type === 'edit-float1') {
      const raw = (r as unknown as Record<string, number>)[col.id] ?? 0;
      const money = col.type === 'edit-money';
      return (
        <Input
          type="number"
          name={`manual-${col.id}-${r.name}`}
          aria-label={`${r.name} ${col.label}`}
          step={money ? '0.01' : '0.1'}
          value={raw || ''}
          onChange={e => handleManualChange(col.id as ManualColumnId, r.name, parseFloat(e.target.value) || 0)}
          className="h-6 text-center text-xs w-full min-w-0"
          placeholder={money ? '0.00' : '0.0'}
        />
      );
    }

    if (col.type === 'text') {
      if (col.id === 'employmentStatus') {
        const cls = r.employmentStatus === '脱岗'
          ? 'text-warning font-medium'
          : r.employmentStatus === '离职' ? 'text-destructive' : 'text-success';
        return <span className={cls} title={r.employmentStatus === '脱岗' ? '脱岗日期已填写：工资核算数据全部为 0' : undefined}>{r.employmentStatus}</span>;
      }
      if (col.id === 'name') {
        return (
          <button
            type="button"
            onClick={() => openDutyDialog(r.name)}
            className="font-medium hover:underline cursor-pointer"
            title="点击设定薪资核算逻辑（计时出勤日期 / 班组长日期），保存后自动重算"
          >
            {String(col.get(r) || '')}
          </button>
        );
      }
      return <span>{String(col.get(r) || '')}</span>;
    }

    // index / int / float1 / money
    return (
      <span className={`tabular-nums ${gray ? 'text-muted-foreground/40' : ''}`}>{String(col.get(r))}</span>
    );
  };

  const tabBar = (
    <div className="shrink-0 flex items-center gap-1 px-4 pt-2 border-b border-border bg-card">
      {([
        { key: 'wage', label: '工资核算总表' },
        { key: 'timed', label: '包月计时核算' },
      ] as const).map(t => (
        <button
          key={t.key}
          type="button"
          onClick={() => setTab(t.key)}
          className={`px-3 py-1.5 text-xs rounded-t-md border border-b-0 transition-colors ${
            tab === t.key
              ? 'bg-background border-border text-foreground font-semibold'
              : 'bg-transparent border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );

  if (tab === 'timed') {
    return (
      <div className="flex flex-col h-full overflow-hidden">
        {tabBar}
        <MonthlyTimedCalcPage
          year={year}
          month={month}
          onMonthChange={(y, m) => { setYear(y); setMonth(m); }}
          rows={rows.map(r => ({ name: r.name, mode: r.mode, employeeId: r.employeeId }))}
          employees={employees}
          attendanceRecords={attendanceRecords}
          autoPieceDays={autoPieceDays}
          pieceDays={anyPieceDays}
          onChanged={() => setTimedTick(t => t + 1)}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {tabBar}
      {/* 工具栏：部门 + 月份 + 姓名查询 + 核算方式批量 + 删除 + 列设置 + 导出/导入 */}
      <div className="shrink-0 flex flex-wrap items-center gap-3 px-4 py-2.5 border-b border-border bg-card">
        <span className="text-sm font-semibold">总工资核算</span>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">部门：</span>
          <select
            name="wage-dept-filter"
            aria-label="部门筛选"
            className="h-7 rounded-md border border-input bg-transparent px-2 text-xs max-w-56"
            value={deptFilter}
            onChange={e => setDeptFilter(e.target.value)}
            title="仅列出当前生产部「人员信息」中实际录入的主部门"
          >
            <option value="">全部主部门</option>
            {departmentOptions.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        <MonthPicker
          year={year}
          month={month}
          onMonthChange={({ year: y, month: m }) => { setYear(y); setMonth(m); }}
        />
        <ModuleRefreshButton
          moduleLabel="总工资核算"
          onRefresh={() => setDataTick(t => t + 1)}
          title="按当前考勤/计件/人工列记录重算本月工资（不会修改或上传任何已录入数据）"
        />
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">姓名查询：</span>
          <Input
            value={nameQuery}
            onChange={e => setNameQuery(e.target.value)}
            className="h-7 w-28 text-xs"
            placeholder="模糊查询"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground" title="选择核算方式后点「整体调整」，批量应用到当前部门全部人员">核算方式：</span>
          <select
            name="wage-batch-mode"
            aria-label="批量核算方式"
            className="h-7 rounded-md border border-input bg-transparent px-2 text-xs"
            value={batchMode}
            onChange={e => setBatchMode(e.target.value as CalcMode | '')}
          >
            <option value="">选择核算方式</option>
            <option value="time">计时</option>
            <option value="piece">计件</option>
            <option value="mixed">混合</option>
            <option value="monthly">包月</option>
          </select>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          disabled={!batchMode || rows.length === 0}
          onClick={applyBatchMode}
          title={batchMode ? `将当前部门 ${rows.length} 名人员核算方式整体调整为「${CALC_MODE_LABEL[batchMode as CalcMode]}」` : '请先选择核算方式'}
        >
          整体调整
        </Button>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground" title="输入多个姓名后，配合上方核算方式点「按姓名设定」，批量设置这些人员的核算方式">姓名批量：</span>
          <Input
            value={batchNamesText}
            onChange={e => setBatchNamesText(e.target.value)}
            className="h-7 w-44 text-xs"
            placeholder="张三,李四 王五"
          />
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          disabled={!batchMode || batchNames.length === 0}
          onClick={applyBatchModeByNames}
          title={batchMode ? `将输入的 ${batchNames.length} 个姓名的核算方式批量设为「${CALC_MODE_LABEL[batchMode as CalcMode]}」` : '请先在上方选择核算方式'}
        >
          按姓名设定{batchNames.length > 0 ? `（${batchNames.length}）` : ''}
        </Button>
        <div className="flex-1" />
        {selectedNames.size > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs border-destructive/25 text-destructive hover:bg-destructive/10"
            onClick={deleteSelected}
          >
            删除所选（{selectedNames.size}）
          </Button>
        )}
        {missingIdCardNames.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs border-warning/25 text-warning hover:bg-warning/10"
            onClick={() => setIdCardWarnOpen(true)}
          >
            <AlertTriangle className="size-3.5 mr-1" /> 性别推算异常（{missingIdCardNames.length} 人）
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setResignedDialogOpen(true)}
          title="离职人员处理：列出当月离职人员可勾选删除出总表；下方已删除名单可按月份单选/多选恢复到总表"
        >
          <UserMinus className="size-3.5 mr-1" /> 离职人员处理
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setPerfSettingsOpen(true)}
          title="配置每月节假日时间段与每人每天金额、全勤奖基准、各阶段集体停产日期"
        >
          <SlidersHorizontal className="size-3.5 mr-1" /> 绩效设置
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setPerfDeductionOpen(true)}
          title="选日期 → 模糊搜索加人 → 填金额 → 确认；也可切换到「文字识别」粘贴模板文本（支持多日期）"
        >
          <Wand2 className="size-3.5 mr-1" /> 绩效考核录入
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setNonPieceOpen(true)}
          title="非计件人员补录计时出勤：姓名 / 日期 / 小时 / 备注；小时计入「鹿茸菇计时（小时）」，按 13 元/小时计薪，记录写入任务备忘录"
        >
          <Clock className="size-3.5 mr-1" /> 非计件计时录入
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setMemoOpen(true)}
          title="查看任务备忘录（与独立窗口共用同一份数据）"
        >
          <ClipboardList className="size-3.5 mr-1" /> 任务备忘
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setColumnDialogOpen(true)}
          title="按分组勾选列显隐、拖拽排序、管理自定义列、一键恢复默认（姓名/序号不可隐藏）"
        >
          <Settings2 className="size-3.5 mr-1" /> 列设置
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => setPayslipOpen(true)}
          title="批量生成每人专属工资条二维码：员工微信扫码 + 姓名/手机号后4位校验后查看本人工资条（零费用）"
        >
          <QrCode className="size-3.5 mr-1" /> 工资条
        </Button>
        <Button variant="outline" size="sm" className="h-8 text-xs" onClick={handleExport}>
          <Download className="size-3.5 mr-1" /> 导出文件
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-xs"
          onClick={() => fileInputRef.current?.click()}
          title="上传本页导出的原表格（外界修改后），按列名识别覆盖：9 个人工列 + 核算方式"
        >
          <Upload className="size-3.5 mr-1" /> 导入覆盖
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={handleImportFile}
        />
      </div>

      {/* 预览表 */}
      {/* 2026-11-06：滚动容器去掉左内边距 —— sticky 冻结列的 left 基准是滚动容器的
          padding box 边缘，有左内边距时横向滚动会在冻结列左侧露出 16px 的滚动内容（穿透）。
          右侧留白保留，滚动到最右时表格不贴边。 */}
      <div ref={tableScrollRef} className="flex-1 overflow-auto pr-4 pb-3">
        <table
          ref={tableRef}
          className="text-xs whitespace-nowrap"
          style={{
            // 2026-11-06：固定表格布局 + 每列等宽 → 各列水平平均分布（不再按内容撑宽）
            tableLayout: 'fixed',
            width: wageTableWidth,
            borderCollapse: 'separate',
            borderSpacing: 0,
          }}
        >
          <colgroup>
            <col style={{ width: WAGE_CHECKBOX_WIDTH }} />
            {orderedColumns.map((col) => (
              <col key={col.id} style={{ width: wageColumnWidth }} />
            ))}
          </colgroup>
          <thead className="sticky top-0 z-20">
            {/* 分组表头行 */}
            <tr className="bg-muted/80 border-b border-border">
              <th
                rowSpan={2}
                className={`w-10 text-center py-1 bg-muted ${checkboxIsRightEdge ? 'border-r border-border shadow-[inset_-1px_0_0_rgba(0,0,0,0.08)]' : 'border-r border-border'}`}
                style={{ position: 'sticky', left: 0, zIndex: 30 }}
              >
                <input
                  type="checkbox"
                  name="wage-select-all"
                  aria-label="全选当前筛选结果"
                  className="size-3.5 accent-primary align-middle"
                  checked={allDisplayedSelected}
                  onChange={toggleSelectAll}
                  title="全选/全不选（当前筛选结果）"
                />
              </th>
              {segInfo.map(({ seg, start, frozen, isRightEdge }) => (
                <th
                  key={`${seg.group}-${start}`}
                  colSpan={seg.span}
                  className={`text-center py-1 border-r border-border font-semibold ${frozen ? 'bg-muted' : ''} ${isRightEdge ? 'border-r border-border shadow-[inset_-1px_0_0_rgba(0,0,0,0.08)]' : ''}`}
                  style={frozen ? { position: 'sticky', left: frozenLeft(start), zIndex: 30 } : undefined}
                >
                  {seg.label}
                </th>
              ))}
            </tr>
            {/* 列头行 */}
            <tr className="bg-muted border-b-2 border-border shadow-[0_2px_4px_-2px_rgba(0,0,0,0.15)]">
              {orderedColumns.map((col, i) => {
                const frozen = i < freezeCount;
                const isRightEdge = frozen && i === freezeCount - 1;
                return (
                  <th
                    key={col.id}
                    className={`py-2 px-1 text-center whitespace-normal leading-tight break-words [text-wrap:balance] ${frozen ? 'bg-muted' : ''} ${isRightEdge ? 'border-r border-border shadow-[inset_-1px_0_0_rgba(0,0,0,0.08)]' : ''}`}
                    style={frozen ? { position: 'sticky', left: frozenLeft(i), zIndex: 20 } : undefined}
                    title={col.label}
                  >
                    {col.label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {displayRows.length === 0 ? (
              <tr>
                <td colSpan={orderedColumns.length + 1} className="text-center text-muted-foreground py-10">
                  {nameQuery.trim() ? '无匹配姓名的核算人员' : `${year}年${month}月无「有出勤 ∪ 有计件」人员`}
                </td>
              </tr>
            ) : (
              displayRows.map(r => (
                <tr key={r.name} className="border-b border-border/50 hover:bg-muted/30">
                  <td
                    className={`text-center py-1 bg-background ${checkboxIsRightEdge ? 'border-r border-border shadow-[inset_-1px_0_0_rgba(0,0,0,0.08)]' : ''}`}
                    style={{ position: 'sticky', left: 0, zIndex: 10 }}
                  >
                    <input
                      type="checkbox"
                      name={`wage-select-${r.name}`}
                      aria-label={`选择 ${r.name}`}
                      className="size-3.5 accent-primary align-middle"
                      checked={selectedNames.has(r.name)}
                      onChange={() => toggleRowSelected(r.name)}
                    />
                  </td>
                  {orderedColumns.map((col, i) => {
                    const frozen = i < freezeCount;
                    const isRightEdge = frozen && i === freezeCount - 1;
                    return (
                      <td
                        key={col.id}
                        className={`py-1 px-1 text-center overflow-hidden text-ellipsis ${col.id === 'totalWage' ? 'font-semibold text-primary' : ''} ${frozen ? 'bg-background' : ''} ${isRightEdge ? 'border-r border-border shadow-[inset_-1px_0_0_rgba(0,0,0,0.08)]' : ''}`}
                        style={frozen ? { position: 'sticky', left: frozenLeft(i), zIndex: 10 } : undefined}
                      >
                        {renderCell(col, r)}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
          {displayRows.length > 0 && (
            <tfoot>
              <tr className="bg-warning/10 border-t-2 border-warning/25 font-semibold">
                <td
                  className={`py-1.5 bg-warning/10 ${checkboxIsRightEdge ? 'border-r border-border shadow-[inset_-1px_0_0_rgba(0,0,0,0.08)]' : ''}`}
                  style={{ position: 'sticky', left: 0, zIndex: 10 }}
                ></td>
                {orderedColumns.map((col, i) => {
                  const frozen = i < freezeCount;
                  const isRightEdge = frozen && i === freezeCount - 1;
                  return (
                    <td
                      key={col.id}
                      className={`py-1.5 px-1 tabular-nums text-center overflow-hidden text-ellipsis ${col.id === 'totalWage' ? 'text-primary' : 'text-warning'} ${frozen ? 'bg-warning/10' : ''} ${isRightEdge ? 'border-r border-border shadow-[inset_-1px_0_0_rgba(0,0,0,0.08)]' : ''}`}
                      style={frozen ? { position: 'sticky', left: frozenLeft(i), zIndex: 10 } : undefined}
                    >
                      {colTotalValue(col)}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* 列设置面板 */}
      <ColumnSettingsDialog
        open={columnDialogOpen}
        onOpenChange={setColumnDialogOpen}
        config={columnConfig}
        onChange={handleColumnConfigChange}
        customColumns={customColumns}
        onCustomColumnsChange={handleCustomColumnsChange}
        positionColumns={positionColumnDefs}
      />

      {/* 离职人员处理（2026-12-29）：离职删除 + 已删除名单单选/多选恢复 */}
      <ResignedHandlingDialog
        open={resignedDialogOpen}
        onOpenChange={setResignedDialogOpen}
        employees={employees}
        year={year}
        month={month}
        monthKey={monthKey}
        excluded={excluded}
        onDelete={handleResignedDelete}
        onRestore={handleResignedRestore}
      />

      {/* 绩效设置（节假日 / 满勤 / 集体停产日期） */}
      <PerformanceSettingsDialog
        open={perfSettingsOpen}
        onOpenChange={setPerfSettingsOpen}
        onSaved={reloadPerfData}
        stages={Array.from(new Set(employees.map(e => productionStageOf(e.department)).filter(Boolean)))}
        employeeNames={employees.map(e => e.name)}
      />

      {/* 绩效考核录入（文字识别 → 累积扣除） */}
      <PerfDeductionDialog
        open={perfDeductionOpen}
        onOpenChange={setPerfDeductionOpen}
        onApplied={reloadPerfData}
        knownNames={Array.from(new Set(employees.map(e => (e.name ?? '').trim()).filter(Boolean)))}
      />

      {/* 非计件计时录入（2026-12-05）：小时 → 鹿茸菇计时（小时）× 13 元/小时 */}
      <NonPieceTimedDialog
        open={nonPieceOpen}
        onOpenChange={setNonPieceOpen}
        monthKey={nonPieceMonthKey}
        names={Array.from(new Set(employees.map(e => (e.name ?? '').trim()).filter(Boolean)))}
        // 2026-12-15：包月计时已覆盖的日期 → 面板提示 + 工资按日去重（防重复发薪）
        coveredDaysByName={timedCoveredDaysByName}
        onSaved={(next) => setNonPieceStore(next)}
      />

      {/* 任务备忘录 */}
      <TaskMemoDialog open={memoOpen} onOpenChange={setMemoOpen} />

      {/* 工资条（微信扫码查看） */}
      <PayslipDialog
        open={payslipOpen}
        onOpenChange={setPayslipOpen}
        year={year}
        month={month}
        rows={rows}
        employees={employees}
        columns={orderedColumns}
      />

      {/* 人员薪资核算设定（2026-11-22）：点击姓名打开，强制指定计时出勤日期 / 班组长日期 */}
      <DutyRangeDialog
        open={dutyName !== null}
        onOpenChange={(v) => { if (!v) setDutyName(null); }}
        name={dutyName || ''}
        year={year}
        month={month}
        daysInMonth={dutyDaysInMonth}
        range={dutyName ? getDutyRange(dutyStore, year, month, dutyName) : undefined}
        defaultLeader={dutyDefaultLeader}
        stageLabel={dutyName ? productionStageOf(employees.find(e => (e.name || '').trim() === dutyName)?.department || '') : ''}
        isLeader={!!dutyName && (loadTeamLeaderSettings().monitor.leaders.includes(dutyName) || loadTeamLeaderSettings().groupLeader.leaders.includes(dutyName))}
        onSave={handleDutySave}
      />

      {/* 无身份证信息人员提示弹窗 */}
      <Dialog open={idCardWarnOpen} onOpenChange={setIdCardWarnOpen}>
        <DialogContent className="max-w-[720px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1.5 text-warning">
              <AlertTriangle className="size-4" /> 性别推算异常提示
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            以下人员未录入身份证信息，无法按身份证号推算性别。可在右侧下拉中手动强制设定性别后点「保存设定」，
            未设定者性别列显示为空。性别仅用于展示，不参与总工资计算。
          </p>
          <div className="max-h-64 overflow-auto rounded-md border border-border divide-y divide-border/60">
            {missingIdCardNames.map(n => (
              <div key={n} className="flex items-center gap-3 px-2 py-1.5 text-xs">
                <span className="font-medium w-24 shrink-0">{n}</span>
                <span className="text-destructive flex-1">异常：未有身份证信息</span>
                <select
                  name={`gender-${n}`}
                  aria-label={`${n} 性别`}
                  className="h-6 rounded-md border border-input bg-transparent px-1.5 text-xs"
                  value={genderDrafts[n] ?? ''}
                  onChange={e => setGenderDrafts(prev => ({ ...prev, [n]: e.target.value as '' | '男' | '女' }))}
                  title={`手动强制设定 ${n} 的性别`}
                >
                  <option value="">选择性别</option>
                  <option value="男">男</option>
                  <option value="女">女</option>
                </select>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              className="h-7 text-xs"
              disabled={Object.values(genderDrafts).every(v => v !== '男' && v !== '女')}
              onClick={saveGenderOverrides}
              title="保存手动设定的性别"
            >
              保存设定
            </Button>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setIdCardWarnOpen(false); setIdCardWarnDismissed(true); }}>
              我知道了
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
