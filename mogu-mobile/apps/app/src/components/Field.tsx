import React from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import type { StyleProp, TextInputProps, TextStyle, ViewStyle } from 'react-native';
import { colors, radius } from '../lib/theme';

/**
 * 表单输入框（登录 / 注册统一使用）
 * ------------------------------------------------------------------
 * 样式策略取自「员工 → 我的 → 修改登录密码」的输入框（2026-11-25 用户指定口径）：
 *   单层边框 + 圆角 + 淡底 + 12px 内边距，没有外层包裹框、没有图标占位，
 *   输入框宽度 100% 自适应容器卡片。
 *
 * 同时补上 `id`（react-native-web 用 nativeID 映射成 DOM id），
 * 消除 Chrome「A form field element should have an id or name attribute」告警。
 */
export interface FieldProps extends TextInputProps {
  label?: string;
  /** DOM id / 自动填充标识，例如 "idCard"、"loginPassword" */
  fieldName?: string;
  labelRight?: React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
}

export function Field({
  label,
  fieldName,
  labelRight,
  containerStyle,
  inputStyle,
  style,
  ...rest
}: FieldProps) {
  return (
    <View style={containerStyle}>
      {label || labelRight ? (
        <View style={s.labelRow}>
          <Text style={s.label}>{label}</Text>
          {labelRight}
        </View>
      ) : null}
      <TextInput
        {...rest}
        nativeID={fieldName}
        style={[s.input, inputStyle, style]}
      />
    </View>
  );
}

const s = StyleSheet.create({
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  label: { fontSize: 12, fontWeight: '600', color: colors.sub },
  input: {
    width: '100%',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 14,
    color: colors.text,
    backgroundColor: '#FAFBFC',
  },
});
