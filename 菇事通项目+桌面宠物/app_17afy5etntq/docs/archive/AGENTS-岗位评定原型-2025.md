# 岗位综合评定可视化流程图应用 - 需求拆解文档

## 产品概述

- **产品类型**: 企业内部工具 / 流程图可视化应用 / 桌面客户端
- **场景类型**: <scene_type>prototype-app</scene_type>
- **目标用户**: 企业生产管理人员、人力资源部门、岗位评估人员
- **核心价值**: 将生产流程中的岗位按工序分组、以流程图形式可视化展示，支持动态新增阶段/工序/岗位，岗位信息的查看、编辑修正，以及图片和Excel导出，辅助岗位评定与人员配置决策
- **界面语言**: 中文
- **主题偏好**: 浅色（专业、简洁，适合企业内部使用）
- **导航模式**: 无导航（单页工具应用）
- **导航布局**: 无
- **部署方式**: Web应用 + Electron桌面客户端

---

## 页面结构总览

**页面文件**: `FlowChartPage.tsx`

| 区域 | 说明 |
|-----|------|
| 顶部工具栏 | 应用标题、新增阶段按钮、导出PNG按钮、导出Excel按钮、图例说明面板、缩放控制 |
| 流程图主画布 | 动态阶段分区展示，按工序分组的岗位节点流程图，支持缩放与平移 |
| 岗位编辑抽屉/弹窗 | 点击岗位节点后弹出，用于编辑岗位各项评定信息 |
| 新增阶段弹窗 | 点击工具栏"新增阶段"按钮弹出，用于创建新的生产阶段 |
| 新增工序弹窗 | 点击阶段标题旁"+"按钮弹出，用于在阶段下创建新工序 |
| 新增岗位弹窗 | 点击工序标题旁"+"按钮弹出，用于在工序下创建新岗位 |

---

## 页面布局建议

- **布局模式**: 上下分区（顶部工具栏 + 下方主画布），主画布为全屏流式流程图
- **视觉重心**: 流程图主画布 —— 用户核心诉求是查看和编辑岗位流程图，画布应占据页面主要空间
- **结果承载区**: 流程图画布即结果展示区；初始态直接渲染完整岗位的流程图数据
- **编辑交互**: 点击节点后从右侧滑出抽屉（Drawer）展示岗位详情表单，编辑后实时更新节点卡片显示
- **新增交互**: 阶段和工序旁的"+"按钮触发弹窗，支持动态扩展

---

## 数据来源声明

| 数据/操作 | 来源类型 | 实现要求 | mock 兜底 |
|---|---|---|---|
| 岗位数据（27个岗位） | demo-mock | `src/data/positions.ts` 中定义完整岗位数据常量，作为初始渲染数据源 | ✅ 本身就是 mock 初始数据 |
| 阶段数据（一阶段/二阶段） | demo-mock | `src/data/positions.ts` 中定义 INITIAL_STAGES，支持动态新增 | ✅ 本身就是 mock 初始数据 |
| 岗位信息编辑 | local-persist | 用户编辑后的数据存入 `localStorage` key=`position_eval_edited_data`，下次打开优先读取 | 无编辑时使用初始 mock 数据 |
| 阶段信息持久化 | local-persist | 用户新增的阶段数据存入 `localStorage` key=`position_eval_stages_data`，下次打开优先读取 | 使用初始 INITIAL_STAGES |
| 流程图导出PNG | import-export | 使用 html2canvas 将流程图画布区域渲染为 PNG，通过 Blob + a.click 触发下载 | 无 |
| 岗位数据导出Excel | import-export | 使用 xlsx 库生成 Excel 文件，包含完整岗位信息表，通过 Blob 触发下载 | 无 |
| 参考截图附件 | - | 用户提供岗位综合评定表截图，供设计参考版式风格 | 不参与功能链路 |

---

## 功能列表

