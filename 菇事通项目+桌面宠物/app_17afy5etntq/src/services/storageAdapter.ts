/**
 * 统一存储抽象层
 *
 * 提供 StorageAdapter 接口，屏蔽 IndexedDB 与 localStorage 的差异，
 * 使上层业务代码无需关心底层存储实现。
 *
 * 策略：
 *   1. 优先使用 IndexedDB（大容量、异步、结构化查询）
 *   2. 若 IndexedDB 不可用，降级为 localStorage（小容量、同步、简单键值）
 *
 * 使用方式：
 *   import { StorageFactory } from './storageAdapter';
 *   const storage = StorageFactory.create();
 *   await storage.saveData('employees', '001', { name: '张三' });
 */

import { initDB, saveData, loadData, deleteData, saveBatch, loadAll, type StoreName } from './indexedDB';

// ============== 类型定义 ==============

/** 存储适配器接口 */
export interface StorageAdapter {
  /** 初始化存储 */
  init(): Promise<void>;
  /** 保存单条数据 */
  saveData(storeName: string, key: string, data: any): Promise<void>;
  /** 加载单条数据 */
  loadData(storeName: string, key: string): Promise<any>;
  /** 删除数据 */
  deleteData(storeName: string, key: string): Promise<void>;
  /** 批量保存 */
  saveBatch(storeName: string, dataMap: Map<string, any>): Promise<void>;
  /** 加载整个 store */
  loadAll(storeName: string): Promise<Map<string, any>>;
}

/** 适配器类型 */
export type StorageAdapterType = 'indexeddb' | 'localstorage';

// ============== IndexedDB 适配器 ==============

class IndexedDBAdapter implements StorageAdapter {
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;
    await initDB();
    this.initialized = true;
  }

  async saveData(storeName: string, key: string, data: any): Promise<void> {
    await this.init();
    await saveData(storeName as StoreName, key, data);
  }

  async loadData(storeName: string, key: string): Promise<any> {
    await this.init();
    return await loadData(storeName as StoreName, key);
  }

  async deleteData(storeName: string, key: string): Promise<void> {
    await this.init();
    await deleteData(storeName as StoreName, key);
  }

  async saveBatch(storeName: string, dataMap: Map<string, any>): Promise<void> {
    await this.init();
    await saveBatch(storeName as StoreName, dataMap);
  }

  async loadAll(storeName: string): Promise<Map<string, any>> {
    await this.init();
    return await loadAll(storeName as StoreName);
  }
}

// ============== LocalStorage 适配器（降级方案） ==============

const LS_PREFIX = 'mogu_app_data_';

class LocalStorageAdapter implements StorageAdapter {
  async init(): Promise<void> {
    if (typeof localStorage === 'undefined') {
      throw new Error('localStorage 不可用');
    }
  }

  private getStoreKey(storeName: string): string {
    return `${LS_PREFIX}${storeName}`;
  }

  private readStore(storeName: string): Record<string, any> {
    try {
      const raw = localStorage.getItem(this.getStoreKey(storeName));
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  private writeStore(storeName: string, data: Record<string, any>): void {
    try {
      localStorage.setItem(this.getStoreKey(storeName), JSON.stringify(data));
    } catch {
      /* localStorage 写入失败（如超出配额） */
    }
  }

  async saveData(storeName: string, key: string, data: any): Promise<void> {
    const store = this.readStore(storeName);
    store[key] = Array.isArray(data) ? { __data: data, key } : { ...data, key };
    this.writeStore(storeName, store);
  }

  async loadData(storeName: string, key: string): Promise<any> {
    const store = this.readStore(storeName);
    const record = store[key];
    if (record && record.__data) return record.__data;
    return record ?? undefined;
  }

  async deleteData(storeName: string, key: string): Promise<void> {
    const store = this.readStore(storeName);
    delete store[key];
    this.writeStore(storeName, store);
  }

  async saveBatch(storeName: string, dataMap: Map<string, any>): Promise<void> {
    const store = this.readStore(storeName);
    for (const [key, data] of dataMap) {
      store[key] = Array.isArray(data) ? { __data: data, key } : { ...data, key };
    }
    this.writeStore(storeName, store);
  }

  async loadAll(storeName: string): Promise<Map<string, any>> {
    const store = this.readStore(storeName);
    const map = new Map<string, any>();
    for (const [key, value] of Object.entries(store)) {
      map.set(key, value?.__data ?? value);
    }
    return map;
  }
}

// ============== 存储工厂 ==============

/**
 * 检测当前环境是否支持 IndexedDB
 */
function isIndexedDBAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' ||
      typeof (window as any)?.indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

/**
 * 检测当前环境是否支持 localStorage
 */
function isLocalStorageAvailable(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem('__storage_probe__', '1');
    localStorage.removeItem('__storage_probe__');
    return true;
  } catch {
    return false;
  }
}

/**
 * 存储工厂
 *
 * 根据环境自动选择最合适的存储适配器：
 *   - 优先 IndexedDB（容量大、支持事务）
 *   - 降级 localStorage（兼容性好）
 *   - 若均不可用，抛出错误
 */
export const StorageFactory = {
  /**
   * 创建存储适配器
   *
   * @param forceType 强制使用指定类型（可选）
   */
  create(forceType?: StorageAdapterType): StorageAdapter {
    if (forceType === 'indexeddb') {
      if (!isIndexedDBAvailable()) {
        throw new Error('IndexedDB 不可用，无法创建 IndexedDB 适配器');
      }
      return new IndexedDBAdapter();
    }

    if (forceType === 'localstorage') {
      if (!isLocalStorageAvailable()) {
        throw new Error('localStorage 不可用，无法创建 LocalStorage 适配器');
      }
      return new LocalStorageAdapter();
    }

    if (isIndexedDBAvailable()) {
      return new IndexedDBAdapter();
    }

    if (isLocalStorageAvailable()) {
      console.warn('[StorageFactory] IndexedDB 不可用，已降级为 localStorage');
      return new LocalStorageAdapter();
    }

    throw new Error('当前环境无可用的存储后端（IndexedDB / localStorage 均不可用）');
  },

  /**
   * 获取当前环境支持的存储类型
   */
  getAvailableType(): StorageAdapterType | 'none' {
    if (isIndexedDBAvailable()) return 'indexeddb';
    if (isLocalStorageAvailable()) return 'localstorage';
    return 'none';
  },
};

let _cachedAdapter: StorageAdapter | null = null;

export function getStorageAdapter(): StorageAdapter {
  if (!_cachedAdapter) {
    _cachedAdapter = StorageFactory.create();
  }
  return _cachedAdapter;
}

/**
 * 重置适配器缓存（登录/登出/切换用户时调用）
 * 下次 getStorageAdapter 将创建新实例并重新 init（指向新用户的 IndexedDB 库）
 */
export function resetStorageAdapter(): void {
  _cachedAdapter = null;
}