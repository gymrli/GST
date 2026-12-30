import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { applyTheme, THEME_KEYS, THEMES, type ThemeKey, type ThemePalette } from '../lib/theme';
import { storage } from '../lib/storage';

const THEME_STORAGE_KEY = 'mogu_theme';

interface ThemeValue {
  themeKey: ThemeKey;
  palette: ThemePalette;
  /** 头部渐变背景色（当前主题的「背景」） */
  headerGradient: [string, string];
  setTheme: (key: ThemeKey) => void;
  /** 是否夜间模式（深色主题） */
  isDark: boolean;
}

const Ctx = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeKey, setThemeKey] = useState<ThemeKey>('default');

  // 启动：恢复上次主题
  useEffect(() => {
    (async () => {
      try {
        const saved = await storage.get(THEME_STORAGE_KEY);
        if (saved && THEME_KEYS.includes(saved as ThemeKey)) {
          applyTheme(saved as ThemeKey);
          setThemeKey(saved as ThemeKey);
        }
      } catch { /* ignore */ }
    })();
  }, []);

  const setTheme = useCallback((key: ThemeKey) => {
    applyTheme(key);
    setThemeKey(key);
    storage.set(THEME_STORAGE_KEY, key).catch(() => {});
  }, []);

  const palette = THEMES[themeKey] || THEMES.default;

  const value = useMemo<ThemeValue>(
    () => ({
      themeKey,
      palette,
      headerGradient: palette.headerGradient,
      setTheme,
      isDark: themeKey === 'dark',
    }),
    [themeKey, palette, setTheme],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTheme 必须在 ThemeProvider 内使用');
  return v;
}
