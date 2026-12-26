/**
 * 班/组长角色冲突归一（2026-11-24 新增）
 *
 * 背景：
 *   2026-10-14 的结构允许「同一人同时担任班长 + 小组长」（两套独立名单）。
 *   一旦某人同时进了两个名单，会出现两个必然错误：
 *     1. 月度计件预览总表表尾出现**两行同名**（班长行 + 小组长行）；
 *     2. 总工资核算里 `teamLeaderWage = 班长金额 + 小组长金额`，**金额翻倍**。
 *   用户 2026-11-24 定案：**一人只能担任一个角色**（彻底互斥）。
 *
 * 本模块只负责「读时归一」——不写回 localStorage（不静默改用户配置），
 * 让计算层立刻按唯一角色出数；设置页据此提示冲突并提供一键修正。
 *
 * 归属规则（2026-11-24 用户确认「范占波是小组长」后定稿）：
 *   - 人员档案岗位含「班长」→ 保留「班长」，从「小组长」名单移除；
 *   - 其余情况 → 保留「小组长」，从「班长」名单移除。
 *   理由：能进班长名单的人，档案岗位基本就是「班长」；小组长多为普通岗位兼任，
 *   档案里不会写「班长」，因此不会被误判。
 */

import type { IEmployee } from '@/data/personnel';
import type { ITeamLeaderSettings } from '@/data/stagePiecework';
/** 单个角色冲突 */
export interface ILeaderRoleConflict {
  name: string;
  /** 归一后保留的角色 */
  kept: 'monitor' | 'groupLeader';
  /** 被移除的角色 */
  dropped: 'monitor' | 'groupLeader';
  /** 判定依据（展示给用户看） */
  reason: string;
}

/** 归一结果 */
export interface IResolvedLeaderSettings {
  /** 冲突已消除后的设置（其余内容原样保留） */
  settings: ITeamLeaderSettings;
  /** 本次归一涉及的冲突清单（空数组 = 无冲突） */
  conflicts: ILeaderRoleConflict[];
}

/** 岗位名是否表示「班长」（兼容「生产班长」「班长（代）」等写法） */
function isMonitorPosition(position: string | undefined): boolean {
  const p = (position || '').trim();
  if (!p) return false;
  // 「小组长」里也含「组长」，但不会含「班长」，所以只判「班长」即可
  return p.includes('班长');
}

/**
 * 把班/组长设置归一成「一人一角色」。
 *
 * @param settings  原始设置（loadTeamLeaderSettings() 的返回值）
 * @param employees 人员档案（用于按岗位判定归属；不传则全部按「小组长」保留）
 */
export function resolveLeaderRoleConflicts(
  settings: ITeamLeaderSettings,
  employees: Array<Pick<IEmployee, 'name' | 'position'>> = [],
): IResolvedLeaderSettings {
  const monitorNames = settings?.monitor?.leaders ?? [];
  const groupNames = settings?.groupLeader?.leaders ?? [];
  if (monitorNames.length === 0 || groupNames.length === 0) {
    return { settings, conflicts: [] };
  }

  const positionOf = new Map<string, string>();
  for (const e of employees) {
    const nm = (e.name || '').trim();
    if (!nm) continue;
    if (!positionOf.has(nm)) positionOf.set(nm, (e.position || '').trim());
  }

  const inMonitor = new Set(monitorNames);
  const conflicts: ILeaderRoleConflict[] = [];
  const removeFromMonitor = new Set<string>();
  const removeFromGroup = new Set<string>();

  for (const name of monitorNames) {
    if (!groupNames.includes(name)) continue;
    const pos = positionOf.get(name) || '';
    if (isMonitorPosition(pos)) {
      removeFromGroup.add(name);
      conflicts.push({
        name,
        kept: 'monitor',
        dropped: 'groupLeader',
        reason: `人员档案岗位为「${pos}」，保留班长`,
      });
    } else {
      removeFromMonitor.add(name);
      conflicts.push({
        name,
        kept: 'groupLeader',
        dropped: 'monitor',
        reason: pos ? `人员档案岗位为「${pos}」，保留小组长` : '人员档案无班长岗位，保留小组长',
      });
    }
  }

  if (conflicts.length === 0) return { settings, conflicts: [] };

  return {
    settings: {
      monitor: {
        // 2026-12-05：保留角色上的其它设置（如「鲜菇采收基数包含下架平均值」开关）
        ...settings.monitor,
        coefficient: settings.monitor.coefficient,
        leaders: monitorNames.filter(n => !removeFromMonitor.has(n)),
        // 2026-11-25：逐人系数随名单一起裁掉被移除的人，避免「人已移出但系数还在」
        ...(settings.monitor.members
          ? { members: settings.monitor.members.filter(m => !removeFromMonitor.has(m.name)) }
          : {}),
      },
      groupLeader: {
        ...settings.groupLeader,
        coefficient: settings.groupLeader.coefficient,
        leaders: groupNames.filter(n => !removeFromGroup.has(n)),
        ...(settings.groupLeader.members
          ? { members: settings.groupLeader.members.filter(m => !removeFromGroup.has(m.name)) }
          : {}),
      },
    },
    conflicts,
  };
}

/**
 * 互斥写入：把 `names` 设为 `role` 的名单，并自动从另一角色移除同名人员。
 *
 * 用于设置页保存（用户 2026-11-24 定案：一人只能一个角色）。
 * 返回被移除的人员姓名，便于 UI 给出提示。
 */
export function applyExclusiveRoleChange(
  settings: ITeamLeaderSettings,
  role: 'monitor' | 'groupLeader',
  names: string[],
  members?: ITeamLeaderSettings['monitor']['members'],
): { settings: ITeamLeaderSettings; removedFromOther: string[] } {
  const cleanup = (list: string[]): string[] =>
    Array.from(new Set(list.map(n => (n || '').trim()).filter(Boolean)));

  const next = cleanup(names);
  const nextSet = new Set(next);
  const otherRole = role === 'monitor' ? 'groupLeader' : 'monitor';
  const otherBefore = cleanup(settings[otherRole]?.leaders ?? []);
  const removedFromOther = otherBefore.filter(n => nextSet.has(n));

  return {
    settings: {
      ...settings,
      [role]: {
        ...settings[role],
        leaders: next,
        // 2026-11-25：逐人系数随名单一起写入（members 里的姓名须与 leaders 一致）
        ...(members ? { members: members.filter(m => nextSet.has(m.name)) } : {}),
      },
      [otherRole]: {
        ...settings[otherRole],
        leaders: otherBefore.filter(n => !nextSet.has(n)),
        ...(settings[otherRole]?.members
          ? { members: settings[otherRole].members!.filter(m => !nextSet.has(m.name)) }
          : {}),
      },
    },
    removedFromOther,
  };
}

/** 快捷判定：某人是否在归一后的某个角色里（冲突时只会命中一个） */
export function effectiveLeaderRoleOf(
  settings: ITeamLeaderSettings,
  employees: Array<Pick<IEmployee, 'name' | 'position'>>,
  name: string,
): 'monitor' | 'groupLeader' | null {
  const { settings: s } = resolveLeaderRoleConflicts(settings, employees);
  if (s.monitor.leaders.includes(name)) return 'monitor';
  if (s.groupLeader.leaders.includes(name)) return 'groupLeader';
  return null;
}
