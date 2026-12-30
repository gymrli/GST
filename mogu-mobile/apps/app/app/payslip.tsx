import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useTheme } from '../src/context/ThemeContext';
import { api, friendlyError, isSessionDead, type MyPayslip, type PayslipLine } from '../src/lib/api';
import { Card } from '../src/components/ui';
import { LoadBox } from '../src/components/employee/shared';
import { fmtSnapshot } from '../src/lib/format';
import { colors } from '../src/lib/theme';

/**
 * 我的工资条（2026-12-24 新增）
 * ------------------------------------------------------------------
 * 数据来自电脑端文员通过「总工资核算 → 工资条」下发的月份工资条
 * （不是实时总工资核算）。默认投射规则：
 *   - 工资条对应项为 0（或空 / “—”）时不显示该项；
 *   - 页面显示明显提示：如需查看详细内容→请本人使用微信搜索打开小程序【菇事通】进行查阅。
 */

const GROUP_LABELS: Record<string, string> = {
  attendance: '出勤信息',
  wage: '工资核算',
  basic: '基础信息',
};
const GROUP_ORDER = ['attendance', 'wage', 'basic'];

const DETAIL_TIP = '如需查看详细内容→请本人使用微信搜索打开小程序【菇事通】进行查阅。';

function isZeroValue(v: unknown): boolean {
  const s = String(v == null ? '' : v).trim();
  if (!s || s === '-' || s === '—' || s === '--') return true;
  const cleaned = s.replace(/[,，\s¥￥元]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return false;
  return Number(cleaned) === 0;
}

function monthLabel(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  return m ? `${m[1]}年${parseInt(m[2], 10)}月` : month || '';
}

interface ItemGroup {
  key: string;
  title: string;
  lines: PayslipLine[];
}

export default function PayslipScreen() {
  const insets = useSafeAreaInsets();
  const { ready, token, signOut } = useAuth();
  const { palette } = useTheme();

  const [data, setData] = useState<MyPayslip | null>(null);
  const [month, setMonth] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (ready && !token) router.replace('/login');
  }, [ready, token]);

  const load = useCallback(
    async (m?: string) => {
      if (!token) return;
      setLoading(true);
      setErr(null);
      try {
        const res = await api.myPayslip(token, m || undefined);
        setData(res);
        if (res.current?.month) setMonth(res.current.month);
        else if (m) setMonth(m);
        else if (res.months.length > 0) setMonth(res.months[0].month);
      } catch (e: any) {
        if (isSessionDead(e)) {
          await signOut();
          router.replace('/login');
          return;
        }
        setErr(friendlyError(e, '工资条加载失败'));
      } finally {
        setLoading(false);
      }
    },
    [token, signOut],
  );

  useEffect(() => {
    if (ready && token) void load();
  }, [ready, token, load]);

  const onRefresh = () => {
    setRefreshing(true);
    void load(month || undefined).finally(() => setRefreshing(false));
  };

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/mine');
  };

  const current = data?.current || null;
  const months = data?.months || [];

  /** 过滤 0 项并按分组归拢 */
  const groups = useMemo<ItemGroup[]>(() => {
    const map = new Map<string, PayslipLine[]>();
    for (const it of current?.items || []) {
      if (!it || !it.label) continue;
      if (isZeroValue(it.value)) continue;
      const g = it.group ? String(it.group) : 'other';
      const list = map.get(g) || [];
      list.push(it);
      map.set(g, list);
    }
    const keys = Array.from(map.keys()).sort((a, b) => {
      const ia = GROUP_ORDER.indexOf(a);
      const ib = GROUP_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return keys.map((k) => ({ key: k, title: GROUP_LABELS[k] || '其他', lines: map.get(k) || [] }));
  }, [current]);

  const showTotal = !!current && !isZeroValue(current.total);
  const deptLine = current ? [current.department, current.position].filter(Boolean).join(' · ') : '';
  const publishedText = current ? fmtSnapshot(current.publishedAt) : '';

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <View style={styles.headerTop}>
          <Pressable onPress={goBack} hitSlop={12} style={styles.backBtn}>
            <Text style={styles.backText}>‹ 返回</Text>
          </Pressable>
          <Text style={styles.headerTitle}>工资条</Text>
        </View>
        <Text style={styles.whoSub}>文员下发月份的本人工资条（非实时核算）</Text>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* 已下发月份切换 */}
        {months.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.monthRow}>
            {months.map((m) => {
              const active = (current?.month || month) === m.month;
              return (
                <Pressable
                  key={m.month}
                  onPress={() => {
                    if (loading || active) return;
                    setMonth(m.month);
                    void load(m.month);
                  }}
                  style={[
                    styles.monthChip,
                    { borderColor: palette.border, backgroundColor: palette.card },
                    active && { backgroundColor: palette.primary, borderColor: palette.primary },
                  ]}
                >
                  <Text style={[styles.monthChipText, { color: palette.text }, active && { color: '#fff' }]}>
                    {monthLabel(m.month)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {loading && !data ? (
          <Card style={styles.card}>
            <LoadBox loading loadingText="正在读取工资条…" />
          </Card>
        ) : err ? (
          <Card style={styles.card}>
            <LoadBox loading={false} error={err} onRetry={() => load(month || undefined)} />
          </Card>
        ) : months.length === 0 ? (
          <Card style={styles.card}>
            <View style={styles.emptyBox}>
              <Text style={[styles.emptyTitle, { color: palette.text }]}>暂无已下发的工资条</Text>
              <Text style={[styles.emptyDesc, { color: palette.muted }]}>
                文员通过电脑端下发工资条后，会显示在这里
              </Text>
            </View>
          </Card>
        ) : !current ? (
          <Card style={styles.card}>
            <View style={styles.emptyBox}>
              <Text style={[styles.emptyTitle, { color: palette.text }]}>
                {data?.reason === 'not_found'
                  ? `${monthLabel(month)}工资条未包含你的信息`
                  : `${monthLabel(month)}暂无工资条`}
              </Text>
              <Text style={[styles.emptyDesc, { color: palette.muted }]}>
                {data?.reason === 'not_found'
                  ? '请核对人员档案里的姓名与手机号，或联系生产文员'
                  : '请切换到其它已下发月份查看'}
              </Text>
            </View>
          </Card>
        ) : (
          <>
            <Card style={styles.card}>
              <View style={styles.head}>
                <Text style={[styles.title, { color: palette.text }]}>
                  {current.title || `${monthLabel(current.month)}工资条`}
                </Text>
                <Text style={[styles.sub, { color: palette.muted }]}>
                  月份：{monthLabel(current.month)}
                  {publishedText ? ` · 下发 ${publishedText}` : ''}
                </Text>
                <View style={[styles.divider, { backgroundColor: palette.border }]} />
                <View style={styles.infoRow}>
                  <Text style={[styles.infoLabel, { color: palette.sub }]}>姓名</Text>
                  <Text style={[styles.infoValue, { color: palette.text }]}>{current.name || '—'}</Text>
                </View>
                {deptLine ? (
                  <View style={styles.infoRow}>
                    <Text style={[styles.infoLabel, { color: palette.sub }]}>部门 / 岗位</Text>
                    <Text style={[styles.infoValue, { color: palette.text }]}>{deptLine}</Text>
                  </View>
                ) : null}
              </View>

              {showTotal ? (
                <View style={styles.totalBox}>
                  <Text style={styles.totalLabel}>总工资（元）</Text>
                  <Text style={styles.totalAmount}>¥{current.total}</Text>
                </View>
              ) : null}

              {groups.length === 0 ? (
                <Text style={[styles.emptyItems, { color: palette.muted }]}>本月工资条暂无可展示的明细项</Text>
              ) : (
                groups.map((g) => (
                  <View key={g.key} style={{ marginTop: 12 }}>
                    <Text style={styles.groupTitle}>{g.title}</Text>
                    {g.lines.map((it, i) => (
                      <View key={`${it.label}-${i}`} style={styles.line}>
                        <Text style={[styles.lineLabel, { color: palette.sub }]}>{it.label}</Text>
                        <Text style={[styles.lineValue, { color: palette.text }]}>{it.value}</Text>
                      </View>
                    ))}
                  </View>
                ))
              )}

              {/* 明显提示：查看详细内容请到小程序 */}
              <View style={styles.detailTip}>
                <Text style={styles.detailTipText}>{DETAIL_TIP}</Text>
              </View>
            </Card>
          </>
        )}

        <Text style={[styles.foot, { color: palette.muted }]}>
          工资条为文员下发月份的存档数据，不是实时总工资核算；如有疑问请联系生产文员
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    backgroundColor: colors.primary,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 16,
    borderBottomLeftRadius: 22,
    borderBottomRightRadius: 22,
  },
  headerTop: { flexDirection: 'row', alignItems: 'center' },
  backBtn: { paddingVertical: 4, paddingRight: 8 },
  backText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  headerTitle: { flex: 1, color: '#fff', fontSize: 16.5, fontWeight: '700', textAlign: 'center', marginRight: 46 },
  whoSub: { color: 'rgba(255,255,255,0.82)', fontSize: 11, marginTop: 5 },

  monthRow: { gap: 8, paddingBottom: 12 },
  monthChip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  monthChipText: { fontSize: 12.5, fontWeight: '600' },

  card: { marginTop: 0, paddingVertical: 14, paddingHorizontal: 14 },
  head: { paddingBottom: 4 },
  title: { fontSize: 16, fontWeight: '800', textAlign: 'center' },
  sub: { fontSize: 11, textAlign: 'center', marginTop: 4 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 10 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, gap: 12 },
  infoLabel: { fontSize: 12 },
  infoValue: { fontSize: 12.5, fontWeight: '600', flexShrink: 1, textAlign: 'right' },

  totalBox: {
    marginTop: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: '#EAF7EF',
    borderWidth: 1,
    borderColor: '#C9E8D5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  totalLabel: { fontSize: 13, fontWeight: '700', color: '#16603B' },
  totalAmount: { fontSize: 22, fontWeight: '800', color: '#16603B' },

  groupTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primary,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    paddingLeft: 8,
    marginBottom: 4,
  },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 9,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#EEF2F6',
  },
  lineLabel: { fontSize: 12.5, flexShrink: 1 },
  lineValue: { fontSize: 13, fontWeight: '600', textAlign: 'right', flexShrink: 1 },

  detailTip: {
    marginTop: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#FFF8E6',
    borderWidth: 1,
    borderColor: '#F0D78C',
  },
  detailTipText: { fontSize: 13.5, fontWeight: '700', color: '#8A5A00', lineHeight: 21, textAlign: 'center' },

  emptyBox: { paddingVertical: 22, alignItems: 'center' },
  emptyTitle: { fontSize: 14, fontWeight: '700' },
  emptyDesc: { fontSize: 11.5, marginTop: 6, textAlign: 'center', lineHeight: 17 },
  emptyItems: { fontSize: 12, textAlign: 'center', paddingVertical: 20 },

  foot: { fontSize: 10.5, marginTop: 12, lineHeight: 16, textAlign: 'center' },
});
