# 小程序会用到的接口契约

基址：`https://<你的备案域名>`（手机端接口统一走 `/mapi/` 前缀，由 Nginx 转发到 `127.0.0.1:3100/api/`）。

## 登录

```
POST /mapi/auth/login
Content-Type: application/json
```

```json
{
  "idCard": "500226199001011234",
  "password": "123456",
  "deviceId": "wx-设备唯一标识",
  "platform": "wechat-miniprogram",
  "deviceModel": "iPhone 15"
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `idCard` | 是 | 18 位身份证号。服务端会自动去空格并转大写（尾号 x → X） |
| `password` | 是 | 6–32 位 |
| `deviceId` | 是 | 设备唯一标识，用于登录态绑定。小程序可用 `wx.getStorageSync('deviceId')` 持久化一个自生成 UUID |
| `platform` | 否 | 传 `wechat-miniprogram` 便于在服务端区分来源 |
| `deviceModel` | 否 | 便于排查问题 |

返回中包含 token 与用户信息，后续请求带在 header（具体字段以实际返回为准，先用 `console.log` 打一次）。

**注册接口**（员工首次开通）：

```
POST /mapi/auth/register
```

```json
{
  "department": "生产部",
  "idCard": "500226199001011234",
  "password": "123456",
  "confirmPassword": "123456",
  "deviceId": "wx-设备唯一标识",
  "platform": "wechat-miniprogram"
}
```

密码需两次一致，长度 6–32；身份证号格式校验 `/^\d{17}[\dX]$/`，尾号小写会被自动转换。

## 健康检查

```
GET /mapi/health
```

```json
{ "ok": true, "service": "mogu-mobile-api", "latestProductionDate": "2026-11-27" }
```

小程序启动时可先打这个接口判断后端是否可用。`latestProductionDate` 能返回业务日期，说明数据库链路也通。

## 数据拉取

```
GET /api/data/latest?user_id=<用户ID>
```

响应体是各数据类型的**最新全量快照**：

```json
{
  "success": true,
  "count": 78,
  "data": [
    { "data_type": "attendance_records", "payload": {...}, "upload_time": "..." }
  ]
}
```

### 体积警告

| 数据类型 | 体积 |
|---|---|
| `attendance_records` 考勤 | 9.7 MB |
| `stage_piecework_records` 计件 | 2.3 MB |
| 其余 76 类 | 0.15 MB |

主账号一次拉全量是 **12.57 MB**。小程序在移动网络下拉这个量级会非常慢，并且消耗用户流量。

**建议**：只请求需要的类型，用 `?data_type=xxx` 单类型查询；或者让后端支持多类型过滤（见 `mogu-data-pipeline` 的 `references/frontend.md`）。

## 数据上传

```
POST /api/upload
```

```json
{
  "client_id": "wx-设备唯一标识",
  "data_type": "attendance_records",
  "payload": { "...": "完整快照" },
  "upload_time": "2026-11-28T12:38:29.838Z",
  "user_id": 1
}
```

**去重机制**：服务端对 `payload` 计算 hash，内容完全相同会返回 `{"duplicate": true}` 而不插入新行。所以「上传成功」不能只看 HTTP 200，要同时看有没有 `duplicate` 字段。

**注意**：这是全量快照上传，不是增量。小程序端如果要写数据，必须先在本地维护完整结构再整体提交，否则会覆盖掉其他字段。

## 常见错误

| 现象 | 原因 |
|---|---|
| HTTP 404 | 路径写错，或 `/mapi/` 反代未生效（`mogu-api` 服务没起） |
| HTTP 400 + 字段校验信息 | 参数不合规（身份证格式、密码长度） |
| `request:fail url not in domain list` | 域名未加入微信后台白名单，或没在开发者工具勾「不校验合法域名」 |
| `request:fail ssl handshake failed` | 证书链不完整（Nginx 需要配置 fullchain，不能只配 cert） |

## 小程序端请求封装建议

```js
const BASE = 'https://api.example.com';

function request(path, options = {}) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: BASE + path,
      method: options.method || 'GET',
      data: options.data,
      header: {
        'Content-Type': 'application/json',
        ...(wx.getStorageSync('token') ? { Authorization: `Bearer ${wx.getStorageSync('token')}` } : {})
      },
      timeout: 30000,
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(res.data);
        else if (res.statusCode === 401) { wx.removeStorageSync('token'); wx.redirectTo({ url: '/pages/login/login' }); }
        else reject(res.data);
      },
      fail: reject
    });
  });
}
```

超时不要设太小——大接口在弱网下要几十秒。
