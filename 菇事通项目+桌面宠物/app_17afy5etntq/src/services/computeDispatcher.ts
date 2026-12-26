/**
 * 计算调度器（Compute Dispatcher）
 *
 * 核心策略：**仅远程**（2026-12-12 口径统一）
 *
 * 1. 所有重型运算（OCR、Excel 解析、数据分析等）统一提交到远程计算服务器执行；
 * 2. 本地不再保留任何运算实现，也不再有「本地兜底 + 离线队列断点上传」；
 *    OCR 引擎早已只在服务器端部署，保留本地兜底只会让「远程挂了也能出结果」的
 *    假象掩盖真实的链路故障，且离线队列在服务器长期不可达时会无限堆积。
 * 3. 远程不可达 / 运算失败时直接抛 ComputeError，由调用方统一 toast 提示。
 *
 * 设计目标：
 *   - 计算口径唯一：结果只可能来自服务器，不会出现「本机算的」和「服务器算的」不一致
 *   - 统一入口，各业务模块只需调用 dispatchCompute()
 */

import {
  computeSync,
  computeTask,
  pollTask,
  type ComputeSyncResponse,
  type ComputeTaskResponse,
  type TaskStatus,
  ComputeErrorType,
  ComputeError,
} from './remoteComputeApi';
import { logCompute } from './operationLog';

/** 计算来源标识（现仅远程一种） */
export type ComputeSource = 'remote';

/** 计算结果 */
export interface ComputeResult<T = unknown> {
  /** 运算结果数据 */
  result: T;
  /** 实际执行来源 */
  source: ComputeSource;
  /** 耗时（毫秒） */
  elapsed: number;
}

/**
 * 统一计算调度入口
 *
 * 执行顺序：
 *   1. 轻量运算走远程同步接口
 *   2. 耗时运算提交远程异步任务并轮询
 *   3. 远程不可达或运算失败 → 抛 ComputeError（不再回退本地）
 *
 * @param taskType 运算类型
 * @param input 输入数据
 * @param options 选项
 * @returns 计算结果（含执行来源）
 */
export async function dispatchCompute<T = unknown>(
  taskType: string,
  input: Record<string, unknown>,
  options: {
    /** 是否优先使用异步任务（耗时长的运算传 true） */
    async?: boolean;
    /** 进度回调（仅异步任务有效） */
    onProgress?: (status: TaskStatus, progress?: number) => void;
    /** 超时时间（毫秒），同步运算默认 30s */
    timeout?: number;
    /** 网络类失败重试次数（覆盖默认值） */
    retries?: number;
  } = {},
): Promise<ComputeResult<T>> {
  const startTime = Date.now();
  try {
    const remoteResult = await runRemoteCompute<T>(taskType, input, options);
    const elapsed = Date.now() - startTime;
    logCompute(taskType, 'success');
    return { result: remoteResult, source: 'remote', elapsed };
  } catch (err) {
    const message = err instanceof ComputeError ? err.friendlyMessage : String(err);
    logCompute(taskType, 'failed', message);
    throw err;
  }
}

/** 执行远程运算（同步或异步任务） */
async function runRemoteCompute<T>(
  taskType: string,
  input: Record<string, unknown>,
  options: { async?: boolean; onProgress?: (s: TaskStatus, p?: number) => void; timeout?: number; retries?: number },
): Promise<T> {
  if (options.async) {
    // 异步任务：提交后轮询
    const taskResp: ComputeTaskResponse = await computeTask(taskType, input);
    const completed = await pollTask(
      taskResp.task_id,
      options.onProgress,
      1500,
      200,
    );
    return completed.result as T;
  }

  // 同步运算（超时/重试参数透传给 API 层）
  const resp: ComputeSyncResponse = await computeSync(taskType, input, {
    timeout: options.timeout,
    retries: options.retries,
  });
  if (resp.success && resp.result !== undefined) {
    return resp.result as T;
  }
  throw new ComputeError(ComputeErrorType.TASK_FAILED, resp.error || '远程运算返回失败');
}
