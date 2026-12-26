/**
 * 班/组长计件工资纯函数（2026-10-14 新口径）
 *
 * 用户定案口径：
 *   班长当日工资 = 当日计件员工的平均工资 × 【自定义系数】
 *   - 平均范围 = **本人所属部门（阶段）当日计件员工的平均日工资**（不含本人）；
 *   - 前提：**本人当日需出勤/半天**（考勤 full / half），否则当日为 0；
 *   - 小组长同理，默认系数 1.1（可与班长不同）。
 *
 * 2026-11-22 复核结论：班长与小组长统一维持 2026-11-14 口径（当日人均工资 × 系数），
 * 不引入 3.73 的旧取样规则；此前「班长回退 3.73」的方案当日已撤回。
 *
 * 除零保护：当日该部门无计件员工 → 该日贡献 0。
 * 本模块为纯函数（无 IO），便于 QA 独立交叉验证，并被
 * 「总工资核算第 14 列」与「月度计件预览总表-班组长行」共用。
 */

import type { AnyStagePieceworkRecord } from '@/data/stagePiecework';
import type { IEmployee, IAttendanceRecord } from '@/data/personnel';

/**
 * 基数排除表（2026-12-09 用户定案）
 *
 * 「临时组长 / 固定组长不要影响当前阶段班长的工资计算」——
 * 算某个班/组长的基数时，把该阶段在册的班/组长本人从分子分母里一起剔掉。
 * 结构由 `services/leaderBaseExclusions.ts` 产出；本模块只认数据，
 * 不反向 import，避免和 temporaryLeader 形成循环依赖。
 */
export interface ILeaderBaseExclusionInput {
  /** 整月排除的姓名（固定班/组长） */
  names?: ReadonlySet<string>;
  /** 按人按日排除（临时班/组长，只在任职日） */
  nameDays?: ReadonlyMap<string, ReadonlySet<number>>;
}

export interface ILeaderWageArgs {
  /** 班/组长姓名 */
  leaderName: string;
  /** 班/组长所属部门（与人员档案 department 一致） */
  department: string;
  /**
   * 部门匹配规则（2026-12-07 新增，临时班/组长用）
   *
   * 不传 = 员工部门必须严格等于 `department`（原有口径，固定班/组长不变）；
   * 传了 = 用自定义匹配（如「productionStageOf(dept) === 临时部门」），
   *        `department` 仅用于非空校验。
   */
  departmentMatcher?: (employeeDepartment: string) => boolean;
  year: number;
  /** 1-12 */
  month: number;
  stageRecords: AnyStagePieceworkRecord[];
  employees: IEmployee[];
  attendanceRecords: IAttendanceRecord[];
  /** 系数 */
  coefficient: number;
  /**
   * 排除判定（2026-10-24 新增）：返回 true 的记录不计入平均值（分子与分母都排除）。
   *
   * 来源 = 岗位/组别勾选「①不参与班组长每日平均值工资计算」，
   * 判定由 `stagePiecework.isRecordExcludedFromLeaderAvg(r, prices, groups)` 给出。
   * 不传 = 不排除任何记录（向后兼容）。
   */
  isExcludedFromAvg?: (record: AnyStagePieceworkRecord) => boolean;
  /**
   * 取样范围（2026-11-14 定案，替代原 stageKeys）。
   *
   * 不传 = 统计本人所属部门的全部计件记录；传了 = 按调用方规则取样。
   * 各班组长基数的取样规则统一由 `leaderRecordFilterOf(stageKey)` 给出：
   *   - 鲜菇采收（harvest）→ 采收记录 **＋ 下架机操作员**（烘干包装）都进基数；
   *   - 其它阶段 → 只看本阶段。
   */
  recordFilter?: (record: AnyStagePieceworkRecord) => boolean;
  /**
   * 分池规则（2026-11-22 用户定案）：返回池名，同一天先按池各自求人均，再把各池人均取简单平均作为基数。
   *
   * 鲜菇采收用 `leaderPoolOf('harvest')` → （采收人均 + 下架机人均）÷ 2。
   * 不传 = 单一池子（(Σ工资) ÷ 去重人数），与旧行为完全一致。
   */
  poolOf?: (record: AnyStagePieceworkRecord) => string;
  /**
   * 班/组长本人排除表（2026-12-09）
   *
   * 该阶段在册的班/组长（含临时任职日）本人的计件记录不进基数，
   * 保证「组长产量」不会抬高「班长工资」。不传 = 只排除本人（旧行为）。
   */
  leaderExclusion?: ILeaderBaseExclusionInput | null;
  /**
   * 跨部门计件归属（2026-12-09 用户定案）
   *
   * `true` = **按记录所在阶段归属**：只要该记录属于本阶段（`recordFilter` 命中），
   *          就计入本阶段基数，**不再看此人档案部门**。
   *          → 一阶段的人去三阶段干活，那天的产量进三阶段班长基数，不进一阶段基数。
   * `false` / 不传 = 旧行为：某人档案部门必须等于 `department`（或通过 `departmentMatcher`）。
   */
  recordStageOnly?: boolean;
}

