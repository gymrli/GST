# 架构与部署细节

## 为什么迁移

迁移前服务端跑在办公室的一台 Windows 电脑上：断电、关机、系统更新重启、家宽 IP 变化，都会让全部门停摆。迁移到云服务器的核心收益是**可用性**，其次才是速度。

## 完整拓扑

```
┌──────────────┐   ┌──────────────┐
│ 员工手机      │   │ 办公电脑      │
│ WireGuard    │   │ WireGuard    │
│ 10.8.0.x     │   │ 10.8.0.x     │
└──────┬───────┘   └──────┬───────┘
       │  UDP 51820（唯一公网入口）
       └────────┬──────────┘
                ▼
┌───────────────────────────────────────────────┐
│ 阿里云 ECS  8.160.172.34                       │
│ 乌兰察布 cn-wulanchabu · Ubuntu · 2C2G · 40G   │
│                                               │
│  wg0 ── 10.8.0.1/24                           │
│   │                                           │
│   ├─ Nginx   listen 10.8.0.1:80（仅组网网卡）   │
│   │    ├ /            /opt/nginx/html         │
│   │    ├ /api/    →   127.0.0.1:3000          │
│   │    ├ /mapi/   →   127.0.0.1:3100/api/     │
│   │    └ /mobile/ →   301 /app-mobile/        │
│   │                                           │
│   ├─ app-server（Node/Express）:3000           │
│   ├─ mogu-api（NestJS+Prisma）:3100            │
│   ├─ MySQL 8.4.13 :3306                       │
│   └─ tailscaled → Funnel（境外中继，24 KB/s）   │
│                                               │
│  公网暴露：22/tcp + 51820/udp                  │
│  Funnel 另经 443 暴露（仅备用，见 tailscale-funnel.md）│
└───────────────────────────────────────────────┘

安装包：OSS mogu-cq-download（cn-chengdu）→ 客户端直连下载
```

## 服务清单

| 服务 | 端口 | 用户 | 代码 | 日志 |
|---|---|---|---|---|
| `mysql` | 127.0.0.1:3306 | mysql | — | `/var/log/mysql/` |
| `app-server` | 127.0.0.1:3000 | mogu | `/opt/app-server` | `/var/log/app-server/{out,err}.log` |
| `mogu-api` | 0.0.0.0:3100（iptables 限本机） | mogu | `/opt/mogu-api` | `/var/log/mogu-api/{out,err}.log` |
| `nginx` | 10.8.0.1:80 | www-data | 静态 `/opt/nginx/html` | `/var/log/nginx/` |
| `wg-quick@wg0` | UDP 51820 | root | `/etc/wireguard/wg0.conf` | `journalctl -u wg-quick@wg0` |
| `tailscaled` | 100.71.118.3:443（Funnel） | root | `/var/lib/tailscale` | `journalctl -u tailscaled` |

六个服务全部 `systemctl enable`，重启自愈实测 20 秒内恢复。

## systemd 单元

`/etc/systemd/system/app-server.service`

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

`/etc/systemd/system/mogu-api.service` 结构相同，`WorkingDirectory=/opt/mogu-api`，`ExecStart=/usr/bin/node /opt/mogu-api/dist/main.js`，无 EnvironmentFile（配置在 `/opt/mogu-api/.env`，600）。

敏感配置 `/etc/app-server.env`（权限 600）：

```
NODE_ENV=production
API_KEY=...                      # compute-worker 调用鉴权
OCR_SERVICE_URL=http://10.8.0.2:8100
```

## Nginx 站点配置

`/etc/nginx/sites-available/mogu`，软链到 `sites-enabled/`。

