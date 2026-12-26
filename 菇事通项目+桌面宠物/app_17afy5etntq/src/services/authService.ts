/**
 * 用户会话管理服务
 *
 * 双服务器认证架构：
 *   - 远程服务器（地址由 services/serverApi 运行时决定）：用户注册、登录、token 颁发
 *   - 本地服务器（端口 8000）：操作日志、数据同步（按 user_id 隔离）
 *
 * 认证流程：
 *   1. 用户在远程服务器注册/登录（或通过本地 LoginDialog 直接调用远程 API）
 *   2. 远程服务器返回 token + user 信息 + redirect_to URL
 *   3. 客户端持久化 session（含 token、user、expires_at）
 *   4. 后续对本地服务器的请求附带 user_id，实现用户级数据隔离
 *   5. 支持从 URL 参数 ?token=... 接收 token（远程登录后重定向场景）
 *
 * 所有需要用户身份的操作（数据上传、操作审计、计算调度）都通过本服务获取 user_id
 */

import { getClientId } from './clientIdentity';
import { getServerBaseUrl, getServerRouteCandidates, fetchWithTimeout, setActiveServerBase } from './serverApi';
import type { RolePermissionMap } from './rolePermissions';
import { handleUserSessionChanged } from './userStorageManager';
import { notifyUserSessionChanged } from './userSessionStore';
import { SESSION_STORAGE_KEY } from './sessionKey';

/** 本地存储键（统一由 sessionKey 提供，禁止再写字符串字面量） */
const SESSION_KEY = SESSION_STORAGE_KEY;

/**
 * 会话过期离线宽限期（毫秒）：7 天
 *
 * 需求0（方向 A）：会话过期后若处于离线状态，且距过期时间不超过宽限期，
 * 允许进入「离线过期模式」继续使用本地数据（顶部黄色警示条提示，不阻断）；
 * 超过宽限期仍离线 → 拦截并提示需联网；绝不静默降级为游客空间。
 */
export const SESSION_GRACE_MS = 7 * 24 * 3600 * 1000;

/** 会话有效性判定结果 */
export type SessionValidityState = 'valid' | 'expired' | 'missing';

/**
 * 原始会话信息（不做有效性判定、不做任何删除）
 *
 * 供离线门禁（Layout 启动判定、OfflineBanner）读取过期会话的 user 信息：
 * 过期 ≠ 会话丢失，本地存储空间（IndexedDB 分库 / localStorage 前缀）仍归属该用户。
 */
export interface RawSessionInfo {
  user: UserInfo;
  loginAt: string;
  token: string;
  expiresAt?: string;
  source: 'remote' | 'local';
}

/**
 * 读取原始会话（不判定过期、绝不删除）
 * @returns 会话存在且可解析时返回会话信息，否则返回 null
 */
export function readRawSession(): RawSessionInfo | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as RawSessionInfo;
    if (!session || !session.user) return null;
    return session;
  } catch {
    return null;
  }
}

/**
 * 判定当前会话有效性（只读，不做任何删除）
 *
 * 判定规则：无会话 → 'missing'；expiresAt 缺失视为 'valid'
 * （与旧版 getCurrentUser 行为一致：无过期时间即长期有效）；已过 expiresAt → 'expired'。
 */
export function getSessionValidityState(): SessionValidityState {
  const session = readRawSession();
  if (!session) return 'missing';
  if (session.expiresAt) {
    const expiresAt = new Date(session.expiresAt).getTime();
    if (Number.isFinite(expiresAt) && Date.now() > expiresAt) return 'expired';
  }
  return 'valid';
}

/**
 * 会话已过期时长（毫秒）
 * @returns 已过期返回过期至今的毫秒数；未过期或无会话返回 null
 */
export function getSessionExpiredMs(): number | null {
  const session = readRawSession();
  if (!session?.expiresAt) return null;
  const expiresAt = new Date(session.expiresAt).getTime();
  if (!Number.isFinite(expiresAt)) return null;
  const diff = Date.now() - expiresAt;
  return diff > 0 ? diff : null;
}

