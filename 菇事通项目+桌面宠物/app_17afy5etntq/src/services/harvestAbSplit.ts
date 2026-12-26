/**
 * 鲜菇采收 A/B 分组制度 · 工资逻辑（2026-12-17 新增，**默认不启用**）
 *
 * 用户定案口径：
 *   1. 鲜菇采收计件拆成两个分页/两个人员池：
 *        「鲜菇采收A组」 → 子部门「鹿茸菇生产部：四阶段-A组」，管理岗位「分拣班长A」
 *        「鲜菇采收B组」 → 子部门「鹿茸菇生产部：四阶段-B组」，管理岗位「分拣班长B」
 *   2. 主管薪资逻辑**不变**（本模块完全不参与主管部门的人）。
 *   3. A/B 班长（分拣班长A / 分拣班长B）当日出勤薪资：
 *        = 本人所属小组（鲜菇采收A组 / B组）员工的**每日平均工资 × 系数**，逐出勤日累加；
 *        「保留下架平均开关」：沿用「班/组长设置 → 班长 → 包含下架平均值」，
 *        打开时 基数 =（本组采收人均 + 下架机操作员人均）÷ 2，关闭时只算本组采收人均。
 *   4. 总工资 = 上面的基数之和 + 绩效金额（= 总工资核算「班长绩效（元）」列，已有口径）。
 *
 * 与现有三阶段结算、四阶段主管/普通班组长口径**完全隔离**：
 *   - 开关关闭（默认）时，所有调用方都走原来的 `calcLeaderWageMonthly` 分支，行为一字不变；
 *   - 开关打开后，只有「档案部门 = 四阶段-A组 / 四阶段-B组 且 岗位含 分拣班长」的人走本模块。
 *
 * 本模块是纯函数 + 一个 localStorage 开关，无其它副作用，便于 QA 独立交叉验证。
 */

import type { AnyStagePieceworkRecord, ITeamLeaderSettings } from '@/data/stagePiecework';
import { roleIncludesDownMachineAvg } from '@/data/stagePiecework';
import type { IEmployee, IAttendanceRecord } from '@/data/personnel';
import {
  calcLeaderWageMonthly,
  leaderPoolOf,
  DOWN_MACHINE_POSITION_PREFIX,
  type ILeaderBaseExclusionInput,
  type ILeaderWageResult,
} from '@/services/teamLeaderWage';

// ==================== 开关 ====================

/** localStorage 键（global，随备份/云端同步；raw 字符串 '1' / '0'） */
export const HARVEST_AB_SPLIT_KEY = 'stage_harvest_ab_split_enabled';

/** 开关变化事件（同标签页内其它页面据此重算） */
export const HARVEST_AB_SPLIT_CHANGED_EVENT = 'harvest-ab-split-changed';

/**
 * 是否启用「鲜菇采收 A/B 分组制度」工资口径。
 * 只有显式存了 '1' 才算开启；没有该键 / 读失败 / 其它值 → 一律关闭（默认不启用）。
 */
export function isHarvestAbSplitEnabled(): boolean {
  try {
    return localStorage.getItem(HARVEST_AB_SPLIT_KEY) === '1';
  } catch {
    return false;
  }
}

/** 保存开关并广播事件（页面监听后立即按新口径重算） */
export function saveHarvestAbSplitEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(HARVEST_AB_SPLIT_KEY, enabled ? '1' : '0');
  } catch { /* ignore */ }
  notifyHarvestAbSplitChanged();
}

/** 广播开关变化（还原数据后等场景由调用方手动触发） */
export function notifyHarvestAbSplitChanged(): void {
  try {
    window.dispatchEvent(new Event(HARVEST_AB_SPLIT_CHANGED_EVENT));
  } catch { /* ignore */ }
}

// ==================== 分组定义 ====================

export type HarvestAbGroupKey = 'A' | 'B';

export interface IHarvestAbGroupDef {
  /** 分组标识 */
  key: HarvestAbGroupKey;
  /** 分页名称 */
  pageName: string;
  /** 人员子部门（与人员档案「部门」一致） */
  department: string;
  /** 小组管理岗位（与人员档案「职位/岗位」一致） */
  leaderPosition: string;
}

