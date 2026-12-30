import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import { cacheKey, cachePeek, cached } from '../../src/lib/cache';
import { colors } from '../../src/lib/theme';
import { currentMonth } from '../../src/lib/format';
import { CN_FONT, useResponsive } from '../../src/lib/responsive';
import { PieceworkView } from '../../src/components/employee/PieceworkView';
import { LoadBox, MonthBar } from '../../src/components/employee/shared';
import { ComingSoon } from '../../src/components/ComingSoon';
import { isEmployeeFeatureOpen } from '../../src/lib/features';

export default function PieceworkScreen() {
  const insets = useSafeAreaInsets();
  const { token, signOut } = useAuth();
  const { palette } = useTheme();
  const { scale } = useResponsive();
  const fs = (n: number, min = 11) => Math.max(min, Math.round(n * scale * 10) / 10);

  /* 员工端功能开关：计件未开放时既不渲染、也不请求接口 */
  const pieceworkOpen = isEmployeeFeatureOpen('piecework');

  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  /* 历史月份封禁：11 号起查上月及更早，后端返回 PIECEWORK_HISTORY_LOCKED，前端单独提示 */
  const [locked, setLocked] = useState(false);

  const load = useCallback(
    async (m: string, force = false) => {
      if (!token) return;
      if (!pieceworkOpen) {
        setLoading(false);
        return;
      }
      const key = cacheKey('piecework', token, m);
      /* 首帧用该月份上一次的结果铺上去（秒开），随后照样拉最新 */
      const hit = cachePeek<any>(key);
      if (hit) {
        setData(hit);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setErr(null);
      setLocked(false);
      try {
        const res = await cached(key, 0, () => api.piecework(token, m), force);
        setData(res);
      } catch (e: any) {
        if (e?.code === 'UNAUTHORIZED') {
          await signOut();
          router.replace('/login');
          return;
        }
        if (e?.code === 'PIECEWORK_HISTORY_LOCKED') {
          setData(null);
          setLocked(true);
        } else {
          setErr(e?.message || '加载失败');
        }
      } finally {
        setLoading(false);
      }
    },
    [token, signOut, pieceworkOpen],
  );

  useEffect(() => {
    load(month);
  }, [month, load]);

  /* 加载 / 错误态：整块居中，仍保持页面不跳动 */
  const blocking = loading || err || !data;

  const backToCurrent = () => setMonth(currentMonth());

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={styles.head}>
        <Text style={[styles.title, { fontSize: fs(16.5), color: palette.text }]}>计件查询</Text>
        <Text style={[styles.sub, { fontSize: fs(11), color: palette.sub }]}>每日个人产量 · 小组产量 · 计件人数</Text>
      </View>

      {/* 月份条固定：表格滚动时不动 */}
      {pieceworkOpen ? (
        <View style={styles.barWrap}>
          <MonthBar month={month} onChange={setMonth} disabled={loading} />
        </View>
      ) : null}

      {!pieceworkOpen ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 14 }}>
          <ComingSoon
            feature="计件明细"
            note="计件数据涉及薪酬保密，上线后将按公司口径开放查询。"
            onGoAttendance={() => router.push('/(tabs)/attendance')}
          />
        </View>
      ) : locked ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 14 }}>
          <View style={[styles.lockedBox, { backgroundColor: palette.card, borderColor: palette.border }]}>
            <Text style={[styles.lockedTitle, { color: palette.text }]}>历史月份暂不可查询</Text>
            <Text style={[styles.lockedMsg, { color: palette.sub }]}>
              每月 11 号起，上月及更早月份的计件产量与计件工资将不再开放查询，请关注当月数据。
            </Text>
            <Pressable onPress={backToCurrent} style={[styles.lockedBtn, { backgroundColor: palette.primary }]}>
              <Text style={styles.lockedBtnText}>返回当月</Text>
            </Pressable>
          </View>
        </View>
      ) : blocking ? (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
          <LoadBox loading={loading} error={err} onRetry={() => load(month, true)} />
        </ScrollView>
      ) : (
        <View style={[styles.body, { paddingBottom: insets.bottom + 10 }]}>
          <PieceworkView data={data} fill />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  head: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 },
  title: { fontWeight: '800', color: colors.text, ...(CN_FONT ? { fontFamily: CN_FONT } : {}) },
  sub: { color: colors.sub, marginTop: 4 },
  barWrap: { paddingHorizontal: 16 },
  body: { flex: 1, minHeight: 0, paddingHorizontal: 16, paddingTop: 12 },

  lockedBox: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 22,
    alignItems: 'center',
  },
  lockedTitle: { fontSize: 14, fontWeight: '700' },
  lockedMsg: { fontSize: 12, marginTop: 8, textAlign: 'center', lineHeight: 20 },
  lockedBtn: { marginTop: 16, borderRadius: 8, paddingHorizontal: 20, paddingVertical: 10 },
  lockedBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },
});
