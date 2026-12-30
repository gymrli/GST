import React, { useCallback, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { LayoutChangeEvent, StyleProp, ViewStyle } from 'react-native';
import { colors, radius } from '../../lib/theme';
import { useTheme } from '../../context/ThemeContext';
import { CN_FONT, NUM_FONT_VARIANT, useResponsive } from '../../lib/responsive';
import { computeColumnWidths, type FitColumn } from './fitColumns';

/**
 * 固定表头的数据表
 * ------------------------------------------------------------------
 * 表头在滚动容器**外面**，所以纵向滚动时表头不动；
 * 表体是独立 ScrollView，始终带上下滚动条（showsVerticalScrollIndicator）。
 *
 * 两种布局：
 *  - fill=true  表格占满父级剩余高度（页面头部/汇总已固定时用）
 *  - fill=false 表格自身限制最大高度，页内其余内容仍可整页滚动
 *
 * 2026-11-25：列多了手机上会挤成「个人...／小组...」这种截断。
 * 现在每列可以给 `minWidth`，总宽超出可用宽度时表格**整体左右滑动**
 * （表头跟着一起平移，纵向仍然固定），保证每个单元格都能看全。
 *
 * 2026-11-25 修：fill=true 时内层容器（宽 totalW）原来是 auto 高度，
 * 里面的表体 ScrollView 用 flex:1 却拿不到确定高度 → 被撑到「全部行的高度」，
 * 于是被卡片 overflow:hidden 裁掉，看起来就是「列表不能上下滑」。
 * 现在给卡片挂 onLayout 量出实际高度，再把固定高度交给内层容器，
 * 表体才有确定的视口高度、能正常滚动（横滑 + 纵滑两种布局都成立）。
 *
 * 2026-11-25 二次修正（计件明细最右列「计件工资」被裁切）：
 * 旧算法是「可用宽 × flex 再抬到 minWidth」，而 minWidth 之和一旦超过手机内容区，
 * 就退成横向滚动，卡片 overflow:hidden 直接把最后一列切掉（「¥147.4」缺末位）。
 * 现在列宽改为**按内容实测**（见 fitColumns.ts）：先算每列装得下最长文字的最小宽，
 * 够就按 flex 摊掉富余，不够才允许横滑；`minWidth` 只作「量不出的列」的兜底。
 * 同时宽度改成量卡片的**真实宽度**（而不是拿视口推算），不再靠猜视口减 padding。
 *
 * 表格总宽 = 卡片内宽（不铺满的话，表头灰条和隔行底色会在右侧停住、露一条白边）：
 * 做法是「算文字时先扣掉 RIGHT_GUTTER，再把 RIGHT_GUTTER 加回最后一列，并作为它的
 * paddingRight」——一个负责让文字躲开右侧滚动条，一个负责把底色铺满，两者缺一不可。
 *
 * 为什么 web 的 RIGHT_GUTTER 更大（11 而不是 6）：原生 iOS/Android 的纵向指示器是
 * **浮层**，不占布局；但 RN-web 的表体是 `overflow-y:auto` 的普通 div，浏览器经典
 * 滚动条**占布局**，会把内容盒从右侧挤窄 8px（app/_layout.tsx 全局定成 8px 宽）。
 * 若不给它留位，最后一列会被这 8px 切掉 —— 也就是在桌面浏览器上原样复现这个 bug。
 */
export interface TableColumn {
  key: string;
  title: string;
  /** 列宽权重（默认 1）：只用来分配「装下所有内容后剩下的富余空间」 */
  flex?: number;
  /** 兜底最小宽度（px）：仅在单元格是 ReactNode（量不出文字宽）时生效，别拿它当排版主力 */
  minWidth?: number;
  align?: 'left' | 'right' | 'center';
  /** 数字列：等宽数字，小数点上下对齐 */
  num?: boolean;
}

export interface TableRow {
  key: string;
  cells: React.ReactNode[];
  onPress?: () => void;
}

/**
 * Web 端浏览器滚动条宽度：与 app/_layout.tsx 里 `#root ::-webkit-scrollbar{width:8px}`
 * 保持一致。改了那处全局 CSS，这里也要跟着改，否则最后一列会重新被切。
 * RN-web 的纵向表体是 `overflow-y:auto` 的普通 div，经典滚动条**占布局**，
 * 会把内容盒从右侧挤窄这么多；原生（iOS/Android）的指示器是浮层，不占布局，所以为 0。
 */
const WEB_SCROLLBAR_W = 8;
const SCROLLBAR_W = Platform.OS === 'web' ? WEB_SCROLLBAR_W : 0;
/** 单元格左右内边距（必须与 styles.cell / styles.headCell 的 paddingHorizontal 一致） */
const CELL_PAD_X = 3;
/**
 * 最后一列右侧要让出来的宽度：
 *  - 原生 6：浮层指示器约 3px + 呼吸位，免得指示器压在文字上；
 *  - web 11：占布局的滚动条 8px + 3px 呼吸位。
 * 注意这段宽度**不是**从表格总宽里挖掉，而是最后变成最后一列的 paddingRight（见组件内注释）。
 */
const RIGHT_GUTTER = Platform.OS === 'web' ? SCROLLBAR_W + CELL_PAD_X : 6;
/** 卡片左右描边合计（web 的 hairline 是 1px，两侧共 2px） */
const CARD_BORDER = 2;
/** 拿不到实测宽度时的回退估算（视口内容宽 - 页面左右 padding 16*2 - 卡片描边） */
const FALLBACK_PAD_X = 32;

interface DataTableProps {
  columns: TableColumn[];
  rows: TableRow[];
  fill?: boolean;
  maxHeight?: number;
  emptyText?: string;
  /** 卡片外宽（含描边；外部已量到宽度时传，不传则自己量，首帧回退按视口估算） */
  availWidth?: number;
  style?: StyleProp<ViewStyle>;
}

export function DataTable({
  columns,
  rows,
  fill = false,
  maxHeight = 380,
  emptyText = '暂无数据',
  availWidth,
  style,
}: DataTableProps) {
  const { scale, contentWidth } = useResponsive();
  const { palette } = useTheme();
  const styles = useMemo(() => makeStyles(palette), [palette]);
  const fs = (n: number, min = 10) => Math.max(min, Math.round(n * scale * 10) / 10);
  const rowH = Math.round(34 * scale);

  /** 表头 / 表体字号：列宽估算必须用同一套字号，否则量出来的宽和实际渲染对不上 */
  const headFs = fs(10, 9);
  const bodyFs = fs(11, 10);

  /** 卡片实际高度（fill 时用它给内层容器一个确定高度，表体才能滚动） */
  const [boxH, setBoxH] = useState(0);
  /** 卡片实际宽度：实测比「视口减 padding」靠谱，ReactNode 单元格 / 自定义 style 都不会算错 */
  const [cardW, setCardW] = useState(0);

  const onCardLayout = useCallback((e: LayoutChangeEvent) => {
    const { height, width } = e.nativeEvent.layout;
    const h = Math.round(height);
    const w = Math.round(width);
    // 变化小于 1px 不重算，避免子像素抖动引发的无限重排
    setBoxH((prev) => (Math.abs(prev - h) > 1 ? h : prev));
    setCardW((prev) => (Math.abs(prev - w) > 1 ? w : prev));
  }, []);

  /* 卡片内宽：可用宽度优先用实测卡片宽；首帧量不到时按视口估算 */
  const baseW = availWidth ?? (cardW > 0 ? cardW : contentWidth - FALLBACK_PAD_X - CARD_BORDER);
  const cardInner = Math.max(0, baseW - CARD_BORDER);

  /**
   * 「先扣 gutter 算文字、再把 gutter 加回最后一列」——这两步不是重复计算，各管一件事：
   *  1) 扣掉：算列宽时按「文字 + 内边距」定宽，保证最长的那行字也不会被浮层指示器
   *     （web 上是占布局的滚动条）或卡片右边缘遮住；
   *  2) 加回：表格总宽必须是卡片内宽，否则表头灰条 / 隔行底色会停在卡片右边缘前几像素，
   *     露出一条白边，看起来像没铺满。
   * 加回的那几像素最终变成最后一列的 paddingRight，所以文字位置不动、只是「外框」补齐。
   */
  const textAvail = Math.max(0, cardInner - RIGHT_GUTTER);

  /* 把 columns + rows 摊成「可测量」的形状：单元格是 ReactNode 的列标成 null */
  const fitCols = useMemo<FitColumn[]>(
    () =>
      columns.map((c, i) => {
        const texts: (string | number)[] = [];
        let measurable = true;
        for (const r of rows) {
          const cell = r.cells[i];
          if (typeof cell === 'string' || typeof cell === 'number') {
            texts.push(cell);
          } else {
            // 只要有一格是 ReactNode 就整列放弃测量（可能带样式/图标，量不准）
            measurable = false;
            break;
          }
        }
        return { title: c.title, flex: c.flex, minWidth: c.minWidth, texts: measurable ? texts : null };
      }),
    [columns, rows],
  );

  const { widths, needScroll, totalW } = useMemo(() => {
    // needScroll 用「扣掉 gutter 后的宽度」判定：不能因为把 gutter 加回列宽就误判成要横滑
    const res = computeColumnWidths(fitCols, {
      avail: textAvail,
      headFontSize: headFs,
      bodyFontSize: bodyFs,
      cellPaddingX: CELL_PAD_X * 2,
    });
    const w = res.widths.slice();
    // 收口：把这让出去的 gutter 还到最后一列，总宽刚好铺满卡片内宽
    if (w.length) w[w.length - 1] += RIGHT_GUTTER;
    return { widths: w, needScroll: res.needScroll, totalW: w.reduce((a, b) => a + b, 0) };
  }, [fitCols, textAvail, headFs, bodyFs]);

  /** 最后一列两边的内边距不对等：右侧要多让出 gutter，文字才落在滚动条左边 */
  const lastColPadRight = CELL_PAD_X + RIGHT_GUTTER;

  const cellAlign = (c: TableColumn) =>
    c.align === 'right' ? 'flex-end' : c.align === 'center' ? 'center' : 'flex-start';
  const textAlign = (c: TableColumn) =>
    c.align === 'right' ? 'right' : c.align === 'center' ? 'center' : 'left';

  const body = rows.length ? (
    <ScrollView
      style={fill ? styles.bodyFill : { maxHeight }}
      contentContainerStyle={styles.bodyContent}
      showsVerticalScrollIndicator
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
    >
      {rows.map((r, idx) => {
        const rowInner = (
          <>
            {columns.map((c, i) => (
              <View
                key={c.key}
                style={[
                  styles.cell,
                  { width: widths[i], alignItems: cellAlign(c) },
                  i === columns.length - 1 ? { paddingRight: lastColPadRight } : null,
                ]}
              >
                {typeof r.cells[i] === 'string' || typeof r.cells[i] === 'number' ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.cellText,
                      { fontSize: bodyFs, textAlign: textAlign(c) },
                      c.num ? styles.numText : null,
                      CN_FONT ? { fontFamily: CN_FONT } : null,
                    ]}
                  >
                    {r.cells[i] as any}
                  </Text>
                ) : (
                  r.cells[i]
                )}
              </View>
            ))}
          </>
        );

        return r.onPress ? (
          <Pressable
            key={r.key}
            onPress={r.onPress}
            style={({ pressed }) => [
              styles.row,
              { height: rowH },
              idx % 2 === 1 && styles.rowAlt,
              pressed && styles.rowPressed,
            ]}
          >
            {rowInner}
          </Pressable>
        ) : (
          <View key={r.key} style={[styles.row, { height: rowH }, idx % 2 === 1 && styles.rowAlt]}>
            {rowInner}
          </View>
        );
      })}
    </ScrollView>
  ) : (
    <View style={styles.emptyBox}>
      <Text style={[styles.emptyText, { fontSize: fs(11) }]}>{emptyText}</Text>
    </View>
  );

  /* fill：量到高度后给确定高度（减 1px 卡片描边）；首帧还没量到时先用 flex 兜住 */
  const innerStyle: StyleProp<ViewStyle> = fill
    ? boxH > 0
      ? { width: totalW, height: Math.max(0, boxH - 1) }
      : { width: totalW, flex: 1, minHeight: 0 }
    : { width: totalW };

  const inner = (
    <View style={innerStyle}>
      {/* 固定表头 */}
      <View style={styles.headRow}>
        {columns.map((c, i) => (
          <View
            key={c.key}
            style={[
              styles.headCell,
              { width: widths[i], alignItems: cellAlign(c) },
              i === columns.length - 1 ? { paddingRight: lastColPadRight } : null,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.headText,
                { fontSize: headFs, textAlign: textAlign(c) },
                CN_FONT ? { fontFamily: CN_FONT } : null,
              ]}
            >
              {c.title}
            </Text>
          </View>
        ))}
      </View>

      {/* 表体：独立滚动区 */}
      {body}
    </View>
  );

  return (
    <View style={[styles.card, fill && styles.cardFill, style]} onLayout={onCardLayout}>
      {needScroll ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator
          style={fill ? styles.hScrollFill : undefined}
          contentContainerStyle={fill ? styles.hScrollContentFill : undefined}
          nestedScrollEnabled
        >
          {inner}
        </ScrollView>
      ) : (
        inner
      )}
    </View>
  );
}

