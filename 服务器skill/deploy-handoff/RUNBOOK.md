# 部署操作手册

配套 `PROMPT.md` 使用。每节末尾都有验收，**跑完一节验一节，不要攒到最后**。

约定：

```bash
KEY=<私钥路径>
SRV=root@8.160.172.34
SSH="ssh -i $KEY -o BatchMode=yes $SRV"
```

---

## 一、部署前必做：保护 `data.js` 性能补丁

这是整份手册里最容易出事的一步，**每次部署后端前都要做**。

线上 `routes/data.js` 的 `/data/latest` 已经改成两段式查询（先求每组 `MAX(upload_time)`，只回表取那几行，再开窗编号）。本地仓库里如果是原始版本，一旦覆盖上去，接口会从 0.45 秒退化到 42 秒，**不报错、不告警**，只能靠用户反馈"卡"。

```bash
# 1. 从线上拉回，覆盖本地
scp -i $KEY $SRV:/opt/app-server/routes/data.js ./routes/data.js

# 2. 确认本地这份确实是优化版（应能搜到 INNER JOIN + MAX(upload_time)）
grep -n "MAX(upload_time)" ./routes/data.js

# 3. 搜不到就说明拉错了或线上被人改回去了，立即停下汇报
```

验收：第 2 步必须有输出。没有输出就不要继续。

---

## 二、更新桌面版后端（app-server）

```bash
# 1. 本机打包（排除依赖、日志、上传件与 Windows 专用脚本）
tar -czf /tmp/app-server.tar.gz \
  --exclude=node_modules --exclude=logs --exclude=results \
  --exclude='backup-*' --exclude='*.ps1' --exclude='*.bat' \
  app.js package.json package-lock.json routes workers tools uploads

# 2. 备份线上当前版本（保留最近一次即可）
$SSH "cp -a /opt/app-server /opt/app-server.bak-\$(date +%F_%H%M)"

# 3. 上传并解压
scp -i $KEY /tmp/app-server.tar.gz $SRV:/root/
$SSH "cd /opt/app-server && tar -xzf /root/app-server.tar.gz && chown -R mogu:mogu /opt/app-server"

# 4. 只在 package.json 有变化时才需要重装依赖
$SSH "cd /opt/app-server && npm install --omit=dev --no-audit --no-fund \
  --registry=https://registry.npmmirror.com"

# 5. 重启并看日志
$SSH "systemctl restart app-server && sleep 3 && systemctl is-active app-server"
$SSH "tail -20 /var/log/app-server/err.log"
```

验收：

```bash
curl -s -o /dev/null -w "%{http_code} %{time_total}s\n" \
  "http://10.8.0.1/api/data/latest?user_id=1"    # 期望 200，< 2s
```

若耗时 > 10 秒，说明第一节没做，回去补。

---

## 三、更新移动版后端（mogu-api）

这个项目有两个平台相关的坑，必须按顺序处理。

```bash
# 1. 打包（不要带 node_modules，Prisma 引擎是 Linux 专属二进制，Windows/Mac 的复制过去用不了）
tar -czf /tmp/mogu-api.tar.gz dist prisma package.json package-lock.json .env

# 2. @mogu/shared 是本地 file: 依赖，路径在服务器上不存在
#    做法：从 package.json 的 dependencies 里去掉它，构建产物单独拷进 node_modules
tar -czf /tmp/mogu-shared.tar.gz -C node_modules/@mogu shared

# 3. 上传
scp -i $KEY /tmp/mogu-api.tar.gz /tmp/mogu-shared.tar.gz $SRV:/root/

# 4. 线上操作
$SSH 'bash -s' <<'REMOTE'
set -e
cd /opt/mogu-api
cp -a /opt/mogu-api /opt/mogu-api.bak-$(date +%F_%H%M)
tar -xzf /root/mogu-api.tar.gz -C /opt/mogu-api

python3 - <<'PY'
import json
d = json.load(open('/opt/mogu-api/package.json', encoding='utf-8'))
d['dependencies'].pop('@mogu/shared', None)
json.dump(d, open('/opt/mogu-api/package.json','w',encoding='utf-8'), indent=2, ensure_ascii=False)
PY

cd /opt/mogu-api
# Prisma 引擎走国内镜像下载，否则会卡在 binaries.prisma.sh
PRISMA_ENGINES_MIRROR=https://registry.npmmirror.com/-/binary/prisma \
  npm install --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com

mkdir -p node_modules/@mogu
rm -rf node_modules/@mogu/shared
tar -xzf /root/mogu-shared.tar.gz -C node_modules/@mogu
chown -R mogu:mogu /opt/mogu-api
chmod 600 /opt/mogu-api/.env
REMOTE

# 5. 重启
$SSH "systemctl restart mogu-api && sleep 4 && systemctl is-active mogu-api"
$SSH "tail -20 /var/log/mogu-api/err.log"
```

验收：

```bash
curl -s http://10.8.0.1/mapi/health
# 期望：{"ok":true,"service":"mogu-mobile-api","latestProductionDate":"..."}
# 能返回 latestProductionDate 才说明 Prisma 真连上库了，只有 ok:true 可能只是空壳
```

---

## 四、更新前端静态文件

**先读 `PROMPT.md` 第四节确认版本**。源码版本低于 0.3.99 时禁止重新构建。

