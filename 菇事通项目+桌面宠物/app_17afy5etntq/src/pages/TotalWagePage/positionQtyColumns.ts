/**
 * 工资核算总表 · 计件产量列（按阶段归并，2026-12-03 用户定案；2026-12-05 细化四阶段 + 固定默认排序）
 *
 * 用户口径（2026-12-05 定案，默认排序）：
 *   一阶段：装袋产量
 *   二阶段：接种产量（**该阶段全部岗位的当日产量都算接种**；转库 = 移库，另有「移库产量（架）」静态列）
 *   三阶段：搔菌产量（**上架人员的上架产量也并入搔菌产量**）、喷水产量、三阶段新增项产量
 *   四阶段：下架产量 → 鲜菇采收 → 鲜菇包装 → 切根包装 → 切根袋装 → 四阶段新增项产量
 *   所有产量列排完后，再依次排对应计件项的金额列。
 *
 * 设计要点：
 *   - 一个「列」可以囊括多个岗位：本模块把当月实际出现的岗位按阶段 + 关键词归并，
 *     列值 = 该列所含岗位产量之和（金额同理）；列头只显示一列，不再一个岗位一列。
 *   - 归并不丢数据：某阶段里没被任何规则命中的岗位（自定义岗位 / 历史岗位）
 *     单独兜底成一列「<岗位名>产量」，并**固定排在所属阶段的最后**（= 新增项）。
 *   - 阶段内规则按 `order` 固定展示顺序，与岗位配置顺序无关（用户要的是稳定默认排序）。
 *   - 判定仍按 SPECS 声明顺序「先命中先归」，`order` 只管展示。
 */

import { getCustomStageZone, isCustomStageZoneKey, type StageKey } from '@/data/stagePiecework';

/** 阶段显示名（与部门归口口径一致：四阶段 = 鲜菇采收） */
export const QTY_STAGE_LABEL: Record<string, string> = {
  phase1: '一阶段',
  phase2: '二阶段',
  phase3: '三阶段',
  harvest: '四阶段',
  drying: '烘干',
  freshPack: '鲜菇包装',
};

/** 阶段展示顺序（产量列在表格里的排列顺序也按此） */
export const QTY_STAGE_ORDER: string[] = [
  'phase1', 'phase2', 'phase3', 'harvest', 'drying', 'freshPack',
];

/** 兜底列（未命中规则的岗位）在阶段内的排序权重：固定排最后 */
const FALLBACK_ORDER = 90;

export function qtyStageLabelOf(stage: string | undefined): string {
  if (!stage) return '其他';
  if (QTY_STAGE_LABEL[stage]) return QTY_STAGE_LABEL[stage];
  // 2026-12-21：自定义分区 key 形如 `custom_<时间戳>`，显示实际分区名称（列设置分组标题不再露内部标识）
  if (isCustomStageZoneKey(stage)) {
    return getCustomStageZone(stage)?.label?.trim() || '自定义分区';
  }
  return stage;
}

/** 产量列归并规则 */
interface IQtyColumnSpec {
  /** 列 key（拼成列 id `hp:<key>` / `hw:<key>`） */
  key: string;
  /** 列名（不含「产量」二字） */
  label: string;
  stage: StageKey;
  /** 所属阶段内的展示顺序（小的在前；兜底列固定 90 之后） */
  order: number;
  /** 岗位名命中即归入本列 */
  test: (positionName: string) => boolean;
  /**
   * 命中后**不成列**（2026-12-03 用户口径）
   *
   * 例：二阶段的「转库 / 移库」已有静态列「移库产量（架）」，
   * 这里再生成一列「转库产量」会重复，所以命中即忽略。
   */
  skip?: boolean;
}

