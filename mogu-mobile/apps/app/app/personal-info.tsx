import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTheme } from '../src/context/ThemeContext';
import { radius } from '../src/lib/theme';
import {
  ICP_LICENSE,
  PRIVACY_CHECKLIST,
  PRIVACY_UPDATED_AT,
  PersonalInfoItem,
} from '../src/lib/privacy';

const COLUMNS: { key: keyof PersonalInfoItem; label: string; width: number }[] = [
  { key: 'name', label: '信息项', width: 90 },
  { key: 'source', label: '来源', width: 110 },
  { key: 'purpose', label: '用途', width: 160 },
  { key: 'required', label: '必需性', width: 56 },
  { key: 'keep', label: '保存期限', width: 130 },
  { key: 'store', label: '存放方式', width: 110 },
];

const TABLE_WIDTH = COLUMNS.reduce((sum, c) => sum + c.width, 0);

export default function PersonalInfoScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = useTheme();

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.headerTitle}>个人信息清单</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
        <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
          <Text style={[styles.docTitle, { color: palette.text }]}>个人信息清单</Text>
          <Text style={[styles.meta, { color: palette.sub }]}>更新日期：{PRIVACY_UPDATED_AT}</Text>
          <Text style={[styles.tip, { color: palette.sub }]}>
            下表逐项说明收集的信息、来源、用途、是否必需、保存期限与存放方式。
          </Text>

          <ScrollView horizontal showsHorizontalScrollIndicator>
            <View
              style={[
                styles.table,
                { width: TABLE_WIDTH, borderColor: palette.border, backgroundColor: palette.card },
              ]}
            >
              <View style={[styles.row, { backgroundColor: palette.primaryLight }]}>
                {COLUMNS.map((col) => (
                  <Text
                    key={col.key}
                    style={[styles.cell, styles.th, { width: col.width, color: palette.primary, borderColor: palette.border }]}
                  >
                    {col.label}
                  </Text>
                ))}
              </View>

              {PRIVACY_CHECKLIST.map((item) => (
                <View key={item.name} style={styles.row}>
                  {COLUMNS.map((col) => (
                    <Text
                      key={col.key}
                      style={[
                        styles.cell,
                        { width: col.width, color: palette.text, borderColor: palette.border },
                        col.key === 'name' && styles.strong,
                      ]}
                    >
                      {item[col.key]}
                    </Text>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: palette.border }]}>
            <Text style={[styles.footerText, { color: palette.sub }]}>
              本清单自 {PRIVACY_UPDATED_AT} 起生效。如对清单内容有疑问，可通过系统内「意见箱」或联系管理员反馈。
            </Text>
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
  tip: { fontSize: 12, lineHeight: 19, marginTop: 14, marginBottom: 12 },

  table: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'stretch' },
  cell: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    fontSize: 11.5,
    lineHeight: 17,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  th: { fontSize: 11.5, fontWeight: '700' },
  strong: { fontWeight: '700' },

  footer: { marginTop: 22, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth },
  footerText: { fontSize: 11.5, lineHeight: 19 },
  icp: { fontSize: 10.5, textAlign: 'center', marginTop: 12 },
});
