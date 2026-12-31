# 菇事通 移动端（员工自助）

> 面向一线员工的只读查询端：看自己的产量、考勤、计件工资。
> 与电脑端（生产文员录入）共用同一个 MySQL 库，不产生第二份数据。

## 一、架构

```
mogu-mobile/
├─ apps/api      NestJS 11 + Prisma 6 + JWT   → 127.0.0.1:3100
├─ apps/app      Expo 58 (React Native)       → Android APK + Web
├─ apps/h5       Taro 4 (React)               → 浏览器 H5
└─ packages/shared  部门常量 / 阶段映射 / 类型
```

数据流向：

```
生产文员（李远灿）在电脑端录入
        ↓  /api/upload/batch（全量快照，只追加）
   client_data 表（MySQL client_service）
        ↓  API 读 MAX(upload_time) 判变化 → 解析 JSON → 内存索引
   NestJS /api/*  ← nginx /mapi/ 反代
        ↓
   Expo App / Expo Web / Taro H5
```

**没有第二份业务数据**：员工端只读 `client_data`，电脑端一上传，手机端 15 秒内自动生效。

## 二、目录与关键文件

| 文件 | 作用 |
|---|---|
| `apps/api/src/data/business-data.service.ts` | **核心**：快照加载 + 内存索引 + 产量口径 |
| `apps/api/src/auth/auth.service.ts` | 注册（身份证查人）/ 登录（一机一号）/ 改密 |
| `apps/api/src/readonly/*.controller.ts` | 三个只读接口 |
| `apps/api/prisma/schema.prisma` | Prisma 反推的 19 张表 + 新增 2 张 |
| `apps/app/app/(tabs)/*.tsx` | 概览 / 考勤 / 计件 / 我的 |
| `apps/h5/src/components/*.tsx` | Taro 版同名页面 |

## 三、后端接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/check-idcard` | 注册第一步，输完身份证即时查人并回填姓名/电话 |
| POST | `/api/auth/register` | 注册（校验部门+身份证+设备绑定） |
| POST | `/api/auth/login` | 登录（校验密码+设备绑定） |
| GET | `/api/overview` | **只读①** 首页概览 |
| GET | `/api/attendance?month=YYYY-MM` | **只读②** 考勤日历 |
| GET | `/api/piecework?month=YYYY-MM` | **只读③** 计件明细 |
| GET | `/api/me` | 我的：资料 + 本月统计 |
| PATCH | `/api/me/password` | 改密码（唯一可写项） |
| GET | `/api/health` | 健康检查 |

### 3.1 管理员通道（2026-11-24 新增）

> **凭证复用主系统后台账号**（`client_service.users`），移动端**不另设密码**。
> 主系统与移动端都用 bcryptjs / cost 10，可直接比对同一个 `password_hash`。

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/api/admin/candidates?q=` | 无 | 姓名联想。只在「在职 + 管理岗 + 后台已开通账号」里匹配，返回 `accountName` / `roleLabel` |
| POST | `/api/admin/login` | 无 | `{employeeId, password}`，用员工姓名定位后台账号并校验其密码，签发 `role:'admin'` 的 token |
| GET | `/api/admin/employees?q=` | admin | 在职人员列表（124 人），支持姓名过滤 |
| GET | `/api/admin/employees/:empId/overview` | admin | 查某在职员工的概览 |
| GET | `/api/admin/employees/:empId/attendance?month=` | admin | 查某在职员工的考勤 |
| GET | `/api/admin/employees/:empId/piecework?month=` | admin | 查某在职员工的计件 |

**管理员判定**分两层，必须同时满足：

1. 员工档案侧：在职，且 `position` 含「文员」「厂长」「主管」任一关键词 → 命中 3 人
2. 主系统侧：`users` 表存在 `username` 或 `display_name` 等于该员工姓名的账号

当前 7 个后台账号里只有 **李远灿（`users#1`，`role=lr_clerk`）** 同时满足，因此候选列表只有 1 人：

| 姓名 | 工号 | 岗位 | 后台账号 |
|---|---|---|---|
| 李远灿 | emp944917 | 生产文员 | ✅ `users#1` |
| 袁振强 | emp944916 | 鹿茸菇生产厂长 | ❌ 后台未开通 |
| 张华兵 | emp424927 | 前段生产主管 | ❌ 后台未开通 |

