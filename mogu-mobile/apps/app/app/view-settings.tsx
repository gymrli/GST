import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useTheme } from '../src/context/ThemeContext';
import { adminApi, friendlyError, isSessionDead } from '../src/lib/api';
import { alertDialog } from '../src/lib/dialog';
import { radius } from '../src/lib/theme';
import type { ViewSettings } from '../src/lib/viewSettings';

/**
 * 查阅权限设置（仅管理岗）
 * ------------------------------------------------------------------
 * 五个开关全局生效：关闭后员工端立即看不到对应内容，
 * 管理岗的「人员查询」下钻不受影响（走 /admin 接口，不做脱敏）。
 */
const ROWS: Array<{ key: keyof ViewSettings; label: string; desc: string }> = [
  { key: 'personalOutput', label: '个人产量', desc: '概览产量卡、计件「个人产量」列与本月产量' },
  { key: 'groupOutput', label: '小组产量', desc: '计件明细「小组产量」列' },
  { key: 'headcount', label: '人数', desc: '计件明细「人数」列' },
  { key: 'pieceworkWage', label: '计件工资', desc: '概览参考工资、计件工资列与汇总' },
  { key: 'attendanceHistory', label: '历史出勤记录', desc: '允许回看当月以前的考勤；关闭后只能看当月' },
];

export default function ViewSettingsScreen() {
  const insets = useSafeAreaInsets();
  const { token, user, signOut } = useAuth();
  const { palette } = useTheme();
  const isAdmin = user?.isAdmin === true || user?.role === 'admin';

  const [settings, setSettings] = useState<ViewSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      router.replace('/login');
      return;
    }
    if (!isAdmin) {
      alertDialog('无权访问', '仅管理岗可以设置员工查阅权限');
      router.back();
    }
  }, [token, isAdmin]);

  const load = useCallback(async () => {
    if (!token || !isAdmin) return;
    setLoading(true);
    setErr(null);
    try {
      setSettings(await adminApi.viewSettings(token));
    } catch (e: any) {
      if (isSessionDead(e)) {
        await signOut();
        router.replace('/login');
        return;
      }
      setErr(friendlyError(e, '读取设置失败'));
    } finally {
      setLoading(false);
    }
  }, [token, isAdmin, signOut]);

  useEffect(() => {
    load();
  }, [load]);

  const toggle = async (key: keyof ViewSettings, value: boolean) => {
    if (!token || !settings || savingKey) return;
    const prev = settings;
    // 先乐观更新，失败再回滚
    setSettings({ ...prev, [key]: value });
    setSavingKey(key);
    try {
      const next = await adminApi.updateViewSettings(token, { [key]: value });
      setSettings(next);
    } catch (e: any) {
      setSettings(prev);
      if (isSessionDead(e)) {
        await signOut();
        router.replace('/login');
        return;
      }
      alertDialog('保存失败', friendlyError(e, '请稍后重试'));
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.headerTitle}>查阅权限设置</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
        <Text style={[styles.desc, { color: palette.sub }]}>
          以下开关对全体员工生效。关闭后员工端立即看不到对应内容，管理岗查询不受影响。
        </Text>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={palette.primary} />
            <Text style={[styles.centerTip, { color: palette.sub }]}>正在读取设置…</Text>
          </View>
        ) : err ? (
          <Pressable style={styles.center} onPress={load}>
            <Text style={styles.errText}>{err}</Text>
            <Text style={[styles.retry, { color: palette.primary }]}>点击重试</Text>
          </Pressable>
        ) : settings ? (
          <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
            {ROWS.map((row, i) => (
              <View key={row.key}>
                {i > 0 ? <View style={[styles.divider, { backgroundColor: palette.border }]} /> : null}
                <View style={styles.row}>
                  <View style={styles.rowText}>
                    <Text style={[styles.label, { color: palette.text }]}>{row.label}</Text>
                    <Text style={[styles.rowDesc, { color: palette.muted }]}>{row.desc}</Text>
                  </View>
                  <Switch
                    value={settings[row.key]}
                    onValueChange={(v) => toggle(row.key, v)}
                    disabled={savingKey !== null}
                    trackColor={{ false: palette.border, true: palette.primary }}
                    thumbColor="#fff"
                  />
                </View>
              </View>
            ))}
          </View>
        ) : null}

        <Text style={[styles.tip, { color: palette.muted }]}>
          修改会立即保存并同步到手机端与小程序；员工需重新进入页面或下拉刷新后生效。
        </Text>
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
  desc: { fontSize: 12.5, marginBottom: 14, lineHeight: 18 },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, gap: 12 },
  rowText: { flex: 1 },
  label: { fontSize: 14.5, fontWeight: '600' },
  rowDesc: { fontSize: 11, marginTop: 4, lineHeight: 16 },
  divider: { height: StyleSheet.hairlineWidth },
  tip: { fontSize: 11, marginTop: 14, lineHeight: 17 },
  center: { paddingVertical: 48, alignItems: 'center' },
  centerTip: { marginTop: 10, fontSize: 12 },
  errText: { fontSize: 13, color: '#DC2626', textAlign: 'center' },
  retry: { marginTop: 8, fontSize: 12 },
});
