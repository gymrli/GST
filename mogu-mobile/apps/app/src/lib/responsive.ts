import { Platform, useWindowDimensions } from 'react-native';

/**
 * 视口自适应 + 中文排版基准
 * ------------------------------------------------------------------
 * 目标：
 *  1) 手机按各自逻辑宽自动缩放（360 / 375 / 390 / 414 / 430 都成立）；
 *  2) 电脑浏览器打开时不做成「拉伸的巨型手机页」，内容列限宽居中；
 *  3) 中文字体走国标排版习惯的字体栈（苹方 / 鸿蒙黑体 / 微软雅黑 / 思源黑体），
 *     数字用等宽数字（tabular-nums），保证表格里的小数点上下对齐。
 */

/** 内容列最大宽度：超过它的视口两侧留白，内容居中 */
export const CONTENT_MAX_WIDTH = 760;

/**
 * 排版基准宽度
 * 2026-11-25：用户反馈「手机上字体偏大、内容挤到折行」。
 * 原基准 390 + 上限 1.15 会让 430/440 宽的大屏手机把字号放到 1.1 倍以上；
 * 现改为 420 基准、上限 1.0（大屏不再放大）、下限 0.88（小屏仍可读）。
 */
const BASE_WIDTH = 420;

/** 字号下限 / 上限：低于 0.88 会看不清，高于 1.0 会像「老年机」 */
const MIN_SCALE = 0.88;
const MAX_SCALE = 1.0;

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export interface Responsive {
  width: number;
  height: number;
  /** 实际内容列宽（已按 CONTENT_MAX_WIDTH 截断） */
  contentWidth: number;
  /** 字号 / 间距缩放系数 */
  scale: number;
  /** 窄屏老机型（<360） */
  isCompact: boolean;
  /** 桌面浏览器（视口宽于内容列） */
  isDesktop: boolean;
}

export function useResponsive(): Responsive {
  const { width, height } = useWindowDimensions();
  const contentWidth = Math.min(width || BASE_WIDTH, CONTENT_MAX_WIDTH);
  const scale = clamp(contentWidth / BASE_WIDTH, MIN_SCALE, MAX_SCALE);
  return {
    width,
    height,
    contentWidth,
    scale,
    isCompact: width > 0 && width < 360,
    isDesktop: width > CONTENT_MAX_WIDTH + 1,
  };
}

/**
 * 字号换算：以设计稿（390 宽）字号为基准，按视口缩放
 * - 保留 1 位小数，避免行高抖动
 * - 正文下限 12（中文最小可读字号）
 */
export function makeFs(scale: number) {
  return (base: number, min = 12): number => Math.max(min, Math.round(base * scale * 10) / 10);
}

/** 国标排版常用中文字体栈（仅 Web 生效，原生端跟随系统） */
export const CN_FONT: string | undefined = Platform.select({
  web:
    "'PingFang SC','HarmonyOS Sans SC','Microsoft YaHei','Source Han Sans SC','Noto Sans SC','Hiragino Sans GB','Heiti SC',system-ui,sans-serif",
  default: undefined,
});

/** 等宽数字：金额 / 产量列上下对齐 */
export const NUM_FONT_VARIANT: any = Platform.select({
  web: ['tabular-nums'],
  default: undefined,
});
