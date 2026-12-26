/**
 * 第三阶段计件 · 搔菌「小组模式」组别配置（2026-10-25 新增）
 *
 * 需求：把「搔菌操作工」的记录生成方式由「按岗位默认人员逐人添加」改为小组模式，
 * 参考后段鲜菇采收的组别逻辑（组级产量录入 → 组内按人分摊 → 工资 = 个人产量 × 单价），
 * 但**与鲜菇采收完全独立**：
 *   - 独立存储 key `stage_phase3_scratch_groups`（不读写 `stage_harvest_groups`）；
 *   - 独立组名（默认「搔菌一组 ~ 搔菌六组」，避免与后段「采收一/二组」同名混淆）；
 *   - 独立计算：只做「组产量 ÷ 非调休人数」，不参与鲜菇采收的批次一/批次二、包装件数等口径。
 *
 * 默认 6 个小组（用户 2026-10-25 定案）。
 */
import { getUserScopedKey } from '@/services/userScopedStorage';
import { readJsonValue } from '@/services/localJsonStorage';

/** 小组模式的目标岗位：岗位名含「搔菌」即视为小组岗位（兼容「搔菌操作工」「搔菌工」等写法） */
export function isScratchGroupPosition(name: string | undefined | null): boolean {
  return (name ?? '').trim().includes('搔菌');
}

/**
 * 第三阶段「快速填充」控件需隐藏的岗位（用户 2026-10-25 定案）
 *
 * 搔菌操作工已改为小组模式（组产量统一录入），处理老菌皮 / 上架机操作工 不再需要快速填充。
 */
export const PHASE3_HIDDEN_QUICK_FILL = ['搔菌操作工', '处理老菌皮', '上架机操作工'] as const;

/** 是否隐藏该岗位的快速填充按钮（仅第三阶段使用） */
export function isHiddenQuickFillPosition(name: string | undefined | null): boolean {
  const n = (name ?? '').trim();
  if (!n) return false;
  return (PHASE3_HIDDEN_QUICK_FILL as readonly string[]).includes(n) || isScratchGroupPosition(n);
}

/** localStorage key（user 作用域，随备份/云端同步） */
export const PHASE3_GROUPS_KEY = 'stage_phase3_scratch_groups';

/**
 * 小组「产量核算方式」（2026-12-03 用户新增）
 *
 * - `shared`（共享产量，默认）：卡片录入一个**组产量**，组内非调休人员均分，
 *   个人金额 = 组产量 ÷ 小组人数 × 单价；
 * - `individual`（独立产量）：每个人在明细里**各自录入自己的产量**，
 *   个人金额 = 个人产量 × 单价（不做均分，组产量仅为展示用的合计）。
 *
 * 缺省（老配置无此字段）= `shared`，保证升级后行为完全不变（零迁移）。
 */
export type Phase3YieldMode = 'shared' | 'individual';

/** 小组配置 */
export interface IPhase3Group {
  /** 唯一标识 */
  id: string;
  /** 组名，如「搔菌一组」 */
  name: string;
  /** 组员姓名（默认组员：一键生成当日记录时自动带入） */
  members: string[];
  /**
   * 岗位设置（2026-10-25）：勾选的岗位参与计件计算。
   * 工资 = 岗位单价 × 岗位产量（组产量按组内非调休人数均分）；未勾选的岗位不参与核算。
   * 缺省/空数组 = 只按小组岗位（搔菌）参与。
   */
  enabledPositions?: string[];
  /** ① 不参与班组长每日平均值工资计算（2026-10-25） */
  excludeLeaderAvg?: boolean;
  /** ② 不参与本人计件工资计算（2026-10-25） */
  excludePieceWage?: boolean;
  /**
   * 产量核算方式（2026-12-03）
   *
   * - `shared` / 缺省：共享产量 —— 卡片录入组产量，组内非调休人员均分，
   *   个人金额 = 组产量 ÷ 小组人数 × 单价；
   * - `individual`：独立产量 —— 每人行内录入自己的产量，
   *   个人金额 = 个人产量 × 单价（不参与均分；组产量列只显示合计，不参与核算）。
   */
  yieldMode?: Phase3YieldMode;
}

/**
 * 每组默认人数（仅界面提示，不限制组员上限 —— 2026-12-20 用户要求「不限制人数，默认3人/组」）
 */
export const P3_DEFAULT_MEMBERS = 3;

/** 默认 6 个小组（组员留空，由「添加组员」逐个挑选） */
export const DEFAULT_PHASE3_GROUPS: IPhase3Group[] = [
  '搔菌一组', '搔菌二组', '搔菌三组', '搔菌四组', '搔菌五组', '搔菌六组',
].map((name, i) => ({ id: `p3g-${i + 1}`, name, members: [] }));

const MIN_GROUPS = DEFAULT_PHASE3_GROUPS.length;

