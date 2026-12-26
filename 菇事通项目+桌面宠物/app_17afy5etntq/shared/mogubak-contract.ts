/**
 * .mogubak 备份包契约（渲染进程 / 主进程共享）
 *
 * 备份包本质：一个 zip 压缩包（扩展名 .mogubak），内部包含：
 *   - manifest.json ：BackupManifest 结构（包元信息 + 各数据条目指纹）
 *   - data.json     ：{ payloads, logs } 业务数据载荷与操作日志
 *
 * 本文件只放「结构与常量契约」，不放实现：
 *   - 打包/解包实现见 src/services/mogubak.ts（fflate，渲染进程）
 *   - hash 算法与 src/services/userDataBackup.ts 的 computeHash 保持一致（DJB2 变体）
 */

/** 备份包格式标识（manifest.format 必须等于该值） */
export const MOGUBAK_FORMAT = 'mogubak' as const;

/** 当前支持的备份包格式版本（manifest.formatVersion 大于该值 → 拒绝导入） */
export const MOGUBAK_FORMAT_VERSION = 1;

/** 当前业务数据 schema 版本（manifest.schemaVersion 大于该值 → 拒绝导入） */
export const MOGUBAK_SCHEMA_VERSION = 1;

/** 备份包文件扩展名（不含点） */
export const MOGUBAK_FILE_EXTENSION = 'mogubak';

/** data.json 内的文件名常量 */
export const MOGUBAK_MANIFEST_FILE = 'manifest.json';
export const MOGUBAK_DATA_FILE = 'data.json';

/** manifest 中单个数据条目的指纹 */
export interface BackupManifestEntry {
  /** 业务数据类型（与 userDataBackup.BACKUP_ITEMS 的 dataType 一致；操作日志为 'operation_logs'） */
  dataType: string;
  /** 条数（数组取长度；设置/配置对象取键数；无法计数时为 1） */
  count: number;
  /** 内容哈希（computeHash(JSON.stringify(payload))，与上传哈希同算法） */
  hash: string;
}

/** manifest.json 结构 */
export interface BackupManifest {
  format: typeof MOGUBAK_FORMAT;
  formatVersion: number;
  /** 导出时客户端版本（__APP_VERSION__，取不到时为 'unknown'） */
  appVersion: string;
  schemaVersion: number;
  /** 导出时登录用户 id（未登录为 null） */
  userId: number | null;
  /** 导出时登录用户名（未登录为 'anonymous'） */
  username: string;
  /** 导出时间（ISO 8601） */
  exportedAt: string;
  /** 各数据条目指纹（含 operation_logs） */
  entries: BackupManifestEntry[];
}

/** data.json 结构 */
export interface MogubakData {
  /** 业务数据载荷：{ [dataType]: payload | null }（与 collectBusinessData 返回结构一致） */
  payloads: Record<string, unknown>;
  /** 操作日志（与 collectOperationLogs 返回结构一致） */
  logs: {
    offlineLogs: unknown[];
    cachedLogs: unknown[];
  };
}

/** 单个数据类型的导入结果 */
export interface BackupImportEntryResult {
  dataType: string;
  success: boolean;
  /** 实际写入条数（成功时有意义） */
  count: number;
  /** 失败原因（失败时有意义） */
  error?: string;
}

/** 备份包导入结果报告 */
export interface BackupImportReport {
  success: boolean;
  /** 导入前自动兜底备份的存放位置（文件路径或「浏览器下载」），未生成时为 null */
  autoBackupLocation: string | null;
  /** 成功恢复的数据类型数 */
  restoredCount: number;
  /** 失败的数据类型数 */
  failedCount: number;
  /** 各类型明细 */
  entries: BackupImportEntryResult[];
  /** 面向用户的汇总文案 */
  message: string;
}
