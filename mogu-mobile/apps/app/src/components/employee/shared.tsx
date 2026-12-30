import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '../../lib/theme';
import { useTheme } from '../../context/ThemeContext';
import { pad2 } from '../../lib/format';

/**
 * 员工端 / 管理端共用的展示零件
 * ------------------------------------------------------------------
 * - MonthBar  月份切换条（考勤、计件、管理端概览共用同一交互）
 * - LoadBox   加载态 / 错误态（错误态可点击重试）
 * - PositionBadge 岗位胶囊（与「我的」页面一致的视觉，样式在此独立维护，
 *   不改动 app/(tabs)/mine.tsx）
 */

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export function MonthBar({
  month,
  onChange,
  disabled,
  allowPrev = true,
}: {
  month: string;
  onChange: (next: string) => void;
  disabled?: boolean;
  /** 关闭「历史出勤记录」时只允许看当月：隐藏上一月箭头 */
  allowPrev?: boolean;
}) {
  const { palette } = useTheme();
  return (
    <View style={[styles.monthBar, { backgroundColor: palette.card, borderColor: palette.border }, disabled && { opacity: 0.5 }]}>
      {allowPrev ? (
        <Pressable
          onPress={() => !disabled && onChange(shiftMonth(month, -1))}
          hitSlop={10}
          style={styles.arrowBtn}
        >
          <Text style={[styles.arrow, { color: palette.primary }]}>‹</Text>
        </Pressable>
      ) : (
        <View style={styles.arrowBtn} />
      )}
      <Text style={[styles.monthText, { color: palette.text }]}>{month.replace('-', ' 年 ')} 月</Text>
      <Pressable
        onPress={() => !disabled && onChange(shiftMonth(month, 1))}
        hitSlop={10}
        style={styles.arrowBtn}
      >
        <Text style={[styles.arrow, { color: palette.primary }]}>›</Text>
      </Pressable>
    </View>
  );
}

export function LoadBox({
  loading,
  error,
  onRetry,
  loadingText = '加载中…',
  emptyText,
}: {
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  loadingText?: string;
  emptyText?: string;
}) {
  const { palette } = useTheme();
  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={palette.primary} />
        <Text style={[styles.centerTip, { color: palette.sub }]}>{loadingText}</Text>
      </View>
    );
  }
  if (error) {
    return (
      <Pressable onPress={onRetry} style={styles.center}>
        <Text style={styles.errText}>{error}</Text>
        {onRetry ? <Text style={[styles.retry, { color: palette.primary }]}>点击重试</Text> : null}
      </Pressable>
    );
  }
  if (emptyText) {
    return (
      <View style={styles.center}>
        <Text style={[styles.centerTip, { color: palette.sub }]}>{emptyText}</Text>
      </View>
    );
  }
  return null;
}

/**
 * 岗位胶囊
 * - tone="onPrimary"：蓝底上用（我的页面 / 详情头）
 * - tone="soft"：白底卡片上用（人员列表行）
 */
export function PositionBadge({
  text,
  tone = 'onPrimary',
  style,
}: {
  text?: string | null;
  tone?: 'onPrimary' | 'soft';
  style?: any;
}) {
  if (!text) return null;
  return (
    <Text style={[styles.badge, tone === 'soft' ? styles.badgeSoft : styles.badgeOnPrimary, style]}>{text}</Text>
  );
}

const styles = StyleSheet.create({
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#fff',
    borderRadius: radius.md,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  arrowBtn: { width: 40, height: 32, alignItems: 'center', justifyContent: 'center' },
  arrow: { fontSize: 22, color: colors.primary, lineHeight: 24 },
  monthText: { fontSize: 13, fontWeight: '700', color: colors.text },

  center: { paddingVertical: 56, alignItems: 'center' },
  centerTip: { marginTop: 10, fontSize: 11.5, color: colors.sub },
  errText: { fontSize: 12, color: colors.danger, textAlign: 'center', paddingHorizontal: 12 },
  retry: { marginTop: 8, fontSize: 12, color: colors.primary },

  badge: {
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    overflow: 'hidden',
  },
  badgeOnPrimary: { color: '#fff', backgroundColor: 'rgba(255,255,255,0.22)' },
  badgeSoft: { color: colors.primary, backgroundColor: colors.primaryLight },
});