/**
 * 获取认证 API 基础地址
 *
 * 2026-12-12：不再保留写死的认证域名常量，统一由 serverApi 决定。
 * Web 环境（浏览器访问网页端）：与页面同源。
 *   网页端由同一台服务器的 nginx 托管（ts.net / :80 / :8000 / :5173 均有 /api 代理），
 *   同源请求避免跨源开销，也避免从内网 IP 进入时绕道公网 Funnel 链路
 *   导致 token 验证缓慢/失败（表现为需要登录两次）。
 * Electron 桌面端：跟随 serverApi 当前生效通道。
 */
export function getAuthBaseUrl(): string {
  try {
    const inElectron = typeof window !== 'undefined' && !!(window as any).electronAPI?.isElectron;
    if (inElectron) {
      // 2026-11-06：桌面端跟随「当前生效」的服务器地址。
      // 公网 Funnel 抖动时 serverApi 已自动回退到 Tailscale 内网 IP / 本机，
      // 认证如果仍死守 Funnel，就会出现「别的功能能用、登录/会话校验却失败」。
      return getServerBaseUrl();
    }
    if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
      return window.location.origin;
    }
  } catch { /* ignore */ }
  // 兜底同样跟随 serverApi，避免出现第二份写死的服务器地址
  return getServerBaseUrl();
}

/** 用户信息（不含密码） */
export interface UserInfo {
  id: number;
  username: string;
  display_name: string;
  role: string;
  /** 角色显示名（服务器端返回，自定义角色为 custom_roles.name） */
  role_name?: string | null;
  client_id?: string | null;
  last_login_at?: string | null;
  /** 动态功能区权限（服务器 custom_roles.permissions，后台注册码管理中配置） */
  permissions?: RolePermissionMap | null;
}

/** 远程登录响应（远程服务器返回结构） */
interface RemoteLoginResponse {
  success: boolean;
  token?: string;
  user?: UserInfo;
  redirect_to?: string;
  expires_at?: string;
  error?: string;
}

/** 远程注册响应 */
interface RemoteRegisterResponse {
  success: boolean;
  token?: string;
  user?: UserInfo;
  redirect_to?: string;
  expires_at?: string;
  id?: number;
  error?: string;
}

/** 远程 token 验证响应 */
interface RemoteVerifyResponse {
  success: boolean;
  user?: UserInfo;
  expires_at?: string;
  error?: string;
}

/** 本地登录响应（旧版本兼容；app-server 与远程为同一套认证，成功时同样返回 token） */
interface LocalLoginResponse {
  success: boolean;
  user?: UserInfo;
  token?: string;
  expires_at?: string;
  error?: string;
}

/** 会话对象（持久化到 localStorage） */
interface UserSession {
  user: UserInfo;
  loginAt: string;
  /** 远程服务器颁发的 token（用于跨设备认证） */
  token: string;
  /** token 过期时间（ISO 字符串） */
  expiresAt?: string;
  /** 会话来源：remote（远程服务器）/ local（本地服务器） */
  source: 'remote' | 'local';
}

/**
 * 获取当前登录用户
 *
 * 2026-XX 离线门禁改造：会话过期时只返回 null，**不再删除本地会话**——
 * 过期会话的 user 信息仍归属用户本地存储空间，删除动作只保留在
 * 显式 logout() 与远程 401 判定路径（doRefreshSessionUser / verifyRemoteToken）。
 * 在线功能语义不变：过期 token 依旧无法通过服务器校验。
 *
 * @returns 用户信息，未登录（或会话已过期）返回 null
 */
export function getCurrentUser(): UserInfo | null {
  const session = readRawSession();
  if (!session) return null;
  // 检查 token 是否过期（只判不删）
  if (session.expiresAt) {
    const expiresAt = new Date(session.expiresAt).getTime();
    if (Number.isFinite(expiresAt) && Date.now() > expiresAt) {
      return null;
    }
  }
  return session.user ?? null;
}

