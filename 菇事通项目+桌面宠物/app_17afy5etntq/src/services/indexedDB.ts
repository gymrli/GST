/**
 * IndexedDB 存储服务
 *
 * 基于 idb 库封装的 IndexedDB 存储服务，提供结构化数据持久化能力。
 * 支持员工、考勤、计件等业务数据的存储与检索。
 *
 * 数据库结构：
 *   - 数据库名称：mogu_app_data
 *   - 版本：2
 *   - 所有 store 使用 keyPath 'key' 作为主键
 *
 * 支持的 Stores（v2）：
 *   employees / attendance_records /
 *   piecework_records / mushroom_config / shift_config /
 *   room_production_config / number_config / bsm_employees /
 *   bsm_attendance_records / ui_settings /
 *   bsm_piecework_records                  （v2 新增：双孢菇生产部产能/计件）
 *
 * 说明：HRM（hrm_employee_data、hrm_talent_data）与阶段计件
 * （stage_piecework_records）保留 localStorage 同步访问，由 userDataBackup
 * 的存储类型分支处理备份与还原。
 */

import { openDB, IDBPDatabase } from 'idb';
import { readSessionUserId } from './userScopedStorage';
import { getOpsViewTarget, opsViewDbSuffix } from './opsView';
import { guardWrite } from './readonlyMode';

// ============== 常量定义 ==============

const DB_NAME = 'mogu_app_data';
const DB_VERSION = 2;

const STORE_NAMES = [
  'employees',
  'attendance_records',
  'piecework_records',
  'mushroom_config',
  'shift_config',
  'room_production_config',
  'number_config',
  'bsm_employees',
  'bsm_attendance_records',
  'ui_settings',
  // v2 新增：双孢菇生产部产能/计件（默认空数组）
  'bsm_piecework_records',
] as const;

export type StoreName = typeof STORE_NAMES[number];

// ============== 数据库单例 ==============

let dbPromise: Promise<IDBPDatabase> | null = null;

// ============== 按用户分库 ==============

/**
 * 当前用户库后缀（如 'u12'），null = 游客/共享库 mogu_app_data
 * 登录用户使用独立数据库 mogu_app_data_u{userId}，实现本地数据按用户隔离
 */
let currentUserKey: string | null = null;

/**
 * 切换用户数据库（登录 / 登出 / 切换用户时调用）
 * 关闭现有连接并重置单例，下次 initDB 将打开目标用户的独立库
 */
export function setIndexedDBUser(userId: number | null): void {
  const nextKey = userId != null ? `u${userId}` : null;
  if (nextKey === currentUserKey) return;
  currentUserKey = nextKey;
  if (dbPromise) {
    dbPromise
      .then((db) => db.close())
      .catch(() => { /* ignore */ });
    dbPromise = null;
  }
}

/**
 * 2026-12-20：程序运维只读查看指定用户时，切换到隔离库
 * mogu_app_data_opsview_{targetId}，不影响程序运维本人或目标用户的真实数据
 */
export function setIndexedDBOpsView(targetUserId: number | null): void {
  const nextKey = targetUserId != null ? opsViewDbSuffix(targetUserId) : null;
  if (nextKey === currentUserKey) return;
  currentUserKey = nextKey;
  if (dbPromise) {
    dbPromise
      .then((db) => db.close())
      .catch(() => { /* ignore */ });
    dbPromise = null;
  }
}

/**
 * 强制关闭当前 IndexedDB 连接（只读查看进入/退出时用）
 *
 * 与 setIndexedDBOpsView 的「键相同就跳过」不同：这里无论如何都关连接，
 * 保证接下来 deleteDatabase 不被自己的旧连接阻塞（否则隔离库删不掉，
 * 上一轮只读查看的残留数据会混进新数据里）。
 */
export async function closeIndexedDBConnection(): Promise<void> {
  const pending = dbPromise;
  dbPromise = null;
  if (!pending) return;
  try {
    const db = await pending;
    db.close();
  } catch { /* ignore */ }
}

/** 当前应使用的数据库名 */
function getDbName(): string {
  // 单例为空时以会话为准（页面刷新后首次打开，直接落到当前用户的库）
  if (currentUserKey == null && dbPromise == null) {
    const opsTarget = getOpsViewTarget();
    if (opsTarget) {
      currentUserKey = opsViewDbSuffix(opsTarget.userId);
    } else {
      const uid = readSessionUserId();
      currentUserKey = uid != null ? `u${uid}` : null;
    }
  }
  return currentUserKey != null ? `${DB_NAME}_${currentUserKey}` : DB_NAME;
}

/**
 * 旧版共享库数据迁移（幂等常态化）
 * 用户独立库为空时，把共享库 mogu_app_data 的全部 store 数据复制过来，
 * 保证老用户（含曾以游客/过期会话态写入共享库的场景）登录后能看到自己的本地数据。
 *
 * 2026-09-29 修复：去掉一次性 flag（mogu_idb_migrated_u*），每次 initDB 都检查——
 * 幂等性由「目标库已有数据则跳过」保证，绝不覆盖用户已有数据。
 */
