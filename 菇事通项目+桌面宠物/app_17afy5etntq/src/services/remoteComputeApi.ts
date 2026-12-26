/**
 * 远程计算服务器 API 客户端
 *
 * 封装与 Tailscale 远程计算服务的 HTTP 通信
 * 提供同步运算、异步任务提交与查询、文件上传下载等功能
 *
 * 核心特性：
 *   - 完整的网络异常捕获（DNS/TLS/超时/HTTP 错误）
 *   - 友好的错误分类与提示
 *   - 带超时的 fetch + 自动重试
 *   - 异步任务支持中途中断后重新发起（客户端保存上下文，无需服务器持久化）
 */

import { toast } from 'sonner';
import { PRIMARY_SERVER_BASE_URL } from './serverApi';
import { COMPUTE_API_KEY, COMPUTE_AUTH_KEY } from '../../electron/secrets';

// ============== 配置 ==============

/**
 * 远程计算服务器地址（2026-12-12 定案：固定云服务器入口）
 *
 * 计算（含 OCR）一律走阿里云 ECS 8.160.172.34 的公网入口
 * https://api.liyuancan.cn，**不再跟随 serverApi 的通道切换**
 * （Tailscale 100.71.118.3 / 旧 Funnel / 局域网备份机 100.66.112.90 都不参与计算）。
 *
 * 原因：客户端已删除本地 OCR 兜底，只保留远程一条链路；若计算地址跟着通道回落，
 * 一旦回落到 Tailscale/局域网地址，OCR 就会指向非云端入口甚至不可达。
 * 云端 app-server 再经本机 loopback 端口转发给 mogu-ocr（服务端内部跳转，客户端不感知）。
 */
function computeServerBaseUrl(): string {
  return PRIMARY_SERVER_BASE_URL.replace(/\/+$/, '');
}

/** API 基础路径 */
function computeApiBase(): string {
  return `${computeServerBaseUrl()}/api`;
}

/** API 访问令牌（X-API-Key header，唯一来源见 electron/secrets.ts） */
const API_KEY = COMPUTE_API_KEY;

/** 认证密钥（Authorization header，可选，唯一来源见 electron/secrets.ts） */
const AUTH_KEY = COMPUTE_AUTH_KEY;

/** 请求超时（毫秒） */
const REQUEST_TIMEOUT = 30000;

/** 最大重试次数 */
const MAX_RETRIES = 2;

/** 重试延迟（毫秒），递增 */
const RETRY_DELAY = 1500;

// ============== 错误类型 ==============

/** 错误分类 */
export enum ComputeErrorType {
  /** 网络不可达（DNS 失败、连接拒绝、TLS 握手失败） */
  NETWORK_UNREACHABLE = 'network_unreachable',
  /** 请求超时 */
  TIMEOUT = 'timeout',
  /** 服务器返回错误（5xx） */
  SERVER_ERROR = 'server_error',
  /** 认证失败（401/403） */
  AUTH_ERROR = 'auth_error',
  /** 参数错误（4xx） */
  BAD_REQUEST = 'bad_request',
  /** 任务执行失败（异步任务 status=failed） */
  TASK_FAILED = 'task_failed',
  /** 未知错误 */
  UNKNOWN = 'unknown',
}

/** 计算服务错误对象 */
export class ComputeError extends Error {
  constructor(
    public type: ComputeErrorType,
    message: string,
    public statusCode?: number,
    public originalError?: unknown,
  ) {
    super(message);
    this.name = 'ComputeError';
  }

  /** 友好提示文案（可直接给用户看） */
  get friendlyMessage(): string {
    switch (this.type) {
      case ComputeErrorType.NETWORK_UNREACHABLE:
        return '服务器连接失败，稍后重试';
      case ComputeErrorType.TIMEOUT:
        return '请求超时，服务器响应较慢，请稍后重试';
      case ComputeErrorType.SERVER_ERROR:
        return '服务器暂时不可用，请稍后重试';
      case ComputeErrorType.AUTH_ERROR:
        return '认证失败，请联系管理员检查 API 配置';
      case ComputeErrorType.BAD_REQUEST:
        return this.message || '请求参数有误';
      case ComputeErrorType.TASK_FAILED:
        return `运算执行失败：${this.message}`;
      default:
        return '未知错误，请稍后重试';
    }
  }
}

// ============== 数据接口 ==============

/** 运算类型 */
export interface ComputeType {
  type: string;
  name: string;
  description?: string;
  input_schema?: Record<string, unknown>;
}

/** 同步运算请求 */
export interface ComputeSyncRequest {
  task_type: string;
  input_data: Record<string, unknown>;
}

/** 同步运算响应 */
export interface ComputeSyncResponse {
  success: boolean;
  task_type?: string;
  result?: unknown;
  elapsed?: number;
  error?: string;
}

/** 异步任务请求 */
export interface ComputeTaskRequest extends ComputeSyncRequest {
  device_id?: string;
  priority?: 'low' | 'normal' | 'high';
}

/** 异步任务状态 */
export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

