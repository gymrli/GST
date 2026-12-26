# 壹朵蘑菇 办公系统（菇事通）· AI 项目入口

> **这是给 WorkBuddy / AI 助手的唯一入口文档。新会话请先读完本文，再按需读 `docs/` 下对应文档。**
> 最后更新：2026-11-08 · 维护人：小李
> 旧的「岗位评定流程图」原型文档已归档到 `docs/archive/`，与当前项目无关，不要参考。

---

## 0. 三句话认识项目

1. **是什么**：食用菌（鹿茸菇 / 双孢菇）生产管理工作台 —— 智能考勤、阶段计件、鲜菇采收、总工资核算、人员档案、生产监测看板。
2. **形态**：一套前端代码，同时产出 **Electron 桌面客户端** 和 **网页端**；另有独立的手机端静态站点（扫码入职登记）。
3. **后端**：Express + MySQL，客户端业务数据以「按 `data_type` 反复上传全量快照」的方式存在 `client_data` 表（只追加，不更新不删除）。

对外名称固定为 **壹朵蘑菇 办公系统**（中间一个空格）；客户端安装包名 `菇事通V{x.y.z}.exe`。

---

## 1. 文件在哪（"我要 X 去哪里找"速查表）

### 1.1 源码

| 内容 | 路径 |
|---|---|
| 桌面端 + 网页端（同一套） | `G:\工作台源码\app_17afy5etntq` |
| 手机端（静态 HTML/JS） | `G:\工作台源码\cqjxsc_APP` |

> 源码盘符在不同机器上可能不同，以**仓库根目录**为准；下文提到的 `src/`、`electron/`、`scripts/` 都是相对仓库根。

### 1.2 运行时（只在部署机上）

| 内容 | 路径 | 说明 |
|---|---|---|
| 后端服务 | `D:\app-server` | Express，端口 3000，NSSM 服务名 `app-server` |
| MySQL | `D:\mysql` | 8.0.29，库 `client_service`，端口 3306 |
| Nginx | `D:\nginx` | Windows 服务 `nginx`，监听 80 / 8000 |
| 网页端产物 | `D:\nginx\html\mogu` | 对应线上 `/mogu/` |
| 桌面端解包产物 | `D:\nginx\html\win-unpacked` | 作为「下载客户端」的绿色版 |
| **更新分发目录** | `D:\nginx\html\downloads` | `latest.yml` + 各版本 exe + blockmap |
| OCR 微服务 | `D:\ocr-service` | FastAPI + RapidOCR，127.0.0.1:8100，服务名 `mogu-ocr` |

### 1.3 "我想…" 速查

| 我想… | 去哪 |
|---|---|
| 改页面 / 交互 | `src/pages/<模块>/` |
| 改接口 / 业务逻辑 | `D:\app-server\routes\` |
| 改数据库连接 | `D:\app-server\app.js` 第 60 行（`mysql.createPool`） |
| 查线上真实数据 | 见 2.4 |
| 发版 / 部署 | `scripts/release.mjs`，见第 2 节 |
| 拿客户端安装包 | `D:\nginx\html\downloads\菇事通V{x.y.z}.exe` |
| 看客户端更新清单 | `D:\nginx\html\downloads\latest.yml` |
| 看部署方案 | `docs/双服务器主备部署方案.md` |
| 看历史业务口径 | `.workbuddy/memory/MEMORY.md`（**动业务前必读**） |

---

## 2. 常用命令

### 2.1 类型检查（改完前端必跑）

```bash
npm run typecheck        # = tsc -p tsconfig.app.json
```

⚠️ 根 `tsconfig.json` 是 references-only（`files: []`），`tsc -p tsconfig.json` 会空跑通过，**不能用它代替**。

### 2.2 部署 / 打包

```bash
NODE_OPTIONS= node scripts/release.mjs web      # 只构建并部署网页端（最常用）
NODE_OPTIONS= node scripts/release.mjs build    # 打包 exe（自动 bump patch）
NODE_OPTIONS= node scripts/release.mjs publish  # 发布 exe 到 downloads + APPDATA
NODE_OPTIONS= node scripts/release.mjs deploy   # 部署 dist 到 mogu + win-unpacked
NODE_OPTIONS= node scripts/release.mjs all      # build + publish + deploy
```

- **`NODE_OPTIONS=` 前缀不能省**，否则会带上环境的调试参数。
- `build` 会先 bump 版本再查门禁文件 `D:/nginx/html/mogu/.test-passed`。**deploy 的 `/MIR` 会删掉该文件，部署后要补回**。
- robocopy 必须用全路径 `C:\Windows\System32\robocopy.exe`。

### 2.3 后端运维

| 动作 | 命令 |
|---|---|
| 重启后端 | 双击 `D:\app-server\restart-app-server.bat`（会弹 UAC，需人工点） |
| 健康检查 | `curl --noproxy '*' http://127.0.0.1:3000/api/health` |
| Nginx reload | `POST /api/admin/system/nginx-reload`（会话无提权时由后端代办） |