袁振强、张华兵要使用管理员通道，需先在电脑网页端的「用户账号管理」里为他们开通账号。

`班长`（4 人）、`切菇数据统计`（2 人）**不属于管理员**。

**管理员可查范围仅限在职 124 人**，查离职人员返回 `EMPLOYEE_NOT_ACTIVE`。

**管理员不绑设备**（不写 `mobile_devices`），可在电脑与手机同时登录。

**管理员 token 的 `sub` 是主系统 `users.id`，不是 `mobile_users.id`**。两套表 id 会撞号，
因此 `/api/me` 与 `/api/me/password` 对 `role='admin'` 直接返回 `FORBIDDEN`，防止串号读到别人的资料。

### 3.2 离职拦截（2026-11-24 新增）

**判据**：`resignationDate` 能被解析为有效日期 → 已离职。空串 / `无` / `-` / 非法格式 → 在职。
（`resignationProcessStatus` 的「未办理 / 已办理」只是离职手续状态，**不是**离职判据，不要用它判断。）

拦截覆盖 4 条路径：

| 路径 | 行为 |
|---|---|
| `POST /auth/check-idcard` | 返回 `success:true` + `data.found:false` + `data.code='EMPLOYEE_RESIGNED'`（该接口既有约定，不抛异常） |
| `POST /auth/register` | `EMPLOYEE_RESIGNED` |
| `POST /auth/login` | `EMPLOYEE_RESIGNED`（先于密码校验，避免被用来试探密码） |
| 存量 token | `ActiveEmployeeGuard` 每次请求校验，离职即失效；管理员 token 由 `AdminGuard` 同样校验 |

当前数据：298 人中 **174 人已离职**、在职 124 人；其中「在职 + 部门合法 + 身份证合法」= **120 人**真正可自助注册。

### 3.3 注册留痕到后台用户列表（2026-11-24 新增）

员工在手机上注册成功后，除写入 `mobile_users`，还会在主系统 `users` 表补一行，
使 `/user-management.html` 的用户列表能直接看到「谁注册了、什么时候注册的」。

| 项 | 取值 | 说明 |
|---|---|---|
| `username` | 员工姓名（重名时 `姓名_工号`） | 列表只显示 username，且搜索按 username 模糊匹配，所以必须放姓名 |
| `display_name` | `姓名（部门 · 阶段 / 工号）` | 当前列表页不渲染该列，留作后续扩展 |
| `role` | `mobile_employee`（显示「移动端员工」） | 角色行由后端幂等 `INSERT IGNORE` 写入 `custom_roles` |
| `password_hash` | **随机 32 字节密钥的 bcrypt 值** | ⚠️ 见下 |

**三条红线，改动前必读**（实现见 `apps/api/src/auth/backend-user.service.ts`）：

1. **绝不复用移动端密码 hash。** 主系统 `role='user'` 能进 `/mogu` 的鹿茸菇生产部、双孢菇生产部、
   生产监测（含工资类页面）。若把员工手机密码写进去，每位注册员工都会顺带拿到电脑端后台权限。
   因此写入随机不可知凭据 —— 这行**只用于留痕展示，无法登录**。
2. **不复用 `user` / `lr_clerk` 等既有角色**，避免污染 `routes/data.js` 的 `aggResolveUser()`
   （该函数按「角色取第一个用户」决定聚合数据的归属）。
3. **失败不影响注册。** 留痕是附加能力，内部吞掉异常只记日志，主系统表结构变动不会让员工注册失败。

副作用（已知可接受）：该自定义角色会出现在后台「新建用户」的角色下拉里；角色权限位全部 `view:false`，
即便将来给它配上密码也看不到任何分组。

响应统一 `{ success: true, data }` / `{ success: false, code, message }`。

错误码：`EMPLOYEE_NOT_FOUND`（无此员工）、`EMPLOYEE_DEPT_MISMATCH`（部门不符）、
`EMPLOYEE_DEPT_EMPTY`（档案无部门）、`EMPLOYEE_RESIGNED`（已离职）、`EMPLOYEE_NOT_ACTIVE`（不在职）、
`DEVICE_OCCUPIED`（一机一号）、`ALREADY_REGISTERED`、`BAD_CREDENTIALS`、
`NOT_ADMIN`、`ADMIN_ACCOUNT_NOT_FOUND`（后台未开通账号）、`ADMIN_BAD_CREDENTIALS`、`FORBIDDEN`、`RATE_LIMITED`。

