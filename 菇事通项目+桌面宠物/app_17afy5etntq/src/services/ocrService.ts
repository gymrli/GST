/**
 * OCR 识别服务（v0.1.990：OCR 收归服务器端）
 *
 * 架构变更（F5）：
 *  - 客户端不再部署本地 OCR 引擎（已移除本地 PaddleOCR 服务与 tesseract.js 兜底），
 *    所有识别统一走远程计算服务器（Tailscale）的 `ocr_image` 任务；
 *  - 远程调用：远程优先，15s 超时 + 失败重试 1 次（computeDispatcher → remoteComputeApi）；
 *  - 服务器不可达/超时：toast「OCR 服务暂不可用，请稍后再试」并抛错，由调用方展示；
 *  - 调用点签名不变（MixingSterilization / hrmOcrService 无需改动识别调用）。
 *
 * 保留能力：
 *  - 图片预处理（缩放/灰度/旋转）：rotateImageIfPortrait / rotateImage / preprocessImage
 *  - 结果解析：parseMixingTable() / parseSterilizationTable()
 */

import { toast } from 'sonner';
import { dispatchCompute } from './computeDispatcher';
import { checkComputeServerHealth } from './remoteComputeApi';

/** OCR 运算类型（与服务器端 compute 任务约定一致） */
export const OCR_TASK_TYPE = 'ocr_image';

/** 远程 OCR 识别超时（毫秒） */
const OCR_REMOTE_TIMEOUT = 15000;

/** OCR 引擎类型：'remote' = 远程服务器 OCR；'none' = 不可用 */
export type OCREngineType = 'remote' | 'none';

// ============== 远程服务健康检查 ==============

/** 远程 OCR 可用性缓存 */
let remoteAvailable: boolean | null = null;

/** 上次健康检查时间戳 */
let lastHealthCheckTime = 0;

/** 健康检查缓存有效期（毫秒） */
const HEALTH_CHECK_CACHE_TTL = 60000;

/**
 * 检查远程 OCR 服务器是否可用（结果缓存 60 秒）
 */
export async function checkRemoteOcrHealth(): Promise<boolean> {
  const now = Date.now();
  if (remoteAvailable !== null && now - lastHealthCheckTime < HEALTH_CHECK_CACHE_TTL) {
    return remoteAvailable;
  }
  const health = await checkComputeServerHealth();
  remoteAvailable = health.available;
  lastHealthCheckTime = now;
  return remoteAvailable;
}

/**
 * 初始化 OCR 引擎（远程可用性探测）
 *
 * 兼容既有调用点：MixingSterilization 挂载时调用以预热状态展示。
 * 远程不可达时不抛错（识别时再提示），仅记录状态。
 */
export async function initOCR(): Promise<void> {
  try {
    await checkRemoteOcrHealth();
  } catch {
    remoteAvailable = false;
  }
}

/**
 * 检查 OCR 引擎是否已就绪（远程服务器可达）
 */
export function isOCRReady(): boolean {
  return remoteAvailable === true;
}

/**
 * 获取当前使用的 OCR 引擎类型
 *
 * @returns 'remote' = 远程服务器 OCR, 'none' = 不可用
 */
export function getOCREngineType(): OCREngineType {
  return remoteAvailable ? 'remote' : 'none';
}

/**
 * 预热 OCR 服务（兼容既有调用点：探测远程健康状态）
 *
 * @returns 远程 OCR 是否可用
 */
export async function preloadOCREngine(): Promise<boolean> {
  return checkRemoteOcrHealth();
}

// ============== 图片预处理 ==============

/** 最大图片宽度（超过此宽度会等比缩放，减少OCR处理时间） */
const MAX_IMAGE_WIDTH = 2400;
/** 最小图片宽度（小截图会放大后再识别，提升表格文字可读性） */
const MIN_IMAGE_WIDTH = 1200;

/**
 * 纵向图片旋转纠正
 *
 * 如果图片为纵向（height > width），顺时针旋转 90 度变为横向。
 * 适用于实际内容为横向但拍摄/截图方向为纵向的场景。
 *
 * @param imageData 原始图片 data URL
 * @returns 旋转后的 data URL（如无需旋转则返回原图）
 */
