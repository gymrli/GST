# 域名与备案操作清单

小程序的正式发布绕不开这一步。这份清单按执行顺序列，每步都标了实际会遇到的问题。

## 一、备案前置条件（重庆口径）

| 项 | 要求 |
|---|---|
| 主体 | **必须是个体工商户或企业**。个人备案只能做「个人内容分享」，不能做企业/生产管理类系统 |
| 执照时长 | 重庆要求营业执照**注册满 3 个月**才受理 |
| 公章 | 单位备案必须有公章，个体户无公章不受理 |
| 服务器 | 必须在中国大陆境内。阿里云 ECS 需**包年包月**，按量付费实例不支持备案 |
| 域名 | 后缀在工信部批复名单内（`.com` `.cn` `.net` 可以，`.io` `.app` `.dev` 不行），实名认证主体与备案主体一致，剩余有效期 > 30 天 |

> 阿里云 300 元试用额度那台机器是**按量付费**，不能用它备案。要备案得单独买包年包月的实例（或把现有实例转成包月）。

## 二、备案流程

```
1. 办执照（渝快办线上，1–3 天）
   经营范围建议含：软件开发、信息技术服务、农业技术服务
2. 刻公章（3–7 天）
3. 等执照满 3 个月
4. 阿里云/腾讯云提交备案
   - 主体信息、网站信息、负责人核验（人脸识别）
   - 网站名称不能含「平台、系统、管理」等敏感词，写「XX生产管理」通常被打回
     → 建议用企业简称，如「重庆XX农业」
5. 接入商初审（1–3 工作日）
6. 管局审核（法定 20 工作日，实际 7–20 天）
7. 备案通过 → 网站底部挂备案号并链接工信部
8. 30 日内做公安联网备案
```

## 三、HTTPS 证书

用免费 Let's Encrypt 即可，**但必须是完整证书链**，否则微信会报 `ssl handshake failed`。

```bash
# 用 certbot 申请（Nginx 插件会自动改写配置）
apt install -y certbot python3-certbot-nginx
certbot --nginx -d api.example.com --non-interactive --agree-tos -m you@example.com
```

关键点：Nginx 里的 `ssl_certificate` 要指向 **fullchain.pem**，不是 `cert.pem`：

```nginx
ssl_certificate     /etc/letsencrypt/live/api.example.com/fullchain.pem;
ssl_certificate_key /etc/letsencrypt/live/api.example.com/privkey.pem;
```

只配 `cert.pem` 会在浏览器里正常，但在小程序里握手失败——这是最容易踩的坑。

自动续期：

```bash
systemctl list-timers | grep certbot    # certbot 会装一个 systemd timer
certbot renew --dry-run                 # 演练一次
```

## 四、公网 Nginx 配置（新增 server 块）

现有配置只监听 `10.8.0.1:80`（组网内）。要让公网访问，**新增一个独立的 server 块**，不要改动现有的：

```nginx
server {
    listen 443 ssl http2;
    server_name api.example.com;

    ssl_certificate     /etc/letsencrypt/live/api.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.example.com/privkey.pem;

    client_max_body_size 500m;

    # 只开放小程序需要的接口，静态页面继续走组网
    location /mapi/ {
        proxy_pass http://127.0.0.1:3100/api/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    location / { return 404; }   # 公网不开静态页面，只给接口
}
```

对应安全组放行：`443/tcp` 来源 `0.0.0.0/0`。

> 一旦开 443 对公网提供 Web 服务，就属于「互联网信息服务」，必须备案。这也是为什么之前一直把 Nginx 绑在 `10.8.0.1` 上。

## 五、微信后台配置

微信公众平台 → 开发 → 开发管理 → 开发设置 → 服务器域名：

| 类型 | 填什么 |
|---|---|
| request 合法域名 | `https://api.example.com` |
| uploadFile 合法域名 | 同上（如果传图片） |
| downloadFile 合法域名 | 同上 |

规则：

- **不能带端口**，微信只认 443
- 每月只能修改 5 次，改之前想清楚
- 域名必须已备案，否则配置不进去

## 六、常见驳回原因

| 驳回理由 | 原因与处理 |
|---|---|
| 网站名称不符合要求 | 含「平台/系统/管理/在线/社区」等词。换成企业简称 |
| 主体信息与证件不一致 | 执照地址、法人姓名要与证件完全一致（含括号全半角） |
| 网站服务内容不符 | 选了「个人博客」但内容是企业系统。必须选对应类别 |
| 域名未实名或主体不符 | 域名持有者必须与备案主体一致 |
| 服务器不在境内 | 用了香港/海外节点 |
| 前置审批缺失 | 涉及新闻、出版、教育、医疗、药品、文化、金融、宗教需先取得主管部门批文 |

## 七、时间线参考

| 阶段 | 耗时 |
|---|---|
| 办执照 | 1–3 天 |
| 刻章 | 3–7 天 |
| 等满 3 个月 | 90 天 |
| 备案提交 + 管局 | 7–20 工作日 |
| **合计（从现在没执照算起）** | **约 4 个月** |

如果已经有执照且满 3 个月，可以直接从备案提交开始，**2–3 周**就能下来。

## 八、替代方案（不备案的情况下小程序能做什么）

| 方案 | 能上正式版 | 说明 |
|---|---|---|
| 开发者工具 + 内网地址 | 否 | 只在本机调试 |
| 体验版 + 15 个体验成员 | 否 | 可给内部人试用，不能发布 |
| 微信云开发 | 是 | 绕开备案，但数据与现有 MySQL 割裂 |
| 备案域名 + 公网 HTTPS | 是 | 唯一能复用现有后端的方式 |
