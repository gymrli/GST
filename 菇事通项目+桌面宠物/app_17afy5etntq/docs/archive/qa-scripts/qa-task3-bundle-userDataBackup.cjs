var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/services/userDataBackup.ts
var userDataBackup_exports = {};
__export(userDataBackup_exports, {
  BUSINESS_STORES: () => BUSINESS_STORES,
  LOCAL_DATA_RESTORED_EVENT: () => LOCAL_DATA_RESTORED_EVENT,
  PUBLIC_SERVER_BASE_URL: () => PUBLIC_SERVER_BASE_URL,
  checkPublicServerHealth: () => checkPublicServerHealth,
  clearUploadHashCache: () => clearUploadHashCache,
  downloadAllUserData: () => downloadAllUserData,
  getPendingUploadCount: () => getPendingUploadCount,
  uploadAllUserData: () => uploadAllUserData
});
module.exports = __toCommonJS(userDataBackup_exports);

// src/services/clientIdentity.ts
var CLIENT_ID_KEY = "mogu_client_id";
function generateUUID() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === "x" ? r : r & 3 | 8;
    return v.toString(16);
  });
}
function getClientId() {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = generateUUID();
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

// src/services/serverApi.ts
var DEFAULT_SERVER_BASE_URL = "https://cqjxsc.tailf71302.ts.net";
var API_BASE = `${DEFAULT_SERVER_BASE_URL}/api`;
var REQUEST_TIMEOUT = 15e3;
var healthCache = /* @__PURE__ */ new Map();
var HEALTH_CACHE_TTL = 3e4;
var HEALTH_429_BACKOFF = 6e4;
var HEALTH_MAX_BACKOFF = 3e5;
var health429BackoffMultiplier = 1;
function getCachedHealth(url) {
  const entry = healthCache.get(url);
  if (!entry) return null;
  const now = Date.now();
  if (now < entry.backoffUntil) {
    return false;
  }
  if (now - entry.ts < HEALTH_CACHE_TTL) {
    return entry.healthy;
  }
  return null;
}
function setCachedHealth(url, healthy, is429 = false) {
  const now = Date.now();
  if (is429) {
    const backoff = Math.min(
      HEALTH_429_BACKOFF * health429BackoffMultiplier,
      HEALTH_MAX_BACKOFF
    );
    healthCache.set(url, {
      healthy: false,
      ts: now,
      backoffUntil: now + backoff
    });
    health429BackoffMultiplier = Math.min(health429BackoffMultiplier * 2, HEALTH_MAX_BACKOFF / HEALTH_429_BACKOFF);
    return;
  }
  health429BackoffMultiplier = 1;
  healthCache.set(url, {
    healthy,
    ts: now,
    backoffUntil: 0
  });
}
async function checkHealthWithCache(url) {
  const cached = getCachedHealth(url);
  if (cached !== null) return cached;
  try {
    const response = await fetchWithTimeout(url, {}, 5e3);
    if (response.status === 429) {
      setCachedHealth(url, false, true);
      return false;
    }
    const healthy = response.ok;
    setCachedHealth(url, healthy);
    return healthy;
  } catch {
    setCachedHealth(url, false);
    return false;
  }
}
async function fetchWithTimeout(url, options = {}, timeout = REQUEST_TIMEOUT) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

// node_modules/idb/build/index.js
var instanceOfAny = (object, constructors) => constructors.some((c) => object instanceof c);
var idbProxyableTypes;
var cursorAdvanceMethods;
function getIdbProxyableTypes() {
  return idbProxyableTypes || (idbProxyableTypes = [
    IDBDatabase,
    IDBObjectStore,
    IDBIndex,
    IDBCursor,
    IDBTransaction
  ]);
}
function getCursorAdvanceMethods() {
  return cursorAdvanceMethods || (cursorAdvanceMethods = [
    IDBCursor.prototype.advance,
    IDBCursor.prototype.continue,
    IDBCursor.prototype.continuePrimaryKey
  ]);
}
var transactionDoneMap = /* @__PURE__ */ new WeakMap();
var transformCache = /* @__PURE__ */ new WeakMap();
var reverseTransformCache = /* @__PURE__ */ new WeakMap();
function promisifyRequest(request) {
  const promise = new Promise((resolve, reject) => {
    const unlisten = () => {
      request.removeEventListener("success", success);
      request.removeEventListener("error", error);
    };
    const success = () => {
      resolve(wrap(request.result));
      unlisten();
    };
    const error = () => {
      reject(request.error);
      unlisten();
    };
    request.addEventListener("success", success);
    request.addEventListener("error", error);
  });
  reverseTransformCache.set(promise, request);
  return promise;
}
function cacheDonePromiseForTransaction(tx) {
  if (transactionDoneMap.has(tx))
    return;
  const done = new Promise((resolve, reject) => {
    const unlisten = () => {
      tx.removeEventListener("complete", complete);
      tx.removeEventListener("error", error);
      tx.removeEventListener("abort", error);
    };
    const complete = () => {
      resolve();
      unlisten();
    };
    const error = () => {
      reject(tx.error || new DOMException("AbortError", "AbortError"));
      unlisten();
    };
    tx.addEventListener("complete", complete);
    tx.addEventListener("error", error);
    tx.addEventListener("abort", error);
  });
  transactionDoneMap.set(tx, done);
}
var idbProxyTraps = {
  get(target, prop, receiver) {
    if (target instanceof IDBTransaction) {
      if (prop === "done")
        return transactionDoneMap.get(target);
      if (prop === "store") {
        return receiver.objectStoreNames[1] ? void 0 : receiver.objectStore(receiver.objectStoreNames[0]);
      }
    }
    return wrap(target[prop]);
  },
  set(target, prop, value) {
    target[prop] = value;
    return true;
  },
  has(target, prop) {
    if (target instanceof IDBTransaction && (prop === "done" || prop === "store")) {
      return true;
    }
    return prop in target;
  }
};
function replaceTraps(callback) {
  idbProxyTraps = callback(idbProxyTraps);
}
function wrapFunction(func) {
  if (getCursorAdvanceMethods().includes(func)) {
    return function(...args) {
      func.apply(unwrap(this), args);
      return wrap(this.request);
    };
  }
  return function(...args) {
    return wrap(func.apply(unwrap(this), args));
  };
}
function transformCachableValue(value) {
  if (typeof value === "function")
    return wrapFunction(value);
  if (value instanceof IDBTransaction)
    cacheDonePromiseForTransaction(value);
  if (instanceOfAny(value, getIdbProxyableTypes()))
    return new Proxy(value, idbProxyTraps);
  return value;
}
function wrap(value) {
  if (value instanceof IDBRequest)
    return promisifyRequest(value);
  if (transformCache.has(value))
    return transformCache.get(value);
  const newValue = transformCachableValue(value);
  if (newValue !== value) {
    transformCache.set(value, newValue);
    reverseTransformCache.set(newValue, value);
  }
  return newValue;
}
var unwrap = (value) => reverseTransformCache.get(value);
function openDB(name, version, { blocked, upgrade, blocking, terminated } = {}) {
  const request = indexedDB.open(name, version);
  const openPromise = wrap(request);
  if (upgrade) {
    request.addEventListener("upgradeneeded", (event) => {
      upgrade(wrap(request.result), event.oldVersion, event.newVersion, wrap(request.transaction), event);
    });
  }
  if (blocked) {
    request.addEventListener("blocked", (event) => blocked(
      // Casting due to https://github.com/microsoft/TypeScript-DOM-lib-generator/pull/1405
      event.oldVersion,
      event.newVersion,
      event
    ));
  }
  openPromise.then((db) => {
    if (terminated)
      db.addEventListener("close", () => terminated());
    if (blocking) {
      db.addEventListener("versionchange", (event) => blocking(event.oldVersion, event.newVersion, event));
    }
  }).catch(() => {
  });
  return openPromise;
}
var readMethods = ["get", "getKey", "getAll", "getAllKeys", "count"];
var writeMethods = ["put", "add", "delete", "clear"];
var cachedMethods = /* @__PURE__ */ new Map();
function getMethod(target, prop) {
  if (!(target instanceof IDBDatabase && !(prop in target) && typeof prop === "string")) {
    return;
  }
  if (cachedMethods.get(prop))
    return cachedMethods.get(prop);
  const targetFuncName = prop.replace(/FromIndex$/, "");
  const useIndex = prop !== targetFuncName;
  const isWrite = writeMethods.includes(targetFuncName);
  if (
    // Bail if the target doesn't exist on the target. Eg, getAll isn't in Edge.
    !(targetFuncName in (useIndex ? IDBIndex : IDBObjectStore).prototype) || !(isWrite || readMethods.includes(targetFuncName))
  ) {
    return;
  }
  const method = async function(storeName, ...args) {
    const tx = this.transaction(storeName, isWrite ? "readwrite" : "readonly");
    let target2 = tx.store;
    if (useIndex)
      target2 = target2.index(args.shift());
    return (await Promise.all([
      target2[targetFuncName](...args),
      isWrite && tx.done
    ]))[0];
  };
  cachedMethods.set(prop, method);
  return method;
}
replaceTraps((oldTraps) => ({
  ...oldTraps,
  get: (target, prop, receiver) => getMethod(target, prop) || oldTraps.get(target, prop, receiver),
  has: (target, prop) => !!getMethod(target, prop) || oldTraps.has(target, prop)
}));
var advanceMethodProps = ["continue", "continuePrimaryKey", "advance"];
var methodMap = {};
var advanceResults = /* @__PURE__ */ new WeakMap();
var ittrProxiedCursorToOriginalProxy = /* @__PURE__ */ new WeakMap();
var cursorIteratorTraps = {
  get(target, prop) {
    if (!advanceMethodProps.includes(prop))
      return target[prop];
    let cachedFunc = methodMap[prop];
    if (!cachedFunc) {
      cachedFunc = methodMap[prop] = function(...args) {
        advanceResults.set(this, ittrProxiedCursorToOriginalProxy.get(this)[prop](...args));
      };
    }
    return cachedFunc;
  }
};
async function* iterate(...args) {
  let cursor = this;
  if (!(cursor instanceof IDBCursor)) {
    cursor = await cursor.openCursor(...args);
  }
  if (!cursor)
    return;
  cursor = cursor;
  const proxiedCursor = new Proxy(cursor, cursorIteratorTraps);
  ittrProxiedCursorToOriginalProxy.set(proxiedCursor, cursor);
  reverseTransformCache.set(proxiedCursor, unwrap(cursor));
  while (cursor) {
    yield proxiedCursor;
    cursor = await (advanceResults.get(proxiedCursor) || cursor.continue());
    advanceResults.delete(proxiedCursor);
  }
}
function isIteratorProp(target, prop) {
  return prop === Symbol.asyncIterator && instanceOfAny(target, [IDBIndex, IDBObjectStore, IDBCursor]) || prop === "iterate" && instanceOfAny(target, [IDBIndex, IDBObjectStore]);
}
replaceTraps((oldTraps) => ({
  ...oldTraps,
  get(target, prop, receiver) {
    if (isIteratorProp(target, prop))
      return iterate;
    return oldTraps.get(target, prop, receiver);
  },
  has(target, prop) {
    return isIteratorProp(target, prop) || oldTraps.has(target, prop);
  }
}));

// src/services/userScopedStorage.ts
var SESSION_KEY = "mogu_user_session";
function readSessionUserId() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (session.expiresAt && new Date(session.expiresAt).getTime() < Date.now()) return null;
    const id = session.user?.id;
    return typeof id === "number" ? id : null;
  } catch {
    return null;
  }
}
function getUserScopedKey(baseKey) {
  const userId = readSessionUserId();
  return userId != null ? `mogu_u${userId}_${baseKey}` : baseKey;
}

