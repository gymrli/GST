import { Alert, Platform } from 'react-native';

/**
 * 跨端确认框 / 提示框
 * ------------------------------------------------------------------
 * react-native-web **没有实现 Alert**（调用后既不弹窗也不报错，静默失败），
 * 表现就是「点退出登录没反应」。这里统一收口：
 *  - web：走浏览器原生 window.confirm / window.alert（微信、QQ、Chrome、Safari 全支持）
 *  - 原生：走 RN 的 Alert
 */
export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmText?: string;
  cancelText?: string;
  /** true = 危险操作（原生端显示为红色按钮） */
  danger?: boolean;
}

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  const { title, message = '', confirmText = '确定', cancelText = '取消' } = opts;

  if (Platform.OS === 'web') {
    const text = message ? `${title}\n\n${message}` : title;
    try {
      return Promise.resolve(window.confirm(text));
    } catch {
      // 某些内嵌 WebView 禁用了 confirm，此时直接放行，避免按钮彻底失效
      return Promise.resolve(true);
    }
  }

  return new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      message || undefined,
      [
        { text: cancelText, style: 'cancel', onPress: () => resolve(false) },
        {
          text: confirmText,
          style: opts.danger ? 'destructive' : 'default',
          onPress: () => resolve(true),
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

export function alertDialog(title: string, message?: string): void {
  if (Platform.OS === 'web') {
    try {
      window.alert(message ? `${title}\n\n${message}` : title);
    } catch {
      /* 忽略：不影响主流程 */
    }
    return;
  }
  Alert.alert(title, message || undefined);
}
