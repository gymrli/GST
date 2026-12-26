-- 2026-12-20：AI 助手学习文件表（只记逻辑与操作，不记业务数据；缓存在云服务器数据库）
-- 同时新增程序运维 / 全量备份用户列表接口（routes/ops.js）与学习文件接口（routes/ai.js）
CREATE TABLE IF NOT EXISTS ai_learning_notes (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  category VARCHAR(32) NOT NULL DEFAULT 'operation',
  title VARCHAR(120) NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  source VARCHAR(16) NOT NULL DEFAULT 'manual',
  created_by INT NULL,
  created_by_name VARCHAR(64) NOT NULL DEFAULT '',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 回滚：
-- DROP TABLE IF EXISTS ai_learning_notes;
