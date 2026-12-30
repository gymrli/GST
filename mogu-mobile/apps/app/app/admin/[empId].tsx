import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth } from '../../src/context/AuthContext';
import { adminApi, friendlyError, isSessionDead, type EmergencyInfo } from '../../src/lib/api';
import { copyTextToClipboard } from '../../src/lib/clipboard';
import { alertDialog } from '../../src/lib/dialog';
import { colors, radius } from '../../src/lib/theme';
import { currentMonth } from '../../src/lib/format';
import { CN_FONT, useResponsive } from '../../src/lib/responsive';
import { OverviewView } from '../../src/components/employee/OverviewView';
import { AttendanceView } from '../../src/components/employee/AttendanceView';
import { PieceworkView } from '../../src/components/employee/PieceworkView';
import { LoadBox, MonthBar, PositionBadge } from '../../src/components/employee/shared';

type TabKey = 'overview' | 'attendance' | 'piecework';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'attendance', label: '考勤' },
  { key: 'piecework', label: '计件' },
];

interface SectionState {
  data: any;
  loading: boolean;
  err: string | null;
  /** 保留原始错误码，用于区分「已离职」这类终止性错误 */
  code: string | null;
}

const emptySection = (): SectionState => ({ data: null, loading: true, err: null, code: null });

/**
 * 管理员查看某个员工：概览 / 考勤 / 计件
 * 三个接口返回结构与员工端同名接口一致，直接复用员工端抽取的展示组件。
 *
 * 布局：头部 / 分段 tab / 月份条固定，内容区独立滚动；
 * 计件 tab 内部再拆「汇总固定 + 明细表格滚动」，表头不动。
 */
