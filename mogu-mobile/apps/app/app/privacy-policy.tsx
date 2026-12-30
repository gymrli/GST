import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTheme } from '../src/context/ThemeContext';
import { radius } from '../src/lib/theme';
import {
  ICP_LICENSE,
  PRIVACY_FOOTER,
  PRIVACY_INTRO,
  PRIVACY_SECTIONS,
  PRIVACY_TITLE,
  PRIVACY_UPDATED_AT,
  PRIVACY_VERSION,
} from '../src/lib/privacy';

export default function PrivacyPolicyScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = useTheme();

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.headerTitle}>隐私政策</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
        <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
          <Text style={[styles.docTitle, { color: palette.text }]}>{PRIVACY_TITLE}</Text>
          <Text style={[styles.meta, { color: palette.sub }]}>
            版本 {PRIVACY_VERSION} · 更新日期：{PRIVACY_UPDATED_AT}
          </Text>
          <Text style={[styles.para, { color: palette.text }]}>{PRIVACY_INTRO}</Text>

          {PRIVACY_SECTIONS.map((section) => (
            <View key={section.heading}>
              <Text style={[styles.heading, { color: palette.primary }]}>{section.heading}</Text>
              {section.items.map((line, i) => (
                <Text key={`${section.heading}-${i}`} style={[styles.para, { color: palette.text }]}>
                  {line}
                </Text>
              ))}
            </View>
          ))}

          <View style={[styles.footer, { borderTopColor: palette.border }]}>
            <Text style={[styles.footerText, { color: palette.sub }]}>{PRIVACY_FOOTER}</Text>
            <Text style={[styles.icp, { color: palette.muted }]}>{ICP_LICENSE}</Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 14, gap: 8 },
  backBtn: { paddingHorizontal: 4, paddingVertical: 4 },
  backText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '700', flex: 1, textAlign: 'center', marginRight: 40 },

  card: { borderRadius: radius.lg, borderWidth: 1, padding: 18 },
  docTitle: { fontSize: 17, fontWeight: '800', textAlign: 'center' },
  meta: { fontSize: 11, textAlign: 'center', marginTop: 6 },
  para: { fontSize: 13, lineHeight: 22, marginTop: 10 },
  heading: { fontSize: 14, fontWeight: '800', marginTop: 18, marginBottom: 2 },
  footer: { marginTop: 24, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth },
  footerText: { fontSize: 11.5, lineHeight: 19 },
  icp: { fontSize: 10.5, textAlign: 'center', marginTop: 12 },
});
