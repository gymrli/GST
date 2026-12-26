import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { BookOpen, MessageSquare, Check, Sparkles } from 'lucide-react';
import FeedbackForm from './FeedbackForm';

declare const __APP_VERSION__: string;

/** 当前文档对应的应用版本（构建时由 vite 注入，随 package.json 自动更新，避免文档版本漂移） */
const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

/** 文档最后更新年月 */
const DOC_UPDATED_AT = '2026 年 12 月';

/** 功能模块总览：与当前侧边栏分组一一对应（4 个业务分组 + AI 助手独立入口 + 功能试验室） */
const MODULE_GROUPS = [
  {
    group: '鹿茸菇生产部',
    desc: '鹿茸菇生产全流程：人员 → 考勤 → 计件 → 工资，以及生产监测、企业通知与申购计划',
    dot: 'from-primary to-info',
    items: [
      { name: '人员信息', desc: '员工档案录入查询、Excel 批量导入导出、假勤统计' },
      { name: '智能考勤', desc: '月度日历式考勤录入、考勤图片识别；加班批量识别支持「从微信群获取」与「AI 纠错」' },
      { name: '阶段计件', desc: '前段（配料/灭菌/接种）与后段（采收/烘干/包装）工序计件，支持外包标记与检测计件' },
      { name: '工资核算', desc: '计时/计件/混合/包月四类核算，Excel 式大表（基础信息栏冻结），含绩效考核与非计件计时录入' },
      { name: '出勤查询', desc: '按人员、日期多维检索出勤与加班明细' },
      { name: '任务记录', desc: '生产任务登记、待办跟踪与提醒' },
      { name: '生产监测', desc: '监测看板（含人工成本计算）与数字化管理台账' },
      { name: '企业通知', desc: '通知管理与意见管理（意见箱）' },
      { name: '生产申购计划', desc: '生产/仓库/行政申购计划、参考图片、归档与打印导出' },
    ],
  },
  {
    group: '双孢菇生产部',
    desc: '双孢菇独立的人员、考勤、产能数据与看板分析',
    dot: 'from-success to-success',
    items: [
      { name: '人员信息', desc: '双孢菇生产部员工档案管理' },
      { name: '智能考勤', desc: '双孢菇生产部日常考勤记录与月度统计' },
      { name: '出勤查询', desc: '双孢菇生产部人员出勤与加班明细查询' },
      { name: '任务记录', desc: '双孢菇生产部任务登记与待办跟踪（数据与鹿茸菇分开）' },
      { name: '产能数据', desc: '双孢菇产能录入、核算与汇总' },
      { name: '数据分析', desc: '看板分析：考勤率、产能趋势、产量统计等多维可视化看板' },
    ],
  },
  {
    group: 'HRM管理',
    desc: '从招聘意向到正式入职的人才全周期管理',
    dot: 'from-primary to-primary',
    items: [
      { name: '意向人才库', desc: '意向人才登记与跟进，身份证 OCR 识别，一键转正入职' },
      { name: '员工管理', desc: '在职员工信息维护、岗位异动与离职管理' },
    ],
  },
  {
    group: 'AI 助手',
    desc: '内置对话助手，支持自定义模型与工具调用（独立入口，固定在 HRM管理 分组下方）',
    dot: 'from-info to-primary',
    items: [
      { name: 'AI 助手', desc: '对话问答、可配置自定义模型；工具调用可只读读取微信群加班消息，并把整理好的加班文本填入加班批量识别输入框（只填不写库）；支持学习记忆' },
    ],
  },
  {
    group: '功能试验室',
    desc: '内嵌电子表格 + Excel 公式内核 + 多维表格，自定义实验与数据建模',
    dot: 'from-destructive to-primary',
    items: [
      { name: '项目实验室', desc: '自建实验区与多表单（Excel 函数公式、跨表关联、多维分组汇总）+ 图形制作（思维导图 / 组织架构图）' },
      { name: '表格函数', desc: 'Excel 函数速查手册：分类检索、语法说明、应用示例一键复制' },
    ],
  },
];