/** 是否已登录 */
export function isLoggedIn(): boolean {
  return getCurrentUser() !== null;
}

/** 无 token 会话的自愈只触发一次（避免每个请求都打一次日志） */
let tokenlessSessionRepairStarted = false;

/**
 * 当前会话是否缺少 token（旧版本遗留）
 *
 * 意见箱等「必须带会话 token」的接口在发请求前先问一句，
 * 缺 token 时直接给可读提示 + 触发一次会话清理，避免打出去必然 401。
 */
export function isSessionTokenMissing(): boolean {
  const session = readRawSession();
  return !!session && !(session.token || '').trim();
}

/** 获取当前会话的 token（用于 API 请求）。过期时只返回 null，不删除会话（与 getCurrentUser 同口径）。 */
export function getSessionToken(): string | null {
  const session = readRawSession();
  if (!session) return null;
  const token = session.token || null;
  if (!token) {
    /**
     * 2026-11-27：无 token 的旧会话 → 触发一次清理（见 doRefreshSessionUser），
     * 用户会被提示重新登录；否则这个窗口里所有需要 token 的接口会一直 401。
     */
    if (!tokenlessSessionRepairStarted) {
      tokenlessSessionRepairStarted = true;
      console.warn('[Auth] 本地会话缺少 token（旧版本遗留），正在清理并要求重新登录');
      void refreshSessionUser();
    }
    return null;
  }
  if (session.expiresAt) {
    const expiresAt = new Date(session.expiresAt).getTime();
    if (Number.isFinite(expiresAt) && Date.now() > expiresAt) {
      /**
       * 2026-11-27 修复「本地过期 → 接口静默 401」：
       *
       * 本地 expiresAt 只是**缓存**，服务端才是权威（/api/auth/verify 是滑动续期，
       * 服务端的会话可能还剩好几天）。旧逻辑在这里直接 return null，导致：
       *   - 页面照常进入（Layout 在线时直接用 raw.user）；
       *   - 但凡是把 token 放进请求头的接口（意见箱、产品反馈、操作日志）全部 401；
       *   - 而 refreshSessionUser 用 raw.token 去 verify 又是 200，于是永远不续期、也不踢人。
       * 现在改为**乐观返回 token**，并异步补一次 verify 把 expiresAt 续上；
       * 若 token 在服务端确实失效，接口会返回 401，由调用方/refreshSessionUser 清理会话。
       */
      void refreshSessionUser();
      return token;
    }
  }
  return token;
}

/** 获取会话来源 */
export function getSessionSource(): 'remote' | 'local' | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as UserSession;
    return session?.source ?? null;
  } catch {
    return null;
  }
}

/**
 * 远程服务器登录
 * @param username 用户名
 * @param password 密码
 * @returns 用户信息
 * @throws 登录失败时抛出 Error
 */
