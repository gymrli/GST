/**
 * 敏感常量唯一来源（2026-12-12）
 *
 * 为什么放在 electron/ 而不是 shared/：
 *   tsconfig.electron.json 的 rootDir 是 electron、include 只有 electron 目录，
 *   主进程 import 上级 shared 目录会直接报 TS6059（文件不在 rootDir 下）；
 *   而把主进程产物挪到 electron-dist/electron/ 会影响 __dirname 推导出的
 *   种子数据 / update-server / 图标等一堆相对路径（打包后才会暴露）。
 *   因此「唯一来源」放在主进程目录内，渲染进程按相对路径引用这个纯常量文件
 *   （它不 import 任何 electron API，打进浏览器包也不会带出主进程代码）。
 *
 * 背景：同一批密钥此前在多处各写一份字面量——
 *   - 钉钉 ClientSecret：electron/main.ts 与 src/config/dingtalk.ts 各一份，
 *     改一处漏一处就会出现「主进程签名用旧密钥、渲染进程显示新密钥」的现象；
 *   - 计算服务 API Key / Auth Key：散落在 src/services/remoteComputeApi.ts 顶部；
 *   - 启动口令 STARTUP_SECRET：散落在 electron/main.ts。
 * 现在集中在本文件，其它模块一律 import。
 *
 * ⚠️ 这只是「单一常量来源」收敛，**不等于安全**：这些密钥仍随源码与安装包分发。
 *   真正的外移（服务端下发 / 环境变量 / 系统钥匙串）是另一项独立任务。
 */

/** 钉钉企业内部应用 ClientId（原 AppKey / SuiteKey） */
export const DINGTALK_CLIENT_ID = 'dingc9w5wjuhtrqahvok';

/** 钉钉企业内部应用 AgentId */
export const DINGTALK_AGENT_ID = '5199010743';

/** 钉钉企业内部应用 ClientSecret（原 AppSecret / SuiteSecret） */
export const DINGTALK_CLIENT_SECRET = '_4l0EiCbaPMxPR5KTD308JvEY2PAEomFpWwtr2CjMq5UhitLzOS0aT0XG6QIY8E5';

/** 更新服务器 / 内置服务器的启动口令（主进程与管理入口共用） */
export const STARTUP_SECRET = '742540124';

/** 远程计算服务访问令牌（X-API-Key） */
export const COMPUTE_API_KEY = 'tskey-api-k1wKs6viin11CNTRL-G8wyYHVF9FHCfbNh3pavEHtFS7R7GqV1';

/** 远程计算服务认证密钥（Authorization: Bearer） */
export const COMPUTE_AUTH_KEY = 'tskey-auth-khREniNrjn11CNTRL-CFXF5awf7XU6wz3EPBDLXU2o9C58aYBJf';