export async function rotateImageIfPortrait(imageData: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;

      // 仅当纵向（height > width）时旋转
      if (height <= width) {
        resolve(imageData);
        return;
      }

      // 顺时针旋转 90 度：交换宽高
      const canvas = document.createElement('canvas');
      canvas.width = height;
      canvas.height = width;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(imageData);
        return;
      }

      // 以画布中心为原点旋转 90 度
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(img, -width / 2, -height / 2);

      resolve(canvas.toDataURL('image/jpeg', 0.9));
    };
    img.onerror = () => resolve(imageData);
    img.src = imageData;
  });
}

/**
 * 手动旋转图片（顺时针 90 度的倍数）
 *
 * @param imageData 原始图片 data URL
 * @param degrees 旋转角度：90（顺时针90度）、-90（逆时针90度）、180（旋转180度）
 * @returns 旋转后的 data URL
 */
export async function rotateImage(imageData: string, degrees: 90 | -90 | 180): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(imageData);
        return;
      }

      if (degrees === 90) {
        // 顺时针 90 度：交换宽高
        canvas.width = height;
        canvas.height = width;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(img, -width / 2, -height / 2);
      } else if (degrees === -90) {
        // 逆时针 90 度：交换宽高
        canvas.width = height;
        canvas.height = width;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.drawImage(img, -width / 2, -height / 2);
      } else if (degrees === 180) {
        // 旋转 180 度：宽高不变
        canvas.width = width;
        canvas.height = height;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI);
        ctx.drawImage(img, -width / 2, -height / 2);
      } else {
        resolve(imageData);
        return;
      }

      resolve(canvas.toDataURL('image/jpeg', 0.9));
    };
    img.onerror = () => resolve(imageData);
    img.src = imageData;
  });
}

/**
 * 图片预处理：缩放大图 + 灰度化
 *
 * 通过 Canvas 对图片进行预处理：
 * 1. 小图放大 / 大图等比缩小
 * 2. 灰度化 + 轻度对比度增强（提升 OCR 识别率）
 * 3. 输出为 PNG data URL（避免压缩损失细小数字/冒号）
 *
 * @param imageData 原始图片 data URL
 * @returns 预处理后的 data URL
 */
async function preprocessImage(imageData: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;

      // 小图放大，大图缩放。用户截图经压缩后宽度较小时，OCR 容易把中文和数字识别成乱码。
      if (width > 0 && width < MIN_IMAGE_WIDTH) {
        const ratio = MIN_IMAGE_WIDTH / width;
        width = MIN_IMAGE_WIDTH;
        height = Math.round(height * ratio);
      }

      // 大图缩放
      if (width > MAX_IMAGE_WIDTH) {
        const ratio = MAX_IMAGE_WIDTH / width;
        width = MAX_IMAGE_WIDTH;
        height = Math.round(height * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        // Canvas 不可用，返回原图
        resolve(imageData);
        return;
      }

      // 绘制图片
      ctx.drawImage(img, 0, 0, width, height);

      // 灰度化 + 轻度二值增强处理
      try {
        const imageDataObj = ctx.getImageData(0, 0, width, height);
        const data = imageDataObj.data;
        for (let i = 0; i < data.length; i += 4) {
          // 灰度值 = 0.299R + 0.587G + 0.114B（标准灰度转换）
          const gray = Math.round(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
          // 表格截图通常是浅底深字，提升对比度但保留灰阶，避免细线断裂
          const enhanced = gray < 170 ? Math.max(0, gray - 35) : Math.min(255, gray + 25);
          data[i] = enhanced;
          data[i + 1] = enhanced;
          data[i + 2] = enhanced;
        }
        ctx.putImageData(imageDataObj, 0, 0);
      } catch {
        // getImageData 可能因跨域失败，忽略灰度化，使用原图
      }

      // 输出为 PNG，避免 JPEG 压缩造成细小数字/冒号损失
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => {
      // 图片加载失败，返回原图
      resolve(imageData);
    };
    img.src = imageData;
  });
}

/**
 * 将 File/Blob 转为 data URL 字符串
 */
function fileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target?.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ============== 识别接口 ==============

/**
 * 识别图片中的文字（远程服务器 OCR）
 *
 * 流程：
 *  1. 图片预处理（缩放 + 灰度化）后经 computeDispatcher 提交远程 `ocr_image` 任务；
 *  2. 15s 超时，网络类失败自动重试 1 次（remoteComputeApi 内置）；
 *  3. 远程不可用/超时：toast「OCR 服务暂不可用，请稍后再试」并抛错。
 *
 * @param imageData 图片数据，支持 data URL（base64 字符串）、File 或 Blob
 * @param onProgress 进度回调，参数为 0~100 的整数百分比（远程模式仅粗粒度）
 * @returns 识别出的纯文本
 */