```nginx
server {
    listen 10.8.0.1:80;          # ← 只绑组网网卡，这是安全边界的关键
    server_name _;

    root /opt/nginx/html;
    index index.html;
    client_max_body_size 500m;

    gzip on;
    gzip_min_length 1024;
    gzip_comp_level 5;
    gzip_types text/plain text/css text/xml application/javascript application/json image/svg+xml;

    location ~ /\.(?!well-known) { deny all; access_log off; }

    # 这些 .html 由后端 sendFile 输出，不能走静态
    location = /admin.html               { proxy_pass http://127.0.0.1:3000; }
    location = /admin-portal.html        { proxy_pass http://127.0.0.1:3000; }
    location = /dashboard.html           { proxy_pass http://127.0.0.1:3000; }
    location = /user-management.html     { proxy_pass http://127.0.0.1:3000; }
    location = /reg-codes.html           { proxy_pass http://127.0.0.1:3000; }
    location = /boss-oa.html             { proxy_pass http://127.0.0.1:3000; }
    location = /feedback-management.html { proxy_pass http://127.0.0.1:3000; }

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

    location ^~ /mobile/    { return 301 /app-mobile/; }

    location ^~ /app-mobile/ {
        try_files $uri $uri.html $uri/index.html /app-mobile/index.html;
        add_header Cache-Control "no-cache";
    }

    location /mapi/ {
        proxy_pass http://127.0.0.1:3100/api/;    # 注意尾部 /api/ 的路径改写
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        client_max_body_size 20m;
        proxy_read_timeout 60s;
    }

    # 客户端更新：latest.yml 由静态服务提供，安装包 302 到 OSS
    location ~ ^/updates/(.+\.(exe|blockmap))$ {
        return 302 https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com/downloads/$1;
    }

    # 前端探测服务器可达性，返回 200 避免控制台刷 404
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

## DNS 配置（影响 Funnel 证书与外部依赖）

`/etc/systemd/resolved.conf.d/99-custom-dns.conf`

```ini
[Resolve]
# 阿里云内网 DNS 在前（解析 OSS/ECS 内网域名），公共 DNS 兜底（解析 ACME 等境外域名）
DNS=100.100.2.136 100.100.2.138 223.5.5.5 119.29.29.29
FallbackDNS=8.8.8.8
```

默认的阿里云内网 DNS 解析不了 `acme-v02.api.letsencrypt.org`，会导致 Tailscale Funnel 的证书申请失败。加了公共 DNS 才解决。

验证用 `getent ahostsv4`，不要用 `getent hosts`（后者优先 IPv6，会被误导）。

## 启动依赖

```
mysql  ← app-server / mogu-api（After=mysql.service）
wg-quick@wg0  ← nginx（drop-in 要求）
```

`/etc/systemd/system/nginx.service.d/wg-dependency.conf`

```ini
[Unit]
# nginx 监听 10.8.0.1，必须先有 wg0 接口，否则绑定失败启动不了
After=wg-quick@wg0.service
Wants=wg-quick@wg0.service
```

没有这个 drop-in，服务器重启后 nginx 会因为绑不上 `10.8.0.1` 而启动失败，整站不可用。

## 内存与磁盘

| 项 | 值 | 说明 |
|---|---|---|
| 内存 | 1.7 G 可用 | 另加 2 G swap，`vm.swappiness=1` |
| MySQL buffer pool | 384 M | 从 256M 调到 384M，兼顾导入与查询 |
| Node 堆上限 | 768 M | `--max-old-space-size=768` |
| 磁盘 | 40 G | 系统约 5 G，数据 446 M，剩余约 30 G |
| 数据增长 | 只追加表 | `client_data` 会持续增长，建议每月看一次 `df -h` |

## 备份

```bash
# 手动执行
/usr/local/bin/backup-mysql.sh

# 定时：每日 03:00，保留 7 天
cat /etc/cron.d/mysql-backup
```

产物在 `/var/backups/mysql/client_service_<日期>_<时间>.sql.gz`，约 25 MB。

**恢复演练**（务必定期做）：

```bash
gunzip -c /var/backups/mysql/xxx.sql.gz | mysql -uroot client_service
```

## 未迁移的组件

| 组件 | 现状 | 影响 |
|---|---|---|
| OCR 微服务 | 仍在本机 `D:\ocr-service`，监听 0.0.0.0:8100 | 本机关机则识别功能不可用；2C2G 跑不动 RapidOCR |
| 安装包/更新包 | 已迁至 OSS | 本机 `D:\nginx\html\downloads` 仅作历史备份 |
| 本机 Nginx | 保留，负责 `/downloads` 静态 + 反代到云上 | 本机关机则 localhost 入口失效，`10.8.0.1` 不受影响 |

## 常用运维命令

```bash
# 一键体检
for s in mysql app-server mogu-api nginx wg-quick@wg0; do
  printf "%-16s %s\n" "$s" "$(systemctl is-active $s)"
done

# 组网状态
wg show

# 公网暴露面自查（应全部不可达）
for p in 80 443 3000 3306; do
  curl -s -m 3 -o /dev/null -w "$p: %{http_code}\n" "http://8.160.172.34:$p/" || echo "$p: 拒绝"
done

# 应用日志
tail -f /var/log/app-server/err.log
tail -f /var/log/mogu-api/err.log
tail -f /var/log/nginx/access.log

# 部署前端（从本机推送）
tar -czf /tmp/web.zip -C D:/nginx/html mogu app-mobile
scp /tmp/web.zip root@8.160.172.34:/root/
ssh root@8.160.172.34 'cd /opt/nginx/html && unzip -o /root/web.zip && chown -R www-data:www-data .'
```

## 前端部署的路径约束

`app.js` 里用 `sendFile(path.join(__dirname, '../nginx/html/xxx.html'))` 定位页面，从 `/opt/app-server` 出发就是 `/opt/nginx/html`。**静态文件必须放在这个路径**，换个目录会导致部分页面 404。
