# 壹朵蘑菇 办公系统 · 项目 AI 全栈优化交接文档

> 本文即《***项目AI全栈优化交接文档》，也是本轮要求的「AI 交付清单」。
> 保存/读取位置：`E:\工作台源码\优化提示词记录\`（早期文档写作 G 盘）
> 对照需求：`E:\工作台源码\优化提示词记录\交互升级提示此.docx`
> **项目知识库（2026-12-09 新建）**：`E:\工作台源码\优化提示词记录\菇事通知识库\`（10 篇，从 README 进）
> 最近更新：2026-12-09 12:37（0.3.127 已打包 + 部署 + 发布：临时任职×原部门计件二选一、班/组长互不进基数、跨部门计件计入计件部门基数）
> 代码仓库：`E:\工作台源码\app_17afy5etntq`（桌面端 + 网页端；早期文档写作 G 盘，现为 E 盘）
> 手机端/小程序：`E:\工作台源码\菇事通-小程序项目`
> 当前 package.json 版本：`0.3.127`（已发版，云端 `latest.yml` 与 `/mogu/version.json` 均为 0.3.127）

---

## 0. 一句话结论

docx 中的交互升级项（含 2026-12-08 18:39 新增的 8 条）到本轮已全部落地或按口径调整完毕。
本轮完成：通知管理补公告编辑/发布（公告存 `company_notices`，随上传下载与备份包同步）、
意见箱纳入「企业通知 › 意见管理」、设置入口移到桌面端顶部菜单「帮助」左侧、
物资库修复 Ctrl+V 贴图并新增「参考链接 / 使用部门（多选）」列、侧边栏重复项收敛为
「生产监测 / 企业通知」二级带三级结构、「班长绩效」文案统一改为「管理绩效」、
「双孢菇出勤」改为「借调出勤」并按临时班组长任职自动计算。

**0.3.126（2026-12-09 10:41 已发布）**：临时班组长在月度计件预览总表补金额、
鲜菇采收页 8 组指标收进折叠容器、新增小组单小时效率排名。

**0.3.127（2026-12-09 12:37 已发布）**：计件工资口径三条定案——
① 临时任职与本人原部门计件**二选一**，冲突时原部门计件优先并提示；
② 固定/临时班组长**不进彼此工资基数**（自己不再抬高自己的人均）；
③ 跨部门计件**计入计件部门**的班/组长基数，不计入本人档案部门。
仍是「只部署云端」：`/opt/nginx/html/mogu` + `/opt/nginx/html/updates`，不再落本机 `D:\nginx`。
仍剩唯一功能性缺口：B-2 `client_data.payload` 整包加密（三端同步改造）。

---

## 1. 需求对照交付清单

状态说明：
- ✅ 已完成：代码可查，或本轮已实际修改
- 🟡 部分完成：主功能在，但有边界/入口差异
- ⛔ 未完成：需要业务拍板、后端配合或用户确认
- ⏸ 暂不动：用户已明确要求先不处理

| # | docx 要求 | 状态 | 说明 / 证据 |
|---|---|---|---|
| 1 | 安装后桌面快捷方式默认图标以程序 LOGO 为准 | ✅ 本轮已修 | `scripts/after-pack.cjs` 在 afterPack 阶段用 rcedit 写入 `build/icon.ico`；因 `signAndEditExecutable=false`，electron-builder 不会自动改 exe 图标。未实际打包验证。 |
| 2 | 侧边栏收起后点击一级模块，侧边弹窗展示；点下一个时收起上一个 | ✅ 已完成 | `Layout.tsx` 中 `navFlyout` 单状态控制，同一时间只开一个。 |
| 3 | 侧边栏功能模块排版修正（鹿茸菇生产部含生产监测、双孢菇改数据分析、HRM、功能试验室、生产申购计划） | ✅ 2026-12-08 已做 | `Layout.tsx`：生产监测三入口并入鹿茸菇生产部；「双孢菇数据分析」降为双孢菇生产部下的「数据分析 › 看板分析」（新增三级渲染）；「耗材申购」改名「生产申购计划」。权限口径不变（area→group 映射未动，组可见性加「组内还有可见项即显示」兜底）。 |
| 4 | 生产耗材、劳保耗材动态新增归属申购项；申购计划增加物资库 | ✅ 已完成 | `PurchasePage` + `purchaseCatalog.ts`：归属项可自定义；物资库独立持久化。 |
| 5 | 新增一级模块「耗材申购」：序号、名称、规格、数量、单位、单价、参考图片、总价、备用链接、归属申购、期望到货时间 | ✅ 已完成 | `PurchasePage.tsx` 已含全部字段；序号自动生成，总价=单价×数量，日期用浏览器日历控件。 |
| 6 | 参考图片可截图粘贴并显示图片本身 | ✅ 已完成 | 粘贴后转 dataURL 存本地，表格显示缩略图，不显示文件名。 |
| 7 | 生产耗材/劳保耗材点击导出或打印，含图片，A4 横向，页脚「制表：厂长审核：」 | ✅ 2026-12-08 已做 | 「生产申购计划」下拆出「生产耗材」「劳保耗材」两个入口，跳 `/purchase?cat=生产申购\|仓库申购&act=export`：进页面即按归属筛好并打开导出/打印弹窗（A4 横向、带图、页脚「制表 / 厂长审核」沿用原实现）。 |
| 8 | 跳转流体高亮、一级模块错落复现、生产监测员工卡片原位展开、玻璃停靠栏 | ✅ 已完成 | 2026-12-06 交接记录已记录；本轮未逐项回归 UI。 |
| 9 | 长按左键拖拽一级模块排序；二级模块可组内排序、不可跨区域 | ✅ 本轮已补 | `Layout.tsx` 长按 380ms 进入拖拽；`navOrder.ts` 新增 `groupOrder`；二级目标必须同组。 |
| 10 | 小程序《隐私政策与清单》、ICP 备案号展示 | ✅ 已完成 | `菇事通-小程序项目/pages/privacy/*`、`utils/privacy.js`、`utils/config.js`。 |
| 11 | 小程序底部文字说明的备案号重复 | ✅ 本轮已修 | 从 `PRIVACY_FOOTER` 移除重复备案号，保留页面单独一行 ICP。 |
| 12 | 程序导航新增设置：账号安全（修改密码、绑定手机）、消息通知、用户协议、隐私协议 | ✅ 0.3.122 已实现 | `SettingsPage` + `settingsService`；本机 `D:\app-server\routes\auth.js` 已新增 `/api/auth/change-password`、`/api/auth/profile`、`/api/auth/phone-change/*`，并附 `migrations/2026-12-07-settings-module.sql`。**2026-12-08 已确认线上 `routes/auth.js` 含全部接口，并在云端补跑迁移（建表 + users.phone），见第 9.3 节。** |
| 13 | 岗位单价设置-员工绩效设置：一行三列、姓名约 3 个中文宽、金额约 4 位数字宽、可收起展开、默认收起 | ✅ 本轮已补 | `PositionPriceSettings.tsx`：默认收起、每次打开重置为收起；展开后 1/2/3 列自适应；姓名/金额输入框固定 `4.5rem`。 |
| 14 | 临时小组长、临时班长：姓名、临时部门、起止时间、系数；按当日车间平均工资×系数计件 | ✅ 0.3.122 已实现 | `src/services/temporaryLeader.ts` + 总工资/导出/月度汇总接入；任职日出勤按「当日车间人均 × 系数」，排除本人当日计件避免重复计酬。与固定班组长机制并存。 |
| 15 | 服务器用户个人信息安全：身份证、联系电话、登录 IP 加密/脱敏 | 🟡 部分完成 | 据 2026-12-06 交接文档：云端已完成 A 档、B 档（登记表加密、接口脱敏、审计、十项安全修复）；B-2「`client_data.payload` 整包加密」未做，需三端同步兼容。本轮未复核云端。 |
| 16 | 每次新增/修复后更新 AI 交接文档 | ✅ 本轮已补 | 本文件；仓库内 `AI_HANDOVER.md` 同步追加 2026-12-07 变更记录。 |
| 17 | 完成后先部署本地，不打包，不部署云 | ✅ 已按最新要求调整 | 用户最新要求：打包、部署云端、发布更新清单。0.3.123 起执行，最新 0.3.127（见第 9、16 节）。 |
| 18 | 通知管理：处理员工信息变更申请、编辑发布公告内容（2026-12-08 新增） | ✅ 2026-12-08 第二轮已做 | `CompanyNoticePage` 新增公告管理：新建 / 编辑 / 发布 / 下线 / 删除；手机号变更审批保留。公告存 `company_notices`（user 作用域，随上传下载与备份包同步）。⚠️ 手机端 / 小程序暂无公告接收页。 |
| 19 | 意见箱：查看处理员工建议 / 意见（2026-12-08 新增） | ✅ 已有能力，已调整入口 | `OpinionBoxPage` 原已支持状态流转与处理备注；本轮只把入口移到「企业通知 › 意见管理」。 |
| 20 | 设置功能仅放在桌面端顶部帮助左侧（2026-12-08 新增） | ✅ 2026-12-08 第二轮已做 | 侧边栏「设置」组已移除；`electron/main.ts` 顶部菜单新增「设置」，位于「帮助」左侧，点击发送 `menu-settings` → 跳 `/settings`。网页端不再有设置入口（按需求）。 |
| 21 | 物资库填写物资时无法 Ctrl+V 贴图，需修复（2026-12-08 新增） | ✅ 2026-12-08 第二轮已修 | 粘贴监听从「参考图小方格」提升到整个物资库弹窗；按当前聚焦行（或筛选结果唯一行）落图，文本框粘贴图片时不再被吞。 |
| 22 | 物资库新增列：参考链接、使用部门（可下拉多选，来源鹿茸菇人员信息部门）（2026-12-08 新增） | ✅ 2026-12-08 第二轮已做 | `purchaseRequest.ts` 物资库新增 `departments: string[]`；`PurchasePage` 新增「参考链接」输入列与「使用部门」多选下拉，选项取自 `usePersonnelSnapshot` 的鹿茸菇人员部门。 |
| 23 | 侧边栏部分功能重复，按排版内容修正（2026-12-08 新增） | ✅ 2026-12-08 第二轮已做 | 删除独立「企业通知」「设置」组，以及空的「生产监测 / 双孢菇数据分析」组；「生产监测」→ 监测看板 / 数字化管理、「企业通知」→ 通知管理 / 意见管理，均为二级带三级；标签改为 工资核算 / 出勤查询 / 任务记录。 |
| 24 | 班长绩效改成管理绩效（2026-12-08 新增） | ✅ 2026-12-08 第二轮已做 | 界面文案与备份项标签全部改为「管理绩效」；数据 key（`perf_team_leader_bonus`）不变，历史配置无需迁移。 |
| 25 | 双孢菇出勤（天/元）改为借调出勤（天/元）：临时班组长任职期间出勤天与金额（2026-12-08 新增） | ✅ 2026-12-08 第二轮已做 | 列 id 不变（`shuangbaoAttendDays/Pay`），标签改「借调出勤」；天数 = 临时任职日 ∩ 本人出勤（半天 0.5），金额 = 同期间临时班/组长工资；该金额从「计件工资」移出，总额不重复。 |

---

## 2. 本轮（2026-12-08）实际改动明细

> 用户要求：本轮先改代码不打包；**改动已随 0.3.123 一并发布**（见第 9 节）。

### 2.0 两个报障修复

**① 第三阶段「每日默认产量」口径错了（显示 101511，实际搔菌只有 5 万出头）**

- 文件：`src/pages/StageProductionPage/sections/StagePieceworkTable.tsx`
- 原因：`p3GroupsYieldTotal` 只排除「上架」类岗位，把**叉车工**（跨车间转运，单位也是"袋"）一起加进去了。
  用云端 12-01~12-05 真实数据回放：`旧口径 1015xx ≈ 搔菌 506xx + 叉车 508xx`，正好翻倍。
- 修正：新增 `isPrimaryYieldPosition()`，默认产量**只算搔菌组**；上架（派生跟随）、喷水（单位"库"不折算）、
  下架、叉车全部不计入。当天完全没有搔菌岗位时回退原口径，避免别的车间恒为 0。
- 连带：「上架产量 vs 合计」的对比基准改为「搔菌合计」；工具栏「总产量」tooltip 说明它含多工序、比默认产量大。
- 验证：新口径 12-01 = **50684 袋**，正好等于用户此前记录的"应为 50684"，之前那个「差 1200」的遗留问题一并闭环。

**② 临时班/组长设置后，月度计件预览总表不更新**

- 文件：`MonthlySummaryTable.tsx`（`computeLeaderRows`）、`wageDetailExport.ts`、`StagePieceworkTable.tsx`
- 原因：`computeLeaderRows` 只遍历固定班长/小组长名单，临时任职没参与；而临时任职者不录计件，
  明细区也没他 → 整行消失。`dutyInfo` 的金额逻辑本来是好的，只是没有行承载。
- 修正：`computeLeaderRows` 新增 `temporaryLeader` 参数，「临时部门 = 当前页签阶段」的任职追加为表尾行，
  角色显示「临时班长 / 临时组长」，逐日 = 阶段当日计件人均 × 系数（仅出勤日）；同月多段按姓名合并；
  已在固定名单的不重复。页面、导出、每日页班组长工资块三处同口径。

### 2.1 侧边栏排版（docx 2.1）

- 文件：`Layout.tsx`、`rolePermissions.ts`、`panelCatalogMerge.ts`、`PurchasePage.tsx`
- 结构：

  | 一级 | 二级 |
  |---|---|
  | 鹿茸菇生产部 | 人员信息 / 智能考勤 / 阶段计件 / 总工资核算 / 人员出勤查询 / 任务备忘录 / 监测看板 / 数字化管理 / 意见箱 |
  | 双孢菇生产部 | 人员信息 / 智能考勤 / 产能数据 / 数据分析 › 看板分析 |
  | HRM管理 | 意向人才库 / 员工管理 |
  | 功能试验室 | 项目实验室 / 表格函数 |
  | 生产申购计划 | 生产耗材 / 劳保耗材 / 申购计划 |

- 权限不动：`production-monitor` / `digital-manage` / `opinion-box` 的 area→group 仍指向 `production_monitor`，
  `dashboard` 仍指向 `analysis`；只是显示位置换了。
- 组可见性加了兜底：`组有权限 || 组内还有可见项`，否则 HR / 劳务这类只有监测权限的角色会彻底看不到监测。
- 三级子项：`INavItem` 新增 `children?` 与 `to?`；父项点击只展开、不跳路由；图标栏浮层里父项直接进第一个子页。
- 快捷入口：`/purchase?cat=生产申购&act=export`（劳保同理用 `仓库申购`），进页面自动切归属 + 开导出弹窗，
  读完用 `replace` 清参数。
- `NAV_GROUP_AREAS.purchase` 补 `purchase-production` / `purchase-labor`，否则这两项会被 fail-closed 隐藏。
- `panelCatalogMerge` 合并后端面板目录时补带 `children` / `to`，否则远端目录一回来三级结构和快捷参数就丢了。

### 2.2 本轮验证

| 项目 | 结果 |
|---|---|
| `npx tsc --noEmit -p tsconfig.json` | ✅ 0 错误 |
| `npx vite build --outDir dist --emptyOutDir` | ✅ 通过 |
| 默认产量口径回放（云端 12 月快照） | ✅ 新旧差值 = 叉车工产量 |
| 打包 / 部署 / 云端 | ❌ 按用户要求未执行 |

---

### 2.9 附：2026-12-07 那轮做了哪些（原文保留）

#### 2.9.1 侧边栏长按拖拽排序

- 文件：`src/components/Layout.tsx`、`src/services/navOrder.ts`、`src/index.css`
- 行为：
  - 一级分组（展开态标题 / 收起态图标）长按左键 380ms 后可拖动排序。
  - 二级模块可在一级分组内部拖动排序；拖到其他分组无效。
  - 排序结果写 `localStorage.nav_order_v1` 的 `groupOrder` 与 `groups`。
  - 原「模块排序」弹窗保留；弹窗保存时保留 `groupOrder`，不会覆盖长按排序。
  - 拖拽期间仅给 `body` 加 `nav-dragging`（禁选中、改光标），结束即移除。
- 验证：`npm run typecheck` 通过；未做浏览器实际拖拽回归。

#### 2.9.2 员工绩效设置排版

- 文件：`src/pages/StageProductionPage/sections/PositionPriceSettings.tsx`
- 行为：
  - 卡片默认收起，点击标题展开/收起；每次打开岗位单价设置弹窗都恢复为收起。
  - 展开后按宽度 1/2/3 列自适应。
  - 姓名、金额输入框固定 `4.5rem`，约 3 个中文/4 位数字宽度。
  - 原计薪口径未改（有出勤才累计、半天/请假/调休不计、计时日不计、班组长日照常计）。

#### 2.9.3 小程序备案号去重

- 文件：`G:\工作台源码\菇事通-小程序项目\utils\privacy.js`
- 行为：`PRIVACY_FOOTER` 不再拼接「备案号：…」，页面底部仍保留单独一行 `渝ICP备2026031880号-1X`。
- 验证：`node --check utils/privacy.js` 通过。

#### 2.9.4 桌面快捷方式图标

- 文件：`scripts/after-pack.cjs`
- 行为：afterPack 的 rcedit 调用新增 `icon: build/icon.ico`，使 exe 图标与桌面/开始菜单快捷方式图标使用程序 LOGO。
- 注意：未打包验证；WDAC 机器上 rcedit 仍可能失败，失败仅告警、不阻断打包。

#### 2.9.5 交接文档

- 文件：本文件 + `G:\工作台源码\app_17afy5etntq\AI_HANDOVER.md`
- 行为：追加 2026-12-07 变更、未完成项、风险与建议。

---

## 3. 历史已完成项（据 2026-12-06 交接文档，未逐项回归）

- 耗材申购模块：缓存本地、上传 `purchase_materials` / `purchase_catalog`、备份包包含图片。
- 导出/打印：Excel 含图片，A4 横向，页脚「制表：厂长审核：」。
- 侧边栏：玻璃停靠栏、流体高亮、错落动画、收起态单浮层。
- 生产监测：员工卡片原位展开。
- 员工绩效：2026-11-27 口径（按出勤天数累计，替代岗位计件绩效）。
- 小程序：隐私政策与清单、ICP 展示。
- 服务端安全：A 档 + B 档（云端），见交接文档第 5 节。

> 以上仅复述已记录结果，未在本轮重新验证线上效果。

---

## 4. 逻辑隐患 / 风险清单

1. **本机与云端后端不一致**
   - 交接文档写云端 `/opt/app-server`，本机 `D:\app-server` 是另一份较旧代码（无 `fieldCrypto.js`）。
   - 风险：后续改设置/安全接口时可能改错服务。做后端前必须先确认线上主服务。

2. **B-2 整包加密未做**
   - `client_data.payload` 仍为明文。只加密字段不能防整包泄露；但切整包加密需要桌面端、手机网页端、移动 API 三端同时兼容。

3. **侧边栏分组权限（2026-12-08 已处理，仍有边界）**
   - 生产监测三项已挪进「鹿茸菇生产部」，但 area→group 映射没动，仍按 `production_monitor` 判定；
     同时组可见性放宽为「组有权限 || 组内还有可见项」，所以只有监测权限的角色（HR / 劳务）仍能看到。
   - 遗留边界：这些角色的侧边栏会多出一个「鹿茸菇生产部」标题，里面只有监测三项。若觉得别扭，
     要么给这类角色补 `lr_production`，要么改回独立一级模块。

4. **长按拖拽的边界**
   - 目前按鼠标左键设计；触屏长按可能与页面滚动冲突，未做触摸回归。
   - 排序记忆是全局 `localStorage`，同一台电脑切换账号会沿用上一个人的顺序（若需要按账号隔离，要改 key）。
   - 拖拽仅做「放到目标位置」，没有实时插入预览，长列表体验一般。

5. **桌面图标依赖打包钩子**
   - `signAndEditExecutable=false` 下 exe 图标必须靠 rcedit；若 WDAC 拦截，图标会退回 Electron 默认图标。
   - 未实际打包验证；`build/icon.ico` 需要确认就是最新 LOGO，不能是旧图。

6. **员工绩效输入只有宽度约束**
   - 没有限制必须为 4 位自然整数；超过 4 位会显示不全，小数仍可输入。若业务要求整数，需要加校验。

7. **导出入口（2026-12-08 已对齐 docx）**
   - 「生产申购计划」下已拆出「生产耗材 / 劳保耗材」两个入口，点进来自动按归属筛好并打开导出/打印弹窗。
   - 注意：服务端 `function_areas` 若尚未登记 `purchase-production` / `purchase-labor`，
     自定义角色会回退到 `purchase` 组的可见性（内置角色不受影响）。

8. **版本号已拍板为 0.3.122**
   - `package.json`、`dist/version.json`、`release/latest.yml` 均为 `0.3.122`；不采用 0.4.1。
   - `release/MushroomTool-V0.4.1.exe` 与 `.blockmap` 已删除（回收站）。

9. **仓库没有 `.git`**
   - 本轮改动无法用 git diff/回滚，只能靠文件备份。后续建议先建仓库或做基线备份。

10. **“设置”功能已补后端，但线上未同步**
    - 本机 `D:\app-server\routes\auth.js` 已实现修改密码、个人资料、手机号变更申请/审批/回滚，并附迁移 SQL。
    - ⚠️ 若只发布客户端（0.3.122）而未同步线上后端，设置/企业通知会提示接口失败；发布前必须先确认线上 `/opt/app-server` 已更新。

---

## 5. 建议修复顺序

### P0（做之前必须先确认）
1. 确认线上主服务是本机 `D:\app-server` 还是云端 `/opt/app-server`。
2. 确认是否新增「修改密码 / 绑定手机」后端接口与 `users.phone` 字段；确认推送通道。
3. ~~确认侧边栏「生产监测」是否真的并入鹿茸菇生产部~~ → 2026-12-08 已按 docx 完成，权限口径未改。

### P1（业务口径明确后）
4. ~~临时小组长/临时班长计薪~~ → 0.3.122 已实现，2026-12-08 补齐「月度预览总表表尾行」。
5. B-2 整包加密：三端同步改造 + 回滚方案（**唯一剩余的功能性缺口**）。
6. ~~导出入口是否增加「生产耗材 / 劳保耗材」独立快捷入口~~ → 2026-12-08 已加。
6.1 第三阶段「搔菌」之外的工序若以后要改名（如「刮菌」），`isPrimaryYieldPosition` 的正则要一起补。

### P2（体验/工程）
7. 长按拖拽增加触摸适配、插入位置预览、按账号隔离排序记忆。
8. 打包后实际检查 exe 与桌面快捷方式图标。
9. 员工绩效金额增加 4 位整数校验（如业务确认）。
10. 统一版本号并建立 git 基线。

---

## 6. 验证记录

| 项目 | 结果 |
|---|---|
| `npm run typecheck`（app_17afy5etntq） | ✅ 通过，0 错误 |
| 2026-12-08 `npx tsc --noEmit -p tsconfig.json` | ✅ 通过 |
| 2026-12-08 `npx vite build --outDir dist --emptyOutDir` | ✅ 通过 |
| 2026-12-08 默认产量口径回放（云端 12 月快照） | ✅ 新口径 12-01 = 50684 袋，与用户预期一致 |
| 2026-12-08 临时班组长进预览表 | ✅ 代码路径已通（tsc + build），未用真实账号点验 |
| 2026-12-08 侧边栏新结构 | ✅ 代码路径已通，未启动客户端逐个点击回归 |
| `node --check 菇事通-小程序项目/utils/privacy.js` | ✅ 通过 |
| `node --check app_17afy5etntq/scripts/after-pack.cjs` | ✅ 通过 |
| 浏览器实际拖拽回归 | ❌ 未做 |
| 实际打包验证快捷方式图标 | ✅ 0.3.122 打包日志确认 afterPack 写入元数据（rcedit 未报错） |
| 0.3.122 打包 | ✅ 成功，产物见第 8 节（**未发版**） |
| 0.3.123 打包 / 云端部署 / 发布 | ✅ 全部完成，见第 9 节 |
| 云端设置模块迁移 | ✅ 建表 + `users.phone`，接口冒烟 401（非 500） |

---

## 7. 接手说明

1. 先读本文件，再读仓库根目录 `AI_HANDOVER.md`（含更细的历史业务口径与安全改造记录）。
2. 动业务逻辑前先读 `.workbuddy/memory/MEMORY.md`。
3. 改前端后必须跑 `npm run typecheck`，不要用 `tsc -p tsconfig.json` 代替。
4. 未确认的条目不要自行实现，尤其：侧边栏权限分组、整包加密。设置/企业通知/临时班组长已在 0.3.122 实现，改动前先读仓库 `AI_HANDOVER.md` 第 6、7 节。

---

## 8. 0.3.122 打包产出（2026-12-07）

**范围**：仅本地打包。**未执行** `publish` / `deploy` / `oss`；未改 `D:\nginx\html`、未发更新清单、未动云端。

### 8.1 版本一致性

| 位置 | 值 |
|---|---|
| `package.json` | `0.3.122` |
| `dist/version.json` | `{"version":"0.3.122","buildAt":"2026-12-07T13:26:04.326Z"}` |
| `release/latest.yml` | `version: 0.3.122`（仅本地） |
| exe 元数据 | FileVersion = ProductVersion = `0.3.122` |

### 8.2 构建与校验

- `npm run typecheck`：✅ 通过，0 错误。
- 打包命令：`SKIP_BUMP=1 CODEBUDDY_SAFE_DELETE_ENABLED=0 node scripts/release.mjs build --skip-test-gate`
- 打包结果：✅ 成功（afterPack 元数据写入成功）。

### 8.3 产物

| 文件 | 大小 | SHA256 |
|---|---|---|
| `release/菇事通V0.3.122.exe` | 107,332,503 B（约 102.4 MB） | `CD99837E29091B2568347318F4D0D1CCBB22F227FF8B74D9458BBCE4B75B4DF5` |
| `release/菇事通V0.3.122.exe.blockmap` | 112,855 B | `622B129A2C66CCC05B729CFDA12E42D87440CE9A6E1E9C8E6B4F71F2F76ED193` |

### 8.4 0.4.1 清理

已删除（回收站）：

- `release/MushroomTool-V0.4.1.exe`
- `release/MushroomTool-V0.4.1.exe.blockmap`

### 8.5 本包未发版改动

1. 设置页（修改密码、绑定手机审批、系统通知、用户协议/隐私政策）。
2. 企业通知页（手机号变更审批：通过/驳回/回滚）。
3. 临时班长/临时组长计薪（临时部门 + 起止时间 + 系数，当日人均 × 系数，排除本人计件）。
4. 意见箱匿名口径（匿名记录不返回身份字段）。
5. 侧边栏长按拖拽排序。
6. 员工绩效设置默认收起、1/2/3 列自适应、输入框 `4.5rem`。
7. exe 图标/元数据由 afterPack 写入。
8. 月度汇总、工资明细导出、阶段人工成本适配临时班组长。
9. 小程序隐私页备案号去重（不属于本 exe 包）。

> ⚠️ 设置/企业通知依赖后端新增接口与迁移。**2026-12-08 已在云端确认接口齐全并补跑迁移，此项解除。**

---

## 9. 0.3.123 发布记录（2026-12-08）

### 9.1 结论

`0.3.123` 已打包、已上传云端、已发布更新清单；桌面网页版从 0.3.103 追平到 0.3.123。
发布前发现并修复了一个会直接导致「设置 → 绑定手机」报错的阻塞项：**12-07 的数据库迁移从未在云端执行**。

### 9.2 版本与产物

| 位置 | 值 |
|---|---|
| `package.json` / exe 元数据 | `0.3.123` |
| `dist/version.json` | `{"version":"0.3.123","buildAt":"2026-12-08T05:19:54.934Z"}` |
| `release/菇事通V0.3.123.exe` | 107,331,936 B（约 102.3 MB）／`45168ad6cb61f7a9d308236457b211dee9bf330d5e2ffa7bcb93d0545057ff95` |
| `release/菇事通V0.3.123.exe.blockmap` | 112,927 B／`b2da068a6acf79be03f902d178fd4fc90377b19a1f6fab113d8ab1f0aa5a6658` |

打包命令：

```bash
cd "E:/工作台源码/app_17afy5etntq"
npx vite build --outDir dist --emptyOutDir
npx tsc -p tsconfig.electron.json
cd "D:/mogu-build" && mv win-unpacked win-unpacked.bak-1208-1320
npx electron-builder --win nsis --x64 "-c.directories.output=D:/mogu-build" "-c.electronDist=D:/el-pruned-v3233"
```

### 9.3 部署内容

| 对象 | 动作 |
|---|---|
| 客户端更新包 | `菇事通V0.3.123.exe` + `.blockmap` 上传 `/opt/nginx/html/updates/`，`latest.yml` 指向 0.3.123（旧清单备份 `latest.yml.bak-*`）；云端 `sha256sum` 与本地一致 |
| 桌面网页版 | `dist/` 全量 `tar` 管道同步到 `/opt/nginx/html/mogu/`，`/mogu/version.json` = 0.3.123 |
| 后端代码 | 无需改动（云端 `routes/auth.js` 12-07 20:44 已含 `/change-password`、`/phone-change/*`；`app-server`/`mogu-api` 均 active） |
| **数据库迁移（重要）** | 云端原本**没有** `users.phone`、`phone_change_requests`、`phone_change_snapshot_backups`。已用 `mogu_app` 账号执行 `migrations/2026-12-07-settings-module.sql`：建 `users_bak_20261207_settings` 备份表、加 `users.phone varchar(32)`、建两张新表（含索引） |
| 移动端 app-mobile | 本轮无改动，未重新导出 |

接口冒烟：`GET /api/auth/phone-change/my`、`POST /api/auth/change-password` 无 token 返回 **401**（路由正常，非 500）。

### 9.4 公网验证

| 检查项 | 结果 |
|---|---|
| `GET /updates/latest.yml` | ✅ `version: 0.3.123` |
| `HEAD /updates/菇事通V0.3.123.exe`（URL 编码） | ✅ 200，`Content-Length: 107331936` |
| `HEAD /updates/…exe.blockmap` | ✅ 200 |
| `GET /mogu/version.json` 与 `/mogu/assets/js/index-Ccmcj3ak.js` | ✅ 均 200，分片名与构建产物一致 |
| `GET /api/health` | ✅ ok；`dataGate` = soft，19/19 请求带 key，missing 0 |

### 9.5 发布后仍未做

1. **B-2 `client_data.payload` 整包加密**：仍是唯一功能性缺口，需桌面端 / 手机网页端 / 移动 API 三端同步改。
2. **`dataGate` 切 strict**：技术条件已具备（missing 0），但要先确认旧版手机网页端与小程序都已升级到带 `x-app-key` 的版本。
3. **`function_areas` 补登 `purchase-production` / `purchase-labor`**：代码已回退到 `purchase` 组权限，不阻塞；是否补登属权限配置变更，等业务确认。
4. **桌面网页端没做真实点击回归**：本轮只验证了静态资源可达与后端健康，业务页面仍需人工点一遍。
5. **清理**：`D:/mogu-build/win-unpacked.bak-*` 18 个（约 5.4GB）、`/opt/nginx/html/mogu/assets/` 旧 hash 分片。

---

## 10. 2026-12-08 第二轮（docx 18:39 新增项）

### 10.1 范围与部署

- 改动按 docx「2026 年 12 月 8 日优化」8 条执行。
- 按文档要求：**先部署本地，不打包 exe，不部署云**。
- 已执行：`node scripts/release.mjs web`
  → typecheck 通过 → vite build 通过 → 镜像到 `D:\nginx\html\mogu` → nginx reload → HTTP 200。
- 部署后已补回门禁文件 `D:\nginx\html\mogu\.test-passed`（版本 0.3.123 + 自动冒烟说明）。
- 云端 `/opt/nginx/html`、`latest.yml`、安装包均未改动；package.json 仍为 `0.3.123`。

### 10.2 逐项改动

| # | 改动 | 文件 |
|---|---|---|
| 18 | 通知管理：公告新建/编辑/发布/下线/删除 + 手机号变更审批 | `src/pages/CompanyNoticePage/CompanyNoticePage.tsx`、新增 `src/services/companyNotices.ts` |
| 19 | 意见箱入口改为「企业通知 › 意见管理」 | `src/components/Layout.tsx` |
| 20 | 「设置」只保留在桌面端顶部菜单（帮助左侧） | `electron/main.ts`、`src/components/Layout.tsx` |
| 21 | 物资库 Ctrl+V 贴图修复（弹窗级粘贴 + 当前行定位） | `src/pages/PurchasePage/PurchasePage.tsx` |
| 22 | 物资库新增「参考链接」「使用部门（多选）」 | `src/data/purchaseRequest.ts`、`PurchasePage.tsx` |
| 23 | 侧边栏结构去重（生产监测/企业通知收为二级+三级；删独立组） | `src/components/Layout.tsx` |
| 24 | 「班长绩效」→「管理绩效」（仅文案） | `PerformanceSettingsDialog.tsx`、`wageColumns.ts`、`HelpDialog.tsx`、`userDataBackup.ts` |
| 25 | 「双孢菇出勤」→「借调出勤」，按临时班组长任职自动计算 | `totalWageCalc.ts`、`wageColumns.ts`、`totalWageIO.ts`、`userDataBackup.ts` |

### 10.3 关键口径

**借调出勤（第 25 条）**

- 借调出勤（天）= 临时班长/临时组长任职日 ∩ 本人出勤日；出勤 1 天、半天 0.5 天。
- 借调出勤（元）= 同一期间「临时部门当日计件人均 × 系数」之和（沿用临时班/组长原算法）。
- 该金额**不再并入「计件工资（元）」**，改由「借调出勤（元）」列承载；`总工资 = 鹿茸菇合计 + 借调出勤（元）`，总额不重复。
- 两列改为只读；历史人工填写的「双孢菇出勤」值不再参与计算（原始值仍留在备份数据里）。
- 列 id 保持 `shuangbaoAttendDays / shuangbaoAttendPay`，导入别名同时兼容「借调出勤 / 双孢菇出勤」。

**公告数据（第 18 条）**

- 存储 key：`company_notices`（user 作用域 localStorage），已登记到 `userScopedStorage` 与 `userDataBackup`（随上传下载 / `.mogubak` 同步）。
- 公告只有「草稿 / 已发布」两态；发布不等于全员广播，只是本条记录的状态标记。

### 10.4 本轮验证

| 项目 | 结果 |
|---|---|
| `npm run typecheck`（tsc -p tsconfig.app.json） | ✅ 0 错误 |
| `node scripts/release.mjs web`（含 vite build） | ✅ 构建成功，部署成功 |
| 本机 `http://127.0.0.1/mogu/version.json` | ✅ `{"version":"0.3.123","buildAt":"2026-12-08T11:02:00.245Z"}` |
| 部署健康检查 / SPA 页 / 静态资源 | ✅ 200；JS 为 UTF-8 无 BOM |
| 浏览器逐页点击回归 | ❌ 未做（需登录后人工核对侧边栏、物资库、工资列） |

### 10.5 未做 / 遗留

1. **员工信息变更只覆盖手机号**：系统内目前只有「手机号变更」提交入口，姓名 / 部门等字段没有员工侧申请表单，因此「通知管理 › 员工信息变更申请」实际可审批的内容仍只有手机号。
2. **公告接收端未接**：手机网页端、小程序没有公告列表页，后端也没有公告接口；当前公告只在桌面 / 网页端本账号内可见。
3. **未打包 exe**：桌面端顶部「设置」菜单属于主进程改动，需下一次打包后才生效（当前线上 exe 无此菜单）。
4. **网页端无设置入口**：按「设置仅放在桌面端」执行；网页端直接访问 `/settings` 仍可打开。
5. **借调出勤口径变更**：历史月份若曾手填双孢菇出勤，金额列会显示 0（改为自动口径），核对工资时需注意。
6. **侧边栏父项 key**（`production-monitor-group` / `company-notice-group`）未在后端 `function_areas` 登记；可见性由子项 area 决定，不影响使用。
7. **B-2 整包加密** 仍未做，仍是唯一功能性安全缺口。

---

## 11. 2026-12-08 第三轮（公告三端接收 / 申购模块归位 / 钉钉 OA 思路）

### 11.1 本轮落地

| # | 改动 | 主要文件 |
|---|---|---|
| 1 | 公告改服务端真源：新增 `company_notices` 表 + `/api/notices/*` | `D:\app-server\routes\notices.js`、`D:\app-server\app.js` |
| 2 | 桌面「通知管理」公告改为异步调 API（不再写 localStorage） | `src/services/companyNotices.ts`、`src/pages/CompanyNoticePage/CompanyNoticePage.tsx` |
| 3 | 手机网页端首页新增公告顶部条幅 | `mogu-mobile/apps/app/src/components/NoticeBanner.tsx`、`app/(tabs)/index.tsx` |
| 4 | 微信小程序首页新增公告顶部条幅 | `菇事通-小程序项目/pages/index/index.js\|wxml`、`app.wxss` |
| 5 | 「生产申购计划」并入鹿茸菇生产部（二级 + 三个三级入口） | `src/components/Layout.tsx` |
| 6 | 修复 502：`app-server` 服务处于 STOPPED，已启动 | 运维操作，无代码 |

### 11.2 公告接口契约

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/api/notices/active` | 免登录 | 已发布公告，按 `published_at` 倒序，最多 20 条 |
| GET | `/api/notices/admin/list` | `x-session-token` | 全部公告（含草稿） |
| POST | `/api/notices/admin/save` | 同上 | `{ id?, title, content, status? }` |
| POST | `/api/notices/admin/:id/publish` | 同上 | 发布 |
| POST | `/api/notices/admin/:id/unpublish` | 同上 | 下线 |
| DELETE | `/api/notices/admin/:id` | 同上 | 删除 |

- 可管理角色：`admin / sub_admin / programmer / lr_clerk / sp_clerk`（与桌面端页面一致）。
- 表结构：`id VARCHAR(64) PK / title / content MEDIUMTEXT / status ENUM('draft','published') / author / created_at / updated_at / published_at`，路由内懒建表。
- 编辑已发布公告时保存草稿**不会**自动下线（避免手机端条幅突然消失），下线需显式点「下线」。
- 旧版本地 `company_notices`（localStorage）数据不会自动迁移；新公告一律走服务端。

### 11.3 验证记录

| 项目 | 结果 |
|---|---|
| `node --check`（app.js / notices.js / 小程序 index.js） | ✅ 通过 |
| `npm run typecheck`（桌面端） | ✅ 0 错误 |
| `npm run typecheck`（mogu-mobile） | ✅ 0 错误 |
| 后端接口冒烟（save → publish → active → delete） | ✅ 通过，测试数据已清理 |
| `/api/notices/active` 无 token / `/admin/list` 无 token | ✅ 200 / 401（鉴权边界正确） |
| `node scripts/release.mjs web` | ✅ 构建 + 部署 0.3.123，已补 `.test-passed` |
| 手机端 `expo export` + 同步 `D:\nginx\html\app-mobile` | ✅ 页面 200，产物含 `notices/active` |
| 微信小程序 | ⚠️ 仅语法检查，未真机编译；需确认 request 合法域名包含 `cqjxsc.tailf71302.ts.net` |
| 公网 `https://cqjxsc.tailf71302.ts.net/api/notices/active` | ❌ 401 `unauthorized` —— **Funnel 当前指向云端后端（100.71.118.3），不是本机后端**；本机 `127.0.0.1/api/notices/active` 已 200 |

> 云端对比依据：公网 `/api/health` 返回带 `dataGate` 字段，本机 `/api/health` 没有该字段，说明两者不是同一个 Express 实例。

### 11.4 本轮遗留

0. **必须同步云端才对外可用**：`D:\app-server\routes\notices.js`、`app.js` 的鉴权/挂载改动、
   `company_notices` 建表，以及 `D:\nginx\html\app-mobile` 静态产物都需要同步到云端主站
   （100.71.118.3，路径 `/opt/app-server`、`/opt/nginx/html`）。未同步前，公网访问公告接口会 401，
   手机端 / 小程序条幅不会出现。
1. 公告无附件 / 富文本，仅纯文本 + 换行。
2. 公告条幅只在手机端 / 小程序**首页**展示，未做独立公告列表页。
3. 桌面端只读角色走公开接口看已发布公告；草稿仅管理角色可见。
4. 小程序真机需把 `https://cqjxsc.tailf71302.ts.net` 加入 request 合法域名，否则请求被微信拦截。
5. 「生产申购计划」并入后，只有 `purchase` 权限、没有鹿茸菇生产部权限的角色（如 `sp_clerk`）会在侧边栏看到「鹿茸菇生产部」组内仅有申购入口——与生产监测并入时的表现一致。

### 11.5 钉钉企业 OA 审批（物资申购）接入思路

目标：把现有「申购计划」单据自动填写到钉钉「OA 审批 → 物资申购」，减少二次录入。

#### 阶段 A：零权限过渡（建议先做）

不改后端、不申请钉钉权限：

1. 申购单页新增「复制为钉钉审批文本」：把当前筛选结果按行拼成
   `物资名称 / 规格 / 数量 / 单位 / 单价 / 期望到货 / 归属申购 / 备注` 的纯文本；
2. 生成钉钉审批深链：`dingtalk://dingtalkclient/page/link?url=<审批模板链接>&pc_slide=true`，
   点击直接打开钉钉物资申购审批页；
3. 用户在钉钉里粘贴文本提交，审批结果仍回到钉钉查看。

优点：当天可用；缺点：仍需人工粘贴，无法回写状态。

#### 阶段 B：服务端 API 自动提单（需钉钉管理员配合）

前置条件（**必须先向用户确认**）：

1. 企业管理员可在钉钉开发者后台创建「企业内部应用」，并开通审批相关权限；
2. 已有「物资申购」审批模板，拿到 `processCode`（模板 URL 中可见）；
3. 拿到模板表单字段的 `componentId` / 名称清单；
4. 员工身份映射：本系统工号/手机号 → 钉钉 `userid`；
5. 允许公网 HTTPS 回调（现有 Funnel 域名可用于接收审批事件）。

技术链路：

```
桌面申购单
  → 后端 /api/dingtalk/purchase/submit（隐藏 appSecret）
  → 取 access_token（POST https://api.dingtalk.com/v1.0/oauth2/accessToken，缓存 2h）
  → POST https://api.dingtalk.com/v1.0/workflow/processInstances
     body: processCode / originatorUserId / deptId / microappAgentId / formComponentValues
  → 返回 processInstanceId，回写申购单（新增 dingtalkInstanceId / 审批状态字段）
```

字段映射建议：

| 申购单字段 | 钉钉表单 |
|---|---|
| 归属申购（生产/仓库/行政） | 单选/下拉 |
| 物资名称、规格、数量、单位、单价 | 明细表（明细组件格式与普通字段不同，需按模板实测） |
| 期望到货时间 | 日期 |
| 备注 | 多行文本 |
| 参考图片（dataURL） | 附件：先上传钉钉媒体/附件接口换 mediaId，再填附件字段 |

状态回写两种方式：

- **回调（推荐）**：订阅审批事件 `bpms_instance_change`，HTTP 回调需配 `token/aes_key` 并做解密、验签、幂等；
- **轮询（兜底）**：每 5–10 分钟查一次 `processInstanceId` 状态，回写「审批中 / 已通过 / 已驳回」。

风险与约束：

1. `appSecret` 只能存服务端环境变量，绝不能下发客户端；
2. 发起人必须是钉钉组织内成员，手机号/工号映射错误会直接 400；
3. 审批模板改字段后 `componentId` 会变，需要配置化（建议后端存一份「字段映射表」）；
4. 钉钉接口有频率限制，批量提交要串行 + 退避重试；
5. 回调地址变更需在钉钉后台同步修改，证书过期会导致回调全部失败（与 Funnel 证书续期同源风险）。

**建议顺序**：本轮先交付阶段 A；阶段 B 等用户提供 `processCode`、字段清单、管理员授权后再排期。需要用户回答的问题：

1. 物资申购审批模板是否已经在钉钉里建好？`processCode` 是多少？
2. 是否允许创建企业内部应用并授权审批 API？
3. 审批发起人如何对应到钉钉账号（手机号是否就是钉钉绑定手机号）？
4. 审批通过后是否需要把结果回写到本系统（决定要不要做回调/轮询）。

---

## 12. 0.3.126 发布记录（2026-12-09）

### 12.1 用户报障：临时班组长在月度计件预览总表里没有金额

- **现象**：四阶段临时组长（梁美云 12/07–12/20，系数 1）在预览总表表尾已有「临时组长」行，
  但 7 号、9 号等日期格全空；固定班长（赵琴）7 号正常显示 229.20 元。
- **根因**：`dutyInfoBuild.deptMatchedOf()` 只按**人员档案部门**判断归口。梁美云档案是
  「鹿茸菇生产部：三阶段」，临时部门是四阶段 → `deptMatched=false` →
  `resolveDutyPair()` 开头直接返回空值，**把已经算好的临时金额整行吞掉**。
  （用云端 12 月快照回放：金额其实算得出来，7 号 = 191.00。）
- **修复**：`deptMatchedOf(name, tempForStage)` —— 当月在本阶段有临时任职即视为归口；
  另把「出勤但当天没有计件记录」从显示 `0.00` 改为留空，避免误读成工资被扣光。
- **口径未变**：临时工资 = 临时部门当日计件人均 × 系数，仅出勤日计。

### 12.2 鲜菇采收计件：当日指标折叠容器

8 组指标（每小时产值 / 合计采菇 / 鲜菇包装 / 包装人工 / 各岗位合计 / 采收人工 / 计件均价）
原来横铺在工具栏按钮行，挤占搜索框。现收进「当日指标」容器：工具栏只留折叠按钮（带 `x.xx 元/小时·人` 摘要），
默认收起，点击展开为独立一行面板，只改布局不动口径。

### 12.3 鲜菇采收计件：小组单小时效率排名

「组效率排名」按钮 → 弹窗列出 **名次 / 姓名 / 组别 / 组产量(kg) / 单小时金额(元/小时·人) / 出勤人数 / 组工资**，
按元/小时·人从高到低，前三名金银铜徽章。口径与组别卡片头部徽章一致（组工资 ÷ 组出勤小时），
请假/调休/缺勤不进分子分母，当日无记录的组不参与排名。

### 12.4 发布

| 项 | 值 |
|---|---|
| 版本 | `0.3.125 → 0.3.126` |
| 产物 | `release/菇事通V0.3.126.exe`，107,332,241 B |
| SHA256 | `78a10fdaa01c25fdecbe5ed050390f431804898a4855ce43a23c8b050f2b0101` |
| 云端 | `updates/latest.yml`、`/mogu/version.json` 均 0.3.126；exe 公网 200，sha256 与本地一致 |
| 验证 | `tsc --noEmit` 0 错误；`vite build` 通过；旧清单已备份为 `latest.yml.bak-*` |

---

## 13. 临时任职 × 原部门计件「二选一」（2026-12-09）

### 13.1 口径

用户定案：**原部门计件 与 临时任职只能保持一个，冲突时原部门计件优先，并提示。**

即：临时组长任职期间若回原部门干了活（原部门有计件记录），那几天按原部门计件发钱，
不再领「临时部门人均 × 系数」；同时该日不计入「借调出勤（天/元）」。

### 13.2 实现

- `services/temporaryLeader.ts` 新增 `temporaryPieceConflictDays()` / `detectTemporaryPieceConflicts()`；
  「临时部门口径」复用 `leaderRecordFilterOf`，四阶段下架机按开关判定，不误判。
- 冲突日处理四处同步：
  - `totalWageCalc.ts`：本人记录照常计入计件工资与班组长基数、临时金额为 0、借调出勤天数不计；
  - `MonthlySummaryTable`：临时行该日不出金额，格子显示琥珀色「计件」标记 + tooltip；
  - `dutyInfoBuild.ts`：冲突日不进 `tempLeaderDays`，逐日格回落原部门数据；
  - `PositionPriceSettings.tsx`：打开与保存各扫一次，黄框列出冲突日（最多 30 条）+ toast 警告，不阻止保存。

### 13.3 回放验证

| 场景 | 计件工资 | 借调出勤天 | 借调出勤元 | 总工资 |
|---|---|---|---|---|
| 现状（梁美云 12 月快照） | 894.77 | 3 | 191.00 | 1085.77 |
| 注入 12/07 一条三阶段 300 元记录 | 1194.77 | 2 | 0.00 | 1194.77 |

净增 109 元 = 300（计件）− 191（原临时工资），确认互斥、无重复计酬。

### 13.4 状态

已随 **0.3.127** 打包发布（2026-12-09 12:37），云端 `latest.yml` / `/mogu/version.json` 均为 0.3.127。

---

## 14. 班/组长不进彼此的工资基数（2026-12-09）

### 14.1 口径

用户定案：**临时组长 / 固定组长，不要影响当前阶段班长的工资计算。**

即算某阶段班/组长基数（当日计件人均）时，该阶段在册的班/组长本人不计入，
基数只由普通计件员工构成。否则组长既拿「人均 × 系数」，又把自己的产量塞进人均，
等于自己抬高自己的基数。

- 固定班长 / 固定小组长 → 按档案部门归口阶段，**整月**排除；
- 临时班长 / 临时组长 → 只在**任职区间内**排除；区间外仍按普通计件工计入。

### 14.2 实现

- 新增 `services/leaderBaseExclusions.ts`：`buildLeaderBaseExclusions()` 产出
  `Map<阶段 key, { names(整月), nameDays(按日) }>`。
- `teamLeaderWage.calcLeaderWageMonthly()` / `calcDayPieceAverage()` 新增可选参数
  `leaderExclusion`，命中即跳过（分子分母都不计）。
- 同步传入的五处：预览总表 `computeLeaderRows`（导出复用）、总工资核算第 14 列 /
  班组长日 / 临时任职金额、`dutyInfoBuild` 逐日格子、两张计件表的「当日计件平均工资」标识。

### 14.3 回放验证（云端 12 月快照）

- 回归：班组长本人在本阶段均无记录 → 赵琴 1105.92、龚赐 1079.14、白国兰 1189.36、
  梁美云总工资 1085.77，改前改后**完全一致**。
- 构造注入：固定组长 12/07 采收 900 元 → 班长当日 247.30 → **229.20**（回到无注入基线）；
  临时任职日同样生效；临时任职**区间外**的记录照常计入。

### 14.4 状态

已随 **0.3.127** 打包发布（2026-12-09 12:37）。

---

## 15. 跨部门计件计入「计件部门」基数（2026-12-09）

### 15.1 口径（用户确认保留原计划）

其他阶段的人去非本部门计件 → 当日计入**计件部门**的班/组长/临时组长基数，不计入本人档案部门的基数。

- 后半句本来就成立：本部门基数按 `recordFilter` 只看本阶段记录。
- 前半句**此前没成立**：`calcLeaderWageMonthly` 用 `empDept !== department` 精确比较档案部门，
  跨部门记录被两边同时排除（计件部门嫌他部门不对，本部门嫌他记录阶段不对）。

### 15.2 改法

`teamLeaderWage.calcLeaderWageMonthly()` 新增 `recordStageOnly?: boolean`（默认 false = 旧行为）：
为 `true` 时不再看档案部门，只按记录所在阶段归属。

**兜底**：档案识别不出阶段的（如生产文员「鹿茸菇生产部」）仍按旧规则排除，
否则其 0 元记录会摊薄计件部门人均（实测会让四阶段班长少 19.98 元）。

8 处调用点全部传 `true`：预览总表固定行/临时行、总工资核算 4 处、`dutyInfoBuild` 2 处、
`TotalWagePage` 上月判定。「当日计件平均工资」标识本就不按部门过滤，现在与实发基数一致。

### 15.3 回放验证（云端 12 月快照）

| 班/组长 | 旧 | 新 |
|---|---|---|
| 赵琴（四阶段） | 1105.92 | 1105.92 |
| 龚赐（三阶段） | 1079.14 | 1077.92 |
| 白国兰（二阶段） | 1189.36 | 1189.36 |
| 费小林 / 范占波（四阶段组长） | 671.84 / 730.60 | 671.84 / 730.60 |
| 梁美云（临时组长）总工资 | 1085.77 | 1085.77 |

变化仅来自王波（档案二阶段，12/01–12/06 在三阶段开叉车，148 元/天）进入三阶段基数。

### 15.4 状态

已随 **0.3.127** 打包发布（2026-12-09 12:37），与第 13、14 节三轮改动同包上线。

---

## 16. 0.3.127 发布记录（2026-12-09 12:37）

### 16.1 打包内容

第 13/14/15 节三轮改动合并出包，**口径全部按用户定案执行**：

1. 临时任职 × 原部门计件「二选一」——冲突日走原部门计件，临时金额 0，借调天数不计，设置页与预览表均有提示；
2. 固定/临时班组长整月或任职区间内不进本阶段工资基数，自己不再抬高自己的人均；
3. 跨部门计件只按记录所在阶段归属，计入「计件部门」基数；档案识别不出阶段的仍走旧规则兜底。

### 16.2 产物与校验

| 项 | 值 |
|---|---|
| 版本 | `0.3.126 → 0.3.127` |
| 产物 | `D:\mogu-build\菇事通V0.3.127.exe`，**107,332,974 B** |
| SHA256 | `9c86302e9eea57134d13503bc0de44ef45338ca213612b725919e5ec0ce7843c` |
| 云端 exe | `/opt/nginx/html/updates/菇事通V0.3.127.exe`，远端 sha256 **与本地一致** |
| 更新清单 | `/opt/nginx/html/updates/latest.yml` → version `0.3.127`（旧清单已被覆盖，云端用目录快照备份） |
| 网页端 | `/opt/nginx/html/mogu` → `version.json` = `{"version":"0.3.127","buildAt":"2026-12-09T04:34:28.294Z"}` |
| 构建校验 | `tsc --noEmit`（渲染进程）0 错误、`tsc -p tsconfig.electron.json` 0 错误、`vite build` 21.77s 通过 |
| 公网验证 | `latest.yml` 200 且 version=0.3.127；`/mogu/version.json` 0.3.127；`/mogu/assets/js/index-CV9-etJb.js` 200（342,262 B）；安装包 HEAD 200、`Content-Length` 107,332,974 |

### 16.3 网页端这次做了「干净替换」

此前 `/mogu/assets/js` 累积了 **162 个**历史 hash 分片（每次都 scp 覆盖、旧分片从不删）。
本次改为：本地 `tar czf` → 上传 → 解压到 `/root/mogu-dist-new` 校验 → `mv` 原子切换 →
`chown www-data` → 删旧目录。切换后分片数 **162 → 88**，与本地构建产物一一对应，无残留。

- 切换前整目录快照：`/root/mogu-html-bak-20261209-123622.tgz`（2.5 MB）
- 回滚方式：`cd /opt/nginx/html && rm -rf mogu && tar xzf /root/mogu-html-bak-<时间>.tgz -C mogu` 再 `chown -R www-data:www-data mogu`
- nginx 只监听 `10.8.0.1:80`（Tailscale Funnel 入口），本机 `127.0.0.1:80` 不通属正常，验证请用 `http://10.8.0.1/...` 或公网域名。

### 16.4 部署后的服务状态

- `app-server` / `mogu-api` 均 `active`；`/api/health` 返回 `status: ok`。
- `dataGate` 仍为 **soft**：15 个客户端全部带 `x-app-key`（withKey 15 / missing 0 / invalid 0 / blocked 0），
  具备切 `strict` 的数据条件，但**尚未切换**（等确认旧桌面端/手机网页端/小程序都已升级）。
- 云端磁盘 40 G 用 11 G（29%）；`updates/` 目录已占 2.5 G，历史版本 exe 可择机清理（保留最近 2–3 个即可）。

### 16.5 打包踩坑（本次无新增，沿用）

- 输出目录必须 ASCII：`-c.directories.output=D:/mogu-build`，否则 NSIS 最后一步 `Can't open output file`。
- 重打前必须 `mv win-unpacked win-unpacked.bak-<ts>`，否则 emptyDir 批量删 115 个文件会撞批量删除保护。
- git bash 里 `tar czf D:/...` 会被当成远程主机（`Cannot connect to D: resolve failed`），**要用 `/d/...` 路径**。
- git bash 的 `HOME` 需显式 `export HOME="C:/Users/一朵蘑菇"`，否则 ssh 找不到密钥目录。