/** 核心能力列表 */
const FEATURES = [
  {
    title: '全流程生产管理',
    desc: '覆盖从人员招聘到生产计件的完整链路，包含人员信息、智能考勤、阶段计件、工资核算、生产监测、企业通知与申购计划等核心模块',
  },
  {
    title: 'AI 助手与工具调用',
    desc: '内置 AI 助手，可自定义模型；开启「工具调用」后能只读读取微信群加班消息，并整理成加班文本填入「智能考勤 → 智能识别 → 加班批量识别」输入框（只填不写库）；对话框中会逐行展示工具调用记录',
  },
  {
    title: 'AI 纠错 + 人工复核',
    desc: '加班批量识别新增「AI 纠错」：对照人员姓名表只纠正错字、断行和标点，不增删人员、不改小时数和日期；弹窗对照原文与纠正结果，必须人工点「采用纠正结果」才替换输入框，之后仍需人工点「识别加班」确认，系统不会自动写库',
  },
  {
    title: '项目实验室（内嵌表格）',
    desc: '内置电子表格：支持 Excel 函数公式运算（SUM/IF/VLOOKUP 等 30+ 函数）、跨表引用、多维分组汇总，鼠标右键菜单、拖选多选、区域复制粘贴与 Excel/WPS 双向互通',
  },
  {
    title: '智能数据导入导出',
    desc: '支持 Excel 批量导入员工、考勤、计件数据，智能识别表头；一键导出各类报表，兼容腾讯文档在线同步',
  },
  {
    title: '多端数据同步',
    desc: '支持桌面客户端、网页端、手机网页端与微信小程序；业务数据上传云端服务器并按账号隔离存储，离线操作自动排队，联网后自动同步，确保数据不丢失',
  },
  {
    title: '可视化数据分析',
    desc: '综合看板展示考勤统计、阶段产能、生产趋势等多维度图表，数据核对功能自动检测计件与入库差异',
  },
  {
    title: 'OCR 智能识别',
    desc: '集成身份证 OCR 识别、考勤图片识别与微信群消息读取，自动提取关键信息，减少手工录入工作量',
  },
  {
    title: '桌面客户端体验',
    desc: 'Electron 桌面端提供本地服务器管理、自动更新、原生文件操作等增强能力，支持离线独立运行',
  },
];

/** 本版更新（v0.3.155） */
const HIGHLIGHTS = [
  {
    tag: '新增',
    title: 'AI 助手接入本机工具：可读取微信群加班消息并填入加班批量识别输入框',
    desc: '「AI 助手」页面顶部可切换「工具调用：开/关」。开启后，直接说「读取今天微信群的加班消息，整理成加班文本并填入加班批量识别输入框」，AI 会只读获取「黔江菌厂早会群(生产招聘)」当天消息，整理后填入「智能考勤 → 智能识别 → 加班批量识别」输入框并自动打开该分区。只填文本，不自动识别、不写库；对话框会逐行显示工具调用过程，模型不支持工具调用时自动回退为普通对话。',
  },
  {
    tag: '新增',
    title: '加班批量识别新增「AI 纠错」，AI 纠错 + 人工复核双保险',
    desc: '在「从微信群获取」与「识别加班」之间新增「AI 纠错」按钮：调用当前 AI 模型对照人员姓名表校对输入框文本，只纠正明显的错字、断行和标点，不增删人员、不改小时数和日期。结果先弹窗展示原文、纠正后文本、修改清单与拿不准的地方；必须由人工点「采用纠正结果」才会替换输入框，之后仍需人工点「识别加班」预览确认，系统不会自动写库。',
  },
  {
    tag: '优化',
    title: '加班批量识别支持微信群消息格式',
    desc: '支持群消息里的多人并列、每人不同小时、括号备注、部门分段等写法，原有粘贴格式保持兼容。OCR 可能出现的错字、断行可先用「AI 纠错」辅助，再人工核对后点「识别加班」。',
  },
  {
    tag: '优化',
    title: '帮助中心使用文档全面更新',
    desc: '按当前侧边栏同步「功能模块总览」「核心能力」「适用场景」「建议阅读顺序」，补充 AI 助手、工具调用、AI 纠错与多端协同说明；本版更新单独展示，历史更新说明折叠归纳、默认收起。',
  },
];

