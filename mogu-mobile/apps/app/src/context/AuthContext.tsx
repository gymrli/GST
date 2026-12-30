import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, adminApi, ApiError } from '../lib/api';
import { cacheClear, cacheKey, cached } from '../lib/cache';
import { deviceMeta, getDeviceId } from '../lib/device';
import { KEYS, storage } from '../lib/storage';

export type UserRole = 'employee' | 'admin';

export interface SessionUser {
  id: number;
  employeeId: string;
  name: string;
  department: string;
  position?: string;
  role: UserRole;
  isAdmin?: boolean;
  isTeamLeader?: boolean;
  canChangePassword?: boolean;
  createdAt?: string;
}

const withRole = (u: any): SessionUser => ({
  ...u,
  role: u?.role === 'admin' ? 'admin' : 'employee',
  isAdmin: u?.isAdmin === true,
  isTeamLeader: u?.isTeamLeader === true,
  canChangePassword: u?.canChangePassword !== false,
});

interface Creds {
  idCard: string;
  password: string;
  savePassword: boolean;
  autoLogin: boolean;
}

interface AuthValue {
  ready: boolean;
  token: string | null;
  user: SessionUser | null;
  role: UserRole;
  signIn: (idCard: string, password: string, opts: { savePassword: boolean; autoLogin: boolean }) => Promise<void>;
  signInAdmin: (employeeId: string, password: string) => Promise<void>;
  signUp: (input: {
    department: string;
    idCard: string;
    password: string;
    confirmPassword: string;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  savedCreds: Creds | null;
  error: string | null;
  clearError: () => void;
}

const Ctx = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [savedCreds, setSavedCreds] = useState<Creds | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const creds = await storage.getJSON<Creds>(KEYS.creds);
        if (creds) setSavedCreds(creds);

        const savedToken = await storage.get(KEYS.token);
        const savedUser = await storage.getJSON<SessionUser>(KEYS.user);

        if (savedToken && savedUser) {
          const u = withRole(savedUser);
          setToken(savedToken);
          setUser(u);
        }

        const savedRole = savedUser ? withRole(savedUser).role : 'employee';
        if (creds?.autoLogin && creds.idCard && creds.password && savedRole !== 'admin') {
          try {
            const deviceId = await getDeviceId();
            const res = await api.login({
              idCard: creds.idCard,
              password: creds.password,
              deviceId,
              ...deviceMeta(),
            });
            const u = withRole(res.user);
            await storage.set(KEYS.token, res.token);
            await storage.setJSON(KEYS.user, u);
            setToken(res.token);
            setUser(u);
            if (u.role !== 'admin') {
              void cached(cacheKey('overview', res.token), 0, () => api.overview(res.token)).catch(() => {});
            }
          } catch {
            /* 自动登录失败不阻塞，走手动登录 */
          }
        }
      } catch {
        /* 存储读取异常不阻塞启动，走手动登录 */
      }
      setReady(true);
    })();
  }, []);

  const persistSession = useCallback(async (t: string, u: SessionUser) => {
    await storage.set(KEYS.token, t);
    await storage.setJSON(KEYS.user, u);
    setToken(t);
    setUser(u);
    if (u.role !== 'admin') {
      void cached(cacheKey('overview', t), 0, () => api.overview(t)).catch(() => {});
    }
  }, []);

  const signIn = useCallback(
    async (idCard: string, password: string, opts: { savePassword: boolean; autoLogin: boolean }) => {
      setError(null);
      try {
        const deviceId = await getDeviceId();
        const res = await api.login({ idCard, password, deviceId, ...deviceMeta() });
        await persistSession(res.token, withRole(res.user));

        if (opts.savePassword || opts.autoLogin) {
          const creds: Creds = {
            idCard,
            password: opts.savePassword ? password : '',
            savePassword: opts.savePassword,
            autoLogin: opts.autoLogin,
          };
          await storage.setJSON(KEYS.creds, creds);
          setSavedCreds(creds);
        } else {
          await storage.remove(KEYS.creds);
          setSavedCreds(null);
        }
      } catch (e: any) {
        setError(e instanceof ApiError ? e.message : '登录失败');
        throw e;
      }
    },
    [persistSession],
  );

  const signInAdmin = useCallback(
    async (employeeId: string, password: string) => {
      setError(null);
      try {
        const res = await adminApi.login(employeeId, password);
        await storage.remove(KEYS.creds);
        setSavedCreds(null);
        await persistSession(res.token, withRole(res.user));
      } catch (e: any) {
        setError(e instanceof ApiError ? e.message : '登录失败');
        throw e;
      }
    },
    [persistSession],
  );

  const signUp = useCallback(
    async (input: { department: string; idCard: string; password: string; confirmPassword: string }) => {
      setError(null);
      try {
        const deviceId = await getDeviceId();
        const res = await api.register({ ...input, deviceId, ...deviceMeta() });
        await persistSession(res.token, withRole(res.user));
      } catch (e: any) {
        setError(e instanceof ApiError ? e.message : '注册失败');
        throw e;
      }
    },
    [persistSession],
  );

  const signOut = useCallback(async () => {
    await storage.remove(KEYS.token);
    await storage.remove(KEYS.user);
    cacheClear();
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      ready,
      token,
      user,
      role: user?.role === 'admin' ? 'admin' : 'employee',
      signIn,
      signInAdmin,
      signUp,
      signOut,
      savedCreds,
      error,
      clearError: () => setError(null),
    }),
    [ready, token, user, signIn, signInAdmin, signUp, signOut, savedCreds, error],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return v;
}