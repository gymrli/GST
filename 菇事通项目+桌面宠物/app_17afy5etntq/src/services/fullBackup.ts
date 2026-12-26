/**
 * 全量备份（指定账户【李远灿】）（2026-12-20 新增）
 * ------------------------------------------------------------------
 * - 逐个用户拉取云端最新快照
 * - 用菇事通内置密钥加密（AES-GCM 256），只有本程序能解码
 * - 一个用户一个子文件夹；每点击一次备份生成一个独立备份包
 */

import { fetchOpsUsers, fetchUserLatestSnapshot, type OpsUserItem } from './opsApi';

const BACKUP_MAGIC = 'MOGU-FULL-BACKUP-V1\n';
const BACKUP_EXT = '.moguenc';
// 菇事通专属密钥材料（仅用于本程序备份包加解密，请勿改动，否则旧备份包无法解码）
const KEY_MATERIAL = 'mogu-gushitong-full-backup-key::2026-12-20::yiduomogu::v1';

export interface FullBackupUser extends OpsUserItem {}

export interface FullBackupPackage {
  format: 'mogu-full-backup';
  version: 1;
  exportedAt: string;
  exportedBy: string;
  user: {
    id: number;
    username: string;
    displayName: string;
    role: string;
  };
  records: Array<{ data_type: string; upload_time: string; payload: unknown }>;
}

function sanitizeSegment(input: string): string {
  const cleaned = String(input || '')
    .replace(/[\\/:*?"<>|\r\n]/g, '_')
    .replace(/^\.+$/, '_')
    .trim();
  return cleaned || 'user';
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function formatStamp(d: Date): string {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function deriveBackupKey(): Promise<CryptoKey> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('当前环境不支持加密，请在菇事通桌面客户端中执行备份');
  }
  const data = new TextEncoder().encode(KEY_MATERIAL);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** 加密备份包为二进制（文件头 + base64(iv + 密文)） */
export async function encryptFullBackupPackage(pkg: FullBackupPackage): Promise<Uint8Array> {
  const key = await deriveBackupKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(pkg));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const merged = new Uint8Array(iv.length + cipher.length);
  merged.set(iv, 0);
  merged.set(cipher, iv.length);
  const text = BACKUP_MAGIC + bytesToBase64(merged);
  return new TextEncoder().encode(text);
}

/** 解码备份包（仅菇事通本程序使用） */
export async function decodeFullBackupPackage(bytes: Uint8Array): Promise<FullBackupPackage> {
  const text = new TextDecoder().decode(bytes);
  if (!text.startsWith(BACKUP_MAGIC)) {
    throw new Error('不是有效的菇事通全量备份包');
  }
  const merged = base64ToBytes(text.slice(BACKUP_MAGIC.length).trim());
  if (merged.length <= 12) throw new Error('备份包内容损坏');
  const key = await deriveBackupKey();
  const iv = merged.slice(0, 12);
  const cipher = merged.slice(12);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  const pkg = JSON.parse(new TextDecoder().decode(plain)) as FullBackupPackage;
  if (pkg?.format !== 'mogu-full-backup') throw new Error('备份包格式不匹配');
  return pkg;
}

/** 获取全部用户列表（备份对象） */
export async function fetchFullBackupUsers(): Promise<FullBackupUser[]> {
  return fetchOpsUsers();
}

/** 拉取单个用户的最新快照并打包（未加密） */
export async function buildUserFullBackupPackage(
  user: FullBackupUser,
  exportedBy: string,
): Promise<{ pkg: FullBackupPackage; recordCount: number }> {
  const records = await fetchUserLatestSnapshot(user.id);
  const latestByType = new Map<string, { data_type: string; upload_time: string; payload: unknown }>();
  for (const rec of records) {
    const prev = latestByType.get(rec.data_type);
    if (!prev || (rec.upload_time || '') > (prev.upload_time || '')) {
      latestByType.set(rec.data_type, {
        data_type: rec.data_type,
        upload_time: rec.upload_time || '',
        payload: rec.payload,
      });
    }
  }
  const pkg: FullBackupPackage = {
    format: 'mogu-full-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    exportedBy,
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
    },
    records: Array.from(latestByType.values()),
  };
  return { pkg, recordCount: pkg.records.length };
}

/** 单个用户的备份子文件夹名（一个用户一个文件夹） */
export function userBackupFolderName(user: FullBackupUser): string {
  const name = sanitizeSegment(user.username || user.displayName || `用户${user.id}`);
  return `${name}_${user.id}`;
}

/** 单个备份包文件名（每点击一次生成一个） */
export function userBackupFileName(user: FullBackupUser, when: Date = new Date()): string {
  const name = sanitizeSegment(user.username || user.displayName || `用户${user.id}`);
  return `菇事通备份_${name}_${formatStamp(when)}${BACKUP_EXT}`;
}

function inElectronEnv(): boolean {
  return typeof window !== 'undefined' && !!(window as any).electronAPI;
}

/** 获取默认主文件夹（桌面端：文档/菇事通全量备份；网页端返回空字符串由用户选择） */
export async function getDefaultBackupRootFolder(): Promise<string> {
  if (inElectronEnv() && (window as any).electronAPI?.fullBackupDefaultFolder) {
    const res = await (window as any).electronAPI.fullBackupDefaultFolder();
    return res?.success ? String(res.folderPath || '') : '';
  }
  return '';
}

/** 选择主文件夹（桌面端弹系统文件夹选择框） */
export async function pickBackupRootFolder(defaultPath?: string): Promise<{ canceled: boolean; folderPath?: string }> {
  if (inElectronEnv() && (window as any).electronAPI?.fullBackupPickFolder) {
    const res = await (window as any).electronAPI.fullBackupPickFolder({ defaultPath });
    if (res?.canceled) return { canceled: true };
    if (!res?.success) throw new Error(res?.message || '选择文件夹失败');
    return { canceled: false, folderPath: String(res.folderPath || '') };
  }
  throw new Error('当前环境不支持选择本地文件夹，请在菇事通桌面客户端中执行备份');
}

/** 将加密后的备份包写入「主文件夹/用户子文件夹/备份包」 */
export async function writeUserBackupFile(
  rootFolder: string,
  user: FullBackupUser,
  bytes: Uint8Array,
  when: Date = new Date(),
): Promise<{ filePath: string }> {
  const subFolder = userBackupFolderName(user);
  const fileName = userBackupFileName(user, when);
  if (inElectronEnv() && (window as any).electronAPI?.fullBackupWriteFile) {
    const res = await (window as any).electronAPI.fullBackupWriteFile({
      folderPath: rootFolder,
      subFolder,
      fileName,
      data: bytes,
    });
    if (!res?.success) throw new Error(res?.message || '写入备份包失败');
    return { filePath: String(res.filePath || '') };
  }
  // 网页端回退：浏览器下载（无法自动建子文件夹，文件名带用户名）
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${subFolder}__${fileName}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
  return { filePath: `${subFolder}/${fileName}（浏览器下载）` };
}
