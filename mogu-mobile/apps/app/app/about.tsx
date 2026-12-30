import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTheme } from '../src/context/ThemeContext';
import { useAuth } from '../src/context/AuthContext';
import { api } from '../src/lib/api';
import { ProtocolSheet } from '../src/components/ProtocolSheet';
import { colors, radius } from '../src/lib/theme';
import { alertDialog } from '../src/lib/dialog';

/** 关于页显示的版本号（用户口径 2026-11-26：V1.0） */
const ABOUT_VERSION = 'V1.0';

const FEATURES: { title: string; desc: string }[] = [
  { title: '产量概览', desc: '一屏查看个人本月产量、出勤与计件薪酬概览' },
  { title: '智能考勤', desc: '按日历查看每日出勤状态与加班情况' },
  { title: '计件查询', desc: '按日查看个人产量、小组产量与计件金额' },
  { title: '人员查询', desc: '生产管理岗查阅鹿茸菇生产部在职人员信息' },
  { title: '投诉建议', desc: '向意见箱投递建议，可拍照、传文件、匿名提交' },
  { title: '主题设置', desc: '五套配色主题，随个人喜好切换' },
];

export default function AboutScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = useTheme();
  const { token, user } = useAuth();
  const [protocolOpen, setProtocolOpen] = useState(false);

  /**
   * 协议里的「同意日期」= 该账号的注册日期（mobile_users.created_at）。
   * 2026-12-11 修复：以前这里写死 new Date()，导致已注册用户每次打开都显示当天。
   * 取不到就留空，绝不回退成今天。
   */
  const [agreeDate, setAgreeDate] = useState<string | null>(user?.createdAt || null);

  useEffect(() => {
    if (agreeDate || !token) return;
    let alive = true;
    api
      .me(token)
      .then((d: any) => {
        if (alive && d?.createdAt) setAgreeDate(d.createdAt);
      })
      .catch(() => {
        /* 取不到就不显示日期 */
      });
    return () => {
      alive = false;
    };
  }, [token, agreeDate]);

  const onVersionUpdate = () => {
    alertDialog('版本更新', '正在研发中，敬请关注');
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.headerTitle}>关于菇事通</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
        {/* 品牌 + 版本 */}
        <View style={[styles.brandCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
          <Image source={require('../assets/logo.png')} style={styles.logo} resizeMode="contain" />
          <Text style={[styles.brandName, { color: palette.text }]}>菇事通</Text>
          <Text style={[styles.version, { color: palette.sub }]}>版本 {ABOUT_VERSION}</Text>
        </View>

        {/* 功能介绍 */}
        <Text style={[styles.sectionTitle, { color: palette.text }]}>功能介绍</Text>
        <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
          {FEATURES.map((f, i) => (
            <View key={f.title} style={[i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.border }]}>
              <View style={styles.featRow}>
                <Text style={[styles.featTitle, { color: palette.text }]}>{f.title}</Text>
                <Text style={[styles.featDesc, { color: palette.sub }]}>{f.desc}</Text>
              </View>
            </View>
          ))}
        </View>

        {/* 版本更新 + 用户协议 / 隐私政策 / 个人信息清单 */}
        <Text style={[styles.sectionTitle, { color: palette.text }]}>其他</Text>
        <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
          <Pressable onPress={onVersionUpdate} style={styles.row}>
            <Text style={[styles.rowText, { color: palette.text }]}>版本更新</Text>
            <Text style={[styles.chev, { color: palette.muted }]}>›</Text>
          </Pressable>
          <View style={[styles.divider, { backgroundColor: palette.border }]} />
          <Pressable onPress={() => setProtocolOpen(true)} style={styles.row}>
            <Text style={[styles.rowText, { color: palette.text }]}>用户协议</Text>
            <Text style={[styles.chev, { color: palette.muted }]}>›</Text>
          </Pressable>
          <View style={[styles.divider, { backgroundColor: palette.border }]} />
          <Pressable onPress={() => router.push('/privacy-policy')} style={styles.row}>
            <Text style={[styles.rowText, { color: palette.text }]}>隐私政策</Text>
            <Text style={[styles.chev, { color: palette.muted }]}>›</Text>
          </Pressable>
          <View style={[styles.divider, { backgroundColor: palette.border }]} />
          <Pressable onPress={() => router.push('/personal-info')} style={styles.row}>
            <Text style={[styles.rowText, { color: palette.text }]}>个人信息清单</Text>
            <Text style={[styles.chev, { color: palette.muted }]}>›</Text>
          </Pressable>
        </View>
      </ScrollView>

      {/* 用户协议全屏浮层（复用注册页组件）；日期取注册日期，不是打开当天 */}
      <ProtocolSheet
        visible={protocolOpen}
        onClose={() => setProtocolOpen(false)}
        effectiveDate={agreeDate}
        dateLabel="同意日期"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 14, gap: 8 },
  backBtn: { paddingHorizontal: 4, paddingVertical: 4 },
  backText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '700', flex: 1, textAlign: 'center', marginRight: 40 },

  brandCard: { borderRadius: radius.lg, borderWidth: 1, padding: 24, alignItems: 'center', marginBottom: 20 },
  logo: { width: 64, height: 64 },
  brandName: { fontSize: 18, fontWeight: '800', marginTop: 10 },
  version: { fontSize: 13, marginTop: 4 },

  sectionTitle: { fontSize: 14, fontWeight: '700', marginBottom: 10, marginTop: 4 },

  card: { borderRadius: radius.lg, borderWidth: 1, overflow: 'hidden' },
  featRow: { padding: 14 },
  featTitle: { fontSize: 14, fontWeight: '600' },
  featDesc: { fontSize: 12, marginTop: 4, lineHeight: 18 },

  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14 },
  rowText: { fontSize: 14, fontWeight: '500' },
  chev: { fontSize: 18 },
  divider: { height: StyleSheet.hairlineWidth },
});
