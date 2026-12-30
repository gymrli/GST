import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth } from '../../src/context/AuthContext';
import { adminApi, friendlyError, isSessionDead, type AdminEmployee } from '../../src/lib/api';
import { confirmDialog } from '../../src/lib/dialog';
import { colors, radius, shadow } from '../../src/lib/theme';
import { CN_FONT, useResponsive } from '../../src/lib/responsive';
import { DataTable, type TableColumn, type TableRow } from '../../src/components/table/DataTable';

/**
 * 管理端首页：在职人员列表 + 姓名搜索
 * - 首次进入自动加载全量（q 为空）
 * - 搜索防抖 300ms
 * - 名单用固定表头的表格：表头不动，表体独立上下滚动
 */
export default function AdminListScreen() {
  const insets = useSafeAreaInsets();
  const { token, user, role, signOut } = useAuth();
  const { scale } = useResponsive();
  const fs = (n: number, min = 11) => Math.max(min, Math.round(n * scale * 10) / 10);

  const [q, setQ] = useState('');
  const [list, setList] = useState<AdminEmployee[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  /** 请求序号：避免慢请求覆盖新结果 */
  const seq = useRef(0);

  /* 路由守卫：未登录回登录页；非管理员回员工端 */
  useEffect(() => {
    if (!token) {
      router.replace('/login');
    } else if (role !== 'admin') {
      router.replace('/(tabs)');
    }
  }, [token, role]);

  const load = useCallback(
    async (keyword: string) => {
      if (!token) return;
      const my = ++seq.current;
      setLoading(true);
      setErr(null);
      try {
        const rows = await adminApi.employees(token, keyword);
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

  /* 防抖 300ms：输入停顿后才请求 */
  useEffect(() => {
    const keyword = q.trim();
    const timer = setTimeout(() => void load(keyword), keyword ? 300 : 0);
    return () => clearTimeout(timer);
  }, [q, load]);

  const doLogout = async () => {
    const ok = await confirmDialog({
      title: '退出登录',
      message: '确定要退出管理员账号吗？',
      confirmText: '退出',
      danger: true,
    });
    if (!ok) return;
    await signOut();
    router.replace('/login');
  };

  const keyword = q.trim();

  const columns: TableColumn[] = [
    { key: 'name', title: '姓名', flex: 1.4 },
    { key: 'position', title: '岗位', flex: 1.9 },
    { key: 'department', title: '部门', flex: 1.9 },
    { key: 'phone', title: '电话', flex: 1.4, align: 'right', num: true },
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
        },
      }),
    cells: [
      item.name || '—',
      item.position || '—',
      item.department || '—',
      item.phoneMasked || '—',
    ],
  }));

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {/* 头部 */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { fontSize: fs(19) }]}>人员查询</Text>
          <Text style={[styles.sub, { fontSize: fs(11.5) }]}>
            {user?.name ? `${user.name} · 管理员` : '管理员'}
            {total !== null ? `　在职 ${total} 人` : ''}
          </Text>
        </View>
        <Pressable onPress={doLogout} style={({ pressed }) => [styles.logout, pressed && { opacity: 0.7 }]}>
          <Text style={[styles.logoutText, { fontSize: fs(12.5) }]}>退出</Text>
        </Pressable>
      </View>

      {/* 搜索（固定，不随表格滚动） */}
      <View style={styles.searchWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={16} color={colors.muted} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="搜索姓名"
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
            匹配 {list.length} 人{total !== null ? `　/　在职 ${total} 人` : ''}
          </Text>
        ) : null}
      </View>

      {/* 名单表格：表头固定 + 表体滚动 */}
      <View style={[styles.tableWrap, { paddingBottom: insets.bottom + 12 }]}>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={colors.primary} />
            <Text style={[styles.centerTip, { fontSize: fs(12.5) }]}>
              {keyword ? '搜索中…' : '正在读取人员名单…'}
            </Text>
          </View>
        ) : err ? (
          <Pressable style={styles.center} onPress={() => load(keyword)}>
            <Text style={[styles.errText, { fontSize: fs(13) }]}>{err}</Text>
            <Text style={[styles.retry, { fontSize: fs(12) }]}>点击重试</Text>
          </Pressable>
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            fill
            emptyText={keyword ? '没有匹配的人员，换个姓名片段再试试' : '在职名单为空'}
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
  logout: {
    backgroundColor: '#fff',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    ...shadow.card,
  },
  logoutText: { fontWeight: '600', color: colors.danger },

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

  tableWrap: { flex: 1, minHeight: 0, paddingHorizontal: 16, paddingTop: 2 },

  center: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20 },
  centerTip: { marginTop: 10, color: colors.sub },
  errText: { color: colors.danger, textAlign: 'center' },
  retry: { marginTop: 8, color: colors.primary },
});
