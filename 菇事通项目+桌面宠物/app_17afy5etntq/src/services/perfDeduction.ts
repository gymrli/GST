/**
 * 绩效考核（扣除 / 处罚）文字识别 —— 2026-10-14 增量
 *
 * 用户需求（4③）：
 *   新增文字识别-绩效考核{扣除、处罚}，支持两种录入模板：
 *     ① `2026/10/14；张三、李四、王五；扣除绩效50元/人`
 *     ② `2026/10/14；张三扣除绩效50元、李四扣除绩效30元、王五扣除绩效20元`
 *   可累积扣除；有累积扣除增量时，把累积情况记录到「任务备忘录」中。
 *
 * 存储（localStorage，user 作用域；登记 isSettings 并加入本地优先合并白名单）：
 *   perf_deduction_records = {
 *     [YYYY-M]: { [姓名]: { total: number, entries: { date, amount }[] } }
 *   }
 *
 * 扣除金额落到总工资核算页「绩效考核扣除（元）」列，从「鹿茸菇合计工资」中减扣。
 */

import { getUserScopedKey } from './userScopedStorage';
import { loadTaskMemos, saveTaskMemos, createTaskMemoId, type ITaskMemo } from './taskMemo';

/** localStorage 键（user 作用域） */
export const PERF_DEDUCTION_KEY = 'perf_deduction_records';

/**
 * 绩效考核类别（2026-12-24 新增）：
 * 与满勤评优 → 绩效考核统一台账的类别保持一致；总工资录入时可选择，满勤评优表里可手动调整。
 */
export type PerfDeductionCategory = 'quality' | 'site' | 'abnormal' | 'history';

export const PERF_DEDUCTION_CATEGORY_LABELS: Record<PerfDeductionCategory, string> = {
  quality: '品质处罚',
  site: '现场处罚',
  abnormal: '异常报备',
  history: '历史记录',
};

/** 类别下拉选项顺序（手动调整用） */
export const PERF_DEDUCTION_CATEGORIES: PerfDeductionCategory[] = [
  'quality',
  'site',
  'abnormal',
  'history',
];

/** 非法值静默归为 undefined（旧数据无字段） */
export function normalizePerfCategory(raw: unknown): PerfDeductionCategory | undefined {
  return raw === 'quality' || raw === 'site' || raw === 'abnormal' || raw === 'history'
    ? raw
    : undefined;
}

/** 单条扣除明细 */
export interface IDeductionEntry {
  /** 发生日期 YYYY-MM-DD */
  date: string;
  /** 金额（元，正数） */
  amount: number;
  /** 事由内容（2026-10-29 新增，可为空；仅用于记录/备忘录展示，不参与工资计算） */
  reason?: string;
  /** 2026-12-21：来源处罚记录 id（基础台账处罚联动生成）；无此字段为历史/手工录入记录 */
  sourceId?: string;
  /** 2026-12-24：类别（品质处罚/现场处罚/异常报备/历史记录；无该字段按历史记录展示） */
  category?: PerfDeductionCategory;
}

/** 某人某月的累积扣除 */
export interface IDeductionPerson {
  /** 累积扣除总额（元） */
  total: number;
  /** 明细 */
  entries: IDeductionEntry[];
  /** 2026-12-24：旧版「无明细仅合计」记录手动调整的类别 */
  category?: PerfDeductionCategory;
}

/** 扣除记录表：{ [YYYY-M]: { [姓名]: IDeductionPerson } } */
export type PerfDeductionStore = Record<string, Record<string, IDeductionPerson>>;

/** 一行解析结果 */
export interface IParsedDeductionLine {
  /** 原始文本 */
  raw: string;
  /** 日期 YYYY-MM-DD */
  date: string;
  /** 月份键 YYYY-M（与人工列 monthKey 口径一致） */
  monthKey: string;
  /** 该行解析出的 姓名 → 金额 */
  items: Array<{ name: string; amount: number }>;
  /** 事由内容（2026-10-29 新增）：表单录入时整批共用；文字识别为空 */
  reason?: string;
  /** 类别（2026-12-24 新增）：表单录入时整批共用 */
  category?: PerfDeductionCategory;
  /** 解析失败原因（有值时该行不参与应用） */
  error?: string;
}

