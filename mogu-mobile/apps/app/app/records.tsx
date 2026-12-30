import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useTheme } from '../src/context/ThemeContext';
import {
  adminApi,
  api,
  friendlyError,
  isSessionDead,
  type Deductions,
  type Overtime,
} from '../src/lib/api';
import { Card } from '../src/components/ui';
import { LoadBox, MonthBar, PositionBadge } from '../src/components/employee/shared';
import { currentMonth, fmtNum, fmtSnapshot, mmdd } from '../src/lib/format';
import { colors } from '../src/lib/theme';

const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 'YYYY-MM-DD' → '周五'（按本地时区还原，避免 UTC 解析串天） */
function weekdayCN(date?: string | null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!m) return '';
  return WEEK_CN[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()];
}

interface SectionState<T> {
  data: T | null;
  loading: boolean;
  err: string | null;
}

/** 加班数据来源说明（2026-12-18 口径：计件走非计件计时录入，包月走智能考勤） */
function sourceLabelOf(o: Overtime): string {
  if (o.source === 'nonPieceTimed') return '计件人员 · 非计件计时录入';
  if (o.mode === 'monthly') return '包月人员 · 智能考勤';
  if (o.mode === 'mixed') return '混合核算 · 暂按智能考勤';
  return '未设置核算方式 · 按智能考勤';
}

const emptySection = <T,>(): SectionState<T> => ({ data: null, loading: true, err: null });

/**
 * 绩效与加班明细（2026-12-18 新增）
 * ------------------------------------------------------------------
 * 员工自己看「/deductions、/overtime」；管理员/班长从人员详情带 empId 进来，
 * 走「/admin/employees/:empId/...」。两个接口互相独立：一个失败不影响另一个渲染。
 * 班长只能看本车间人员的加班（绩效扣除接口对班长 403），因此不下发该请求。
 */
