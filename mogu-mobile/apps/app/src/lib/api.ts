import { API_BASE, API_BASE_CANDIDATES } from './config';
import type { ViewSettings } from './viewSettings';

export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'ApiError';
  }
}

interface ReqOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
  timeoutMs?: number;
}

/** 当前生效的 API 基址（首次请求时探测确定，后续复用） */
let activeBase = API_BASE;
let baseResolved = false;

/** 探测某个候选基址是否可用（打 /health，1.5 秒超时） */
async function probeBase(base: string, timeoutMs = 1500): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/health`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 选定 API 基址（2026-12-02 去掉写死的内网 IP）
 *
 * 原生端统一走公网 api 子域：https://api.liyuancan.cn/mapi
 * 逐个探测候选，取第一个可用的；都不通时沿用默认值，让正常请求去暴露具体错误。
 * 将来增加备用入口时，只需在 config.ts 的 API_BASE_CANDIDATES 追加即可。
 */
async function ensureBase(): Promise<string> {
  if (baseResolved) return activeBase;
  baseResolved = true;
  if (API_BASE_CANDIDATES.length > 1) {
    for (const base of API_BASE_CANDIDATES) {
      if (await probeBase(base)) {
        activeBase = base;
        return activeBase;
      }
    }
  }
  return activeBase;
}

/**
 * 默认超时 30 秒（2026-11-24 由 15 秒上调）。
 * 服务端冷启动重建索引（9.7MB 考勤 / 7.9 万条）实测 20-29 秒，
 * 15 秒会导致「第一次读取读到一半就断开」。服务端已加启动预热，
 * 这里再留一段余量，避免重启瞬间的请求被误杀。
 */
export async function request<T>(path: string, options: ReqOptions = {}): Promise<T> {
  const { method = 'GET', body, token, timeoutMs = 30000 } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const init: RequestInit = {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    };

    // 2026-12-31：线上存在间歇性 TLS 握手被重置（抓包实证：手机连上、服务器回证书后连接被 RST；
    // 同一分钟再试就能成功）。单次成功率不高 → 网络错误时换候选 + 退避重试，最多 6 次。
    const ATTEMPTS = 6;
    let base = await ensureBase();
    let res: Response | undefined;
    let lastErr: any;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      try {
        res = await fetch(`${base}${path}`, init);
        break;
      } catch (netErr: any) {
        if (netErr?.name === 'AbortError') throw netErr;
        lastErr = netErr;
        // 换候选（主域 <-> api 子域 轮换），并更新当前基址
        const alt = API_BASE_CANDIDATES.find((b) => b !== base);
        if (alt) {
          base = alt;
          activeBase = alt;
          baseResolved = true;
        }
        // 退避 200ms → 400 → 600 → 800 → 1000
        if (attempt < ATTEMPTS - 1) {
          await new Promise((r) => setTimeout(r, Math.min(200 * (attempt + 1), 1000)));
        }
      }
    }
    if (!res) throw lastErr;

    let json: any = null;
    try {
      json = await res.json();
    } catch {
      throw new ApiError('BAD_RESPONSE', `服务返回异常（HTTP ${res.status}）`);
    }

    if (!json || json.success !== true) {
      throw new ApiError(json?.code || `HTTP_${res.status}`, json?.message || '请求失败');
    }
    return json.data as T;
  } catch (e: any) {
    if (e instanceof ApiError) throw e;
    if (e?.name === 'AbortError') throw new ApiError('TIMEOUT', '网络超时，请检查网络后重试');
    throw new ApiError('NETWORK', '无法连接服务器，请稍后重试');
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- 绩效扣除 / 额外加班（2026-12-18 新增，员工端与管理端返回结构一致） ---------- */
export interface DeductionEntry {
  date: string;
  amount: number;
  reason?: string;
}

export interface Deductions {
  month: string;
  snapshotAt: string | null;
  total: number;
  entries: DeductionEntry[];
}

export interface OvertimeDay {
  date: string;
  hours: number;
  /** 非计件计时录入的备注（计件人员才有） */
  note?: string;
}

export interface Overtime {
  month: string;
  /** 工资核算方式：piece=计件 / monthly=包月 / mixed=混合 / ''=未设置 */
  mode: 'piece' | 'monthly' | 'mixed' | '';
  /** 数据来源：nonPieceTimed=非计件计时录入 / attendance=智能考勤 */
  source: 'nonPieceTimed' | 'attendance';
  snapshotAt: string | null;
  totalHours: number;
  days: OvertimeDay[];
}

/* ---------- 员工本人工资条（2026-12-24 新增，读取文员下发的工资条） ---------- */
export interface PayslipLine {
  label: string;
  value: string;
  group?: string;
}

export interface PayslipMonth {
  month: string;
  title: string;
  publishedAt: string;
}

export interface PayslipDetail {
  month: string;
  title: string;
  publishedAt: string;
  name: string;
  empNo: string;
  department: string;
  position: string;
  columns: { label: string; group?: string }[];
  items: PayslipLine[];
  total: string;
}

export interface MyPayslip {
  months: PayslipMonth[];
  current: PayslipDetail | null;
  /** ''=正常；not_published=该月未下发；not_found=该月不含本人 */
  reason: string;
}

export const api = {
  /** 本人工资条（文员下发月份；2026-12-24 新增） */
  myPayslip: (token: string, month?: string) =>
    request<MyPayslip>(`/payslip/my${month ? `?month=${encodeURIComponent(month)}` : ''}`, { token }),

  checkIdCard: (department: string, idCard: string) =>
    request<any>('/auth/check-idcard', { method: 'POST', body: { department, idCard } }),

  register: (payload: {
    department: string;
    idCard: string;
    password: string;
    confirmPassword: string;
    deviceId: string;
    platform?: string;
    deviceModel?: string;
  }) => request<{ token: string; user: any }>('/auth/register', { method: 'POST', body: payload }),

  login: (payload: {
    idCard: string;
    password: string;
    deviceId: string;
    platform?: string;
    deviceModel?: string;
  }) => request<{ token: string; user: any }>('/auth/login', { method: 'POST', body: payload }),

  me: (token: string, month?: string) =>
    request<any>(`/me${month ? `?month=${month}` : ''}`, { token }),

  changePassword: (token: string, oldPassword: string, newPassword: string, confirmPassword: string) =>
    request<{ changed: boolean }>('/me/password', {
      method: 'PATCH',
      token,
      body: { oldPassword, newPassword, confirmPassword },
    }),

  /** 修改本人手机号：需当前密码二次确认，后端落库 mobile_users.phone */
  updatePhone: (token: string, password: string, phone: string) =>
    request<{ phone: string; phoneMasked: string; changed: boolean }>('/me/phone', {
      method: 'PATCH',
      token,
      body: { password, phone },
    }),

  overview: (token: string, month?: string) =>
    request<any>(`/overview${month ? `?month=${month}` : ''}`, { token }),

  attendance: (token: string, month?: string) =>
    request<any>(`/attendance${month ? `?month=${month}` : ''}`, { token }),

  piecework: (token: string, month?: string) =>
    request<any>(`/piecework${month ? `?month=${month}` : ''}`, { token }),

  /** 本人绩效扣除明细（2026-12-18 新增） */
  deductions: (token: string, month?: string) =>
    request<Deductions>(`/deductions${month ? `?month=${month}` : ''}`, { token }),

  /** 本人额外加班明细（2026-12-18 新增） */
  overtime: (token: string, month?: string) =>
    request<Overtime>(`/overtime${month ? `?month=${month}` : ''}`, { token }),
};

/* ==================================================================
 * 管理端接口（admin）
 * ------------------------------------------------------------------
 * 公开：candidates / login
 * 需管理员 token：employees 及下钻的三个只读接口
 * 返回结构与员工端同名接口**完全一致**，可复用同一套渲染组件。
 *
 * 注意：管理员**不另设密码**，登录校验的是主系统后台（电脑网页端）
 * 已有的账号密码，因此没有「设置初始密码」这一步。
 * ================================================================== */

/** 管理员姓名联想项 */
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

/** 人员列表项（在职 / 离职） */
export interface AdminEmployee {
  employeeId: string;
  name: string;
  department: string;
  position: string;
  /** 完整电话（2026-11-26 起不脱敏，供点击拨号） */
  phone: string;
  phoneMasked: string;
  /** 是否已离职（2026-12-15 新增：管理员可查离职人员历史记录） */
  resigned?: boolean;
  /** 离职日期（YYYY-MM-DD，仅离职人员有值） */
  resignationDate?: string;
}

/** 员工紧急信息（2026-12-15 新增，仅管理岗可查，字段与电脑端一键复制一致） */
export interface EmergencyInfo {
  employeeId: string;
  name: string;
  position: string;
  department: string;
  phone: string;
  idCard: string;
  emergencyContact: string;
  emergencyPhone: string;
}

export interface AdminLoginResult {
  token: string;
  user: {
    id: number;
    employeeId: string;
    name: string;
    position: string;
    department: string;
    role: 'admin';
  };
}

const adminEmpPath = (empId: string) => `/admin/employees/${encodeURIComponent(empId)}`;

export const adminApi = {
  /** 姓名联想：只返回「在职 + 管理岗 + 后台已开通账号」的人 */
  candidates: (q: string) => request<AdminCandidate[]>(`/admin/candidates?q=${encodeURIComponent(q)}`),

  /** 管理员登录（复用后台账号密码，不绑设备，请求体不带 deviceId） */
  login: (employeeId: string, password: string) =>
    request<AdminLoginResult>('/admin/login', { method: 'POST', body: { employeeId, password } }),

  /**
   * 人员列表。
   * - q 姓名片段（可空）；
   * - status='active'（默认，兼容旧调用）= 在职；status='resigned' = 已离职（仅管理岗可查，班长会被后端 403）。
   */
  employees: (token: string, q = '', status: 'active' | 'resigned' = 'active') => {
    const parts: string[] = [];
    if (q) parts.push(`q=${encodeURIComponent(q)}`);
    if (status === 'resigned') parts.push('status=resigned');
    return request<AdminEmployee[]>(`/admin/employees${parts.length ? `?${parts.join('&')}` : ''}`, { token });
  },

  overview: (token: string, empId: string, month?: string) =>
    request<any>(`${adminEmpPath(empId)}/overview${month ? `?month=${month}` : ''}`, { token }),

  attendance: (token: string, empId: string, month?: string) =>
    request<any>(`${adminEmpPath(empId)}/attendance${month ? `?month=${month}` : ''}`, { token }),

  piecework: (token: string, empId: string, month?: string) =>
    request<any>(`${adminEmpPath(empId)}/piecework${month ? `?month=${month}` : ''}`, { token }),

  /** 指定员工绩效扣除（2026-12-18 新增，仅管理岗；班长会被后端 403） */
  deductions: (token: string, empId: string, month?: string) =>
    request<Deductions>(`${adminEmpPath(empId)}/deductions${month ? `?month=${month}` : ''}`, { token }),

  /** 指定员工额外加班（2026-12-18 新增，班长可查本部门人员） */
  overtime: (token: string, empId: string, month?: string) =>
    request<Overtime>(`${adminEmpPath(empId)}/overtime${month ? `?month=${month}` : ''}`, { token }),

  /** 员工紧急信息（2026-12-15 新增，仅管理岗；班长会被后端 403） */
  emergency: (token: string, empId: string) =>
    request<EmergencyInfo>(`${adminEmpPath(empId)}/emergency`, { token }),

  /** 员工查阅权限开关（仅管理岗可读写） */
  viewSettings: (token: string) => request<ViewSettings>('/admin/view-settings', { token }),

  updateViewSettings: (token: string, patch: Partial<ViewSettings>) =>
    request<ViewSettings>('/admin/view-settings', { method: 'PATCH', token, body: patch }),
};

/* ---------- 错误码 → 兜底文案（后端 message 优先，这里只做兜底） ---------- */
const FRIENDLY_MESSAGE: Record<string, string> = {
  EMPLOYEE_NOT_ACTIVE: '该员工不存在或不在可查询范围',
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
 * 把 ApiError 转成可直接展示的中文提示
 * 原则：**后端 message 原样优先**，缺 message 时才用本地码表兜底，
 * 避免前后端文案不一致（尤其是 ADMIN_* 系列）。
 */
export function friendlyError(e: any, fallback = '操作失败'): string {
  if (!e) return fallback;
  const msg = String(e.message || '').trim();
  if (msg && msg !== '请求失败') return msg;
  const code = String(e.code || '');
  return FRIENDLY_MESSAGE[code] || msg || fallback;
}

/** token 失效类错误：需要清理登录态并回登录页 */
export function isSessionDead(e: any): boolean {
  const code = String(e?.code || '');
  return code === 'UNAUTHORIZED' || code === 'EMPLOYEE_RESIGNED';
}
