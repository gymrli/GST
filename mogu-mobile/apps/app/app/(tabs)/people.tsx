import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { adminApi, friendlyError, isSessionDead, type AdminEmployee } from '../../src/lib/api';
import { colors, radius, shadow } from '../../src/lib/theme';
import { CN_FONT, useResponsive } from '../../src/lib/responsive';
import { DataTable, type TableColumn, type TableRow } from '../../src/components/table/DataTable';
import { alertDialog } from '../../src/lib/dialog';

/** 点击电话拨号：web 走 tel: 链接，原生走 Linking（会唤起系统拨号页，需用户确认） */
function callPhone(phone: string) {
  const p = String(phone || '').trim();
  if (!p) return;
  if (Platform.OS === 'web') {
    try {
      window.location.href = `tel:${p}`;
    } catch {
      alertDialog('提示', `请手动拨打：${p}`);
    }
    return;
  }
  Linking.openURL(`tel:${p}`).catch(() => {
    alertDialog('提示', `请手动拨打：${p}`);
  });
}

/**
 * 人员查询（管理岗专属 tab）
 * ------------------------------------------------------------------
 * 2026-11-26 起，生产部管理岗（文员/厂长/主管）用员工登录即可进入主页面，
 * 主页面底部多出本「人员查询」tab，用于查阅「鹿茸菇生产部」在职全员（含子部门）。
 * 逻辑与旧的管理端「人员查询」页一致，仅路由形态改为 tab 页。
 */
