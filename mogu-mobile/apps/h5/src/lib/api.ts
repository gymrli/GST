import Taro from '@tarojs/taro';

const DEV = process.env.NODE_ENV === 'development';
export const API_BASE = DEV ? 'http://127.0.0.1:3100/api' : '/mapi';

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface Opts {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: any;
  token?: string | null;
}

export async function request<T>(path: string, opts: Opts = {}): Promise<T> {
  let res: any;
  try {
    res = await Taro.request({
      url: API_BASE + path,
      method: (opts.method || 'GET') as any,
      data: opts.body,
      header: {
        'Content-Type': 'application/json',
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      // 30 秒（2026-11-24 由 15 秒上调）：服务端冷启动重建索引实测 20-29 秒，
      // 15 秒会让首次读取「读到一半断开」。服务端已加启动预热，此处留余量。
      timeout: 30000,
    });
  } catch (e: any) {
    throw new ApiError('NETWORK', '无法连接服务器，请稍后重试');
  }

  const json = res.data;
  if (!json || json.success !== true) {
    throw new ApiError(json?.code || `HTTP_${res.statusCode}`, json?.message || '请求失败');
  }
  return json.data as T;
}

export const api = {
  checkIdCard: (department: string, idCard: string) =>
    request<any>('/auth/check-idcard', { method: 'POST', body: { department, idCard } }),

  register: (body: any) => request<any>('/auth/register', { method: 'POST', body }),

  login: (body: any) => request<any>('/auth/login', { method: 'POST', body }),

  me: (token: string) => request<any>('/me', { token }),

  changePassword: (token: string, body: any) =>
    request<any>('/me/password', { method: 'PATCH', token, body }),

  overview: (token: string) => request<any>('/overview', { token }),

  attendance: (token: string, month: string) => request<any>(`/attendance?month=${month}`, { token }),

  piecework: (token: string, month: string) => request<any>(`/piecework?month=${month}`, { token }),

  deductions: (token: string, month: string) => request<any>(`/deductions?month=${month}`, { token }),

  overtime: (token: string, month: string) => request<any>(`/overtime?month=${month}`, { token }),
};

/* ==================================================================
 * 管理端接口（admin）
 * ------------------------------------------------------------------
 * 公开：candidates / login
 * 需管理员 token：employees 及下钻的三个只读接口
 * 返回结构与员工端同名接口**完全一致**，渲染层复用同一批组件。
 *
 * 注意：管理员**不另设密码**，登录校验的是主系统后台（电脑网页端）
 * 已有的账号密码，因此没有「设置初始密码」这一步。
 * ================================================================== */

export interface AdminCandidate {
  employeeId: string;
  name: string;
  position: string;
  phoneMasked: string;
  /** 后台登录名（主系统用户账号，通常与姓名相同） */
  accountName: string;
  /** 后台角色名称，如「鹿茸菇生产文员」 */
  roleLabel: string;
}

export interface AdminEmployee {
  employeeId: string;
  name: string;
  department: string;
  position: string;
  phoneMasked: string;
}

const adminEmpPath = (empId: string) => `/admin/employees/${encodeURIComponent(empId)}`;

export const adminApi = {
  /** 姓名联想：只返回「在职 + 管理岗 + 后台已开通账号」的人 */
  candidates: (q: string) => request<AdminCandidate[]>(`/admin/candidates?q=${encodeURIComponent(q)}`),

  /** 管理员登录（复用后台账号密码，不绑设备，请求体不带 deviceId） */
  login: (employeeId: string, password: string) =>
    request<{ token: string; user: any }>('/admin/login', { method: 'POST', body: { employeeId, password } }),

  /** 在职人员列表；q 为空返回全部（124 人） */
  employees: (token: string, q = '') =>
    request<AdminEmployee[]>(`/admin/employees${q ? `?q=${encodeURIComponent(q)}` : ''}`, { token }),

  overview: (token: string, empId: string, month?: string) =>
    request<any>(`${adminEmpPath(empId)}/overview${month ? `?month=${month}` : ''}`, { token }),

  attendance: (token: string, empId: string, month?: string) =>
    request<any>(`${adminEmpPath(empId)}/attendance${month ? `?month=${month}` : ''}`, { token }),

  piecework: (token: string, empId: string, month?: string) =>
    request<any>(`${adminEmpPath(empId)}/piecework${month ? `?month=${month}` : ''}`, { token }),

  deductions: (token: string, empId: string, month?: string) =>
    request<any>(`${adminEmpPath(empId)}/deductions${month ? `?month=${month}` : ''}`, { token }),

  overtime: (token: string, empId: string, month?: string) =>
    request<any>(`${adminEmpPath(empId)}/overtime${month ? `?month=${month}` : ''}`, { token }),
};

/* ---------- 错误码兜底文案（后端 message 优先） ---------- */
const FRIENDLY: Record<string, string> = {
  EMPLOYEE_NOT_ACTIVE: '该员工不在职，管理员只能查询在职人员',
  EMPLOYEE_RESIGNED: '该员工已离职，不能注册或登录',
  FORBIDDEN: '当前账号没有管理员权限',
  UNAUTHORIZED: '登录已失效，请重新登录',
  NOT_ADMIN: '该账号不是管理员',
  ADMIN_ACCOUNT_NOT_FOUND: '该管理员在后台尚未开通账号',
  ADMIN_BAD_CREDENTIALS: '后台账号密码不正确',
  BAD_CREDENTIALS: '密码不正确',
  RATE_LIMITED: '操作过于频繁，请稍后再试',
};

/**
 * 后端 message 原样优先，缺 message 时才用本地码表兜底，
 * 避免前后端文案不一致（尤其是 ADMIN_* 系列）。
 */
export function friendlyError(e: any, fallback = '操作失败'): string {
  if (!e) return fallback;
  const msg = String(e.message || '').trim();
  if (msg && msg !== '请求失败') return msg;
  const code = String(e.code || '');
  return FRIENDLY[code] || msg || fallback;
}

/** token 失效类错误：需要清理登录态并回登录页 */
export function isSessionDead(e: any): boolean {
  const code = String(e?.code || '');
  return code === 'UNAUTHORIZED' || code === 'EMPLOYEE_RESIGNED';
}
