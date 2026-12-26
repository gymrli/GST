/**
 * .mogubak 备份包服务（渲染进程）
 *
 * 备份包 = zip 压缩包（扩展名 .mogubak），内含：
 *   - manifest.json：BackupManifest（格式版本、用户、导出时间、各条目指纹）
 *   - data.json    ：{ payloads, logs }（业务数据 + 操作日志）
 *
 * 采集口径与云端备份完全一致（userDataBackup.collectBusinessData /
 * collectOperationLogs），哈希算法一致（computeHash），保证两条备份链路
 * 的数据内容与校验方式统一。
 *
 * 打包：buildBackupPackage() —— 生成 manifest + data.json → zipSync → Uint8Array
 * 解包：parseBackupPackage() —— unzipSync → 逐层校验（格式/版本/schema/逐条 hash）
 *
 * 压缩使用 fflate（纯 JS，无 Node 依赖，Electron 与 Web 通用）。
 */

import { zipSync, unzipSync, strFromU8, strToU8 } from 'fflate';
import {
  MOGUBAK_FORMAT,
  MOGUBAK_FORMAT_VERSION,
  MOGUBAK_SCHEMA_VERSION,
  MOGUBAK_MANIFEST_FILE,
  MOGUBAK_DATA_FILE,
  type BackupManifest,
  type BackupManifestEntry,
  type MogubakData,
} from '@shared/mogubak-contract';
import {
  collectBusinessData,
  collectOperationLogs,
  computeHash,
} from './userDataBackup';
import { getCurrentUser, getCurrentUserId, getCurrentUsername } from './authService';

/** 解析后的备份包（含 manifest 与数据载荷） */
export interface ParsedBackupPackage {
  manifest: BackupManifest;
  /** 业务数据载荷：{ [dataType]: payload | null } */
  payloads: Record<string, unknown>;
  /** 操作日志 */
  logs: { offlineLogs: unknown[]; cachedLogs: unknown[] };
}

/** buildBackupPackage 的构建产物 */
export interface BuiltBackupPackage {
  /** zip 字节流（Electron 走 IPC 写盘 / Web 走 Blob 下载） */
  bytes: Uint8Array;
  /** 建议文件名：壹朵蘑菇办公系统备份_{username}_{yyyyMMdd-HHmm}.mogubak */
  filename: string;
  /** 包摘要（展示给用户确认） */
  manifest: BackupManifest;
}

/** 生成 yyyyMMdd-HHmm 时间戳（文件名用） */
function formatFileTimestamp(date: Date, withSeconds = false): string {
  const p = (n: number, len = 2) => String(n).padStart(len, '0');
  const base = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
  return withSeconds ? `${base}${p(date.getSeconds())}` : base;
}

/** 计算单个载荷的条数（数组=长度；对象=键数；标量=1；空=0） */
function countOf(payload: unknown): number {
  if (payload === null || payload === undefined) return 0;
  if (Array.isArray(payload)) return payload.length;
  if (typeof payload === 'object') return Object.keys(payload as object).length;
  return 1;
}

/**
 * 构建备份包（采集当前用户全部业务数据 + 操作日志）
 *
 * @param options.baseName 可选基础名（自动兜底备份用 `<原名>.autobak-<ts>` 形式时由调用方传入完整基础名）
 * @returns zip 字节流 + 建议文件名 + manifest 摘要
 */
export async function buildBackupPackage(
  options: { baseName?: string } = {},
): Promise<BuiltBackupPackage> {
  const payloads = await collectBusinessData();
  const logs = collectOperationLogs();

  const now = new Date();
  const entries: BackupManifestEntry[] = [];

  for (const [dataType, payload] of Object.entries(payloads)) {
    entries.push({
      dataType,
      count: countOf(payload),
      hash: computeHash(JSON.stringify(payload ?? null)),
    });
  }

  // 操作日志作为独立条目参与指纹（与云端备份的 operation_logs 口径一致）
  const logsPayload = { offlineLogs: logs.offlineLogs, cachedLogs: logs.cachedLogs };
  entries.push({
    dataType: 'operation_logs',
    count: logs.offlineLogs.length + logs.cachedLogs.length,
    hash: computeHash(JSON.stringify(logsPayload)),
  });

  let appVersion = 'unknown';
  try {
    if (typeof __APP_VERSION__ !== 'undefined') appVersion = __APP_VERSION__;
  } catch { /* ignore */ }

  const manifest: BackupManifest = {
    format: MOGUBAK_FORMAT,
    formatVersion: MOGUBAK_FORMAT_VERSION,
    appVersion,
    schemaVersion: MOGUBAK_SCHEMA_VERSION,
    userId: getCurrentUserId(),
    username: getCurrentUsername(),
    exportedAt: now.toISOString(),
    entries,
  };

  const data: MogubakData = { payloads, logs: logsPayload };
  const bytes = zipSync({
    [MOGUBAK_MANIFEST_FILE]: strToU8(JSON.stringify(manifest)),
    [MOGUBAK_DATA_FILE]: strToU8(JSON.stringify(data)),
  });

  const user = getCurrentUser();
  const displayName = user?.display_name || getCurrentUsername() || 'anonymous';
  const filename = options.baseName
    ? `${options.baseName}.mogubak`
    : `壹朵蘑菇办公系统备份_${displayName}_${formatFileTimestamp(now)}.mogubak`;

  return { bytes, filename, manifest };
}

