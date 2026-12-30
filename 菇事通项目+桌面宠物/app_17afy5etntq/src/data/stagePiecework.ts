/**
 * 阶段计件数据模型
 */

import { getUserScopedKey } from '@/services/userScopedStorage';
import {
  compactLegacyPlainValue,
  readJsonValue,
  writeCompressedJson,
} from '@/services/localJsonStorage';
import {
  findPhase3GroupForRecord,
  isPhase3GroupExcludedFromLeaderAvg,
  isPhase3GroupExcludedFromPieceWage,
  loadPhase3Groups,
  savePhase3Groups,
  type IPhase3Group,
} from '@/data/stagePhase3Groups';

/**
 * 计件单位
 * 2026-09-20 迭代（R0）：新增「架、箱」。
 * 2026-10-19 迭代：新增「件」——鲜菇采收页「鲜菇包装（件）」共享产量专用，
 *   与 袋/框 之间不定义换算（convertQuantity 原值透传）。
 * 注意：「架、箱、件」与 袋/框 之间不定义换算关系（本期无业务换算依据，Q8 决策），
 * convertQuantity 对其按原值透传（无定义换算直接返回原值，天然满足）；
 * 架/箱记录参与工资求和，但永不混入任何「袋数」口径统计。
 */
/** 内置计件单位（R0：袋/框/吨/kg/计时/架/箱/件） */
export type BuiltinPieceworkUnit = '袋' | '框' | '吨' | 'kg' | '计时' | '架' | '箱' | '件';

/**
 * 计件单位（2026-12-03：支持自定义单位名）
 *
 * `(string & {})` 的写法：既保留内置单位的字面量补全，又允许任意自定义字符串，
 * 避免整个类型退化成裸 `string`（那样所有地方都会失去提示与拼写检查）。
 *
 * 自定义单位口径：
 *   - 与任何单位之间**不做换算**（`convertQuantity` 原值透传，等价于 件/架/箱）；
 *   - 数量允许小数（不套用「袋/件」的整数校验，避免把「斤 / 桶」这类的小数抹掉）。
 */
export type PieceworkUnit = BuiltinPieceworkUnit | (string & {});

/** 袋与框的换算比：1 框 = 12 袋 */
export const BAGS_PER_BASKET = 12;

/**
 * 将产量从 fromUnit 换算为 toUnit
 * 仅支持 袋↔框 之间的换算（1 框 = 12 袋），其余单位间无换算直接返回原值
 */
export function convertQuantity(
  quantity: number,
  fromUnit: PieceworkUnit,
  toUnit: PieceworkUnit,
): number {
  if (fromUnit === toUnit) return quantity;
  if (fromUnit === '袋' && toUnit === '框') return quantity / BAGS_PER_BASKET;
  if (fromUnit === '框' && toUnit === '袋') return quantity * BAGS_PER_BASKET;
  // 其余单位间无定义换算
  return quantity;
}

/**
 * 金额四舍五入到「分」（2026-11-12）
 *
 * 与 `Number(v.toFixed(2))` 不同，先补偿浮点误差再取整，
 * 避免 1.005 → 1.00 这类经典偏差（0.1+0.2 之类的二进制误差）。
 */
export function roundMoney2(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/**
 * 产量均分（2026-11-12，与金额分摊同源）
 *
 * - 整数单位（袋/架/箱/件）：商向下取整，余数按整数摊到前几行，合计**严格等于** total；
 * - 小数单位（吨/kg 等）：按「分」均分，余额摊到前几行，合计精确到 0.01。
 *
 * 目的：替代 `Number((total/n).toFixed(2))`。后者对整数单位会产出 128.45 件
 * 这种不可能的产量，且 n 行合计与 total 存在 n×0.005 的漂移。
 */
export function splitQuantityEvenly(total: number, count: number, integerUnit: boolean): number[] {
  if (count <= 0) return [];
  const safeTotal = Number.isFinite(total) && total > 0 ? total : 0;
  if (integerUnit) {
    const totalInt = Math.round(safeTotal);
    const base = Math.floor(totalInt / count);
    const remainder = totalInt - base * count;
    return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
  }
  const totalCents = Math.round(safeTotal * 100);
  const baseCents = Math.floor(totalCents / count);
  const remainderCents = totalCents - baseCents * count;
  return Array.from({ length: count }, (_, i) => (baseCents + (i < remainderCents ? 1 : 0)) / 100);
}

/**
 * 小组产量 · 「提前下班」两批次均分（2026-11-14）
 *
 * 与后段「鲜菇采收」的批次一 / 批次二模型完全同构，避免两处口径漂移：
 *  - 批次一（下班前）`primary`   → 组内**非调休**人员全员均分（提前下班的人照拿）；
 *  - 批次二（下班后）`secondary` → 只分给**未提前下班**的人（M 人）。
 *    个人产量 = 批一 ÷ N + (未提前下班 ? 批二 ÷ M : 0)
 *
 * 老数据（无 secondary / 无 earlyLeave）→ 个人产量 = 组产量 ÷ N，行为与升级前完全一致（零迁移）。
 * 全部人都被标记提前下班（M = 0）时，批次二回落到按 N 人分摊，
 * 避免「已录入的下班后产量无人可拿、工资静默蒸发」。
 *
 * @param rows 组内**同一小组同一岗位**的行（调用方按 seq 升序传入，余数摊给前几行）
 */
export function splitGroupYieldTwoBatch(params: {
  primary: number;
  secondary?: number;
  rows: ReadonlyArray<{ id: string; isOnLeave?: boolean; earlyLeave?: boolean }>;
  integerUnit: boolean;
  /**
   * 2026-12-24：等额小数均分（自定义计件区，如烘干包装计件）。
   * true 时不再做「整数商+余数」或「按分取整」，每人产量 = 组产量 ÷ 人数（保留 2 位小数展示），
   * 与鲜菇采收计件小组口径一致；未取整产量通过 rawQtyById 返回，供工资按未取整值计算。
   */
  evenDecimal?: boolean;
}): {
  qtyById: Map<string, number>;
  /** 未取整的个人产量（工资计算用；evenDecimal=false 时与 qtyById 相同） */
  rawQtyById: Map<string, number>;
  /** 非调休人数 N（批次一的分母） */
  presentCount: number;
  /** 未提前下班人数 M（批次二的分母；全组都提前下班时回落为 N） */
  stayCount: number;
  /** 提前下班人数 */
  earlyLeaveCount: number;
} {
  const { primary, secondary, rows, integerUnit, evenDecimal } = params;
  const qtyById = new Map<string, number>();
  const rawQtyById = new Map<string, number>();
  const present = rows.filter(r => !r.isOnLeave);
  const N = present.length;
  if (N === 0) {
    return { qtyById, rawQtyById, presentCount: 0, stayCount: 0, earlyLeaveCount: 0 };
  }
  const stay = present.filter(r => !r.earlyLeave);
  const earlyLeaveCount = N - stay.length;
  const pTotal = Number.isFinite(primary) && primary > 0 ? primary : 0;
  const secTotal = Number(secondary) > 0 ? Number(secondary) : 0;
  // M = 0（全员提前下班）→ 回落为 N，见函数注释
  const noStay = stay.length === 0;
  const denom = noStay ? N : stay.length;
  if (evenDecimal) {
    present.forEach(r => {
      let raw = pTotal / N;
      if (secTotal > 0 && (noStay || !r.earlyLeave)) raw += secTotal / denom;
      rawQtyById.set(r.id, raw);
      qtyById.set(r.id, Number(raw.toFixed(2)));
    });
    return { qtyById, rawQtyById, presentCount: N, stayCount: stay.length, earlyLeaveCount };
  }
  const primarySplits = splitQuantityEvenly(primary || 0, N, integerUnit);
  const secondarySplits = splitQuantityEvenly(secTotal, denom, integerUnit);
  present.forEach((r, i) => {
    let qty = primarySplits[i] ?? 0;
    if (secTotal > 0 && (noStay || !r.earlyLeave)) {
      // 未提前下班：批次二按「留在岗位的人」的顺序取自己的一份（全员早退时按原顺序）
      const idx = noStay ? i : stay.indexOf(r);
      qty += secondarySplits[idx] ?? 0;
    }
    const rounded = Number(qty.toFixed(2));
    qtyById.set(r.id, rounded);
    rawQtyById.set(r.id, rounded);
  });
  return { qtyById, rawQtyById, presentCount: N, stayCount: stay.length, earlyLeaveCount };
}

/**
 * 金额按分守恒分摊（2026-11-12 核心修复）
 *
 * 背景：原实现每行独立 `toFixed(2)`，而「个人产量」本身也先被 `toFixed(2)`，
 * 于是手算 `组产量 × 单价` 与系统 Σ各行工资 之间会出现 `人数 × 0.005 × 单价` 的尾差
 * （单价 8 元、11 人时单日可达 0.44 元，按月累加即 1~3 元）。
 *
 * 现口径：同一核算组（`key` 相同）先求**未取整**金额之和，四舍五入到分得到组总额，
 * 再按各行金额权重用「最大余数法」拆分到分，保证：
 *   Σ 各成员金额 === round2(Σ raw)，与手算「总量 × 单价」逐分一致。
 * 每行与理论值的偏差 ≤ 0.01 元；`key === null` 的行不参与分摊，单独取整。
 */
export function allocateWageCents<T extends { id: string }>(
  entries: ReadonlyArray<{ row: T; key: string | null; raw: number }>,
): Map<string, number> {
  const out = new Map<string, number>();
  const groups = new Map<string, Array<{ id: string; raw: number; idx: number }>>();
  entries.forEach((e, idx) => {
    const raw = Number.isFinite(e.raw) ? e.raw : 0;
    if (e.key === null) {
      out.set(e.row.id, roundMoney2(raw));
      return;
    }
    const arr = groups.get(e.key);
    if (arr) arr.push({ id: e.row.id, raw, idx });
    else groups.set(e.key, [{ id: e.row.id, raw, idx }]);
  });

  for (const arr of groups.values()) {
    const sumRaw = arr.reduce((s, x) => s + x.raw, 0);
    const totalCents = Math.round(sumRaw * 100);
    const weights = arr.map(x => Math.abs(x.raw));
    const weightSum = weights.reduce((a, b) => a + b, 0);
    let assigned = 0;
    const parts = arr.map((x, i) => {
      const exact = weightSum > 0
        ? (totalCents * weights[i]) / weightSum
        : totalCents / arr.length;
      const base = Math.floor(exact);
      assigned += base;
      return { id: x.id, idx: x.idx, cents: base, frac: exact - base };
    });
    // 最大余数法：余额（0 ≤ remainder < 行数）分给小数部分最大的行，并列按原始顺序
    let remainder = totalCents - assigned;
    if (remainder > 0) {
      parts.sort((a, b) => (b.frac - a.frac) || (a.idx - b.idx));
      for (let i = 0; i < remainder; i += 1) parts[i % parts.length].cents += 1;
    }
    for (const p of parts) out.set(p.id, p.cents / 100);
  }
  return out;
}

/** 阶段计件标识 */
/**
 * 2026-11-12：开放自定义分区 —— 除 6 个内置分区外，允许用户新增自定义分区
 * （key 形如 `custom_<timestamp>`，见 ICustomStageZone / loadCustomStageZones）。
 * 用 `(string & {})` 保留内置 key 的自动补全，同时允许任意字符串 key。
 */
export type StageKey =
  | 'phase1'
  | 'phase2'
  | 'phase3'
  | 'harvest'
  | 'drying'
  | 'freshPack'
  | (string & {});

/** 阶段配置 */
export interface IStagePieceworkConfig {
  key: StageKey;
  label: string;
  /** 所属分段：前段/后段 */
  section: 'front' | 'back';
}

/** 阶段列表 */
export const STAGE_PIECEWORK_CONFIGS: IStagePieceworkConfig[] = [
  { key: 'phase1', label: '第一阶段计件', section: 'front' },
  { key: 'phase2', label: '第二阶段计件', section: 'front' },
  { key: 'phase3', label: '第三阶段计件', section: 'front' },
  { key: 'harvest', label: '鲜菇采收计件', section: 'back' },
  { key: 'drying', label: '烘干包装计件', section: 'back' },
  { key: 'freshPack', label: '鲜菇包装计件', section: 'back' },
];

// ============================================================
// 自定义分区计件（2026-11-12 新增）
//
// 需求：在 6 个内置分区之外，允许用户新增「自定义分区」并选择计算方式：
//   - 单人模式：按岗位默认人员逐人生成行，个人工资 = 产量 × 单价；
//   - 小组模式：按默认小组的组员生成行（挂 groupId），小组产量均摊、单价共享，
//     个人工资 = 产量 ÷ 小组人数 × 单价（与第三阶段搔菌小组同构）。
// 岗位设置（岗位名称/计件绩效/共享单价/计件单位/班组长平均/个人工资是否计入）
// 复用「岗位/单价设置」既有列，对自定义分区照常生效。
//
// 存储（user 作用域，随备份/云端同步）：
//   - 分区定义：`stage_custom_zones`（ICustomStageZone[]）
//   - 小组模式的组员配置：`stage_zone_groups`（Record<zoneKey, IPhase3Group[]>）
//   - 单价配置复用 `stage_position_prices`（按分区 key 存，天然支持自定义 key）
// ============================================================

/** 自定义分区定义 */
export interface ICustomStageZone {
  /** 唯一标识（`custom_<毫秒时间戳>`） */
  key: string;
  /** 分区名称（显示名，可在「分区名称自定义」中再改名） */
  label: string;
  /** 归属分段：前段 / 后段 */
  section: 'front' | 'back';
  /** 计算方式：individual=单人模式；group=小组模式 */
  mode: 'individual' | 'group';
  /** 创建时间（显示排序用） */
  createdAt: number;
}

/** 自定义分区 localStorage key（user 作用域） */
export const CUSTOM_STAGE_ZONES_KEY = 'stage_custom_zones';

/** 自定义分区变更事件 */
export const CUSTOM_ZONES_CHANGED_EVENT = 'mogu-custom-stage-zones-changed';

/** 自定义分区 key 前缀 */
export const CUSTOM_ZONE_KEY_PREFIX = 'custom_';

/** 是否自定义分区 key */
export function isCustomStageZoneKey(key: string): boolean {
  return typeof key === 'string' && key.startsWith(CUSTOM_ZONE_KEY_PREFIX);
}

/** 读取自定义分区（坏数据回退空表，绝不抛错） */
export function loadCustomStageZones(): ICustomStageZone[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(CUSTOM_STAGE_ZONES_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: ICustomStageZone[] = [];
    for (const z of parsed) {
      if (!z || typeof z !== 'object') continue;
      const o = z as Record<string, unknown>;
      const key = typeof o.key === 'string' ? o.key : '';
      const label = typeof o.label === 'string' ? o.label.trim() : '';
      const section = o.section === 'back' ? 'back' : 'front';
      const mode = o.mode === 'group' ? 'group' : 'individual';
      if (!key || !label) continue;
      out.push({
        key,
        label,
        section,
        mode,
        createdAt: typeof o.createdAt === 'number' ? o.createdAt : 0,
      });
    }
    return out;
  } catch { return []; }
}

/** 保存自定义分区（空名称项自动过滤；保存后广播变更事件） */
export function saveCustomStageZones(zones: ICustomStageZone[]): void {
  const clean = (Array.isArray(zones) ? zones : []).filter(z =>
    z && isCustomStageZoneKey(z.key) && typeof z.label === 'string' && z.label.trim(),
  );
  try {
    localStorage.setItem(getUserScopedKey(CUSTOM_STAGE_ZONES_KEY), JSON.stringify(clean));
  } catch { /* 存储失败不阻塞 UI */ }
  try {
    window.dispatchEvent(new CustomEvent(CUSTOM_ZONES_CHANGED_EVENT));
  } catch { /* ignore */ }
}

/** 取单个自定义分区定义 */
export function getCustomStageZone(key: StageKey): ICustomStageZone | undefined {
  if (!isCustomStageZoneKey(key)) return undefined;
  return loadCustomStageZones().find(z => z.key === key);
}

/**
 * 全量分区配置：内置 6 个 + 自定义分区。
 * 供页签、岗位设置、月度汇总等遍历点使用（替代直接遍历 STAGE_PIECEWORK_CONFIGS）。
 */
export function getAllStagePieceworkConfigs(): IStagePieceworkConfig[] {
  const custom = loadCustomStageZones().map(z => ({
    key: z.key as StageKey,
    label: z.label,
    section: z.section,
  }));
  return [...STAGE_PIECEWORK_CONFIGS, ...custom];
}

/**
 * 按 key 取分区配置（内置 + 自定义），**永不返回 undefined**。
 *
 * 2026-11-13：内置表裸 find（末尾加非空断言）对自定义分区（custom_*）查不到，
 * 查不到，非空断言只是骗过类型系统，运行期 `cfg.section` 直接抛
 * `Cannot read properties of undefined (reading 'section')` 让整页落进 ErrorBoundary。
 * 所有按 key 取配置的地方一律走本函数，禁止再用内置表裸 find。
 */
export function getStageConfigByKey(key: StageKey): IStagePieceworkConfig {
  const builtin = STAGE_PIECEWORK_CONFIGS.find(c => c.key === key);
  if (builtin) return builtin;
  const zone = getCustomStageZone(key);
  if (zone) return { key: zone.key as StageKey, label: zone.label, section: zone.section };
  // 分区已被删除、页签却还指着它：给个中性兜底，绝不让 UI 崩
  return { key, label: String(key), section: 'front' };
}

/** 该分区是否小组模式（内置第三阶段 + mode='group' 的自定义分区） */
export function isGroupModeStageKey(key: StageKey): boolean {
  if (key === 'phase3') return true;
  return getCustomStageZone(key)?.mode === 'group';
}

// ---------- 小组模式的组员配置（自定义分区复用 IPhase3Group 结构） ----------

/** 自定义分区小组配置 localStorage key（user 作用域）：Record<zoneKey, IPhase3Group[]> */
export const STAGE_ZONE_GROUPS_KEY = 'stage_zone_groups';

/** 规范化小组配置（防脏数据） */
function normalizeZoneGroups(raw: unknown): Record<string, IPhase3Group[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, IPhase3Group[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(v)) continue;
    out[k] = v.filter((g): g is IPhase3Group => {
      if (!g || typeof g !== 'object') return false;
      const o = g as Record<string, unknown>;
      return typeof o.id === 'string' && typeof o.name === 'string';
    });
  }
  return out;
}

/**
 * 读取某分区的组员配置。
 * 第三阶段沿用独立存储 `stage_phase3_scratch_groups`；自定义分区读 `stage_zone_groups`。
 */
export function loadStageZoneGroups(stageKey: StageKey): IPhase3Group[] {
  if (stageKey === 'phase3') {
    // 直接复用第三阶段加载（内部已做坏数据兜底与默认组补齐）
    return loadPhase3Groups();
  }
  try {
    // 2026-12-03：压缩感知读取（裸 JSON.parse 遇到压缩格式会抛错 → 组员配置被当成「没有」）
    const store = normalizeZoneGroups(readJsonValue(getUserScopedKey(STAGE_ZONE_GROUPS_KEY)));
    return store[stageKey] || [];
  } catch { return []; }
}

/** 保存某分区的组员配置（第三阶段仍写原独立存储；自定义分区写合并存储） */
export function saveStageZoneGroups(stageKey: StageKey, groups: IPhase3Group[]): void {
  try {
    if (stageKey === 'phase3') {
      // 交由第三阶段原保存逻辑（含事件广播）
      savePhase3Groups(groups);
      return;
    }
    const key = getUserScopedKey(STAGE_ZONE_GROUPS_KEY);
    const parsed = readJsonValue(key);
    // 2026-12-03：合并存储读不出来时**直接放弃写入**，
    // 否则 `normalizeZoneGroups({})` 会把其它分区的组员配置一并抹掉。
    if (parsed !== null && parsed !== undefined && (typeof parsed !== 'object' || Array.isArray(parsed))) {
      return;
    }
    const store = normalizeZoneGroups(parsed);
    store[stageKey] = groups;
    localStorage.setItem(key, JSON.stringify(store));
  } catch { /* ignore */ }
}