/** A/B 两组固定映射（用户 2026-12-17 定案） */
export const HARVEST_AB_GROUPS: Record<HarvestAbGroupKey, IHarvestAbGroupDef> = {
  A: {
    key: 'A',
    pageName: '鲜菇采收A组',
    department: '鹿茸菇生产部：四阶段-A组',
    leaderPosition: '分拣班长A',
  },
  B: {
    key: 'B',
    pageName: '鲜菇采收B组',
    department: '鹿茸菇生产部：四阶段-B组',
    leaderPosition: '分拣班长B',
  },
};

/** 分组顺序（固定 A → B） */
export const HARVEST_AB_GROUP_KEYS: readonly HarvestAbGroupKey[] = ['A', 'B'];

/** 管理岗位关键字（人员档案岗位含此关键字 = 该组的班组长） */
export const HARVEST_AB_LEADER_POSITION_KEYWORD = '分拣班长';

/** 部门名归一（全角/半角冒号、空白差异不影响匹配） */
function normalizeDept(department: string | undefined): string {
  return (department || '').trim().replace(/:/g, '：').replace(/\s+/g, '');
}

/** 子部门末尾匹配（兼容「四阶段-A组 / 四阶段A组 / 四阶段 - A组」等写法） */
const GROUP_TAIL_PATTERN: Record<HarvestAbGroupKey, RegExp> = {
  A: /四阶段[-－—]?A组$/i,
  B: /四阶段[-－—]?B组$/i,
};

/**
 * 人员部门 → A/B 分组（不属于 A/B 子部门返回 null）
 *
 * 例：「鹿茸菇生产部：四阶段-A组」→ 'A'；「鹿茸菇生产部：四阶段」→ null。
 */
export function harvestAbGroupOfDepartment(department: string | undefined): HarvestAbGroupKey | null {
  const d = normalizeDept(department);
  if (!d) return null;
  for (const key of HARVEST_AB_GROUP_KEYS) {
    if (GROUP_TAIL_PATTERN[key].test(d)) return key;
  }
  return null;
}

/** 该部门是否属于 A/B 子部门 */
export function isHarvestAbDepartment(department: string | undefined): boolean {
  return harvestAbGroupOfDepartment(department) !== null;
}

/**
 * 员工是否是该组的「分拣班长」
 *
 * 判定 = 档案部门属于 A/B 子部门 **且** 满足以下任一：
 *   - 档案岗位含「分拣班长」（岗位里带 A/B 字母时还要求与该组一致）；
 *   - 姓名在「班/组长设置 → 班长」名单里（兼容用户把管理岗位写成「班长」的档案）。
 * 不传 `listedLeaderNames` 时只看岗位，保证纯函数可独立验证。
 */
export function harvestAbLeaderGroupOfEmployee(
  employee: Pick<IEmployee, 'name' | 'department' | 'position'> | null | undefined,
  listedLeaderNames?: readonly string[],
): HarvestAbGroupKey | null {
  if (!employee) return null;
  const group = harvestAbGroupOfDepartment(employee.department);
  if (!group) return null;
  const name = (employee.name || '').trim();
  const listed = !!name && !!listedLeaderNames?.some(x => (x || '').trim() === name);
  const position = (employee.position || '').trim();
  const isPositionLeader = position.includes(HARVEST_AB_LEADER_POSITION_KEYWORD);
  if (!isPositionLeader && !listed) return null;
  if (isPositionLeader) {
    const letter = /[AB]/i.exec(position);
    if (letter && letter[0].toUpperCase() !== group) return null;
  }
  return group;
}

/** 按姓名取员工档案（同名取第一条，与其它工资模块一致） */
function employeeByName(employees: IEmployee[]): Map<string, IEmployee> {
  const map = new Map<string, IEmployee>();
  for (const e of employees) {
    const nm = (e.name || '').trim();
    if (!nm || map.has(nm)) continue;
    map.set(nm, e);
  }
  return map;
}

