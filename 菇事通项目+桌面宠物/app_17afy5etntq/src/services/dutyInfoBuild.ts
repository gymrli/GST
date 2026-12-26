/**
 * 「月度计件预览总表」逐人显示数据的构建（2026-11-22）
 *
 * 页面（MonthlySummaryTable）与导出（buildStageSheet / buildHarvestSheet）**必须共用这一份**，
 * 否则会出现「页面显示计时/斜杠、导出还是裸数字」的不一致。
 *
 * 产出 `Map<姓名, IDutyInfo>`：
 *   - deptMatched：人员档案部门是否归口当前模块（非本部门 **且本月在本模块无记录** → 整行空值）；
 *   - attended：出勤日（考勤 full / half）；
 *   - leaderAmount：强制「班组长日期」当天的系数金额（当日计件平均工资 × 小组长系数）；
 *   - timedAmount：强制「计时出勤日期」当天的包月计时金额（底薪÷满勤×权重 + 加班×单价）。
 */
import type { IEmployee, IAttendanceRecord } from '@/data/personnel';
import type { AnyStagePieceworkRecord, StagePositionPrices, IHarvestGroup } from '@/data/stagePiecework';
import { isRecordExcludedFromLeaderAvg, loadTeamLeaderSettings, roleIncludesDownMachineAvg } from '@/data/stagePiecework';
import { productionStageOf } from '@/services/performanceSettings';
import { calcLeaderWageMonthly, leaderPoolOf, leaderRecordFilterOf, STAGE_KEY_OF_STAGE_LABEL } from '@/services/teamLeaderWage';
import { buildLeaderBaseExclusions } from '@/services/leaderBaseExclusions';
import {
  temporaryLeaderEntriesOfMonth,
  temporaryLeaderIncludesDownMachineAvg,
  temporaryPieceConflictDays,
  type ITemporaryLeaderMonthEntry,
  type ITemporaryLeaderSettings,
} from '@/services/temporaryLeader';
import { calcTimedDayAmounts, type ITimedCalcSettings } from '@/pages/TotalWagePage/timedCalc';
import type { IDutyInfo } from '@/services/dutyDisplay';
import type { IDutyRange } from '@/services/dutyRanges';

/** 阶段 key → 人员档案里的部门名 */
export const DEPT_LABEL_OF_STAGE: Record<string, string> = {
  phase1: '一阶段',
  phase2: '二阶段',
  phase3: '三阶段',
  harvest: '四阶段',
};

/** 姓名 → 出勤日集合（考勤 full / half） */
export function buildAttendedDaysByName(args: {
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  year: number;
  month: number;
}): Map<string, Set<number>> {
  const { employees, attendanceRecords, year, month } = args;
  const nameById = new Map<string, string>();
  for (const e of employees) if (e.id) nameById.set(e.id, (e.name || '').trim());
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  const out = new Map<string, Set<number>>();
  for (const a of attendanceRecords) {
    if (typeof a.date !== 'string' || !a.date.startsWith(prefix)) continue;
    if (a.status !== 'full' && a.status !== 'half') continue;
    const nm = nameById.get(a.employeeId) || String((a as unknown as { name?: unknown }).name ?? '').trim();
    if (!nm) continue;
    const d = Number(a.date.slice(8, 10));
    if (!Number.isFinite(d) || d < 1) continue;
    let set = out.get(nm);
    if (!set) { set = new Set(); out.set(nm, set); }
    set.add(d);
  }
  return out;
}

export interface IBuildDutyInfoArgs {
  /** 当前模块阶段 key（自定义分区传 custom key → 不做部门过滤） */
  stageKey: string;
  year: number;
  month: number;
  /** 需要构建的姓名（表格里出现的行） */
  names: Iterable<string>;
  /** 当月设定：姓名 → 区间 */
  dutyMonth: Record<string, IDutyRange>;
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  /** 全量计件记录（采收分池需要烘干包装的下架机行） */
  records: AnyStagePieceworkRecord[];
  prices?: StagePositionPrices;
  harvestGroups?: IHarvestGroup[];
  /** 小组长系数（强制班组长日的系数） */
  groupLeaderCoefficient: number;
  timedSettings: ITimedCalcSettings;
  /** 临时班/组长任职（2026-12-07） */
  temporaryLeader?: ITemporaryLeaderSettings;
}

