/**
 * 表格列宽「按内容实测」算法（纯函数，不依赖 react-native，便于单测）
 * ------------------------------------------------------------------
 * 为什么要有这个文件：
 * 2026-11-25 第二次修正。原来的列宽是「可用宽 × flex 权重」，再抬到各列写死的
 * minWidth 下限；一旦 minWidth 之和超过手机内容区宽度，就退化成横向滚动 —— 而表格
 * 卡片是 overflow:hidden 的，最右一列会被卡片直接切掉（用户看到「¥147.4」少一位）。
 *
 * 所以列宽的第一性原理不是「平均/按比例分」，而是「先把每列文字量出来，够就摊平，
 * 不够才允许横滑」。文字永远不截断，优先于「刚好占满一屏」。
 *
 * 这里刻意不用 RN 的 Text 测量接口（onTextLayout / measure）：
 *  1) 那要等渲染回调，表格会先出现一版错宽再跳变；
 *  2) Web 与原生（iOS/Android）度量口径不一致，还得做平台分支。
 * 用「字宽系数表」估算一次成型，误差靠每列 1.5px 的 slack 兜住，
 * 这比「渲染后再纠正」稳定得多。
 */

export interface FitColumn {
  title: string;
  /** 只在有富余空间时参与分配，不参与下限计算 */
  flex?: number;
  /** 兜底最小宽度：仅在单元格内容无法测量（ReactNode）时生效 */
  minWidth?: number;
  /** 该列所有字符串单元格文本；含 ReactNode 单元格时传 null 表示「量不出」 */
  texts: (string | number)[] | null;
}

export interface FitOptions {
  /** 可用宽度（已扣掉卡片描边与右侧滚动条预留） */
  avail: number;
  headFontSize: number;
  bodyFontSize: number;
  /** 单元格左右内边距之和，默认 6（与 DataTable 的 paddingHorizontal: 3 * 2 对齐） */
  cellPaddingX?: number;
  /** 单列安全余量，默认 1.5px，抵消字体度量误差 */
  slack?: number;
}

/** 任何一列都不允许窄到完全看不出是个单元格 */
const MIN_FLOOR = 24;
/** 量不出的列（ReactNode）用的默认兜底宽度 */
const DEFAULT_MIN_WIDTH = 40;
const DEFAULT_CELL_PADDING_X = 6;
const DEFAULT_SLACK = 1.5;

/** 半角窄符号：比数字还窄，按比例给「点、减号、百分号」这类字符留位 */
const NARROW_PUNCT = new Set(['.', ',', ':', '-', '%', '/', '+', '|', '(', ')']);

/** 中日韩标点与全角符号的起始码位，超过它一律按 1 个全角字宽算 */
const CJK_START = 0x2e80;

/**
 * 估算一段文本在给定字号下的渲染宽度（单位 px）
 * ------------------------------------------------------------------
 * 系数来自中文黑体在「半角数字 = 0.6em、汉字 = 1em」的经验比例；
 * 数字特意给到 0.6（而不是 0.5）是因为表格里 `num` 列用了 tabular-nums，
 * 等宽数字比比例字体里的数字更宽，宁宽勿窄。
 */
export function estimateTextWidth(text: string, fontSize: number): number {
  if (!text) return 0;
  if (!(fontSize > 0)) return 0;

  let em = 0;
  // 用 for...of 而不是 for + charCodeAt：emoji 等代理对必须当一个字符量，
  // 否则会把 1 个字符算成 2 个字符宽。
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;

    // ¥ 必须排在「全角判断」之前：¥ 有两种写法（A5 半角 / FFE5 全角），
    // 但视觉上都是窄货币符，按 0.62 算才不会把金额列估得虚胖。
    if (code === 0xa5 || code === 0xffe5) {
      em += 0.62;
      continue;
    }

    // 半角空格比任何字形都窄，单独处理（全角空格落在下面的全角分支里，按 1em 算）
    if (code === 0x20) {
      em += 0.28;
      continue;
    }

    // 汉字 / 假名 / 全角标点 / 中文标点（0x3000 起的全角区都落在这里）
    if (code >= CJK_START) {
      em += 1;
      continue;
    }

    const chStr = ch;
    if (NARROW_PUNCT.has(chStr)) {
      em += 0.33;
      continue;
    }

    if (code >= 0x30 && code <= 0x39) {
      em += 0.6; // 0-9
    } else if (code >= 0x41 && code <= 0x5a) {
      em += 0.68; // A-Z
    } else if (code >= 0x61 && code <= 0x7a) {
      em += 0.56; // a-z
    } else {
      em += 0.62; // 其它符号
    }
  }

  return em * fontSize;
}

/**
 * 计算每列宽度
 * ------------------------------------------------------------------
 * 规则（顺序即优先级）：
 *  1. 先给每列算「装得下它最长内容」的宽度 floor；
 *  2. 所有 floor 之和 ≤ 可用宽 → 把富余按 flex 摊掉，表格刚好占满（不留缝、不横滑）；
 *  3. 所有 floor 之和 > 可用宽 → 就用 floor，允许横向滑动。
 *     宁可让用户左右划，也绝不把「¥1234.56」裁成「¥1234.5」。
 */
export function computeColumnWidths(
  cols: FitColumn[],
  opt: FitOptions,
): { widths: number[]; needScroll: boolean; totalW: number; floors: number[] } {
  const cellPaddingX = opt.cellPaddingX ?? DEFAULT_CELL_PADDING_X;
  const slack = opt.slack ?? DEFAULT_SLACK;
  const avail = Math.max(0, opt.avail || 0);

  if (!cols.length) {
    return { widths: [], needScroll: false, totalW: 0, floors: [] };
  }

  const floors = cols.map((c) => {
    // texts 为 null 表示这一列有 ReactNode 单元格，估不出文字宽度，只能靠 minWidth 兜底
    const fallback = c.minWidth ?? DEFAULT_MIN_WIDTH;
    let content = 0;

    if (c.texts !== null) {
      content = estimateTextWidth(c.title, opt.headFontSize);
      for (const t of c.texts) {
        const w = estimateTextWidth(t == null ? '' : String(t), opt.bodyFontSize);
        if (w > content) content = w;
      }
    }

    const base = c.texts === null ? fallback : content;
    // ceil 是为了不让「差 0.2px」把文字顶到折行 / 省略号
    const floor = Math.ceil(base) + cellPaddingX + slack;
    return Math.max(MIN_FLOOR, floor);
  });

  const floorTotal = floors.reduce((a, b) => a + b, 0);

  if (floorTotal > avail) {
    // 放不下：列宽就停在内容宽度，交给外层横向 ScrollView
    return { widths: floors.slice(), needScroll: true, totalW: floorTotal, floors };
  }

  const extra = avail - floorTotal;
  const flexes = cols.map((c) => (c.flex && c.flex > 0 ? c.flex : 1));
  const sumFlex = flexes.reduce((a, b) => a + b, 0) || 1;

  const widths = floors.map((f, i) => f + Math.floor((extra * flexes[i]) / sumFlex));

  // Math.floor 的余数会累积成一条缝，全部补给最后一列，
  // 保证 totalW 精确等于 avail（否则右边缘会出现 1px 白条或溢出被裁）
  const distributed = widths.reduce((a, b) => a + b, 0) - floorTotal;
  widths[widths.length - 1] += extra - distributed;

  const totalW = widths.reduce((a, b) => a + b, 0);
  return { widths, needScroll: false, totalW, floors };
}
