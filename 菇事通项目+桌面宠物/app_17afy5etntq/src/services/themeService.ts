/**
 * 主题服务
 *
 * 功能：
 *   1. 定义可选的背景颜色、字体颜色、显示字体
 *   2. 将用户选择持久化到 localStorage
 *   3. 将主题应用到 document.documentElement 的 CSS 变量上
 *
 * 重要约束：
 *   主题仅影响界面外观（CSS 变量），不影响写入腾讯文档、本地 Excel 等操作的数据内容。
 *   导出/写入操作使用各自独立的样式，不引用主题变量。
 *
 * CSS 变量格式说明：
 *   颜色变量使用 HSL 通道格式（如 "210 20% 96%"），不带 hsl() 外壳。
 *   Tailwind 配置中通过 hsl(var(--xxx) / <alpha-value>) 包裹，支持透明度修饰符。
 *   --elevate-1 / --elevate-2 保持 rgba 格式，因为它们在 CSS 中直接使用，不经过 Tailwind。
 */

// ============== 类型定义 ==============

export interface ThemeSettings {
  /** 背景颜色 ID */
  background: string;
  /** 字体颜色 ID */
  fontColor: string;
  /** 显示字体 ID */
  fontFamily: string;
}

// ============== 主题预设 ==============

/** 背景颜色选项 */
export const BACKGROUND_COLORS = [
  { id: 'white', name: '白色', value: '#ffffff', sidebar: '#f5f5f5', card: '#ffffff' },
  { id: 'dark', name: '暗黑色', value: '#1a1a1a', sidebar: '#2a2a2a', card: '#2a2a2a' },
  { id: 'dark-purple', name: '黑紫色', value: '#1a0a2e', sidebar: '#2a1a3e', card: '#2a1a3e' },
  { id: 'ink-green', name: '墨绿色', value: '#0d2818', sidebar: '#1a3828', card: '#1a3828' },
  { id: 'light-purple', name: '淡紫色', value: '#e6e0f0', sidebar: '#f0eaf8', card: '#ffffff' },
  { id: 'light-pink', name: '淡粉色', value: '#fce4ec', sidebar: '#fdeef3', card: '#ffffff' },
] as const;

/** 字体颜色选项 */
export const FONT_COLORS = [
  { id: 'black', name: '黑', value: '#1a1a1a' },
  { id: 'white', name: '白', value: '#ffffff' },
  { id: 'green', name: '绿', value: '#008000' },
  { id: 'red', name: '红', value: '#cc0000' },
  { id: 'blue', name: '蓝', value: '#0066cc' },
  { id: 'pink', name: '粉', value: '#e91e63' },
  { id: 'purple', name: '紫', value: '#7b1fa2' },
  { id: 'orange', name: '橙', value: '#e65100' },
  { id: 'yellow', name: '黄', value: '#f9a825' },
  { id: 'cyan', name: '青', value: '#00838f' },
] as const;

/** 显示字体选项 */
export const FONT_FAMILIES = [
  { id: 'yahei', name: '微软雅黑', value: "'Microsoft YaHei', '微软雅黑', sans-serif" },
  { id: 'songti', name: '宋体', value: "'SimSun', '宋体', serif" },
  { id: 'yuncai', name: '华文云彩', value: "'STXingkai', '华文行楷', cursive" },
  { id: 'hupo', name: '华文琥珀', value: "'STHupo', '华文琥珀', sans-serif" },
] as const;

// ============== 存储 ==============

const THEME_STORAGE_KEY = 'app_theme_settings';

/** 默认主题 */
export const DEFAULT_THEME: ThemeSettings = {
  background: 'white',
  fontColor: 'black',
  fontFamily: 'yahei',
};

/** 从 localStorage 读取主题设置 */
export function loadTheme(): ThemeSettings {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_THEME };
    const parsed = JSON.parse(raw) as Partial<ThemeSettings>;
    return {
      background: parsed.background || DEFAULT_THEME.background,
      fontColor: parsed.fontColor || DEFAULT_THEME.fontColor,
      fontFamily: parsed.fontFamily || DEFAULT_THEME.fontFamily,
    };
  } catch {
    return { ...DEFAULT_THEME };
  }
}

/** 保存主题设置到 localStorage */
export function saveTheme(theme: ThemeSettings): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(theme));
  } catch {
    /* ignore */
  }
}

// ============== 颜色转换工具 ==============

/**
 * 将十六进制颜色转换为 HSL 通道字符串
 *
 * @param hex 十六进制颜色，如 "#ffffff" 或 "#1a1a1a"
 * @returns HSL 通道字符串，如 "0 0% 100%" 或 "0 0% 10%"
 *
 * 用于设置 CSS 变量，配合 Tailwind 的 hsl(var(--xxx) / <alpha-value>) 使用
 */