// ==================== 存储读写 ====================

function n(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 加载扣除记录（坏数据静默降级） */
export function loadPerfDeductions(): PerfDeductionStore {
  try {
    const raw = localStorage.getItem(getUserScopedKey(PERF_DEDUCTION_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: PerfDeductionStore = {};
    for (const [mk, byName] of Object.entries(parsed as Record<string, unknown>)) {
      if (!byName || typeof byName !== 'object') continue;
      const map: Record<string, IDeductionPerson> = {};
      for (const [name, v] of Object.entries(byName as Record<string, unknown>)) {
        if (!v || typeof v !== 'object') continue;
        const obj = v as Record<string, unknown>;
        const entries: IDeductionEntry[] = [];
        if (Array.isArray(obj.entries)) {
          for (const e of obj.entries) {
            if (!e || typeof e !== 'object') continue;
            const ee = e as Record<string, unknown>;
            const date = typeof ee.date === 'string' ? ee.date : '';
            const amount = n(ee.amount);
            // 2026-10-29：事由内容（历史数据无该字段 → undefined）
            const reason = typeof ee.reason === 'string' && ee.reason.trim() ? ee.reason.trim() : undefined;
            const sourceId = typeof ee.sourceId === 'string' && ee.sourceId.trim() ? ee.sourceId.trim() : undefined;
            const category = normalizePerfCategory(ee.category);
            if (date && amount > 0) {
              entries.push({
                date,
                amount,
                ...(reason ? { reason } : {}),
                ...(sourceId ? { sourceId } : {}),
                ...(category ? { category } : {}),
              });
            }
          }
        }
        let total = n(obj.total);
        if (total <= 0) total = entries.reduce((s, e) => s + e.amount, 0);
        const personCategory = normalizePerfCategory(obj.category);
        map[name] = {
          total: Number(total.toFixed(2)),
          entries,
          ...(personCategory ? { category: personCategory } : {}),
        };
      }
      out[mk] = map;
    }
    return out;
  } catch {
    return {};
  }
}

/** 保存扣除记录 */
export function savePerfDeductions(store: PerfDeductionStore): void {
  try {
    localStorage.setItem(getUserScopedKey(PERF_DEDUCTION_KEY), JSON.stringify(store));
  } catch { /* ignore */ }
}

/** 取某人某月累积扣除额（元；缺失归 0） */
export function getPerfDeduction(store: PerfDeductionStore, monthKey: string, name: string): number {
  const v = store[monthKey]?.[name]?.total;
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

// ==================== 模板解析 ====================

/** 日期匹配：2026/10/14、2026-10-14、2026年10月14日 */
const DATE_RE = /(\d{4})\s*[\/\-年]\s*(\d{1,2})\s*[\/\-月]\s*(\d{1,2})\s*日?/;

/** 金额匹配：扣除绩效 50 元 */
const AMOUNT_RE = /(?:扣除|扣)\s*绩效\s*([0-9]+(?:\.[0-9]+)?)\s*元/;

/** 事由匹配（2026-10-29）：事由：xxx / 原因：xxx（到行尾或「；」为止） */
const REASON_RE = /(?:事由|原因)\s*[:：]\s*([^；;\n]+)/;

/** 姓名合法性：只含中文/字母/·，且不含规则关键词 */
function isNameToken(s: string): boolean {
  const t = s.trim();
  if (!t || t.length > 12) return false;
  if (/元|绩效|扣除|处罚|\/|人/.test(t)) return false;
  return /^[\u4e00-\u9fa5A-Za-z·]+$/.test(t);
}

/** 单行解析 */
export function parseDeductionLine(line: string): IParsedDeductionLine | null {
  const raw = line.trim();
  if (!raw) return null;

  const dm = DATE_RE.exec(raw);
  if (!dm) {
    return {
      raw,
      date: '',
      monthKey: '',
      items: [],
      error: '未识别到日期（格式如 2026/10/14）',
    };
  }
  const y = Number(dm[1]);
  const mo = Number(dm[2]);
  const d = Number(dm[3]);
  if (!(mo >= 1 && mo <= 12) || !(d >= 1 && d <= 31)) {
    return { raw, date: '', monthKey: '', items: [], error: '日期非法' };
  }
  const date = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const monthKey = `${y}-${mo}`;

  // 去掉日期后的正文
  const rawBody = raw.replace(dm[0], ' ');
  // 2026-10-29：若行内写了「事由：xxx」，抽出后从正文剔除（避免干扰姓名识别）
  const rm = REASON_RE.exec(rawBody);
  const reason = rm ? rm[1].trim() : '';
  const body = rm ? rawBody.replace(rm[0], ' ') : rawBody;
  // 统一分隔符后拆分片段
  const parts = body
    .split(/[、,，;；\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const items: Array<{ name: string; amount: number }> = [];
  let buffer: string[] = [];
  let perPerson = 0;

  for (const part of parts) {
    const am = AMOUNT_RE.exec(part);
    if (am) {
      const amount = Number(am[1]);
      if (!(amount > 0)) continue;
      const head = part.slice(0, am.index).replace(/[、,，;；\s]+$/, '').trim();
      const perPersonStyle = /元\s*\/\s*人/.test(part);
      if (perPersonStyle) {
        perPerson = amount;
        continue;
      }
      if (head && isNameToken(head)) {
        for (const b of buffer) items.push({ name: b, amount });
        buffer = [];
        items.push({ name: head, amount });
      } else if (buffer.length > 0) {
        for (const b of buffer) items.push({ name: b, amount });
        buffer = [];
      } else {
        perPerson = perPerson || amount;
      }
    } else if (isNameToken(part)) {
      buffer.push(part);
    }
  }
  if (buffer.length > 0 && perPerson > 0) {
    for (const b of buffer) items.push({ name: b, amount: perPerson });
    buffer = [];
  }

  if (items.length === 0) {
    return { raw, date, monthKey, items: [], error: '未识别到「姓名 + 扣除绩效金额」' };
  }
  return { raw, date, monthKey, items, ...(reason ? { reason } : {}) };
}

/** 多行文本解析（换行分隔，忽略空行与无法解析的行） */
export function parseDeductionText(text: string): IParsedDeductionLine[] {
  return text
    .split(/\r?\n/)
    .map((l) => parseDeductionLine(l))
    .filter((x): x is IParsedDeductionLine => x !== null);
}

// ==================== 表单录入（2026-10-17 新增） ====================

/** YYYY-MM-DD 是否合法（含 2 月/大小月判断） */
export function isValidIsoDate(date: string): boolean {
  const t = (date || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!(mo >= 1 && mo <= 12) || !(d >= 1 && d <= 31)) return false;
  // 用 Date 回读做月份天数校验（UTC 避免时区偏移）
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** YYYY-MM-DD → 月份键 YYYY-M（与人工列 monthKey 口径一致）；非法返回 '' */
export function dateToMonthKey(date: string): string {
  const t = (date || '').trim();
  if (!isValidIsoDate(t)) return '';
  const [y, mo] = t.split('-');
  return `${Number(y)}-${Number(mo)}`;
}

/** 表单录入的一行（人员 + 金额） */
export interface IManualDeductionRow {
  name: string;
  amount: number;
}

/**
 * 模糊搜索人员姓名（双向包含，与总工资核算页姓名筛选口径一致）。
 * query 为空返回空数组（不弹建议，避免一次渲染几百条）。
 */
export function matchNameSuggestions(names: string[], query: string, limit = 8): string[] {
  const q = (query || '').trim();
  if (!q) return [];
  const seen = new Set<string>();
  const hit: string[] = [];
  for (const raw of names) {
    const n = (raw || '').trim();
    if (!n || seen.has(n)) continue;
    if (n.includes(q) || q.includes(n)) {
      seen.add(n);
      hit.push(n);
      if (hit.length >= limit) break;
    }
  }
  return hit;
}

/**
 * 表单录入 → 解析行（纯函数）
 *
 * 口径：选 1~N 个日期 + 一批「姓名 + 金额」，则**每个日期各生成一条明细**，
 * 即 M 个日期 × N 个人 = M×N 条扣款（同一金额在每个日期各扣一次）。
 * 每个日期一行（IParsedDeductionLine），可直接交给 applyParsedDeductions 累积。
 *
 * reason（2026-10-29 新增）：本批事由内容，整批共用，写入每条明细并同步到任务备忘录。
 *
 * 容错：非法日期忽略；非法/空白姓名忽略；金额≤0 忽略；同名重复行按金额求和。
 * 全空时返回 []（调用方据此禁用「确认」）。
 */
export function buildManualDeductionLines(
  dates: string[],
  rows: IManualDeductionRow[],
  reason?: string,
  category?: PerfDeductionCategory,
): IParsedDeductionLine[] {
  // 日期去重 + 校验
  const cleanDates: string[] = [];
  for (const d of dates) {
    const t = (d || '').trim();
    if (!isValidIsoDate(t) || cleanDates.includes(t)) continue;
    cleanDates.push(t);
  }

  // 人员去重 + 汇总金额
  const amountByName = new Map<string, number>();
  for (const r of rows) {
    const name = (r?.name || '').trim();
    const amount = typeof r?.amount === 'number' && Number.isFinite(r.amount) ? r.amount : 0;
    if (!name || !(amount > 0)) continue;
    amountByName.set(name, Number(((amountByName.get(name) ?? 0) + amount).toFixed(2)));
  }

  if (cleanDates.length === 0 || amountByName.size === 0) return [];

  const items = Array.from(amountByName.entries()).map(([name, amount]) => ({ name, amount }));
  const cleanReason = (reason || '').trim();
  const rawBody = [
    items.map((it) => `${it.name}扣除绩效${it.amount}元`).join('、'),
    cleanReason ? `；事由：${cleanReason}` : '',
  ].join('');

  return cleanDates
    .sort()
    .map((date) => ({
      raw: `${date}；${rawBody}`,
      date,
      monthKey: dateToMonthKey(date),
      items: items.map((it) => ({ ...it })),
      ...(cleanReason ? { reason: cleanReason } : {}),
      ...(category ? { category } : {}),
    }));
}

/** 表单录入预览汇总：合计金额 / 明细条数（M 天 × N 人） */
export function summarizeManualDeductions(
  dates: string[],
  rows: IManualDeductionRow[],
): { personCount: number; dayCount: number; entryCount: number; totalAmount: number } {
  const lines = buildManualDeductionLines(dates, rows);
  const names = new Set<string>();
  let totalAmount = 0;
  for (const l of lines) {
    for (const it of l.items) {
      names.add(it.name);
      totalAmount += it.amount;
    }
  }
  return {
    personCount: names.size,
    dayCount: lines.length,
    entryCount: lines.reduce((s, l) => s + l.items.length, 0),
    totalAmount: Number(totalAmount.toFixed(2)),
  };
}

// ==================== 应用（累积） ====================

export interface IDeductionDelta {
  monthKey: string;
  name: string;
  /** 本次新增金额 */
  delta: number;
  /** 累积总额 */
  total: number;
  /** 该月该人累积明细（含本次，按录入顺序；2026-10-29 用于备忘录展示日期 + 事由） */
  entries: IDeductionEntry[];
}

export interface IApplyDeductionResult {
  store: PerfDeductionStore;
  /** 有增量的（月, 姓名）列表 */
  deltas: IDeductionDelta[];
  /** 应用的行数 */
  appliedLines: number;
  /** 受影响的（月, 姓名）条目数 */
  touchedCount: number;
}

/**
 * 把解析结果累加到扣除记录（纯函数，返回新 store）。
 * 同一天同一人重复录入会重复累加（与「累积扣除」语义一致，用户可自行核对明细）。
 */
export function applyParsedDeductions(
  store: PerfDeductionStore,
  lines: IParsedDeductionLine[],
): IApplyDeductionResult {
  const next: PerfDeductionStore = {};
  for (const [mk, byName] of Object.entries(store)) {
    next[mk] = {};
    for (const [name, p] of Object.entries(byName)) {
      next[mk][name] = { total: p.total, entries: [...p.entries] };
    }
  }

  const deltaAcc = new Map<string, number>(); // `${monthKey}\u0001${name}` → delta
  let appliedLines = 0;

  for (const line of lines) {
    if (line.error || !line.monthKey || line.items.length === 0) continue;
    appliedLines += 1;
    const reason = (line.reason || '').trim();
    for (const it of line.items) {
      const name = it.name.trim();
      if (!name || !(it.amount > 0)) continue;
      const byName = next[line.monthKey] || {};
      const cur = byName[name] || { total: 0, entries: [] };
      // 2026-10-29：明细落事由内容（空则不写字段，保持旧数据结构）；2026-12-24 同步落类别
      const lineCategory = normalizePerfCategory(line.category);
      cur.entries = [...cur.entries, {
        date: line.date,
        amount: it.amount,
        ...(reason ? { reason } : {}),
        ...(lineCategory ? { category: lineCategory } : {}),
      }];
      cur.total = Number((cur.total + it.amount).toFixed(2));
      byName[name] = cur;
      next[line.monthKey] = byName;
      const key = `${line.monthKey}\u0001${name}`;
      deltaAcc.set(key, Number(((deltaAcc.get(key) ?? 0) + it.amount).toFixed(2)));
    }
  }

  const deltas: IDeductionDelta[] = [];
  for (const [key, delta] of deltaAcc) {
    const [monthKey, name] = key.split('\u0001');
    const person = next[monthKey]?.[name];
    deltas.push({
      monthKey,
      name,
      delta,
      total: person?.total ?? delta,
      entries: (person?.entries ?? []).map((e) => ({ ...e })),
    });
  }
  deltas.sort((a, b) => (a.monthKey === b.monthKey ? a.name.localeCompare(b.name, 'zh') : a.monthKey.localeCompare(b.monthKey)));

  return { store: next, deltas, appliedLines, touchedCount: deltas.length };
}

// ==================== 基础台账处罚联动（2026-12-21） ====================

function clonePerfStore(store: PerfDeductionStore): PerfDeductionStore {
  const next: PerfDeductionStore = {};
  for (const [mk, byName] of Object.entries(store)) {
    next[mk] = {};
    for (const [name, p] of Object.entries(byName)) {
      next[mk][name] = { total: p.total, entries: [...p.entries] };
    }
  }
  return next;
}

/**
 * 基础台账录入带金额的处罚记录时，同步写入一条绩效考核扣除明细（带 sourceId 便于删除时回退）。
 * 返回新的 store（不修改入参）。
 */
export function applyLedgerPenaltyDeduction(
  store: PerfDeductionStore,
  params: { penaltyId: string; date: string; name: string; amount: number; reason?: string; category?: PerfDeductionCategory },
): PerfDeductionStore {
  const name = (params.name || '').trim();
  const amount = Number.isFinite(params.amount) ? Number(params.amount) : 0;
  const monthKey = dateToMonthKey(params.date);
  if (!name || !(amount > 0) || !monthKey) return store;
  const next = clonePerfStore(store);
  const byName = next[monthKey] || {};
  const cur = byName[name] || { total: 0, entries: [] };
  const reason = (params.reason || '').trim();
  const category = normalizePerfCategory(params.category);
  cur.entries = [
    ...cur.entries,
    {
      date: params.date,
      amount: Number(amount.toFixed(2)),
      ...(reason ? { reason } : {}),
      ...(category ? { category } : {}),
      sourceId: params.penaltyId,
    },
  ];
  cur.total = Number((cur.total + amount).toFixed(2));
  byName[name] = cur;
  next[monthKey] = byName;
  return next;
}

/**
 * 删除基础台账处罚记录时，移除其联动生成的绩效考核扣除明细并重算该人该月合计。
 * 没有剩余明细且合计为 0 的人员整条移除。返回新的 store（不修改入参）。
 */
export function removeLedgerPenaltyDeduction(store: PerfDeductionStore, penaltyId: string): PerfDeductionStore {
  if (!penaltyId) return store;
  const next = clonePerfStore(store);
  let changed = false;
  for (const [mk, byName] of Object.entries(next)) {
    for (const [name, p] of Object.entries(byName)) {
      if (!p.entries.some((e) => e.sourceId === penaltyId)) continue;
      changed = true;
      const remaining = p.entries.filter((e) => e.sourceId !== penaltyId);
      if (remaining.length === 0) {
        delete byName[name];
        continue;
      }
      const total = remaining.reduce((s, e) => s + e.amount, 0);
      byName[name] = { total: Number(total.toFixed(2)), entries: remaining };
    }
    if (Object.keys(byName).length === 0) delete next[mk];
  }
  return changed ? next : store;
}

// ==================== 历史记录修改（2026-12-22 防误录） ====================

/** 历史记录定位：monthKey + 姓名 + 明细下标（null 表示旧版「无明细仅合计」整条） */
export interface IEditDeductionTarget {
  monthKey: string;
  name: string;
  entryIndex: number | null;
}

/** 修改内容（姓名/日期/金额/原因/类别） */
export interface IEditDeductionPatch {
  name: string;
  date: string;
  amount: number;
  reason?: string;
  /** 2026-12-24：类别（不传则保留原类别） */
  category?: PerfDeductionCategory;
}

/** 受影响的（月份 + 姓名）快照，用于同步任务备忘录 */
export interface IDeductionPersonSnapshot {
  monthKey: string;
  name: string;
  total: number;
  entries: IDeductionEntry[];
}

export interface IUpdateDeductionResult {
  ok: boolean;
  error?: string;
  store: PerfDeductionStore;
  affected: IDeductionPersonSnapshot[];
}

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function snapshotOf(store: PerfDeductionStore, monthKey: string, name: string): IDeductionPersonSnapshot | null {
  const p = store[monthKey]?.[name];
  if (!p) return null;
  return {
    monthKey,
    name,
    total: p.total,
    entries: p.entries.map((e) => ({ ...e })),
  };
}

/**
 * 修改一条历史绩效考核扣除记录（纯函数，返回新 store）。
 *
 * 口径：
 * - 同人同月：原位置替换明细并重算合计；
 * - 改名 / 跨月：从原位置移除，追加到目标月份目标人员，并保留原 sourceId（基础台账联动关系）；
 * - 旧版「无明细仅合计」记录：整条移除并按新内容生成一条带日期的明细；
 * - 移除后人员无剩余明细则删除该人，月份为空则删除该月，避免空壳。
 */
export function updatePerfDeductionEntry(
  store: PerfDeductionStore,
  target: IEditDeductionTarget,
  patch: IEditDeductionPatch,
): IUpdateDeductionResult {
  const fail = (error: string): IUpdateDeductionResult => ({ ok: false, error, store, affected: [] });
  const newName = (patch.name || '').trim();
  if (!newName) return fail('请输入姓名');
  if (!isValidIsoDate(patch.date || '')) return fail('请选择有效的考核时间');
  const amount = Number.isFinite(patch.amount) ? round2(patch.amount) : 0;
  if (!(amount > 0)) return fail('请输入大于 0 的考核金额');

  const next = clonePerfStore(store);
  const srcMonth = next[target.monthKey];
  const srcPerson = srcMonth?.[target.name];
  if (!srcMonth || !srcPerson) return fail('未找到该条历史记录，请刷新后重试');

  const oldKey = { monthKey: target.monthKey, name: target.name };
  let sourceId: string | undefined;
  /** 原类别：编辑时未传新类别则沿用（明细类别，或旧版汇总记录人员上的类别） */
  let originalCategory: PerfDeductionCategory | undefined = srcPerson.category;

  if (target.entryIndex === null) {
    // 旧版汇总记录：只有 total 没有 entries
    if (srcPerson.entries.length > 0) return fail('该记录已有明细，请重新选择');
    delete srcMonth[target.name];
    if (Object.keys(srcMonth).length === 0) delete next[target.monthKey];
  } else {
    const idx = target.entryIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= srcPerson.entries.length) {
      return fail('未找到该条历史明细，请刷新后重试');
    }
    sourceId = srcPerson.entries[idx].sourceId;
    originalCategory = normalizePerfCategory(srcPerson.entries[idx].category);
    const remaining = srcPerson.entries.filter((_, i) => i !== idx);
    if (remaining.length === 0) {
      delete srcMonth[target.name];
      if (Object.keys(srcMonth).length === 0) delete next[target.monthKey];
    } else {
      srcPerson.entries = remaining;
      srcPerson.total = round2(remaining.reduce((s, e) => s + e.amount, 0));
    }
  }

  const newMonthKey = dateToMonthKey(patch.date);
  if (!newMonthKey) return fail('请选择有效的考核时间');

  const reason = (patch.reason || '').trim();
  const category = normalizePerfCategory(patch.category) ?? originalCategory;
  const newEntry: IDeductionEntry = {
    date: patch.date.trim(),
    amount,
    ...(reason ? { reason } : {}),
    ...(sourceId ? { sourceId } : {}),
    ...(category ? { category } : {}),
  };

  const targetByMonth = next[newMonthKey] || {};
  const existing = targetByMonth[newName];
  const sameBucket = newMonthKey === target.monthKey && newName === target.name;

  let entries: IDeductionEntry[];
  let total: number;
  if (existing) {
    entries = [...existing.entries];
    if (sameBucket && target.entryIndex !== null && target.entryIndex <= entries.length) {
      // 同人同月：插回原位置，保持明细顺序
      entries.splice(target.entryIndex, 0, newEntry);
      total = round2(entries.reduce((s, e) => s + e.amount, 0));
    } else if (sameBucket) {
      entries.push(newEntry);
      total = round2(entries.reduce((s, e) => s + e.amount, 0));
    } else {
      // 改到其他人/其他月：沿用对方原合计（可能含旧版无明细合计），再追加本次
      entries.push(newEntry);
      total = round2(existing.total + amount);
    }
    targetByMonth[newName] = { total, entries };
  } else {
    entries = [newEntry];
    total = amount;
    targetByMonth[newName] = { total, entries };
  }
  next[newMonthKey] = targetByMonth;

  const affected: IDeductionPersonSnapshot[] = [];
  const newSnap = snapshotOf(next, newMonthKey, newName);
  if (newSnap) affected.push(newSnap);
  // 改名/跨月后，原位置若仍有剩余明细，也要同步其合计到备忘录
  if (newMonthKey !== oldKey.monthKey || newName !== oldKey.name) {
    const oldSnap = snapshotOf(next, oldKey.monthKey, oldKey.name);
    if (oldSnap) affected.push(oldSnap);
  }

  return { ok: true, store: next, affected };
}

// ==================== 类别调整（2026-12-24） ====================

/**
 * 手动调整一条绩效考核扣除记录的类别（满勤评优统一台账里下拉调整用）。
 * 只改类别，不动金额/合计；旧版「无明细仅合计」记录写在该人节点的 category 上。
 */
export function updatePerfDeductionCategory(
  store: PerfDeductionStore,
  target: IEditDeductionTarget,
  category: PerfDeductionCategory,
): { ok: boolean; error?: string; store: PerfDeductionStore } {
  const next = clonePerfStore(store);
  for (const byName of Object.values(next)) {
    for (const [name, p] of Object.entries(byName)) {
      byName[name] = { ...p, entries: p.entries.map((e) => ({ ...e })) };
    }
  }
  const person = next[target.monthKey]?.[target.name];
  if (!person) return { ok: false, error: '未找到该条记录，请刷新后重试', store };
  const cat = normalizePerfCategory(category);
  if (!cat) return { ok: false, error: '无效的类别', store };

  if (target.entryIndex === null) {
    if (person.entries.length > 0) return { ok: false, error: '该记录已有明细，请重新选择', store };
    person.category = cat;
    return { ok: true, store: next };
  }
  const idx = target.entryIndex;
  if (!Number.isInteger(idx) || idx < 0 || idx >= person.entries.length) {
    return { ok: false, error: '未找到该条明细，请刷新后重试', store };
  }
  const cur = person.entries[idx];
  person.entries[idx] = { ...cur, category: cat };
  return { ok: true, store: next };
}

/**
 * 按来源处罚记录 id 同步类别（满勤评优里改处罚行类别时，联动生成的扣除明细一并改）。
 * 未命中返回原 store（引用不变）。
 */
export function updatePerfDeductionCategoryBySourceId(
  store: PerfDeductionStore,
  sourceId: string,
  category: PerfDeductionCategory,
): PerfDeductionStore {
  const sid = (sourceId || '').trim();
  const cat = normalizePerfCategory(category);
  if (!sid || !cat) return store;
  let hit = false;
  const next: PerfDeductionStore = {};
  for (const [mk, byName] of Object.entries(store)) {
    next[mk] = {};
    for (const [name, p] of Object.entries(byName)) {
      const entries = p.entries.map((e) => {
        if (e.sourceId !== sid) return { ...e };
        hit = true;
        return { ...e, category: cat };
      });
      next[mk][name] = { ...p, entries };
    }
  }
  return hit ? next : store;
}

// ==================== 备忘录写入 ====================

/** 备忘录内容标题（幂等匹配用） */
export function deductionMemoContent(monthKey: string, name: string): string {
  return `绩效考核累积扣除｜${monthKey}｜${name}`;
}

/** 备忘录里最多列出的明细行数（超出只保留最近的） */
const MEMO_ENTRY_LIMIT = 20;

/**
 * 生成备忘录备注（2026-10-29 新增）：逐条列出「日期 年-月-日 + 事由内容 + 金额」。
 * 同一月多次录入时，本函数按累积明细重建，不会丢失历史日期与事由。
 */
function memoEntryLines(entries: IDeductionEntry[]): string[] {
  const list = Array.isArray(entries) ? entries : [];
  const lines: string[] = [];
  if (list.length > MEMO_ENTRY_LIMIT) {
    lines.push(`（较早 ${list.length - MEMO_ENTRY_LIMIT} 条已省略）`);
  }
  for (const e of list.slice(-MEMO_ENTRY_LIMIT)) {
    const reason = (e.reason || '').trim();
    lines.push(
      reason
        ? `${e.date} 事由：${reason}，扣 ${e.amount.toFixed(2)} 元`
        : `${e.date} 扣 ${e.amount.toFixed(2)} 元`,
    );
  }
  return lines;
}

export function deductionMemoNote(delta: IDeductionDelta): string {
  const lines = memoEntryLines(delta.entries);
  lines.push(`本次新增 ${delta.delta.toFixed(2)} 元，本月累计 ${delta.total.toFixed(2)} 元`);
  return lines.join('\n');
}

/**
 * 历史记录被修改后，把受影响人员的累积明细同步回已有任务备忘录。
 * 只更新已存在的备忘录（不新建、不删除），避免误改/误删用户手工条目。
 */
export function recordEditedDeductionsToMemo(
  affected: IDeductionPersonSnapshot[],
): { updated: number } {
  if (!affected || affected.length === 0) return { updated: 0 };
  const list = loadTaskMemos();
  let updated = 0;
  for (const a of affected) {
    const content = deductionMemoContent(a.monthKey, a.name);
    const idx = list.findIndex((m) => m.content === content);
    if (idx < 0) continue;
    const lines = memoEntryLines(a.entries);
    lines.push(`记录已修改，本月累计 ${a.total.toFixed(2)} 元`);
    list[idx] = { ...list[idx], note: lines.join('\n') };
    updated += 1;
  }
  if (updated > 0) saveTaskMemos(list);
  return { updated };
}

/**
 * 把累积扣除增量写入任务备忘录（幂等：同月同人更新既有条目，不重复新建）。
 * 备注包含每条明细的**日期（YYYY-MM-DD）与事由内容**。
 * 返回「新建 / 更新」条数。
 */
export function recordDeductionDeltasToMemo(deltas: IDeductionDelta[]): { created: number; updated: number } {
  if (deltas.length === 0) return { created: 0, updated: 0 };
  const list = loadTaskMemos();
  let created = 0;
  let updated = 0;

  for (const d of deltas) {
    const content = deductionMemoContent(d.monthKey, d.name);
    const note = deductionMemoNote(d);
    const idx = list.findIndex((m) => m.content === content);
    if (idx >= 0) {
      const prev = list[idx];
      list[idx] = { ...prev, note, done: false, doneAt: undefined };
      updated += 1;
    } else {
      const memo: ITaskMemo = {
        id: createTaskMemoId(),
        content,
        dueDate: '',
        owner: '',
        priority: 'normal',
        note,
        done: false,
        createdAt: new Date().toISOString(),
      };
      list.push(memo);
      created += 1;
    }
  }

  saveTaskMemos(list);
  return { created, updated };
}
