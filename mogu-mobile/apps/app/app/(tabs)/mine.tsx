import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { api } from '../../src/lib/api';
import { cacheKey, cachePeek, cacheSet, cached } from '../../src/lib/cache';
import { Button, Card, SectionTitle } from '../../src/components/ui';
import { colors, radius } from '../../src/lib/theme';
import { APP_SUBTITLE, APP_TITLE, APP_VERSION, COPYRIGHT } from '../../src/lib/config';
import { alertDialog, confirmDialog } from '../../src/lib/dialog';

type SettingsRow = { label: string; onPress: () => void };

export default function MineScreen() {
  const insets = useSafeAreaInsets();
  const { token, user, signOut } = useAuth();
  const { palette } = useTheme();

  const [me, setMe] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [saving, setSaving] = useState(false);
  const [pwdErr, setPwdErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    const key = cacheKey('me', token);
    /* 首帧用上次的资料铺上去，避免「我的」页面每次进来都先转圈 */
    const hit = cachePeek<any>(key);
    if (hit) {
      setMe(hit);
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      const res = await cached(key, 0, () => api.me(token));
      setMe(res);
    } catch (e: any) {
      if (e?.code === 'UNAUTHORIZED') {
        await signOut();
        router.replace('/login');
      }
    } finally {
      setLoading(false);
    }
  }, [token, signOut]);

  useEffect(() => {
    load();
  }, [load]);

  const closeAccountModal = () => {
    setPwdOpen(false);
    setPhone('');
    setOldPwd('');
    setNewPwd('');
    setConfirmPwd('');
    setPwdErr(null);
  };

  /* 修改账号信息：手机号与密码可一次改完（都需当前密码二次确认）
     顺序：先改手机号（用当前密码校验）→ 再改密码；反过来旧密码会失效。 */
  const saveAccount = async () => {
    setPwdErr(null);
    const ph = phone.replace(/[\s-]/g, '');
    const wantPhone = ph.length > 0;
    const wantPwd = !!newPwd || !!confirmPwd;

    if (!wantPhone && !wantPwd) return setPwdErr('请填写要修改的手机号或新密码');
    if (!oldPwd) return setPwdErr('请输入当前密码');
    if (wantPhone && !/^1[3-9]\d{9}$/.test(ph)) return setPwdErr('请输入正确的 11 位手机号');
    if (wantPwd) {
      if (newPwd.length < 6) return setPwdErr('新密码至少 6 位');
      if (newPwd !== confirmPwd) return setPwdErr('两次输入的新密码不一致');
    }

    setSaving(true);
    let phoneDone = false;
    try {
      if (wantPhone) {
        const res = await api.updatePhone(token!, oldPwd, ph);
        phoneDone = true;
        const next = { ...(me || {}), phoneMasked: res.phoneMasked };
        setMe(next);
        cacheSet(cacheKey('me', token), next);
        setPhone('');
      }
      if (wantPwd) {
        await api.changePassword(token!, oldPwd, newPwd, confirmPwd);
      }
    } catch (e: any) {
      const msg = e?.message || '修改失败';
      setPwdErr(phoneDone && wantPwd ? `手机号已更新，但密码未修改：${msg}` : msg);
      return;
    } finally {
      setSaving(false);
    }

    closeAccountModal();
    alertDialog('修改成功', wantPwd ? '新密码已生效，下次登录请使用新密码' : '手机号已更新');
  };

  /* 2026-11-25：react-native-web 没实现 Alert，「确定退出」弹窗根本不出现，
     所以点退出登录没有任何反应。统一改用 dialog 里的跨端确认框。 */
  const doLogout = async () => {
    const ok = await confirmDialog({
      title: '退出登录',
      message: '确定要退出当前账号吗？退出后需要重新输入身份证号与密码。',
      confirmText: '退出',
      danger: true,
    });
    if (!ok) return;
    await signOut();
    router.replace('/login');
  };

  /* 设置与反馈按类别分组，退出登录单独放到底部 */
  const isAdmin = user?.isAdmin || user?.role === 'admin';
  const canChangePassword = user?.canChangePassword !== false;
  const settingGroups: { title: string; rows: SettingsRow[] }[] = [
    {
      title: '通用设置',
      rows: [
        /* 2026-12-24 新增：本人工资条（文员下发月份，不是实时总工资核算） */
        { label: '工资条', onPress: () => router.push('/payslip') },
        /* 2026-12-18 新增：绩效扣除与额外加班明细（本人） */
        { label: '绩效与加班明细', onPress: () => router.push('/records') },
        ...(isAdmin
          ? [{ label: '查阅权限设置', onPress: () => router.push('/view-settings') }]
          : []),
        { label: '主题设置', onPress: () => router.push('/theme') },
      ],
    },
    {
      title: '意见反馈',
      rows: [
        { label: '投诉建议', onPress: () => router.push('/opinion') },
        { label: '我的投诉建议', onPress: () => router.push('/my-opinions') },
      ],
    },
    {
      title: '账号与安全',
      rows: [
        ...(canChangePassword
          ? [{ label: '修改账号密码', onPress: () => setPwdOpen(true) }]
          : []),
      ],
    },
    {
      title: '关于',
      rows: [{ label: '关于菇事通', onPress: () => router.push('/about') }],
    },
  ].filter((g) => g.rows.length > 0);

  return (
    <View style={[styles.root, { paddingTop: insets.top, backgroundColor: palette.bg }]}>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}>
        {/* 头部 */}
        <View style={[styles.header, { backgroundColor: palette.headerGradient[0] }]}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{(user?.name || '员').slice(0, 1)}</Text>
          </View>
          <View style={styles.nameRow}>
            <Text style={styles.name}>{user?.name || '—'}</Text>
            {(user?.position || me?.position) ? (
              <Text style={styles.posBadge}>{user?.position || me?.position}</Text>
            ) : null}
          </View>
          <Text style={styles.dept}>{user?.department || ''}</Text>
        </View>

        <View style={{ paddingHorizontal: 16, marginTop: -18 }}>
          {loading ? (
            <Card style={{ alignItems: 'center', paddingVertical: 26 }}>
              <ActivityIndicator color={colors.primary} />
            </Card>
          ) : (
            <>
              {/* 账号信息 */}
              <Card>
                <Text style={[styles.cardTitle, { color: palette.text }]}>账号信息</Text>
                <InfoRow label="姓名" value={me?.name || '—'} />
                <InfoRow label="部门" value={me?.department || '—'} />
                <InfoRow label="岗位" value={me?.position || '—'} />
                <InfoRow label="身份证" value={me?.idCardMasked || '—'} />
                <InfoRow label="手机号" value={me?.phoneMasked || '—'} />
                <InfoRow label="工号" value={me?.employeeId || '—'} />
              </Card>

              {/* 设置与反馈 */}
              <SectionTitle>设置与反馈</SectionTitle>
              {settingGroups.map((group) => (
                <SettingsGroup key={group.title} title={group.title} rows={group.rows} />
              ))}

              <Card style={{ marginTop: 12, paddingVertical: 4 }}>
                <Pressable onPress={doLogout} style={styles.settingRow}>
                  <Text style={[styles.settingText, { color: colors.danger }]}>退出登录</Text>
                  <Text style={styles.chev}>›</Text>
                </Pressable>
              </Card>
              <Text style={styles.tip}>姓名、部门等信息仅支持查看，如需修改请联系生产文员</Text>
            </>
          )}

          {/* 底部信息 */}
          <View style={styles.footer}>
            <Text style={styles.footBrand}>{APP_TITLE}</Text>
            <Text style={styles.footLine}>
              {APP_SUBTITLE} · V.{APP_VERSION}
            </Text>
            <Text style={styles.footLine}>{COPYRIGHT}</Text>
          </View>
        </View>
      </ScrollView>

      {/* 修改账号密码（手机号 + 密码） */}
      <Modal visible={pwdOpen} transparent animationType="fade" onRequestClose={closeAccountModal}>
        <View style={styles.mask}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>修改账号密码</Text>

            <ScrollView style={{ maxHeight: 430 }} keyboardShouldPersistTaps="handled">
              <Text style={styles.label}>当前手机号</Text>
              <View style={styles.readonly}>
                <Text style={styles.readonlyText}>{me?.phoneMasked || '未填写'}</Text>
              </View>

              <Text style={[styles.label, { marginTop: 12 }]}>新手机号（留空则不修改）</Text>
              <TextInput
                value={phone}
                onChangeText={(t) => {
                  setPhone(t);
                  setPwdErr(null);
                }}
                keyboardType="number-pad"
                maxLength={11}
                placeholder="请输入 11 位手机号"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />

              <Text style={[styles.label, { marginTop: 12 }]}>当前密码</Text>
              <TextInput
                value={oldPwd}
                onChangeText={(t) => {
                  setOldPwd(t);
                  setPwdErr(null);
                }}
                secureTextEntry
                placeholder="改手机号或密码都需验证"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />

              <Text style={[styles.label, { marginTop: 12 }]}>新密码（留空则不修改）</Text>
              <TextInput
                value={newPwd}
                onChangeText={(t) => {
                  setNewPwd(t);
                  setPwdErr(null);
                }}
                secureTextEntry
                placeholder="6-32 位"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />

              <Text style={[styles.label, { marginTop: 12 }]}>确认新密码</Text>
              <TextInput
                value={confirmPwd}
                onChangeText={(t) => {
                  setConfirmPwd(t);
                  setPwdErr(null);
                }}
                secureTextEntry
                placeholder="请再次输入新密码"
                placeholderTextColor={colors.muted}
                style={styles.input}
              />
            </ScrollView>

            {pwdErr ? <Text style={styles.err}>{pwdErr}</Text> : null}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <Button title="取消" variant="ghost" onPress={closeAccountModal} style={{ flex: 1 }} />
              <Button title="保存" onPress={saveAccount} loading={saving} style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const { palette } = useTheme();
  return (
    <View style={styles.infoRow}>
      <Text style={[styles.infoLabel, { color: palette.sub }]}>{label}</Text>
      <Text style={[styles.infoValue, { color: palette.text }]}>{value}</Text>
    </View>
  );
}