function hexToHslChannels(hex: string): string {
  // 解析十六进制
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = ((g - b) / d + (g < b ? 6 : 0));
        break;
      case g:
        h = ((b - r) / d + 2);
        break;
      case b:
        h = ((r - g) / d + 4);
        break;
    }
    h *= 60;
  }

  return `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

// ============== 主题应用 ==============

/**
 * 判断是否为深色背景
 * 用于自动调整辅助元素颜色（如边框、阴影等）
 */
function isDarkBackground(bgId: string): boolean {
  return ['dark', 'dark-purple', 'ink-green'].includes(bgId);
}

/**
 * 将主题应用到 document.documentElement
 *
 * 通过覆盖 CSS 变量实现：
 *   --background: 背景色（HSL 通道格式）
 *   --foreground: 字体颜色（HSL 通道格式）
 *   --card: 卡片背景（HSL 通道格式）
 *   --sidebar: 侧边栏背景（HSL 通道格式）
 *   --font-sans: 显示字体
 *
 * CSS 变量使用 HSL 通道格式（如 "210 20% 96%"），
 * 由 Tailwind 的 hsl(var(--xxx) / <alpha-value>) 包裹，
 * 支持 bg-primary/10 等透明度修饰符。
 *
 * 同时设置 data-theme 属性，便于 CSS 选择器区分深色/浅色主题
 */
export function applyTheme(theme: ThemeSettings): void {
  const root = document.documentElement;
  const bg = BACKGROUND_COLORS.find((b) => b.id === theme.background) || BACKGROUND_COLORS[0];
  const fc = FONT_COLORS.find((f) => f.id === theme.fontColor) || FONT_COLORS[0];
  const ff = FONT_FAMILIES.find((f) => f.id === theme.fontFamily) || FONT_FAMILIES[0];

  const dark = isDarkBackground(theme.background);

  // 基础颜色 —— 转换为 HSL 通道格式
  root.style.setProperty('--background', hexToHslChannels(bg.value));
  root.style.setProperty('--foreground', hexToHslChannels(fc.value));
  root.style.setProperty('--card', hexToHslChannels(bg.card));
  root.style.setProperty('--card-foreground', hexToHslChannels(fc.value));
  root.style.setProperty('--popover', hexToHslChannels(bg.card));
  root.style.setProperty('--popover-foreground', hexToHslChannels(fc.value));
  root.style.setProperty('--sidebar', hexToHslChannels(bg.sidebar));
  root.style.setProperty('--sidebar-foreground', hexToHslChannels(fc.value));

  // 深色主题下调整辅助颜色 —— 使用 HSL 通道格式的实色（替代原 rgba 半透明值）
  if (dark) {
    // 深色主题：使用浅灰色调的边框和辅助色
    const borderChannels = '0 0% 28%';
    const mutedChannels = '0 0% 18%';
    const mutedFgChannels = '0 0% 65%';

    root.style.setProperty('--border', borderChannels);
    root.style.setProperty('--input', borderChannels);
    root.style.setProperty('--muted', mutedChannels);
    root.style.setProperty('--muted-foreground', mutedFgChannels);
    root.style.setProperty('--secondary', mutedChannels);
    root.style.setProperty('--secondary-foreground', hexToHslChannels(fc.value));
    root.style.setProperty('--accent', mutedChannels);
    root.style.setProperty('--accent-foreground', hexToHslChannels(fc.value));
    root.style.setProperty('--sidebar-border', borderChannels);
    root.style.setProperty('--sidebar-accent', mutedChannels);
    root.style.setProperty('--sidebar-accent-foreground', '221 83% 53%');
    // elevate 保持 rgba 格式（直接在 CSS 中使用，不经过 Tailwind）
    root.style.setProperty('--elevate-1', 'rgba(255,255,255,0.04)');
    root.style.setProperty('--elevate-2', 'rgba(255,255,255,0.10)');
  } else {
    // 浅色主题：恢复默认 HSL 通道值
    root.style.setProperty('--border', '214 15% 85%');
    root.style.setProperty('--input', '214 15% 85%');
    root.style.setProperty('--muted', '210 20% 92%');
    root.style.setProperty('--muted-foreground', '215 14% 45%');
    root.style.setProperty('--secondary', '210 20% 92%');
    root.style.setProperty('--secondary-foreground', hexToHslChannels(fc.value));
    root.style.setProperty('--accent', '210 20% 92%');
    root.style.setProperty('--accent-foreground', hexToHslChannels(fc.value));
    root.style.setProperty('--sidebar-border', '220 14% 89%');
    root.style.setProperty('--sidebar-accent', '222 100% 94%');
    root.style.setProperty('--sidebar-accent-foreground', '221 83% 53%');
    root.style.setProperty('--elevate-1', 'rgba(0,0,0,0.03)');
    root.style.setProperty('--elevate-2', 'rgba(0,0,0,0.08)');
  }

  // 字体
  root.style.setProperty('--font-sans', ff.value);

  // 标记深色/浅色模式
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  root.setAttribute('data-bg', theme.background);
}

/**
 * 重置主题为默认值
 */
export function resetTheme(): void {
  const root = document.documentElement;
  // 移除自定义 CSS 变量，恢复到 index.css 中的默认值
  const customProps = [
    '--background', '--foreground', '--card', '--card-foreground',
    '--popover', '--popover-foreground', '--sidebar', '--sidebar-foreground',
    '--border', '--input', '--muted', '--muted-foreground',
    '--secondary', '--secondary-foreground', '--accent', '--accent-foreground',
    '--sidebar-border', '--sidebar-accent', '--sidebar-accent-foreground',
    '--elevate-1', '--elevate-2', '--font-sans',
  ];
  customProps.forEach((prop) => root.style.removeProperty(prop));
  root.removeAttribute('data-theme');
  root.removeAttribute('data-bg');
  saveTheme({ ...DEFAULT_THEME });
}