// src/services/indexedDB.ts
var DB_NAME = "mogu_app_data";
var DB_VERSION = 2;
var STORE_NAMES = [
  "employees",
  "attendance_records",
  "piecework_records",
  "mushroom_config",
  "shift_config",
  "room_production_config",
  "number_config",
  "bsm_employees",
  "bsm_attendance_records",
  "ui_settings",
  // v2 新增：双孢菇生产部产能/计件（默认空数组）
  "bsm_piecework_records"
];
var dbPromise = null;
var currentUserKey = null;
function getDbName() {
  if (currentUserKey == null && dbPromise == null) {
    const uid = readSessionUserId();
    currentUserKey = uid != null ? `u${uid}` : null;
  }
  return currentUserKey != null ? `${DB_NAME}_${currentUserKey}` : DB_NAME;
}
async function migrateLegacyDbIfNeeded(db) {
  const userKey = currentUserKey;
  if (userKey == null) return;
  const flagKey = `mogu_idb_migrated_${userKey}`;
  try {
    if (localStorage.getItem(flagKey) === "1") return;
    let hasData = false;
    for (const storeName of STORE_NAMES) {
      if (await db.count(storeName) > 0) {
        hasData = true;
        break;
      }
    }
    if (!hasData) {
      const legacy = await openDB(DB_NAME, DB_VERSION).catch(() => null);
      if (legacy) {
        try {
          for (const storeName of STORE_NAMES) {
            const rows = await legacy.getAll(storeName);
            if (rows.length === 0) continue;
            const tx = db.transaction(storeName, "readwrite");
            for (const row of rows) tx.store.put(row);
            await tx.done;
          }
        } finally {
          legacy.close();
        }
      }
    }
    localStorage.setItem(flagKey, "1");
  } catch {
  }
}
async function initDB() {
  if (dbPromise) return dbPromise;
  const dbName = getDbName();
  dbPromise = openDB(dbName, DB_VERSION, {
    upgrade(db2) {
      for (const storeName of STORE_NAMES) {
        if (!db2.objectStoreNames.contains(storeName)) {
          db2.createObjectStore(storeName, { keyPath: "key" });
        }
      }
    }
  });
  const db = await dbPromise;
  void migrateLegacyDbIfNeeded(db);
  return dbPromise;
}
function wrapValue(key, data) {
  if (Array.isArray(data)) {
    return { key, __data: data };
  }
  return { ...data, key };
}
function unwrapValue(record) {
  if (record && record.__data) {
    return record.__data;
  }
  return record;
}
async function saveData(storeName, key, data) {
  const db = await initDB();
  await db.put(storeName, wrapValue(key, data));
}
async function loadData(storeName, key) {
  const db = await initDB();
  const result = await db.get(storeName, key);
  return unwrapValue(result);
}
async function deleteData(storeName, key) {
  const db = await initDB();
  await db.delete(storeName, key);
}
async function saveBatch(storeName, dataMap) {
  if (dataMap.size === 0) return;
  const db = await initDB();
  const tx = db.transaction(storeName, "readwrite");
  const store = tx.store;
  for (const [key, data] of dataMap) {
    await store.put(wrapValue(key, data));
  }
  await tx.done;
}
async function loadAll(storeName) {
  const db = await initDB();
  const all = await db.getAll(storeName);
  const map = /* @__PURE__ */ new Map();
  for (const item of all) {
    if (item && item.key != null) {
      map.set(String(item.key), unwrapValue(item));
    }
  }
  return map;
}

