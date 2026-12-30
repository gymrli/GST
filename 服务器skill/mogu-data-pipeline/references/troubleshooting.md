# 迁移与运维踩坑记录

按「现象 → 原因 → 处理」记录实际遇到的问题。这些都是真实发生过的，不是推测。

---

## 1. 接口全部 500，日志报数据库连接失败

**现象**：`/api/data/latest` 返回 500，`err.log` 里是 `Access denied for user 'appuser'@'localhost'`，但用 `mysql -u appuser` 命令行能登进去。

**原因**：`zz-tune.cnf` 里设了 `skip_name_resolve = 1`，MySQL 不再把 `127.0.0.1` 反解成 `localhost`。而用户只建了 `'appuser'@'localhost'`，TCP 连接（Node 走 TCP）被拒。

**处理**：

```sql
CREATE USER 'appuser'@'127.0.0.1' IDENTIFIED BY '...';
GRANT ALL PRIVILEGES ON client_service.* TO 'appuser'@'127.0.0.1';
```

两个 host 都要建：`localhost` 给 socket，`127.0.0.1` 给 TCP。

---

## 2. 改了 Nginx 配置，reload 后行为没变

**现象**：把 `listen 0.0.0.0:80` 改成 `listen 10.8.0.1:80`，执行 `nginx -s reload`，`ss -lntp` 仍显示 `0.0.0.0:80`。

**原因**：reload 只重读配置、平滑换届，但监听 socket 的绑定变更不会立即生效（实测旧 worker 仍持有旧 socket）。

**处理**：改监听地址这类变更一律用 `systemctl restart nginx`。只改 `location`、`proxy_pass` 可以用 reload。

---

## 3. 服务器重启后整站 502，nginx 起不来

**现象**：重启后 `systemctl status nginx` 显示 `failed`，日志 `bind() to 10.8.0.1:80 failed (99: Cannot assign requested address)`。

**原因**：nginx 在 `wg0` 接口创建之前启动，`10.8.0.1` 这个地址还不存在。

**处理**：加 drop-in 强制依赖。

```ini
# /etc/systemd/system/nginx.service.d/wg-dependency.conf
[Unit]
After=wg-quick@wg0.service
Wants=wg-quick@wg0.service
```

```bash
systemctl daemon-reload
```

改完要做一次重启演练验证，别等真出事才发现。

---

## 4. 手机打开 `/mogu/` 后 404

**现象**：手机上页面框架能加载（HTML/CSS/JS 都 200），随后跳到 `/mobile/` 报 404。桌面浏览器同一个地址正常。

**原因**：前端 JS 里写死了 `return \`${window.location.origin}/mobile/\``，检测到手机 UA 就跳。而 `/mobile/` 这个目录**历史上从未存在过**（前端先埋的入口，后端没接）。真实移动版是 `/app-mobile/`（Expo 导出）。

**处理**：Nginx 加 301。

```nginx
location ^~ /mobile/ { return 301 /app-mobile/; }
```

注意 301 是永久重定向，浏览器会缓存，测试时要清缓存或用无痕窗口。

---

## 5. `/api/data/latest` 要 40 多秒

**现象**：一个请求返回 13 MB，但耗时 42 秒；服务端本机 curl 也是 42 秒，排除了网络。

**排查路径**（按顺序排除）：

| 怀疑 | 实测 | 结论 |
|---|---|---|
| 经济型实例 CPU 降频 | 云上 Node 基准 502 ms，本机 876 ms | 排除 |
| 缺索引 | 表上有 6 个索引 | 排除 |
| MySQL 单表查询慢 | `SELECT ... LIMIT 1` 只要 21 ms | 排除 |
| 窗口函数读全表 | 纯 SQL 42.45 秒 | **真凶** |

**原因**：`ROW_NUMBER() OVER (PARTITION BY data_type ...)` 直接对全表开窗，MySQL 必须把该用户 491 行 / 421 MB payload 全部读进内存编号，最后只留 78 行。

**处理**：改两段式 + 两条覆盖索引，42.45 s → 0.45 s，返回内容完全一致。SQL 见 `api-contracts.md`。

---

## 6. 本机源码与云端不一致（性能补丁只打了云端）

**现象**：云端 `/opt/app-server/routes/data.js` 是优化版（0.45 s），本机源码目录 `E:\工作台源码\app_17afy5etntq` 内对应的后端文件可能还是原始版（42 s）。