export default function PeopleScreen() {
  const insets = useSafeAreaInsets();
  const { token, user, signOut } = useAuth();
  const { palette } = useTheme();
  const { scale } = useResponsive();
  const fs = (n: number, min = 11) => Math.max(min, Math.round(n * scale * 10) / 10);

  const [q, setQ] = useState('');
  /** 名单口径：在职 / 离职（2026-12-15 新增离职，仅管理岗可切换；班长固定在职） */
  const [status, setStatus] = useState<'active' | 'resigned'>('active');
  const [list, setList] = useState<AdminEmployee[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);

  /** 管理岗（文员/经理/主管/厂长）：可查离职人员历史记录；班长不算 */
  const isRealAdmin = user?.role === 'admin' || user?.isAdmin === true;
  const statusLabel = status === 'resigned' ? '离职' : '在职';

  /* 路由守卫：未登录回登录页 */
  useEffect(() => {
    if (!token) router.replace('/login');
  }, [token]);

  const load = useCallback(
    async (keyword: string, st: 'active' | 'resigned') => {
      if (!token) return;
      const my = ++seq.current;
      setLoading(true);
      setErr(null);
      try {
        const rows = await adminApi.employees(token, keyword, st);
        if (my !== seq.current) return;
        setList(rows);
        if (!keyword) setTotal(rows.length);
      } catch (e: any) {
        if (my !== seq.current) return;
        if (isSessionDead(e)) {
          await signOut();
          router.replace('/login');
          return;
        }
        setErr(friendlyError(e, '人员列表加载失败'));
      } finally {
        if (my === seq.current) setLoading(false);
      }
    },
    [token, signOut],
  );

  /* 防抖 300ms：输入停顿后才请求；切换在职/离职也重新拉取 */
  useEffect(() => {
    const keyword = q.trim();
    const timer = setTimeout(() => void load(keyword, status), keyword ? 300 : 0);
    return () => clearTimeout(timer);
  }, [q, status, load]);

  const switchStatus = (next: 'active' | 'resigned') => {
    if (next === status) return;
    setList([]);
    setTotal(null);
    setErr(null);
    setLoading(true);
    setStatus(next);
  };

  const keyword = q.trim();

  const columns: TableColumn[] =
    status === 'resigned'
      ? [
          { key: 'name', title: '姓名', flex: 1.4 },
          { key: 'position', title: '岗位', flex: 1.8 },
          { key: 'department', title: '部门', flex: 1.9 },
          { key: 'resignDate', title: '离职日期', flex: 1.5, align: 'right', num: true, minWidth: 92 },
        ]
      : [
          { key: 'name', title: '姓名', flex: 1.4 },
          { key: 'position', title: '岗位', flex: 1.9 },
          { key: 'department', title: '部门', flex: 1.9 },
          { key: 'phone', title: '电话', flex: 1.6, align: 'right', num: true, minWidth: 96 },
        ];

  const rows: TableRow[] = list.map((item) => ({
    key: item.employeeId,
    onPress: () =>
      router.push({
        pathname: '/admin/[empId]',
        params: {
          empId: item.employeeId,
          name: item.name,
          position: item.position || '',
          department: item.department || '',
          resigned: item.resigned || item.resignationDate ? '1' : '',
          resignationDate: item.resignationDate || '',
        },
      }),
    cells:
      status === 'resigned'
        ? [
            item.name || '—',
            item.position || '—',
            item.department || '—',
            item.resignationDate || '—',
          ]
        : [
            item.name || '—',
            item.position || '—',
            item.department || '—',
            item.phone ? (
              <Pressable onPress={() => callPhone(item.phone)} hitSlop={8} style={styles.phoneCell}>
                <Ionicons name="call-outline" size={13} color={palette.primary} />
                <Text style={[styles.phoneText, { color: palette.primary, fontSize: fs(11) }]} numberOfLines={1}>
                  {item.phone}
                </Text>
              </Pressable>
            ) : (
              '—'
            ),
          ],
  }));

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      {/* 头部 */}
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { fontSize: fs(19) }]}>人员查询</Text>
          <Text style={[styles.sub, { fontSize: fs(11.5) }]}>
            {user?.name ? `${user.name} · ${user.isTeamLeader && !isRealAdmin ? '班长' : '管理岗'}` : '管理岗'}
            {total !== null ? `　${statusLabel} ${total} 人` : ''}
          </Text>
        </View>
      </View>

      {/* 在职 / 离职 切换（2026-12-15 新增：仅管理岗显示，班长只能查在职） */}
      {isRealAdmin ? (
        <View style={styles.tabsWrap}>
          <View style={styles.tabs}>
            {(
              [
                { key: 'active', label: '在职人员' },
                { key: 'resigned', label: '离职人员' },
              ] as const
            ).map((t) => {
              const on = t.key === status;
              return (
                <Pressable
                  key={t.key}
                  onPress={() => switchStatus(t.key)}
                  style={[styles.tabItem, on && { backgroundColor: palette.primary }]}
                >
                  <Text
                    style={[
                      styles.tabText,
                      { fontSize: fs(12.5), color: on ? '#fff' : palette.sub },
                      on && { fontWeight: '700' },
                    ]}
                  >
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* 搜索（固定，不随表格滚动） */}
      <View style={styles.searchWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={16} color={colors.muted} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder={status === 'resigned' ? '搜索离职人员姓名' : '搜索姓名'}
            placeholderTextColor={colors.muted}
            style={[styles.searchInput, { fontSize: fs(14) }]}
            returnKeyType="search"
            autoCorrect={false}
          />
          {q ? (
            <Pressable onPress={() => setQ('')} hitSlop={10}>
              <Ionicons name="close-circle" size={16} color={colors.muted} />
            </Pressable>
          ) : null}
        </View>
        {keyword ? (
          <Text style={[styles.matchTip, { fontSize: fs(11) }]}>
            匹配 {list.length} 人{total !== null ? `　/　${statusLabel} ${total} 人` : ''}
          </Text>
        ) : null}
      </View>

      {/* 名单表格：表头固定 + 表体滚动 */}
      <View style={[styles.tableWrap, { paddingBottom: insets.bottom + 12 }]}>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.primary} />
            <Text style={[styles.centerTip, { fontSize: fs(12.5) }]}>
              {keyword ? '搜索中…' : `正在读取${statusLabel}人员名单…`}
            </Text>
          </View>
        ) : err ? (
          <Pressable style={styles.center} onPress={() => load(keyword, status)}>
            <Text style={[styles.errText, { fontSize: fs(13) }]}>{err}</Text>
            <Text style={[styles.retry, { fontSize: fs(12) }]}>点击重试</Text>
          </Pressable>
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            fill
            emptyText={
              keyword
                ? `没有匹配的${statusLabel}人员，换个姓名片段再试试`
                : status === 'resigned'
                  ? '离职名单为空'
                  : '在职名单为空'
            }
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
  },
  title: { fontWeight: '800', color: colors.text, ...(CN_FONT ? { fontFamily: CN_FONT } : {}) },
  sub: { color: colors.sub, marginTop: 4 },

  tabsWrap: { paddingHorizontal: 16, paddingBottom: 8 },
  tabs: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderRadius: radius.md,
    padding: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  tabItem: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, borderRadius: 9 },
  tabText: { fontWeight: '600' },

  searchWrap: { paddingHorizontal: 16, paddingBottom: 8 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fff',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  searchInput: { flex: 1, color: colors.text, paddingVertical: 10 },
  matchTip: { color: colors.muted, marginTop: 7, marginLeft: 4 },

  phoneCell: { flexDirection: 'row', alignItems: 'center', gap: 3, justifyContent: 'flex-end' },
  phoneText: { fontWeight: '600' },

  tableWrap: { flex: 1, minHeight: 0, paddingHorizontal: 16, paddingTop: 2 },

  center: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  centerTip: { marginTop: 10, color: colors.sub },
  errText: { color: colors.danger, textAlign: 'center' },
  retry: { marginTop: 8, color: colors.primary },
});
