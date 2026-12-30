import Taro from '@tarojs/taro';

export type UserRole = 'employee' | 'admin';

export interface SessionUser {
  id: number;
  employeeId: string;
  name: string;
  department: string;
  position?: string;
  /** 存量本地缓存没有该字段，一律按 'employee' 处理 */
  role: UserRole;
}

export const KEYS = {
  token: 'mogu_token',
  user: 'mogu_user',
  device: 'mogu_device_id',
  creds: 'mogu_creds',
};

/** 补齐 role：老缓存（无 role 字段）按员工处理 */
export function normalizeUser(u: any): SessionUser | null {
  if (!u) return null;
  return { ...u, role: u.role === 'admin' ? 'admin' : 'employee' };
}

export function getToken(): string {
  return Taro.getStorageSync(KEYS.token) || '';
}

export function getUser(): SessionUser | null {
  const raw = Taro.getStorageSync(KEYS.user);
  if (!raw) return null;
  try {
    return normalizeUser(typeof raw === 'string' ? JSON.parse(raw) : raw);
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: SessionUser) {
  Taro.setStorageSync(KEYS.token, token);
  Taro.setStorageSync(KEYS.user, JSON.stringify(normalizeUser(user)));
}

export function clearSession() {
  Taro.removeStorageSync(KEYS.token);
  Taro.removeStorageSync(KEYS.user);
}

export function getDeviceId(): string {
  let id = Taro.getStorageSync(KEYS.device);
  if (!id) {
    id = `h5-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    Taro.setStorageSync(KEYS.device, id);
  }
  return id;
}

export function deviceMeta() {
  return { platform: 'h5', deviceModel: '浏览器' };
}

export interface Creds {
  idCard: string;
  password: string;
  savePassword: boolean;
  autoLogin: boolean;
}

export function getCreds(): Creds | null {
  const raw = Taro.getStorageSync(KEYS.creds);
  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}

export function saveCreds(c: Creds | null) {
  if (c) Taro.setStorageSync(KEYS.creds, JSON.stringify(c));
  else Taro.removeStorageSync(KEYS.creds);
}