/**
 * 解析并校验备份包
 *
 * 校验项（任一不通过抛出带原因的 Error）：
 *   1. 可解压且包含 manifest.json / data.json
 *   2. manifest.format === 'mogubak'
 *   3. formatVersion 不高于当前支持的 MOGUBAK_FORMAT_VERSION（过新 → 提示升级客户端）
 *   4. schemaVersion 不高于当前支持的 MOGUBAK_SCHEMA_VERSION
 *   5. manifest.userId 字段类型合法（存在校验；默认**不**要求与当前登录用户一致，
 *      备份包是跨设备/跨用户迁移通道，归属信息仅供界面展示）
 *   6. 逐 dataType 复算内容哈希，与 manifest.entries 比对（防篡改/损坏）
 *
 * @param bytes    备份包字节流
 * @param expected 可选期望归属（传入 userId 时，备份包归属不一致将抛错）
 */
export function parseBackupPackage(
  bytes: Uint8Array,
  expected: { userId?: number | null } = {},
): ParsedBackupPackage {
  // 1. 解压
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('无法解压该文件：它不是有效的 .mogubak 备份包（文件可能损坏或选错）');
  }

  // 2. manifest.json
  const manifestRaw = files[MOGUBAK_MANIFEST_FILE];
  if (!manifestRaw) {
    throw new Error('备份包缺少 manifest.json，不是壹朵蘑菇办公系统备份包');
  }
  let manifest: BackupManifest;
  try {
    manifest = JSON.parse(strFromU8(manifestRaw)) as BackupManifest;
  } catch {
    throw new Error('manifest.json 解析失败，备份包可能已损坏');
  }

  // 3. 格式标识
  if (manifest?.format !== MOGUBAK_FORMAT) {
    throw new Error(`备份包格式不正确（format=${String(manifest?.format)}），仅支持 ${MOGUBAK_FORMAT} 格式`);
  }

  // 4. 格式版本
  if (typeof manifest.formatVersion !== 'number' || manifest.formatVersion > MOGUBAK_FORMAT_VERSION) {
    throw new Error(
      `备份包格式版本过新（v${String(manifest.formatVersion)}），当前客户端支持到 v${MOGUBAK_FORMAT_VERSION}，请先升级客户端`,
    );
  }

  // 5. schema 版本
  if (typeof manifest.schemaVersion !== 'number' || manifest.schemaVersion > MOGUBAK_SCHEMA_VERSION) {
    throw new Error(
      `备份数据结构版本过新（schema v${String(manifest.schemaVersion)}），当前客户端支持到 v${MOGUBAK_SCHEMA_VERSION}，请先升级客户端`,
    );
  }

  // 6. userId 字段合法性（null 表示导出时未登录）
  if (manifest.userId !== null && typeof manifest.userId !== 'number') {
    throw new Error('备份包 manifest.userId 字段异常，文件可能被修改过');
  }
  if (
    expected.userId !== undefined &&
    expected.userId !== null &&
    manifest.userId !== null &&
    manifest.userId !== expected.userId
  ) {
    throw new Error(`备份包属于用户「${manifest.username ?? manifest.userId}」，与当前登录用户不一致`);
  }

  // 7. data.json + 逐条哈希复算
  const dataRaw = files[MOGUBAK_DATA_FILE];
  if (!dataRaw) {
    throw new Error('备份包缺少 data.json，不是壹朵蘑菇办公系统备份包');
  }
  let data: MogubakData;
  try {
    data = JSON.parse(strFromU8(dataRaw)) as MogubakData;
  } catch {
    throw new Error('data.json 解析失败，备份包可能已损坏');
  }
  if (!data || typeof data !== 'object' || typeof data.payloads !== 'object' || data.payloads === null) {
    throw new Error('备份包数据结构异常（缺少 payloads）');
  }

  if (Array.isArray(manifest.entries)) {
    for (const entry of manifest.entries) {
      let actual: string;
      if (entry.dataType === 'operation_logs') {
        actual = computeHash(JSON.stringify({
          offlineLogs: data.logs?.offlineLogs ?? [],
          cachedLogs: data.logs?.cachedLogs ?? [],
        }));
      } else if (entry.dataType in data.payloads) {
        const payload = data.payloads[entry.dataType];
        actual = computeHash(JSON.stringify(payload ?? null));
      } else {
        throw new Error(`备份包缺少数据条目「${entry.dataType}」，文件可能不完整`);
      }
      if (actual !== entry.hash) {
        throw new Error(`数据条目「${entry.dataType}」校验失败（内容与 manifest 指纹不符），备份包可能已损坏或被修改`);
      }
    }
  }

  return {
    manifest,
    payloads: data.payloads,
    logs: {
      offlineLogs: Array.isArray(data.logs?.offlineLogs) ? data.logs!.offlineLogs : [],
      cachedLogs: Array.isArray(data.logs?.cachedLogs) ? data.logs!.cachedLogs : [],
    },
  };
}

/** 生成导入前自动兜底备份的文件名：`<原名>.autobak-<yyyyMMdd-HHmmss>`（不含扩展名） */
export function buildAutoBackupBaseName(originalFilename: string): string {
  const stem = originalFilename.replace(/\.mogubak$/i, '') || '壹朵蘑菇办公系统备份';
  return `${stem}.autobak-${formatFileTimestamp(new Date(), true)}`;
}
