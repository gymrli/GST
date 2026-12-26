import { app, BrowserWindow, shell, Menu, dialog, ipcMain, Tray, screen, powerMonitor, Notification, net } from 'electron';
import { spawn, exec, ChildProcess } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import https from 'https';
import http from 'http';
import { autoUpdater } from 'electron-updater';
import { checkWebPatch, resolveWebRoot, getActiveWebVersion } from './webPatch';
// 认证接口地址解析：更新文件站与 API 站是两个子域，Token 必须打 API 子域（2026-12-12）
import { resolveAuthApiBase, PUBLIC_API_BASE_URL } from './authApi';
// 内置 AI 助手：主进程转发流式对话请求（绕过浏览器跨域限制）
import { setupAiIpc } from './aiProxy';
import { createDingTalkManager, getDingTalkManager, setDingTalkFetch, type DingTalkLogger } from './dingtalk';
// 钉钉 / 启动口令 / 计算服务密钥的唯一来源（禁止在其它文件再写字面量）
import { DINGTALK_CLIENT_ID, DINGTALK_CLIENT_SECRET, DINGTALK_AGENT_ID, STARTUP_SECRET } from './secrets';

const isDev = !app.isPackaged;
let tray: Tray | null = null;
let isQuitting = false;

// === GPU 兼容修复（2026-12-15）===
//
// 现象：本机（GTX 1050 Ti，驱动较旧）上客户端一启动就 GPU 进程连环崩溃：
//   [ERROR:gpu_process_host.cc(1007)] GPU process exited unexpectedly: exit_code=5   × 9
//   Renderer process gone: { reason: 'crashed', exitCode: 5 }
//   [FATAL:gpu_data_manager_impl_private.cc(436)] GPU process isn't usable. Goodbye.
// exit_code=5 = **GPU 子进程根本没被创建出来**。真因不是「显卡不支持」，而是
// **GPU 子进程的操作系统沙箱在本机创建失败**（受限令牌 / Job Object 建不起来）。
// Chromium 会连续重试 9 次 GPU 进程（每次几十 ms）→ 渲染进程崩溃 → 窗口重载；
// 期间整页退回 CPU 软件光栅化重绘 —— 这就是「打字时字符要等一下才上屏」的真正主因。
//
// 实测（独立 Electron 32.3.3 运行时 + 真实客户端 exe，各跑一次，统计 GPU 崩溃次数）：
//   无任何开关                                  → GPU 崩溃 9 次、FATAL 1 次 ❌
//   app.commandLine.appendSwitch('in-process-gpu') → GPU 崩溃 9 次 ❌（无效，见下）
//   app.commandLine.appendSwitch('disable-gpu-sandbox') → GPU 崩溃 0 次 ✅
//   app.commandLine.appendSwitch('no-sandbox')   → GPU 崩溃 0 次 ✅（但关掉全部沙箱，代价大）
//   命令行 --disable-gpu-sandbox                → GPU 崩溃 0 次 ✅
//
// 为什么 in-process-gpu 不行、disable-gpu-sandbox 行：
//   · in-process-gpu 决定于 **Chromium 早期初始化**（早于 Electron 主脚本执行）→ appendSwitch 来不及；
//   · disable-gpu-sandbox 决定于 **GPU 子进程真正启动的那一刻**（在主脚本之后）→ appendSwitch 来得及。
//   0.3.138 首次打包用的就是 in-process-gpu，实测无效、崩溃照旧，这里改正。
//
// 为什么选 disable-gpu-sandbox 而不是 no-sandbox：
//   它只关掉 GPU 子进程的 OS 沙箱，**渲染进程沙箱照常保留**（网页/脚本内容仍受限），
//   硬件加速也完全保留 —— 是最小代价的修法。no-sandbox 会把整个 Chromium 沙箱关掉。
//
if (!process.argv.includes('--disable-gpu-sandbox')) {
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}

// === 单实例锁 ===
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  // 拿不到锁：直接退出。旧实现只 app.quit()，后续 whenReady/菜单/IPC 仍会继续注册。
  app.exit(0);
}

// === 钉钉集成 ===

const dingtalkLogger: DingTalkLogger = (level, message, meta) => {
  const timestamp = new Date().toISOString();
  const prefix = `[DingTalk][${level.toUpperCase()}]`;
  const logLine = meta !== undefined
    ? `${timestamp} ${prefix} ${message} ${JSON.stringify(meta)}`
    : `${timestamp} ${prefix} ${message}`;
  console.log(logLine);
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    const logPath = path.join(logDir, 'dingtalk.log');
    fs.appendFileSync(logPath, logLine + '\n', 'utf-8');
  } catch { /* ignore */ }
};

/** 主窗口引用：只有主窗口有权调用钉钉相关 IPC（浮窗 / 其他窗口一律拒绝） */
let mainWindowRef: BrowserWindow | null = null;

function isAllowedSender(sender: Electron.WebContents): boolean {
  // 旧实现取 BrowserWindow.getAllWindows()[0]，窗口顺序（浮窗先创建 / 主窗重建）变化
  // 会把主窗口误判为「未授权」，也会把浮窗误当成主窗口。改为固定引用。
  if (!mainWindowRef || mainWindowRef.isDestroyed()) return false;
  return sender.id === mainWindowRef.webContents.id;
}

createDingTalkManager({
  clientId: DINGTALK_CLIENT_ID,
  clientSecret: DINGTALK_CLIENT_SECRET,
  agentId: DINGTALK_AGENT_ID,
});

/**
 * 钉钉接口统一走 Electron `net.fetch`（Chromium 网络栈）。
 *
 * 2026-12-13 实测：Node 的 `https` 模块请求 `oapi.dingtalk.com/topapi/*` 必定返回
 * tengine 的 HTTP 500 HTML 错误页（curl / undici fetch / 裸 TLS / net.fetch 均正常），
 * 导致「获取钉钉出勤数据」只显示 "HTTP 500"，真实原因（多为权限未开通）被吞掉。
 * net.fetch 读系统代理与系统证书，和登录 / 拉数据同一条网络通道，最稳。
 */
