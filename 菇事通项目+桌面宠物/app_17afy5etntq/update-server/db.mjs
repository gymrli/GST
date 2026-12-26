/**
 * 菇事通 - SQLite 数据库初始化与管理
 *
 * 数据库文件存储路径：
 *   - 开发模式：update-server/data/data.db
 *   - 打包模式：%APPDATA%/mogu-server/data/data.db（与 Electron userData 同级但独立）
 *
 * 三张核心表：
 *   1. client_data        — 客户端原始上传数据（核心表，禁止直接删除/批量修改）
 *   2. edit_module_record — 编辑模块修改记录
 *   3. user_account       — 用户账户
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * 内置数据 API 开关（默认停用）
 *
 * 本仓库不在 package.json 中声明 better-sqlite3（客户端打包体积与原生模块 ABI 考虑），
 * 因此默认不尝试加载该模块。独立部署的更新服务器如自带依赖，可设置
 * MOGU_UPDATE_DATA_API=1 开启；否则数据类 API 统一返回 503，更新文件分发不受影响。
 */
const DATA_API_ENABLED = process.env.MOGU_UPDATE_DATA_API === '1';

/**
 * 动态加载 better-sqlite3 原生模块
 *
 * 打包模式下，update-server 位于 resources/update-server/，
 * 而 better-sqlite3 位于 resources/app.asar.unpacked/node_modules/（原生模块自动解包）
 * ES module 的 import 无法跨越 asar 边界解析，需用 createRequire 指定路径
 */
function loadBetterSqlite3() {
  // 构建候选 node_modules 路径列表
  const candidates = [
    // 同目录 node_modules（独立部署场景，如 D:\update-server\node_modules）
    path.join(__dirname, 'node_modules'),
    // 开发模式：从项目根目录的 node_modules 查找
    path.resolve(__dirname, '..', 'node_modules'),
  ];

  // 打包模式：添加 resources 下的路径
  if (process.resourcesPath) {
    candidates.push(
      path.join(process.resourcesPath, 'app.asar', 'node_modules'),
      path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules'),
      path.join(process.resourcesPath, 'node_modules'),
    );
  }

  for (const candidate of candidates) {
    try {
      const modulePath = path.join(candidate, 'better-sqlite3');
      if (fs.existsSync(path.join(modulePath, 'package.json'))) {
        const req = createRequire(path.join(candidate, 'package.json'));
        const Database = req('better-sqlite3');
        console.log(`[DB] better-sqlite3 加载自: ${modulePath}`);
        return Database;
      }
    } catch { /* continue to next candidate */ }
  }

  throw new Error(
    `[DB] 无法找到 better-sqlite3 模块。已尝试路径:\n${candidates.map((c) => '  - ' + c).join('\n')}`
  );
}

/** Database 构造函数（延迟加载） */
let DatabaseCtor = null;
/** 数据库加载是否已失败（避免反复尝试导致崩溃） */
let dbLoadFailed = false;

/** 数据库单例 */
let dbInstance = null;