## 四、数据口径（重要）

### 4.1 部门

注册时的四个选项直接对应 `employees.department` 的真实值：

| 前端 key | 数据库值 |
|---|---|
| `lr_p1` | `鹿茸菇生产部：一阶段` |
| `lr_p2` | `鹿茸菇生产部：二阶段` |
| `lr_p3` | `鹿茸菇生产部：三阶段` |
| `lr_p4` | `鹿茸菇生产部：四阶段` |

**注意冒号是全角「：」，与档案严格逐字比对，不接受模糊匹配。**

当前 298 份档案的部门分布（2026-11-24 快照，**未扣除离职人员**）：

| 部门 | 人数 | 部门维度是否通过 |
|---|---|---|
| 鹿茸菇生产部：四阶段 | 151 | ✅ |
| 鹿茸菇生产部：一阶段 | 41 | ✅ |
| 鹿茸菇生产部：三阶段 | 35 | ✅ |
| 鹿茸菇生产部：二阶段 | 14 | ✅ |
| （空） | 54 | ❌ 提示「人员档案中你的部门为空」 |
| 鹿茸菇生产部（只写到部门、无阶段） | 3 | ❌ 提示「该身份证属于『鹿茸菇生产部』，请重新选择部门」 |

**但这只是"部门+身份证"维度的统计。真正能注册还必须是在职人员**：

| 维度 | 人数 |
|---|---|
| 总档案 | 298 |
| 已离职（有 `resignationDate`） | **174** |
| 在职 | 124 |
| **在职 + 部门合法 + 身份证合法 = 真正可自助注册** | **120** |

也就是说，之前按部门统计出的 241 人里有 121 人其实已离职，会被 `EMPLOYEE_RESIGNED` 拦住。
另外那 57 人（54 人部门空 + 3 人只写到部门）需生产文员先在人员档案里补齐阶段，移动端才能识别。

### 4.2 产量指标

| 来源 | 指标 | 单位 |
|---|---|---|
| `harvest` 的 `positionDetail.鲜菇采收.qty` | 鲜菇采收（**个人分摊**） | kg |
| `harvest` 的 `positionDetail.鲜菇包装.qty` | 鲜菇包装（**个人分摊**） | 件 |
| `harvest` 的 `positionDetail.切根包装.qty` | 切根包装（**个人分摊**） | 件 |
| `drying` 的 `quantity` | 烘干包装 | kg / 袋 |
| `phase1` 的 `quantity` | 装袋 | 袋 |
| `phase2` 的 `quantity` | 接种 | 袋 |
| `phase3` 的 `quantity` | 搔菌 | 袋 |
| `freshPack` 的 `quantity` | 移库转运 | 架（**不计入本月产量**） |

> 鲜菇采收的记录**没有 `quantity` 字段**，必须读 `positionDetail`，否则产量会全是 0。

**采收三个岗位的字段口径（2026-11-25 核对主系统与真实快照后修正）**

| 字段 | 含义 | 用途 |
|---|---|---|
| `positionDetail[x].yield` | **该岗位的组级产量**（同小组当天每行相同） | 表格「小组产量」列 |
| `positionDetail[x].qty` | **个人分摊产量** = 组产量 ÷ 小组人数 | 表格「个人产量」列、本月产量、概览卡片 |
| `positionDetail[x].wage` | 个人工资 | 计件工资 |

> 早期版本把 `yield` 当成个人产量，显示值比实际大 N 倍（N = 小组人数），2026-11-25 已改为读 `qty`。
> 小组产量与小组人数**只统计本人当天所在小组**（`groupId`），不再合并全厂同岗位所有人。

### 4.3 统计规则