/** 员工档案部门后缀（一/二/三/四阶段）→ 阶段 key（2026-11-14：第 14 列按部门映射取样规则用） */
export const STAGE_KEY_OF_STAGE_LABEL: Record<string, string> = {
  一阶段: 'phase1',
  二阶段: 'phase2',
  三阶段: 'phase3',
  四阶段: 'harvest',
};

/** 烘干包装模块里并入鲜菇采收基数的岗位名前缀（2026-11-14 用户定案） */
export const DOWN_MACHINE_POSITION_PREFIX = '下架机';

/**
 * 人员档案部门 → 阶段标签（一阶段 / 二阶段 / 三阶段 / 四阶段）
 *
 * 与 `performanceSettings.productionStageOf()` 同规则（取「：」后的部分），
 * 但只认这四种标签，识别不出（如「鹿茸菇生产部」/「烘干包装部」/空）返回 ''。
 * 2026-12-09 跨部门归属用：只有**能明确归到某阶段**的人，才按「记录所在阶段」计入基数；
 * 归不到的人（文员、后勤等）仍按旧规则判断，避免脏档案无端摊薄班长基数。
 */
function stageLabelOfDepartment(dept: string): string {
  const d = (dept || '').trim();
  if (!d) return '';
  const idx = d.indexOf('：');
  const tail = idx >= 0 ? d.slice(idx + 1).trim() : d;
  const label = tail || (idx >= 0 ? d.slice(0, idx).trim() : d);
  return Object.prototype.hasOwnProperty.call(STAGE_KEY_OF_STAGE_LABEL, label) ? label : '';
}

/**
 * 某阶段「班组长工资基数」的取样规则（2026-11-14，2026-11-22 修订）
 *
 * 鲜菇采收：采收记录 + 下架机操作员（烘干包装模块）都进基数，
 *          但**分池各自求人均，再取平均**（2026-11-22 用户定案，见 `leaderPoolOf`）；
 * 其它阶段：只看本阶段记录。
 */
export function leaderRecordFilterOf(
  stageKey: string,
  /** 2026-12-05：鲜菇采收是否把「下架机操作员」并入基数（班/组长设置里的开关，默认包含） */
  includeDownMachine = true,
): (record: AnyStagePieceworkRecord) => boolean {
  if (stageKey === 'harvest') {
    if (!includeDownMachine) return (r) => r.stageKey === 'harvest';
    return (r) => r.stageKey === 'harvest'
      || (typeof r.position === 'string' && r.position.startsWith(DOWN_MACHINE_POSITION_PREFIX));
  }
  return (r) => r.stageKey === stageKey;
}