// src/services/storageAdapter.ts
var IndexedDBAdapter = class {
  initialized = false;
  async init() {
    if (this.initialized) return;
    await initDB();
    this.initialized = true;
  }
  async saveData(storeName, key, data) {
    await this.init();
    await saveData(storeName, key, data);
  }
  async loadData(storeName, key) {
    await this.init();
    return await loadData(storeName, key);
  }
  async deleteData(storeName, key) {
    await this.init();
    await deleteData(storeName, key);
  }
  async saveBatch(storeName, dataMap) {
    await this.init();
    await saveBatch(storeName, dataMap);
  }
  async loadAll(storeName) {
    await this.init();
    return await loadAll(storeName);
  }
};
var LS_PREFIX = "mogu_app_data_";
var LocalStorageAdapter = class {
  async init() {
    if (typeof localStorage === "undefined") {
      throw new Error("localStorage \u4E0D\u53EF\u7528");
    }
  }
  getStoreKey(storeName) {
    return `${LS_PREFIX}${storeName}`;
  }
  readStore(storeName) {
    try {
      const raw = localStorage.getItem(this.getStoreKey(storeName));
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }
  writeStore(storeName, data) {
    try {
      localStorage.setItem(this.getStoreKey(storeName), JSON.stringify(data));
    } catch {
    }
  }
  async saveData(storeName, key, data) {
    const store = this.readStore(storeName);
    store[key] = Array.isArray(data) ? { __data: data, key } : { ...data, key };
    this.writeStore(storeName, store);
  }
  async loadData(storeName, key) {
    const store = this.readStore(storeName);
    const record = store[key];
    if (record && record.__data) return record.__data;
    return record ?? void 0;
  }
  async deleteData(storeName, key) {
    const store = this.readStore(storeName);
    delete store[key];
    this.writeStore(storeName, store);
  }
  async saveBatch(storeName, dataMap) {
    const store = this.readStore(storeName);
    for (const [key, data] of dataMap) {
      store[key] = Array.isArray(data) ? { __data: data, key } : { ...data, key };
    }
    this.writeStore(storeName, store);
  }
  async loadAll(storeName) {
    const store = this.readStore(storeName);
    const map = /* @__PURE__ */ new Map();
    for (const [key, value] of Object.entries(store)) {
      map.set(key, value?.__data ?? value);
    }
    return map;
  }
};
function isIndexedDBAvailable() {
  try {
    return typeof indexedDB !== "undefined" || typeof window?.indexedDB !== "undefined";
  } catch {
    return false;
  }
}
function isLocalStorageAvailable() {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem("__storage_probe__", "1");
    localStorage.removeItem("__storage_probe__");
    return true;
  } catch {
    return false;
  }
}
var StorageFactory = {
  /**
   * 创建存储适配器
   *
   * @param forceType 强制使用指定类型（可选）
   */
  create(forceType) {
    if (forceType === "indexeddb") {
      if (!isIndexedDBAvailable()) {
        throw new Error("IndexedDB \u4E0D\u53EF\u7528\uFF0C\u65E0\u6CD5\u521B\u5EFA IndexedDB \u9002\u914D\u5668");
      }
      return new IndexedDBAdapter();
    }
    if (forceType === "localstorage") {
      if (!isLocalStorageAvailable()) {
        throw new Error("localStorage \u4E0D\u53EF\u7528\uFF0C\u65E0\u6CD5\u521B\u5EFA LocalStorage \u9002\u914D\u5668");
      }
      return new LocalStorageAdapter();
    }
    if (isIndexedDBAvailable()) {
      return new IndexedDBAdapter();
    }
    if (isLocalStorageAvailable()) {
      console.warn("[StorageFactory] IndexedDB \u4E0D\u53EF\u7528\uFF0C\u5DF2\u964D\u7EA7\u4E3A localStorage");
      return new LocalStorageAdapter();
    }
    throw new Error("\u5F53\u524D\u73AF\u5883\u65E0\u53EF\u7528\u7684\u5B58\u50A8\u540E\u7AEF\uFF08IndexedDB / localStorage \u5747\u4E0D\u53EF\u7528\uFF09");
  },
  /**
   * 获取当前环境支持的存储类型
   */
  getAvailableType() {
    if (isIndexedDBAvailable()) return "indexeddb";
    if (isLocalStorageAvailable()) return "localstorage";
    return "none";
  }
};
var _cachedAdapter = null;
function getStorageAdapter() {
  if (!_cachedAdapter) {
    _cachedAdapter = StorageFactory.create();
  }
  return _cachedAdapter;
}

// src/services/authService.ts
var SESSION_KEY2 = "mogu_user_session";
function getCurrentUser() {
  try {
    const raw = localStorage.getItem(SESSION_KEY2);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (session.expiresAt) {
      const expiresAt = new Date(session.expiresAt).getTime();
      if (Date.now() > expiresAt) {
        localStorage.removeItem(SESSION_KEY2);
        return null;
      }
    }
    return session?.user ?? null;
  } catch {
    return null;
  }
}
function getCurrentUserId() {
  return getCurrentUser()?.id ?? null;
}
function getCurrentUsername() {
  return getCurrentUser()?.username ?? "anonymous";
}

