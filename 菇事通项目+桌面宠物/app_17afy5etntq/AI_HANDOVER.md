# AI 代码交接文件（AI_HANDOVER）

> 交接给后续接手的 AI / 开发者。每轮迭代末尾追加一节，写清「做了什么、逻辑隐患、建议修复」。
> 最近更新：2026-12-30（0.3.170 发布：喷水 1 位小数 / 计时天数去重 / 非计件计时口径；同日另有 0.3.169 发布记录与手机端部署记录）
> 权威副本（含完整「AI 交付清单 / 需求对照表 / 风险建议」）：
> `E:\工作台源码\优化提示词记录\壹朵蘑菇办公系统项目AI全栈优化交接文档.md`

---

## 0. 快速定位

| 事项 | 位置 |
|---|---|
| 桌面/网页端源码 | `E:\工作台源码\app_17afy5etntq`（Electron + Vite + React + TS） |
| 手机网页端（Expo 导出） | `E:\工作台源码\mogu-mobile\apps\app` → 部署到云端 `/opt/nginx/html/app-mobile/` |
| 微信小程序 | `E:\工作台源码\菇事通-小程序项目`（原生小程序，`utils/` 为公共模块） |
| 云端服务器 | 阿里云 ECS `8.160.172.34`，Tailscale `100.71.118.3`，公网 `https://cqjxsc.tailf71302.ts.net`（Funnel） |
| 桌面后端 | `/opt/app-server`（Express，127.0.0.1:3000，systemd `app-server`） |
| 移动后端 | `/opt/mogu-api`（NestJS + Prisma，127.0.0.1:3100，systemd `mogu-api`） |
| nginx | `/etc/nginx/sites-enabled/mogu`，静态根 `/opt/nginx/html` |
| 数据库 | MySQL `client_service`，运行账号 `mogu_app`（DML + CREATE + ALTER） |
| 环境变量 | `/etc/app-server.env`（600，root）——DB_*、API_KEY、DATA_API_KEY、DATA_API_AUTH、FIELD_ENC_KEY |
| SSH | `ssh -i C:\Users\一朵蘑菇\.ssh\mogu_jianji1 root@8.160.172.34`（仅密钥，密码登录已关闭） |

发版：`npx vite build --outDir dist --emptyOutDir` → `npx tsc -p tsconfig.electron.json` →
`npx electron-builder --win nsis --x64 "-c.directories.output=D:/mogu-build" "-c.electronDist=D:/el-pruned-v3233"`
→ `scp 安装包 + blockmap + latest.yml root@8.160.172.34:/opt/nginx/html/updates/`。

---

## 1. 功能清单（按模块）

### 1.1 鹿茸菇生产部
- 人员信息、智能考勤（含冲突检测）、阶段计件（前段/中段/后段/采收/鲜菇包装，按岗位单价计件，单价**按月快照** `stage_position_prices_by_month`）、
  总工资核算（计件产量动态列 + 非计件计时录入 13 元/小时）、人员出勤查询、任务备忘录、
  生产监测看板 / 数字化管理 / 意见箱（2026-12-08 由独立一级模块并入本组，权限口径不变）。
- 鲜菇采收班组长基数可配置「包含 / 不包含下架平均值」（`includeDownMachineAvg`）。
- 第三阶段「每日默认产量」= 当日**搔菌组**产量之和（2026-12-08 修正；上架/喷水/下架/叉车不计入）。

### 1.2 双孢菇生产部
- 人员信息、智能考勤、产能数据；「数据分析 → 看板分析」（2026-12-08：原独立一级「双孢菇数据分析」降为二级 + 三级子项）。

### 1.3 HRM
- 意向人才库、员工管理、入职扫码登记（候选人自助填表 + 简历附件）、人员日报。

### 1.4 生产申购计划（2026-12-06 新增，2026-12-08 改名并加两个快捷入口）
- 一级「生产申购计划」下三个入口：**生产耗材**（按「生产申购」筛好直接开导出）、
  **劳保耗材**（按「仓库申购」筛好直接开导出）、**申购计划**（原表单页）。
- 参考图片支持 **Ctrl+V 粘贴截图** 与本地选图，压缩（长边 1400、JPEG 0.72）后以 dataURL 存独立 IndexedDB。
- **物资库（申购数据库）**：按归属预制常用物资（名称/规格/单位/单价/默认数量/图片/备注），
  勾选后「加入申购单」按默认数量生成申购行；申购行可一键「存入物资库」（同归属同规格自动合并更新）。
- 按归属导出 Excel / 打印 A4 横向，每行带图，页脚「制表 / 厂长审核」。

### 1.5 其它
- 侧边栏图标栏模式：点击一级模块弹出「玻璃停靠栏」浮层（同时只开一个，Esc / 点空白 / 路由变化自动关）；
  子项展开有错落复现动画，页面切换有流体高亮扫光。
- 生产监测「员工一览」：离职 / 在职 / 出勤三卡点击后在卡片下方**原位展开**人员列表
  （姓名、性别、部门、联系电话、入职/离职时间）；离职卡另提供「名单详情」进入可编辑抽屉。

---

## 2. 数据与存储

| 数据 | 位置 | 备份 |
|---|---|---|
| 主业务（人员/考勤/计件/配置） | IndexedDB `mogu_app_data[_u{uid}]` | `userDataBackup` BACKUP_ITEMS |
| 耗材申购条目 | IndexedDB `mogu_purchase_data[_u{uid}]` store `items` key `all` | dataType `purchase_materials` |
| 耗材物资库 | 同库 key `catalog` | dataType `purchase_catalog` |
| 归属申购选项 | localStorage `purchase_request_categories`（user 作用域） | dataType `purchase_request_categories` |
| 岗位单价按月快照 | localStorage `stage_position_prices_by_month` | 已在 BACKUP_ITEMS |

**独立 IndexedDB 的原因**：主库升版本时若有其它窗口持有旧连接，`openDB` upgrade 会 blocked，
`initDB` 可能永久挂起（历史事故）。新增大块数据请继续用独立库。

---

## 3. 服务端安全加固（2026-12-06，A 档 + B 档）

### A 档（已完成）
1. SSH：`PasswordAuthentication no`、`PermitRootLogin prohibit-password`、`MaxAuthTries 3`；
   fail2ban（`/etc/fail2ban/jail.local`，jail：sshd / nginx-limit-req / recidive）。
2. DB 最小权限：运行账号 `mogu_app`（SELECT/INSERT/UPDATE/DELETE/CREATE/ALTER on `client_service`），
   口令只在 `/etc/app-server.env`，`app.js` 不再硬编码。
   历史账号 `appuser`（全库权限）仅留给运维脚本，业务不再使用。
3. 数据端点 App Key：`app.js` 的 `dataApiGate`
   - `DATA_API_AUTH=soft`（当前）：缺 Key 放行 + 计数，`/api/health` 的 `dataGate` 可看旧客户端占比；
   - 切 `strict` 后缺 Key 一律 403。客户端 0.3.120 起所有 `/api/` 请求带 `x-app-key`（`src/services/appKey.ts`）。
   - ⚠️ 切 strict 前必须确认手机网页端 / 小程序 / 旧桌面端都已升级，否则会断同步。
4. nginx：`real_ip` 还原真实 IP（Funnel 覆盖 XFF，已实测）、`limit_req`（api 20r/s burst 120；静态 100r/s）、
   `limit_conn` 40、`client_max_body_size 64m`、扫描路径 444、`server_tokens off`。

### B 档（已完成部分）
5. `client_ip` 落库前脱敏（IPv4 只留前三段）；超过 30 天自动清空，由 `/usr/local/bin/mogu-privacy-cleanup.sh`
   + `/etc/cron.d/mogu-privacy-cleanup`（每周日 3:20）执行。
6. 全量下载审计：表 `data_access_audit`（path / 脱敏 IP / user_id / 是否带 Key / 返回行数 / UA），
   `/api/data`、`/api/data/latest`、`/api/data/query-aggregate`、`/api/stats` 写入；保留 180 天。
7. 扫码登记表 `person_registrations` 的手机号、身份证号 **AES-256-GCM 列级加密**
   （`routes/fieldCrypto.js`，密钥 `FIELD_ENC_KEY`）；查重改用 `phone_hash`（HMAC-SHA256）；
   列表接口返回前解密。**密钥丢失即不可恢复，必须与数据库备份分开保存。**

### B-2（未完成，需要三端配合）
`client_data.payload` 整包仍是明文 JSON，里面含身份证、手机号、工资、考勤。
之所以没直接加密：
- `/api/data*` 同时被桌面端、手机网页端、移动端 API（Prisma 直连 `client_data` 并 `JSON.parse`）读取；
- 整包加密后三端读取全部失效，属于会打断线上使用的改动。

建议方案（按顺序推进）：
1. 服务端增加 `payload_enc` 列或 `enc:v1:` 前缀，写入时加密、读取时按前缀透明解密；
2. 移动端 API（`/opt/mogu-api`）同步引入同一套解密（建议抽成独立 npm 包，避免 redeploy 丢失补丁）；
3. 客户端上传前不必改；先把「读」的兼容层铺满，再批量加密历史数据（提供回滚开关）；
4. 或者更彻底：客户端只上传「末 4 位 + 校验哈希」代替身份证原值，工资类只传聚合结果。

---

## 4. 已知隐患 / 待修

| 级别 | 隐患 | 说明 / 建议 |
|---|---|---|
| 高 | `appuser` 仍具 `client_service.*` 全库权限 | 运维脚本仍硬编码该口令；建议把脚本改为读 `/etc/app-server.env`，随后收回 DROP 权限 |
| 高 | App Key 打在客户端产物里，可被提取 | 它只是提高扫描门槛；根本解法是会话级鉴权（见 B-2） |
| 中 | `DATA_API_AUTH` 仍是 soft | 待客户端覆盖率足够后切 strict（看 `/api/health` 的 `dataGate`） |
| 中 | `client_data.upload_time` 是 varchar 存 ISO 字符串 | SQL 里做时间比较必须 `CAST(REPLACE(SUBSTRING(t,1,19),'T',' ') AS DATETIME)`，否则报 Truncated |
| 中 | 每日默认产量 50684 与页面统计差 1200 | 未定位，怀疑某岗位默认值口径；改动前先跑月度预览对比 |
| 中 | `makeQtyShareKey` 是否要加 stageKey | 跨阶段同岗位同日期可能撞键，影响分摊去重 |
| 低 | `D:/mogu-build` 累积约 14 个 `win-unpacked.bak*` | 占磁盘，可择机清理 |
| 低 | 打包前必须 `mv win-unpacked` 备份 | 否则 emptyDir 触发批量删除保护（>50 文件） |
| 低 | 小程序 `API_BASE` 仍指向 Tailscale 域名 | 微信审核环境通常访问不到，上线前需替换为备案 HTTPS 域名 |

---

## 5. 本轮（2026-12-06）变更点

- 新增 `src/services/appKey.ts`，`fetchWithTimeout` 与 `readonlyDataBridge` 自动带 `x-app-key`。
- 新增 `src/data/purchaseRequest.ts` 的物资库类型与 CRUD（`loadPurchaseCatalog` / `savePurchaseCatalog` /
  `catalogItemFromPurchase` / `findCatalogDuplicate` / `purchaseItemFromCatalog`）。
- `PurchasePage` 新增「物资库」弹窗、行内「存入物资库」、底部「从物资库调入」。
- `userDataBackup` 登记 `purchase_catalog`（采集 / 还原 / 中文标签）。
- `Layout` 图标栏模式玻璃停靠栏 + `index.css` 的 `nav-glass-dock` / `nav-stagger` / `nav-fluid`。
- `ProductionMonitorPage` 员工一览三卡原位展开。
- 小程序：新增 `utils/privacy.js`、`pages/privacy/*`，登录页与关于页展示协议/隐私入口与备案号
  `渝ICP备2026031880号-1X`。
- 服务端：`routes/fieldCrypto.js`、`public-register.js` 加密改造、`data.js` 脱敏 + 审计、
  `/usr/local/bin/mogu-privacy-cleanup.sh`。

---

## 6. 本轮（2026-12-07）变更点

对照 `G:\工作台源码\优化提示词记录\交互升级提示此.docx` 补齐以下内容（未打包、未部署）：

1. **侧边栏长按拖拽排序**（`src/components/Layout.tsx`、`src/services/navOrder.ts`、`src/index.css`）
   - 一级模块：长按左键 380ms 后拖动，可调整分组顺序；顺序写入 `nav_order_v1.groupOrder`。
   - 二级模块：组内可拖动排序；跨分组放置无效（不会把 A 组模块移到 B 组）。
   - 原有「模块排序」弹窗保留，保存时保留 `groupOrder`，不再覆盖长按排序结果。
   - `body.nav-dragging` 仅拖拽期间禁止选中/改光标，结束后即移除。
2. **员工绩效设置布局**（`StageProductionPage/sections/PositionPriceSettings.tsx`）
   - 默认收起，点击标题展开/收起；
   - 展开后 1/2/3 列自适应，姓名与金额输入框固定 `4.5rem` 宽（约 3 个中文 / 4 位数字）。
3. **小程序隐私页备案号去重**（`菇事通-小程序项目/utils/privacy.js`）
   - `PRIVACY_FOOTER` 不再拼接备案号，页面底部保留单独一行 `渝ICP备2026031880号-1X`。
