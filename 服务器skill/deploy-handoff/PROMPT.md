# 给 AI 的交接提示词

> 用法：把下面**分割线以内的整段内容**复制粘贴给另一台电脑上的 AI。
> 粘贴前只需替换一处：SSH 私钥在你那台电脑上的路径。

---

你在协助我维护「菇事通」——一套鹿茸菇/双孢菇生产管理系统（Node/Express + MySQL + Nginx + WireGuard）。
服务端**已经跑在阿里云 ECS 上**，你做的是**增量部署**（更新代码），不是从零搭建。动手前请先读完，尤其第三节的铁律。

## 一、连接服务器

| 项 | 值 |
|---|---|
| 公网 IP | `8.160.172.34` |
| 用户 | `root` |
| SSH 私钥 | `【替换成你本机的私钥路径，如 C:\Users\xxx\.ssh\mogu_jianji1】` |
| 系统 | Ubuntu 26.04.1 LTS，2C2G，40G 系统盘 |

```bash
ssh -i <私钥路径> root@8.160.172.34
```

连不上先排查三件事：

1. 安全组 22 端口是否放行了你的出口 IP；
2. 机器是否处于「已停止」——**服务器每天 08:00 开机、22:00 关机**（见第六节）；
3. 私钥权限是否过宽（Windows 上可忽略；Linux/macOS 需 `chmod 600`）。

## 二、服务器现状（不要重装、不要清理）

| 组件 | 位置 | 监听 | 托管方式 |
|---|---|---|---|
| MySQL 8.4.13 | 库 `client_service` | `127.0.0.1:3306` | `systemctl mysql` |
| app-server（桌面版后端，Express） | `/opt/app-server` | `127.0.0.1:3000` | `systemd` 单元 `app-server` |
| mogu-api（移动版后端，NestJS+Prisma） | `/opt/mogu-api` | `127.0.0.1:3100` | `systemd` 单元 `mogu-api` |
| Nginx 1.28.3 | 站点 `/etc/nginx/sites-available/mogu` | **`10.8.0.1:80`**（组网地址） | `systemctl nginx` |
| 前端静态 | `/opt/nginx/html`（25M） | 由 Nginx 提供 | — |
| WireGuard | `/etc/wireguard/wg0.conf` | `UDP 51820` | `wg-quick@wg0` |
| Tailscale Funnel | 域名 `cqjxsc.tailf71302.ts.net` | 反代到 `10.8.0.1:80` | `tailscaled` |

运行时版本：Node **v22.22.1**、npm 9.2.0、nginx 1.28.3、MySQL 8.4.13。
两个后端都跑在系统用户 `mogu` 下，日志在 `/var/log/app-server/` 和 `/var/log/mogu-api/`。

**所有密钥都在服务器上，需要时用 SSH 读取，不要写进代码、不要贴到聊天里：**

- 桌面版后端环境变量：`/etc/app-server.env`（权限 600）
- 移动版后端环境变量：`/opt/mogu-api/.env`（权限 600）
- 数据库账号密码：在 `/opt/app-server/app.js` 的连接池配置里
- Nginx 站点配置：`/etc/nginx/sites-available/mogu`

## 三、铁律（违反会出事，逐条确认）

1. **Web 服务只能监听 `10.8.0.1:80`**。绝不可改成 `0.0.0.0` 或 `listen 80`。
   一旦公网可达，就构成"未备案网站向公众提供服务"，同时把生产数据直接暴露到公网。
   改完必须验证：从公网 `curl http://8.160.172.34/` 必须是超时/拒绝。

2. **公网只允许 `22/tcp` 和 `51820/udp` 两个端口**，其他（80/443/3000/3306/3100）一律不可开通。

3. **部署后端前，必须先把线上 `data.js` 拉回来覆盖本地源码**，否则会无声冲掉一个 93 倍的性能补丁：
   ```bash
   scp -i <私钥> root@8.160.172.34:/opt/app-server/routes/data.js ./routes/data.js
   ```
   冲掉的后果：`/api/data/latest` 从 0.45 秒退化到 42 秒，**且不报任何错误**，只有用户会觉得"系统卡死"。详见 `RUNBOOK.md` 第二节。

4. **Nginx 改配置后必须 `systemctl restart nginx`**。这台机器上 `nginx -s reload` 不生效（已实测），会留下旧 socket。

5. **任何数据库改动前先备份**：`/usr/local/bin/backup-mysql.sh`（约 25MB，20 秒）。

6. **不要重装 MySQL、Node、WireGuard，不要 `apt upgrade` 全量升级**。这套环境是逐项调优过的，重装会丢配置。

7. **前端不要重新构建**，除非你手上的源码版本 ≥ `0.3.99`。详见第四节。

## 四、前端：先确认版本，否则一定会回退

线上跑的是构建产物，版本 **0.3.99**。我方源码副本是 **0.3.65**，相差 34 个版本。

因此：

- **如果你没有 0.3.99 对应的源码** → 只做"原样搬运构建产物"，绝不重新 `npm run build`；
- **如果你有 ≥0.3.99 的源码** → 构建前先跟线上产物比对关键文件，确认没有回退再发布。

