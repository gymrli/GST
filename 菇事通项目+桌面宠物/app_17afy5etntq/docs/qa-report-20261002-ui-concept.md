# QA 报告 · 菇事通 UI 概念效果页独立验证

- **日期**: 2026-10-02　**验证人**: 严过关 (Edward/Yan) · QA
- **交付物**: `prototype/gushitong-ui-concept.html`（66,296 B / 1,417 行，单文件）
- **验证方式**: **真实 Chromium 153（headless，CDP 直连）实测** + 静态源码核验。复跑脚本：`docs/qa-20261002-ui-concept.cjs`（`node docs/qa-20261002-ui-concept.cjs`，零第三方依赖，Node 22 内置 fetch/WebSocket 驱动 CDP）
- **结论**: **PASS**（42 项检查：PASS 42 / FAIL 0；含 1 项已知观察，见下）

## V1 真实浏览器打开 — PASS
- 操作：Chromium headless 经 CDP `Page.navigate` 打开 `file:///.../prototype/gushitong-ui-concept.html`
- 完整渲染：title 正常，DOM 1,052 节点；**控制台 0 error / 0 warning / 0 exception**（加载期+全部交互后双重采样，Network/Log/Runtime 三域监听）
- 无资源 404：全程仅 1 个 file:// 主文档请求 + 1 个 data: 内联资源，0 外部请求
- 截图：`docs/ui-concept-light.png`（浅色默认态）、`docs/ui-concept-dark.png`（菌丝深色态）、`docs/ui-concept-1000px.png`（窄视口）

## V2 零外部依赖 — PASS（独立复验）
- 静态：`<img>/<link>/@import` 0 处；`fetch(/XMLHttpRequest/http(s)://` 0 处（仅 SVG w3 命名空间与 data: URI 例外）
- 运行时：CDP Network 域监听全程 **0 个 http(s) 请求**；localStorage 无调用（仅注释提及）；页面未读写任何项目数据

## V3 导航结构 1:1 — PASS（与 `src/components/Layout.tsx` NAV_GROUPS 逐字对照）
- 5 组文案一致：鹿茸菇生产部 | 双孢菇生产部 | 综合分析 | HRM管理 | 生产监测
- **13 个导航项** key+文案逐一比对一致（personnel/attendance/stage-production/total-wage、bsm-personnel/bsm-attendance/piecework、dashboard/excel-functions、hrm-talent/hrm-employee、production-monitor/digital-manage）
  - ⚠️ 勘误：任务简报写「5 组 12 页」，实际真实应用 NAV_GROUPS 为 **13 项**（4+3+2+2+2），原型与真实应用一致，无缺失无自创
- 底部 4 项一致：数据库（含「3合1」徽标=上传/下载/备份包语义）、退出登录、下载客户端、关于

## V4 点击交互 10 项 — 全部 PASS（真实浏览器逐项实测，观察到的 DOM/样式变化）
| # | 操作 | 观察结果 |
|---|------|---------|
| 1 | 点击 HRM 组头 | `open` class、`aria-expanded=true`、chevron `matrix(-1,0,0,-1,0,0)`（180° 旋转）、内容区高度 0→76px；再点还原 |
| 2 | 点「监测看板」 | `page-monitor.active` + pageIn 淡入动画、面包屑变「生产监测/监测看板」 |
| 3 | CDP 真实鼠标 hover 卡片 | `transform: matrix(1,0,0,1,0,-2)`（抬升 2px）+ `:hover` 命中；点击后采样到 `.ripple` 涟漪节点 |
| 4 | 点折叠按钮 | `app.collapsed`、侧栏宽度 **64px**、品牌文字 opacity 0（图标态） |
| 5 | 点主题按钮 | `data-theme=dark`、body `rgb(8,19,16)`、按钮文字「菌丝深色」；深色下文字对比度实测：卡标题 15.19 / 指标数字 15.19 / 次要 7.46 / 最淡档 3.98（≥3 达标，无深底深字） |
| 6 | 聚焦搜索框 | 宽度 210→**290px**，绿色发光 box-shadow + brand 色 border |
| 7 | 点第 2 张指标卡 | selected 态迁移（第 2/4 张），原第 1 张取消 |
| 8 | 点菌房 R05 | `.sel` 高亮圈 + 信息条更新：房号 R05 / 阶段 告警 / 温度 22.4℃ / 湿度 82% |
| 9 | 点「人员信息」 | 占位页激活、标题「人员信息 · 效果建设中」、示意页隐藏；返回看板分析正常 |
| 10 | 状态覆盖 | 80 个可点元素 cursor 全部 pointer；:hover×9 / :active×4 / :focus-visible×9 规则均在 |