- **页面**: 流程图主页面
  - **页面目标**: 以可视化流程图形式展示岗位的综合评定信息，支持查看、编辑、动态新增和导出
  - **功能点**:
    - **流程图渲染**: 按生产流程顺序横向排列工序，阶段用不同背景色/区域区分，每个工序内以卡片形式展示该工序下的所有岗位节点，支持动态阶段扩展
    - **岗位节点卡片展示**: 每个节点卡片显示岗位名称、配置人数、设备型号、多岗情况、劳动强度（颜色标签）、环境评定（颜色标签）、适配性（颜色标签）、岗位重要性（星级/数字标识）
    - **图例说明面板**: 顶部或侧边固定展示颜色图例，包含劳动强度（轻度/中度/重度）、环境评定（较差/一般/良好/舒适）、适配性（较难/中等/容易/极易）三个维度的颜色对应关系
    - **新增阶段**（操作型功能点）:
      - 触发: 点击顶部工具栏"新增阶段"按钮
      - 交互: 弹出 Dialog，包含表单字段（阶段名称、阶段颜色选择）
      - 提交: 创建新阶段对象并添加到 stages 数组，同时写入 localStorage
      - 反馈: toast.success('阶段已添加') + 关闭 Dialog + 画布实时刷新
      - 数据契约: IStage 必须含 id, name, color, processes
    - **新增工序**（操作型功能点）:
      - 触发: 点击阶段标题旁"+"按钮
      - 交互: 弹出 Dialog，包含表单字段（工序名称），显示所属阶段名称
      - 提交: 将工序名称添加到对应阶段的 processes 数组，同时写入 localStorage
      - 反馈: toast.success('工序已添加') + 关闭 Dialog + 画布实时刷新
    - **新增岗位**（操作型功能点）:
      - 触发: 点击工序标题旁"+"按钮或工序空状态的"新增岗位"按钮
      - 交互: 弹出 Dialog，包含完整表单字段（岗位名称、配置人数、设备型号、多岗情况、劳动强度、环境评定、适配性、岗位重要性），显示所属阶段和工序名称
      - 提交: 创建新岗位对象并添加到 positions 数组，同时写入 localStorage
      - 反馈: toast.success('岗位已添加') + 关闭 Dialog + 画布实时刷新
    - **编辑岗位信息**（操作型功能点）:
      - 触发: 点击任意岗位节点卡片
      - 交互: 右侧滑出 Drawer，包含表单字段（岗位名称、配置人数、设备型号、多岗情况、劳动强度下拉、环境评定下拉、适配性下拉、岗位重要性下拉/星级）
      - 提交: 点击"保存"按钮后，setPositions(prev => prev.map(p => p.id === target.id ? {...p, ...formData} : p))，同时写入 localStorage
      - 反馈: toast.success('岗位信息已更新') + 关闭 Drawer + 节点卡片实时刷新显示
      - 数据契约: IPosition 必须含 id, name, process, stage, headcount, equipment, multiPost, laborIntensity, environment, adaptability, importance
    - **导出PNG**: 点击顶部"导出图片"按钮，将流程图画布区域导出为PNG格式并下载，文件名包含日期（如"岗位综合评定流程图_20260720.png"）
    - **导出Excel**: 点击顶部"导出Excel"按钮，将所有岗位数据导出为Excel格式并下载，文件名包含日期（如"岗位综合评定表_20260720.xlsx"），表格结构与参考截图一致
    - **缩放与平移**: 提供缩放控制按钮（放大/缩小/重置）及鼠标滚轮缩放，支持拖拽平移画布，适配不同屏幕尺寸下的查看需求

---

## 数据结构定义

