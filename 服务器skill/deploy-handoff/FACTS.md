# 服务器配置事实清单

用于查证，不必通读。AI 需要精确配置时读这里。

采集时间：2026-11-29 15:20（北京时间）

---

## 一、主机

| 项 | 值 |
|---|---|
| 公网 IP | `8.160.172.34` |
| 地域 | 阿里云 乌兰察布（cn-wulanchabu） |
| 系统 | Ubuntu 26.04.1 LTS |
| 规格 | 2 vCPU / 2G 内存（经济型 e，突发性能）+ 2G swap |
| 系统盘 | 40G ESSD Entry，已用 7.2G（20%） |
| 计费 | 按量付费，按使用流量，100Mbps 峰值 |
| 时区 | Asia/Shanghai |
| 运维账号 | `root`，仅密钥登录 |

实测：重庆 → 乌兰察布 约 43ms。

## 二、运行时版本

```
node    v22.22.1
npm     9.2.0
mysql   8.4.13-0ubuntu0.26.04.2
nginx   1.28.3 (Ubuntu)
wg      v1.0.20250521
```

## 三、端口与暴露面

| 端口 | 绑定 | 对外开放 | 用途 |
|---|---|---|---|
| 22/tcp | 0.0.0.0 | ✅ 安全组 | SSH |
| 51820/udp | 0.0.0.0 | ✅ 安全组 | WireGuard |
| 80/tcp | **10.8.0.1** | ❌ | Nginx（仅组网可达） |
| 3000/tcp | 127.0.0.1 | ❌ | app-server |
| 3100/tcp | 0.0.0.0 | ❌ iptables DROP | mogu-api（NestJS 默认行为，靠防火墙收） |
| 3306/tcp | 127.0.0.1 | ❌ | MySQL |

iptables 规则（已用 `iptables-persistent` 持久化到 `/etc/iptables/rules.v4`）：

```
-A INPUT ! -i lo -p tcp -m tcp --dport 3100 -j DROP
```

## 四、systemd 单元

### app-server.service

```ini
[Unit]
Description=Mogu App Server (Node/Express)
After=network-online.target mysql.service
Wants=network-online.target

[Service]
Type=simple
User=mogu
Group=mogu
WorkingDirectory=/opt/app-server
EnvironmentFile=/etc/app-server.env
ExecStart=/usr/bin/node --max-old-space-size=768 --max-semi-space-size=32 /opt/app-server/app.js
Restart=always
RestartSec=5
StandardOutput=append:/var/log/app-server/out.log
StandardError=append:/var/log/app-server/err.log

[Install]
WantedBy=multi-user.target
```

### mogu-api.service

```ini
[Unit]
Description=Mogu Mobile API (NestJS + Prisma)
After=network-online.target mysql.service
Wants=network-online.target

[Service]
Type=simple
User=mogu
Group=mogu
WorkingDirectory=/opt/mogu-api
ExecStart=/usr/bin/node /opt/mogu-api/dist/main.js
Restart=always
RestartSec=5
StandardOutput=append:/var/log/mogu-api/out.log
StandardError=append:/var/log/mogu-api/err.log

[Install]
WantedBy=multi-user.target
```

### nginx 启动依赖（drop-in，不要删）

`/etc/systemd/system/nginx.service.d/wg-dependency.conf`

```ini
[Unit]
# nginx 监听 10.8.0.1，必须先有 wg0 接口，否则绑定失败启动不了
After=wg-quick@wg0.service
Wants=wg-quick@wg0.service
```

### 已停用的单元（保留但未启用）

`mogu-night-shutdown.timer` —— 早期的服务器自管关机，现由阿里云 OOS 统一执行，已 `disable`。
脚本 `/usr/local/bin/night-shutdown.sh` 仍在，可手动跑（含备份 + 活跃连接延后 + 关机三步）。

### 已启用的自检单元

`check-public-ip.service` —— 每次开机记录公网 IP 到 `/var/log/public-ip.log`，IP 变化时写告警行。用于发现"停机后公网 IP 被重新分配"这个风险。

## 五、Nginx 站点配置

`/etc/nginx/sites-available/mogu`（`sites-enabled/mogu` 是软链）

```nginx
server {
    listen 10.8.0.1:80;
    server_name _;

    root /opt/nginx/html;
    index index.html;
    client_max_body_size 500m;

    gzip on;
    gzip_min_length 1024;
    gzip_comp_level 5;
    gzip_types text/plain text/css text/xml application/javascript application/json image/svg+xml;

    location ~ /\.(?!well-known) { deny all; access_log off; }

    location = /admin.html                { proxy_pass http://127.0.0.1:3000; }
    location = /admin-portal.html         { proxy_pass http://127.0.0.1:3000; }
    location = /dashboard.html            { proxy_pass http://127.0.0.1:3000; }
    location = /user-management.html      { proxy_pass http://127.0.0.1:3000; }
    location = /reg-codes.html            { proxy_pass http://127.0.0.1:3000; }
    location = /boss-oa.html              { proxy_pass http://127.0.0.1:3000; }
    location = /feedback-management.html  { proxy_pass http://127.0.0.1:3000; }

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }

    location ^~ /mobile/ {
        return 301 /app-mobile/;
    }

    location ^~ /app-mobile/ {
        try_files $uri $uri.html $uri/index.html /app-mobile/index.html;
        add_header Cache-Control "no-cache";
    }

    location /mapi/ {
        proxy_pass http://127.0.0.1:3100/api/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        client_max_body_size 20m;
        proxy_read_timeout 60s;
    }

    location ~ ^/updates/(.+\.(exe|blockmap))$ {
        return 302 https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com/downloads/$1;
    }

    location = /health {
        default_type application/json;
        add_header Cache-Control "no-store";
        return 200 '{"ok":true}';
    }

    location / {
        try_files $uri $uri/ =404;
    }
}
```

