import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../src/context/AuthContext';
import { Button, CheckRow, Screen } from '../src/components/ui';
import { Field } from '../src/components/Field';
import { colors } from '../src/lib/theme';
import { APP_TITLE } from '../src/lib/config';

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const { signIn, savedCreds, error, clearError } = useAuth();

  /* ---------- 员工登录 ---------- */
  const [idCard, setIdCard] = useState('');
  const [password, setPassword] = useState('');
  const [savePassword, setSavePassword] = useState(true);
  const [autoLogin, setAutoLogin] = useState(true);
  const [loading, setLoading] = useState(false);
  const [localErr, setLocalErr] = useState<string | null>(null);

  useEffect(() => {
    if (savedCreds) {
      setIdCard(savedCreds.idCard);
      if (savedCreds.savePassword) setPassword(savedCreds.password);
      setSavePassword(savedCreds.savePassword);
      setAutoLogin(savedCreds.autoLogin);
    }
  }, [savedCreds]);

  /* ---------- 员工登录提交 ---------- */
  const submit = async () => {
    clearError();
    setLocalErr(null);
    if (!/^\d{17}[\dXx]$/.test(idCard.trim())) {
      setLocalErr('请输入 18 位身份证号码');
      return;
    }
    if (!password) {
      setLocalErr('请输入登录密码');
      return;
    }
    setLoading(true);
    try {
      await signIn(idCard.trim(), password, { savePassword, autoLogin });
      router.replace('/(tabs)');
    } catch (e: any) {
      // 行内提示 + 系统弹窗双保险：手机上行内小字容易被键盘挡住，
      // 员工会误以为「登录了但没反应」
      alert(e?.message || '登录失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  };

  const shownErr = localErr || error;

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Screen center>
        <View style={[styles.hero, { marginTop: insets.top > 0 ? 8 : 24 }]}>
          {/* 2026-11-26 用户指定：统一用程序默认 logo（绿色科技蘑菇图标 logo.png） */}
          <View style={styles.logoBox}>
            <Image source={require('../assets/logo.png')} style={styles.logoImg} resizeMode="contain" />
          </View>
          <Text style={styles.title}>{APP_TITLE}</Text>
          <Text style={styles.sub}>员工移动工作台 · 登录</Text>
        </View>

        <View style={styles.form}>
          <Field
            label="身份证号码"
            fieldName="idCard"
            value={idCard}
            onChangeText={(v) => {
              clearError();
              setLocalErr(null);
              setIdCard(v.replace(/\s/g, '').toUpperCase());
            }}
            placeholder="请输入 18 位身份证号"
            placeholderTextColor={colors.muted}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="username"
            maxLength={18}
          />

          <Field
            label="登录密码"
            fieldName="loginPassword"
            containerStyle={{ marginTop: 14 }}
            value={password}
            onChangeText={(v) => {
              clearError();
              setLocalErr(null);
              setPassword(v);
            }}
            placeholder="请输入密码"
            placeholderTextColor={colors.muted}
            autoComplete="current-password"
            secureTextEntry
          />

          {shownErr ? <Text style={styles.error}>{shownErr}</Text> : null}

          <View style={styles.checks}>
            <CheckRow
              checked={savePassword}
              onToggle={() => {
                const next = !savePassword;
                setSavePassword(next);
                if (!next) setAutoLogin(false);
              }}
              label="保存密码"
            />
            <CheckRow
              checked={autoLogin}
              onToggle={() => {
                const next = !autoLogin;
                setAutoLogin(next);
                if (next) setSavePassword(true);
              }}
              label="自动登录"
            />
          </View>

          <Button title="登 录" onPress={submit} loading={loading} style={{ marginTop: 6 }} />

          <Pressable onPress={() => router.push('/register')} style={styles.registerLink}>
            <Text style={styles.registerText}>
              还没有账号？<Text style={{ color: colors.primary, fontWeight: '700' }}>立即注册</Text>
            </Text>
          </Pressable>
        </View>

        <Text style={styles.footer}>一个设备只能注册及登录一个账号</Text>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingVertical: 24 },
  logoBox: {
    width: 76,
    height: 76,
    borderRadius: 20,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowColor: colors.primary,
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  logoImg: { width: 68, height: 68 },
  title: { marginTop: 14, fontSize: 18, fontWeight: '800', color: colors.text, letterSpacing: 0.3 },
  sub: { marginTop: 6, fontSize: 12, color: colors.sub },

  form: {
    backgroundColor: '#fff',
    borderRadius: 18,
    padding: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  error: { color: colors.danger, fontSize: 12, marginTop: 10 },

  checks: { marginTop: 6, marginBottom: 4 },
  registerLink: { alignItems: 'center', paddingVertical: 14 },
  registerText: { fontSize: 13, color: colors.sub },
  footer: { textAlign: 'center', marginTop: 22, fontSize: 11, color: colors.muted },
});
