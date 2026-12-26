/**
 * 耗材申购数据层（2026-12-06 新增）
 * ------------------------------------------------------------------
 * 需求来源：《交互升级提示》2.2「新增一级功能模块：耗材申购」
 *
 * 存储方案：
 *   - 条目（含参考图片 dataURL）走**独立 IndexedDB 库** `mogu_purchase_data[_u{uid}]`。
 *     不复用主库 mogu_app_data 是刻意的：主库一旦升版本，窗口/浮窗同时持有旧连接时
 *     upgrade 会被 blocked，initDB 可能永久挂起（历史踩过坑）。独立库自带版本号，
 *     与主库生命周期完全隔离，升级互不影响。
 *   - 归属申购选项（名称列表）体积很小，走 localStorage（user 作用域），
 *     已在 userScopedStorage.USER_SCOPED_KEYS 与 userDataBackup.BACKUP_ITEMS 登记。
 *   - 图片随条目一起进备份（上传/下载数据、.mogubak 备份包都会带上 dataURL）。
 */

import type { ClipboardEvent as ReactClipboardEvent } from 'react';
import { openDB, type IDBPDatabase } from 'idb';
import { getUserScopedKey, readSessionUserId } from '@/services/userScopedStorage';
import { getOpsViewTarget, opsViewDbSuffix } from '@/services/opsView';
import { guardWrite } from '@/services/readonlyMode';

/** 单条耗材申购记录 */
export interface IPurchaseItem {
  /** 主键（备份合并按 id 去重） */
  id: string;
  /** 名称 */
  name: string;
  /** 规格 */
  spec: string;
  /** 数量 */
  quantity: number;
  /** 单位 */
  unit: string;
  /** 单价（元） */
  price: number;
  /** 参考图片（dataURL，压缩后的 JPEG；空串表示未上传） */
  image: string;
  /** 备用链接 */
  link: string;
  /** 归属申购（选项名，如「生产申购」） */
  category: string;
  /** 期望到货时间（YYYY-MM-DD） */
  expectedDate: string;
  /**
   * 归档时间（2026-12-15 新增）
   *
   * 空串 / undefined = 当前申购计划中的记录（展示在上方主表）；
   * 非空 = 已归档到下方「已申购记录预览表」的记录（主表不再展示，可在下方按名称检索调取）。
   * 归档记录仍保存在同一 items 数组里，因此备份 / 上传下载数据会自动包含，无需新增存储键。
   */
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** 归属申购默认选项（用户口径 2026-12-06） */
export const DEFAULT_PURCHASE_CATEGORIES = ['生产申购', '仓库申购', '行政申购'];

/**
 * 物资库条目（2026-12-06 新增「申购数据库」）
 * ------------------------------------------------------------
 * 需求：用户可以按归属预制「每月都要申购」的物资，下次直接勾选调用，不用重复录入。
 *
 * 与申购条目的区别：
 *   - IPurchaseItem 是「这一期要买的东西」（有数量、有期望到货）；
 *   - IPurchaseCatalogItem 是「常备清单里的东西」（有默认数量/单价/图片，可反复取用）。
 * 两者存在同一个独立 IndexedDB 库里，物资库用独立键 'catalog'，互不影响。
 */
export interface IPurchaseCatalogItem {
  id: string;
  /** 归属申购（与条目一致的类别名） */
  category: string;
  name: string;
  spec: string;
  /** 单位 */
  unit: string;
  /** 参考单价（元） */
  price: number;
  /** 默认数量（每月常用量，生成申购单时带出，可再改） */
  defaultQuantity: number;
  /** 参考图片（dataURL） */
  image: string;
  /** 备用链接 */
  link: string;
  /**
   * 使用部门（2026-12-08 新增，可多选）
   *
   * 选项来源：鹿茸菇生产部「人员信息」里出现过的部门名。
   */
  departments: string[];
  /** 备注（如「每月固定 2 箱」） */
  note: string;
  createdAt: string;
  updatedAt: string;
}

/** 归属申购选项的 localStorage 键（user 作用域） */
export const PURCHASE_CATEGORY_KEY = 'purchase_request_categories';

/** 数据变更事件（同窗口内多组件刷新用） */
export const PURCHASE_CHANGED_EVENT = 'mogu-purchase-request-changed';

// ============== 独立 IndexedDB ==============

const PURCHASE_DB_NAME = 'mogu_purchase_data';
const PURCHASE_DB_VERSION = 1;
const PURCHASE_STORE = 'items';
const PURCHASE_ALL_KEY = 'all';

let dbPromise: Promise<IDBPDatabase> | null = null;

/** 当前会话用户后缀：登录用户独立库，游客用共享库；程序运维只读查看时走隔离库 */
function dbNameOf(): string {
  const opsTarget = getOpsViewTarget();
  if (opsTarget) return `${PURCHASE_DB_NAME}_${opsViewDbSuffix(opsTarget.userId)}`;
  let uid: number | null = null;
  try {
    uid = readSessionUserId();
  } catch {
    uid = null;
  }
  return uid != null ? `${PURCHASE_DB_NAME}_u${uid}` : PURCHASE_DB_NAME;
}

/** 2026-12-20：切换只读查看隔离库前，关闭现有连接（下次访问自动按新库名重开） */
export function resetPurchaseDbConnection(): void {
  if (dbPromise) {
    dbPromise
      .then((db) => db.close())
      .catch(() => { /* ignore */ });
    dbPromise = null;
  }
}

function getDb(): Promise<IDBPDatabase> {
  const name = dbNameOf();
  if (dbPromise && (dbPromise as any).__name === name) return dbPromise;
  const p = openDB(name, PURCHASE_DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(PURCHASE_STORE)) {
        db.createObjectStore(PURCHASE_STORE, { keyPath: 'key' });
      }
    },
    blocked() {
      // 另一个窗口持有旧版本连接时不阻塞主流程，读写会自动排队
      console.warn('[purchaseRequest] IndexedDB 升级被占用，等待其它窗口释放');
    },
  });
  (p as any).__name = name;
  dbPromise = p;
  return p;
}