/** 岗位单价设置项 */
export interface IPositionPrice {
  /** 唯一标识 */
  id: string;
  /** 岗位名称 */
  name: string;
  /** 单价（元） */
  price: number;
  /** 计件单位 */
  unit: PieceworkUnit;
  /** 默认人员列表（该岗位的默认出勤人员，录入时可快速填充） */
  defaultWorkers?: string[];
  /**
   * 一岗多人配置人数（2~10），启用「岗位固定单价」核算模式。
   * 单人单价 = price × multiHeadcount ÷ 当日实际出勤人数。
   * 未设置或 <2 表示该岗位未启用一岗多人模式。
   * 适用岗位示例：装袋操作工、接种工、上架机操作工、下架机操作工、烘干包装工。
   */
  multiHeadcount?: number;
  /**
   * 规格（kg/件，2026-10-19 新增；仅鲜菇采收阶段的按件岗位使用）
   *
   * 表示「1 件 = 多少 kg」，用于界面/导出把件数折算成 kg 展示（不参与工资计算）。
   * 例：鲜菇包装 规格 5 → 20 件 ≈ 100kg。
   */
  specKgPerPiece?: number;
  /**
   * 计件绩效（元/人·天，2026-10-21 新增）
   *
   * 整数，默认 0。用于总工资核算「计件绩效（元）」列：
   * 本人当月总出勤天数 × 主岗位（员工档案 position）的计件绩效。
   * 0 表示该岗位不计计件绩效。
   */
  perfBonus?: number;
  /**
   * 不参与「班组长每日平均值工资」计算（2026-10-24 新增）
   *
   * 勾选后：该岗位人员的当日计件工资**不计入**班组长/小组长平均日工资的
   * 分子与分母（即不拉高也不拉低平均值）。
   */
  excludeLeaderAvg?: boolean;
  /**
   * 不参与「本人计件工资」计算（2026-10-24 新增）
   *
   * 勾选后：该岗位人员的计件工资恒为 0（产量、记录照常保存并展示在
   * 数据记录与监测模块），总工资核算「计件工资」不含该岗位金额。
   */
  excludePieceWage?: boolean;
}

/** 某阶段下的岗位单价列表 */
export type StagePositionPrices = Record<StageKey, IPositionPrice[]>;

/**
 * 补齐缺失分区的空岗位数组（2026-11-13）
 *
 * 自定义分区是运行时新增的：`prices` 里可能还没有它的 key。
 * 任何「按分区 key 遍历岗位」的地方（岗位/单价设置弹窗的渲染与保存、
 * 月度总表、成本核算）都必须先过一遍本函数，否则
 * `prices[key].length` / `prices[key].map` 会对 undefined 取值，
 * 直接抛出 "Cannot read properties of undefined (reading 'length')" 让整页进 ErrorBoundary。
 *
 * 纯函数：不修改入参，返回新对象（未提供的 key 补空数组，已有的原样保留）。
 */
export function fillMissingStagePrices(
  prices: StagePositionPrices | null | undefined,
  keys: readonly string[],
): StagePositionPrices {
  const out: StagePositionPrices = { ...(prices || {}) } as StagePositionPrices;
  for (const k of keys) {
    if (!Array.isArray(out[k as StageKey])) out[k as StageKey] = [];
  }
  return out;
}

/** 单条计件记录 */
export interface IStagePieceworkRecord {
  /** 唯一标识 */
  id: string;
  /** 所属阶段 */
  stageKey: StageKey;
  /** 年 */
  year: number;
  /** 月 */
  month: number;
  /** 日 */
  day: number;
  /** 序号（自动生成） */
  seq: number;
  /** 姓名 */
  name: string;
  /** 岗位 */
  position: string;
  /** 产量 */
  quantity: number;
  /** 计件单位 */
  unit: PieceworkUnit;
  /** 当日工资（元）= 产量 * 岗位单价 */
  dailyWage: number;
  /** 是否调休（调休时产量/工资均为 0，并显示调休标识） */
  isOnLeave?: boolean;
  /** 是否顶岗（顶岗人员不占用"当日人员只能出现一次"的唯一约束） */
  isSubstitute?: boolean;
  /**
   * 是否外包（2026-11-14 用户定案：小组/单人计件的「调休」「顶岗」两列换成「外包」）
   *
   * 语义：**工资与产量照常计算**，但本人当日不进「班组长每日平均工资」的分子与分母；
   * 外包行也不参与「同一人同一天只能在一个模块计件」的跨模块重复判定。
   * 旧数据里的 isOnLeave / isSubstitute 保留读取（历史行仍能正确解释），新录入不再产生。
   */
  isOutsourced?: boolean;
  /**
   * 行级单价覆盖（元/岗位单价单位，2026-09-22 需求 1）。
   * 岗位/单价/默认人员设置中的单价为默认单价；单日核算时可在行上修改（仅影响该行工资），
   * 缺省 undefined = 使用岗位配置单价。
   * 不适用：一岗多人岗位（multiHeadcount ≥ 2）——其单价由岗位固定单价模式统一管理。
   */
  unitPrice?: number;
  /**
   * 小组模式 · 所属小组 id（2026-10-25 第三阶段「搔菌操作工」小组模式新增）
   *
   * 与鲜菇采收（IHarvestRecord.groupId）**完全独立**：小组配置存 `stage_phase3_scratch_groups`，
   * 两组互不同步、互不混合计算。
   */
  groupId?: string;
  /**
   * 小组模式 · 组级当日产量（2026-10-25）
   *
   * 组内每行冗余同一份；个人产量 = 组产量 ÷ 组内非调休人数（回写 quantity）。
   * 口径（2026-10-25 定案）：组产量为**人工输入的非负整数**。
   */
  groupYield?: number;
  /**
   * 小组模式 · 批次二（下班后）组级产量（2026-11-14 新增）
   *
   * 语义与鲜菇采收「批次二（下班后）产量」完全同构：只在组内有人**提前下班**时才有值，
   * 只分给**未提前下班**的人；批次一 `groupYield`（下班前）仍按组内非调休人员全员均分，
   * 提前下班的人照拿。
   *  个人产量 = groupYield ÷ N + (未提前下班 ? groupSecondaryYield ÷ M : 0)
   * 缺省 / 0（老数据）→ 个人产量 = groupYield ÷ N，与升级前的算法完全一致（零迁移）。
   */
  groupSecondaryYield?: number;
  /**
   * 小组模式 · 本行是否提前下班（2026-11-14 新增）
   *
   * 与鲜菇采收「岗位 + 提前下班」标记同义：勾选后该员工**仍拿批次一（下班前）均分**，
   * 但不再参与批次二（下班后）组产量的均分；调休行恒不参与（isOnLeave 优先）。
   * 粒度：行（= 人 + 岗位），同一人在不同岗位可分别标记。
   */
  earlyLeave?: boolean;
  /**
   * 小组模式 · 成员标识（2026-12-24 新增，自定义小组分区用）
   *
   * 自定义小组分区（如「烘干包装计件」）按「每人 × 每个启用岗位」各生成一行，
   * 这些行共用同一个 memberId，界面上按人合并成一行显示（与鲜菇采收计件小组一致）。
   * 旧数据没有该字段时按姓名归并；空名行各自独立。
   */
  memberId?: string;
  /**
   * 小组模式 · 组产量是否由人工修正过（2026-11-14 新增）
   *
   * 「上架机操作工」这类岗位的组产量默认取「其他小组当日合计产量」，属于派生值；
   * 用户一旦在卡片上手动改过（`groupYieldManual = true`），此后不再自动跟随其他小组。
   * 缺省 = 未人工修正（派生岗位跟随合计值；非派生岗位无影响）。
   */
  groupYieldManual?: boolean;
  /**
   * 人工产量覆盖（2026-10-25 第三阶段「未分组记录」）
   *
   * 未挂小组的行：产量默认取「每日默认产量」；若人工在行内录入整数，则置 true，
   * 此后重算不再被每日默认产量覆盖（清空/点「恢复默认」后置回 false，重新跟随默认产量）。
   * 小组行不使用该字段（个人产量恒为 组产量 ÷ 组内非调休人数）。
   */
  manualQuantity?: boolean;
  /**
   * 产量录入方式（2026-11-11，仅「元/架」共享产量岗位使用，如移库转运）
   *
   *  - 缺省 / 'shared'：多人共享同一产量，个人产量 = 产量 ÷ 当日该岗位出勤人数（原口径）；
   *  - 'individual'：各人单独录入各自当日产量，工资 = 本人产量 × 单价（不做均分）。
   *
   * 粒度：**日期 + 岗位**（同一天同岗位的全部行共用同一方式，切方式时整组同步）。
   * 组内只要有任意一行带 'individual'，整组按各自产量核算——新增/后补的行自动继承。
   */
  qtyShareMode?: QtyShareMode;
}

/**
 * 产量录入方式（2026-11-11）
 *
 * 仅对「元/架」共享产量岗位（移库转运等）有意义：
 *  - 'shared'：共享产量（默认），个人产量 = 当日总量 ÷ 出勤人数；
 *  - 'individual'：各自产量，每人单独录入，工资 = 本人产量 × 单价。
 */
export type QtyShareMode = 'shared' | 'individual';

/** 产量录入方式的默认值（缺省视为共享） */
export const DEFAULT_QTY_SHARE_MODE: QtyShareMode = 'shared';

/** 生成「日期|岗位」分组键（产量录入方式以 日 + 岗位 为粒度） */
export function makeQtyShareKey(year: number, month: number, day: number, position: string): string {
  return `${year}-${month}-${day}|${position}`;
}

/**
 * 收集以「各自产量」核算的 `日|岗位` 键集合（2026-11-11）
 *
 * 口径：组内任意一行 `qtyShareMode === 'individual'` → 该 日+岗位 整组为各自产量。
 * 工资重算、月度汇总、总工资核算统一走本函数，避免各处判定不一致。
 * @param stageKey 传值时只统计该阶段
 */
export function collectIndividualQtyKeys(
  records: ReadonlyArray<{ stageKey: StageKey; year: number; month: number; day: number; position: string; qtyShareMode?: QtyShareMode }>,
  stageKey?: StageKey,
): Set<string> {
  const keys = new Set<string>();
  for (const r of records) {
    if (r.qtyShareMode !== 'individual') continue;
    if (stageKey && r.stageKey !== stageKey) continue;
    keys.add(makeQtyShareKey(r.year, r.month, r.day, r.position));
  }
  return keys;
}

/**
 * 计算「共享产量 ↔ 各自产量」切换后每行的产量（2026-11-11）
 *
 * 目标：切换方式时**当日工资总额不突变**，避免误操作造成多发/少发。
 *  - 切到「各自产量」：把原共享总量按在岗人数均分，作为每人的初始值（可再逐人修改）；
 *  - 切到「共享产量」：把各人产量求和，作为共享总量同步到每一行。
 *
 * 总量口径由 `from` 决定：共享模式下各行都存同一份总量（取最大值，抗脏数据）；
 * 各自模式下各人产量独立（求和）。
 * `integerUnit`（架/袋/件等整数单位）按「商向下取整 + 余数摊到前几行」均分，
 * 保证合计严格等于原总量，不因四舍五入漂移。
 *
 * @returns 与 rows 等长的产量数组；调休行恒为 0
 */
export function computeQtyShareSwitchQuantities(params: {
  rows: ReadonlyArray<{ isOnLeave?: boolean; quantity: number }>;
  from: QtyShareMode;
  to: QtyShareMode;
  integerUnit?: boolean;
}): number[] {
  const { rows, from, to, integerUnit } = params;
  const active = rows.filter(r => !r.isOnLeave);
  const headcount = active.length;
  const total = from === 'shared'
    ? active.reduce((max, r) => Math.max(max, r.quantity || 0), 0)
    : active.reduce((s, r) => s + (r.quantity || 0), 0);
  if (headcount === 0) return rows.map(() => 0);
  const base = integerUnit ? Math.floor(total / headcount) : Number((total / headcount).toFixed(2));
  const remainder = integerUnit ? Math.round(total - base * headcount) : 0;
  let idx = -1;
  return rows.map(r => {
    if (r.isOnLeave) return 0;
    idx += 1;
    if (to === 'shared') return total;
    return base + (idx < remainder ? 1 : 0);
  });
}

/** 单位选项（R0：新增 架/箱；架/箱数量录入须为非负整数，与「袋」一致；2026-10-19 新增 件） */
export const UNIT_OPTIONS: { value: PieceworkUnit; label: string }[] = [
  { value: '袋', label: '袋' },
  { value: '框', label: '框' },
  { value: '吨', label: '吨' },
  { value: 'kg', label: 'kg' },
  { value: '计时', label: '计时' },
  { value: '架', label: '架' },
  { value: '箱', label: '箱' },
  { value: '件', label: '件' },
];

/** 计件单位选项 */
export const UNIT_VALUES: PieceworkUnit[] = ['袋', '框', '吨', 'kg', '计时', '架', '箱', '件'];

/* ==================== 自定义计件单位（2026-12-03 需求） ==================== */

/** localStorage 键：自定义计件单位名（字符串数组） */
export const CUSTOM_UNITS_KEY = 'stage_piecework_custom_units';

/** 自定义单位名最大长度（防止把整句话塞进表头/下拉） */
export const MAX_CUSTOM_UNIT_LEN = 6;

/** 读取自定义单位名（去空、去重、排除内置单位） */
export function loadCustomUnits(): string[] {
  try {
    const parsed = readJsonValue(CUSTOM_UNITS_KEY);
    if (!Array.isArray(parsed)) return [];
    const builtin = new Set<string>(UNIT_VALUES as string[]);
    const out: string[] = [];
    for (const v of parsed) {
      if (typeof v !== 'string') continue;
      const nm = v.trim();
      if (!nm || builtin.has(nm) || out.includes(nm)) continue;
      out.push(nm);
    }
    return out;
  } catch { return []; }
}

/** 保存自定义单位名（同样做一次清洗，避免脏数据落盘） */
export function saveCustomUnits(list: string[]): void {
  try {
    const builtin = new Set<string>(UNIT_VALUES as string[]);
    const clean: string[] = [];
    for (const v of list) {
      const nm = String(v || '').trim();
      if (!nm || builtin.has(nm) || clean.includes(nm)) continue;
      clean.push(nm);
    }
    localStorage.setItem(CUSTOM_UNITS_KEY, JSON.stringify(clean));
  } catch { /* ignore */ }
}

/**
 * 新增一个自定义计件单位
 *
 * @returns ok=false 时 reason 说明原因，调用方可直接 toast
 */
export function addCustomUnit(
  name: string,
): { ok: boolean; list: string[]; reason?: 'empty' | 'too-long' | 'builtin' | 'duplicate' } {
  const list = loadCustomUnits();
  const nm = String(name || '').trim();
  if (!nm) return { ok: false, list, reason: 'empty' };
  if (nm.length > MAX_CUSTOM_UNIT_LEN) return { ok: false, list, reason: 'too-long' };
  if ((UNIT_VALUES as string[]).includes(nm)) return { ok: false, list, reason: 'builtin' };
  if (list.includes(nm)) return { ok: false, list, reason: 'duplicate' };
  const next = [...list, nm];
  saveCustomUnits(next);
  return { ok: true, list: next };
}

/** 删除一个自定义单位（内置单位不可删，调用方按钮也会禁用） */
export function removeCustomUnit(name: string): string[] {
  const nm = String(name || '').trim();
  const next = loadCustomUnits().filter(u => u !== nm);
  saveCustomUnits(next);
  return next;
}

/** 全部可选单位：内置在前、自定义在后（表头/下拉统一用这个） */
export function allUnitValues(): string[] {
  return [...(UNIT_VALUES as string[]), ...loadCustomUnits()];
}

/**
 * 数量须为「非负整数」的计件单位（R0：架/箱与袋口径一致；件 2026-10-19 加入）。
 * 录入侧对这些单位做取整校验（Math.floor + 非负），吨/kg/计时允许小数。
 */
export function isIntegerCountUnit(unit: PieceworkUnit): boolean {
  return unit === '袋' || unit === '架' || unit === '箱' || unit === '件';
}

/** localStorage 键 */
export const STAGE_PIECEWORK_RECORDS_KEY = 'stage_piecework_records';
export const STAGE_POSITION_PRICES_KEY = 'stage_position_prices';
/** localStorage 键：每日默认产量（按 阶段|年-月-日 索引） */
export const STAGE_DEFAULT_QUANTITY_KEY = 'stage_piecework_default_quantities';

/**
 * 每日默认产量映射
 *   key: `${stageKey}|${year}-${month}-${day}`
 *   value: 默认产量（number）
 */
export type DefaultQuantityMap = Record<string, number>;

/** 生成默认产量的存储 key */
export function makeDefaultQuantityKey(stageKey: StageKey, year: number, month: number, day: number): string {
  return `${stageKey}|${year}-${month}-${day}`;
}

/** 加载所有每日默认产量 */
export function loadDefaultQuantities(): DefaultQuantityMap {
  try {
    const raw = localStorage.getItem(STAGE_DEFAULT_QUANTITY_KEY);
    if (raw) return JSON.parse(raw) as DefaultQuantityMap;
  } catch { /* ignore */ }
  return {};
}

/** 保存所有每日默认产量 */
export function saveDefaultQuantities(map: DefaultQuantityMap): void {
  try {
    localStorage.setItem(STAGE_DEFAULT_QUANTITY_KEY, JSON.stringify(map));
  } catch { /* ignore */ }
}

/** localStorage 键：各分区（车间）的产量计件单位（袋 / 框），2026-11-29 新增 */
export const STAGE_ENTRY_UNITS_KEY = 'stage_entry_units';

/** 加载各分区产量计件单位（仅记录 袋/框） */
export function loadStageEntryUnits(): Record<string, PieceworkUnit> {
  try {
    const raw = localStorage.getItem(STAGE_ENTRY_UNITS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, PieceworkUnit>;
      const out: Record<string, PieceworkUnit> = {};
      for (const [k, v] of Object.entries(parsed || {})) {
        if (v === '袋' || v === '框') out[k] = v;
      }
      return out;
    }
  } catch { /* ignore */ }
  return {};
}

/** 读取某分区（车间）的产量计件单位；默认「袋」 */
export function getStageEntryUnit(stageKey: string): PieceworkUnit {
  return loadStageEntryUnits()[stageKey] === '框' ? '框' : '袋';
}

/** 保存某分区的产量计件单位（袋 / 框） */
export function saveStageEntryUnit(stageKey: string, unit: PieceworkUnit): void {
  try {
    const all = loadStageEntryUnits();
    all[stageKey] = unit === '框' ? '框' : '袋';
    localStorage.setItem(STAGE_ENTRY_UNITS_KEY, JSON.stringify(all));
  } catch { /* ignore */ }
}

/**
 * 内置「鲜菇包装」岗位名（2026-10-19 新增）
 *
 * 鲜菇采收页「鲜菇包装（件）」组级共享产量的取价岗位，单位「件」。
 * 与「移库转运」一样走 ensure 幂等注入，老用户的本地单价配置也能补上。
 */
export const FRESH_PACK_PACKAGE_POSITION = '鲜菇包装';

// ==================== 鲜菇采收岗位体系（2026-10-19 新增） ====================

/** 鲜菇采收计件的固定岗位（另有自定义岗位） */
export const HARVEST_PRESET_POSITIONS = ['鲜菇采收', '鲜菇包装', '切根分选'] as const;
/** 鲜菇采收（主岗位，按批次产量计件） */
export const HARVEST_MAIN_POSITION = '鲜菇采收';
/** 鲜菇包装（按件计，组级共享） */
export const HARVEST_PACK_POSITION = '鲜菇包装';
/** 切根分选（按 kg 计，组级共享） */
export const HARVEST_CUT_POSITION = '切根分选';

/** 是否为鲜菇采收固定岗位 */
export function isHarvestPresetPosition(name: string): boolean {
  return (HARVEST_PRESET_POSITIONS as readonly string[]).includes(name);
}

/**
 * 解析规格输入（`*kg/件`）：支持 "5" / "5kg" / "5 kg/件" 等写法。
 * 返回 null 表示未填写或非法（≤0）。
 */
export function parseSpecKgPerPiece(v: string | number | undefined | null): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null;
  const m = String(v).match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const num = Number(m[1]);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** 取某岗位配置（鲜菇采收阶段） */
export function findHarvestPosition(prices: StagePositionPrices, name: string): IPositionPrice | undefined {
  return (prices.harvest || []).find(p => p.name === name);
}

