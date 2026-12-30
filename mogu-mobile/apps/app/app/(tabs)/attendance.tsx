import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import { cacheKey, cachePeek, cached } from '../../src/lib/cache';
import { colors } from '../../src/lib/theme';
import { currentMonth, fmtSnapshot } from '../../src/lib/format';
import { AttendanceView } from '../../src/components/employee/AttendanceView';
import { LoadBox, MonthBar } from '../../src/components/employee/shared';
import { readViewSettings } from '../../src/lib/viewSettings';

export default function AttendanceScreen() {
  const insets = useSafeAreaInsets();
  const { token, signOut } = useAuth();
  const { palette } = useTheme();

  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(
    async (m: string, force = false) => {
      if (!token) return;
      const key = cacheKey('attendance', token, m);
      /* 先把该月份上次的结果铺上去，切回本页不会闪白屏；随后照样拉最新 */
      const hit = cachePeek<any>(key);
      if (hit) {
        setData(hit);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setErr(null);
      try {
        const res = await cached(key, 0, () => api.attendance(token, m), force);
        setData(res);
      } catch (e: any) {
        if (e?.code === 'UNAUTHORIZED') {
          await signOut();
          router.replace('/login');
          return;
        }
        /* 管理员关闭「历史出勤记录」后，后端拒绝历史月份 → 退回当月并提示 */
        if (e?.code === 'ATTENDANCE_HISTORY_LOCKED') {
          setData(null);
          setErr('历史出勤记录暂不可查询，仅可查看当月');
          const cur = currentMonth();
          if (m !== cur) {
            setMonth(cur);
            return;
          }
        } else {
          setErr(e?.message || '加载失败');
        }
      } finally {
        setLoading(false);
      }
    },
    [token, signOut],
  );

  /**
   * 每次切回本页都重新拉一次（2026-11-25）
   * --------------------------------------------------------------
   * 原来用 useEffect 只在首次挂载时请求一次，Tab 切换回来不会重跑，
   * 文员刚上传的新考勤就必须杀掉页面才能看到。改用 useFocusEffect，
   * 回到「考勤」页即刷新，配合后端 no-store 保证拿到的都是最新快照。
   *
   * 现在多了一层「首帧用缓存」：先把该月份上一次的结果铺上去（不白屏），
   * 紧接着照样发请求，有新快照就替换 —— 既秒开，又保持「切回即刷新」。
   */
  useFocusEffect(
    useCallback(() => {
      load(month);
    }, [month, load]),
  );

  const snapshot = fmtSnapshot(data?.snapshotAt);
  /* 关闭「历史出勤记录」时只能看当月（后端同时做了强制拦截） */
  const historyOpen = data ? readViewSettings(data).attendanceHistory : true;

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={styles.head}>
        <View style={styles.headRow}>
          <Text style={[styles.title, { color: palette.text }]}>智能考勤</Text>
          <Pressable onPress={() => load(month, true)} disabled={loading} hitSlop={10}>
            <Text style={[styles.refresh, { color: palette.primary }, loading && { opacity: 0.35 }]}>刷新</Text>
          </Pressable>
        </View>
        <Text style={[styles.sub, { color: palette.sub }]}>
          数据来源：生产文员上传快照{snapshot ? ` · 截止 ${snapshot}` : ''}
        </Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
        <MonthBar month={month} onChange={setMonth} disabled={loading} allowPrev={historyOpen} />

        {loading || err || !data ? (
          <LoadBox loading={loading} error={err} onRetry={() => load(month)} />
        ) : (
          <View style={{ marginTop: 12 }}>
            <AttendanceView data={data} />
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  head: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 10 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 16.5, fontWeight: '800', color: colors.text },
  refresh: { fontSize: 13, fontWeight: '600', color: colors.primary },
  sub: { fontSize: 10.5, color: colors.sub, marginTop: 4 },
});
