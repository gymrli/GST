import React from 'react';
import { Tabs } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { colors } from '../../src/lib/theme';

/**
 * 员工端底部 Tab
 * ------------------------------------------------------------------
 * 2026-11-25 修「底端功能导航键显示不全（标签只露上半截）」：
 * expo-router 的 tab icon 容器是 31×28，item 自身还有 5px 上下 padding，
 * 标签行高约 13 → 28 + 13 + 10 + 上下留白 ≈ 63，而之前写死 height:58，
 * 超出的部分正好被窗口底边裁掉。
 * 现在：高度 = 64 + 安全区，图标缩到 24，标签固定 lineHeight 13，
 * 并把安全区（全面屏手势条）计入底部 padding，保证标签整行可见。
 *
 * 2026-11-26：管理岗（生产文员/厂长/主管）登录后额外多一个「人员查询」tab，
 * 用于查阅鹿茸菇生产部在职全员（含子部门）。普通员工不显示该 tab。
 */
const BAR_HEIGHT = 64;
const ICON_SIZE = 24;

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { palette } = useTheme();
  // 管理岗（文员/厂长/主管）看全部；班长只看本部门。两者都显示「人员查询」tab。
  const isAdmin = user?.isAdmin === true;
  const isTeamLeader = user?.isTeamLeader === true;
  const showPeople = isAdmin || isTeamLeader;

  return (
    <Tabs
      id="tabs"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.primary,
        tabBarInactiveTintColor: palette.muted,
        tabBarStyle: {
          height: BAR_HEIGHT + insets.bottom,
          paddingTop: 6,
          paddingBottom: 6 + insets.bottom,
          borderTopColor: palette.border,
          backgroundColor: palette.card,
        },
        tabBarLabelStyle: { fontSize: 10.5, lineHeight: 13, fontWeight: '600' },
        tabBarIconStyle: { height: ICON_SIZE },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: '概览',
          tabBarIcon: ({ color }) => <Ionicons name="speedometer-outline" size={ICON_SIZE} color={String(color)} />,
        }}
      />
      <Tabs.Screen
        name="attendance"
        options={{
          title: '考勤',
          tabBarIcon: ({ color }) => <Ionicons name="calendar-outline" size={ICON_SIZE} color={String(color)} />,
        }}
      />
      <Tabs.Screen
        name="piecework"
        options={{
          title: '计件',
          tabBarIcon: ({ color }) => <Ionicons name="cube-outline" size={ICON_SIZE} color={String(color)} />,
        }}
      />
      <Tabs.Screen
        name="people"
        options={{
          title: '人员查询',
          // 普通员工不显示「人员查询」tab：用 href:null 隐藏（而非条件渲染 null 子节点），
          // 避免 expo-router 报「layout children must be of type Screen」警告。
          href: showPeople ? undefined : null,
          tabBarIcon: ({ color }) => <Ionicons name="people-outline" size={ICON_SIZE} color={String(color)} />,
        }}
      />
      <Tabs.Screen
        name="mine"
        options={{
          title: '我的',
          tabBarIcon: ({ color }) => <Ionicons name="person-outline" size={ICON_SIZE} color={String(color)} />,
        }}
      />
    </Tabs>
  );
}