const makeStyles = (_palette: any) => StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  cardFill: { flex: 1, minHeight: 0 },

  hScrollFill: { flex: 1, minHeight: 0 },
  /* 横向滚动容器的内容层撑满高度，里面的「表头 + 表体」才能继续用 flex 分配高度 */
  hScrollContentFill: { flexGrow: 1, alignItems: 'stretch' },

  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primaryLight,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    paddingVertical: 6,
  },
  /* paddingHorizontal 必须等于常量 CELL_PAD_X，列宽估算是按它留白的 */
  /* 2026-11-26：单元格内文字垂直居中 —— justifyContent 控制 column 主轴（纵向），
     alignSelf 让 cell 在行内撑满，文字才真正落在行高中线上 */
  headCell: { paddingHorizontal: CELL_PAD_X, justifyContent: 'center', alignSelf: 'stretch' },
  headText: { fontWeight: '700', color: colors.sub },

  bodyFill: { flex: 1, minHeight: 0 },
  bodyContent: { paddingBottom: 2 },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowAlt: { backgroundColor: colors.card },
  rowPressed: { backgroundColor: colors.primaryLight },
  /* 同上：与 CELL_PAD_X 保持一致（最后一列的右侧会叠加 RIGHT_GUTTER） */
  cell: { paddingHorizontal: CELL_PAD_X, justifyContent: 'center', alignSelf: 'stretch' },
  cellText: { color: colors.text },
  numText: { ...(NUM_FONT_VARIANT ? { fontVariant: NUM_FONT_VARIANT } : {}) },

  emptyBox: { paddingVertical: 34, alignItems: 'center' },
  emptyText: { color: colors.muted },
});
