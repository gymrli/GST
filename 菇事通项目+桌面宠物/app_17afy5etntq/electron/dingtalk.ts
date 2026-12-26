import crypto from 'crypto';
import https from 'https';

/**
 * 钉钉 HTTP 传输层（2026-12-13 新增）
 *
 * 背景（实测结论，勿轻易改回 Node https）：
 *   对 `oapi.dingtalk.com/topapi/*` 这类路径，**Node 的 `https` 模块必定拿到
 *   tengine 的 HTTP 500 HTML 错误页**，而完全相同的请求：
 *     - curl（系统代理 / 直连）→ 200 JSON
 *     - undici `fetch`（Node 内置）→ 200 JSON
 *     - 裸 TLS + 手写 HTTP 报文 → 200 JSON
 *     - **Electron `net.fetch`（Chromium 网络栈）→ 200 JSON**
 *   逐项二分过请求方法 / 请求头 / 头顺序 / Host 端口 / 地址族 / TLS 参数，
 *   均无法复现差异 —— 结论是 Node https 客户端与该域名的链路兼容问题。
 *   表现：界面上只看到「HTTP 500」，真实原因（权限未开通等）完全被吞掉。
 *
 * 因此钉钉所有接口调用统一走「多通道兜底」：
 *   ① Electron `net.fetch` —— Chromium 网络栈，读系统代理 + 系统证书，
 *      与登录/拉数据同一条通道；由主进程用 `setDingTalkFetch()` 注入。
 *   ② 全局 `fetch`（undici）
 *   ③ Node `https` —— 最后兜底（该通道对本域名会 500，仅用于其它环境）
 */
export interface DingTalkHttpInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface DingTalkHttpResponse {
  status: number;
  text: string;
}

export type DingTalkFetch = (url: string, init: DingTalkHttpInit) => Promise<DingTalkHttpResponse>;

/** 主进程注入的 Electron net.fetch */
let injectedFetch: DingTalkFetch | null = null;

/** 注入 Electron net.fetch（主进程启动时调用一次） */
export function setDingTalkFetch(fn: DingTalkFetch | null): void {
  injectedFetch = fn;
}

/** 从钉钉错误文本里抽出所有「权限申请链接」 */
export function extractDingTalkApplyUrls(text: string): string[] {
  const out: string[] = [];
  const re = /https:\/\/open-dev\.dingtalk\.com\/[^\s，,、"']+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(text || ''))) !== null) {
    if (!out.includes(m[0])) out.push(m[0]);
  }
  return out;
}

/** 把钉钉 errcode / sub_msg 拼成一条可读、且保留权限申请链接的错误信息 */
function formatDingTalkError(json: any): string {
  const code = json?.errcode;
  const sub = json?.sub_code;
  const msg = String(json?.sub_msg || json?.errmsg || '未知错误');
  const scopePart = sub ? `, sub_code=${sub}` : '';
  const urls = extractDingTalkApplyUrls(msg);
  let text = `钉钉 API 错误: errcode=${code}${scopePart}, errmsg=${msg}`;
  if (urls.length > 1) {
    text += `（需开通 ${urls.length} 项权限，逐个点链接申请：${urls.join(' ')}）`;
  }
  return text;
}

const TOKEN_CACHE_TTL = 7200;
const TICKET_CACHE_TTL = 7200;

/** 单次钉钉请求超时（毫秒） */
const REQUEST_TIMEOUT_MS = 15000;

export type DingTalkLogger = (level: 'info' | 'warn' | 'error', message: string, meta?: unknown) => void;

export interface DingTalkConfig {
  clientId: string;
  clientSecret: string;
  agentId: string;
}

export interface DingTalkResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  /** 钉钉权限不足时附带的「申请开通权限」链接（可多个） */
  applyUrls?: string[];
}

export interface IDingTalkDept {
  id: string;
  name: string;
  parent_id: string;
  [key: string]: unknown;
}

export interface IDingTalkUser {
  userid: string;
  name: string;
  mobile?: string;
  email?: string;
  title?: string;
  dept_id_list?: number[];
  avatar?: string;
  active?: boolean;
  [key: string]: unknown;
}

export interface SyncReport {
  added: number;
  updated: number;
  skipped: number;
  failed: number;
  depts: IDingTalkDept[];
  users: IDingTalkUser[];
  errors: string[];
}

/**
 * 钉钉部门人员在指定日期的打卡判定结果（2026-12-13）
 *
 * 业务口径：**07:00-08:00 之间有打卡即视为当日出勤**。
 */
export interface IDingTalkAttendancePerson {
  userid: string;
  name: string;
  deptName: string;
  /** 是否在打卡时间窗内打过卡 */
  present: boolean;
  /** 当天全部打卡时间（HH:mm:ss），便于人工核对 */
  punchTimes: string[];
}