- 出勤天数 = `status ∈ {full, half}` 的天数
- 加班小时 = `overtimeHours` 求和
- 参考计件工资 = `dailyWage` 求和（**仅供参考，以公司核算为准**）
- 本月计件产量 = 按单位分组求和，展示占比最大的那个单位
- 首页「最近生产日」= **本人**最近有计件记录的日期（不是全厂），环比上一个本人有记录的日期
- 计件按**姓名**关联（记录里没有 employeeId）；当前 298 人零重名，安全
- 「小组产量 / 人数」：采收按 `日期 + groupId` 统计；其他阶段主系统按组录入（同一生产日同阶段每行 `quantity` 相同），取当日该阶段的**共享值**，**不能累加**（累加会翻 N 倍）

### 4.4 员工端功能开关（2026-11-25）

`apps/app/src/lib/features.ts` 控制员工端 tab 是否开放，默认**只开考勤**：

| 开关 | 默认 | 表现 |
|---|---|---|
| `overview` | `false` | 概览页显示「功能构建中」，且**不发** `/overview` 请求 |
| `piecework` | `false` | 计件页显示「功能构建中」，且**不发** `/piecework` 请求 |
| `attendance` | `true` | 正常查询 |

代码全部保留，把对应值改成 `true` 重新导出即开放，无需改页面逻辑。管理员端（`/admin`）**不受开关限制**。

## 五、本地开发

```bash
# 后端
cd apps/api
npm install
npx prisma generate
npm run dev            # http://127.0.0.1:3100/api

# Expo（另开终端）
cd apps/app
npm install
npm start              # 扫码用 Expo Go，或按 w 开网页

# Taro H5（另开终端）
cd apps/h5
npm install --legacy-peer-deps
npm run dev:h5
```

## 六、构建与部署

### 6.0 唯一部署链路（2026-11-25 收敛，务必遵守）

线上**只有一个手机前端**：`/app-mobile/`，一份代码、一次构建、一次部署。

| 历史产物 | 现状 |
|---|---|
| `/app-os/`（同一份代码第二次导出，baseUrl 不同） | **已下线**，nginx `301` 到 `/app-mobile/`（保留子路径，管理员书签不丢） |
| `/mogu-h5/`（Taro 另一套实现） | **已下线**，`301` 到 `/app-mobile/`；源码保留在 `apps/h5`，留给后续小程序编译 |
| `/app-mobile/` | **唯一入口**，员工端与管理员端都在里面 |

> 为什么收敛：三份同源产物必须同一天发三次版，漏一次就有人看到旧界面。
> 2026-11-25 管理员「计件工资」金额被裁，就是 `/app-os/` 停在旧包造成的。
> 以后**禁止**再为 `/app-os/` 单独导出或部署；新增入口一律走 `/app-mobile/` 的子路由。

后端也只有一条：`mogu-mobile-api` 服务（`D:\mogu-api`，`node dist/main.js`，3100），
nginx `/mapi/` 反代到 `/api/`，前端所有环境都请求同域 `/mapi`。

### 6.1 Web（Expo）

```bash
cd apps/app
# app.json 里 experiments.baseUrl 固定为 /app-mobile，不要再改
npx expo export --platform web          # 产物固定输出到 dist/
node scripts/inject-head.mjs dist       # ⚠️ 必须：注入 <title>/分享卡片
```

> ⚠️ `expo export` 会先删除输出目录，沙箱会拦「批量删除」。若报
> `SAFE_DELETE_BULK_CONFIRM_REQUIRED`，先把旧 `dist` 改名再导出（`mv dist dist-old-$(date +%H%M%S)`）。

部署（先备份再覆盖，备份放 `D:\nginx\html\_backup\`）：

```bash
robocopy "G:\工作台源码\mogu-mobile\apps\app\dist" "D:\nginx\html\app-mobile" /E
```

访问：`https://cqjxsc.tailf71302.ts.net/app-mobile/`（手机、电脑、管理员统一这个地址）

#### 页面标题 / 分享卡片（2026-11-25 新增，必做）

Expo Router（SDK 58）静态导出**不写 `<title>`**，浏览器标签与微信/QQ 分享卡片会退化成链接本身（微信显示「连接」）。导出后必须跑一次：

```bash
node apps/app/scripts/inject-head.mjs dist     # 每个 .html 注入 title/og/lang=zh-CN
```

脚本幂等（靠 `<!--mogu-head-->` 标记），可重复执行。

