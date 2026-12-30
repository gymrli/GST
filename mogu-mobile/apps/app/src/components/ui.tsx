import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, shadow } from '../lib/theme';
import { useTheme } from '../context/ThemeContext';

export function Screen({
  children,
  scroll = true,
  contentStyle,
  center = false,
  maxWidth = 460,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  contentStyle?: ViewStyle;
  /** 表单式页面：内容在可视区内垂直 + 水平居中（内容超屏时自动退回顶部，仍可滚动） */
  center?: boolean;
  /** 居中时的最大内容宽度（宽屏/电脑浏览器下不会把表单拉成一条横线） */
  maxWidth?: number;
}) {
  const insets = useSafeAreaInsets();
  const { palette } = useTheme();
  const body = (
    <View
      style={[
        styles.body,
        center ? { alignSelf: 'center', width: '100%', maxWidth } : null,
        contentStyle,
      ]}
    >
      {children}
    </View>
  );
  return (
    <View style={[styles.screen, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      {scroll ? (
        <ScrollView
          contentContainerStyle={[
            { paddingBottom: insets.bottom + 24 },
            center ? styles.scrollCenter : null,
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {body}
        </ScrollView>
      ) : (
        body
      )}
    </View>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const { palette } = useTheme();
  return <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }, style]}>{children}</View>;
}

export function SectionTitle({ children, extra }: { children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle}>{children}</Text>
      {extra}
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading,
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'ghost' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const isDisabled = disabled || loading;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.btn,
        variant === 'primary' && { backgroundColor: colors.primary },
        variant === 'ghost' && { backgroundColor: '#fff', borderWidth: 1, borderColor: colors.border },
        variant === 'danger' && { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' },
        isDisabled && { opacity: 0.5 },
        pressed && { opacity: 0.85 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? '#fff' : colors.primary} />
      ) : (
        <Text
          style={[
            styles.btnText,
            variant !== 'primary' && { color: variant === 'danger' ? colors.danger : colors.text },
          ]}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function Field({
  label,
  hint,
  error,
  right,
  ...inputProps
}: TextInputProps & { label: string; hint?: string; error?: string | null; right?: React.ReactNode }) {
  return (
    <View style={{ marginBottom: 14 }}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputWrap, !!error && { borderColor: colors.danger }]}>
        <TextInput
          {...inputProps}
          placeholderTextColor={colors.muted}
          style={[styles.input, inputProps.style]}
        />
        {right}
      </View>
      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

export function CheckRow({
  checked,
  onToggle,
  label,
  desc,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  desc?: string;
}) {
  return (
    <Pressable onPress={onToggle} style={styles.checkRow}>
      <View style={[styles.box, checked && styles.boxOn]}>{checked && <Text style={styles.tick}>✓</Text>}</View>
      <View style={{ flex: 1 }}>
        <Text style={styles.checkLabel}>{label}</Text>
        {desc ? <Text style={styles.checkDesc}>{desc}</Text> : null}
      </View>
    </Pressable>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { padding: 16, paddingBottom: 28 },
  /* 表单页：内容不足一屏时整体垂直居中；超一屏时容器长到内容高，自然从顶部开始 */
  scrollCenter: { flexGrow: 1, justifyContent: 'center' },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    ...shadow.card,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 18,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: colors.text, letterSpacing: 0.2 },
  btn: {
    height: 50,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  btnText: { fontSize: 15, fontWeight: '600', color: '#fff' },
  label: { fontSize: 12, fontWeight: '600', color: colors.sub, marginBottom: 6 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 48,
  },
  input: { flex: 1, fontSize: 15, color: colors.text, paddingVertical: 12 },
  hint: { fontSize: 11, color: colors.muted, marginTop: 5 },
  error: { fontSize: 11, color: colors.danger, marginTop: 5 },
  checkRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 10 },
  box: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  boxOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tick: { color: '#fff', fontSize: 13, fontWeight: '700', lineHeight: 16 },
  checkLabel: { fontSize: 13, color: colors.text, fontWeight: '500' },
  checkDesc: { fontSize: 11, color: colors.muted, marginTop: 2 },
  empty: { paddingVertical: 36, alignItems: 'center' },
  emptyText: { fontSize: 13, color: colors.muted },
});
