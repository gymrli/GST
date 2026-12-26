-- ============================================================
-- 设置模块回滚（2026-12-07）
-- 目标库：client_service
--
-- 注意：
--   - 回滚会删除手机号变更记录与备份表，并删除 users.phone 列；
--   - 审批通过后写入 users.phone 的手机号会随列删除而丢失；
--   - 如需保留审批结果，请只回滚代码，不要执行本脚本。
--
-- 完整恢复 users（含迁移前数据）：
--   RENAME TABLE users TO users_before_rollback_20261207;
--   RENAME TABLE users_bak_20261207_settings TO users;
-- 上面两步会把迁移后新增/修改的账号数据一并丢弃，仅在紧急情况下使用。
-- ============================================================

DROP TABLE IF EXISTS phone_change_snapshot_backups;
DROP TABLE IF EXISTS phone_change_requests;
ALTER TABLE users DROP COLUMN phone;