```ts
/**
 * 岗位数据接口
 */
interface IPosition {
  /** 唯一标识 */
  id: string;
  /** 岗位名称 */
  name: string;
  /** 所属工序 */
  process: string;
  /** 所属阶段 ID */
  stage: string;
  /** 配置人数 */
  headcount: number;
  /** 设备型号/编号 */
  equipment: string;
  /** 人/机多岗情况 */
  multiPost: string;
  /** 劳动强度评定：0未评定/1-5星 */
  laborIntensity: 0 | 1 | 2 | 3 | 4 | 5;
  /** 环境综合评定：0未评定/1-5星 */
  environment: 0 | 1 | 2 | 3 | 4 | 5;
  /** 人员适配性：0未评定/1-5星 */
  adaptability: 0 | 1 | 2 | 3 | 4 | 5;
  /** 岗位重要性：0未评定/1-5星 */
  importance: 0 | 1 | 2 | 3 | 4 | 5;
}

/**
 * 阶段数据接口
 */
interface IStage {
  /** 唯一标识 */
  id: string;
  /** 阶段名称 */
  name: string;
  /** 阶段颜色 */
  color: string;
  /** 所属工序列表 */
  processes: string[];
}

/**
 * 工序顺序配置
 */
const PROCESS_ORDER = [
  '锅炉', '料场', '配料', '装袋', '灭菌',
  '出炉', '冷却', '下架', '接种', '上架',
  '前培养', '后培养', '搔菌下架', '搔菌转运'
];

/**
 * 初始阶段配置（支持动态新增）
 */
const INITIAL_STAGES: IStage[] = [
  {
    id: 'stage1',
    name: '一阶段',
    color: 'orange',
    processes: ['锅炉', '料场', '配料', '装袋', '灭菌'],
  },
  {
    id: 'stage2',
    name: '二阶段',
    color: 'blue',
    processes: ['出炉', '冷却', '下架', '接种', '上架', '前培养', '后培养', '搔菌下架', '搔菌转运'],
  },
];

/**
 * 阶段颜色配置
 */
const STAGE_COLORS = [
  { id: 'orange', name: '橙色', bg: 'bg-gradient-to-r from-orange-500 to-amber-500', border: 'border-orange-200', bgLight: 'bg-orange-50/50' },
  { id: 'blue', name: '蓝色', bg: 'bg-gradient-to-r from-blue-500 to-cyan-500', border: 'border-blue-200', bgLight: 'bg-blue-50/50' },
  { id: 'green', name: '绿色', bg: 'bg-gradient-to-r from-green-500 to-emerald-500', border: 'border-green-200', bgLight: 'bg-green-50/50' },
  { id: 'purple', name: '紫色', bg: 'bg-gradient-to-r from-purple-500 to-violet-500', border: 'border-purple-200', bgLight: 'bg-purple-50/50' },
  { id: 'pink', name: '粉色', bg: 'bg-gradient-to-r from-pink-500 to-rose-500', border: 'border-pink-200', bgLight: 'bg-pink-50/50' },
  { id: 'yellow', name: '黄色', bg: 'bg-gradient-to-r from-yellow-500 to-amber-400', border: 'border-yellow-200', bgLight: 'bg-yellow-50/50' },
];
```

---

## 设计要点说明

1. **阶段区分**: 阶段使用不同的背景色调或分区边框，通过 STAGE_COLORS 配置支持多种颜色选择，形成视觉分界
2. **工序分组**: 每个工序用独立的分组框/色块包裹，顶部显示工序名称标签，框内纵向排列该工序的岗位卡片
3. **流程连线**: 相邻工序之间用箭头连接线表示生产流程方向，体现"工序按生产流程顺序排列"的要求
4. **节点卡片**: 卡片式设计，岗位名称为标题，其余信息以标签（Tag）/图标+文字形式紧凑展示，劳动强度、环境、适配性三项用颜色标签直观区分
5. **响应式**: 桌面端横向展开流程图；窄屏下支持横向滚动或切换为纵向布局，配合缩放功能保证可读性
6. **专业简洁风格**: 使用企业蓝/灰色系为主色调，避免花哨装饰，信息层级清晰，符合企业内部工具调性
7. **动态扩展**: 阶段和工序旁的"+"按钮采用统一风格，悬停时有明显的视觉反馈，点击后弹出简洁的表单弹窗

---

## Electron 客户端配置

### 开发脚本

| 命令 | 说明 |
|------|------|
| `npm run electron:dev` | 开发模式运行，同时启动 Vite 开发服务器和 Electron 窗口 |
| `npm run electron:build` | 构建生产版本，生成 dist 目录 |
| `npm run electron:package` | 打包成 Windows 安装包，输出到 release 目录 |

### 配置说明

- **主进程文件**: `electron/main.ts`
- **预加载脚本**: `electron/preload.ts`
- **TypeScript 配置**: `tsconfig.electron.json`
- **构建配置**: 在 `package.json` 的 `build` 字段中配置 electron-builder

---

<scene_type>prototype-app</scene_type>

# UI 设计指南

## 1. 设计推导依据

