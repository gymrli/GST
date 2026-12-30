import AsyncStorage from '@react-native-async-storage/async-storage';

/** 跨端持久化（原生=AsyncStorage，Web=localStorage 适配） */
export const storage = {
  get: (k: string) => AsyncStorage.getItem(k),
  set: (k: string, v: string) => AsyncStorage.setItem(k, v),
  remove: (k: string) => AsyncStorage.removeItem(k),

  async getJSON<T>(k: string): Promise<T | null> {
    const raw = await AsyncStorage.getItem(k);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  },
  setJSON: (k: string, v: unknown) => AsyncStorage.setItem(k, JSON.stringify(v)),
};

export const KEYS = {
  token: 'mogu_token',
  user: 'mogu_user',
  creds: 'mogu_creds',
  deviceId: 'mogu_device_id',
} as const;