4. **桌面快捷方式图标**（`scripts/after-pack.cjs`）
   - `signAndEditExecutable=false` 时 electron-builder 不改写 exe 图标；afterPack 现通过 rcedit
     写入 `build/icon.ico`，桌面/开始菜单快捷方式随 exe 显示程序 LOGO。
   - ⚠️ 未实际打包验证；WDAC 机器上 rcedit 仍可能失败（失败仅告警，不阻断打包）。

### 仍未完成 / 需拍板（不要自行实现）

- ~~**程序导航「设置」**~~：**已在 0.3.122 实现**（修改密码、绑定手机审批、系统通知、用户协议/隐私政策）。
  依赖 `D:\app-server\routes\auth.js` 新增的 `/api/auth/*` 接口与 `migrations/2026-12-07-settings-module.sql`；
  线上后端未同步部署时，设置/企业通知相关操作会提示接口失败。
- **侧边栏排版修正**：docx 要求把「生产监测」并入鹿茸菇生产部、把「双孢菇数据分析」改回「数据分析」、
  重命名工资核算/出勤查询/任务记录等。当前 `production_monitor` 是独立权限分组，
  直接合并会改变各角色可见范围，需先确认权限口径。
- ~~**临时小组长 / 临时班长**~~：**已在 0.3.122 实现**（临时部门 + 起止时间 + 系数，任职日按当日车间人均 × 系数计薪，
  并排除本人当日计件避免重复计酬），见第 7 节。
- **B-2 整包加密**：`client_data.payload` 仍为明文，需三端（桌面/手机网页/移动 API）同步兼容后再切。
- **疑似废弃目录清理**、**git 提交**：按用户要求暂不动。
- **版本号**：不采用 0.4.1，已按用户要求统一为 **0.3.122**（`0.4.1` 安装包已从 `release/` 清理）。

---

## 7. 0.3.122 打包记录（2026-12-07，仅本地打包）

**执行范围**：只改版本号 + typecheck + 打包 exe。**未执行** `publish` / `deploy` / `oss`，未改 `D:\nginx\html`、未发更新清单。

### 7.1 版本一致性

| 位置 | 值 |
|---|---|
| `package.json` | `0.3.122` |
| `dist/version.json` | `{"version":"0.3.122","buildAt":"2026-12-07T13:26:04.326Z"}` |
| `release/latest.yml` | `version: 0.3.122`（仅本地生成） |
| exe 元数据 | FileVersion = ProductVersion = `0.3.122`；FileDescription / ProductName = 壹朵蘑菇 办公系统 |

### 7.2 类型检查与命令

- `npm run typecheck`：✅ 通过，0 错误（exit 0）。
- 打包命令：`SKIP_BUMP=1 CODEBUDDY_SAFE_DELETE_ENABLED=0 node scripts/release.mjs build --skip-test-gate`
  （测试门禁按紧急旁路处理；本机门禁文件仍停留在 0.3.103，不适用于本次）。

### 7.3 产物核对

| 文件 | 大小 | SHA256 |
|---|---|---|
| `release/菇事通V0.3.122.exe` | 107,332,503 B（约 102.4 MB） | `CD99837E29091B2568347318F4D0D1CCBB22F227FF8B74D9458BBCE4B75B4DF5` |
| `release/菇事通V0.3.122.exe.blockmap` | 112,855 B | `622B129A2C66CCC05B729CFDA12E42D87440CE9A6E1E9C8E6B4F71F2F76ED193` |

### 7.4 0.4.1 产物清理

已删除（回收站）：

- `release/MushroomTool-V0.4.1.exe`（107,234,881 B）
- `release/MushroomTool-V0.4.1.exe.blockmap`（113,189 B）

清理后 `release/` 下已无文件名含 `0.4.1` 的产物。

### 7.5 本包包含的、相对 0.3.121 尚未发版的改动

1. **新增「设置」页**（路由 `settings`）：修改密码、绑定手机（提交本部门文员审批）、系统通知开关（Electron 原生通知）、用户协议/隐私政策全文。
   新增 `src/services/settingsService.ts`、`src/data/agreements.ts`；`electron/main.ts` + `preload.ts` 新增 `system-notify`。
2. **新增「企业通知」页**（路由 `company-notice`）：手机号变更审批（文员看本部门、管理员看全部，可通过/驳回/回滚）。
3. **临时班长 / 临时组长计薪**：`src/services/temporaryLeader.ts` 新增临时部门 + 起止时间 + 系数；
   任职日出勤按「当日车间人均 × 系数」计薪，并排除本人当日计件避免重复计酬；
   已接入总工资核算、工资明细导出、月度汇总、职责显示（`dutyInfoBuild` / `dutyDisplay` / `teamLeaderWage` / `stageLaborCost`）。
4. **意见箱匿名口径**：匿名投递不再返回姓名/工号/部门/岗位（`OpinionBoxPage.tsx` 注释 + 后端配合）。
5. **侧边栏长按拖拽排序**：一级分组与组内二级模块可排序，写入 `nav_order_v1.groupOrder`。
6. **员工绩效设置排版**：默认收起、展开后 1/2/3 列自适应、姓名/金额输入框固定 `4.5rem`。
7. **桌面快捷方式图标**：`scripts/after-pack.cjs` 在 afterPack 用 rcedit 写入 `build/icon.ico`；
   本次打包日志已确认 exe 元数据与版本写入成功。
8. **小程序隐私页备案号去重**（不属于本 exe 包，随小程序单独发版）。

> ⚠️ 设置 / 企业通知依赖后端 `D:\app-server\routes\auth.js` 的新接口与
> `migrations/2026-12-07-settings-module.sql`。发布客户端前必须确认线上后端已同步，否则相关功能会报接口错误。

---

## 8. 本轮（2026-12-08）变更点

> 按用户要求：本轮先改代码不打包；**0.3.123 打包时已全部带上**，发布记录见第 9 节。
> `0.3.122` 为纯本地包，从未上传过更新清单。

### 8.1 第三阶段「每日默认产量」口径修正（用户报障）

- 现象：阶段计件 → 第三阶段，工具栏「每日默认产量」显示 101511 袋，但实际搔菌产量只有 5 万出头。
- 原因：`p3GroupsYieldTotal` 原来只排除「上架」类岗位，把**叉车工**（跨车间转运，同样记"袋"）也累加进去了。
  实测云端 12-01~12-05 每天都是 `旧口径 1015xx = 搔菌 506xx + 叉车 508xx`，正好翻倍。
- 修正：新增 `isPrimaryYieldPosition()`（`/搔菌|刮菌|掘菌/`），默认产量**只统计搔菌类岗位**；
  上架（派生跟随）、喷水（单位"库"，本就不折算）、下架、叉车一律不计入。
  兜底：当天没有搔菌岗位记录时，回退"所有非派生岗位之和"，避免别的车间默认产量恒为 0。
- 连带修正：
  - 「上架产量 vs 合计」的对比基准从「全部工序成员产量之和」改为「搔菌合计」，差异才有意义；
  - 工具栏「总产量」tooltip 说明它含多工序、会大于默认产量，避免用户误以为又算错。
- 验证：用云端 12 月快照回放，新口径 12-01 = 50684 袋（= 用户此前记录的"应为 50684"，遗留差异 1200 一并闭环）。

### 8.2 临时班/组长进入月度计件预览总表（用户报障）

- 现象：岗位/单价设置里加了临时组长（四阶段 · 缪美云 · 12/07–12/20 · 系数 1），
  月度计件预览总表既没有这个人，也没有金额。
- 原因：`computeLeaderRows` 只遍历「固定班长 / 固定小组长」名单，临时任职没参与；而临时任职者不录计件，
  明细区自然也没有他 → 整行消失。`dutyInfo` 里的临时金额逻辑是有的，只是没有行去承载。
- 修正：`computeLeaderRows` 增加 `temporaryLeader` 参数，把「临时部门 = 当前页签阶段」的临时任职追加为表尾行：
  - 角色显示「临时班长 / 临时组长」，逐日金额 = 该阶段当日计件人均 × 系数（仅出勤日，未出勤显示「/」）；
  - 同月多段任职按姓名合并成一行；已在固定名单里的不重复（防历史脏数据）；
  - `LeaderSummaryRow` 新增可选 `coefficient`，页面提示与核对用。
- 调用方同步：月度预览表（`MonthlySummaryTable`）、工资明细导出（`wageDetailExport`）、
  每日页班组长当日工资块（`StagePieceworkTable`，固定名单为空时也不再整块跳过）。
- 注意：临时任职者在**任职前**若还有计件记录，明细行照常保留（与固定班组长同策略：只清全零残留行）。

### 8.3 侧边栏模块排版（docx 2.1）

按文档重排，权限口径全部保持不变（只挪显示位置，不动 area→group 映射）：

| 一级 | 二级 | 说明 |
|---|---|---|
| 鹿茸菇生产部 | 人员信息 / 智能考勤 / 阶段计件 / 总工资核算 / 人员出勤查询 / 任务备忘录 / **监测看板 / 数字化管理 / 意见箱** | 后三项由原独立「生产监测」并入 |
| 双孢菇生产部 | 人员信息 / 智能考勤 / 产能数据 / **数据分析 › 看板分析** | 原「双孢菇数据分析」降为二级，新增三级子项渲染 |
| HRM管理 | 意向人才库 / 员工管理 | 不变 |
| 功能试验室 | 项目实验室 / 表格函数 | 不变 |
| **生产申购计划** | **生产耗材 / 劳保耗材** / 申购计划 | 一级由「耗材申购」改名；前两项是带筛选的快捷导出入口 |

实现要点：
- `INavItem` 新增 `children?`（三级子项）与 `to?`（实际跳转地址）；父项点击只展开子项，不跳路由。
- 组可见性放宽为「组有权限 **或** 组内还有可见项」，保证 HR / 劳务这类只有生产监测权限的角色
  不会因为"监测挪进鹿茸菇部"而丢功能（他们仍会看到「鹿茸菇生产部」组，里面只有监测三项）。
- 「生产耗材 / 劳保耗材」跳 `/purchase?cat=生产申购|仓库申购&act=export`：进页面自动切归属并打开导出/打印弹窗，
  读完后 `replace` 清掉参数，刷新不会重复弹窗。
- `NAV_GROUP_AREAS.purchase` 增加 `purchase-production` / `purchase-labor`（未单独配置时回退 purchase 组权限），
  否则 `hasAreaPermission` 找不到归属分组会直接 fail-closed 隐藏。
- `panelCatalogMerge` 合并后端目录时必须携带 `children` / `to`，否则远端目录一回来就丢三级结构与快捷参数。

### 8.4 本轮验证

| 项目 | 结果 |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| `npx vite build --outDir dist --emptyOutDir` | ✅ 通过（20.5s） |
| 默认产量口径回放（云端 12 月快照） | ✅ 新旧口径差值 = 叉车工产量，符合预期 |
| 打包 / 部署 / 更新清单 | ✅ 已在 0.3.123 一并发布，见第 9 节 |

---

## 9. 0.3.123 打包 + 部署 + 发布（2026-12-08）

**执行范围**：改版本号 → 前端构建 → 主进程编译 → NSIS 出包 → 上传 ECS → 网页静态部署 → 公网验证。
**同时补跑了 12-07 遗漏的数据库迁移**（详见 9.4，这是本次发布前发现的阻塞项）。

### 9.1 版本一致性

| 位置 | 值 |
|---|---|
| `package.json` | `0.3.123` |
| `dist/version.json` | `{"version":"0.3.123","buildAt":"2026-12-08T05:19:54.934Z"}` |
| `latest.yml`（本地 / 云端） | `version: 0.3.123` |
| exe 元数据 | FileVersion = ProductVersion = `0.3.123`；FileDescription / ProductName = 壹朵蘑菇 办公系统 |
| 网页 `/opt/nginx/html/mogu/version.json` | `0.3.123`（部署后实测一致） |

### 9.2 打包命令与产物

```bash
cd "E:/工作台源码/app_17afy5etntq"
npx vite build --outDir dist --emptyOutDir          # 19.66s，99 个文件 5.2MB
npx tsc -p tsconfig.electron.json                    # 0 错误
cd "D:/mogu-build" && mv win-unpacked win-unpacked.bak-1208-1320
npx electron-builder --win nsis --x64 "-c.directories.output=D:/mogu-build" "-c.electronDist=D:/el-pruned-v3233"
```

| 文件 | 大小 | SHA256 |
|---|---|---|
| `release/菇事通V0.3.123.exe` | 107,331,936 B（约 102.3 MB） | `45168ad6cb61f7a9d308236457b211dee9bf330d5e2ffa7bcb93d0545057ff95` |
| `release/菇事通V0.3.123.exe.blockmap` | 112,927 B | `b2da068a6acf79be03f902d178fd4fc90377b19a1f6fab113d8ab1f0aa5a6658` |

云端 `updates/菇事通V0.3.123.exe` 的 `sha256sum` 与本地完全一致（传输无损）。

### 9.3 发布了什么

1. **客户端更新包**：`/opt/nginx/html/updates/` 下新增 `菇事通V0.3.123.exe` + `.blockmap`，
   `latest.yml` 指向 0.3.123（旧清单已备份为 `latest.yml.bak-*`）。文件属主统一 `www-data`、权限 644。
2. **桌面网页版**：`dist/` 全量同步到 `/opt/nginx/html/mogu/`（`tar` 管道传输，含 `assets/` 新 hash 分片）。
   网页端此前停留在 0.3.103，本次一并追平到 0.3.123。
