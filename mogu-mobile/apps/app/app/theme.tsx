import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTheme } from '../src/context/ThemeContext';
import { THEME_KEYS, THEME_LABELS, THEMES, type ThemeKey } from '../src/lib/theme';
import { radius } from '../src/lib/theme';

/** 主题预览小色块（取各主题主色 + 背景） */
function ThemeSwatch({ themeKey }: { themeKey: ThemeKey }) {
  const p = THEMES[themeKey];
  return (
    <View style={styles.swatchRow}>
      <View style={[styles.swatchDot, { backgroundColor: p.primary }]} />
      <View style={[styles.swatchDot, { backgroundColor: p.bg, borderWidth: 1, borderColor: p.border }]} />
      <View style={[styles.swatchDot, { backgroundColor: p.headerGradient[0] }]} />
      <View style={[styles.swatchDot, { backgroundColor: p.headerGradient[1] }]} />
    </View>
  );
}

export default function ThemeScreen() {
  const insets = useSafeAreaInsets();
  const { themeKey, setTheme, palette } = useTheme();

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.headerTitle}>主题设置</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
        <Text style={[styles.desc, { color: palette.sub }]}>
          选择你喜欢的主题配色，全局背景与主色将随之切换。
        </Text>

        {THEME_KEYS.map((key) => {
          const active = key === themeKey;
          return (
            <Pressable
              key={key}
              onPress={() => setTheme(key)}
              style={[
                styles.option,
                {
                  backgroundColor: palette.card,
                  borderColor: active ? palette.primary : palette.border,
                  borderWidth: active ? 2 : 1,
                },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.optionLabel, { color: palette.text }]}>{THEME_LABELS[key]}</Text>
                <ThemeSwatch themeKey={key} />
              </View>
              {active && <Text style={[styles.check, { color: palette.primary }]}>✓</Text>}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 14,
    gap: 8,
  },
  backBtn: { paddingHorizontal: 4, paddingVertical: 4 },
  backText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '700', flex: 1, textAlign: 'center', marginRight: 40 },
  desc: { fontSize: 12.5, marginBottom: 16, lineHeight: 18 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.lg,
    padding: 16,
    marginBottom: 12,
  },
  optionLabel: { fontSize: 15, fontWeight: '600', marginBottom: 8 },
  check: { fontSize: 22, fontWeight: '800', marginLeft: 8 },
  swatchRow: { flexDirection: 'row', gap: 8 },
  swatchDot: { width: 22, height: 22, borderRadius: 6 },
});