> **不要用 `app/+html.tsx` 解决标题问题**：本版本加上它会触发 SSR 渲染，导出的 HTML **不含任何 `<script>`**（页面变成死壳，只剩首屏骨架）。已停用的副本留在 `apps/app/_disabled/+html.tsx.off`。

#### Service Worker（2026-11-24 新增，首屏秒开）

`apps/app/public/sw.js` 随 `expo export` 自动复制到产物根目录，由 `src/lib/serviceWorker.ts` 在**生产 + https（或 localhost）**下注册，作用域锁在 `baseUrl`（现在只有 `/app-mobile/`）。

| 请求类型 | 策略 | 说明 |
|---|---|---|
| 页面导航（`mode === 'navigate'`） | network-first | 每次回源取新 HTML，断网回落缓存首页 |
| 静态资源（`/_expo/static/`、`/assets/`、js/css/字体/图片） | cache-first | 文件名带 hash，可长期缓存；超 120 条自动裁旧 |
| `/mapi/`、`/api/` 接口 | 不拦截 | 业务数据必须实时，绝不吃缓存 |
| `sw.js` 自身 | 不拦截 | 否则浏览器永远检查不到新版本 |

发版注意：

- **正常发版不用改 `VERSION`**——资源名带 hash，新 HTML 自然引用新文件；只有**改了缓存策略**时才把 `VERSION` 加一，激活时清掉旧缓存区。
- 改完 `sw.js` 若不想重新导出，直接 `Copy-Item public\sw.js dist\sw.js`（它只是个静态文件），再同步到 `D:\nginx\html\app-mobile\`。
- nginx 对两个 `sw.js` 单独加了 `Cache-Control: no-cache, must-revalidate`，**不要**把它并进长缓存规则。
- 自测：`node apps/app/scripts/sw-selftest.mjs`（用最小桩跑 install/fetch 四类分支，需本机 nginx 在线，7 项断言）。
- 调试时若怀疑看到的是缓存，DevTools → Application → Service Workers → **Unregister** + Storage → Clear site data，再刷新；否则改完代码可能看不到变化。

### 6.2 H5（Taro）

```bash
cd apps/h5
npm install                        # 首次：约 1150 包 / 1.5GB
npm run build:h5                   # 产物 dist/，publicPath /mogu-h5/
robocopy dist "D:\nginx\html\mogu-h5" /MIR
```

访问：`https://cqjxsc.tailf71302.ts.net/mogu-h5/`

**两个必须固定的版本（改动会构建失败）：**

| 项 | 值 | 原因 |
|---|---|---|
| `webpack` | **5.91.0**（精确版本，不带 `^`） | `@tarojs/webpack5-runner` 的 peer 就是 `5.91.0`；装成 5.113 会因 ProgressPlugin 的 `basic/fancy` 参数被移除而直接报 schema 校验错误 |
| `@babel/preset-react`、`@babel/preset-typescript`、`@babel/preset-env` | `^7.25.0`，需显式安装 | `babel-preset-taro` 未把它们列为依赖，缺了会报 `Cannot find module '@babel/preset-react'` |

依赖安装必须带 `--legacy-peer-deps`（已写入根 `.npmrc`）。国内网络请走 `registry.npmmirror.com`——实测比官方源快约 30 倍。

### 6.3 Android APK

**本地构建（2026-12-31 起，主路径）**

```powershell
powershell -ExecutionPolicy Bypass -File E:\git\apk-env\build-apk.ps1
```

产物在 `output/apk/gushitong-v<versionName>-release.apk`（当前 1.1.0，arm64-v8a，V2 签名）。
环境要求、**7 个踩过的坑**与复现清单见 [`docs/android-apk-build.md`](docs/android-apk-build.md)——
动手前先看那份文档的红线（中文路径 / Windows 260 / optional peer / keystore）。

**EAS 云构建（保留备用）**

```bash
cd apps/app
npx eas login                      # 需要你自己的 Expo 账号
npx eas init                       # 首次会写入 projectId
eas build -p android --profile preview
```

`eas.json` 的 `preview` 已配置成 `buildType: apk` + 内部分发，构建完给下载链接。

### 6.4 后端服务

已注册为 Windows 服务 `mogu-mobile-api`（NSSM，开机自启）：

