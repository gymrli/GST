import React, { useEffect } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { WebView } from 'react-native-webview';
import { AuthProvider } from '../src/context/AuthContext';
import { ThemeProvider, useTheme } from '../src/context/ThemeContext';
import { colors } from '../src/lib/theme';
import { CONTENT_MAX_WIDTH } from '../src/lib/responsive';
import { registerServiceWorker } from '../src/lib/serviceWorker';

/**
 * ErrorBoundary：捕获渲染期未处理的异常，避免整棵 React 树崩溃导致白屏。
 * 首次安装时 AsyncStorage 为空、API 探测失败等场景不会触发此边界，
 * 但任何组件渲染抛错都会被兜住，展示一个可重试的提示页。
 */
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[App ErrorBoundary]', error, info.componentStack);
  }
  render() {
    if (this.state.error) {
      return (
        <View style={styles.errorWrap}>
          <Text style={styles.errorTitle}>应用遇到问题</Text>
          <Text style={styles.errorMsg}>{String(this.state.error.message || this.state.error)}</Text>
          <Text style={styles.errorHint}>请尝试重新安装应用，或联系管理员</Text>
        </View>
      );
    }
    return this.props.children;
  }
}

/**
 * Web 端全局微调
 * - body 底色：电脑宽屏时内容列两侧是浅灰，不再是刺眼的白
 * - 滚动条：默认 8px 细条，表格里能明确看出「下面还有内容」
 * 只挂 style 标签，不碰 RN 生成的原子类，避免覆盖 Ionicons 的图标字体。
 */
const WEB_CSS = `
html,body{height:100%;background:#E7EBF1}
/* 2026-11-25：禁掉安卓/鸿蒙浏览器的「字体放大」与自动排版放大，
   否则系统字号偏大时整页文字被二次放大、表格列被挤到截断 */
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
#root ::-webkit-scrollbar{width:8px;height:8px}
#root ::-webkit-scrollbar-thumb{background:#C6CEDA;border-radius:8px;border:2px solid transparent;background-clip:padding-box}
#root ::-webkit-scrollbar-thumb:hover{background:#AEB9C8;background-clip:padding-box}
#root ::-webkit-scrollbar-track{background:transparent}
`;

export default function RootLayout() {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (document.getElementById('mogu-web-css')) return;
    const el = document.createElement('style');
    el.id = 'mogu-web-css';
    el.textContent = WEB_CSS;
    document.head.appendChild(el);
  }, []);

  // 注册 Service Worker（仅 Web 生产 + https），静态资源走本地缓存，二次进入秒开
  useEffect(() => {
    registerServiceWorker();
  }, []);

  // 2026-12-31：安卓原生端改为 WebView 壳，直接加载手机网页版（浏览器同款 Chrome TLS 栈）。
  // 原因：当前网络只放行带后量子混合密钥交换（X25519MLKEM768）的 TLS ClientHello（Chrome/OpenSSL3.5 默认带），
  // App 内置 OkHttp 的 hello 在握手阶段会被中间设备伪造 RST（详见 docs/android-apk-build.md）。
  if (Platform.OS === 'android') {
    return (
      <View style={{ flex: 1, backgroundColor: '#F4F6FA' }}>
        <StatusBar style="dark" />
        <WebView
          source={{ uri: 'https://liyuancan.cn/app-mobile/login' }}
          style={{ flex: 1 }}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          allowsInlineMediaPlayback
          pullToRefreshEnabled
          setSupportMultipleWindows={false}
        />
      </View>
    );
  }

  return (
    <AuthProvider>
      <ThemeProvider>
        <ErrorBoundary>
          <RootNavigator />
        </ErrorBoundary>
      </ThemeProvider>
    </AuthProvider>
  );
}

function RootNavigator() {
  const { isDark, palette } = useTheme();

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {/* 兜底容器：手机占满，电脑浏览器限宽居中 */}
      <View style={[styles.backdrop, { backgroundColor: palette.bg }]}>
        <View style={[styles.shell, { backgroundColor: palette.bg }]}>
          <Stack
            id="root"
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: palette.bg },
              animation: 'slide_from_right',
            }}
          >
            <Stack.Screen name="index" options={{ animation: 'fade' }} />
            <Stack.Screen name="login" options={{ animation: 'fade' }} />
            <Stack.Screen name="register" />
            <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
            {/* 管理端独立 Stack（不进 (tabs)，管理员看不到员工 tab） */}
            <Stack.Screen name="admin" options={{ animation: 'fade' }} />
          </Stack>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    backgroundColor: '#E7EBF1',
  },
  shell: {
    flex: 1,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    backgroundColor: colors.bg,
    overflow: 'hidden',
  },
  errorWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    backgroundColor: colors.bg,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 12,
  },
  errorMsg: {
    fontSize: 13,
    color: colors.danger,
    textAlign: 'center',
    marginBottom: 8,
  },
  errorHint: {
    fontSize: 12,
    color: colors.muted,
  },
});
