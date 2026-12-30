# GST — 菇事通项目仓库

菇事通（壹朵蘑菇）办公系统全部源码仓库。

## 目录地图

| 目录 | 内容 | 技术栈 |
|---|---|---|
| `菇事通项目+桌面宠物/app_17afy5etntq/` | 桌面端 + 后台管理（主系统，业务最全） | React + TypeScript + Vite + Electron |
| `菇事通项目+桌面宠物/菇事通-小程序项目/` | 微信小程序 | 微信原生小程序 |
| `菇事通项目+桌面宠物/cloud-ocr/`、`ocr-service/` | OCR 云服务与本地推理服务 | Python |
| `菇事通项目+桌面宠物/excel-sql-工具源码/` | Excel-SQL 小工具 | TypeScript |
| `菇事通项目+桌面宠物/内核源码/` | 内核源码 | — |
| `mogu-mobile/apps/app/` | 手机 App（已导出为手机网页端） | Expo / React Native |
| `mogu-mobile/apps/h5/` | 手机网页端 H5（APK 加载的这一套） | React + Vite |
| `mogu-mobile/apps/api/` | 手机端后端 API（线上 `https://api.liyuancan.cn/mapi/*`） | NestJS + Prisma + MySQL |
| `mogu-mobile/packages/shared/` | 手机端共享代码 | TypeScript |
| `服务器skill/` | 部署/运维 Skill 文档（已解包为目录） | Markdown |
| `菇事通-品牌资源/` | 图标、二维码、搜一搜宣传物料 | 设计资源 |
| `优化提示词记录/` | 交接文档 + `菇事通MCP/` + `菇事通知识库/`（01~09） | Markdown / Node |
| `入口页源码/` | 官网入口页 `index.html` | 单文件 HTML |
| `liyuancan-homepage/` | 个人主页 | 静态 HTML |

## 分支与提交

- 主分支 `main`。手机端源码（`mogu-mobile/`）于 2026-12-30 从 `E:\工作台源码` 迁入。
- `菇事通项目+桌面宠物/` 以本仓库版本为最新，**不要用 `E:\工作台源码` 的旧副本覆盖**（E 盘副本落后于本仓库）。

## 敏感信息（重要）

- 真实 `.env` 与密钥**不入库**；配置模板见各子项目的 `.env.example`。
- 已按 `.gitignore` 排除：`.env`、`.env.*`、`node_modules/`、`dist*/`、`output/`、`logs/`、`tmp/`、`*.zip`、`*.exe`、`models/`、`.screenshots/`、`_backup/` 等。
- 测试脚本与备份 JSON 中的身份证号、手机号、密码哈希已脱敏（`********` / `****` / `REDACTED`）；测试密码改为读环境变量（`ADMIN_TEST_PASSWORD`、`EMP_TEST_PASSWORD`）。

## 相关文档

- 桌面端/主系统：`菇事通项目+桌面宠物/app_17afy5etntq/AGENTS.md`、`AI_HANDOVER.md`
- 手机端：`mogu-mobile/README.md`
- 手机端 APK 壳打包：见 `D:\code-git\APK打包环境\README-打包说明.md`