function SettingsGroup({ title, rows }: { title: string; rows: SettingsRow[] }) {
  const { palette } = useTheme();
  return (
    <>
      <Text style={[styles.groupTitle, { color: palette.sub }]}>{title}</Text>
      <Card style={{ paddingVertical: 4 }}>
        {rows.map((row, i) => (
          <React.Fragment key={row.label}>
            {i > 0 ? <View style={[styles.divider, { backgroundColor: palette.border }]} /> : null}
            <Pressable onPress={row.onPress} style={styles.settingRow}>
              <Text style={[styles.settingText, { color: palette.text }]}>{row.label}</Text>
              <Text style={[styles.chev, { color: palette.muted }]}>›</Text>
            </Pressable>
          </React.Fragment>
        ))}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    backgroundColor: colors.primary,
    alignItems: 'center',
    paddingTop: 24,
    paddingBottom: 34,
    borderBottomLeftRadius: 22,
    borderBottomRightRadius: 22,
  },
  avatar: {
    width: 62,
    height: 62,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#fff', fontSize: 26, fontWeight: '800' },
  nameRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10, gap: 8 },
  name: { color: '#fff', fontSize: 18, fontWeight: '800' },
  dept: { color: 'rgba(255,255,255,0.85)', fontSize: 12, marginTop: 4 },
  posBadge: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '600',
    backgroundColor: 'rgba(255,255,255,0.22)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    overflow: 'hidden',
  },

  cardTitle: { fontSize: 13, fontWeight: '700', color: colors.text, marginBottom: 12 },
  groupTitle: { fontSize: 12, fontWeight: '600', color: colors.sub, marginTop: 14, marginBottom: 8, marginLeft: 2 },
  row: { flexDirection: 'row' },
  itemLabel: { fontSize: 11, color: colors.sub },
  itemValue: { fontSize: 15, fontWeight: '700', color: colors.text, marginTop: 4 },

  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 7,
  },
  infoLabel: { fontSize: 12.5, color: colors.sub },
  infoValue: { fontSize: 12.5, color: colors.text, fontWeight: '600' },

  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 2,
  },
  settingText: { fontSize: 13.5, color: colors.text },
  chev: { fontSize: 18, color: colors.muted },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  tip: { fontSize: 11, color: colors.muted, marginTop: 12, textAlign: 'center' },

  footer: { alignItems: 'center', marginTop: 30, marginBottom: 10 },
  footBrand: { fontSize: 12, fontWeight: '700', color: colors.sub },
  footLine: { fontSize: 10.5, color: colors.muted, marginTop: 4 },

  mask: { flex: 1, backgroundColor: 'rgba(17,24,39,0.45)', justifyContent: 'center', padding: 22 },
  modal: { backgroundColor: '#fff', borderRadius: 18, padding: 18 },
  modalTitle: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 14 },
  label: { fontSize: 11.5, fontWeight: '600', color: colors.sub, marginBottom: 6 },
  readonly: {
    height: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: '#F5F7FA',
  },
  readonlyText: { fontSize: 14, color: colors.text },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 14,
    color: colors.text,
    backgroundColor: '#FAFBFC',
  },
  err: { color: colors.danger, fontSize: 12, marginTop: 10 },
});