/** 取某岗位单价（元/单位），未配置返回 0 */
export function getHarvestPositionPrice(prices: StagePositionPrices, name: string): number {
  return findHarvestPosition(prices, name)?.price || 0;
}

/**
 * 解析计件绩效输入（整数，元/人·天）：空/非法/负数 → 0，小数四舍五入。
 * 2026-10-21：总工资核算「计件绩效（元）」= 本人当月总出勤天数 × 主岗位计件绩效。
 */
export function parsePerfBonus(v: string | number | undefined | null): number {
  if (v === undefined || v === null || v === '') return 0;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d.-]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

/**
 * 岗位名核心词归一（2026-10-29）
 *
 * 人员档案里的「岗位」与「岗位单价设置」里的岗位名经常不一致：
 *   铲车工 / 铲车司机、叉车工 / 叉车司机、装袋工 / 装袋操作工、搅拌工 / 搅拌加水工。
 * 这里去掉常见职业后缀取核心词，**仅用于「按岗位配置取值」的宽松比对**
 * （计件绩效、②不参与计件工资判定），不改变计件工资里对岗位名的精确查找。
 */
export function positionCoreName(name: string): string {
  return String(name || '').trim().replace(/(操作工|司机|工)$/u, '');
}

/**
 * 两个岗位名是否指向同一核心含义：核心词相等，或较短核心词是较长核心词的前缀（≥2 字）。
 * 例：铲车工 ↔ 铲车司机 ✅ / 装袋工 ↔ 装袋操作工 ✅ / 搅拌工 ↔ 搅拌加水工 ✅ / 挑选工 ↔ 质量抽检 ❌
 */
export function isSamePositionCore(a: string, b: string): boolean {
  const ca = positionCoreName(a);
  const cb = positionCoreName(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const [short, long] = ca.length <= cb.length ? [ca, cb] : [cb, ca];
  return short.length >= 2 && long.startsWith(short);
}

/**
 * 取某岗位的计件绩效（元/人·天），未配置返回 0。
 *
 * 2026-10-21：跨全部阶段查找（员工档案的 position 可能来自任一阶段岗位），
 *   同名前缀归一：查不到原名时把 `鲜菇采收*` / `鲜菇包装*` 归到固定岗位名再查一次。
 *
 * 2026-10-29 修复（用户反馈「已设置绩效金额但总工资核算未显示」）：
 *   原实现只做「档案岗位名 === 设置岗位名」的精确匹配，而档案常写简称
 *   （铲车工 / 叉车工 / 装袋工 / 搅拌工），设置里写全称（铲车司机 / 叉车司机 /
 *   装袋操作工 / 搅拌加水工），导致整列 0.00。现按以下优先级取值：
 *     ① 档案岗位名精确匹配（原口径，保持最高优先级）；
 *     ② 岗位单价设置里的「默认人员」名单 —— 与生成当日记录的口径一致，
 *        人员在某岗位的默认人员名单里即视为该岗位人员；
 *     ③ `鲜菇采收*` / `鲜菇包装*` 前缀归一（原有）；
 *     ④ 核心词宽松匹配（铲车工 ↔ 铲车司机 等）。
 *   ②③④ 命中「配置了绩效的岗位」时优先取有绩效的那个，避免被同核心词的 0 元岗位吃掉。
 *
 * @param workerName 员工姓名，用于匹配岗位的「默认人员」名单（可选，不传则跳过②）
 */
export function getPositionPerfBonus(
  prices: StagePositionPrices,
  positionName: string,
  workerName?: string,
): number {
  const name = (positionName || '').trim();
  const worker = (workerName || '').trim();
  const all = (Object.keys(prices) as StageKey[]).reduce<IPositionPrice[]>(
    (acc, k) => acc.concat(prices[k] || []),
    [],
  );

  // ① 档案岗位名精确匹配
  const hit = name ? all.find(p => p.name === name) : undefined;
  if (hit) return parsePerfBonus(hit.perfBonus);

  // ② 岗位「默认人员」名单归属
  //   注意：名单命中 0 元岗位时**不立即返回**，继续往下找核心词，
  //   避免「被列进 0 元岗位名单 → 档案岗位本可拿到绩效」的情况被吃掉。
  if (worker) {
    const roster = all.filter(p => (p.defaultWorkers || []).some(w => (w || '').trim() === worker));
    const paidRoster = roster.find(p => parsePerfBonus(p.perfBonus) > 0);
    if (paidRoster) return parsePerfBonus(paidRoster.perfBonus);
  }

  // ③ 旧岗位名前缀归一
  const alias = name.startsWith('鲜菇采收')
    ? HARVEST_MAIN_POSITION
    : name.startsWith('鲜菇包装')
      ? HARVEST_PACK_POSITION
      : '';
  if (alias) {
    const aliasHit = all.find(p => p.name === alias);
    if (aliasHit) return parsePerfBonus(aliasHit.perfBonus);
  }

  // ④ 核心词宽松匹配
  if (name) {
    const coreHits = all.filter(p => isSamePositionCore(p.name, name));
    const paidCore = coreHits.find(p => parsePerfBonus(p.perfBonus) > 0);
    if (paidCore) return parsePerfBonus(paidCore.perfBonus);
    if (coreHits.length > 0) return 0;
  }

  return 0;
}

/** 默认岗位单价配置 */
export const DEFAULT_POSITION_PRICES: StagePositionPrices = {
  phase1: [
    { id: 'p1-1', name: '配料工', price: 0.5, unit: '袋' },
    { id: 'p1-2', name: '装袋工', price: 0.3, unit: '袋' },
    { id: 'p1-3', name: '灭菌工', price: 0.2, unit: '袋' },
  ],
  phase2: [
    { id: 'p2-1', name: '接种工', price: 0.4, unit: '袋' },
    { id: 'p2-2', name: '上架工', price: 0.3, unit: '袋' },
    { id: 'p2-3', name: '培养工', price: 0.2, unit: '袋' },
  ],
  phase3: [
    { id: 'p3-1', name: '搔菌工', price: 0.5, unit: '袋' },
    { id: 'p3-2', name: '下架工', price: 0.3, unit: '袋' },
    { id: 'p3-3', name: '转运工', price: 0.4, unit: '袋' },
  ],
  harvest: [
    // 2026-10-19：鲜菇采收固定岗位（鲜菇采收/鲜菇包装/切根分选），另支持自定义岗位
    { id: 'h-main', name: '鲜菇采收', price: 3.5, unit: 'kg' },
    { id: 'h-pack', name: '鲜菇包装', price: 0, unit: '件' },
    { id: 'h-cut', name: '切根分选', price: 0, unit: 'kg' },
  ],
  drying: [
    { id: 'd-1', name: '烘干工', price: 1.5, unit: 'kg' },
    { id: 'd-2', name: '包装工', price: 1.0, unit: '袋' },
  ],
  freshPack: [
    { id: 'f-1', name: '包装工', price: 0.8, unit: '袋' },
    { id: 'f-2', name: '质检工', price: 0.5, unit: '袋' },
    // 2026-10-19：鲜菇采收页「鲜菇包装（件）」共享产量的取价岗位（单价留空由用户填写）
    { id: 'f-pack-1', name: FRESH_PACK_PACKAGE_POSITION, price: 0, unit: '件' },
  ],
};

/**
 * 旧版明文大值就地压缩（2026-11-27）
 *
 * 主记录与「工资公式迁移备份」此前都是明文（各约 2.26M 字符），
 * 首次读取时统一压缩，立即把配额占用从 ~9MB 降到 ~0.8MB 以内。
 * 只压缩、不删除，保留人工回退的可能性。
 */
function compactLegacyPieceworkStorage(): void {
  compactLegacyPlainValue(getUserScopedKey(STAGE_PIECEWORK_RECORDS_KEY));
  compactLegacyPlainValue(STAGE_PIECEWORK_RECORDS_BACKUP_WAGEV1_KEY);
}

/** 加载阶段计件记录 */
export function loadStagePieceworkRecords(): IStagePieceworkRecord[] {
  const key = getUserScopedKey(STAGE_PIECEWORK_RECORDS_KEY);
  compactLegacyPieceworkStorage();
  try {
    const parsed = readJsonValue(key);
    if (Array.isArray(parsed)) return parsed as IStagePieceworkRecord[];
  } catch { /* ignore */ }
  return [];
}

/**
 * 用户主动删除的岗位名（按阶段）—— 2026-10-25 新增
 *
 * 内置岗位（移库转运 / 鲜菇包装(件) / 鲜菇采收·鲜菇包装·切根分选）与默认岗位会在每次加载时
 * 幂等补齐；用户删除后若没有这份「墓碑」，下次加载就会被补回来（历史问题：
 * 删除「切根分选」不生效、总工资核算仍显示该项）。
 */
export const STAGE_POSITION_REMOVED_KEY = 'stage_position_removed';

export type PositionRemovedStore = Partial<Record<StageKey, string[]>>;

/** 读取「已删除岗位」记录 */
export function loadRemovedPositions(): PositionRemovedStore {
  try {
    const raw = localStorage.getItem(STAGE_POSITION_REMOVED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PositionRemovedStore;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** 保存「已删除岗位」记录 */
export function saveRemovedPositions(store: PositionRemovedStore): void {
  try {
    localStorage.setItem(STAGE_POSITION_REMOVED_KEY, JSON.stringify(store));
  } catch { /* ignore */ }
}

/**
 * 岗位单价「按月版本」存储（2026-12-06 新增）
 *
 * 需求：在「岗位/单价设置」里重新设置单价后，不能改变上一个月已核算的单价。
 * 做法：保存时把当前配置整体快照到所选月份（key = `YYYY-MM`），核算某个月时优先取
 * 该月快照；没有快照才回落到「上一个更早月份的快照」，最后才回落到旧版全局配置。
 *
 * 兼容：`stage_position_prices`（旧键）继续保留为「当前生效/兜底」配置，
 * 移动端、监测看板、老版本客户端读到的仍是它；这里的快照只影响按月核算。
 */
export const STAGE_POSITION_PRICES_BY_MONTH_KEY = 'stage_position_prices_by_month';

/** 某个月的单价快照 */
export interface IMonthPositionPrices {
  /** 该月完整的岗位配置（岗位名 / 单价 / 单位 / 默认人员 / 各项开关） */
  prices: StagePositionPrices;
  /** 该月保存时的「已删除岗位」记录（快照自带，避免后来的删除牵连历史月份） */
  removed?: PositionRemovedStore;
  /** 保存时间（ISO 字符串，仅用于展示/排查） */
  savedAt?: string;
}

/** 按月快照表：`{ '2026-12': { prices, removed, savedAt } }` */
export type MonthPositionPricesStore = Record<string, IMonthPositionPrices>;

/** 月份键（`YYYY-MM`，补零，保证字符串比较 = 时间比较） */
export function makePositionPriceMonthKey(year: number, month: number): string {
  return `${year}-${String(Math.max(1, Math.min(12, Math.trunc(month) || 1))).padStart(2, '0')}`;
}

/** 当前月份键 */
export function currentPositionPriceMonthKey(now: Date = new Date()): string {
  return makePositionPriceMonthKey(now.getFullYear(), now.getMonth() + 1);
}

/** 读取按月快照表（坏数据回退空表，绝不抛错） */
export function loadMonthPositionPrices(): MonthPositionPricesStore {
  try {
    const parsed = readJsonValue(STAGE_POSITION_PRICES_BY_MONTH_KEY) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: MonthPositionPricesStore = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!/^\d{4}-\d{2}$/.test(k)) continue;
      const o = v as Record<string, unknown>;
      const prices = o && typeof o === 'object' ? (o.prices as StagePositionPrices) : null;
      if (!prices || typeof prices !== 'object' || Array.isArray(prices)) continue;
      out[k] = {
        prices,
        ...(o.removed && typeof o.removed === 'object' ? { removed: o.removed as PositionRemovedStore } : {}),
        ...(typeof o.savedAt === 'string' ? { savedAt: o.savedAt } : {}),
      };
    }
    return out;
  } catch { return {}; }
}

/** 保存按月快照表 */
export function saveMonthPositionPrices(store: MonthPositionPricesStore): void {
  try {
    localStorage.setItem(STAGE_POSITION_PRICES_BY_MONTH_KEY, JSON.stringify(store));
  } catch { /* ignore */ }
}

/** 取某月生效的快照：精确命中 → 上一个更早的快照（价格沿用到之后的月份）→ null */
function pickMonthPriceEntry(
  store: MonthPositionPricesStore,
  monthKey: string,
): IMonthPositionPrices | null {
  const exact = store[monthKey];
  if (exact?.prices) return exact;
  let bestKey = '';
  for (const k of Object.keys(store)) {
    const e = store[k];
    if (!e?.prices) continue;
    if (k <= monthKey && k > bestKey) bestKey = k;
  }
  return bestKey ? store[bestKey] : null;
}

/**
 * 统一规范化：幂等补齐内置岗位 + 剔除已删除岗位（旧版全局配置与各月快照共用一套规则）
 */
function normalizePositionPrices(
  raw: Partial<StagePositionPrices>,
  removed: PositionRemovedStore,
): StagePositionPrices {
  let base: StagePositionPrices = { ...DEFAULT_POSITION_PRICES, ...raw };
  // 2026-10-19：再幂等补「鲜菇包装（件）」岗位，保证老用户的本地配置也有这一项
  base = ensureFreshPackPackagePosition(ensureFreshPackBuiltinPosition(base).prices).prices;
  // 2026-10-19：鲜菇采收固定岗位（鲜菇采收/鲜菇包装/切根分选）+ 老岗位改名
  base = ensureHarvestPresetPositions(base).prices;
  // 2026-11-25：采收下架（下架机操作员）统一「框」计价 + 强制共享
  base = ensureDownMachinePosition(base).prices;

  // 2026-10-25：剔除用户主动删除过的岗位（删除即生效，不再被幂等补齐覆盖）
  const stages = Object.keys(removed) as StageKey[];
  if (stages.length > 0) {
    const next: StagePositionPrices = { ...base };
    for (const k of stages) {
      const dead = removed[k];
      if (!Array.isArray(dead) || dead.length === 0) continue;
      next[k] = (base[k] || []).filter(p => !dead.includes(p.name));
    }
    base = next;
  }
  return base;
}

/** 旧版「当前生效/兜底」单价配置（不按月） */
function loadBasePositionPrices(): StagePositionPrices {
  let saved: Partial<StagePositionPrices> | null = null;
  try {
    // 2026-11-27：兼容压缩存储（0.3.98 下载还原曾把设置项误写成 gzip 格式）
    const parsed = readJsonValue(STAGE_POSITION_PRICES_KEY) as Partial<StagePositionPrices> | null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) saved = parsed;
  } catch { /* ignore */ }
  return normalizePositionPrices(saved ?? {}, loadRemovedPositions());
}

/**
 * 加载岗位单价配置（首次加载时幂等注入内置「移库转运」岗位）
 *
 * @param monthKey 可选，`YYYY-MM`：
 *  - 传入 → 按月解析（该月快照 → 更早的快照 → 旧全局配置），用于「核算某个历史月份」；
 *  - 不传 → 解析「当前月份」，即页面上编辑/日常看到的生效配置。
 */
export function loadPositionPrices(monthKey?: string): StagePositionPrices {
  const key = monthKey || currentPositionPriceMonthKey();
  const entry = pickMonthPriceEntry(loadMonthPositionPrices(), key);
  if (!entry) return loadBasePositionPrices();
  return normalizePositionPrices(entry.prices, entry.removed ?? {});
}

/** 某年某月生效的岗位单价（核算入口统一用这个） */
export function positionPricesForMonth(year: number, month: number): StagePositionPrices {
  return loadPositionPrices(makePositionPriceMonthKey(year, month));
}

/** 写入某个月的单价快照（不改动「当前生效」配置，调用方决定是否另存全局） */
export function savePositionPricesForMonth(
  monthKey: string,
  prices: StagePositionPrices,
  removed?: PositionRemovedStore,
): void {
  const store = loadMonthPositionPrices();
  store[monthKey] = {
    prices,
    ...(removed ? { removed } : {}),
    savedAt: new Date().toISOString(),
  };
  saveMonthPositionPrices(store);
}

/**
 * 采收下架（烘干包装 → 下架机操作员）专用口径（2026-11-25 用户定案）
 *
 * 现场按「袋」录入产量，单价按「框」结算（1 框 = 12 袋），并且是多个人一起干：
 *   单人计件工资 = 产量(袋) ÷ 12 × 单价(元/框) ÷ 当日出勤人数
 *   单人产量     = 产量(袋) ÷ 12 ÷ 当日出勤人数
 *
 * 这个岗位**必须**按共享核算（不论「人员固定单价 / 岗位固定单价」开关怎么切），
 * 否则会算成「产量 × 单价」，金额虚高（少除人数）。
 */
export function isDownMachinePosition(name?: string): boolean {
  return /^下架机/.test((name || '').trim());
}

/**
 * 采收下架（下架机操作员）单人当日工资 —— 专用公式，**不看任何开关**
 *
 * 2026-11-26 定案（上一版仍算成 324.58 的原因）：
 *   之前是复用「一岗多人」分支，而该分支要求岗位配置里 `multiHeadcount` 在 2~10。
 *   现场这份配置被关掉过 / 没同步到时，判定失败就掉进普通单人公式
 *   （产量 ÷ 12 × 单价），于是「没除人数」= 324.58。
 * 现在这个岗位走独立函数，与 `multiHeadcount`、「人员/岗位固定单价」开关、
 * 工资公式版本（v1/v2）全部无关：
 *   单人工资 = 产量 ÷ 12 × 单价 ÷ 当日出勤人数（人数 ≤ 0 时按 1 人兜底）
 */
export function calcDownMachineWageRaw(params: {
  quantity: number;
  positionName: string;
  stageKey: StageKey;
  prices: StagePositionPrices;
  recordUnit?: PieceworkUnit;
  attendCount: number;
}): number {
  const { quantity, positionName, stageKey, prices, recordUnit, attendCount } = params;
  const pos = prices[stageKey]?.find(p => p.name === positionName);
  if (!pos) return 0;
  // ②不参与本人计件工资计算 → 金额归零（产量照常记录）
  if (isPositionExcludedFromPieceWage(pos)) return 0;
  const headcount = attendCount > 0 ? attendCount : 1;
  const convertedQty = recordUnit
    ? convertQuantity(quantity, recordUnit, pos.unit)
    : quantity;
  return (convertedQty * pos.price) / headcount;
}

/**
 * 幂等校正「下架机操作员」的岗位配置（2026-11-25）
 *
 * 历史遗留：该岗位曾被改成「0.017 元/袋」这种近似值（≈ 0.2÷12 四舍五入），
 * 单位飘成「袋」后工资就变成「产量 × 单价」，既没除 12 也没除人数。
 * 这里统一规范成：单位 = 框、单价 = 原袋价 × 12（金额口径不变）、multiHeadcount ≥ 2（强制共享）。
 * 单价本身不猜——用户填多少就是多少，只做单位换算。
 */
export function ensureDownMachinePosition(prices: StagePositionPrices): {
  prices: StagePositionPrices;
  changed: boolean;
} {
  const list = prices.drying || [];
  if (list.length === 0) return { prices, changed: false };
  let changed = false;
  const next = list.map(p => {
    if (!isDownMachinePosition(p.name)) return p;
    let q: IPositionPrice = p;
    if (q.unit !== '框') {
      /**
       * 袋价 × 12 还原成框价；还原值若与「整角/整分」的常见单价只差 3% 以内，
       * 说明原袋价本身是「框价 ÷ 12 四舍五入」来的（典型：0.2÷12=0.0167 被填成 0.017），
       * 直接回正，避免 0.204 这种 ±2% 的尾差一路带到工资里。
       */
      const raw = q.price > 0 ? q.price * BAGS_PER_BASKET : q.price;
      const oneDecimal = Math.round(raw * 10) / 10;
      const near = raw > 0 && oneDecimal > 0 && Math.abs(raw - oneDecimal) / raw <= 0.03;
      const price = q.price > 0 ? Number((near ? oneDecimal : raw).toFixed(4)) : q.price;
      q = { ...q, price, unit: '框' };
      changed = true;
    }
    if (!q.multiHeadcount || q.multiHeadcount < 2) {
      q = { ...q, multiHeadcount: 3 };
      changed = true;
    }
    return q;
  });
  if (!changed) return { prices, changed: false };
  return { prices: { ...prices, drying: next }, changed: true };
}

/**
 * 幂等补齐鲜菇采收固定岗位（2026-10-19）：
 *  1) 老「鲜菇采收工」改名为「鲜菇采收」，保留原单价；
 *  2) 缺少「鲜菇采收/鲜菇包装/切根分选」时补空行（单价 0，待用户填写）；
 *  3) 已存在同名岗位不重复添加。
 */
export function ensureHarvestPresetPositions(prices: StagePositionPrices): { prices: StagePositionPrices; changed: boolean } {
  const list = (prices.harvest || []).map(p => ({ ...p }));
  let changed = false;

  for (const p of list) {
    if (p.name === '鲜菇采收工') {
      p.name = HARVEST_MAIN_POSITION;
      changed = true;
    }
  }

  const defaults: Array<Pick<IPositionPrice, 'id' | 'name' | 'price' | 'unit'>> = [
    { id: 'h-main', name: HARVEST_MAIN_POSITION, price: 0, unit: 'kg' },
    { id: 'h-pack', name: HARVEST_PACK_POSITION, price: 0, unit: '件' },
    { id: 'h-cut', name: HARVEST_CUT_POSITION, price: 0, unit: 'kg' },
  ];
  for (const d of defaults) {
    if (!list.some(p => p.name === d.name)) {
      list.push({ ...d });
      changed = true;
    }
  }

  if (!changed) return { prices, changed: false };
  return { prices: { ...prices, harvest: list }, changed: true };
}

/** 保存阶段计件记录（统一走 writePieceworkRecords：配额不足时不再静默丢数据） */
export function saveStagePieceworkRecords(records: IStagePieceworkRecord[]): void {
  writePieceworkRecords(records);
}

/** 保存岗位单价配置 */
export function savePositionPrices(prices: StagePositionPrices): void {
  try {
    localStorage.setItem(STAGE_POSITION_PRICES_KEY, JSON.stringify(prices));
  } catch { /* ignore */ }
}

// ==================== 班/组长设置 + 内置「移库转运」岗位（2026-10-04 增量） ====================

/** localStorage 键：班/组长设置（global，isSettings） */
export const STAGE_TEAM_LEADER_KEY = 'stage_team_leader_settings';

/** 班/组长系数默认值（第 14 列乘数；班长与小组长各自独立设定） */
export const DEFAULT_TEAM_LEADER_COEFFICIENT = 1.1;
/** 小组长默认系数（用户 2026-10-14 定案：默认 1.1） */
export const DEFAULT_GROUP_LEADER_COEFFICIENT = 1.1;

/** 内置「移库转运」岗位名（鲜菇包装计件 · 单位 架，触发硬共享产量机制） */
export const FRESH_PACK_BUILTIN_MOVE_POSITION = '移库转运';

/** 班/组长设置里的单个成员（2026-11-25：支持逐人系数） */
export interface ITeamLeaderMember {
  name: string;
  /** 本人系数；缺省/非法时回退角色级 `coefficient` */
  coefficient: number;
}

/** 单一角色的班/组长设置（系数 + 名单） */
export interface ITeamLeaderRoleSetting {
  /** 角色级系数（成员未单独设定时使用） */
  coefficient: number;
  /** 人员姓名列表（按姓名匹配） */
  leaders: string[];
  /**
   * 逐人系数（2026-11-25 用户需求）
   *
   * 「岗位/计件设置 → 班/组长设置」改成「姓名 + 系数」一行一位，可自行增加/删除人员。
   * 优先取本表里的系数；没有记录的成员回退角色级 `coefficient`（老数据零迁移）。
   * `leaders` 始终与 `members` 的姓名保持一致（保存时自动同步）。
   */
  members?: ITeamLeaderMember[];
  /**
   * 基数是否并入「下架机操作员」的当日人均（2026-12-05 用户开关）
   *
   * 仅鲜菇采收（四阶段）有意义：
   *  - `true`（默认，= 老口径）→ 基数 =（采收人均 + 下架机人均）÷ 2；
   *  - `false` → 基数只取本阶段当日人均（不含下架平均值）。
   * 班长 / 小组长各自独立设置，互不影响。
   */
  includeDownMachineAvg?: boolean;
}

/**
 * 班/组长设置（global，isSettings）
 *
 * 2026-10-14 升级：拆分为「班长」与「小组长」两套独立名单 + 两个独立系数
 * （用户定案：小组长默认系数 1.1，可与班长不同；同一人可同时担任两个角色）。
 * 旧数据 `{ coefficient, leaders }` 读取时自动迁移为「班长」设置，保证向后兼容。
 */
export interface ITeamLeaderSettings {
  /** 班长设置 */
  monitor: ITeamLeaderRoleSetting;
  /** 小组长设置 */
  groupLeader: ITeamLeaderRoleSetting;
}

/** 规范化单个角色设置 */
function normalizeRoleSetting(
  raw: unknown,
  defaultCoef: number,
): ITeamLeaderRoleSetting {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const coefficient =
    typeof obj.coefficient === 'number' && Number.isFinite(obj.coefficient) && obj.coefficient > 0
      ? obj.coefficient
      : defaultCoef;
  const leaders = Array.isArray(obj.leaders)
    ? Array.from(new Set(obj.leaders.filter((n): n is string => typeof n === 'string' && n.trim().length > 0).map(n => n.trim())))
    : [];
  /**
   * 逐人系数（2026-11-25）：姓名去重，系数必须 > 0，非法值回退角色级系数。
   * `leaders` 与 `members` 双向合并 —— 老数据只有 leaders（无 members）时按角色级系数补齐。
   */
  const rawMembers = Array.isArray(obj.members) ? obj.members : [];
  const memberMap = new Map<string, number>();
  for (const m of rawMembers) {
    if (!m || typeof m !== 'object') continue;
    const mm = m as Record<string, unknown>;
    const name = typeof mm.name === 'string' ? mm.name.trim() : '';
    if (!name) continue;
    const c = typeof mm.coefficient === 'number' && Number.isFinite(mm.coefficient) && mm.coefficient > 0
      ? mm.coefficient
      : coefficient;
    memberMap.set(name, c);
  }
  for (const name of leaders) if (!memberMap.has(name)) memberMap.set(name, coefficient);
  const members: ITeamLeaderMember[] = Array.from(memberMap, ([name, coefficient]) => ({ name, coefficient }));
  /**
   * 2026-12-05：鲜菇采收基数「包含下架平均值」开关（默认 true = 老口径）。
   * 只有显式存了 `false` 才算关闭，老数据（无此字段）保持包含。
   */
  const includeDownMachineAvg = obj.includeDownMachineAvg !== false;
  return { coefficient, leaders: members.map(m => m.name), members, includeDownMachineAvg };
}

/**
 * 某角色的班/组长基数是否并入「下架机操作员」当日人均（2026-12-05 用户开关）
 *
 * 默认 true（老口径）；仅在鲜菇采收阶段生效。
 */
export function roleIncludesDownMachineAvg(setting?: ITeamLeaderRoleSetting): boolean {
  return setting?.includeDownMachineAvg !== false;
}

/**
 * 取某人的班/组长系数（2026-11-25）
 *
 * 本人有逐人系数 → 用本人的；否则回退角色级 `coefficient`（老数据行为不变）。
 */
export function leaderCoefficientOf(setting: ITeamLeaderRoleSetting | undefined, name: string): number {
  const nm = (name || '').trim();
  const fallback = setting?.coefficient;
  const base = typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
  if (!setting || !nm) return base;
  const hit = setting.members?.find(m => m.name === nm);
  const c = hit?.coefficient;
  return typeof c === 'number' && Number.isFinite(c) && c > 0 ? c : base;
}

/** 加载班/组长设置（坏数据回退默认；兼容旧版单角色结构） */
export function loadTeamLeaderSettings(): ITeamLeaderSettings {
  try {
    // 2026-11-27：兼容压缩存储（0.3.98 下载还原曾把设置项误写成 gzip 格式）
    const parsed = readJsonValue(STAGE_TEAM_LEADER_KEY) as Record<string, unknown> | null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      // 新版结构
      if (parsed.monitor || parsed.groupLeader) {
        return {
          monitor: normalizeRoleSetting(parsed.monitor, DEFAULT_TEAM_LEADER_COEFFICIENT),
          groupLeader: normalizeRoleSetting(parsed.groupLeader, DEFAULT_GROUP_LEADER_COEFFICIENT),
        };
      }
      // 旧版结构：{ coefficient, leaders } → 迁移为「班长」
      return {
        monitor: normalizeRoleSetting(parsed, DEFAULT_TEAM_LEADER_COEFFICIENT),
        groupLeader: { coefficient: DEFAULT_GROUP_LEADER_COEFFICIENT, leaders: [] },
      };
    }
  } catch { /* ignore */ }
  return {
    monitor: { coefficient: DEFAULT_TEAM_LEADER_COEFFICIENT, leaders: [] },
    groupLeader: { coefficient: DEFAULT_GROUP_LEADER_COEFFICIENT, leaders: [] },
  };
}