```bash
# 1. 打包构建产物（不要带大体积静态包，它们走 OSS）
cd <构建输出目录>
tar -czf /tmp/web.tar.gz \
  --exclude=downloads --exclude=win-unpacked --exclude=updates --exclude=_backup .

# 2. 备份线上
$SSH "cp -a /opt/nginx/html /opt/nginx/html.bak-\$(date +%F_%H%M)"

# 3. 上传解压
scp -i $KEY /tmp/web.tar.gz $SRV:/root/
$SSH "tar -xzf /root/web.tar.gz -C /opt/nginx/html && chown -R www-data:www-data /opt/nginx/html"

# 4. 无需重启 nginx（静态文件），但清一下本机浏览器缓存再测
```

验收：

```bash
for p in /mogu/ /app-mobile/ /mobile/; do
  curl -s -o /dev/null -w "$p -> %{http_code}\n" "http://10.8.0.1$p"; done
# /mobile/ 应该 301，另外两个 200
```

⚠️ 三个头部文件不要覆盖错：`/opt/nginx/html/index.html` 是入口页，`/opt/nginx/html/50x.html` 是错误页。
`/opt/nginx/html/index.html.bak-20261125-mobile-entry` 是历史备份，**保留，不要删**。

---

## 五、回滚

每个目录都留了 `.bak-时间戳`，回滚就是换回来：

```bash
# 后端
$SSH "systemctl stop app-server && \
     rm -rf /opt/app-server && mv /opt/app-server.bak-<时间戳> /opt/app-server && \
     systemctl start app-server"

# 移动版
$SSH "systemctl stop mogu-api && \
     rm -rf /opt/mogu-api && mv /opt/mogu-api.bak-<时间戳> /opt/mogu-api && \
     systemctl start mogu-api"

# 前端
$SSH "rm -rf /opt/nginx/html && mv /opt/nginx/html.bak-<时间戳> /opt/nginx/html && \
     chown -R www-data:www-data /opt/nginx/html"
```

**注意**：`rm -rf` 只对 `.bak-` 这种明确的目标用，动手前先 `ls -d /opt/*.bak-*` 确认名字。

数据库无法靠目录回滚，只能靠备份：

```bash
$SSH "ls -lh /var/backups/mysql/"
# 恢复（会覆盖当前库，先确认再执行）
$SSH "gunzip -c /var/backups/mysql/client_service_<时间>.sql.gz | mysql -uroot client_service"
```

---

## 六、完整验收清单

```bash
$SSH 'bash -s' <<'REMOTE'
echo "== 服务 =="
for s in mysql app-server mogu-api nginx wg-quick@wg0; do
  printf "%-16s %s\n" "$s" "$(systemctl is-active $s)"; done

echo "== 页面与接口 =="
for p in /mogu/ /app-mobile/ /mapi/health /updates/latest.yml /health; do
  printf "%-22s %s\n" "$p" "$(curl -s -o /dev/null -w '%{http_code}' http://10.8.0.1$p)"; done

echo "== 性能 =="
curl -s -o /dev/null -w "data/latest  %{time_total}s  %{size_download}B\n" \
  "http://10.8.0.1/api/data/latest?user_id=1"

echo "== 监听地址 =="
ss -lntp | grep -E ':80 |:3000 |:3100 ' | awk '{print $4, $6}'

echo "== 数据 =="
mysql -uroot -N -e "SELECT CONCAT(COUNT(*),' 行, max_id=',MAX(id)) FROM client_data" client_service
mysql -uroot -N -e "SELECT CONCAT(ROUND(SUM(data_length+index_length)/1048576),' MB') FROM information_schema.tables WHERE table_schema='client_service'"

echo "== 磁盘 =="
df -h / | tail -1
REMOTE

# 公网侧（在你自己电脑上跑，必须全部不可达）
for p in 80 443 3000 3306 3100; do
  printf "%-6s " "$p"
  curl -s -m 4 -o /dev/null "http://8.160.172.34:$p/" && echo "暴露！" || echo "不可达 OK"
done
```

全部通过的标准：

| 项 | 期望 |
|---|---|
| 五个服务 | 全部 `active` |
| 五个路径 | `/mogu/` `/app-mobile/` `/mapi/health` `/updates/latest.yml` `/health` 均 200；`/mobile/` 为 301 |
| Nginx 监听 | `10.8.0.1:80`，**不是** `0.0.0.0:80` |
| `data/latest` | < 2 秒（正常约 0.5 秒） |
| `client_data` | 1500+ 行，`max_id` 2100+，库 450MB 左右 |
| 公网 5 个端口 | 全部不可达 |

---

## 七、出问题时的排查顺序

1. `systemctl status <服务> --no-pager` 看退出原因
2. 看日志：`/var/log/app-server/err.log`、`/var/log/mogu-api/err.log`、`/var/log/nginx/error.log`
3. 数据库能连吗：`mysql -uappuser -p -h 127.0.0.1 -e "SELECT 1" client_service`
4. 端口在听吗：`ss -lntp | grep -E '3000|3100|:80 '`
5. 隧道在吗：`wg show`、`ip -4 addr show wg0`
6. 还是不通就对照 `PROMPT.md` 第七节的坑表

关键日志位置：

| 日志 | 路径 |
|---|---|
| 桌面版后端 | `/var/log/app-server/out.log`、`err.log` |
| 移动版后端 | `/var/log/mogu-api/out.log`、`err.log` |
| Nginx | `/var/log/nginx/access.log`、`error.log` |
| 数据库备份 | `/var/log/mysql-backup.log` |
| 公网 IP 变化 | `/var/log/public-ip.log` |
| WireGuard | `journalctl -u wg-quick@wg0 -n 50` |
