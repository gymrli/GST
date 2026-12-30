# 前端：源码、构建与数据消费

## 现状：源码与构建产物各在一处

| 位置 | 内容 |
|---|---|
| 云上 `/opt/nginx/html/mogu` | Vite 构建产物（`index.html` + `assets/js/*.js`） |
| 本机 `D:\nginx\html\mogu` | 同上，历史版本 |
| 本机 `E:\工作台源码\app_17afy5etntq` | **电脑端源码，当前 0.3.99（与云端一致）** |
| 本机 `E:\工作台源码\mogu-mobile` | **手机端源码（含移动端后端）** |
| 本机 `E:\工作台源码\菇事通-小程序项目` | **微信小程序源码** |
| 本机 `E:\工作台源码\服务器skill` | 本 skill 文档与两个 zip 包 |

产物特征：`assets/js/index-CFVb9OHq.js` 这类带内容哈希的文件名，代码已压缩混淆，**无法直接阅读或修改**。

## 源码项目

### 电脑端（前后端 + 客户端）

| 项 | 值 |
|---|---|
| 目录 | `E:\工作台源码\app_17afy5etntq` |
| 项目名 | `miaoda-vite-react-app`（壹朵蘑菇 办公系统） |
| 版本 | **0.3.99**（`package.json`，与云端部署版本一致） |
| 技术栈 | Vite + React + TypeScript，含 `electron/` 桌面端 |
| 构建 | `bash scripts/build.sh` |
| 部署网页端 | `node scripts/release.mjs web`（dist → 本机 `D:\nginx\html\mogu` → 推云端） |
| 发布安装包 | `node scripts/release.mjs publish`（`release/*.exe` → OSS） |
| 打包客户端 | `npm run electron:package`（产物在 `dist/`） |

### 手机端（前端 + 移动端后端）

| 项 | 值 |
|---|---|
| 目录 | `E:\工作台源码\mogu-mobile` |
| 项目 | `apps/api` NestJS 11 + Prisma 6 + JWT（云端 `/opt/mogu-api`，端口 3100）；`apps/app` Expo 58；`apps/h5` Taro 4；`packages/shared` 共享常量 |
| 核心文件 | `apps/api/src/data/business-data.service.ts`（快照加载 + 内存索引 + 产量口径） |
| 接口基准 | `/api/overview`、`/api/attendance`、`/api/piecework` 等只读接口；登录 `/mapi/auth/login` |
| 数据 | 不另存业务数据，只读电脑端上传的 `client_data`，约 15 秒内生效 |

### 微信小程序

| 项 | 值 |
|---|---|
| 目录 | `E:\工作台源码\菇事通-小程序项目` |
| 技术栈 | 微信原生（WXML / WXSS / JS / JSON），自定义 tabBar |
| 配置 | `utils/config.js` 集中管理 `API_BASE` / `DESKTOP_API_BASE`；AppID 在 `project.config.json` |
| 对齐基准 | 页面结构、文案、交互、角色权限逐页对齐 `mogu-mobile`；项目档案见目录内 `小程序项目档案.md` |
| 上线前 | 替换 `API_BASE` 为公网 HTTPS 合法域名，并在小程序后台配置 request/uploadFile 白名单 |

### 版本落差：已消除，但仍需动手前核对

历史记录里源码备份曾停在 0.3.65、与云端 0.3.99 相差 34 个版本。**2026-11-29 核实：本机 `E:\工作台源码\app_17afy5etntq\package.json` 已是 0.3.99，与云端部署版本一致**，旧的 `E:\工作台源码-备份\...` 目录不要再使用。

构建或发布前仍应确认：

1. 本机 `package.json` 版本是否等于云端 `app_versions` 表里的版本
2. 这次构建的产物是否可回滚（`release/` 中保留旧 exe 与 `latest.yml`）
3. 后端补丁是否已同步到本机（见 `troubleshooting.md` 第 6 条，云端 `data.js` 优化版曾未回写本机）

