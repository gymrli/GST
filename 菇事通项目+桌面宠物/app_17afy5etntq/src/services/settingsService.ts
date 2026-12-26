/**
 * 设置模块接口（2026-12-07）
 *   - 修改密码
 *   - 个人资料（当前手机号 / 所属部门）
 *   - 手机号变更申请 / 审批 / 回滚
 *
 * 后端实现：app-server/routes/auth.js 的 /api/auth/* 设置接口。
 */

import { getAuthBaseUrl, getSessionToken } from './authService';
import { fetchWithTimeout } from './serverApi';

const REQUEST_TIMEOUT = 15000;

const ERROR_TEXT: Record<string, string> = {
  missing_password: '请输入当前密码和新密码',
  password_too_short: '新密码至少 6 位',
  same_password: '新密码不能与当前密码相同',
  invalid_old_password: '当前密码不正确',
  user_not_found: '账号不存在',
  invalid_phone: '请输入正确的 11 位手机号',
  phone_unchanged: '新手机号与当前手机号相同',
  department_unresolved: '未识别到所属部门，请联系管理员维护人员档案',
  target_clerk_missing: '未找到对应部门的生产文员账号',
  pending_exists: '已有待审批的手机号变更，请等待审批完成',
  forbidden: '无审批权限',
  request_not_found: '申请记录不存在',
  not_pending: '该申请已处理',
  self_approval_forbidden: '不能审批自己的申请',
  sp_phone_change_not_supported: '双孢菇生产部的手机号变更暂不支持，请联系管理员',
  target_snapshot_missing: '目标生产文员尚未上传员工数据，暂时无法写回',
  target_snapshot_invalid: '目标生产文员的员工数据格式异常',
  employee_not_found: '目标生产文员数据中未找到该员工',
  not_approved: '该申请不是已通过状态，无法回滚',
  backup_missing: '未找到可回滚的备份',
  invalid_action: '无效的审批操作',
  db_unavailable: '数据库暂不可用',
};

function errorText(code: string | undefined, fallback: string): string {
  if (!code) return fallback;
  return ERROR_TEXT[code] || code;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getSessionToken();
  if (!token) throw new Error('登录状态已失效，请重新登录');

  let resp: Response;
  try {
    resp = await fetchWithTimeout(
      `${getAuthBaseUrl()}${path}`,
      {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          'x-session-token': token,
          ...(init?.headers || {}),
        },
      },
      REQUEST_TIMEOUT,
    );
  } catch {
    throw new Error('服务器连接失败，请检查网络');
  }

  let data: unknown = null;
  try { data = await resp.json(); } catch { /* ignore */ }
  const body = (data || {}) as { success?: boolean; error?: string; detail?: string };

  if (!resp.ok || body.success === false) {
    throw new Error(errorText(body.error, body.detail || `请求失败（HTTP ${resp.status}）`));
  }
  return data as T;
}

export interface SettingsProfile {
  success: boolean;
  phone: string | null;
  department: string | null;
  employee_id: string | null;
  employee_name: string | null;
  target_role: string | null;
}

export type PhoneChangeStatus = 'pending' | 'approved' | 'rejected' | 'rolled_back';

export interface PhoneChangeRequest {
  id: number;
  user_id: number;
  username: string;
  display_name: string | null;
  employee_name: string | null;
  department: string | null;
  old_phone: string | null;
  new_phone: string;
  target_role: string;
  target_data_type?: string | null;
  status: PhoneChangeStatus;
  reject_reason: string | null;
  reviewer_name: string | null;
  requested_at: string;
  reviewed_at: string | null;
  applied_client_data_id?: number | null;
}

export interface PhoneChangeListResult {
  success: boolean;
  list: PhoneChangeRequest[];
}

export async function changePassword(oldPassword: string, newPassword: string): Promise<void> {
  await requestJson<{ success: boolean }>('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
  });
}

export async function fetchSettingsProfile(): Promise<SettingsProfile> {
  return requestJson<SettingsProfile>('/api/auth/profile', { method: 'GET' });
}

export async function submitPhoneChange(newPhone: string): Promise<{ id: number; status: PhoneChangeStatus }> {
  return requestJson<{ success: boolean; id: number; status: PhoneChangeStatus }>('/api/auth/phone-change/request', {
    method: 'POST',
    body: JSON.stringify({ new_phone: newPhone }),
  });
}

export async function fetchMyPhoneChange(): Promise<PhoneChangeRequest | null> {
  const res = await requestJson<PhoneChangeListResult>('/api/auth/phone-change/my', { method: 'GET' });
  return res.list?.[0] || null;
}

export async function fetchPhoneChangeRequests(status: 'pending' | 'all' = 'pending'): Promise<PhoneChangeRequest[]> {
  const res = await requestJson<PhoneChangeListResult>(
    `/api/auth/phone-change/requests?status=${encodeURIComponent(status)}`,
    { method: 'GET' },
  );
  return res.list || [];
}

export async function reviewPhoneChange(
  id: number,
  action: 'approve' | 'reject',
  reason?: string,
): Promise<void> {
  await requestJson<{ success: boolean }>(`/api/auth/phone-change/${id}/review`, {
    method: 'POST',
    body: JSON.stringify({ action, reason }),
  });
}

export async function rollbackPhoneChange(id: number): Promise<void> {
  await requestJson<{ success: boolean }>(`/api/auth/phone-change/${id}/rollback`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

/** 发送系统通知：桌面端走 Electron 主进程，网页端回退浏览器通知 */
export async function sendSystemNotification(title: string, body: string): Promise<boolean> {
  const api = (window as any).electronAPI;
  if (api?.notify) {
    try {
      const res = await api.notify({ title, body });
      return res?.success === true;
    } catch {
      return false;
    }
  }
  if (typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') {
      new Notification(title, { body });
      return true;
    }
    if (Notification.permission !== 'denied') {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        new Notification(title, { body });
        return true;
      }
    }
  }
  return false;
}