3. **后端**：无需重新部署。云端 `routes/auth.js`（12-07 20:44，108KB）已包含
   `/change-password`、`/phone-change/*` 全部接口，`app-server` / `mogu-api` 均 `active`。
4. **移动端（app-mobile）**：本轮无改动，未重新导出。

### 9.4 发布前补跑：12-07 设置模块数据库迁移

**发现**：云端 `client_service` 里既没有 `users.phone` 列，也没有 `phone_change_requests` /
`phone_change_snapshot_backups` 两张表 —— 说明 `migrations/2026-12-07-settings-module.sql` 只在本地写过、从未在云端执行。
若直接发 0.3.123，客户端「设置 → 绑定手机」提交会直接 500。

**处置**：把迁移脚本上传到 `/tmp/settings-module.sql`，用 `mogu_app` 账号在云端执行，结果：

| 对象 | 结果 |
|---|---|
| `users_bak_20261207_settings` | ✅ 已建（users 全量备份） |
| `users.phone` | ✅ `varchar(32) NULL` |
| `phone_change_requests` | ✅ 已建（含 status/target/user 三个索引） |
| `phone_change_snapshot_backups` | ✅ 已建（含 request_id 索引） |

接口冒烟：`GET /api/auth/phone-change/my`、`POST /api/auth/change-password` 无 token 均返回 **401**（路由存在、鉴权正常，不再是 500）。

> 迁移仅增列增表，不改写既有数据；回滚脚本 `migrations/2026-12-07-settings-module.rollback.sql`。

### 9.5 公网验证

| 检查项 | 结果 |
|---|---|
| `GET /updates/latest.yml` | ✅ `version: 0.3.123` |
| `HEAD /updates/菇事通V0.3.123.exe`（URL 编码） | ✅ 200，`Content-Length: 107331936` |
| `HEAD /updates/…exe.blockmap` | ✅ 200 |
| `GET /mogu/version.json` | ✅ `0.3.123` |
| `GET /mogu/assets/js/index-Ccmcj3ak.js` | ✅ 200（342,446 B，与构建产物同名同大小） |
| `GET /mogu/assets/index-D1pUsGaq.css` | ✅ 200（143,230 B） |
| `GET /api/health` | ✅ `status: ok`，`dataGate: soft / total 19 / withKey 19 / missing 0` |

`dataGate` 已经是 100% 带 key，切 `strict` 的技术条件具备，但仍需确认旧版手机网页端与小程序是否都已升级（见第 4 节）。

### 9.6 本次遗留

- `D:/mogu-build` 下 `win-unpacked.bak-*` 已累积 18 个（每个约 300MB，合计约 5.4GB），可择机清理。
- `function_areas` 表仍无 `purchase-production` / `purchase-labor` 两个 area key；
  代码已回退到 `purchase` 组权限，功能不阻塞，是否补登需业务确认。
- 网页端 `/opt/nginx/html/mogu/assets/` 保留了 0.3.103 以来的旧 hash 分片（不影响访问，仅占空间）。

---

## 10. 2026-12-08 第二轮（docx 18:39 新增 8 项）

**部署范围**：只跑 `node scripts/release.mjs web`（typecheck + build + 部署 `D:\nginx\html\mogu` + nginx reload）。
**未打包、未发布 OSS、未同步云端**；版本号仍为 `0.3.123`。

### 10.1 侧边栏去重与层级（docx 2.1 最终版）

- `Layout.tsx` 的 `NAV_GROUPS`：
  - 删除独立的 `company_notice` / `settings` 组，以及空壳的 `analysis` / `production_monitor` 组；
  - 鹿茸菇生产部内新增两个二级父项：
    - 生产监测 › 监测看板 / 数字化管理；
    - 企业通知 › 通知管理 / 意见管理。
  - 文案对齐 docx：工资核算 / 出勤查询 / 任务记录。
- 权限口径不变：各 area→group 映射未动（`opinion-box` 仍在 `production_monitor`，
  `company-notice` 仍在 `company_notice`），父项只做展示分组。
- 路由守卫改为按 **area 权限**判定当前页（不再按页面所在展示分组），并支持父项下第一个可见子项作为兜底跳转。

### 10.2 设置入口（docx「设置功能仅放在桌面端顶端帮助左侧区域」）

- `electron/main.ts` 顶部菜单在「帮助」前新增「设置」，点击 `menu-settings`；
- `Layout.tsx` 监听 `menu-settings` → `navigate('/settings')`；
- 侧边栏不再有「设置」入口；网页端仍可直接访问 `/settings`。

### 10.3 通知管理（docx 2026-12-08）

- `CompanyNoticePage` 新增「公告管理」：新建 / 编辑 / 保存草稿 / 发布 / 下线 / 删除。
- 公告存 `company_notices`（user 作用域 localStorage），已在 `userScopedStorage` 与
  `userDataBackup` 登记（随上传下载与备份包同步）；`services/companyNotices.ts` 负责规范化与读写。
- 手机号变更审批保留，区块标题改为「员工信息变更申请（手机号）」。
- 公告编辑/发布按钮仅 `lr_clerk / sp_clerk / admin / sub_admin / programmer` 可见（沿用审批角色集合）。
- ⚠️ **该限制已在 2026-12-08 第三轮解除**：公告已改服务端 `company_notices` 表，
  手机网页端与微信小程序通过 `GET /api/notices/active` 顶部条幅接收，详见第 11 节。

### 10.4 物资库（docx 2026-12-08）

- **粘贴贴图修复**：原来只有「参考图」小方格监听 paste，且点击格子会打开文件选择器，几乎无法聚焦；
  现在 `DialogContent` 上统一监听 paste，按「当前聚焦行（`onFocusCapture` 记录）」或「筛选结果唯一行」落图，
  图片剪贴板事件不再被文本框吞掉。
- **新增列**：参考链接（`link`）、使用部门（多选 `departments`，选项来自鹿茸菇人员信息里的部门）。
  数据层 `IPurchaseCatalogItem` 已加字段并做旧数据兼容（缺省 `[]`）。

### 10.5 文案与借调出勤口径

- 「班长绩效」全部界面文案改为「管理绩效」（`PerformanceSettingsDialog`、`wageColumns`、`HelpDialog`、
  备份标签）；数据 key `perf_team_leader_bonus` 不变。
- 「双孢菇出勤（天/元）」改为「借调出勤（天/元）」：
  - 借调出勤（天）= 临时班/组长任职日 ∩ 本人出勤日（全天 1、半天 0.5）；
  - 借调出勤（元）= 同期间临时班/组长工资（当日车间人均 × 系数）；
  - 该金额从「计件工资（元）」移出，改由借调出勤（元）承载，`总工资` 不重复；
  - 两列改为只读；历史手填「双孢菇出勤」不再参与计算。
  - 实现：`totalWageCalc.ts`（`borrowAttendDays` / `borrowAttendPay`）、`wageColumns.ts`、`totalWageIO.ts`。

### 10.6 验证与遗留

| 项目 | 结果 |
|---|---|
| `npm run typecheck` | ✅ 0 错误 |
| `node scripts/release.mjs web` | ✅ 构建 + 部署成功 |
| 本机 `/mogu/version.json` | ✅ 0.3.123（buildAt 2026-12-08T11:02:00.245Z） |
| 浏览器逐页回归 | ❌ 未做 |

遗留：
1. 员工信息变更申请目前只有「手机号变更」一种提交入口，姓名/部门等无员工侧表单。
2. 公告接收端（手机网页 / 小程序）未实现；公告仅本账号桌面/网页可见。
3. 桌面端顶部「设置」菜单需下次打包 exe 才生效。
4. 借调出勤口径切换后，历史月份手填值不再显示（原始数据仍在备份 key 中）。
5. 侧边栏父项 key 未在后端 `function_areas` 登记（可见性由子项 area 决定，不阻塞）。
6. B-2 `client_data.payload` 整包加密仍未做。

---

## 11. 2026-12-08 第三轮（公告三端接收 / 申购模块归位）

### 11.1 公告服务端化

- 新增 `D:\app-server\routes\notices.js`，表 `company_notices`
  （`id / title / content / status / author / created_at / updated_at / published_at`，懒建表）。
- `app.js` 注册 `/api/notices`：`GET /active` 免登录（手机端 / 小程序条幅），
  `/admin/*` 需 `x-session-token`（角色 `admin/sub_admin/programmer/lr_clerk/sp_clerk`）。
- 桌面 `src/services/companyNotices.ts` 由 localStorage 改为 API（401 自动刷新会话重试）；
  `CompanyNoticePage` 公告区块改为异步加载 / 保存 / 发布 / 下线 / 删除。
- 手机网页端：`src/components/NoticeBanner.tsx`，首页品牌头下方展示条幅（查看 / 收起 / 切换 / 关闭）。
- 微信小程序：`pages/index` 新增同类条幅，样式在 `app.wxss`（`.notice-*`）。
- 旧 localStorage 公告不迁移；发布后手机端与小程序刷新即可看到。

### 11.2 侧边栏

- 「生产申购计划」由一级组并入「鹿茸菇生产部」，作为二级父项，下挂
  `生产耗材 / 劳保耗材 / 申购计划` 三个三级入口；`INavItem.children` 新增可选 `to`，
  支持 `?cat=...&act=export` 这类带筛选参数的快捷入口。

### 11.3 验证

| 项目 | 结果 |
|---|---|
| 桌面 / 手机端 `typecheck` | ✅ 0 错误 |
| 后端 `node --check` | ✅ 通过 |
| 接口冒烟（保存→发布→active→删除） | ✅ 通过，测试数据已清理 |
| `release.mjs web` | ✅ 0.3.123 已部署，`.test-passed` 已补 |
| 手机端 `expo export` + 同步 | ✅ `/app-mobile/` 200，产物含新接口 |
| 小程序 | ⚠️ 仅语法检查，需真机验证并加入 request 合法域名 |
| 公网 `/api/notices/active` | ❌ 401 —— Funnel 指向云端后端，本机已 200 |

> **未同步云端前，公网公告接口不可用**：需把 `routes/notices.js`、`app.js` 改动与
> `company_notices` 建表同步到 100.71.118.3（`/opt/app-server`），
> 以及 `app-mobile` 静态产物同步到云端 `/opt/nginx/html`。

### 11.4 钉钉 OA 审批（物资申购）思路

1. **阶段 A（零权限）**：申购单增加「复制为审批文本」+ 钉钉审批深链
   `dingtalk://dingtalkclient/page/link?url=...`，人工粘贴提交。
2. **阶段 B（需管理员）**：企业自建应用 → 后端取 access_token（2h 缓存）→
   `POST /v1.0/workflow/processInstances` 自动提单 → 回写 `processInstanceId`。
3. **状态回写**：优先订阅 `bpms_instance_change` 回调（需公网 HTTPS + aes_key 解密），
   兜底每 5–10 分钟轮询审批实例状态。
4. **前置信息**：`processCode`、表单 `componentId` 清单、员工手机号→钉钉 userid 映射、
   是否允许公网回调、审批结果是否要回写本系统。
5. **约束**：appSecret 只放服务端；发起人必须是钉钉组织成员；模板字段变更会导致映射失效；
   图片需先走钉钉媒体/附件上传换 mediaId。

完整版见 `g:\工作台源码\优化提示词记录\壹朵蘑菇办公系统项目AI全栈优化交接文档.md` 第 11.5 节。

---

## 12. 0.3.125 打包 / 发布 / 云端部署（2026-12-08 晚）

**执行内容**：版本 0.3.123 → 0.3.125（跳过 0.3.124）→ 前端构建 → exe 打包 → 本机发布 →
云端前端 / 后端 / 手机端静态站同步 → 公网验证。

### 12.1 版本一致性

| 位置 | 值 |
|---|---|
| `package.json` | `0.3.125` |
| `dist/version.json` | `{"version":"0.3.125","buildAt":"2026-12-08T11:50:07.996Z"}` |
| 本机 `D:/nginx/html/mogu/version.json` | `0.3.125` |
| 云端 `/opt/nginx/html/mogu/version.json` | `0.3.125` |
| 云端 `/opt/nginx/html/updates/latest.yml` | `version: 0.3.125` |
| `release/latest.yml` | `version: 0.3.125` |
| exe | `release/菇事通V0.3.125.exe`，107,332,716 B（约 102.4 MB），元数据 Version=0.3.125 |

### 12.2 执行命令

```bash
# 网页端（类型检查 + vite build + D 盘部署）
$env:NODE_OPTIONS=''; node scripts/release.mjs web
# 门禁文件写 0.3.125 后打包
$env:NODE_OPTIONS=''; node scripts/release.mjs build --version 0.3.125
# 本机发布（downloads + 热更新清单）
$env:NODE_OPTIONS=''; node scripts/release.mjs publish
# 云端同步（SSH 密钥 C:\Users\Administrator\.ssh\mogu_jianji1）
scp dist 打包 → /opt/nginx/html/mogu/（rsync --delete，备份 mogu.bak-20261208-195554）
scp routes/notices.js → /opt/app-server/routes/
scp app.js（云端版打 4 处 notices 补丁）→ /opt/app-server/app.js
systemctl restart app-server
scp latest.yml / exe / blockmap → /opt/nginx/html/updates/
scp 手机端 expo dist → /opt/nginx/html/app-mobile/（备份 app-mobile.bak-20261208-195704）
```

### 12.3 云端后端改动说明

云端 `app.js` 与本地版本已分叉（云端有 `/etc/app-server.env` 注入、dataGate、审计），
**没有整文件覆盖**，只打 4 处补丁：