setDingTalkFetch(async (url, init) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 15000);
  try {
    const res = await net.fetch(url, {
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
});

const mgr = getDingTalkManager();
if (mgr) {
  mgr.setLogger(dingtalkLogger);
}

// === 自动更新配置 ===
// 客户端连接地址：指向服务器根（如 https://liyuancan.cn），
// 更新文件目录 /updates 由 resolveFeedBaseURL 自动补齐；旧配置带 /updates 也兼容
// 2026-12-10：由 Funnel 域名切换为自有域名（更新包走主域，数据接口走 api 子域）
const DEFAULT_UPDATE_SERVER_URL = 'https://liyuancan.cn';

/**
 * 已停用的办公室主机 jianji1（2026-11-26 起暂停使用）
 *
 * 只保留常量与相关代码，**不再参与任何探测/下载**：
 * 即使这台机器开机、`/updates/latest.yml` 可达，也不会被选中。
 * 将来要恢复，把它从下面的停用名单里移除即可。
 */
const OFFICE_UPDATE_SERVER_URL = 'http://100.66.112.90';

/**
 * 停用名单：默认值、配置文件、界面手工输入，只要命中这里一律回落自有域名。
 * 用 hostname 匹配，兼容 `100.66.112.90:80` / 带路径 / 末尾斜杠等写法。
 *
 * 历史配置里可能残留以下地址：
 *   - 办公室主机 jianji1（100.66.112.90 / 192.168.10.188）
 *   - 本机 Tailscale 地址 100.119.187.110（普通办公电脑不可达）
 *   - 旧 Tailscale Funnel 域名 cqjxsc.tailf71302.ts.net（2026-12-10 起停用）
 * 命中即回落，避免旧配置把客户端卡在不可达的更新源上。
 *
 * 2026-12-14 事故：某台机器的 update-config.json 里留存了 Funnel 域名，
 * 而旧名单只做精确域名比对、没收录 ts.net，导致「检查更新」直接报
 * `ERR_NAME_NOT_RESOLVED`，客户端停在 0.3.134 无法自愈。
 * 因此额外加了一条 `*.ts.net` 后缀通配 —— Tailscale MagicDNS 只在装了
 * Tailscale 且处于同一 tailnet 的机器上可解析，对内网办公电脑一律不可用，
 * 今后无论换哪个 tailnet 名字都不会再漏。
 */
const LEGACY_UPDATE_SERVER_URL = 'http://100.119.187.110';
const OFFICE_LAN_UPDATE_SERVER_URL = 'http://192.168.10.188:8000';
const LEGACY_FUNNEL_UPDATE_SERVER_URL = 'https://cqjxsc.tailf71302.ts.net';
const DISABLED_UPDATE_SERVERS = [
  OFFICE_UPDATE_SERVER_URL,
  OFFICE_LAN_UPDATE_SERVER_URL,
  LEGACY_UPDATE_SERVER_URL,
  LEGACY_FUNNEL_UPDATE_SERVER_URL,
];

/** Tailscale MagicDNS 后缀：任何 `*.ts.net` 地址都视为不可用 */
const TAILSCALE_HOSTNAME_PATTERN = /(^|\.)ts\.net$/i;

function isDisabledUpdateServer(url: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(url.includes('://') ? url : `http://${url}`).hostname;
    if (TAILSCALE_HOSTNAME_PATTERN.test(host)) return true;
    return DISABLED_UPDATE_SERVERS.some((dead) => {
      try {
        return new URL(dead).hostname === host;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/**
 * 固定更新源：公网 Funnel
 *
 * 2026-11-27 用户确认办公室电脑可直连该地址，因此不再做多地址探测与回环回退：
 * 固定单一地址，避免更新被切换到旧快照或只支持单段 Range 的本地 8000 服务。
 */
let UPDATE_SERVER_URL = DEFAULT_UPDATE_SERVER_URL;

/** 已下载但尚未应用的网页资源热更新（点击「立即安装」时只 reload，不重启进程） */
let pendingWebPatch: { version: string } | null = null;

const TOKEN_STORAGE_KEY = 'update_auth_token';

// 配置文件路径（存放在 userData 目录下）
let updateConfigPath: string = '';

/** 读取更新服务器配置 */
function loadUpdateConfig(): string {
  try {
    if (updateConfigPath && fs.existsSync(updateConfigPath)) {
      const data = JSON.parse(fs.readFileSync(updateConfigPath, 'utf-8'));
      if (data.updateServerURL && typeof data.updateServerURL === 'string') {
        // 历史配置里若存的是已停用地址（办公室主机 / Tailscale / 旧 Funnel 域名）
        // → 直接落盘改写为默认值，再按默认值走。
        // 只 console.warn 不改写的旧做法会让配置永久停留在死地址上：
        // 界面显示与实际请求不一致，且每次启动都重复踩同一个坑。
        if (isDisabledUpdateServer(data.updateServerURL)) {
          console.warn('[AutoUpdate] 配置的更新源已停用，改写为默认:', data.updateServerURL, '->', DEFAULT_UPDATE_SERVER_URL);
          saveUpdateConfig(DEFAULT_UPDATE_SERVER_URL);
        } else {
          return data.updateServerURL;
        }
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_UPDATE_SERVER_URL;
}

/** 保存更新服务器配置 */
function saveUpdateConfig(url: string): boolean {
  try {
    if (!updateConfigPath) return false;
    const dir = path.dirname(updateConfigPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(updateConfigPath, JSON.stringify({ updateServerURL: url }, null, 2), 'utf-8');
    return true;
  } catch {
    return false;
  }
}

/** 向渲染进程发送更新状态 */
function sendUpdateStatus(win: BrowserWindow, channel: string, data?: any) {
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, data);
  }
}

/** Token 存储结构 */
interface AuthToken {
  id: string;
  createdAt: number;
  expiresAt: number;
  hmac: string;
}

/** Token 状态 */
interface TokenStatus {
  valid: boolean;
  token: AuthToken | null;
  remainingMs: number;
  remainingLabel: string;
}

/** 从 localStorage 读取 Token（通过 userData 目录下的文件存储） */
function getStoredToken(): AuthToken | null {
  try {
    const tokenPath = path.join(app.getPath('userData'), 'auth-token.json');
    if (fs.existsSync(tokenPath)) {
      const data = JSON.parse(fs.readFileSync(tokenPath, 'utf-8'));
      if (data && data.expiresAt && data.hmac) {
        return data;
      }
    }
  } catch { /* ignore */ }
  return null;
}

/** 保存 Token */
function saveToken(token: AuthToken): void {
  try {
    const tokenPath = path.join(app.getPath('userData'), 'auth-token.json');
    fs.writeFileSync(tokenPath, JSON.stringify(token, null, 2), 'utf-8');
  } catch { /* ignore */ }
}

/** 清除 Token */
function clearStoredToken(): void {
  try {
    const tokenPath = path.join(app.getPath('userData'), 'auth-token.json');
    if (fs.existsSync(tokenPath)) fs.unlinkSync(tokenPath);
  } catch { /* ignore */ }
}

/** 检查 Token 是否有效（未过期且格式正确） */
function isTokenValid(token: AuthToken | null): boolean {
  if (!token) return false;
  if (!token.id || !token.hmac || !token.expiresAt) return false;
  return Date.now() < token.expiresAt;
}

/** 获取 Token 状态（含剩余时间计算） */
function getTokenStatus(): TokenStatus {
  const token = getStoredToken();
  if (!token) {
    return { valid: false, token: null, remainingMs: 0, remainingLabel: '无 Token' };
  }
  const remainingMs = token.expiresAt - Date.now();
  if (remainingMs <= 0) {
    return { valid: false, token, remainingMs: 0, remainingLabel: '已过期' };
  }
  const hours = Math.floor(remainingMs / 3600000);
  const minutes = Math.floor((remainingMs % 3600000) / 60000);
  const remainingLabel = hours > 0 ? `${hours} 小时${minutes > 0 ? `${minutes} 分钟` : ''}` : `${minutes} 分钟`;
  return { valid: true, token, remainingMs, remainingLabel };
}

/** 最近一次取 Token 失败的原因（「关于」弹窗刷新失败时原样显示，便于定位是网络、代理还是密钥问题） */
let lastTokenError = '';

/**
 * POST + 收 JSON —— 先走 Chromium 网络栈（Electron net），失败再退回 Node 的 http/https
 *
 * 2026-12-12 加固「关于」里 Token 获取失败的问题：
 * 旧实现只用 Node 的 https.request，它**不读系统代理**——而登录、拉数据走的是渲染进程
 * （Chromium 网络栈，走系统代理）。于是出现「界面显示服务器正常、主进程取 Token 却失败」
 * 的可能：走了代理的网络环境下两条通道结果不同。另外旧实现出错一律吞掉、没有超时，
 * 失败原因完全不可见。
 * 改为优先 net.request（与登录同一条网络通道），Node 实现仅作兜底；两条通道都带超时，
 * 并把 HTTP 状态 / 网络错误记下来回显给用户。
 *
 * 2026-12-13 进一步修正（用户反馈「刷新 Token」报 ERR_INVALID_ARGUMENT / ECONNRESET）：
 * 真正的原因是 net.request 里**手工设置了 Content-Length**——Chromium 视为受限头，
 * 直接抛 net::ERR_INVALID_ARGUMENT，第一通道永远失败；Node 通道又不走代理。
 * 现改为 net.fetch → net.request（不碰受限头）→ Node（带重试）三通道兜底，详见下方实现。
 */
/**
 * POST + 收 JSON —— 三条通道依次兜底（2026-12-13 重写，修「关于 → 刷新 Token」失败）
 *
 * 旧实现只用了 net.request，且**手工设置了 `Content-Length`**。
 * Chromium 把 `Content-Length` 当受限头，手工设置会直接抛 `net::ERR_INVALID_ARGUMENT`，
 * 于是第一通道永远失败；而 Node 通道不读系统代理，在走代理的网络里又会被对端
 * 重置连接（read ECONNRESET）—— 两者叠加就是用户看到的
 * 「Token 获取失败：api.liyuancan.cn net::ERR_INVALID_ARGUMENT / read ECONNRESET」。
 *
 * 现在的通道顺序：
 *   1. net.fetch —— Chromium 网络栈（读系统代理 + 系统证书），与登录/拉数据同一条通道，
 *      body 交给 Chromium 自己算长度，不碰受限头；
 *   2. net.request —— 老版本兜底（同样不再手工设置 Content-Length）；
 *   3. Node http/https —— 最后兜底，ECONNRESET 时自动重试一次（该接口是幂等的）。
 *
 * 三条都失败时，把每条通道的失败原因一起抛出，便于用户/我们定位是网络还是秘钥问题。
 */
function postJsonWithFallback(apiUrl: string, postData: string, timeoutMs: number): Promise<{ status: number; text: string }> {
  const urlObj = new URL(apiUrl);
  const errors: string[] = [];

  /** ① net.fetch：Chromium 网络栈（系统代理 / 系统证书） */
  const viaNetFetch = async (): Promise<{ status: number; text: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await net.fetch(urlObj.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: postData,
        signal: controller.signal,
      });
      const text = await res.text();
      return { status: res.status, text };
    } finally {
      clearTimeout(timer);
    }
  };

  /** ② net.request：老 Electron 兜底（注意：不能手工设置 Content-Length） */
  const viaNetRequest = () => new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = net.request({ method: 'POST', url: urlObj.toString() });
    const timer = setTimeout(() => {
      try { req.abort(); } catch { /* ignore */ }
      reject(new Error('请求超时'));
    }, timeoutMs);
    req.setHeader('Content-Type', 'application/json');
    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('aborted', () => { clearTimeout(timer); reject(new Error('连接被中断')); });
      res.on('error', (e: Error) => { clearTimeout(timer); reject(e); });
      res.on('end', () => {
        clearTimeout(timer);
        resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('error', (e: Error) => { clearTimeout(timer); reject(e); });
    req.write(postData);
    req.end();
  });

  /** ③ Node http/https：不读系统代理，作最后兜底；连接被重置时重试一次 */
  const viaNode = (attempt = 0): Promise<{ status: number; text: string }> => {
    const isHttps = urlObj.protocol === 'https:';
    const client = isHttps ? https : http;
    return new Promise((resolve, reject) => {
      const req = client.request(
        {
          hostname: urlObj.hostname,
          port: urlObj.port || (isHttps ? 443 : 80),
          path: urlObj.pathname + urlObj.search,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(postData),
          },
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('timeout', () => req.destroy(new Error('请求超时')));
      req.on('error', (err: Error) => {
        // 连接被重置：偶发（代理/网关断连）时重试一次
        if (attempt === 0 && /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE/.test(String(err?.message || err))) {
          resolve(viaNode(1));
          return;
        }
        reject(err);
      });
      req.write(postData);
      req.end();
    });
  };

  return viaNetFetch()
    .catch((e: Error) => {
      errors.push(`net.fetch ${e?.message || e}`);
      return viaNetRequest().catch((e2: Error) => {
        errors.push(`net.request ${e2?.message || e2}`);
        return viaNode().catch((e3: Error) => {
          errors.push(`node ${e3?.message || e3}`);
          throw new Error(errors.join(' / '));
        });
      });
    });
}

/** 向服务器请求新 Token（认证接口在 API 子域，不在更新文件站） */
async function fetchTokenFromServer(serverUrl: string, startupKey: string): Promise<AuthToken | null> {
  const endpoints: string[] = [];
  try {
    endpoints.push(resolveAuthApiBase(serverUrl) + '/api/auth/token');
  } catch {
    /* resolveAuthApiBase 自身不抛，这里只是防御 */
  }
  // 自建 / 内网更新服务器取不到时，回落到公网 API 子域（Token 由同一启动口令签发）
  const fallback = PUBLIC_API_BASE_URL + '/api/auth/token';
  if (!endpoints.includes(fallback)) endpoints.push(fallback);
  // 2026-12-13：再兜一层主域名（与 api 子域同一套后端；部分网络环境只放行主域名）
  const mainDomain = 'https://liyuancan.cn/api/auth/token';
  if (!endpoints.includes(mainDomain)) endpoints.push(mainDomain);

  const postData = JSON.stringify({ startupKey });
  const errors: string[] = [];

  for (const apiUrl of endpoints) {
    try {
      const { status, text } = await postJsonWithFallback(apiUrl, postData, 15000);
      let json: any = null;
      try { json = JSON.parse(text); } catch { /* 非 JSON（网关错误页等） */ }
      if (status === 200 && json?.success && json.token) {
        lastTokenError = '';
        saveToken(json.token);
        return json.token;
      }
      errors.push(`${new URL(apiUrl).host} HTTP ${status}${json?.error ? `（${json.error}）` : ''}`);
    } catch (err: any) {
      errors.push(`${new URL(apiUrl).host} ${err?.message || err}`);
    }
  }
  lastTokenError = errors.join('；');
  console.warn('[AutoUpdate] Token 获取失败:', lastTokenError);
  return null;
}

/** 确保 Token 有效（无效则自动获取新的） */
async function ensureValidToken(serverUrl: string): Promise<AuthToken | null> {
  const existing = getStoredToken();
  if (existing && isTokenValid(existing)) {
    if (existing.expiresAt - Date.now() < 3600000) {
      const newToken = await fetchTokenFromServer(serverUrl, STARTUP_SECRET);
      if (newToken) return newToken;
    }
    return existing;
  }
  clearStoredToken();
  return fetchTokenFromServer(serverUrl, STARTUP_SECRET);
}

/** 构建带 Token 的更新服务器 URL */
function buildAuthURL(baseUrl: string, token: AuthToken | null): string {
  if (!token) return baseUrl;
  const tokenJson = JSON.stringify(token);
  const tokenB64 = Buffer.from(tokenJson).toString('base64');
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}token=${encodeURIComponent(tokenB64)}`;
}

/**
 * 把客户端连接地址换算为更新文件目录地址：
 * 连接指向服务器根（如 https://cqjxsc.tailf71302.ts.net）时自动补 /updates；
 * 已带 /updates 的旧配置保持不变（向下兼容）
 */
function resolveFeedBaseURL(serverUrl: string): string {
  const trimmed = serverUrl.replace(/\/+$/, '');
  if (/\/updates(\/|$)/.test(trimmed)) return trimmed;
  return `${trimmed}/updates`;
}

/** 配置自动更新 */
async function setupAutoUpdater(mainWindow: BrowserWindow) {
  if (isDev) {
    console.log('[AutoUpdate] 开发模式，跳过自动更新配置');
    return;
  }

  // 固定更新源：直接用配置（默认公网 Funnel），不做多地址探测
  UPDATE_SERVER_URL = loadUpdateConfig();
  console.log(`[AutoUpdate] 更新服务器地址: ${UPDATE_SERVER_URL}`);

  const token = await ensureValidToken(UPDATE_SERVER_URL);
  const authUrl = buildAuthURL(resolveFeedBaseURL(UPDATE_SERVER_URL), token);

  autoUpdater.setFeedURL({
    provider: 'generic',
    url: authUrl,
    channel: 'latest',
  });

  // 禁用代码签名验证（企业内部工具，无代码签名证书）
  (autoUpdater as any).verifyUpdateCodeSignature = async () => null;

  // 显式启用自动下载和退出时自动安装
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  // 允许降级更新：由于版本号方案变化（如 0.1.8025 → 0.1.812），
  // semver 会误判 8025 > 812，导致旧版本客户端无法更新到新版本
  autoUpdater.allowDowngrade = true;

  // 发现新版本
  autoUpdater.on('update-available', (info) => {
    console.log('[AutoUpdate] 发现新版本:', info.version);
    sendUpdateStatus(mainWindow, 'update-available', {
      version: info.version,
      releaseDate: info.releaseDate,
    });
  });

  // 当前已是最新版本
  autoUpdater.on('update-not-available', (info) => {
    console.log('[AutoUpdate] 当前已是最新版本:', info.version);
    sendUpdateStatus(mainWindow, 'update-not-available', {
      version: info.version,
    });
  });

  // 下载进度
  autoUpdater.on('download-progress', (progress) => {
    console.log('[AutoUpdate] 下载进度:', progress.percent);
    sendUpdateStatus(mainWindow, 'download-progress', {
      percent: Math.round(progress.percent),
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
    });
  });

  // 下载完成
  autoUpdater.on('update-downloaded', (info) => {
    console.log('[AutoUpdate] 更新下载完成:', info.version);
    sendUpdateStatus(mainWindow, 'update-downloaded', {
      version: info.version,
    });
  });

  // 错误处理
  autoUpdater.on('error', (err) => {
    console.error('[AutoUpdate] 更新错误:', err);
    sendUpdateStatus(mainWindow, 'update-error', {
      message: err.message,
    });
  });
}

// === 本地开发服务器进程管理 ===
let viteProcess: ChildProcess | null = null;
let webServer: http.Server | null = null;
/**
 * 开发模式 Vite 端口：必须与 vite.config.ts 的 server.port、
 * 以及 createWindow / loadFloatRoute 里的 http://localhost:8001 保持一致。
 */
const VITE_PORT = 8001;
/**
 * 打包模式内置静态服务器端口：局域网其他设备通过 http://<本机IP>:5173 访问，
 * 与 MaintenancePage / ServerManageDialog 展示的地址保持一致。
 */
const WEB_PORT = 5173;

/** MIME 类型映射 */
const WEB_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
};

/** 获取文件 MIME 类型 */
function getWebMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return WEB_MIME_TYPES[ext] || 'application/octet-stream';
}

/** 启动内置 Web 服务器（打包模式替代 Vite dev server） */
function startWebServer(): Promise<{ success: boolean; message: string }> {
  return new Promise((resolve) => {
    const distPath = resolveWebRoot();

    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];

      // /openapi 代理：转发到 https://docs.qq.com（与 Vite dev server proxy 等效）
      // 解决打包模式下 Web 客户端无法通过 /openapi 访问腾讯文档 API 的问题
      if (urlPath.startsWith('/openapi/')) {
        const targetUrl = new URL(`https://docs.qq.com${req.url}`);
        const proxyReq = https.request(
          {
            hostname: targetUrl.hostname,
            port: 443,
            path: targetUrl.pathname + targetUrl.search,
            method: req.method,
            headers: { ...req.headers, host: 'docs.qq.com' },
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 200, {
              'Content-Type': proxyRes.headers['content-type'] || 'application/json; charset=utf-8',
              'Access-Control-Allow-Origin': '*',
            });
            proxyRes.pipe(res);
          },
        );
        proxyReq.on('error', (err: any) => {
          console.error('[WebServer] /openapi 代理失败:', err.message);
          res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ret: -1, msg: `代理请求失败: ${err.message}` }));
        });
        req.pipe(proxyReq);
        return;
      }

      // 防止路径遍历
      const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
      let filePath = path.join(distPath, safePath);

      // 如果是目录或文件不存在，回退到 index.html（SPA 路由）
      try {
        const stat = fs.statSync(filePath);
        if (stat.isDirectory()) {
          filePath = path.join(filePath, 'index.html');
        }
      } catch {
        filePath = path.join(distPath, 'index.html');
      }

      try {
        const data = fs.readFileSync(filePath);
        res.writeHead(200, {
          'Content-Type': getWebMimeType(filePath),
          'Cache-Control': 'no-cache',
        });
        res.end(data);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('404 Not Found');
      }
    });

    server.on('error', (err: any) => {
      console.error('[WebServer] 启动失败:', err);
      webServer = null;
      resolve({ success: false, message: `Web 服务器启动失败: ${err.message}` });
    });

    server.listen(WEB_PORT, '0.0.0.0', () => {
      webServer = server;
      serverStoppedByUser = false;
      console.log(`[WebServer] 内置 Web 服务器已启动，监听端口 ${WEB_PORT}`);
      resolve({ success: true, message: `Web 服务器已启动，监听端口 ${WEB_PORT}` });
    });
  });
}