⚠️ 改 `routes/*.js` **必须重启 app-server 才生效**；纯前端改动不需要。

### 2.4 查线上数据

```bash
D:/mysql/bin/mysql.exe -uappuser -p'<密码见 D:\app-server\app.js>' -D client_service -e "SELECT ..."
```

接口侧（免鉴权，成本极低）：

| 端点 | 用途 |
|---|---|
| `GET /api/data/types?user_id=1,2,3` | 查某用户有哪些 `data_type`（**轻量，4.5KB**） |
| `GET /api/data/latest?user_id=N` | 取全量最新快照（**单用户最大 9.5MB，禁止循环调用**） |

---

## 3. 文档索引（按需读，别全读）

| 文档 | 讲什么 | 什么时候读 |
|---|---|---|
| **`docs/双服务器主备部署方案.md`** | 统一入口 + 快速通道 + 主备同步 | **做部署 / 网络 / 双机相关时必读** |
| `docs/数据同步链路优化方案.md` | 9.5MB 快照的压缩/分模块实测结论 | 改上传下载链路时 |
| `docs/桌面端形态与计算架构评估.md` | 伪客户端 vs 打包客户端、本地算 vs 服务端算 | 讨论客户端形态时 |
| `docs/release-checklist.md` | 发版检查清单 | 每次发版前 |
| `docs/架构设计-OCR微服务-20260930.md` | OCR 微服务架构 | 动识别功能时 |
| `.workbuddy/memory/MEMORY.md` | **业务口径铁律**（合并策略、生成口径、导出列定义…） | **动业务逻辑前必读** |
| `.workbuddy/memory/YYYY-MM-DD.md` | 按天的工作日志 | 想还原某个改动的原因时 |
| `README.md` | 前端脚手架技术规范（目录约定、UI 库用法） | 新增页面/组件时 |
| `docs/archive/` | 历史归档（含已废弃的原型文档） | 一般不用 |

> `docs/` 下大量 `qa-*.cjs` 是历史冒烟脚本，**不是产品代码**，不要参考其结构。

---

## 4. 双服务器（进行中）

**目标**：两台物理机，一个域名，地址不变，内网用户走快速通道。

| | 本机（穿透节点） | 办公室主机（区域网节点） |
|---|---|---|
| 主机名 | `cqjxsc` / `PC-202609060936` | **`jianji1`** |
| 内网 IP | `192.168.1.125/24`，网关 `192.168.1.1` | **`192.168.10.188/23`**，网关 `192.168.10.1`（**不同网段**） |
| Tailscale | `100.119.187.110`，Funnel 已开 | **`100.66.112.90`**，同 tailnet |
| 公网入口 | `https://cqjxsc.tailf71302.ts.net` | 无（NAT 后） |
| 角色 | **备库 + 公网网关 + 更新分发** | **主库 + 内网快速通道** |
| 现状 | 生产运行中（MySQL/nginx/app-server/OCR 全在） | **裸机**（四项全未安装） |

### 4.1 已确认（用户已拍板，不要再问）

1. 办公室主机**可以装 Tailscale**，使用**同一账号、同一 tailnet**（家庭组）。
2. **访问地址保持不变**：`https://cqjxsc.tailf71302.ts.net`。
3. **三路都要走快速通道**：访问网页端、下载客户端、上传数据。
4. 上传的数据**最终要同时存在于内网和外网两台服务器**。
5. 内网（办公室）员工**优先读本地区域网库**；外网节点承担**兜底**。

### 4.2 关键技术结论（已实测，不要重新论证）