export function buildDutyInfoMap(args: IBuildDutyInfoArgs): Map<string, IDutyInfo> {
  const {
    stageKey, year, month, names, dutyMonth, employees, attendanceRecords,
    records, prices, harvestGroups, groupLeaderCoefficient, timedSettings, temporaryLeader,
  } = args;
  const out = new Map<string, IDutyInfo>();
  const attendedDays = buildAttendedDaysByName({ employees, attendanceRecords, year, month });
  const stageDeptLabel = DEPT_LABEL_OF_STAGE[stageKey];
  /**
   * 2026-12-05：强制「班组长日」按小组长系数结算 → 基数口径跟随小组长的
   * 「包含 / 不包含下架平均值」开关（与总工资核算同口径）。
   */
  const groupIncludeDown = roleIncludesDownMachineAvg(loadTeamLeaderSettings().groupLeader);
  /**
   * 2026-12-09 用户定案：临时组长 / 固定组长不影响当前阶段班长的工资计算。
   *
   * 逐日格子里的「班组长金额 / 临时任职金额」都走同一个基数（当日人均），
   * 这里传入阶段排除表，保证格子里显示的数与总工资核算的基数一致。
   */
  const leaderBaseExclusions = buildLeaderBaseExclusions({
    year,
    month,
    employees,
    teamLeader: loadTeamLeaderSettings(),
    temporaryLeader,
  });
  const empByName = new Map<string, IEmployee>();
  for (const e of employees) {
    const nm = (e.name || '').trim();
    if (nm && !empByName.has(nm)) empByName.set(nm, e);
  }
  /**
   * 本模块当月「确有本人计件记录」的姓名集合（2026-12-01 新增）
   *
   * 部门归口的原意是把「误串进本模块的外部人员」挡在表外；
   * 但转岗 / 借调后人员档案没及时改部门时，本人明明在本模块录了计件，
   * 整行却被清空 —— 表现就是「每日计件页有数据，月度计件预览总表一片空白」。
   * 现口径：**本月在本模块有记录 → 视为参与本模块核算**；
   * 只有「部门不归口 且 本月在本模块零记录」的行才整行隐藏（如外部班组长行）。
   */
  const namesWithRecords = new Set<string>();
  for (const r of records) {
    if (r.stageKey !== stageKey) continue;
    if (r.year !== year || r.month !== month) continue;
    const nm = String((r as unknown as { name?: unknown }).name ?? '').trim();
    if (nm) namesWithRecords.add(nm);
  }
  /**
   * 2026-12-09 修复（用户报障：临时组长的金额格子一片空白）
   *
   * 临时任职者的**人员档案部门通常是原岗位**（如梁美云档案是「三阶段 · 搔菌普工」，
   * 但 12/07–12/20 被临时派到四阶段当组长）。只按档案部门判断归口 → deptMatched=false，
   * `resolveDutyPair` 直接整行返回空值，临时任职区间内的金额也被一起吞掉。
   * 现口径：**当月在本阶段有临时任职 → 视为本阶段归口**（临时任职本身就是本模块的核算对象）。
   */
  const deptMatchedOf = (name: string, tempForStage = false): boolean => {
    if (!stageDeptLabel) return true;
    if (tempForStage) return true;
    if (namesWithRecords.has(name)) return true;
    const emp = empByName.get(name);
    if (!emp) return true;
    const dept = (emp.department || '').trim();
    if (!dept) return true;
    return productionStageOf(dept) === stageDeptLabel;
  };

  /** 2026-12-07：姓名 → 当月临时班/组长任职 */
  const tempIncludesDown = temporaryLeaderIncludesDownMachineAvg(temporaryLeader);
  const tempEntriesByName = new Map<string, ITemporaryLeaderMonthEntry[]>();
  for (const te of temporaryLeaderEntriesOfMonth(temporaryLeader, year, month)) {
    const nm = (te.entry.name || '').trim();
    if (!nm) continue;
    let arr = tempEntriesByName.get(nm);
    if (!arr) { arr = []; tempEntriesByName.set(nm, arr); }
    arr.push(te);
  }

  for (const n of names) {
    const range = dutyMonth[n];
    const tempEntries = tempEntriesByName.get(n) || [];
    /** 本月是否在本阶段有临时任职（临时任职 → 强制视为本阶段归口） */
    const tempForStage = !!stageDeptLabel
      && tempEntries.some((te) => (te.entry.department || '').trim() === stageDeptLabel);
    const info: IDutyInfo = {
      range,
      deptMatched: deptMatchedOf(n, tempForStage),
      attended: attendedDays.get(n) || new Set<number>(),
      leaderAmount: new Map<number, number>(),
      timedAmount: new Map<number, number>(),
    };
    if (range?.leaderFrom && range?.leaderTo) {
      const dept = (empByName.get(n)?.department || '').trim();
      if (dept) {
        const base = calcLeaderWageMonthly({
          leaderName: n,
          department: dept,
          year,
          month,
          stageRecords: records,
          employees,
          attendanceRecords,
          coefficient: 1,
          isExcludedFromAvg: (r) => isRecordExcludedFromLeaderAvg(r, prices, harvestGroups),
          recordFilter: leaderRecordFilterOf(stageKey, groupIncludeDown),
          poolOf: leaderPoolOf(stageKey, groupIncludeDown),
          leaderExclusion: leaderBaseExclusions.get(stageKey),
          // 2026-12-09：按记录所在阶段归属（跨部门计件进「干活部门」基数）
          recordStageOnly: true,
        });
        for (const [d, v] of base.daily) {
          info.leaderAmount.set(d, Number((v * groupLeaderCoefficient).toFixed(2)));
        }
      }
    }
    if (range?.timedFrom && range?.timedTo) {
      const perDay = calcTimedDayAmounts({
        name: n, year, month, settings: timedSettings, employees, attendanceRecords,
      });
      for (const [d, v] of perDay) if (d >= 1) info.timedAmount.set(d, v.amount);
    }
    // 2026-12-07：临时班/组长任职 → 每个任职日显示「临时部门当日人均 × 系数」
    if (tempEntries.length > 0) {
      /**
       * 2026-12-09 用户定案：原部门计件 与 临时任职二选一，冲突时原部门计件优先。
       * 冲突日不进 `tempLeaderDays`，从而回落常规逻辑（显示原部门计件 / 出勤状态），
       * 避免同一天既显示「临时任职金额」又显示原部门计件。
       */
      const conflictDays = temporaryPieceConflictDays({
        settings: temporaryLeader,
        records: records as never,
        year,
        month,
      }).get(n);
      const days = new Set<number>();
      const amount = new Map<number, number>();
      for (const te of tempEntries) {
        const stageLabel = te.entry.department;
        const tempStageKey = STAGE_KEY_OF_STAGE_LABEL[stageLabel];
        const base = calcLeaderWageMonthly({
          leaderName: n,
          department: stageLabel,
          departmentMatcher: (d) => productionStageOf(d) === stageLabel,
          year,
          month,
          stageRecords: records,
          employees,
          attendanceRecords,
          coefficient: te.entry.coefficient,
          isExcludedFromAvg: (r) => isRecordExcludedFromLeaderAvg(r, prices, harvestGroups),
          recordFilter: tempStageKey ? leaderRecordFilterOf(tempStageKey, tempIncludesDown) : undefined,
          poolOf: tempStageKey ? leaderPoolOf(tempStageKey, tempIncludesDown) : undefined,
          leaderExclusion: tempStageKey ? leaderBaseExclusions.get(tempStageKey) : undefined,
          // 2026-12-09：临时任职基数按「临时部门当日实际计件的人」算
          recordStageOnly: true,
        });
        for (const [d, v] of base.daily) {
          if (d < te.fromDay || d > te.toDay) continue;
          if (conflictDays?.has(d)) continue;
          amount.set(d, v);
        }
        for (let d = te.fromDay; d <= te.toDay; d += 1) {
          if (conflictDays?.has(d)) continue;
          days.add(d);
        }
      }
      info.tempLeaderDays = days;
      info.tempLeaderAmount = amount;
    }
    out.set(n, info);
  }
  return out;
}