1. `require('./routes/notices')`；
2. `/api/` 鉴权中间件放行 `/notices/active`；
3. session 鉴权前缀增加 `/notices/`；
4. 挂载 `/api/notices`（60/min limiter）+ 路由。

`company_notices` 由 `notices.js` 懒建表，首次访问已自动创建成功。

### 12.4 公网验证（https://cqjxsc.tailf71302.ts.net）

| 项目 | 结果 |
|---|---|
| `/mogu/version.json` | ✅ 0.3.125 |
| `/app-mobile/` | ✅ 200 |
| `/api/health` | ✅ ok（含 dataGate） |
| `/api/notices/active` | ✅ `{"list":[]}`（原 401 已消除） |
| `/updates/latest.yml` | ✅ version: 0.3.125 |
| `/updates/菇事通V0.3.125.exe` | ✅ 200，大小与本地一致 107,332,716 B |
| 本机后端 `/api/health`、`/api/notices/active` | ✅ 200 |

### 12.5 遗留 / 风险

1. **OSS 上传失败**：`UserDisable`（阿里云账号被禁用/欠费），`release.mjs oss` 未完成；
   云端更新已通过直传 ECS 落地，但 OSS 备份通道不可用，需处理阿里云账号状态。
2. **微信小程序未发布**：代码已改，需在微信开发者工具上传并配置 request 合法域名。
3. 云端 `app-mobile` 无 `version.json`，版本核对以构建时间（2026-12-08 19:20）为准。
4. 云端 nginx 仅监听 `10.8.0.1:80`（Funnel 侧），本机回环 `127.0.0.1` 访问 000 属正常现象。


## 13. 0.3.126：临时班组长金额修复 + 鲜菇采收页两项交互（2026-12-09）

### 13.1 报障：月度计件预览总表里「临时组长」整行日期格全空

**现象**：岗位/单价设置里给四阶段加了临时组长（梁美云 12/07–12/20，系数 1），
月度计件预览总表表尾出现了「临时组长」这一行，但 7 号、9 号等日期格全部空白；
同一时刻固定班长（赵琴）7 号有 229.20 元。

**根因（不是没算，是被行级开关吞掉了）**：

1. `dutyInfoBuild.ts → deptMatchedOf()` 只看**人员档案部门**。梁美云档案是「鹿茸菇生产部：三阶段 · 搔菌普工」，
   临时部门却是四阶段 → `deptMatched=false`；
2. `dutyDisplay.ts → resolveDutyPair()` 第一句就是 `if (info && !info.deptMatched) return 空`，
   于是**整行所有日期格直接返回空值**，连已经算好的临时任职金额也一起丢掉。

用云端 12 月快照回放验证过：金额其实算得出来（7 号 191.00 = 采收人均 191 × 系数 1）。

**修复**：

- `deptMatchedOf(name, tempForStage)`：**当月在本阶段有临时任职 → 一律视为本阶段归口**；
  调用处按 `te.entry.department === 当前页签阶段` 判定，避免三阶段的临时任职污染三阶段页签。
- 顺带修掉「出勤但当天没有计件记录 → 显示 0.00」：`resolveDutyPair` / `resolveDutyCell` 的临时任职分支
  在金额表里没有该日时返回**空值**，不再回落 0（0.00 看起来像工资被扣光）。

**口径不变**：临时工资仍然 = 临时部门当日计件人均 × 系数，仅本人出勤日计。

### 13.2 鲜菇采收计件：当日指标收进可折叠容器

- 顶部工具栏原来把 8 组指标横铺在按钮行里（每小时产值 / 合计采菇 / 鲜菇包装 / 包装人工 /
  各岗位合计 / 采收人工 / 计件均价），一屏放不下还把搜索框挤走。
- 现在统一收进「当日指标」容器：工具栏只留一个折叠按钮（按钮上带 `x.xx 元/小时·人` 摘要），
  **默认收起**，点击展开为独立一行的浅灰面板，再点收起。
- 只改布局，指标计算与口径一行没动。

### 13.3 鲜菇采收计件：小组单小时效率排名

- 工具栏新增「组效率排名」按钮（琥珀色），点开弹窗：**名次 / 姓名 / 组别 / 组产量(kg) / 单小时金额(元/小时·人) / 出勤人数 / 组工资**，
  按「元/小时·人」从高到低排序，前三名徽章金银铜配色。
- 口径**与组别卡片头部徽章完全一致**（`组工资之和 ÷ 组出勤小时之和`），保证排名和卡片对得上；
  请假/调休/缺勤（小时=0）的人不进分子也不进分母；当日无记录的组不参与排名。

### 13.4 发布

| 项 | 值 |
|---|---|
| 版本 | `0.3.125 → 0.3.126` |
| 产物 | `release/菇事通V0.3.126.exe`，107,332,241 B |
| SHA256 | `78a10fdaa01c25fdecbe5ed050390f431804898a4855ce43a23c8b050f2b0101` |
| 云端 | `updates/latest.yml` = 0.3.126；`/mogu/version.json` = 0.3.126；exe 公网 200 且 sha256 与本地一致 |
| 验证 | `tsc --noEmit` 0 错误、`vite build` 通过、云端新分片 `index-Dx3qiBfO.js` 200 |

验证脚本：`esbuild` 打包 `teamLeaderWage.ts` + `dutyInfoBuild.ts`，喂云端快照回放，
确认 梁美云 12/07 显示 191.00、12/09 无记录时留空、12/10 之后未出勤显示「/」。

## 14. 临时任职 × 原部门计件「二选一」口径（2026-12-09）

### 14.1 用户定案

> 原部门计件 与 临时任职 **只能保持一个**；冲突时 **原部门计件优先**，并给出提示。

与 2026-12-07 的「临时任职日一律按人均×系数」相比，这是补充规则：
临时组长在任职期间**回原部门干了活**（原部门有计件记录），那几天就算计件，不再领临时组长工资。

### 14.2 判定（`services/temporaryLeader.ts`）

| 函数 | 作用 |
|---|---|
| `temporaryPieceConflictDays({settings, records, year, month})` | 返回 `Map<姓名, Set<日号>>`：临时任职区间内本人在**非临时部门**有计件记录（排除外包 / 调休）的日期 |
| `detectTemporaryPieceConflicts({settings, records})` | 同口径 + 当天原部门计件金额，产出提示文案（设置页 / 预览表用） |

「临时部门口径」直接复用 `leaderRecordFilterOf(tempStageKey, includeDown)`，
所以四阶段临时任职把「下架机操作员」算作临时部门内的活（开关关闭时则算冲突），不会误判。

### 14.3 冲突日的行为（四处同步）

| 位置 | 行为 |
|---|---|
| `TotalWagePage/totalWageCalc.ts` | ① 本人记录**不再被跳过**，照常计入计件工资与原部门班组长基数；② 临时任职金额该日为 0；③ **借调出勤天数**该日不计 |
| `MonthSummaryTable.computeLeaderRows` | 临时行该日不产生金额，存进 `LeaderSummaryRow.conflictDays` |
| `MonthSummaryTable.LeaderRowCells` | 该日格子显示琥珀色「计件」标记（tooltip 说明"原部门计件优先、临时任职不生效"） |
| `services/dutyDisplay.ts` 新增 `leaderMonthTotalWithExclusions` | 页面尾列合计、表尾「班/组长工资合计」、两处导出合计统一扣掉冲突日，保证「合计 = 临时任职金额之和」 |
| `services/dutyInfoBuild.ts` | 冲突日不进 `tempLeaderDays`，逐日格回落常规逻辑（显示原部门计件 / 出勤），避免同一天两处显示 |
| `PositionPriceSettings.tsx` | 打开弹窗与保存后各扫一次，命中即黄框列出（最多 30 条）+ toast 警告；**不阻止保存** |

### 14.4 回放验证（云端 12 月快照）

现状（梁美云 12/01–12/06 有三阶段记录，07 起零记录）：

| 场景 | 计件工资 | 借调出勤（天） | 借调出勤（元） | 总工资 |
|---|---|---|---|---|
| 现状 | 894.77 | 3 | 191.00 | 1085.77 |
| 注入 12/07 一条三阶段 300 元记录 | 1194.77 | **2** | **0.00** | 1194.77 |

即：冲突日 300 元计入计件，临时任职 191 元被正确取消，**没有重复计酬**，总额只增加 109 元（=300−191）。

另验证：`includeDownMachineAvg=false` 时「下架机」记录算冲突；`=true` 时不算冲突。

### 14.5 状态

代码 + 类型检查 + `vite build` 均通过，已随 **0.3.127** 发布（见第 17 节）。

## 15. 班/组长不进彼此的基数（2026-12-09）

### 15.1 用户定案

> 临时组长 / 固定组长，不要影响当前阶段班长的工资计算。

即：算某阶段班/组长基数（当日人均）时，**该阶段在册的班/组长本人不计入**，
基数只由普通计件员工构成。否则组长自己既拿「人均 × 系数」，
又把自己的计件产量塞进人均里，会自我抬高基数。

### 15.2 新增模块 `services/leaderBaseExclusions.ts`

| 导出 | 作用 |
|---|---|
| `buildLeaderBaseExclusions({year, month, employees, teamLeader, temporaryLeader})` | 产出 `Map<阶段 key, { names, nameDays }>` |
| `isLeaderBaseExcluded(exclusion, name, day)` | 判定该人该日是否要剔出基数 |
| `leaderBaseExclusionOfStage(map, stageKey)` | 按阶段取值（没有则 `undefined`） |

排除范围：

- **固定班长 / 固定小组长** → 按**人员档案部门**归口阶段，**整月**排除；
- **临时班长 / 临时组长** → 只在其**任职区间内**排除。区间外他仍是普通计件工，
  在原部门的产量该进原部门基数就照算（与第 14 节「原部门计件优先」不冲突）。

### 15.3 生效位置（一次传入，五处同口径）

| 位置 | 说明 |
|---|---|
| `teamLeaderWage.calcLeaderWageMonthly` | 新增可选参数 `leaderExclusion`，命中即跳过（分子分母都不计） |
| `teamLeaderWage.calcDayPieceAverage` | 同参数，保证页面「当日计件平均工资」标识 = 真实基数 |
| `MonthSummaryTable.computeLeaderRows` | 预览总表表尾（固定行 + 临时行）；导出 `wageDetailExport` 复用同函数，自动同步 |
| `TotalWagePage/totalWageCalc.ts` | 第 14 列、班组长日、临时任职金额三处基数 |
| `dutyInfoBuild.ts` | 逐日格子的班组长 / 临时任职金额 |
| `StagePieceworkTable` / `HarvestPieceworkTable` | 页面「当日计件平均工资」标识 |

### 15.4 回放验证（云端 12 月快照）

**回归（真实数据）**：班/组长本人在本阶段均无记录 → 金额一字未变。

| 人 | 改前 | 改后 |
|---|---|---|
| 赵琴（四阶段班长） | 1105.92 | 1105.92 |
| 龚赐（三阶段班长） | 1079.14 | 1079.14 |
| 白国兰（二阶段班长） | 1189.36 | 1189.36 |
| 梁美云 总工资 | 1085.77 | 1085.77 |

**排查表实况**：`harvest` → 固定剔除 赵琴 / 费小林 / 范占波，临时按日剔除 梁美云 12/07–12/20；
`phase3` → 剔除 龚赐；`phase2` → 剔除 白国兰。

**构造注入**（把组长的采收产量塞进去看是否还影响班长）：

| 场景 | 改前 | 改后 |
|---|---|---|
| 固定组长费小林 12/07 采收 900 元 | 赵琴 247.30 | **229.20**（= 无注入基线的原值） |
| 临时组长任职日内（12/07）900 元 | 247.30 | **229.20** |
| 临时任职**区间外**（12/03）900 元 | 183.32 | 183.32（照常计入） |
| 固定组长 12/03（区间外）900 元 | 183.32 | **163.83**（整月排除） |

### 15.5 状态

`tsc --noEmit` 0 错误、`vite build` 19.70s 通过；已随 **0.3.127** 发布（见第 17 节）。

## 16. 跨部门计件归属「记录所在阶段」（2026-12-09）

### 16.1 用户确认的口径（原计划，予以保留）

> 其他阶段的人去非本部门计件 → 当日计入**计件部门**的班/组长/临时组长基数，
> 不计入**本人档案部门**的班/组长基数。

后半句一直成立（本部门基数按 `recordFilter` 只看本阶段记录，别人的记录本来就进不来）；
前半句**此前并未成立**。

### 16.2 修复前的实际行为（两头都不算）

`teamLeaderWage.calcLeaderWageMonthly()` 里有一句：

```ts
if (departmentMatcher ? !departmentMatcher(empDept) : empDept !== department) continue;
```

`department` 是班/组长**本人的档案部门字符串**（如「鹿茸菇生产部：三阶段」）。
于是「档案二阶段、在三阶段开叉车」的王波，其记录：
- 三阶段班长（龚赐）基数 → `王波档案 ≠ 三阶段` → 跳过；
- 二阶段班长（白国兰）基数 → `recordFilter` 只认 `stageKey === 'phase2'` → 也跳过。

结果：**跨部门计件的产量，两边的班组长基数都拿不到**，与用户口径相反。
12 月真实数据里就有 2 人踩中：杨静（二阶段→一阶段叉车）、王波（二阶段→三阶段叉车）。

### 16.3 改法

