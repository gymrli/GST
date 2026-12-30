# 前端：源码、构建与数据消费

## 现状：服务器上只有构建产物

| 位置 | 内容 |
|---|---|
| 云上 `/opt/nginx/html/mogu` | Vite 构建产物（`index.html` + `assets/js/*.js`） |
| 本机 `D:\nginx\html\mogu` | 同上，历史版本 |
| 本机 `E:\工作台源码-备份\工作台源码\app_17afy5etntq` | **源码备份，但不是最新版** |

产物特征：`assets/js/index-CFVb9OHq.js` 这类带内容哈希的文件名，代码已压缩混淆，**无法直接阅读或修改**。

## 源码项目

| 项 | 值 |
|---|---|
| 目录 | `E:\工作台源码-备份\工作台源码\app_17afy5etntq` |
| 项目名 | `miaoda-vite-react-app`（壹朵蘑菇 办公系统） |
| 版本 | **0.3.65** |
| 技术栈 | Vite + React + TypeScript，含 `electron/` 桌面端 |
| 构建 | `bash scripts/build.sh` |
| 部署 | `node scripts/release.mjs web` |
| 打包客户端 | `npm run electron:package`（产物在 `dist/`） |

### 版本落差是个真问题

部署运行的是 **0.3.99**，源码备份停在 **0.3.65** —— 中间 34 个版本的改动不在这个目录里。

**直接拿这份源码改完重新构建，会把 0.3.65 之后的改动全部回退。** 动手前必须先确认：

1. 有没有更近的源码副本（其他机器、Git 仓库、云盘）
2. 或者这次构建的产物是否可回滚
3. 实在没有，就只做「不改前端」的后端优化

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

```bash
# 打包含 mogu 与 app-mobile
tar -czf /tmp/web.zip -C D:/nginx/html mogu app-mobile
scp /tmp/web.zip root@8.160.172.34:/root/
ssh root@8.160.172.34 'cd /opt/nginx/html && unzip -o /root/web.zip && chown -R www-data:www-data . && systemctl restart nginx'
```

路径必须是 `/opt/nginx/html`——`app.js` 用 `sendFile(path.join(__dirname, '../nginx/html/xxx.html'))` 定位页面，换目录会导致部分页面 404。

## 验证前端是否更新成功

```bash
# 看入口引用的 js 哈希是否变了
curl -s http://10.8.0.1/mogu/ | grep -o 'index-[A-Za-z0-9_-]*\.js'
```

哈希不变说明产物没替换，或浏览器缓存未清。
