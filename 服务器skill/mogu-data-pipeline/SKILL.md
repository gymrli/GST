---
name: mogu-data-pipeline
description: 菇事通（鹿茸菇/双孢菇生产管理系统）的数据链路与云端部署速查。适用于排查数据未同步、确认数据落在哪台机器、修改客户端上传逻辑、部署前后端、迁移数据库、发布客户端更新、或调整 Nginx/组网配置等场景。
agent_created: true
---

# 菇事通数据链路与云端部署

## 用途

菇事通是给合作社使用的生产管理系统（员工、考勤、阶段计件、工资核算）。2026-11-28 完成从「本机自建」到「阿里云 + WireGuard 组网」的迁移。本 skill 固化迁移后的架构、数据模型与踩过的坑，供后续改代码、排查问题时直接调用。

## 源码位置（2026-11-29 更新）

四份源码全部在本机 `E:\工作台源码\` 下，不再使用旧的 `E:\工作台源码-备份\`：

| 目录 | 内容 | 说明 |
|---|---|---|
| `E:\工作台源码\服务器skill` | 本 skill 的工作目录（`SKILL.md` + 两个 zip） | 数据链路包 `mogu-data-pipeline.zip`、小程序云端包 `mogu-miniprogram-cloud.zip` |
| `E:\工作台源码\app_17afy5etntq` | 电脑端前后端 + 客户端源码 | Vite + React + TS + Electron，当前 **0.3.99**（与云端部署一致）；构建 `bash scripts/build.sh`，发布 `node scripts/release.mjs web`，打包 `npm run electron:package` |
| `E:\工作台源码\mogu-mobile` | 手机前端源码（含移动端后端） | NestJS + Prisma（`apps/api`）、Expo App（`apps/app`）、Taro H5（`apps/h5`）；对应云端 `/opt/mogu-api`，登录接口 `/mapi/auth/login` |
| `E:\工作台源码\菇事通-小程序项目` | 微信小程序源码 | 原生 WXML/WXSS/JS，自定义 tabBar；接口基准对齐 `mogu-mobile`，`utils/config.js` 管理 `API_BASE`；上线前需替换公网 HTTPS 域名并配置 request/uploadFile 白名单 |

改前端/后端代码前先按下表找对源码目录，不要再从构建产物（`D:\nginx\html\mogu`、`/opt/nginx/html/mogu`）逆向推导。

## 何时使用

出现以下任一情况时先读本 skill：

- 用户反馈「数据没保存」「数据少了」「两边数据不一致」
- 需要改客户端的数据上传逻辑、接口地址、更新流程
- 需要部署前端页面、后端代码、数据库变更
- 需要发布客户端新版本（安装包分发）
- 需要确认某个功能现在跑在本机还是云上
- 需要重启或排查 Nginx、WireGuard、MySQL、systemd 服务

## 系统拓扑

```
手机 / 电脑
   ├─ [主通道] 装 WireGuard 客户端 ── UDP 51820 ──┐
   └─ [备用]   浏览器直连 Funnel ── 境外中继 ─────┤
                                                  ▼
