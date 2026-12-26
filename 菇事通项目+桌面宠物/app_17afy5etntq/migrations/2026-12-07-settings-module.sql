-- ============================================================
-- 设置模块迁移（2026-12-07）
-- 目标库：client_service
-- 内容：
--   1) users 增加 phone 字段
--   2) 手机号变更申请表 phone_change_requests
--   3) 员工快照备份表 phone_change_snapshot_backups
-- 说明：
--   - 本迁移只增列 / 增表，不删除、不改写既有数据；
--   - 执行前自动备份 users 到 users_bak_20261207_settings；
--   - client_data 采用「追加新快照」方式修正手机号，旧快照在执行审批时
--     写入 phone_change_snapshot_backups，因此不需要整表备份；
--   - 回滚脚本：2026-12-07-settings-module.rollback.sql
-- ============================================================

-- 0) users 备份（可重复执行；已存在时不会覆盖）
CREATE TABLE IF NOT EXISTS users_bak_20261207_settings AS SELECT * FROM users;

-- 1) users.phone（若已存在会报 1060，可忽略后继续执行后面的建表）
ALTER TABLE users ADD COLUMN phone VARCHAR(32) NULL AFTER role;

-- 2) 手机号变更申请
CREATE TABLE IF NOT EXISTS phone_change_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  username VARCHAR(128) NOT NULL,
  display_name VARCHAR(128) NULL,
  employee_id VARCHAR(64) NULL,
  employee_name VARCHAR(64) NULL,
  department VARCHAR(128) NULL,
  old_phone VARCHAR(32) NULL,
  new_phone VARCHAR(32) NOT NULL,
  target_role VARCHAR(32) NOT NULL,
  target_user_id INT NULL,
  target_data_type VARCHAR(128) NOT NULL,
  status ENUM('pending','approved','rejected','rolled_back') NOT NULL DEFAULT 'pending',
  reject_reason VARCHAR(255) NULL,
  reviewer_id INT NULL,
  reviewer_name VARCHAR(128) NULL,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME NULL,
  applied_client_data_id BIGINT NULL,
  applied_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_pcr_status (status),
  KEY idx_pcr_target (target_role, status),
  KEY idx_pcr_user (user_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3) 员工快照备份（审批通过时写入旧 payload，供回滚）
CREATE TABLE IF NOT EXISTS phone_change_snapshot_backups (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  request_id BIGINT UNSIGNED NOT NULL,
  source_client_data_id BIGINT NOT NULL,
  target_user_id INT NOT NULL,
  data_type VARCHAR(128) NOT NULL,
  old_payload LONGTEXT NOT NULL,
  new_client_data_id BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  rolled_back_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_pcsb_request (request_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
