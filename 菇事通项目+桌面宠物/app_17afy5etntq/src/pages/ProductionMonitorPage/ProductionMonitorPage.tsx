import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppData } from '@/components/Layout';
import { usePermission } from '@/hooks/usePermission';
import {
  Users, TrendingUp, TrendingDown, Minus, Activity,
  Factory, Leaf, Thermometer, Package, Sprout, RotateCw, Clock, Warehouse,
  PackageOpen, PackageCheck, CalendarCheck, Hourglass, Scale,
  LayoutDashboard, Upload, ClipboardCopy, UserMinus, ChevronDown, UserCheck,
  Gauge, CalendarRange, CalendarDays, Award,
} from 'lucide-react';
import { isEmployeeActiveOn, parseResignationDate, type IEmployee } from '@/data/personnel';
import { parseStageFromDepartment } from '@/data/employeeSort';
import {
  DAYS_BAGGING_TO_FRUIT,
  KG_PER_BAG_EXPECTED,
  HARVEST_PACK_POSITION,
  HARVEST_CUT_POSITION,
  loadPositionPrices,
} from '@/data/stagePiecework';
import {
  calcMonitorProductionStats,
  calcRoomOutStats,
} from '@/services/monitorStats';
import {
  calcAverageYield,
  calcAverageYieldRange,
  calcDryingRate,
  calcDryingRateRange,
  calcAGradeRate,
  formatRate,
  formatYieldGram,
  resolveWeekWindow,
  type IAGradeRateStat,
  type IDryingRateStat,
  type IYieldWindowStat,
} from '@/services/averageYield';
import {
  DRY_OUTPUT_CHANGE_EVENT,
  loadDryOutputs,
  sumDryOutputInRange,
  type DryOutputMap,
} from '@/services/dryOutput';
import { useMonitorSnapshot } from '@/services/monitorSnapshot';
import { loadRoomCards } from '@/services/roomCards';
import type { SelectedPeriod } from '@/services/planChain';
import PlanSection from './sections/PlanSection';
import FrontCostSection from './sections/FrontCostSection';
import CalendarPeriodPicker from './sections/CalendarPeriodPicker';
import YieldDatePicker, { type YieldPeriod } from './sections/YieldDatePicker';
import StaffDailyReportDialog from './sections/StaffDailyReportDialog';
import ResignedEmployeeDialog, { type IResignedRow } from './sections/ResignedEmployeeDialog';
import DryOutputDialog from './sections/DryOutputDialog';
import { calcStaffMonthlyStats, formatPercent } from './staffMonthlyStats';
import { isLrProductionEmployee } from './staffDailyReport';
import { ModuleRefreshButton } from '@/components/ModuleRefreshButton';
import { PageHeader } from '@/components/layout/PageHeader';
import { useModuleRefresh } from '@/hooks/useModuleRefresh';

/**
 * 生产监测看板（只读）
 *
 * 展示所有用户的操作数据：考勤、生产数据、招聘、离职
 * 2026-09-18 优化迭代：
 *   - R3-1 人员变动统计移至考勤出勤统计正下方；
 *   - R3-2 移除"双孢菇采收"卡片（生产数据统计仅保留鹿茸菇）；
 *   - R3-3 烘干与采收共用同一份 dailyHarvestQty（monitorStats 同源修复）；
 *   - R1-4 Boos-OA 裁剪视图（isBoosOa 守卫，其他角色零影响）。
 * 2026-09-20 迭代：
 *   - R1 时间选择 月/日双粒度（SelectedPeriod 状态模型 + Segmented 切换 +
 *     CalendarPeriodPicker 日历弹层；粒度记忆 key `monitor_period_granularity`，
 *     纯 UI 偏好，不隔离/不备份/不进快照）；
 *   - R2 数字化一览区块挂载（生育室管理卡自看板迁入，原挂载点移除避免双份展示）；
 *   - R3 前段成本区块挂载（生产计划下方）。
 * 2026-09-21 迭代：
 *   - 移除「考勤出勤统计」「人员变动统计」两卡；
 *   - 原「员工离职」卡改为「员工一览」（当月离职人数 / 当前在职人数 / 今日出勤人数），
 *     口径复用被移除两卡的数据源（详见 staffOverviewStats 注释）；
 *   - 「数字化一览」区块迁出为独立「数字化管理」页（路由 digital-manage），
 *     快照构建逻辑抽取为共享模块 services/monitorSnapshot.useMonitorSnapshot 两页共用；
 *   - 生产数据统计新增 5 张卡：本月未出库 / 本月已出库 / 本年度已出库（生育室出库统计，
 *     取数见 calcRoomOutStats）+ 前培剩余 / 后培剩余（数据来源待定，暂显示「—」）。
 * 2026-11-06 变更（用户口径）：
 *   - 「本月已出库 / 本年度已出库」改为**阶段计件口径**：阶段计件-后段-烘干包装计件中
 *     岗位为「下架机操作员」的每日合计产量（袋）——选定月 = 当月每日合计之和，选定日 = 当日合计，
 *     本年度 = 选定年各日合计之和（见 monitorStats.collectDryingOutboundDailyBags）；
 *   - 「本月未出库」仍取生育室管理卡的入库/出库标记（与上述两卡不同源）。
 * 2026-11-27 变更：
 *   - 生产数据统计新增「鲜菇采收重量（kg）」卡：取鲜菇采收页各组批次一 + 批次二总产量，
 *     选定月显示当月总采收量，选定日显示当日总采收量（即 monitorStats.lrHarvest）；
 *   - 各卡片右下角新增环比标签「较上月上升 / 下降 x%」：上期 = 上月合计（月模式）/
 *     上月同一日（日模式），上期无基数时不展示。
 */

/** 粒度记忆 localStorage key（普通 key，非 user scope，不入备份——架构 §7 共享知识 1） */
const MONITOR_PERIOD_GRANULARITY_KEY = 'monitor_period_granularity';

function loadGranularityPref(): 'month' | 'day' {
  try {
    const v = localStorage.getItem(MONITOR_PERIOD_GRANULARITY_KEY);
    if (v === 'day' || v === 'month') return v;
  } catch { /* ignore */ }
  return 'month';
}

function saveGranularityPref(g: 'month' | 'day'): void {
  try { localStorage.setItem(MONITOR_PERIOD_GRANULARITY_KEY, g); } catch { /* ignore */ }
}