export default function AdminEmployeeScreen() {
  const insets = useSafeAreaInsets();
  const { scale } = useResponsive();
  const fs = (n: number, min = 11) => Math.max(min, Math.round(n * scale * 10) / 10);

  const params = useLocalSearchParams<{
    empId: string;
    name?: string;
    position?: string;
    department?: string;
    /** 2026-12-15：从离职名单进入时带过来，用于头部徽标与默认月份 */
    resigned?: string;
    resignationDate?: string;
  }>();
  const empId = String(params.empId || '');
  const { token, signOut, user } = useAuth();

  // 2026-12-18：班长也可查本车间人员的概览（产量/计件工资）/计件，服务端按部门限权
  const visibleTabs = TABS;

  const [tab, setTab] = useState<TabKey>('overview');
  /**
   * 默认月份：离职人员默认落在「离职当月」（历史记录集中在那里），
   * 在职人员仍默认当月。之后可随时用月份条前后翻。
   */
  const [month, setMonth] = useState(() => {
    const m = /^(\d{4}-\d{2})/.exec(String(params.resignationDate || ''));
    return m ? m[1] : currentMonth();
  });
  const [sections, setSections] = useState<Record<TabKey, SectionState>>({
    overview: emptySection(),
    attendance: emptySection(),
    piecework: emptySection(),
  });

  /**
   * 紧急信息（2026-12-15 新增，仅管理岗）
   * 独立于月份的员工基础信息，点头部「紧急信息」按钮时按需拉取并弹出。
   */
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [emergency, setEmergency] = useState<EmergencyInfo | null>(null);
  const [emergencyLoading, setEmergencyLoading] = useState(false);
  const [emergencyErr, setEmergencyErr] = useState<string | null>(null);

  const loadEmergency = useCallback(async () => {
    if (!token || !empId) return;
    setEmergencyLoading(true);
    setEmergencyErr(null);
    try {
      const info = await adminApi.emergency(token, empId);
      setEmergency(info);
    } catch (e: any) {
      if (isSessionDead(e)) {
        await signOut();
        router.replace('/login');
        return;
      }
      setEmergencyErr(friendlyError(e, '紧急信息加载失败'));
    } finally {
      setEmergencyLoading(false);
    }
  }, [token, empId, signOut]);

  const openEmergency = () => {
    setEmergencyOpen(true);
    void loadEmergency();
  };

  const section = sections[tab];

  /* 头部信息：优先用概览返回的 employee（最权威），其次用列表页带过来的参数 */
  const who = useMemo(() => {
    const fromData = sections.overview.data?.employee;
    const resignationDate = String(fromData?.resignationDate || params.resignationDate || '').trim();
    return {
      name: fromData?.name || params.name || '—',
      position: fromData?.position || params.position || '',
      department: fromData?.department || params.department || '',
      resigned: fromData?.resigned === true || params.resigned === '1' || !!resignationDate,
      resignationDate,
    };
  }, [
    sections.overview.data,
    params.name,
    params.position,
    params.department,
    params.resigned,
    params.resignationDate,
  ]);

  const loadSection = useCallback(
    async (which: TabKey, m: string) => {
      if (!token || !empId) return;
      setSections((prev) => ({ ...prev, [which]: { ...prev[which], loading: true, err: null, code: null } }));
      try {
        const fn =
          which === 'overview'
            ? adminApi.overview
            : which === 'attendance'
              ? adminApi.attendance
              : adminApi.piecework;
        const res = await fn(token, empId, m);
        setSections((prev) => ({ ...prev, [which]: { data: res, loading: false, err: null, code: null } }));
      } catch (e: any) {
        if (isSessionDead(e)) {
          await signOut();
          router.replace('/login');
          return;
        }
        setSections((prev) => ({
          ...prev,
          [which]: {
            data: null,
            loading: false,
            err: friendlyError(e, '加载失败，请稍后重试'),
            code: e?.code || null,
          },
        }));
      }
    },
    [token, empId, signOut],
  );

  useEffect(() => {
    void loadSection(tab, month);
  }, [tab, month, loadSection]);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/people');
  };

  /** 2026-12-18 新增：跳到「绩效与加班明细」（管理岗与班长都可见，班长只能看加班） */
  const openRecords = () => {
    router.push({
      pathname: '/records',
      params: {
        empId,
        name: who.name === '—' ? '' : who.name,
        department: who.department,
        position: who.position,
      },
    });
  };

  /** 紧急信息展示行（缺失项显示 —）；未加载完前用列表页带入的姓名占位 */
  const emergencyRows: Array<[string, string]> = useMemo(() => {
    const pick = (v?: string) => String(v || '').trim() || '—';
    return [
      ['员工姓名', pick(emergency?.name || who.name)],
      ['联系电话', pick(emergency?.phone)],
      ['身份证号码', pick(emergency?.idCard)],
      ['紧急联系人', pick(emergency?.emergencyContact)],
      ['紧急联系电话', pick(emergency?.emergencyPhone)],
    ];
  }, [emergency, who.name]);

  /**
   * 一键复制紧急信息：排版与电脑端一致（一行一项）：
   *   员工姓名 / 联系电话 / 身份证号码 / 紧急联系人 / 紧急联系电话
   */
  const handleCopyEmergency = async () => {
    const text = emergencyRows.map(([label, value]) => `${label}：${value}`).join('\n');
    const ok = await copyTextToClipboard(text);
    if (ok) alertDialog('已复制', '紧急信息已复制到剪贴板');
    else alertDialog('复制失败', '请长按各项文字手动复制');
  };

  /* 已离职 / 无权限：终止性错误，不再给「重试」 */
  const fatal = section.code === 'EMPLOYEE_NOT_ACTIVE' || section.code === 'FORBIDDEN';
  const contentLoading = !section.data && !section.err;
  const showData = !fatal && !section.loading && !!section.data;

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* 头部 */}
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <Pressable onPress={goBack} hitSlop={12} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={20} color="#fff" />
            <Text style={[styles.backText, { fontSize: fs(12) }]}>返回</Text>
          </Pressable>
          {/* 紧急信息入口（仅管理岗；班长不显示）+ 绩效/加班入口（都显示） */}
          <View style={styles.headerActions}>
            {user?.isAdmin === true ? (
              <Pressable onPress={openEmergency} hitSlop={10} style={styles.emergencyEntry}>
                <Ionicons name="id-card-outline" size={14} color="#fff" />
                <Text style={[styles.emergencyEntryText, { fontSize: fs(11.5) }]}>紧急信息</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={openRecords} hitSlop={10} style={styles.emergencyEntry}>
              <Ionicons name="reader-outline" size={14} color="#fff" />
              <Text style={[styles.emergencyEntryText, { fontSize: fs(11.5) }]}>绩效/加班</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.nameRow}>
          <Text style={[styles.name, { fontSize: fs(16.5) }]}>{who.name}</Text>
          <PositionBadge text={who.position} />
          {who.resigned ? (
            <View style={styles.resignedBadge}>
              <Text style={[styles.resignedBadgeText, { fontSize: fs(10.5) }]}>
                已离职{who.resignationDate ? ` · ${who.resignationDate}` : ''}
              </Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.dept, { fontSize: fs(11) }]}>
          {who.department || '部门未填写'}
          {empId ? `　·　${empId}` : ''}
          {who.resigned ? '　·　可查阅历史概览 / 考勤 / 计件' : ''}
        </Text>
      </View>

      {/* 分段 tab */}
      <View style={styles.segment}>
        {visibleTabs.map((t) => {
          const on = t.key === tab;
          return (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              style={[styles.segmentItem, on && styles.segmentItemOn]}
            >
              <Text style={[styles.segmentText, { fontSize: fs(12) }, on && styles.segmentTextOn]}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* 月份条固定 */}
      <View style={styles.barWrap}>
        <MonthBar month={month} onChange={setMonth} disabled={contentLoading} />
      </View>

      {/* 内容区 */}
      {fatal ? (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
          <View style={styles.fatalBox}>
            <Text style={[styles.fatalTitle, { fontSize: fs(12.5) }]}>无法查看该员工数据</Text>
            <Text style={[styles.fatalMsg, { fontSize: fs(11.5) }]}>{section.err}</Text>
            <Pressable onPress={goBack} style={styles.fatalBtn}>
              <Text style={[styles.fatalBtnText, { fontSize: fs(12) }]}>返回人员名单</Text>
            </Pressable>
          </View>
        </ScrollView>
      ) : section.loading || section.err ? (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
          <LoadBox
            loading={!!section.loading}
            error={section.err}
            onRetry={() => loadSection(tab, month)}
            emptyText={undefined}
          />
        </ScrollView>
      ) : showData && tab === 'piecework' ? (
        /* 计件：汇总固定 + 明细表格内部滚动 */
        <View style={[styles.bodyFill, { paddingBottom: insets.bottom + 10 }]}>
          <PieceworkView data={section.data} fill />
        </View>
      ) : showData ? (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
          {tab === 'overview' ? (
            <OverviewView
              data={section.data}
              onPressPiecework={() => setTab('piecework')}
              onPressAttendance={() => setTab('attendance')}
            />
          ) : (
            <AttendanceView data={section.data} />
          )}
        </ScrollView>
      ) : null}

      {/* 紧急信息弹窗（2026-12-15 新增，仅管理岗）：查询 + 一键复制 */}
      <Modal
        visible={emergencyOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setEmergencyOpen(false)}
      >
        <View style={styles.emMask}>
          <View style={styles.emCard}>
            <View style={styles.emHead}>
              <Text style={[styles.emTitle, { fontSize: fs(15) }]}>紧急信息</Text>
              <Pressable onPress={() => setEmergencyOpen(false)} hitSlop={10}>
                <Ionicons name="close" size={20} color={colors.sub} />
              </Pressable>
            </View>

            {emergencyLoading && !emergency ? (
              <View style={styles.emStateBox}>
                <ActivityIndicator color={colors.primary} />
                <Text style={[styles.emStateText, { fontSize: fs(12) }]}>正在读取紧急信息…</Text>
              </View>
            ) : emergencyErr && !emergency ? (
              <Pressable onPress={() => void loadEmergency()} style={styles.emStateBox}>
                <Text style={[styles.emErrText, { fontSize: fs(12.5) }]}>{emergencyErr}</Text>
                <Text style={[styles.emRetryText, { fontSize: fs(12) }]}>点击重试</Text>
              </Pressable>
            ) : (
              <>
                {emergencyRows.map(([label, value]) => (
                  <View key={label} style={styles.emRow}>
                    <Text style={[styles.emLabel, { fontSize: fs(11.5) }]}>{label}</Text>
                    <Text selectable style={[styles.emValue, { fontSize: fs(12.5) }]}>
                      {value}
                    </Text>
                  </View>
                ))}
                <Text style={[styles.emTip, { fontSize: fs(10.5) }]}>
                  复制内容与电脑端「一键复制紧急信息」一致（缺失项显示 —）
                </Text>
                <Pressable onPress={() => void handleCopyEmergency()} style={styles.emCopyBtn}>
                  <Ionicons name="copy-outline" size={15} color="#fff" />
                  <Text style={[styles.emCopyText, { fontSize: fs(13) }]}>复制紧急信息</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    backgroundColor: colors.primary,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 18,
    borderBottomLeftRadius: 22,
    borderBottomRightRadius: 22,
  },
  headerTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 4, paddingRight: 8 },
  backText: { color: '#fff', fontWeight: '600' },
  emergencyEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.55)',
  },
  emergencyEntryText: { color: '#fff', fontWeight: '700' },

  /* 紧急信息弹窗 */
  emMask: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  emCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 16,
  },
  emHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  emTitle: { color: colors.text, fontWeight: '800' },
  emStateBox: { paddingVertical: 26, alignItems: 'center' },
  emStateText: { color: colors.sub, marginTop: 8 },
  emErrText: { color: colors.danger, textAlign: 'center', lineHeight: 18 },
  emRetryText: { color: colors.primary, marginTop: 8, fontWeight: '600' },
  emRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  emLabel: { color: colors.sub, width: 84, fontWeight: '600' },
  emValue: { flex: 1, color: colors.text, fontWeight: '600' },
  emTip: { color: colors.sub, marginTop: 10, lineHeight: 15 },
  emCopyBtn: {
    marginTop: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: 11,
  },
  emCopyText: { color: '#fff', fontWeight: '700' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap' },
  name: { color: '#fff', fontWeight: '800', ...(CN_FONT ? { fontFamily: CN_FONT } : {}) },
  resignedBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.55)',
  },
  resignedBadgeText: { color: '#fff', fontWeight: '700' },
  dept: { color: 'rgba(255,255,255,0.82)', marginTop: 5 },

  segment: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: radius.md,
    padding: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  segmentItem: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  segmentItemOn: { backgroundColor: colors.primary },
  segmentText: { color: colors.sub, fontWeight: '600' },
  segmentTextOn: { color: '#fff', fontWeight: '700' },

  barWrap: { paddingHorizontal: 16, paddingTop: 12 },
  bodyFill: { flex: 1, minHeight: 0, paddingHorizontal: 16, paddingTop: 12 },

  fatalBox: {
    backgroundColor: '#fff',
    borderRadius: radius.lg,
    padding: 20,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  fatalTitle: { fontWeight: '700', color: colors.text },
  fatalMsg: { color: colors.sub, marginTop: 8, textAlign: 'center' },
  fatalBtn: {
    marginTop: 16,
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  fatalBtnText: { color: '#fff', fontWeight: '700' },
});