export default function RecordsScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    empId?: string;
    name?: string;
    department?: string;
    position?: string;
  }>();
  const empId = String(params.empId || '').trim();
  const adminMode = !!empId;

  const { ready, token, user, signOut } = useAuth();
  const { palette } = useTheme();

  const isTeamLeaderOnly = user?.isTeamLeader === true && !(user?.isAdmin || user?.role === 'admin');
  /** 班长查他人时绩效接口会 403，直接不请求，改为展示提示 */
  const deductionsBlocked = adminMode && isTeamLeaderOnly;

  const [month, setMonth] = useState(currentMonth());
  const [ded, setDed] = useState<SectionState<Deductions>>(emptySection<Deductions>());
  const [ot, setOt] = useState<SectionState<Overtime>>(emptySection<Overtime>());
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    // 等登录态恢复完再判断，避免冷启动瞬间被踢回登录页
    if (ready && !token) router.replace('/login');
  }, [ready, token]);

  useEffect(() => {
    if (deductionsBlocked) setDed({ data: null, loading: false, err: null });
  }, [deductionsBlocked]);

  const loadDeductions = useCallback(
    async (m: string) => {
      if (!token || deductionsBlocked) {
        setDed({ data: null, loading: false, err: null });
        return;
      }
      setDed((prev) => ({ ...prev, loading: true, err: null }));
      try {
        const res = adminMode
          ? await adminApi.deductions(token, empId, m)
          : await api.deductions(token, m);
        setDed({ data: res, loading: false, err: null });
      } catch (e: any) {
        if (isSessionDead(e)) {
          await signOut();
          router.replace('/login');
          return;
        }
        setDed({ data: null, loading: false, err: friendlyError(e, '绩效扣除加载失败') });
      }
    },
    [token, adminMode, empId, deductionsBlocked, signOut],
  );

  const loadOvertime = useCallback(
    async (m: string) => {
      if (!token) return;
      setOt((prev) => ({ ...prev, loading: true, err: null }));
      try {
        const res = adminMode
          ? await adminApi.overtime(token, empId, m)
          : await api.overtime(token, m);
        setOt({ data: res, loading: false, err: null });
      } catch (e: any) {
        if (isSessionDead(e)) {
          await signOut();
          router.replace('/login');
          return;
        }
        setOt({ data: null, loading: false, err: friendlyError(e, '额外加班加载失败') });
      }
    },
    [token, adminMode, empId, signOut],
  );

  useEffect(() => {
    void loadDeductions(month);
    void loadOvertime(month);
  }, [month, loadDeductions, loadOvertime]);

  const onRefresh = () => {
    setRefreshing(true);
    Promise.all([loadDeductions(month), loadOvertime(month)]).finally(() => setRefreshing(false));
  };

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/mine');
  };

  const snapshot = fmtSnapshot(ded.data?.snapshotAt || ot.data?.snapshotAt || null);

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <View style={styles.headerTop}>
          <Pressable onPress={goBack} hitSlop={12} style={styles.backBtn}>
            <Text style={styles.backText}>‹ 返回</Text>
          </Pressable>
          <Text style={styles.headerTitle}>绩效与加班明细</Text>
        </View>

        {adminMode ? (
          <>
            <View style={styles.whoRow}>
              <Text style={styles.whoName}>{params.name || '—'}</Text>
              <PositionBadge text={params.position} />
            </View>
            <Text style={styles.whoSub}>
              {params.department || '部门未填写'}
              {empId ? `　·　${empId}` : ''}
            </Text>
          </>
        ) : (
          <Text style={styles.whoSub}>本人当月绩效扣除与额外加班一览</Text>
        )}
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
        }
        showsVerticalScrollIndicator={false}
      >
        <MonthBar month={month} onChange={setMonth} disabled={ded.loading || ot.loading} />

        {/* 绩效扣除 */}
        <Card style={styles.card}>
          <View style={styles.cardHead}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>绩效考核扣除</Text>
            {ded.data ? (
              <Text style={styles.dedTotal}>¥{fmtNum(ded.data.total, 2)}</Text>
            ) : null}
          </View>

          {deductionsBlocked ? (
            <Text style={[styles.hint, { color: palette.sub }]}>
              班长仅可查看本车间人员的加班明细，绩效扣除请联系管理岗
            </Text>
          ) : ded.loading || ded.err ? (
            <LoadBox
              loading={ded.loading}
              error={ded.err}
              onRetry={() => loadDeductions(month)}
              loadingText="正在读取绩效扣除…"
            />
          ) : !ded.data || ded.data.entries.length === 0 ? (
            <Text style={[styles.empty, { color: palette.muted }]}>本月无绩效扣除</Text>
          ) : (
            <View style={{ marginTop: 4 }}>
              {ded.data.entries.map((item, i) => (
                <View key={`${item.date}-${i}`}>
                  {i > 0 ? <View style={[styles.divider, { backgroundColor: palette.border }]} /> : null}
                  <View style={styles.row}>
                    <View style={styles.rowText}>
                      <Text style={[styles.rowMain, { color: palette.text }]} numberOfLines={2}>
                        {item.reason || '未填写事由'}
                      </Text>
                      <Text style={[styles.rowSub, { color: palette.muted }]}>{mmdd(item.date)}</Text>
                    </View>
                    <Text style={styles.dedAmount}>¥{fmtNum(item.amount, 2)}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </Card>

        {/* 额外加班 */}
        <Card style={styles.card}>
          <View style={styles.cardHead}>
            <View>
              <Text style={[styles.cardTitle, { color: palette.text }]}>额外加班</Text>
              {ot.data ? (
                <Text style={[styles.source, { color: palette.muted }]}>{sourceLabelOf(ot.data)}</Text>
              ) : null}
            </View>
            {ot.data ? (
              <View style={styles.otTotalWrap}>
                <Text style={[styles.otTotal, { color: palette.text }]}>
                  {fmtNum(ot.data.totalHours, 1)} 小时
                </Text>
                <Text style={[styles.otDays, { color: palette.muted }]}>
                  共 {ot.data.days.length} 天
                </Text>
              </View>
            ) : null}
          </View>

          {ot.loading || ot.err ? (
            <LoadBox
              loading={ot.loading}
              error={ot.err}
              onRetry={() => loadOvertime(month)}
              loadingText="正在读取额外加班…"
            />
          ) : !ot.data || ot.data.days.length === 0 ? (
            <Text style={[styles.empty, { color: palette.muted }]}>本月无额外加班</Text>
          ) : (
            <View style={{ marginTop: 4 }}>
              {ot.data.days.map((day, i) => (
                <View key={`${day.date}-${i}`}>
                  {i > 0 ? <View style={[styles.divider, { backgroundColor: palette.border }]} /> : null}
                  <View style={styles.row}>
                    <View style={styles.rowText}>
                      <Text style={[styles.rowMain, { color: palette.text }]}>{day.date}</Text>
                      <Text style={[styles.rowSub, { color: palette.muted }]} numberOfLines={2}>
                        {day.note || weekdayCN(day.date)}
                      </Text>
                    </View>
                    <Text style={[styles.otHours, { color: palette.text }]}>
                      {fmtNum(day.hours, 1)} 小时
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </Card>

        {snapshot ? (
          <Text style={[styles.foot, { color: palette.muted }]}>数据截止 {snapshot}</Text>
        ) : null}
        <Text style={[styles.foot, { color: palette.muted }]}>
          统计口径：绩效=电脑端录入的扣款金额与事由；加班=计件人员取「非计件计时录入」，包月人员取智能考勤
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
  whoRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  whoName: { color: '#fff', fontSize: 15, fontWeight: '800' },
  whoSub: { color: 'rgba(255,255,255,0.82)', fontSize: 11, marginTop: 5 },

  card: { marginTop: 12, paddingVertical: 4 },
  cardHead: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 2,
    gap: 10,
  },
  cardTitle: { fontSize: 13.5, fontWeight: '700' },
  source: { fontSize: 10.5, marginTop: 3 },
  dedTotal: { fontSize: 17, fontWeight: '800', color: colors.danger },
  otTotalWrap: { alignItems: 'flex-end' },
  otTotal: { fontSize: 15, fontWeight: '800' },
  otDays: { fontSize: 10.5, marginTop: 2 },

  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 10 },
  rowText: { flex: 1 },
  rowMain: { fontSize: 13, fontWeight: '600', lineHeight: 19 },
  rowSub: { fontSize: 11, marginTop: 3 },
  dedAmount: { fontSize: 13.5, fontWeight: '700', color: colors.danger },
  otHours: { fontSize: 13, fontWeight: '700' },
  divider: { height: StyleSheet.hairlineWidth },

  empty: { fontSize: 12, paddingVertical: 22, textAlign: 'center' },
  hint: { fontSize: 12, lineHeight: 18, paddingVertical: 18, paddingHorizontal: 4 },
  foot: { fontSize: 10.5, marginTop: 12, lineHeight: 16, textAlign: 'center' },
});
