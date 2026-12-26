/**
 * 班/组长工资基数的「人员排除表」（2026-12-09 用户定案）
 *
 * 用户口径：
 *   「临时组长 / 固定组长，不要影响当前阶段班长的工资计算。」
 *
 * 落地方式：算某个阶段班/组长工资时，**该阶段在册的班/组长本人不计入当日人均基数**
 * （分子与分母一起剔掉），基数只由「普通计件员工」构成。
 * 否则组长自己既拿「人均 × 系数」，又把自己的计件产量塞进人均里，
 * 等于自己给自己抬高基数（人越多、量越大，班长工资越虚）。
 *
 * 排除范围：
 *   - 固定班长 / 固定小组长 → 按**人员档案部门**归口到阶段，整月排除；
 *   - 临时班长 / 临时组长 → 只在其**任职区间内**排除；区间之外他仍是普通计件工，
 *     在原部门的产量该进原部门基数就照算。
 *
 * 这里只产出「姓名 / 姓名+日期」两个集合，具体的跳过动作落在
 * `teamLeaderWage.calcLeaderWageMonthly()` 与 `calcDayPieceAverage()` 内，
 * 保证「班组长工资」「当日计件平均工资标识」「总工资核算第 14 列」「导出」同一口径。
 */

import type { ITeamLeaderSettings, StageKey } from '@/data/stagePiecework';
import type { IEmployee } from '@/data/personnel';
import { productionStageOf } from '@/services/performanceSettings';
import { STAGE_KEY_OF_STAGE_LABEL } from '@/services/teamLeaderWage';
import {
  temporaryLeaderEntriesOfMonth,
  type ITemporaryLeaderSettings,
} from '@/services/temporaryLeader';

export interface ILeaderBaseExclusion {
  /** 固定班/组长：整月排除 */
  names: Set<string>;
  /** 临时班/组长：只在这些日号排除 */
  nameDays: Map<string, Set<number>>;
}

/** 该人该日是否要从基数里剔掉 */
export function isLeaderBaseExcluded(
  exclusion: ILeaderBaseExclusion | null | undefined,
  name: string,
  day: number,
): boolean {
  if (!exclusion) return false;
  if (exclusion.names.has(name)) return true;
  return exclusion.nameDays.get(name)?.has(day) === true;
}

/**
 * 构建「阶段 → 排除表」。
 *
 * @returns key = `phase1 | phase2 | phase3 | harvest`
 */
export function buildLeaderBaseExclusions(args: {
  year: number;
  month: number;
  employees: IEmployee[];
  teamLeader?: ITeamLeaderSettings | null;
  temporaryLeader?: ITemporaryLeaderSettings | null;
}): Map<string, ILeaderBaseExclusion> {
  const { year, month, employees, teamLeader, temporaryLeader } = args;
  const out = new Map<string, ILeaderBaseExclusion>();
  const ensure = (key: string): ILeaderBaseExclusion => {
    let v = out.get(key);
    if (!v) {
      v = { names: new Set<string>(), nameDays: new Map<string, Set<number>>() };
      out.set(key, v);
    }
    return v;
  };

  // 姓名 → 档案部门所属阶段（同名多档案取第一条，与其它模块一致）
  const stageByName = new Map<string, string>();
  for (const e of employees) {
    const nm = (e.name || '').trim();
    if (!nm || stageByName.has(nm)) continue;
    const key = STAGE_KEY_OF_STAGE_LABEL[productionStageOf(e.department || '')];
    if (key) stageByName.set(nm, key);
  }

  // 固定班长 / 固定小组长：整月排除
  const fixedNames = [
    ...(teamLeader?.monitor?.leaders || []),
    ...(teamLeader?.groupLeader?.leaders || []),
  ];
  for (const raw of fixedNames) {
    const nm = (raw || '').trim();
    if (!nm) continue;
    const key = stageByName.get(nm);
    if (key) ensure(key).names.add(nm);
  }

  // 临时班长 / 临时组长：只在任职区间内排除
  for (const te of temporaryLeaderEntriesOfMonth(temporaryLeader, year, month)) {
    const nm = (te.entry.name || '').trim();
    const key = STAGE_KEY_OF_STAGE_LABEL[(te.entry.department || '').trim()];
    if (!nm || !key) continue;
    const ex = ensure(key);
    let days = ex.nameDays.get(nm);
    if (!days) {
      days = new Set<number>();
      ex.nameDays.set(nm, days);
    }
    for (let d = te.fromDay; d <= te.toDay; d += 1) days.add(d);
  }

  return out;
}

/** 便捷取值：按阶段 key 取排除表（没有则 undefined，调用方按不排除处理） */
export function leaderBaseExclusionOfStage(
  map: Map<string, ILeaderBaseExclusion> | undefined,
  stageKey: StageKey | string | undefined | null,
): ILeaderBaseExclusion | undefined {
  if (!map || !stageKey) return undefined;
  return map.get(stageKey);
}
