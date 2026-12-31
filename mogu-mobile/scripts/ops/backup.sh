#!/bin/bash
# 菇事通运维：数据库 + 配置 定时备份（crontab：每日 03:30）
# 手动执行：/opt/mogu-tools/backup.sh
set -uo pipefail

OUT_DIR=/opt/backups/db
LOG=/var/log/mogu-backup.log
KEEP_DAILY=7      # 日备份保留份数
KEEP_WEEKLY=4     # 周备份保留份数

mkdir -p "$OUT_DIR"

log() { echo "[$(date '+%F %T')] $*"; }

exec 9>/var/lock/mogu-backup.lock
if ! flock -n 9; then log "上一次备份仍在运行，跳过本次"; exit 0; fi

TS=$(date +%Y%m%d)
DOW=$(date +%u)   # 1=周一 .. 7=周日

# 1) 数据库（单事务一致性导出，gzip -3）
DB_FILE="$OUT_DIR/client_service-$TS.sql.gz"
TMP="$OUT_DIR/.client_service-$TS.sql.gz.tmp"
log "开始导出数据库 → $DB_FILE"
if mysqldump -uroot --single-transaction --routines --triggers --events --hex-blob --default-character-set=utf8mb4 --databases client_service 2>>"$LOG" | gzip -3 > "$TMP"; then
    if gzip -t "$TMP" 2>>"$LOG"; then
        mv -f "$TMP" "$DB_FILE"
        log "数据库备份完成：$(du -h "$DB_FILE" | cut -f1)"
    else
        log "ERROR gzip 校验失败"; rm -f "$TMP"; exit 1
    fi
else
    log "ERROR mysqldump 失败"; rm -f "$TMP"; exit 1
fi

# 2) 配置（nginx / systemd / env）
CFG_FILE="$OUT_DIR/configs-$TS.tar.gz"
tar czf "$CFG_FILE" \
  /etc/nginx/nginx.conf /etc/nginx/conf.d /etc/nginx/sites-available /etc/nginx/sites-enabled \
  /etc/app-server.env \
  /opt/mogu-api/.env \
  /etc/systemd/system/app-server.service /etc/systemd/system/mogu-api.service \
  /etc/systemd/system/mogu-ocr.service /etc/systemd/system/mogu-service-manager.service \
  /etc/systemd/system/mogu-files.service /etc/systemd/system/mogu-status.service \
  2>>"$LOG" && chmod 600 "$CFG_FILE" && log "配置备份完成：$(du -h "$CFG_FILE" | cut -f1)" || log "WARN 配置备份部分文件缺失"

# 3) 每周日额外留一份周备份
if [ "$DOW" = "7" ]; then
    cp -f "$DB_FILE" "$OUT_DIR/client_service-week-$TS.sql.gz"
    log "已生成周备份 client_service-week-$TS.sql.gz"
fi

# 4) 清理过期
ls -1t "$OUT_DIR"/client_service-2*.sql.gz 2>/dev/null | grep -v "week-" | tail -n +$((KEEP_DAILY + 1)) | xargs -r rm -f
ls -1t "$OUT_DIR"/client_service-week-*.sql.gz 2>/dev/null | tail -n +$((KEEP_WEEKLY + 1)) | xargs -r rm -f
find "$OUT_DIR" -maxdepth 1 -name 'configs-*.tar.gz' -mtime +"$KEEP_DAILY" -delete 2>/dev/null

log "完成。备份目录占用：$(du -sh "$OUT_DIR" | cut -f1)"
