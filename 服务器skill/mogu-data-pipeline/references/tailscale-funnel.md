# Tailscale 组网与 Funnel 公网通道

## 它在架构里的位置

**不是主通道，是备用通道。**

| 通道 | 地址 | 实测带宽 | 谁用 |
|---|---|---|---|
| Tailscale | `http://100.71.118.3` | 视 tailnet 直连质量 | 客户端默认（源码已指向这里） |
| WireGuard | `http://10.8.0.1` | 14 MB/s | 装了 WireGuard 的办公电脑 |
| Tailscale Funnel | `https://cqjxsc.tailf71302.ts.net` | **约 24 KB/s** | 未装客户端时临时看一眼 |

Funnel 解决的是「用户什么都不想装，只想用浏览器打开」这个需求，代价是速度。**不要把它当日常入口**。

## 节点信息

| 项 | 值 |
|---|---|
| tailnet | `tailf71302.ts.net`（账号 `742540124@`） |
| 云服务器节点 | `cqjxsc` / `100.71.118.3` / `cqjxsc.tailf71302.ts.net` |
| Funnel 转发 | `https://cqjxsc.tailf71302.ts.net` → `http://10.8.0.1:80` |
| 本机节点 | 已改名 `cqjxsc-pc`，**不再占用 `cqjxsc` 域名** |
| 版本 | 1.104.7（apt 源安装，systemd 管理） |

> 域名是按**节点名**生成的：节点叫 `cqjxsc`，域名就是 `cqjxsc.tailf71302.ts.net`。同一 tailnet 内不能有两个同名节点，接管域名前必须先让旧节点改名或下线。

## 安装（Ubuntu 26.04）

官方 `install.sh` 从 `tailscale.com` 下载，国内经常超时。改用 apt 源直装：

```bash
# 1. 导入 GPG 公钥（注意必须 dearmor，直接重定向会报 “unsupported filetype”）
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/resolute.gpg \
  | gpg --dearmor > /usr/share/keyrings/tailscale-archive-keyring.gpg

# 2. 添加源（resolute = Ubuntu 26.04 代号）
echo "deb [signed-by=/usr/share/keyrings/tailscale-archive-keyring.gpg] \
https://pkgs.tailscale.com/stable/ubuntu resolute main" > /etc/apt/sources.list.d/tailscale.list

# 3. 安装
apt-get update && apt-get install -y tailscale
```

`pkgs.tailscale.com` 与 `login.tailscale.com` 国内可直连，只有主站 `tailscale.com` 不通。

## 登录

```bash
tailscale up --hostname=cqjxsc --accept-dns=false
```

会输出一个 `https://login.tailscale.com/a/xxxxx` 的授权链接，**在浏览器打开并用账号确认**。链接与 tailscaled 绑定，即使 `tailscale up` 进程被超时中断，授权完成后状态依然会保存。

`--accept-dns=false` 是为了不覆盖服务器自身的 DNS（避免影响内网域名解析）。

验证：

```bash
tailscale status          # 应显示节点名与 100.x 地址
tailscale ip -4           # 100.71.118.3
```

## 改节点名（接管域名）

```bash
tailscale set --hostname=cqjxsc
```

改完 `DNSName` 立即变成 `cqjxsc.tailf71302.ts.net`。旧节点若仍在线且同名，新节点会被自动加上 `-1` 后缀——所以必须先把旧节点改名。

本机（Windows）对应命令：

```powershell
& "C:\Program Files\Tailscale\tailscale.exe" set --hostname=cqjxsc-pc
```

> 本机曾出现执行后卡在 `NoState / Tailscale is starting`，导致改名失败。这种情况不影响业务（本机到云上走 WireGuard 而非 Tailscale），可直接在 Tailscale 管理台网页端改名或删除设备。

## 开启 Funnel

```bash
tailscale funnel --bg --https=443 http://10.8.0.1:80
```

查看状态：

```bash
tailscale funnel status
```

关闭：

```bash
tailscale funnel reset      # 清除所有配置
# 或
tailscale funnel --https=443 off
```

Funnel 只允许暴露 443 / 8443 / 10000 三个端口，且需要 tailnet 已启用 Funnel 权限（管理台 Access controls 里的 `nodeAttrs` 配置 `funnel` 属性）。

## 最大的坑：证书依赖 DNS

Funnel 的 HTTPS 证书由 tailscaled 本地向 Let's Encrypt 申请（DNS-01 挑战）。如果服务器解析不了 ACME 端点，证书永远签不下来，表现为：

```
TLS 握手失败（SEC_E_ILLEGAL_MESSAGE / handshake failed）
TCP 能连上，但 HTTPS 无响应
```

日志里能看到根因：

```bash
journalctl -u tailscaled | grep -E "cert|acme"
# dial tcp: lookup acme-v02.api.letsencrypt.org on 127.0.0.53:53: i/o timeout
```

阿里云 ECS 默认 DNS（`100.100.2.136`）解析不了这个域名。修复方式——给 systemd-resolved 追加公共 DNS：

```bash
mkdir -p /etc/systemd/resolved.conf.d
cat > /etc/systemd/resolved.conf.d/99-custom-dns.conf <<'EOF'
[Resolve]
DNS=100.100.2.136 100.100.2.138 223.5.5.5 119.29.29.29
FallbackDNS=8.8.8.8
EOF
systemctl restart systemd-resolved
```

内网 DNS 保留在前，保证 OSS/ECS 内网域名仍正常解析；公共 DNS 兜底。

验证：

```bash
getent ahostsv4 acme-v02.api.letsencrypt.org    # 应返回 172.65.32.248
```

> 用 `getent hosts` 可能仍失败（它优先查 IPv6，而该域名返回的 AAAA 在国内不可达），**必须用 `ahostsv4`** 才是有效判断。

修好 DNS 后，`tailscale funnel` 重新配置即可自动签发，日志出现 `registered ACME account` → `starting SetDNS call` → 证书下发。

## 实测性能（2026-11-28）

| 路径 | gzip 后 | 耗时 | 速度 |
|---|---|---|---|
| `/mogu/`（页面骨架 3.4 KB） | — | 3.0 s | — |
| `/mapi/health`（133 B） | — | 3.5 s | — |
| `/mogu/assets/js/index-*.js` | 87 KB | 8.0 s | 11 KB/s |
| **`/api/data/latest`（13 MB）** | **747 KB** | **31 s** | **24 KB/s** |

对比 WireGuard 同接口：**13 MB / 0.9 秒 / 14 MB/s**，相差约 600 倍。

结论：Funnel 走 Tailscale 的境外 DERP 中继，国内访问被压到几十 KB/s。这不是配置问题，调参数无效。

## 什么时候值得用

- 偶发场景：在外面没带装了客户端的设备，临时查一条数据（页面能开，等几十秒）
- 演示：给外部的人看一眼界面长什么样
- **不适合**：日常录入、工资核算、任何需要拉全量数据的操作

## 安全提醒

Funnel 一开，**知道这个域名的人都能打开系统登录页**，安全完全依赖应用自身的账号密码。定期检查是否还需要开着：

```bash
tailscale funnel status     # 确认当前暴露了什么
```

如果不再需要零安装入口，直接 `tailscale funnel reset` 关掉，只保留 WireGuard。