/** 某 A/B 组的在册员工姓名集合 */
export function harvestAbMemberNamesOf(
  group: HarvestAbGroupKey,
  employees: IEmployee[],
): Set<string> {
  const def = HARVEST_AB_GROUPS[group];
  const target = normalizeDept(def.department);
  const names = new Set<string>();
  for (const e of employees) {
    const nm = (e.name || '').trim();
    if (!nm) continue;
    if (normalizeDept(e.department) === target) names.add(nm);
  }
  return names;
}

/**
 * 该组的班/组长排除表（本人不进自己组的基数，避免「自己抬高自己基数」）
 *
 * 与 `leaderBaseExclusions.ts` 的既有口径一致（班/组长本人不进分子分母），
 * 只是 A/B 子部门的班组长在 `STAGE_KEY_OF_STAGE_LABEL` 里归不到四阶段，
 * 因此这里按「子部门 + 分拣班长岗位 + 班/组长设置名单」单独产出一份。
 */
export function buildHarvestAbLeaderExclusion(args: {
  group: HarvestAbGroupKey;
  employees: IEmployee[];
  teamLeader?: ITeamLeaderSettings | null;
}): ILeaderBaseExclusionInput {
  const { group, employees, teamLeader } = args;
  const def = HARVEST_AB_GROUPS[group];
  const target = normalizeDept(def.department);
  const byName = employeeByName(employees);
  const names = new Set<string>();
  for (const [nm, e] of byName) {
    if (normalizeDept(e.department) !== target) continue;
    if ((e.position || '').includes(HARVEST_AB_LEADER_POSITION_KEYWORD)) names.add(nm);
  }
  const listed = [
    ...(teamLeader?.monitor?.leaders || []),
    ...(teamLeader?.groupLeader?.leaders || []),
  ];
  for (const raw of listed) {
    const nm = (raw || '').trim();
    if (!nm) continue;
    const e = byName.get(nm);
    if (e && normalizeDept(e.department) === target) names.add(nm);
  }
  return { names };
}

/** A/B 班长基数是否并入「下架机操作员」当日人均（沿用「班长」角色的开关，默认包含） */
export function harvestAbIncludeDownMachineAvg(teamLeader?: ITeamLeaderSettings | null): boolean {
  return roleIncludesDownMachineAvg(teamLeader?.monitor);
}

/** 采收页「空名占位行」姓名前缀（必须与 HarvestPieceworkTable 的占位前缀一致） */
export const HARVEST_BLANK_ROW_NAME_PREFIX = '（空行占位';

/** 是否空名占位行（未填姓名的暂存槽位，不是"人"） */
export function isHarvestBlankRowName(name: string | undefined | null): boolean {
  return (name || '').trim().startsWith(HARVEST_BLANK_ROW_NAME_PREFIX);
}

/**
 * 某个采收组（按配置组员）归属哪个 A/B 组（2026-12-17）
 *
 * 只用于决定「空名占位行」在哪一页显示，**不用于给已保存记录改归属**：
 *   - 组员全部落在同一组（含个别查不到档案的新人）→ 归该组；
 *   - 组员跨 A/B 两组 → `null`（不猜，占位行两页都不显示）；
 *   - 组员档案全部归不到 A/B、或没有组员 → `null`。
 * 已保存记录一律按「记录上的人名 → 人员档案部门」判定，与本函数无关。
 */
export function harvestAbOwnerOfGroupMembers(
  members: readonly string[],
  employees: IEmployee[],
): HarvestAbGroupKey | null {
  const groupByDeptName = new Map<string, HarvestAbGroupKey>();
  for (const e of employees) {
    const nm = (e.name || '').trim();
    if (!nm || groupByDeptName.has(nm)) continue;
    const g = harvestAbGroupOfDepartment(e.department);
    if (g) groupByDeptName.set(nm, g);
  }
  let owner: HarvestAbGroupKey | null = null;
  for (const raw of members) {
    const nm = (raw || '').trim();
    if (!nm) continue;
    const g = groupByDeptName.get(nm);
    if (!g) continue;
    if (!owner) owner = g;
    else if (owner !== g) return null;
  }
  return owner;
}

// ==================== 工资计算 ====================