阿里云 ECS  8.160.172.34（乌兰察布 · Ubuntu · 2C2G）
        │  wg0: 10.8.0.1/24      tailscale0: 100.71.118.3
        ├── Nginx   组网网卡 80（Tailscale 100.71.118.3 / WireGuard 10.8.0.1）
        │     ├── /              → /opt/nginx/html（前端静态）
        │     ├── /api/          → 127.0.0.1:3000（桌面版后端）
        │     ├── /mapi/         → 127.0.0.1:3100（移动版后端）
        │     ├── /health        → 200 {"ok":true}（前端探测用）
        │     └── /updates/*.exe → 302 到 OSS
        ├── app-server  127.0.0.1:3000  systemd
        ├── mogu-api    127.0.0.1:3100  systemd
        ├── MySQL 8.4.13 127.0.0.1:3306  库 client_service
        └── tailscaled → Funnel  https://cqjxsc.tailf71302.ts.net → 10.8.0.1:80

安装包分发：阿里云 OSS（与服务器解耦）
  https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com
```

**安全边界**：公网端口只开 22（SSH）和 UDP 51820（WireGuard）。Nginx 绑组网地址（`10.8.0.1` / `100.71.118.3`），公网直连 80/443/3000/3306 一律不可达，因此不触发 ICP 备案。

唯一例外是 Tailscale Funnel：它把站点经境外中继暴露在 `https://cqjxsc.tailf71302.ts.net`，供未安装客户端的设备临时访问。**该通道实测带宽仅约 24 KB/s，只能打开页面、无法日常使用**，主通道必须仍是 WireGuard。详见 `references/tailscale-funnel.md`。

## 一分钟速查

| 项 | 值 |
|---|---|
| 服务器 | `8.160.172.34`，SSH 密钥 `~/.ssh/mogu_jianji1`，用户 root |
| 组网地址 | 云端 Tailscale `100.71.118.3`（客户端实际访问）；WireGuard `10.8.0.1`，设备从 `10.8.0.2` 起分配 |
| 后端代码 | `/opt/app-server`（属主 mogu），环境变量 `/etc/app-server.env`（600） |
| 移动端代码 | `/opt/mogu-api`（NestJS + Prisma） |
| 前端静态 | `/opt/nginx/html`（必须在此路径，app.js 的 sendFile 相对定位到 `../nginx/html`） |
| 数据库 | `client_service`，用户 `appuser@127.0.0.1` |
| MySQL 调优 | `/etc/mysql/mysql.conf.d/zz-tune.cnf`（buffer_pool 384M，performance_schema=OFF） |
| 备份 | 每日 03:00 → `/var/backups/mysql/`，保留 7 天；手动 `/usr/local/bin/backup-mysql.sh` |
| 服务清单 | `mysql` `app-server` `mogu-api` `nginx` `wg-quick@wg0` `tailscaled` |
| 公网备用通道 | `https://cqjxsc.tailf71302.ts.net`（Tailscale Funnel，**仅 24 KB/s**） |
| 安装包 | OSS `mogu-cq-download`（cn-chengdu），nginx 302 转发 |

一键体检：`bash scripts/health-check.sh`。

## 数据体量（决定性能的关键事实）

`GET /api/data/latest` 的响应大小完全取决于账号：

| 账号 | 类型数 | 体积 | 说明 |
|---|---|---|---|
| `user_id=1`（李远灿 / lr_clerk） | 78 | **12.57 MB** | 主账号，全量数据 |
| `user_id=34`（程序运维） | 30 | 2.66 MB | |
| `user_id=25` | 10 | 1.02 MB | 旧账号 |
| `mobile_employee` 系列 | 0 | 0 | 无独立数据 |

主账号这 12.57 MB 里，**两类占 95%**：

| 类型 | 体积 | 占比 |
|---|---|---|
| `attendance_records` 考勤 | 9.7 MB | 77% |
| `stage_piecework_records` 计件 | 2.3 MB | 18% |
| 其余 76 类合计 | 0.15 MB | 1% |

gzip 后约 747 KB。

**这个分布决定了所有优化方向**：只有把考勤和计件拆成按需加载，单次传输才能从 747 KB 降到 50 KB 以内。但拆分**必须改前端**，前端源码现在在本机 `E:\工作台源码\app_17afy5etntq`（电脑端）与 `E:\工作台源码\mogu-mobile`（手机端），不在服务器侧（见 `references/frontend.md`）。

## 数据模型（最容易出错的部分）

所有业务数据存在**一张只追加表** `client_data`，按 `data_type` 分维度反复上传**全量快照**。历史行永不删除，界面展示的是每个 `data_type` 的最新一条。

```
client_data
  id            bigint 自增
  user_id       varchar   ← 多用户隔离维度
  data_type     varchar   ← 数据类型名（约 78 种）
  payload       longtext  ← 该类型的完整 JSON 快照（单行可达数 MB）
  upload_time   varchar   ← 客户端上报的时间戳，不是服务器时间
  received_at   datetime  ← 服务器接收时间（可靠）
```

### 三条必须记住的推论

**1. `upload_time` 不可信，判断先后要用 `id` 或 `received_at`。**
它是客户端设备时钟带来的字符串，同一份数据从不同设备上传可能倒退。跨库比较时 `id` 也不能直接用（各自独立自增），必须用 `received_at`。

**2. 「数据消失」通常是被新快照覆盖，不是被删除。**
恢复方法：从历史行里找出正确的那条，**插入一条最新行**即可，不要改历史行。

**3. 两端同时写入必然分叉。**
本机与云端各自有库时，任何一侧的写入都不会同步到另一侧。切换环境前必须先停掉旧侧服务。

### 性能关键：`/api/data/latest` 的写法

原实现用 `ROW_NUMBER() OVER (PARTITION BY data_type ORDER BY upload_time DESC, id DESC)` 直接开窗，MySQL 必须把该用户全部历史 payload（实测 491 行 / 421 MB）读进内存，**纯 SQL 耗时 42.45 秒**。

已改为两段式：先用覆盖索引求每组 `MAX(upload_time)`，只回表取这批行再编号。**实测 0.45 秒，快 93 倍**，返回结果完全一致。

改动此接口前必须保留两条索引，否则性能立刻退化：

```sql
idx_type_user_id   (data_type, user_id, id)
idx_user_type_time (user_id, data_type, upload_time, id)
```

> 从本机 mysqldump 重新导入后要确认索引还在（本机源库未必有这两条）。

## 关键 API

| 端点 | 用途 | 备注 |
|---|---|---|
| `POST /api/upload` | 客户端上传全量快照 | **不校验数据量骤降**，空载荷也能覆盖视图 |
| `GET /api/data/latest?user_id=` | 拉取该用户各类型最新快照 | 优化后约 0.5 秒 / 13 MB |
| `GET /api/check-update?platform=&version_code=` | 客户端检查更新 | 从 `app_versions` 表读 `download_url` |
| `POST /mapi/auth/login` | 移动版登录 | 404 说明 `/mapi/` 反代未生效 |
| `GET /mapi/health` | 移动版健康检查 | 返回 `latestProductionDate`，可验证 Prisma 连通 |

前端入口：桌面版 `/mogu/`，移动版 `/app-mobile/`。前端检测到手机 UA 会跳 `/mobile/`，该路径由 Nginx 301 到 `/app-mobile/`（本机从来就没有 `/mobile/` 这个目录）。

## 改动的四条铁律

1. **动数据前先停服务。** 迁移/重导的固定顺序：停旧侧后端 → mysqldump → 导入 → 起服务 → 逐表 COUNT 比对。跳过第一步必丢增量。
2. **本机服务保持手动启动。** `app-server` 与 `mogu-mobile-api` 已设为 Manual。随手启动会重新双写，造成数据分叉。
3. **Nginx 改配置用 restart，不用 reload。** 实测 reload 后仍监听旧 socket。
4. **Nginx 依赖 wg0。** 已加 drop-in `/etc/systemd/system/nginx.service.d/wg-dependency.conf`。若重装或改服务文件必须保留，否则重启后绑不上 `10.8.0.1` 而起不来。

## 常见故障 → 排查路径

| 现象 | 首先查 |
|---|---|
| 数据没保存 / 两边不一致 | 写入打到了哪台机？比对两端 `client_data` 的 `id` 与 `received_at` |
| 手机打不开系统 | Tailscale 是否登录 → 地址是 `100.71.118.3`（走 WireGuard 才是 `10.8.0.1`），不是设备自身 IP → 浏览器是否强跳 https |
| 访问 `10.8.0.1` 返回 502 / `os error 10061` | 本机没连 WireGuard，该地址被本机代理接管；改用 `100.71.118.3` 或 Funnel |
| 登录报 404 | `/mapi/` 反代是否指向 3100、`mogu-api` 是否 active |
| 页面加载一半卡住 | 客户端 MTU 从 1420 降到 1380 / 1280 |
| 接口响应几十秒 | 检查上节两条索引是否被 dump 覆盖 |
| 公网能访问 Web | 立即查 Nginx 是否被改成监听 `0.0.0.0` |
| Funnel 域名 TLS 握手失败 | 证书没签下来：`journalctl -u tailscaled \| grep cert`；根因多为 `acme-v02.api.letsencrypt.org` 解析失败 |
| Funnel 能开页面但数据转圈 | 正常现象——带宽仅 24 KB/s，13 MB 要 31 秒。改用 WireGuard |
| 控制台一片红色 `/health` 404 | Nginx 缺少 `location = /health`，补上返回 200 |

更多细节见 `references/` 下四份文档。

## 参考文件

- `references/architecture.md` — 完整服务清单、systemd 单元、Nginx 站点配置、启动依赖、备份策略
- `references/api-contracts.md` — 上传/拉取/更新三类接口的请求响应格式与字段语义
- `references/troubleshooting.md` — 迁移至今实际踩到的 17 个坑及处理方式
- `references/client-update.md` — 客户端更新链路（两套并存）、OSS 分发、`app_versions` 表、发布/回滚 SOP
- `references/tailscale-funnel.md` — Tailscale 组网与 Funnel 公网通道：域名接管、证书 DNS 依赖、24 KB/s 实测结论
- `references/frontend.md` — 三端源码位置（电脑端/手机端/小程序）与构建上传路径、数据消费方式、拆接口的改造路径