/** 班/组长设置变更事件（2026-10-14）：供月度预览总表等常驻组件实时刷新 */
export const TEAM_LEADER_CHANGED_EVENT = 'mogu-team-leader-change';

/** 保存班/组长设置（global） */
export function saveTeamLeaderSettings(s: ITeamLeaderSettings): void {
  try {
    const safe: ITeamLeaderSettings = {
      monitor: normalizeRoleSetting(s?.monitor, DEFAULT_TEAM_LEADER_COEFFICIENT),
      groupLeader: normalizeRoleSetting(s?.groupLeader, DEFAULT_GROUP_LEADER_COEFFICIENT),
    };
    localStorage.setItem(STAGE_TEAM_LEADER_KEY, JSON.stringify(safe));
    // 广播变更：月度预览总表（常驻挂载）据此重算班/组长行
    window.dispatchEvent(new CustomEvent(TEAM_LEADER_CHANGED_EVENT));
  } catch { /* ignore */ }
}

// ==================== 员工绩效设置（2026-11-27 新增） ====================

/**
 * localStorage 键：员工绩效设置（姓名 → 每日绩效金额，元/天）
 *
 * 位置：岗位/计件设置 → 班/组长设置 **下方**。
 * 口径（2026-11-27 用户定案）：
 *   - 命中名单的人：计件绩效 = 每日金额 × 当月「全天出勤」天数；
 *     生日当天是半天 / 请假 / 调休 → 不累计；被设为「计时日」→ 不累计；
 *     被设为「班组长日」→ 照常累计（与现有计件绩效天数口径一致）；
 *     完全替代岗位计件绩效（不再叠加）。
 *   - 未命中名单的人：维持原口径（主岗位计件绩效 × 出勤天数，半天计 0.5）。
 */
export const STAGE_EMPLOYEE_PERF_KEY = 'stage_employee_perf_settings';

/** 设置变更广播（总工资核算据此重算） */
export const EMPLOYEE_PERF_CHANGED_EVENT = 'mogu-employee-perf-change';

/** 员工绩效设置项 */
export interface IEmployeePerfSetting {
  name: string;
  /** 每日绩效金额（元/天）；> 0 才生效 */
  dailyAmount: number;
}

/** 读取员工绩效设置（脏数据容错：姓名去空格、金额非正数丢弃、同名取后者） */
export function loadEmployeePerfSettings(): IEmployeePerfSetting[] {
  try {
    // 2026-11-27：兼容压缩存储（0.3.98 下载还原曾把设置项误写成 gzip 格式）
    const parsed = readJsonValue(STAGE_EMPLOYEE_PERF_KEY);
    if (!Array.isArray(parsed)) return [];
    const map = new Map<string, number>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const name = String((item as Record<string, unknown>).name ?? '').trim();
      const amount = Number((item as Record<string, unknown>).dailyAmount);
      if (!name || !Number.isFinite(amount) || amount <= 0) continue;
      map.set(name, amount);
    }
    return Array.from(map, ([name, dailyAmount]) => ({ name, dailyAmount }));
  } catch {
    return [];
  }
}

/** 保存员工绩效设置（global，改完即生效） */
export function saveEmployeePerfSettings(list: IEmployeePerfSetting[]): void {
  try {
    const map = new Map<string, number>();
    for (const it of list || []) {
      const name = String(it?.name ?? '').trim();
      const amount = Number(it?.dailyAmount);
      if (!name || !Number.isFinite(amount) || amount <= 0) continue;
      map.set(name, amount);
    }
    const safe: IEmployeePerfSetting[] = Array.from(map, ([name, dailyAmount]) => ({ name, dailyAmount }));
    localStorage.setItem(STAGE_EMPLOYEE_PERF_KEY, JSON.stringify(safe));
    window.dispatchEvent(new CustomEvent(EMPLOYEE_PERF_CHANGED_EVENT));
  } catch { /* ignore */ }
}

/** 姓名 → 每日绩效金额（未配置返回 0；同名取最后一笔） */
export function employeePerfDailyOf(list: IEmployeePerfSetting[] | undefined, name: string): number {
  if (!list || list.length === 0) return 0;
  const target = String(name ?? '').trim();
  if (!target) return 0;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].name === target) return list[i].dailyAmount;
  }
  return 0;
}

/**
 * 幂等向 freshPack 注入内置岗位「移库转运」（单位 架）。
 * 已存在同名岗位则原样返回（changed=false），避免重复注入。
 * 单价留空（0）由用户在「岗位/单价设置」中填写。
 */
export function ensureFreshPackBuiltinPosition(prices: StagePositionPrices): {
  prices: StagePositionPrices;
  changed: boolean;
} {
  const fresh = prices.freshPack || [];
  if (fresh.some(p => p.name === FRESH_PACK_BUILTIN_MOVE_POSITION)) {
    return { prices, changed: false };
  }
  const next: StagePositionPrices = {
    ...prices,
    freshPack: [
      ...fresh,
      { id: 'f-move-1', name: FRESH_PACK_BUILTIN_MOVE_POSITION, price: 0, unit: '架' },
    ],
  };
  return { prices: next, changed: true };
}

/**
 * 幂等向 freshPack 注入内置岗位「鲜菇包装」（单位 件）（2026-10-19 新增）
 *
 * 用途：鲜菇采收页「鲜菇包装（件）」这一组级共享产量按此岗位的单价核算工资。
 * 已存在同名岗位则原样返回；单价留空（0）由用户在「岗位/单价设置」中填写。
 */
export function ensureFreshPackPackagePosition(prices: StagePositionPrices): {
  prices: StagePositionPrices;
  changed: boolean;
} {
  const fresh = prices.freshPack || [];
  if (fresh.some(p => p.name === FRESH_PACK_PACKAGE_POSITION)) {
    return { prices, changed: false };
  }
  const next: StagePositionPrices = {
    ...prices,
    freshPack: [
      ...fresh,
      { id: 'f-pack-1', name: FRESH_PACK_PACKAGE_POSITION, price: 0, unit: '件' },
    ],
  };
  return { prices: next, changed: true };
}

/** 计算当日工资
 *
 * 若传入 recordUnit（记录的计件单位）且与岗位单价的单位不同，则先将产量换算到单价对应的单位再乘以单价。
 * 例：单价 0.03 元/框，当日产量 40368 袋 → 工资 = 40368/12 * 0.03
 */
export function calcDailyWage(
  quantity: number,
  positionName: string,
  stageKey: StageKey,
  prices: StagePositionPrices,
  recordUnit?: PieceworkUnit,
  /** 行级单价覆盖（2026-09-22 需求 1）：提供时替代岗位配置单价（元/岗位单价单位） */
  overridePrice?: number,
): number {
  return roundMoney2(calcDailyWageRaw(quantity, positionName, stageKey, prices, recordUnit, overridePrice));
}

/**
 * 当日工资（未取整，2026-11-12）
 *
 * 供「按分守恒分摊」使用：先取未取整金额汇总到组，再统一分摊到分，
 * 避免每行各自取整后 Σ 与手算总额产生尾差。对外展示仍走 calcDailyWage。
 */
export function calcDailyWageRaw(
  quantity: number,
  positionName: string,
  stageKey: StageKey,
  prices: StagePositionPrices,
  recordUnit?: PieceworkUnit,
  overridePrice?: number,
): number {
  const stagePrices = prices[stageKey];
  if (!stagePrices) return 0;
  const pos = stagePrices.find(p => p.name === positionName);
  if (!pos) return 0;
  // 2026-10-24：岗位勾选「不参与本人计件工资计算」→ 工资恒为 0（产量照常记录）
  if (isPositionExcludedFromPieceWage(pos)) return 0;
  const price = isValidOverridePrice(overridePrice) ? overridePrice! : pos.price;
  const convertedQty = recordUnit
    ? convertQuantity(quantity, recordUnit, pos.unit)
    : quantity;
  return convertedQty * price;
}

/** 行级单价覆盖值是否有效（有限数且 ≥ 0） */
export function isValidOverridePrice(v: number | undefined | null): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/** 计算当日工资（含调休判断：调休时工资为 0） */
export function calcDailyWageWithLeave(
  quantity: number,
  positionName: string,
  stageKey: StageKey,
  prices: StagePositionPrices,
  isOnLeave?: boolean,
  recordUnit?: PieceworkUnit,
): number {
  if (isOnLeave) return 0;
  return calcDailyWage(quantity, positionName, stageKey, prices, recordUnit);
}

// ==================== 不参与工资核算（2026-10-24 需求） ====================

/**
 * 「不参与工资核算」两项勾选（2026-10-24 用户需求）
 *
 * ① 不参与班组长每日平均值工资计算（excludeLeaderAvg）
 *    该岗位/组别人员的当日计件工资不计入班组长/小组长平均日工资的分子与分母。
 * ② 不参与本人计件工资计算（excludePieceWage）
 *    该岗位/组别人员的计件工资恒为 0；产量与记录照常保存，
 *    仅在数据记录与其他数据监测模块展示，不进入任何工资核算。
 *
 * 判定优先级：岗位勾选 ∪ 组别勾选（任一勾选即生效）。
 */

/** 岗位是否勾选 ①不参与班组长每日平均值工资计算 */
export function isPositionExcludedFromLeaderAvg(p?: IPositionPrice): boolean {
  return p?.excludeLeaderAvg === true;
}

/** 岗位是否勾选 ②不参与本人计件工资计算 */
export function isPositionExcludedFromPieceWage(p?: IPositionPrice): boolean {
  return p?.excludePieceWage === true;
}

/** 组别是否勾选 ①不参与班组长每日平均值工资计算 */
export function isGroupExcludedFromLeaderAvg(g?: IHarvestGroup): boolean {
  return g?.excludeLeaderAvg === true;
}

/** 组别是否勾选 ②不参与本人计件工资计算 */
export function isGroupExcludedFromPieceWage(g?: IHarvestGroup): boolean {
  return g?.excludePieceWage === true;
}

/**
 * 取某条计件记录对应岗位的配置（含旧岗位名归一）。
 *
 * 归一口径与「月度计件预览总表」一致：`鲜菇采收*` → 鲜菇采收、`鲜菇包装*` → 鲜菇包装、
 * `切根分选*` → 切根分选（历史记录里存在「鲜菇采收工」这类带后缀的岗位名）。
 */
export function findPositionConfigForRecord(
  r: Pick<IStagePieceworkRecord, 'stageKey' | 'position'>,
  prices?: StagePositionPrices,
): IPositionPrice | undefined {
  const list = prices?.[r.stageKey];
  if (!list || list.length === 0) return undefined;
  const name = String(r.position ?? '').trim();
  if (!name) return undefined;
  const hit = list.find(p => p.name === name);
  if (hit) return hit;
  const alias = name.startsWith('鲜菇采收')
    ? HARVEST_MAIN_POSITION
    : name.startsWith('鲜菇包装')
      ? HARVEST_PACK_POSITION
      : name.startsWith('切根分选')
        ? HARVEST_CUT_POSITION
        : '';
  return alias ? list.find(p => p.name === alias) : undefined;
}

/** 取某条记录所属的鲜菇采收组别配置（非 harvest 记录返回 undefined） */
export function findGroupForRecord(
  r: AnyStagePieceworkRecord,
  groups?: IHarvestGroup[],
): IHarvestGroup | undefined {
  if (!isHarvestRecord(r) || !groups || groups.length === 0) return undefined;
  return groups.find(g => g.id === r.groupId);
}

