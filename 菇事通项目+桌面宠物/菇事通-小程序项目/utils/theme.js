/** 主题与考勤状态配色，对应网页端 src/lib/theme.ts */
var THEMES = {
  default: {
    label: '系统默认',
    primary: '#006BD6', primaryDark: '#0057AD', primaryLight: '#E6F1FC',
    bg: '#F4F6FA', card: '#FFFFFF', text: '#111827', sub: '#6B7280',
    muted: '#9CA3AF', border: '#E5E7EB',
    header1: '#006BD6', header2: '#0057AD'
  },
  pink: {
    label: '少女粉',
    primary: '#E8548A', primaryDark: '#D13B74', primaryLight: '#FDEBF2',
    bg: '#FFF5F8', card: '#FFFFFF', text: '#3D2430', sub: '#8A5E6E',
    muted: '#B994A2', border: '#F5D6E2',
    header1: '#F472A6', header2: '#E8548A'
  },
  green: {
    label: '农业绿',
    primary: '#3E8E5A', primaryDark: '#2F7047', primaryLight: '#E8F5ED',
    bg: '#F3F8F4', card: '#FFFFFF', text: '#1E3327', sub: '#5B7263',
    muted: '#93A99B', border: '#DCEAE0',
    header1: '#4CAF6D', header2: '#3E8E5A'
  },
  purple: {
    label: '暗夜紫',
    primary: '#7C5CBF', primaryDark: '#6648A5', primaryLight: '#F1EBFA',
    bg: '#F7F4FC', card: '#FFFFFF', text: '#2A2140', sub: '#6E6284',
    muted: '#A297B5', border: '#E6DFF2',
    header1: '#9A7BD0', header2: '#7C5CBF'
  },
  dark: {
    label: '夜间模式',
    primary: '#5B8DEF', primaryDark: '#4A7BE0', primaryLight: '#1E2A44',
    bg: '#12151C', card: '#1C2029', text: '#E6EAF2', sub: '#9AA3B2',
    muted: '#6B7280', border: '#2A303C',
    header1: '#1F2733', header2: '#12151C'
  }
};

var THEME_KEYS = ['default', 'pink', 'green', 'purple', 'dark'];

var STATUS_COLOR = {
  full: { fg: '#16A34A', bg: '#DCFCE7', symbol: '√', label: '全勤' },
  half: { fg: '#2563EB', bg: '#DBEAFE', symbol: '◎', label: '半天' },
  rest: { fg: '#9333EA', bg: '#F3E8FF', symbol: '☒', label: '休息' },
  leave: { fg: '#DC2626', bg: '#FEE2E2', symbol: '×', label: '请假' },
  absent: { fg: '#6B7280', bg: '#F3F4F6', symbol: '○', label: '缺勤' }
};

function getPalette(key) {
  return THEMES[key] || THEMES.default;
}

/** 生成可绑定到根节点 style 的 CSS 变量字符串 */
function themeStyle(key) {
  var p = getPalette(key);
  return [
    '--primary:' + p.primary,
    '--primary-dark:' + p.primaryDark,
    '--primary-light:' + p.primaryLight,
    '--bg:' + p.bg,
    '--card:' + p.card,
    '--text:' + p.text,
    '--sub:' + p.sub,
    '--muted:' + p.muted,
    '--border:' + p.border,
    '--header1:' + p.header1,
    '--header2:' + p.header2
  ].join(';');
}

/** 页面进入时统一应用主题：根样式 + 系统导航栏配色 */
function applyPageTheme(page, key) {
  var p = getPalette(key);
  if (!page || !page.setData) return p;
  page.setData({ themeKey: key, themeStyle: themeStyle(key) });
  try {
    // 导航栏背景始终是主题主色（深/亮色底），标题必须用白字才有对比度；
    // 之前跟随主题设成 black，蓝底黑字几乎看不清。
    wx.setNavigationBarColor({
      frontColor: '#ffffff',
      backgroundColor: p.primary
    });
  } catch (e) {}
  return p;
}

module.exports = {
  THEMES: THEMES,
  THEME_KEYS: THEME_KEYS,
  STATUS_COLOR: STATUS_COLOR,
  getPalette: getPalette,
  themeStyle: themeStyle,
  applyPageTheme: applyPageTheme
};
