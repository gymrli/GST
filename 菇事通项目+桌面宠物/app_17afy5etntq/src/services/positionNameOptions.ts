/**
 * 岗位名称候选池（2026-10-29 新增）
 *
 * 背景：岗位单价设置里的「岗位名称」原先手输，而总工资核算的「计件绩效」、阶段计件工资
 * 都按岗位名称去匹配人员档案的 `employee.position`（职位/岗位）。手输极易与档案写法不一致
 * （如设置「铲车司机」/ 档案「铲车工」），导致计件绩效算不出来、单价对不上。
 *
 * 口径：
 *  - 主来源 = 人员档案「职位/岗位」列去重（inArchive = true，count = 该岗位人数）；
 *  - 次来源 = 各阶段已配置的岗位名（inArchive = false，count = 0），
 *    保证历史/自定义岗位在档案改名或人员离职后仍可选回，不会因为候选里没有而被迫改坏配置；
 *  - 排序：档案优先 → 人数多 → 名称（中文 locale 比较）。
 *
 * 只做「候选展示」，不改变任何工资计算口径。
 */

import { isSamePositionCore } from '@/data/stagePiecework';

export interface IPositionNameOption {
  /** 岗位名称（原样保留，不做任何归一，便于工资按名称精确匹配） */
  name: string;
  /** 档案内该岗位人数；0 表示仅存在于已配置岗位 */
  count: number;
  /** 是否存在于人员档案「职位/岗位」列 */
  inArchive: boolean;
}

interface IEmployeeLike {
  position?: string | null;
}

type IConfiguredPricesLike = Record<string, Array<{ name?: string | null }> | undefined>;

/** 构建岗位名称候选池（供岗位单价设置「岗位名称」选择输入使用） */
export function buildPositionNameOptions(
  employees: readonly IEmployeeLike[] | null | undefined,
  prices?: IConfiguredPricesLike | null,
): IPositionNameOption[] {
  const counts = new Map<string, number>();
  for (const e of employees || []) {
    const p = (e?.position || '').trim();
    if (!p) continue;
    counts.set(p, (counts.get(p) || 0) + 1);
  }

  const configured = new Set<string>();
  if (prices) {
    for (const rows of Object.values(prices)) {
      for (const row of rows || []) {
        const n = (row?.name || '').trim();
        if (n) configured.add(n);
      }
    }
  }

  const all = new Set<string>([...counts.keys(), ...configured]);
  return Array.from(all)
    .map(name => ({ name, count: counts.get(name) || 0, inArchive: counts.has(name) }))
    .sort(
      (a, b) =>
        (b.inArchive ? 1 : 0) - (a.inArchive ? 1 : 0) ||
        b.count - a.count ||
        a.name.localeCompare(b.name, 'zh'),
    );
}

/** 岗位名称是否存在于档案（用于输入框「不在档案中」提示） */
export function isPositionInArchive(
  name: string,
  options: readonly IPositionNameOption[],
): boolean {
  const q = (name || '').trim();
  if (!q) return true;
  return options.some(o => o.name === q && o.inArchive);
}

/**
 * 岗位名称模糊搜索（输入框下拉过滤）
 * - 空串 → 全量（最多 limit 条）；
 * - 已完全命中某个候选 → 仍返回全量，方便改成别的岗位；
 * - 其余 → 双向 includes（设置名包含输入 / 输入包含设置名）
 *   + 核心词兜底（输入「装袋操作工」也能搜到「装袋工」、「铲车司机」→「铲车工」），
 *     与总工资核算 getPositionPerfBonus 的第 ④ 级匹配口径保持一致。
 */
export function filterPositionNameOptions(
  options: readonly IPositionNameOption[],
  keyword: string,
  limit = 200,
): IPositionNameOption[] {
  const q = (keyword || '').trim();
  if (!q) return options.slice(0, limit);
  if (options.some(o => o.name === q)) return options.slice(0, limit);
  return options
    .filter(o => o.name.includes(q) || q.includes(o.name) || isSamePositionCore(o.name, q))
    .slice(0, limit);
}