/** 历史更新归纳（默认折叠，点击展开） */
const PREVIOUS_UPDATES = [
  {
    version: 'v0.3.154',
    date: '2026-12-20',
    items: [
      '新增「AI 助手」独立页面：支持自定义模型、对话记录本机按账号隔离保存、学习记忆',
      '修复自定义小组分区「生成本组当日记录 / 加人 / 清空本组成果」点击无响应',
    ],
  },
  {
    version: 'v0.3.153',
    date: '2026-12-19',
    items: [
      '页面切换与启动性能优化：总工资核算、产能数据等常用页面保留缓存',
      '导出 Excel 改为按需加载，减少首屏体积',
    ],
  },
  {
    version: 'v0.3.128 – v0.3.152',
    date: '2026-12-09 至 2026-12-18',
    items: [
      '手机网页端与微信小程序同步升级：扫码入职登记、意见反馈、个人计件/工资/考勤查询、绩效与加班明细',
      '新增生产申购计划、企业通知 / 意见管理、数字化管理',
      '工资核算、阶段计件、考勤与人员识别持续优化：班组长基数、切根袋装、外包标记、识别异常提示等',
    ],
  },
  {
    version: 'v0.3.25 及更早',
    date: '历史版本归纳',
    items: [
      '耗材申购与归档、岗位单价按月保存、鲜菇采收班组长基数切换、非计件计时录入、绩效考核、管理绩效沿用上月',
      '阶段计件：共享/独立产量按天切换、小组卡片加人/提前下班/每小时人均产值、检测计件、跨模块重复识别、上架机跟随合计',
      '项目实验室（内嵌 Excel 表格 / 公式内核 / 多维视图 / 打印）、表格函数速查、监测看板人工成本、总工资核算冻结列与 Excel 导入导出',
    ],
  },
];

/** 适用场景卡片 */
const SCENARIOS = [
  { icon: '👥', title: '人员档案管理', desc: '员工信息统一录入与查询，25 项字段完整覆盖，支持 Excel 批量导入导出，卡片式档案浏览' },
  { icon: '📅', title: '考勤日常记录', desc: '按月日历式考勤录入，支持正常/请假/休息/加班多种状态；加班批量识别支持从微信群获取、AI 纠错与人工复核' },
  { icon: '📊', title: '产能计件核算', desc: '按人员、育室、库房多维度录入计件数据，自动计算日工资，支持外包等特殊情况' },
  { icon: '🏭', title: '阶段生产跟踪', desc: '前段（配料/灭菌/接种）后段（采收/烘干/包装）分阶段计件管理，月度汇总一目了然' },
  { icon: '💰', title: '总工资核算', desc: '计时/计件/混合/包月四类工资口径统一核算，明细表支持冻结基础信息栏，方便横向比对' },
  { icon: '🧪', title: '项目实验与建模', desc: '用内嵌表格搭建自定义实验表：公式自动运算、跨表引用关联、按字段分组汇总，替代散落的临时 Excel' },
  { icon: '📈', title: '生产数据分析', desc: '综合看板可视化展示考勤率、产能趋势、菇类产量统计，辅助生产决策' },
  { icon: '🔍', title: '数据交叉核对', desc: '计件数据与成品入库数据自动比对，差异项高亮标注，确保产量数据准确' },
  { icon: '🤝', title: '招聘人才管理', desc: '意向人才库跟踪招聘进展，OCR 身份证自动识别，一键转正为正式员工' },
  { icon: '🤖', title: 'AI 办公辅助', desc: 'AI 助手可读取微信群加班消息并填入加班批量识别输入框；AI 纠错先给建议、人工复核确认后再识别，安全不写库' },
  { icon: '☁️', title: '云端数据备份', desc: '业务数据和操作历史上传至公网服务器，支持增量备份，换电脑或换机时一键恢复' },
];

/** 与传统 Excel 管理方式的对比 */
const COMPARISONS = [
  { old: '数据分散在多个表格中，查找困难', new: '统一数据库管理，按模块分类，快速检索' },
  { old: '手动计算计件工资，易出错', new: '自动核算产量与工资，规则配置即算即得' },
  { old: '考勤记录靠人工填写，统计繁琐', new: '日历式快速录入，月度统计一键生成' },
  { old: '数据只有一个人能编辑，协作困难', new: '多用户按权限操作，数据实时同步' },
  { old: '临时通知、意见反馈靠口头传达，容易遗漏', new: '企业通知、意见管理、任务记录统一在线流转，跟进有据可查' },
  { old: '临时计算要另建 Excel 文件，用完就散', new: '项目实验室直接内嵌表格 + 公式内核，随系统一起备份' },
  { old: '数据核对需人工比对，耗时耗力', new: '自动交叉校验，差异项智能提醒' },
  { old: '文件存在本地，电脑损坏数据丢失', new: '云端备份 + 本地存储双重保障，随时恢复' },
  { old: '报表制作靠手工，时效性差', new: '看板实时更新，图表自动生成' },
];

