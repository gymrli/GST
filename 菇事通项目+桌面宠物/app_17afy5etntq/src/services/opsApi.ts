/**
 * 程序运维 / 全量备份 共用接口（2026-12-20 新增）
 * ------------------------------------------------------------------
 * - GET /api/ops/users：获取全部用户列表（仅【程序运维】与【李远灿】可用）
 * - GET /api/data/latest?user_id=N：获取指定用户各数据项的最新快照
 */

import { getAuthBaseUrl, getSessionToken, refreshSessionUser } from './authService';
import { getServerBaseUrl, fetchWithTimeout } from './serverApi';
import { withAppKeyHeaders } from './appKey';

export interface OpsUserItem {
  id: number;
  username: string;
  displayName: string;
  role: string;
}

interface OpsUsersResponse {
  success?: boolean;
  users?: Array<{ id: number; username?: string; display_name?: string; role?: string }>;
  message?: string;
  error?: string;
}

function opsUsersUrl(): string {
  return `${getAuthBaseUrl()}/api/ops/users`;
}

function requestOpsUsers(token: string): Promise<Response> {
  const url = opsUsersUrl();
  return fetch(url, {
    method: 'GET',
    headers: withAppKeyHeaders(url, { 'x-session-token': token }),
  });
}

/** 获取全部用户列表（单选项：显示名 / 登录名） */
export async function fetchOpsUsers(): Promise<OpsUserItem[]> {
  const token = getSessionToken();
  if (!token) {
    void refreshSessionUser();
    throw new Error('登录状态不完整，请退出登录后重新登录再试');
  }

  let resp = await requestOpsUsers(token);
  if (resp.status === 401) {
    const user = await refreshSessionUser();
    const retryToken = getSessionToken();
    if (user && retryToken) {
      resp = await requestOpsUsers(retryToken);
    }
  }

  const json = (await resp.json().catch(() => null)) as OpsUsersResponse | null;
  if (!resp.ok || !json?.success) {
    if (resp.status === 401) throw new Error('登录状态已失效，请退出登录后重新登录再试');
    if (resp.status === 403) throw new Error('当前账号无获取用户列表的权限');
    throw new Error(json?.message || json?.error || `获取用户列表失败（HTTP ${resp.status}）`);
  }

  return (json.users || [])
    .filter((u) => u && typeof u.id === 'number')
    .map((u) => ({
      id: u.id as number,
      username: String(u.username ?? ''),
      displayName: String(u.display_name ?? u.username ?? `用户${u.id}`),
      role: String(u.role ?? ''),
    }));
}

export interface SnapshotRecord {
  data_type: string;
  upload_time?: string;
  payload: unknown;
}

/** 获取指定用户各数据项最新快照（供只读查看 / 全量备份共用） */
export async function fetchUserLatestSnapshot(userId: number): Promise<SnapshotRecord[]> {
  const url = `${getServerBaseUrl()}/api/data/latest?user_id=${encodeURIComponent(String(userId))}`;
  const resp = await fetchWithTimeout(url, { method: 'GET', headers: withAppKeyHeaders(url) }, 60000);
  if (!resp.ok) {
    throw new Error(`获取用户数据失败（HTTP ${resp.status}）`);
  }
  const json = await resp.json().catch(() => null) as
    | { success?: boolean; data?: Array<{ data_type?: string; upload_time?: string; payload?: unknown }> }
    | null;
  if (!json?.success || !Array.isArray(json.data)) {
    throw new Error('服务器返回的数据格式异常');
  }
  return json.data
    .filter((r) => r && typeof r.data_type === 'string' && r.data_type.length > 0)
    .map((r) => ({
      data_type: r.data_type as string,
      upload_time: r.upload_time ? String(r.upload_time) : '',
      payload: r.payload,
    }));
}
