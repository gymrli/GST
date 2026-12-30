import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Redirect } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { colors } from '../src/lib/theme';
import { APP_TITLE } from '../src/lib/config';

export default function Index() {
  const { ready, token, role } = useAuth();

  if (!ready) {
    return (
      <View style={styles.wrap}>
        <Text style={styles.brand}>{APP_TITLE}</Text>
        <ActivityIndicator color={colors.primary} style={{ marginTop: 18 }} />
        <Text style={styles.tip}>正在读取登录状态…</Text>
      </View>
    );
  }

  if (!token) return <Redirect href="/login" />;
  // 路由分流：管理员走独立后台，员工走四个 tab
  return <Redirect href={role === 'admin' ? '/admin' : '/(tabs)'} />;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  brand: { fontSize: 18, fontWeight: '700', color: colors.primary },
  tip: { marginTop: 10, fontSize: 12, color: colors.sub },
});
