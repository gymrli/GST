export const colors = {
  primary: '#006BD6',
  primaryDark: '#0057AD',
  primaryLight: '#E6F1FC',
  bg: '#F4F6FA',
  card: '#FFFFFF',
  text: '#111827',
  sub: '#6B7280',
  muted: '#9CA3AF',
  border: '#E5E7EB',
  up: '#EF4444', // 涨=红（国内习惯）
  down: '#16A34A', // 跌=绿
  warn: '#F59E0B',
  danger: '#DC2626',
};

export const statusColor: Record<string, { fg: string; bg: string; symbol: string; label: string }> = {
  full: { fg: '#16A34A', bg: '#DCFCE7', symbol: '√', label: '全勤' },
  half: { fg: '#2563EB', bg: '#DBEAFE', symbol: '◎', label: '半天' },
  rest: { fg: '#9333EA', bg: '#F3E8FF', symbol: '☒', label: '休息' },
  leave: { fg: '#DC2626', bg: '#FEE2E2', symbol: '×', label: '请假' },
  absent: { fg: '#6B7280', bg: '#F3F4F6', symbol: '○', label: '缺勤' },
};

export const radius = { sm: 8, md: 12, lg: 16, xl: 20 };

export const shadow = {
  card: {
    shadowColor: '#0B1F3A',
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
};

/* ==================================================================
 * 主题系统（2026-11-26 新增）
 * ------------------------------------------------------------------
 * 5 个主题：系统默认 / 少女粉 / 农业绿 / 暗夜紫 / 夜间模式。
 * colors 是一个**可变对象**：所有组件 `import { colors }` 拿到的是同一引用，
 * 切换主题时原地更新字段，配合全局重渲染即实现「全局配色跟着变」，
 * 无需改动任何现有组件。
 * ================================================================== */

export type ThemeKey = 'default' | 'pink' | 'green' | 'purple' | 'dark';

export interface ThemePalette {
  primary: string;
  primaryDark: string;
  primaryLight: string;
  bg: string;
  card: string;
  text: string;
  sub: string;
  muted: string;
  border: string;
  /** 页面头部/导航高亮渐变色（少女粉/农业绿等主题的「背景」） */
  headerGradient: [string, string];
}

export const THEME_KEYS: ThemeKey[] = ['default', 'pink', 'green', 'purple', 'dark'];

export const THEME_LABELS: Record<ThemeKey, string> = {
  default: '系统默认',
  pink: '少女粉',
  green: '农业绿',
  purple: '暗夜紫',
  dark: '夜间模式',
};

/** 各主题完整配色（colors 的可变字段 + 头部渐变） */
export const THEMES: Record<ThemeKey, ThemePalette> = {
  default: {
    primary: '#006BD6',
    primaryDark: '#0057AD',
    primaryLight: '#E6F1FC',
    bg: '#F4F6FA',
    card: '#FFFFFF',
    text: '#111827',
    sub: '#6B7280',
    muted: '#9CA3AF',
    border: '#E5E7EB',
    headerGradient: ['#006BD6', '#0057AD'],
  },
  pink: {
    primary: '#E8548A',
    primaryDark: '#D13B74',
    primaryLight: '#FDEBF2',
    bg: '#FFF5F8',
    card: '#FFFFFF',
    text: '#3D2430',
    sub: '#8A5E6E',
    muted: '#B994A2',
    border: '#F5D6E2',
    headerGradient: ['#F472A6', '#E8548A'],
  },
  green: {
    primary: '#3E8E5A',
    primaryDark: '#2F7047',
    primaryLight: '#E8F5ED',
    bg: '#F3F8F4',
    card: '#FFFFFF',
    text: '#1E3327',
    sub: '#5B7263',
    muted: '#93A99B',
    border: '#DCEAE0',
    headerGradient: ['#4CAF6D', '#3E8E5A'],
  },
  purple: {
    primary: '#7C5CBF',
    primaryDark: '#6648A5',
    primaryLight: '#F1EBFA',
    bg: '#F7F4FC',
    card: '#FFFFFF',
    text: '#2A2140',
    sub: '#6E6284',
    muted: '#A297B5',
    border: '#E6DFF2',
    headerGradient: ['#9A7BD0', '#7C5CBF'],
  },
  dark: {
    primary: '#5B8DEF',
    primaryDark: '#4A7BE0',
    primaryLight: '#1E2A44',
    bg: '#12151C',
    card: '#1C2029',
    text: '#E6EAF2',
    sub: '#9AA3B2',
    muted: '#6B7280',
    border: '#2A303C',
    headerGradient: ['#1F2733', '#12151C'],
  },
};

/**
 * 应用当前主题到可变 colors 对象（原地更新字段，触发全局生效）。
 * 返回应用后的 palette。
 */
export function applyTheme(key: ThemeKey): ThemePalette {
  const p = THEMES[key] || THEMES.default;
  (colors as any).primary = p.primary;
  (colors as any).primaryDark = p.primaryDark;
  (colors as any).primaryLight = p.primaryLight;
  (colors as any).bg = p.bg;
  (colors as any).card = p.card;
  (colors as any).text = p.text;
  (colors as any).sub = p.sub;
  (colors as any).muted = p.muted;
  (colors as any).border = p.border;
  return p;
}