export interface IHarvestAbLeaderWageArgs {
  /** 分拣班长姓名 */
  leaderName: string;
  /** 所属分组 */
  group: HarvestAbGroupKey;
  year: number;
  month: number;
  stageRecords: AnyStagePieceworkRecord[];
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  /** 系数（取「班/组长设置」里本人的逐人系数，未配置回退角色级系数） */
  coefficient: number;
  /** 是否并入下架机操作员当日人均（保留下架平均开关，默认 true） */
  includeDownMachineAvg?: boolean;
  /** ① 不参与班组长每日平均值工资计算的记录判定 */
  isExcludedFromAvg?: (record: AnyStagePieceworkRecord) => boolean;
  /** 班/组长设置（用于排除该组其它班/组长本人的计件记录） */
  teamLeader?: ITeamLeaderSettings | null;
}

/**
 * 分拣班长 A/B 的当月工资（逐出勤日「本组当日人均 × 系数」累加）
 *
 * 与 `calcLeaderWageMonthly` 完全同口径，只把**取样范围**从「整个四阶段」收窄成
 * 「本人所属 A/B 子部门」，因此：
 *   - 本人当天必须出勤/半天，否则当天为 0（由 `calcLeaderWageMonthly` 内部保证）；
 *   - 调休行、外包人员、勾选「① 不参与班组长每日平均值」的记录不进分子分母；
 *   - 打开下架平均时：基数 =（本组采收人均 + 下架机人均）÷ 2，某池当天无人则只用另一池；
 *   - 本组班/组长（分拣班长）本人的计件记录不进基数。
 */
export function calcHarvestAbLeaderWageMonthly(args: IHarvestAbLeaderWageArgs): ILeaderWageResult {
  const {
    leaderName, group, year, month, stageRecords, employees, attendanceRecords,
    coefficient, includeDownMachineAvg, isExcludedFromAvg, teamLeader,
  } = args;
  const def = HARVEST_AB_GROUPS[group];
  const includeDown = includeDownMachineAvg !== false;
  const memberNames = harvestAbMemberNamesOf(group, employees);
  const leaderExclusion = buildHarvestAbLeaderExclusion({ group, employees, teamLeader });

  /**
   * 取样规则（本模块的核心差异点）：
   *   - 采收记录（stageKey = 'harvest'）→ **只认本组在册员工**；
   *   - 下架机记录（烘干包装模块，岗位名以「下架机」开头）→ 开关打开时整体并入基数
   *     （下架机操作员不属于 A/B 子部门，按原口径整池参与平均）。
   * 部门匹配交给 `departmentMatcher: () => true` 放行，归属完全由上面这条规则决定，
   * 避免「A 组的人去 B 组干活」被重复计进两组基数。
   */
  const recordFilter = (r: AnyStagePieceworkRecord): boolean => {
    if (r.stageKey === 'harvest') return memberNames.has((r.name || '').trim());
    return includeDown
      && typeof r.position === 'string'
      && r.position.startsWith(DOWN_MACHINE_POSITION_PREFIX);
  };

  return calcLeaderWageMonthly({
    leaderName,
    department: def.department,
    // 归属已由 recordFilter 决定（本组采收 + 可选下架机），这里不再按档案部门二次过滤
    departmentMatcher: () => true,
    year,
    month,
    stageRecords,
    employees,
    attendanceRecords,
    coefficient,
    isExcludedFromAvg,
    recordFilter,
    poolOf: leaderPoolOf('harvest', includeDown),
    leaderExclusion,
    recordStageOnly: true,
  });
}

/**
 * 分拣班长总工资 = 所属部门员工的每日平均工资系数之和 + 绩效金额
 *
 * 绩效金额沿用「总工资核算 → 班长绩效（元）」列（绩效设置 ④ 班长绩效，已有口径），
 * 本函数只做两项相加，避免调用方各写一遍四舍五入。
 */
export function harvestAbLeaderTotalWage(baseWage: number, performanceAmount: number): number {
  const base = Number.isFinite(baseWage) ? baseWage : 0;
  const perf = Number.isFinite(performanceAmount) ? performanceAmount : 0;
  return Number((base + perf).toFixed(2));
}