export interface IDingTalkDeptAttendance {
  /** 命中的部门名 */
  deptName: string;
  deptId: string;
  /** 一并统计的下级部门名 */
  subDeptNames: string[];
  totalPeople: number;
  presentCount: number;
  punchStart: string;
  punchEnd: string;
  people: IDingTalkAttendancePerson[];
  warnings: string[];
}

interface CachedToken {
  token: string;
  expiresAt: number;
}

export class DingTalkManager {
  private config: DingTalkConfig;
  private tokenCache: CachedToken | null = null;
  private ticketCache: CachedToken | null = null;
  private pendingTokenPromise: Promise<string> | null = null;
  private pendingTicketPromise: Promise<string> | null = null;
  private destroyed = false;
  private logger: DingTalkLogger | null = null;

  constructor(config: DingTalkConfig) {
    this.config = { ...config };
  }

  setLogger(logger: DingTalkLogger): void {
    this.logger = logger;
  }

  private log(level: 'info' | 'warn' | 'error', message: string, meta?: unknown): void {
    if (this.logger) {
      try {
        this.logger(level, message, meta);
      } catch {
        /* ignore logger errors */
      }
    }
  }

  /** @deprecated 仅用于内部，不要通过 IPC 将 token 原文传递给渲染进程 */
  async getAccessToken(): Promise<string> {
    if (this.destroyed) {
      return '';
    }

    const now = Date.now();
    if (this.tokenCache && this.tokenCache.expiresAt > now + 60_000) {
      return this.tokenCache.token;
    }

    if (this.pendingTokenPromise) {
      return this.pendingTokenPromise;
    }

    this.pendingTokenPromise = this.fetchAccessTokenInternal()
      .then((token) => {
        this.tokenCache = { token, expiresAt: Date.now() + TOKEN_CACHE_TTL * 1000 };
        this.log('info', 'access_token 获取成功', { expiresAt: this.tokenCache.expiresAt });
        return token;
      })
      .catch((err) => {
        this.log('error', 'access_token 获取失败', { error: err.message || String(err) });
        throw err;
      })
      .finally(() => {
        this.pendingTokenPromise = null;
      });

    return this.pendingTokenPromise;
  }

  isTokenValid(): boolean {
    if (this.destroyed) return false;
    if (!this.tokenCache) return false;
    return this.tokenCache.expiresAt > Date.now() + 60_000;
  }

  getTokenStatus(): { valid: boolean; expiresAt: number | null } {
    if (this.destroyed) return { valid: false, expiresAt: null };
    if (!this.tokenCache) return { valid: false, expiresAt: null };
    return {
      valid: this.tokenCache.expiresAt > Date.now() + 60_000,
      expiresAt: this.tokenCache.expiresAt,
    };
  }

  invalidateToken(): void {
    this.tokenCache = null;
    this.ticketCache = null;
    this.log('info', 'Token 和 Ticket 缓存已清除');
  }

  /** @deprecated 仅用于内部，不要通过 IPC 将 ticket 原文传递给渲染进程 */
  async getJsapiTicket(): Promise<string> {
    if (this.destroyed) {
      return '';
    }

    const now = Date.now();
    if (this.ticketCache && this.ticketCache.expiresAt > now + 60_000) {
      return this.ticketCache.token;
    }

    if (this.pendingTicketPromise) {
      return this.pendingTicketPromise;
    }

    this.pendingTicketPromise = this.fetchJsapiTicketInternal()
      .then((ticket) => {
        this.ticketCache = { token: ticket, expiresAt: Date.now() + TICKET_CACHE_TTL * 1000 };
        this.log('info', 'jsapi_ticket 获取成功', { expiresAt: this.ticketCache.expiresAt });
        return ticket;
      })
      .catch((err) => {
        this.log('error', 'jsapi_ticket 获取失败', { error: err.message || String(err) });
        throw err;
      })
      .finally(() => {
        this.pendingTicketPromise = null;
      });

    return this.pendingTicketPromise;
  }

  getTicketStatus(): { valid: boolean; expiresAt: number | null } {
    if (this.destroyed) return { valid: false, expiresAt: null };
    if (!this.ticketCache) return { valid: false, expiresAt: null };
    return {
      valid: this.ticketCache.expiresAt > Date.now() + 60_000,
      expiresAt: this.ticketCache.expiresAt,
    };
  }