function toDateKey(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export default function ProductionMonitoringPage() {
  const {
    employees,
    attendanceRecords,
    bsmEmployees,
    bsmAttendanceRecords,
    setEmployees,
    setBsmEmployees,
  } = useAppData();

  const { role, canEdit } = usePermission();
  const isBoosOa = role === 'boos_oa';
  /** 离职名单抽屉的编辑权：人员信息 / HRM 员工管理任一可编辑（管理员恒可编辑） */
  const canEditPersonnel = canEdit('personnel') || canEdit('hrm-employee');
  /** 干菇录入表单的编辑权：沿用「生产监测」页的编辑权（只读角色 → 表单只读） */
  const canEditMonitor = canEdit('production-monitor');

  /**
   * 模块级刷新：按当前内存中的考勤 / 计件 / 采收记录重算看板派生统计（出勤率、人效等）。
   * 只触发一次重渲染（各统计 useMemo 的依赖就是记录本身），不写回、不上传、不改原始数据。
   */
  const { refresh: handleModuleRefresh } = useModuleRefresh();

  // ===== 鹿茸菇人员日报复制弹窗（2026-10-14 新增）=====
  const [reportOpen, setReportOpen] = useState(false);
  // ===== 离职人员名单弹窗（2026-11-06 新增；2026-12-06 起改由原位展开面板里的按钮打开）=====
  const [resignOpen, setResignOpen] = useState(false);

  // ===== 员工一栏卡片「原位展开」（2026-12-06 交互升级）=====
  // 用户口径：点击离职 / 在职 / 出勤卡片，卡片下方原位展开该组人员基本信息
  // （姓名、性别、部门、联系电话、入职时间、离职时间），再次点击同一卡片收起。
  const [staffExpand, setStaffExpand] = useState<'resigned' | 'active' | 'present' | 'hired' | null>(null);

  // ===== R1：月/日双粒度时间选择（默认"月"，记忆上次选择） =====
  const [period, setPeriod] = useState<SelectedPeriod>(() => {
    const now = new Date();
    const granularity = loadGranularityPref();
    return {
      granularity,
      month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
      day: granularity === 'day' ? toDateKey(now.getFullYear(), now.getMonth() + 1, now.getDate()) : null,
    };
  });

  // 两种粒度共用 month（日粒度下 = 所选日所在月）
  const effectiveMonth = period.granularity === 'day' && period.day
    ? period.day.slice(0, 7)
    : period.month;

  /** 切换粒度：切到"日"时若未选日，默认锚定今天；粒度写入记忆 */
  const handleGranularityChange = useCallback((g: 'month' | 'day') => {
    setPeriod((prev) => {
      if (prev.granularity === g) return prev;
      let day = prev.day;
      if (g === 'day' && !day) {
        const now = new Date();
        day = toDateKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
      }
      saveGranularityPref(g);
      return { ...prev, granularity: g, day };
    });
  }, []);

  // ===== 快照与桥接（2026-09-21 迭代：抽取为共享 Hook services/monitorSnapshot，与数字化管理页共用） =====
  // 内含：设置变更计数器（settingsTick / useDataRestoreListener）、ro_cache 桥接开关、
  // 本地打包回退与桥接缺失判定。快照口径与原实现逐行一致，此处不再重复实现。
  const {
    snapshot,
    useBridge,
    bridgeSnapshot,
    refreshBridge,
    bridgeLoading,
    fetchedAtLabel,
    uploadedAtLabel,
    bridgePayloadMissing,
  } = useMonitorSnapshot();

  // 合并两个部门的员工和考勤数据
  const allEmployees = useMemo(() => [...employees, ...bsmEmployees], [employees, bsmEmployees]);
  const allAttendance = useMemo(
    () => [...attendanceRecords, ...bsmAttendanceRecords],
    [attendanceRecords, bsmAttendanceRecords],
  );

  // 日粒度标记（生产数据统计/时间标签仍依赖）
  const isDayMode = period.granularity === 'day';

  // ===== 离职人员名单（2026-11-06 新增）：与「离职人数」卡片严格同源 =====
  // 名单范围 = 当前周期内的离职人员（月粒度 = 该月；日粒度 = 该日），
  // 鹿茸菇 / 双孢菇两套数据源分别标记 source，编辑保存时写回对应数组。
  const resignedRows = useMemo<IResignedRow[]>(() => {
    const [yearStr, monthStr] = effectiveMonth.split('-');
    const selYear = Number(yearStr);
    const selMonth = Number(monthStr);
    const dayMode = period.granularity === 'day' && !!period.day;
    const selDay = dayMode && period.day ? Number(period.day.slice(8, 10)) : null;

    const match = (e: IEmployee) => {
      const resignDate = parseResignationDate(e.resignationDate || '');
      if (!resignDate) return false;
      if (resignDate.getFullYear() !== selYear || resignDate.getMonth() + 1 !== selMonth) return false;
      return dayMode ? resignDate.getDate() === selDay : true;
    };

    const rows: IResignedRow[] = [
      ...employees.filter(match).map((emp) => ({ emp, source: 'lr' as const })),
      ...bsmEmployees.filter(match).map((emp) => ({ emp, source: 'bsm' as const })),
    ];
    return rows.sort((a, b) => {
      const d = (a.emp.resignationDate || '').localeCompare(b.emp.resignationDate || '');
      return d !== 0 ? d : (a.emp.name || '').localeCompare(b.emp.name || '', 'zh-CN');
    });
  }, [employees, bsmEmployees, effectiveMonth, period.granularity, period.day]);

  // ===== 员工一览统计（2026-09-21 迭代；2026-10-07 迭代：跟随所选周期） =====
  // 口径说明：
  //   - 离职人数：月模式 = 所选月离职人数；日模式 = 所选日当天离职人数（标签随粒度切换）；
  //     数值直接取上面 resignedRows 的长度，保证与点击弹出的名单条数恒等；
  //   - 在职人数：以基准日判定（日模式 = 所选日；月模式 = 所选月最后一天），
  //     非离职（离职日期晚于基准日）即视为在职（沿用原「当前在职」的判定口径）；
  //   - 出勤人数：日模式 = 所选日的智能考勤出勤人数（full/half）；
  //     月模式 = 北京时间「今天」的出勤人数（与原口径一致）。
  const staffOverviewStats = useMemo(() => {
    const now = new Date();
    const todayKey = toDateKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const [yearStr, monthStr] = effectiveMonth.split('-');
    const selYear = Number(yearStr);
    const selMonth = Number(monthStr);
    const dayMode = period.granularity === 'day' && !!period.day;
    const selDay = dayMode && period.day ? Number(period.day.slice(8, 10)) : null;
    // 基准日：日模式 = 所选日；月模式 = 所选月最后一天
    const refDay = selDay ?? new Date(selYear, selMonth, 0).getDate();

    const resignedCount = resignedRows.length;

    const activeRows = allEmployees.filter((e) => isEmployeeActiveOn(e, selYear, selMonth, refDay));
    const activeCount = activeRows.length;

    const presentKey = dayMode && period.day ? period.day : todayKey;
    /**
     * 出勤统计窗口（2026-12-13 改：跟随看板顶部「月/日」选择器）
     *
     * 旧口径：月模式下出勤人数固定取「今天」，看板选到别的月份也看不到对应月份的出勤，
     * 与用户「选择器要能查员工出勤」的预期不符。
     * 现在：
     *   - 日粒度 → 所选日当天；
     *   - 月粒度 → 所选整月（该月内任一天出勤即计入，按人去重，不按出勤次数累加）。
     */
    const [pyStr, pmStr] = effectiveMonth.split('-');
    const pYear = Number(pyStr);
    const pMonth = Number(pmStr);
    const pLastDay = new Date(pYear, pMonth, 0).getDate();
    const presentFrom = dayMode && period.day ? period.day : `${effectiveMonth}-01`;
    const presentTo = dayMode && period.day
      ? period.day
      : `${effectiveMonth}-${String(pLastDay).padStart(2, '0')}`;
    const presentRecords = allAttendance.filter(
      (r) => r.date >= presentFrom && r.date <= presentTo && (r.status === 'full' || r.status === 'half'),
    );
    // 出勤名单：考勤记录只存 employeeId，按 id 回查人员档案（未知 id 跳过）
    const presentIds = new Set(presentRecords.map((r) => r.employeeId));
    const presentCount = presentIds.size;
    const presentRows = allEmployees.filter((e) => presentIds.has(e.id));

    return {
      resignedCount,
      activeCount,
      presentCount,
      dayMode,
      activeRows,
      presentRows,
      presentRangeLabel: dayMode && period.day ? period.day : `${effectiveMonth}（整月）`,
      presentKey,
    };
  }, [allEmployees, allAttendance, effectiveMonth, period.granularity, period.day, resignedRows]);

  // ===== 员工一览新增卡片（2026-12-17 用户需求）=====
  // 在职男工 / 在职女工：鹿茸菇生产部在职名单（基准日与在职人数卡一致），与鹿茸菇人员日报「男工/女工」同口径；
  // 今日出勤率 = 今日出勤人数 ÷ 今日在职人数（鹿茸菇生产部，考勤 full/half，按人去重）；
  // 本月出勤率 = 所选月份内出勤人数（按人去重，且月末仍在职）÷ 所选月份末在职人数。
  const staffGenderAttendance = useMemo(() => {
    const now = new Date();
    const todayY = now.getFullYear();
    const todayM = now.getMonth() + 1;
    const todayD = now.getDate();
    const todayKey = toDateKey(todayY, todayM, todayD);

    const lrActiveRows = staffOverviewStats.activeRows.filter((e) => isLrProductionEmployee(e));
    const maleCount = lrActiveRows.filter((e) => (e.gender || '').trim() === '男').length;
    const femaleCount = lrActiveRows.filter((e) => (e.gender || '').trim() === '女').length;

    // 今日出勤率（鹿茸菇生产部）
    const todayActiveIds = new Set(
      employees.filter((e) => isEmployeeActiveOn(e, todayY, todayM, todayD)).map((e) => e.id),
    );
    const todayPresentIds = new Set<string>();
    for (const r of attendanceRecords) {
      if (
        r.date === todayKey &&
        (r.status === 'full' || r.status === 'half') &&
        todayActiveIds.has(r.employeeId)
      ) {
        todayPresentIds.add(r.employeeId);
      }
    }

    // 本月出勤率（所选月份；分母 = 该月末在职，分子 = 该月内出勤且月末仍在职）
    const [myStr, mmStr] = effectiveMonth.split('-');
    const my = Number(myStr);
    const mm = Number(mmStr);
    const monthLastDay = new Date(my, mm, 0).getDate();
    const monthEndActiveIds = new Set(
      employees.filter((e) => isEmployeeActiveOn(e, my, mm, monthLastDay)).map((e) => e.id),
    );
    const monthPresentIds = new Set<string>();
    for (const r of attendanceRecords) {
      if (
        r.date.startsWith(`${effectiveMonth}-`) &&
        (r.status === 'full' || r.status === 'half') &&
        monthEndActiveIds.has(r.employeeId)
      ) {
        monthPresentIds.add(r.employeeId);
      }
    }

    return {
      maleCount,
      femaleCount,
      todayActiveCount: todayActiveIds.size,
      todayPresentCount: todayPresentIds.size,
      monthActiveCount: monthEndActiveIds.size,
      monthPresentCount: monthPresentIds.size,
      todayRate: todayActiveIds.size > 0 ? todayPresentIds.size / todayActiveIds.size : null,
      monthRate: monthEndActiveIds.size > 0 ? monthPresentIds.size / monthEndActiveIds.size : null,
    };
  }, [staffOverviewStats.activeRows, employees, attendanceRecords, effectiveMonth]);

  /**
   * 各生产部当日出勤人数（2026-12-13 新增）
   *
   * 出勤人员按部门归类：主部门（生产部直属）+ 一~四阶段（部门名形如「鹿茸菇生产部：三阶段」）。
   * 阶段以部门字段为准（比岗位名可靠：一阶段和四阶段都有叉车工）。
   */
  const presentByDept = useMemo(() => {
    const empty = () => ({ main: 0, s1: 0, s2: 0, s3: 0, s4: 0, total: 0 });
    const lr = empty();
    const bsm = empty();
    let other = 0;
    for (const emp of staffOverviewStats.presentRows) {
      const dept = (emp.department || '').trim();
      const isLr = dept.includes('鹿茸菇');
      const isBsm = dept.includes('双孢菇');
      if (!isLr && !isBsm) {
        other += 1;
        continue;
      }
      const bucket = isLr ? lr : bsm;
      const stage = parseStageFromDepartment(dept);
      bucket.total += 1;
      if (stage === 0) bucket.main += 1;
      else if (stage === 1) bucket.s1 += 1;
      else if (stage === 2) bucket.s2 += 1;
      else if (stage === 3) bucket.s3 += 1;
      else if (stage === 4) bucket.s4 += 1;
      else bucket.main += 1;
    }
    return { lr, bsm, other };
  }, [staffOverviewStats.presentRows]);

  // ===== 月度人员流动（2026-11-06 新增）：本月入职人数 / 本月离职率 / 本月留存率 =====
  // 口径：仅鹿茸菇生产部；固定按「所选月份」统计（日粒度下 = 所选日所在月），不随粒度切换。
  //   离职率 = 本月离职 ÷ (月初在职 + 本月入职)
  //   留存率 = 月末在职 ÷ (月初在职 + 本月入职)
  const staffMonthlyStats = useMemo(() => {
    const [yearStr, monthStr] = effectiveMonth.split('-');
    return calcStaffMonthlyStats(allEmployees, Number(yearStr), Number(monthStr));
  }, [allEmployees, effectiveMonth]);

  /** 离职名单抽屉保存：按数据源写回（鹿茸菇 → employees / 双孢菇 → bsmEmployees） */
  const handleResignSave = useCallback(
    (emp: IEmployee, source: 'lr' | 'bsm') => {
      const setter = source === 'lr' ? setEmployees : setBsmEmployees;
      setter((prev) => prev.map((e) => (e.id === emp.id ? emp : e)));
    },
    [setEmployees, setBsmEmployees],
  );

  // ===== 生产数据统计（monitorStats 统一实现：本地 / ro_cache 快照同口径） =====
  const productionStats = useMemo(() => {
    const [yearStr, monthStr] = effectiveMonth.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    // 日粒度：传 day（1..31）进入日模式；月模式（day 缺省）与 v0.2.6 逐字节一致
    const dayNum = isDayMode && period.day ? Number(period.day.slice(8, 10)) : undefined;
    return calcMonitorProductionStats({
      year,
      month,
      day: dayNum,
      snapshot,
      // 本地打包在 snapshot memo 内已按 settingsTick 重算；
      // bridgeSnapshot 变化（刷新控件/静默获取成功）时事件驱动重算
    });
  }, [effectiveMonth, isDayMode, period.day, snapshot]);

  /**
   * 上月同期生产数据（2026-11-27 新增：卡片右下角「较上月上升/下降 %」环比）
   *
   * 口径与 productionStats 完全一致，只是把年月往前推一个月（1 月 → 上年 12 月）：
   *   - 月模式：对比上月**合计**；
   *   - 日模式：对比上月**同一日**（上月无该日时取不到数，环比不展示）。
   */
  const prevProductionStats = useMemo(() => {
    const [yearStr, monthStr] = effectiveMonth.split('-');
    let year = Number(yearStr);
    let month = Number(monthStr) - 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
    const dayNum = isDayMode && period.day ? Number(period.day.slice(8, 10)) : undefined;
    return calcMonitorProductionStats({
      year,
      month,
      day: dayNum,
      snapshot,
    });
  }, [effectiveMonth, isDayMode, period.day, snapshot]);

  /**
   * 平均单产三张卡（2026-12-12 新增：本日 / 本周 / 本月）
   *
   * 口径：鲜菇采收重量(kg) ÷ 采收下架产量(袋) × 1000，两位小数，单位 g。
   * 与上方卡片不同——这三张按**自然日历**取值（今天 / 最近一个已结束的周五~周四 / 今天所在月），
   * 不随「月/日」选择器变化；weekly 窗口每周五自动滚动（见 services/averageYield）。
   */
  const averageYield = useMemo(
    () => calcAverageYield(snapshot, new Date()),
    [snapshot],
  );

  /**
   * 平均单产「指定日期 / 指定月份」查询（2026-12-13 新增）
   *
   * 与上面「本日 / 本周 / 本月」三张卡互相独立：这三张按**自然日历**取值，
   * 这里由用户自选区间（年 / 月 / 日；日选「整月」= 按月汇总）。
   */
  const [yieldPeriod, setYieldPeriod] = useState<YieldPeriod>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
  });

  const yieldRangeStat = useMemo(() => {
    const { year, month, day } = yieldPeriod;
    const lastDay = new Date(year, month, 0).getDate();
    const isWholeMonth = day === null;
    const from = { year, month, day: isWholeMonth ? 1 : day };
    const to = { year, month, day: isWholeMonth ? lastDay : day };
    const label = isWholeMonth
      ? `${year}-${String(month).padStart(2, '0')}`
      : `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return calcAverageYieldRange(snapshot, from, to, label);
  }, [snapshot, yieldPeriod]);

  // ===== 干菇每日烘干产量（2026-12-12 新增：手动录入，暂无系统数据源）=====
  const [dryDialogOpen, setDryDialogOpen] = useState(false);
  const [dryOutputs, setDryOutputs] = useState<DryOutputMap>(() => loadDryOutputs());
  useEffect(() => {
    const reload = () => setDryOutputs(loadDryOutputs());
    window.addEventListener(DRY_OUTPUT_CHANGE_EVENT, reload);
    // 其它窗口写入 / 下载还原后同步（storage 事件只在跨窗口触发）
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener(DRY_OUTPUT_CHANGE_EVENT, reload);
      window.removeEventListener('storage', reload);
    };
  }, []);

  /** 选定区间（月 / 日）的干菇合计（kg）；没录入时卡片显示「—」 */
  const dryOutputTotal = useMemo(() => {
    const [ys, ms] = effectiveMonth.split('-');
    const y = Number(ys);
    const m = Number(ms);
    const lastDay = new Date(y, m, 0).getDate();
    const from = isDayMode && period.day ? period.day : `${effectiveMonth}-01`;
    const to = isDayMode && period.day ? period.day : `${effectiveMonth}-${String(lastDay).padStart(2, '0')}`;
    return sumDryOutputInRange(dryOutputs, from, to);
  }, [dryOutputs, effectiveMonth, isDayMode, period.day]);

  /**
   * 烘干率三张卡（2026-12-12 新增：本日 / 本周 / 本月）
   *
   * 口径：干菇总重量(kg) ÷ 鲜菇采收重量(kg) × 100，两位小数。
   * 干菇取手工录入（暂无系统数据源），采收与平均单产同源；窗口随自然日历，同样不跟选择器。
   */
  const dryingRate = useMemo(
    () => calcDryingRate(snapshot, dryOutputs, new Date()),
    [snapshot, dryOutputs],
  );

  /**
   * 2026-12-15 需求 1：烘干率跟随右上角「年 / 月 / 日选择器」
   *
   * 原「本日烘干率」卡片被划掉 → 改为「所选日期（所选月份）烘干率」，
   * 与「平均单产」区块共用同一个选择器（选到日 = 单日，选到月 = 整月）。
   */
  const dryingRateRange = useMemo(() => {
    const { year, month, day } = yieldPeriod;
    const lastDay = new Date(year, month, 0).getDate();
    const isWholeMonth = day === null;
    const from = { year, month, day: isWholeMonth ? 1 : day };
    const to = { year, month, day: isWholeMonth ? lastDay : day };
    const label = isWholeMonth
      ? `${year}-${String(month).padStart(2, '0')}`
      : `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return calcDryingRateRange(snapshot, dryOutputs, from, to, label);
  }, [snapshot, dryOutputs, yieldPeriod]);

  /**
   * 2026-12-15 需求 1：周 A 级率 = 周 A 级干菇 ÷ 周总干菇 × 100（保留两位小数）
   *
   * A 级 = A级干菇 + A级小菇（用户口径）；总重 = 干菇录入表的六类合计。
   * 窗口与「本周平均烘干率」一致：最近一个已结束的周五 ~ 周四。
   */
  const weekAGradeRate = useMemo<IAGradeRateStat>(() => {
    const win = resolveWeekWindow(new Date());
    return calcAGradeRate(dryOutputs, win.from, win.to, win.label);
  }, [dryOutputs]);

  // ===== 生育室出库统计（2026-09-21 迭代：本月未出库 / 本月已出库 / 本年度已出库 3 卡数据源） =====
  // 取数口径：只读桥接角色用快照 payload.roomCards（与 RoomCardsSection 只读渲染同源）；
  // 编辑者走 roomCards.ts 的 loadRoomCards 只读 API。纯函数 calcRoomOutStats 见 monitorStats.ts。
  // 监听生育室卡变更事件（编辑保存 / ro_cache 更新）实时重算，避免改卡后统计滞后。
  const [roomCardsTick, setRoomCardsTick] = useState(0);
  useEffect(() => {
    const bump = () => setRoomCardsTick((n) => n + 1);
    window.addEventListener('mogu-room-cards-change', bump);
    window.addEventListener('mogu-ro-cache-change', bump);
    return () => {
      window.removeEventListener('mogu-room-cards-change', bump);
      window.removeEventListener('mogu-ro-cache-change', bump);
    };
  }, []);

  const roomOutStats = useMemo(() => {
    const rc = (useBridge && bridgeSnapshot ? snapshot.roomCards : undefined) ?? loadRoomCards();
    const [yearStr, monthStr] = effectiveMonth.split('-');
    return calcRoomOutStats(rc.rooms, Number(yearStr), Number(monthStr));
  }, [useBridge, bridgeSnapshot, snapshot, roomCardsTick, effectiveMonth]);

  /**
   * 2026-11-11 需求 4：包装「件 ↔ kg」换算规格
   *
   * 数据源顺序（2026-11-11 修正）：
   *   ① 本地「岗位/单价/规格设置」（loadPositionPrices）—— 编辑者刚改完规格即时生效；
   *   ② 快照里的 positionPrices —— 只读角色（桥接快照）兜底。
   * 之前只读 ②，而服务端快照里的 harvest 岗位可能还是旧列表（只有「鲜菇采收工/叉车工」），
   * 新增的「鲜菇包装/切根分选」不在其中，于是明明配了规格也显示「未配置」。
   *
   * 岗位名匹配：先精确匹配，再按关键字宽松匹配（并把命中的岗位名带出去，供 tooltip 说明）。
   */
  const packSpec = useMemo(() => {
    type PriceLike = { name?: string; unit?: string; specKgPerPiece?: number };
    const lists: PriceLike[][] = [];
    try { lists.push(loadPositionPrices().harvest || []); } catch { /* localStorage 不可用则忽略 */ }
    if (snapshot.positionPrices?.harvest) lists.push(snapshot.positionPrices.harvest);

    const pick = (exact: string, keyword: string): { spec: number; sourceName: string } => {
      // ① 精确同名，取第一个 > 0 的规格（本地优先）
      for (const list of lists) {
        const hit = list.find((p) => (p.name || '').trim() === exact);
        const spec = Number(hit?.specKgPerPiece) || 0;
        if (spec > 0) return { spec, sourceName: exact };
      }
      // ② 关键字模糊（如自定义岗位「切根包装」），同样取第一个 > 0 的规格
      for (const list of lists) {
        const hit = list.find((p) => (p.name || '').includes(keyword));
        const spec = Number(hit?.specKgPerPiece) || 0;
        if (spec > 0) return { spec, sourceName: (hit?.name || keyword).trim() };
      }
      return { spec: 0, sourceName: exact };
    };

    const pack = pick(HARVEST_PACK_POSITION, '鲜菇包装');
    // 切根规格必须与「实际取数岗位」对齐（2026-11-11）：卡片取的是哪个岗位的产量，
    // 就取那个岗位的规格，避免「取切根包装的件数、却按切根分选的规格换算」。
    const cutExact = productionStats.lrCutRootPosition || HARVEST_CUT_POSITION;
    const cut = pick(cutExact, '切根');
    return {
      packSpecKg: pack.spec,
      packSpecSource: pack.sourceName,
      cutSpecKg: cut.spec,
      cutSpecSource: cut.sourceName,
    };
  }, [snapshot.positionPrices, productionStats.lrCutRootPosition]);

  /** 切根包装数量是否以「件」录入（决定主/副值换算方向） */
  const cutIsPieceUnit = (productionStats.lrCutRootUnit || '').includes('件');

  // 生产数据卡片配置
  // 2026-11-06 用户指定只展示 6 张（顺序固定）：鹿茸菇装袋 → 鹿茸菇接种 → 鹿茸菇搔菌入库 →
  // 本月已出库 → 本月鲜菇包装 → 本月切根包装。
  // 2026-11-27 新增「鲜菇采收重量（kg）」卡，插在「本月已出库」之后（共 7 张）。
  // 2026-11-27 新增卡片右下角环比标签（较上月上升 / 下降 %，取 prevProductionStats 同口径上月值）。
  // 其余卡片（采收 / 烘干入库 / 生育室出库 / 预计出菇 / 本月未出库 / 本年度已出库 / 前培·后培剩余）
  // 的取数逻辑与 tooltip 全部保留，仅标记 hidden 不渲染 —— 后续需要时把 SHOW_OTHER_CARDS 置 true 即可恢复。
  const SHOW_OTHER_CARDS = false;
  const periodLabel = isDayMode && period.day ? period.day : `${effectiveMonth} 月`;
  const productionCards: { label: string; value: number | string; unit: string; sub?: string; icon: any; color: string; title?: string; prev?: number; hidden?: boolean; onClick?: () => void }[] = [
    { label: '鹿茸菇装袋', value: productionStats.lrBagging, prev: prevProductionStats.lrBagging, unit: '袋', icon: Package, color: 'text-info bg-info/10', title: isDayMode ? `所选日（${periodLabel}）第一阶段默认产量` : undefined },
    {
      label: '鹿茸菇接种',
      value: productionStats.lrInoculation,
      prev: prevProductionStats.lrInoculation,
      unit: '袋',
      icon: Sprout,
      color: 'text-success bg-success/10',
      title: isDayMode
        ? `所选日（${periodLabel}）第二阶段计件默认产量`
        : '第二阶段计件所选月份产量之和：该日录入每日默认产量则取默认，未录入则按该日第二阶段计件记录日总量（同日多行取一条）兜底',
    },
    { label: '鹿茸菇搔菌入库', value: productionStats.lrScratch, prev: prevProductionStats.lrScratch, unit: '袋', icon: Warehouse, color: 'text-primary bg-primary/10', title: isDayMode ? `所选日（${periodLabel}）第三阶段默认产量` : '第三阶段计件所选月份产量之和：该日录入每日默认产量则取默认，未录入则按该日第三阶段计件记录日总量（同日多行取一条）兜底' },
    {
      // 2026-11-06 口径：阶段计件-后段-烘干包装计件「下架机操作员」的每日合计产量
      label: isDayMode ? '当日已出库' : '本月已出库',
      value: productionStats.lrRoomOutbound,
      prev: prevProductionStats.lrRoomOutbound,
      unit: '袋',
      icon: PackageCheck,
      color: 'text-success bg-success/10',
      title: isDayMode
        ? `所选日（${periodLabel}）烘干包装计件中岗位为「下架机操作员」的当日合计产量（袋）；同日多人共享计件只取一个共享值，不逐人相加`
        : `所选月份（${periodLabel}）烘干包装计件中岗位为「下架机操作员」的每日合计产量之和（袋）；同日多人共享计件每日只取一个共享值，不逐人相加`,
    },
    {
      // 2026-11-27 新增：鲜菇采收重量（kg）= 阶段计件-后段-鲜菇采收页各组「批次一 + 批次二」总产量之和，
      // 与采收页「当日合计采菇」同口径；选定月 = 当月合计，选定日 = 当日合计。
      // （原逻辑隐藏的「鹿茸菇采收」卡取同一字段 lrHarvest，已由本卡替代显示。）
      label: isDayMode ? '当日鲜菇采收重量' : '本月鲜菇采收重量',
      value: productionStats.lrHarvest,
      prev: prevProductionStats.lrHarvest,
      unit: 'kg',
      icon: Scale,
      color: 'text-destructive bg-destructive/10',
      title: isDayMode
        ? `所选日（${periodLabel}）鲜菇采收页各组「批次一 + 批次二」总产量之和（kg）；组级共享值按组取一条，不逐人相加`
        : `所选月份（${periodLabel}）鲜菇采收页各组「批次一 + 批次二」总产量之和（kg）；组级共享值按组取一条，不逐人相加`,
    },
    {
      // 2026-11-06 新增：阶段计件-后段-鲜菇采收页「鲜菇包装」件数（批一 + 批二）
      // 2026-11-11：补「kg」折算（件数 × 规格 kg/件，规格取岗位设置）
      label: isDayMode ? '当日鲜菇包装' : '本月鲜菇包装',
      value: productionStats.lrFreshPack,
      prev: prevProductionStats.lrFreshPack,
      unit: '件',
      sub: packSpec.packSpecKg > 0
        ? `—— ${(productionStats.lrFreshPack * packSpec.packSpecKg).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg`
        : '—— 未配置规格（kg/件）',
      icon: Package,
      color: 'text-info bg-info/10',
      title: isDayMode
        ? `所选日（${periodLabel}）鲜菇采收页「鲜菇包装」件数（批次一 + 批次二，组级共享值按组取一条，不逐人相加）；kg = 件数 × 岗位设置「${packSpec.packSpecSource}」规格 ${packSpec.packSpecKg || '未配置'} kg/件`
        : `所选月份（${periodLabel}）鲜菇采收页「鲜菇包装」件数之和（批次一 + 批次二；组级共享值按组取一条，不逐人相加）；kg = 件数 × 岗位设置「${packSpec.packSpecSource}」规格 ${packSpec.packSpecKg || '未配置'} kg/件`,
    },
    {
      // 2026-11-06 新增：阶段计件-后段-鲜菇采收页「切根包装」产量（批一 + 批二）
      // 2026-11-11 修正：该岗位每日按「件」录入（规格 kg/件）→ 主值显示件数，副值 = 件数 × 规格（kg）；
      //                  若取到的岗位是 kg 口径（仅有「切根分选」的老配置），则主值 kg、副值 kg ÷ 规格。
      label: isDayMode ? '当日切根包装' : '本月切根包装',
      value: productionStats.lrCutRoot,
      prev: prevProductionStats.lrCutRoot,
      unit: productionStats.lrCutRootUnit,
      sub: packSpec.cutSpecKg > 0
        ? (cutIsPieceUnit
            ? `—— ${(productionStats.lrCutRoot * packSpec.cutSpecKg).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg`
            : `—— ${(productionStats.lrCutRoot / packSpec.cutSpecKg).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 件`)
        : '—— 未配置规格（kg/件）',
      icon: Leaf,
      color: 'text-warning bg-warning/10',
      title: isDayMode
        ? `所选日（${periodLabel}）鲜菇采收页「${productionStats.lrCutRootPosition}」产量（批次一 + 批次二，组级共享值按组取一条，不逐人相加），按岗位设置的单位「${productionStats.lrCutRootUnit}」录入；${cutIsPieceUnit ? `kg = 件数 × 岗位设置「${packSpec.cutSpecSource}」规格 ${packSpec.cutSpecKg || '未配置'} kg/件` : `件 = kg ÷ 岗位设置「${packSpec.cutSpecSource}」规格 ${packSpec.cutSpecKg || '未配置'} kg/件`}`
        : `所选月份（${periodLabel}）鲜菇采收页「${productionStats.lrCutRootPosition}」产量之和（批次一 + 批次二；组级共享值按组取一条，不逐人相加），按岗位设置的单位「${productionStats.lrCutRootUnit}」录入；${cutIsPieceUnit ? `kg = 件数 × 岗位设置「${packSpec.cutSpecSource}」规格 ${packSpec.cutSpecKg || '未配置'} kg/件` : `件 = kg ÷ 岗位设置「${packSpec.cutSpecSource}」规格 ${packSpec.cutSpecKg || '未配置'} kg/件`}`,
    },
    // ===== 2026-12-12 新增两张卡（用户截图指定）：下架数据 / 干菇数据 =====
    {
      // 下架数据 = 阶段计件-后段-采收下架（烘干包装「下架机操作员」）产量（袋）
      // 与「本月已出库」同源同口径，单列一张卡便于与干菇数据并排看「每袋出干菇」
      label: isDayMode ? '当日下架数据' : '本月下架数据',
      value: productionStats.lrRoomOutbound,
      prev: prevProductionStats.lrRoomOutbound,
      unit: '袋',
      icon: PackageOpen,
      color: 'text-info bg-info/10',
      title: isDayMode
        ? `所选日（${periodLabel}）阶段计件-后段-采收下架（烘干包装计件「下架机操作员」）当日合计产量（袋）；同日多人共享计件只取一个共享值，不逐人相加`
        : `所选月份（${periodLabel}）阶段计件-后段-采收下架（烘干包装计件「下架机操作员」）每日合计产量之和（袋）；同日多人共享计件每日只取一个共享值，不逐人相加`,
    },
    {
      // 干菇数据 = 手动录入的六类干菇合计（kg）；暂无系统数据源，点击卡片打开录入表单
      label: isDayMode ? '当日干菇数据' : '本月干菇数据',
      value: dryOutputTotal > 0 ? dryOutputTotal : '—',
      unit: 'kg',
      icon: Thermometer,
      color: 'text-warning bg-warning/10',
      sub: dryOutputTotal > 0 ? undefined : '未录入',
      title: `干菇数据（${periodLabel}）：手动录入的六类干菇（A级干菇 / A级小菇 / B级干菇 / C级统菇 / 碎菇 / 其他入库）重量合计（kg）。\n当前烘干产量暂无系统数据源，先人工按天填报——点击本卡打开录入表单。`,
      onClick: () => setDryDialogOpen(true),
    },
    // ===== 以下为「逻辑隐藏」卡片：取数照常计算，仅不渲染 =====
    { label: '鹿茸菇烘干入库', value: productionStats.lrDry, unit: 'kg', icon: Thermometer, color: 'text-warning bg-warning/10', title: '当月鲜菇采收产量 × 当月综合烘干率（当月未填写时沿用最近一次填写月份的值，从未填写时按默认烘干率 11.29% 计）；与采收卡片同源计算', hidden: true },
    { label: '生育室出库', value: productionStats.lrRoomOutbound, unit: '袋', icon: Warehouse, color: 'text-info bg-info/10', title: isDayMode ? `所选日（${periodLabel}）烘干包装计件中岗位为「下架机操作员」的计件数据（按袋数；同日多人共享计件只取一个共享值，不逐人相加）` : `所选月份烘干包装计件中岗位为「下架机操作员」的计件数据（按袋数；同日多人共享计件每日只取一个共享值，不逐人相加）`, hidden: true },
    { label: '预计出菇', value: productionStats.lrExpected, unit: 'kg', icon: TrendingUp, color: 'text-primary bg-primary/10', hidden: true },
    {
      label: '本月未出库',
      value: roomOutStats.monthNotOutBags,
      unit: '袋',
      icon: PackageOpen,
      color: 'text-info bg-info/10',
      title: '本月生育室未出库数量：当前「是否出库」未标记为「是」（含未选择）且入库日期在本月的生育室，其入库数量之和（袋，全部批次槽位求和）。本卡取「生育室管理」卡的出库标记，与已出库卡（阶段计件口径）不同源',
      hidden: true,
    },
    {
      label: '本年度已出库',
      value: productionStats.lrRoomOutboundYear,
      unit: '袋',
      icon: CalendarCheck,
      color: 'text-success bg-success/10',
      title: `所选月份所在年度（${effectiveMonth.slice(0, 4)} 年）烘干包装计件中岗位为「下架机操作员」的每日合计产量之和（袋）；同日多人共享计件每日只取一个共享值`,
      hidden: true,
    },
    {
      label: '前培剩余',
      value: '—',
      unit: '袋',
      icon: Hourglass,
      color: 'text-warning bg-warning/10',
      title: '前培剩余数量（袋）：数据来源待定，暂不统计',
      hidden: true,
    },
    {
      label: '后培剩余',
      value: '—',
      unit: '袋',
      icon: Hourglass,
      color: 'text-warning bg-warning/10',
      title: '后培剩余数量（袋）：数据来源待定，暂不统计',
      hidden: true,
    },
  ];

  return (
    <div className="flex flex-col h-full bg-background overflow-hidden">
      <PageHeader
        title="生产监测看板"
        subtitle="房间生产、计划达成与人工成本的月度/日度只读看板"
        icon={<Activity className="size-5" />}
        tone="brand"
        badge={(
          <span className="text-2xs font-normal rounded bg-white/15 px-1.5 py-0.5 shrink-0">只读</span>
        )}
      />
      {/* 顶部工具栏 */}
      <div className="shrink-0 border-b border-border bg-card px-4 py-3">
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-2 ml-auto">
            <ModuleRefreshButton moduleLabel="生产监测" onRefresh={handleModuleRefresh} />
            {useBridge && (
              <>
                {/* R1-4 / D1-11：刷新控件 = 触发静默获取并按缓存重算统计 */}
                {fetchedAtLabel && (
                  <span
                    className="flex items-center gap-1 text-xs text-muted-foreground bg-muted px-2 py-1 rounded"
                    title="只读快照数据截至时间"
                  >
                    <Clock className="size-3" />
                    数据截至 {fetchedAtLabel}
                  </span>
                )}
                {/* 2026-09-20：文员上传时间（若快照带 serverUploadedAt；用于识别桥接数据是否滞后） */}
                {uploadedAtLabel && (
                  <span
                    className="flex items-center gap-1 text-xs text-muted-foreground bg-muted px-2 py-1 rounded shrink-0"
                    title="文员客户端最近一次上传快照时间"
                  >
                    <Upload className="size-3" />
                    文员上传 {uploadedAtLabel}
                  </span>
                )}
                <button
                  onClick={() => { void refreshBridge(); }}
                  disabled={bridgeLoading}
                  className="flex items-center gap-1 h-8 px-2.5 text-xs border border-border rounded-md bg-background hover:bg-accent transition-colors disabled:opacity-50"
                  title="获取最新查阅数据（鹿茸菇阶段计件）"
                >
                  <RotateCw className={`size-3.5 ${bridgeLoading ? 'animate-spin' : ''}`} />
                  刷新
                </button>
              </>
            )}
            {/* R1：月/日粒度切换（Segmented，默认"月"，记忆上次选择） */}
            <div className="flex items-center rounded-md border border-border overflow-hidden" title="时间粒度：按月或按日">
              <button
                onClick={() => handleGranularityChange('month')}
                className={`h-8 px-3 text-xs transition-colors ${period.granularity === 'month' ? 'bg-primary text-primary-foreground font-semibold' : 'bg-background text-muted-foreground hover:bg-muted'}`}
              >
                月
              </button>
              <button
                onClick={() => handleGranularityChange('day')}
                className={`h-8 px-3 text-xs transition-colors border-l border-border ${period.granularity === 'day' ? 'bg-primary text-primary-foreground font-semibold' : 'bg-background text-muted-foreground hover:bg-muted'}`}
              >
                日
              </button>
            </div>
            {period.granularity === 'month' ? (
              <input
                type="month"
                value={period.month}
                onChange={(e) => setPeriod((prev) => ({ ...prev, month: e.target.value }))}
                className="h-8 px-2 text-xs border border-border rounded-md bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            ) : (
              <CalendarPeriodPicker
                value={period.day}
                month={effectiveMonth}
                onChange={(d) => setPeriod((prev) => ({ ...prev, day: d }))}
              />
            )}
          </div>
        </div>
      </div>

      {/* 主内容区 */}
      <div className="flex-1 overflow-auto p-4 space-y-6">
        {/* 2026-09-21 迭代：原「考勤出勤统计」「人员变动统计」两卡移除，
            改为单张「员工一览」卡（Boos-OA 隐藏，沿用原门控行为） */}
        {!isBoosOa && (
          <section>
            <div className="bg-card border border-border rounded-lg p-4">
              <div className="flex items-center gap-2 mb-3">
                <Users className="size-4 text-primary" />
                {/* 2026-10-14：标题可点击 → 打开「鹿茸菇人员日报」复制弹窗 */}
                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  className="text-sm font-medium text-foreground hover:text-primary hover:underline underline-offset-2 transition-colors"
                  title="点击生成可复制的鹿茸菇人员日报"
                >
                  员工一览
                </button>
                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  className="ml-auto flex items-center gap-1 h-7 px-2.5 text-xs border border-border rounded-md bg-background hover:bg-accent transition-colors"
                  title="生成「鹿茸菇人员日报」纯文本并复制到剪贴板"
                >
                  <ClipboardCopy className="size-3.5" />
                  复制日报
                </button>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <button
                  type="button"
                  onClick={() => setStaffExpand((prev) => (prev === 'resigned' ? null : 'resigned'))}
                  aria-expanded={staffExpand === 'resigned'}
                  className={
                    'text-center p-2 bg-destructive/10 rounded transition-all hover:bg-destructive/15 hover:ring-1 hover:ring-destructive/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-destructive/40 group ' +
                    (staffExpand === 'resigned' ? 'ring-1 ring-destructive/40' : '')
                  }
                  title={`${staffOverviewStats.dayMode ? '所选日期当天离职的员工数' : '所选月份内离职日期已登记的员工数'}（点击在位展开人员信息）`}
                >
                  <div className="text-xl font-bold text-destructive group-hover:underline underline-offset-2">{staffOverviewStats.resignedCount}</div>
                  <div className="text-xs text-destructive flex items-center justify-center gap-0.5">
                    {staffOverviewStats.dayMode ? '当日离职人数' : '当月离职人数'}
                    <UserMinus className="size-3 opacity-70" />
                    <ChevronDown className={'size-3 transition-transform ' + (staffExpand === 'resigned' ? 'rotate-180' : '')} />
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setStaffExpand((prev) => (prev === 'active' ? null : 'active'))}
                  aria-expanded={staffExpand === 'active'}
                  className={
                    'text-center p-2 bg-info/10 rounded transition-all hover:bg-info/15 hover:ring-1 hover:ring-info/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-info/40 group ' +
                    (staffExpand === 'active' ? 'ring-1 ring-info/40' : '')
                  }
                  title={(staffOverviewStats.dayMode ? '所选日期当天在职的员工数（离职日期晚于该日）' : '所选月份最后一天仍在职的员工数') + '（点击在位展开人员信息）'}
                >
                  <div className="text-xl font-bold text-info">{staffOverviewStats.activeCount}</div>
                  <div className="text-xs text-info flex items-center justify-center gap-0.5">
                    {staffOverviewStats.dayMode ? '当日在职人数' : '当前在职人数'}
                    <ChevronDown className={'size-3 opacity-70 transition-transform ' + (staffExpand === 'active' ? 'rotate-180' : '')} />
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setStaffExpand((prev) => (prev === 'present' ? null : 'present'))}
                  aria-expanded={staffExpand === 'present'}
                  className={
                    'text-center p-2 bg-success/10 rounded transition-all hover:bg-success/15 hover:ring-1 hover:ring-success/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-success/40 group ' +
                    (staffExpand === 'present' ? 'ring-1 ring-success/40' : '')
                  }
                  title={(staffOverviewStats.dayMode ? '所选日期「出勤」+「半天」状态的人数合计' : '所选月份内任一天「出勤」+「半天」状态的人数合计（按人去重）') + '（点击在位展开人员信息）'}
                >
                  <div className="text-xl font-bold text-success">{staffOverviewStats.presentCount}</div>
                  <div className="text-xs text-success flex items-center justify-center gap-0.5">
                    {staffOverviewStats.dayMode ? '当日出勤人数' : '当月出勤人数'}
                    <ChevronDown className={'size-3 opacity-70 transition-transform ' + (staffExpand === 'present' ? 'rotate-180' : '')} />
                  </div>
                </button>
                {/* 2026-11-06 新增：本月入职 / 离职率 / 留存率（固定按所选月份，不随日/月粒度切换） */}
                <button
                  type="button"
                  onClick={() => setStaffExpand((prev) => (prev === 'hired' ? null : 'hired'))}
                  aria-expanded={staffExpand === 'hired'}
                  className={
                    'text-center p-2 bg-primary/10 rounded transition-all hover:bg-primary/15 hover:ring-1 hover:ring-primary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 group ' +
                    (staffExpand === 'hired' ? 'ring-1 ring-primary/40' : '')
                  }
                  title={`本月入职人数：入职日期落在 ${staffMonthlyStats.monthKey} 的鹿茸菇生产部人员数（不随“月/日”粒度切换，日粒度下取所选日所在月；点击展开人员信息）`}
                >
                  <div className="text-xl font-bold text-primary group-hover:underline underline-offset-2">{staffMonthlyStats.hiredCount}</div>
                  <div className="text-xs text-primary flex items-center justify-center gap-0.5">
                    本月入职人数
                    <ChevronDown className={'size-3 opacity-70 transition-transform ' + (staffExpand === 'hired' ? 'rotate-180' : '')} />
                  </div>
                </button>
                <div
                  className="text-center p-2 bg-warning/10 rounded"
                  title={`本月离职率 = 本月离职 ÷ (月初在职 + 本月入职)\n= ${staffMonthlyStats.resignedCount} ÷ (${staffMonthlyStats.monthStartActive} + ${staffMonthlyStats.hiredCount}) = ${formatPercent(staffMonthlyStats.turnoverRate)}\n月初在职 = ${staffMonthlyStats.monthKey} 上个月最后一天在册人数；分母为 0 时按 0% 计`}
                >
                  <div className="text-xl font-bold text-warning">
                    {staffMonthlyStats.rateBase > 0 ? formatPercent(staffMonthlyStats.turnoverRate) : '—'}
                  </div>
                  <div className="text-xs text-warning">本月离职率</div>
                </div>
                {/* 2026-12-17 新增：在职男工 / 在职女工 / 今日出勤率 / 本月出勤率；同日按用户要求移除「本月留存率」卡 */}
                <div
                  className="text-center p-2 bg-info/10 rounded"
                  title="鹿茸菇生产部在职人员中性别为「男」的人数（基准日与在职人数卡一致，与人员日报男工同口径）"
                >
                  <div className="text-xl font-bold text-info">{staffGenderAttendance.maleCount}</div>
                  <div className="text-xs text-info">在职男工数量</div>
                </div>
                <div
                  className="text-center p-2 bg-primary/10 rounded"
                  title="鹿茸菇生产部在职人员中性别为「女」的人数（基准日与在职人数卡一致，与人员日报女工同口径）"
                >
                  <div className="text-xl font-bold text-primary">{staffGenderAttendance.femaleCount}</div>
                  <div className="text-xs text-primary">在职女工数量</div>
                </div>
                <div
                  className="text-center p-2 bg-success/10 rounded"
                  title={`今日出勤率 = 今日出勤人数 ÷ 今日在职人数\n= ${staffGenderAttendance.todayPresentCount} ÷ ${staffGenderAttendance.todayActiveCount} = ${staffGenderAttendance.todayRate === null ? '—' : formatPercent(staffGenderAttendance.todayRate)}\n统计范围：鹿茸菇生产部；出勤按考勤「出勤」+「半天」计，按人去重`}
                >
                  <div className="text-xl font-bold text-success">
                    {staffGenderAttendance.todayRate === null ? '—' : formatPercent(staffGenderAttendance.todayRate)}
                  </div>
                  <div className="text-xs text-success">今日出勤率</div>
                </div>
                <div
                  className="text-center p-2 bg-warning/10 rounded"
                  title={`本月出勤率 = 本月出勤人数（按人去重）÷ 本月末在职人数\n= ${staffGenderAttendance.monthPresentCount} ÷ ${staffGenderAttendance.monthActiveCount} = ${staffGenderAttendance.monthRate === null ? '—' : formatPercent(staffGenderAttendance.monthRate)}\n统计范围：鹿茸菇生产部 · ${effectiveMonth}；出勤按考勤「出勤」+「半天」计，仅统计月末仍在职人员`}
                >
                  <div className="text-xl font-bold text-warning">
                    {staffGenderAttendance.monthRate === null ? '—' : formatPercent(staffGenderAttendance.monthRate)}
                  </div>
                  <div className="text-xs text-warning">本月出勤率</div>
                </div>
              </div>
              {/* ===== 卡片原位展开：人员基本信息（2026-12-06 交互升级）===== */}
              {staffExpand && (() => {
                const meta =
                  staffExpand === 'resigned'
                    ? {
                        title: staffOverviewStats.dayMode ? '当日离职人员' : '当月离职人员',
                        tone: 'text-destructive',
                        bg: 'bg-destructive/10',
                        border: 'border-destructive/25',
                        rows: resignedRows.map((r) => r.emp),
                      }
                    : staffExpand === 'active'
                      ? {
                          title: staffOverviewStats.dayMode ? '当日在职人员' : '当前在职人员',
                          tone: 'text-info',
                          bg: 'bg-info/10',
                          border: 'border-info/25',
                          rows: staffOverviewStats.activeRows,
                        }
                      : staffExpand === 'hired'
                        ? {
                            title: '本月入职人员',
                            tone: 'text-primary',
                            bg: 'bg-primary/10',
                            border: 'border-primary/25',
                            rows: staffMonthlyStats.hiredRows,
                          }
                        : {
                            title: staffOverviewStats.dayMode ? '当日出勤人员' : '当月出勤人员',
                            tone: 'text-success',
                            bg: 'bg-success/10',
                            border: 'border-success/25',
                            rows: staffOverviewStats.presentRows,
                          };
                return (
                  <div className={`mt-3 rounded-lg border ${meta.border} ${meta.bg} overflow-hidden nav-stagger`}>
                    <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border/60">
                      <div className={`text-xs font-medium ${meta.tone}`}>
                        {meta.title}
                        <span className="ml-1.5 text-muted-foreground font-normal">共 {meta.rows.length} 人</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {staffExpand === 'resigned' && (
                          <button
                            type="button"
                            onClick={() => setResignOpen(true)}
                            className="h-6 px-2 text-2xs border border-border rounded bg-background hover:bg-accent transition-colors"
                            title="打开离职名单抽屉（可查询 / 导出 / 编辑离职手续）"
                          >
                            名单详情
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setStaffExpand(null)}
                          className="h-6 px-2 text-2xs text-muted-foreground hover:text-foreground transition-colors"
                        >
                          收起
                        </button>
                      </div>
                    </div>
                    {/* 2026-12-15：各生产部出勤人数移出表头，改为表格上方一行紧凑说明——
                        原来塞在 <th> 里多行折行，把表头撑高到 4~5 行，还挤压列宽导致错列、首行被遮挡。 */}
                    {staffExpand === 'present' && (
                      <div className="flex items-center flex-wrap gap-x-3 gap-y-1 px-3 py-1.5 text-2xs text-muted-foreground border-b border-border/60">
                        <span className="font-medium text-foreground whitespace-nowrap">
                          各生产部{staffOverviewStats.dayMode ? '当日' : '当月'}出勤人数
                        </span>
                        <span className="whitespace-nowrap">
                          鹿茸菇生产部：
                          <span className="tabular-nums">
                            主部门 {presentByDept.lr.main} 人 · 一阶段 {presentByDept.lr.s1} 人 · 二阶段 {presentByDept.lr.s2} 人 · 三阶段 {presentByDept.lr.s3} 人 · 四阶段 {presentByDept.lr.s4} 人
                          </span>
                        </span>
                        {presentByDept.bsm.total > 0 && (
                          <span className="whitespace-nowrap">
                            双孢菇生产部：
                            <span className="tabular-nums">
                              主部门 {presentByDept.bsm.main} 人 · 一阶段 {presentByDept.bsm.s1} 人 · 二阶段 {presentByDept.bsm.s2} 人 · 三阶段 {presentByDept.bsm.s3} 人 · 四阶段 {presentByDept.bsm.s4} 人
                            </span>
                          </span>
                        )}
                        {presentByDept.other > 0 && <span className="whitespace-nowrap">其它部门：{presentByDept.other} 人</span>}
                      </div>
                    )}
                    <div className="max-h-72 overflow-auto">
                      {meta.rows.length === 0 ? (
                        <div className="px-3 py-6 text-center text-2xs text-muted-foreground">该口径下暂无人员</div>
                      ) : (
                        <table className="w-full table-fixed text-2xs border-collapse">
                          <thead className="sticky top-0 z-10 bg-background/95 backdrop-blur shadow-[0_1px_0_0_hsl(var(--border))]">
                            <tr className="text-muted-foreground align-middle">
                              <th className="w-20 px-2 py-1.5 text-left font-medium border-b border-border/60 whitespace-nowrap">姓名</th>
                              <th className="w-12 px-2 py-1.5 text-center font-medium border-b border-border/60 whitespace-nowrap">性别</th>
                              <th className="px-2 py-1.5 text-left font-medium border-b border-border/60 whitespace-nowrap">部门</th>
                              <th className="w-32 px-2 py-1.5 text-left font-medium border-b border-border/60 whitespace-nowrap">联系电话</th>
                              <th className="w-24 px-2 py-1.5 text-center font-medium border-b border-border/60 whitespace-nowrap">入职时间</th>
                              <th className="w-24 px-2 py-1.5 text-center font-medium border-b border-border/60 whitespace-nowrap">离职时间</th>
                            </tr>
                          </thead>
                          <tbody>
                            {meta.rows.map((emp) => (
                              <tr key={emp.id} className="hover:bg-background/60 align-middle">
                                <td className="h-8 px-2 align-middle border-b border-border/40 font-medium text-foreground truncate whitespace-nowrap" title={emp.name}>{emp.name}</td>
                                <td className="h-8 px-2 align-middle border-b border-border/40 text-center whitespace-nowrap">{emp.gender || '—'}</td>
                                <td className="h-8 px-2 align-middle border-b border-border/40 truncate whitespace-nowrap" title={emp.department}>{emp.department || '—'}</td>
                                <td className="h-8 px-2 align-middle border-b border-border/40 tabular-nums whitespace-nowrap">{emp.phone || '—'}</td>
                                <td className="h-8 px-2 align-middle border-b border-border/40 text-center tabular-nums whitespace-nowrap">{emp.hireDate || '—'}</td>
                                <td className="h-8 px-2 align-middle border-b border-border/40 text-center tabular-nums whitespace-nowrap">{emp.resignationDate || emp.absenceDate || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                );
              })()}
              <div className="mt-2 text-2xs text-muted-foreground">
                {staffMonthlyStats.monthKey}：月初在职 {staffMonthlyStats.monthStartActive} 人 + 本月入职 {staffMonthlyStats.hiredCount} 人
                = 分母 {staffMonthlyStats.rateBase} 人；本月离职 {staffMonthlyStats.resignedCount} 人 → 月末在职 {staffMonthlyStats.monthEndActive} 人
                <span className="ml-1">（离职率 / 留存率的分子分母均取鹿茸菇生产部员工档案的入职、离职日期）</span>
              </div>
            </div>
          </section>
        )}

        {/* 2026-09-19：桥接数据缺失时显式提示（原实现静默降级本地数据 → 采收/生育室出库恒为 0 难以排查） */}
        {bridgePayloadMissing && (
          <div className="text-xs bg-warning/10 text-warning border border-warning/25 rounded-md px-3 py-2">
            ⚠ 尚未获取到鹿茸菇生产文员的阶段计件记录{!bridgeSnapshot ? '（从未成功拉取）' : '（快照中该部分为空）'}
            ，请点击右上角「刷新」重新获取；若仍为空，请文员账号登录新版后执行一次「上传数据」。
          </div>
        )}

        {/* 生产数据 */}
        <section>
          <h4 className="text-sm font-semibold text-foreground mb-3 flex items-center gap-2">
            <Factory className="size-4 text-primary" />
            生产数据统计
          </h4>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {productionCards.filter((card) => !card.hidden || SHOW_OTHER_CARDS).map((card) => (
              <StatCard
                key={card.label}
                label={card.label}
                value={card.value}
                unit={card.unit}
                sub={card.sub}
                prev={card.prev}
                icon={card.icon}
                color={card.color}
                title={card.title}
                onClick={card.onClick}
              />
            ))}
          </div>

          {/* 平均单产（2026-12-12 新增）：本日 / 本周 / 本月，按自然日历取值
              = 鲜菇采收重量(kg) ÷ 采收下架产量(袋) × 1000，单位 g，两位小数 */}
          <div className="mt-4">
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <Gauge className="size-4 text-success" />
              <h5 className="text-xs font-semibold text-foreground">平均单产（每袋出菇重量）</h5>
              <span className="text-2xs text-muted-foreground">
                本日 / 本周 / 本月按自然日历取值；右侧选择器可查指定日期或指定月份
              </span>
              {/* 2026-12-13 新增：年 / 月 / 日选择器（指定日期或整月） */}
              <div className="ml-auto">
                <YieldDatePicker value={yieldPeriod} onChange={setYieldPeriod} />
              </div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              <YieldCard
                label={yieldPeriod.day === null ? '所选月份平均单产' : '所选日期平均单产'}
                windowStat={yieldRangeStat}
                nodeText={yieldRangeStat.label}
                icon={CalendarRange}
                color="text-info bg-info/10"
                title={`${yieldPeriod.day === null ? '所选月份' : '所选日期'}（${yieldRangeStat.label}）平均单产 = 区间采收重量 ÷ 区间采收下架产量 × 1000\n= ${yieldRangeStat.harvestKg} kg ÷ ${yieldRangeStat.downBags} 袋 × 1000 = ${formatYieldGram(yieldRangeStat.gramPerBag)} g`}
              />
              <YieldCard
                label="本周平均单产"
                windowStat={averageYield.week}
                nodeText={`${averageYield.week.label}`}
                icon={CalendarRange}
                color="text-info bg-info/10"
                title={`本周（${averageYield.week.label}，周五~周四）平均单产 = 区间采收重量 ÷ 区间采收下架产量 × 1000\n= ${averageYield.week.harvestKg} kg ÷ ${averageYield.week.downBags} 袋 × 1000 = ${formatYieldGram(averageYield.week.gramPerBag)} g\n每周五自动刷新为刚结束的那一周（上周五~本周四）`}
              />
              <YieldCard
                label="本月平均单产"
                windowStat={averageYield.month}
                nodeText={`${averageYield.month.label}`}
                icon={CalendarDays}
                color="text-info bg-info/10"
                title={`本月（${averageYield.month.label}）平均单产 = 当月鲜菇采收重量之和 ÷ 当月采收下架产量之和 × 1000\n= ${averageYield.month.harvestKg} kg ÷ ${averageYield.month.downBags} 袋 × 1000 = ${formatYieldGram(averageYield.month.gramPerBag)} g`}
              />
            </div>
            {/* 烘干率（2026-12-12 新增）：干菇总重 ÷ 鲜菇采收重量 × 100
                2026-12-15 需求 1：「本日烘干率」改为跟随上方选择器的「所选日期烘干率」，
                并新增「周 A 级率」卡（A 级干菇 ÷ 周总干菇 × 100）。 */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-3">
              <RateCard
                label={yieldPeriod.day === null ? '所选月份烘干率' : '所选日期烘干率'}
                stat={dryingRateRange}
                icon={Thermometer}
                color="text-warning bg-warning/10"
                title={`${yieldPeriod.day === null ? '所选月份' : '所选日期'}（${dryingRateRange.label}）烘干率 = 区间干菇总重量 ÷ 区间鲜菇采收重量 × 100\n= ${dryingRateRange.dryKg} kg ÷ ${dryingRateRange.harvestKg} kg × 100 = ${formatRate(dryingRateRange.rate)}%`}
              />
              <RateCard
                label="本周平均烘干率"
                stat={dryingRate.week}
                icon={CalendarRange}
                color="text-warning bg-warning/10"
                title={`本周（${dryingRate.week.label}，周五~周四）平均烘干率 = 区间干菇总重量 ÷ 区间鲜菇采收重量 × 100\n= ${dryingRate.week.dryKg} kg ÷ ${dryingRate.week.harvestKg} kg × 100 = ${formatRate(dryingRate.week.rate)}%`}
              />
              <RateCard
                label="本月平均烘干率"
                stat={dryingRate.month}
                icon={CalendarDays}
                color="text-destructive bg-destructive/10"
                title={`本月（${dryingRate.month.label}）平均烘干率 = 当月干菇总重量 ÷ 当月鲜菇采收重量 × 100\n= ${dryingRate.month.dryKg} kg ÷ ${dryingRate.month.harvestKg} kg × 100 = ${formatRate(dryingRate.month.rate)}%`}
              />
              <AGradeRateCard
                stat={weekAGradeRate}
                icon={Award}
                color="text-success bg-success/10"
                title={`本周（${weekAGradeRate.label}，周五~周四）A 级率 = 周 A 级干菇 ÷ 周总干菇 × 100\n= ${weekAGradeRate.aKg} kg ÷ ${weekAGradeRate.totalKg} kg × 100 = ${formatRate(weekAGradeRate.rate)}%\nA 级 = A级干菇 + A级小菇；总干菇 = 六类干菇录入合计`}
              />
            </div>
          </div>

          {/* 预计出菇动态时间段说明（对应「预计出菇」卡，2026-11-06 随该卡一并逻辑隐藏） */}
          {SHOW_OTHER_CARDS && (
          <div className="mt-2 text-xs text-muted-foreground bg-muted/40 border border-border rounded-md px-3 py-2">
            {productionStats.fruitingWindow ? (
              <>
                <span className="font-medium text-foreground">预计出菇时间段：</span>
                {productionStats.fruitingWindow.start.year}-{String(productionStats.fruitingWindow.start.month).padStart(2, '0')}-{String(productionStats.fruitingWindow.start.day).padStart(2, '0')}
                {' ~ '}
                {productionStats.fruitingWindow.end.year}-{String(productionStats.fruitingWindow.end.month).padStart(2, '0')}-{String(productionStats.fruitingWindow.end.day).padStart(2, '0')}
                <span className="ml-2">
                  （{periodLabel} 装袋批次：装袋次日接种 → 前培观察 23 天 → 后培入库观察 50 天 → 搔菌入库生育养护 28 天，共 {DAYS_BAGGING_TO_FRUIT} 天后采收出菇；每袋出菇 {KG_PER_BAG_EXPECTED}kg）
                </span>
              </>
            ) : (
              <span>预计出菇时间段：{periodLabel} 暂无装袋默认产量填写记录，填写第一阶段默认产量后自动生成。</span>
            )}
          </div>
          )}
        </section>

        {/* R3-4：装袋/搔菌/采收计划区块（五档"计划 vs 实际"；
            2026-11-06 起搔菌/采收的**月度档**支持手动填写当月总计划，其余档仍自动推算） */}
        <PlanSection
          selectedPeriod={{ month: effectiveMonth, day: period.day, granularity: period.granularity }}
          stats={{
            lrBagging: productionStats.lrBagging,
            lrScratch: productionStats.lrScratch,
            lrHarvest: productionStats.lrHarvest,
          }}
          snapshot={snapshot}
        />

        {/* 2026-11-11：「人工成本计算」区块（人工成本四阶段 + 装袋/采收成本），随月选择联动 */}
        <FrontCostSection
          period={{ month: effectiveMonth, day: period.day, granularity: period.granularity }}
          snapshot={snapshot}
          employees={employees}
          attendanceRecords={attendanceRecords}
        />

        {/* 2026-09-21 迭代：原「数字化一览」区块已迁出为独立「数字化管理」页
            （路由 digital-manage，导航项「生产监测」组内），此处挂载点移除避免双份展示。 */}

        {/* 数据来源说明 */}
        <section className="text-xs text-muted-foreground bg-muted/30 rounded-lg p-3">
          <p>说明：本看板为只读监测页面，数据来源于各模块录入的考勤、生产、招聘、离职记录，不可在此页面编辑。</p>
          <p className="mt-1">如需修改数据，请前往对应功能模块进行操作。</p>
        </section>
      </div>

      {/* 2026-11-06 新增：离职人员名单弹窗（入口 = 「当月/当日离职人数」数字，含右侧编辑抽屉） */}
      <ResignedEmployeeDialog
        open={resignOpen}
        onOpenChange={setResignOpen}
        periodLabel={
          staffOverviewStats.dayMode && period.day
            ? `${period.day} 当日`
            : `${effectiveMonth} 当月`
        }
        monthKey={effectiveMonth}
        dayKey={staffOverviewStats.dayMode && period.day ? period.day : null}
        rows={resignedRows}
        editable={canEditPersonnel}
        onSave={handleResignSave}
      />

      {/* 2026-12-12 新增：干菇每日烘干产量录入（入口 = 生产数据统计「干菇数据」卡） */}
      <DryOutputDialog
        open={dryDialogOpen}
        onOpenChange={setDryDialogOpen}
        monthKey={effectiveMonth}
        editable={canEditMonitor}
      />

      {/* 2026-10-14 新增：鹿茸菇人员日报复制弹窗（入口 = 员工一览卡标题 / 「复制日报」按钮） */}
      <StaffDailyReportDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        employees={employees}
        attendanceRecords={attendanceRecords}
      />
    </div>
  );
}

/** 统计卡片组件 */
/**
 * 平均单产卡（2026-12-12 新增）
 *
 * 主值：g/袋（两位小数）；副行：日期节点；底部小字：分子/分母原始量，便于现场对账。
 * 分母为 0（该区间还没录「采收下架」）时显示「—」并说明原因，不用 0 误导。
 */
function YieldCard({
  label,
  windowStat,
  nodeText,
  icon: Icon,
  color,
  title,
}: {
  label: string;
  windowStat: IYieldWindowStat;
  /** 日期节点（本日 = 2026-12-12；本周 = 12/4-12/10；本月 = 2026-12） */
  nodeText: string;
  icon: any;
  color: string;
  title?: string;
}) {
  const hasBase = windowStat.downBags > 0;
  return (
    <div className="bg-card border border-border rounded-lg p-3 flex flex-col h-full" title={title}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <div className={`size-7 rounded-md flex items-center justify-center ${color}`}>
          <Icon className="size-3.5" />
        </div>
      </div>
      <div className="flex items-baseline gap-1">
        <span className={`text-lg font-bold ${hasBase ? 'text-foreground' : 'text-muted-foreground'}`}>
          {formatYieldGram(windowStat.gramPerBag)}
        </span>
        <span className="text-xs text-muted-foreground">g/袋</span>
        <span className="ml-auto text-2xs text-muted-foreground tabular-nums">{nodeText}</span>
      </div>
      <div className="mt-auto pt-1.5 text-2xs text-muted-foreground tabular-nums truncate">
        {hasBase
          ? `采收 ${windowStat.harvestKg.toLocaleString('zh-CN')} kg ÷ 下架 ${windowStat.downBags.toLocaleString('zh-CN')} 袋`
          : '该区间暂无采收下架（烘干包装「下架机操作员」）产量'}
      </div>
    </div>
  );
}

/**
 * 烘干率卡（2026-12-12 新增）
 *
 * 主值：%（两位小数）；副行：日期节点；底部小字：干菇 / 采收原始量，便于对账。
 * 采收为 0 时显示「—」并说明原因（避免出现 0% 误导）。
 */
function RateCard({
  label,
  stat,
  icon: Icon,
  color,
  title,
}: {
  label: string;
  stat: IDryingRateStat;
  icon: any;
  color: string;
  title?: string;
}) {
  const hasHarvest = stat.harvestKg > 0;
  const hasDry = stat.dryKg > 0;
  return (
    <div className="bg-card border border-border rounded-lg p-3 flex flex-col h-full" title={title}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <div className={`size-7 rounded-md flex items-center justify-center ${color}`}>
          <Icon className="size-3.5" />
        </div>
      </div>
      <div className="flex items-baseline gap-1">
        <span className={`text-lg font-bold ${stat.rate !== null ? 'text-foreground' : 'text-muted-foreground'}`}>
          {formatRate(stat.rate)}
        </span>
        <span className="text-xs text-muted-foreground">%</span>
        <span className="ml-auto text-2xs text-muted-foreground tabular-nums">{stat.label}</span>
      </div>
      <div className="mt-auto pt-1.5 text-2xs text-muted-foreground tabular-nums truncate">
        {!hasHarvest
          ? '该区间暂无鲜菇采收重量'
          : !hasDry
            ? '该区间暂无干菇录入（点「干菇数据」卡填报）'
            : `干菇 ${stat.dryKg.toLocaleString('zh-CN')} kg ÷ 采收 ${stat.harvestKg.toLocaleString('zh-CN')} kg`}
      </div>
    </div>
  );
}

/**
 * A 级率卡（2026-12-15 需求 1 新增）
 *
 * 主值：%（两位小数）；副行：周日期节点；底部小字：A 级重量 ÷ 六类总重，便于对账。
 * A 级 = A级干菇 + A级小菇（用户口径）；总重为 0 时显示「—」（不显示 0%，避免误读）。
 */
function AGradeRateCard({
  stat,
  icon: Icon,
  color,
  title,
}: {
  stat: IAGradeRateStat;
  icon: any;
  color: string;
  title?: string;
}) {
  const hasTotal = stat.totalKg > 0;
  return (
    <div className="bg-card border border-border rounded-lg p-3 flex flex-col h-full" title={title}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-muted-foreground">周A级率</span>
        <div className={`size-7 rounded-md flex items-center justify-center ${color}`}>
          <Icon className="size-3.5" />
        </div>
      </div>
      <div className="flex items-baseline gap-1">
        <span className={`text-lg font-bold ${stat.rate !== null ? 'text-foreground' : 'text-muted-foreground'}`}>
          {formatRate(stat.rate)}
        </span>
        <span className="text-xs text-muted-foreground">%</span>
        <span className="ml-auto text-2xs text-muted-foreground tabular-nums">{stat.label}</span>
      </div>
      <div className="mt-auto pt-1.5 text-2xs text-muted-foreground tabular-nums truncate">
        {!hasTotal
          ? '该区间暂无干菇录入（点「干菇数据」卡填报）'
          : `A级 ${stat.aKg.toLocaleString('zh-CN')} kg ÷ 总干菇 ${stat.totalKg.toLocaleString('zh-CN')} kg`}
      </div>
    </div>
  );
}

function StatCard({
  label,
  value,
  unit,
  sub,
  prev,
  icon: Icon,
  color,
  title,
  onClick,
}: {
  label: string;
  value: number | string;
  unit?: string;
  /** 次级数值行（如「—— 100.00 kg」），2026-11-11 需求 4 新增 */
  sub?: string;
  /** 上期（上月合计 / 上月同一日）数值，用于右下角环比标签；缺省或无基数不展示 */
  prev?: number;
  icon: any;
  color: string;
  title?: string;
  /** 点击整卡的操作（2026-12-12：干菇数据卡 → 打开录入表单） */
  onClick?: () => void;
}) {
  return (
    <div
      className={`bg-card border border-border rounded-lg p-3 flex flex-col h-full${onClick ? ' cursor-pointer transition-colors hover:border-primary/50 hover:bg-accent/20' : ''}`}
      title={title}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
    >
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        <div className={`size-7 rounded-md flex items-center justify-center ${color}`}>
          <Icon className="size-3.5" />
        </div>
      </div>
      <div className="flex items-baseline gap-1">
        <span className="text-lg font-bold text-foreground">{value}</span>
        {unit && <span className="text-xs text-muted-foreground">{unit}</span>}
        {sub && <span className="text-xs text-muted-foreground/90 tabular-nums truncate">{sub}</span>}
      </div>
      <MonthTrendBadge cur={value} prev={prev} unit={unit} />
    </div>
  );
}

/**
 * 环比标签（2026-11-27 新增）：右下角展示「较上月上升 / 下降 x%」
 *
 * - 上升（绿）/ 下降（红）/ 持平（灰），图标随方向切换；
 * - 每张卡都有一行标签（用户要求「每张卡片右下角」），上月无基数时如实标注「上月无基数」，
 *   不计算百分比（避免出现「上升 ∞%」误导）；
 * - 月模式上期为上月合计，日模式为上月同一日（见 prevProductionStats）。
 */
function MonthTrendBadge({ cur, prev, unit }: { cur: number | string; prev?: number; unit?: string }) {
  if (typeof cur !== 'number' || typeof prev !== 'number') return null;
  if (!(prev > 0)) {
    const text = cur > 0 ? '上月无基数' : '较上月持平';
    return (
      <div className="mt-auto pt-1.5 flex justify-end">
        <span
          className="inline-flex items-center gap-0.5 text-2xs font-medium tabular-nums text-muted-foreground"
          title={cur > 0 ? `上月数值为 0，无法计算环比（本期 ${cur}${unit || ''}）` : '本期与上月均为 0'}
        >
          <Minus className="size-3" />
          {text}
        </span>
      </div>
    );
  }
  const rounded = Number((((cur - prev) / prev) * 100).toFixed(1));
  const flat = rounded === 0;
  const rising = rounded > 0;
  const Icon = flat ? Minus : rising ? TrendingUp : TrendingDown;
  const colorCls = flat ? 'text-muted-foreground' : rising ? 'text-success' : 'text-destructive';
  const pctText = `${Math.abs(rounded).toFixed(1).replace(/\.0$/, '')}%`;
  const dirText = flat ? '持平' : rising ? '上升' : '下降';
  return (
    <div className="mt-auto pt-1.5 flex justify-end">
      <span
        className={`inline-flex items-center gap-0.5 text-2xs font-medium tabular-nums ${colorCls}`}
        title={`较上月${dirText} ${pctText}（本期 ${cur}${unit || ''}，上月 ${prev}${unit || ''}）`}
      >
        <Icon className="size-3" />
        较上月{dirText} {pctText}
      </span>
    </div>
  );
}