/** 停止内置 Web 服务器 */
function stopWebServer(): Promise<{ success: boolean; message: string }> {
  return new Promise((resolve) => {
    if (!webServer) {
      resolve({ success: true, message: 'Web 服务器未在运行' });
      return;
    }
    // 捕获当前实例：2 秒内若状态自愈（server-status）重新拉起新服务，
    // 兜底定时器不得把「新」服务一起关掉。
    const closing = webServer;
    closing.close(() => {
      if (webServer === closing) webServer = null;
      console.log('[WebServer] 内置 Web 服务器已关闭');
      resolve({ success: true, message: 'Web 服务器已关闭' });
    });
    // 如果有未完成的连接，强制关闭
    setTimeout(() => {
      if (webServer === closing) {
        closing.closeAllConnections?.();
        webServer = null;
        resolve({ success: true, message: 'Web 服务器已强制关闭' });
      }
    }, 2000);
  });
}

/** 检查 Vite 进程是否存活 */
function isViteRunning(): boolean {
  // 打包模式：检查内置 Web 服务器
  if (!isDev && webServer) {
    return webServer.listening;
  }
  return viteProcess !== null && !viteProcess.killed;
}

/** 用户是否主动关闭了内置服务器（主动关闭后状态探测不再自动重启） */
let serverStoppedByUser = false;

/** 获取本机局域网 IP 地址（非回环、非虚拟网卡） */
function getLocalIP(): string {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    // 跳过虚拟网卡和 Loopback
    if (name.toLowerCase().includes('virtual') || name.toLowerCase().includes('loopback')) continue;
    const nets = interfaces[name];
    if (!nets) continue;
    for (const net of nets) {
      // 仅返回 IPv4 地址，跳过回环和内网地址 169.254.x.x
      if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254')) {
        return net.address;
      }
    }
  }
  return 'localhost';
}

/** 通过 HTTP 探测 Vite 服务器是否已就绪 */
function probeViteReady(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/`, (res) => {
      resolve(res.statusCode !== undefined);
      res.destroy();
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

/** 启动 Vite dev server */
async function startViteServer(): Promise<{ success: boolean; message: string }> {
  if (isViteRunning()) {
    return { success: true, message: '服务器已在运行中' };
  }

  // 打包模式：使用内置 HTTP 服务器提供静态文件服务（替代 npx vite）
  if (!isDev) {
    return await startWebServer();
  }

  try {
    // 开发模式：确定项目根目录
    const projectRoot = path.join(__dirname, '..');

    // 启动 Vite，监听所有网络接口
    viteProcess = spawn('npx', ['vite', '--host', '0.0.0.0', '--port', String(VITE_PORT)], {
      cwd: projectRoot,
      shell: true,
      stdio: 'pipe',
    });

    viteProcess.on('error', (err) => {
      console.error('[ViteServer] 启动失败:', err);
      viteProcess = null;
    });

    viteProcess.on('exit', (code) => {
      console.log(`[ViteServer] 进程退出，退出码: ${code}`);
      viteProcess = null;
    });

    // 轮询探测 Vite 是否就绪（最多等待 15 秒）
    const maxRetries = 15;
    const retryInterval = 1000;
    for (let i = 0; i < maxRetries; i++) {
      await new Promise((resolve) => setTimeout(resolve, retryInterval));
      if (!isViteRunning()) {
        return { success: false, message: '服务器进程已退出' };
      }
      const ready = await probeViteReady(VITE_PORT);
      if (ready) {
        return { success: true, message: `本地开发服务器已启动，监听端口 ${VITE_PORT}` };
      }
    }

    // 超时但进程仍在运行，再做最后一次探测确认
    if (isViteRunning()) {
      const finalCheck = await probeViteReady(VITE_PORT);
      if (finalCheck) {
        return { success: true, message: `本地开发服务器已启动，监听端口 ${VITE_PORT}` };
      }
      // 进程存活但 HTTP 未就绪，很可能是 npx/vite 启动失败（如缺少依赖）
      // 终止进程并返回失败，避免误报"运行中"
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(viteProcess!.pid), '/f', '/t'], { shell: true });
        } else {
          viteProcess!.kill('SIGTERM');
        }
      } catch { /* ignore */ }
      viteProcess = null;
      return { success: false, message: '服务器启动超时（进程已运行但 HTTP 未就绪，请检查项目环境是否完整）' };
    }
    return { success: false, message: '服务器启动超时' };
  } catch (err) {
    console.error('[ViteServer] 异常:', err);
    return { success: false, message: '服务器启动异常' };
  }
}

/** 停止 Vite dev server */
async function stopViteServer(): Promise<{ success: boolean; message: string }> {
  // 打包模式：关闭内置 HTTP 服务器
  if (!isDev && webServer) {
    serverStoppedByUser = true; // 用户主动关闭，状态探测时不再自动重启
    return await stopWebServer();
  }

  if (!isViteRunning()) {
    return { success: true, message: '服务器未在运行' };
  }

  try {
    // Windows 下需要 taskkill 终止进程树
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(viteProcess!.pid), '/f', '/t'], { shell: true });
    } else {
      viteProcess!.kill('SIGTERM');
    }

    // 等待进程退出
    await new Promise((resolve) => setTimeout(resolve, 1000));
    viteProcess = null;
    return { success: true, message: '本地开发服务器已关闭' };
  } catch (err) {
    console.error('[ViteServer] 关闭异常:', err);
    return { success: false, message: '服务器关闭异常' };
  }
}

// === 更新服务器进程管理 ===
let updateServerProcess: ChildProcess | null = null;
const UPDATE_SERVER_PORT = 8000;

// 共享更新目录：所有安装实例共用，位于 %APPDATA%/菇事通/updates/
// 避免每个安装实例各自服务旧版本文件，确保最新发布版本对所有客户端可见
const SHARED_DATA_DIR = path.join(app.getPath('appData'), '菇事通');
const SHARED_UPDATES_DIR = path.join(SHARED_DATA_DIR, 'updates');
const UPDATE_SERVER_LOG_PATH = path.join(app.getPath('userData'), 'update-server.log');
const TENCENT_DOCS_LOG_PATH = path.join(app.getPath('userData'), 'tencent-docs-write.log');
const DEBUG_LOG_PATH = path.join(app.getAppPath(), 'debug.log');

function formatDateForFile(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function readLogSection(title: string, filePath: string): string {
  const header = `\n\n========== ${title} ==========\n路径: ${filePath}\n\n`;
  try {
    if (!fs.existsSync(filePath)) {
      return `${header}[日志文件不存在]\n`;
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return `${header}[该路径不是文件]\n`;
    }
    const content = fs.readFileSync(filePath, 'utf-8');
    return `${header}${content || '[日志文件为空]\n'}`;
  } catch (err: any) {
    return `${header}[读取失败] ${err?.message || String(err)}\n`;
  }
}

function buildClientLogBundle(): string {
  const systemInfo = [
    '========== 客户端日志包 ==========',
    `导出时间: ${new Date().toISOString()}`,
    `应用名称: ${app.getName()}`,
    `应用版本: ${app.getVersion()}`,
    `Electron: ${process.versions.electron}`,
    `Chrome: ${process.versions.chrome}`,
    `Node.js: ${process.versions.node}`,
    `系统: ${os.type()} ${os.release()} (${process.platform} ${process.arch})`,
    `是否打包: ${app.isPackaged ? '是' : '否'}`,
    `userData: ${app.getPath('userData')}`,
    `appPath: ${app.getAppPath()}`,
  ].join('\n');

  return [
    systemInfo,
    readLogSection('更新服务器日志 update-server.log', UPDATE_SERVER_LOG_PATH),
    readLogSection('腾讯文档写入日志 tencent-docs-write.log', TENCENT_DOCS_LOG_PATH),
    readLogSection('应用调试日志 debug.log', DEBUG_LOG_PATH),
  ].join('');
}

async function downloadClientLogs(mainWindow: BrowserWindow): Promise<{ success: boolean; filePath?: string; message?: string; canceled?: boolean }> {
  try {
    const defaultName = `客户端日志_${formatDateForFile()}.txt`;
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '下载客户端日志',
      defaultPath: defaultName,
      filters: [
        { name: '文本文件', extensions: ['txt'] },
        { name: '日志文件', extensions: ['log'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });

    if (result.canceled || !result.filePath) {
      return { success: false, canceled: true, message: '用户取消了保存' };
    }

    fs.writeFileSync(result.filePath, buildClientLogBundle(), 'utf-8');
    dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: '日志下载完成',
      message: '客户端日志已保存',
      detail: result.filePath,
    });
    return { success: true, filePath: result.filePath, message: '客户端日志已保存' };
  } catch (err: any) {
    const message = `日志下载失败: ${err?.message || String(err)}`;
    dialog.showErrorBox('日志下载失败', message);
    return { success: false, message };
  }
}

function appendUpdateServerLog(message: string): void {
  try {
    const dir = path.dirname(UPDATE_SERVER_LOG_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      UPDATE_SERVER_LOG_PATH,
      `[${new Date().toISOString()}] ${message}\n`,
      'utf-8',
    );
  } catch {
    /* ignore */
  }
}

/**
 * 准备共享更新目录：
 * 1. 创建目录（如不存在）
 * 2. 确认共享目录中已有发布脚本写入的对应版本安装包
 * 3. 仅在安装包真实存在时按需生成 latest.yml
 *
 * 注意：不能把 process.execPath（已安装的应用本体）复制成安装包 ——
 * 它不是 NSIS 安装包，electron-updater 下载后无法执行安装。
 * 安装包统一由 scripts/release.mjs publish 写入共享目录。
 */
function prepareSharedUpdatesDir(): { success: boolean; message: string } {
  if (isDev) {
    return { success: true, message: '开发模式跳过共享目录准备' };
  }

  try {
    // 创建共享目录
    if (!fs.existsSync(SHARED_UPDATES_DIR)) {
      fs.mkdirSync(SHARED_UPDATES_DIR, { recursive: true });
      console.log(`[UpdateServer] 已创建共享更新目录: ${SHARED_UPDATES_DIR}`);
    }

    const appVersion = app.getVersion();
    const exeName = `MushroomTool-V${appVersion}.exe`;
    const sharedExePath = path.join(SHARED_UPDATES_DIR, exeName);
    const sharedYmlPath = path.join(SHARED_UPDATES_DIR, 'latest.yml');

    // 安装包由发布脚本负责写入；不存在时不要用应用本体冒充，也不生成 latest.yml
    if (!fs.existsSync(sharedExePath)) {
      const message = `共享目录暂无 ${exeName} 安装包（等待发布脚本写入），跳过 latest.yml 生成`;
      console.log(`[UpdateServer] ${message}`);
      return { success: true, message };
    }

    // 决定是否生成 latest.yml
    let shouldGenerateYml = false;

    if (!fs.existsSync(sharedYmlPath)) {
      // 首次运行：latest.yml 不存在，必须生成
      shouldGenerateYml = true;
      console.log('[UpdateServer] 共享目录无 latest.yml，首次生成');
    } else {
      try {
        const existingYml = fs.readFileSync(sharedYmlPath, 'utf-8');
        const versionMatch = existingYml.match(/^version:\s*(.+)$/m);
        const existingVersion = versionMatch ? versionMatch[1].trim() : '';

        if (existingVersion === appVersion) {
          // 版本一致：无需更新
          shouldGenerateYml = false;
        } else {
          // 版本不同：通过版本号比较判断是否应覆盖
          const cmp = compareVersions(appVersion, existingVersion);
          if (cmp > 0) {
            // 当前版本更新：生成新的 latest.yml
            shouldGenerateYml = true;
            console.log(`[UpdateServer] 当前版本 (${appVersion}) 比 latest.yml (${existingVersion}) 更新，更新 latest.yml`);
          } else {
            // 当前版本更旧：保留现有 latest.yml（防止旧版本覆盖新发布版本）
            shouldGenerateYml = false;
            console.log(`[UpdateServer] 当前版本 ${appVersion} 较旧或相同，保留 latest.yml (version ${existingVersion})`);
          }
        }
      } catch {
        shouldGenerateYml = true;
        console.log('[UpdateServer] 读取 latest.yml 失败，重新生成');
      }
    }

    if (shouldGenerateYml) {
      const fileBuffer = fs.readFileSync(sharedExePath);
      const sha512 = crypto.createHash('sha512').update(fileBuffer).digest('base64');
      const stats = fs.statSync(sharedExePath);
      const ymlContent = `version: ${appVersion}\nfiles:\n  - url: ${exeName}\n    sha512: ${sha512}\n    size: ${stats.size}\npath: ${exeName}\nsha512: ${sha512}\nreleaseDate: '${new Date().toISOString()}'\n`;
      fs.writeFileSync(sharedYmlPath, ymlContent, 'utf-8');
      console.log(`[UpdateServer] 已生成 latest.yml (version ${appVersion})`);
    }

    return { success: true, message: '共享更新目录已就绪' };
  } catch (err: any) {
    console.error('[UpdateServer] 准备共享更新目录失败:', err);
    return { success: false, message: `准备共享目录失败: ${err.message}` };
  }
}

/** 检查更新服务器进程是否存活 */
function isUpdateServerRunning(): boolean {
  return updateServerProcess !== null && !updateServerProcess.killed;
}

/** 通过 HTTP 探测更新服务器是否已就绪 */
function probeUpdateServerReady(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/`, (res) => {
      resolve(res.statusCode !== undefined);
      res.destroy();
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

/**
 * 检查端口是否已被占用（可能有外部进程在监听）
 * 用于检测旧客户端的更新服务器是否仍在运行
 */
async function isPortInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const testServer = http.createServer();
    testServer.once('error', () => {
      // 端口被占用
      resolve(true);
    });
    testServer.once('listening', () => {
      // 端口可用，关闭测试服务器
      testServer.close(() => resolve(false));
    });
    testServer.listen(port, '127.0.0.1');
  });
}

/** 比较两个语义化版本号（如 "0.1.8025" vs "0.1.802"）
 * @returns 1 表示 v1 > v2，-1 表示 v1 < v2，0 表示相等
 */