// src/services/operationLog.ts
var OFFLINE_QUEUE_KEY_BASE = "mogu_offline_operation_logs";
var getOfflineQueueKey = () => getUserScopedKey(OFFLINE_QUEUE_KEY_BASE);
function getOfflineQueue() {
  try {
    const raw = localStorage.getItem(getOfflineQueueKey());
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
function getOfflineQueueSize() {
  return getOfflineQueue().length;
}
var FETCH_MIN_INTERVAL = 30 * 1e3;

// src/services/userDataBackup.ts
var PUBLIC_SERVER_BASE_URL = "https://cqjxsc.tailf71302.ts.net";
var DATA_TYPE_LABELS = {
  employees: "\u4EBA\u5458\u4FE1\u606F",
  attendance_records: "\u8003\u52E4\u8BB0\u5F55",
  piecework_records: "\u8BA1\u4EF6\u8BB0\u5F55",
  mushroom_config: "\u83C7\u7C7B\u914D\u7F6E",
  shift_config: "\u73ED\u6B21\u914D\u7F6E",
  room_production_config: "\u80B2\u5BA4\u4EA7\u80FD\u914D\u7F6E",
  number_config: "\u7F16\u53F7\u8BBE\u7F6E",
  bsm_employees: "\u53CC\u5B62\u83C7\u4EBA\u5458",
  bsm_attendance_records: "\u53CC\u5B62\u83C7\u8003\u52E4",
  stage_position_prices: "\u5C97\u4F4D\u5355\u4EF7\u8BBE\u7F6E",
  stage_piecework_default_quantities: "\u6BCF\u65E5\u9ED8\u8BA4\u4EA7\u91CF",
  stage_drying_rates: "\u7EFC\u5408\u70D8\u5E72\u7387",
  stage_harvest_groups: "\u91C7\u6536\u7EC4\u522B\u8BBE\u7F6E",
  stage_wage_formula_mode: "\u5DE5\u8D44\u516C\u5F0F\u6A21\u5F0F",
  stage_wage_formula_version: "\u516C\u5F0F\u7248\u672C\u8BBE\u7F6E",
  stage_wage_calc_mode: "\u8BA1\u4EF6\u7B97\u6CD5\u8BBE\u7F6E",
  piecework_col_visibility: "\u5458\u5DE5\u8BA1\u4EF6\u8868\u5934\u8BBE\u7F6E",
  production_analysis_col_visibility: "\u4EA7\u80FD\u96C6\u6210\u8868\u5934\u8BBE\u7F6E",
  room_production_col_visibility: "\u5382\u623F\u4EA7\u80FD\u8868\u5934\u8BBE\u7F6E",
  room_production_custom_columns: "\u5382\u623F\u4EA7\u80FD\u81EA\u5B9A\u4E49\u5217",
  room_production_extra_col_name: "\u5382\u623F\u4EA7\u80FD\u5207\u6839\u5217\u540D",
  room_production_extra_col_values: "\u5382\u623F\u4EA7\u80FD\u5207\u6839\u6570\u503C",
  room_production_custom_col_values: "\u5382\u623F\u4EA7\u80FD\u81EA\u5B9A\u4E49\u5217\u6570\u503C",
  piecework_col_renames: "\u5458\u5DE5\u8BA1\u4EF6\u5217\u540D\u6620\u5C04",
  piecework_custom_columns: "\u5458\u5DE5\u8BA1\u4EF6\u81EA\u5B9A\u4E49\u5217",
  piecework_custom_col_values: "\u5458\u5DE5\u8BA1\u4EF6\u81EA\u5B9A\u4E49\u5217\u6570\u503C",
  production_analysis_col_renames: "\u4EA7\u80FD\u96C6\u6210\u5217\u540D\u6620\u5C04",
  production_analysis_custom_columns: "\u4EA7\u80FD\u96C6\u6210\u81EA\u5B9A\u4E49\u5217",
  production_analysis_custom_col_values: "\u4EA7\u80FD\u96C6\u6210\u81EA\u5B9A\u4E49\u5217\u6570\u503C",
  room_production_col_renames: "\u5382\u623F\u4EA7\u80FD\u5217\u540D\u6620\u5C04",
  finished_product_storage: "\u6210\u54C1\u5165\u5E93",
  operation_logs: "\u64CD\u4F5C\u65E5\u5FD7"
};
function dataTypeLabel(dataType) {
  return DATA_TYPE_LABELS[dataType] || dataType;
}
var BACKUP_ITEMS = [
  // ===== IndexedDB 表（鹿茸菇生产部 / 配置 / 综合） =====
  { dataType: "employees", storage: "indexeddb" },
  { dataType: "attendance_records", storage: "indexeddb" },
  { dataType: "piecework_records", storage: "indexeddb" },
  { dataType: "mushroom_config", storage: "indexeddb" },
  { dataType: "shift_config", storage: "indexeddb" },
  { dataType: "room_production_config", storage: "indexeddb" },
  { dataType: "number_config", storage: "indexeddb" },
  // ===== IndexedDB 表（双孢菇生产部） =====
  { dataType: "bsm_employees", storage: "indexeddb" },
  { dataType: "bsm_attendance_records", storage: "indexeddb" },
  // v2 新增：双孢菇生产部产能/计件（当前为空数组，供未来业务写入）
  { dataType: "bsm_piecework_records", storage: "indexeddb" },
  // ===== localStorage 表（鹿茸菇阶段计件 - 同步访问） =====
  { dataType: "stage_piecework_records", storage: "localstorage", localStorageKey: "stage_piecework_records" },
  // ===== localStorage 设置（阶段计件设置：全局 key，与业务侧读写一致） =====
  // v0.1.997：这些设置此前完全没有备份，换设备/换浏览器登录后全部丢失，
  // 直接导致监测看板「鹿茸菇烘干入库」「搔菌入库」显示为 0，
  // 以及岗位单价/默认人员被重置为出厂默认值。
  { dataType: "stage_position_prices", storage: "localstorage", localStorageKey: "stage_position_prices", localStorageScope: "global", isSettings: true },
  { dataType: "stage_piecework_default_quantities", storage: "localstorage", localStorageKey: "stage_piecework_default_quantities", localStorageScope: "global", isSettings: true },
  { dataType: "stage_drying_rates", storage: "localstorage", localStorageKey: "stage_drying_rates", localStorageScope: "global", isSettings: true },
  { dataType: "stage_harvest_groups", storage: "localstorage", localStorageKey: "stage_harvest_groups", localStorageScope: "global", isSettings: true },
  { dataType: "stage_wage_formula_mode", storage: "localstorage", localStorageKey: "stage_wage_formula_mode", localStorageScope: "global", localStorageRaw: true, isSettings: true },
  { dataType: "stage_wage_formula_version", storage: "localstorage", localStorageKey: "stage_wage_formula_version", localStorageScope: "global", localStorageRaw: true, isSettings: true },
  { dataType: "stage_wage_calc_mode", storage: "localstorage", localStorageKey: "stage_wage_calc_mode", localStorageScope: "global", localStorageRaw: true, isSettings: true },
  // ===== localStorage 设置（产能数据表头自定义：user 作用域，跨设备同步） =====
  // v0.1.998：员工产能计件 / 产能数据集成 / 厂房育室产能三页的表头显隐与自定义列
  { dataType: "piecework_col_visibility", storage: "localstorage", localStorageKey: "piecework_col_visibility", localStorageScope: "user", isSettings: true },
  { dataType: "production_analysis_col_visibility", storage: "localstorage", localStorageKey: "production_analysis_col_visibility", localStorageScope: "user", isSettings: true },
  { dataType: "room_production_col_visibility", storage: "localstorage", localStorageKey: "room_production_col_visibility", localStorageScope: "user", isSettings: true },
  { dataType: "room_production_custom_columns", storage: "localstorage", localStorageKey: "room_production_custom_columns", localStorageScope: "user", isSettings: true },
  // v0.1.998：厂房育室产能手动输入数据一并同步（切根重量列名为裸字符串，数值为 JSON 表）
  { dataType: "room_production_extra_col_name", storage: "localstorage", localStorageKey: "room_production_extra_col_name", localStorageScope: "user", localStorageRaw: true, isSettings: true },
  { dataType: "room_production_extra_col_values", storage: "localstorage", localStorageKey: "room_production_extra_col_values", localStorageScope: "user", isSettings: true },
  { dataType: "room_production_custom_col_values", storage: "localstorage", localStorageKey: "room_production_custom_col_values", localStorageScope: "user", isSettings: true },
  // task3：三页列名映射 + 两页自定义列（含数值表，全部 JSON 非 raw）
  { dataType: "piecework_col_renames", storage: "localstorage", localStorageKey: "piecework_col_renames", localStorageScope: "user", isSettings: true },
  { dataType: "piecework_custom_columns", storage: "localstorage", localStorageKey: "piecework_custom_columns", localStorageScope: "user", isSettings: true },
  { dataType: "piecework_custom_col_values", storage: "localstorage", localStorageKey: "piecework_custom_col_values", localStorageScope: "user", isSettings: true },
  { dataType: "production_analysis_col_renames", storage: "localstorage", localStorageKey: "production_analysis_col_renames", localStorageScope: "user", isSettings: true },
  { dataType: "production_analysis_custom_columns", storage: "localstorage", localStorageKey: "production_analysis_custom_columns", localStorageScope: "user", isSettings: true },
  { dataType: "production_analysis_custom_col_values", storage: "localstorage", localStorageKey: "production_analysis_custom_col_values", localStorageScope: "user", isSettings: true },
  { dataType: "room_production_col_renames", storage: "localstorage", localStorageKey: "room_production_col_renames", localStorageScope: "user", isSettings: true },
  // ===== localStorage 表（HRM - 同步访问） =====
  { dataType: "hrm_employee_data", storage: "localstorage", localStorageKey: "hrm_employee_data" },
  { dataType: "hrm_talent_data", storage: "localstorage", localStorageKey: "hrm_talent_data" }
];
function resolveLocalKey(item) {
  const base = item.localStorageKey;
  return item.localStorageScope === "global" ? base : getUserScopedKey(base);
}
var BUSINESS_STORES = BACKUP_ITEMS.map((b) => b.dataType);
var ARRAY_TABLE_KEY = "all";
var CONFIG_TABLE_KEY = "current";
function isConfigTable(dataType) {
  return dataType.includes("config");
}
function extractAuthoritativeRecords(payload) {
  let node = payload;
  if (node && typeof node === "object" && !Array.isArray(node)) {
    const wrapped = node.__data;
    if (wrapped !== void 0) node = wrapped;
  }
  if (!Array.isArray(node)) {
    return node === null || node === void 0 ? [] : [node];
  }
  const nested = node.filter(Array.isArray);
  if (nested.length === 0) {
    return node;
  }
  const deepest = nested.map((arr) => drillDown(arr));
  return mergeRecordArrays(deepest);
}
function drillDown(arr) {
  let current = arr;
  for (let depth = 0; depth < 4; depth++) {
    const inner = current.filter(Array.isArray);
    if (inner.length === 0) break;
    let best = inner[0];
    for (const candidate of inner) {
      if (candidate.length > best.length) best = candidate;
    }
    current = best;
  }
  return current;
}
function mergeRecordArrays(arrays) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const arr of arrays) {
    for (const item of arr) {
      let dedupeKey;
      if (item && typeof item === "object") {
        const obj = item;
        if (obj.id !== void 0 && obj.id !== null) {
          dedupeKey = `id:${String(obj.id)}`;
        } else if (obj.employeeId !== void 0) {
          dedupeKey = `ek:${String(obj.employeeId)}|${String(obj.date ?? "")}|${String(obj.groupId ?? "")}`;
        } else {
          dedupeKey = `raw:${JSON.stringify(obj)}`;
        }
      } else {
        dedupeKey = `val:${String(item)}`;
      }
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push(item);
    }
  }
  return out;
}
function isEmptyishPayload(payload) {
  if (payload === null || payload === void 0) return true;
  if (Array.isArray(payload)) return payload.length === 0;
  if (typeof payload === "object") return Object.keys(payload).length === 0;
  return false;
}
function measureLocalSize(payload) {
  if (payload === null || payload === void 0) return 0;
  if (Array.isArray(payload)) return payload.length;
  if (typeof payload === "object") return Object.keys(payload).length;
  return 0;
}
function readLocalJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}
async function purgeNonPrimaryKeys(adapter, storeName) {
  try {
    const map = await adapter.loadAll(storeName);
    for (const key of map.keys()) {
      if (key === ARRAY_TABLE_KEY) continue;
      await adapter.deleteData(storeName, key);
    }
  } catch {
  }
}
var LOCAL_DATA_RESTORED_EVENT = "mogu-local-data-restored";
var RESTORE_LABELS = {
  employees: "\u4EBA\u5458",
  attendance_records: "\u8003\u52E4",
  piecework_records: "\u8BA1\u4EF6",
  bsm_employees: "\u53CC\u5B62\u83C7\u4EBA\u5458",
  bsm_attendance_records: "\u53CC\u5B62\u83C7\u8003\u52E4",
  bsm_piecework_records: "\u53CC\u5B62\u83C7\u8BA1\u4EF6",
  stage_piecework_records: "\u9636\u6BB5\u8BA1\u4EF6",
  stage_position_prices: "\u5C97\u4F4D\u5355\u4EF7/\u9ED8\u8BA4\u4EBA\u5458",
  stage_piecework_default_quantities: "\u6BCF\u65E5\u9ED8\u8BA4\u4EA7\u91CF",
  stage_drying_rates: "\u7EFC\u5408\u70D8\u5E72\u7387",
  stage_harvest_groups: "\u9C9C\u83C7\u91C7\u6536\u7EC4\u522B",
  stage_wage_formula_mode: "\u5DE5\u8D44\u516C\u5F0F\u6A21\u5F0F",
  stage_wage_formula_version: "\u5DE5\u8D44\u516C\u5F0F\u7248\u672C",
  stage_wage_calc_mode: "\u5DE5\u8D44\u6838\u7B97\u6A21\u5F0F",
  piecework_col_visibility: "\u5458\u5DE5\u8BA1\u4EF6\u8868\u5934\u8BBE\u7F6E",
  production_analysis_col_visibility: "\u4EA7\u80FD\u96C6\u6210\u8868\u5934\u8BBE\u7F6E",
  room_production_col_visibility: "\u5382\u623F\u4EA7\u80FD\u8868\u5934\u8BBE\u7F6E",
  room_production_custom_columns: "\u5382\u623F\u4EA7\u80FD\u81EA\u5B9A\u4E49\u5217",
  room_production_extra_col_name: "\u5382\u623F\u4EA7\u80FD\u5207\u6839\u5217\u540D",
  room_production_extra_col_values: "\u5382\u623F\u4EA7\u80FD\u5207\u6839\u6570\u503C",
  room_production_custom_col_values: "\u5382\u623F\u4EA7\u80FD\u81EA\u5B9A\u4E49\u5217\u6570\u503C",
  piecework_col_renames: "\u5458\u5DE5\u8BA1\u4EF6\u5217\u540D\u6620\u5C04",
  piecework_custom_columns: "\u5458\u5DE5\u8BA1\u4EF6\u81EA\u5B9A\u4E49\u5217",
  piecework_custom_col_values: "\u5458\u5DE5\u8BA1\u4EF6\u81EA\u5B9A\u4E49\u5217\u6570\u503C",
  production_analysis_col_renames: "\u4EA7\u80FD\u96C6\u6210\u5217\u540D\u6620\u5C04",
  production_analysis_custom_columns: "\u4EA7\u80FD\u96C6\u6210\u81EA\u5B9A\u4E49\u5217",
  production_analysis_custom_col_values: "\u4EA7\u80FD\u96C6\u6210\u81EA\u5B9A\u4E49\u5217\u6570\u503C",
  room_production_col_renames: "\u5382\u623F\u4EA7\u80FD\u5217\u540D\u6620\u5C04",
  hrm_employee_data: "\u5458\u5DE5\u6863\u6848",
  hrm_talent_data: "\u4EBA\u624D\u5E93",
  mushroom_config: "\u83C7\u79CD\u914D\u7F6E",
  shift_config: "\u73ED\u6B21\u914D\u7F6E",
  room_production_config: "\u83C7\u623F\u4EA7\u80FD\u914D\u7F6E",
  number_config: "\u7F16\u53F7\u914D\u7F6E"
};
var SETTINGS_TYPES = new Set(
  BACKUP_ITEMS.filter((b) => b.isSettings).map((b) => b.dataType)
);
function formatRestoredCounts(counts) {
  const parts = [];
  for (const [dataType, count] of Object.entries(counts)) {
    if (dataType.includes("config")) continue;
    if (SETTINGS_TYPES.has(dataType)) continue;
    const label = RESTORE_LABELS[dataType] ?? dataType;
    parts.push(`${label} ${count} \u6761`);
  }
  return parts.join("\u3001");
}
function formatRestoredSettings(counts) {
  const names = [];
  for (const dataType of Object.keys(counts)) {
    if (!SETTINGS_TYPES.has(dataType)) continue;
    names.push(RESTORE_LABELS[dataType] ?? dataType);
  }
  return names.join("\u3001");
}
var LAST_UPLOAD_HASH_KEY_PREFIX = "mogu_last_upload_hash_";
function computeHash(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) + hash ^ str.charCodeAt(i);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
function getHashStorageKey() {
  const userId = getCurrentUserId();
  return `${LAST_UPLOAD_HASH_KEY_PREFIX}${userId ?? "guest"}`;
}
function loadLastUploadHashes() {
  try {
    const raw = localStorage.getItem(getHashStorageKey());
    if (raw) return JSON.parse(raw);
  } catch {
  }
  return {};
}
function saveLastUploadHashes(hashes) {
  try {
    localStorage.setItem(getHashStorageKey(), JSON.stringify(hashes));
  } catch {
  }
}
async function checkPublicServerHealth() {
  const url = `${PUBLIC_SERVER_BASE_URL}/api/health`;
  const cached = await checkHealthWithCache(url);
  if (cached) return true;
  for (let i = 0; i < 2; i++) {
    await new Promise((r) => setTimeout(r, 3e3));
    try {
      const resp = await fetchWithTimeout(url, { method: "GET" }, 8e3);
      if (resp.ok) return true;
    } catch {
    }
  }
  return false;
}
async function collectBusinessData() {
  const data = {};
  const adapter = getStorageAdapter();
  await adapter.init();
  for (const item of BACKUP_ITEMS) {
    if (item.storage === "indexeddb") {
      try {
        if (isConfigTable(item.dataType)) {
          const map = await adapter.loadAll(item.dataType);
          const entries = Array.from(map.entries());
          data[item.dataType] = entries[0]?.[1] ?? null;
        } else {
          const primary = await adapter.loadData(item.dataType, ARRAY_TABLE_KEY);
          if (Array.isArray(primary)) {
            data[item.dataType] = primary.length > 0 ? primary : null;
          } else {
            const map = await adapter.loadAll(item.dataType);
            const collected = extractAuthoritativeRecords(Array.from(map.values()));
            data[item.dataType] = collected.length > 0 ? collected : null;
          }
        }
      } catch {
        data[item.dataType] = null;
      }
    } else {
      try {
        const raw = localStorage.getItem(resolveLocalKey(item));
        if (raw == null) {
          data[item.dataType] = null;
        } else {
          data[item.dataType] = item.localStorageRaw ? raw : JSON.parse(raw);
        }
      } catch {
        data[item.dataType] = null;
      }
    }
  }
  return data;
}
function collectOperationLogs() {
  const offlineRaw = localStorage.getItem(getUserScopedKey("mogu_offline_operation_logs"));
  const cachedRaw = localStorage.getItem(getUserScopedKey("mogu_user_operations_cache"));
  return {
    offlineLogs: offlineRaw ? JSON.parse(offlineRaw) : [],
    cachedLogs: cachedRaw ? JSON.parse(cachedRaw) : []
  };
}
function computeLogsHash(logs) {
  if (logs.length === 0) return "empty";
  const lastLog = logs[logs.length - 1];
  const fingerprint = `${logs.length}_${lastLog?.timestamp || lastLog?.time || ""}_${lastLog?.id || ""}`;
  return computeHash(fingerprint);
}
async function fetchWithRetry(url, options, bodySizeBytes, onRetry) {
  const timeout = Math.min(6e4 + Math.ceil(bodySizeBytes / 1024) * 100, 3e5);
  const waits = [2e3, 5e3, 1e4];
  let lastErr = null;
  for (let attempt = 0; attempt <= waits.length; attempt++) {
    if (attempt > 0) {
      const wait = waits[attempt - 1];
      onRetry?.(attempt, wait);
      await new Promise((r) => setTimeout(r, wait));
    }
    try {
      const resp = await fetchWithTimeout(url, options, timeout);
      if (resp.status === 429 && attempt < waits.length) {
        onRetry?.(attempt + 1, 15e3);
        await new Promise((r) => setTimeout(r, 15e3));
        continue;
      }
      return resp;
    } catch (err) {
      lastErr = err;
      if (err instanceof DOMException && err.name === "NotAllowedError") throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("\u7F51\u7EDC\u8BF7\u6C42\u5931\u8D25");
}
function friendlyNetworkError(err) {
  const msg = err instanceof Error ? err.message : String(err || "");
  if (msg.includes("signal is aborted") || msg.includes("The operation was aborted") || msg.includes("AbortError")) {
    return "\u7F51\u7EDC\u8D85\u65F6\uFF1A\u6570\u636E\u91CF\u8F83\u5927\u4E14\u516C\u7F51\u94FE\u8DEF\u8F83\u6162\uFF0C\u4E0A\u4F20\u672A\u5728\u9650\u65F6\u5185\u5B8C\u6210\uFF0C\u8BF7\u91CD\u8BD5\uFF08\u5DF2\u81EA\u52A8\u5206\u6BB5\u4E0A\u4F20\uFF0C\u82E5\u4ECD\u5931\u8D25\u8BF7\u68C0\u67E5\u7F51\u7EDC\uFF09";
  }
  if (msg.includes("fetch") || msg.includes("network") || msg.includes("SOCKET")) {
    return "\u7F51\u7EDC\u8FDE\u63A5\u5F02\u5E38\uFF1A\u65E0\u6CD5\u8FDE\u901A\u516C\u7F51\u670D\u52A1\u5668\uFF0C\u8BF7\u68C0\u67E5\u7F51\u7EDC\u540E\u91CD\u8BD5";
  }
  return msg || "\u672A\u77E5\u9519\u8BEF";
}
async function uploadAllUserData(onProgress) {
  const user = getCurrentUser();
  if (!user) {
    return { success: false, message: "\u8BF7\u5148\u767B\u5F55\u540E\u518D\u4E0A\u4F20\u6570\u636E", uploadedCount: 0, skippedCount: 0 };
  }
  const userId = getCurrentUserId();
  const username = getCurrentUsername();
  try {
    onProgress?.({ phase: "collecting", current: 0, total: 1, message: "\u6B63\u5728\u6536\u96C6\u672C\u5730\u6570\u636E..." });
    const businessData = await collectBusinessData();
    const { offlineLogs, cachedLogs } = collectOperationLogs();
    const allLogs = [...offlineLogs, ...cachedLogs];
    const lastHashes = loadLastUploadHashes();
    const newHashes = { ...lastHashes };
    const totalItems = BACKUP_ITEMS.length + 1;
    let uploadedCount = 0;
    let skippedCount = 0;
    const failedItems = [];
    onProgress?.({ phase: "uploading", current: 0, total: totalItems, message: "\u6B63\u5728\u68C0\u6D4B\u6570\u636E\u53D8\u66F4..." });
    const changedBusinessItems = [];
    for (const item of BACKUP_ITEMS) {
      const payload = businessData[item.dataType];
      if (payload === null || payload === void 0) {
        skippedCount++;
        continue;
      }
      const currentHash = computeHash(JSON.stringify(payload));
      const lastHash = lastHashes[item.dataType];
      if (currentHash === lastHash) {
        skippedCount++;
      } else {
        changedBusinessItems.push({ data_type: item.dataType, payload });
        newHashes[item.dataType] = currentHash;
      }
    }
    if (changedBusinessItems.length > 0) {
      for (let i = 0; i < changedBusinessItems.length; i++) {
        const item = changedBusinessItems[i];
        const itemLabel = dataTypeLabel(item.data_type);
        onProgress?.({
          phase: "uploading",
          current: i,
          total: totalItems,
          message: `\u6B63\u5728\u4E0A\u4F20 ${itemLabel}\uFF08${i + 1}/${changedBusinessItems.length}\uFF09...`
        });
        const body = JSON.stringify({
          client_id: getClientId(),
          user_id: userId,
          username,
          items: [{ ...item, upload_time: (/* @__PURE__ */ new Date()).toISOString() }]
        });
        try {
          const resp = await fetchWithRetry(
            `${PUBLIC_SERVER_BASE_URL}/api/upload/batch`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body
            },
            body.length,
            (_attempt, waitMs) => {
              onProgress?.({
                phase: "uploading",
                current: i,
                total: totalItems,
                message: `${itemLabel} \u4E0A\u4F20\u91CD\u8BD5\u4E2D\uFF08${Math.round(waitMs / 1e3)}s \u540E\u81EA\u52A8\u7EE7\u7EED\uFF09...`
              });
            }
          );
          if (resp.ok) {
            uploadedCount++;
            saveLastUploadHashes(newHashes);
          } else {
            if (lastHashes[item.data_type] !== void 0) {
              newHashes[item.data_type] = lastHashes[item.data_type];
            } else {
              delete newHashes[item.data_type];
            }
            failedItems.push(itemLabel);
          }
        } catch (err) {
          if (lastHashes[item.data_type] !== void 0) {
            newHashes[item.data_type] = lastHashes[item.data_type];
          } else {
            delete newHashes[item.data_type];
          }
          failedItems.push(itemLabel);
          const msg = err instanceof Error ? err.message : "";
          if (msg.includes("aborted") || msg.includes("fetch") || msg.includes("SOCKET")) {
            for (const rest of changedBusinessItems.slice(i + 1)) {
              const restLabel = dataTypeLabel(rest.data_type);
              if (lastHashes[rest.data_type] !== void 0) {
                newHashes[rest.data_type] = lastHashes[rest.data_type];
              } else {
                delete newHashes[rest.data_type];
              }
              failedItems.push(restLabel);
            }
            break;
          }
        }
      }
      saveLastUploadHashes(newHashes);
    }
    const businessUploaded = changedBusinessItems.length - failedItems.length;
    const businessSkipped = BACKUP_ITEMS.length - changedBusinessItems.length - BACKUP_ITEMS.filter((b) => businessData[b.dataType] === null || businessData[b.dataType] === void 0).length;
    onProgress?.({
      phase: "uploading",
      current: businessUploaded,
      total: totalItems,
      message: `\u4E1A\u52A1\u6570\u636E\u5904\u7406\u5B8C\u6210\uFF08\u4E0A\u4F20 ${businessUploaded} \u9879\uFF0C\u8DF3\u8FC7 ${businessSkipped} \u9879\u672A\u53D8\u66F4\uFF09`
    });
    const logsHash = computeLogsHash(allLogs);
    const lastLogsHash = lastHashes["operation_logs"];
    if (allLogs.length > 0 && logsHash !== lastLogsHash) {
      onProgress?.({
        phase: "uploading",
        current: businessUploaded,
        total: totalItems,
        message: `\u6B63\u5728\u4E0A\u4F20\u64CD\u4F5C\u65E5\u5FD7\uFF08${allLogs.length} \u6761\uFF09...`
      });
      const logsBody = JSON.stringify({
        client_id: getClientId(),
        user_id: userId,
        username,
        logs: allLogs
      });
      try {
        const resp = await fetchWithRetry(
          `${PUBLIC_SERVER_BASE_URL}/api/operation/log/batch`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: logsBody
          },
          logsBody.length
        );
        if (resp.ok) {
          uploadedCount += 1;
          newHashes["operation_logs"] = logsHash;
        } else {
          failedItems.push("\u64CD\u4F5C\u65E5\u5FD7");
        }
      } catch {
        failedItems.push("\u64CD\u4F5C\u65E5\u5FD7");
      }
    } else if (allLogs.length > 0) {
      skippedCount++;
    }
    saveLastUploadHashes(newHashes);
    if (failedItems.length > 0) {
      const failMsg = `\u90E8\u5206\u6570\u636E\u4E0A\u4F20\u5931\u8D25\uFF08${failedItems.join("\u3001")}\uFF09\uFF0C\u5176\u4F59\u5DF2\u6210\u529F\u3002\u8BF7\u70B9\u51FB\u300C\u4E0A\u4F20\u300D\u91CD\u8BD5\uFF0C\u5DF2\u6210\u529F\u7684\u9879\u4E0D\u4F1A\u91CD\u590D\u4F20\u8F93`;
      onProgress?.({ phase: "done", current: totalItems, total: totalItems, message: failMsg });
      return {
        success: false,
        message: failMsg,
        uploadedCount,
        skippedCount
      };
    }
    onProgress?.({
      phase: "done",
      current: totalItems,
      total: totalItems,
      message: `\u6570\u636E\u4E0A\u4F20\u5B8C\u6210\uFF0C\u5171\u4E0A\u4F20 ${uploadedCount} \u9879\uFF0C\u8DF3\u8FC7 ${skippedCount} \u9879\u672A\u53D8\u66F4`
    });
    return {
      success: true,
      message: `\u6570\u636E\u5DF2\u6210\u529F\u5907\u4EFD\u81F3\u516C\u7F51\u670D\u52A1\u5668\uFF0C\u4E0A\u4F20 ${uploadedCount} \u9879\uFF0C\u8DF3\u8FC7 ${skippedCount} \u9879\u672A\u53D8\u66F4\u6570\u636E`,
      uploadedCount,
      skippedCount
    };
  } catch (err) {
    const msg = friendlyNetworkError(err);
    onProgress?.({ phase: "done", current: 0, total: 1, message: `\u4E0A\u4F20\u5931\u8D25\uFF1A${msg}` });
    return { success: false, message: `\u4E0A\u4F20\u5931\u8D25\uFF1A${msg}`, uploadedCount: 0, skippedCount: 0 };
  }
}
async function downloadAllUserData(onProgress) {
  const user = getCurrentUser();
  if (!user) {
    return {
      success: false,
      message: "\u8BF7\u5148\u767B\u5F55\u540E\u518D\u4E0B\u8F7D\u6570\u636E",
      downloadedCount: 0,
      restoredTables: [],
      restoredLocalKeys: [],
      skippedEmpty: [],
      restoredCounts: {}
    };
  }
  const userId = getCurrentUserId();
  try {
    onProgress?.({ phase: "downloading", current: 0, total: 2, message: "\u6B63\u5728\u4E0B\u8F7D\u64CD\u4F5C\u8BB0\u5F55..." });
    const logResp = await fetchWithTimeout(
      `${PUBLIC_SERVER_BASE_URL}/api/operation/log?user_id=${userId}&limit=1000`,
      { method: "GET" },
      3e4
    );
    let downloadedCount = 0;
    let logCount = 0;
    if (logResp.ok) {
      const data = await logResp.json();
      if (data.success && Array.isArray(data.data)) {
        const logs = data.data;
        localStorage.setItem(getUserScopedKey("mogu_user_operations_cache"), JSON.stringify(logs.slice(0, 500)));
        logCount = logs.length;
        downloadedCount += logCount;
      }
    }
    onProgress?.({ phase: "downloading", current: 1, total: 2, message: "\u6B63\u5728\u4E0B\u8F7D\u4E1A\u52A1\u6570\u636E..." });
    const allRecords = [];
    let usedLatestApi = false;
    try {
      const latestResp = await fetchWithTimeout(
        `${PUBLIC_SERVER_BASE_URL}/api/data/latest?user_id=${userId}`,
        { method: "GET" },
        6e4
      );
      if (latestResp.ok) {
        const latestJson = await latestResp.json();
        if (latestJson?.success && Array.isArray(latestJson.data)) {
          allRecords.push(...latestJson.data);
          usedLatestApi = true;
        }
      }
    } catch {
    }
    if (!usedLatestApi) {
      const PAGE_SIZE = 500;
      const MAX_PAGES = 8;
      for (let page = 0; page < MAX_PAGES; page++) {
        const offset = page * PAGE_SIZE;
        const resp = await fetchWithTimeout(
          `${PUBLIC_SERVER_BASE_URL}/api/data?user_id=${userId}&limit=${PAGE_SIZE}&offset=${offset}`,
          { method: "GET" },
          6e4
        );
        if (!resp.ok) break;
        const pageData = await resp.json();
        const rows = pageData?.data;
        if (!Array.isArray(rows) || rows.length === 0) break;
        allRecords.push(...rows);
        if (rows.length < PAGE_SIZE) break;
      }
    }
    let businessRestored = 0;
    const restoredTables = [];
    const restoredLocalKeys = [];
    const skippedEmpty = [];
    const restoredCounts = {};
    {
      const latestByType = /* @__PURE__ */ new Map();
      for (const record of allRecords) {
        const dataType = record?.data_type;
        if (!dataType) continue;
        const uploadTime = String(record?.upload_time ?? "");
        const prev = latestByType.get(dataType);
        if (!prev || uploadTime > prev.uploadTime) {
          latestByType.set(dataType, { payload: record?.payload, uploadTime });
        }
      }
      if (latestByType.size > 0) {
        const adapter = getStorageAdapter();
        await adapter.init();
        const downloadHashes = {};
        const itemByType = new Map(BACKUP_ITEMS.map((b) => [b.dataType, b]));
        for (const [dataType, latest] of latestByType.entries()) {
          const item = itemByType.get(dataType);
          if (!item) continue;
          try {
            let restoredCount = 1;
            if (item.storage === "indexeddb") {
              if (isConfigTable(dataType)) {
                if (isEmptyishPayload(latest.payload)) {
                  skippedEmpty.push(dataType);
                  continue;
                }
                await adapter.saveData(dataType, CONFIG_TABLE_KEY, latest.payload);
              } else {
                const arr = extractAuthoritativeRecords(latest.payload);
                if (arr.length === 0) {
                  const localArr = await adapter.loadData(dataType, ARRAY_TABLE_KEY);
                  if (measureLocalSize(localArr) > 0) {
                    skippedEmpty.push(dataType);
                    continue;
                  }
                }
                await adapter.saveData(dataType, ARRAY_TABLE_KEY, arr);
                await purgeNonPrimaryKeys(adapter, dataType);
                restoredCount = arr.length;
              }
              restoredTables.push(dataType);
            } else {
              const scopedKey = resolveLocalKey(item);
              if (item.localStorageRaw) {
                const rawValue = typeof latest.payload === "string" ? latest.payload : latest.payload == null ? "" : String(latest.payload);
                const localRaw = localStorage.getItem(scopedKey);
                if (rawValue === "" && localRaw !== null && localRaw !== "") {
                  skippedEmpty.push(dataType);
                  continue;
                }
                localStorage.setItem(scopedKey, rawValue);
                restoredLocalKeys.push(scopedKey);
                restoredCount = 1;
                businessRestored++;
                restoredCounts[dataType] = restoredCount;
                downloadHashes[dataType] = computeHash(JSON.stringify(latest.payload));
                continue;
              }
              const payload = Array.isArray(latest.payload) ? extractAuthoritativeRecords(latest.payload) : latest.payload;
              if (isEmptyishPayload(payload) && measureLocalSize(readLocalJson(scopedKey)) > 0) {
                skippedEmpty.push(dataType);
                continue;
              }
              localStorage.setItem(scopedKey, JSON.stringify(payload));
              restoredLocalKeys.push(scopedKey);
              restoredCount = Array.isArray(payload) ? payload.length : 1;
            }
            businessRestored++;
            restoredCounts[dataType] = restoredCount;
            downloadHashes[dataType] = computeHash(JSON.stringify(latest.payload));
          } catch {
          }
        }
        downloadedCount += businessRestored;
        if (Object.keys(downloadHashes).length > 0) {
          const lastHashes = loadLastUploadHashes();
          saveLastUploadHashes({ ...lastHashes, ...downloadHashes });
        }
      }
    }
    if (businessRestored > 0 && typeof window !== "undefined") {
      try {
        window.dispatchEvent(new CustomEvent("mogu-capacity-data-change"));
      } catch {
      }
      for (const key of restoredLocalKeys) {
        try {
          window.dispatchEvent(new StorageEvent("storage", { key }));
        } catch {
        }
      }
      try {
        const detail = { restoredTables, restoredLocalKeys, skippedEmpty, restoredCounts };
        window.dispatchEvent(new CustomEvent(LOCAL_DATA_RESTORED_EVENT, { detail }));
      } catch {
      }
    }
    onProgress?.({
      phase: "done",
      current: 2,
      total: 2,
      message: `\u6570\u636E\u4E0B\u8F7D\u5B8C\u6210\uFF0C\u5171\u6062\u590D ${downloadedCount} \u9879`
    });
    const skippedNote = skippedEmpty.length > 0 ? `\uFF1B${skippedEmpty.length} \u9879\u670D\u52A1\u5668\u5FEB\u7167\u4E3A\u7A7A\uFF0C\u5DF2\u4FDD\u7559\u672C\u5730\u6570\u636E\uFF08${skippedEmpty.slice(0, 4).join("\u3001")}${skippedEmpty.length > 4 ? " \u7B49" : ""}\uFF09` : "";
    const countsNote = formatRestoredCounts(restoredCounts);
    const countsText = countsNote ? `\uFF08${countsNote}\uFF09` : "";
    const settingsNote = formatRestoredSettings(restoredCounts);
    const settingsText = settingsNote ? `\uFF1B\u8BBE\u7F6E\u5DF2\u540C\u6B65\uFF1A${settingsNote}` : "";
    return {
      success: true,
      message: `\u6570\u636E\u5DF2\u4ECE\u516C\u7F51\u670D\u52A1\u5668\u6062\u590D\uFF1A\u4E1A\u52A1\u6570\u636E ${businessRestored} \u9879${countsText}${settingsText}${skippedNote}`,
      downloadedCount,
      restoredTables,
      restoredLocalKeys,
      skippedEmpty,
      restoredCounts
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "\u4E0B\u8F7D\u5931\u8D25";
    onProgress?.({ phase: "done", current: 0, total: 1, message: `\u4E0B\u8F7D\u5931\u8D25\uFF1A${msg}` });
    return {
      success: false,
      message: `\u4E0B\u8F7D\u5931\u8D25\uFF1A${msg}`,
      downloadedCount: 0,
      restoredTables: [],
      restoredLocalKeys: [],
      skippedEmpty: [],
      restoredCounts: {}
    };
  }
}
function clearUploadHashCache() {
  try {
    localStorage.removeItem(getHashStorageKey());
  } catch {
  }
}
function getPendingUploadCount() {
  return getOfflineQueueSize();
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  BUSINESS_STORES,
  LOCAL_DATA_RESTORED_EVENT,
  PUBLIC_SERVER_BASE_URL,
  checkPublicServerHealth,
  clearUploadHashCache,
  downloadAllUserData,
  getPendingUploadCount,
  uploadAllUserData
});
