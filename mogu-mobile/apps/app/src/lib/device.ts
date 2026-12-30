import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import { KEYS, storage } from './storage';

/**
 * 设备唯一标识：一个设备只能注册/登录一个账号
 *  - Android：Application.getAndroidId()（同设备同 App 稳定）
 *  - iOS：identifierForVendor
 *  - Web：首次生成并落 localStorage
 */
export async function getDeviceId(): Promise<string> {
  try {
    if (Platform.OS === 'android') {
      const id = (Application as any).getAndroidId?.();
      if (id) return `android-${id}`;
    }
    if (Platform.OS === 'ios') {
      const id = await (Application as any).getIosIdForVendorAsync?.();
      if (id) return `ios-${id}`;
    }
  } catch {
    /* 落到本地生成 */
  }

  let v = await storage.get(KEYS.deviceId);
  if (!v) {
    v = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    await storage.set(KEYS.deviceId, v);
  }
  return v;
}

export function deviceMeta() {
  return {
    platform: Platform.OS,
    deviceModel: `${Device.brand || ''} ${Device.modelName || ''}`.trim() || Platform.OS,
  };
}