/** 记录级判定：①不参与班组长每日平均值工资计算（岗位 ∪ 鲜菇采收组别 ∪ 第三阶段小组） */
export function isRecordExcludedFromLeaderAvg(
  r: AnyStagePieceworkRecord,
  prices?: StagePositionPrices,
  groups?: IHarvestGroup[],
  phase3Groups?: IPhase3Group[],
): boolean {
  if (isPositionExcludedFromLeaderAvg(findPositionConfigForRecord(r, prices))) return true;
  if (isGroupExcludedFromLeaderAvg(findGroupForRecord(r, groups))) return true;
  return isPhase3GroupExcludedFromLeaderAvg(findPhase3GroupForRecord(r, phase3Groups));
}

/** 记录级判定：②不参与本人计件工资计算（岗位 ∪ 鲜菇采收组别 ∪ 第三阶段小组） */
export function isRecordExcludedFromPieceWage(
  r: AnyStagePieceworkRecord,
  prices?: StagePositionPrices,
  groups?: IHarvestGroup[],
  phase3Groups?: IPhase3Group[],
): boolean {
  if (isPositionExcludedFromPieceWage(findPositionConfigForRecord(r, prices))) return true;
  if (isGroupExcludedFromPieceWage(findGroupForRecord(r, groups))) return true;
  return isPhase3GroupExcludedFromPieceWage(findPhase3GroupForRecord(r, phase3Groups));
}

/**
 * 第三阶段小组「岗位设置」判定（2026-10-25）：
 * 组内已勾选岗位且当前记录的岗位不在其中 → 不参与计件核算（产量与工资均不计入总表）。
 */
export function isPhase3GroupPositionDisabled(
  r: AnyStagePieceworkRecord,
  phase3Groups?: IPhase3Group[],
): boolean {
  const g = findPhase3GroupForRecord(r, phase3Groups);
  const list = (g?.enabledPositions ?? []).map(s => s.trim()).filter(Boolean);
  if (!g || list.length === 0) return false;
  return !list.includes(String(r.position ?? '').trim());
}

// ==================== 一岗多人：岗位固定单价核算模式 ====================

/** 是否为启用「一岗多人」的岗位（配置人数 2~10） */
export function isMultiHeadcountPosition(p?: IPositionPrice): boolean {
  return !!p && typeof p.multiHeadcount === 'number' && p.multiHeadcount >= 2 && p.multiHeadcount <= 10;
}

/**
 * 岗位固定单价模式：计算单人当日工资
 *
 * v1（旧公式）：单人单价 = 岗位固定单价 × 配置人数 ÷ 当日实际出勤人数
 *   例：配置 3 人、岗位单价 0.03 元/袋、实际出勤 2 人 → 单人单价 0.045 元/袋
 *   问题：配置人数 > 出勤人数时工资总额被放大（超发）。
 * v2（新公式，缺省）：单人单价 = 岗位固定单价 ÷ 当日实际出勤人数
 *   去掉"配置人数"因子，工资总额 = 产量 × 岗位单价（守恒，与出勤人数无关），
 *   总额由当日实际出勤人员均摊。
 *
 * 出勤人数 <= 0 或岗位未启用一岗多人时返回 0（调用方应兜底走人员固定单价）
 */
export type WageFormula = 'v1' | 'v2';

export function calcPositionModeWage(params: {
  quantity: number;
  positionName: string;
  stageKey: StageKey;
  prices: StagePositionPrices;
  recordUnit?: PieceworkUnit;
  /** 当日该岗位实际出勤人数（非调休记录数） */
  attendCount: number;
  /** 工资公式版本：'v1' 旧公式（含配置人数因子）；'v2' 新公式（缺省，总额守恒） */
  formula?: WageFormula;
}): number {
  return roundMoney2(calcPositionModeWageRaw(params));
}

/** 岗位固定单价模式：单人当日工资（未取整，2026-11-12，供按分守恒分摊） */
export function calcPositionModeWageRaw(params: {
  quantity: number;
  positionName: string;
  stageKey: StageKey;
  prices: StagePositionPrices;
  recordUnit?: PieceworkUnit;
  attendCount: number;
  formula?: WageFormula;
}): number {
  const { quantity, positionName, stageKey, prices, recordUnit, attendCount, formula = 'v2' } = params;
  const pos = prices[stageKey]?.find(p => p.name === positionName);
  if (!pos || !isMultiHeadcountPosition(pos) || attendCount <= 0) return 0;
  // 2026-10-24：②不参与本人计件工资计算 → 工资恒为 0
  if (isPositionExcludedFromPieceWage(pos)) return 0;
  const convertedQty = recordUnit
    ? convertQuantity(quantity, recordUnit, pos.unit)
    : quantity;
  const unitPrice = formula === 'v1'
    ? (pos.price * pos.multiHeadcount!) / attendCount
    : pos.price / attendCount;
  return convertedQty * unitPrice;
}

// ==================== 硬共享产量：单价（元/架）岗位（2026-09-21） ====================

/**
 * 是否为「硬共享产量」岗位：岗位单价单位 = 架。
 * 元/架 岗位默认多人协作——【核算为共享产量，不共享单价】（2026-09-22 口径）：
 * 无需配置一岗多人，当日多人出勤时产量均分、单价不变。
 */
export function isHardSharePosition(p?: IPositionPrice): boolean {
  return !!p && p.unit === '架';
}

/**
 * 硬共享产量工资（单价（元/架）岗位，不设置一岗多人的前提下）：
 *   共享产量 = 换算后产量 ÷ 当日该岗位实际出勤人数；单人工资 = 共享产量 × 单价（2026-09-22 口径）。
 *   单价默认取岗位/单价/默认人员设置中的默认单价，单日核算时可用 overridePrice 按行修改（同普通岗位；
 *   一岗多人岗位不适用行级修改）。
 *   例：2 人共转 55 架（两行均录 55），单价 P 元/架 → 每人 55÷2 架 × P 元/架。
 * 出勤人数 <= 0 时返回 0（调用方应兜底走人员固定单价）。
 */
export function calcHardShareWage(params: {
  quantity: number;
  positionName: string;
  stageKey: StageKey;
  prices: StagePositionPrices;
  recordUnit?: PieceworkUnit;
  /** 当日该岗位实际出勤人数（非调休行数，含顶岗） */
  attendCount: number;
  /** 行级单价覆盖（2026-09-22 需求 1）：提供时替代岗位配置单价 */
  overridePrice?: number;
}): number {
  return roundMoney2(calcHardShareWageRaw(params));
}

/** 硬共享产量工资（未取整，2026-11-12，供按分守恒分摊） */
export function calcHardShareWageRaw(params: {
  quantity: number;
  positionName: string;
  stageKey: StageKey;
  prices: StagePositionPrices;
  recordUnit?: PieceworkUnit;
  attendCount: number;
  overridePrice?: number;
}): number {
  const { quantity, positionName, stageKey, prices, recordUnit, attendCount, overridePrice } = params;
  const pos = prices[stageKey]?.find(p => p.name === positionName);
  if (!pos || attendCount <= 0) return 0;
  // 2026-10-24：②不参与本人计件工资计算 → 工资恒为 0
  if (isPositionExcludedFromPieceWage(pos)) return 0;
  const price = isValidOverridePrice(overridePrice) ? overridePrice : pos.price;
  const convertedQty = recordUnit
    ? convertQuantity(quantity, recordUnit, pos.unit)
    : quantity;
  return convertedQty / attendCount * price;
}

// ==================== 前段统一计件规则（2026-09-15 重建） ====================

/**
 * 前段（第一/二/三阶段）统一工资规则：
 *  - 单人单岗：工资 = 产量 × 岗位单价（袋↔框换算照常，由 recordUnit → 岗位单价单位）
 *  - 一岗多人：单人工资 = 岗位单价 × 产量 ÷ 当日在岗人数（与后段鲜菇采收计件逻辑一致，总额守恒）
 *
 * 产量来源：每日默认产能（前段行产量由默认产能统一驱动，不再单独编辑）。
 */
export function calcFrontRowWage(params: {
  quantity: number;
  positionName: string;
  stageKey: StageKey;
  prices: StagePositionPrices;
  recordUnit?: PieceworkUnit;
  /** 当日该岗位在岗人数（非调休行数，含顶岗）；仅一岗多人岗位使用 */
  attendCount: number;
  /** 行级单价覆盖（2026-09-22 需求 1）：仅对非一岗多人生效 */
  overridePrice?: number;
}): number {
  return roundMoney2(calcFrontRowWageRaw(params));
}

/** 前段单行工资（未取整，2026-11-12，供按分守恒分摊） */
export function calcFrontRowWageRaw(params: {
  quantity: number;
  positionName: string;
  stageKey: StageKey;
  prices: StagePositionPrices;
  recordUnit?: PieceworkUnit;
  attendCount: number;
  overridePrice?: number;
}): number {
  const { quantity, positionName, stageKey, prices, recordUnit, attendCount, overridePrice } = params;
  const pos = prices[stageKey]?.find(p => p.name === positionName);
  if (!pos) return 0;
  // 2026-10-24：②不参与本人计件工资计算 → 工资恒为 0（产量照常记录）
  if (isPositionExcludedFromPieceWage(pos)) return 0;
  if (isMultiHeadcountPosition(pos)) {
    return calcPositionModeWageRaw({
      quantity,
      positionName,
      stageKey,
      prices,
      recordUnit,
      attendCount,
      formula: 'v2',
    });
  }
  // 硬共享产量（2026-09-22 口径）：单价（元/架）岗位核算为共享产量（产量均分、单价不变），单价可按行覆盖
  if (isHardSharePosition(pos)) {
    return attendCount > 0
      ? calcHardShareWageRaw({ quantity, positionName, stageKey, prices, recordUnit, attendCount, overridePrice })
      : calcDailyWageRaw(quantity, positionName, stageKey, prices, recordUnit, overridePrice);
  }
  return calcDailyWageRaw(quantity, positionName, stageKey, prices, recordUnit, overridePrice);
}

/**
 * 第三阶段「未分组记录」是否为共享产量岗位（2026-10-25 修订）
 *
 * 岗位单价设置里配了「一岗多人」（配置人数 2~10），或单价单位为「元/架」（硬共享）的岗位，
 * 产量由多人共用一份 → 按当日在岗人数均分核算；其余岗位按单人产量核算。
 */
export function isPhase3SharedPosition(p?: IPositionPrice): boolean {
  return isMultiHeadcountPosition(p) || isHardSharePosition(p);
}

/**
 * 第三阶段「产量按 1 位小数录入/核算」的岗位（2026-12-30 用户需求：喷水）
 *
 * 第三阶段其余岗位统一为整数口径（整袋），只有喷水允许 1 位小数；
 * 输入、均分、月度重算、行内人工产量都必须走同一判定，避免某处仍按整数截断。
 */
export function isPhase3OneDecimalPosition(name: string | undefined | null): boolean {
  return (name ?? '').trim().includes('喷水');
}

/** 转非负、保留 1 位小数（NaN / 负数 → 0；供喷水这类 0.1 精度岗位使用） */
export function toNonNegativeQty1(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(v * 10) / 10;
}

/**
 * 前段单行工资（2026-10-25 第三阶段共享口径修复 —— 统一入口）
 *
 * 第三阶段的「共享」有两种：
 *   ① **小组产量**：组产量在小组卡片统一录入，调用方先按组内该岗位非调休人数均分成
 *      个人产量再传入（此时工资 = 个人产量 × 岗位单价，本函数不再二次均分）；
 *   ② **岗位级共享**：岗位单价设置里配了「一岗多人」（配置人数 2~10）或「元/架」硬共享的岗位，
 *      产量按当日在岗人数均分（`isPhase3SharedPosition()`）。
 * 只有**其它未分组记录**才按单人产量核算（不按在岗人数均分、不跨行同步）。
 * 第一/第二阶段的共享口径（一岗多人均分、元/架硬共享）保持不变。
 */
export function calcFrontRecordWage(params: {
  quantity: number;
  positionName: string;
  stageKey: StageKey;
  prices: StagePositionPrices;
  recordUnit?: PieceworkUnit;
  /** 当日该岗位在岗人数（非调休行数，含顶岗）；单人岗位不使用 */
  attendCount: number;
  /** 行级单价覆盖（仅对非一岗多人生效） */
  overridePrice?: number;
}): number {
  return roundMoney2(calcFrontRecordWageRaw(params));
}

/** 前段单行工资（未取整，2026-11-12，供按分守恒分摊） */
export function calcFrontRecordWageRaw(params: {
  quantity: number;
  positionName: string;
  stageKey: StageKey;
  prices: StagePositionPrices;
  recordUnit?: PieceworkUnit;
  attendCount: number;
  overridePrice?: number;
}): number {
  const { quantity, positionName, stageKey, prices, recordUnit, attendCount, overridePrice } = params;
  // 第三阶段：仅「一岗多人 / 元·架硬共享」岗位保留共享均分，其余为单人产量 × 单价
  if (stageKey === 'phase3') {
    const pos = prices[stageKey]?.find(p => p.name === positionName);
    if (!isPhase3SharedPosition(pos)) {
      return calcDailyWageRaw(quantity, positionName, stageKey, prices, recordUnit, overridePrice);
    }
  }
  return calcFrontRowWageRaw({ quantity, positionName, stageKey, prices, recordUnit, attendCount, overridePrice });
}

// ==================== F2：工资公式版本管理与全量重算 ====================

/** localStorage 键：工资公式生效模式（'v1' 维持旧公式 | 'v2' 新公式） */
export const STAGE_WAGE_FORMULA_MODE_KEY = 'stage_wage_formula_mode';
/** localStorage 键：工资公式数据版本标记（一次性全量重算迁移标记） */
export const STAGE_WAGE_FORMULA_VERSION_KEY = 'stage_wage_formula_version';
/** localStorage 键：公式迁移前的原记录备份（可回退） */
export const STAGE_PIECEWORK_RECORDS_BACKUP_WAGEV1_KEY = 'stage_piecework_records_backup_wagev1';

/** 加载工资公式模式（缺省 v2 新公式） */
export function loadWageFormulaMode(): WageFormula {
  try {
    const raw = localStorage.getItem(STAGE_WAGE_FORMULA_MODE_KEY);
    if (raw === 'v1' || raw === 'v2') return raw;
  } catch { /* ignore */ }
  return 'v2';
}

/** 保存工资公式模式 */
export function saveWageFormulaMode(mode: WageFormula): void {
  try { localStorage.setItem(STAGE_WAGE_FORMULA_MODE_KEY, mode); } catch { /* ignore */ }
}

/**
 * 按指定公式对全部 position 模式 + 一岗多人生效的记录全量重算工资
 *
 * 统计每个 阶段+日期+岗位 的实际出勤人数（非调休），对启用一岗多人的岗位的
 * 非调休记录按 formula 重算 dailyWage。幂等：重复执行结果一致。
 *
 * @returns 重算后的新数组（若无变化返回原数组引用）
 */
