/**
 * 大体积业务 JSON 在 localStorage 中的压缩读写（2026-11-27）
 *
 * 背景：阶段计件记录（stage_piecework_records）已达 2.26M 字符（≈4.3MB UTF-16），
 * Chromium 单 origin 的 localStorage 配额约 5MB（按 UTF-16 约 2.5M 字符计），
 * 再叠加 HRM 人员库（约 23 万字符）等其它 key 后必然超限 → setItem 抛
 * QuotaExceededError，表现为「下载数据后 / 日常录入后计件记录丢失」。
 *
 * 方案：JSON 文本 gzip 压缩后转 base64 存储，前缀 __MOGU_GZ1__ 标识；
 *   - 实测 2.26M 字符 → 约 14 万字节（5.7%），base64 后约 18.5 万字符，
 *     配额占用从 ~4.5MB 降到 ~0.37MB；
 *   - 读取兼容旧版明文（无前缀直接 JSON.parse），升级无需迁移、不丢数据；
 *   - 解压结果按「存储键 + 原始存储串」缓存，同一会话内不重复解压；
 *   - 旧版明文大值在首次读取时就地压缩（compactLegacyPlainValue），
 *     立即释放配额，避免其它数据写入继续报配额不足。
 *
 * 说明：gzip/gunzip 均为 fflate 的同步实现，保持 localStorage 的同步语义。
 */
import { gzipSync, gunzipSync, strToU8, strFromU8 } from 'fflate';

/** 压缩存储前缀（出现即代表 gzip + base64 编码） */
const COMPRESSED_PREFIX = '__MOGU_GZ1__';

/** 旧版明文超过该字符数时，读取时顺手压缩落盘 */
const LEGACY_COMPACT_THRESHOLD = 256 * 1024;

/**
 * 允许保持压缩存储的 key（读取侧已做压缩感知）
 *
 * 2026-11-27 事故：0.3.98 的下载还原把**所有** localStorage 数据项都写成了压缩格式，
 * 但岗位单价 / 班组长设置 / 员工绩效设置等业务读取端仍是 `JSON.parse(getItem(...))`，
 * 解析失败 → 页面回落默认值 → 表现为「设置丢了」。
 * 因此只有下列 key 允许压缩，其余一律保持明文。
 */
const KEEP_COMPRESSED_PATTERNS: RegExp[] = [
  /^(?:mogu_u\d+_)?stage_piecework_records$/,
];
const KEEP_COMPRESSED_KEYS = new Set<string>([
  'stage_piecework_records_backup_wagev1',
]);

/** 该 key 是否允许以压缩格式存储 */
export function isCompressedKeyAllowed(key: string): boolean {
  if (KEEP_COMPRESSED_KEYS.has(key)) return true;
  return KEEP_COMPRESSED_PATTERNS.some((p) => p.test(key));
}

/** 解压缓存：key → { 原始存储串, 解压后的 JSON 文本 }（LRU：按最近访问排序，超限淘汰） */
const decompressedCache = new Map<string, { raw: string; json: string }>();
/** 解压缓存上限：条目数与解压文本总字符数（避免多 key 读取后内存只增不减） */
const DECOMPRESSED_CACHE_MAX_ENTRIES = 24;
const DECOMPRESSED_CACHE_MAX_CHARS = 8 * 1024 * 1024;

function setDecompressedCache(key: string, raw: string, json: string): void {
  decompressedCache.delete(key);
  decompressedCache.set(key, { raw, json });
  let totalChars = 0;
  for (const entry of decompressedCache.values()) totalChars += entry.json.length;
  while (
    decompressedCache.size > DECOMPRESSED_CACHE_MAX_ENTRIES ||
    (totalChars > DECOMPRESSED_CACHE_MAX_CHARS && decompressedCache.size > 1)
  ) {
    const oldestKey = decompressedCache.keys().next().value as string | undefined;
    if (oldestKey === undefined || oldestKey === key) break;
    const oldest = decompressedCache.get(oldestKey);
    decompressedCache.delete(oldestKey);
    totalChars -= oldest?.json.length ?? 0;
  }
}