**风险**：下次从本机打包部署会把补丁覆盖掉，性能无声退化 93 倍，而且不会报错。**2026-11-29 本机源码已更新到 0.3.99，但发布前仍须比对，不能假定补丁已在。**

**处理**：部署后端前先比对这两个文件；或把云端版本拉回本机作为唯一源。

```bash
scp root@8.160.172.34:/opt/app-server/routes/data.js E:/工作台源码/app_17afy5etntq/routes/data.js
```

---

## 7. WireGuard 客户端连不上，服务端抓包 0 packets

**现象**：客户端一直「正在握手」，服务端 `wg show` 里该 peer 没有 endpoint，`tcpdump` 一个包都抓不到。

**原因**：阿里云**安全组没放行 UDP 51820**。云厂商的安全组在主机防火墙之外，`ufw` 放行没用。

**处理**：控制台 → 安全组 → 入方向 → 自定义 UDP → `51820/51820` → 授权对象 `0.0.0.0/0`。

> 「访问来源」那一栏要先从下拉框选「IPv4 地址段」，右边的输入框才会出现。

---

## 8. 两台设备抢同一个隧道 IP，互相顶掉

**现象**：本机测试正常，手机接上后本机断，本机又抢回来，来回跳。

**原因**：给手机的是「测试机」的二维码，而本机已经用那个 peer 连上了。WireGuard 同一个 peer 的私钥只能有一台设备在线，后连的把前者顶掉。

**处理**：**一人一 key**，绝不复用配置文件。加 peer 用 `wg-peers.py add <名字>`，服务端热加载：

```bash
wg set wg0 peer "<公钥>" allowed-ips 10.8.0.N/32
```

（不重启接口也能生效，正在线的其他 peer 不受影响。）

---

## 9. 手机浏览器报 `CONNECTION_REFUSED`

**现象**：隧道已连上（握手正常），打开 `http://10.8.0.3/mogu/` 被拒绝。

**原因**：地址敲错了。`10.8.0.3` 是手机自己的隧道地址，等于访问它自己；服务器是 `100.71.118.3`（Tailscale）或 `10.8.0.1`（WireGuard）。

**处理**：改成 `http://100.71.118.3/mogu/`（走 WireGuard 时用 `http://10.8.0.1/mogu/`）。

> 这个报错其实是好消息——能走到 `10.8.0.3` 说明隧道接口和路由都正常，只是敲错了数字。

---

## 10. iOS 装不了 WireGuard

**原因**：WireGuard 在 App Store 中国区已下架（VPN 类应用），国区 Apple ID 搜不到。

**处理**：港区/美区 Apple ID 下载；或改用无需安装客户端的方案（Cloudflare Tunnel + Access，代价是国内访问多绕 100–300 ms）。

**部署前先统计部门里 iPhone 的数量**，这直接决定方案可行性。

---

## 11. 数据两侧同时写入，产生分叉

**现象**：云上 `stage_position_prices` 与本机内容完全不同（单位一个「框」一个「袋」，价格差几倍）。

**原因**：迁移期间本机 `app-server` 和 `mogu-mobile-api` 仍在运行且开机自启，桌面版写本机库、移动版写云端库，两条路各自演化。

**处理**：

1. 停本机两个服务，并**改成手动启动**（`Set-Service -StartupType Manual`），否则重启电脑又自动起来
2. 重新全量导出导入，以最新数据为准
3. 逐表 `COUNT(*)` 比对，不能只看 `information_schema.table_rows`（InnoDB 估算值对小表经常报 0，会误判成数据丢失）

**排查时注意**：判断两边谁更新，不能比 `upload_time`（客户端时间戳），也不能比 `id`（各自独立自增），要用 `received_at`。

---

## 12. OSS 设公共读报 `Put public bucket acl is not allowed`

**现象**：`ossutil` 设 `public-read` 报 403，控制台里找不到「阻止公共访问」开关。

**原因**：阿里云新建 Bucket 默认开启 Block Public Access。这个开关在 **Bucket 详情页 → 左侧「权限控制」→「阻止公共访问」**，不在 OSS 首页，也不在 RAM 控制台。

**更快的处理**——直接用 API 关，不用进控制台：

```bash
ossutil api put-bucket-public-access-block --bucket <name> \
  --public-access-block-configuration '{"BlockPublicAccess": false}'

ossutil api put-bucket-acl --bucket <name> --acl public-read
```

先查状态：`ossutil api get-bucket-public-access-block --bucket <name>`。

> ossutil v2 没有 `bucket-acl` 子命令，ACL 操作必须走 `api`。

---