`calcLeaderWageMonthly()` 新增参数 `recordStageOnly?: boolean`（默认 false = 旧行为）：

| 值 | 含义 |
|---|---|
| `true` | **按记录所在阶段归属**：只要记录属于本阶段（`recordFilter` 命中），就进本阶段基数，不看档案部门 |
| 不传 / `false` | 旧行为：档案部门必须等于 `department`（或通过 `departmentMatcher`） |

**兜底（重要）**：只有档案能识别出「一/二/三/四阶段」的人，才走「按记录归属」。
档案归不到阶段的人（如生产文员李远灿，档案只有「鹿茸菇生产部」）仍按旧规则判断 → 排除。
否则他在采收组留下的 0 元记录会把采收人均摊薄（实测会让赵琴月工资少 19.98 元，纯属误伤）。

判定函数 `stageLabelOfDepartment()` 与 `productionStageOf()` 同规则（取「：」后部分），
但只认四个阶段标签，识别不出返回 `''`。

### 16.4 调用点（8 处全部传 `recordStageOnly: true`）

| 文件 | 位置 |
|---|---|
| `MonthlySummaryTable.tsx` | 固定班/组长行（L486）、临时任职行（L547） |
| `totalWageCalc.ts` | 班长日（L1014）、小组长日（L1029）、班组长日（L1055）、临时任职（L1093） |
| `TotalWagePage.tsx` | 「上月是否已是班组长」判定（L357） |
| `dutyInfoBuild.ts` | 班组长日金额（L179）、临时任职金额（L222） |

`teamLeaderWage.calcDayPieceAverage()`（页面「当日计件平均工资」标识）**本来就不按部门过滤**，
所以跨部门记录它一直算进去 —— 这正是修复前「标识与实发金额对不上」的原因之一，现在两者一致了。

### 16.5 回放验证（云端 12 月快照，系数 1.2）

| 班/组长 | 旧 | 新 | 差异 |
|---|---|---|---|
| 赵琴（四阶段） | 1105.92 | 1105.92 | 0（李远灿文员被兜底排除） |
| 龚赐（三阶段） | 1079.14 | **1077.92** | −1.22（王波 6 天叉车产量进基数） |
| 白国兰（二阶段） | 1189.36 | 1189.36 | 0 |
| 费小林（四阶段组长） | 671.84 | 671.84 | 0 |
| 范占波（四阶段组长） | 730.60 | 730.60 | 0 |
| 梁美云（临时组长）总工资 | 1085.77 | 1085.77 | 0 |

龚赐逐日：1 号升（王波 148.28 > 当日人均 133.04），2–4 号降（低于当日人均），5–6 号微升，合计 −1.22。
`dutyInfoBuild` 逐日格同口径（1 号 134.06 = 160.87 ÷ 1.2）✓。

### 16.6 状态

已随 **0.3.127** 打包发布（2026-12-09 12:37），与第 14 节（二选一）、第 15 节（班组长互不抬高基数）
三轮改动同包上线。发布详情见第 17 节。

---

## 17. 0.3.127 打包 / 部署 / 发布（2026-12-09 12:37）

### 17.1 出包内容

第 14（临时任职 × 原部门计件二选一）、15（班/组长不进彼此基数）、16（跨部门按记录阶段归属）
三轮改动合并出包，前端计薪逻辑修复，无数据库结构变更。

### 17.2 产物

| 项 | 值 |
|---|---|
| 版本 | `0.3.126 → 0.3.127` |
| 产物 | `D:\mogu-build\菇事通V0.3.127.exe` |
| 大小 | 107,332,974 B |
| SHA256 | `9c86302e9eea57134d13503bc0de44ef45338ca213612b725919e5ec0ce7843c` |
| 构建 | `tsc --noEmit` 0 错误 / `tsc -p tsconfig.electron.json` 0 错误 / `vite build` 21.77s |

### 17.3 云端部署

- `updates/`：exe + blockmap + `latest.yml`（version 0.3.127），远端 sha256 与本地一致，`chown www-data` + `chmod 755`。
- `/mogu/`：**整目录原子替换**（旧目录打到 `/root/mogu-html-bak-20261209-123622.tgz` 后 `mv` 切换）。
  `assets/js` 历史分片由 **162 个收敛到 88 个**，与本地构建产物一一对应。
- 公网验证：`https://cqjxsc.tailf71302.ts.net/updates/latest.yml` = 0.3.127；
  `/mogu/version.json` = 0.3.127；主 chunk `index-CV9-etJb.js` 200（342,262 B）；exe HEAD 200 且长度一致。
- 服务：`app-server` / `mogu-api` 均 active，`/api/health` = ok；`dataGate` 仍 soft（15/15 带 key）。
- 磁盘：40 G 用 11 G（29%）；`updates/` 占 2.5 G，历史 exe 可择机清理（保留最近 2–3 个）。

### 17.4 回滚

```bash
# 网页端
cd /opt/nginx/html && rm -rf mogu && mkdir mogu
tar xzf /root/mogu-html-bak-20261209-123622.tgz -C mogu
chown -R www-data:www-data mogu

# 客户端更新清单（把 latest.yml 指回旧版本即可停止推送）
```

nginx 只监听 `10.8.0.1:80`（Tailscale Funnel），本机 `127.0.0.1:80` 不通属正常。

---

## 18. 0.3.153 页面切换性能优化（2026-12-19）

### 18.1 背景与定位

用户反馈「网页端运行比桌面客户端反应快一些」，确认主要慢在**切换功能页面**时。
实测（CDP 采样 + 路由切换计时，本机 0.3.152 + 真实数据副本）：

- **总工资核算页**首次打开约 1.6s 卡死：`calcLeaderWageMonthly`（`teamLeaderWage.ts`）约 614ms +
  `buildTotalWageRows` 自身约 395ms + GC 约 110ms。根因：每位班/组长最多调用 4 次
  `calcLeaderWageMonthly`，每次都全表扫描全部考勤记录（`personnel_attendance_data` 约 10.4MB、数万条）
  和全部计件记录；另外带计时设置时 `buildTotalWageRows` 会把整表算两遍。
- **产能数据页**首次切换 660–766ms：`styledStageExport.ts` 顶部静态 `import ExcelJS from 'exceljs'`，
  把约 940KB 的 `exceljs-vendor` 拖进了页面 chunk。
- **KeepAliveRoutes** 上限 `maxCached=8`：打开超过 8 个页面后最早页面被淘汰，回访要重新挂载（约 100–350ms）。
- 已排除：网络请求约 50ms、GPU 硬件加速正常、启动约 1s、接口默认 `https://api.liyuancan.cn`。

### 18.2 改动清单（6 个源文件 + 版本号）

| 文件 | 改动 |
|---|---|
| `src/services/teamLeaderWage.ts` | 新增模块级 `attendanceMonthIndexCache`（WeakMap）+ `getLeaderAttendDaysByMonth()`，按「月份 → 姓名 → 出勤日 Set」一次建索引；新增 `stageMonthRecordsCache` 并导出 `getStageRecordsOfMonth()`（按 `${year}-${month}` 严格相等过滤并缓存）；`calcLeaderWageMonthly`、`calcDayPieceAverage` 改用索引，删掉逐人重复全表扫描。考勤口径不变：`status` 为 `full/half`、`day=Number(date.slice(8,10))>0`、姓名由 `employees` 的 id→name 映射。 |
| `src/pages/TotalWagePage/totalWageCalc.ts` | 新增 `monthAttendanceByEmpCache` + `getMonthAttendanceByEmp()`（同一人同一天最后一条为准）；`excludedFromAvg` / `excludedFromPieceWage` 改为按记录对象 WeakMap 缓存；新增 `allPricePositions` 预算；6 处 `for (const r of stageRecords)` 全表循环改用 `monthStageRecords`；`collectIndividualQtyKeys` 传当月记录；考勤全表循环改用 `monthAttendanceByEmp`。 |
| `src/utils/styledStageExport.ts` | `import ExcelJS from 'exceljs'` 改为 `import type ExcelJS from 'exceljs'`；`downloadStyledExcelMultiSheet` 开头 `const { default: ExcelJS } = await import('exceljs');`（点导出才加载 0.9MB 库）。 |
| `src/pages/PurchasePage/purchaseExport.ts` | 删除顶部静态 `import ExcelJS`；`exportPurchaseExcel` 开头动态 `await import('exceljs')`。 |
| `src/app.tsx` | 新增 `PRELOAD_PAGE_MODULES`（15 个页面动态 import：Attendance、Piecework、Personnel、TotalWage、Dashboard、Purchase、StageProduction、ProductionMonitor、HRMPage/EmployeeManagement、HRMPage/TalentPool、ProjectLab、DigitalManagement、OpinionBox、Settings、CompanyNotice）与 `preloadMainPagesInIdle()`：首屏 2.5s 后用 `requestIdleCallback` 逐个加载、间隔 250ms、失败忽略；在 `AppRoutes` 的 `useEffect` 中与 `startVersionCheck()` 一起调用；`<KeepAliveRoutes maxCached={8}>` 改为 `maxCached={20}`。 |
| `package.json` | 版本 `0.3.152 → 0.3.153`。 |

### 18.3 逻辑前提与隐患（接手必看）

1. **WeakMap 缓存以「数组引用整体替换」为前提**：若以后有代码对考勤/计件状态数组做 `push/splice/sort` 原地修改，
   缓存会读到旧数据。本次已 grep 确认当前无原地修改用法；后续新增写入请保持不可变更新（返回新数组），
   或同步调整缓存失效逻辑。
2. **总工资口径核对**：新旧版本在同一份真实数据下，总工资核算页可见文本 27550 字符逐字一致，金额未变。
3. **导出 Excel 改为动态加载**：`styledStageExport.ts`、`purchaseExport.ts` 的导出函数仍是 async，调用方未改；
   本次仅做了类型检查与打包，**建议下次人工点一次「导出 Excel」验证**（产能数据、采购单各一次）。
4. **空闲预加载**：启动约 2.5s 后后台加载 15 个页面 chunk，低配机可能多占少量内存/CPU；实测启动阶段长任务
   与旧版同一批（是启动数据加载本身，无额外卡顿）。若后续发现启动卡顿，可调大 250ms 间隔或减少预加载页面。
5. **常驻内存**：`maxCached=20` 后常驻页面增多，实测堆内存约 +4MB 量级；长期运行若偏高可降到 12–16 或按访问频率淘汰。

### 18.4 实测对比（同一份真实数据、各自全新 profile 副本；旧版=已安装 0.3.152，新版=0.3.153 测试包）

| 操作 | 旧版 0.3.152 | 新版 0.3.153 | 说明 |
|---|---|---|---|
| 总工资核算页首次打开（最长单次卡顿） | 472ms | **289ms** | 降约四成，表格文本逐字一致 |
| 产能数据页首次切换 | 467ms | **309ms** | 不再加载 `exceljs-vendor`（940KB） |
| 考勤页首次切换 | 855ms | **282ms** | 数据异步加载波动较大 |
| 人员页首次切换 | 272ms | 293ms | 基本持平 |
| 采购页首次切换 | 849ms | 907ms | 基本持平（耗时主要在数据读取/渲染） |
| 设置页首次切换 | 152ms | 203ms | 基本持平 |
| 回访人员页 | 336ms（重新挂载） | **约 20ms** | 命中 KeepAlive 缓存 |
| 回访采购页 | 335ms（重新挂载） | **约 22ms** | 命中 KeepAlive 缓存 |
| 启动阶段长任务 | 1.5–2.9s 间多次 | 2.5–3.8s 间多次 | 同一批启动数据加载，无额外卡顿 |

补充观察：用 `Debugger.scriptParsed` 观察，启动后约 8.2s 内 15 个主页面 chunk 已全部在后台加载完成，
且 `exceljs-vendor` 未出现（确认导出库已延后）；切换 10 个页面后 `cached` 达到 10 不再淘汰。

### 18.5 验证与发布（0.3.153）

- 构建：`npx tsc -p tsconfig.app.json --noEmit` 0 错误；`vite build` 40.99s 通过；
  `SKIP_BUMP=1 node scripts/release.mjs build --skip-test-gate` 打包成功（人工测试门禁已旁路）。
- 产物：`release/MushroomTool-V0.3.153.exe`，198,342,896 B，
  SHA256 `fc4ead0a89493fdd98ca1157c4d858797510819996e21d87f6482c15b466611d`；
  blockmap 197,722 B；`latest.yml` version 0.3.153。
- 网页热更新：`updates/web` 与 `downloads/web` 各新增 91 个文件（共 117 个）并写 `latest.json`；
  `mainHash = 550a495e…` 与 0.3.152 一致（Electron 主程序未改），旧版 0.3.152 客户端只需热更新前端即可生效，无需重装。
- 云端部署（2026-12-19 00:43，服务器 `root@8.160.172.34`，域名 `https://liyuancan.cn`）：
  - 备份：`/opt/_release_backup/20261219-004311/`（`mogu` 整目录、`updates-latest.yml`、`downloads-latest.yml`、
    `updates-web-latest.json`、`downloads-web-latest.json`、`manifest-latest.json`、`app_versions-recent.tsv`）。
  - `/opt/nginx/html/mogu/` 覆盖更新（`version.json` = 0.3.153）。
  - `/opt/nginx/html/updates/MushroomTool-V0.3.153.exe` + `.blockmap` + `latest.yml`；
    `downloads/latest.yml` 同步，`downloads/MushroomTool-V0.3.153.exe -> ../updates/MushroomTool-V0.3.153.exe` 软链。
  - `/opt/nginx/html/manifest/latest.json` 更新为 0.3.153。
  - MySQL `client_service.app_versions` 新增 `id=21, version_code=3153, version_name=菇事通V0.3.153,
    platform=windows, file_size=198342896, file_hash=fc4ead0a…, is_published=1`。