/** Uint8Array → base64（分块拼接，避免 apply 参数过多导致栈溢出） */
function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** base64 → Uint8Array */
function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * 将已序列化的 JSON 文本压缩后写入
 *
 * 配额不足时抛出原生 QuotaExceededError，由调用方按原有语义处理
 * （提示用户 / 释放可回收空间后重试）。
 */
export function writeCompressedJson(key: string, json: string): void {
  const compressed = COMPRESSED_PREFIX + bytesToBase64(gzipSync(strToU8(json), { level: 6 }));
  localStorage.setItem(key, compressed);
  decompressedCache.delete(key);
  setDecompressedCache(key, compressed, json);
}

/** 序列化 + 压缩写入 */
export function writeJsonValue(key: string, value: unknown): void {
  writeCompressedJson(key, JSON.stringify(value));
}

/** 解析单个存储串（兼容旧版明文，解密结果按 key 缓存） */
export function parseStoredJson(key: string, raw: string): unknown {
  if (!raw.startsWith(COMPRESSED_PREFIX)) {
    decompressedCache.delete(key);
    return JSON.parse(raw);
  }
  const cached = decompressedCache.get(key);
  if (cached && cached.raw === raw) {
    // 命中后移到队尾，保持 LRU 顺序
    decompressedCache.delete(key);
    decompressedCache.set(key, cached);
    return JSON.parse(cached.json);
  }
  const json = strFromU8(gunzipSync(base64ToBytes(raw.slice(COMPRESSED_PREFIX.length))));
  setDecompressedCache(key, raw, json);
  return JSON.parse(json);
}

/** 读取并解析（键不存在返回 null；解析失败抛错，由调用方按原有语义 catch） */
export function readJsonValue(key: string): unknown {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  return parseStoredJson(key, raw);
}

/**
 * 旧版明文大值就地压缩（幂等、失败静默）
 *
 * 升级后用户还没触发过一次写入时，先把 2.26M 字符的明文换成压缩存储，
 * 立即把配额占用从 ~4.5MB 降到 ~0.37MB，避免其它数据写入继续报配额不足。
 *
 * @returns 是否发生了压缩
 */
export function compactLegacyPlainValue(key: string, minChars = LEGACY_COMPACT_THRESHOLD): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (!raw || raw.startsWith(COMPRESSED_PREFIX) || raw.length < minChars) return false;
    writeCompressedJson(key, raw); // raw 本身即合法 JSON 文本
    const after = localStorage.getItem(key)?.length ?? 0;
    console.log(`[localJsonStorage] 已将 ${key} 明文压缩存储：${raw.length} → ${after} 字符`);
    return true;
  } catch {
    return false;
  }
}

/**
 * 启动自愈：把「本不该压缩」的 localStorage 值还原为明文
 *
 * 背景：0.3.98 的下载还原误把所有 localStorage 数据项都写成压缩格式，
 * 而岗位单价、班组长设置、员工绩效设置等业务读取端只做 `JSON.parse`，
 * 解析失败后回落默认值 → 用户看到「设置丢失」。
 *
 * 本函数在 React 挂载前执行：逐键检查 `__MOGU_GZ1__` 前缀，除阶段计件主记录
 * 与其迁移备份（读取侧已适配）外，全部解压后写回明文 JSON。
 *
 * 幂等、逐键容错；返回修复的键数量。
 */
export function decompressUnexpectedCompressedValues(): number {
  let fixed = 0;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k) keys.push(k);
    }
    for (const key of keys) {
      if (isCompressedKeyAllowed(key)) continue;
      const raw = localStorage.getItem(key);
      if (!raw || !raw.startsWith(COMPRESSED_PREFIX)) continue;
      try {
        const json = strFromU8(gunzipSync(base64ToBytes(raw.slice(COMPRESSED_PREFIX.length))));
        localStorage.setItem(key, json);
        decompressedCache.delete(key);
        fixed += 1;
        console.log(`[localJsonStorage] 设置项 ${key} 已由压缩格式还原为明文`);
      } catch { /* 单键失败不影响其它键 */ }
    }
  } catch { /* ignore */ }
  return fixed;
}
