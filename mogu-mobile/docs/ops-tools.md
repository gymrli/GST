# 运维工具（轻量版）：文件浏览器 / 定时备份 / 监控页

> 2026-12-31 部署在 ECS `39.107.38.233`（Alibaba Cloud Linux 3，2C/1.8G/40G）。
> 不安装宝塔面板，避免与现有 nginx(80/443)/MySQL(3306)/Node 服务冲突。
> 三个组件都很轻：filebrowser 约 21MB 内存，监控页 node 进程约 50MB，均只监听 `127.0.0.1`，经 nginx HTTPS 反代。

## 1. 文件浏览器（filebrowser）

| 项 | 值 |
|---|---|
| 访问地址 | `https://gushitong.liyuancan.cn/files/` |
| 账号 | `admin`（密码见服务器 `/root/mogu_ops_pw`，也写在 `/root/mogu-ops-credentials.txt`） |
| 实现 | [filebrowser](https://github.com/filebrowser/filebrowser) v2.63.23 单文件二进制 `/usr/local/bin/filebrowser` |
| 数据 | `/opt/filebrowser/filebrowser.db`，浏览根目录 `/`（整机） |
| 服务 | `systemctl status mogu-files`（`/etc/systemd/system/mogu-files.service`） |
| 端口 | `127.0.0.1:8085`，nginx 反代 `location ^~ /files/` |

- 支持在线浏览/上传/下载/编辑文本/打包解包；登录用的是 filebrowser 自带账号。
- 只有外部 HTTPS 入口受保护：**不在安全组额外开端口**，8888 之类不需要。
- 停止：`systemctl stop mogu-files`；禁用：`systemctl disable --now mogu-files`。
- 改密码：`filebrowser users update admin --password '<新密码>' -d /opt/filebrowser/filebrowser.db` 后 `systemctl restart mogu-files`。

## 2. 数据库 + 配置 定时备份

| 项 | 值 |
|---|---|
| 脚本 | `/opt/mogu-tools/backup.sh`（仓库：`mogu-mobile/scripts/ops/backup.sh`） |
| 定时 | root crontab：`30 3 * * * /opt/mogu-tools/backup.sh >> /var/log/mogu-backup.log 2>&1` |
| 产物 | `/opt/backups/db/client_service-YYYYMMDD.sql.gz`（约 266MB，`gzip -3`） |
| 配置备份 | `/opt/backups/db/configs-YYYYMMDD.tar.gz`（nginx 配置 + systemd unit + env，权限 600） |
| 保留策略 | 日备 7 份 + 每周日额外一份周备（`client_service-week-*.sql.gz`）4 份；配置备 7 份 |
| 日志 | `/var/log/mogu-backup.log` |
| 并发保护 | flock `/var/lock/mogu-backup.lock`，重复触发会跳过 |
| 实测耗时 | 2 分 43 秒（2C/1.8G） |

- 备份命令：`mysqldump -uroot --single-transaction --routines --triggers --events --hex-blob --default-character-set=utf8mb4 --databases client_service | gzip -3`
- 手动跑一次：`/opt/mogu-tools/backup.sh`
- 恢复示例：`gunzip -c /opt/backups/db/client_service-20261231.sql.gz | mysql --default-character-set=utf8mb4`
- 磁盘占用：每份约 266MB，7 日 + 4 周 ≈ 3.0GB；当前磁盘 40G（已用约 17G）。
- 可选：把 `/opt/backups/db` 再 rsync 到异地（本机/OSS）以提高容灾级别。

## 3. 监控页（轻量自研）

| 项 | 值 |
|---|---|
| 访问地址 | `https://gushitong.liyuancan.cn/status/`，Basic Auth 账号 `admin`（与 filebrowser 同密码） |
| 实现 | `/opt/mogu-tools/status-server.js`（Node 22，无第三方依赖），仓库：`mogu-mobile/scripts/ops/status-server.js` |
| 服务 | `systemctl status mogu-status`（`/etc/systemd/system/mogu-status.service`） |
| 端口 | `127.0.0.1:8090`，nginx 反代 `location ^~ /status/`，`auth_basic` 文件 `/etc/nginx/.htpasswd-mogu` |
| 刷新 | 页面每 5 秒自动刷新 |
| 内容 | CPU%/负载（3 分钟曲线）、内存、系统盘、网络入/出速率（3 分钟曲线）、8 个 systemd 服务红绿状态、MySQL 表数/库大小/三类快照最新上传时间（缓存 60s）、备份目录最新文件/占用、nginx 今日访问次数（缓存 60s） |

- 采集开销受控：CPU/内存/网络每 2 秒采样；`systemctl` 5s 缓存，`mysql`/nginx 60s 缓存，备份目录 30s 缓存。
- 页面自身脚本把 `api` 作为相对路径请求（`/status/api`），Basic Auth 由 nginx 校验。
- 停止：`systemctl stop mogu-status`。

## 4. 管理员门户入口

`/opt/nginx/html/admin-portal.html` 末尾新增两张卡片：
- 「服务器监控」→ `/status/`
- 「文件浏览器」→ `/files/`

（原文件备份：`admin-portal.html.bak-20261231-tools`）

## 5. 防呆

- 所有新服务只绑 `127.0.0.1`，不额外开安全组端口（只用到已有 443）。
- nginx 改动前备份：`mogu.bak-20261231-tools`、`mogu-ssl.bak-20261231-tools`；`nginx -t` 通过后 reload。
- 宝塔面板**不要**装在这台生产机：会抢 80/443/3306 且与 `/etc/nginx/sites-available/mogu*` 手工配置冲突。
