/**
 * 工资条（微信扫码查看）· 前端接口封装
 * ------------------------------------------------------------------
 * 业务口径（2026-12-24）：
 *   - 在「总工资核算」页点「工资条」按钮，选择列后发布本月工资条；
 *   - 服务端给每人生成一个随机短口令，对应一个二维码 →
 *     员工微信扫码打开 https://liyuancan.cn/payslip/?t=xxx，
 *     输入「姓名 + 手机号后 4 位」校验后查看本人工资条；
 *   - 发布 / 查看 / 撤销需登录会话（角色白名单与服务端一致），
 *     手机端查询接口免登录但必须通过校验，不暴露员工列表。
 */

import { getAuthBaseUrl, getSessionToken, refreshSessionUser } from './authService';

export interface IPayslipColumn {
  label: string;
  group: string;
}

export interface IPayslipLine {
  label: string;
  value: string;
  group: string;
}

export interface IPayslipPublishPerson {
  employeeKey: string;
  name: string;
  empNo: string;
  department: string;
  position: string;
  /** 手机号后 4 位（只上传后 4 位，不上传完整手机号） */
  phoneTail: string;
  items: IPayslipLine[];
  total: string;
}

export interface IPayslipLink {
  employeeKey: string;
  name: string;
  empNo: string;
  department: string;
  position: string;
  token: string;
  url: string;
}

export interface IPayslipPublishResult {
  month: string;
  title: string;
  itemCount: number;
  skipped: string[];
  publishedAt: string;
  baseUrl: string;
  list: IPayslipLink[];
}

export interface IPayslipBatch {
  month: string;
  published: boolean;
  title: string;
  columns: IPayslipColumn[];
  itemCount: number;
  createdBy: string;
  publishedAt: string;
  baseUrl: string;
  list: IPayslipLink[];
}

function payslipUrl(path: string): string {
  return `${getAuthBaseUrl()}/api/payslip${path}`;
}

function requestPayslip(path: string, options: RequestInit, token: string): Promise<Response> {
  return fetch(payslipUrl(path), {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      'x-session-token': token,
      ...(options.headers || {}),
    },
  });
}

/** 带会话的请求（401 时刷新会话重试一次） */
async function fetchPayslip<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getSessionToken();
  if (!token) {
    void refreshSessionUser();
    throw new Error('登录状态不完整，请退出登录后重新登录再试');
  }

  let resp = await requestPayslip(path, options, token);
  if (resp.status === 401) {
    const user = await refreshSessionUser();
    const retryToken = getSessionToken();
    if (user && retryToken) {
      resp = await requestPayslip(path, options, retryToken);
    }
  }

  const json = await resp.json().catch(() => null);
  if (!resp.ok) {
    if (resp.status === 401) throw new Error('登录状态已失效，请退出登录后重新登录再试');
    if (resp.status === 403) throw new Error('当前账号无工资条管理权限');
    throw new Error((json as any)?.message || (json as any)?.error || `请求失败（HTTP ${resp.status}）`);
  }
  return json as T;
}

/** 总二维码地址（临时使用：免口令，凭姓名 + 手机号后 4 位查最新下发月份） */
export const PAYSLIP_MASTER_URL = 'https://liyuancan.cn/payslip/';

export const payslipApi = {
  /** 发布某月工资条（同月重复发布会让旧二维码全部失效） */
  async publish(input: {
    month: string;
    title?: string;
    columns: IPayslipColumn[];
    items: IPayslipPublishPerson[];
  }): Promise<IPayslipPublishResult> {
    const json = await fetchPayslip<{ success: boolean; data: IPayslipPublishResult }>('/admin/publish', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return json.data;
  },

  /** 查看某月已发布批次（用于重新打印二维码 / 判断是否已发布） */
  async getBatch(month: string): Promise<IPayslipBatch> {
    const json = await fetchPayslip<{ success: boolean; data: IPayslipBatch }>(
      `/admin/batch?month=${encodeURIComponent(month)}`,
    );
    return json.data;
  },

  /** 撤销某月工资条（旧二维码立即失效） */
  async revoke(month: string): Promise<void> {
    await fetchPayslip<{ success: boolean }>('/admin/revoke', {
      method: 'POST',
      body: JSON.stringify({ month }),
    });
  },
};