function compareVersions(v1: string, v2: string): number {
  const parts1 = v1.split('.').map((n) => parseInt(n, 10) || 0);
  const parts2 = v2.split('.').map((n) => parseInt(n, 10) || 0);
  const maxLen = Math.max(parts1.length, parts2.length);
  for (let i = 0; i < maxLen; i++) {
    const p1 = parts1[i] || 0;
    const p2 = parts2[i] || 0;
    if (p1 > p2) return 1;
    if (p1 < p2) return -1;
  }
  return 0;
}

/** 启动更新服务器 */
async function startUpdateServer(): Promise<{ success: boolean; message: string }> {
  if (isUpdateServerRunning()) {
    return { success: true, message: '更新服务器已在运行中' };
  }

  // 启动前检查：端口 8000 是否已被外部进程占用
  // 如果端口已被占用且 HTTP 探测成功，说明旧客户端的更新服务器仍在运行，直接复用
  const portInUse = await isPortInUse(UPDATE_SERVER_PORT);
  if (portInUse) {
    const isReady = await probeUpdateServerReady(UPDATE_SERVER_PORT);
    if (isReady) {
      console.log('[UpdateServer] 端口 8000 已被外部服务器占用且响应正常，复用现有服务器');
      return { success: true, message: '更新服务器已在运行中（外部进程）' };
    }
    // 端口被占用但 HTTP 无响应，继续启动一定会失败，直接返回明确原因，避免前端长时间卡在“启动中”。
    const message = `端口 ${UPDATE_SERVER_PORT} 已被占用但无 HTTP 响应，请关闭占用该端口的程序后重试`;
    console.warn(`[UpdateServer] ${message}`);
    appendUpdateServerLog(message);
    return { success: false, message };
  }

  try {
    // 确定更新服务器脚本路径
    // 开发模式：项目根目录下的 update-server/server.mjs
    // 打包模式：extraResources 中的 update-server/server.mjs
    const serverScript = isDev
      ? path.join(__dirname, '..', 'update-server', 'server.mjs')
      : path.join(process.resourcesPath, 'update-server', 'server.mjs');

    // 检查脚本是否存在
    if (!fs.existsSync(serverScript)) {
      return { success: false, message: '未找到更新服务器脚本: ' + serverScript };
    }

    // 打包模式下：准备共享更新目录（%APPDATA%/菇事通/updates/）
    // 使用共享目录确保所有安装实例服务同一份更新文件，避免旧版本覆盖新发布版本
    if (!isDev) {
      const prepResult = prepareSharedUpdatesDir();
      if (!prepResult.success) {
        console.warn(`[UpdateServer] ${prepResult.message}（继续尝试启动服务器）`);
      }
    }

    // 启动更新服务器
    // 打包后系统可能没有 node，使用 Electron 自身以 Node.js 模式运行
    const nodeExecutable = isDev ? 'node' : process.execPath;
    const env = isDev
      ? { ...process.env }
      : {
          ...process.env,
          ELECTRON_RUN_AS_NODE: '1',
          // 设置 NODE_PATH 让更新服务器能找到 asar 内的依赖模块
          NODE_PATH: [
            path.join(process.resourcesPath, 'app.asar', 'node_modules'),
            path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules'),
            process.env.NODE_PATH || '',
          ].filter(Boolean).join(path.delimiter),
          // 指定共享更新目录作为 Web 根目录，使服务器从 %APPDATA% 提供更新文件
          UPDATES_WEB_ROOT: SHARED_DATA_DIR,
        };

    appendUpdateServerLog(`准备启动更新服务器: exe=${nodeExecutable}, script=${serverScript}, cwd=${path.dirname(serverScript)}`);

    // 以 detached 模式启动更新服务器，使其在 Electron 客户端关闭后仍可长期运行
    // 这样即使关闭客户端窗口，更新服务器仍在后台提供更新检测服务
    // stdio 重定向到日志文件（detached 模式下 pipe 会在父进程退出后失效）
    const logStream = fs.createWriteStream(UPDATE_SERVER_LOG_PATH, { flags: 'a' });
    updateServerProcess = spawn(nodeExecutable, [serverScript], {
      cwd: path.dirname(serverScript),
      shell: false,
      stdio: ['ignore', logStream, logStream],
      env,
      detached: true,
    });

    // 调用 unref() 允许父进程退出时不等待子进程（子进程继续在后台运行）
    updateServerProcess.unref();

    // 日志已直接写入文件，这里仅在控制台打印提示
    updateServerProcess.on('spawn', () => {
      console.log(`[UpdateServer] 已以 detached 模式启动，日志写入: ${UPDATE_SERVER_LOG_PATH}`);
    });

    updateServerProcess.on('error', (err) => {
      console.error('[UpdateServer] 启动失败:', err);
      appendUpdateServerLog(`启动失败: ${err.message}`);
      updateServerProcess = null;
    });

    updateServerProcess.on('exit', (code) => {
      console.log(`[UpdateServer] 进程退出，退出码: ${code}`);
      appendUpdateServerLog(`进程退出，退出码: ${code}`);
      updateServerProcess = null;
    });

    // 轮询探测更新服务器是否就绪（最多等待 10 秒）
    const maxRetries = 10;
    const retryInterval = 1000;
    for (let i = 0; i < maxRetries; i++) {
      await new Promise((resolve) => setTimeout(resolve, retryInterval));
      if (!isUpdateServerRunning()) {
        // 进程已退出，但可能是端口被旧服务器占用导致崩溃
        // 检查端口是否仍在提供 HTTP 服务（旧服务器仍在运行）
        const stillReady = await probeUpdateServerReady(UPDATE_SERVER_PORT);
        if (stillReady) {
          console.log('[UpdateServer] 新进程已退出，但端口 8000 仍有服务器响应，复用现有服务器');
          return { success: true, message: '更新服务器已在运行中（外部进程）' };
        }
        const message = '更新服务器进程已退出，请查看 update-server.log';
        appendUpdateServerLog(message);
        return { success: false, message };
      }
      const ready = await probeUpdateServerReady(UPDATE_SERVER_PORT);
      if (ready) {
        return { success: true, message: `更新服务器已启动，监听端口 ${UPDATE_SERVER_PORT}` };
      }
    }

    // 超时但进程仍在运行，视为启动成功
    if (isUpdateServerRunning()) {
      return { success: true, message: `更新服务器已启动，监听端口 ${UPDATE_SERVER_PORT}` };
    }
    appendUpdateServerLog('更新服务器启动超时');
    return { success: false, message: '更新服务器启动超时，请查看 update-server.log' };
  } catch (err) {
    console.error('[UpdateServer] 异常:', err);
    appendUpdateServerLog(`启动异常: ${err instanceof Error ? err.message : String(err)}`);
    return { success: false, message: '更新服务器启动异常，请查看 update-server.log' };
  }
}

/** 停止更新服务器 */
async function stopUpdateServer(): Promise<{ success: boolean; message: string }> {
  // 情况一：由当前客户端实例启动的更新服务器进程
  if (isUpdateServerRunning()) {
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(updateServerProcess!.pid), '/f', '/t'], { shell: true });
      } else {
        updateServerProcess!.kill('SIGTERM');
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
      updateServerProcess = null;
      return { success: true, message: '更新服务器已关闭' };
    } catch (err) {
      console.error('[UpdateServer] 关闭异常:', err);
      return { success: false, message: '更新服务器关闭异常' };
    }
  }

  // 情况二：更新服务器由之前的客户端实例以 detached 模式启动并仍在运行
  // 此时 updateServerProcess 为 null，但端口 8000 仍被占用且 HTTP 响应正常
  const httpReady = await probeUpdateServerReady(UPDATE_SERVER_PORT);
  if (!httpReady) {
    return { success: true, message: '更新服务器未在运行' };
  }

  // 通过端口查找并终止进程（Windows: netstat + taskkill；其他: lsof + kill）
  try {
    const killed = await killProcessByPort(UPDATE_SERVER_PORT);
    if (killed) {
      return { success: true, message: '更新服务器已关闭（外部进程）' };
    }
    return { success: false, message: '无法定位更新服务器进程，请手动关闭' };
  } catch (err) {
    console.error('[UpdateServer] 关闭外部进程异常:', err);
    return { success: false, message: '更新服务器关闭异常' };
  }
}

/**
 * 终止占用指定端口的进程（用于关闭 detached 模式启动的外部更新服务器）
 * @returns 是否成功终止
 */
async function killProcessByPort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      // Windows: netstat 查找占用端口的 PID，再用 taskkill 终止
      const netstat = spawn('netstat', ['-ano', '-p', 'tcp'], { shell: true });
      let output = '';
      netstat.stdout?.on('data', (d) => { output += d.toString(); });
      netstat.on('close', () => {
        const lines = output.split('\n');
        const pidSet = new Set<number>();
        for (const line of lines) {
          // 匹配 LISTENING 行，格式类似：TCP 0.0.0.0:8000 0.0.0.0:0 LISTENING 12345
          const m = line.match(/:\s*(\d+)\s+\S+\s+LISTENING\s+(\d+)/i);
          if (m && parseInt(m[1], 10) === port) {
            pidSet.add(parseInt(m[2], 10));
          }
        }
        if (pidSet.size === 0) {
          resolve(false);
          return;
        }
        let allKilled = true;
        let remaining = pidSet.size;
        pidSet.forEach((pid) => {
          spawn('taskkill', ['/pid', String(pid), '/f', '/t'], { shell: true }).on('close', () => {
            remaining--;
            if (remaining === 0) resolve(allKilled);
          }).on('error', () => {
            allKilled = false;
            remaining--;
            if (remaining === 0) resolve(allKilled);
          });
        });
      });
      netstat.on('error', () => resolve(false));
    } else {
      // macOS/Linux: lsof 查找占用端口的 PID
      const lsof = spawn('lsof', ['-ti', `tcp:${port}`], { shell: true });
      let output = '';
      lsof.stdout?.on('data', (d) => { output += d.toString(); });
      lsof.on('close', () => {
        const pids = output.trim().split('\n').filter(Boolean);
        if (pids.length === 0) { resolve(false); return; }
        const kill = spawn('kill', ['-9', ...pids], { shell: true });
        kill.on('close', () => resolve(true));
        kill.on('error', () => resolve(false));
      });
      lsof.on('error', () => resolve(false));
    }
  });
}

/**
 * 首次启动时，将安装包内附带的种子数据（历史 localStorage）
 * 复制到用户的 %APPDATA% 目录，实现历史数据继承。
 * 仅在目标目录不存在或为空时执行，避免覆盖用户已有数据。
 */
function migrateSeedData() {
  try {
    // 用户数据目录：%APPDATA%\<appName>
    const userDataDir = app.getPath('userData');
    const targetLocalStorageDir = path.join(userDataDir, 'Local Storage', 'leveldb');

    // 若目标已存在 leveldb 数据（用户已有数据），则跳过迁移
    if (fs.existsSync(targetLocalStorageDir)) {
      const existingFiles = fs.readdirSync(targetLocalStorageDir).filter(
        (f) => !f.endsWith('.log') && f !== 'LOCK' && f !== 'LOG' && f !== 'LOG.old'
      );
      if (existingFiles.length > 0) {
        console.log('[SeedData] 目标目录已有数据，跳过迁移');
        return;
      }
    }

    // 定位安装包内种子数据目录：resources/seed-data
    let seedDataDir: string;
    if (isDev) {
      seedDataDir = path.join(__dirname, '..', 'electron', 'seed-data');
    } else {
      seedDataDir = path.join(process.resourcesPath, 'seed-data');
    }

    const seedLocalStorageDir = path.join(seedDataDir, 'Local Storage', 'leveldb');

    if (!fs.existsSync(seedLocalStorageDir)) {
      console.log('[SeedData] 未找到种子数据目录，跳过迁移');
      return;
    }

    // 确保目标目录存在
    fs.mkdirSync(targetLocalStorageDir, { recursive: true });

    // 复制种子数据文件
    const files = fs.readdirSync(seedLocalStorageDir);
    let copiedCount = 0;
    for (const file of files) {
      // 跳过 LOCK 文件，避免数据库锁定问题
      if (file === 'LOCK') continue;
      const srcFile = path.join(seedLocalStorageDir, file);
      const dstFile = path.join(targetLocalStorageDir, file);
      const stat = fs.statSync(srcFile);
      if (stat.isFile()) {
        fs.copyFileSync(srcFile, dstFile);
        copiedCount++;
      }
    }
    console.log(`[SeedData] 迁移完成，已复制 ${copiedCount} 个文件到 ${targetLocalStorageDir}`);
  } catch (err) {
    console.error('[SeedData] 迁移失败:', err);
  }
}

/** 尝试卸载应用 */
async function uninstallApp(parentWindow: BrowserWindow) {
  const result = await dialog.showMessageBox(parentWindow, {
    type: 'warning',
    title: '卸载确认',
    message: '确定要卸载「壹朵蘑菇 办公系统」吗？',
    detail: '卸载后，应用及其所有本地数据将被删除。此操作不可恢复。',
    buttons: ['取消', '确定卸载'],
    defaultId: 0,
    cancelId: 0,
  });

  if (result.response !== 1) return;

  if (isDev) {
    await dialog.showMessageBox(parentWindow, {
      type: 'info',
      title: '提示',
      message: '开发模式下无法卸载',
      detail: '请使用生产环境打包后的应用进行卸载测试。',
    });
    return;
  }

  // 尝试查找安装目录下的卸载程序
  const exePath = app.getPath('exe');
  const installDir = path.dirname(exePath);

  const possibleNames = [
    // executableName = MoguAdmin → NSIS 默认卸载器名为 Uninstall MoguAdmin.exe
    'Uninstall MoguAdmin.exe',
    'Uninstall 壹朵蘑菇 办公系统.exe',
    'Uninstall.exe',
    'uninstall.exe',
  ];

  for (const name of possibleNames) {
    const uninstallerPath = path.join(installDir, name);
    if (fs.existsSync(uninstallerPath)) {
      // 启动卸载程序（分离进程，避免被一同终止）
      spawn('"' + uninstallerPath + '"', [], {
        detached: true,
        shell: true,
      });
      // 延迟退出当前应用，给卸载程序启动留出时间
      setTimeout(() => app.quit(), 500);
      return;
    }
  }

  // 未找到卸载程序，引导用户到 Windows 应用设置
  const openSettings = await dialog.showMessageBox(parentWindow, {
    type: 'info',
    title: '打开卸载界面',
    message: '未在本地找到卸载程序',
    detail: '将打开 Windows 的「应用和功能」设置页面，您可以在那里找到并卸载本应用。',
    buttons: ['取消', '打开应用设置'],
    defaultId: 1,
  });

  if (openSettings.response === 1) {
    shell.openExternal('ms-settings:appsfeatures');
  }
}