- **参考意图**: Free Direction —— 按需求文本与业务语义自主设计
- **核心情绪 / 应用类型**: 食用菌生产岗位综合评定流程图，企业内部管理工具，要求专业、清晰、可编辑、可导出
- **独特记忆点**: 以"工序分组色块 + 阶段色带 + 评定等级色标"三层颜色系统组织岗位节点，阶段颜色可自定义，劳动强度/环境/适配性用左侧色条快速识别

## 2. Art Direction

- **方向名**: 工业流程图谱
- **Design Style**: Swiss Minimalist + Grid 网格 —— 高密度信息、清晰分组、低装饰，适合企业内部评定工具
- **DNA 参数**: 圆角 subtle (rounded-md) / 阴影 subtle (shadow-sm) / 间距 compact-to-standard (gap-3~4, p-4~6) / 字体方向 无衬线清晰可读 / 装饰手法 左侧色条 + 分组背景色块 + 细线连接线
- **应用类型**: Tool / Workflow —— 横向流程画布 + 顶部工具栏 + 侧/底图例

## 3. Color System

**色彩关系**: 冷灰工作台底 + 白卡片承载节点 + 阶段语义色(可自定义)区分阶段 + 三级评定色条(劳动强度/环境/适配性)
**配色设计理由**: 主色用工业蓝承担交互与品牌；阶段语义色可通过配置选择，支持多种颜色主题；评定等级用独立色条不干扰主色
**主色推导**: 从"企业内部管理工具 + 工业流程"语义出发，选沉稳工业蓝作 primary；阶段语义色作为分组背景与标签，不抢主交互
**使用比例**: 65% 中性(灰底白卡深字) / 25% 阶段语义色(分组背景) / 10% primary + 评定色条

| 角色 | CSS 变量 | Tailwind Class | HSL 值 | 设计说明 |
|---|---|---|---|---|
| bg | `--background` | `bg-background` | hsl(210 20% 96%) | 画布背景，浅冷灰工作台 |
| card | `--card` | `bg-card` | hsl(0 0% 100%) | 岗位节点卡片，纯白承载信息 |
| text | `--foreground` | `text-foreground` | hsl(215 28% 17%) | 岗位名称与核心数据 |
| textMuted | `--muted-foreground` | `text-muted-foreground` | hsl(215 14% 45%) | 设备、多岗、辅助标签 |
| primary | `--primary` | `bg-primary` / `text-primary` | hsl(210 100% 42%) | 主按钮、选中态、编辑交互 |
| primaryForeground | `--primary-foreground` | `text-primary-foreground` | hsl(0 0% 100%) | primary 上的文字 |
| accent | `--accent` | `bg-accent` | hsl(210 20% 92%) | hover/focus 浅底、选中浅底 |
| accentForeground | `--accent-foreground` | `text-accent-foreground` | hsl(215 28% 17%) | accent 上的文字 |
| border | `--border` | `border-border` | hsl(214 15% 85%) | 卡片边界、连接线、分隔线 |

**语义色提示**:
- 阶段色(可配置): 通过 STAGE_COLORS 提供 6 种颜色选项，用于阶段分组背景与标题
- 劳动强度(3级): 轻度 `hsl(140 50% 90%) / hsl(140 40% 60%) / hsl(145 45% 25%)`，中度 `hsl(42 90% 90%) / hsl(40 85% 60%) / hsl(35 70% 30%)`，重度 `hsl(0 75% 92%) / hsl(0 70% 60%) / hsl(0 65% 30%)`
- 环境评定(4级): 较差 `hsl(0 40% 90%)`，一般 `hsl(42 60% 90%)`，良好 `hsl(140 40% 90%)`，舒适 `hsl(200 60% 92%)`；对应 border 与 text 同色系加深
- 人员适配性(4级): 较难 `hsl(0 40% 90%)`，中等 `hsl(42 60% 90%)`，容易 `hsl(140 40% 90%)`，极易 `hsl(200 60% 92%)`；对应 border 与 text 同色系加深
- 所有语义色饱和度控制在 40-85% 区间，与 primary 工业蓝色温拉开但不刺眼

## 4. 字体与节奏

