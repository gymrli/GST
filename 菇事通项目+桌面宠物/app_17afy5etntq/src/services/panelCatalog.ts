/**
 * 功能面板目录服务（后端数据驱动侧边栏分组/模块）
 *
 * 数据源：GET {authBase}/api/auth/panel-catalog?client=web
 *   请求头 X-Session-Token: <session.token>（取自 authService 的会话）
 *   返回：{ success, client, version, groups:[{ groupId, label, icon, items:[{key,label,route}] }] }
 *
 * 设计约定（硬要求）：
 *   - 端点不可达 / 超时 / 401 / 非 200 / 空响应 → 一律返回 null，绝不 throw；
 *     由 usePanelCatalog 回退本地 NAV_GROUPS，保证侧边栏永不空白。
 *   - 按 version 比对更新缓存，避免相同版本重复落盘。
 *   - 后端目录只作「标签 / 顺序」叠加层，不负责可见性（可见性由 permissions 判定）。
 */

import { getAuthBaseUrl, readRawSession } from './authService';
import { fetchWithTimeout } from './serverApi';

/** 三端客户端类型（与后端 panel_catalog.client_type 对齐） */
export type PanelCatalogClient = 'web' | 'desktop' | 'mobile';

/** 目录项 */
export interface PanelCatalogItem {
  key: string;
  label: string;
  route: string;
}

/** 目录分组 */
export interface PanelCatalogGroup {
  groupId: string;
  label: string;
  icon: string;
  items: PanelCatalogItem[];
}

/** 后端响应结构 */
export interface PanelCatalogResponse {
  success: boolean;
  client: string;
  version: string | null;
  groups: PanelCatalogGroup[];
}

/** 缓存条目 */
interface PanelCatalogCacheEntry {
  version: string | null;
  groups: PanelCatalogGroup[];
}

const CACHE_PREFIX = 'mogu_panel_catalog_cache_v1:';
const FETCH_TIMEOUT = 10000;

/** 内存缓存（进程内，读写优先于 localStorage） */
const memoryCache = new Map<string, PanelCatalogCacheEntry>();

function storageKey(client: string): string {
  return `${CACHE_PREFIX}${client}`;
}

/** 将任意后端返回归一化为安全的 PanelCatalogGroup[]（丢弃结构非法的条目） */
function normalizeGroups(raw: unknown): PanelCatalogGroup[] {
  if (!Array.isArray(raw)) return [];
  const groups: PanelCatalogGroup[] = [];
  for (const g of raw) {
    if (!g || typeof g !== 'object') continue;
    const src = g as PanelCatalogGroup;
    const gid = typeof src.groupId === 'string' ? src.groupId : '';
    if (!gid) continue;
    const items: PanelCatalogItem[] = [];
    if (Array.isArray(src.items)) {
      for (const it of src.items) {
        if (!it || typeof it !== 'object') continue;
        const item = it as PanelCatalogItem;
        const key = typeof item.key === 'string' ? item.key : '';
        if (!key) continue;
        items.push({
          key,
          label: typeof item.label === 'string' ? item.label : key,
          route: typeof item.route === 'string' ? item.route : `/${key}`,
        });
      }
    }
    groups.push({
      groupId: gid,
      label: typeof src.label === 'string' ? src.label : gid,
      icon: typeof src.icon === 'string' ? src.icon : '',
      items,
    });
  }
  return groups;
}

/** 读取缓存条目（内存 → localStorage）；无则返回 null */
function getCacheEntry(client: string): PanelCatalogCacheEntry | null {
  const mem = memoryCache.get(client);
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(storageKey(client));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PanelCatalogCacheEntry;
    if (!parsed || !Array.isArray(parsed.groups)) return null;
    const entry: PanelCatalogCacheEntry = {
      version: typeof parsed.version === 'string' ? parsed.version : null,
      groups: normalizeGroups(parsed.groups),
    };
    memoryCache.set(client, entry);
    return entry;
  } catch {
    return null;
  }
}

/** 写入缓存（内存 + localStorage，任一不可用则静默降级） */
function setCacheEntry(client: string, entry: PanelCatalogCacheEntry): void {
  memoryCache.set(client, entry);
  try {
    localStorage.setItem(storageKey(client), JSON.stringify(entry));
  } catch {
    /* localStorage 不可用（隐私模式 / 配额）时仅保留内存缓存 */
  }
}

/** 同步读取已缓存的目录（供 Hook 首帧渲染，避免闪烁/空白）；无有效缓存返回 null */
export function readCachedPanelCatalog(client: PanelCatalogClient = 'web'): PanelCatalogGroup[] | null {
  const entry = getCacheEntry(client);
  return entry && entry.groups.length > 0 ? entry.groups : null;
}

/**
 * 拉取后端面板目录
 * @returns 成功且非空时返回 groups（并更新缓存）；失败 / 超时 / 非 200 / 空响应 → null（不 throw）
 */
export async function fetchPanelCatalog(
  client: PanelCatalogClient = 'web',
): Promise<PanelCatalogGroup[] | null> {
  const session = readRawSession();
  const token = session?.token;
  if (!token) return null; // 未登录无凭证 → 直接回退本地，不发无效请求

  const url = `${getAuthBaseUrl()}/api/auth/panel-catalog?client=${encodeURIComponent(client)}`;
  try {
    const resp = await fetchWithTimeout(
      url,
      { method: 'GET', headers: { 'X-Session-Token': token } },
      FETCH_TIMEOUT,
    );
    if (!resp.ok) return null; // 401 / 403 / 5xx → 回退本地

    const data = (await resp.json()) as PanelCatalogResponse | null;
    if (!data || data.success !== true) return null;

    const groups = normalizeGroups(data.groups);
    if (groups.length === 0) return null; // 空目录 → 回退本地（前端走内置兜底）

    const version = typeof data.version === 'string' ? data.version : null;
    const prev = getCacheEntry(client);
    if (!prev || prev.version !== version) {
      setCacheEntry(client, { version, groups });
    }
    return groups;
  } catch {
    return null; // 超时 / 网络异常 → 回退本地
  }
}

/** 清空某端缓存（登出 / 角色切换等场景可调用） */
export function clearPanelCatalogCache(client: PanelCatalogClient = 'web'): void {
  memoryCache.delete(client);
  try {
    localStorage.removeItem(storageKey(client));
  } catch {
    /* ignore */
  }
}
