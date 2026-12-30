import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../lib/theme';
import { useResponsive } from '../lib/responsive';
import {
  PROTOCOL_ACCEPT_NOTE,
  PROTOCOL_INTRO,
  PROTOCOL_SECTIONS,
  PROTOCOL_TITLE,
  PROTOCOL_VERSION,
  protocolEffectiveDate,
} from '../lib/protocol';

/**
 * 用户协议全文（全屏浮层）
 * ------------------------------------------------------------------
 * 协议正文较长（11 条），用居中小弹窗看不全，因此改为全屏：
 * 顶部标题固定、正文独立滚动、底部「我已阅读」固定。
 *
 * 日期由调用方传入，且**不写死、不回退成今天**：
 *   - 注册页传「注册当天」，label 用默认的「生效日期」；
 *   - 关于页传该用户的注册日期，label 用「同意日期」。
 * 取不到日期时只显示版本号，不显示日期（避免误导成"今天刚同意"）。
 */
export function ProtocolSheet({
  visible,
  onClose,
  effectiveDate,
  dateLabel = '生效日期',
}: {
  visible: boolean;
  onClose: () => void;
  effectiveDate?: Date | string | null;
  dateLabel?: string;
}) {
  const insets = useSafeAreaInsets();
  const { scale } = useResponsive();
  const fs = (n: number, min = 11) => Math.max(min, Math.round(n * scale * 10) / 10);
  const dateText = protocolEffectiveDate(effectiveDate);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.head}>
          <Text style={[styles.headTitle, { fontSize: fs(15) }]}>用户协议</Text>
          <Pressable onPress={onClose} hitSlop={12} style={styles.closeBtn}>
            <Text style={[styles.closeText, { fontSize: fs(14) }]}>关闭</Text>
          </Pressable>
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.body}
          showsVerticalScrollIndicator
        >
          <Text style={[styles.docTitle, { fontSize: fs(16) }]}>{PROTOCOL_TITLE}</Text>
          <Text style={[styles.version, { fontSize: fs(11.5) }]}>
            {PROTOCOL_VERSION}
            {dateText ? `　${dateLabel}：${dateText}` : ''}
          </Text>

          <Text style={[styles.para, { fontSize: fs(13) }]}>
            {PROTOCOL_INTRO}
            <Text style={styles.strong}>{PROTOCOL_ACCEPT_NOTE}</Text>
          </Text>

          {PROTOCOL_SECTIONS.map((s) => (
            <View key={s.heading} style={styles.section}>
              <Text style={[styles.heading, { fontSize: fs(13.5) }]}>{s.heading}</Text>
              {s.items.map((it, i) => (
                <Text
                  key={`${s.heading}-${i}`}
                  style={[styles.para, { fontSize: fs(13) }, it.strong ? styles.strong : null]}
                >
                  {it.text}
                </Text>
              ))}
            </View>
          ))}

          <View style={{ height: 12 }} />
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: insets.bottom + 12 }]}>
          <Pressable onPress={onClose} style={styles.footerBtn}>
            <Text style={[styles.footerText, { fontSize: fs(14.5) }]}>我已阅读</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  headTitle: { fontWeight: '700', color: colors.text },
  closeBtn: { paddingVertical: 4, paddingHorizontal: 6 },
  closeText: { color: colors.primary, fontWeight: '600' },

  body: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 24 },
  docTitle: { fontWeight: '800', color: colors.text, textAlign: 'center', marginBottom: 6 },
  version: { color: colors.muted, textAlign: 'center', marginBottom: 14 },
  section: { marginTop: 14 },
  heading: { fontWeight: '700', color: colors.text, marginBottom: 6 },
  para: { color: '#374151', lineHeight: 22, marginBottom: 6 },
  strong: { fontWeight: '700', color: colors.text },

  footer: {
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: '#fff',
  },
  footerBtn: {
    height: 46,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerText: { color: '#fff', fontWeight: '700' },
});