/** 读取全部耗材条目（失败返回空数组，绝不抛错打断页面） */
export async function loadPurchaseItems(): Promise<IPurchaseItem[]> {
  try {
    const db = await getDb();
    const rec = (await db.get(PURCHASE_STORE, PURCHASE_ALL_KEY)) as
      | { key: string; items?: IPurchaseItem[] }
      | undefined;
    const list = Array.isArray(rec?.items) ? rec!.items : [];
    return list
      .filter((it) => it && typeof it === 'object')
      .map((it) => ({
        ...it,
        quantity: Number(it.quantity) || 0,
        price: Number(it.price) || 0,
        image: typeof it.image === 'string' ? it.image : '',
        link: typeof it.link === 'string' ? it.link : '',
        spec: typeof it.spec === 'string' ? it.spec : '',
        unit: typeof it.unit === 'string' ? it.unit : '',
        category: typeof it.category === 'string' ? it.category : '',
        expectedDate: typeof it.expectedDate === 'string' ? it.expectedDate : '',
        archivedAt: typeof it.archivedAt === 'string' ? it.archivedAt : '',
      }));
  } catch (err) {
    console.warn('[purchaseRequest] 读取耗材条目失败', err);
    return [];
  }
}

/** 覆盖写入全部条目 */
export async function savePurchaseItems(items: IPurchaseItem[]): Promise<void> {
  // 只读会话兜底：耗材申购走独立 IndexedDB，同样禁止写入
  if (!guardWrite('IndexedDB.savePurchaseItems', `items/${items.length}`)) return;
  const db = await getDb();
  await db.put(PURCHASE_STORE, { key: PURCHASE_ALL_KEY, items });
  notifyPurchaseChanged();
}

/** 广播数据变更（同一窗口内的其它组件监听后重载） */
export function notifyPurchaseChanged(): void {
  try {
    window.dispatchEvent(new Event(PURCHASE_CHANGED_EVENT));
  } catch {
    /* ignore */
  }
}

// ============== 物资库（申购数据库） ==============

const PURCHASE_CATALOG_KEY = 'catalog';