## V5 性能红线 — PASS（含 1 项已知观察）
- 体积 66,296 B ≤ 120KB；单文件
- 持续动效全部 CSS animation；**无 rAF/setInterval**（仅一处 600ms setTimeout 用于涟漪节点清理，一次性）
- 实测 CSS：所有 @keyframes 仅动画 `transform/opacity`；`filter/backdrop-filter` 0 处
- `prefers-reduced-motion: reduce` 浏览器模拟实测：孢子 `display:none`、动画时长 1e-6s（生效）
- **DOM 1,052 ≤ 1500**；load ≈110ms；**交互期长任务 = 0**
- ⚠️ 已知观察：冷启动首次解析偶发（4 次运行出现 2 次）单个 **95ms** 长任务（一次性构建 ~1050 DOM 节点），页面加载后完全空闲、交互零长任务，不构成「影响反应速度」——判定不阻塞，建议知悉

## V6 视觉三元素 + 排版 — PASS（截图取证）
- 蘑菇：品牌 logo（菌盖/菌柄/菌褶，浅色截图左上）、五组蘑菇造型组图标、菌房格蘑菇帽形（上圆下方）
- 科技：深色菌丝侧栏 + 辉光、菌丝网络拓扑图、网格底纹、mono 字体、科技切角
- 农业：土色/麦秆/叶绿批次标签（基质/灭菌/接种/养菌）、出菇量生长趋势、新芽/叶图标
- 无文字溢出/截断/重叠；对比度最淡档 3.98 可读；1440/1280/1000 三档视口均无横向溢出、无卡片重叠（实测 scrollWidth 与相邻卡片包围盒）

## V7 无副作用 — PASS
- `src/**`、`electron/**`、`package.json` 无任何晚于 2026-10-01 的修改（`find -newermt` 空结果）；package.json mtime 2026-09-30 19:56，早于原型交付时间
- `prototype/` 目录仅 1 个文件；页面运行时仅 1 个 file:// 主文档请求，零业务逻辑接入

## 测试轮次与路由
- Round 1：脚本编写 + 2 处测试代码自纠（连接符、getComputedStyle）+ 1 处测试台架伪影修正（device-metrics 模拟干扰鼠标坐标 → 清除模拟后复测 hover 通过，真实 CSS :hover 确认生效）
- Round 2：回归运行 ×4（42/42 PASS）；唯一失败项为冷启动长任务间歇复现，经数据判定为非产品缺陷
- **路由决策：NoOne（未发现产品代码缺陷，无需返给工程师）**

## 遗留未验证项
1. 仅 Chromium 153 验证，未测 Firefox/Safari/Edge 渲染差异
2. 'Noto Sans SC' 字体本机未安装，实际渲染走 Microsoft YaHei 回退（截图即回退效果）
3. 底部 4 个动作按钮（数据库/退出登录/下载客户端/关于）点击为无操作——与「暂不接入逻辑」一致，但未来接入时应补验证
4. 在线/离线演示胶囊切换（netPill）未纳入本轮用例（非必验清单项）
5. 动画「流畅度」以技术指标（长任务/合成器友好属性）替代人工目测，未做人眼主观评分
