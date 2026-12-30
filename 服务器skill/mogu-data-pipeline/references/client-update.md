# 客户端更新与安装包分发

## 链路演变

| 阶段 | 下载地址 | 103 MB 包耗时 |
|---|---|---|
| 迁移前 | `https://cqjxsc.tailf71302.ts.net/downloads/...`（Tailscale 域名） | 受中继带宽限制，几百 KB/s，**数分钟** |
| 现在 | `https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com/downloads/...` | **1.2 秒（89 MB/s）** |

OSS 与业务服务器完全解耦：既不走组网隧道，也不占服务器磁盘和带宽。

## 存储位置

| 项 | 值 |
|---|---|
| Bucket | `mogu-cq-download` |
| 地域 | `cn-chengdu`（西南1 成都，离重庆最近） |
| ACL | `public-read`（安装包公开可下载） |
| 公网域名 | `https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com` |
| 目录 | `downloads/` |
| 工具 | `D:\tools\ossutil-2.1.2-windows-amd64\ossutil.exe` |
| 凭证 | 本机 `C:\Users\Administrator\.ossutilconfig`（RAM 用户 `mogu-oss`） |

> ⚠️ 这个 Bucket 是**公共读**，只放安装包这类可公开的文件。工资表、身份证照片等敏感数据必须另建私有 Bucket。

## 版本表

```sql
app_versions (
  id, version_code, version_name, platform,
  download_url, file_size, file_hash, changelog,
  min_required_version, is_force_update, is_published,
  created_at, published_at
)
```

| 字段 | 语义 |
|---|---|
| `version_code` | **整数，必须单调递增**。客户端用它比较大小，不看 `version_name` |
| `version_name` | 展示用，如 `菇事通V0.3.99` |
| `download_url` | 完整 URL，客户端直接下载 |
| `file_size` | 字节数，用于进度条和校验 |
| `file_hash` | SHA256，客户端可校验完整性 |
| `min_required_version` | 低于此值的客户端强制升级；`0` 表示不强制 |
| `is_published` | 必须为 `1` 才会被 `check-update` 查到 |

### version_code 编号规则

推荐 `major × 1000000 + minor × 1000 + patch`：

| 版本 | code |
|---|---|
| 0.3.99 | 399（已入库的现行值，与规则兼容） |
| 0.3.100 | 3100 |
| 0.4.0 | 4000 |
| 1.0.0 | 1000000 |

> 历史遗留：`228 → V0.2.6`、`215 → V0.1.999` 编号不规律，且 **0.3.x 系列此前从未入库**，本次才补了第一条。老客户端（code ≤ 228）会直接收到 0.3.99 的更新提示。

## 两条更新链路并存（容易漏掉一条）

客户端更新实际上有**两套独立机制**，改版本时必须同时维护：

| 链路 | 触发场景 | 数据源 |
|---|---|---|
| **网页版「下载客户端」弹窗** | 浏览器打开 `/mogu/`，点右上角下载图标 | `http://<当前域名>/updates/latest.yml` |
| **Electron 客户端自动更新** | 已安装的桌面客户端启动时 | `GET /api/check-update` → `app_versions` 表 |

### 网页弹窗的实现细节

前端代码（`assets/js/index-*.js`）里写死：

```js
const pa = `${window.location.protocol}//${window.location.hostname}/updates`;
const v = await fetch(`${pa}/latest.yml`, { cache: "no-cache" });
// 按行解析 version: / - url: / path: / size: / releaseDate:
// 下载地址 = `${pa}/${fileName}`
```

所以访问 `http://100.71.118.3/mogu/` 时，它会请求 `http://100.71.118.3/updates/latest.yml`，再从 `http://100.71.118.3/updates/<path 里的文件名>` 下载。

**服务器上必须有这个文件**，否则弹窗报「无法获取版本信息（HTTP 404）」。

### 服务器侧配置

`/opt/nginx/html/updates/latest.yml`：

```yaml
version: 0.3.99
files:
  - url: MushroomTool-V0.3.99.exe
    sha512: <base64 的 sha512>
    size: 107308807
path: MushroomTool-V0.3.99.exe
sha512: <base64 的 sha512>
releaseDate: '2026-11-27T14:21:27.046Z'
```

Nginx 把安装包请求 302 到 OSS，避免占服务器磁盘：

```nginx
location ~ ^/updates/(.+\.(exe|blockmap))$ {
    return 302 https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com/downloads/$1;
}
```

`latest.yml` 本身由静态服务提供（文件存在 `/opt/nginx/html/updates/` 即可）。302 之后浏览器**直连 OSS**，下载流量不经过组网隧道。