function normalizeGroup(raw: unknown, fallbackId: string): IPhase3Group {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const members = Array.isArray(o.members)
    ? o.members.filter((m): m is string => typeof m === 'string' && m.trim() !== '')
    : [];
  const enabledPositions = Array.isArray(o.enabledPositions)
    ? o.enabledPositions.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    : undefined;
  return {
    id: typeof o.id === 'string' && o.id.trim() ? o.id : fallbackId,
    name: typeof o.name === 'string' ? o.name : '',
    members,
    enabledPositions,
    excludeLeaderAvg: o.excludeLeaderAvg === true,
    excludePieceWage: o.excludePieceWage === true,
    yieldMode: o.yieldMode === 'individual' ? 'individual' : undefined,
  };
}

/**
 * @deprecated 2026-12-05 起改用「按天」口径 `yieldModeOnDay()`。
 *
 * 组级 `yieldMode` 会把该组**所有日期**的口径一起改掉（历史工资被重算），
 * 已从计算逻辑中移除，仅保留函数兼容旧调用方。
 */
export function isPhase3GroupIndividualYield(
  g?: { yieldMode?: Phase3YieldMode } | null,
): boolean {
  return g?.yieldMode === 'individual';
}

/**
 * @deprecated 2026-12-05 起改用「按天」口径 `yieldModeOnDay()`（原因同上）。
 */
export function resolvePhase3YieldMode(
  g?: { yieldMode?: Phase3YieldMode } | null,
): Phase3YieldMode {
  return g?.yieldMode === 'individual' ? 'individual' : 'shared';
}

/**
 * 「按天」产量核算方式（2026-12-05 修正）
 *
 * 用户反馈：原来把 `yieldMode` 存在组配置上，属于**组级设置**——
 * 切换一次，同一个组所有日期（含历史）的计算口径一起变，历史工资被改写。
 * 正确口径：**只对当日生效**，其它日期保持各自的原状（未设置 = 共享产量）。
 *
 * 存储：`{ "<年>-<月>-<日>|<groupId>": "individual" | "shared" }`
 *  - 没有该日记录 → 共享产量（与 2026-12-03 之前的历史行为完全一致）；
 *  - 该字段只在「当日」写入，切换不会回溯其它日期。
 *
 * 注：组配置上的 `yieldMode` 自 2026-12-05 起不再参与计算（仅作历史字段保留）。
 */
export const PHASE3_DAY_YIELD_MODE_KEY = 'stage_phase3_group_day_yield_mode';

/** 按天产量核算方式表 */
export type Phase3DayYieldModes = Record<string, Phase3YieldMode>;

/** 按天表的 key：`年-月-日|小组id` */
export function dayYieldModeKey(year: number, month: number, day: number, groupId: string): string {
  return `${year}-${month}-${day}|${groupId}`;
}

/** 读取按天产量核算方式（读失败按空表处理 = 全部共享产量） */
export function loadDayYieldModes(): Phase3DayYieldModes {
  try {
    const parsed = readJsonValue(getUserScopedKey(PHASE3_DAY_YIELD_MODE_KEY));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Phase3DayYieldModes = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v === 'individual' || v === 'shared') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** 保存按天产量核算方式 */
export function saveDayYieldModes(map: Phase3DayYieldModes): void {
  try {
    localStorage.setItem(getUserScopedKey(PHASE3_DAY_YIELD_MODE_KEY), JSON.stringify(map));
  } catch { /* ignore */ }
}

/** 某组在某一天的产量核算方式（未设置 = 共享产量） */
export function yieldModeOnDay(
  map: Phase3DayYieldModes,
  year: number,
  month: number,
  day: number,
  groupId: string | undefined,
): Phase3YieldMode {
  if (!groupId) return 'shared';
  return map[dayYieldModeKey(year, month, day, groupId)] === 'individual' ? 'individual' : 'shared';
}


/**
 * 「上次读取是否失败」标记（2026-12-03）
 *
 * 存储值存在但解析不出来（历史压缩格式 / 数据损坏）时置 true。
 * 调用方（阶段计件页的持久化 effect）据此**禁止把默认组回写**，
 * 避免重演 0.3.98 那类「读失败 → 落默认值 → 真实配置被就地销毁」的事故。
 */
let lastLoadFailed = false;
/** 上一次 loadPhase3Groups 是否因解析失败而回落到默认组 */
export function didPhase3GroupsLoadFail(): boolean {
  return lastLoadFailed;
}

/** 读取失败的原始值另存一份，便于人工找回（幂等：同值只备份一次） */
function backupUnreadableRaw(key: string): void {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const bakKey = `${key}__unreadable`;
    if (localStorage.getItem(bakKey) === raw) return;
    localStorage.setItem(bakKey, raw);
  } catch { /* ignore */ }
}