/** 异步任务响应 */
export interface ComputeTaskResponse {
  task_id: string;
  status: TaskStatus;
  task_type?: string;
  result?: unknown;
  error?: string;
  elapsed?: number;
  progress?: number;
  created_at?: string;
  updated_at?: string;
}

/** 任务列表项 */
export interface ComputeTaskListItem {
  task_id: string;
  status: TaskStatus;
  task_type?: string;
  created_at?: string;
  updated_at?: string;
  error?: string;
}

// ============== 底层 fetch 封装 ==============

/** 将原始错误归类为 ComputeError */
function classifyError(err: unknown): ComputeError {
  if (err instanceof ComputeError) return err;

  // AbortError -> 超时
  if (err instanceof DOMException && err.name === 'AbortError') {
    return new ComputeError(ComputeErrorType.TIMEOUT, '请求超时');
  }

  const msg = (err as Error)?.message || String(err);
  const lowerMsg = msg.toLowerCase();

  // 网络不可达的典型特征
  if (
    lowerMsg.includes('failed to fetch') ||
    lowerMsg.includes('networkerror') ||
    lowerMsg.includes('econnrefused') ||
    lowerMsg.includes('eai_again') ||
    lowerMsg.includes('getaddrinfo') ||
    lowerMsg.includes('certificate') ||
    lowerMsg.includes('handshake') ||
    lowerMsg.includes('cors') ||
    (lowerMsg.includes('typeerror') && lowerMsg.includes('fetch'))
  ) {
    return new ComputeError(ComputeErrorType.NETWORK_UNREACHABLE, msg, undefined, err);
  }

  return new ComputeError(ComputeErrorType.UNKNOWN, msg, undefined, err);
}

/** 带超时的 fetch */
async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeout = REQUEST_TIMEOUT,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 发起 API 请求，统一处理 HTTP 错误和网络异常 */
async function doRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  retries = MAX_RETRIES,
  timeout = REQUEST_TIMEOUT,
): Promise<T> {
  let lastError: ComputeError | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetchWithTimeout(
        `${computeApiBase()}${path}`,
        {
          method,
          headers: {
            'Content-Type': 'application/json',
            'X-API-Key': API_KEY,
            Authorization: `Bearer ${AUTH_KEY}`,
          },
          body: body ? JSON.stringify(body) : undefined,
        },
        timeout,
      );

      // HTTP 错误分类
      if (!response.ok) {
        const status = response.status;
        let errorType: ComputeErrorType;
        let errorMsg = `HTTP ${status}`;

        if (status >= 500) {
          errorType = ComputeErrorType.SERVER_ERROR;
        } else if (status === 401 || status === 403) {
          errorType = ComputeErrorType.AUTH_ERROR;
        } else if (status === 404) {
          errorType = ComputeErrorType.BAD_REQUEST;
          errorMsg = '接口不存在';
        } else if (status >= 400) {
          errorType = ComputeErrorType.BAD_REQUEST;
        } else {
          errorType = ComputeErrorType.UNKNOWN;
        }

        // 尝试读取服务器返回的错误信息
        try {
          const data = await response.json();
          if (data?.error || data?.message) {
            errorMsg = data.error || data.message;
          }
        } catch {
          // 忽略 JSON 解析失败
        }

        throw new ComputeError(errorType, errorMsg, status);
      }

      // 成功响应
      const data = await response.json();
      return data as T;
    } catch (err) {
      const ce = classifyError(err);
      lastError = ce;

      // 只对网络类错误重试，认证错误和参数错误不重试
      const retryable =
        ce.type === ComputeErrorType.NETWORK_UNREACHABLE ||
        ce.type === ComputeErrorType.TIMEOUT ||
        ce.type === ComputeErrorType.SERVER_ERROR;

      if (retryable && attempt < retries) {
        const delay = RETRY_DELAY * (attempt + 1);
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }

      // 不可重试，直接抛出
      throw ce;
    }
  }

  throw lastError || new ComputeError(ComputeErrorType.UNKNOWN, '请求失败');
}

// ============== 健康检查 ==============

/** 检查远程计算服务器是否可达 */
export async function checkComputeServerHealth(): Promise<{
  available: boolean;
  latencyMs?: number;
  error?: string;
}> {
  const start = performance.now();
  try {
    await fetchWithTimeout(`${computeServerBaseUrl()}/health`, {}, 5000);
    const latency = Math.round(performance.now() - start);
    return { available: true, latencyMs: latency };
  } catch (err) {
    const ce = classifyError(err);
    return { available: false, error: ce.friendlyMessage };
  }
}

// ============== API 方法 ==============

/** 获取支持的运算类型列表 */
export async function getComputeTypes(): Promise<ComputeType[]> {
  const data = await doRequest<ComputeType[]>('GET', '/compute/types');
  return data;
}

/**
 * 同步运算（轻量计算，直接返回结果）
 *
 * @param opts.timeout 请求超时（毫秒），默认 30s
 * @param opts.retries 网络类失败重试次数，默认 MAX_RETRIES
 * @throws {ComputeError} 各种网络/服务错误，调用方应 catch 并 toast 提示
 */
