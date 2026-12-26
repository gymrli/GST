/**
 * QA 共享垫片（Node 环境模拟浏览器全局，用于 userDataBackup / pieceworkColSettings 的 CJS bundle）
 * 用法：require('./qa-task2-shim.cjs').installBrowserShims()
 */

/** 极简 localStorage 实现（Map 底座） */
class MemoryLocalStorage {
  constructor() { this._map = new Map(); }
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._map, k) ? this._map[k] : null; }
  setItem(k, v) { this._map[k] = String(v); }
  removeItem(k) { delete this._map[k]; }
  clear() { this._map = {}; }
  key(i) { return Object.keys(this._map)[i] ?? null; }
  get length() { return Object.keys(this._map).length; }
  /** 测试辅助：导出快照 */
  snapshot() { return { ...this._map }; }
  /** 测试辅助：清空并重置 */
  reset() { this._map = {}; }
}

/** StorageEvent 垫片（Node 无此全局） */
class MemoryStorageEvent extends Event {
  constructor(type, opts = {}) {
    super(type);
    this.key = opts.key ?? null;
    this.newValue = opts.newValue ?? null;
    this.oldValue = opts.oldValue ?? null;
  }
}

function installBrowserShims() {
  const store = new MemoryLocalStorage();
  globalThis.localStorage = store;
  if (typeof globalThis.CustomEvent === 'undefined') {
    globalThis.CustomEvent = class CustomEvent extends Event {
      constructor(type, opts = {}) { super(type); this.detail = opts.detail ?? null; }
    };
  }
  globalThis.StorageEvent = MemoryStorageEvent;
  if (typeof globalThis.window === 'undefined') {
    const target = new EventTarget();
    target.electronAPI = undefined; // 保持非 Electron 分支
    globalThis.window = target;
  }
  return store;
}

module.exports = { installBrowserShims, MemoryLocalStorage, MemoryStorageEvent };