export function recalcAllPositionModeRecords(
  records: AnyStagePieceworkRecord[],
  prices: StagePositionPrices,
  formula: WageFormula,
): AnyStagePieceworkRecord[] {
  // 统计每个 阶段|日期|岗位 的出勤人数
  const counts = new Map<string, number>();
  for (const r of records) {
    if (r.stageKey === 'harvest' || r.isOnLeave) continue;
    const c = r as IStagePieceworkRecord;
    const k = `${c.stageKey}|${c.year}-${c.month}-${c.day}|${c.position}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }

  // 2026-11-12：先取未取整金额，再按「阶段|日期|岗位」按分守恒分摊（Σ 与手算总量一致）
  const entries: Array<{ row: IStagePieceworkRecord; key: string | null; raw: number }> = [];
  for (const r of records) {
    if (r.stageKey === 'harvest' || r.isOnLeave) continue;
    const c = r as IStagePieceworkRecord;
    const posCfg = prices[c.stageKey]?.find(p => p.name === c.position);
    /** 2026-11-26：采收下架走专用公式，与「一岗多人」开关、公式版本都无关 */
    const isDown = isDownMachinePosition(c.position);
    if (!isDown && !isMultiHeadcountPosition(posCfg)) continue;
    const k = `${c.stageKey}|${c.year}-${c.month}-${c.day}|${c.position}`;
    const attendCount = counts.get(k) || 0;
    entries.push({
      row: c,
      key: k,
      raw: isDown
        ? calcDownMachineWageRaw({
            quantity: c.quantity,
            positionName: c.position,
            stageKey: c.stageKey,
            prices,
            recordUnit: c.unit,
            attendCount,
          })
        : calcPositionModeWageRaw({
            quantity: c.quantity,
            positionName: c.position,
            stageKey: c.stageKey,
            prices,
            recordUnit: c.unit,
            attendCount,
            formula,
          }),
    });
  }
  const wageById = allocateWageCents(entries);

  let changed = false;
  const next = records.map(r => {
    const wage = wageById.get((r as IStagePieceworkRecord).id);
    if (wage === undefined) return r;
    const c = r as IStagePieceworkRecord;
    if (Math.abs(wage - c.dailyWage) > 0.004) {
      changed = true;
      return { ...c, dailyWage: wage };
    }
    return r;
  });
  return changed ? next : records;
}

/**
 * 一次性工资公式迁移（v0.1.990 新公式全量重算历史）
 *
 * 业务决策：新公式「每人工资 = 产量 × 岗位单价 ÷ 当日实际出勤人数」不仅对新日期
 * 生效，还要对历史所有一岗多人岗位工资记录全量重算。
 *
 * 实现：
 *  1. 检测数据版本标记 stage_wage_formula_version；首检时：
 *  2. 将原记录完整备份到 stage_piecework_records_backup_wagev1（失败可回退）；
 *  3. 按 loadWageFormulaMode() 当前模式对 position 模式且 multiHeadcount 生效的
 *     所有记录一次性重算；
 *  4. 写入版本标记，之后不再重复执行。
 *
 * 幂等、可重复调用；重算失败时抛出异常且不写版本标记（下次启动重试）。
 *
 * @returns 若发生重算返回重算后的记录数组（调用方应将其持久化并刷新 UI），否则返回 null
 */
export function ensureWageFormulaMigration(
  records: AnyStagePieceworkRecord[],
  prices: StagePositionPrices,
): AnyStagePieceworkRecord[] | null {
  try {
    if (localStorage.getItem(STAGE_WAGE_FORMULA_VERSION_KEY)) return null;

    // 备份原记录（仅首次，供人工回退）
    // 2026-11-27：与主记录一致走压缩存储，避免「主记录 + 备份」两份明文
    // 同时占用 ~9MB 配额导致两者都写不进去。
    try {
      writeCompressedJson(
        STAGE_PIECEWORK_RECORDS_BACKUP_WAGEV1_KEY,
        JSON.stringify(records),
      );
    } catch (err) {
      // 备份失败不阻塞迁移，但给出明显日志
      console.error('[stagePiecework] 工资公式迁移备份失败（记录未备份）:', err);
    }

    const formula = loadWageFormulaMode();
    const next = recalcAllPositionModeRecords(records, prices, formula);
    localStorage.setItem(STAGE_WAGE_FORMULA_VERSION_KEY, 'v2-recalc-1');
    if (next !== records) {
      saveStagePieceworkRecordsV2(next);
      console.log('[stagePiecework] 工资公式迁移完成（全量重算，公式：' + formula + '），原记录已备份至 ' + STAGE_PIECEWORK_RECORDS_BACKUP_WAGEV1_KEY);
      return next;
    }
    return null;
  } catch (err) {
    console.error('[stagePiecework] 工资公式迁移失败:', err);
    return null;
  }
}

// ==================== F1：前段第二阶段默认产量继承 ====================

/**
 * 计算前一天日期（自然跨月/跨年）
 */
export function getPrevDay(
  y: number,
  m: number,
  d: number,
): { year: number; month: number; day: number } {
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() - 1);
  return { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() };
}

/**
 * 读取前段第二阶段（phase2）应继承的"第一阶段昨日"生效产能
 *
 * 规则：phase2 在未手动设置默认产量时，默认取 phase1 昨日（D-1）的默认产量；
 * 昨日无记录或值为 0 → 视为空（返回 undefined），phase2 默认产量为空、允许手动输入。
 * 读取即计算（不做快照固化），昨日补录/修改时本值自动刷新。
 * 单位处理：不做 袋↔框 换算，数值直传（与 drying→harvest 联动口径一致）。
 *
 * @param map 默认产量映射（loadDefaultQuantities() 结果）
 * @returns 继承的产量值（>0），无可用继承时返回 undefined
 */
export function getInheritedPhase2Default(
  map: DefaultQuantityMap,
  y: number,
  m: number,
  d: number,
): number | undefined {
  const prev = getPrevDay(y, m, d);
  const val = map[makeDefaultQuantityKey('phase1', prev.year, prev.month, prev.day)];
  return typeof val === 'number' && val > 0 ? val : undefined;
}

/** 阶段计件核算方式：person=人员固定单价（默认）；position=岗位固定单价（一岗多人） */
export type WageCalcMode = 'person' | 'position';

/** localStorage 键：阶段计件核算方式 */
export const STAGE_WAGE_CALC_MODE_KEY = 'stage_wage_calc_mode';

/** 加载核算方式 */
export function loadWageCalcMode(): WageCalcMode {
  try {
    const raw = localStorage.getItem(STAGE_WAGE_CALC_MODE_KEY);
    if (raw === 'person' || raw === 'position') return raw;
  } catch { /* ignore */ }
  return 'person';
}

/** 保存核算方式 */
export function saveWageCalcMode(mode: WageCalcMode): void {
  try { localStorage.setItem(STAGE_WAGE_CALC_MODE_KEY, mode); } catch { /* ignore */ }
}

/** 月度汇总 */
export interface IMonthlySummaryRow {
  name: string;
  position: string;
  /** 各阶段产量合计 */
  quantities: Record<StageKey, number>;
  /** 各阶段工资合计 */
  wages: Record<StageKey, number>;
  /** 总工资 */
  totalWage: number;
}

/** 按月度汇总阶段计件数据 */
export function calcMonthlySummary(
  records: IStagePieceworkRecord[],
  year: number,
  month: number,
): IMonthlySummaryRow[] {
  const monthRecords = records.filter(r => r.year === year && r.month === month);

  // 按姓名+岗位分组
  const groupMap = new Map<string, IMonthlySummaryRow>();
  // 2026-11-12：含自定义分区（模块级取一次，避免逐行重复读 localStorage）
  const allStageConfigs = getAllStagePieceworkConfigs();

  for (const r of monthRecords) {
    const key = `${r.name}__${r.position}`;
    if (!groupMap.has(key)) {
      const emptyQ: Record<string, number> = {};
      const emptyW: Record<string, number> = {};
      allStageConfigs.forEach(c => {
        emptyQ[c.key] = 0;
        emptyW[c.key] = 0;
      });
      groupMap.set(key, {
        name: r.name,
        position: r.position,
        quantities: emptyQ as Record<StageKey, number>,
        wages: emptyW as Record<StageKey, number>,
        totalWage: 0,
      });
    }
    const row = groupMap.get(key)!;
    // 2026-11-13：分区被删除后其历史记录仍会保留，stageKey 可能不在 allStageConfigs 里，
    // 直接 += 会得到 NaN（undefined + number），这里按 0 兜底。
    row.quantities[r.stageKey] = (row.quantities[r.stageKey] || 0) + r.quantity;
    row.wages[r.stageKey] = (row.wages[r.stageKey] || 0) + r.dailyWage;
    row.totalWage += r.dailyWage;
  }

  // 保留两位小数
  const rows = Array.from(groupMap.values());
  rows.forEach(r => {
    for (const k of Object.keys(r.quantities)) {
      const q = r.quantities[k as StageKey];
      if (typeof q === 'number' && Number.isFinite(q)) r.quantities[k as StageKey] = Number(q.toFixed(2));
      else r.quantities[k as StageKey] = 0;
    }
    for (const k of Object.keys(r.wages)) {
      const w = r.wages[k as StageKey];
      if (typeof w === 'number' && Number.isFinite(w)) r.wages[k as StageKey] = Number(w.toFixed(2));
      else r.wages[k as StageKey] = 0;
    }
    r.totalWage = Number(r.totalWage.toFixed(2));
  });

  return rows.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
}

// ==================== 鲜菇采收计件（Harvest）专用扩展 ====================

/** localStorage key：鲜菇采收组别配置 */
export const HARVEST_GROUPS_KEY = 'stage_harvest_groups';

/** 鲜菇采收组别配置 */
/** 岗位上下班时间（2026-11-05）：24 小时制 HH:mm */
export interface IPositionWorkTime {
  start: string;
  end: string;
}

/**
 * 默认上下班时间（2026-11-06 调整）
 *
 * 开始时间固定 07:30（出勤基础 8 小时）；
 * 结束时间**留空 = 按考勤自动推算**：
 *   当日出勤总小时 = 8 + 加班小时 → 下班 = 07:30 + 8 + 加班小时
 * 显式填写结束时间则作为岗位窗口上限（效率分母取交集）。
 */
export const POSITION_WORK_DEFAULT: IPositionWorkTime = { start: '07:30', end: '' };
export const POSITION_BASE_HOURS = 8;
/** 出勤基础上班时间（分钟），用于把「出勤 + 加班」折算成下班时刻 */
export const ATTEND_DAY_START = '07:30';
export const ATTEND_DAY_START_MINUTES = 7 * 60 + 30;

/** 'HH:mm' → 当日分钟数；非法/空返回 null */
export function parseHmToMinutes(value?: string): number | null {
  if (!value) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(mi)) return null;
  if (h < 0 || h > 24 || mi < 0 || mi > 59) return null;
  return h * 60 + mi;
}

/**
 * 单人工时（小时）= 结束 - 开始；end ≤ start 视为跨零点（+24h）。
 * 非法 / 未配置 → 8 小时（出勤基础小时）。
 */
export function calcWorkHours(time?: IPositionWorkTime | null): number {
  const s = parseHmToMinutes(time?.start);
  const e = parseHmToMinutes(time?.end);
  if (s === null || e === null) return POSITION_BASE_HOURS;
  const diff = e > s ? e - s : e + 24 * 60 - s;
  const hours = diff / 60;
  return hours > 0 ? Number(hours.toFixed(4)) : POSITION_BASE_HOURS;
}

/**
 * 取某组某岗位的上下班时间（2026-11-07：支持按日期）
 *
 * 取值优先级：
 *   1. positionTimesByDate[date][position] —— 该日期的专属设置
 *   2. positionTimes[position]             —— 组级通用（历史数据，作为所有日期的兜底）
 *   3. POSITION_WORK_DEFAULT               —— 07:30 开始 / 结束自动
 */
export function resolvePositionWorkTime(
  group: IHarvestGroup | undefined,
  position: string,
  date?: string,
): IPositionWorkTime {
  if (date) {
    const byDate = group?.positionTimesByDate?.[date]?.[position];
    if (byDate) return byDate;
  }
  return group?.positionTimes?.[position] || POSITION_WORK_DEFAULT;
}

/** 取某组某岗位的单人工时（小时）；未配置 → 8 */
export function resolvePositionWorkHours(
  group: IHarvestGroup | undefined,
  position: string,
  date?: string,
): number {
  return calcWorkHours(resolvePositionWorkTime(group, position, date));
}

/** 该组在指定日期是否已单独保存过岗位时间（用于界面提示「已缓存」） */
export function hasPositionTimesOnDate(group: IHarvestGroup | undefined, date: string): boolean {
  const map = group?.positionTimesByDate?.[date];
  return !!map && Object.keys(map).length > 0;
}

/** 效率结果：产量 / 出勤总小时 */
export interface IEfficiencyResult {
  /** 产量（采收 kg / 包装件 / 岗位件都可能） */
  output: number;
  /** 出勤总小时 = Σ 参与人数 × 岗位单人工时 */
  hours: number;
  /** 效率 = output / hours；hours = 0 时为 0 */
  perHour: number;
  /** 参与人数 */
  laborCount: number;
  /** 已配置时间才算「有工时」（否则为 8h 兜底，UI 可提示） */
}

/** 按「产量 / 出勤总小时」组装效率结果 */
export function buildEfficiency(output: number, hours: number, laborCount: number): IEfficiencyResult {
  const o = Math.max(0, Number(output) || 0);
  const h = Math.max(0, Number(hours) || 0);
  return {
    output: o,
    hours: Number(h.toFixed(2)),
    perHour: h > 0 ? Number((o / h).toFixed(2)) : 0,
    laborCount,
  };
}

/** 考勤记录的最小形状（避免与 personnel 循环依赖） */
export interface IAttendanceLike {
  status?: string;
  overtimeHours?: number;
}

/**
 * 个人当日出勤总小时（2026-11-06 效率口径）
 *
 *   出勤 + 加班时间 = 8 小时 + 加班小时
 *   下班时刻 = 07:30 + 8 + 加班小时
 *
 * - full（出勤）/ 其他 → 8 + 加班
 * - half（半天）→ 4 + 加班
 * - rest（调休）/ leave（请假）/ absent（缺勤）→ 0（不参与效率分母）
 * - **无考勤记录 → 8 小时兜底**（没录考勤时按正常出勤计，避免效率全部为 0）
 */
export function calcPersonAttendHours(rec?: IAttendanceLike | null): number {
  if (!rec || !rec.status) return POSITION_BASE_HOURS;
  const ot = Math.max(0, Number(rec.overtimeHours) || 0);
  switch (rec.status) {
    case 'absent':
    case 'leave':
    case 'rest':
      return 0;
    case 'half':
      return POSITION_BASE_HOURS / 2 + ot;
    default:
      return POSITION_BASE_HOURS + ot;
  }
}

/**
 * 个人在某岗位的实际出勤小时（2026-11-06 效率分母）
 *
 * 两种口径（同一函数内切换）：
 *  A. 结束时间**留空（自动）** → 直接用该人当日出勤总小时（8 + 加班），
 *     即"结束时间按考勤推算"：下班时刻 = 07:30 + 8 + 加班小时；
 *  B. 显式填写了开始/结束 → 用当日设置的小时（结束 - 开始），
 *     同岗位所有人共用这一时长（"按照当日设置的小时进行计算"）。
 *
 * 当日未出勤（调休/请假/缺勤）→ 0，不进入效率分母。
 */
export function calcPersonPositionHours(
  personHours: number,
  time?: IPositionWorkTime | null,
): number {
  const h = Math.max(0, Number(personHours) || 0);
  if (h <= 0) return 0;
  const endMin = parseHmToMinutes(time?.end);
  // A. 结束时间留空 → 按考勤推算（个人出勤总小时）
  if (endMin === null) return Number(h.toFixed(4));
  // B. 已设置窗口 → 用当日设置的小时
  const fixed = calcWorkHours(time);
  return fixed > 0 ? Number(fixed.toFixed(4)) : Number(h.toFixed(4));
}

export interface IHarvestGroup {
  /** 唯一标识 */
  id: string;
  /** 组别名称，如「采收一组」 */
  name: string;
  /** 组员姓名列表，每组 3~4 人 */
  members: string[];
  /**
   * 是否为「异常记录组」（2026-09-22 需求 2）：鲜菇零售 / 赠送等特殊组别，
   * 其采菇产量未进入烘干工序——烘干包装计件的默认产量联动时自动扣除该组当日产量。
   */
  isException?: boolean;
  /**
   * 岗位显示设置（2026-10-19 新增）
   *
   * 该组参与计件计算/在鲜菇采收表中显示产量录入的岗位名（来自「岗位/单价设置」的鲜菇采收岗位）。
   * undefined = 未配置，按「全部已配置岗位」处理（向后兼容）。
   */
  enabledPositions?: string[];
  /**
   * 不参与「班组长每日平均值工资」计算（2026-10-24 新增）
   *
   * 勾选后：本组人员的当日计件工资不计入班组长/小组长平均日工资的分子与分母。
   */
  excludeLeaderAvg?: boolean;
  /**
   * 不参与「本人计件工资」计算（2026-10-24 新增）
   *
   * 勾选后：本组人员的计件工资恒为 0（产量与记录照常保存展示，不参与工资核算）。
   */
  excludePieceWage?: boolean;
  /**
   * 各岗位当日上下班时间（2026-11-05 新增）
   *
   * key = 岗位名，value = { start: 'HH:mm', end: 'HH:mm' }（24 小时制，分钟按 10 分钟一档）。
   * 用于计算「出勤总小时」，进而算出效率（产量 ÷ 出勤总小时）。
   *  - 未配置 → 默认 08:00-16:00 = 8 小时/人；
   *  - 支持跨零点（end < start 视为次日，时长 +24h）；
   *  - 加班 = 把结束时间往后调（如 18:30 → 10.5 小时），不做额外加成。
   */
  positionTimes?: Record<string, IPositionWorkTime>;
  /**
   * 按日期缓存的岗位上下班时间（2026-11-07 新增）
   *
   * key = 'YYYY-MM-DD'，value = { 岗位名: { start, end } }。
   * 在「鲜菇采收组别配置」里选定日期后填写，即写入该日期；
   * 切回该日期时自动回填（可在组别配置中随时调阅/修改）。
   *
   * 取值优先级：positionTimesByDate[date] → positionTimes（组级通用兜底）→ 默认 07:30/自动。
   * 因此**历史数据零迁移**：未按日期配置过的日期，沿用原来的组级时间。
   */
  positionTimesByDate?: Record<string, Record<string, IPositionWorkTime>>;
}

/** 默认鲜菇采收组别（首次初始化用）：默认 12 组，每组默认 3 人（空名占位，待用户填写） */
const HARVEST_DEFAULT_GROUP_NAMES = [
  '采收一组', '采收二组', '采收三组', '采收四组',
  '采收五组', '采收六组', '采收七组', '采收八组',
  '采收九组', '采收十组', '采收十一组', '采收十二组',
];
export const DEFAULT_HARVEST_GROUPS: IHarvestGroup[] = HARVEST_DEFAULT_GROUP_NAMES.map((name, i) => ({
  id: `hg-${i + 1}`,
  name,
  members: ['', '', ''], // 每组默认 3 人（空名占位）
}));

/** 鲜菇采收计件记录（stageKey = 'harvest' 时使用）
 *
 * 批次化数据模型（v2，与"总产能一/总产能二"两批次展示结构对齐）：
 *  - batchPrimaryTotalYield（总产能一）: 全员参与的批次总产量（kg），组内所有人（含请假）共享
 *  - batchSecondaryTotalYield（总产能二）: 未请假人员额外补充的批次总产量（kg），仅未请假人员共享；无请假时为 0
 *  工资公式：
 *    人均产能_primary = batchPrimaryTotalYield / 组人数
 *    人均产能_secondary = batchSecondaryTotalYield / 未请假人数（仅未请假人员）
 *    请假人员工资 = 人均产能_primary × P
 *    未请假人员工资 = 人均产能_primary × P + 人均产能_secondary × P
 */
export interface IHarvestRecord {
  id: string;
  stageKey: 'harvest';
  year: number;
  month: number;
  day: number;
  groupId: string;
  seq: number;
  name: string;
  position: string;
  unit: 'kg';
  hasLeave: boolean;
  isOnLeave: boolean;
  /**
   * 是否外包（2026-11-14）：工资与产量照常计算，但不计入班组长每日平均工资；
   * 也不参与「同一人同一天只能在一个模块计件」的跨模块重复判定。
   */
  isOutsourced?: boolean;

  /** v1 遗留字段：批次一总产量（kg），语义等同 batchPrimaryTotalYield，保留向后兼容 */
  baseGroupYield: number;
  /** v1 遗留字段：本人实际采收产量（kg），展示时不直接使用，仅保留兼容 */
  personalYield: number;
  /** v1 遗留字段：已改名为 batchSecondaryTotalYield，保留旧名供老数据迁移 */
  overtimeTotalYield: number;

  // ============ v2 批次化字段（推荐使用，UI 按此展开） ============
  /** 批次一（总产能一）总产量：全员参与，组级共享 */
  batchPrimaryTotalYield: number;
  /** 批次二（总产能二）总产量：仅未请假人员参与，组级共享；无请假时为 0 */
  batchSecondaryTotalYield: number;

  /**
   * 鲜菇包装（件）· 组级共享产量（2026-10-19 新增，2026-11-05 批次化）
   *
   * = 批次一（下班前）：填整数件，组级共享，按当日**未请假人数**均分（含提前下班的人，照拿）。
   * 工资 = 共享件数 × 「鲜菇包装」岗位单价 ÷ 人数（见 freshPackAffectsWage）。
   */
  freshPackPieces?: number;
  /**
   * 鲜菇包装 · 批次二（下班后）件数（2026-11-05 新增）
   *
   * 与鲜菇采收、切根分选等自定义岗位完全一致：只分给**未在包装环节提前下班**的人。
   * 老数据无此字段 → 按 0 处理，个人产量仍为 批一 ÷ 人数，工资与升级前一致（零迁移）。
   */
  freshPackSecondaryPieces?: number;
  /**
   * 本行的鲜菇包装产量是否影响个人工资（2026-10-19 新增，默认 true）
   *
   * 场景：有人提前下班时，可把这笔共享产量从他的工资里剔除（取消勾选），
   * 该行不计入包装工资，也不参与包装产量的人数均分。
   */
  freshPackAffectsWage?: boolean;

  /**
   * 各岗位组级当日产量（2026-10-19 新增）
   *
   * key = 岗位名，value = 当日该组产量（组内每行冗余同一份）。
   * 鲜菇采收/鲜菇包装分别由 batchPrimary+batchSecondary / freshPackPieces 派生，其余岗位为人工录入。
   */
  positionYields?: Record<string, number>;

  /**
   * 各岗位「批次二（下班后）产量」（2026-11-05 新增）
   *
   * key = 岗位名，value = 该岗位在「有人提前下班之后」继续产出的组级产量（组内每行冗余同一份）。
   * 与 positionYields（批次一 = 下班前产量）配对，完整对齐鲜菇采收的批次一/批次二模型：
   *  - 批次一 positionYields      → 按当日未请假人数均分（含提前下班的人，照拿）
   *  - 批次二 positionSecondaryYields → 只分给未在该岗位提前下班的人
   * 缺省（老数据）= 0，工资与升级前完全一致。
   */
  positionSecondaryYields?: Record<string, number>;

  /**
   * 各岗位「提前下班」标记（2026-11-05 新增，鲜菇采收表「岗位名+记录」列）
   *
   * key = 岗位名，value = true 表示该员工在该岗位提前下班：
   *  - 仍参与**批次一（下班前）**产量分摊、照拿批次一工资（与鲜菇采收口径一致）；
   *  - 不再参与**批次二（下班后）**产量分摊，也拿不到批次二工资。
   * 缺省 / 未命中 = 未提前下班，两个批次都参与（老数据无此字段 → 行为与升级前完全一致）。
   * 鲜菇包装的「提前下班」沿用既有字段 freshPackAffectsWage（false = 提前下班），保证历史数据不变。
   */
  positionLeaveFlags?: Record<string, boolean>;

  /**
   * 岗位维度明细（2026-10-19 新增，由 recalcHarvestWages 写入）
   *
   * key = 岗位名（鲜菇采收 / 鲜菇包装 / 切根分选 / 自定义岗位）
   *  - yield：该岗位当日组级产量（组内每行冗余同一份）
   *  - qty  ：本行分得的个人产量（用于「本月计件总产量」之外的分岗位产量列）
   *  - wage ：本行从该岗位分得的工资
   * dailyWage = Σ positionDetail[*].wage
   */
  positionDetail?: Record<string, IHarvestPositionDetail>;

  /** 当日工资：由 recalcHarvestWage 计算后写入 */
  dailyWage: number;
}

/** 鲜菇采收 · 单个岗位在一行上的明细 */
export interface IHarvestPositionDetail {
  /** 组级当日产量 */
  yield: number;
  /** 本行分得的个人产量 */
  qty: number;
  /** 本行分得的工资（元） */
  wage: number;
}

/** 任意阶段计件记录的联合类型（通用持久化使用） */
export type AnyStagePieceworkRecord = IStagePieceworkRecord | IHarvestRecord;

/** 判断记录是否为 Harvest 专用结构 */
export function isHarvestRecord(r: AnyStagePieceworkRecord): r is IHarvestRecord {
  return (r as AnyStagePieceworkRecord).stageKey === 'harvest' &&
    typeof (r as IHarvestRecord).groupId === 'string';
}

/** 加载鲜菇采收组别配置（若已存配置不足 12 组，自动补齐到 12 组） */
export function loadHarvestGroups(): IHarvestGroup[] {
  const MIN_GROUPS = DEFAULT_HARVEST_GROUPS.length; // 12
  const padArr = (arr: IHarvestGroup[]): IHarvestGroup[] => {
    if (arr.length >= MIN_GROUPS) return arr;
    const existingNames = new Set(arr.map(g => g.name));
    const existingIds = new Set(arr.map(g => g.id));
    const next = [...arr];
    for (const dg of DEFAULT_HARVEST_GROUPS) {
      if (next.length >= MIN_GROUPS) break;
      if (existingNames.has(dg.name)) continue;
      // 生成不冲突的 id
      let id = dg.id;
      let n = 1;
      while (existingIds.has(id)) { id = `${dg.id}-${n++}`; }
      existingIds.add(id);
      next.push({ id, name: dg.name, members: ['', '', ''] });
    }
    // 仍不足（理论上不会，DEFAULT 有 12 个），兜底补"采收X组"
    while (next.length < MIN_GROUPS) {
      next.push({ id: `hg-extra-${next.length + 1}`, name: `采收${next.length + 1}组`, members: ['', '', ''] });
    }
    return next;
  };

  try {
    // 2026-12-01 修复：改为「压缩感知」读取。
    // 0.3.98 的下载还原曾把设置项写成 __MOGU_GZ1__ 压缩格式，此处原先直接 JSON.parse，
    // 解析失败 → 静默回落默认 12 组 → 页面挂载后又被 saveHarvestGroups 原样写回，
    // 把用户真实的分组配置（含自定义 13~22 组）彻底覆盖掉。后果：历史记录的 groupId
    // 全部变成孤儿，每日计件表 / 月度明细表按配置分组渲染，这些记录就「凭空消失」，
    // 而总工资核算按姓名汇总不依赖分组，所以看起来正常。
    const parsed = readJsonValue(HARVEST_GROUPS_KEY);
    if (Array.isArray(parsed) && parsed.length > 0) return padArr(parsed as IHarvestGroup[]);
  } catch {
    // 读不出来时，先把原始串另存一份，避免随后被默认值覆盖后无从恢复
    backupUnreadableRaw(HARVEST_GROUPS_KEY);
  }
  return [...DEFAULT_HARVEST_GROUPS];
}

/** 把读取失败的原始存储串另存备用（只做一次，避免重复堆积） */
function backupUnreadableRaw(key: string): void {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const backupKey = `${key}__unreadable`;
    if (!localStorage.getItem(backupKey)) localStorage.setItem(backupKey, raw);
    console.warn(`[stagePiecework] ${key} 读取失败，原始内容已备份到 ${backupKey}`);
  } catch { /* ignore */ }
}

/** 保存鲜菇采收组别配置 */
export function saveHarvestGroups(groups: IHarvestGroup[]): void {
  try {
    localStorage.setItem(HARVEST_GROUPS_KEY, JSON.stringify(groups));
  } catch { /* ignore */ }
}

// ============================================================
// 历史分组归位（2026-12-01）
//
// 事故背景：采收分组配置在 0.3.98 的下载还原后被重置成默认 12 组，之后又被
// 反复重建（同一批组换了新 id）。计件记录保存的是 groupId，而每日计件表 /
// 月度明细表都是「按当前配置的组」渲染的，于是找不到组的历史记录被直接跳过 ——
// 表现为「本地记录读不出来」，而总工资核算按姓名汇总、不看分组，所以显示正常。
//
// 修复：启动时按「组名」把孤儿记录归位到当前同名的组；实在找不到同名组的
// （如采收21/22组、鲜菇零售赠送等异常记录），按历史名补建分组、保留原 id，
// 保证记录天然对得上。幂等：没有孤儿时不做任何写入。
// ============================================================

/** 历史组别 id → 组名（从云端历次 stage_harvest_groups 快照汇总而来） */
const HARVEST_GROUP_LEGACY_NAMES: Record<string, string> = {
  'hg-1': '采收一组',
  'hg-2': '采收二组',
  'hg-3': '采收三组',
  'hg-4': '采收四组',
  'hg-5': '采收五组',
  'hg-6': '采收六组',
  'hg-7': '采收七组',
  'hg-8': '采收八组',
  'hg-9': '采收九组',
  'hg-10': '采收十组',
  'hg-11': '采收十一组',
  'hg-12': '采收十二组',
  'hg-1788158057900': '采收五组',
  'hg-1788158060980': '采收七组',
  'hg-1788158062437': '采收八组',
  'hg-1788158063324': '采收九组',
  'hg-1788158064189': '采收十组',
  'hg-1788158065092': '采收十一组',
  'hg-1788158066252': '采收十二组',
  'hg-1788243946296': '采收十三组',
  'hg-1788243950768': '采收六组',
  'hg-1788497827868': '采收十四组',
  'hg-1788497860461': '采收十五组',
  'hg-1789786018755': '采收十六组',
  'hg-1789893185536': '鲜菇零售赠送等异常记录',
  'hg-1793774398922': '采收18组',
  'hg-1793774426913': '采收19组',
  'hg-1793774435281': '采收20组',
  'hg-1794273118980': '采收21组',
  'hg-1794273122757': '采收22组',
  'hg-1795246764436': '采收三组',
  'hg-1796016806503': '采收13组',
  'hg-1796016808031': '采收14组',
  'hg-1796016809391': '采收15组',
  'hg-1796016810815': '采收16组',
  'hg-1796016811759': '采收17组',
  'hg-1796016813160': '采收18组',
  'hg-1796016814488': '采收19组',
  'hg-1796016820736': '采收20组',
  'hg-1796017002280': '计时',
};

const CN_NUMERAL: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  十一: 11, 十二: 12, 十三: 13, 十四: 14, 十五: 15, 十六: 16,
  十七: 17, 十八: 18, 十九: 19, 二十: 20, 二十一: 21, 二十二: 22,
};

/** 组名归一化：「采收十三组」「采收13组」视为同一组 */
function normalizeHarvestGroupName(name: string): string {
  const t = (name || '').trim();
  const arabic = /^采收\s*(\d{1,2})\s*组$/.exec(t);
  if (arabic) return `采收${Number(arabic[1])}组`;
  const chinese = /^采收\s*([一二三四五六七八九十]{1,3})\s*组$/.exec(t);
  if (chinese && CN_NUMERAL[chinese[1]]) return `采收${CN_NUMERAL[chinese[1]]}组`;
  return t;
}

/**
 * 把「组已不在配置里」的采收记录归位到当前同名的组。
 *
 * @returns remapped 改写的记录条数；addedGroups 补建的分组名
 */
export function migrateOrphanHarvestGroups(): { remapped: number; addedGroups: string[] } {
  const result = { remapped: 0, addedGroups: [] as string[] };
  try {
    const groups = loadHarvestGroups();
    const records = loadStagePieceworkRecordsV2(groups);

    const knownIds = new Set(groups.map(g => g.id));
    const byName = new Map<string, IHarvestGroup>();
    for (const g of groups) {
      const key = normalizeHarvestGroupName(g.name);
      if (!byName.has(key)) byName.set(key, g);
    }

    const extraGroups: IHarvestGroup[] = [];
    let changed = false;

    const next = records.map(r => {
      if (r.stageKey !== 'harvest') return r;
      const gid = (r as IHarvestRecord).groupId;
      if (typeof gid !== 'string' || knownIds.has(gid)) return r;

      // 走到这里的都是「读时归位没能解决」的记录：组名对不上，或同名组当天已有记录
      // （归并会改变人数分母，故不归并）。一律补建分组，沿用原 id，保证记录一定可见。
      const legacyName = HARVEST_GROUP_LEGACY_NAMES[gid];
      const name = legacyName
        ? (byName.has(normalizeHarvestGroupName(legacyName)) ? `${legacyName}（历史）` : legacyName)
        : `历史分组 ${gid}`;
      const built = {
        id: gid,
        name,
        members: [],
        ...(name.includes('异常') ? { isException: true } : {}),
      } as IHarvestGroup;
      knownIds.add(gid);
      extraGroups.push(built);
      result.addedGroups.push(name);
      changed = true;
      return r;
    });

    if (extraGroups.length > 0) saveHarvestGroups([...groups, ...extraGroups]);
    if (result.remapped > 0) saveStagePieceworkRecordsV2(next);

    if (result.remapped > 0 || extraGroups.length > 0) {
      console.log(
        `[stagePiecework] 历史分组归位：改写 ${result.remapped} 条记录` +
        (extraGroups.length ? `，补建分组 ${extraGroups.map(g => g.name).join('、')}` : ''),
      );
    }
  } catch (err) {
    console.warn('[stagePiecework] 历史分组归位失败（不影响启动）', err);
  }
  return result;
}

/**
 * 按批次（v2 展示结构）计算单日组内所有成员的工资
 *
 * @param rows  同组同日的所有 IHarvestRecord（含请假人员）
 * @param pricePerKg 单价（元/kg）
 * @returns Map<recordId, dailyWage>
 *
 * 批次结构：
 *  - 批次一（总产能一）= rows[0].batchPrimaryTotalYield  (组级共享)
 *  - 批次二（总产能二）= rows[0].batchSecondaryTotalYield (组级共享，仅未请假参与)
 *  - 组人数 N = rows.length
 *  - 未请假人数 R = rows.filter(r => !r.isOnLeave).length
 *
 * 人均产能 = 批次总产量 / 参与人数
 *  - 批次一人均 = batchPrimaryTotalYield / N
 *  - 批次二人均 = batchSecondaryTotalYield / R (仅未请假)
 *
 * 每人工资 = 批次一人均×P + (批次二人均×P 仅未请假时) + (鲜菇包装均分，仅勾选「影响个人工资」时)
 *
 * 2026-10-19 新增鲜菇包装（件）共享产量：
 *  - 组级共享件数 = rows[0].freshPackPieces ?? 0（批一，下班前）
 *  - 计入人数 M = 组内 freshPackAffectsWage !== false 的人数（默认都计入）
 *  - 人均件数 = 共享件数 ÷ M；该行工资 += 人均件数 × packPrice（元/件）
 *  - 取消勾选的行既不计入 M，也不拿这笔钱（用于提前下班等场景）
 * 2026-11-05：拆成两批次 → 批一 ÷ N（全员照拿）+ 批二 ÷ M（未提前下班）
 */
export function recalcHarvestWages(
  rows: IHarvestRecord[],
  pricePerKg: number,
  packPrice: number = 0,
  ctx?: { prices?: IPositionPrice[]; enabledPositions?: string[]; group?: IHarvestGroup },
): Map<string, number> {
  const detail = calcHarvestGroupWageDetail(rows, pricePerKg, {
    prices: ctx?.prices,
    enabledPositions: ctx?.enabledPositions,
    group: ctx?.group,
    packPrice,
  });
  const map = new Map<string, number>();
  for (const [id, d] of detail) map.set(id, d.total);
  return map;
}

/**
 * 鲜菇采收 · 单组当日各岗位工资明细（2026-10-19 新增）
 *
 * 口径（用户 2026-10-19 确认）：
 *  - 产量按「组级一个数」录入，工资按人分摊；
 *  - 鲜菇采收：沿用批次一/批次二公式（批一全员均分、批二未请假人均分）；
 *  - 鲜菇包装：与鲜菇采收同构的两批次口径（2026-11-05 起）
 *      · 批次一 freshPackPieces（下班前）→ 全员 N 均分，提前下班者照拿
 *      · 批次二 freshPackSecondaryPieces（下班后）→ 仅未在包装环节提前下班的人均分
 *  - 切根分选 / 自定义岗位：与鲜菇采收同构的两批次口径
 *      · 批次一 positionYields（下班前）→ 未请假人员均分，提前下班者照拿
 *      · 批次二 positionSecondaryYields（下班后）→ 仅未在该岗位提前下班的人均分
 *      · 岗位是否参与计算由「组别配置-岗位显示设置」决定
 */
export function calcHarvestGroupWageDetail(
  rows: IHarvestRecord[],
  pricePerKg: number,
  ctx: {
    prices?: IPositionPrice[];
    enabledPositions?: string[];
    packPrice?: number;
    /** 本组配置（2026-10-24：读取「不参与本人计件工资计算」组级勾选） */
    group?: IHarvestGroup;
  } = {},
): Map<string, { total: number; detail: Record<string, IHarvestPositionDetail> }> {
  const out = new Map<string, { total: number; detail: Record<string, IHarvestPositionDetail> }>();
  if (rows.length === 0) return out;

  const N = rows.length;
  const presentRows = rows.filter(r => !r.isOnLeave);
  const R = Math.max(1, presentRows.length);
  const primaryTotal = rows[0].batchPrimaryTotalYield || 0;
  const secondaryTotal = rows[0].batchSecondaryTotalYield || 0;
  const packPieces = Math.max(0, Math.floor(rows[0].freshPackPieces || 0));
  /** 鲜菇包装·批次二（下班后）件数（2026-11-05）：老数据无此字段 → 0 */
  const packPieces2 = Math.max(0, Math.floor(rows[0].freshPackSecondaryPieces || 0));
  /**
   * 2026-12-30：鲜菇包装批二（下班后）的参与人数 M 必须同时满足
   * 「未请假（未提前下班）」且「未在包装环节提前下班」——
   * 旧口径只过滤 freshPackAffectsWage，导致在「采收记录」勾了提前下班的人
   * 仍参与下班后件数分摊、拿走一份包装工资（用户例子：ABC 中 C 提前下班，
   * 下班后包装应只分给 AB 两人）。
   */
  const packAffectRows = rows.filter(r => !r.isOnLeave && r.freshPackAffectsWage !== false);
  const M = Math.max(1, packAffectRows.length);

  const priceList = ctx.prices || [];
  const enabled = resolveEnabledHarvestPositions(ctx.enabledPositions, priceList);
  const priceOf = (name: string): number => {
    const p = priceList.find(x => x.name === name);
    if (p && p.price > 0) return p.price;
    if (name === HARVEST_PACK_POSITION) return ctx.packPrice || 0;
    return p?.price || 0;
  };
  const groupYieldOf = (name: string): number => {
    if (name === HARVEST_MAIN_POSITION) return primaryTotal + secondaryTotal;
    if (name === HARVEST_PACK_POSITION) return packPieces + packPieces2;
    return Math.max(0, rows[0].positionYields?.[name] || 0);
  };

  const detailById = new Map<string, Record<string, IHarvestPositionDetail>>();
  for (const r of rows) detailById.set(r.id, {});

  /** 2026-10-24：组级 ②不参与本人计件工资计算 → 本组所有岗位工资置 0（产量照常） */
  const groupExcluded = isGroupExcludedFromPieceWage(ctx.group);

  for (const pos of enabled) {
    const price = priceOf(pos);
    const groupYield = groupYieldOf(pos);
    /** 岗位级/组级 ②勾选 → 该岗位工资 0，但个人产量 qty 保留（记录与监测照常展示） */
    const wageOff = groupExcluded || isPositionExcludedFromPieceWage(priceList.find(x => x.name === pos));
    for (const r of rows) {
      const d = detailById.get(r.id)!;
      if (pos === HARVEST_MAIN_POSITION) {
        const qty = primaryTotal / N + (!r.isOnLeave ? secondaryTotal / R : 0);
        d[pos] = {
          yield: Number(groupYield.toFixed(1)),
          /**
           * 2026-12-05：个人分摊量保留 **2 位** 小数（原 1 位）。
           * 1 位时 10 袋 ÷ 3 人 = 3.3，但工资按未取整的 3.3333 计 → 「3.3 × 0.8 = 2.64 ≠ 2.67」，
           * 工资表里「产量 × 单价」对不上，用户报「切根袋装产量与单价金额有差异」。
           * 金额口径不变（仍按未取整的分摊量计算，逐日四舍五入），仅让展示值更贴近真实分摊。
           */
          qty: Number(qty.toFixed(2)),
          wage: wageOff ? 0 : Number((qty * pricePerKg).toFixed(2)),
        };
        continue;
      }
      if (pos === HARVEST_PACK_POSITION) {
        /**
         * 鲜菇包装（2026-11-05 批次化，与鲜菇采收/切根分选同构）：
         *  - 批次一 freshPackPieces          = 下班前件数 → 全员（N）均分，提前下班的人照拿
         *  - 批次二 freshPackSecondaryPieces = 下班后件数 → 只分给未提前下班的人（M：未请假且未在包装环节提前下班）
         *  老数据：批二不存在（=0）、无人标记提前下班 → 件数 ÷ N，与升级前完全一致（零迁移）。
         */
        const included = !r.isOnLeave && r.freshPackAffectsWage !== false;
        const qty = packPieces / N + (included ? packPieces2 / M : 0);
        d[pos] = {
          yield: packPieces + packPieces2,
          // 2026-12-05：件数分摊同样保留 2 位小数（见鲜菇采收分支说明）
          qty: Number(qty.toFixed(2)),
          wage: wageOff ? 0 : Number((qty * price).toFixed(2)),
        };
        continue;
      }
      /**
       * 自定义岗位 / 切根分选（2026-11-05 改批次化）：
       *
       * 与鲜菇采收完全一致的两批次口径：
       *  - 批次一 positionYields[pos]           = 下班前产量 → 当日未请假人员均分（含提前下班的人，照拿）
       *  - 批次二 positionSecondaryYields[pos]  = 下班后产量 → 只分给未在该岗位提前下班的人
       *  该行产量 = 批一/未请假人数 + (未提前下班 ? 批二/未提前下班人数 : 0)
       *
       * 老数据：无 positionSecondaryYields（批二=0）且无 positionLeaveFlags →
       *         产量 = 批一 / 未请假人数，与升级前完全一致（零迁移）。
       */
      const leftEarly = r.positionLeaveFlags?.[pos] === true;
      const p1 = Math.max(0, rows[0].positionYields?.[pos] || 0);
      const p2 = Math.max(0, rows[0].positionSecondaryYields?.[pos] || 0);
      const presentN = Math.max(1, presentRows.length);
      const remainN = Math.max(1, rows.filter(x => !x.isOnLeave && x.positionLeaveFlags?.[pos] !== true).length);
      const qty = r.isOnLeave
        ? 0
        : p1 / presentN + (leftEarly ? 0 : p2 / remainN);
      d[pos] = {
        yield: Number((p1 + p2).toFixed(1)),
        // 2026-12-05：自定义岗位（切根包装 / 切根袋装…）分摊量保留 2 位小数
        qty: Number(qty.toFixed(2)),
        wage: wageOff ? 0 : Number((qty * price).toFixed(2)),
      };
    }
  }

  for (const r of rows) {
    const d = detailById.get(r.id)!;
    let total = 0;
    for (const v of Object.values(d)) total += v.wage;
    out.set(r.id, { total: Number(total.toFixed(2)), detail: d });
  }
  return out;
}

/**
 * 解析某组「启用岗位」：
 *  - 显式配置（含空数组）→ 仅返回其中存在且已配置单价的岗位；
 *  - 未配置（undefined）→ 默认启用固定岗位（鲜菇采收/鲜菇包装/切根分选 中已配置的）
 */
export function resolveEnabledHarvestPositions(
  enabled: string[] | undefined,
  prices: IPositionPrice[],
): string[] {
  const known = new Set(prices.map(p => p.name));
  if (Array.isArray(enabled)) return enabled.filter(n => known.has(n));
  return HARVEST_PRESET_POSITIONS.filter(n => known.has(n));
}

/** 取「鲜菇包装（件）」岗位单价（元/件）；未配置时返回 0 */
export function getFreshPackPiecePrice(prices: StagePositionPrices): number {
  const hit = (prices.freshPack || []).find((p) => p.name === FRESH_PACK_PACKAGE_POSITION);
  return hit ? hit.price || 0 : 0;
}

/**
 * 取「鲜菇采收计件 → 岗位/单价设置 → 鲜菇包装」单价（元/件）（2026-10-25 新增）
 *
 * 用户定案：鲜菇采收页的组级包装产量**只按鲜菇采收计件里设置的「鲜菇包装」单价**计算，
 * 不再回退【其他产能计件（鲜菇包装计件）】里的同名岗位单价，避免两处单价不一致导致算错。
 * 未配置时返回 0（页面提示「未设单价」）。
 */
export function getHarvestPackPiecePrice(prices: StagePositionPrices): number {
  const hit = findHarvestPosition(prices, HARVEST_PACK_POSITION);
  return hit ? hit.price || 0 : 0;
}

/** 鲜菇采收「当日汇总」口径（2026-10-20） */
export interface IHarvestDaySummary {
  /** 当日各组鲜菇包装件数合计（组级共享，每组取第一条） */
  pieces: number;
  /** 当日鲜菇包装折算重量（kg）＝ 件数 × 规格；未配置规格时为 0 */
  packWeightKg: number;
  /** 当日参与鲜菇包装计件的人员数（按姓名去重，不含请假） */
  packLaborCount: number;
  /** 当日实际参与鲜菇采收的人员数（按姓名去重，不含请假） */
  harvestLaborCount: number;
}

/**
 * 鲜菇采收「当日汇总」：包装重量 / 包装计件人工 / 合计采收人工
 *
 * 纯函数（2026-10-20 需求：把这组信息展示到工具栏「当日合计采菇」右侧）。
 *
 * 口径要点：
 *  - **件数按组取第一条** —— `freshPackPieces` 是组级共享值，逐行累加会翻倍；
 *  - **人工按姓名去重** —— 当日存在跨组重复人员时（工具栏有告警），
 *    直接累加人次会虚高；
 *  - **排除请假人员** —— 与组头部「合计采收人工」的 `!isOnLeave` 口径一致；
 *  - 未配置规格（≤0）时重量按 0 计，由界面显示「—」并提示去配置。
 */
export function computeHarvestDaySummary(
  rowsByGroup: Iterable<IHarvestRecord[]>,
  specKgPerPiece: number,
): IHarvestDaySummary {
  const specKg = Number.isFinite(specKgPerPiece) && specKgPerPiece > 0 ? specKgPerPiece : 0;
  let pieces = 0;
  const packNames = new Set<string>();
  const harvestNames = new Set<string>();

  for (const rows of rowsByGroup) {
    if (!rows || rows.length === 0) continue;
    pieces += Math.max(0, Math.floor(rows[0].freshPackPieces || 0));
    pieces += Math.max(0, Math.floor(rows[0].freshPackSecondaryPieces || 0));
    for (const r of rows) {
      if (r.isOnLeave) continue;
      const name = (r.name || '').trim();
      if (!name) continue;
      harvestNames.add(name);
      if (r.freshPackAffectsWage !== false) packNames.add(name);
    }
  }

  return {
    pieces,
    packWeightKg: specKg > 0 ? pieces * specKg : 0,
    packLaborCount: packNames.size,
    harvestLaborCount: harvestNames.size,
  };
}

/** 按旧字段（baseGroupYield/overtimeTotalYield）兼容重算 — 保留供历史数据/外部调用 */
export function calcHarvestWage(params: {
  baseGroupYield: number;
  groupSize: number;
  /** 本组补充产能合计（kg），当 hasLeave=false 时传 0 */
  overtimeTotalYield: number;
  /** 组内未请假人数，0 时按 groupSize 兜底避免除零 */
  remainingCount: number;
  isOnLeave: boolean;
  pricePerKg: number;
}): number {
  const { baseGroupYield, groupSize, overtimeTotalYield, remainingCount, isOnLeave, pricePerKg } = params;
  if (groupSize <= 0) return 0;
  const baseShareWage = (baseGroupYield * pricePerKg) / groupSize;
  if (isOnLeave) return Number(baseShareWage.toFixed(2));
  const R = remainingCount > 0 ? remainingCount : groupSize;
  const overtimeShareWage = R > 0 ? (overtimeTotalYield * pricePerKg) / R : 0;
  return Number((baseShareWage + overtimeShareWage).toFixed(2));
}

/**
 * 历史组 id → 当前同名组 id 的「读时解析」（2026-12-01）
 *
 * 背景：鲜菇采收的组别配置在历史上被反复重建（11-27 14:50 还整体回落过一次默认组），
 * 同一个「采收X组」先后有过多个 id。记录里存的是**录入当时**的 id，一旦组重建，
 * 这些记录就变成孤儿：每日计件页按 `groups` 遍历渲染，孤儿组直接不画（整组消失、
 * 显示成 0.00 和「请点击上方生成本组当日记录」），月度总表也拿不到组级单价口径。
 *
 * 处理方式：读记录时按「历史 id → 组名 → 当前同名组」重定向 groupId，**不改存储**。
 *  - 归一化组名（采收十三组 ≡ 采收13组）；
 *  - 若目标组当天已经有记录，则不归并 —— 否则两组人合进一组，人数分母变大，
 *    当日人均产量与工资会被摊薄，等于篡改历史工资；
 *  - 找不到同名组（或名字都查不到）的保持原样，由 `migrateOrphanHarvestGroups()`
 *    补建分组后正常显示。
 */
function buildHarvestGroupResolver(
  groups: IHarvestGroup[],
  records: AnyStagePieceworkRecord[],
): (year: number, month: number, day: number, groupId: string) => string {
  const knownIds = new Set(groups.map(g => g.id));
  const byName = new Map<string, IHarvestGroup>();
  for (const g of groups) {
    const key = normalizeHarvestGroupName(g.name);
    if (!byName.has(key)) byName.set(key, g);
  }

  /** 当天已有记录的「组-日」，归并进去会改变人数分母 → 一律不归并 */
  const occupied = new Set<string>();
  for (const r of records) {
    if (r.stageKey !== 'harvest') continue;
    const gid = (r as IHarvestRecord).groupId;
    if (typeof gid === 'string' && gid) occupied.add(`${r.year}-${r.month}-${r.day}__${gid}`);
  }

  const decided = new Map<string, string>();
  return (year, month, day, groupId) => {
    if (knownIds.has(groupId)) return groupId;
    const dayKey = `${year}-${month}-${day}`;
    const cacheKey = `${dayKey}__${groupId}`;
    const hit = decided.get(cacheKey);
    if (hit !== undefined) return hit;

    const legacyName = HARVEST_GROUP_LEGACY_NAMES[groupId];
    const target = legacyName ? byName.get(normalizeHarvestGroupName(legacyName)) : undefined;
    let resolved = groupId;
    if (target && !occupied.has(`${dayKey}__${target.id}`)) {
      resolved = target.id;
      occupied.add(`${dayKey}__${target.id}`);
    }
    decided.set(cacheKey, resolved);
    return resolved;
  };
}

/**
 * 老数据迁移：兼容 v1 字段 → v2 批次化字段
 *   1) stageKey='harvest' 且不是 IHarvestRecord 结构的老普通记录 → 升级为 IHarvestRecord
 *   2) IHarvestRecord 但仍带旧字段 overtimeSupplementYield → 更名为 overtimeTotalYield
 *   3) batchPrimaryTotalYield/batchSecondaryTotalYield 自动从 baseGroupYield/overtimeTotalYield 派生
 *   4) 组 id 已不在当前配置里的记录 → 按历史组名归位到当前同名组（只改内存，不回写）
 */
export function migrateHarvestRecords(
  records: AnyStagePieceworkRecord[],
  groups: IHarvestGroup[],
): AnyStagePieceworkRecord[] {
  const defaultGroup = groups[0] || DEFAULT_HARVEST_GROUPS[0];
  const resolveGroupId = buildHarvestGroupResolver(groups, records);
  let seqCursor = 0;

  return records.map(raw => {
    if (raw.stageKey !== 'harvest') return raw;

    // 兼容层：旧 overtimeSupplementYield → overtimeTotalYield
    const legacyOvertime = Number((raw as any).overtimeSupplementYield) || 0;
    const hasLegacyOvertime = legacyOvertime > 0 || typeof (raw as any).overtimeSupplementYield === 'number';

    if (isHarvestRecord(raw)) {
      let next: any = { ...raw };

      // 旧字段迁移：overtimeSupplementYield → overtimeTotalYield
      if (hasLegacyOvertime && (next.overtimeTotalYield === undefined || next.overtimeTotalYield === 0)) {
        next.overtimeTotalYield = legacyOvertime;
        delete next.overtimeSupplementYield;
      }

      // 批次字段初始化（若缺失）：batchPrimaryTotalYield ← baseGroupYield；batchSecondaryTotalYield ← overtimeTotalYield
      if (next.batchPrimaryTotalYield === undefined) {
        next.batchPrimaryTotalYield = Number(next.baseGroupYield) || 0;
      }
      if (next.batchSecondaryTotalYield === undefined) {
        next.batchSecondaryTotalYield = Number(next.overtimeTotalYield) || 0;
      }

      // 组 id 归位：组的 id 换过（配置被重建）时按历史组名指回当前同名组
      if (typeof next.groupId === 'string' && next.groupId) {
        next.groupId = resolveGroupId(next.year, next.month, next.day, next.groupId);
      }

      return next as IHarvestRecord;
    }

    // 普通老结构 → 按老 quantity 直接当 personalYield/baseGroupYield 迁移（无请假信息默认 hasLeave=false）
    seqCursor++;
    const priceHint = raw.dailyWage > 0 && raw.quantity > 0 ? raw.dailyWage / raw.quantity : 3.5;
    const migrated: IHarvestRecord = {
      id: raw.id,
      stageKey: 'harvest',
      year: raw.year,
      month: raw.month,
      day: raw.day,
      groupId: defaultGroup.id,
      seq: seqCursor,
      name: raw.name,
      position: raw.position || '鲜菇采收工',
      unit: 'kg',
      hasLeave: false,
      isOnLeave: false,
      baseGroupYield: raw.quantity,
      personalYield: raw.quantity,
      overtimeTotalYield: hasLegacyOvertime ? legacyOvertime : 0,
      batchPrimaryTotalYield: raw.quantity,
      batchSecondaryTotalYield: 0,
      dailyWage: Number((raw.quantity * priceHint).toFixed(2)),
    };
    return migrated;
  });
}

/** 覆盖 loadStagePieceworkRecords：返回混合数组，同时迁移 Harvest 老数据 */
export function loadStagePieceworkRecordsV2(
  groups?: IHarvestGroup[],
): AnyStagePieceworkRecord[] {
  const key = getUserScopedKey(STAGE_PIECEWORK_RECORDS_KEY);
  compactLegacyPieceworkStorage();
  try {
    const parsed = readJsonValue(key);
    if (Array.isArray(parsed)) {
      return migrateHarvestRecords(parsed as AnyStagePieceworkRecord[], groups || loadHarvestGroups());
    }
  } catch { /* ignore */ }
  return [];
}

/** 保存混合数组版本（直接替换 saveStagePieceworkRecords 的调用点即可） */
export function saveStagePieceworkRecordsV2(records: AnyStagePieceworkRecord[]): void {
  writePieceworkRecords(records);
}

// ==================== 本地存储容量保护（2026-11-24） ====================

/**
 * 计件记录写入失败（多为 localStorage 配额不足）的广播事件
 *
 * 背景：stage_piecework_records 已涨到 2.1M 字符（≈4.3MB），Chromium 单 origin
 * 的 localStorage 配额约 5MB。旧实现直接忽略异常，把 QuotaExceeded
 * 静默吞掉 —— 表现就是「下载数据后计件记录凭空少了一截」，日常录入也会悄悄丢失。
 * 现在一律广播该事件，由 Layout 提示用户。
 */
export const PIECEWORK_STORAGE_ERROR_EVENT = 'mogu:piecework-storage-error';

export interface IPieceworkStorageErrorDetail {
  /** 本次试图写入的字符数 */
  chars: number;
  message: string;
  /** 是否已尝试释放公式迁移遗留的一次性备份 */
  releasedBackup: boolean;
}

/**
 * 释放「工资公式 v1→v2 全量重算」遗留的一次性备份（2026-11-24）
 *
 * 迁移时把原记录整份写到 stage_piecework_records_backup_wagev1（与主记录同等体积），
 * 但**从不清理**，长期占着 localStorage 配额。
 * 迁移标记 `stage_wage_formula_version` 存在即代表已升级完成，备份无保留价值。
 */
export function releaseStalePieceworkBackup(): { removed: boolean; freedChars: number } {
  try {
    if (!localStorage.getItem(STAGE_WAGE_FORMULA_VERSION_KEY)) {
      return { removed: false, freedChars: 0 };
    }
    const backup = localStorage.getItem(STAGE_PIECEWORK_RECORDS_BACKUP_WAGEV1_KEY);
    if (!backup) return { removed: false, freedChars: 0 };
    localStorage.removeItem(STAGE_PIECEWORK_RECORDS_BACKUP_WAGEV1_KEY);
    console.log(`[stagePiecework] 已释放工资公式迁移备份：${backup.length} 字符`);
    return { removed: true, freedChars: backup.length };
  } catch {
    return { removed: false, freedChars: 0 };
  }
}

/** 当前用户的计件记录存储占用（字符数；2026-11-27 起为压缩后的实际占用，用于诊断/提示） */
export function getPieceworkStorageUsage(): {
  chars: number;
  backupChars: number;
  approxMB: number;
} {
  let chars = 0;
  let backupChars = 0;
  try {
    chars = localStorage.getItem(getUserScopedKey(STAGE_PIECEWORK_RECORDS_KEY))?.length ?? 0;
    backupChars = localStorage.getItem(STAGE_PIECEWORK_RECORDS_BACKUP_WAGEV1_KEY)?.length ?? 0;
  } catch { /* ignore */ }
  // localStorage 以 UTF-16 存储：约 chars × 2 字节
  return { chars, backupChars, approxMB: Number(((chars * 2) / 1024 / 1024).toFixed(2)) };
}

/**
 * 统一写入计件记录
 *
 * 2026-11-27：改为 gzip 压缩后 base64 存储（约原体积 6%），从根上避开
 * Chromium 单 origin 约 5MB 的 localStorage 配额（此前 2.26M 字符明文
 * ≈4.3MB，叠加 HRM 数据后必然超限）。旧版明文仍可读取，升级不丢数据。
 *
 * 1. 正常写入（压缩）；
 * 2. 配额不足 → 释放公式迁移备份后再试一次；
 * 3. 仍失败 → 广播 PIECEWORK_STORAGE_ERROR_EVENT（不再静默），返回 false。
 */
function writePieceworkRecords(records: AnyStagePieceworkRecord[]): boolean {
  const key = getUserScopedKey(STAGE_PIECEWORK_RECORDS_KEY);
  let json = '';
  try {
    json = JSON.stringify(records);
  } catch {
    return false;
  }
  try {
    writeCompressedJson(key, json);
    return true;
  } catch (err) {
    const freed = releaseStalePieceworkBackup();
    if (freed.removed) {
      try {
        writeCompressedJson(key, json);
        return true;
      } catch { /* 仍失败，走下面的广播 */ }
    }
    const detail: IPieceworkStorageErrorDetail = {
      chars: json.length,
      message: err instanceof Error ? err.message : String(err),
      releasedBackup: freed.removed,
    };
    console.error('[stagePiecework] 计件记录写入失败：', detail.message, `（${detail.chars} 字符）`);
    try {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(PIECEWORK_STORAGE_ERROR_EVENT, { detail }));
      }
    } catch { /* ignore */ }
    return false;
  }
}

// ==================== 当月综合烘干率（监测看板-鹿茸菇烘干/入库计算用） ====================

/** localStorage 键：综合烘干率（%，存储结构按 `${year}-${month}-${day}` 日期 key） */
export const STAGE_DRYING_RATES_KEY = 'stage_drying_rates';

/** 默认综合烘干率（%）：2026-09-20 用户拍板，从未填写烘干率时按此值计 */
export const DEFAULT_DRYING_RATE_PERCENT = 11.29;

/**
 * 综合烘干率映射（存储结构：按 `${year}-${month}-${day}` 日期 key，不补零）
 *   key: `${year}-${month}-${day}`（不补零）
 *   value: 烘干率百分数（如 11.29 表示 11.29%）
 * 当月综合烘干率取值见 getMonthDryingRate：同月取最大 day 的填写值（兼容历史按日录入）。
 */
export type DryingRateMap = Record<string, number>;

/** 生成烘干率存储 key */
export function makeDryingRateKey(year: number, month: number, day: number): string {
  return `${year}-${month}-${day}`;
}

/** 加载所有综合烘干率（按日 key 存储） */
export function loadDryingRates(): DryingRateMap {
  try {
    const raw = localStorage.getItem(STAGE_DRYING_RATES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DryingRateMap;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch { /* ignore */ }
  return {};
}

/** 保存所有综合烘干率（按日 key 存储） */
export function saveDryingRates(map: DryingRateMap): void {
  try {
    localStorage.setItem(STAGE_DRYING_RATES_KEY, JSON.stringify(map));
  } catch { /* ignore */ }
}

/**
 * 读取【某月已填写】的综合烘干率（%）：取该月 `${年}-${月}-<日>` 所有 key 中
 * **最大 day** 的填写值（兼容历史按日录入；容忍月/日补零，如 `2026-09-19` 与 `2026-9-19` 等价；
 * 同月多日填写时以最大 day 为准）。
 * 该月无任何填写值 → 返回 undefined（不做向前追溯、不兜底默认值）。
 */
export function getStoredMonthDryingRate(
  map: DryingRateMap,
  year: number,
  month: number,
): number | undefined {
  let bestDay = -1;
  let bestVal: number | undefined;
  for (const key of Object.keys(map)) {
    // 仅接受 `${年}-${月}-${日}` 三段纯数字格式（容忍月/日补零，如 2026-09-19）；
    // 逐段按 Number 比较，避免 `2026-10-*` 被前缀匹配误配到 month=1，也天然排除含 `|` 的默认产量 key。
    const parts = key.split('-');
    if (parts.length !== 3) continue;
    if (!/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1]) || !/^\d+$/.test(parts[2])) continue;
    if (Number(parts[0]) !== year || Number(parts[1]) !== month) continue;
    const dayNum = Number(parts[2]);
    if (dayNum < 1 || dayNum > 31) continue;
    const val = map[key];
    if (typeof val !== 'number' || val < 0) continue;
    if (dayNum > bestDay) {
      bestDay = dayNum;
      bestVal = val;
    }
  }
  return bestVal;
}

/**
 * 读取某月生效的综合烘干率（%）
 * 规则：① 当月已填写 → 取该月最大 day 的填写值（getStoredMonthDryingRate）；
 *       ② 当月无 → 从上一月逐月向前追溯（上限 24 个月）取最近有值月份的值；
 *       ③ 均无 → 默认 11.29（DEFAULT_DRYING_RATE_PERCENT，2026-09-20 用户拍板）
 */
export function getMonthDryingRate(map: DryingRateMap, year: number, month: number): number {
  for (let i = 0; i <= 24; i++) {
    // 以「年 × 12 + 月」线性月序逐月向前回溯，避免 Date 跨年心智负担
    const totalMonths = year * 12 + (month - 1) - i;
    const y = Math.floor(totalMonths / 12);
    const m = (totalMonths % 12) + 1;
    const v = getStoredMonthDryingRate(map, y, m);
    if (typeof v === 'number') return v;
  }
  return DEFAULT_DRYING_RATE_PERCENT;
}

// ==================== 预计出菇（监测看板-动态出菇日期时间段） ====================

/**
 * 装袋 → 采收出菇 的固定天数：
 *   装袋 D → 次日接种（D+1）→ 当日进入前培观察 23 天（D+1+23）→
 *   后培入库观察 50 天（D+24+50）→ 搔菌入库生育、生育室养护 28 天（D+74+28）→ D+102 采收出菇
 */
export const DAYS_BAGGING_TO_FRUIT = 1 + 23 + 50 + 28; // 102

/** 生育室出来每袋预计出菇量（kg） */
export const KG_PER_BAG_EXPECTED = 0.793;

/** 日期加 N 天（自然跨月/跨年），返回 { year, month, day } */
export function addDays(
  y: number,
  m: number,
  d: number,
  days: number,
): { year: number; month: number; day: number } {
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  return { year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() };
}

/** 装袋日期对应的预计采收出菇日期（装袋 + 102 天） */
export function getExpectedFruitingDate(
  y: number,
  m: number,
  d: number,
): { year: number; month: number; day: number } {
  return addDays(y, m, d, DAYS_BAGGING_TO_FRUIT);
}