export async function loginRemote(username: string, password: string): Promise<UserInfo> {
  if (!username.trim() || !password.trim()) {
    throw new Error('请输入账号和密码');
  }

  const url = `${getAuthBaseUrl()}/api/auth/login`;
  let resp: Response;
  try {
    resp = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }, 15000);
  } catch {
    throw new Error('远程服务器连接失败，请检查网络或 Tailscale 是否已连接');
  }

  if (!resp.ok) {
    // 尝试解析错误响应体，获取具体错误信息
    let errData: RemoteLoginResponse | null = null;
    try { errData = await resp.json(); } catch { /* 忽略 JSON 解析失败 */ }
    if (errData) {
      const errMap: Record<string, string> = {
        invalid_credentials: '用户名或密码错误',
        username_not_found: '用户名不存在',
        account_disabled: '账号已被禁用',
      };
      throw new Error(errMap[errData.error || ''] || errData.error || `登录失败 (HTTP ${resp.status})`);
    }
    throw new Error(`服务器响应异常 (HTTP ${resp.status})`);
  }

  const data: RemoteLoginResponse = await resp.json();
  if (!data.success || !data.user || !data.token) {
    const errMap: Record<string, string> = {
      invalid_credentials: '用户名或密码错误',
      username_not_found: '用户名不存在',
      account_disabled: '账号已被禁用',
    };
    throw new Error(errMap[data.error || ''] || data.error || '登录失败');
  }

  // 持久化会话
  const session: UserSession = {
    user: data.user,
    loginAt: new Date().toISOString(),
    token: data.token,
    expiresAt: data.expires_at,
    source: 'remote',
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  // 切换本地存储到该用户的独立空间（IndexedDB 分库 + localStorage 前缀迁移）
  handleUserSessionChanged(data.user.id);
  notifyUserSessionChanged();

  return data.user;
}

/**
 * 远程服务器注册
 * @param username 用户名
 * @param password 密码
 * @param displayName 显示名
 * @returns 用户信息（注册成功后自动登录）
 */
export async function registerRemote(
  username: string,
  password: string,
  displayName?: string,
  regCode?: string,
): Promise<UserInfo> {
  if (!username.trim() || !password.trim()) {
    throw new Error('请输入账号和密码');
  }

  const url = `${getAuthBaseUrl()}/api/auth/register`;
  let resp: Response;
  try {
    resp = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username,
        password,
        display_name: displayName,
        client_id: getClientId(),
        reg_code: regCode,
      }),
    }, 15000);
  } catch {
    throw new Error('远程服务器连接失败，请检查网络或 Tailscale 是否已连接');
  }

  if (!resp.ok) {
    // 尝试解析错误响应体，获取具体错误信息（如 409 用户名已存在）
    let errData: RemoteRegisterResponse | null = null;
    try { errData = await resp.json(); } catch { /* 忽略 JSON 解析失败 */ }
    if (errData) {
      const errMap: Record<string, string> = {
        username_already_exists: '用户名已被注册，请直接登录',
        username_length_invalid: '用户名长度需 3-50 个字符',
        password_too_short: '密码至少 6 位',
        missing_reg_code: '请填写注册码',
        invalid_or_used_reg_code: '注册码无效或已被使用',
      };
      throw new Error(errMap[errData.error || ''] || errData.error || `注册失败 (HTTP ${resp.status})`);
    }
    throw new Error(`服务器响应异常 (HTTP ${resp.status})`);
  }

  const data: RemoteRegisterResponse = await resp.json();
  if (!data.success || !data.user || !data.token) {
    const errMap: Record<string, string> = {
      username_already_exists: '用户名已被注册',
      username_length_invalid: '用户名长度需 3-50 个字符',
      password_too_short: '密码至少 6 位',
      missing_reg_code: '请填写注册码',
      invalid_or_used_reg_code: '注册码无效或已被使用',
    };
    throw new Error(errMap[data.error || ''] || data.error || '注册失败');
  }

  // 注册成功后自动登录（远程服务器返回了 token）
  const session: UserSession = {
    user: data.user,
    loginAt: new Date().toISOString(),
    token: data.token,
    expiresAt: data.expires_at,
    source: 'remote',
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  handleUserSessionChanged(data.user.id);
  notifyUserSessionChanged();

  return data.user;
}

/**
 * 验证远程 token 是否有效
 * @param token 远程服务器颁发的 token
 * @returns 用户信息（验证成功）或 null（验证失败）
 */