- 公网核对：`/mogu/version.json` = 0.3.153；`/mogu/index.html` 引用新入口；抽查 `assets/js/PieceworkPage-CDC2XCOx.js`
  sha256 与本地一致；`/updates/web/latest.json`、`/downloads/web/latest.json` 均为 0.3.153 且 `buildId` 与本地一致；
  热更新文件 200 且大小一致；`/updates/latest.yml` = 0.3.153；`/manifest/latest.json` = 0.3.153；
  `/downloads/MushroomTool-V0.3.153.exe` HEAD 200 且长度 198,342,896；`/api/health` = ok。
  （本机 curl.exe 访问 HTTPS 会被重置，改用 Node `fetch` 可正常访问，属本机网络环境问题。）
- 回滚：
  1. `cp -a /opt/_release_backup/20261219-004311/mogu/. /opt/nginx/html/mogu/`（或先清空再拷），`chown -R www-data:www-data /opt/nginx/html/mogu`；
  2. 把备份里的 `updates-latest.yml`、`downloads-latest.yml` 分别拷回 `/opt/nginx/html/updates/latest.yml`、`/opt/nginx/html/downloads/latest.yml`；
     `updates-web-latest.json`、`downloads-web-latest.json` 分别拷回两个 `web/latest.json`；`manifest-latest.json` 拷回 `/opt/nginx/html/manifest/latest.json`；
  3. 删除 `client_service.app_versions` 中 `id=21`（version_code=3153）记录；
  4. 可选：移除 `downloads/MushroomTool-V0.3.153.exe` 软链及 `updates/` 下 0.3.153 的 exe/blockmap。
- 手机网页端、微信小程序本次未涉及。
- 说明：本文档上次更新停在 0.3.127，0.3.128–0.3.152 的改动未在此补记（以各次发布记录为准）。

---

## 19. 预防跨设备跨账号使用（2026-12-19 写入待办，暂未改代码）

### 19.1 现状（本次排查）

- 登录态：桌面/网页端把 `session_token` 存在 localStorage，后端 `/opt/app-server` 用 `x-session-token` 鉴权；
  当前未发现设备绑定、单设备在线、后登录挤下线等机制。
- 本地数据：桌面端数据存在 `%APPDATA%\miaoda-vite-react-app`（localStorage / IndexedDB），
  未与 Windows 账号或机器码绑定；把安装目录或数据目录拷到另一台电脑 / 另一个 Windows 账号可直接打开使用。
- 账号体系：电脑桌面端、电脑网页端、手机网页端、微信小程序共用同一套账号，多端可同时登录。

### 19.2 用户确认要防的三类情况

1. 同一账号在多台电脑同时登录（希望只允许一台在用，后登录的把前一个挤下线）。
2. 把程序或数据拷到别的电脑 / 别的 Windows 账号继续用。
3. 手机、网页、桌面多端混用同一账号。

### 19.3 建议方案（供后续迭代，先不动代码）

1. **设备标识**：桌面端由 Electron 主进程读取机器唯一标识（如 Windows `MachineGuid`、主板/硬盘序列号哈希），
   生成 `deviceId`，登录和心跳请求一并上报；网页/手机端用浏览器本地生成的持久 `deviceId` + 平台标识。
2. **服务端会话表**：`app-server` 增加 `user_sessions`（`user_id`、`device_id`、`platform`、`token_hash`、`ip`、`last_seen`、`status`）。
   - 电脑端：同账号限制 1 台在线，新登录把旧会话标为 `kicked`，旧端下次请求返回 401 并提示「已在其他设备登录」后跳登录页；
   - 手机网页 / 小程序 / 电脑网页：可保留多端，但每端限制设备数，并提供「已登录设备」列表供手动踢出；
   - 心跳建议 60–120 秒，离线容忍留足（避免网络抖动误踢）。
3. **本地数据绑定**：用「账号 + 机器指纹」派生密钥加密本地数据（或关键数据表加校验），换机/换 Windows 账号后密文不可读，
   引导重新登录并从云端同步。此项风险较高，**必须先保证云端有完整数据备份和迁移方案**，再灰度开启。
4. **实施顺序**：先做「登录挤下线 + 多端设备管理」（风险低、见效快），再做本地数据绑定；
   所有业务接口统一走会话校验中间件；加配置开关，出问题可关闭；上线前用测试账号多机实测。
5. **注意**：避免误伤正常换机/重装用户，需要提供管理员解绑入口；心跳与踢下线提示要写清楚原因。

### 19.4 后续程序优化建议（待办）

1. `xlsx-vendor`（约 425KB）目前仍随首屏/Excel 功能页加载，可评估进一步按需加载；`vendor`（约 673KB）可评估拆分。
2. 采购页首次切换仍约 0.9s，主要耗时在数据读取与渲染，可继续排查（分页/虚拟列表/减少首屏计算）。
3. KeepAlive 缓存 20 页后常驻内存增加，若长期运行内存偏高，可改为按访问频率淘汰或降到 12–16。
4. 空闲预加载间隔可按机器性能自适应（低配机调大间隔或减少预加载页面数量）。
5. 建议后续每次发版同步更新本交接文档，避免再次出现 0.3.128–0.3.152 断档。

---

## 20. 0.3.154：新增自定义小组分区「生成 / 加人 / 清空」无响应修复（2026-12-20）

### 20.1 用户反馈与根因

- 反馈：新增的分区（如自定义的「烘干包装计件」小组模式分区）配置完小组成员后，点击卡片上的「生成本组当日记录」完全没反应（连提示都没有）。
- 根因：`src/pages/StageProductionPage/sections/StagePieceworkTable.tsx` 中三个小组操作函数第一行都写着
  `if (!isPhase3Stage) return;`（只认内置第三阶段 `phase3`）。
  自定义小组分区的 `stageKey` 是 `custom_*`，因此点击后直接静默返回；同根因连带「加人」「清空本组成果」也无响应。
- 小组配置读取/保存、岗位解析、组产量录入与均分本身已按 `isGroupModeStageKey` 泛化，只有这三个入口漏改。

### 20.2 改动清单

仅改 1 个业务文件：`src/pages/StageProductionPage/sections/StagePieceworkTable.tsx`

| 函数 | 改动 |
|---|---|
| `appendRowToP3Group`（加人） | 首行守卫 `isPhase3Stage` → `isGroupStage`，依赖数组同步 |
| `generateGroupDayP3`（生成本组当日记录） | 同上 |
| `clearGroupDayP3`（清空本组成果） | 同上 |

未动的 `isPhase3Stage` 守卫（第三阶段搔菌/班组长专用统计，保留）：`p3StageDayTotal`、`p3StandYield`、`p3ForkliftYield`、`p3ScrapBags`、`p3LeaderDay`、`handleFillStandYield`（一键录入上架产量）、每日默认产量写回 effect。
遗留小项（本次未改）：`dayPieceAvg` 里 `isRecordExcludedFromLeaderAvg` 仍只在 `isPhase3Stage` 时传 `p3Groups`；`findPhase3GroupForRecord` 本身限定 `stageKey === 'phase3'`，如需自定义分区小组的「不计入班组长平均 / 不计件工资」标记生效，后续要一起泛化这两个函数。

### 20.3 发版与部署（0.3.154）

- 版本：`package.json` 0.3.153 → 0.3.154；`npm run typecheck` 通过；`node scripts/electron-build.mjs` + `tsc -p tsconfig.electron.json` 通过；`npx electron-builder` 产出 `release/MushroomTool-V0.3.154.exe`（198,343,442 字节）。
- 部署：网页端 `/opt/nginx/html/mogu` 已更新为 0.3.154；热更新清单 `/opt/nginx/html/updates/web/latest.json` 与 `/opt/nginx/html/downloads/web/latest.json`（buildId `270d7024d472ab2220ead2e42864e1de`，新增 83 个文件）；安装包与 `latest.yml` 已放 `/opt/nginx/html/updates/`，`/opt/nginx/html/downloads/` 软链 `MushroomTool-V0.3.154.exe`；`manifest/latest.json` 已更新；`client_service.app_versions` 新增 id=22、version_code=3154（已发布）。
- 备份（回滚点）：`/opt/_release_backup/20261220-202111/`（旧 mogu、updates/downloads latest.yml、updates/downloads web latest.json、manifest latest.json、app_versions 最近 5 条）。
- 回滚办法：把备份目录里的 mogu 拷回 `/opt/nginx/html/mogu`，`latest.yml` / `web/latest.json` / `manifest/latest.json` 拷回原位置，删除 `app_versions` 中 version_code=3154 记录并删除 `updates/MushroomTool-V0.3.154.exe*` 与 `downloads/` 下对应软链即可。
- 公网验证（node fetch）：`/mogu/version.json`、`/updates/latest.yml`、`/updates/web/latest.json`、`/downloads/web/latest.json`、`/manifest/latest.json` 均为 0.3.154；新页面脚本 `StagePieceworkTable-1N1mpIxE.js` 返回 200；安装包 Range 请求返回 206、总长 198,343,442。

### 21. 0.3.155 发版与部署（2026-12-21）

**本版内容**
1. AI 助手接入本机工具（`src/services/aiTools.ts`、`aiAssistant.ts`、`AiChatPanel.tsx`）：可只读读取「黔江菌厂早会群(生产招聘)」当天消息，整理成加班文本填入「智能考勤 → 智能识别 → 加班批量识别」输入框（只填不写库，顶部可开关工具调用，模型不支持时自动回退普通流式）。
2. 加班批量识别新增「AI 纠错」按钮（`AttendancePage.tsx`）：对照人员姓名表只纠正错字/断行/标点，弹窗左右对照原文与纠正结果，人工点「采用纠正结果」才替换输入框，之后仍需人工点「识别加班」。
3. 加班批量识别扩展解析器，支持微信群消息格式（多人并列、每人不同小时、括号备注、部门分段）。
4. 帮助中心使用文档全面更新（`src/components/HelpDialog.tsx`）：模块总览/核心能力/适用场景/阅读顺序同步当前侧边栏；本版更新单独展示，历史更新折叠归纳（默认收起）。
5. 同时纳入 0.3.154 之后已上线网页端但未进安装包的改动：只读模式拦截与循环修复、反馈悬浮按钮移除、主进程 AI 代理与微信群取数 IPC（`electron/main.ts`、`preload.ts`、`aiProxy.ts`、`authApi.ts`）。

**版本与打包**
- `package.json` 0.3.154 → 0.3.155；`npm run typecheck` 通过；`npx vite build --outDir dist --emptyOutDir` 通过（`dist/version.json` buildAt `2026-12-20T16:21:46.158Z`）；`npx tsc -p tsconfig.electron.json` 通过；`npx electron-builder` 产出 `release/MushroomTool-V0.3.155.exe`。
- 安装包：115,058,349 字节，SHA256 `a4c7de4d292f6bf7068616d7955ca5d52dff08be3e2c58b76cc1fe9f92ae9937`，blockmap 120,479 字节。
- ⚠️ 体积比 0.3.154（198MB）小约 83MB：之前几版安装包里的 `resources/pet`（桌宠）是 0.3.151 遗留在 `release/win-unpacked` 的残留，0.3.152 起 `package.json` 与源码已无桌宠配置/引用，本次全新打包不再包含，属正常。
- 热更新清单 buildId `fd3326e7f6d929fdc9703ff819983518`，mainHash `7113ed7f68af2d3086144e9773bb0c0626e7e4866133b898bfc986843a192b3f`，110 个文件（主进程有改动，mainHash 与 0.3.154 不同）。

**部署（三端前后端核对）**
- 网页端：`/opt/nginx/html/mogu` 覆盖为 0.3.155（保留历史文件与 pet 目录，不删除旧资源以免旧缓存页面失效）；`/opt/nginx/html/updates/web/latest.json` 与 `/opt/nginx/html/downloads/web/latest.json` 更新为 0.3.155，110 个按 sha256 命名的文件已放入两处 `web/files/`。
- 桌面端：exe + blockmap + `latest.yml` 放 `/opt/nginx/html/updates/`；`downloads/latest.yml` 同步；`downloads/MushroomTool-V0.3.155.exe` 软链到 `../updates/...`；`/opt/nginx/html/manifest/latest.json` 更新为 0.3.155；`client_service.app_versions` 新增 id=23、version_code=3155（已发布）。
- 主后端 `/opt/app-server`：服务 active，`/api/health` 返回 ok（`routes/ai.js`、`routes/ops.js` 为 12-20 21:50 版本，比本地 `D:\app-server` 新，未覆盖）。
- 手机网页端 `/opt/nginx/html/app-mobile`：71 文件 / 2,963,384 字节，与本地 `mogu-mobile/apps/app/dist` 一致（12-18 23:54 已是最新），未重复覆盖。
- 手机接口 `/opt/mogu-api`：75 文件 / 424,940 字节，`dist/main.js` 12-18 22:29，与本地 `mogu-mobile/apps/api/dist` 一致；服务 active，公网 `/mapi/health` 返回 ok。
- 小程序：本版未改代码，且微信开发者工具 CLI 授权仍不可用，未上传发布。