export async function recognizeImage(
  imageData: string | File | Blob,
  onProgress?: (progress: number) => void,
): Promise<string> {
  // 转为 data URL 字符串
  const dataUrl = typeof imageData === 'string'
    ? imageData
    : await fileToDataUrl(imageData);

  // 预处理（增强后上传，提升中文表格识别率）
  const enhancedDataUrl = dataUrl.startsWith('data:image/')
    ? await preprocessImage(dataUrl)
    : dataUrl;

  onProgress?.(30); // 发送中

  try {
    const { result } = await dispatchCompute<{ text: string }>(
      OCR_TASK_TYPE,
      { image: enhancedDataUrl },
      { timeout: OCR_REMOTE_TIMEOUT },
    );
    onProgress?.(100);
    return result?.text || '';
  } catch (err) {
    console.error('[OCR] 远程识别失败:', err);
    toast.error('OCR 服务暂不可用，请稍后再试', { duration: 6000 });
    throw err;
  }
}

// ============== 原材料搅拌记录表解析 ==============

/** 原材料搅拌记录表行数据 */
export interface MixingRow {
  /** 搅拌锅号 (1#, 2#, 3#, 4#) */
  potNumber: string;
  /** 投料开始时间 */
  feedingStart: string;
  /** 投料结束时间 */
  feedingEnd: string;
  /** 开始搅拌时间 */
  mixingStart: string;
  /** 开始加水时间 */
  waterStart: string;
  /** 加水量 t */
  waterAmount: string;
  /** 放料结束时间 */
  dischargeEnd: string;
}

/** 统一中英文标点和常见 OCR 误识别字符 */
function normalizeOcrText(text: string): string {
  return text
    .replace(/[：﹕]/g, ':')
    .replace(/[＃]/g, '#')
    .replace(/[，、；;]/g, ' ')
    .replace(/[|｜]/g, ' ')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
    .replace(/[—–－]/g, '-')
    .replace(/(?<=\d)[oO°](?=\d)/g, '0')
    .replace(/(?<=\d)[lI](?=\d)/g, '1')
    .replace(/[ \t]{2,}/g, ' ');
}

function normalizeTimeToken(token: string): string {
  const cleaned = normalizeOcrText(token).trim();
  const colon = cleaned.match(/\b([0-2]?\d):([0-5]\d)\b/);
  if (colon) return `${colon[1].padStart(2, '0')}:${colon[2]}`;
  const compact = cleaned.match(/\b([0-2]?\d)([0-5]\d)\b/);
  if (compact) return `${compact[1].padStart(2, '0')}:${compact[2]}`;
  return '';
}

function extractTimes(line: string): string[] {
  const normalized = normalizeOcrText(line);
  const result: string[] = [];
  const patterns = [
    /\b[0-2]?\d:[0-5]\d\b/g,
    /\b[0-2]?\d[0-5]\d\b/g,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(normalized)) !== null) {
      const time = normalizeTimeToken(match[0]);
      if (time && !result.includes(time)) result.push(time);
    }
  }
  return result;
}

function extractNumbers(line: string): string[] {
  const withoutTimes = normalizeOcrText(line)
    .replace(/\b[0-2]?\d:[0-5]\d\b/g, ' ')
    .replace(/\b[0-2]?\d[0-5]\d\b/g, ' ');
  const matches = withoutTimes.match(/\b\d+(?:\.\d+)?\b/g) || [];
  return matches;
}

/**
 * 解析原材料搅拌记录表的识别结果
 *
 * 解析逻辑：
 * 1. 按行分割识别文本
 * 2. 匹配包含锅号（1#/2#/3#/4#/1号/2号等）的行
 * 3. 从行中提取时间格式（HH:MM）和数值
 * 4. 按顺序映射到各字段
 *
 * @param text OCR 识别出的原始文本
 * @returns 解析后的搅拌记录行数组
 */
