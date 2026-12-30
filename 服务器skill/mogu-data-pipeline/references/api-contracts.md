# 接口契约

服务端基址：Tailscale `http://100.71.118.3`（桌面版走 `/api/`，移动版走 `/mapi/`）；走 WireGuard 时是 `http://10.8.0.1`。

路由挂载关系：`app.use('/api', dataRouter)`，故 `data.js` 里的 `/upload` 实际路径是 `/api/upload`。

---

## POST /api/upload — 上传单个数据类型的全量快照

**请求体**

```json
{
  "client_id": "设备唯一标识（必填）",
  "data_type": "attendance_records（必填）",
  "payload": { "...": "该类型的完整数据，必填" },
  "upload_time": "2026-11-28T12:38:29.838Z（可选，缺省用服务器时间）",
  "user_id": "1（可选，多用户隔离维度）",
  "username": "可选，便于排查"
}
```

**响应**

```json
// 新增成功
{ "success": true, "id": 2156, "message": "数据已接收" }        // HTTP 201

// 内容完全相同被跳过
{ "success": true, "message": "数据已存在（去重跳过）", "duplicate": true }

// 缺字段
{ "success": false, "error": "缺少必填字段: client_id, data_type, payload" }  // HTTP 400
```

**去重机制（重要）**

服务端对 `payload` 计算 hash（`computeHash`），并在 `(data_hash, user_id, data_type)` 上查重。**内容完全相同则直接返回 `duplicate: true`，不插入新行。**

推论：
- 想验证「上传成功」，只看 HTTP 200 不够，要看响应里有没有 `duplicate`
- 排查「改了数据但没生效」时，先确认 payload 是否真的变了（字段顺序差异也会改变 hash）
- 空 payload 也是合法内容，**接口不校验数据量骤降**，异常客户端可以用小载荷覆盖视图

---

## POST /api/upload/batch — 批量上传

```json
{
  "client_id": "...",
  "user_id": "1",
  "items": [
    { "data_type": "a", "payload": {}, "upload_time": "..." },
    { "data_type": "b", "payload": {} }
  ]
}
```

一次上传多个类型，语义与单条一致。客户端做「全量同步」时走这个接口（实测一次 34 条，包含 2.6 MB 考勤记录）。

---

## GET /api/data/latest — 拉取各类型最新快照

**参数**

| 参数 | 说明 |
|---|---|
| `user_id` | 必填，多用户隔离。纯数字会转成 int 查询 |
| `data_type` | 可选，只看某一类 |

**响应**

```json
{
  "success": true,
  "count": 78,
  "data": [
    {
      "id": 2179,
      "client_id": "...",
      "user_id": 1,
      "username": "...",
      "upload_time": "2026-11-28T12:39:21.572Z",
      "data_type": "stage_position_prices",
      "payload": { "...": "已 JSON.parse 成对象" }
    }
  ]
}
```

**性能约束**

实测 `user_id=1` 有 491 行历史、421 MB payload，返回 78 个类型、约 13 MB（gzip 后 730 KB）。

正确实现是两段式（已应用在云端 `/opt/app-server/routes/data.js`）：

```sql
SELECT id, client_id, user_id, username, upload_time, data_type, payload
FROM (
  SELECT c.id, c.client_id, c.user_id, c.username, c.upload_time, c.data_type, c.payload,
         ROW_NUMBER() OVER (PARTITION BY c.data_type ORDER BY c.upload_time DESC, c.id DESC) AS rn
  FROM client_data c
  INNER JOIN (
    SELECT data_type, MAX(upload_time) AS mt
    FROM client_data
    ${whereClause}          -- 内层用不带别名的条件
    GROUP BY data_type
  ) m ON c.data_type = m.data_type AND c.upload_time = m.mt
  ${outerWhere}             -- 外层条件带 c. 前缀
) t
WHERE t.rn = 1
ORDER BY t.data_type ASC
```

参数要传两遍：`[...params, ...params]`（内外层各一组）。

**错误写法**（旧版源码曾是这个，2026-11-29 核实本机 `E:\工作台源码\app_17afy5etntq` 已更新，但改动此接口前仍要确认）：

```sql
SELECT ... FROM (
  SELECT ..., ROW_NUMBER() OVER (PARTITION BY data_type ORDER BY upload_time DESC, id DESC) rn
  FROM client_data
  WHERE user_id = ?
) t WHERE t.rn = 1
```

MySQL 会把该用户全部历史 payload 读进内存再编号，**实测 42.45 秒**；改写后 **0.45 秒**。

依赖索引：`idx_type_user_id(data_type, user_id, id)`、`idx_user_type_time(user_id, data_type, upload_time, id)`。

---

## GET /api/sync/version — 数据版本号

客户端启动时先问一次，版本未变则跳过整份拉取，减少流量。返回该用户数据的最新时间戳。

---

## GET /api/check-update — 检查客户端更新

**参数**：`platform=windows`、`version_code=当前版本号`

**响应**

```json
{
  "has_update": true,
  "latest_version": "菇事通V0.3.99",
  "version_code": 399,
  "download_url": "https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com/downloads/MushroomTool-V0.3.99.exe",
  "file_size": 107308807,
  "file_hash": "db1f1e58...b775",
  "changelog": "更新说明",
  "is_force_update": false,
  "must_upgrade": false
}
```

无更新时返回 `{ "has_update": false, "current_version": 399 }`。

数据源是 `app_versions` 表，查询条件 `platform=? AND is_published=1 AND version_code > ?` 取 `version_code DESC LIMIT 1`。结果在内存缓存 `CACHE_TTL` 内复用，改完数据库要等缓存过期或重启服务。

详见 `client-update.md`。

---

## POST /mapi/auth/login — 移动版登录

经 Nginx `/mapi/` 反代到 `127.0.0.1:3100/api/auth/login`（注意尾部 `/api/` 会改写路径）。

- 返回 **404** → `/mapi/` 反代没生效，或 `mogu-api` 没起
- 返回 **400** → 反代正常，是参数校验失败
- 返回 **200** → 正常

---

## GET /mapi/health — 移动版健康检查

```json
{ "ok": true, "service": "mogu-mobile-api", "latestProductionDate": "2026-11-27" }
```

`latestProductionDate` 能返回真实业务日期，说明 **Prisma 已连上数据库并查到数据**，不是空壳启动。

**注意**：新部署 `mogu-api` 后先用这个接口验证，比直接测登录更快定位问题——420 说明服务活着，能返回日期说明数据库通。

---

## 认证与限流

`app.js` 里 `/api/` 前挂了鉴权中间件，但白名单包含：

```
/api/check-update
/api/stats/devices
/api/device/*
```

其余接口需要 token。`/api/upload` 和 `/api/data/latest` 需要客户端带认证信息（`API_KEY` / token，视客户端实现）。