**要点：** `listen` 必须是 `10.8.0.1:80`；`/mobile/` 的 301 和 `/app-mobile/` 的 try_files 都不能删（前端会跳过来）；`/updates/*.exe` 的 302 让下载走 OSS，不要改成中转。

## 六、目录结构

```
/opt/app-server/          12M   桌面版后端（app.js routes workers tools uploads node_modules）
/opt/mogu-api/           336M   移动版后端（dist prisma node_modules .env）
/opt/nginx/html/          25M   前端静态
/opt/nginx/html/mogu/           桌面版（Vite 构建产物）
/opt/nginx/html/app-mobile/     移动版（Expo 导出）
/opt/nginx/html/updates/        客户端更新元数据 latest.yml
/opt/nginx/html/{admin,app,deploy,excel-toolbox,manifest}/  其他子站
/var/backups/mysql/             数据库备份，保留 7 天
/var/log/app-server/            后端日志
/var/log/mogu-api/              移动版日志
/etc/wireguard/wg0.conf         组网配置（600）
/etc/app-server.env             桌面版环境变量（600）
/opt/mogu-api/.env              移动版环境变量（600）
/usr/local/bin/backup-mysql.sh  备份脚本
/usr/local/bin/check-public-ip.sh 开机 IP 自检
/usr/local/bin/night-shutdown.sh  备用关机器脚本（当前未启用）
```

## 七、数据库

| 项 | 值 |
|---|---|
| 版本 | MySQL 8.4.13 |
| 库名 | `client_service` |
| 连接 | `127.0.0.1:3306` |
| 账号 | `appuser@localhost` 和 `appuser@127.0.0.1`（两个都要存在） |
| 字符集 | utf8mb4 / utf8mb4_0900_ai_ci |
| 时区 | +08:00 |
| 表数 | 20 张 |
| 体积 | 459 MB |
| `client_data` | 1530 行，max_id 2188，约 378 MB |

调优配置 `/etc/mysql/mysql.conf.d/zz-tune.cnf`（2G 内存专用，不要随意加大 `innodb_buffer_pool_size`）：

```ini
[mysqld]
innodb_buffer_pool_size = 384M
innodb_log_buffer_size = 16M
innodb_redo_log_capacity = 128M
innodb_flush_log_at_trx_commit = 2
innodb_flush_method = O_DIRECT
max_connections = 50
table_open_cache = 400
tmp_table_size = 32M
max_heap_table_size = 32M
performance_schema = OFF
skip_name_resolve = 1
character-set-server = utf8mb4
collation-server = utf8mb4_0900_ai_ci
default-time-zone = '+08:00'
skip-log-bin
```

`client_data` 上两个关键索引，**导库后必须重建**（MySQL dump 会带过来，但要确认）：

```sql
idx_type_user_id    (data_type, user_id, id)
idx_user_type_time  (user_id, data_type, upload_time, id)
```

## 八、WireGuard

| 项 | 值 |
|---|---|
| 网段 | `10.8.0.0/24` |
| 服务端 | `10.8.0.1` |
| 端口 | UDP 51820 |
| 配置 | `/etc/wireguard/wg0.conf`（600） |
| 服务 | `wg-quick@wg0`（开机自启） |
| 转发 | `net.ipv4.ip_forward=1`（`/etc/sysctl.d/99-wireguard.conf`） |
| 客户端分流 | `AllowedIPs = 10.8.0.0/24`（只走内网，不全局代理） |

已分配 peer：

| 地址 | 设备 |
|---|---|
| 10.8.0.2 | 原电脑（Windows，隧道名 wgtest） |
| 10.8.0.3 | 手机（李远灿，Android + KabelWacht） |

## 九、Tailscale Funnel（备用公网入口）

| 项 | 值 |
|---|---|
| 域名 | `https://cqjxsc.tailf71302.ts.net` |
| 节点名 | `cqjxsc`（Tailscale 内） |
| 内网地址 | `100.71.118.3` |
| 反代目标 | `http://10.8.0.1:80` |
| 证书 | Let's Encrypt，自动续期 |

⚠️ 实测带宽只有 **24 KB/s**（境外中继），只适合应急打开页面，**大接口要 30 秒以上**。日常必须走 WireGuard。

## 十、定时任务

| 时间 | 机制 | 内容 |
|---|---|---|
| 每天 08:00 | 阿里云 OOS 运维任务 | 开机 |
| 每天 22:00 | 阿里云 OOS 运维任务 | 关机（节省停机模式）。⚠️ 以控制台实际配置为准，若仍为 18:00 请改 |
| 每天 21:00 | cron `/etc/cron.d/mysql-backup` | 数据库备份，保留 7 天 |
| 每次开机 | systemd `check-public-ip.service` | 记录公网 IP，变化告警 |

> OOS 任务的「触发器结束时间」原为 2099-12-01，建议改成试用到期前，避免正式上线后还在自动关机。

## 十一、客户端分发

| 项 | 值 |
|---|---|
| Bucket | `mogu-cq-download`，成都（cn-chengdu），公共读 |
| 公网域名 | `https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com` |
| 安装包 | `downloads/MushroomTool-V0.3.99.exe`（107,308,807 B） |
| 更新元数据 | Nginx 静态文件 `/opt/nginx/html/updates/latest.yml` |
| 版本登记 | 库表 `app_versions`，当前 `version_code=399` |
| 下载方式 | `/updates/*.exe` → 302 → OSS，**浏览器直连，不经过服务器** |

实测下载 89 MB/s，103MB 包 1.2 秒。服务器侧零流量（已实测：下载 20MB 时 ECS 只发出 27KB）。