- **font-display**: Noto Sans SC —— 中文岗位名称清晰，工业工具感
- **font-body**: Noto Sans SC —— 信息密度高、多字段排列整齐
- **字号**: 工序标题 text-lg font-semibold；岗位名称 text-base font-semibold；配置人数/设备/多岗 text-sm；评定标签 text-xs
- **圆角**: 中 (rounded-md) —— 卡片与按钮统一 6px，专业不生硬

## 5. 全局布局契约

- **Reference Layout Use**: 按需求结构推导，工序横向排列，每道工序下纵向堆叠岗位节点，支持动态扩展
- **Page / Section Order**: 顶部工具栏(标题 + 新增阶段 + 导出PNG + 导出Excel + 缩放控制) → 主画布区(阶段色带 + 横向流程图) → 底部图例说明(劳动强度/环境/适配性/重要性)
- **Standard Content Zone**: 画布区 `max-w-[1600px] mx-auto`，支持横向滚动与缩放；工具栏与图例同宽
- **Shell / Frame Alignment**: 内容容器与框架同宽，工具栏固定在顶部，画布可独立滚动
- **Padding & Rhythm**: `px-4 md:px-6 py-4`，工序组间距 gap-6，岗位节点间距 gap-3
- **Full-bleed Zones**: 流程图画布可超出视口宽度，使用 `overflow-x-auto` 承载
- **Local Narrowing**: 编辑弹窗表单收窄至 `max-w-md`
- **Overflow Strategy**: 流程图横向溢出用 `overflow-x-auto` + 缩放控制；移动端可切换纵向排列
- **Flexibility Boundary**: 允许移动端工序排列方向、卡片内边距微调；不允许切换阶段色系统、圆角语言或主色

## 6. 视觉与动效

- **装饰**: 左侧色条 + 分组色块 + 箭头连接线
- **阴影/边界**: 轻 —— 卡片用 1px border + subtle shadow，分组用背景色块区分
- **动效**: 克制 —— hover 卡片轻微上浮 + border 加深；编辑弹窗淡入；连接线无动画；新增按钮 hover 时有缩放效果

## 7. 组件原则

- 岗位节点卡片：左侧 4px 色条(劳动强度)，内部岗位名称 + 人数徽标 + 设备/多岗小字 + 底部三个评定标签(环境/适配性/重要性)
- 工序分组框：带标题的圆角分组容器，背景用阶段色浅底，内部纵向排列岗位卡片，标题旁有"+"按钮用于新增岗位
- 阶段色带：阶段大标题 + 横向色条背景，贯穿对应工序分组上方，标题旁有"+"按钮用于新增工序
- 编辑弹窗：点击节点触发，表单包含全部字段，保存后实时更新
- 新增阶段弹窗：简洁表单，包含阶段名称和颜色选择
- 新增工序弹窗：简洁表单，显示所属阶段，包含工序名称输入
- 新增岗位弹窗：完整表单，显示所属阶段和工序，包含所有岗位信息字段
- 图例：底部固定或悬浮面板，用色块 + 文字说明三级评定系统
- 所有交互元素必须有 focus-visible 环

## 8. Image Direction

- **Image Role**: 无
- **Image Art Direction**: 无强制图片需求，视觉记忆点通过阶段色带、评定色条、分组色块建立
- **Image Prompt Keywords**: 无
- **Image Avoidance**: 避免通用工厂素材图、商务人物插图、无意义工业背景图

## 9. Anti-patterns

- **Rainbow flowchart**: 每个工序用完全不同色相，造成视觉混乱；阶段颜色通过配置统一管理，同一阶段内工序用同色系深浅或边框区分
- **Color-only status**: 劳动强度/环境/适配性只用颜色表达；必须同时用文字标签或图标辅助
- **Overflow collapse**: 工序过多硬塞进视口导致节点过小不可读；用横向滚动 + 缩放控制保证最小可读尺寸
- **Export mismatch**: 导出 PNG/Excel 时数据与屏幕显示不一致；导出需使用相同数据来源与完整信息
- **Mono-hue tyranny**: 主色铺满按钮、tab、边框、链接；primary 只用于主操作(新增/导出/保存)与选中态，其余用中性色 + 阶段语义色
- **Dense card bloat**: 每个节点塞过多信息导致卡片过高；采用"主信息大字号 + 评定标签小徽标"层级，设备/多岗用 muted 小字