export function parseMixingTable(text: string): MixingRow[] {
  const rows: MixingRow[] = [];
  const lines = normalizeOcrText(text).split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // 匹配锅号：支持 1#/2#/3#/4#、1号/2号、1井/2井、1 锅等变体
    const potMatch = trimmed.match(/(?:^|\s)([1-4])\s*(?:#|号|井|锅)?(?=\s|$|[:：#号井锅])/);
    if (!potMatch) continue;

    const potNumber = `${potMatch[1]}#`;
    const times = extractTimes(trimmed);
    const nums = extractNumbers(trimmed).filter((n) => n !== potMatch[1]);

    // 搅拌记录有 6 个字段：投料开始、投料结束、开始搅拌、开始加水、放料结束（5个时间）+ 加水量（1个数值）
    // 至少需要 1 个时间值才认为是有数据的行
    if (times.length === 0 && nums.length === 0) continue;

    // 按顺序映射：前5个时间依次填入，加水量取第一个数值
    rows.push({
      potNumber,
      feedingStart: times[0] || '',
      feedingEnd: times[1] || '',
      mixingStart: times[2] || '',
      waterStart: times[3] || '',
      waterAmount: nums[0] || '',
      dischargeEnd: times[4] || '',
    });
  }

  // 兜底：有些表格 OCR 会把锅号单独识别成一行，时间分散在后续行，逐行解析会为空。
  if (rows.length === 0) {
    const tokens = normalizeOcrText(text).split(/\s+/).filter(Boolean);
    for (let i = 0; i < tokens.length; i++) {
      const pot = tokens[i].match(/^([1-4])(?:#|号|井|锅)?$/);
      if (!pot) continue;
      const windowText = tokens.slice(i + 1, i + 12).join(' ');
      const times = extractTimes(windowText);
      const nums = extractNumbers(windowText).filter((n) => n !== pot[1]);
      if (times.length === 0 && nums.length === 0) continue;
      rows.push({
        potNumber: `${pot[1]}#`,
        feedingStart: times[0] || '',
        feedingEnd: times[1] || '',
        mixingStart: times[2] || '',
        waterStart: times[3] || '',
        waterAmount: nums.find((n) => Number(n) > 0 && Number(n) < 100) || '',
        dischargeEnd: times[4] || '',
      });
    }
  }

  // 同一锅号只保留信息最完整的一条，避免 OCR 重复识别行造成重复覆盖。
  const bestByPot = new Map<string, MixingRow>();
  for (const row of rows) {
    const score = Object.values(row).filter(Boolean).length;
    const old = bestByPot.get(row.potNumber);
    const oldScore = old ? Object.values(old).filter(Boolean).length : -1;
    if (score > oldScore) bestByPot.set(row.potNumber, row);
  }

  return Array.from(bestByPot.values()).sort((a, b) => parseInt(a.potNumber) - parseInt(b.potNumber));
}

// ============== 灭菌工序操作记录表解析 ==============

/** 灭菌工序操作记录表行数据 */
export interface SterilizationRow {
  锅号: string;
  数量: string;
  进炉开始时间: string;
  炉门关闭时间: string;
  灭菌开始时间: string;
  抽真空结束时间: string;
  到110度时间: string;
  压力1: string;
  保温110度时间: string;
  到115度时间: string;
  压力2: string;
  保温115度时间: string;
  升温122度时间: string;
  压力3: string;
  实际温度: string;
  保温122度时间: string;
  闷锅结束时间: string;
  灭菌结束时间: string;
  排气时间: string;
  总灭菌时间: string;
  开炉门时间: string;
  出炉时间: string;
}

/**
 * 清理 OCR 识别文本中的常见错误
 *
 * @param text 原始 OCR 文本
 * @returns 清理后的文本
 */
function cleanOcrText(text: string): string {
  return normalizeOcrText(text)
    // 去除孤立的单字母（OCR 误识别）
    .replace(/\b[A-Za-z]\b/g, ' ')
    // 去除括号及其中内容（表头说明文字泄漏到数据中）
    .replace(/[（(][^)）]*[)）]/g, ' ')
    // "o" → "0"（在数字上下文中）
    .replace(/(?<=\d)o|o(?=\d)/g, '0')
    // "O" → "0"（在数字上下文中）
    .replace(/(?<=\d)O|O(?=\d)/g, '0')
    // "s" → "5"（在数字上下文中）
    .replace(/(?<=\d)s|s(?=\d)/g, '5')
    // "S" → "5"（在数字上下文中）
    .replace(/(?<=\d)S|S(?=\d)/g, '5')
    // 去除 [ ] 等特殊字符
    .replace(/[\[\]{}]/g, ' ')
    // "月" 在时间字段中（如 "10月28:29" → "10:28:29"）
    .replace(/(\d{1,2})月(\d{1,2}:)/g, '$1:$2')
    // 纠正 OCR 对时间分隔符的常见漏识别
    .replace(/(\d)\s*:\s*(\d{2})/g, '$1:$2')
    // 多个空格合并为一个
    .replace(/ {2,}/g, ' ')
    // 去除行首行尾空格
    .split(/\r?\n/)
    .map((l) => l.trim())
    .join('\n');
}

/**
 * 解析灭菌工序操作记录表的识别结果
 *
 * 解析逻辑：
 * 1. 预清理 OCR 文本（去除孤立字母、修复常见误识别）
 * 2. 按行分割，匹配以数字开头的行（锅号/编号）
 * 3. 从行中提取时间值（HH:MM）和数值
 * 4. 按字段顺序映射，跳过无法识别的值
 *
 * @param text OCR 识别出的原始文本
 * @returns 解析后的灭菌记录行数组
 */
export function parseSterilizationTable(text: string): SterilizationRow[] {
  const rows: SterilizationRow[] = [];
  const cleanedText = cleanOcrText(text);
  const lines = cleanedText.split(/\r?\n/);

  /** 时间格式：H:MM 或 HH:MM */
  const timePattern = /\d{1,2}:\d{2}/g;
  /** 数值格式：带小数点的数字 */
  const numPattern = /\d+\.?\d*/g;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // 匹配以数字开头的行（锅号/编号），跳过表头行
    if (!/^\d/.test(trimmed)) continue;
    // 跳过过短的行
    if (trimmed.length < 3) continue;

    // 提取所有 token（用空格分割）
    const tokens = trimmed.split(/[\s\t]+/).filter((t) => t.length > 0);
    if (tokens.length < 2) continue;

    // 从行中提取所有时间值和数值
    const times = extractTimes(trimmed);

    // 提取数值（排除时间中的数字）
    const lineWithoutTimes = trimmed.replace(timePattern, ' ');
    const nums: string[] = [];
    let numMatch;
    const numRegexGlobal = new RegExp(numPattern);
    while ((numMatch = numRegexGlobal.exec(lineWithoutTimes)) !== null) {
      nums.push(numMatch[0]);
    }

    // 第一个 token 是锅号
    const potNumber = tokens[0].replace(/[^0-9#]/g, (m) => (/\d/.test(m) ? m : ''));
    if (!potNumber) continue;

    // 灭菌记录有 22 个字段，按字段类型分组映射：
    // - 数值字段：数量、压力1、压力2、压力3、实际温度、总灭菌时间
    // - 时间字段（15个）：进炉开始/炉门关闭/灭菌开始/抽真空结束/到110度/保温110度/
    //   到115度/保温115度/升温122度/保温122度/闷锅结束/灭菌结束/排气/开炉门/出炉

    const row = {} as SterilizationRow;
    row['锅号'] = potNumber;

    // 数量：第一个数值
    const numericValues = nums.filter((n) => n !== potNumber);

    row['数量'] = numericValues[0] || '';

    // 时间字段按顺序映射（共15个时间字段）
    const timeFields: (keyof SterilizationRow)[] = [
      '进炉开始时间', '炉门关闭时间', '灭菌开始时间', '抽真空结束时间',
      '到110度时间', '保温110度时间', '到115度时间', '保温115度时间',
      '升温122度时间', '保温122度时间', '闷锅结束时间', '灭菌结束时间',
      '排气时间', '开炉门时间', '出炉时间',
    ];
    timeFields.forEach((field, idx) => {
      row[field] = times[idx] || '';
    });

    // 压力字段：第2、3、4个数值
    row['压力1'] = numericValues[1] || '';
    row['压力2'] = numericValues[2] || '';
    row['压力3'] = numericValues[3] || '';

    // 实际温度：第5个数值
    row['实际温度'] = numericValues[4] || '';

    // 总灭菌时间：最后一个数值
    row['总灭菌时间'] = numericValues[numericValues.length - 1] || '';

    rows.push(row);
  }

  return rows;
}
