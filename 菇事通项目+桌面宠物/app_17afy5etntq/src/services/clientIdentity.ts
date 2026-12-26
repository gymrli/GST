/**
 * 客户端身份标识管理
 *
 * 为每台客户端生成唯一 ID，持久化到 localStorage
 * 用于数据上传时的客户端识别
 */

const CLIENT_ID_KEY = 'mogu_client_id';
const CLIENT_INFO_KEY = 'mogu_client_info';

/** 客户端信息 */
export interface ClientInfo {
  /** 客户端唯一 ID */
  clientId: string;
  /** 客户端名称（可选，如"车间A-电脑1"） */
  clientName?: string;
  /** 创建时间 */
  createdAt: string;
  /** 最后活跃时间 */
  lastActiveAt: string;
}

/** 生成 UUID v4 */
function generateUUID(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // 回退方案
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** 获取或创建客户端 ID */
export function getClientId(): string {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = generateUUID();
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

/** 获取客户端完整信息 */
export function getClientInfo(): ClientInfo {
  const id = getClientId();
  let info: ClientInfo | null = null;

  try {
    const saved = localStorage.getItem(CLIENT_INFO_KEY);
    if (saved) {
      info = JSON.parse(saved) as ClientInfo;
    }
  } catch { /* ignore */ }

  if (!info) {
    info = {
      clientId: id,
      createdAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    };
    localStorage.setItem(CLIENT_INFO_KEY, JSON.stringify(info));
  }

  return info;
}

/** 更新客户端信息 */
export function updateClientInfo(updates: Partial<Omit<ClientInfo, 'clientId' | 'createdAt'>>): ClientInfo {
  const info = getClientInfo();
  const updated: ClientInfo = {
    ...info,
    ...updates,
    lastActiveAt: new Date().toISOString(),
  };
  localStorage.setItem(CLIENT_INFO_KEY, JSON.stringify(updated));
  return updated;
}

/** 刷新最后活跃时间 */
export function touchClientActive(): void {
  updateClientInfo({});
}
