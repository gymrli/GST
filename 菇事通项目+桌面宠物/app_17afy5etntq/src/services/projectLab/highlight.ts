/**
 * 项目实验室 —— 「高亮行列」颜色表与几何判定（2026-11-12）
 *
 * 需求口径：表格中高亮活动单元格所在行与列；
 *   默认 **菊兰 25%**，可选颜色仅三档：**猩红 25% / 菊兰 25% / 浅绿 25%**。
 *
 * 纯函数、无 React 依赖，便于 `docs/qa-*.cjs` 直接 esbuild 引入断言。
 *
 * 注意（沿用 Grid.tsx 的硬约束）：sticky 单元格**不允许半透明底**，否则滚动内容会透出，
 * 因此高亮底色一律用**不透明** `color-mix(... N%, var(--card))`，而不是 rgba。
 */

/** 可选高亮颜色 key */
export type HighlightColorKey = 'scarlet' | 'julan' | 'lightgreen';

export interface HighlightColorOption {
  key: HighlightColorKey;
  /** 展示名（用户口径原词，勿改写成色值名） */
  name: string;
  /** 基色 HEX */
  hex: string;
}

/**
 * 三档颜色（顺序即 Ribbon 色块顺序）。
 * - 猩红 = crimson
 * - 菊兰 = cobalt blue（与「猩红 / 浅绿」同属颜料系命名）
 * - 浅绿 = lightgreen（与生产监测「未出库 25% 浅绿」同源，保持一致）
 */
export const HIGHLIGHT_COLORS: readonly HighlightColorOption[] = [
  { key: 'scarlet', name: '猩红', hex: '#dc143c' },
  { key: 'julan', name: '菊兰', hex: '#0047ab' },
  { key: 'lightgreen', name: '浅绿', hex: '#90ee90' },
];

/** 默认颜色：菊兰 */
export const DEFAULT_HIGHLIGHT_COLOR: HighlightColorKey = 'julan';

/** 高亮浓度：固定 25%（用户口径三档均为 25%） */
export const HIGHLIGHT_DENSITY = 25;

/** 颜色 key → 选项；非法 / 缺省 → 菊兰 */
export function resolveHighlightColor(key?: string | null): HighlightColorOption {
  if (key) {
    const hit = HIGHLIGHT_COLORS.find((c) => c.key === key);
    if (hit) return hit;
  }
  return HIGHLIGHT_COLORS.find((c) => c.key === DEFAULT_HIGHLIGHT_COLOR) as HighlightColorOption;
}

/**
 * 高亮底色（不透明）。
 * @param colorKey 颜色 key（非法/缺省 → 菊兰）
 * @param base     混入底色，默认 `var(--card)`；表头行/列传 `var(--muted)`
 */
export function highlightCellBg(colorKey?: string | null, base = 'var(--card)'): string {
  const c = resolveHighlightColor(colorKey);
  return `color-mix(in srgb, ${c.hex} ${HIGHLIGHT_DENSITY}%, ${base})`;
}

/** 某格相对活动单元格的位置关系 */
export type HighlightRole = 'both' | 'row' | 'col' | null;

/**
 * 判定 (r,c) 是否落在活动单元格所在行 / 列。
 * 无活动单元格（focus 为空）→ null（不画高亮）。
 */
export function highlightRoleOf(
  r: number,
  c: number,
  focus: { r: number; c: number } | null | undefined,
): HighlightRole {
  if (!focus) return null;
  const row = r === focus.r;
  const col = c === focus.c;
  if (row && col) return 'both';
  if (row) return 'row';
  if (col) return 'col';
  return null;
}

/** 开关缺省值：未显式关闭即视为开启（默认启用 菊兰 25%） */
export function isHighlightOn(flag?: boolean | null): boolean {
  return flag !== false;
}