  async signJsapi(rawUrl: string): Promise<{
    appId: string;
    timestamp: string;
    nonceStr: string;
    signature: string;
  }> {
    if (this.destroyed) {
      throw new Error('DingTalkManager 已销毁');
    }

    this.log('info', 'signJsapi 调用', { url: rawUrl.split('#')[0] });

    const urlWithoutHash = rawUrl.split('#')[0];

    const timestamp = String(Date.now());

    const nonceStr = crypto.randomBytes(8).toString('hex');

    const ticket = await this.getJsapiTicket();
    if (!ticket) {
      this.log('error', 'signJsapi 失败：jsapi_ticket 为空');
      throw new Error('获取 jsapi_ticket 失败');
    }

    const stringToSign = `jsapi_ticket=${ticket}&noncestr=${nonceStr}&timestamp=${timestamp}&url=${urlWithoutHash}`;

    const signature = crypto
      .createHmac('sha256', ticket)
      .update(stringToSign)
      .digest('base64');

    return {
      appId: this.config.agentId,
      timestamp,
      nonceStr,
      signature,
    };
  }

  /**
   * 单次 HTTP 请求：Electron net.fetch → 全局 fetch → Node https，三通道兜底。
   * 详见文件头「钉钉 HTTP 传输层」注释。
   */
  private async httpRequest(url: string, init: DingTalkHttpInit): Promise<DingTalkHttpResponse> {
    const timeoutMs = init.timeoutMs ?? REQUEST_TIMEOUT_MS;
    const errors: string[] = [];

    // ① Electron net.fetch（Chromium 网络栈，读系统代理 + 系统证书）
    if (injectedFetch) {
      try {
        return await injectedFetch(url, { ...init, timeoutMs });
      } catch (e: any) {
        errors.push(`net.fetch ${e?.message || e}`);
      }
    }

    // ② 全局 fetch（undici）
    const gfetch = (globalThis as any).fetch;
    if (typeof gfetch === 'function') {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await gfetch(url, {
            method: init.method,
            headers: init.headers,
            body: init.body,
            signal: controller.signal,
          });
          const text = await res.text();
          return { status: res.status, text };
        } finally {
          clearTimeout(timer);
        }
      } catch (e: any) {
        errors.push(`fetch ${e?.message || e}`);
      }
    }

    // ③ Node https（最后兜底）
    try {
      return await this.nodeHttpsRequest(url, init);
    } catch (e: any) {
      errors.push(`https ${e?.message || e}`);
    }

    throw new Error(`钉钉接口请求失败：${errors.join(' / ')}`);
  }

  /** Node https 兜底实现（注意：对 oapi.dingtalk.com 的 topapi 路径可能返回 500） */
  private nodeHttpsRequest(url: string, init: DingTalkHttpInit): Promise<DingTalkHttpResponse> {
    return new Promise<DingTalkHttpResponse>((resolve, reject) => {
      const u = new URL(url);
      const headers: Record<string, string> = { ...init.headers };
      let postData: string | undefined;
      if (init.body !== undefined && init.method !== 'GET' && init.method !== 'HEAD') {
        postData = init.body;
        headers['Content-Length'] = String(Buffer.byteLength(postData));
      }

      const req = https.request(
        {
          hostname: u.hostname,
          port: u.port || 443,
          path: `${u.pathname}${u.search}`,
          method: init.method,
          headers,
        },
        (res) => {
          let data = '';
          res.on('data', (chunk) => { data += chunk; });
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, text: data });
          });
        },
      );

      const timer = setTimeout(() => {
        try { req.destroy(); } catch { /* ignore */ }
        reject(new Error(`请求超时（${init.timeoutMs ?? REQUEST_TIMEOUT_MS}ms）`));
      }, init.timeoutMs ?? REQUEST_TIMEOUT_MS);

      req.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      req.on('close', () => clearTimeout(timer));

      if (postData) req.write(postData);
      req.end();
    });
  }

  async request<T = unknown>(
    path: string,
    method: string = 'GET',
    body?: Record<string, unknown> | string,
  ): Promise<DingTalkResult<T>> {
    if (this.destroyed) {
      this.log('error', 'request 失败：DingTalkManager 已销毁', { path });
      return { success: false, error: 'DingTalkManager 已销毁' };
    }

    try {
      const token = await this.getAccessToken();
      if (!token) {
        this.log('error', 'request 失败：access_token 为空', { path });
        return { success: false, error: '获取 access_token 失败' };
      }

      const separator = path.includes('?') ? '&' : '?';
      const fullUrl = `https://oapi.dingtalk.com/${path}${separator}access_token=${encodeURIComponent(token)}`;

      const headers: Record<string, string> = {};
      let payload: string | undefined;
      if (body !== undefined && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
        payload = typeof body === 'string' ? body : JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
      }

      const res = await this.httpRequest(fullUrl, {
        method,
        headers,
        body: payload,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });

      let json: any = null;
      let parsed = false;
      try {
        json = JSON.parse(res.text);
        parsed = true;
      } catch {
        /* 非 JSON 响应（典型：tengine 的 500 HTML 错误页） */
      }

      if (!parsed) {
        // 不再只报 "HTTP 500"，把状态码 + 响应片段一并带出来，便于定位
        const snippet = res.text.replace(/\s+/g, ' ').slice(0, 180);
        return {
          success: false,
          error: `钉钉接口返回非 JSON 响应（HTTP ${res.status}）：${snippet || '（空响应体）'}`,
        };
      }

      if (json?.errcode !== undefined && Number(json.errcode) !== 0) {
        const error = formatDingTalkError(json);
        const applyUrls = extractDingTalkApplyUrls(error);
        this.log('warn', '钉钉接口返回业务错误', { path, errcode: json.errcode, errmsg: json.errmsg });
        return {
          success: false,
          error,
          data: json as T,
          ...(applyUrls.length > 0 ? { applyUrls } : {}),
        };
      }

      return { success: true, data: json as T };
    } catch (err: any) {
      this.log('error', 'API 请求异常', { error: err.message || String(err) });
      return { success: false, error: err.message || String(err) };
    }
  }

  async listDepartments(parentId?: string): Promise<DingTalkResult<IDingTalkDept[]>> {
    if (this.destroyed) {
      return { success: false, error: 'DingTalkManager 已销毁' };
    }

    try {
      const rootDeptId = parentId || '1';
      const allDepts: IDingTalkDept[] = [];
      const errors: string[] = [];
      const visitedIds = new Set<string>();

      const collectDepts = async (deptId: string): Promise<void> => {
        if (visitedIds.has(deptId)) return;
        visitedIds.add(deptId);

        const subResult = await this.request<{ result?: unknown }>(
          'topapi/v2/department/listsub',
          'POST',
          { dept_id: Number(deptId) },
        );

        if (!subResult.success) {
          errors.push(`获取部门 ${deptId} 子级列表失败: ${subResult.error}`);
          return;
        }

        // ⚠️ listsub 的 result 实际是**数组**（每项含 dept_id / name / parent_id），
        //    少数环境才会返回 { dept_id_list }。两种形态都要兼容。
        const rawResult = subResult.data?.result;
        let deptList: Array<Record<string, unknown>> = [];
        let deptIdList: number[] = [];

        if (Array.isArray(rawResult)) {
          deptList = rawResult as Array<Record<string, unknown>>;
          deptIdList = deptList
            .map((d) => Number(d.dept_id))
            .filter((n) => Number.isFinite(n));
        } else if (rawResult && typeof rawResult === 'object') {
          deptIdList = ((rawResult as { dept_id_list?: number[] }).dept_id_list || [])
            .map((n) => Number(n))
            .filter((n) => Number.isFinite(n));
        }

        if (deptIdList.length === 0 && deptList.length === 0) return;

        // 只有在数组元素缺 name 时才需要 batchget 补详情
        if (deptList.length > 0 && deptList.some((d) => !d.name)) {
          const batchResult = await this.request<{ result?: { list?: Array<Record<string, unknown>> } }>(
            'topapi/v2/department/batchget',
            'POST',
            { dept_id_list: deptIdList },
          );
          if (batchResult.success) {
            const list = batchResult.data?.result?.list || [];
            const byId = new Map(list.map((d) => [String(d.dept_id), d]));
            deptList = deptList.map((d) => ({ ...d, ...(byId.get(String(d.dept_id)) || {}) }));
          }
        } else if (deptList.length === 0) {
          const batchResult = await this.request<{ result?: { list?: Array<Record<string, unknown>> } }>(
            'topapi/v2/department/batchget',
            'POST',
            { dept_id_list: deptIdList },
          );
          if (!batchResult.success) {
            errors.push(`批量获取部门详情失败: ${batchResult.error}`);
            return;
          }
          deptList = batchResult.data?.result?.list || [];
        }
        for (const raw of deptList) {
          const id = String(raw.dept_id ?? raw.id ?? '');
          const name = String(raw.name ?? '');
          const parentIdStr = String(raw.parent_id ?? raw.parentId ?? '0');

          const dept: IDingTalkDept = {
            id,
            name,
            parent_id: parentIdStr,
            ...raw,
          };
          allDepts.push(dept);

          if (id && !visitedIds.has(id)) {
            await collectDepts(id);
          }
        }
      };

      await collectDepts(rootDeptId);

      if (errors.length > 0 && allDepts.length === 0) {
        return { success: false, error: errors.join('; ') };
      }

      return { success: true, data: allDepts };
    } catch (err: any) {
      return { success: false, error: err.message || String(err) };
    }
  }

  async listUsers(
    deptId: string,
    cursor?: number,
    size?: number,
  ): Promise<DingTalkResult<{ list: IDingTalkUser[]; next_cursor: number; has_more: boolean }>> {
    if (this.destroyed) {
      return { success: false, error: 'DingTalkManager 已销毁' };
    }

    try {
      const result = await this.request<{
        result?: {
          list?: Array<Record<string, unknown>>;
          next_cursor?: number;
          has_more?: boolean;
        };
      }>(
        'topapi/v2/user/list',
        'POST',
        {
          dept_id: Number(deptId),
          cursor: cursor ?? 0,
          size: size ?? 50,
        },
      );

      if (!result.success) {
        return { success: false, error: result.error };
      }

      const rawList = result.data?.result?.list || [];
      const users: IDingTalkUser[] = rawList.map((raw) => ({
        userid: String(raw.userid ?? ''),
        name: String(raw.name ?? ''),
        mobile: raw.mobile ? String(raw.mobile) : undefined,
        email: raw.email ? String(raw.email) : undefined,
        title: raw.title ? String(raw.title) : undefined,
        dept_id_list: Array.isArray(raw.dept_id_list)
          ? (raw.dept_id_list as number[])
          : undefined,
        avatar: raw.avatar ? String(raw.avatar) : undefined,
        active: typeof raw.active === 'boolean' ? raw.active : true,
        ...raw,
      }));

      const nextCursor = result.data?.result?.next_cursor ?? 0;
      const hasMore = result.data?.result?.has_more ?? false;

      return {
        success: true,
        data: { list: users, next_cursor: nextCursor, has_more: hasMore },
      };
    } catch (err: any) {
      return { success: false, error: err.message || String(err) };
    }
  }

  /**
   * 依次尝试多个钉钉接口路径（不同版本文档的路径前缀不一致，都试一遍）
   */
  private async requestWithFallback<T = unknown>(
    paths: string[],
    method: string,
    body: Record<string, unknown>,
  ): Promise<DingTalkResult<T>> {
    let lastError = '';
    for (const path of paths) {
      const r = await this.request<T>(path, method, body);
      if (r.success) return r;
      lastError = r.error || lastError;
      // 权限/参数类错误换路径也没用，直接返回
      if (r.error && /errcode=(40035|60011|88|60020|60011)/.test(r.error)) break;
    }
    return { success: false, error: lastError || '钉钉接口调用失败' };
  }

  /**
   * 取某部门（含所有下级部门）人员在指定日期的打卡记录，并按时间窗判定出勤。
   *
   * @param deptName    部门名（钉钉侧名称，如「生产部-鹿茸菇」）
   * @param workDate    工作日 yyyy-MM-dd
   * @param punchWindow 打卡时间窗，默认 07:00:00 ~ 08:00:00（闭开区间 [start, end)）
   */
  async getDeptAttendanceByName(
    deptName: string,
    workDate: string,
    punchWindow: { start?: string; end?: string } = {},
  ): Promise<DingTalkResult<IDingTalkDeptAttendance>> {
    const punchStart = punchWindow.start || '07:00:00';
    const punchEnd = punchWindow.end || '08:00:00';
    const warnings: string[] = [];

    if (this.destroyed) {
      return { success: false, error: 'DingTalkManager 已销毁' };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate || '')) {
      return { success: false, error: `日期格式不正确：${workDate}（应为 yyyy-MM-dd）` };
    }

    try {
      // 1) 找部门（精确 → 归一化相等 → 包含，取最浅的那个，避免命中「生产部-鹿茸菇-一阶段」）
      const deptResult = await this.listDepartments('1');
      if (!deptResult.success || !deptResult.data) {
        return { success: false, error: `获取部门列表失败: ${deptResult.error || '未知原因'}` };
      }
      const allDepts = deptResult.data;
      // 归一化：去掉所有「分隔符」变体后再比对。
      // ⚠️ 钉钉真实部门名用的是 **en dash (U+2013)**，如「生产部–鹿茸菇」；
      //    双孢菇用的是 **em dash (U+2014)**「生产部—双孢菇」；
      //    而前端默认传的是普通连字符「生产部-鹿茸菇」。
      //    所以这里必须把 U+2010–U+2015 / U+2212 等全部连字符变体一并去掉，
      //    否则 exact / sameNorm / fuzzy 三级匹配全部落空（找不到部门）。
      const normalize = (s: string) =>
        String(s || '')
          .replace(/[\s　]/g, '')
          .replace(/[\-\u2010-\u2015\u2212]/g, '')
          .replace(/[_\u00b7\u2022\u3001:：]/g, '')
          .replace(/[（(].*?[)）]/g, '')
          .trim();
      const wanted = normalize(deptName);
      const exact = allDepts.find((d) => d.name === deptName);
      const sameNorm = allDepts.find((d) => normalize(d.name) === wanted);
      const fuzzyPool = allDepts.filter(
        (d) => normalize(d.name).includes(wanted) || wanted.includes(normalize(d.name)),
      );
      const fuzzy = fuzzyPool.sort(
        (a, b) => normalize(a.name).length - normalize(b.name).length,
      )[0];
      const target = exact || sameNorm || fuzzy;
      if (!target) {
        return {
          success: false,
          error: `钉钉里找不到部门「${deptName}」，请确认部门名称是否一致`,
        };
      }

      // 2) 收集该部门 + 所有下级部门
      const childrenMap = new Map<string, IDingTalkDept[]>();
      for (const d of allDepts) {
        const pid = String(d.parent_id ?? '');
        const arr = childrenMap.get(pid) || [];
        arr.push(d);
        childrenMap.set(pid, arr);
      }
      const targetDepts: IDingTalkDept[] = [target];
      const queue = [target.id];
      const seen = new Set<string>([target.id]);
      while (queue.length > 0) {
        const cur = queue.shift() as string;
        for (const child of childrenMap.get(cur) || []) {
          if (seen.has(child.id)) continue;
          seen.add(child.id);
          targetDepts.push(child);
          queue.push(child.id);
        }
      }
      const subDeptNames = targetDepts.slice(1).map((d) => d.name);

      // 3) 取人员
      const people = new Map<string, { userid: string; name: string; deptName: string }>();
      for (const dept of targetDepts) {
        let cursor: number | undefined = 0;
        let hasMore = true;
        while (hasMore) {
          const r = await this.listUsers(dept.id, cursor, 50);
          if (!r.success || !r.data) {
            warnings.push(`部门「${dept.name}」人员获取失败：${r.error || '未知原因'}`);
            break;
          }
          for (const u of r.data.list) {
            if (!u.userid || people.has(u.userid)) continue;
            people.set(u.userid, { userid: u.userid, name: u.name, deptName: dept.name });
          }
          hasMore = r.data.has_more;
          cursor = r.data.has_more ? r.data.next_cursor : undefined;
        }
      }

      if (people.size === 0) {
        return {
          success: false,
          error: `部门「${target.name}」下没有取到任何人员`,
          data: {
            deptName: target.name,
            deptId: target.id,
            subDeptNames,
            totalPeople: 0,
            presentCount: 0,
            punchStart,
            punchEnd,
            people: [],
            warnings,
          },
        };
      }

      // 4) 取打卡记录（每批 50 个 userid —— 官方限制：userIds / userIdList 最多 50）
      const punchMap = new Map<string, string[]>();
      const userIds = Array.from(people.keys());
      for (let i = 0; i < userIds.length; i += 50) {
        const chunk = userIds.slice(i, i + 50);
        let offset = 0;
        for (let page = 0; page < 20; page++) {
          // 「获取打卡详情」官方文档：userIds 为数组（List），最多 50 个
          const body = {
            userIds: chunk,
            checkDateFrom: `${workDate} 00:00:00`,
            checkDateTo: `${workDate} 23:59:59`,
            offset,
            limit: 50,
          };
          const r = await this.requestWithFallback<{
            recordresult?: Array<Record<string, unknown>>;
            result?: { recordresult?: Array<Record<string, unknown>> };
          }>(['attendance/listRecord', 'topapi/attendance/listRecord'], 'POST', body);

          if (!r.success) {
            // 部分环境不接受数组，退回到逗号分隔字符串再试一次
            const rArr = await this.requestWithFallback<{
              recordresult?: Array<Record<string, unknown>>;
              result?: { recordresult?: Array<Record<string, unknown>> };
            }>(['attendance/listRecord', 'topapi/attendance/listRecord'], 'POST', {
              ...body,
              userIds: chunk.join(','),
            });

            if (rArr.success) {
              const rowsArr = rArr.data?.recordresult || rArr.data?.result?.recordresult || [];
              this.collectPunchTimes(rowsArr, punchMap);
              if (rowsArr.length < 50) break;
              offset += 50;
              continue;
            }

            // 再退回到「打卡结果」接口（参数名不同：userIdList 为数组）
            const r2 = await this.requestWithFallback<{
              recordresult?: Array<Record<string, unknown>>;
              result?: { recordresult?: Array<Record<string, unknown>> };
            }>(['attendance/list', 'topapi/attendance/list'], 'POST', {
              workDateFrom: `${workDate} 00:00:00`,
              workDateTo: `${workDate} 23:59:59`,
              userIdList: chunk,
              offset,
              limit: 50,
            });
            if (!r2.success) {
              warnings.push(`打卡记录获取失败：${r2.error || rArr.error || r.error || '未知原因'}`);
              break;
            }
            const rows2 = r2.data?.recordresult || r2.data?.result?.recordresult || [];
            this.collectPunchTimes(rows2, punchMap);
            if (rows2.length < 50) break;
            offset += 50;
            continue;
          }

          const rows = r.data?.recordresult || r.data?.result?.recordresult || [];
          this.collectPunchTimes(rows, punchMap);
          if (rows.length < 50) break;
          offset += 50;
        }
      }

      // 5) 按时间窗判定出勤
      const startSec = this.toSeconds(punchStart);
      const endSec = this.toSeconds(punchEnd);
      const resultPeople: IDingTalkAttendancePerson[] = Array.from(people.values()).map((p) => {
        const times = punchMap.get(p.userid) || [];
        const present = times.some((t) => {
          const sec = this.toSeconds(t);
          return sec !== null && sec >= startSec && sec < endSec;
        });
        return { ...p, present, punchTimes: times.sort() };
      });
      resultPeople.sort((a, b) => a.deptName.localeCompare(b.deptName) || a.name.localeCompare(b.name, 'zh-CN'));

      return {
        success: true,
        data: {
          deptName: target.name,
          deptId: target.id,
          subDeptNames,
          totalPeople: resultPeople.length,
          presentCount: resultPeople.filter((p) => p.present).length,
          punchStart,
          punchEnd,
          people: resultPeople,
          warnings,
        },
      };
    } catch (err: any) {
      this.log('error', 'getDeptAttendanceByName 异常', { error: err.message || String(err) });
      return { success: false, error: err.message || String(err) };
    }
  }

  /**
   * 把打卡记录里的打卡时间汇总到 userid → 时间列表
   *
   * ⚠️ 字段口径（官方文档「获取打卡详情 / 获取打卡结果」）：
   *   - `timeResult` 是**打卡结果**枚举（Normal / Late / Early / SeriousLate /
   *     Absenteeism / NotSigned），**不是时间**；
   *   - 真正的打卡时刻在 `userCheckTime`（毫秒时间戳，字符串或数字）。
   * 旧实现拿 `timeResult` 去匹配 HH:mm，正则永远不中 → 出勤人数恒为 0，
   * 这里改为以 `userCheckTime` 为主、`timeResult` 仅作兼容兜底。
   */
  private collectPunchTimes(
    rows: Array<Record<string, unknown>>,
    punchMap: Map<string, string[]>,
  ): void {
    for (const row of rows) {
      const userId = String(row.userId ?? row.userid ?? '');
      if (!userId) continue;
      const time = this.extractPunchTime(row);
      if (!time) continue;
      const arr = punchMap.get(userId) || [];
      if (!arr.includes(time)) arr.push(time);
      punchMap.set(userId, arr);
    }
  }

  /** 从一条打卡记录里取出 HH:mm:ss（按公司时区 Asia/Shanghai 换算） */
  private extractPunchTime(row: Record<string, unknown>): string | null {
    // ① 实际打卡时间：毫秒时间戳
    const ts = row.userCheckTime ?? row.user_check_time ?? row.checkTime;
    if (ts !== undefined && ts !== null && ts !== '') {
      const num = Number(ts);
      if (Number.isFinite(num) && num > 0) {
        const d = new Date(num);
        if (!Number.isNaN(d.getTime())) {
          return this.formatHmByTimeZone(d);
        }
      }
    }
    // ② 兼容：个别环境直接给 HH:mm(:ss) 字符串
    const raw = String(row.timeResult ?? row.time_result ?? '');
    const m = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (m) {
      return `${String(m[1]).padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
    }
    return null;
  }

  /** 毫秒时间戳 → 公司时区（Asia/Shanghai）的 HH:mm:ss */
  private formatHmByTimeZone(d: Date): string {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Shanghai',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).formatToParts(d);
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
      const hour = get('hour') === '24' ? '00' : get('hour');
      return `${hour}:${get('minute')}:${get('second')}`;
    } catch {
      // 极端情况退回本机时区
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    }
  }

  /** 'HH:mm:ss' → 当日秒数 */
  private toSeconds(t: string): number {
    const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return 0;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0);
  }

  async syncOrganization(
    strategy: 'overwrite' | 'merge' | 'skip',
  ): Promise<SyncReport> {
    // 后端不做任何默认策略兜底，策略选择完全由前端用户决定；
    // 未传策略或非法策略直接报错，避免 silently 使用某个默认值。
    if (strategy !== 'overwrite' && strategy !== 'merge' && strategy !== 'skip') {
      const report: SyncReport = {
        added: 0,
        updated: 0,
        skipped: 0,
        failed: 1,
        depts: [],
        users: [],
        errors: [`非法的冲突策略: ${strategy}，必须由用户显式选择 overwrite / merge / skip`],
      };
      this.log('error', 'syncOrganization 失败：非法策略', { strategy });
      return report;
    }

    this.log('info', 'syncOrganization 开始', { strategy });

    const report: SyncReport = {
      added: 0,
      updated: 0,
      skipped: 0,
      failed: 0,
      depts: [],
      users: [],
      errors: [],
    };

    if (this.destroyed) {
      report.errors.push('DingTalkManager 已销毁');
      report.failed = 1;
      this.log('error', 'syncOrganization 失败：DingTalkManager 已销毁');
      return report;
    }

    try {
      const deptResult = await this.listDepartments('1');
      if (!deptResult.success) {
        report.errors.push(`获取部门列表失败: ${deptResult.error}`);
        report.failed++;
        this.log('error', 'syncOrganization 失败：获取部门列表失败', { error: deptResult.error });
        return report;
      }

      const depts = deptResult.data || [];
      report.depts = depts;

      const deptNameMap = new Map<string, string>();
      for (const d of depts) {
        deptNameMap.set(d.id, d.name);
      }

      const allUsers: IDingTalkUser[] = [];
      const seenUserIds = new Set<string>();

      const fetchAllUsersForDept = async (deptId: string): Promise<void> => {
        let cursor: number | undefined = 0;
        let hasMore = true;

        while (hasMore) {
          const userResult = await this.listUsers(deptId, cursor, 50);
          if (!userResult.success) {
            report.errors.push(`部门 ${deptId} 人员获取失败: ${userResult.error}`);
            report.failed++;
            break;
          }

          const page = userResult.data;
          if (!page) break;

          for (const user of page.list) {
            if (!user.userid || seenUserIds.has(user.userid)) continue;
            seenUserIds.add(user.userid);

            if (user.active === false) {
              report.skipped++;
              continue;
            }

            allUsers.push(user);
          }

          hasMore = page.has_more;
          cursor = page.has_more ? page.next_cursor : undefined;
        }
      };

      for (const dept of depts) {
        await fetchAllUsersForDept(dept.id);
      }

      report.users = allUsers;
      report.added = allUsers.length;
      // 注意：真实的 updated / skipped 计数依赖前端的冲突策略合并（mergeEmployees），
      // 主进程只负责拉取原始数据，不预先假设策略效果。此处先填 0，由前端回填。
      report.updated = 0;

      this.log('info', 'syncOrganization 完成', {
        added: report.added,
        updated: report.updated,
        skipped: report.skipped,
        failed: report.failed,
        deptCount: report.depts.length,
        userCount: report.users.length,
      });

      return report;
    } catch (err: any) {
      report.errors.push(`同步异常: ${err.message || String(err)}`);
      report.failed++;
      this.log('error', 'syncOrganization 异常', { error: err.message || String(err) });
      return report;
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.tokenCache = null;
    this.ticketCache = null;
    this.pendingTokenPromise = null;
    this.pendingTicketPromise = null;
    this.log('info', 'DingTalkManager 已销毁');
  }

  private async fetchAccessTokenInternal(): Promise<string> {
    const url = `https://oapi.dingtalk.com/gettoken?appkey=${encodeURIComponent(this.config.clientId)}&appsecret=${encodeURIComponent(this.config.clientSecret)}`;
    const res = await this.httpRequest(url, { method: 'GET', headers: {}, timeoutMs: REQUEST_TIMEOUT_MS });
    let json: any;
    try {
      json = JSON.parse(res.text);
    } catch {
      throw new Error(`解析 access_token 响应失败（HTTP ${res.status}）：${res.text.slice(0, 180)}`);
    }
    if (json?.errcode === 0 && json?.access_token) {
      return json.access_token as string;
    }
    throw new Error(`获取 access_token 失败: ${formatDingTalkError(json)}`);
  }

  private async fetchJsapiTicketInternal(): Promise<string> {
    const token = await this.getAccessToken();
    const url = `https://oapi.dingtalk.com/get_jsapi_ticket?access_token=${encodeURIComponent(token)}`;
    const res = await this.httpRequest(url, { method: 'GET', headers: {}, timeoutMs: REQUEST_TIMEOUT_MS });
    let json: any;
    try {
      json = JSON.parse(res.text);
    } catch {
      throw new Error(`解析 jsapi_ticket 响应失败（HTTP ${res.status}）：${res.text.slice(0, 180)}`);
    }
    if (json?.errcode === 0 && json?.ticket) {
      return json.ticket as string;
    }
    throw new Error(`获取 jsapi_ticket 失败: ${formatDingTalkError(json)}`);
  }
}

let globalInstance: DingTalkManager | null = null;

export function createDingTalkManager(config: DingTalkConfig): DingTalkManager {
  if (globalInstance) {
    globalInstance.destroy();
  }
  globalInstance = new DingTalkManager(config);
  return globalInstance;
}

export function getDingTalkManager(): DingTalkManager | null {
  return globalInstance;
}