/** 获取数据库文件存储目录 */
function getDataDir() {
  // 打包模式：使用 %APPDATA%/mogu-server/data
  // 通过环境变量判断是否为打包模式（ELECTRON_RUN_AS_NODE 由 main.ts 设置）
  const isPackaged = !!process.env.ELECTRON_RUN_AS_NODE;

  if (isPackaged) {
    // 打包模式：使用 Electron 的 userData 目录的同级目录
    const appData = process.env.APPDATA || path.join(process.env.HOME || '', 'AppData', 'Roaming');
    const dataDir = path.join(appData, 'mogu-server', 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    return dataDir;
  }

  // 开发模式：update-server/data/
  const devDataDir = path.join(__dirname, 'data');
  if (!fs.existsSync(devDataDir)) {
    fs.mkdirSync(devDataDir, { recursive: true });
  }
  return devDataDir;
}

/** 获取数据库文件路径 */
function getDbPath() {
  return path.join(getDataDir(), 'data.db');
}

/**
 * 初始化数据库（创建表、索引、触发器）
 * 幂等操作，可安全多次调用
 * 包含完整容错：若 better-sqlite3 原生模块崩溃，返回 null 而非杀死进程
 */
function initDatabase() {
  if (!DATA_API_ENABLED) {
    if (!dbLoadFailed) {
      console.warn('[DB] 内置数据 API 已停用（未设置 MOGU_UPDATE_DATA_API=1，且未声明 better-sqlite3 依赖）');
      dbLoadFailed = true;
    }
    return null;
  }
  if (dbInstance) return dbInstance;
  if (dbLoadFailed) return null;

  try {
    // 延迟加载 better-sqlite3 原生模块
    if (!DatabaseCtor) {
      DatabaseCtor = loadBetterSqlite3();
    }

    const dbPath = getDbPath();
    console.log(`[DB] 数据库路径: ${dbPath}`);

    dbInstance = new DatabaseCtor(dbPath);
    dbInstance.pragma('journal_mode = WAL');
    dbInstance.pragma('foreign_keys = ON');
    // 读写并发与性能调优：WAL 下 NORMAL 已保证崩溃一致性；busy_timeout 避免多进程写锁直接报 SQLITE_BUSY
    dbInstance.pragma('synchronous = NORMAL');
    dbInstance.pragma('busy_timeout = 5000');
    dbInstance.pragma('cache_size = -16000');
    dbInstance.pragma('temp_store = MEMORY');

    // === schema_version 版本管理 ===
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS schema_version (
        version INTEGER PRIMARY KEY,
        applied_at TEXT DEFAULT (datetime('now', 'localtime'))
      );
    `);

    // === client_data 客户端原始上传数据（核心表） ===
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS client_data (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        client_ip TEXT,
        upload_time TEXT NOT NULL,
        data_type TEXT NOT NULL,
        payload TEXT NOT NULL,
        data_hash TEXT,
        received_at TEXT DEFAULT (datetime('now', 'localtime')),
        processed INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_client_data_client_id ON client_data(client_id);
      CREATE INDEX IF NOT EXISTS idx_client_data_upload_time ON client_data(upload_time);
      CREATE INDEX IF NOT EXISTS idx_client_data_data_type ON client_data(data_type);
      CREATE INDEX IF NOT EXISTS idx_client_data_hash ON client_data(data_hash);
    `);

    // === v2 迁移：client_data 增加 user_id / username 列（按用户隔离数据） ===
    // 历史数据无 user_id（为 NULL），仅作为旧数据保留；新上传数据必须带 user_id
    try {
      const cols = dbInstance.prepare('PRAGMA table_info(client_data)').all().map((c) => c.name);
      if (!cols.includes('user_id')) {
        dbInstance.exec('ALTER TABLE client_data ADD COLUMN user_id INTEGER');
        console.log('[DB] client_data 已增加 user_id 列');
      }
      if (!cols.includes('username')) {
        dbInstance.exec('ALTER TABLE client_data ADD COLUMN username TEXT');
        console.log('[DB] client_data 已增加 username 列');
      }
      dbInstance.exec('CREATE INDEX IF NOT EXISTS idx_client_data_user_id ON client_data(user_id);');
      // 去重查询（data_hash + user_id）与按用户时间倒序分页走复合索引，避免全表扫描/临时排序
      dbInstance.exec('CREATE INDEX IF NOT EXISTS idx_client_data_user_hash ON client_data(user_id, data_hash);');
      dbInstance.exec('CREATE INDEX IF NOT EXISTS idx_client_data_user_time ON client_data(user_id, upload_time DESC);');
      dbInstance.exec('CREATE INDEX IF NOT EXISTS idx_client_data_type_time ON client_data(data_type, upload_time DESC);');
    } catch (migErr) {
      console.warn('[DB] client_data 用户隔离迁移失败:', migErr.message);
    }

    // === edit_module_record 编辑模块修改记录 ===
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS edit_module_record (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT NOT NULL,
        module_name TEXT NOT NULL,
        record_id TEXT,
        action TEXT NOT NULL,
        field_changes TEXT,
        operator TEXT,
        edit_time TEXT NOT NULL,
        received_at TEXT DEFAULT (datetime('now', 'localtime')),
        client_ip TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_edit_record_client_id ON edit_module_record(client_id);
      CREATE INDEX IF NOT EXISTS idx_edit_record_module ON edit_module_record(module_name);
      CREATE INDEX IF NOT EXISTS idx_edit_record_time ON edit_module_record(edit_time);
    `);

    // === user_account 用户账户 ===
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS user_account (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        display_name TEXT,
        role TEXT DEFAULT 'operator',
        client_id TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        last_login_at TEXT,
        status INTEGER DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_user_username ON user_account(username);
    `);

    // === operation_log 用户操作审计日志（记录账号所有操作） ===
    dbInstance.exec(`
      CREATE TABLE IF NOT EXISTS operation_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        username TEXT,
        client_id TEXT,
        module TEXT NOT NULL,
        action TEXT NOT NULL,
        target_type TEXT,
        target_id TEXT,
        detail TEXT,
        result TEXT DEFAULT 'success',
        error_msg TEXT,
        operation_time TEXT NOT NULL,
        received_at TEXT DEFAULT (datetime('now', 'localtime')),
        client_ip TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_op_log_user_id ON operation_log(user_id);
      CREATE INDEX IF NOT EXISTS idx_op_log_username ON operation_log(username);
      CREATE INDEX IF NOT EXISTS idx_op_log_module ON operation_log(module);
      CREATE INDEX IF NOT EXISTS idx_op_log_time ON operation_log(operation_time);
      CREATE INDEX IF NOT EXISTS idx_op_log_user_time ON operation_log(user_id, operation_time DESC);
      CREATE INDEX IF NOT EXISTS idx_op_log_user_type_time ON operation_log(user_id, module, operation_time DESC);
    `);

    // 记录 schema 版本
    const insertVersion = dbInstance.prepare(
      'INSERT OR IGNORE INTO schema_version (version) VALUES (?)'
    );
    insertVersion.run(1);

    // === 默认管理员账户初始化（首次创建时自动创建 admin/admin123） ===
    try {
      const adminExists = dbInstance.prepare(
        'SELECT id FROM user_account WHERE username = ?'
      ).get('admin');
      if (!adminExists) {
        const adminSalt = crypto.randomBytes(16).toString('hex');
        const adminHash = crypto.pbkdf2Sync('admin123', adminSalt, 10000, 64, 'sha512').toString('hex');
        dbInstance.prepare(`
          INSERT INTO user_account (username, password_hash, salt, display_name, role, status)
          VALUES (?, ?, ?, ?, ?, 1)
        `).run('admin', adminHash, adminSalt, '系统管理员', 'admin');
        console.log('[DB] 默认管理员账号已创建: admin / admin123');
      }
    } catch (seedErr) {
      console.warn('[DB] 默认管理员初始化跳过:', seedErr.message);
    }

    console.log('[DB] 数据库初始化完成');
    return dbInstance;
  } catch (err) {
    console.error('[DB] 数据库初始化失败:', err.message || err);
    dbLoadFailed = true;
    dbInstance = null;
    return null;
  }
}

