/**
 * 企业通知 · 公告管理（2026-12-08 新增，2026-12-08 改为服务端真源）
 * ------------------------------------------------------------------
 * 需求：《交互升级提示此.docx》2026-12-08 优化项
 *   「通知管理：能够处理员工信息变更申请、编辑发布公告内容」
 *   「公告手机端、小程序接收页：顶部条幅接收」
 *
 * 存储：后端 `company_notices` 表（D:\app-server\routes\notices.js），
 * 手机网页端与微信小程序通过公开接口 `GET /api/notices/active` 拉取已发布公告。
 * 原先的 localStorage（`company_notices`）已废弃，仅保留 key 的备份注册以兼容旧数据。
 */

import { getAuthBaseUrl, getSessionToken, refreshSessionUser } from './authService';

export type CompanyNoticeStatus = 'draft' | 'published';

export interface ICompanyNotice {
  id: string;
  title: string;
  content: string;
  status: CompanyNoticeStatus;
  /** 最后编辑人（登录名 / 显示名） */
  author: string;
  createdAt: string;
  updatedAt: string;
  /** 发布时间（未发布为空串） */
  publishedAt: string;
}

interface NoticeListResponse {
  list: ICompanyNotice[];
}

interface NoticeSaveResponse {
  success: boolean;
  notice: ICompanyNotice;
}

function noticeUrl(path: string): string {
  return `${getAuthBaseUrl()}/api/notices${path}`;
}

function requestNotice(path: string, options: RequestInit, token: string): Promise<Response> {
  return fetch(noticeUrl(path), {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      'x-session-token': token,
      ...(options.headers || {}),
    },
  });
}

/** 带会话的请求（401 时刷新会话重试一次） */
async function fetchNotice<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getSessionToken();
  if (!token) {
    void refreshSessionUser();
    throw new Error('登录状态不完整，请退出登录后重新登录再试');
  }

  let resp = await requestNotice(path, options, token);
  if (resp.status === 401) {
    const user = await refreshSessionUser();
    const retryToken = getSessionToken();
    if (user && retryToken) {
      resp = await requestNotice(path, options, retryToken);
    }
  }

  const json = await resp.json().catch(() => null);
  if (!resp.ok) {
    if (resp.status === 401) throw new Error('登录状态已失效，请退出登录后重新登录再试');
    if (resp.status === 403) throw new Error('当前账号无公告管理权限');
    throw new Error((json as any)?.message || (json as any)?.error || `请求失败（HTTP ${resp.status}）`);
  }
  return json as T;
}

export const noticeApi = {
  /** 管理列表（含草稿） */
  async list(): Promise<ICompanyNotice[]> {
    const data = await fetchNotice<NoticeListResponse>('/admin/list');
    return data.list || [];
  },

  /** 新建或更新（id 为空串表示新建） */
  async save(input: {
    id?: string;
    title: string;
    content: string;
    status?: CompanyNoticeStatus;
  }): Promise<ICompanyNotice> {
    const data = await fetchNotice<NoticeSaveResponse>('/admin/save', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return data.notice;
  },

  /** 发布 */
  async publish(id: string): Promise<ICompanyNotice> {
    const data = await fetchNotice<NoticeSaveResponse>(`/admin/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
    });
    return data.notice;
  },

  /** 下线（回到草稿） */
  async unpublish(id: string): Promise<ICompanyNotice> {
    const data = await fetchNotice<NoticeSaveResponse>(`/admin/${encodeURIComponent(id)}/unpublish`, {
      method: 'POST',
    });
    return data.notice;
  },

  /** 删除 */
  remove(id: string): Promise<{ success: boolean; id: string }> {
    return fetchNotice(`/admin/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },
};

/**
 * 公开拉取已发布公告（免登录）。
 * 桌面端只读角色 / 手机网页端 / 微信小程序共用同一接口。
 */
export async function fetchActiveNotices(): Promise<ICompanyNotice[]> {
  const resp = await fetch(`${getAuthBaseUrl()}/api/notices/active`);
  const json = await resp.json().catch(() => null);
  if (!resp.ok) {
    throw new Error((json as any)?.error || `请求失败（HTTP ${resp.status}）`);
  }
  return Array.isArray((json as any)?.list) ? (json as any).list : [];
}

