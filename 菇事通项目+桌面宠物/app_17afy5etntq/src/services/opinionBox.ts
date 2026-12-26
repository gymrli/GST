/**
 * 意见箱服务（2026-11-26 新增）
 * ------------------------------------------------------------------
 * 对接电脑端后端 /api/opinion/*（D:\app-server\routes\opinion.js）。
 * 文员端（lr_clerk / admin / sub_admin / programmer）查阅三端（手机/桌面/网页）
 * 投递的投诉建议，可标记状态、填写处理备注、查看图片/文件附件。
 */

import { getAuthBaseUrl, getSessionToken, refreshSessionUser } from './authService';

export type OpinionSource = 'mobile' | 'desktop' | 'web';
export type OpinionStatus = 'new' | 'read' | 'processing' | 'closed';

export interface OpinionAttachment {
  name: string;
  original?: string;
  size?: number;
}

export interface OpinionMessage {
  id: number;
  source: OpinionSource;
  name: string;
  empId: string;
  dept: string;
  position: string;
  anonymous: boolean;
  content: string;
  images: OpinionAttachment[];
  files: OpinionAttachment[];
  contact: string;
  status: OpinionStatus;
  handledBy: string;
  handledAt: string | null;
  handleNote: string;
  createdAt: string;
}

export interface OpinionListResult {
  list: OpinionMessage[];
  total: number;
  page: number;
  pageSize: number;
}

export interface OpinionStats {
  new: number;
  read: number;
  processing: number;
  closed: number;
  total: number;
}

const SOURCE_LABEL: Record<OpinionSource, string> = {
  mobile: '手机端',
  desktop: '客户端',
  web: '网页端',
};

const STATUS_LABEL: Record<OpinionStatus, string> = {
  new: '待处理',
  read: '已查看',
  processing: '处理中',
  closed: '已办结',
};

export { SOURCE_LABEL, STATUS_LABEL };

/** 附件访问 URL（后端 /api/opinion/attachment/:name） */
export function attachmentUrl(name: string): string {
  return `${getAuthBaseUrl()}/api/opinion/attachment/${encodeURIComponent(name)}`;
}

/**
 * 单次请求（2026-11-27 抽出，供 401 重试复用）
 *
 * 意见箱是少数**必须带会话 token**的接口（其余业务接口只认 client_id），
 * 本地会话一旦在服务端失效（token 被清理 / 旧版未保存真实 token），
 * 这里就会直接 401，而页面上只会看到一张空白表 + 控制台报错。
 */
function postOpinion(path: string, options: RequestInit, token: string | null): Promise<Response> {
  return fetch(`${getAuthBaseUrl()}/api/opinion${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { 'x-session-token': token } : {}),
      ...(options.headers || {}),
    },
  });
}

async function fetchOpinion<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getSessionToken();

  /**
   * 2026-11-27：本地没有 token（旧版本遗留的无凭证会话）时**不要发请求**。
   * 发出去必然是 401，控制台一片红、页面空白，用户完全看不出该做什么。
   * 这里直接给出可执行提示，并触发一次会话清理（重登后 token 就有了）。
   */
  if (!token) {
    console.warn('[Opinion] 本地会话无 token，跳过请求并清理会话');
    void refreshSessionUser();
    throw new Error('登录状态不完整（本机缓存的是旧版登录信息），请退出登录后重新登录再试');
  }

  let resp = await postOpinion(path, options, token);

  /**
   * 401 自愈（2026-11-27）：先让 authService 用当前 token 走一次 /api/auth/verify
   *  - token 仍然有效 → 服务端会把会话滑动续期，重试即可成功；
   *  - token 已失效 → refreshSessionUser() 内部会清理会话并返回 null，转成可读提示。
   */
  if (resp.status === 401) {
    // 诊断用：打印 token 指纹（前 6 位 + 长度），便于与服务端 user_sessions 表比对
    console.warn(
      `[Opinion] 401 Unauthorized（本地 token ${
        token ? `${token.slice(0, 6)}… 长度 ${token.length}` : '缺失'
      }），尝试刷新会话后重试`,
    );
    const user = await refreshSessionUser();
    const retryToken = getSessionToken();
    if (user && retryToken) {
      resp = await postOpinion(path, options, retryToken);
    }
  }

  const json = await resp.json().catch(() => null);
  if (!resp.ok) {
    if (resp.status === 401) {
      throw new Error('登录状态已失效，请退出登录后重新登录再试');
    }
    if (resp.status === 403) {
      throw new Error('当前账号无意见箱查阅权限');
    }
    throw new Error((json as any)?.message || (json as any)?.error || `请求失败（HTTP ${resp.status}）`);
  }
  return json as T;
}

export const opinionApi = {
  list: (params: { status?: OpinionStatus | ''; source?: OpinionSource | ''; keyword?: string; page?: number; pageSize?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.status) q.set('status', params.status);
    if (params.source) q.set('source', params.source);
    if (params.keyword) q.set('keyword', params.keyword);
    q.set('page', String(params.page ?? 1));
    q.set('pageSize', String(params.pageSize ?? 20));
    return fetchOpinion<OpinionListResult>(`/admin/list?${q.toString()}`);
  },

  stats: () => fetchOpinion<{ stats: OpinionStats }>('/admin/stats'),

  detail: (id: number) => fetchOpinion<OpinionMessage>(`/admin/${id}`),

  updateStatus: (id: number, status: OpinionStatus) =>
    fetchOpinion<{ success: boolean }>(`/admin/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  reply: (id: number, note: string, status?: OpinionStatus) =>
    fetchOpinion<{ success: boolean }>(`/admin/${id}/reply`, {
      method: 'POST',
      body: JSON.stringify({ note, status }),
    }),
};