/** 获取数据库实例（懒初始化，失败时返回 null） */
export function getDb() {
  if (!dbInstance && !dbLoadFailed) {
    initDatabase();
  }
  return dbInstance;
}

/** 检查数据库是否可用 */
export function isDbAvailable() {
  return getDb() !== null;
}

/** 关闭数据库连接（同时清空语句缓存，避免持有已关闭 db 的预编译语句） */
export function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    stmtCache.clear();
    console.log('[DB] 数据库连接已关闭');
  }
}

/** 预编译语句缓存：同一 SQL 复用编译结果，减少高频写入/查询的解析开销 */
const stmtCache = new Map();
function getStmt(sql) {
  let stmt = stmtCache.get(sql);
  if (!stmt) {
    stmt = getDb().prepare(sql);
    stmtCache.set(sql, stmt);
  }
  return stmt;
}

/** 把 limit/offset 规整为安全整数（防止 NaN/负数/超大值进入 SQL 或拖垮内存） */
function normalizePaging(limit, offset, defaultLimit, maxLimit) {
  const lim = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : defaultLimit;
  const off = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
  return { limit: Math.min(lim, maxLimit), offset: off };
}

/** 在单个事务中执行一组写操作（批量上传整体提交，失败回滚） */
export function runInTransaction(fn) {
  const db = getDb();
  return db.transaction(fn)();
}

