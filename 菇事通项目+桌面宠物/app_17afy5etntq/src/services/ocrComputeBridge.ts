/**
 * OCR 计算调度桥接（v0.1.990：OCR 收归服务器端）
 *
 * 将 OCR 识别接入计算调度器（computeDispatcher）：
 *   - OCR 统一在远程计算服务器执行（本地已不再部署 OCR 引擎）；
 *   - 调度器只有远程这一条链路（2026-12-12 删除本地兜底），
 *     远程不可达时直接抛 ComputeError，由 ocrService 统一 toast 提示。
 *
 * 使用方式：
 *   import { recognizeImageViaCompute } from '@/services/ocrComputeBridge';
 *   const { result, source } = await recognizeImageViaCompute(dataUrl);
 *   // source: 'remote'
 */

import { dispatchCompute, type ComputeResult } from './computeDispatcher';

/** OCR 运算类型标识 */
export const OCR_TASK_TYPE = 'ocr_image';

/**
 * 通过计算调度器执行 OCR 识别（远程服务器）
 *
 * @param imageData 图片 data URL
 * @param options.timeout 超时（毫秒），默认由调用方（ocrService）传入 15000
 * @returns { text: string, source: 'remote' }
 */
export async function recognizeImageViaCompute(
  imageData: string,
  options?: { timeout?: number },
): Promise<ComputeResult<{ text: string }>> {
  return dispatchCompute<{ text: string }>(
    OCR_TASK_TYPE,
    { image: imageData },
    options,
  );
}