/** 显示并激活主窗口 */
function showMainWindow(mainWindow: BrowserWindow) {
  if (mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}

/** 初始化系统托盘：点击窗口 X 时隐藏到托盘，托盘中可恢复或退出 */
function setupTray(mainWindow: BrowserWindow) {
  if (tray) return;

  const iconPath = path.join(__dirname, isDev ? '../public/icon.png' : '../public/icon.png');
  tray = new Tray(iconPath);
  tray.setToolTip('壹朵蘑菇 办公系统');
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: '打开主窗口',
      click: () => showMainWindow(mainWindow),
    },
    { type: 'separator' },
    {
      label: '退出应用',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]));

  tray.on('click', () => showMainWindow(mainWindow));
  tray.on('double-click', () => showMainWindow(mainWindow));
}

// ============================================================
// 独立悬浮窗口（2026-10-13 新增）
//
// 「人员出勤查询」「待完成任务备忘录」以系统级窗口打开：
//   - 无边框 + 自绘标题栏（渲染侧 .float 页面），可拖到桌面任意位置
//   - 可置顶 / 最小化 / 独立关闭，与主窗口互不阻塞（非模态、无父子关系）
//   - 位置与尺寸按功能 key 记忆（userData/float-window-bounds.json）
// 窗口内的数据读取由渲染进程直连本地存储完成，主进程只负责窗体管理。
// ============================================================

interface FloatWindowRequest {
  key: string;
  title?: string;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  route?: string;
  /** 2026-12-24：打开时默认置顶（AI 助手悬浮窗） */
  alwaysOnTop?: boolean;
}

/** 允许独立开窗的功能键（与渲染侧 FLOAT_FEATURES 保持一致） */
// 2026-12-12：双孢菇生产部复刻「出勤查询 / 任务记录」两个独立窗口
const FLOAT_WINDOW_KEYS = new Set([
  'attendance-query',
  'task-memo',
  'bsm-attendance-query',
  'bsm-task-memo',
  'ai-assistant',
]);
const floatWindows = new Map<string, BrowserWindow>();
const floatBoundsTimers = new Map<string, ReturnType<typeof setTimeout>>();

function floatBoundsPath(): string {
  return path.join(app.getPath('userData'), 'float-window-bounds.json');
}