// ============== 数据操作工具函数 ==============

/**
 * 插入客户端数据
 * @param {object} params - { client_id, client_ip, upload_time, data_type, payload, data_hash, user_id, username }
 * @returns {number} 插入的记录 ID
 */
export function insertClientData(params) {
  const stmt = getStmt(`
    INSERT INTO client_data (client_id, client_ip, upload_time, data_type, payload, data_hash, user_id, username)
    VALUES (@client_id, @client_ip, @upload_time, @data_type, @payload, @data_hash, @user_id, @username)
  `);
  const result = stmt.run({
    client_id: params.client_id,
    client_ip: params.client_ip || null,
    upload_time: params.upload_time,
    data_type: params.data_type,
    payload: typeof params.payload === 'string' ? params.payload : JSON.stringify(params.payload),
    data_hash: params.data_hash || null,
    user_id: params.user_id ?? null,
    username: params.username ?? null,
  });
  return result.lastInsertRowid;
}

/**
 * 检查 data_hash 是否已存在（去重，按用户隔离）
 * 同一内容不同用户各自保留一份，避免 A 上传后 B 上传相同内容被跳过、下载时缺失
 * @param {string} dataHash - 数据哈希
 * @param {number|null} userId - 用户 id（null 匹配旧数据/无主数据）
 * @returns {boolean} 是否已存在
 */
export function isDataHashExists(dataHash, userId = null) {
  if (!dataHash) return false;
  const row = getStmt('SELECT id FROM client_data WHERE data_hash = ? AND user_id IS ? LIMIT 1').get(dataHash, userId ?? null);
  return !!row;
}

/**
 * 批量插入（事务 + 去重）：
 * 单事务写入避免每条一次 fsync，并在事务内去重，处理批量中重复哈希与库中已存在哈希。
 * @param {Array<object>} items - 已规整的 client_data 参数对象
 * @returns {{ inserted: number, duplicates: number, errors: number }}
 */
export function insertClientDataBatch(items) {
  const insertSql = `
    INSERT INTO client_data (client_id, client_ip, upload_time, data_type, payload, data_hash, user_id, username)
    VALUES (@client_id, @client_ip, @upload_time, @data_type, @payload, @data_hash, @user_id, @username)
  `;
  return runInTransaction(() => {
    const insertStmt = getDb().prepare(insertSql);
    const hasStmt = getDb().prepare('SELECT id FROM client_data WHERE data_hash = ? AND user_id IS ? LIMIT 1');
    const seen = new Set();
    let inserted = 0;
    let duplicates = 0;
    let errors = 0;
    for (const params of items) {
      try {
        const uid = params.user_id ?? null;
        const dedupKey = `${uid ?? ''}\u0000${params.data_hash}`;
        if (params.data_hash && (seen.has(dedupKey) || hasStmt.get(params.data_hash, uid))) {
          duplicates += 1;
          continue;
        }
        insertStmt.run({
          client_id: params.client_id,
          client_ip: params.client_ip || null,
          upload_time: params.upload_time,
          data_type: params.data_type,
          payload: typeof params.payload === 'string' ? params.payload : JSON.stringify(params.payload),
          data_hash: params.data_hash || null,
          user_id: uid,
          username: params.username ?? null,
        });
        if (params.data_hash) seen.add(dedupKey);
        inserted += 1;
      } catch {
        errors += 1;
      }
    }
    return { inserted, duplicates, errors };
  });
}

/**
 * 插入编辑记录
 * @param {object} params - { client_id, module_name, record_id, action, field_changes, operator, edit_time, client_ip }
 */