| 结论 | 依据 |
|---|---|
| **JS 层多地址探测只能加速 `/api/*`**，加速不了网页 HTML/JS、102MB 客户端下载、electron-updater | 这三者是浏览器/更新器发起的首跳，JS 尚未参与 |
| 因此**三路加速只能在 DNS 层解决**：同名域名在办公室内网解析到办公室主机 | 见方案第三节 |
| **证书可复制**：`tailscale cert cqjxsc.tailf71302.ts.net` 能导出 Let's Encrypt 证书（实测 `notAfter=2027-02-03`） | TLS 证书不绑 IP/机器 |
| `tailscale cert` **只能签本节点域名**，办公室主机拿不到 `cqjxsc`，必须从本机导出再复制 | 节点名唯一 |
| 本机 nginx **没有 TLS 配置**（只有 80/8000），TLS 一直由 Funnel 终结 | `D:\nginx\conf\nginx.conf` |
| MySQL 已具备复制条件：8.0.29 / `log_bin=ON` / `binlog_format=ROW` | 实测 |
| **上传是单写 + 复制，不是客户端双写** | 双写会因两库各自 `AUTO_INCREMENT` 撞主键，且上行翻倍 |
| **Tailscale 不是用户加速通道**（员工电脑不装它），只服务服务器之间 | 见方案 3.6 |
| ⛔ **当前硬阻塞：两节点无直连，走 DERP 旧金山 438ms** | 期 4 的 MySQL 复制在此延迟下会积压；降到 50ms 内才可迁移（方案 §10.3） |
| **Jianji1 将作为主库，不能关机/休眠** | 主库关机 = 上传全失败 + 内网通道消失；需 7×24 + UPS |

### 4.3 待确认（做之前必须先问）

1. 办公室网络 DNS 是否可控（能否加本地 A 记录 / 改 DHCP 下发 DNS）？
2. 外网用户是否需要"能写"（只读报表的话可省掉写透传那一层）？

> **已确认，不要再问**：办公室主机 = `jianji1` = `100.66.112.90`，裸机，内网 `192.168.10.188/23`（2026-11-11 用户确认）。

### 4.4 落地顺序

`装 Tailscale → 部署办公室三件套 → 证书 + 443 → 内网 DNS` ← 到这一步"慢"已解决
`数据迁移 + 原生复制 → 写透传 → 证书续期任务` ← 这部分才是可靠性

⚠️ 证书 90 天有效期，**忘续 = 内网全站红色警告**，必须做成计划任务。

---

## 5. 不可改的标识

| 项 | 值 |
|---|---|
| 对外名称 | 壹朵蘑菇 办公系统 |
| 扫码 H5 名称 | 壹朵蘑菇入职登记表 |
| appId | `com.example.position-eval` |
| executableName | `MoguAdmin` |
| artifactName | `菇事通V${version}.exe` |
| userData 目录 | `%APPDATA%\菇事通` |

改了会导致自动更新断链、用户数据目录丢失。

---

## 6. 高频坑（都是踩过的）

### 构建 / 部署
- `NODE_OPTIONS= node ...` 必须写。
- 类型检查只有 `npm run typecheck` 有效（见 2.1）。
- 部署后 `/MIR` 会删 `.test-passed`，要补回。
- 运行期崩溃不能覆写同版本，必须发下一个 patch。

### 前端
- 路由切换**禁止"延迟换内容"过渡**（连点白屏）。
- chunk 加载失败走 `vite:preloadError` → 自动刷新（60s 冷却）。
- `ui/label.tsx` 无 `htmlFor` 时渲染 `<span>`；原生 `<input>` 由 `formFieldGuard.ts` 补 id。
- Keep-Alive：主页面收在单一 `<Route path="*">`，`MAIN_PAGES` 必须在 `app.tsx` **模块级**，否则每渲染都重挂载。
- sticky 冻结列以**滚动容器的 padding box** 为基准，容器有左内边距会穿透。

### 后端 / 网络
- 会话 `/api/auth/verify` 已滑动续期（TTL 168h）；改 `routes/auth.js` 必须重启。
- 限流分桶：`/auth/*` 和 `/health` **不占业务桶**（业务桶 100/min）。`authLimiter` 若排在全局 `limiter` 之后则永不生效。
- 客户端多地址回退：`ts.net → 内网 → loopback`，loopback 仅在探测通过时准入。
- 本机 curl **必须加 `--noproxy '*'`**。

### 工具环境（Windows）
- Git Bash 的 curl 读不了 `/tmp` 下 `--data @file`（会发空体）。
- PowerShell 常吞 stdout → 先 `Out-File` 再读。
- `sc.exe` 直调被沙箱拦；`tasklist` / `taskkill` 要用 `//FI` 双斜杠。
- 本会话无法 `Stop-Service`（需提权）→ 用 `D:\app-server\restart-app-server.bat`。

---

## 7. 给 AI 的工作约定

- **改动不自动 commit**，等用户确认。
- 交付时给：改了什么、怎么验证、有没有风险。
- 数据类操作要有**备份 / 回滚方案**，并做回环验证。
- 说"已完成"前先实际跑一遍验证，不要凭推断。
- 涉及线上服务重启、发版、删文件，先说清楚影响再动手。