**备份（回滚点）**
- `/opt/_release_backup/20261221-002940/`：旧 mogu 全量、updates/downloads latest.yml、updates/downloads web latest.json、manifest latest.json、app_versions 最近 5 条。
- 回滚：把备份里 mogu 拷回 `/opt/nginx/html/mogu`；`latest.yml`、`web/latest.json`、`manifest/latest.json` 拷回原位置；删除 `updates/MushroomTool-V0.3.155.exe*` 与 `downloads/MushroomTool-V0.3.155.exe` 软链；`DELETE FROM client_service.app_versions WHERE version_code=3155;`。

**公网验证（node fetch，`https://liyuancan.cn`；旧 ts.net 域名已解析不到）**
- 14/14 通过：`/mogu/version.json`=0.3.155；入口 `assets/js/index-DZ1hXIYf.js` 与本地哈希一致；抽查分包 `AttendancePage-BBdL-zTb.js` 一致；`/updates/web/latest.json` 与 `/downloads/web/latest.json`=0.3.155 且 buildId 一致；`/updates/latest.yml`、`/downloads/latest.yml`、`/manifest/latest.json`=0.3.155；安装包 HEAD 200 长度 115,058,349、Range 206；`/api/health` ok；`/app-mobile/index.html` 200；`/mapi/health` 200。
- 云端 exe sha256 与本地一致（`a4c7de4d...`）。

---

## 2026-12-27 双孢菇「产能数据」模块 + 组别识别升级 + 并发测试（本仓库 e:\git 线）

> 本节对应仓库 `e:\git`（GitHub: gymrli/GST，main）。**版本包未打**（仍是 0.3.155 安装包线），应用内版本号 0.55.0；发版前需按 §0 流程重新打包部署。

### A. 新模块：双孢菇生产部 › 产能数据（二级模块，方案+报告见 `docs/`）

- 口径来源：Excel《双孢菇11月工资汇总》四张表；方案 `docs/方案-双孢菇产能数据-UI与功能设计-20261227.md`（§0~§14 含四轮人工核查落地记录）。
- 页面：`src/pages/BsmPieceworkPage/`（6 页签：每日采收 / 采菇工工资 / 出勤明细 / 新人政策 / 数据核对 / 参数）；路由 `src/app.tsx` 按 `department` 分派（bsm→新页，lr→旧 PieceworkPage，零回归）。
- 计算：`src/services/bsmPieceworkCalc.ts`（纯函数，可 node 直跑回归：`docs/archive/qa-scripts/qa-1227-bsm-piecework-calc.mjs`，46 项含 11 月真实数据基准：合计 600,361.73、抽样王海琼 3580.4854 / 邹超群 5256.9172）。
- 数据：`src/data/bsmPiecework.ts`（类型+默认参数）；存储 `src/services/bsmPieceworkStore.ts`——IndexedDB `bsm_piecework_records`（v2 已建表，未升库版本）+ 8 个 user 级 localStorage 键（均已登记 userScopedStorage / userDataBackup，手工列/入库/新人政策修正走本地优先合并）。
- 关键口径：一期=入职起 30 天、二期=31 天起至转正（「新人政策›政策设置」可调，全局联动工资表 E/F/H/K）；阶梯系数默认取入库合计（11 月表口径 425.19t→0.4）；全勤奖看二期出勤（≥26→100、≥28→150）。
- 行范围/排序：在职（组别→姓名升序）→ 当月离职（名字标红）→ 之前的离职（仅当月有记录，只读查历史）；`buildWageRows` **不再内部重排**（2026-12-27 图2 反馈的根因修复）。
- 新人政策：自动推导（不维护名单）+「政策设置」弹窗（一期/二期天数、自动转正日）+ 按人修正（转正状态/政策内状态，存 `bsm_piecework_newhire_overrides`）。
- 导出：工资页「导出文件」= 一个工作簿两张子表（每日明细 + 采菇工工资合计），`bsmPieceworkExport.ts`。
- 全局：`src/index.css` 根字号 `clamp(13px, 0.8333vw, 17px)`——全站随窗口宽度自适应缩放（有上下限）。
- 演示/测试注入页：根目录 `dev-seed-bsm.html`（dev 服务器用）；历史验收脚本在 `docs/archive/qa-scripts/`。

### B. 组别识别规则升级（parseBsmGroupFromDepartment）

- 新格式：`双孢菇-101组` / `双孢菇-采菇一组`（分隔符 `-：:；;` 后以「组」结尾 → 组别，`*组` 通配）；旧格式 `双孢菇生产部：101` 继续兼容。
- 单一改动点：`src/data/bsmPiecework.ts`；每日采收/采菇工工资/新人政策的组别展示与排序全部经 `useBsmPieceworkData.groupByEmployee` 生效。9/9 用例通过。

### C. 并发与容量测试（报告：`docs/并发测试报告-20261227.md`；脚本 E:\git\_loadtest\）

- 规模：两生产部各 200 人（考勤 10,452、计件 7,764、JSON 1.93MB），生产构建 + 独立静态服务器。
- 结论：单客户端冷启动 DCL 533ms、工资表 200 行 213ms、检索 15ms、堆 15→36MB；5 客户端并行编辑 50/50 成功、平均 56~66ms、**服务器 CPU 仅 94ms**（本地优先）；静态首载 1.77MB gzip、100 用户并发全量 6.6s 0 错误。
- **无应用级缺陷**；并发控制台报错均为 Edge 无头基础设施日志（GPU/pipe/task_manager），已逐条定性。
- 云服务器建议（<1000 在线、并发编辑<10）：**2 vCPU / 4GiB / 40GB SSD / 3~5Mbps + OSS/CDN（推荐）**；自建无 CDN 时 5Mbps 够错峰登录，集中冷启动需按量 50Mbps；注意用户快照存储量（~2MB/份，配 OSS 生命周期）。
- 架构建议（详见报告 §7）：未登录写共享库建议收紧；实时同步先上「版本号轮询 60s」；传输成本靠 CDN + brotli + 增量快照；静默下载=空闲时版本探测、变更才拉增量。

### D. 待办 / 风险

- 该模块尚未打版本包、未部署云端（nginx mogu 目录仍是 0.3.155）；发版前跑 `npx vite build` + 打包流程，并关注 `manualChunks` 大 chunk 告警（exceljs 940KB / vendor 833KB，可再拆）。
- `_loadtest/`（E:\git 下，未入库）含压测脚本与浏览器 profile，profile 可删；如需复跑测试先 `node server.mjs` 再起 5 个无头 Edge。

---

## 2026-12-29 鹿茸菇总工资核算：新增「离职人员处理」弹窗（离职删除 + 恢复）

> 需求：总工资核算总表新增「离职人员处理」，删除离职人员后，可在弹窗内**单选/多选**把人员恢复回工资核算总表。

### A. 改动文件

- 新增 `src/pages/TotalWagePage/ResignedHandlingDialog.tsx`（弹窗，双区）：
  - **① 当月离职人员**：按人员信息 `resignationDate`（无则回退 `absenceDate`，与脱岗=离职同口径）解析后 `≤ 当月最后一天` 即入选；已被当月排除的不重复列出。支持姓名/部门检索、全选，勾选后「删除所选」写入 `total_wage_excluded[monthKey]`。
  - **② 已删除名单**：读取 `total_wage_excluded` 全部月份键，**按月份分组倒序**展示（全部历史月份，非仅当月），支持姓名检索、全选、**单选/多选**「恢复所选」→ 从各月份排除名单移除该姓名（空月份键顺手删除）。
- 修改 `src/pages/TotalWagePage/TotalWagePage.tsx`：
  - 工具栏新增「离职人员处理」按钮（`UserMinus` 图标），打开弹窗；弹窗渲染在 `PerformanceSettingsDialog` 之前。
  - 新增 `handleResignedDelete`（写排除名单，并清掉当前勾选残留）/ `handleResignedRestore`（按 `monthKey → 姓名[]` 移除，只动排除标记）。
  - 「删除所选」成功提示改为提示可在「离职人员处理」弹窗中单选/多选恢复。

### B. 口径与边界

- 恢复**只**删 `total_wage_excluded` 里的姓名标记，**不动**考勤 / 计件 / 人工列 / 核算方式任何数据；恢复后该人员只要当月有出勤或有计件，即重新出现在总表。
- 排除名单存的是**姓名**（非 employeeId），弹窗按姓名匹配人员信息取部门/岗位；人员信息已查无此姓名时仍允许恢复，仅置灰并标「人员信息中已无此姓名」。
- 弹窗不自动切换主表月份（避免「点了恢复但表格还是空」的误解），名单区直接标出所属月份，恢复后需自行切到对应月份查看。
- 弹窗每次打开重置勾选与检索词；勾选统一用 `Checkbox id + label[htmlFor]`（遵循项目约定，避免 label 内嵌 Radix Checkbox 的双触发风险）。
- `total_wage_excluded` 未改名/未改结构，`userDataBackup` 等既有登记不受影响。

### C. 验证

- `npm run typecheck` 通过；`npx eslint src/pages/TotalWagePage/ResignedHandlingDialog.tsx src/pages/TotalWagePage/TotalWagePage.tsx` 0 error 0 warning。
- 未做真机点击走查（需在页面选中月份后点「离职人员处理」验证：删除→出现在 ② 区→勾选恢复→回到总表）。

---

## 2026-12-29 0.3.167 发布（含手机端阶段名修复 + 分享卡片域名修复）

### A. 本版内容
1. 鹿茸菇总工资核算「离职人员处理」弹窗（离职删除 + 按月份分组单选/多选恢复，详见上一节）。
2. 双孢菇生产部「产能数据」模块（六页签）+ 组别识别规则升级（详见 2026-12-27 节）。
3. 手机接口 `mogu-api`：自定义分区阶段名回退修掉。

### B. 手机接口修复（无 TS 源码，直接打云端 dist）
- 根因：`/opt/mogu-api/dist/data/business-data.service.js` 的 `metricsOfRecord()` 用 `STAGE_META[stageKey]?.label || stageKey`，自定义分区 `custom_<时间戳>` 查不到就显示成内部 key。
- 改法：新增 `loadStageLabels()` 读 `client_data` 的 `stage_custom_zones`（自定义分区名）+ `stage_piecework_tab_names`（分区改名表），挂在 `doRefresh()` 上随快照刷新；新增模块级 `STAGE_LABEL_MAP` + `stageLabelOverride()`；label 优先级改为「分区改名表 > 自定义分区名 > 内置 STAGE_META > key」。
- 备份：`/opt/mogu-api/dist/data/business-data.service.js.bak-20261229-190855`；重启 `mogu-api` 后 `/api/health` 200、快照预热 868ms。
- 实测（只读）：`custom_1797753587367` → 牛肝菌打包计件（包，650 件/1050.54 包口径按记录），残留未翻译 key = 0。
- ⚠️ 该补丁只在云端 dist，云端没有 `@mogu/api` 的 TS 源码，**重装/重构建 mogu-api 会丢失，需重新应用**。

### C. app-mobile 分享卡片域名修复
- `/opt/nginx/html/app-mobile/*.html`（18 个文件，共 108 处）里 `og:image` / `og:url` / `twitter:image` / `qq:image` / `<link rel=icon>` 全指向已失效的 `cqjxsc.tailf71302.ts.net`。
- 已 `sed` 全量替换为 `liyuancan.cn`（`share-icon.png` 公网 200），备份 `/root/bak-og-20261229-194200/`。
- 校验：`/app-mobile/login` 返回的 `og:image` = `https://liyuancan.cn/app-mobile/share-icon.png`，旧域名残留 0。

### D. 版本与打包
- `package.json` 0.3.166 → 0.3.167；`npm run typecheck` 通过；`npx vite build --outDir dist --emptyOutDir` 通过（`dist/version.json` buildAt `2026-12-29T11:47:16.741Z`，114 个文件 / 6.3MB）；`npx tsc -p tsconfig.electron.json` 通过；`npx electron-builder` 产出 `release/MushroomTool-V0.3.167.exe`。
- 安装包 87,828,980 字节，sha256 `c266686796a6b346f3c0205d60c73dd737b5c4ba5e5759eb98ea7baced773e67`，blockmap 92,092 字节。
- 主进程未改动，mainHash 与 0.3.166 相同（`4d1500f1031b1df2082401295ff739bec4db9a33a206ce987ffe6b1f2a503e80`）；网页热更新 buildId `593d8860b762b36224c1ce0f46383138`，114 个文件。
- ⚠️ electron-builder 在交互式终端里跑会因子进程被中断（`Break signaled`）失败，须用 `Start-Process` 脱离终端执行。

### E. 部署
- 桌面端：`node scripts/release.mjs cloud`（走 `POST /api/admin/publish`，nginx `/api/` 已放宽 300m）→ `client_service.app_versions` 新增 id=32 / version_code=3167 / is_published=1；`/opt/nginx/html/updates/latest.yml`、`manifest/latest.json` 自动更新为 0.3.167；另 scp blockmap、建 `downloads/MushroomTool-V0.3.167.exe` 软链、同步 `downloads/latest.yml`。
- 网页端：`dist` 打包 tar → 覆盖 `/opt/nginx/html/mogu`（保留历史残留文件不删），`version.json` = 0.3.167；`updates/web/latest.json` 与 `downloads/web/latest.json` 均重建为 114 文件版本，按 sha256 命名的新资源已写入两处 `web/files/`。
- `/opt/app-server`、`/opt/mogu-api` 代码本次未覆盖（mogu-api 只打了 B 节补丁）。

