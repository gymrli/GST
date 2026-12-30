import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import { cacheKey, cachePeek, cached } from '../../src/lib/cache';
import { colors } from '../../src/lib/theme';
import { APP_TITLE, COPYRIGHT } from '../../src/lib/config';
import { clockCN, todayCN } from '../../src/lib/format';
import { OverviewView } from '../../src/components/employee/OverviewView';
import { LoadBox } from '../../src/components/employee/shared';
import { ComingSoon } from '../../src/components/ComingSoon';
import { NoticeBanner } from '../../src/components/NoticeBanner';
import { isEmployeeFeatureOpen } from '../../src/lib/features';

export default function OverviewScreen() {
  const insets = useSafeAreaInsets();
  const { token, user, signOut } = useAuth();
  const { palette } = useTheme();

  /* 员工端功能开关：概览未开放时既不渲染数据、也不请求接口（见 src/lib/features.ts） */
  const overviewOpen = isEmployeeFeatureOpen('overview');

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(
    async (silent = false, force = false) => {
      if (!token) return;
      if (!overviewOpen) {
        setLoading(false);
        setRefreshing(false);
        return;
      }
      const key = cacheKey('overview', token);
      /* 首帧先用上次的结果铺上去：有缓存就秒开，没有才转圈等接口 */
      const hit = cachePeek<any>(key);
      if (hit) {
        setData(hit);
        setLoading(false);
      } else if (!silent) {
        setLoading(true);
      }
      setErr(null);
      try {
        // ttl=0：缓存只负责首帧，真正的数据每次都要拉（避免停在旧快照上）
        const res = await cached(key, 0, () => api.overview(token), force);
        setData(res);
      } catch (e: any) {
        if (e?.code === 'UNAUTHORIZED') {
          await signOut();
          router.replace('/login');
          return;
        }
        setErr(e?.message || '加载失败');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, signOut, overviewOpen],
  );

  useEffect(() => {
    load();
  }, [load]);

  const onRefresh = () => {
    setRefreshing(true);
    setNow(new Date());
    // 下拉刷新 = 强制重拉，跳过缓存
    load(true, true);
  };

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#fff" />}
        showsVerticalScrollIndicator={false}
      >
        {/* 顶部品牌区 */}
        <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.brand}>{APP_TITLE}</Text>
              <Text style={styles.clock}>
                {todayCN(now)} {clockCN(now)}
              </Text>
            </View>
            {overviewOpen ? (
              <Pressable
                onPress={onRefresh}
                style={({ pressed }) => [styles.refresh, pressed && { opacity: 0.7 }]}
              >
                <Text style={styles.refreshText}>↻ 刷新</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.whoRow}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{(user?.name || '员').slice(0, 1)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.whoName}>{user?.name || '—'}</Text>
              <Text style={styles.whoSub}>
                {user?.department || ''}
                {user?.position ? ` · ${user.position}` : ''}
              </Text>
            </View>
          </View>
        </View>

        {/* 企业公告顶部条幅（桌面端「通知管理」发布后同步显示） */}
        <NoticeBanner />

        <View style={{ paddingHorizontal: 16 }}>
          {!overviewOpen ? (
            <View style={{ marginTop: 16 }}>
              <ComingSoon
                feature="产量概览"
                note="当前已开放「考勤」查询；产量与计件明细上线后会自动显示。"
                onGoAttendance={() => router.push('/(tabs)/attendance')}
              />
              <Text style={styles.footNote}>{COPYRIGHT}</Text>
            </View>
          ) : loading || err || !data ? (
            <LoadBox
              loading={loading}
              error={err}
              onRetry={() => load()}
              loadingText="正在读取生产数据…"
            />
          ) : (
            <>
              <OverviewView
                data={data}
                onPressPiecework={() => router.push('/(tabs)/piecework')}
                onPressAttendance={() => router.push('/(tabs)/attendance')}
              />
              <Text style={styles.footNote}>{COPYRIGHT}</Text>
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    backgroundColor: colors.primary,
    paddingHorizontal: 18,
    paddingBottom: 22,
    borderBottomLeftRadius: 22,
    borderBottomRightRadius: 22,
  },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', paddingTop: 14 },
  brand: { color: '#fff', fontSize: 14, fontWeight: '800', letterSpacing: 0.3 },
  clock: { color: 'rgba(255,255,255,0.82)', fontSize: 11, marginTop: 5 },
  refresh: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  refreshText: { color: '#fff', fontSize: 11.5, fontWeight: '600' },
  whoRow: { flexDirection: 'row', alignItems: 'center', marginTop: 16, gap: 10 },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  whoName: { color: '#fff', fontSize: 14, fontWeight: '700' },
  whoSub: { color: 'rgba(255,255,255,0.8)', fontSize: 11, marginTop: 2 },
  footNote: { textAlign: 'center', marginTop: 20, fontSize: 10, color: colors.muted },
});