搬运构建产物的正确做法：把构建产物传到 `/opt/nginx/html/` 对应目录，**保留原有目录结构**，`/opt/nginx/html/mogu/` 是桌面版，`/opt/nginx/html/app-mobile/` 是移动版。上传后 `chown -R www-data:www-data`。

## 五、部署流程

详细命令见同目录 `RUNBOOK.md`，包含：后端更新、前端更新、移动版后端更新、回滚、验收五节。
改完每一节都要跑该节的验收命令，**不要等全部改完再一起验**。

## 六、定时开关机（会突然断线，别误判成故障）

- 每天 **08:00 开机**、**22:00 关机**（以阿里云控制台 OOS 任务的配置为准，若仍显示 18:00 则按实际时间判断），停机模式=节省停机模式。
- 关机期间服务器完全不可达，SSH、网站、API 全部失败，这是正常的。
- 数据库自动备份在 **21:00**（cron），确保在关机前完成。
- 服务开机会自动恢复，实测 20 秒内全部 active。

如果要在停机时段操作，先在阿里云控制台手动开机，或临时停用 OOS 任务。

## 七、已知坑（都实际踩过，遇到先看这里）

| 现象 | 原因 | 处理 |
|---|---|---|
| 后端起来了但接口 500，日志报 `Access denied` | MySQL 开了 `skip_name_resolve`，`127.0.0.1` 匹配不到 `'appuser'@'localhost'` | 需要同时存在 `'appuser'@'127.0.0.1'` 账号 |
| `nginx -s reload` 后配置没生效 | 该机器 reload 有 bug | 一律 `systemctl restart nginx` |
| 服务器重启后 Nginx 起不来，报 `bind() to 10.8.0.1:80 failed` | 启动时 wg0 还没就绪 | 已有 drop-in `/etc/systemd/system/nginx.service.d/wg-dependency.conf`，不要删 |
| 手机访问 `/mogu/` 报 404 | 前端检测到移动端 UA 会跳到 `/mobile/`，该路径不存在 | Nginx 里已有 `^~ /mobile/` → 301 到 `/app-mobile/`，不要删 |
| `/api/data/latest` 要几十秒 | 窗口函数全表开窗（见铁律 3） | 从线上拉回 `data.js` |
| 移动版 3100 端口被公网扫到 | NestJS 默认监听 `0.0.0.0` | 已有 iptables 规则 `-p tcp --dport 3100 ! -i lo -j DROP`，已用 `iptables-persistent` 持久化 |
| 安装包下载 404 | 网页"下载客户端"弹窗读 `/updates/latest.yml`，不走 `/api/check-update` | 该文件是静态文件，在 `/opt/nginx/html/updates/` |
| 客户端自动更新拿不到新版本 | 有**两套**更新机制（见下） | 发版时两处都要改 |

**两套更新机制，只改一处会失效：**

- 网页"下载客户端"弹窗 → 读静态文件 `/opt/nginx/html/updates/latest.yml`
- 已安装客户端的自动更新 → 读数据库表 `app_versions`（API `/api/check-update`）

安装包本体放在阿里云 OSS（`mogu-cq-download`，成都地域，公共读），Nginx 对 `/updates/*.exe` 返回 302 跳转过去。
**不要改成服务器中转**，那会把 103MB 的公网流量算到 ECS 上。

## 八、验收（每次部署后必须全绿）

```bash
# 1. 五个服务都在
for s in mysql app-server mogu-api nginx wg-quick@wg0; do systemctl is-active $s; done

# 2. 关键页面与接口
for p in /mogu/ /app-mobile/ /mapi/health /updates/latest.yml; do
  curl -s -o /dev/null -w "$p -> %{http_code}\n" "http://10.8.0.1$p"; done

# 3. 业务接口性能（必须 < 2 秒，正常 0.5 秒）
curl -s -o /dev/null -w "data/latest %{time_total}s %{size_download}B\n" \
  "http://10.8.0.1/api/data/latest?user_id=1"

# 4. 公网必须不可达（最重要的安全验收）
for p in 80 443 3000 3306 3100; do
  curl -s -m 4 -o /dev/null "http://8.160.172.34:$p/" && echo "$p 暴露了！" || echo "$p 不可达 OK"; done

# 5. 数据没丢
mysql -uroot -N -e "SELECT COUNT(*), MAX(id) FROM client_data" client_service
```

基准值：`client_data` 约 1500+ 行、`max_id` 2100+、库体积约 453MB。**数字变小说明数据出问题了，立即停下并汇报。**

## 九、禁止事项

- 不要 `git commit` / `git push`（我不会自动提交）
- 不要修改 OSS 上的内容、不要改 Bucket 权限
- 不要 `rm -rf` 任何 `/opt` 下的目录
- 不要为了"清理磁盘"删除 `/var/backups/mysql/`
- 不要在服务器上执行 `apt upgrade` 全量升级
- 不要把密码、AccessKey 写进代码或提交到仓库

## 十、先做什么

1. `ssh` 连上，按第八节的 5 条命令跑一遍，把结果发我，确认基线正常；
2. 告诉我你手上的**前端源码版本号**和**后端代码版本**；
3. 我确认后再开始部署，按 `RUNBOOK.md` 逐节执行。

有任何一步结果和我上面写的不一致，**先停下汇报，不要自行"修复"**——不一致通常意味着线上已经被人改过，盲目修复会掩盖真实问题。