function readFloatBounds(): Record<string, { x?: number; y?: number; width?: number; height?: number }> {
  try {
    const raw = fs.readFileSync(floatBoundsPath(), 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveFloatBounds(key: string, win: BrowserWindow): void {
  try {
    if (win.isDestroyed() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return;
    const all = readFloatBounds();
    all[key] = win.getBounds();
    fs.writeFileSync(floatBoundsPath(), JSON.stringify(all), 'utf-8');
  } catch {
    /* 位置记忆失败不影响功能 */
  }
}

function scheduleSaveFloatBounds(key: string, win: BrowserWindow): void {
  const timer = floatBoundsTimers.get(key);
  if (timer) clearTimeout(timer);
  floatBoundsTimers.set(key, setTimeout(() => {
    floatBoundsTimers.delete(key);
    saveFloatBounds(key, win);
  }, 400));
}

/** 历史坐标是否仍落在任一显示器的可见工作区内 */
function isBoundsVisible(bounds: { x: number; y: number; width: number; height: number }): boolean {
  try {
    return screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return (
        bounds.x < a.x + a.width &&
        bounds.x + bounds.width > a.x &&
        bounds.y < a.y + a.height &&
        bounds.y + bounds.height > a.y
      );
    });
  } catch {
    return false;
  }
}

function loadFloatRoute(win: BrowserWindow, route: string): void {
  const hash = route.startsWith('/') ? route : `/${route}`;
  if (isDev) {
    win.loadURL(`http://localhost:8001/#${hash}`);
  } else {
    win.loadFile(path.join(resolveWebRoot(), 'index.html'), { hash });
  }
}

/** 注册独立悬浮窗口相关 IPC（在 createWindow 内调用一次） */
function setupFloatWindowHandlers(): void {
  // 打开（或复用并聚焦）指定功能的独立窗口
  ipcMain.handle('float-window-open', (_event, raw: FloatWindowRequest) => {
    try {
      const key = String(raw?.key || '');
      if (!FLOAT_WINDOW_KEYS.has(key)) {
        return { success: false, error: `不支持的功能：${key || '(空)'}` };
      }

      const existing = floatWindows.get(key);
      if (existing && !existing.isDestroyed()) {
        if (existing.isMinimized()) existing.restore();
        existing.show();
        existing.focus();
        return { success: true, reused: true };
      }

      const saved = readFloatBounds()[key] || {};
      const width = Number(saved.width) || Number(raw?.width) || 900;
      const height = Number(saved.height) || Number(raw?.height) || 640;

      const win = new BrowserWindow({
        width,
        height,
        ...(typeof saved.x === 'number' && typeof saved.y === 'number' ? { x: saved.x, y: saved.y } : {}),
        minWidth: Number(raw?.minWidth) || 380,
        minHeight: Number(raw?.minHeight) || 300,
        title: raw?.title || '壹朵蘑菇 办公系统',
        icon: path.join(__dirname, isDev ? '../public/icon.png' : '../public/icon.png'),
        frame: false,          // 自绘标题栏（渲染侧 FloatWindowShell 提供拖动区域）
        show: false,
        alwaysOnTop: raw?.alwaysOnTop === true,
        resizable: true,
        maximizable: true,
        fullscreenable: false,
        backgroundColor: '#ffffff',
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          nodeIntegration: false,
          contextIsolation: true,
        },
      });

      // 历史坐标落在已移除的显示器上 → 回到主屏居中，避免窗口"打开即消失"
      if (typeof saved.x === 'number' && typeof saved.y === 'number') {
        if (!isBoundsVisible({ x: saved.x, y: saved.y, width, height })) {
          win.center();
        }
      }

      loadFloatRoute(win, raw?.route || `/float/${key}`);
      win.once('ready-to-show', () => win.show());
      win.on('resize', () => scheduleSaveFloatBounds(key, win));
      win.on('move', () => scheduleSaveFloatBounds(key, win));
      win.on('closed', () => {
        floatWindows.delete(key);
        const timer = floatBoundsTimers.get(key);
        if (timer) clearTimeout(timer);
        floatBoundsTimers.delete(key);
      });

      floatWindows.set(key, win);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  // 浮窗自身的窗口操作（按 sender 定位窗口，无需传 key）
  ipcMain.handle('float-window-self-action', (event, action: string, value?: boolean) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { success: false, error: '窗口不存在' };
    if (action === 'close') {
      win.close();
      return { success: true };
    }
    if (action === 'minimize') {
      win.minimize();
      return { success: true };
    }
    if (action === 'set-always-on-top') {
      const flag = value === true;
      win.setAlwaysOnTop(flag);
      return { success: true, alwaysOnTop: win.isAlwaysOnTop() };
    }
    return { success: false, error: `未知操作：${action}` };
  });

  // 主窗口隐藏到托盘时，浮窗保持可用（用户可在浮窗中继续查询），不随主窗口隐藏
  app.on('will-quit', () => {
    for (const win of floatWindows.values()) {
      if (!win.isDestroyed()) win.destroy();
    }
    floatWindows.clear();
  });
}

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 600,
    title: '壹朵蘑菇 办公系统',
    icon: path.join(__dirname, isDev ? '../public/icon.png' : '../public/icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindowRef = mainWindow;
  mainWindow.on('closed', () => {
    if (mainWindowRef === mainWindow) mainWindowRef = null;
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  /**
   * F5 刷新兜底（2026-11-27）
   *
   * 客户端是 file:// 加载打包好的 dist，浏览器那套 Ctrl+Shift+R 不起作用；
   * 菜单里已加 Ctrl+R / Ctrl+Shift+R，这里再补一个 F5（Shift+F5 = 忽略缓存）。
   */
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'F5') return;
    event.preventDefault();
    if (input.control || input.shift) {
      mainWindow.webContents.reloadIgnoringCache();
    } else {
      mainWindow.webContents.reload();
    }
  });

  if (isDev) {
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.webContents.on('console-message', (_event, level, message) => {
      const levelMap: Record<number, string> = { 0: 'info', 1: 'warn', 2: 'error' };
      console.log(`[Renderer ${levelMap[level] || level}] ${message}`);
    });

    mainWindow.webContents.on('render-process-gone', (_event, details) => {
      console.error('Renderer process gone:', details);
    });
  }

  if (isDev) {
    mainWindow.loadURL('http://localhost:8001');
  } else {
    mainWindow.loadFile(path.join(resolveWebRoot(), 'index.html'));
  }

  setupTray(mainWindow);

  // 独立悬浮窗口（人员出勤查询 / 待完成任务备忘录）
  setupFloatWindowHandlers();

  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    event.preventDefault();
    mainWindow.hide();
    mainWindow.setSkipTaskbar(true);
  });

  mainWindow.on('show', () => {
    mainWindow.setSkipTaskbar(false);
  });

  mainWindow.webContents.setWindowOpenHandler((details) => {
    // 使用 Windows start 命令打开外部 URL，避免 shell.openExternal 编码 URL 路径
    const url = details.url;
    // 防御：空 URL / about:blank（如 window.open('') 的打印、预览场景）不交给系统打开，
    // 否则 shell.openExternal('') 在 Windows 上会异常并可能拖垮主进程。
    if (!url || url === 'about:blank') {
      return { action: 'deny' };
    }
    if (url.startsWith('http://') || url.startsWith('https://')) {
      exec(`start "" "${url}"`);
    } else {
      shell.openExternal(url).catch(() => {
        /* 忽略非法/无法打开的 URL，避免 unhandled rejection */
      });
    }
    return { action: 'deny' };
  });

  // IPC: 打开外部 URL（用于 OAuth 授权等场景，避免 window.open 编码问题）
  ipcMain.handle('open-external', async (_event, url: string) => {
    if (!url || typeof url !== 'string') return { success: false, error: '无效的 URL' };
    try {
      exec(`start "" "${url}"`);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  // IPC: HTTP 代理（绕过渲染进程的 CORS 限制，用于腾讯文档 API 等外部请求）
  ipcMain.handle('http-proxy', async (_event, options: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string;
  }): Promise<{ success: boolean; status?: number; statusText?: string; data?: string; error?: string }> => {
    const { url, method = 'GET', headers = {}, body } = options;
    if (!url) return { success: false, error: 'url 不能为空' };

    return new Promise((resolve) => {
      const urlObj = new URL(url);
      const isHttps = urlObj.protocol === 'https:';
      const reqModule = isHttps ? https : http;

      const reqOptions = {
        hostname: urlObj.hostname,
        port: urlObj.port || (isHttps ? 443 : 80),
        path: urlObj.pathname + urlObj.search,
        method,
        headers: { ...headers },
      };

      const req = reqModule.request(reqOptions, (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          resolve({
            success: res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            statusText: res.statusMessage,
            data,
          });
        });
      });

      req.on('error', (err) => {
        resolve({ success: false, error: err.message });
      });

      if (body && (method === 'POST' || method === 'PUT' || method === 'PATCH')) {
        req.write(body);
      }
      req.end();
    });
  });

  // 初始化自动更新
  setupAutoUpdater(mainWindow);

  // IPC: 渲染进程请求卸载
  ipcMain.handle('app-uninstall', () => uninstallApp(mainWindow));

  // IPC: Vite 开发服务器管理
  ipcMain.handle('server-start', async () => {
    return await startViteServer();
  });
  ipcMain.handle('server-stop', async () => {
    return await stopViteServer();
  });
  ipcMain.handle('server-status', async () => {
    // 自愈：打包模式下若内置服务器未运行（如启动时端口被占用导致绑定失败），
    // 且不是用户主动关闭的，则自动重新拉起，避免永久卡在「功能维护中」页面
    if (!isViteRunning()) {
      if (!isDev && !serverStoppedByUser) {
        const result = await startWebServer();
        if (result.success) {
          console.log('[ViteServer] 状态探测时自动恢复内置 Web 服务器');
          return { running: true };
        }
        console.warn(`[ViteServer] 状态探测时自动恢复失败: ${result.message}`);
      }
      return { running: false };
    }
    // 先检查进程是否存活，再通过 HTTP 探测确认服务器实际可用
    // 端口按运行模式区分：开发模式探 Vite(8001)，打包模式探内置静态服务器(5173)
    const httpReady = await probeViteReady(isDev ? VITE_PORT : WEB_PORT);
    if (!httpReady) {
      // 进程存活但 HTTP 未响应，可能已崩溃但进程未退出
      // 清理进程引用，避免下次误报
      // 注意：不主动 kill 进程，仅清除引用让状态显示为"未启动"
      console.warn('[ViteServer] 进程存活但 HTTP 探测失败，状态标记为未运行');
    }
    return { running: httpReady };
  });

  // IPC: 更新服务器管理
  ipcMain.handle('update-server-start', async () => {
    return await startUpdateServer();
  });
  ipcMain.handle('update-server-stop', async () => {
    return await stopUpdateServer();
  });
  ipcMain.handle('update-server-status', async () => {
    const httpReady = await probeUpdateServerReady(UPDATE_SERVER_PORT);
    if (httpReady) return { running: true };
    if (!isUpdateServerRunning()) return { running: false };
    return { running: httpReady };
  });

  // IPC: 更新服务器地址配置（供局域网其他客户端使用）
  ipcMain.handle('get-update-server-url', () => {
    return { url: UPDATE_SERVER_URL };
  });

  ipcMain.handle('set-update-server-url', async (_event, url: string) => {
    if (!url || typeof url !== 'string') {
      return { success: false, error: '地址不能为空' };
    }
    // 格式校验
    if (!/^https?:\/\//.test(url)) {
      return { success: false, error: '地址必须以 http:// 或 https:// 开头' };
    }
    // 去掉末尾斜杠，确保拼接路径正确
    const normalizedUrl = url.replace(/\/+$/, '');
    // 2026-11-26：办公室主机已停用；2026-12-14 起 Tailscale 域名（*.ts.net）一并停用
    if (isDisabledUpdateServer(normalizedUrl)) {
      return {
        success: false,
        error: '该地址已停用（办公室主机 / Tailscale 内网地址不可用），请填写公网域名',
      };
    }
    UPDATE_SERVER_URL = normalizedUrl;
    const saved = saveUpdateConfig(normalizedUrl);
    // 重新获取 Token 并配置 autoUpdater
    try {
      const token = await ensureValidToken(normalizedUrl);
      const authUrl = buildAuthURL(resolveFeedBaseURL(normalizedUrl), token);
      autoUpdater.setFeedURL({
        provider: 'generic',
        url: authUrl,
        channel: 'latest',
      });
    } catch {
      // ignore config error
    }
    return { success: true, url: normalizedUrl, persisted: saved };
  });

  ipcMain.handle('get-local-ip', () => {
    return { ip: getLocalIP() };
  });

  // IPC: 暴露 resourcesPath 供渲染进程使用
  ipcMain.handle('get-resources-path', () => {
    return process.resourcesPath;
  });

  // IPC: 保存数据到本地文件
  ipcMain.handle('save-data-file', async (_event, options: { defaultName: string; data: string; filters?: { name: string; extensions: string[] }[] }) => {
    try {
      const result = await dialog.showSaveDialog(mainWindow, {
        title: '选择保存位置',
        defaultPath: options.defaultName,
        filters: options.filters || [
          { name: 'Excel 文件', extensions: ['xlsx'] },
          { name: 'CSV 文件', extensions: ['csv'] },
          { name: 'JSON 文件', extensions: ['json'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, canceled: true, message: '用户取消了保存' };
      }

      fs.writeFileSync(result.filePath, options.data, 'utf-8');
      return { success: true, message: '文件已保存', filePath: result.filePath };
    } catch (err: any) {
      return { success: false, message: `保存失败: ${err.message}` };
    }
  });

  // IPC: 读取本地文件
  ipcMain.handle('read-data-file', async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择文件',
        filters: [
          { name: 'Excel 文件', extensions: ['xlsx'] },
          { name: 'CSV 文件', extensions: ['csv'] },
          { name: 'JSON 文件', extensions: ['json'] },
          { name: '所有文件', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, canceled: true, message: '用户取消了选择' };
      }

      const filePath = result.filePaths[0];
      const data = fs.readFileSync(filePath, 'utf-8');
      return { success: true, data, filePath };
    } catch (err: any) {
      return { success: false, message: `读取失败: ${err.message}` };
    }
  });

  // IPC: 保存 .mogubak 备份包（二进制 zip）
  // data 为 Uint8Array（structured clone 传输）；savePath 传入时静默直写（自动兜底备份），否则弹保存对话框
  ipcMain.handle('export-backup-file', async (_event, options: { defaultName: string; data: Uint8Array; savePath?: string }) => {
    try {
      let targetPath = options.savePath;
      if (!targetPath) {
        const result = await dialog.showSaveDialog(mainWindow, {
          title: '保存备份包',
          defaultPath: options.defaultName,
          filters: [
            { name: '壹朵蘑菇办公系统备份包', extensions: ['mogubak'] },
            { name: '所有文件', extensions: ['*'] },
          ],
        });
        if (result.canceled || !result.filePath) {
          return { success: false, canceled: true, message: '用户取消了保存' };
        }
        targetPath = result.filePath;
      }
      await fs.promises.writeFile(targetPath, Buffer.from(options.data));
      return { success: true, message: '备份包已保存', filePath: targetPath };
    } catch (err: any) {
      return { success: false, message: `保存失败: ${err.message}` };
    }
  });

  // IPC: 全量备份（2026-12-20）默认主文件夹 / 选择主文件夹 / 写入加密备份包
  ipcMain.handle('full-backup-default-folder', () => {
    try {
      return { success: true, folderPath: path.join(app.getPath('documents'), '菇事通全量备份') };
    } catch (err: any) {
      return { success: false, message: `获取默认文件夹失败: ${err.message}` };
    }
  });

  ipcMain.handle('full-backup-pick-folder', async (_event, options?: { defaultPath?: string }) => {
    try {
      const fallback = path.join(app.getPath('documents'), '菇事通全量备份');
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择全量备份主文件夹',
        defaultPath: options?.defaultPath || fallback,
        properties: ['openDirectory', 'createDirectory'],
        buttonLabel: '选择此文件夹',
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, canceled: true, message: '用户取消了选择' };
      }
      return { success: true, folderPath: result.filePaths[0] };
    } catch (err: any) {
      return { success: false, message: `选择文件夹失败: ${err.message}` };
    }
  });

  ipcMain.handle('full-backup-write-file', async (_event, options: {
    folderPath: string;
    subFolder: string;
    fileName: string;
    data: Uint8Array;
  }) => {
    try {
      if (!options?.folderPath || !options?.subFolder || !options?.fileName) {
        return { success: false, message: '参数不完整' };
      }
      const cleanSeg = (s: string) => s.replace(/[\\/:*?"<>|\r\n]/g, '_').replace(/^\.+$/, '_').trim();
      const safeSub = cleanSeg(options.subFolder);
      const safeName = cleanSeg(options.fileName);
      if (!safeSub || !safeName) return { success: false, message: '文件名不合法' };
      const root = path.resolve(options.folderPath);
      const dir = path.resolve(root, safeSub);
      if (dir !== root && !dir.startsWith(root + path.sep)) {
        return { success: false, message: '路径越界，已拒绝写入' };
      }
      let targetPath = path.resolve(dir, safeName);
      if (!targetPath.startsWith(dir + path.sep)) {
        return { success: false, message: '路径越界，已拒绝写入' };
      }
      await fs.promises.mkdir(dir, { recursive: true });
      // 同名文件不覆盖：自动追加序号
      const ext = path.extname(safeName);
      const base = safeName.slice(0, safeName.length - ext.length);
      let seq = 1;
      while (fs.existsSync(targetPath)) {
        targetPath = path.resolve(dir, `${base}_${seq}${ext}`);
        seq++;
      }
      await fs.promises.writeFile(targetPath, Buffer.from(options.data));
      return { success: true, filePath: targetPath, message: '备份包已保存' };
    } catch (err: any) {
      return { success: false, message: `写入失败: ${err.message}` };
    }
  });

  // IPC: 选择并读取 .mogubak 备份包（返回二进制字节）
  ipcMain.handle('import-backup-file', async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择备份包文件',
        filters: [
          { name: '壹朵蘑菇办公系统备份包', extensions: ['mogubak'] },
          { name: '所有文件', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, canceled: true, message: '用户取消了选择' };
      }
      const filePath = result.filePaths[0];
      const buffer = await fs.promises.readFile(filePath);
      return { success: true, data: new Uint8Array(buffer), filePath };
    } catch (err: any) {
      return { success: false, message: `读取失败: ${err.message}` };
    }
  });

  // IPC: 选择Excel文件（返回文件路径）
  ipcMain.handle('select-excel-file', async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择 Excel 文件',
        filters: [
          { name: 'Excel 文件', extensions: ['xlsx', 'xls'] },
          { name: '所有文件', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, canceled: true };
      }

      return { success: true, filePath: result.filePaths[0] };
    } catch (err: any) {
      return { success: false, message: `选择文件失败: ${err.message}` };
    }
  });

  // IPC: 选择多个 Excel 文件（返回文件路径列表）
  ipcMain.handle('select-excel-files', async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择 Excel 汇总表',
        filters: [
          { name: 'Excel 文件', extensions: ['xlsx', 'xls'] },
          { name: '所有文件', extensions: ['*'] },
        ],
        properties: ['openFile', 'multiSelections'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, canceled: true };
      }

      return { success: true, filePaths: result.filePaths };
    } catch (err: any) {
      return { success: false, message: `选择文件失败: ${err.message}` };
    }
  });

  // IPC: 读取Excel文件二进制（返回 base64）
  ipcMain.handle('read-excel-file', async (_event, options: { filePath: string }) => {
    try {
      if (!options.filePath || !fs.existsSync(options.filePath)) {
        return { success: false, message: '文件不存在' };
      }
      const buffer = fs.readFileSync(options.filePath);
      return { success: true, data: buffer.toString('base64') };
    } catch (err: any) {
      return { success: false, message: `读取文件失败: ${err.message}` };
    }
  });

  // IPC: 写入Excel文件二进制（base64 → 文件）
  // 本地 Excel 被 WPS/Excel 打开时，Windows 可能会对文件加锁。
  // retry=true 时自动等待并重试，配合前端页面锁定，避免用户继续操作影响系统写入。
  ipcMain.handle('write-excel-file', async (_event, options: { filePath: string; data: string; retry?: boolean; retryIntervalMs?: number; timeoutMs?: number }) => {
    try {
      if (!options.filePath) {
        return { success: false, message: '文件路径不能为空' };
      }
      const buffer = Buffer.from(options.data, 'base64');
      const retry = options.retry === true;
      const retryIntervalMs = Math.max(500, options.retryIntervalMs || 2000);
      const timeoutMs = Math.max(retryIntervalMs, options.timeoutMs || 5 * 60 * 1000);
      const startedAt = Date.now();
      let lockedOnce = false;

      while (true) {
        try {
          fs.writeFileSync(options.filePath, buffer);
          return {
            success: true,
            filePath: options.filePath,
            lockedOnce,
            message: lockedOnce ? '本地文档已关闭，系统已完成写入' : '写入成功',
          };
        } catch (writeErr: any) {
          const code = writeErr?.code;
          const isLocked =
            code === 'EBUSY' ||
            code === 'EPERM' ||
            code === 'EACCES' ||
            /busy|locked|permission|access|另一个程序|正由另一进程|权限/i.test(String(writeErr?.message || ''));

          if (!retry || !isLocked) {
            return {
              success: false,
              locked: isLocked,
              message: isLocked
                ? '本地文档正在被打开或占用，请关闭文档后重试'
                : `写入文件失败: ${writeErr.message}`,
            };
          }

          lockedOnce = true;
          if (Date.now() - startedAt >= timeoutMs) {
            return {
              success: false,
              locked: true,
              message: '本地文档长时间处于打开或占用状态，系统已停止等待。请关闭文档后重新写入。',
            };
          }

          await new Promise((resolve) => setTimeout(resolve, retryIntervalMs));
        }
      }
    } catch (err: any) {
      return { success: false, message: `写入文件失败: ${err.message}` };
    }
  });

  // IPC: 格式保留写入Excel文件（使用exceljs，不改变原有格式）
  // renderer 发送单元格坐标+值，main 进程使用 exceljs 原位修改，保留字体/颜色/边框/数字格式等全部样式
  ipcMain.handle('write-excel-preserve-format', async (_event, options: {
    filePath: string;
    operations: Array<{
      sheetName: string;
      cells: Array<{ address: string; value: string | number | null; type?: 'string' | 'number' }>;
      appendRows?: Array<(string | number | null)[]>;
    }>;
    retry?: boolean;
    retryIntervalMs?: number;
    timeoutMs?: number;
  }) => {
    try {
      if (!options.filePath) {
        return { success: false, message: '文件路径不能为空' };
      }
      const ExcelJS = require('exceljs');
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile(options.filePath);

      for (const op of options.operations) {
        const worksheet = workbook.getWorksheet(op.sheetName);
        if (!worksheet) continue;

        // 1. 写入单个单元格（保留原格式）
        for (const cellOp of op.cells) {
          const cell = worksheet.getCell(cellOp.address);
          if (cellOp.value === null || cellOp.value === '') {
            cell.value = '';
          } else {
            if (cellOp.type === 'number' || (cell.style?.numFmt && typeof cellOp.value === 'number')) {
              cell.value = Number(cellOp.value);
            } else {
              cell.value = String(cellOp.value);
            }
          }
        }

        // 2. 追加新行（人员文档等场景）
        if (op.appendRows && op.appendRows.length > 0) {
          for (const rowData of op.appendRows) {
            const newRow = worksheet.addRow(rowData);
            // 继承上一行的样式（如果存在）
            const rowIndex = newRow.number;
            if (rowIndex > 1) {
              const prevRow = worksheet.getRow(rowIndex - 1);
              prevRow.eachCell({ includeEmpty: false }, (cell: any, colNumber: number) => {
                const newCell = newRow.getCell(colNumber);
                if (cell.font) newCell.font = { ...cell.font };
                if (cell.fill) newCell.fill = { ...cell.fill };
                if (cell.alignment) newCell.alignment = { ...cell.alignment };
                if (cell.border) newCell.border = { ...cell.border };
                if (cell.numFmt) newCell.numFmt = cell.numFmt;
              });
            }
          }
        }
      }

      const retry = options.retry === true;
      const retryIntervalMs = Math.max(500, options.retryIntervalMs || 2000);
      const timeoutMs = Math.max(retryIntervalMs, options.timeoutMs || 5 * 60 * 1000);
      const startedAt = Date.now();
      let lockedOnce = false;

      while (true) {
        try {
          await workbook.xlsx.writeFile(options.filePath);
          return {
            success: true,
            filePath: options.filePath,
            lockedOnce,
            message: lockedOnce ? '本地文档已关闭，系统已完成写入（保留原格式）' : '写入成功（保留原格式）',
          };
        } catch (writeErr: any) {
          const code = writeErr?.code;
          const msg = String(writeErr?.message || '');
          const isLocked =
            code === 'EBUSY' || code === 'EPERM' || code === 'EACCES' ||
            /busy|locked|permission|access|另一个程序|正由另一进程|权限|sharing/i.test(msg);

          if (!retry || !isLocked) {
            return {
              success: false,
              locked: isLocked,
              message: isLocked ? '本地文档正在被打开或占用，请关闭文档后重试' : `写入文件失败: ${writeErr.message}`,
            };
          }

          lockedOnce = true;
          if (Date.now() - startedAt >= timeoutMs) {
            return { success: false, locked: true, message: '本地文档长时间处于打开或占用状态，系统已停止等待。请关闭文档后重新写入。' };
          }
          await new Promise((resolve) => setTimeout(resolve, retryIntervalMs));
        }
      }
    } catch (err: any) {
      return { success: false, message: `格式保留写入失败: ${err.message}` };
    }
  });

  // IPC: 追加写入日志文件（用于腾讯文档写入诊断）
  // 日志文件保存在 userData 目录下的 tencent-docs-write.log
  ipcMain.handle('append-log-file', async (_event, options: { message: string; logFile?: string }) => {
    try {
      const logPath = options.logFile || TENCENT_DOCS_LOG_PATH;
      const dir = path.dirname(logPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const timestamp = new Date().toISOString();
      const line = `[${timestamp}] ${options.message}\n`;
      fs.appendFileSync(logPath, line, 'utf-8');
      return { success: true, path: logPath };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  // IPC: 下载客户端日志包
  ipcMain.handle('download-client-logs', async () => {
    return await downloadClientLogs(mainWindow);
  });

  /**
   * IPC: 从本机微信群只读取数（考勤 → 加班批量识别 → 从微信群获取）
   *
   * 落地方式：点一次按钮 → 调一次本机 Python 脚本 → 进程退出。
   * 不常驻服务、不监听端口、不落盘任何密钥；脚本只截窗口画面 + 投递滚轮，
   * 不发消息、不点按钮、不改微信数据。
   */
  ipcMain.handle(
    'wechat-fetch-group-messages',
    async (_event, options: { group?: string; count?: number; todayOnly?: boolean }) => {
      const scriptPath = isDev
        ? path.join(__dirname, '..', 'scripts', 'wechat-group-fetch.py')
        : path.join(process.resourcesPath, 'scripts', 'wechat-group-fetch.py');
      if (!fs.existsSync(scriptPath)) {
        return { success: false, error: 'script_missing', detail: '未找到取数脚本：' + scriptPath };
      }

      const args = [
        scriptPath,
        '--group', options?.group || '黔江菌厂早会群(生产招聘)',
        '--count', String(options?.count ?? 10),
        '--today-only', options?.todayOnly === false ? '0' : '1',
      ];

      // 优先用环境变量指定的解释器，其次系统 PATH 里的 python
      const candidates = [process.env.MOGU_PYTHON, 'python', 'python3'].filter(Boolean) as string[];
      let lastDetail = '';

      for (const python of candidates) {
        const run = await new Promise<{ stdout: string; stderr: string; failed: boolean }>((resolve) => {
          let stdout = '';
          let stderr = '';
          let settled = false;
          const done = (failed: boolean) => {
            if (settled) return;
            settled = true;
            resolve({ stdout, stderr, failed });
          };
          let child: ChildProcess;
          try {
            child = spawn(python, args, { windowsHide: true });
          } catch (err: any) {
            lastDetail = err?.message || String(err);
            done(true);
            return;
          }
          const timer = setTimeout(() => {
            try { child.kill(); } catch { /* ignore */ }
            lastDetail = '取数超时（180 秒）';
            done(true);
          }, 180_000);
          child.stdout?.on('data', (d) => { stdout += d.toString('utf-8'); });
          child.stderr?.on('data', (d) => { stderr += d.toString('utf-8'); });
          child.on('error', (err) => {
            clearTimeout(timer);
            lastDetail = err?.message || String(err);
            done(true);
          });
          child.on('close', () => {
            clearTimeout(timer);
            done(false);
          });
        });

        // 脚本约定：stdout 最后一行是 JSON 结果
        const lines = run.stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('{'));
        const lastLine = lines[lines.length - 1];
        if (!lastLine) {
          lastDetail = (run.stderr || lastDetail || '脚本没有输出结果').slice(-500);
          continue;
        }
        try {
          const parsed = JSON.parse(lastLine);
          return parsed.ok
            ? { success: true, ...parsed }
            : { success: false, error: parsed.error || 'fetch_failed', detail: parsed.detail || '', title: parsed.title };
        } catch {
          lastDetail = '脚本输出不是合法 JSON：' + lastLine.slice(0, 200);
          continue;
        }
      }

      return { success: false, error: 'python_unavailable', detail: lastDetail || '本机未找到可用的 Python' };
    },
  );

  // IPC: 打开文件（在默认应用程序中打开，用于预览 Excel 文件）
  ipcMain.handle('open-file', async (_event, filePath: string): Promise<{ success: boolean; error?: string }> => {
    try {
      if (!filePath || !fs.existsSync(filePath)) {
        return { success: false, error: '文件不存在' };
      }
      await shell.openPath(filePath);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  });

  // IPC: 另存为 Excel 文件（弹出系统保存对话框，让用户选择保存位置）
  ipcMain.handle('save-excel-as', async (_event, options: { data: string; defaultName?: string }): Promise<{ success: boolean; filePath?: string; message?: string; canceled?: boolean }> => {
    try {
      if (!options.data) {
        return { success: false, message: '文件数据不能为空' };
      }

      const result = await dialog.showSaveDialog(mainWindow, {
        title: '选择保存位置',
        defaultPath: options.defaultName || '考勤表_已写入.xlsx',
        filters: [
          { name: 'Excel 文件', extensions: ['xlsx'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, canceled: true, message: '用户取消了保存' };
      }

      const buffer = Buffer.from(options.data, 'base64');
      fs.writeFileSync(result.filePath, buffer);
      return { success: true, filePath: result.filePath, message: '文件已保存' };
    } catch (err: any) {
      return { success: false, message: `保存文件失败: ${err.message}` };
    }
  });

  // IPC: 自动更新
  ipcMain.handle('get-app-version', () => {
    return { version: app.getVersion() };
  });

  // IPC: 系统空闲秒数
  // 渲染进程用它判断「用户离开电脑多久了」：系统级空闲（在别的软件里操作也算活跃），
  // 达到 10 分钟才允许后台静默上传；一有操作立即返回小值，上传随即暂停。
  ipcMain.handle('system-idle-seconds', () => {
    try {
      return powerMonitor.getSystemIdleTime();
    } catch {
      return 0;
    }
  });

  // IPC: 系统通知（设置 → 消息通知）
  ipcMain.handle('system-notify', (_event, options: { title?: string; body?: string }) => {
    try {
      if (!Notification.isSupported()) {
        return { success: false, error: 'not_supported' };
      }
      const title = String(options?.title || '壹朵蘑菇 办公系统');
      const body = String(options?.body || '');
      new Notification({ title, body }).show();
      return { success: true };
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  });

  ipcMain.handle('check-for-updates', async () => {
    if (isDev) {
      return { success: false, message: '开发模式下不支持检查更新' };
    }
    try {
      // 已下载但还没点「立即安装」：重复点检查时继续提示安装，避免误报「已是最新」
      if (pendingWebPatch) {
        sendUpdateStatus(mainWindow, 'update-downloaded', { version: pendingWebPatch.version });
        return {
          success: true,
          message: '网页资源更新已下载',
          mode: 'web-patch',
          updateInfo: pendingWebPatch.version ? { version: pendingWebPatch.version } : null,
        };
      }
      // 固定使用配置里的更新源（默认公网 Funnel）
      UPDATE_SERVER_URL = loadUpdateConfig();
      const feedBase = resolveFeedBaseURL(UPDATE_SERVER_URL);

      // 1) 先检查渲染层热更新：只下载有变化的网页文件，不重装安装包
      let patchStatus: 'applied' | 'up-to-date' | 'requires-installer' | 'none' | 'error' = 'error';
      try {
        const patch = await checkWebPatch({
          feedBaseUrl: feedBase,
          onAvailable: (info) => {
            sendUpdateStatus(mainWindow, 'update-available', { version: info.version });
          },
          onProgress: (info) => {
            sendUpdateStatus(mainWindow, 'download-progress', {
              percent: info.percent,
              bytesPerSecond: 0,
              transferred: info.transferred,
              total: info.total,
            });
          },
        });
        patchStatus = patch.status;
        if (patch.status === 'applied') {
          pendingWebPatch = { version: patch.version || '' };
          sendUpdateStatus(mainWindow, 'update-downloaded', { version: patch.version });
          return {
            success: true,
            message: '网页资源更新已下载',
            mode: 'web-patch',
            updateInfo: patch.version ? { version: patch.version } : null,
          };
        }
        if (patch.status === 'up-to-date') {
          // 网页资源已是最新：这一版的改动已全部生效，不必再下载 100 MB 安装包
          sendUpdateStatus(mainWindow, 'update-not-available', { version: patch.version });
          return { success: true, message: '当前已是最新版本', mode: 'web-patch', updateInfo: null };
        }
      } catch (patchErr) {
        console.warn('[WebPatch] 检查热更新异常，继续检查安装包:', patchErr);
      }
      console.log('[WebPatch] 未应用热更新，继续检查安装包，状态:', patchStatus);

      // 2) 网页资源没有可用增量（或主进程也变了）时，检查安装包
      const token = await ensureValidToken(UPDATE_SERVER_URL);
      if (!token) {
        console.log('[AutoUpdate] Token 获取失败，尝试直接检查更新');
      }
      const authUrl = buildAuthURL(feedBase, token);
      autoUpdater.setFeedURL({
        provider: 'generic',
        url: authUrl,
        channel: 'latest',
      });

      const result = await autoUpdater.checkForUpdates();
      const updateInfo = result?.updateInfo ? {
        version: result.updateInfo.version,
        path: result.updateInfo.path,
        sha512: result.updateInfo.sha512,
      } : null;
      return { success: true, message: '正在检查更新', updateInfo };
    } catch (err: any) {
      console.error('[AutoUpdate] 检查更新失败:', err);
      return {
        success: false,
        message: `检查更新失败（${UPDATE_SERVER_URL}）：${err.message}`,
      };
    }
  });

  // IPC: 获取当前 Token 状态
  ipcMain.handle('get-auth-token', () => {
    const status = getTokenStatus();
    return {
      valid: status.valid,
      remainingMs: status.remainingMs,
      remainingLabel: status.remainingLabel,
      expiresAt: status.token?.expiresAt || null,
      hasToken: !!status.token,
    };
  });

  // IPC: 强制刷新 Token
  ipcMain.handle('refresh-auth-token', async () => {
    if (isDev) {
      return { success: false, message: '开发模式' };
    }
    const token = await fetchTokenFromServer(UPDATE_SERVER_URL, STARTUP_SECRET);
    if (token) {
      const authUrl = buildAuthURL(resolveFeedBaseURL(UPDATE_SERVER_URL), token);
      autoUpdater.setFeedURL({
        provider: 'generic',
        url: authUrl,
        channel: 'latest',
      });
      return { success: true, valid: true, remainingLabel: getTokenStatus().remainingLabel };
    }
    return { success: false, message: `Token 获取失败：${lastTokenError || '请检查网络连接和启动秘钥'}` };
  });

  // IPC: 验证启动秘钥
  ipcMain.handle('verify-startup-secret', (_event, secret: string) => {
    const valid = secret === STARTUP_SECRET;
    return { valid };
  });

  ipcMain.handle('install-update', async () => {
    if (isDev) {
      return { success: false, message: '开发模式下不支持安装更新' };
    }
    try {
      // 网页资源热更新：只重新加载窗口，不重启进程
      if (pendingWebPatch) {
        const version = pendingWebPatch.version;
        pendingWebPatch = null;
        const webRoot = resolveWebRoot();
        for (const win of floatWindows.values()) {
          if (!win.isDestroyed()) win.destroy();
        }
        floatWindows.clear();
        await mainWindow.loadFile(path.join(webRoot, 'index.html'));
        return { success: true, message: `已应用网页资源更新 ${version}`, mode: 'web-patch' };
      }
      autoUpdater.quitAndInstall(true, true);
      return { success: true, message: '正在安装更新' };
    } catch (err: any) {
      console.error('[AutoUpdate] 安装更新失败:', err);
      return { success: false, message: `安装更新失败: ${err.message}` };
    }
  });

  // IPC: 下载客户端安装包（供网页端使用）
  ipcMain.handle('download-client', async (_event, options: { url: string; fileName: string }) => {
    try {
      // 弹出保存对话框
      const result = await dialog.showSaveDialog(mainWindow, {
        title: '选择保存位置',
        defaultPath: options.fileName,
        filters: [
          { name: '应用程序', extensions: ['exe'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, canceled: true, message: '用户取消了下载' };
      }

      const savePath = result.filePath;

      // 下载文件
      return new Promise((resolve) => {
        const protocol = options.url.startsWith('https') ? https : http;
        const req = protocol.get(options.url, (res) => {
          if (res.statusCode !== 200) {
            resolve({ success: false, message: `下载失败: HTTP ${res.statusCode}` });
            return;
          }

          const totalSize = parseInt(res.headers['content-length'] || '0', 10);
          let downloadedSize = 0;
          const fileStream = fs.createWriteStream(savePath);

          // 发送下载进度
          const progressInterval = setInterval(() => {
            const percent = totalSize > 0 ? Math.round((downloadedSize / totalSize) * 100) : 0;
            sendUpdateStatus(mainWindow, 'client-download-progress', {
              percent,
              downloadedSize,
              totalSize,
            });
          }, 500);

          res.on('data', (chunk: Buffer) => {
            downloadedSize += chunk.length;
          });

          res.pipe(fileStream);

          fileStream.on('finish', () => {
            clearInterval(progressInterval);
            fileStream.close();
            sendUpdateStatus(mainWindow, 'client-download-progress', {
              percent: 100,
              downloadedSize: totalSize,
              totalSize,
            });
            resolve({ success: true, message: '下载完成', savePath });
          });

          fileStream.on('error', (err) => {
            clearInterval(progressInterval);
            fs.unlink(savePath, () => {});
            resolve({ success: false, message: `保存文件失败: ${err.message}` });
          });
        });

        req.on('error', (err) => {
          resolve({ success: false, message: `下载请求失败: ${err.message}` });
        });
      });
    } catch (err: any) {
      return { success: false, message: `下载失败: ${err.message}` };
    }
  });

  // IPC: 钉钉集成（所有 handler 均校验调用来源，且不泄露 token/ticket 原文）
  ipcMain.handle('dingtalk.isTokenValid', async (event) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问', valid: false, expiresAt: null };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, valid: false, expiresAt: null };
    try {
      await mgr.getAccessToken();
      const status = mgr.getTokenStatus();
      return { success: true, valid: status.valid, expiresAt: status.expiresAt };
    } catch (err: any) {
      return { success: false, valid: false, expiresAt: null, error: err.message || String(err) };
    }
  });

  ipcMain.handle('dingtalk.getAccessToken', async (event) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问', valid: false, expiresAt: null };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化', valid: false, expiresAt: null };
    try {
      await mgr.getAccessToken();
      const status = mgr.getTokenStatus();
      return { success: true, valid: status.valid, expiresAt: status.expiresAt };
    } catch (err: any) {
      return { success: false, error: err.message || String(err), valid: false, expiresAt: null };
    }
  });

  ipcMain.handle('dingtalk.invalidateToken', async (event) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问' };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化' };
    mgr.invalidateToken();
    return { success: true };
  });

  ipcMain.handle('dingtalk.getJsapiTicket', async (event) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问', valid: false, expiresAt: null };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化', valid: false, expiresAt: null };
    try {
      await mgr.getJsapiTicket();
      const status = mgr.getTicketStatus();
      return { success: true, valid: status.valid, expiresAt: status.expiresAt };
    } catch (err: any) {
      return { success: false, error: err.message || String(err), valid: false, expiresAt: null };
    }
  });

  ipcMain.handle('dingtalk.request', async (event, { path, method, body }: { path: string; method: string; body?: Record<string, unknown> | string }) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问' };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化' };
    return await mgr.request(path, method, body);
  });

  ipcMain.handle('dingtalk.signJsapi', async (event, { url }: { url: string }) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问' };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化' };
    try {
      const result = await mgr.signJsapi(url);
      return { success: true, data: result };
    } catch (err: any) {
      return { success: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('dingtalk.getAuthCode', async (event, { authCode }: { authCode: string }) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问' };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化' };
    return { success: true, data: { authCode } };
  });

  ipcMain.handle('dingtalk.listDepartments', async (event, { parentId }: { parentId?: string }) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问' };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化' };
    return await mgr.listDepartments(parentId);
  });

  ipcMain.handle('dingtalk.listUsers', async (event, { deptId, cursor, size }: { deptId: string; cursor?: number; size?: number }) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问' };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化' };
    return await mgr.listUsers(deptId, cursor, size);
  });

  ipcMain.handle('dingtalk.syncOrganization', async (event, { strategy }: { strategy: 'overwrite' | 'merge' | 'skip' }) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问' };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化' };
    const report = await mgr.syncOrganization(strategy);
    return { success: true, data: report };
  });

  /**
   * 取某部门（含下级部门）人员在指定日期的打卡记录，并按 07:00-08:00 时间窗判定出勤。
   * 2026-12-13 新增：考勤页「获取钉钉出勤数据」用。
   */
  ipcMain.handle('dingtalk.getDeptAttendance', async (
    event,
    { deptName, workDate, punchStart, punchEnd }: {
      deptName?: string;
      workDate?: string;
      punchStart?: string;
      punchEnd?: string;
    },
  ) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问' };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化' };
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return await mgr.getDeptAttendanceByName(
      deptName || '生产部-鹿茸菇',
      workDate || today,
      { start: punchStart, end: punchEnd },
    );
  });

  ipcMain.handle('dingtalk.startOAuthLogin', async (event) => {
    if (!isAllowedSender(event.sender)) {
      return { success: false, error: '未授权访问' };
    }
    const mgr = getDingTalkManager();
    if (!mgr) return { success: false, error: 'DingTalkManager 未初始化' };

    return new Promise<{ success: boolean; authCode?: string; error?: string }>((resolve) => {
      let server: http.Server | null = null;
      let resolved = false;

      const cleanup = () => {
        if (server) {
          server.close(() => {
            try { server?.closeAllConnections?.(); } catch {}
          });
          server = null;
        }
      };

      const timeout = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          cleanup();
          resolve({ success: false, error: '登录超时，请重试' });
        }
      }, 120000);

      server = http.createServer((req, res) => {
        const url = new URL(req.url || '/', 'http://localhost');
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });

        if (code && state === 'dingtalk_login') {
          res.end('<html><body><script>window.close();</script><h2>登录成功，正在返回应用...</h2></body></html>');
          if (!resolved) {
            resolved = true;
            clearTimeout(timeout);
            cleanup();
            resolve({ success: true, authCode: code });
          }
        } else {
          res.end('<html><body><h2>登录失败，请关闭此窗口重试</h2></body></html>');
          if (!resolved) {
            resolved = true;
            clearTimeout(timeout);
            cleanup();
            resolve({ success: false, error: '授权失败，未获取到授权码' });
          }
        }
      });

      server.on('error', (err) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          resolve({ success: false, error: '启动本地服务失败: ' + err.message });
        }
      });

      server.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as { port: number };
        const port = addr.port;
        const redirectUri = `http://127.0.0.1:${port}/callback`;
        const params = new URLSearchParams({
          redirect_uri: redirectUri,
          response_type: 'code',
          client_id: DINGTALK_CLIENT_ID,
          scope: 'openid',
          state: 'dingtalk_login',
          prompt: 'consent',
        });
        const loginUrl = `https://login.dingtalk.com/oauth2/auth?${params.toString()}`;
        console.log('[DingTalkOAuth] 打开浏览器授权:', loginUrl.substring(0, 80) + '...');
        shell.openExternal(loginUrl);
      });
    });
  });

  // 设置中文菜单
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '文件',
      submenu: [
        {
          label: '上传用户数据',
          click: () => {
            mainWindow.webContents.send('menu-upload-user-data');
          },
        },
        {
          label: '下载历史数据',
          click: () => {
            mainWindow.webContents.send('menu-download-user-data');
          },
        },
        { type: 'separator' },
        {
          label: '下载日志',
          click: async () => {
            await downloadClientLogs(mainWindow);
          },
        },
        { type: 'separator' },
        {
          label: '退出',
          accelerator: process.platform === 'darwin' ? 'Cmd+Q' : 'Alt+F4',
          click: () => {
            isQuitting = true;
            app.quit();
          },
        },
      ],
    },
    {
      label: '视图',
      submenu: [
        {
          label: '放大',
          accelerator: 'CmdOrCtrl+Plus',
          // 缩放由主进程直接作用于 webContents：旧实现 send('menu-zoom-in')，
          // 但 preload 从未注册该频道，菜单点了没有任何效果。
          click: () => {
            const level = mainWindow.webContents.getZoomLevel();
            mainWindow.webContents.setZoomLevel(Math.min(level + 0.5, 3));
          },
        },
        {
          label: '缩小',
          accelerator: 'CmdOrCtrl+-',
          click: () => {
            const level = mainWindow.webContents.getZoomLevel();
            mainWindow.webContents.setZoomLevel(Math.max(level - 0.5, -3));
          },
        },
        {
          label: '重置缩放',
          accelerator: 'CmdOrCtrl+0',
          click: () => {
            mainWindow.webContents.setZoomLevel(0);
          },
        },
        { type: 'separator' },
        {
          label: '主题',
          click: () => {
            mainWindow.webContents.send('menu-theme');
          },
        },
        { type: 'separator' },
        {
          label: '切换全屏',
          accelerator: 'F11',
          click: () => {
            mainWindow.setFullScreen(!mainWindow.isFullScreen());
          },
        },
        { type: 'separator' },
        {
          /**
           * 2026-11-27：客户端此前没有任何刷新入口 —— 部署新前端后，
           * 用户按 Ctrl+Shift+R 毫无反应，只能整进程重启才能拿到新 JS。
           */
          label: '重新加载',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            mainWindow.webContents.reload();
          },
        },
        {
          label: '强制刷新（忽略缓存）',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            mainWindow.webContents.reloadIgnoringCache();
          },
        },
        { type: 'separator' },
        {
          label: '开发者工具',
          accelerator: 'F12',
          click: () => {
            mainWindow.webContents.toggleDevTools();
          },
        },
      ],
    },
    {
      label: '窗口',
      submenu: [
        {
          label: '最小化',
          accelerator: 'CmdOrCtrl+M',
          click: () => {
            mainWindow.minimize();
          },
        },
        {
          label: '关闭',
          accelerator: 'CmdOrCtrl+W',
          click: () => {
            mainWindow.close();
          },
        },
      ],
    },
    {
      // 2026-12-08（docx）：设置入口只放在桌面端顶部菜单栏，位于「帮助」左侧。
      label: '设置',
      click: () => {
        mainWindow.webContents.send('menu-settings');
      },
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '使用文档',
          click: () => {
            mainWindow.webContents.send('menu-help');
          },
        },
        {
          label: '意见反馈',
          click: () => {
            shell.openExternal('https://liyuancan.cn/');
          },
        },
        { type: 'separator' },
        {
          label: '登录',
          click: () => {
            mainWindow.webContents.send('menu-login');
          },
        },
        { type: 'separator' },
        {
          label: '卸载应用',
          click: () => {
            uninstallApp(mainWindow);
          },
        },
        { type: 'separator' },
        {
          label: '关于',
          click: () => {
            mainWindow.webContents.send('menu-about');
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(() => {
  // Windows 系统通知需要 AppUserModelID 与安装快捷方式一致，否则通知不显示
  try { app.setAppUserModelId('com.example.position-eval'); } catch { /* ignore */ }
  // 初始化更新配置文件路径
  updateConfigPath = path.join(app.getPath('userData'), 'update-config.json');
  UPDATE_SERVER_URL = loadUpdateConfig();
  console.log(`[AutoUpdate] 初始更新服务器地址: ${UPDATE_SERVER_URL}`);
  console.log(`[WebPatch] 当前网页资源版本: ${getActiveWebVersion() || '内置 dist'}`);

  // 首次启动时迁移种子数据：必须**先于**任何窗口创建执行。
  // 旧实现在窗口创建后延迟 2 秒执行，此时 Chromium 已建好 Local Storage/leveldb
  // （CURRENT、MANIFEST 落盘），migrateSeedData 的「目标目录已有数据 → 跳过」判定
  // 必然命中，导致「历史数据继承」从未真正生效。
  migrateSeedData();

  createWindow();
  setupAiIpc(isAllowedSender);

  // === 自动启动三项核心服务 ===
  // 应用启动时自动启动 Vite 开发服务器、更新服务器
  // 每项服务独立启动，互不影响，失败仅记录日志不阻塞主流程

  // 1. Vite 开发服务器（局域网客户端访问入口）
  // 启动阶段端口可能被上一版本进程/安装器瞬时占用，失败后自动重试（共 4 次尝试）
  const autoStartViteWithRetry = async (maxRetries = 3, delayMs = 5000) => {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const result = await startViteServer();
        if (result.success) {
          console.log(`[ViteServer] 自动启动成功: ${result.message}`);
          return;
        }
        console.warn(`[ViteServer] 自动启动失败(第${attempt + 1}次): ${result.message}`);
      } catch (err) {
        console.warn('[ViteServer] 自动启动异常:', err);
      }
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    console.warn('[ViteServer] 自动启动最终失败，将在状态探测时自动重试');
  };
  autoStartViteWithRetry();

  // 2. 更新服务器（客户端在线更新检测）
  startUpdateServer().then((result) => {
    if (result.success) {
      console.log(`[UpdateServer] 自动启动成功: ${result.message}`);
    } else {
      console.warn(`[UpdateServer] 自动启动失败: ${result.message}`);
    }
  }).catch((err) => {
    console.warn('[UpdateServer] 自动启动异常:', err);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// === 单实例：第二个实例启动时，激活已有窗口 ===
app.on('second-instance', () => {
  const windows = BrowserWindow.getAllWindows();
  if (windows.length > 0) {
    const win = windows[0];
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
  }
});

app.on('window-all-closed', () => {
  // 退出前关闭 Vite 服务器
  if (viteProcess) {
    try {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(viteProcess.pid), '/f', '/t'], { shell: true });
      } else {
        viteProcess.kill('SIGTERM');
      }
    } catch {
      // ignore
    }
    viteProcess = null;
  }

  // 退出前关闭内置 Web 服务器（打包模式）
  if (webServer) {
    try {
      webServer.close();
    } catch {
      // ignore
    }
    webServer = null;
  }

  // 注意：更新服务器以 detached 模式运行，客户端关闭后仍需长期保持运行，
  // 因此不在此处关闭更新服务器，确保跨客户端实例的更新检测服务可用。
  // 如需手动关闭更新服务器，请通过 UI 的"服务器管理"按钮操作。

  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// 安全兜底：应用退出时确保所有子进程被清理
app.on('before-quit', () => {
  isQuitting = true;

  const cleanupProcess = (proc: ChildProcess | null, label: string) => {
    if (proc && !proc.killed) {
      try {
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(proc.pid), '/f', '/t'], { shell: true });
        } else {
          proc.kill('SIGTERM');
        }
      } catch {
        // ignore
      }
    }
  };

  cleanupProcess(viteProcess, 'ViteServer');
  // 更新服务器以 detached 模式长期运行，退出时不清理

  if (webServer) {
    try {
      webServer.close();
    } catch {
      // ignore
    }
    webServer = null;
  }
});