/** 建议阅读顺序 */
const READING_ORDER = [
  { title: '快速开始', desc: '了解如何安装启动壹朵蘑菇 办公系统、首次登录与初始化配置，以及界面的基本结构' },
  { title: '人员信息与智能考勤', desc: '学习录入员工信息、批量导入导出；掌握考勤录入、考勤图片识别、微信群获取加班消息、AI 纠错与加班批量识别' },
  { title: '阶段计件与总工资核算', desc: '了解计件数据录入、岗位单价设置、月度计件汇总，以及四类工资口径的核算与导出' },
  { title: 'AI 助手与工具调用', desc: '在「AI 助手」页面配置模型、开关工具调用，让 AI 读取微信群加班消息并整理填入加班批量识别输入框' },
  { title: '项目实验室与表格函数', desc: '学习自建实验区、公式输入与跨表引用、多维视图分组汇总，以及常用函数速查' },
  { title: '数据备份与多端协同', desc: '了解云端数据上传/下载、桌面端/网页端/手机端/小程序协同机制和数据冲突处理' },
];

type Category = 'bug' | 'suggestion' | 'question' | 'other';

interface HelpDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export default function HelpDialog({ open, onOpenChange }: HelpDialogProps) {
  /** 反馈 tab 内嵌状态：tab 切换到 feedback 时强制重置（FeedbackForm 自管状态） */
  const [feedbackTabKey, setFeedbackTabKey] = useState(0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[860px] max-w-[95vw] h-[85vh] max-h-[85vh] p-0 overflow-hidden flex flex-col">
        <DialogHeader className="px-6 pt-6 pb-3 border-b border-border">
          <DialogTitle className="text-lg">帮助</DialogTitle>
        </DialogHeader>

        <Tabs
          defaultValue="docs"
          className="flex-1 flex flex-col overflow-hidden"
          onValueChange={(v) => {
            if (v === 'feedback') setFeedbackTabKey((k) => k + 1);
          }}
        >
          <div className="px-6 pt-3">
            <TabsList className="w-fit">
              <TabsTrigger value="docs" className="flex items-center gap-1.5 px-3">
                <BookOpen className="size-3.5" />
                使用文档
              </TabsTrigger>
              <TabsTrigger value="feedback" className="flex items-center gap-1.5 px-3">
                <MessageSquare className="size-3.5" />
                意见反馈
              </TabsTrigger>
            </TabsList>
          </div>

          {/* 使用文档 */}
          <TabsContent
            value="docs"
            className="flex-1 overflow-y-auto px-6 py-5 mt-0 data-[state=inactive]:hidden"
          >
            <div className="space-y-8">
              {/* 导读 */}
              <div>
                <h2 className="text-xl font-bold text-foreground mb-3 pb-2 border-b-2 border-primary inline-block">
                  壹朵蘑菇 办公系统 简介
                </h2>
                <p className="text-sm leading-7 text-foreground">
                  <strong className="text-primary font-semibold">壹朵蘑菇 办公系统</strong>
                  {' '}
                  是面向食用菌生产企业的全流程办公管理系统。覆盖人员管理、考勤记录、产能计件、阶段生产、总工资核算、生产监测、企业通知等核心模块，内置「AI 助手」与「项目实验室」电子表格，支持数据云端备份与多端同步，让生产管理更高效、更透明。
                </p>
                <p className="mt-3 text-sm leading-7 text-muted-foreground">
                  壹朵蘑菇 办公系统专为鹿茸菇、双孢菇等食用菌生产场景设计，将分散在 Excel 表格中的人员、考勤、计件、生产数据统一管理，提供可视化看板与 AI 办公辅助。系统同时支持电脑网页端、桌面客户端、手机网页端和微信小程序，数据按账号隔离存储、自动同步，随时随地处理生产事务。
                </p>
                <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-info/10 text-primary font-medium">
                    当前版本 v{APP_VERSION}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-muted text-muted-foreground">
                    5 大分组 · 20 个功能模块
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-muted text-muted-foreground">
                    电脑端 / 网页端 / 手机端 / 小程序多端可用
                  </span>
                </div>
              </div>

              {/* 一、功能模块总览 */}
              <section>
                <h2 className="text-xl font-bold text-foreground mb-4 pb-2 border-b-2 border-primary inline-block">
                  一、功能模块总览
                </h2>
                <div className="space-y-4 mt-4">
                  {MODULE_GROUPS.map((g) => (
                    <div key={g.group} className="bg-card border border-border rounded-md overflow-hidden">
                      <div className="flex items-start gap-3 px-4 py-3 border-b border-border bg-muted/30">
                        <span className={`mt-1 size-2.5 rounded-full bg-gradient-to-br ${g.dot} shrink-0`} />
                        <div>
                          <div className="text-sm font-semibold text-foreground">{g.group}</div>
                          <p className="text-xs text-muted-foreground mt-0.5">{g.desc}</p>
                        </div>
                      </div>
                      <ul className="divide-y divide-border">
                        {g.items.map((it) => (
                          <li key={it.name} className="flex items-start gap-3 px-4 py-2.5">
                            <span className="text-xs font-medium text-foreground min-w-[5.5rem] shrink-0 mt-0.5">
                              {it.name}
                            </span>
                            <span className="text-xs text-muted-foreground leading-5">{it.desc}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs text-muted-foreground leading-5">
                  说明：各账号可见的模块由管理员在后台按角色分配，实际显示的模块可能少于上表。
                </p>
              </section>

              {/* 二、核心能力 */}
              <section>
                <h2 className="text-xl font-bold text-foreground mb-4 pb-2 border-b-2 border-primary inline-block">
                  二、核心能力
                </h2>
                <ul className="space-y-2.5 mt-4">
                  {FEATURES.map((f) => (
                    <li
                      key={f.title}
                      className="relative pl-12 pr-4 py-3 bg-card border border-border rounded-md hover:border-primary hover:shadow-sm transition-all"
                    >
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 size-6 rounded bg-gradient-to-br from-primary to-info flex items-center justify-center">
                        <Check className="size-3.5 text-white" strokeWidth={3} />
                      </span>
                      <div className="text-sm font-semibold text-foreground">{f.title}</div>
                      <p className="text-xs text-muted-foreground mt-1 leading-5">{f.desc}</p>
                    </li>
                  ))}
                </ul>
              </section>

              {/* 三、本版更新 */}
              <section>
                <h2 className="text-xl font-bold text-foreground mb-4 pb-2 border-b-2 border-primary inline-block">
                  三、本版更新（v{APP_VERSION}）
                </h2>
                <ul className="space-y-2.5 mt-4">
                  {HIGHLIGHTS.map((h) => (
                    <li
                      key={`${h.tag}-${h.title}`}
                      className="relative pl-12 pr-4 py-3 bg-card border border-border rounded-md"
                    >
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 size-6 rounded bg-gradient-to-br from-primary to-info flex items-center justify-center">
                        <Sparkles className="size-3.5 text-white" />
                      </span>
                      <div className="text-sm font-semibold text-foreground">
                        <span
                          className={`inline-block mr-2 px-1.5 py-0.5 rounded text-2xs font-medium align-middle ${
                            h.tag === '新增'
                              ? 'bg-primary/15 text-primary'
                              : 'bg-warning/15 text-warning'
                          }`}
                        >
                          {h.tag}
                        </span>
                        {h.title}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 leading-5">{h.desc}</p>
                    </li>
                  ))}
                </ul>

                {/* 历史更新说明：折叠归纳，默认收起 */}
                <details className="mt-4 group">
                  <summary className="cursor-pointer select-none list-none flex items-center justify-between gap-2 px-4 py-3 rounded-md border border-border bg-muted/30 hover:bg-muted/50 transition-colors">
                    <span className="text-sm font-semibold text-foreground">
                      历史更新说明（点击展开 / 收起）
                    </span>
                    <span className="text-xs text-muted-foreground group-open:hidden">
                      共 {PREVIOUS_UPDATES.length} 组 · 已折叠
                    </span>
                    <span className="text-xs text-muted-foreground hidden group-open:inline">
                      点击收起
                    </span>
                  </summary>
                  <div className="mt-3 space-y-3">
                    {PREVIOUS_UPDATES.map((u) => (
                      <div key={u.version} className="bg-card border border-border rounded-md overflow-hidden">
                        <div className="px-4 py-2.5 bg-muted/30 border-b border-border flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-foreground">{u.version}</span>
                          <span className="text-xs text-muted-foreground">{u.date}</span>
                        </div>
                        <ul className="px-4 py-2.5 space-y-1.5 list-disc pl-8">
                          {u.items.map((it, i) => (
                            <li key={i} className="text-xs text-muted-foreground leading-5">{it}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </details>
              </section>

              {/* 四、适用场景 */}
              <section>
                <h2 className="text-xl font-bold text-foreground mb-4 pb-2 border-b-2 border-primary inline-block">
                  四、适用场景
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                  {SCENARIOS.map((s) => (
                    <div
                      key={s.title}
                      className="bg-card border border-border rounded-md p-4 hover:border-primary hover:shadow-sm transition-all"
                    >
                      <div className="size-9 rounded-md bg-info/10 text-primary flex items-center justify-center text-lg font-bold mb-2.5">
                        {s.icon}
                      </div>
                      <div className="text-sm font-semibold text-foreground mb-1">{s.title}</div>
                      <p className="text-xs text-muted-foreground leading-5">{s.desc}</p>
                    </div>
                  ))}
                </div>
              </section>

              {/* 五、与传统 Excel 管理的区别 */}
              <section>
                <h2 className="text-xl font-bold text-foreground mb-4 pb-2 border-b-2 border-primary inline-block">
                  五、与传统 Excel 管理的区别
                </h2>
                <div className="border border-border rounded-md overflow-hidden mt-4">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-muted">
                        <th className="px-4 py-2.5 text-left font-semibold text-foreground border-b border-border w-1/2">
                          传统 Excel 管理
                        </th>
                        <th className="px-4 py-2.5 text-left font-semibold text-primary border-b border-border w-1/2">
                          壹朵蘑菇 办公系统
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {COMPARISONS.map((c, i) => (
                        <tr key={i} className="hover:bg-muted/40">
                          <td className="px-4 py-2.5 text-muted-foreground border-b border-border align-top">
                            {c.old}
                          </td>
                          <td className="px-4 py-2.5 text-primary font-medium border-b border-border align-top">
                            {c.new}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="mt-4 bg-info/10 border-l-4 border-primary rounded-r-md px-4 py-3 text-xs text-foreground">
                  <strong className="text-primary">提示：</strong>
                  壹朵蘑菇 办公系统并非完全替代 Excel，而是与 Excel 深度协同。系统支持从 Excel 导入历史数据，也可将系统数据导出为 Excel 进行二次加工，满足不同使用习惯。
                </div>
              </section>

              {/* 六、建议阅读顺序 */}
              <section>
                <h2 className="text-xl font-bold text-foreground mb-4 pb-2 border-b-2 border-primary inline-block">
                  六、建议阅读顺序
                </h2>
                <ol className="border border-border rounded-md overflow-hidden mt-4">
                  {READING_ORDER.map((r, i) => (
                    <li
                      key={r.title}
                      className="relative pl-16 pr-4 py-3.5 border-b border-border last:border-b-0 bg-card"
                    >
                      <span className="absolute left-5 top-1/2 -translate-y-1/2 size-7 rounded-full bg-gradient-to-br from-primary to-info text-white font-bold text-xs flex items-center justify-center">
                        {i + 1}
                      </span>
                      <div className="text-sm font-semibold text-foreground mb-0.5">{r.title}</div>
                      <p className="text-xs text-muted-foreground leading-5">{r.desc}</p>
                    </li>
                  ))}
                </ol>
              </section>

              {/* 页脚 */}
              <footer className="pt-2 border-t border-border flex justify-between items-center text-xs text-muted-foreground">
                <span>
                  文档版本 v{APP_VERSION} · 最后更新：{DOC_UPDATED_AT}
                </span>
                <span>玖鲜生物©2026</span>
              </footer>
            </div>
          </TabsContent>

          {/* 意见反馈 */}
          <TabsContent
            value="feedback"
            className="flex-1 overflow-y-auto px-6 py-5 mt-0 data-[state=inactive]:hidden"
          >
            <div className="max-w-xl mx-auto py-2 space-y-5">
              <div className="text-center space-y-2">
                <div className="size-12 rounded-full bg-info/10 text-primary flex items-center justify-center mx-auto">
                  <MessageSquare className="size-6" />
                </div>
                <h2 className="text-lg font-bold text-foreground">意见反馈</h2>
                <p className="text-xs text-muted-foreground leading-5">
                  您的每一条建议都是壹朵蘑菇 办公系统持续优化的动力。填写下方表单提交后，管理员可在后台查看并跟进处理。
                </p>
              </div>

              {/* key 变化时强制重置表单（每次切回 tab 都是新表单） */}
              <FeedbackForm key={feedbackTabKey} />

              <div className="bg-muted/30 rounded-md p-3 text-2xs text-muted-foreground leading-5 space-y-1">
                <p>📌 反馈内容提交至云端服务器，会进入 <strong className="text-foreground">「意见箱」</strong>，管理员可在意见箱中查阅并跟进处理。</p>
                <p>🔒 反馈将关联您当前的登录账号与客户端版本，便于定位问题与跟进处理。</p>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
