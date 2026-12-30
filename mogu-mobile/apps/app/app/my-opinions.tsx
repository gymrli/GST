import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useTheme } from '../src/context/ThemeContext';
import { DESKTOP_API_BASE } from '../src/lib/config';
import { colors, radius } from '../src/lib/theme';

interface MyOpinion {
  id: number;
  content: string;
  images: { name: string }[];
  files: { name: string; original?: string }[];
  status: 'new' | 'read' | 'processing' | 'closed';
  handleNote: string;
  handledBy: string;
  handledAt: string | null;
  createdAt: string;
}

const STATUS_LABEL: Record<string, string> = {
  new: '待处理',
  read: '已查看',
  processing: '处理中',
  closed: '已办结',
};

const STATUS_COLOR: Record<string, string> = {
  new: '#EF4444',
  read: '#F59E0B',
  processing: '#2563EB',
  closed: '#16A34A',
};

function fmtTime(s: string | null): string {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function MyOpinionsScreen() {
  const insets = useSafeAreaInsets();
  const { token, user } = useAuth();
  const { palette } = useTheme();

  const [list, setList] = useState<MyOpinion[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token || !user?.employeeId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErr(null);
    try {
      // 匿名记录由服务端按 JWT 工号重算隐藏指纹找回，不再依赖本机回执
      const resp = await fetch(`${DESKTOP_API_BASE}/opinion/my`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await resp.json().catch(() => null);
      if (!resp.ok) throw new Error((json as any)?.message || '加载失败');
      setList((json as any)?.list || []);
    } catch (e: any) {
      setErr(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [token, user?.employeeId]);

  useEffect(() => { load(); }, [load]);

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backText}>‹ 返回</Text>
        </Pressable>
        <Text style={styles.headerTitle}>我的投诉建议</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 28 }}>
        {loading ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            <ActivityIndicator color={palette.primary} />
          </View>
        ) : err ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            <Text style={{ color: colors.danger, fontSize: 13 }}>{err}</Text>
            <Pressable onPress={load} style={{ marginTop: 10 }}>
              <Text style={{ color: palette.primary, fontSize: 13 }}>点击重试</Text>
            </Pressable>
          </View>
        ) : list.length === 0 ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            <Text style={{ color: palette.muted, fontSize: 13 }}>你还没有提交过投诉建议</Text>
          </View>
        ) : (
          list.map((m) => (
            <View key={m.id} style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={[styles.time, { color: palette.muted }]}>{fmtTime(m.createdAt)}</Text>
                <Text style={[styles.status, { color: STATUS_COLOR[m.status] || palette.muted }]}>
                  {STATUS_LABEL[m.status] || m.status}
                </Text>
              </View>

              <Text style={[styles.content, { color: palette.text }]}>{m.content}</Text>

              {m.images.length > 0 && (
                <Text style={[styles.att, { color: palette.muted }]}>📷 {m.images.length} 张图片</Text>
              )}
              {m.files.length > 0 && (
                <Text style={[styles.att, { color: palette.muted }]}>📎 {m.files.length} 个文件</Text>
              )}

              {m.handleNote ? (
                <View style={[styles.reply, { backgroundColor: palette.primaryLight }]}>
                  <Text style={[styles.replyTitle, { color: palette.primary }]}>
                    文员回复{m.handledBy ? ` · ${m.handledBy}` : ''}
                    {m.handledAt ? ` · ${fmtTime(m.handledAt)}` : ''}
                  </Text>
                  <Text style={[styles.replyText, { color: palette.text }]}>{m.handleNote}</Text>
                </View>
              ) : null}
            </View>
          ))
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 14, gap: 8 },
  backBtn: { paddingHorizontal: 4, paddingVertical: 4 },
  backText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  headerTitle: { color: '#fff', fontSize: 17, fontWeight: '700', flex: 1, textAlign: 'center', marginRight: 40 },
  card: { borderRadius: radius.lg, borderWidth: 1, padding: 16, marginBottom: 12 },
  time: { fontSize: 11 },
  status: { fontSize: 12, fontWeight: '700' },
  content: { fontSize: 14, lineHeight: 20, marginTop: 8 },
  att: { fontSize: 12, marginTop: 6 },
  reply: { borderRadius: radius.md, padding: 12, marginTop: 12 },
  replyTitle: { fontSize: 12, fontWeight: '700', marginBottom: 6 },
  replyText: { fontSize: 13, lineHeight: 19 },
});