## 数据消费方式（从产物里逆推出的调用链）

```js
// 1. 先按角色确定目标用户
const r = role === "stage_piecework" ? t.lr_clerk : t.sp_clerk;

// 2. 一次性拉该用户的全部类型
const n = await Vs(`${V()}/api/data/latest?user_id=${r}`, 60000);

// 3. 转成 Map
const map = Nf(n.data);

// 4. 各模块按 data_type 取值
map.get("attendance_records")?.payload
map.get("stage_piecework_records")?.payload
```

**关键点**：前端是「一次拉全量，各处按 key 取」，不是按模块请求。所以后端单方面裁剪返回内容会直接导致页面空白——**必须前后端一起改**。

## 如果要拆接口（改造路径）

目标：把 95% 的数据量（考勤 9.7 MB + 计件 2.3 MB）从首屏加载里摘出去。

### 后端改动

`/api/data/latest` 增加类型过滤，支持多选：

```js
// 支持 ?types=a,b,c 与 ?exclude=a,b
const types = q.types ? q.types.split(",") : null;
const exclude = q.exclude ? q.exclude.split(",") : null;
// 拼进 whereClause，注意仍要传两遍参数（内外层各一组）
```

保持默认行为不变（不传参数时返回全部），避免影响其他调用方。

### 前端改动

1. 首屏只请求轻量类型：`/api/data/latest?user_id=X&exclude=attendance_records,stage_piecework_records`（约 50 KB）
2. 进入考勤 / 计件模块时再单独请求该类型，合并进本地 Map
3. 保留一个「已加载」标记，避免重复请求

### 预期效果

| 场景 | 传输量 | WireGuard | Funnel |
|---|---|---|---|
| 首屏（76 类） | ≈50 KB | 0.1 s | 2 s |
| 进入考勤模块 | 747 KB（该类型 gzip 后） | 0.1 s | 31 s |

> 注意：单个考勤类型本身 gzip 后仍有数百 KB，Funnel 下依然慢。**拆接口能改善首屏，但救不了 Funnel 拉大类型**。真正的解法还是备案走国内直连。

## 部署前端（有产物时）

### 从源码构建并推送

电脑端源码在 `E:\工作台源码\app_17afy5etntq`：

```bash
cd E:/工作台源码/app_17afy5etntq
bash scripts/build.sh              # 产物 dist/
node scripts/release.mjs web       # dist → D:/nginx/html/mogu（+ 补丁 + nginx reload）
```

### 推送构建产物上云

```bash
# 打包含 mogu 与 app-mobile（本机静态目录）
tar -czf /tmp/web.zip -C D:/nginx/html mogu app-mobile
scp /tmp/web.zip root@8.160.172.34:/root/
ssh root@8.160.172.34 'cd /opt/nginx/html && unzip -o /root/web.zip && chown -R www-data:www-data . && systemctl restart nginx'
```

路径必须是 `/opt/nginx/html`——`app.js` 用 `sendFile(path.join(__dirname, '../nginx/html/xxx.html'))` 定位页面，换目录会导致部分页面 404。

### 手机端与小程序

- 手机端源码 `E:\工作台源码\mogu-mobile` 的后端对应云端 `/opt/mogu-api`（systemd `mogu-api`），改完用 `scp` 同步并 `systemctl restart mogu-api`；前端 H5/App 按该目录 README 的 Expo / Taro 流程构建。
- 小程序源码 `E:\工作台源码\菇事通-小程序项目` 不上传服务器，用微信开发者工具上传/提审；接口地址在 `utils/config.js`，绝不写死本机或 WireGuard 内网地址。

## 验证前端是否更新成功

```bash
# 看入口引用的 js 哈希是否变了
curl -s http://100.71.118.3/mogu/ | grep -o 'index-[A-Za-z0-9_-]*\.js'
```

哈希不变说明产物没替换，或浏览器缓存未清。