### 计算 sha512

electron-updater 校验的是 **base64 编码的 sha512**，不是 hex：

```bash
python -c "
import hashlib, base64
h = hashlib.sha512()
with open('菇事通V0.3.99.exe','rb') as f:
    for c in iter(lambda: f.read(1<<20), b''): h.update(c)
print(base64.b64encode(h.digest()).decode())
"
```

### 发布新版本时两个地方都要改

1. 更新 `/opt/nginx/html/updates/latest.yml` 的 `version`、`path`、`sha512`、`size`、`releaseDate`
2. 往 `app_versions` 表插入新记录（见上文 SOP）

只改一处会出现「网页下载到旧版」或「客户端不提示更新」。

## 更新接口逻辑

```js
GET /api/check-update?platform=windows&version_code=228
```

```sql
SELECT ... FROM app_versions
WHERE platform = ? AND is_published = 1 AND version_code > ?
ORDER BY version_code DESC LIMIT 1
```

结果在内存缓存（`CACHE_TTL`）内复用。**改完数据库不会立刻生效**，要么等缓存过期，要么重启 `app-server`。

验证（不用等客户端）：

```bash
curl -s "http://100.71.118.3/api/check-update?platform=windows&version_code=228"
curl -s "http://100.71.118.3/api/check-update?platform=windows&version_code=399"   # 应返回 has_update:false
```

## 发布新版本 SOP

### 1. 上传安装包

**文件名用英文**，避免中文在 URL 里被编码成 `%E8%8F%87...` 导致个别下载器出错。

```bash
cd D:/tools/ossutil-2.1.2-windows-amd64

# 上传 exe 与 blockmap（增量更新需要同名成对）
./ossutil.exe cp "D:/nginx/html/downloads/菇事通V0.3.99.exe" \
  oss://mogu-cq-download/downloads/MushroomTool-V0.3.99.exe

./ossutil.exe cp "D:/nginx/html/downloads/菇事通V0.3.99.exe.blockmap" \
  oss://mogu-cq-download/downloads/MushroomTool-V0.3.99.exe.blockmap
```

### 2. 取校验值

```bash
sha256sum "D:/nginx/html/downloads/菇事通V0.3.99.exe"
stat -c "%s" "D:/nginx/html/downloads/菇事通V0.3.99.exe"
```

### 3. 入库

```sql
INSERT INTO app_versions
(version_code, version_name, platform, download_url, file_size, file_hash,
 changelog, min_required_version, is_force_update, is_published, published_at)
VALUES
(399, '菇事通V0.3.99', 'windows',
 'https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com/downloads/MushroomTool-V0.3.99.exe',
 107308807,
 '<sha256>',
 '更新说明，支持 \n 换行',
 0, 0, 1, NOW());
```

### 4. 验证

```bash
# 接口返回新地址
curl -s "http://100.71.118.3/api/check-update?platform=windows&version_code=228"

# 公网可下载，大小一致
curl -sI "https://mogu-cq-download.oss-cn-chengdu.aliyuncs.com/downloads/MushroomTool-V0.3.99.exe" \
  | grep -iE "HTTP/|content-length"

# 完整下载并校验
curl -s -o /tmp/t.exe "<url>" && sha256sum /tmp/t.exe
```

### 5. 生效

若刚改完数据库且接口还返回旧数据，重启后端清缓存：

```bash
systemctl restart app-server
```

## 回滚版本

把新版本置为未发布即可，不要删记录（客户端可能已经开始下载）：

```sql
UPDATE app_versions SET is_published = 0 WHERE version_code = 399;
```

客户端下次检查就会拿到上一个已发布版本。

## 常见问题

| 现象 | 原因 |
|---|---|
| 客户端一直提示同一个更新 | `version_code` 没有大于客户端当前值，或客户端 code 与预期不符 |
| 已是最新仍提示更新 | 入库的 `version_code` 小于等于客户端实际值，需要调大 |
| 下载 403 | Bucket 被改回私有，或 Block Public Access 被重新打开 |
| 下载到旧文件 | CDN/浏览器缓存；OSS 直连一般无此问题，可加 `?v=时间戳` |
| 中文文件名下载变成乱码 | 上传时改了英文名即可避免；如需保留中文，设置 `Content-Disposition` |

## 安全收尾

上传完成后建议**在 RAM 控制台禁用 `mogu-oss` 的 AccessKey**。以后要传新版本时临时启用，传完再禁用。Secret 一旦出现在聊天记录、日志或截图里，就应当视为已泄露。
