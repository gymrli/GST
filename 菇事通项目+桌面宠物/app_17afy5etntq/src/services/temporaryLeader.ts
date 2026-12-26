/**
 * 临时班长 / 临时组长（2026-12-07 新增）
 *
 * 口径来源：《交互升级提示此.docx》问题清单第 43 条
 *   「岗位单价设置中，设置临时小组长、临时班长：姓名、临时部门、起止时间、系数；
 *     临时任职期间，若出勤，则按班/组长的逻辑计算，不重复计算当日的薪资，
 *     按照当日车间的平均工资 × 系数 = 当日临时小组长的计件工资。」
 *
 * 与现有「逐人设置班组长日期 + 组内系数」（`linggu_duty_ranges` + `stage_team_leader_settings`）
 * **并存**：本模块只保存临时任职范围，不改写原有固定名单 / 逐人班组长日期。
 *
 * 工资口径：
 *   - 当日车间平均工资 = 临时部门（四阶段之一）当日计件人均工资（与班组长基数同口径）；
 *   - 当日工资 = 当日人均 × 系数；
 *   - 仅本人当日出勤（full / half）才计；
 *   - 临时任职日的本人计件记录不再计入计件工资（由总工资核算排除，避免重复计酬）。
 *
 * 存储：`linggu_temporary_leaders`（user 作用域，随上传数据 / 备份包同步）
 */

import { getUserScopedKey } from '@/services/userScopedStorage';
import { readJsonValue } from '@/services/localJsonStorage';
import type { ITeamLeaderSettings } from '@/data/stagePiecework';
import { dutyMonthKey, type IDutyRangeStore } from '@/services/dutyRanges';
import { leaderRecordFilterOf, STAGE_KEY_OF_STAGE_LABEL } from '@/services/teamLeaderWage';

export const TEMPORARY_LEADER_KEY = 'linggu_temporary_leaders';

/** 临时任职变更事件（总工资 / 预览表据此重算） */
export const TEMPORARY_LEADER_CHANGED_EVENT = 'mogu:temporary-leader-changed';

export type TemporaryLeaderRole = 'monitor' | 'groupLeader';

export interface ITemporaryLeaderEntry {
  id: string;
  /** 姓名（按姓名匹配考勤与人员档案） */
  name: string;
  /** 临时部门：四阶段之一（一阶段 / 二阶段 / 三阶段 / 四阶段） */
  department: string;
  /** 开始日期 YYYY-MM-DD */
  startDate: string;
  /** 结束日期 YYYY-MM-DD */
  endDate: string;
  /** 系数（> 0） */
  coefficient: number;
}

export interface ITemporaryLeaderSettings {
  monitor: ITemporaryLeaderEntry[];
  groupLeader: ITemporaryLeaderEntry[];
  /**
   * 四阶段临时任职基数是否并入「下架机」操作员人均（2026-12-07 新增开关）
   *
   * 默认 `true`（沿用现有班/组长口径）；关闭后临时班长/临时组长的
   * 「当日四阶段人均」不再包含下架机操作员，工资基数随之变化。
   */
  includeDownMachineAvg?: boolean;
}

/** 临时班/组长四阶段人均是否包含下架机（缺省 true） */
export function temporaryLeaderIncludesDownMachineAvg(
  settings: ITemporaryLeaderSettings | undefined,
): boolean {
  return settings?.includeDownMachineAvg !== false;
}

/** 某条临时任职在「某年某月」内的生效日号（含首尾） */
export interface ITemporaryLeaderMonthEntry {
  role: TemporaryLeaderRole;
  entry: ITemporaryLeaderEntry;
  fromDay: number;
  toDay: number;
}