const SPECS: IQtyColumnSpec[] = [
  // ===== 一阶段：装袋（配料 / 装袋 / 灭菌同源，都是装袋数） =====
  { key: 'bagging', label: '装袋', stage: 'phase1', order: 10, test: () => true },

  // ===== 二阶段：全部算「接种产量」 =====
  // 用户 2026-12-03：「二阶段计件中的每日产量均为接种产量」——
  // 接种工 / 叉车工 / 上架培养等岗位的当日产量都是同一批接种量，统一并入接种产量。
  { key: 'inoculate', label: '接种', stage: 'phase2', order: 10, test: () => true },

  // ===== 三阶段：搔菌（含上架）/ 喷水 / 其余新增项 =====
  // 上架人员的上架产量并入搔菌产量（同一批袋子，用户 2026-12-03 明确）
  { key: 'scratch', label: '搔菌', stage: 'phase3', order: 10, test: n => /搔菌|上架/.test(n) },
  { key: 'spray', label: '喷水', stage: 'phase3', order: 20, test: n => /喷水/.test(n) },

  // ===== 四阶段（2026-12-05 用户定案顺序）=====
  // 下架 → 鲜菇采收 → 鲜菇包装 → 切根包装 → 切根袋装 → 新增项
  { key: 'downMachine', label: '下架', stage: 'harvest', order: 10, test: n => /下架/.test(n) },
  { key: 'harvest', label: '鲜菇采收', stage: 'harvest', order: 20, test: n => /采收|采摘|采菇/.test(n) },
  // 「鲜菇包装」只认鲜菇包装/包装，不吞「切根包装」「切根袋装」
  {
    key: 'freshPack', label: '鲜菇包装', stage: 'harvest', order: 30,
    test: n => /包装/.test(n) && !/切根|分选|袋装/.test(n),
  },
  // 切根包装（件）：原「切根分选」也归这里，但排除「切根袋装」
  {
    key: 'cutPack', label: '切根包装', stage: 'harvest', order: 40,
    test: n => /切根|分选/.test(n) && !/袋装/.test(n),
  },
  // 切根袋装（袋）：2026-12-05 从「切根包装」拆出，单独成列（用户：月度预览已有、工资表必须有）
  { key: 'cutBag', label: '切根袋装', stage: 'harvest', order: 50, test: n => /袋装/.test(n) },
  // 未命中的四阶段岗位不并入采收（避免虚增采收产量），由调用方兜底成单独列
];

/** 一个产量列（可能由多个岗位合并而来） */
export interface IPositionQtyGroup {
  /** 列 key */
  key: string;
  /** 列名（不含「产量」） */
  label: string;
  /** 所属阶段 key */
  stage: string;
  /** 所属阶段显示名（列设置里按此分节） */
  stageLabel: string;
  /** 归入本列的岗位名（按岗位设置顺序） */
  names: string[];
  /** 展示单位（取本列第一个岗位的单位） */
  unit: string;
  /** 阶段内展示权重（兜底列 = FALLBACK_ORDER） */
  order: number;
}

/** 找出岗位应归入的规则（无命中返回 undefined，由调用方兜底） */
export function findQtyColumnSpec(
  positionName: string,
  stage: string | undefined,
): IQtyColumnSpec | undefined {
  if (!stage) return undefined;
  return SPECS.find(s => s.stage === stage && s.test(positionName));
}

/**
 * 把「当月实际出现的岗位」按阶段归并成产量列（阶段顺序 + 阶段内固定 order）。
 *
 * @param positions 岗位清单（name / unit / stage），决定兜底列的先后与单位取值
 */
export function buildPositionQtyGroups(
  positions: Array<{ name: string; unit: string; stage: string }>,
): IPositionQtyGroup[] {
  const order = new Map<string, number>();
  QTY_STAGE_ORDER.forEach((s, i) => order.set(s, i));

  const groups = new Map<string, IPositionQtyGroup>();
  for (const p of positions) {
    const spec = findQtyColumnSpec(p.name, p.stage);
    // 已由静态列覆盖的岗位（如二阶段转库 → 「移库产量（架）」）不再生成动态列
    if (spec?.skip) continue;
    const key = spec ? spec.key : p.name;
    const label = spec ? spec.label : p.name;
    const stage = spec ? spec.stage : p.stage;
    let g = groups.get(key);
    if (!g) {
      g = {
        key,
        label,
        stage,
        stageLabel: qtyStageLabelOf(stage),
        names: [],
        unit: (p.unit || '件').trim() || '件',
        order: spec ? spec.order : FALLBACK_ORDER,
      };
      groups.set(key, g);
    }
    if (!g.names.includes(p.name)) g.names.push(p.name);
  }

  // 排序：阶段顺序 → 阶段内 order（固定） → 首次出现顺序（兜底列之间保持岗位配置顺序）
  return Array.from(groups.values())
    .map((g, i) => ({ g, i }))
    .sort((a, b) => {
      const oa = order.get(a.g.stage);
      const ob = order.get(b.g.stage);
      const sa = oa === undefined ? 99 : oa;
      const sb = ob === undefined ? 99 : ob;
      if (sa !== sb) return sa - sb;
      if (a.g.order !== b.g.order) return a.g.order - b.g.order;
      return a.i - b.i;
    })
    .map(x => x.g);
}