async function migrateLegacyDbIfNeeded(db: IDBPDatabase): Promise<void> {
  const userKey = currentUserKey;
  if (userKey == null) return; // 游客库无需迁移
  // 程序运维只读查看隔离库不参与旧共享库迁移
  if (userKey.startsWith('opsview_')) return;
  try {
    // 判断目标库是否已有数据（有数据则不迁移，防覆盖）
    let hasData = false;
    for (const storeName of STORE_NAMES) {
      if ((await db.count(storeName)) > 0) { hasData = true; break; }
    }
    if (hasData) return;
    const legacy = await openDB(DB_NAME, DB_VERSION).catch(() => null);
    if (legacy) {
      try {
        for (const storeName of STORE_NAMES) {
          const rows = await legacy.getAll(storeName);
          if (rows.length === 0) continue;
          const tx = db.transaction(storeName, 'readwrite');
          for (const row of rows) tx.store.put(row);
          await tx.done;
        }
      } finally {
        legacy.close();
      }
    }
  } catch { /* 迁移失败不阻塞正常读写 */ }
}

/**
 * 确保当前登录用户的独立库已初始化，并完成旧共享库数据迁移（幂等）
 * 供登出/切换用户前调用，保证删除旧共享库前用户数据已迁移
 */
export async function migrateLegacyIdbForCurrentUser(): Promise<void> {
  if (currentUserKey == null) {
    const uid = readSessionUserId();
    if (uid != null) currentUserKey = `u${uid}`;
  }
  if (currentUserKey == null) return;
  const db = await initDB();
  await migrateLegacyDbIfNeeded(db);
}

// ============== 公开方法 ==============

/**
 * 初始化数据库
 *
 * 创建数据库及所有 object store（如不存在），返回数据库实例。
 * 多次调用返回同一实例（单例模式）。
 * 登录用户打开 mogu_app_data_u{userId} 独立库；未登录打开共享库 mogu_app_data。
 */
export async function initDB(): Promise<IDBPDatabase> {
  if (dbPromise) return dbPromise;

  const dbName = getDbName();
  dbPromise = openDB(dbName, DB_VERSION, {
    upgrade(db) {
      for (const storeName of STORE_NAMES) {
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName, { keyPath: 'key' });
        }
      }
    },
  });

  const db = await dbPromise;
  void migrateLegacyDbIfNeeded(db);

  return dbPromise;
}

function wrapValue(key: string, data: any): any {
  if (Array.isArray(data)) {
    return { key, __data: data };
  }
  return { ...data, key };
}

function unwrapValue(record: any): any {
  if (record && record.__data) {
    return record.__data;
  }
  return record;
}

/**
 * 保存单条数据
 *
 * @param storeName 目标 store 名称
 * @param key       主键值
 * @param data      要保存的数据（不含 key 字段）
 */
export async function saveData(storeName: StoreName, key: string, data: any): Promise<void> {
  // 只读会话兜底：拦下所有 IndexedDB 写入（含页面自愈/自动补写）
  if (!guardWrite('IndexedDB.saveData', `${storeName}/${key}`)) return;
  const db = await initDB();
  await db.put(storeName, wrapValue(key, data));
}

/**
 * 加载单条数据
 *
 * @param storeName 目标 store 名称
 * @param key       主键值
 * @returns 对应的数据记录，不存在返回 undefined
 */
export async function loadData(storeName: StoreName, key: string): Promise<any> {
  const db = await initDB();
  const result = await db.get(storeName, key);
  return unwrapValue(result);
}

/**
 * 删除数据
 *
 * @param storeName 目标 store 名称
 * @param key       主键值
 */
export async function deleteData(storeName: StoreName, key: string): Promise<void> {
  if (!guardWrite('IndexedDB.deleteData', `${storeName}/${key}`)) return;
  const db = await initDB();
  await db.delete(storeName, key);
}

/**
 * 批量保存数据
 *
 * 在同一个事务中批量写入，保证原子性。
 *
 * @param storeName 目标 store 名称
 * @param dataMap   键值对映射（key → data）
 */
export async function saveBatch(storeName: StoreName, dataMap: Map<string, any>): Promise<void> {
  if (dataMap.size === 0) return;
  if (!guardWrite('IndexedDB.saveBatch', `${storeName}（${dataMap.size} 条）`)) return;

  const db = await initDB();
  const tx = db.transaction(storeName, 'readwrite');
  const store = tx.store;

  for (const [key, data] of dataMap) {
    await store.put(wrapValue(key, data));
  }

  await tx.done;
}

/**
 * 加载整个 store 的所有数据
 *
 * @param storeName 目标 store 名称
 * @returns 键值对映射（key → record）
 */
export async function loadAll(storeName: StoreName): Promise<Map<string, any>> {
  const db = await initDB();
  const all = await db.getAll(storeName);
  const map = new Map<string, any>();

  for (const item of all) {
    if (item && item.key != null) {
      map.set(String(item.key), unwrapValue(item));
    }
  }

  return map;
}