export async function verifyRemoteToken(token: string): Promise<UserInfo | null> {
  if (!token) return null;

  const url = `${getAuthBaseUrl()}/api/auth/verify?token=${encodeURIComponent(token)}`;
  try {
    const resp = await fetchWithTimeout(url, { method: 'GET' }, 10000);
    if (!resp.ok) {
      // 401：会话确实无效（过期/被删除）→ 清除本地会话
      // 注意：仅「远程颁发」的 token 才可据此判定失效，避免误清本地会话造成强制下线
      if (resp.status === 401 && getSessionSource() !== 'local') {
        handleUserSessionChanged(null);
        localStorage.removeItem(SESSION_KEY);
        notifyUserSessionChanged();
      }
      return null;
    }
    const data: RemoteVerifyResponse = await resp.json();
    if (!data.success || !data.user) return null;

    // 持久化会话
    const session: UserSession = {
      user: data.user,
      loginAt: new Date().toISOString(),
      token,
      expiresAt: data.expires_at,
      source: 'remote',
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    handleUserSessionChanged(data.user.id);
    notifyUserSessionChanged();

    return data.user;
  } catch {
    return null;
  }
}

/** 会话刷新请求去重（多入口同时触发时只发一次） */
let sessionRefreshInFlight: Promise<UserInfo | null> | null = null;

/**
 * 刷新当前会话的用户资料与权限（管理员改角色后动态生效，无需重新登录）
 *
 * 与 verifyRemoteToken 的区别：
 *   - 自动按会话来源选择校验地址（remote → 远程认证服务器；local → 本地服务器同源认证）
 *   - 网络异常 / 服务器错误时保持现有会话与登录态，绝不因此登出
 *   - 仅当「远程会话」被服务器明确判定无效（401）时才清除会话
 *   - 统一去重，可安全地被定时器、窗口聚焦、页面可见等多处调用
 *
 * @returns 最新的用户信息（含最新 role / permissions）；会话不存在时返回 null
 */
export async function refreshSessionUser(): Promise<UserInfo | null> {
  if (sessionRefreshInFlight) return sessionRefreshInFlight;
  sessionRefreshInFlight = doRefreshSessionUser().finally(() => {
    sessionRefreshInFlight = null;
  });
  return sessionRefreshInFlight;
}

async function doRefreshSessionUser(): Promise<UserInfo | null> {
  let session: UserSession | null = null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    session = JSON.parse(raw) as UserSession;
  } catch {
    return null;
  }
  if (!session) return null;

  const token = session.token;
  const source = session.source ?? 'remote';
  /**
   * 2026-11-27：旧版本遗留的「无 token 会话」必须清理，不能再当作有效登录态。
   *
   * token 为空意味着：凡是把 token 放进请求头的接口（意见箱 / 操作日志 / 产品反馈 /
   * 管理端接口）**必然 401**，而只认 client_id 的业务接口照常可用 —— 界面看着像登录着，
   * 只有那几个模块一片红。旧逻辑在这里 `return session.user`（保持登录），
   * 于是这种半残状态可以一直存在，用户只能反复看到 401。
   *
   * 现在：直接清会话 → Layout 收到 null → 提示「登录状态已失效，请重新登录」并回登录页。
   * 代价只是重登一次，换来的是所有接口恢复正常。
   */
  if (!token) {
    console.warn('[Auth] 本地会话缺少 token（旧版本遗留），已清理，需重新登录');
    handleUserSessionChanged(null);
    localStorage.removeItem(SESSION_KEY);
    notifyUserSessionChanged();
    return null;
  }

  const base = source === 'remote' ? getAuthBaseUrl() : getServerBaseUrl();
  const url = `${base}/api/auth/verify?token=${encodeURIComponent(token)}`;

  try {
    let resp = await fetchWithTimeout(url, { method: 'GET' }, 10000);

    // 2026-11-06「偶发自动退出登录」修复：
    //   远端链路（Tailscale Funnel / 网关）在抖动时可能返回一次性的 401
    //   （连接被重置、服务端正在重启、反向代理瞬时错误）。
    //   旧逻辑「一次 401 就删会话」会把这种瞬时故障当成会话失效，用户被踢回登录页。
    //   现在先隔 1.2s 二次确认：只有连续两次 401 才认定会话真的失效。
    //   服务端 /api/auth/verify 已改为滑动续期，正常活跃用户不会再因为 72h 到期失效。
    // 2026-11-27：本地源同样要二次确认（原本只对 remote 做）。
    // 本地兜底登录（source='local'）的 token 过期后，旧逻辑既不重试也不清理，
    // 于是出现「界面像登录着、需要会话 token 的接口（意见箱等）全部 401」的僵尸登录态。
    if (resp.status === 401) {
      await new Promise((r) => setTimeout(r, 1200));
      try {
        resp = await fetchWithTimeout(url, { method: 'GET' }, 10000);
      } catch {
        // 重试时网络直接不可达 → 按「网络异常」处理，保持登录态
        return session.user ?? null;
      }
    }

    if (!resp.ok) {
      if (resp.status === 401) {
        /**
         * 连续两次 401：会话确实无效（过期 / 被删除 / 换了服务器）。
         * 2026-11-27 起 **本地源也清理**：
         *   之前只清 remote，本地兜底登录的过期 token 会一直保留在 localStorage，
         *   用户看起来「还登录着」，但凡是校验会话 token 的接口（意见箱、产品反馈等）
         *   全部 401，且永远不提示重新登录 —— 本次线上问题就是 11-06 的本地会话
         *   （11-09 已过期）撑到了 11-27。
         */
        handleUserSessionChanged(null);
        localStorage.removeItem(SESSION_KEY);
        notifyUserSessionChanged();
        return null;
      }
      // 其它错误（5xx / 网关错误）：保持当前登录态，等待下次重试
      return session.user ?? null;
    }

    const data: RemoteVerifyResponse = await resp.json();
    if (!data.success || !data.user) return session.user ?? null;

    const nextSession: UserSession = {
      user: data.user,
      loginAt: session.loginAt || new Date().toISOString(),
      token,
      expiresAt: data.expires_at || session.expiresAt,
      source,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
    // 用户 id 变化时才需要切换本地存储空间（同用户刷新是空操作）
    if (session.user?.id !== data.user.id) {
      handleUserSessionChanged(data.user.id);
    }
    notifyUserSessionChanged();

    return data.user;
  } catch {
    // 网络抖动 / 服务器不可达：保持现状，下轮重试
    return session.user ?? null;
  }
}

/**
 * 从 URL 查询参数中提取 token 并验证
 *
 * 用于远程服务器登录后重定向场景：
 *   远程服务器登录 → redirect_to: http://100.71.118.3:5173/#/excel-functions?token=xxx
 *   本地客户端加载时调用本函数 → 提取 token → 验证 → 持久化会话 → 清理 URL
 *
 * @returns 验证成功返回 UserInfo，否则返回 null
 */
export async function handleTokenFromUrl(): Promise<UserInfo | null> {
  try {
    // HashRouter 下，查询参数在 hash 之后
    // URL 格式: http://host:port/#/excel-functions?token=xxx
    const hash = window.location.hash || '';
    const queryIndex = hash.indexOf('?');
    let token: string | null = null;

    if (queryIndex >= 0) {
      const queryString = hash.slice(queryIndex + 1);
      const params = new URLSearchParams(queryString);
      token = params.get('token');
    }

    // 兼容标准查询参数（非 HashRouter 场景）
    if (!token) {
      const params = new URLSearchParams(window.location.search);
      token = params.get('token');
    }

    if (!token) return null;

    // 验证 token
    const user = await verifyRemoteToken(token);
    if (user) {
      // 清理 URL 中的 token 参数（安全考虑）
      cleanTokenFromUrl();
      return user;
    }
    return null;
  } catch {
    return null;
  }
}

/** 清理 URL 中的 token 参数 */
function cleanTokenFromUrl(): void {
  try {
    const hash = window.location.hash || '';
    const queryIndex = hash.indexOf('?');
    if (queryIndex < 0) return;

    const queryString = hash.slice(queryIndex + 1);
    const params = new URLSearchParams(queryString);
    params.delete('token');

    const remaining = params.toString();
    const newHash = remaining
      ? `${hash.slice(0, queryIndex)}?${remaining}`
      : hash.slice(0, queryIndex);

    // 使用 replaceState 避免触发路由变化
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${newHash}`);
  } catch {
    // ignore
  }
}

// ============== 本地服务器登录（兼容旧版本，作为兜底） ==============

/**
 * 本地服务器登录（兜底方案，当远程服务器不可达时使用）
 * @param username 用户名
 * @param password 密码
 * @returns 用户信息
 * @throws 登录失败时抛出 Error
 */
/**
 * 单地址登录（内部用）：成功返回原始数据，失败抛出带前缀的错误
 *   AUTH: 账号/密码问题（换地址也没用，直接结束）
 *   NETWORK: 连不上 / HTTP: 服务端异常（可以换下一个地址再试）
 */
async function loginLocalAt(
  base: string,
  username: string,
  password: string,
): Promise<{ user: UserInfo; token: string; expiresAt?: string }> {
  const url = `${base.replace(/\/+$/, '')}/api/auth/login`;
  let resp: Response;
  try {
    resp = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }, 8000);
  } catch {
    throw new Error('NETWORK:连接失败');
  }

  if (resp.status === 401) {
    throw new Error('AUTH:用户名或密码错误');
  }
  if (!resp.ok) {
    throw new Error(`HTTP:服务器响应异常（HTTP ${resp.status}）`);
  }

  const data: LocalLoginResponse = await resp.json();
  if (!data.success || !data.user) {
    throw new Error(`AUTH:${data.error || '用户名或密码错误'}`);
  }
  return { user: data.user, token: data.token || '', expiresAt: data.expires_at };
}

/**
 * 本地服务器登录（兜底方案，当远程服务器不可达时使用）
 *
 * 2026-11-27：不再只认「当前生效地址」，改为**逐台试通**：
 *   当前地址 → 本机回环 127.0.0.1:8000（客户端就装在服务器本机时）→ Tailscale 内网 IP。
 * 之前只打一个地址，一旦它超时（Tailscale 网卡抖动 / 系统代理 / DERP 中继）登录就失败，
 * 而页面里仍留着旧会话，用户以为「登录过了」，实际拿的还是作废 token（意见箱 401 的根源）。
 * 另：**未返回 token 的地址一律跳过**（本机 8000 可能是客户端内置更新服务器，登录成功但不发凭证）。
 *
 * @param username 用户名
 * @param password 密码
 * @returns 用户信息
 * @throws 登录失败时抛出 Error
 */
export async function loginLocal(username: string, password: string): Promise<UserInfo> {
  if (!username.trim() || !password.trim()) {
    throw new Error('请输入账号和密码');
  }

  /**
   * 逐条通道试登录（2026-11-27）：当前通道优先，其次是同一台服务器的其它入口
   * （Tailscale 直连 ↔ 公网 Funnel）。127.0.0.1:8000 已移除：
   * 那可能是客户端自带的更新服务器（登录成功但不发 token）。
   */
  const candidates = Array.from(new Set([
    getServerBaseUrl(),
    ...getServerRouteCandidates(),
  ].map((b) => b.replace(/\/+$/, ''))));

  let lastError: Error | null = null;
  let lastBase = candidates[0];
  for (const base of candidates) {
    lastBase = base;
    let result: { user: UserInfo; token: string; expiresAt?: string };
    try {
      result = await loginLocalAt(base, username, password);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // 账号密码问题：换地址也没用，直接把可读文案抛给用户
      if (msg.startsWith('AUTH:')) throw new Error(msg.slice(5));
      lastError = new Error(msg.replace(/^(NETWORK|HTTP):/, ''));
      continue;
    }

    /**
     * 2026-11-27：**没有 token 的「登录成功」不算成功**。
     *
     * 客户端自带的更新服务器（本机 8000 端口 / SQLite）也会返回
     * `{ success: true, user }`，但根本不颁发会话 token。用它登录会留下
     * 「界面显示已登录、意见箱/产品反馈等需要 token 的接口全部 401」的半残状态，
     * 用户只能反复看到「登录状态已失效」。这里直接跳过该地址，继续试下一台。
     */
    if (!result.token) {
      lastError = new Error(`该地址未返回登录凭证（${base}），已跳过`);
      continue;
    }

    // 登录成功：把「试通的那台」设为生效地址，后续请求才打得到
    try { setActiveServerBase(base); } catch { /* ignore */ }

    const data = { user: result.user, token: result.token, expires_at: result.expiresAt };

  // 持久化会话
  // 注意：app-server 与远程使用同一套认证接口，登录成功同样返回 token，
  // 因此本地兜底登录也必须保存真实 token；旧实现用 String(user.id) 伪造 token，
  // 会被后续会话校验判定为无效（401）而强制下线。无 token 时留空，绝不伪造。
  const session: UserSession = {
    user: data.user,
    loginAt: new Date().toISOString(),
    token: data.token || '',
    expiresAt: data.expires_at,
    source: 'local',
  };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    handleUserSessionChanged(data.user.id);
    notifyUserSessionChanged();

    return data.user;
  }

  throw lastError ?? new Error(`本地服务器连接失败（${lastBase}），请检查服务器是否启动`);
}

/**
 * 统一登录入口（优先远程，兜底本地）
 *
 * 优先尝试远程服务器登录（用户账户集中在远程服务器）；
 * 远程不可达时，回退到本地服务器登录（仅 Electrom 环境下可用）。
 */
export async function login(username: string, password: string): Promise<UserInfo> {
  try {
    return await loginRemote(username, password);
  } catch (remoteErr) {
    // 远程登录失败的错误信息
    const remoteMsg = remoteErr instanceof Error ? remoteErr.message : '远程登录失败';

    // 如果是网络错误（非业务错误），尝试本地兜底
    if (remoteMsg.includes('连接失败') || remoteMsg.includes('网络')) {
      try {
        const user = await loginLocal(username, password);
        return user;
      } catch (localErr) {
        // 本地也失败：优先抛本地错误（含具体地址与原因，比「远程连接失败」更有用）
        throw localErr instanceof Error ? localErr : remoteErr;
      }
    }
    throw remoteErr;
  }
}

/**
 * 统一注册入口（优先远程）
 * @param regCode 6 位数字注册码（与网页端注册逻辑一致，服务器校验 registration_codes 表）
 */
export async function register(
  username: string,
  password: string,
  displayName?: string,
  regCode?: string,
): Promise<UserInfo> {
  // 远程注册（注册成功后会自动登录并返回 token）
  return registerRemote(username, password, displayName, regCode);
}

/** 退出登录 */
export function logout(): void {
  // 异步通知远程服务器登出（不等待结果）
  const token = getSessionToken();
  if (token && getSessionSource() === 'remote') {
    fetch(`${getAuthBaseUrl()}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    }).catch(() => {});
  }
  // 登出：先把全局残留 key 收尾，再切回游客存储空间
  handleUserSessionChanged(null);
  localStorage.removeItem(SESSION_KEY);
  notifyUserSessionChanged();
}

/** 获取当前用户 ID（未登录返回 null） */
export function getCurrentUserId(): number | null {
  return getCurrentUser()?.id ?? null;
}

/** 获取当前用户名（未登录返回 'anonymous'） */
export function getCurrentUsername(): string {
  return getCurrentUser()?.username ?? 'anonymous';
}

/** 获取当前用户显示名（未登录返回空字符串） */
export function getCurrentDisplayName(): string {
  return getCurrentUser()?.display_name ?? '';
}
