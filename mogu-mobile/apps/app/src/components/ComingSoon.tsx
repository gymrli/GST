import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, radius } from '../lib/theme';
import { COMING_SOON_TEXT, COMING_SOON_TITLE } from '../lib/features';
import { useResponsive } from '../lib/responsive';

/**
 * 「构建中」占位
 * ------------------------------------------------------------------
 * 用于员工端尚未开放的功能页（概览 / 计件）。
 * 不删任何已有代码，只把页面主体替换成这块提示，开放时改 features.ts 的开关即可。
 */
export function ComingSoon({
  feature,
  note,
  onGoAttendance,
}: {
  /** 功能名，如「产量概览」 */
  feature: string;
  /** 补充说明（默认提示可先去考勤） */
  note?: string;
  onGoAttendance?: () => void;
}) {
  const { scale } = useResponsive();
  const fs = (n: number, min = 11) => Math.max(min, Math.round(n * scale * 10) / 10);

  return (
    <View style={styles.card}>
      <View style={styles.iconWrap}>
        <Ionicons name="construct-outline" size={26} color={colors.primary} />
      </View>
      <Text style={[styles.title, { fontSize: fs(15) }]}>{feature} · {COMING_SOON_TITLE}</Text>
      <Text style={[styles.text, { fontSize: fs(12.5) }]}>{COMING_SOON_TEXT}</Text>
      <Text style={[styles.note, { fontSize: fs(11.5) }]}>
        {note || '当前已开放「考勤」查询，其余功能上线后会自动显示。'}
      </Text>

      {onGoAttendance ? (
        <Pressable onPress={onGoAttendance} style={({ pressed }) => [styles.btn, pressed && { opacity: 0.85 }]}>
          <Text style={[styles.btnText, { fontSize: fs(13) }]}>去查看考勤</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#fff',
    borderRadius: radius.lg,
    paddingVertical: 30,
    paddingHorizontal: 20,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  iconWrap: {
    width: 54,
    height: 54,
    borderRadius: 18,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  title: { fontWeight: '700', color: colors.text },
  text: { color: colors.sub, marginTop: 8, textAlign: 'center' },
  note: { color: colors.muted, marginTop: 6, textAlign: 'center', lineHeight: 18 },
  btn: {
    marginTop: 16,
    backgroundColor: colors.primaryLight,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  btnText: { color: colors.primary, fontWeight: '700' },
});