/** 加载小组配置（不足 6 组时自动补齐到 6 组，且不覆盖已有组） */
export function loadPhase3Groups(): IPhase3Group[] {
  lastLoadFailed = false;
  let arr: IPhase3Group[] = [];
  try {
    const scoped = getUserScopedKey(PHASE3_GROUPS_KEY);
    // 2026-12-03：改为压缩感知读取（readJsonValue）。此前用裸 JSON.parse，
    // 遇到压缩存储 / 还原写入的压缩格式会抛错 → 静默回落到默认 6 组，
    // 再由页面「挂载即保存」写回，用户真实组员配置被就地覆盖。
    const parsed = readJsonValue(scoped);
    if (Array.isArray(parsed)) {
      arr = parsed.map((g, i) => normalizeGroup(g, `p3g-${i + 1}`)).filter(g => g.id);
    } else if (parsed !== null && parsed !== undefined) {
      lastLoadFailed = true;
      backupUnreadableRaw(scoped);
    }
  } catch {
    lastLoadFailed = true;
    backupUnreadableRaw(getUserScopedKey(PHASE3_GROUPS_KEY));
  }

  if (arr.length === 0) return DEFAULT_PHASE3_GROUPS.map(g => ({ ...g, members: [...g.members] }));

  if (arr.length >= MIN_GROUPS) return arr;

  const names = new Set(arr.map(g => g.name));
  const ids = new Set(arr.map(g => g.id));
  const next = [...arr];
  for (const dg of DEFAULT_PHASE3_GROUPS) {
    if (next.length >= MIN_GROUPS) break;
    if (names.has(dg.name)) continue;
    let id = dg.id;
    let n = 1;
    while (ids.has(id)) id = `${dg.id}-${n++}`;
    ids.add(id);
    next.push({ id, name: dg.name, members: [...dg.members] });
  }
  return next;
}

/** 保存小组配置 */
export function savePhase3Groups(groups: IPhase3Group[]): void {
  try {
    localStorage.setItem(getUserScopedKey(PHASE3_GROUPS_KEY), JSON.stringify(groups));
  } catch { /* ignore */ }
}

/** 取某条记录所属的第三阶段小组（非 phase3 记录或无 groupId 返回 undefined） */
export function findPhase3GroupForRecord(
  r: { stageKey?: string; groupId?: string },
  groups?: IPhase3Group[],
): IPhase3Group | undefined {
  if (r.stageKey !== 'phase3' || !r.groupId || !groups || groups.length === 0) return undefined;
  return groups.find(g => g.id === r.groupId);
}

/**
 * 小组实际参与计件的岗位集合。
 * 未配置（undefined / 空数组）时回退到小组岗位（搔菌），保证老配置行为不变。
 */
export function resolvePhase3EnabledPositions(
  group: IPhase3Group | undefined,
  fallbackPosition: string,
): string[] {
  const list = (group?.enabledPositions ?? []).map(s => s.trim()).filter(Boolean);
  if (list.length > 0) return list;
  return fallbackPosition ? [fallbackPosition] : [];
}

/** ① 不参与班组长每日平均值工资计算 */
export function isPhase3GroupExcludedFromLeaderAvg(g?: IPhase3Group): boolean {
  return g?.excludeLeaderAvg === true;
}

/** ② 不参与本人计件工资计算 */
export function isPhase3GroupExcludedFromPieceWage(g?: IPhase3Group): boolean {
  return g?.excludePieceWage === true;
}

/** 组员增删的拒绝原因（2026-11-22：纯函数化，供小组配置弹窗与卡片共用） */
export type GroupMemberReject = 'missing' | 'empty' | 'duplicate' | 'limit';

export interface GroupMemberPatchResult {
  /** 新数组（无变更时返回原引用，方便 React 判等） */
  groups: IPhase3Group[];
  /** 是否真的改了 */
  changed: boolean;
  /** 未改动时的原因 */
  reason?: GroupMemberReject;
}

/**
 * 向指定小组加入一名组员（2026-11-22 恢复并生效）
 *
 * 小组配置弹窗编辑的是临时副本 `p3EditGroups`（点「保存」才提交），
 * 卡片/其他入口写的是已保存配置——两处必须用同一套规则，
 * 否则「点名字界面没反应」或「保存时把刚加的人覆盖掉」会反复出现。
 * 默认不限制组员人数（2026-12-20：不再有每组最多 4 人上限）；仅当显式传入 `max` 时才做上限拦截。
 * 重复与超限均不修改原数组。
 */
export function addMemberToGroup(
  groups: IPhase3Group[],
  groupId: string,
  rawName: string,
  max?: number,
): GroupMemberPatchResult {
  const nm = (rawName ?? '').trim();
  if (!nm) return { groups, changed: false, reason: 'empty' };
  const target = groups.find(g => g.id === groupId);
  if (!target) return { groups, changed: false, reason: 'missing' };
  if (target.members.includes(nm)) return { groups, changed: false, reason: 'duplicate' };
  if (typeof max === 'number' && target.members.length >= max) {
    return { groups, changed: false, reason: 'limit' };
  }
  return {
    groups: groups.map(g => (g.id === groupId ? { ...g, members: [...g.members, nm] } : g)),
    changed: true,
  };
}

/** 从指定小组移除一名组员（不存在的名字视为无变更，返回原引用） */
export function removeMemberFromGroup(
  groups: IPhase3Group[],
  groupId: string,
  rawName: string,
): IPhase3Group[] {
  const nm = (rawName ?? '').trim();
  if (!nm) return groups;
  const target = groups.find(g => g.id === groupId);
  if (!target || !target.members.includes(nm)) return groups;
  return groups.map(g => (
    g.id === groupId ? { ...g, members: g.members.filter(m => m !== nm) } : g
  ));
}