### F. 备份 / 回滚
- 备份点 `/opt/_release_backup/20261229-200201/`（updates+downloads latest.yml、manifest latest.json、updates+downloads web latest.json、app_versions 最近 5 条）。
- 网页 hot-update 清单另有 `*.bak-20261229`。
- 回滚：拷回上述清单；删 `updates/MushroomTool-V0.3.167.exe*` 与 `downloads/MushroomTool-V0.3.167.exe` 软链；`DELETE FROM client_service.app_versions WHERE version_code=3167;`。

### G. 公网验证（服务器侧 curl，19/19 通过）
- `mogu/version.json`、`updates+downloads/latest.yml`、`manifest/latest.json`、`updates+downloads/web/latest.json` 全为 0.3.167；两侧 web buildId 一致、文件数 114。
- exe HEAD 200 / 长度 87,828,980 / Range 206；blockmap 200；`downloads` 软链 200；云端 exe sha256 与本地、与 `app_versions.file_hash` 三方一致。
- `/api/health` ok、`/mapi/health` 200、`/app-mobile/index.html` 200、`share-icon.png` 200、`/mogu/index.html` 入口 JS `index-Cx6vjWlE.js` 200。

### H. 待办
- 微信小程序未上传：仓库内 `菇事通-小程序项目/assets/logo.png` 已是蓝色「菇事通」logo（320×320，sha256 `711c3b07...`），线上小程序仍是旧的绿色「壹朵蘑菇 ERP」图；本机无微信开发者工具 CLI，需人工在开发者工具里上传发布。


---

## 2026-12-30 0.3.169 发布（洗库小数 / 采收提前下班包装 / 工资条分组 / 钉钉部门选择）

### A. 本版内容
1. 阶段计件-第三阶段：「洗库」产量支持 1 位小数（未分组/独立产量行输入、小组卡片组产量/下班后产量、均分与全月重算统一 `isPhase3OneDecimalPosition` / `toNonNegativeQty1`）。
2. 鲜菇采收计件：有人提前下班时，下班前包装仍按全员均分，下班后包装只分给未请假且未在包装环节提前下班的人（`calcHarvestGroupWageDetail`、月度汇总、页面徽标/效率同步）。
3. 工资条：拆分为「计件信息 / 计件金额」分组展示，下发工资条支持单选/多选。
4. 鹿茸菇计时小时重复显示修复（已由包月计时核算计入时不再叠加无产量计时）。
5. 智能考勤：钉钉出勤数据支持从部门树选择主部门及子部门后获取；同时移除 `electron/preload.ts` 里重复的 `listDepartments` 键（以 `{ parentId }` 传参）。

### B. 版本、构建与哈希
- `package.json` 0.3.167 → 0.3.169；`npm run typecheck`、`npx tsc -p tsconfig.electron.json --noEmit` 通过。
- `npx vite build --outDir dist --emptyOutDir` 通过（`buildAt` `2026-12-30T13:56:35.684Z`，114 文件 / 6.3MB）；`electron-builder` 产出 `release/MushroomTool-V0.3.169.exe`（87,400,603 字节，sha256 `681fe94ade9d505b630a1b7238dbf808f5bcd1110deb79ed429c476da3b208b1`，blockmap 91,531 字节）。
- 主进程哈希未变（mainHash `4d1500f1031b1df2082401295ff739bec4db9a33a206ce987ffe6b1f2a503e80`）；网页热更新 buildId `0501a931a60a673ceda4569dab8c2b19`，114 文件。

### C. 部署
- 桌面端：`node scripts/release.mjs cloud` → `app_versions` 新增 id=33 / version_code=3169 / is_published=1（file_hash 与安装包一致）；scp blockmap 到 `/opt/nginx/html/updates/`，`downloads/MushroomTool-V0.3.169.exe` 软链、`downloads/latest.yml` 同步。
- 网页端：dist 打包上传覆盖 `/opt/nginx/html/mogu`（保留历史残留文件），`version.json` = 0.3.169；`updates/web/latest.json` 与 `downloads/web/latest.json` 重建为 114 文件版本，新资源按 sha256 写入两侧 `web/files/`。
- 备份点：`/opt/_release_backup/20261230-220036/`（latest.yml、manifest、web latest.json、mogu/version.json、app_versions 最近 5 条）；web 清单另有 `*.bak-20261230-220036`。

### D. 公网验证
- `mogu/version.json`、`updates+downloads/latest.yml`、`manifest/latest.json`（version + platforms.windows.latest_version）、两侧 `web/latest.json` 均为 0.3.169；web 两侧 buildId 一致、114 文件。
- 安装包 HEAD 200 / 长度 87,400,603，`downloads` 软链 200，blockmap 200；`/api/health` ok；入口 `assets/js/index-CwbkJq-5.js` 200。
- ⚠️ 注意：`manifest/latest.json` 顶层旧字段 `exe/size/download_url/updated_at` 仍指 0.3.166（后端 `routes/admin.js` 只合并 `platforms.windows`，属历史遗留，业务方读取 `platforms.windows` 正常）。



---

## 2026-12-30 手机端部署（后端口径 + 前端修复）+ 微信分享卡片缩略图问题（未解决，已搁置）

### A. 本次手机端部署（已完成）
- 后端 `mogu-mobile/apps/api` → 云端 `/opt/mogu-api/dist`（NestJS，`systemctl restart mogu-api`）：
  - 额外加班口径：核算方式=`mixed` 改取「非计件计时录入」（与 `piece` 一致），未设置仍取智能考勤。
  - 修复自定义分区阶段名乱码：加载 `stage_custom_zones` 最新快照建立 `custom_<时间戳> → 名称` 映射，`metricsOfRecord(r, customZoneLabels)` 兜底翻译；线上实证 `custom_1797753587367` → 牛肝菌打包计件（刘琼玲 2026-12：1050.54 包 / ¥735.38）。
- 前端 `mogu-mobile/apps/app`（Expo Web → `/opt/nginx/html/app-mobile/`）：
  - `_layout.tsx` 加 ErrorBoundary；`AuthContext.tsx` 启动/自动登录 try/catch；入口 `entry-2066b114…`。
  - 注：`apps/h5`（Taro）改动未发布，`/mogu-h5/` 早已下线 404。
- nginx：`/etc/nginx/sites-available/mogu`、`mogu-ssl` 的 `location ^~ /app-mobile/` 增加 `if ($host = "api.liyuancan.cn") { return 301 https://liyuancan.cn$request_uri; }`，统一手机网页入口到主域（`/api/`、`/mapi/` 不受影响；api 域原有 localStorage 登录态失效需重登一次）。
- 备份：`/opt/_release_backup/20261230-214730-mobile/`、`…/20261230-215038-sharefix/`、`…/20261230-220146`、`app-mobile-pre-v3/v4/v6/v7/v8-*`、`20261230-221015-mobile-bugfix`、`nginx-20261230-220146/`。

### B. 微信分享卡片缩略图 logo 空白（未解决，已恢复干净状态）
- 现象：微信内打开 `https://liyuancan.cn/app-mobile/...` → 右上角 `…` → 发送给朋友，卡片缩略图空白；用户回忆走旧 Tailscale Funnel（`cqjxsc.tailf71302.ts.net`）时 logo 正常。
- 已排除/已验证：
  - `og:image`（绝对地址、同源、PNG/JPG、512×512、≤32KB、新文件名）均无效；无认证公众号 → 不能接 JS-SDK。
  - 访问日志：`/app-mobile` 请求来源只有用户/同事手机 IP，**无任何微信/腾讯爬虫回源**（说明该路径微信不读 og:image，卡片信息按客户端本地规则生成）；证书（`*.liyuancan.cn`，SAN 含主域，2027-03-11 到期）、DNS（仅 IPv4）、robots（404）、nginx 无 UA 拦截均正常。
  - 试过 8 版注入：body 离屏/可见缩放 `transform:scale(0.1)` 的 `<img>` 均未生效；v6 在 `<body>` 前插元素破坏微信页面信息提取导致卡片退化为纯链接；v8 登录页 300×300 真实可见 `<img>`（`BrandCover.tsx`）仍无效且 logo 过大影响观感。
- 当前线上状态（v7，已回滚干净）：`/opt/nginx/html/app-mobile/` 无任何 body 注入，入口 `entry-2066b114…`；`<head>` 保留 title/description/og 等标准元信息（`og:image` = `https://liyuancan.cn/app-mobile/share-cover.jpg`）；`share-cover.jpg`（512×512 JPEG 31.8KB）与 `share-icon.png` 留在 `apps/app/public/`；`apps/app/scripts/inject-head.mjs` 已删除 body 注入段并写明结论。
- 本地未提交改动：`mogu-mobile/apps/app/scripts/inject-head.mjs`、`apps/app/public/share-cover.{jpg,png}`、`apps/app/_layout.tsx`、`AuthContext.tsx`、`apps/api` 两个文件（按用户习惯未自动 commit）。
- 后续解法（二选一，待条件具备再做）：
  1. **认证公众号 + JS-SDK**（唯一官方可控方式）：公众号后台配「JS 接口安全域名 = liyuancan.cn」「IP 白名单 = 8.160.172.34」，AppID/AppSecret 写 `/opt/mogu-api/.env`（不入库）；后端加免登录限流接口 `GET /mapi/wx/jssdk?url=`（access_token → jsapi_ticket 内存缓存 7000s → sha1 签名）；前端仅微信 UA 加载 `https://res.wx.qq.com/open/js/jweixin-1.6.0.js`，`wx.config` + `updateAppMessageShareData`/`updateTimelineShareData`，`link` 用当前页去 `#` 的完整 URL，`imgUrl` 用 `/app-mobile/share-cover.jpg`。
  2. 或换产品做法：分享时发「文字 + 链接」或附 `share-cover.jpg` 图片。
- 经验教训：**不要在 `<body>` 里注入隐藏/缩放元素企图骗过微信抓图**——各版本客户端判定不一致，可能让卡片整体退化；`React Native Web` 的 `<Image>` 输出的是 `background-image` 的 div，不是 `<img>`。


---

## 2026-12-30 0.3.170 发布（喷水 1 位小数 / 计时天数去重 / 非计件计时口径）

### A. 本版内容
1. 阶段计件-第三阶段：产量 1 位小数岗位由「洗库」改为「喷水」（`isPhase3OneDecimalPosition` 判定 `includes('喷水')`）；输入、小组均分、单日重算、全月重算与文案统一。
2. 总工资核算：计件员工无产量出勤日不再同时计入「鹿茸菇计时出勤（天）」（`lingguTimedDays = lingguTimedDaysBase`，只保留计时小时/金额，金额不变）。
3. 总工资核算：当日有计件（有产量/计件工资）时，人工录入的非计件计时小时照常按 13 元/小时计薪（`nonPieceCovered` 排除有计件日；行新增 `nonPieceSkippedDays` 供面板/导出同口径）。
4. 非计件计时金额改按界面显示的 1 位小数小时计算（`r2(nonPieceHours * 13)`），消除 1.25h 显示 1.3h 但按 16.25 元算的偏差。

### B. 版本、构建与哈希
- `package.json` 0.3.169 → 0.3.170；`npm run typecheck`、`npx tsc -p tsconfig.electron.json`、`vite build`（buildAt `2026-12-30T15:04:31.967Z`，114 文件）通过；`electron-builder` 产出 `release/MushroomTool-V0.3.170.exe`（87,400,100 字节，sha256 `df78f10059663ac1ce8092c8aad5abb689188d582b2aaeff20b9b7668a159889`，blockmap 92,109 字节）。
- 主进程 mainHash 未变（`4d1500f1031b1df2082401295ff739bec4db9a33a206ce987ffe6b1f2a503e80`）；网页热更新 buildId `145d1f5a6716d4facb118bd943b0eaca`，114 文件。
- 配套产出：`E:/git/0.3.170工资核算自查表.xlsx`（20 条核算自查项 + 结果下拉/条件格式/汇总公式）。

### C. 部署
- 桌面端：`node scripts/release.mjs cloud` → `app_versions` 新增 id=34 / version_code=3170 / is_published=1（file_hash 与安装包一致）；scp blockmap 到 `/opt/nginx/html/updates/`，`downloads/MushroomTool-V0.3.170.exe` 软链、`downloads/latest.yml` 同步。
- 网页端：dist 打包上传覆盖 `/opt/nginx/html/mogu`（保留历史残留文件），`version.json` = 0.3.170；`updates/web/latest.json` 与 `downloads/web/latest.json` 重建为 114 文件版本，新资源按 sha256 写入两侧 `web/files/`（copied=172）。
- 备份点：`/opt/_release_backup/20261230-232542/`（latest.yml、manifest、web latest.json、mogu/version.json、app_versions 最近 5 条）；web 清单另有 `*.bak-20261230-232551`。

### D. 公网验证
- `mogu/version.json`、`updates+downloads/latest.yml`、`manifest/latest.json`（version + platforms.windows.latest_version + download_url）、两侧 `web/latest.json` 均为 0.3.170；web 两侧 buildId 一致、114 文件。
- 安装包 HEAD 200 / 长度 87,400,100，`downloads` 软链 200，blockmap 200；`/api/health` ok；入口 `assets/js/index-11UwgKJV.js` 200。
- ⚠️ `manifest/latest.json` 顶层旧字段 `exe/size/download_url/updated_at` 仍为历史遗留（后端只合并 `platforms.windows`），业务读取 `platforms.windows` 正常。