/**
 * 班组长基数的「分池」规则（2026-11-22 用户定案）
 *
 * 鲜菇采收：班组长基数 = （当日「采收」人均工资 + 当日「下架机操作员」人均工资）÷ 2，
 *          即两个池子各自求人均再平均，**不再**把两个池子的人合成一个分母。
 *          某一池当日无人 → 只用另一池（避免除零，也不凭空拉低）。
 * 其它阶段：不分池（返回 undefined = 沿用单一池子口径）。
 */
export function leaderPoolOf(
  stageKey: string,
  /** 2026-12-05：不包含下架平均值时不再分池（只算采收人均），返回 undefined */
  includeDownMachine = true,
): ((record: AnyStagePieceworkRecord) => string) | undefined {
  if (stageKey !== 'harvest' || !includeDownMachine) return undefined;
  return (r) => (r.stageKey === 'harvest' ? 'harvest' : 'downMachine');
}

export interface ILeaderWageResult {
  /** day → 当日工资 */
  daily: Map<number, number>;
  /** 当月合计 */
  total: number;
}

function n(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * 月度索引缓存（2026-12-19 性能优化）
 *
 * 总工资核算一次会为多位班/组长反复调用本函数（每人最多 4 次），
 * 原实现每次调用都要把全部考勤记录（含历史所有月份）和全部计件记录重扫一遍，
 * 记录量上万时单页卡 0.6 秒以上。这里按「记录数组引用」缓存纯索引，
 * 同一批数据在多次调用间复用；数组被替换（新增/修改记录）时自动重建，结果口径不变。
 */
interface ILeaderAttendanceMonthIndex {
  employeesRef: IEmployee[];
  /** monthPrefix（yyyy-MM）→ 姓名 → 出勤/半天日集合 */
  byMonth: Map<string, Map<string, Set<number>>>;
}
const attendanceMonthIndexCache = new WeakMap<IAttendanceRecord[], ILeaderAttendanceMonthIndex>();
const EMPTY_DAY_SET: ReadonlySet<number> = new Set<number>();

function getLeaderAttendDaysByMonth(
  attendanceRecords: IAttendanceRecord[],
  employees: IEmployee[],
  monthPrefix: string,
): Map<string, Set<number>> {
  let idx = attendanceMonthIndexCache.get(attendanceRecords);
  if (!idx || idx.employeesRef !== employees) {
    const nameById = new Map<string, string>();
    for (const e of employees) {
      const nm = (e.name || '').trim();
      if (!nm) continue;
      if (e.id) nameById.set(e.id, nm);
    }
    const byMonth = new Map<string, Map<string, Set<number>>>();
    for (const a of attendanceRecords) {
      if (typeof a.date !== 'string') continue;
      if (a.status !== 'full' && a.status !== 'half') continue;
      const nm = nameById.get(a.employeeId);
      if (!nm) continue;
      const day = Number(a.date.slice(8, 10));
      if (!Number.isFinite(day) || day <= 0) continue;
      const mKey = a.date.slice(0, 7);
      let byName = byMonth.get(mKey);
      if (!byName) { byName = new Map(); byMonth.set(mKey, byName); }
      let days = byName.get(nm);
      if (!days) { days = new Set(); byName.set(nm, days); }
      days.add(day);
    }
    idx = { employeesRef: employees, byMonth };
    attendanceMonthIndexCache.set(attendanceRecords, idx);
  }
  return idx.byMonth.get(monthPrefix) || new Map<string, Set<number>>();
}

const stageMonthRecordsCache = new WeakMap<AnyStagePieceworkRecord[], Map<string, AnyStagePieceworkRecord[]>>();

/**
 * 取某月计件记录（按记录数组引用缓存，避免多轮核算反复全表筛选）。
 * 判定口径与原各处 `r.year === year && r.month === month` 完全一致。
 */
export function getStageRecordsOfMonth(
  records: AnyStagePieceworkRecord[],
  year: number,
  month: number,
): AnyStagePieceworkRecord[] {
  let map = stageMonthRecordsCache.get(records);
  if (!map) { map = new Map(); stageMonthRecordsCache.set(records, map); }
  const key = `${year}-${month}`;
  let list = map.get(key);
  if (!list) {
    list = records.filter((r) => r.year === year && r.month === month);
    map.set(key, list);
  }
  return list;
}

/**
 * 计算某班/组长某月的每日工资与合计。
 */
export function calcLeaderWageMonthly(args: ILeaderWageArgs): ILeaderWageResult {
  const { leaderName, department, year, month, stageRecords, employees, attendanceRecords, coefficient, isExcludedFromAvg, recordFilter, poolOf, departmentMatcher, leaderExclusion, recordStageOnly } = args;
  const daily = new Map<number, number>();
  if (!department) return { daily, total: 0 };
  const leader = (leaderName || '').trim();
  if (!leader) return { daily, total: 0 };

  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;

  // 姓名 → 部门
  const deptByName = new Map<string, string>();
  for (const e of employees) {
    const nm = (e.name || '').trim();
    if (!nm) continue;
    if (!deptByName.has(nm)) deptByName.set(nm, e.department || '');
  }

  // 本人当日考勤是否 出勤/半天（走月度索引缓存，避免每次调用全表重扫考勤）
  const leaderAttendDays = getLeaderAttendDaysByMonth(attendanceRecords, employees, monthPrefix).get(leader) ?? EMPTY_DAY_SET;
  if (leaderAttendDays.size === 0) return { daily, total: 0 };

  // 部门当日：计件工资合计 + 计件员工去重集合（均排除本人）
  // 2026-11-22：提供 poolOf 时先按池分组（鲜菇采收 = 采收池 / 下架机池），再分别求人均
  const dayWage = new Map<number, number>();
  const dayNames = new Map<number, Set<string>>();
  /** poolKey → (day → 工资合计) */
  const poolDayWage = new Map<string, Map<number, number>>();
  /** poolKey → (day → 去重人数) */
  const poolDayNames = new Map<string, Map<number, Set<string>>>();
  const usePools = typeof poolOf === 'function';
  for (const r of getStageRecordsOfMonth(stageRecords, year, month)) {
    // 2026-11-14：按阶段/指定岗位取样（鲜菇采收 = 采收 + 下架机）
    if (recordFilter && !recordFilter(r)) continue;
    /**
     * 2026-11-14 用户定案：
     *  - 外包人员：**工资照常算，但不进班组长平均**（分子分母都排除）；
     *  - 调休行：产量与工资恒为 0，若留在分母里会白白拉低平均，一并排除。
     */
    if (r.isOutsourced) continue;
    if (r.isOnLeave) continue;
    const nm = (r.name || '').trim();
    if (!nm || nm === leader) continue;
    const empDept = deptByName.get(nm) || '';
    /**
     * 2026-12-07：临时班/组长可按「阶段」匹配部门（departmentMatcher），固定班/组长仍严格相等。
     *
     * 2026-12-09 用户定案：`recordStageOnly` 模式下**不再看档案部门**——
     * 谁在哪干就算哪个阶段的基数（跨部门帮工/借调按实际计件部门归属）。
     * 例外：档案完全归不到任何阶段的人（如生产文员「鹿茸菇生产部」）仍按旧规则判断，
     * 否则文员在采收组留 0 元记录会把采收人均摊薄。
     */
    if (!recordStageOnly || !stageLabelOfDepartment(empDept)) {
      if (departmentMatcher ? !departmentMatcher(empDept) : empDept !== department) continue;
    }
    // 2026-10-24：岗位/组别勾选「不参与班组长每日平均值工资计算」→ 分子与分母都排除
    if (isExcludedFromAvg?.(r)) continue;
    const day = r.day;
    if (!Number.isFinite(day) || day <= 0) continue;
    /**
     * 2026-12-09 用户定案：临时组长 / 固定组长不影响当前阶段班长的工资计算。
     *
     * 该阶段在册班/组长本人的计件记录不计入基数（分子分母一起剔），
     * 固定角色整月排除，临时角色只在任职日排除。
     * 注意：本人早已在上面的 `nm === leader` 被排除，这里排除的是**同行其它班/组长**。
     */
    if (leaderExclusion) {
      if (leaderExclusion.names?.has(nm)) continue;
      if (leaderExclusion.nameDays?.get(nm)?.has(day)) continue;
    }
    if (usePools) {
      const key = poolOf!(r) || '';
      let w = poolDayWage.get(key);
      if (!w) { w = new Map(); poolDayWage.set(key, w); }
      w.set(day, n(w.get(day)) + n(r.dailyWage));
      let nm2 = poolDayNames.get(key);
      if (!nm2) { nm2 = new Map(); poolDayNames.set(key, nm2); }
      let set2 = nm2.get(day);
      if (!set2) { set2 = new Set(); nm2.set(day, set2); }
      set2.add(nm);
      continue;
    }
    dayWage.set(day, n(dayWage.get(day)) + n(r.dailyWage));
    let set = dayNames.get(day);
    if (!set) { set = new Set(); dayNames.set(day, set); }
    set.add(nm);
  }

  /**
   * 当日基数（未乘系数）：分池时 = 各「有人」池人均的简单平均；否则 = Σ工资 ÷ 去重人数。
   * 分池时某个池当天没人 → 只用另一个池（不按 0 参与平均）。
   */
  const baseOf = (day: number): number => {
    if (!usePools) {
      const wage = n(dayWage.get(day));
      if (wage <= 0) return 0;
      const cnt = dayNames.get(day)?.size ?? 0;
      return cnt > 0 ? wage / cnt : 0;
    }
    const perCapitas: number[] = [];
    for (const [key, wMap] of poolDayWage) {
      const wage = n(wMap.get(day));
      if (wage <= 0) continue;
      const cnt = poolDayNames.get(key)?.get(day)?.size ?? 0;
      if (cnt <= 0) continue;
      perCapitas.push(wage / cnt);
    }
    if (perCapitas.length === 0) return 0;
    return perCapitas.reduce((s, v) => s + v, 0) / perCapitas.length;
  };

  let total = 0;
  for (const day of leaderAttendDays) {
    const base = baseOf(day);
    if (base <= 0) continue;
    const value = Number((base * n(coefficient)).toFixed(2));
    if (value === 0) continue;
    daily.set(day, value);
    total += value;
  }

  return { daily, total: Number(total.toFixed(2)) };
}

/** 当日计件平均工资（2026-11-22 新增标识）；与班组长基数同口径 */
export interface IDayPiecePool {
  /** 池名（harvest / downMachine） */
  key: string;
  /** 池内当日工资合计 */
  wage: number;
  /** 池内当日去重人数 */
  count: number;
  /** 池人均 = 工资合计 ÷ 人数；无人时 0 */
  perCapita: number;
}

export interface IDayPieceAverage {
  /** 当日计件工资合计（元） */
  wage: number;
  /** 当日计件人数（按姓名去重） */
  count: number;
  /**
   * 基数（元/人）：
   *  - 不分池：= 工资合计 ÷ 人数（旧口径）；
   *  - 分池（鲜菇采收）：= 各「有人」池人均的简单平均 → （采收人均 + 下架机人均）÷ 2。
   */
  perCapita: number;
  /** 分池明细（不分池时为空数组），供页面展示「采收 xx 元（n 人）· 下架机 yy 元（m 人）」 */
  pools: IDayPiecePool[];
}

/**
 * 某阶段某日的「当日计件平均工资」（2026-11-22）
 *
 * 口径与 `calcLeaderWageMonthly` 的基数**完全一致**，只是不按部门逐人取样：
 *   - 排除调休行（`isOnLeave`）与外包人员（`isOutsourced`）：分子分母都不计；
 *   - `isExcludedFromAvg`（＝勾选「① 不参与班组长每日平均值」的岗位/小组）同样分子分母排除；
 *   - 「② 不参与本人计件工资」的行工资已为 0，照常计入分母（与班组长基数一致）；
 *   - 同一人当天多行（多岗位）→ 工资累加，人数按姓名去重只算 1 人；
 *   - `poolOf` 分池时（鲜菇采收）→ 各池分别求人均，再取**简单平均**作为基数（2026-11-22 用户定案）。
 *
 * 用途：阶段计件页「当日计件平均工资」标识，便于核对「班组长工资 = 本值 × 系数」。
 */
export function calcDayPieceAverage(args: {
  records: AnyStagePieceworkRecord[];
  year: number;
  month: number;
  day: number;
  /** 额外取样规则（如 `leaderRecordFilterOf(stageKey)`）；不传 = 调用方已筛好 */
  recordFilter?: (record: AnyStagePieceworkRecord) => boolean;
  isExcludedFromAvg?: (record: AnyStagePieceworkRecord) => boolean;
  /** 分池规则（如 `leaderPoolOf('harvest')`）；不传 = 单一池子 */
  poolOf?: (record: AnyStagePieceworkRecord) => string;
  /**
   * 班/组长本人排除表（2026-12-09）：与 `calcLeaderWageMonthly` 同口径，
   * 保证页面「当日计件平均工资」标识 = 实际班组长工资的基数。
   */
  leaderExclusion?: ILeaderBaseExclusionInput | null;
}): IDayPieceAverage {
  const { records, year, month, day, recordFilter, isExcludedFromAvg, poolOf, leaderExclusion } = args;
  let wage = 0;
  const names = new Set<string>();
  /** 池 → 工资 / 人数 */
  const poolWage = new Map<string, number>();
  const poolNames = new Map<string, Set<string>>();
  for (const r of getStageRecordsOfMonth(records, year, month)) {
    if (r.day !== day) continue;
    if (r.isOnLeave || r.isOutsourced) continue;
    const nm = (r.name || '').trim();
    if (!nm) continue;
    // 2026-12-09：班/组长本人不进基数（固定整月、临时仅任职日）
    if (leaderExclusion) {
      if (leaderExclusion.names?.has(nm)) continue;
      if (leaderExclusion.nameDays?.get(nm)?.has(day)) continue;
    }
    if (recordFilter && !recordFilter(r)) continue;
    if (isExcludedFromAvg?.(r)) continue;
    const w = n(r.dailyWage);
    wage += w;
    names.add(nm);
    if (poolOf) {
      const key = poolOf(r) || '';
      poolWage.set(key, n(poolWage.get(key)) + w);
      let set = poolNames.get(key);
      if (!set) { set = new Set(); poolNames.set(key, set); }
      set.add(nm);
    }
  }
  const count = names.size;
  const total = Number(wage.toFixed(2));
  if (!poolOf) {
    return { wage: total, count, perCapita: count > 0 ? Number((total / count).toFixed(2)) : 0, pools: [] };
  }
  const pools: IDayPiecePool[] = [];
  for (const [key, w] of poolWage) {
    const c = poolNames.get(key)?.size ?? 0;
    if (c <= 0) continue;
    pools.push({ key, wage: Number(w.toFixed(2)), count: c, perCapita: Number((w / c).toFixed(2)) });
  }
  const perCapitas = pools.filter(p => p.count > 0 && p.wage > 0).map(p => p.wage / p.count);
  const perCapita = perCapitas.length > 0
    ? Number((perCapitas.reduce((s, v) => s + v, 0) / perCapitas.length).toFixed(2))
    : 0;
  return { wage: total, count, perCapita, pools };
}