function normalizeCatalogItem(it: Partial<IPurchaseCatalogItem>): IPurchaseCatalogItem {
  return {
    id: String(it.id || ''),
    category: typeof it.category === 'string' ? it.category : '',
    name: typeof it.name === 'string' ? it.name : '',
    spec: typeof it.spec === 'string' ? it.spec : '',
    unit: typeof it.unit === 'string' ? it.unit : '',
    price: Number(it.price) || 0,
    defaultQuantity: Number(it.defaultQuantity) || 0,
    image: typeof it.image === 'string' ? it.image : '',
    link: typeof it.link === 'string' ? it.link : '',
    departments: Array.isArray(it.departments)
      ? it.departments.map((d) => String(d || '').trim()).filter(Boolean)
      : [],
    note: typeof it.note === 'string' ? it.note : '',
    createdAt: typeof it.createdAt === 'string' ? it.createdAt : new Date().toISOString(),
    updatedAt: typeof it.updatedAt === 'string' ? it.updatedAt : new Date().toISOString(),
  };
}

/** 读取物资库（失败返回空数组，不打断页面） */
export async function loadPurchaseCatalog(): Promise<IPurchaseCatalogItem[]> {
  try {
    const db = await getDb();
    const rec = (await db.get(PURCHASE_STORE, PURCHASE_CATALOG_KEY)) as
      | { key: string; items?: IPurchaseCatalogItem[] }
      | undefined;
    const list = Array.isArray(rec?.items) ? rec!.items : [];
    return list
      .filter((it) => it && typeof it === 'object' && it.id)
      .map((it) => normalizeCatalogItem(it));
  } catch (err) {
    console.warn('[purchaseRequest] 读取物资库失败', err);
    return [];
  }
}

/** 覆盖写入物资库 */
export async function savePurchaseCatalog(items: IPurchaseCatalogItem[]): Promise<void> {
  if (!guardWrite('IndexedDB.savePurchaseCatalog', `catalog/${items.length}`)) return;
  const db = await getDb();
  await db.put(PURCHASE_STORE, { key: PURCHASE_CATALOG_KEY, items });
  notifyPurchaseChanged();
}

/** 新建一条物资库条目 */
export function createCatalogItem(category = DEFAULT_PURCHASE_CATEGORIES[0]): IPurchaseCatalogItem {
  const now = new Date().toISOString();
  return {
    id: `pc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    category,
    name: '',
    spec: '',
    unit: '',
    price: 0,
    defaultQuantity: 0,
    image: '',
    link: '',
    departments: [],
    note: '',
    createdAt: now,
    updatedAt: now,
  };
}

/** 把一条申购记录「存入物资库」（同归属同名同规格视为同一条，更新而不重复添加） */
export function catalogItemFromPurchase(item: IPurchaseItem): IPurchaseCatalogItem {
  const now = new Date().toISOString();
  return normalizeCatalogItem({
    id: `pc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    category: item.category,
    name: item.name,
    spec: item.spec,
    unit: item.unit,
    price: item.price,
    defaultQuantity: item.quantity,
    image: item.image,
    link: item.link,
    departments: [],
    note: '',
    createdAt: now,
    updatedAt: now,
  });
}

/** 判断物资库里是否已有同名同规格（同归属）条目 */
export function findCatalogDuplicate(
  catalog: IPurchaseCatalogItem[],
  item: Pick<IPurchaseItem, 'category' | 'name' | 'spec'>,
): IPurchaseCatalogItem | null {
  const name = item.name.trim();
  if (!name) return null;
  const spec = item.spec.trim();
  return (
    catalog.find(
      (c) => c.category === item.category && c.name.trim() === name && c.spec.trim() === spec,
    ) || null
  );
}