export async function computeSync(
  taskType: string,
  inputData: Record<string, unknown>,
  opts?: { timeout?: number; retries?: number },
): Promise<ComputeSyncResponse> {
  return doRequest<ComputeSyncResponse>(
    'POST',
    '/compute/sync',
    {
      task_type: taskType,
      input_data: inputData,
    },
    opts?.retries ?? MAX_RETRIES,
    opts?.timeout ?? REQUEST_TIMEOUT,
  );
}

/**
 * 提交异步任务
 *
 * 返回 task_id 后，客户端应轮询 getTaskStatus 直至 completed/failed。
 * 客户端中断后可以保存 task_id，下次继续轮询——但更推荐"重新发起"策略：
 *   如果任务尚未完成，直接再调一次 computeTask 创建新任务，无需依赖服务器保存上下文。
 */
export async function computeTask(
  taskType: string,
  inputData: Record<string, unknown>,
  options?: { deviceId?: string; priority?: 'low' | 'normal' | 'high' },
): Promise<ComputeTaskResponse> {
  const body: ComputeTaskRequest = {
    task_type: taskType,
    input_data: inputData,
    device_id: options?.deviceId,
    priority: options?.priority,
  };
  return doRequest<ComputeTaskResponse>('POST', '/compute/task', body);
}

/** 查询异步任务状态和结果 */
export async function getTaskStatus(taskId: string): Promise<ComputeTaskResponse> {
  return doRequest<ComputeTaskResponse>('GET', `/compute/task/${encodeURIComponent(taskId)}`);
}

/** 列出任务列表 */
export async function listTasks(deviceId?: string): Promise<ComputeTaskListItem[]> {
  const params = new URLSearchParams();
  if (deviceId) params.append('device_id', deviceId);
  const qs = params.toString();
  const path = qs ? `/compute/tasks?${qs}` : '/compute/tasks';
  return doRequest<ComputeTaskListItem[]>('GET', path);
}

/**
 * 轮询异步任务直到完成或失败
 *
 * @param taskId 任务 ID
 * @param onProgress 可选的进度回调
 * @param pollInterval 轮询间隔（毫秒），默认 1500
 * @param maxAttempts 最大轮询次数，默认 200（约 5 分钟）
 * @param signal 可选的 AbortSignal，用于主动中断轮询
 *
 * @throws {ComputeError} 任务失败或网络错误
 */
export async function pollTask(
  taskId: string,
  onProgress?: (status: TaskStatus, progress?: number) => void,
  pollInterval = 1500,
  maxAttempts = 200,
  signal?: AbortSignal,
): Promise<ComputeTaskResponse> {
  for (let i = 0; i < maxAttempts; i++) {
    if (signal?.aborted) {
      throw new ComputeError(ComputeErrorType.TIMEOUT, '轮询已中断');
    }

    const task = await getTaskStatus(taskId);
    onProgress?.(task.status, task.progress);

    if (task.status === 'completed') {
      return task;
    }
    if (task.status === 'failed') {
      throw new ComputeError(
        ComputeErrorType.TASK_FAILED,
        task.error || '任务执行失败',
      );
    }
    if (task.status === 'cancelled') {
      throw new ComputeError(ComputeErrorType.TASK_FAILED, '任务已取消');
    }

    await new Promise((r) => setTimeout(r, pollInterval));
  }

  throw new ComputeError(ComputeErrorType.TIMEOUT, '轮询超时（任务长时间未完成）');
}

/** 上传文件 */
export async function uploadComputeFile(
  file: Blob | File,
  filename?: string,
): Promise<{ file_key: string; url?: string }> {
  const formData = new FormData();
  formData.append('file', file, filename || (file as File).name || 'upload.bin');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000); // 上传超时更长

  try {
    const response = await fetch(`${computeApiBase()}/compute/upload`, {
      method: 'POST',
      headers: {
        'X-API-Key': API_KEY,
        Authorization: `Bearer ${AUTH_KEY}`,
      },
      body: formData,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new ComputeError(
        ComputeErrorType.SERVER_ERROR,
        `上传失败 HTTP ${response.status}`,
        response.status,
      );
    }

    return await response.json();
  } catch (err) {
    const ce = classifyError(err);
    throw ce;
  } finally {
    clearTimeout(timer);
  }
}

/** 获取结果文件 URL（客户端自行 fetch 下载） */
export function getComputeResultUrl(fileKey: string): string {
  return `${computeApiBase()}/compute/result/${encodeURIComponent(fileKey)}`;
}

/**
 * 统一的错误 toast 提示
 *
 * 在调用 catch 块里使用：
 *   catch (err) { showComputeErrorToast(err); }
 */
export function showComputeErrorToast(err: unknown): void {
  const ce = err instanceof ComputeError ? err : classifyError(err);
  toast.error(ce.friendlyMessage, {
    description: ce.type !== ComputeErrorType.NETWORK_UNREACHABLE && ce.type !== ComputeErrorType.TIMEOUT
      ? `（${ce.type}）${ce.message}`
      : undefined,
  });
}
