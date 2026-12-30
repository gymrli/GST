import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { DEPARTMENTS } from '../src/lib/constants';
import { api } from '../src/lib/api';
import { useAuth } from '../src/context/AuthContext';
import { Button, Card, Screen } from '../src/components/ui';
import { Field } from '../src/components/Field';
import { ProtocolSheet } from '../src/components/ProtocolSheet';
import { protocolEffectiveDate } from '../src/lib/protocol';
import { colors, radius } from '../src/lib/theme';

type LookupState = 'idle' | 'loading' | 'found' | 'miss';

export default function RegisterScreen() {
  const { signUp, error, clearError } = useAuth();

  const [dept, setDept] = useState<string>('');
  const [idCard, setIdCard] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [agree, setAgree] = useState(false);
  const [loading, setLoading] = useState(false);
  const [protocolOpen, setProtocolOpen] = useState(false);

  /* 协议生效日期 = 员工注册当天（进入注册页时取一次，避免跨零点漂移） */
  const [regDate] = useState(() => new Date());
  const effectiveDate = useMemo(() => protocolEffectiveDate(regDate), [regDate]);

  const [lookup, setLookup] = useState<LookupState>('idle');
  const [person, setPerson] = useState<{ name: string; phone: string; position: string } | null>(null);
  const [lookupMsg, setLookupMsg] = useState<string | null>(null);

  const timer = useRef<any>(null);
  const idOk = /^\d{17}[\dX]$/.test(idCard);

  /* 身份证满 18 位自动查人（防抖 400ms） */
  useEffect(() => {
    clearError();
    setPerson(null);
    setLookupMsg(null);

    if (!dept || !idOk) {
      setLookup('idle');
      return;
    }

    setLookup('loading');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const res = await api.checkIdCard(dept, idCard);
        if (res.found) {
          setLookup('found');
          setPerson({ name: res.name, phone: res.phone, position: res.position });
          if (res.registered) {
            setLookupMsg('该身份证已注册，可直接登录');
          }
        } else {
          setLookup('miss');
          setLookupMsg(res.message || '无此员工');
        }
      } catch (e: any) {
        setLookup('miss');
        setLookupMsg(e?.message || '查询失败');
      }
    }, 400);

    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [dept, idCard, idOk, clearError]);

  const deptLabel = useMemo(() => DEPARTMENTS.find((d) => d.key === dept)?.label || '', [dept]);

  const submit = async () => {
    clearError();
    if (!dept) return alert('请先选择部门');
    if (!idOk) return alert('请输入正确的 18 位身份证号码');
    if (lookup !== 'found') return alert('未在所选部门找到你的员工档案');
    if (password.length < 6) return alert('密码至少 6 位');
    if (password !== confirm) return alert('两次输入的密码不一致');
    if (!agree) return alert('请先阅读并勾选《菇事通手机端用户协议》');

    setLoading(true);
    try {
      await signUp({ department: dept, idCard, password, confirmPassword: confirm });
      router.replace('/(tabs)');
    } catch (e: any) {
      // 注册失败必须让员工明确看到原因（行内小字在手机上常被键盘遮挡，
      // 会造成「我明明注册了」的误解）
      alert(e?.message || '注册失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen center>
        <View style={styles.head}>
          <Pressable onPress={() => router.back()} hitSlop={12}>
            <Text style={styles.back}>‹ 返回</Text>
          </Pressable>
          <Text style={styles.title}>员工注册</Text>
          <View style={{ width: 44 }} />
        </View>

        {/* ① 部门 */}
        <Text style={styles.step}>① 选择部门</Text>
        <Card style={styles.deptCard}>
          {DEPARTMENTS.map((d) => {
            const on = dept === d.key;
            return (
              <Pressable
                key={d.key}
                onPress={() => {
                  setDept(d.key);
                  clearError();
                }}
                style={[styles.deptRow, on && styles.deptRowOn]}
              >
                <View style={[styles.radio, on && styles.radioOn]}>{on && <View style={styles.dot} />}</View>
                <Text style={[styles.deptText, on && { color: colors.primary, fontWeight: '700' }]}>
                  {d.label}
                </Text>
              </Pressable>
            );
          })}
        </Card>

        {/* ② 身份证 */}
        <Text style={styles.step}>② 填写身份证号码</Text>
        <Card style={styles.inputCard}>
          <Field
            label="身份证号码（尾号 X 自动大写）"
            fieldName="regIdCard"
            autoComplete="username"
            value={idCard}
            onChangeText={(v) => setIdCard(v.replace(/\s/g, '').toUpperCase())}
            placeholder="请输入 18 位身份证号"
            placeholderTextColor={colors.muted}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={18}
            inputStyle={lookup === 'miss' ? { borderColor: colors.danger } : undefined}
            labelRight={
              lookup === 'loading' ? <ActivityIndicator size="small" color={colors.primary} /> : null
            }
          />

          {lookup === 'miss' && <Text style={styles.err}>{lookupMsg || '无此员工'}</Text>}
          {lookup === 'found' && lookupMsg ? <Text style={styles.warn}>{lookupMsg}</Text> : null}
          {!dept && idOk ? <Text style={styles.hint}>请先选择部门</Text> : null}

          {/* 自动回填 */}
          {lookup === 'found' && person ? (
            <View style={styles.fillBox}>
              <View style={styles.fillRow}>
                <Text style={styles.fillLabel}>姓名</Text>
                <Text style={styles.fillValue}>{person.name}</Text>
              </View>
              <View style={styles.fillRow}>
                <Text style={styles.fillLabel}>电话号码</Text>
                <Text style={styles.fillValue}>{person.phone || '—'}</Text>
              </View>
              <View style={styles.fillRow}>
                <Text style={styles.fillLabel}>岗位</Text>
                <Text style={styles.fillValue}>{person.position || '—'}</Text>
              </View>
              <View style={styles.fillRow}>
                <Text style={styles.fillLabel}>部门</Text>
                <Text style={styles.fillValue}>{deptLabel}</Text>
              </View>
            </View>
          ) : null}
        </Card>

        {/* ③ 密码 */}
        <Text style={styles.step}>③ 设置登录密码</Text>
        <Card style={styles.inputCard}>
          <Field
            label="登录密码（6-32 位）"
            fieldName="regPassword"
            autoComplete="new-password"
            value={password}
            onChangeText={(v) => {
              clearError();
              setPassword(v);
            }}
            placeholder="请输入密码"
            placeholderTextColor={colors.muted}
            secureTextEntry
          />

          <Field
            label="确认密码"
            fieldName="regPasswordConfirm"
            autoComplete="new-password"
            containerStyle={{ marginTop: 12 }}
            value={confirm}
            onChangeText={setConfirm}
            placeholder="请再次输入密码"
            placeholderTextColor={colors.muted}
            secureTextEntry
            inputStyle={!!confirm && confirm !== password ? { borderColor: colors.danger } : undefined}
          />
          {!!confirm && confirm !== password ? <Text style={styles.err}>两次输入的密码不一致</Text> : null}
        </Card>

        {error ? <Text style={styles.err}>{error}</Text> : null}

        {/* 协议：勾选 + 查看全文 + 生效日期（注册当天） */}
        <View style={styles.agreeRow}>
          <Pressable onPress={() => setAgree((v) => !v)} hitSlop={8} style={styles.agreeCheck}>
            <View style={[styles.box, agree && styles.boxOn]}>{agree && <Text style={styles.tick}>✓</Text>}</View>
          </Pressable>
          <Text style={styles.agreeText} onPress={() => setAgree((v) => !v)}>
            我已阅读并同意
            <Text style={styles.agreeLink} onPress={() => setProtocolOpen(true)}>
              《菇事通手机端用户协议》
            </Text>
          </Text>
        </View>
        <Text style={styles.effective}>生效日期：{effectiveDate}（注册当日）</Text>

        <Button title="注 册" onPress={submit} loading={loading} style={{ marginTop: 14 }} />
        <Text style={styles.footer}>注册成功后，本设备即绑定该账号（一机一号）</Text>
      </Screen>

      <ProtocolSheet
        visible={protocolOpen}
        onClose={() => setProtocolOpen(false)}
        effectiveDate={regDate}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    marginBottom: 2,
  },
  back: { fontSize: 14, color: colors.primary, width: 44 },
  title: { fontSize: 16, fontWeight: '700', color: colors.text },

  /* 步骤标题：间距收紧（原 18/8 在手机上显得松散） */
  step: { fontSize: 13, fontWeight: '700', color: colors.text, marginTop: 14, marginBottom: 6 },

  deptCard: { padding: 8 },
  deptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderRadius: radius.md,
    gap: 10,
  },
  deptRowOn: { backgroundColor: colors.primaryLight },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: colors.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderColor: colors.primary },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary },
  deptText: { fontSize: 14, color: colors.text },

  /* 输入卡片：内边距 6 → 输入框与卡片边缘横向/纵向各隔 6px，输入框铺满可用宽度
     （2026-11-25 输入框样式统一换成「我的 → 修改登录密码」那套 <Field>） */
  inputCard: { padding: 6 },

  err: { color: colors.danger, fontSize: 12, marginTop: 8, paddingHorizontal: 8 },
  warn: { color: colors.warn, fontSize: 12, marginTop: 8, paddingHorizontal: 8 },
  hint: { color: colors.muted, fontSize: 11, marginTop: 8, paddingHorizontal: 8 },
  fillBox: {
    marginTop: 8,
    backgroundColor: colors.primaryLight,
    borderRadius: 8,
    padding: 12,
    gap: 8,
  },
  fillRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fillLabel: { fontSize: 12, color: colors.sub },
  fillValue: { fontSize: 13, color: colors.text, fontWeight: '600' },

  agreeRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 16, gap: 8 },
  agreeCheck: { paddingTop: 1 },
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
  agreeText: { flex: 1, fontSize: 12.5, color: colors.text, lineHeight: 20 },
  agreeLink: { color: colors.primary, fontWeight: '600' },
  effective: { fontSize: 11, color: colors.muted, marginTop: 6, marginLeft: 28 },

  footer: { textAlign: 'center', marginTop: 14, fontSize: 11, color: colors.muted },
});