## 13. OCR 服务重启后起不来：`No Python at 'G:\...\python.exe'`

**现象**：`mogu-ocr` 服务卡在 Paused，日志刷 `No Python at '"G:\????\Python310\python.exe'`。

**原因**：venv 的 `pyvenv.cfg` 里 `home = G:\编程环境\Python310`，而那个盘符已变成 `E:`。服务之前一直在跑（进程没重启过），所以问题一直没暴露。

**处理**：改 `pyvenv.cfg` 的 `home` 指向现有路径即可，**不需要重装依赖**（site-packages 350 MB 都还在）。

```
home = E:\编程环境\Python310
```

改完 `D:\ocr-service\.venv\Scripts\python.exe -V` 应能正常输出版本。

> 后续 `onnxruntime` 仍报 `DLL load failed`，属另一问题（VC 运行时或 ABI 不匹配），未解决。识别功能当前不可用。

---

## 14. PowerShell 里 `python` 命令静默什么都不做

**现象**：`python -c "print(1)"` 没有任何输出也不报错。

**原因**：PATH 里排在前面的 `C:\Users\...\AppData\Local\Microsoft\WindowsApps\python.exe` 是 Microsoft Store 的占位符，没装 Store 版时它什么都不执行、直接退出（返回码 0）。

**处理**：显式用绝对路径调用 `E:\编程环境\Python310\python.exe`，或先把真实 Python 目录加到 PATH 前面。

> 这个坑很隐蔽：脚本不报错但不生效，容易误判成「逻辑没问题」。

---

## 15. Funnel 域名 HTTPS 打不开，TCP 却能连上

**现象**：`curl https://cqjxsc.tailf71302.ts.net/` 报 `SEC_E_ILLEGAL_MESSAGE`；`/dev/tcp` 测 443 端口能通（581 ms），但 TLS 握手拿不到响应。浏览器显示连接已被重置。

**原因**：tailscaled 在本地向 Let's Encrypt 申请证书失败——服务器解析不了 ACME 端点。

```bash
journalctl -u tailscaled | grep -E "cert|acme"
# dial tcp: lookup acme-v02.api.letsencrypt.org on 127.0.0.53:53: i/o timeout
```

阿里云 ECS 默认 DNS（`100.100.2.136`）解析不了这个域名。

**处理**：给 systemd-resolved 追加公共 DNS，内网 DNS 保留在前。

```bash
cat > /etc/systemd/resolved.conf.d/99-custom-dns.conf <<'EOF'
[Resolve]
DNS=100.100.2.136 100.100.2.138 223.5.5.5 119.29.29.29
FallbackDNS=8.8.8.8
EOF
systemctl restart systemd-resolved
```

**判断是否修好的正确方法**：

```bash
getent hosts    acme-v02.api.letsencrypt.org   # 可能仍失败
getent ahostsv4 acme-v02.api.letsencrypt.org   # 必须用这个，应返回 172.65.32.248
```

`getent hosts` 优先查 IPv6，该域名返回的 AAAA 在国内不可达，会误导判断。

修好后重新执行 `tailscale funnel`，日志会出现 `registered ACME account` → `starting SetDNS call`，随后证书下发。

---

## 16. 本机 Tailscale 卡在「Tailscale is starting」

**现象**：`tailscale status` 只输出 `unexpected state: NoState`，执行 `tailscale set` / `funnel reset` 都报 `netMap is nil`，改名失败。

**原因**：tailscaled 正在重启或登录态失效时发起了命令。

**处理**：等服务真正 Running 再操作；若持续卡住，重启 `Tailscale` 服务，或直接在 Tailscale 管理台网页端改名/删除设备。

**影响**：本机到云上走的是 WireGuard，Tailscale 掉线**不影响任何业务**。只是本机暂时不在 tailnet 里。

---

## 17. 控制台刷一片红色 `/health` 404

**现象**：每次打开页面，控制台出现十几条 `health:1 Failed to load resource: 404`，容易误判成系统故障。

**原因**：前端有个「探测服务器是否可达」的函数请求 `/health`，Nginx 没有该路径。

```js
return await fetch(`${window.location.origin}/health`, {method:"GET", cache:"no-cache"}), !0
```

`fetch` 对 404 不抛异常，所以功能不受影响，纯属噪音。

**处理**：Nginx 补精确匹配。

```nginx
location = /health {
    default_type application/json;
    add_header Cache-Control "no-store";
    return 200 '{"ok":true}';
}
```

补完控制台干净，之后出现的红色就一定是真问题。