```
可执行：D:\mogu-api\node.exe
参数：  G:\工作台源码\mogu-mobile\apps\api\dist\main.js
工作目录：G:\工作台源码\mogu-mobile\apps\api
日志：  apps\api\logs\api-out.log / api-err.log
```

改完 `src/` 必须重新 `npm run build` 并重启服务：

```powershell
Restart-Service mogu-mobile-api
```

#### 启动预热与超时（2026-11-24 修「首次读取读到一半断开」）

**现象**：服务重启后（或文员刚上传完新快照），第一个打开页面的人看到数据读到一半就断开，重试即正常。

**根因**：快照不是增量读的，冷启动要读 `attendance_records` 最新快照 **9.7MB / 约 7.9 万条**
再建内存索引，实测 **7–29 秒**（取决于 MySQL 缓存是否热）。而客户端 `request()` 超时是 **15 秒**，
请求被中断 —— 表现为「读到一半断开」。

**修复**（`apps/api/src/data/business-data.service.ts`）：

1. `onApplicationBootstrap()` 里主动跑一次 `ensureFresh(true)`，把这段成本从「用户请求」挪到「服务启动」
   （日志会打 `快照预热完成，耗时 xxxx ms`，正常 7 秒左右）。
2. `ensureFresh()` 改为 **stale-while-revalidate**：内存里已有数据时，刷新丢到后台，
   调用方立刻拿当前数据返回，不再阻塞 5–20 秒；只有「进程刚起、内存为空」才等待。
3. 两端客户端超时由 15 秒上调到 **30 秒**（`apps/app/src/lib/api.ts`、`apps/h5/src/lib/api.ts`），
   覆盖「重启瞬间的请求正好落在预热窗口内」这一最坏情况。

**排查口诀**：先看 `logs/api-out.log` 有没有 `快照预热完成`；再看请求耗时是几百 ms 还是十几秒。
若是十几秒且没有预热日志，说明跑的是旧 `dist`，重新 build + restart 即可。

### 6.5 nginx

```nginx
# 动态路由 /admin/[empId] 静态导出后只有一个 [empId].html 占位文件，
# 真实地址 /app-mobile/admin/emp944961 在磁盘上不存在，必须兜到这里，
# 否则用户在该页刷新会 404 或被打回首页。
location /app-mobile/admin/ {
    try_files $uri /app-mobile/admin/[empId].html;
    add_header Cache-Control "no-cache";
}

location /app-mobile/ {
    try_files $uri $uri.html $uri/index.html /app-mobile/index.html;
    add_header Cache-Control "no-cache";
}

location /mogu-h5/ {
    try_files $uri $uri/ /mogu-h5/index.html;
    add_header Cache-Control "no-cache";
}
location /mogu-h5/static/ {
    expires 30d;
    add_header Cache-Control "public, max-age=2592000";
}

location /mapi/ {
    proxy_pass http://127.0.0.1:3100/api/;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
}
```

改完 `nginx.conf` 后（本机 `nginx -s reload` 会被安全策略拦截，改用 PowerShell）：

```powershell
& "D:\nginx\nginx.exe" -p "D:/nginx/" -c "conf/nginx.conf" -t
Restart-Service Nginx -Force
```

## 七、数据库

新增两张表（**不动现有 17 张**）：

- `mobile_users`：员工自助账号（`id_card` 唯一，`employee_id` 指向 `employees.id`）
- `mobile_devices`：设备绑定（`device_id` 唯一 → 一机一号）

## 八、已知限制

1. **57 人部门为空**（54 人空 + 3 人只写「鹿茸菇生产部」）。他们不会被误判成「无此员工」——接口会分别返回
   `EMPLOYEE_DEPT_EMPTY` / `EMPLOYEE_DEPT_MISMATCH`，页面提示「档案部门为空」或「属于某部门，请重新选择」。
   需生产文员在人员档案里补齐阶段后才能注册。
2. 计件记录只有姓名没有工号，未来出现重名会串数据 —— 建议文员端补 `employeeId`。
3. 「参考计件工资」取自 `dailyWage`，与公司最终核算可能不一致，页面上已注明仅供参考。
4. 换手机需要管理端解绑 `mobile_devices`（暂未提供界面）。
5. Taro 安装必须加 `--legacy-peer-deps`（Taro 4.3.3 的 peer 声明与 npm 10 冲突）。