/** 逻辑冲突（保存前拦截） */
export interface ITemporaryLeaderConflict {
  /** 冲突类型 */
  kind: 'duplicate-temp' | 'cross-role-temp' | 'fixed-leader' | 'duty-leader' | 'duty-timed';
  /** 本次配置的人员 */
  name: string;
  /** 本次配置的角色（monitor / groupLeader） */
  role: TemporaryLeaderRole;
  /** 冲突对象（另一角色 / 固定班长 / 固定小组长 / 班组长日期 / 计时出勤日期） */
  target: string;
  /** 冲突时间段 YYYY-MM-DD ~ YYYY-MM-DD */
  period: string;
  /** 给用户看的完整提示 */
  message: string;
}

function pad2(v: number): string {
  return String(v).padStart(2, '0');
}

/** 生成行 id（优先 crypto.randomUUID） */
export function makeTemporaryLeaderId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch { /* ignore */ }
  return `tl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

/** 解析 ISO 日期（YYYY-MM-DD），非法返回 null */
export function parseIsoDay(value: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dim = new Date(year, month, 0).getDate();
  if (day > dim) return null;
  return { year, month, day };
}

/** 日号数组 → ISO 日期 */
function isoDayOf(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** 两个 ISO 日期区间的交集（无交集返回 null） */
function intersectIso(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): { start: string; end: string } | null {
  const start = aStart > bStart ? aStart : bStart;
  const end = aEnd < bEnd ? aEnd : bEnd;
  return start <= end ? { start, end } : null;
}

export function temporaryRoleLabel(role: TemporaryLeaderRole): string {
  return role === 'monitor' ? '临时班长' : '临时组长';
}

/** 单条规范化（姓名 / 部门 / 起止日期 / 系数缺一不可） */
function normalizeEntry(raw: unknown): ITemporaryLeaderEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const name = String(o.name ?? '').trim();
  const department = String(o.department ?? '').trim();
  const startRaw = String(o.startDate ?? '').trim();
  const endRaw = String(o.endDate ?? '').trim();
  if (!name || !department || !parseIsoDay(startRaw) || !parseIsoDay(endRaw)) return null;
  const startDate = startRaw <= endRaw ? startRaw : endRaw;
  const endDate = startRaw <= endRaw ? endRaw : startRaw;
  const coefficientRaw = Number(o.coefficient);
  const coefficient = Number.isFinite(coefficientRaw) && coefficientRaw > 0 ? coefficientRaw : 1;
  const id = String(o.id ?? '').trim() || makeTemporaryLeaderId();
  return { id, name, department, startDate, endDate, coefficient };
}

function normalizeList(raw: unknown): ITemporaryLeaderEntry[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: ITemporaryLeaderEntry[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const entry = normalizeEntry(item);
    if (!entry) continue;
    let id = entry.id;
    while (seen.has(id)) id = makeTemporaryLeaderId();
    seen.add(id);
    out.push({ ...entry, id });
  }
  return out;
}

/** 规范化整份临时任职设置（丢弃非法行） */
export function normalizeTemporaryLeaderSettings(raw: unknown): ITemporaryLeaderSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    monitor: normalizeList(o.monitor),
    groupLeader: normalizeList(o.groupLeader),
    // 2026-12-07：缺省 / 非 false 均视为「含下架机」，与原口径一致
    includeDownMachineAvg: o.includeDownMachineAvg !== false,
  };
}

/** 读取临时任职设置 */
export function loadTemporaryLeaderSettings(): ITemporaryLeaderSettings {
  try {
    return normalizeTemporaryLeaderSettings(readJsonValue(getUserScopedKey(TEMPORARY_LEADER_KEY)));
  } catch {
    return { monitor: [], groupLeader: [], includeDownMachineAvg: true };
  }
}

/** 保存临时任职设置（改完即广播，总工资 / 预览表据此重算） */
export function saveTemporaryLeaderSettings(settings: ITemporaryLeaderSettings): void {
  try {
    localStorage.setItem(
      getUserScopedKey(TEMPORARY_LEADER_KEY),
      JSON.stringify(normalizeTemporaryLeaderSettings(settings)),
    );
    window.dispatchEvent(new CustomEvent(TEMPORARY_LEADER_CHANGED_EVENT));
  } catch {
    /* 存储异常不阻塞页面 */
  }
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * 某年某月生效的临时任职（按月份裁剪日号）。
 *
 * 跨月任职会被拆成每月一条，保证每月核算只统计本月内的天数。
 */
export function temporaryLeaderEntriesOfMonth(
  settings: ITemporaryLeaderSettings | undefined,
  year: number,
  month: number,
): ITemporaryLeaderMonthEntry[] {
  if (!settings) return [];
  const out: ITemporaryLeaderMonthEntry[] = [];
  const dim = daysInMonth(year, month);
  const monthStart = isoDayOf(year, month, 1);
  const monthEnd = isoDayOf(year, month, dim);
  const roles: Array<[TemporaryLeaderRole, ITemporaryLeaderEntry[]]> = [
    ['monitor', settings.monitor],
    ['groupLeader', settings.groupLeader],
  ];
  for (const [role, list] of roles) {
    for (const entry of list) {
      const s = parseIsoDay(entry.startDate);
      const e = parseIsoDay(entry.endDate);
      if (!s || !e) continue;
      if (entry.endDate < monthStart || entry.startDate > monthEnd) continue;
      const fromDay = entry.startDate <= monthStart ? 1 : s.day;
      const toDay = entry.endDate >= monthEnd ? dim : e.day;
      if (fromDay > toDay) continue;
      out.push({ role, entry, fromDay, toDay });
    }
  }
  return out;
}

/**
 * 姓名 → 日号 → 临时任职（供总工资核算排除「临时任职日」的本人计件记录）。
 *
 * 冲突已在保存前拦截；若历史数据存在重叠，后面的记录覆盖前面的（避免重复计酬）。
 */
export function temporaryLeaderDayMap(
  settings: ITemporaryLeaderSettings | undefined,
  year: number,
  month: number,
): Map<string, Map<number, ITemporaryLeaderMonthEntry>> {
  const out = new Map<string, Map<number, ITemporaryLeaderMonthEntry>>();
  for (const te of temporaryLeaderEntriesOfMonth(settings, year, month)) {
    const name = (te.entry.name || '').trim();
    if (!name) continue;
    let dayMap = out.get(name);
    if (!dayMap) { dayMap = new Map(); out.set(name, dayMap); }
    for (let d = te.fromDay; d <= te.toDay; d += 1) dayMap.set(d, te);
  }
  return out;
}

/**
 * 冲突判定用的宽松记录形状（只取判定需要的字段）
 *
 * 不直接用 `AnyStagePieceworkRecord`，是因为调用方可能传采收 / 普通阶段的联合类型，
 * 这里只关心「谁、哪天、属于哪个阶段口径、多少钱」。
 */
export interface ITemporaryPieceRecord {
  name?: string;
  year: number;
  month: number;
  day: number;
  stageKey?: string;
  position?: string;
  dailyWage?: number;
  isOutsourced?: boolean;
  isOnLeave?: boolean;
}

/**
 * 临时任职期间「原部门计件冲突日」（2026-12-09 用户定案）
 *
 * 用户口径原话：
 *   「如果她任职期间又回原部门干了活，那么在原部门干活计件期间，按照原部门的计件数据走，
 *     原部门计件与临时任职只能保持一个；如果有冲突就进行提示，
 *     且原部门计件优先于临时班组长的任职逻辑。」
 *
 * 判定：临时任职区间内，该人在**临时部门口径之外**（原部门或任何其它阶段）
 * 有计件记录（排除外包 / 调休）的那一天 → 冲突日。
 *
 * 冲突日的处理（调用方负责）：
 *   - 临时任职当日工资 = 0（不按「临时部门人均 × 系数」计）；
 *   - 本人当天的原部门计件记录照常计入计件工资与原部门班组长基数；
 *   - UI 给出提示。
 *
 * 「临时部门口径」直接复用班组长基数的 `leaderRecordFilterOf`，
 * 因此四阶段（鲜菇采收）会把「下架机操作员」一并视为临时部门内的活，不算冲突。
 */
export function temporaryPieceConflictDays(args: {
  settings: ITemporaryLeaderSettings | undefined;
  records: ITemporaryPieceRecord[];
  year: number;
  month: number;
}): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  const entries = temporaryLeaderEntriesOfMonth(args.settings, args.year, args.month);
  if (entries.length === 0) return out;
  const includeDown = temporaryLeaderIncludesDownMachineAvg(args.settings);

  /** 姓名 → 本月记录 */
  const byName = new Map<string, ITemporaryPieceRecord[]>();
  for (const r of args.records) {
    if (r.year !== args.year || r.month !== args.month) continue;
    const nm = (r.name || '').trim();
    if (!nm) continue;
    const arr = byName.get(nm);
    if (arr) arr.push(r);
    else byName.set(nm, [r]);
  }

  for (const te of entries) {
    const name = (te.entry.name || '').trim();
    if (!name) continue;
    const list = byName.get(name);
    if (!list || list.length === 0) continue;
    const tempStageKey = STAGE_KEY_OF_STAGE_LABEL[(te.entry.department || '').trim()];
    // 部门不在四阶段之内（异常数据）→ 无法判定口径，保守视为不冲突
    if (!tempStageKey) continue;
    const inTempStage = leaderRecordFilterOf(tempStageKey, includeDown);
    let days = out.get(name);
    for (const r of list) {
      if (r.isOutsourced || r.isOnLeave) continue;
      if (r.day < te.fromDay || r.day > te.toDay) continue;
      // 临时部门内的活（含鲜菇采收的下架机）→ 不是冲突，照常按临时任职计
      if (inTempStage(r as never)) continue;
      if (!days) { days = new Set<number>(); out.set(name, days); }
      days.add(r.day);
    }
  }
  return out;
}

/** 冲突提示条目（给设置页 / 预览表用） */
export interface ITemporaryPieceConflictItem {
  name: string;
  role: TemporaryLeaderRole;
  /** 「临时班长 / 临时组长」 */
  roleLabel: string;
  /** YYYY-MM-DD */
  date: string;
  day: number;
  /** 临时部门 */
  tempDepartment: string;
  /** 该日原部门计件金额合计 */
  pieceWage: number;
  /** 给用户看的完整提示 */
  message: string;
}

/**
 * 「原部门计件 vs 临时任职」冲突明细（2026-12-09）
 *
 * 与 `temporaryPieceConflictDays` 同一口径，额外把当天原部门计件金额算出来，
 * 供设置页保存后提示、月度预览总表悬浮提示使用。
 *
 * 注意：这是**提示**而不是**拦截**——数据已经发生，冲突按「原部门计件优先」结算，
 * 所以本函数结果不用于阻止保存。
 */
export function detectTemporaryPieceConflicts(args: {
  settings: ITemporaryLeaderSettings;
  records: ITemporaryPieceRecord[];
}): ITemporaryPieceConflictItem[] {
  const { settings, records } = args;
  const out: ITemporaryPieceConflictItem[] = [];
  const seen = new Set<string>();
  const includeDown = temporaryLeaderIncludesDownMachineAvg(settings);
  const list: Array<{ role: TemporaryLeaderRole; entry: ITemporaryLeaderEntry }> = [
    ...settings.monitor.map(entry => ({ role: 'monitor' as const, entry })),
    ...settings.groupLeader.map(entry => ({ role: 'groupLeader' as const, entry })),
  ];

  for (const { role, entry } of list) {
    const name = (entry.name || '').trim();
    if (!name) continue;
    const tempStageKey = STAGE_KEY_OF_STAGE_LABEL[(entry.department || '').trim()];
    if (!tempStageKey) continue;
    const inTempStage = leaderRecordFilterOf(tempStageKey, includeDown);
    eachYearMonth(entry.startDate, entry.endDate, (year, month) => {
      const days = temporaryPieceConflictDays({ settings, records, year, month }).get(name);
      if (!days || days.size === 0) return;
      /** 冲突日 → 原部门计件金额 */
      const wageByDay = new Map<number, number>();
      for (const r of records) {
        if (r.year !== year || r.month !== month) continue;
        if ((r.name || '').trim() !== name) continue;
        if (r.isOutsourced || r.isOnLeave) continue;
        if (!days.has(r.day)) continue;
        if (inTempStage(r as never)) continue;
        /**
         * 采收记录的工资落在 `positionDetail`（各岗位金额之和），`dailyWage` 可能为 0，
         * 这里两处都取，保证提示里的金额不是 0.00。
         */
        const detail = (r as { positionDetail?: Record<string, { wage?: number }> }).positionDetail;
        const detailWage = detail
          ? Object.values(detail).reduce((s, d) => s + (Number(d?.wage) || 0), 0)
          : 0;
        const raw = Number(r.dailyWage);
        const w = Number.isFinite(raw) && raw > 0 ? raw : detailWage;
        wageByDay.set(r.day, (wageByDay.get(r.day) || 0) + w);
      }
      for (const d of Array.from(days).sort((a, b) => a - b)) {
        const date = isoDayOf(year, month, d);
        const key = `${role}|${name}|${date}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const wage = Number((wageByDay.get(d) || 0).toFixed(2));
        const roleLabel = temporaryRoleLabel(role);
        out.push({
          name,
          role,
          roleLabel,
          date,
          day: d,
          tempDepartment: entry.department,
          pieceWage: wage,
          message: `【${roleLabel}】${name}：${date} 在原部门有计件记录（${wage.toFixed(2)} 元），当日按原部门计件计发，临时任职不生效`,
        });
      }
    });
  }

  return out;
}