/** 由物资库条目生成一条申购记录（带默认数量；期望到货留空，由用户填） */
export function purchaseItemFromCatalog(entry: IPurchaseCatalogItem, expectedDate = ''): IPurchaseItem {
  const now = new Date().toISOString();
  return {
    id: `pr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: entry.name,
    spec: entry.spec,
    quantity: entry.defaultQuantity,
    unit: entry.unit,
    price: entry.price,
    image: entry.image,
    link: entry.link,
    category: entry.category,
    expectedDate,
    createdAt: now,
    updatedAt: now,
  };
}

// ============== 归属申购选项 ==============

/** 读取归属申购选项（含默认项兜底；去空、去重、保序） */
export function loadPurchaseCategories(): string[] {
  let saved: unknown = null;
  try {
    const raw = localStorage.getItem(getUserScopedKey(PURCHASE_CATEGORY_KEY));
    if (raw) saved = JSON.parse(raw);
  } catch {
    saved = null;
  }
  const list = Array.isArray(saved)
    ? saved.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)
    : [];
  const merged = [...DEFAULT_PURCHASE_CATEGORIES];
  for (const name of list) if (!merged.includes(name)) merged.push(name);
  return merged;
}

/** 保存归属申购选项（默认项始终保留在列表里） */
export function savePurchaseCategories(list: string[]): void {
  const cleaned: string[] = [];
  for (const v of list) {
    const name = String(v || '').trim();
    if (!name || cleaned.includes(name)) continue;
    cleaned.push(name);
  }
  for (const d of DEFAULT_PURCHASE_CATEGORIES) {
    if (!cleaned.includes(d)) cleaned.unshift(d);
  }
  try {
    localStorage.setItem(getUserScopedKey(PURCHASE_CATEGORY_KEY), JSON.stringify(cleaned));
  } catch (err) {
    console.warn('[purchaseRequest] 保存归属申购选项失败', err);
  }
}

// ============== 工具函数 ==============

/** 新建一条空记录 */
export function createPurchaseItem(category = DEFAULT_PURCHASE_CATEGORIES[0]): IPurchaseItem {
  const now = new Date().toISOString();
  return {
    id: `pr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: '',
    spec: '',
    quantity: 0,
    unit: '',
    price: 0,
    image: '',
    link: '',
    category,
    expectedDate: '',
    createdAt: now,
    updatedAt: now,
  };
}

/** 总价 = 单价 × 数量（保留 2 位） */
export function itemTotal(item: IPurchaseItem): number {
  const total = (Number(item.quantity) || 0) * (Number(item.price) || 0);
  return Math.round(total * 100) / 100;
}

/**
 * 「耗材」类别显示名（导出/打印按钮与文档标题用）
 *
 * 用户口径：生产申购 → 生产耗材；仓库申购 → 劳保耗材；其余按「××申购」→「××耗材」推导。
 */
export function materialLabelOf(category: string): string {
  const name = String(category || '').trim();
  if (name === '生产申购') return '生产耗材';
  if (name === '仓库申购') return '劳保耗材';
  if (name === '行政申购') return '行政耗材';
  const stripped = name.replace(/申购$/, '');
  return `${stripped || name}耗材`;
}

/** 金额格式化（两位小数 + 千分位） */
export function formatMoney(v: number): string {
  const n = Number(v) || 0;
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ============== 图片：粘贴 / 选择后压缩 ==============

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取图片失败'));
    reader.readAsDataURL(blob);
  });
}

function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

/**
 * 把剪贴板/文件里的图片压成可入库的 dataURL
 *
 * 长边限制 1400px、JPEG 质量 0.72：一张 1MB 的截图通常压到 100~200KB，
 * 既保证打印清晰，又避免备份载荷过大（公网 Funnel 带宽有限）。
 */
export async function compressImageBlob(blob: Blob, maxEdge = 1400, quality = 0.72): Promise<string> {
  const original = await blobToDataUrl(blob);
  try {
    const img = await loadImageEl(original);
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    if (!w0 || !h0) return original;
    const scale = Math.min(1, maxEdge / Math.max(w0, h0));
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return original;
    // 透明底转白底，避免 JPEG 出现黑块
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const jpeg = canvas.toDataURL('image/jpeg', quality);
    return jpeg.length > 0 && jpeg.length < original.length ? jpeg : original;
  } catch {
    return original;
  }
}

/** 从剪贴板事件中挑出图片文件（截图粘贴） */
export function imageFileFromClipboard(e: ClipboardEvent | ReactClipboardEvent): File | null {
  // React 合成事件与原生事件都挂在 clipboardData 上，统一按原生结构读取
  const data = (e as ClipboardEvent).clipboardData;
  if (!data) return null;
  const files = data.files;
  if (files && files.length > 0) {
    for (let i = 0; i < files.length; i += 1) {
      if (files[i].type.startsWith('image/')) return files[i];
    }
  }
  const items = data.items;
  if (items) {
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].kind === 'file' && items[i].type.startsWith('image/')) {
        return items[i].getAsFile();
      }
    }
  }
  return null;
}