export function insertEditRecord(params) {
  const stmt = getStmt(`
    INSERT INTO edit_module_record (client_id, module_name, record_id, action, field_changes, operator, edit_time, client_ip)
    VALUES (@client_id, @module_name, @record_id, @action, @field_changes, @operator, @edit_time, @client_ip)
  `);
  const result = stmt.run({
    client_id: params.client_id,
    module_name: params.module_name,
    record_id: params.record_id || null,
    action: params.action,
    field_changes: typeof params.field_changes === 'string' ? params.field_changes : JSON.stringify(params.field_changes || {}),
    operator: params.operator || null,
    edit_time: params.edit_time,
    client_ip: params.client_ip || null,
  });
  return result.lastInsertRowid;
}

/**
 * 用户注册
 * @param {string} username - 用户名
 * @param {string} password - 明文密码
 * @param {object} extra - { display_name, role, client_id }
 * @returns {number} 用户 ID
 */
export function createUser(username, password, extra = {}) {
  const db = getDb();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.pbkdf2Sync(password, salt, 10000, 64, 'sha512').toString('hex');

  const stmt = db.prepare(`
    INSERT INTO user_account (username, password_hash, salt, display_name, role, client_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(
    username,
    passwordHash,
    salt,
    extra.display_name || username,
    extra.role || 'operator',
    extra.client_id || null
  );
  return result.lastInsertRowid;
}

/**
 * 验证用户登录
 * @param {string} username - 用户名
 * @param {string} password - 明文密码
 * @returns {object|null} 用户信息（不含密码），验证失败返回 null
 */
export function verifyUser(username, password) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM user_account WHERE username = ? AND status = 1').get(username);
  if (!row) return null;

  const passwordHash = crypto.pbkdf2Sync(password, row.salt, 10000, 64, 'sha512').toString('hex');
  if (passwordHash !== row.password_hash) return null;

  // 更新最后登录时间
  db.prepare('UPDATE user_account SET last_login_at = datetime(\'now\', \'localtime\') WHERE id = ?').run(row.id);

  // 返回用户信息（排除敏感字段）
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    role: row.role,
    client_id: row.client_id,
    last_login_at: row.last_login_at,
  };
}

/**
 * 查询客户端数据（供看板/管理/用户下载使用）
 * @param {object} filters - { client_id, user_id, data_type, start_date, end_date, limit, offset }
 * @returns {object[]} 数据记录数组
 */
export function queryClientData(filters = {}) {
  const db = getDb();
  const conditions = [];
  const params = {};

  if (filters.client_id) {
    conditions.push('client_id = @client_id');
    params.client_id = filters.client_id;
  }
  if (filters.user_id !== undefined && filters.user_id !== null) {
    // 按用户隔离：仅返回该用户上传的数据
    conditions.push('user_id = @user_id');
    params.user_id = filters.user_id;
  }
  if (filters.username) {
    conditions.push('username = @username');
    params.username = filters.username;
  }
  if (filters.data_type) {
    conditions.push('data_type = @data_type');
    params.data_type = filters.data_type;
  }
  if (filters.start_date) {
    conditions.push('upload_time >= @start_date');
    params.start_date = filters.start_date;
  }
  if (filters.end_date) {
    conditions.push('upload_time <= @end_date');
    params.end_date = filters.end_date;
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const paging = normalizePaging(filters.limit, filters.offset, 100, 1000);

  const stmt = getStmt(`
    SELECT id, client_id, client_ip, upload_time, data_type, payload, data_hash, user_id, username, received_at, processed
    FROM client_data
    ${whereClause}
    ORDER BY upload_time DESC
    LIMIT @limit OFFSET @offset
  `);

  return stmt.all({ ...params, limit: paging.limit, offset: paging.offset });
}

/**
 * 插入操作审计日志
 * @param {object} params - { user_id, username, client_id, module, action, target_type, target_id, detail, result, error_msg, operation_time, client_ip }
 * @returns {number} 插入的记录 ID
 */
export function insertOperationLog(params) {
  const stmt = getStmt(`
    INSERT INTO operation_log
      (user_id, username, client_id, module, action, target_type, target_id, detail, result, error_msg, operation_time, client_ip)
    VALUES
      (@user_id, @username, @client_id, @module, @action, @target_type, @target_id, @detail, @result, @error_msg, @operation_time, @client_ip)
  `);
  const result = stmt.run({
    user_id: params.user_id ?? null,
    username: params.username ?? null,
    client_id: params.client_id ?? null,
    module: params.module,
    action: params.action,
    target_type: params.target_type || null,
    target_id: params.target_id || null,
    detail: params.detail ? (typeof params.detail === 'string' ? params.detail : JSON.stringify(params.detail)) : null,
    result: params.result || 'success',
    error_msg: params.error_msg || null,
    operation_time: params.operation_time,
    client_ip: params.client_ip || null,
  });
  return result.lastInsertRowid;
}

/**
 * 批量插入操作日志（单事务 + 复用预编译语句；坏数据计 errors 不中断整批）
 * @param {Array<object>} logs - 已规整的 operation_log 参数对象
 * @returns {{ inserted: number, errors: number }}
 */
export function insertOperationLogBatch(logs) {
  const sql = `
    INSERT INTO operation_log
      (user_id, username, client_id, module, action, target_type, target_id, detail, result, error_msg, operation_time, client_ip)
    VALUES
      (@user_id, @username, @client_id, @module, @action, @target_type, @target_id, @detail, @result, @error_msg, @operation_time, @client_ip)
  `;
  return runInTransaction(() => {
    const stmt = getDb().prepare(sql);
    let inserted = 0;
    let errors = 0;
    for (const params of logs) {
      try {
        stmt.run({
          user_id: params.user_id ?? null,
          username: params.username ?? null,
          client_id: params.client_id ?? null,
          module: params.module,
          action: params.action,
          target_type: params.target_type || null,
          target_id: params.target_id || null,
          detail: params.detail ? (typeof params.detail === 'string' ? params.detail : JSON.stringify(params.detail)) : null,
          result: params.result || 'success',
          error_msg: params.error_msg || null,
          operation_time: params.operation_time,
          client_ip: params.client_ip || null,
        });
        inserted += 1;
      } catch {
        errors += 1;
      }
    }
    return { inserted, errors };
  });
}

/**
 * 查询操作日志
 * @param {object} filters - { user_id, username, module, start_time, end_time, limit, offset }
 */
export function queryOperationLogs(filters = {}) {
  const conditions = [];
  const params = {};

  if (filters.user_id) { conditions.push('user_id = @user_id'); params.user_id = filters.user_id; }
  if (filters.username) { conditions.push('username = @username'); params.username = filters.username; }
  if (filters.module) { conditions.push('module = @module'); params.module = filters.module; }
  if (filters.start_time) { conditions.push('operation_time >= @start_time'); params.start_time = filters.start_time; }
  if (filters.end_time) { conditions.push('operation_time <= @end_time'); params.end_time = filters.end_time; }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const paging = normalizePaging(filters.limit, filters.offset, 200, 1000);

  const stmt = getStmt(`
    SELECT id, user_id, username, client_id, module, action, target_type, target_id, detail, result, error_msg, operation_time, received_at, client_ip
    FROM operation_log
    ${whereClause}
    ORDER BY operation_time DESC
    LIMIT @limit OFFSET @offset
  `);
  return stmt.all({ ...params, limit: paging.limit, offset: paging.offset });
}

/**
 * 获取数据库统计信息
 */
export function getDbStats() {
  const clientDataCount = getStmt('SELECT COUNT(*) as count FROM client_data').get();
  const editRecordCount = getStmt('SELECT COUNT(*) as count FROM edit_module_record').get();
  const userCount = getStmt('SELECT COUNT(*) as count FROM user_account').get();
  const clientCount = getStmt('SELECT COUNT(DISTINCT client_id) as count FROM client_data').get();

  return {
    client_data_total: clientDataCount.count,
    edit_record_total: editRecordCount.count,
    user_total: userCount.count,
    unique_clients: clientCount.count,
  };
}