/** 从 duty 存储中取某人某月设定（兼容 `YYYY-M` 与 `YYYY-MM` 两种键） */
function dutyRangeOf(store: IDutyRangeStore | undefined, year: number, month: number, name: string) {
  if (!store) return undefined;
  const key = dutyMonthKey(year, month);
  return store[key]?.[name] ?? store[`${year}-${pad2(month)}`]?.[name];
}

/** 遍历日期区间跨过的年月（含首尾） */
function eachYearMonth(
  start: string,
  end: string,
  cb: (year: number, month: number) => void,
): void {
  const s = parseIsoDay(start);
  const e = parseIsoDay(end);
  if (!s || !e) return;
  let y = s.year;
  let m = s.month;
  for (let guard = 0; guard < 120; guard += 1) {
    cb(y, m);
    if (y === e.year && m === e.month) break;
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
}

function periodText(start: string, end: string): string {
  return start === end ? start : `${start} ~ ${end}`;
}

/**
 * 保存前冲突检测（用户 2026-12-07 要求）
 *
 * 检查：
 *   ① 同一人同一时段出现两条临时任职（分同角色「重复计酬」与不同角色「一人两角色」）；
 *   ② 该人已在「班/组长设置」固定名单里（与固定班组长叠加）；
 *   ③ 该人已设置「班组长日期」与临时任职重叠（重复计酬）；
 *   ④ 该人已设置「计时出勤日期」与临时任职重叠（计时 + 临时班组长重复计酬）。
 */
export function detectTemporaryLeaderConflicts(args: {
  settings: ITemporaryLeaderSettings;
  teamLeader?: ITeamLeaderSettings;
  dutyRanges?: IDutyRangeStore;
}): ITemporaryLeaderConflict[] {
  const { settings, teamLeader, dutyRanges } = args;
  const list: Array<{ role: TemporaryLeaderRole; entry: ITemporaryLeaderEntry }> = [
    ...settings.monitor.map(entry => ({ role: 'monitor' as const, entry })),
    ...settings.groupLeader.map(entry => ({ role: 'groupLeader' as const, entry })),
  ];
  const out: ITemporaryLeaderConflict[] = [];
  const seen = new Set<string>();
  const push = (c: ITemporaryLeaderConflict) => {
    const key = `${c.kind}|${c.name}|${c.target}|${c.period}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(c);
  };

  // ① 临时任职之间重叠
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i];
      const b = list[j];
      const an = (a.entry.name || '').trim();
      const bn = (b.entry.name || '').trim();
      if (!an || an !== bn) continue;
      const hit = intersectIso(a.entry.startDate, a.entry.endDate, b.entry.startDate, b.entry.endDate);
      if (!hit) continue;
      const sameRole = a.role === b.role;
      const roleLabel = temporaryRoleLabel(a.role);
      const otherRoleLabel = temporaryRoleLabel(b.role);
      push({
        kind: sameRole ? 'duplicate-temp' : 'cross-role-temp',
        name: an,
        role: a.role,
        target: sameRole ? roleLabel : otherRoleLabel,
        period: periodText(hit.start, hit.end),
        message: sameRole
          ? `【${roleLabel}】${an}：${periodText(hit.start, hit.end)} 存在两条重叠的临时任职，会重复计酬`
          : `【${roleLabel}】${an}：${periodText(hit.start, hit.end)} 与「${otherRoleLabel}」同一时段冲突（同一人同一时段不能担任两个角色）`,
      });
    }
  }

  // ② 与固定班/组长名单叠加
  const fixedMonitor = new Set((teamLeader?.monitor?.leaders ?? []).map(n => (n || '').trim()));
  const fixedGroup = new Set((teamLeader?.groupLeader?.leaders ?? []).map(n => (n || '').trim()));
  for (const { role, entry } of list) {
    const name = (entry.name || '').trim();
    if (!name) continue;
    const roleLabel = temporaryRoleLabel(role);
    if (fixedMonitor.has(name)) {
      push({
        kind: 'fixed-leader',
        name,
        role,
        target: '固定班长',
        period: periodText(entry.startDate, entry.endDate),
        message: `【${roleLabel}】${name}：${periodText(entry.startDate, entry.endDate)} 与已有固定「班长」名单叠加，会重复计酬`,
      });
    }
    if (fixedGroup.has(name)) {
      push({
        kind: 'fixed-leader',
        name,
        role,
        target: '固定小组长',
        period: periodText(entry.startDate, entry.endDate),
        message: `【${roleLabel}】${name}：${periodText(entry.startDate, entry.endDate)} 与已有固定「小组长」名单叠加，会重复计酬`,
      });
    }
  }

  // ③④ 与「班组长日期 / 计时出勤日期」重叠
  for (const { role, entry } of list) {
    const name = (entry.name || '').trim();
    if (!name) continue;
    const roleLabel = temporaryRoleLabel(role);
    eachYearMonth(entry.startDate, entry.endDate, (year, month) => {
      const range = dutyRangeOf(dutyRanges, year, month, name);
      if (!range) return;
      const dim = daysInMonth(year, month);
      if (range.leaderFrom && range.leaderTo) {
        const hit = intersectIso(
          entry.startDate,
          entry.endDate,
          isoDayOf(year, month, Math.min(range.leaderFrom, dim)),
          isoDayOf(year, month, Math.min(range.leaderTo, dim)),
        );
        if (hit) {
          push({
            kind: 'duty-leader',
            name,
            role,
            target: '班组长日期',
            period: periodText(hit.start, hit.end),
            message: `【${roleLabel}】${name}：${periodText(hit.start, hit.end)} 与已设置的「班组长日期」重叠，会重复计酬`,
          });
        }
      }
      if (range.timedFrom && range.timedTo) {
        const hit = intersectIso(
          entry.startDate,
          entry.endDate,
          isoDayOf(year, month, Math.min(range.timedFrom, dim)),
          isoDayOf(year, month, Math.min(range.timedTo, dim)),
        );
        if (hit) {
          push({
            kind: 'duty-timed',
            name,
            role,
            target: '计时出勤日期',
            period: periodText(hit.start, hit.end),
            message: `【${roleLabel}】${name}：${periodText(hit.start, hit.end)} 与已设置的「计时出勤日期」重叠，会重复计酬`,
          });
        }
      }
    });
  }

  return out;
}
