/**
 * 小组（组别配置）相关的纯函数：跨组重复检测 + 「已删除小组」记录脱钩（2026-11-21）
 *
 * 背景：小组/组别配置被删除后，历史记录仍然保留（不静默删数据），
 * 但它们**不再属于任何可配置的组**，因此：
 *   ① 不得再参与「跨组重复人员」等告警（旧实现回退成内部组 id，如 `hg-3`，删了还留着提示）；
 *   ② 页面上要明确标注为「已删除的小组」，并能一键把当日记录转为未分组。
 *
 * 这两条规则在「鲜菇采收组别」与「阶段计件小组（含自定义分区）」里必须一致，故集中在此。
 */

/** 跨组重复人员 */
export interface CrossGroupDuplicate {
  name: string;
  groups: string[];
}

interface GroupLike {
  id: string;
  name: string;
}

interface RecordLike {
  name?: string;
  groupId?: string;
}

/**
 * 检测「同一人同一天出现在多个小组」的人员。
 *
 * 关键修复（2026-11-21）：**只统计当前配置里仍然存在的组**。
 * 组被删除后其历史记录不再参与判定——删掉一个组后，同一个人剩余的所属组 ≤ 1 个，
 * 本就不再是"跨组重复"，告警应立即消失（旧实现会显示 `hg-3` 这种内部 id）。
 */
export function detectCrossGroupDuplicates(
  records: ReadonlyArray<RecordLike>,
  groups: ReadonlyArray<GroupLike>,
): CrossGroupDuplicate[] {
  const groupNameById = new Map(groups.map(g => [g.id, g.name] as const));
  const nameToGroups = new Map<string, Set<string>>();
  for (const r of records) {
    const gid = r.groupId;
    if (!gid) continue;
    const gName = groupNameById.get(gid);
    if (!gName) continue; // 组已删除 → 跳过
    const n = (r.name ?? '').trim();
    if (!n) continue;
    const set = nameToGroups.get(n);
    if (set) set.add(gName);
    else nameToGroups.set(n, new Set([gName]));
  }
  const dups: CrossGroupDuplicate[] = [];
  for (const [name, gs] of nameToGroups) {
    if (gs.size > 1) dups.push({ name, groups: Array.from(gs).sort() });
  }
  return dups;
}

/**
 * 姓名 → 所属组名（仅当前存在的组）。
 * 用于「已在某组当日登记」这类提示：已删除组的记录不再产生提示。
 */
export function groupNameMapOfExisting(
  records: ReadonlyArray<RecordLike>,
  groups: ReadonlyArray<GroupLike>,
  options?: { excludeGroupId?: string },
): Map<string, string> {
  const groupNameById = new Map(groups.map(g => [g.id, g.name] as const));
  const out = new Map<string, string>();
  for (const r of records) {
    const gid = r.groupId;
    if (!gid || gid === options?.excludeGroupId) continue;
    const gName = groupNameById.get(gid);
    if (!gName) continue;
    const n = (r.name ?? '').trim();
    if (n) out.set(n, gName);
  }
  return out;
}

/** 记录所属组是否已被删除（用于卡片/行标注） */
export function isDeletedGroupId(groupId: string | undefined, groups: ReadonlyArray<GroupLike>): boolean {
  if (!groupId) return false;
  return !groups.some(g => g.id === groupId);
}

interface DetachOptions {
  stageKey: string;
  year: number;
  month: number;
  day: number;
  groupId: string;
}

interface DetachRecordLike {
  stageKey?: string;
  year?: number;
  month?: number;
  day?: number;
  groupId?: string;
  groupYield?: number;
  groupSecondaryYield?: number;
  earlyLeave?: boolean;
  manualQuantity?: boolean;
}

/**
 * 把某「已删除小组」在指定日期的记录转为未分组记录：
 *   - 清空 groupId / 组产量 / 下班后产量 / 提前下班标记；
 *   - 产量保留为人工值（manualQuantity=true），避免被「每日默认产量」覆盖；
 *   - 其它日期、其它小组的记录原样返回（同一个引用对象，便于 React 判等）。
 *
 * 返回值不可变，且不修改入参；无匹配记录时返回原数组引用。
 */
export function detachRecordsFromDeletedGroup<T extends DetachRecordLike>(
  records: T[],
  opts: DetachOptions,
): T[] {
  let changed = false;
  const next = records.map(r => {
    if (r.stageKey !== opts.stageKey || r.year !== opts.year || r.month !== opts.month || r.day !== opts.day) return r;
    if (r.groupId !== opts.groupId) return r;
    changed = true;
    return {
      ...r,
      groupId: undefined,
      groupYield: undefined,
      groupSecondaryYield: undefined,
      earlyLeave: false,
      manualQuantity: true,
    } as T;
  });
  return changed ? next : records;
}
