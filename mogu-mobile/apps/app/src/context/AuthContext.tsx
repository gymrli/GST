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
  /** 存量本地缓存没有该字段，一律按 'employee' 处理 */
  role: UserRole;
  /** 是否「鹿茸菇生产部管理岗」（文员/厂长/主管）。2026-11-26 起管理岗用员工登录即可查全员 */
  isAdmin?: boolean;
  /** 是否「鹿茸菇生产部班长」（受限查询角色，只查本部门）。2026-11-26 新增 */
  isTeamLeader?: boolean;
  /** 能否在手机端改密码：手机端注册过的账号为 true，后台密码登录的管理岗为 false */
  canChangePassword?: boolean;
  /** 注册时间（ISO）。用于协议页显示「同意日期」；来源 /mapi/me 的 createdAt */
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
  /** 'admin' 走管理员界面，其余走员工 tab */
  role: UserRole;
  signIn: (idCard: string, password: string, opts: { savePassword: boolean; autoLogin: boolean }) => Promise<void>;
  /** 管理员登录（不绑设备，也不保存凭据做自动登录） */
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

  /* 启动：恢复登录态 + 自动登录 */
  useEffect(() => {
    (async () => {
      const creds = await storage.getJSON<Creds>(KEYS.creds);
      if (creds) setSavedCreds(creds);

      const savedToken = await storage.get(KEYS.token);
      const savedUser = await storage.getJSON<SessionUser>(KEYS.user);

      if (savedToken && savedUser) {
        const u = withRole(savedUser);
        setToken(savedToken);
        setUser(u);
      }

      // 自动登录：有凭据就直接换一个新 token（顺带同步最新资料）
      // 管理员不落凭据，所以存在 creds 且是管理员登录态时不自动登录，避免被员工账号顶掉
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
          /* 冷启动自动登录：同样顺手预热首页，用户点进概览就是现成的 */
          if (u.role !== 'admin') {
            void cached(cacheKey('overview', res.token), 0, () => api.overview(res.token)).catch(
              () => {},
            );
          }
        } catch {
          /* 自动登录失败不阻塞，走手动登录 */
        }
      }
      setReady(true);
    })();
  }, []);

  const persistSession = useCallback(async (t: string, u: SessionUser) => {
    await storage.set(KEYS.token, t);
    await storage.setJSON(KEYS.user, u);
    setToken(t);
    setUser(u);
    /* 登录成功后顺手把首页概览拉下来（不 await、失败无所谓）。
     * 这样跳到「概览」时缓存已经在了，首帧直接有数，不用再转圈等接口。 */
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
        // 管理员不绑设备、不做自动登录：清掉员工侧的自动登录凭据，
        // 否则下次冷启动会被「员工自动登录」把管理员登录态顶掉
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
    // 换账号 / 退出必须清缓存，否则可能读到上一个人的数据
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
