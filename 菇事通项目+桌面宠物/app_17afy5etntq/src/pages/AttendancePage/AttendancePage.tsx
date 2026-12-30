import React, { useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect, memo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAppData } from '@/components/Layout';
import EmployeeEditDialog from '@/components/EmployeeEditDialog';
import {
  getMonthDays,
  ATTENDANCE_STATUS_CONFIG,
  isEmployeeActiveOn,
  isEmployeeResigned,
  parseResignationDate,
  type AttendanceStatus,
  type IEmployee,
  type IAttendanceRecord,
} from '@/data/personnel';
import { sortEmployees, loadSortConfig, type EmployeeSortConfig } from '@/data/employeeSort';
import {
  parseMonthlyOvertimeText,
  type IMonthlyOvertimeParseResult,
} from './monthlyOvertimeParse';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { CalendarDays, Users, Building2, Clock, Save, Download, Upload, FileSpreadsheet, RefreshCw, UserPlus, TextSelect, AlertCircle, Search, X, ChevronDown, Loader2, Zap, Timer, Briefcase, UserCog, CheckCircle2, UserMinus, CloudDownload, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import ExcelStyleTable, { EXCEL_LETTER_ROW_HEIGHT } from '@/components/ExcelStyleTable';
import {
  appendAttendanceMetaSheet,
  detectAttendanceWorkbookFormat,
  ATTENDANCE_FORMAT_ERROR_TEXT,
} from '@/services/attendanceExcelFormat';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { handleCellKeyDown } from '@/utils/tableNavigation';
import { useDebounce } from '@/hooks/useDebounce';
import { usePageState, useScrollMemory } from '@/hooks/usePageState';
import { formatDateYmd } from '@/lib/dateFormat';
import { useChunkedVisibleCount } from '@/hooks/useChunkedVisibleCount';
import { usePageActive } from '@/hooks/usePageActive';
import { ModuleRefreshButton } from '@/components/ModuleRefreshButton';
import { PageHeader, PageHeaderMoreMenu } from '@/components/layout/PageHeader';
import {
  humanizeAiError,
  loadAiActiveModelId,
  loadAiModels,
  type AiModelConfig,
} from '@/services/aiAssistant';
import {
  OVERTIME_FILL_EVENT,
  OVERTIME_FILL_STORAGE_KEY,
  correctOvertimeTextWithAi,
  type AiOvertimeCorrection,
} from '@/services/aiTools';
import { getUserScopedKey } from '@/services/userScopedStorage';

const YEAR_OPTIONS = [2024, 2025, 2026, 2027, 2028];
const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

// ==================== 智能考勤：异常记录模型 ====================
/** 异常来源枚举 */
type AttendanceAnomalySource =
  | 'text_recognize'      // 文字识别 -> 未匹配姓名
  | 'overtime_recognize'  // 加班识别 -> 未匹配姓名
  | 'excel_import'        // Excel 导入 -> 未匹配姓名
  | 'manual';             // 其他/手动录入

/** 单条异常记录（持久化在 state 中，关闭弹窗不清除） */
interface AttendanceAnomaly {
  /** 唯一 id（用于去重 + 切换 handled 状态） */
  id: string;
  /** 异常源 */
  source: AttendanceAnomalySource;
  /** 人员姓名（未匹配的对象，或异常主体） */
  name: string;
  /** 关联日期（可选，未识别到日期时为空）：yyyy-MM-dd 或 yyyy-MM */
  date?: string;
  /** 异常详情（展示给用户看） */
  detail: string;
  /** 是否已处理（用户手动标记，不影响计数显示，只是视觉打勾） */
  handled: boolean;
  /** 创建时间戳 */
  createdAt: number;
}

/** 异常源展示配置 */
const ANOMALY_SOURCE_META: Record<AttendanceAnomalySource, { label: string; badge: string }> = {
  text_recognize:     { label: '文字识别', badge: 'bg-info/10 text-info border border-info/25' },
  overtime_recognize: { label: '加班识别', badge: 'bg-primary/10 text-primary border border-primary/25' },
  excel_import:       { label: 'Excel 导入', badge: 'bg-success/10 text-success border border-success/25' },
  manual:             { label: '手动',        badge: 'bg-muted text-muted-foreground border border-border' },
};

function genAnomalyId(source: AttendanceAnomalySource, name: string, date?: string): string {
  return `${source}__${date ?? ''}__${name}`;
}

/** 合并异常：同 (source,name,date) 去重，保留 handled=true；新项在最前 */
function mergeAnomalies(
  oldList: AttendanceAnomaly[],
  source: AttendanceAnomalySource,
  names: string[],
  options: { detail?: string; date?: string } = {},
): AttendanceAnomaly[] {
  if (!Array.isArray(names) || names.length === 0) return oldList;
  const handledMap = new Map(oldList.map((a) => [a.id, a.handled] as const));
  const now = Date.now();
  const created: AttendanceAnomaly[] = names.map((name) => {
    const id = genAnomalyId(source, name, options.date);
    return {
      id,
      source,
      name,
      date: options.date,
      detail: options.detail || '系统中未找到同名人员记录，请核对姓名是否正确或新增人员档案。',
      handled: handledMap.get(id) ?? false,
      createdAt: now,
    };
  });
  const createdIds = new Set(created.map((c) => c.id));
  const keptOld = oldList.filter((o) => !createdIds.has(o.id));
  // 新 → 旧 顺序
  return [...created, ...keptOld];
}

const FIXED_COLS = [
  { key: 'index', label: '序号', width: 48 },
  { key: 'name', label: '姓名', width: 72 },
  { key: 'department', label: '阶段', width: 72 },
  { key: 'position', label: '职位/岗位', width: 96 },
  { key: 'status', label: '在职', width: 52 },
  { key: 'remarks', label: '备注', width: 100 },
];

const SUMMARY_COLS = [
  { key: 'presentDays', label: '出勤(天)', width: 72 },
  { key: 'baseHours', label: '基础工时', width: 72 },
  { key: 'overtime', label: '加班(h)', width: 68 },
];

function getStickyLeft(index: number): number {
  let left = 0;
  for (let i = 0; i < index; i++) left += FIXED_COLS[i].width;
  return left;
}

/** F3：Excel 行号列宽度（与 ExcelStyleTable 默认 rowNumberWidth 一致） */
const ROW_NUM_WIDTH = 36;

/** 计算所有固定列的总宽度 */
const FIXED_TOTAL_WIDTH = FIXED_COLS.reduce((s, c) => s + c.width, 0);

/** 解析自然语言考勤文本 */
function parseAttendanceText(
  text: string,
  employees?: Array<{ name: string; position: string; department: string }>,
): {
  date: string;
  nameStatusList: Array<{ name: string; status: AttendanceStatus }>;
} {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l);

  // === 1. 日期识别（多格式：2026年7月22日 / 2026.7.22 / 2026/7/22 / 2026-7-22 / 7月22日） ===
  let date = '';
  let dateMatch = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (dateMatch) {
    date = `${dateMatch[1]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[3]).padStart(2, '0')}`;
  }
  if (!date) {
    dateMatch = text.match(/(\d{4})\s*[\/\-\.]\s*(\d{1,2})\s*[\/\-\.]\s*(\d{1,2})/);
    if (dateMatch) {
      date = `${dateMatch[1]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[3]).padStart(2, '0')}`;
    }
  }
  if (!date) {
    dateMatch = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
    if (dateMatch) {
      const currentYear = new Date().getFullYear();
      date = `${currentYear}-${String(dateMatch[1]).padStart(2, '0')}-${String(dateMatch[2]).padStart(2, '0')}`;
    }
  }

  // === 2. 构建职位名称集合（动态 + 常用） ===
  const positionSet = new Set<string>();
  if (employees) {
    employees.forEach(e => {
      if (e.position) positionSet.add(e.position.trim());
    });
  }
  // 常见职位（兜底）
  const commonJobTitles = [
    '班长', '配料工', '配料员', '叉车工', '叉车司机', '铲车工', '搅拌工',
    '装袋工', '挑选工', '灭菌锅', '灭菌工', '接种工', '接种员', '卫生工',
    '搔菌普工', '搔菌人员', '搔菌工', '上架机操作员', '锅炉工', '质检员', '库管员', '出料工',
    '冷却工', '下架工', '上架工', '上架人员', '下架人员', '搬运工', '包装工', '统计员',
    '岗位',
  ];
  commonJobTitles.forEach(t => positionSet.add(t));
  // 按长度降序排列，优先匹配长职位名
  const sortedPositions = Array.from(positionSet).filter(Boolean).sort((a, b) => b.length - a.length);

  // === 3. 状态关键词（先匹配先得） ===
  const statusKeywords: Array<{ keywords: string[]; status: AttendanceStatus }> = [
    { keywords: ['调休', '休息'], status: 'rest' },
    { keywords: ['请假', '病假', '事假', '产假', '婚假'], status: 'leave' },
    { keywords: ['未到', '缺勤', '旷工'], status: 'absent' },
  ];

  /** 非姓名片段黑名单（阶段/部门/统计/标签词，避免被当成姓名） */
  const NON_NAME_WORDS = new Set([
    '一阶段', '二阶段', '三阶段', '四阶段', '阶段', '生产部', '仓储部', '质检部', '行政部',
    '财务部', '销售部', '采购部', '鹿茸菇', '双孢菇', '杏鲍菇', '白玉菇', '海鲜菇',
    '出勤', '请假', '调休', '休息', '未到', '缺勤', '旷工', '半天', '上班', '到岗',
    '合计', '总计', '小计', '人员', '人数', '岗位', '名单', '今日', '昨日', '应到', '实到',
    '小时', '分钟', '加班', '早班', '晚班', '白班', '夜班', '全天',
    '日期', '考勤', '考勤表', '日报', '名单表', '表格', '备注', '说明',
    '出勤人员', '请假人员', '调休人员', '未到人员', '缺勤人员', '未出勤人员', '全部人员', '所有人员',
  ]);
  const NON_NAME_SUBSTR = /岗|部|合计|总计|小计|人员|人数|阶段|出勤|请假|调休|缺勤|旷工|应到|实到|名单|蘑菇|生产|组|采收|种植|转运|料场|制土|平土|上土|下料|上料|包装|保洁|洗网布|洗框/;

  /** 去掉日期 / 状态词 / 标签 / 阶段词 / 职位名，只留姓名候选 */
  const stripDecorations = (line: string): string => {
    let s = line
      .replace(/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, ' ')
      .replace(/\d{4}\s*[\/\-\.]\s*\d{1,2}\s*[\/\-\.]\s*\d{1,2}/g, ' ')
      .replace(/\d{1,2}\s*月\s*\d{1,2}\s*日/g, ' ')
      .replace(/\d+\s*人/g, ' ');
    // 双孢菇的小组名（2026-12-14）：双孢菇-采收1组 / 种植 / 转运 / 成品包装 …
    // 不先剔掉，「采收1组」这类片段会被当成姓名候选，识别结果里冒出一堆假人。
    s = s.replace(
      /[\-—–－]?(?:采收\s*\d*\s*组|种植|转运|料场|制土|平土|上土|上料|下料|成品包装|生产办|内保洁|洗网布|洗框)/g,
      ' ',
    );
    // 状态词
    for (const { keywords } of statusKeywords) {
      for (const kw of keywords) s = s.split(kw).join(' ');
    }
    // 阶段 / 部门 / 标签词
    for (const w of ['一阶段', '二阶段', '三阶段', '四阶段', '生产部', '仓储部', '质检部',
      '行政部', '财务部', '销售部', '采购部', '鹿茸菇', '双孢菇', '杏鲍菇', '白玉菇', '海鲜菇',
      '出勤人员', '请假人员', '调休人员', '未到人员', '缺勤人员', '未出勤人员', '全部人员', '所有人员',
      '出勤', '岗位', '名单', '人员', '合计', '总计', '小计', '应到', '实到', '今日', '昨日']) {
      s = s.split(w).join(' ');
    }
    // 职位名（全部出现位置都剔除；按长度降序，先长后短）
    for (const title of sortedPositions) s = s.split(title).join(' ');
    return s;
  };

  /** 从一行中提取姓名：任意分隔符 / 括号 / 前后缀符号都忽略，只保留 2-4 个纯中文 */
  const extractNames = (line: string): string[] => {
    const cleaned = stripDecorations(line)
      // 括号内也可能有姓名：把括号替换为空格，内部内容自然保留
      .replace(/[（(]/g, ' ')
      .replace(/[）)]/g, ' ')
      // 其余所有非中文字符（.，、；/|·：空格 等）统一作分隔
      .replace(/[^\u4e00-\u9fa5]+/g, ' ');
    const names: string[] = [];
    for (const raw of cleaned.split(/\s+/)) {
      const s = raw.trim();
      if (!/^[\u4e00-\u9fa5]{2,4}$/.test(s)) continue;
      if (NON_NAME_WORDS.has(s)) continue;
      if (NON_NAME_SUBSTR.test(s)) continue;
      names.push(s);
    }
    return names;
  };

  const nameStatusList: Array<{ name: string; status: AttendanceStatus }> = [];
  const nameSet = new Set<string>();

  for (const line of lines) {
    // 纯日期行直接跳过（含日期又有姓名的行继续解析，支持「只输入一行内容」）
    const withoutDate = line
      .replace(/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, '')
      .replace(/\d{4}\s*[\/\-\.]\s*\d{1,2}\s*[\/\-\.]\s*\d{1,2}/g, '')
      .replace(/\d{1,2}\s*月\s*\d{1,2}\s*日/g, '')
      .trim();
    if (!withoutDate) continue;

    // 状态识别：调休/请假/缺勤；无状态词 → 出勤
    let status: AttendanceStatus = 'full';
    for (const { keywords, status: s } of statusKeywords) {
      if (keywords.some(kw => line.includes(kw))) {
        status = s;
        break;
      }
    }

    for (const name of extractNames(line)) {
      if (nameSet.has(name)) continue;
      nameSet.add(name);
      nameStatusList.push({ name, status });
    }
  }

  return { date, nameStatusList };
}

/**
 * 姓名匹配：精确匹配优先，无精确匹配时尝试唯一模糊匹配
 * - 输入"陈小红"可匹配档案"陈小红7700X"
 * - 模糊匹配仅当唯一命中时采用，避免歧义误匹配
 * - 返回匹配到的员工，匹配失败返回 null
 */
function matchEmployeeByName(
  employees: Array<{ id: string; name: string }>,
  inputName: string,
): { id: string; name: string } | null {
  // 1. 精确匹配
  const exact = employees.find((e) => e.name === inputName);
  if (exact) return exact;
  // 2. 模糊匹配：输入姓名至少2字，档案姓名包含输入姓名
  if (inputName.length >= 2) {
    const fuzzy = employees.filter((e) => e.name.includes(inputName));
    if (fuzzy.length === 1) return fuzzy[0];
  }
  return null;
}

// ============== 批量写入（2026-12-14 改版：结构化选择，不再解析自然语言） ==============

/**
 * 批量写入目标状态下拉顺序（默认「调休」）
 *
 * 改版原因（人工复测反馈：「将二阶段人员设为调休」把其他阶段个别人也改了）：
 *   旧实现用「自然语言指令 + 阶段关键词」，匹配条件同时接受
 *     a) `inferStageFromPosition(岗位)` —— 按岗位猜阶段；
 *     b) 部门字符串里是否含「二阶段」。
 *   实际档案里 department 已经是精确的「鹿茸菇生产部：X阶段」，而岗位存在跨阶段
 *   重名（如四阶段历史岗位「接种工」），a) 会把这些人误判成二阶段 → 一起被改。
 *
 * 现在改为 **部门精确匹配 department** + 日期 + 状态，范围完全由用户所选决定，
 * 不再做岗位推断，也不会出现「没选群体就落到全部人员」的静默回退。
 */
const BATCH_STATUS_OPTIONS: AttendanceStatus[] = ['rest', 'leave', 'absent', 'half', 'full'];

/**
 * 「智能识别」弹窗的分区（2026-12-20 合并：原「文字识别」「批量操作」两个弹窗合并为一个）
 *   text     = 考勤文字识别（含钉钉出勤数据）
 *   command  = 批量设置考勤状态
 *   overtime = 加班批量识别
 *   monthly  = 人员整月加班批量识别
 * 四个分区共用弹窗顶部同一个文本框。
 */
type SmartTab = 'text' | 'command' | 'overtime' | 'monthly';


// ============== 加班批量识别：文本解析 ==============

/**
 * 解析加班文本，提取日期和每人加班小时数
 *
 * 支持的文本格式（自然语言）：
 *   a) 按小时分组（原有）：
 *      "鹿茸菇三阶段出勤：加班人员，2026.8.1
 *       班长：赵琴2小时
 *       1小时人员，杨文均，张世文，粟毅.杨秀珍，朱小敏..."
 *   b) 微信群出勤报备（2026-12-20 新增）：
 *      "2026.12.20号鹿茸菇四阶段出勤加班：
 *       烘干部门：夜班4小时人员：代云霞，刘坤，万锐.孟松林。
 *       白班3小时人员：张登候，李方文，李应高，黎瑞忠。
 *       加班4小时人员：郑素兰，程秀蓉，宋远平。（烘干部门协助）
 *       3.5小时人员：欧朝秀（烘干协助）
 *       杆菌打包：胡运会，雷金碧，（20号计时）
 *       （胡运会加班2.5小时）（雷金碧加班1小时）"
 *
 * 解析逻辑：
 *   1. 从全文提取日期（支持 2026.8.1 / 2026-8-1 / 2026/8/1 / 2026年8月1日 / 8月1日）
 *   2. 逐行处理，提取"N小时"前缀作为默认加班时长
 *   3. 行内"姓名+加班+时长"（可带括号、可一行多人）→ 该人使用指定小时数
 *   4. 行内"姓名+数字+小时"（如"赵琴2小时"）→ 该人使用指定小时数
 *   5. 其余姓名使用当前行的默认小时数
 *   6. 全角句号/括号等中文标点同样作为姓名分隔符（群报文常以"。"结尾，旧版会把最后一个人吞掉）
 *   7. 部门/班组/统计类词（烘干部门、白班、合计…）不算人名，也不进"未识别人员"
 *   8. 同一人先出现在没有时长的行、后面才给出明确时长时，以明确时长为准
 */
function parseOvertimeText(
  text: string,
  employees: Array<{ id: string; name: string }>,
): {
  date: string;
  records: Array<{ employeeId: string; name: string; hours: number }>;
  unrecognized: string[];
} {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l);

  // === 1. 提取日期 ===
  let date = '';
  // 2026年8月1日
  let dm = text.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (dm) date = `${dm[1]}-${String(dm[2]).padStart(2, '0')}-${String(dm[3]).padStart(2, '0')}`;
  // 2026.8.1 / 2026-8-1 / 2026/8/1
  if (!date) {
    dm = text.match(/(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})/);
    if (dm) date = `${dm[1]}-${String(dm[2]).padStart(2, '0')}-${String(dm[3]).padStart(2, '0')}`;
  }
  // 8月1日（无年份，使用当前年份）
  if (!date) {
    dm = text.match(/(\d{1,2})月(\d{1,2})日/);
    if (dm) {
      const cy = new Date().getFullYear();
      date = `${cy}-${String(dm[1]).padStart(2, '0')}-${String(dm[2]).padStart(2, '0')}`;
    }
  }

  // === 2. 构建职位前缀集合（用于剥离） ===
  const positionSet = new Set<string>();
  employees.forEach((e) => {
    const emp = e as any;
    if (emp.position) positionSet.add(emp.position.trim());
  });
  const commonTitles = [
    '班长', '配料工', '配料员', '叉车工', '搅拌工', '装袋工',
    '灭菌工', '接种工', '搔菌人员', '搔菌普工', '搔菌工',
    '上架机操作员', '锅炉工', '冷却工', '下架工', '上架工',
    '上架人员', '下架人员', '搬运工', '包装工',
  ];
  commonTitles.forEach((t) => positionSet.add(t));
  const sortedPositions = Array.from(positionSet).sort((a, b) => b.length - a.length);

  /** 剥离职位前缀 */
  const stripPosition = (line: string): string => {
    for (const title of sortedPositions) {
      const re = new RegExp(`^${title}[\\s:：\\u3000]*`);
      if (re.test(line)) return line.replace(re, '').trim();
    }
    return line;
  };

  /**
   * 从分隔符文本中提取中文姓名
   *
   * 分隔符在原有半角标点基础上补充中文全角标点：
   * 群报文常写成"…，万锐.孟松林。""…（烘干协助）"，旧版只认半角「.」，
   * 导致每行最后一个人（跟着"。"或"（"）被整块吞掉。
   */
  const extractNames = (text: string): string[] =>
    text
      .split(/[,，、；;.。\s：:·（）()【】\[\]「」『』]+/)
      .map((s) => s.trim())
      .filter((s) => /^[\u4e00-\u9fa5]{2,4}$/.test(s));

  /**
   * 部门 / 班组 / 统计类词：既不是人名，也不该出现在"未识别人员"里制造噪音。
   * 例："烘干部门""白班""杆菌打包""计时""合计""（烘干部门协助）"
   */
  const NON_NAME_RE =
    /加班|人员|部门|班组|小组|车间|工段|白班|夜班|中班|打包|分选|支援|普工|计时|协助|检查|操作|叉车|卫生|接种|搔菌|下架|上架|装袋|粉碎|配料|加水|铲车|挑选|搬运|仓储|质检|行政|合计|到场|请假|应到|实到|出勤|统计|全体|数据|品质|机器|切菇|烘干|包装|采菇|情况|通知/;

  /** 中文数字转阿拉伯数字 */
  const cnToNum = (cn: string): number | null => {
    const map: Record<string, number> = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
    if (map[cn] !== undefined) return map[cn];
    if (cn === '半') return 0.5;
    return null;
  };

  /** 解析时长字符串，支持："2小时"、"2.5小时"、"2个半小时"、"半小时"、"1小时30分"、"2个半" */
  const parseDuration = (text: string): number | null => {
    // 纯数字 + 小时："2小时"、"2.5小时"
    let m = text.match(/(\d+(?:\.\d+)?)\s*小时/);
    if (m) return parseFloat(m[1]);

    // "X个半小时" 或 "X个半" -> X + 0.5
    m = text.match(/(\d+)\s*个?\s*半(?:小时|个)?/);
    if (m) return parseFloat(m[1]) + 0.5;

    // "X小时Y分" -> X + Y/60
    m = text.match(/(\d+)\s*小时\s*(\d+)\s*分/);
    if (m) return parseInt(m[1]) + parseInt(m[2]) / 60;

    // "半小时" -> 0.5
    if (/^半小时/.test(text) || text === '半') return 0.5;

    // 中文数字开头：如"两个半小时"、"三小时"
    const cnMatch = text.match(/([零一二两三四五六七八九十])\s*(?:个|小时)?\s*(半)?/);
    if (cnMatch) {
      const base = cnToNum(cnMatch[1]);
      if (base !== null) {
        return cnMatch[2] ? base + 0.5 : base;
      }
    }

    // 阿拉伯数字开头无"小时"后缀："2个" 或 "2"
    m = text.match(/^(\d+(?:\.\d+)?)\s*个?$/);
    if (m) return parseFloat(m[1]);

    return null;
  };

  /** 从文本中提取加班小时数（兼容旧接口，内部用 parseDuration） */
  const extractHours = (text: string): number | null => {
    // 先尝试 "姓名加班时长" 格式，如 "蒲光灿加班2个半小时"
    const overtimeMatch = text.match(/加班\s*(.+)/);
    if (overtimeMatch) {
      const h = parseDuration(overtimeMatch[1].trim());
      if (h !== null) return h;
    }
    return parseDuration(text);
  };

  // 跳过这些行
  const skipPatterns = [
    /鹿茸菇/, /双孢菇/, /杏鲍菇/, /白玉菇/, /海鲜菇/,
    /一阶段/, /二阶段/, /三阶段/,
    // 双孢菇小组名（2026-12-14）：采收1组 / 成品包装 / 转运 …
    /采收\s*\d*\s*组/, /成品包装/, /生产办/, /料场/,
    /生产部/, /仓储部/, /质检部/, /行政部/,
    /应到人员/, /实到人员/, /应到.*实到.*/, /合计/, /总计/, /小计/,
  ];

  /** 姓名 → 加班记录（同一人只保留一条；先进"无时长"记录时可被后续明确时长升级） */
  const hoursById = new Map<string, { employeeId: string; name: string; hours: number }>();
  const unrecognized: string[] = [];
  const unknownSet = new Set<string>();

  /** 登记一个人；查不到档案且不像部门词时提示，疑似部门/班组词静默忽略 */
  const addPerson = (rawName: string, hours: number) => {
    if (!rawName || NON_NAME_RE.test(rawName)) return;
    const matchedEmp = matchEmployeeByName(employees, rawName);
    if (!matchedEmp) {
      if (!unknownSet.has(rawName)) {
        unknownSet.add(rawName);
        unrecognized.push(rawName);
      }
      return;
    }
    const prev = hoursById.get(matchedEmp.id);
    if (!prev) {
      hoursById.set(matchedEmp.id, { employeeId: matchedEmp.id, name: matchedEmp.name, hours });
    } else if (prev.hours === 0 && hours > 0) {
      // 先出现的行没给时长（如"杆菌打包：胡运会，雷金碧"），后面才给出明确时长 → 以明确时长为准
      prev.hours = hours;
    }
  };

  // === 3. 逐行解析 ===
  for (const line of lines) {
    // 跳过日期行
    if (/\d{4}年\d{1,2}月\d{1,2}日/.test(line)) continue;
    if (/\d{4}[\/\-\.]\d{1,2}[\/\-\.]\d{1,2}/.test(line)) continue;
    if (/^\d{1,2}月\d{1,2}日$/.test(line)) continue;

    // 跳过部门/统计行（但"加班人员"行需保留，只跳过纯部门行）
    if (skipPatterns.some((p) => p.test(line)) && !line.includes('小时')) continue;

    // 提取该行的默认加班小时数（如"1小时人员"中的1）
    const defaultHours: number | null = extractHours(line);

    // === 1) 行内"姓名+加班+时长"：兼容括号备注、一人一行、"朱南芳，加班2.5小时"这类逗号间隔 ===
    const inlineRe =
      /([\u4e00-\u9fa5]{2,4})[\s，,、]*加班\s*((?:\d+(?:\.\d+)?|[零一二两三四五六七八九十]|半)\s*个?\s*(?:半)?\s*(?:小时|h|H|钟头|时)?)/g;
    const inlineHandled = new Set<string>();
    let inlineMatch: RegExpExecArray | null;
    while ((inlineMatch = inlineRe.exec(line)) !== null) {
      // 去掉日期尾巴（"12月20日朱南芳，加班2.5小时"里，正则会从头抠出"日朱南芳"）
      const personName = inlineMatch[1].replace(/^[日号月年]/, '');
      const duration = parseDuration(inlineMatch[2].trim());
      if (personName.length >= 2 && duration !== null && duration > 0) {
        inlineHandled.add(personName);
        addPerson(personName, duration);
      }
    }

    // 剥离职位前缀
    let cleaned = stripPosition(line);

    // 移除"加班人员"等无关词
    cleaned = cleaned.replace(/加班人员/g, '').replace(/加班/g, '').replace(/人员/g, '');

    // 提取"姓名+数字+小时"格式（如"赵琴2小时"）
    const specificHoursMap = new Map<string, number>();
    const specificRe = /([\u4e00-\u9fa5]{2,4})(\d+(?:\.\d+)?)\s*小时/g;
    let specMatch;
    while ((specMatch = specificRe.exec(line)) !== null) {
      specificHoursMap.set(specMatch[1], parseFloat(specMatch[2]));
    }

    // 从清理后的文本中提取所有姓名
    const names = extractNames(cleaned);

    // === 2) "姓名+数字+小时"里的姓名：即使分词没捞出来（如"班长：赵琴2小时"），也按指定时长登记 ===
    specificHoursMap.forEach((hours, name) => {
      if (!inlineHandled.has(name)) addPerson(name, hours);
    });

    // === 3) 其余姓名：用行默认时长（如"3.5小时人员：欧朝秀（烘干协助）"） ===
    for (const name of names) {
      if (inlineHandled.has(name) || specificHoursMap.has(name)) continue;
      addPerson(name, defaultHours ?? 0);
    }
  }

  // 只有明确大于 0 的才写入；没有时长的记录仅用于后续升级，不产出
  const records = Array.from(hoursById.values()).filter((r) => r.hours > 0);
  return { date, records, unrecognized };
}

/** 加班输入单元格——独立本地状态，支持0.1~0.9及整数（保留1位小数） */
const OvertimeCell = memo(function OvertimeCell({
  employeeId,
  date,
  hours,
  onCommit,
}: {
  employeeId: string;
  date: string;
  hours: number;
  onCommit: (employeeId: string, date: string, value: string) => void;
}) {
  const [localValue, setLocalValue] = useState(hours > 0 ? String(hours) : '');

  useEffect(() => {
    setLocalValue(hours > 0 ? String(hours) : '');
  }, [hours]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (val === '' || /^\d{0,2}(\.\d?)?$/.test(val)) {
      setLocalValue(val);
    }
  };

  const handleCommit = () => {
    onCommit(employeeId, date, localValue);
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      value={localValue}
      placeholder="-"
      onChange={handleChange}
      onBlur={handleCommit}
      onKeyDown={(e) => handleCellKeyDown(e, (val) => setLocalValue(val))}
      className="w-[34px] h-[26px] text-2xs text-center border rounded px-0 py-0 bg-background focus:outline-none focus:ring-1 focus:ring-primary [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
      title="加班小时（0.1~0.9及整数，保留1位小数）"
    />
  );
}, (prevProps, nextProps) => {
  return (
    prevProps.employeeId === nextProps.employeeId &&
    prevProps.date === nextProps.date &&
    prevProps.hours === nextProps.hours &&
    prevProps.onCommit === nextProps.onCommit
  );
});

// ==================== 考勤主表行组件（memo 化 + 分批挂载优化） ====================

/** 月份日期元数据（表头/单元格共用的预计算结果，避免每格重复 new Date / getDay） */
export interface MonthDayMeta {
  /** 日期字符串 yyyy-MM-dd */
  day: string;
  /** 日号（1-31） */
  dayNum: number;
  /** 星期（0=周日） */
  dayOfWeek: number;
  /** 是否周末 */
  isWeekend: boolean;
  /** 中文星期标签 */
  weekLabel: string;
  /** 周末底色类名（非周末为空串） */
  weekendClass: string;
}

/** 中文星期标签表（模块级常量，避免每次渲染重建） */
const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

/** 固定列 sticky left 预计算（FIXED_COLS 为模块常量，结果恒定；替代逐格调用 getStickyLeft） */
const STICKY_LEFTS: number[] = FIXED_COLS.map((_, idx) => getStickyLeft(idx));

/** 单条考勤记录的单元格视图 */
export type AttendanceRecordView = { status: AttendanceStatus; overtimeHours: number };

/** 单个员工的出勤汇总（表尾三列：出勤(天) / 基础工时 / 加班(h)） */
export type EmployeeSummary = { presentDays: number; baseHours: number; overtime: number };

/** 无记录员工的共享空列表（避免为每个空员工反复创建空数组） */
const EMPTY_RECORDS: IAttendanceRecord[] = [];

/**
 * 两条记录列表是否「同一批记录对象」。
 *
 * 编辑单元格时 `setAttendanceRecords` 只替换被改动的那一条记录对象（`prev.map(...)`），
 * 其余对象引用保持不变；因此这里的引用比较是精确判定，不存在哈希碰撞误判。
 */
function sameRecordRefs(a: IAttendanceRecord[], b: IAttendanceRecord[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

interface AttendanceRowProps {
  emp: IEmployee;
  rowIndex: number;
  /** 该员工的记录索引（recordMap.get(emp.id)，引用稳定时行不重渲染） */
  rowMap: Map<string, AttendanceRecordView> | undefined;
  /** 出勤汇总 */
  summary: { presentDays: number; baseHours: number; overtime: number } | undefined;
  monthDayMeta: MonthDayMeta[];
  isResigned: boolean;
  /** 固定列是否显示右侧阴影（随横向滚动切换） */
  showShadow: boolean;
  onNameClick: (emp: IEmployee) => void;
  onStatusChange: (employeeId: string, date: string, newStatus: AttendanceStatus) => void;
  onStatusClear: (employeeId: string, date: string) => void;
  onOvertimeCommit: (employeeId: string, date: string, value: string) => void;
}

/**
 * 考勤主表单行（memo 化）
 *
 * 性能设计：
 *  - props 引用稳定（emp/rowMap/summary 来自 useMemo，handlers 来自 useCallback）时跳过重渲染；
 *    分批追加行（useChunkedVisibleCount）时已挂载的行不重渲染；
 *  - 无记录格不再每格创建 onClick/onKeyDown 闭包，改为 data 属性标识 +
 *    表级事件委托（onCellMouseDown / onTableKeyDown），点击与键盘语义保持不变。
 */
const AttendanceRow = memo(function AttendanceRow({
  emp,
  rowIndex,
  rowMap,
  summary,
  monthDayMeta,
  isResigned,
  showShadow,
  onNameClick,
  onStatusChange,
  onStatusClear,
  onOvertimeCommit,
}: AttendanceRowProps) {
  /** 出勤状态单元格（有记录 → select；无记录 → data 属性静态文本） */
  const renderStatusCell = (employeeId: string, date: string) => {
    const rec = rowMap?.get(date);
    const currentStatus = rec?.status || ('absent' as AttendanceStatus);
    const config = ATTENDANCE_STATUS_CONFIG[currentStatus];
    const hasRecord = !!rec;

    // 无记录的单元格渲染为静态文本，减少 90%+ 的 select DOM 节点
    if (!hasRecord && currentStatus === 'absent') {
      return (
        <span
          data-att-empty-cell="1"
          data-employee-id={employeeId}
          data-date={date}
          className="inline-flex items-center justify-center w-[46px] h-[26px] rounded text-2xs font-medium cursor-pointer"
          style={{ color: '#94a3b8', backgroundColor: '#f8fafc' }}
          title="空白（点击编辑）"
          role="button"
          tabIndex={0}
        >
          /
        </span>
      );
    }

    return (
      <select
        value={currentStatus}
        onChange={(e) => onStatusChange(employeeId, date, e.target.value as AttendanceStatus)}
        onKeyDown={(e) => {
          if (e.key === 'Backspace' || e.key === 'Delete') {
            e.preventDefault();
            onStatusClear(employeeId, date);
          }
        }}
        className="w-[46px] h-[26px] rounded text-2xs font-medium cursor-pointer border-0 p-0 appearance-none text-center focus:outline-none focus:ring-1 focus:ring-primary [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
        style={{
          color: config.color,
          backgroundColor: config.bgColor,
          WebkitAppearance: 'none',
          MozAppearance: 'none',
          appearance: 'none',
          backgroundImage: 'none',
        }}
        title={`${config.label}（按Backspace清空）`}
      >
        {Object.entries(ATTENDANCE_STATUS_CONFIG).map(([key, cfg]) => (
          <option key={key} value={key}>
            {cfg.symbol} {cfg.label}
          </option>
        ))}
      </select>
    );
  };

  const renderOvertimeCell = (employeeId: string, date: string) => (
    <OvertimeCell
      employeeId={employeeId}
      date={date}
      hours={rowMap?.get(date)?.overtimeHours || 0}
      onCommit={onOvertimeCommit}
    />
  );

  return (
    <>
      {FIXED_COLS.map((col, colIdx) => {
        let cellContent: React.ReactNode;
        const isLastFixed = colIdx === FIXED_COLS.length - 1;
        switch (col.key) {
          case 'index': cellContent = rowIndex + 1; break;
          case 'name': cellContent = (
            <button
              className={`font-medium text-xs hover:underline cursor-pointer ${isResigned ? 'text-destructive' : 'text-primary'}`}
              onClick={() => onNameClick(emp)}
              title="点击编辑人员信息"
            >
              {emp.name}
              {isResigned && <span className="ml-1 text-2xs text-destructive">(离职)</span>}
            </button>
          ); break;
          case 'department': cellContent = <span className="text-xs">{emp.department}</span>; break;
          case 'position': cellContent = <span className="text-xs truncate block max-w-[88px]">{emp.position}</span>; break;
          case 'status':
            cellContent = (
              <span className={`inline-flex items-center px-1 py-0.5 rounded text-2xs font-medium ${isResigned ? 'bg-destructive/15 text-destructive' : 'bg-success/10 text-success'}`}>
                {isResigned ? '离职' : '在职'}
              </span>
            );
            break;
          case 'remarks': cellContent = (
            <span className="text-xs text-muted-foreground truncate block max-w-[92px]" title={emp.remarks || ''}>
              {emp.remarks || '-'}
            </span>
          ); break;
          default: cellContent = null;
        }
        return (
          <td
            key={col.key}
            className={`border-b border-border px-1.5 py-1 text-center ${isLastFixed ? 'border-r-2' : 'border-r'}`}
            style={{
              position: 'sticky',
              left: ROW_NUM_WIDTH + STICKY_LEFTS[colIdx],
              zIndex: 10,
              width: col.width,
              minWidth: col.width,
              backgroundColor: isResigned ? 'hsl(0 80% 98%)' : 'white',
              borderRightColor: isLastFixed ? 'hsl(var(--border))' : undefined,
              boxShadow: showShadow && isLastFixed ? '2px 0 6px rgba(0,0,0,0.12)' : undefined,
            }}
          >
            {cellContent}
          </td>
        );
      })}

      {monthDayMeta.map((meta) => (
        <React.Fragment key={meta.day}>
          <td className={`border-b border-r border-border px-0 py-0.5 text-center ${meta.weekendClass}`} style={{ width: 46, minWidth: 46 }}>
            {renderStatusCell(emp.id, meta.day)}
          </td>
          <td className={`border-b border-r border-border px-0 py-0.5 text-center ${meta.weekendClass}`} style={{ width: 34, minWidth: 34 }}>
            {renderOvertimeCell(emp.id, meta.day)}
          </td>
        </React.Fragment>
      ))}

      <td className="border-b border-r border-border px-1.5 py-1 text-center text-xs font-medium bg-muted/30" style={{ width: SUMMARY_COLS[0].width, minWidth: SUMMARY_COLS[0].width }}>
        {summary?.presentDays ?? 0}
      </td>
      <td className="border-b border-r border-border px-1.5 py-1 text-center text-xs font-medium bg-muted/30" style={{ width: SUMMARY_COLS[1].width, minWidth: SUMMARY_COLS[1].width }}>
        {summary?.baseHours ?? 0}
      </td>
      <td className="border-b border-r border-border px-1.5 py-1 text-center text-xs font-medium bg-muted/30" style={{ width: SUMMARY_COLS[2].width, minWidth: SUMMARY_COLS[2].width }}>
        {summary?.overtime ?? 0}
      </td>
    </>
  );
});

/** 解析姓名搜索输入，支持逗号/空格/顿号分隔 */
function parseNameSearch(input: string): string[] {
  if (!input.trim()) return [];
  return input
    .split(/[,，、\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 其他纵坐标列配置：表头关键词 → 员工字段 */
const OTHER_COL_MAP: { keywords: string[]; field: 'department' | 'position' | 'employment' | 'remarks' }[] = [
  { keywords: ['阶段', '部门'], field: 'department' },
  { keywords: ['职位', '岗位', '职位/岗位'], field: 'position' },
  { keywords: ['在职', '在职情况'], field: 'employment' },
  { keywords: ['备注'], field: 'remarks' },
];

/**
 * 表壳的「稳定 props」常量（2026-12-17）
 *
 * ExcelStyleTable 是 memo 组件，但之前 emptyText / headerTheadStyle 等每次渲染都是
 * 新建的 JSX/对象，memo 恒定失效 → 父级任何 setState（岗位搜索打一个字、开关下拉）
 * 都要重建整张表。把不变的部分提到模块级，memo 才真正生效。
 */
const EMPTY_TABLE_TEXT = (
  <span className="inline-flex flex-col items-center gap-3">
    <Users className="size-10 opacity-40" />
    暂无员工数据
  </span>
);

const HEADER_THEAD_STYLE = { top: EXCEL_LETTER_ROW_HEIGHT };

export default function AttendancePage() {
  const { employees, attendanceRecords, setAttendanceRecords, department, attendanceReady } = useAppData();
  /**
   * 部门上下文（2026-12-14）
   *  - `department` 由 BsmDataProvider 注入：鹿茸菇页面 = 'lr'，双孢菇页面 = 'bsm'。
   *  - 员工 / 考勤记录已由 Provider 换成各自数据集（bsm_employees / bsm_attendance_records），
   *    两套页面共用同一份组件代码，互不可见。
   *  - `deptKey` 用于给「界面上下文」缓存加前缀：两个模块的页面会被 Keep-Alive 同时挂在
   *    DOM 里，若共用 `attendance:xxx` 键，切换到双孢菇时会带出鹿茸菇的部门/岗位筛选，
   *    表格看起来「没数据」；因此筛选、年月、滚动位置一律按部门分键。
   */
  const deptKey = department === 'bsm' ? 'bsm' : 'lr';
  const deptLabel = deptKey === 'bsm' ? '双孢菇生产部' : '鹿茸菇生产部';
  /** 简称（导出文件名 / 文本识别示例等文案使用）：鹿茸菇 / 双孢菇 */
  const deptShort = deptKey === 'bsm' ? '双孢菇' : '鹿茸菇';
  /** 双孢菇按「小组」划分（采收1组/种植/转运…），鹿茸菇按「阶段」，仅影响提示文案 */
  const deptUnit = deptKey === 'bsm' ? '小组' : '阶段';
  const [sortConfig] = useState<EmployeeSortConfig>(() => loadSortConfig());
  const [searchParams, setSearchParams] = useSearchParams();
  // 2026-11-06：查询上下文（年月 + 部门/岗位/主管筛选 + 姓名搜索）改为跨路由保留，
  // 去阶段计件录完产能再回到本页，仍是刚才那个人的出勤视图。
  // 2026-12-14：键名带部门前缀，鹿茸菇 / 双孢菇 各自保留、互不串味。
  const [year, setYear] = usePageState<number>(`${deptKey}:attendance:year`, () => new Date().getFullYear());
  const [month, setMonth] = usePageState<number>(`${deptKey}:attendance:month`, () => new Date().getMonth() + 1);
  /** 部门多选筛选：空数组表示全部 */
  const [selectedDepartments, setSelectedDepartments] = usePageState<string[]>(`${deptKey}:attendance:departments`, []);
  const [deptDropdownOpen, setDeptDropdownOpen] = useState(false);
  const deptDropdownRef = useRef<HTMLDivElement>(null);
  /** 岗位多选筛选：空数组表示全部 */
  const [selectedPositions, setSelectedPositions] = usePageState<string[]>(`${deptKey}:attendance:positions`, []);
  const [posDropdownOpen, setPosDropdownOpen] = useState(false);
  /** 岗位下拉内的名称搜索关键字（2026-10-07 需求 2.2：可搜索岗位名称进行选择） */
  const [posSearch, setPosSearch] = useState('');
  const posDropdownRef = useRef<HTMLDivElement>(null);
  /** 直属主管/班长多选筛选：空数组表示全部 */
  const [selectedSupervisors, setSelectedSupervisors] = usePageState<string[]>(`${deptKey}:attendance:supervisors`, []);
  const [supDropdownOpen, setSupDropdownOpen] = useState(false);
  const supDropdownRef = useRef<HTMLDivElement>(null);
  const [nameSearchInput, setNameSearchInput] = usePageState<string>(`${deptKey}:attendance:nameSearch`, '');
  const debouncedNameSearch = useDebounce(nameSearchInput, 300);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** 固定列是否显示右侧阴影（布尔量：滚动时只在跨阈值时变化，避免逐帧重渲染整表） */
  const [showShadow, setShowShadow] = useState(false);
  // 表格滚动位置（横 + 纵）跨路由保留
  useScrollMemory(`${deptKey}:attendance:table`, containerRef);
  const [importModeDialogOpen, setImportModeDialogOpen] = useState(false);
  const [pendingImportRecords, setPendingImportRecords] = useState<Array<{
    employeeId: string;
    date: string;
    status: AttendanceStatus;
    overtimeHours: number;
  }>>([]);
  /**
   * 「智能识别」弹窗（2026-12-20 合并）
   *  - `smartDialogOpen`：唯一入口，原「文字识别」「批量操作」两个弹窗合并成这一个；
   *  - `smartTab`：弹窗内分区，默认落在「考勤文字识别」；
   *  - `recognizeText`：**四个分区共用**的识别文本（非受控 textarea 的初始值 + 最后一次识别用的文本），
   *    切换分区时 textarea 一直挂载，所以已输入内容不会丢。
   */
  const [smartDialogOpen, setSmartDialogOpen] = useState(false);
  const [smartTab, setSmartTab] = useState<SmartTab>('text');
  const [recognizeText, setRecognizeText] = useState('');
  /** 「从微信群获取」正在读取中（本机脚本 + OCR，通常十几秒） */
  const [wechatFetching, setWechatFetching] = useState(false);
  /** 「AI 纠错」正在请求模型给出建议 */
  const [aiCorrecting, setAiCorrecting] = useState(false);
  /** AI 纠错建议（只展示，必须人工点「采用纠正结果」才替换输入框） */
  const [aiCorrection, setAiCorrection] = useState<AiOvertimeCorrection | null>(null);
  const [aiCorrectionOpen, setAiCorrectionOpen] = useState(false);
  /** 发起纠错时的原文快照（弹窗里与纠正后文本左右对照） */
  const [aiCorrectionSource, setAiCorrectionSource] = useState('');
  const [parsedRecognizeResult, setParsedRecognizeResult] = useState<{
    date: string;
    records: Array<{ employeeId: string; name: string; status: AttendanceStatus }>;
    unrecognized: string[];
  } | null>(null);
  const [unrecognizedNames, setUnrecognizedNames] = useState<string[]>([]);
  /**
   * 批量写入（2026-12-14 改版）：
   *   部门（精确等于 department，空 = 全部部门）→ 日期（弹窗顶部选择器）→ 出勤状态 → 执行
   */
  const [batchDept, setBatchDept] = useState('');
  const [batchStatus, setBatchStatus] = useState<AttendanceStatus>('rest');
  /** 仅设置当日尚无考勤记录的人员（默认开：避免把已识别的出勤/半天覆盖掉） */
  const [batchOnlyUnset, setBatchOnlyUnset] = useState(true);
  /** 最近一次执行结果（用于弹窗内回显，切换部门/日期/状态时自动清除） */
  const [batchExecutedInfo, setBatchExecutedInfo] = useState<{
    date: string;
    dept: string;
    status: AttendanceStatus;
    count: number;
    names: string[];
  } | null>(null);
  /** 文字识别：本次结果是否已确认录入（2026-11-06：录入后**不关闭弹窗**，仅置标记防重复点击） */
  const [textRecognizeCommitted, setTextRecognizeCommitted] = useState(false);

  /**
   * 钉钉出勤数据（2026-12-13 新增）
   *
   * 口径：取钉钉对应部门（鹿茸菇 → 生产部-鹿茸菇；双孢菇 → 生产部-双孢菇，含所有下级部门）
   *      人员在指定日期的打卡记录，**所选时间窗（默认 07:00-08:00）内有打卡即视为当日出勤**；
   *      再用档案里的姓名做匹配，命中且判定出勤的才写入考勤（状态 = 出勤）。
   */
  const [dingtalkDate, setDingtalkDate] = useState(() => formatDateYmd(new Date()));
  /** 默认钉钉部门跟随当前模块：鹿茸菇 → 生产部-鹿茸菇；双孢菇 → 生产部-双孢菇（避免拉错部门） */
  const [dingtalkDeptName, setDingtalkDeptName] = useState(() => `生产部-${deptLabel.replace('生产部', '')}`);
  /** 钉钉部门选择器弹窗（2026-12-30 新增：从部门树选主部门+子部门） */
  const [dingtalkDeptPickerOpen, setDingtalkDeptPickerOpen] = useState(false);
  /** 钉钉部门树（从 listDepartments 获取） */
  const [dingtalkDeptTree, setDingtalkDeptTree] = useState<Array<{ id: string; name: string; parentId: string }>>([]);
  /** 选中的部门 id 列表（主部门 + 子部门） */
  const [dingtalkSelectedDeptIds, setDingtalkSelectedDeptIds] = useState<string[]>([]);
  /**
   * 打卡时间窗（时/分，2026-12-14 新增）
   * 只在该时间段内有打卡记录才判定为出勤；默认 07:00–08:00，可按班次自行调整。
   */
  const [dingtalkPunchStart, setDingtalkPunchStart] = useState('07:00');
  const [dingtalkPunchEnd, setDingtalkPunchEnd] = useState('08:00');
  /** 识别结果里的姓名检索（查阅某个人的打卡状态） */
  const [dingtalkQuery, setDingtalkQuery] = useState('');
  const [dingtalkLoading, setDingtalkLoading] = useState(false);
  const [dingtalkError, setDingtalkError] = useState('');
  /** 钉钉返回 60011 时附带的权限申请链接（可能多个） */
  const [dingtalkApplyUrls, setDingtalkApplyUrls] = useState<string[]>([]);
  const [dingtalkResult, setDingtalkResult] = useState<{
    /** 取数时的出勤日期（用于确认录入，避免日期被改动后写错日期） */
    workDate: string;
    deptName: string;
    subDeptNames: string[];
    totalPeople: number;
    presentCount: number;
    punchStart: string;
    punchEnd: string;
    warnings: string[];
    rows: Array<{
      userid: string;
      name: string;
      deptName: string;
      present: boolean;
      punchTimes: string[];
      matchedId: string;
      matchedName: string;
    }>;
  } | null>(null);
  /**
   * 人工复核：勾选后才录入考勤（2026-12-13）
   *
   * 存 userid；默认勾选「判定出勤且匹配到本地档案」的人，
   * 复核时可逐人取消，确认录入只写入被勾选的人。
   */
  const [dingtalkSelected, setDingtalkSelected] = useState<string[]>([]);
  /** 钉钉出勤识别结果（判定出勤且命中档案的人）→ 待录入考勤（按复核勾选实时计算） */
  const dingtalkRecords = useMemo(() => {
    if (!dingtalkResult) return null;
    const records = dingtalkResult.rows
      .filter((r) => r.present && r.matchedId && dingtalkSelected.includes(r.userid))
      .map((r) => ({
        employeeId: r.matchedId,
        name: r.matchedName || r.name,
        status: 'full' as AttendanceStatus,
      }));
    return { date: dingtalkResult.workDate, records };
  }, [dingtalkResult, dingtalkSelected]);

  /** 可勾选（可写入考勤）的人员 userid：判定出勤且命中本地档案 */
  const dingtalkSelectableIds = useMemo(
    () => (dingtalkResult?.rows || [])
      .filter((r) => r.present && !!r.matchedId)
      .map((r) => r.userid),
    [dingtalkResult],
  );

  /** 姓名检索结果：钉钉姓名 / 档案姓名 模糊匹配（用于查阅个人打卡状态） */
  const dingtalkFilteredRows = useMemo(() => {
    const rows = dingtalkResult?.rows ?? [];
    const q = dingtalkQuery.trim();
    if (!q) return rows;
    return rows.filter((r) => r.name.includes(q) || (r.matchedName || '').includes(q));
  }, [dingtalkResult, dingtalkQuery]);

  // 智能考勤：异常列表 + 异常处理弹窗（关闭弹窗不清除记录）
  const [anomalies, setAnomalies] = useState<AttendanceAnomaly[]>([]);
  const [anomalyDialogOpen, setAnomalyDialogOpen] = useState(false);

  /** 批量追加异常（去重、保留已处理状态） */
  const pushAnomalies = useCallback(
    (source: AttendanceAnomalySource, names: string[], options?: { detail?: string; date?: string }) => {
      setAnomalies((prev) => mergeAnomalies(prev, source, names, options));
      // 同步保持原有 unrecognizedNames（汇总所有未识别姓名，方便工具条角标直接显示总数）
      if (Array.isArray(names) && names.length) {
        setUnrecognizedNames((prev) => {
          const set = new Set(prev);
          names.forEach((n) => set.add(n));
          return Array.from(set);
        });
      }
    },
    [],
  );

  /** 切换异常的已处理状态 */
  const toggleAnomalyHandled = useCallback((id: string) => {
    setAnomalies((prev) => prev.map((a) => (a.id === id ? { ...a, handled: !a.handled } : a)));
  }, []);

  /** 清空所有异常（用户手动清理历史） */
  const clearAllAnomalies = useCallback(() => {
    setAnomalies([]);
    setUnrecognizedNames([]);
  }, []);

  // 人员编辑弹窗状态
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<IEmployee | null>(null);

  /** 从 URL 参数读取预筛选人员姓名（假勤统计跳转使用） */
  useEffect(() => {
    const nameParam = searchParams.get('name');
    if (nameParam) {
      setNameSearchInput(nameParam);
    }
  }, [searchParams]);

  /** 点击姓名打开编辑弹窗 */
  const handleNameClick = useCallback((emp: IEmployee) => {
    setEditingEmployee(emp);
    setEditDialogOpen(true);
  }, []);

  /** 清除 URL 参数中的 name（用户手动清除搜索时同步） */
  const handleClearNameSearch = useCallback(() => {
    setNameSearchInput('');
    if (searchParams.has('name')) {
      searchParams.delete('name');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // 智能识别弹窗：批量设置考勤状态分区所用状态
  /** 弹窗内选择的日期（默认系统当前日期），「批量设置 / 加班 / 整月加班」三个分区共用 */
  const [batchDay, setBatchDay] = useState<number>(new Date().getDate());
  /** 弹窗内选择的年份/月份（独立于页面年月，默认系统当前） */
  const [batchYear, setBatchYear] = useState<number>(new Date().getFullYear());
  const [batchMonth, setBatchMonth] = useState<number>(new Date().getMonth() + 1);

  // 加班批量识别相关状态
  const [parsedOvertimeResult, setParsedOvertimeResult] = useState<{
    date: string;
    records: Array<{ employeeId: string; name: string; hours: number }>;
    unrecognized: string[];
  } | null>(null);

  // 人员整月加班批量识别（2026-11-05 新增）：姓名 / 月份 / N号加班X小时
  const [monthlyOvertimeResult, setMonthlyOvertimeResult] = useState<IMonthlyOvertimeParseResult | null>(null);

  /**
   * 共用识别文本框保持「非受控」（2026-11-05 起沿用）
   *
   * 受控写法下每敲一个字都要 setState → 整个页面重渲染（30 列 × N 行考勤表全部重算），
   * 输入明显滞后。这里仍然只在点识别按钮时读一次 DOM 当前值，
   * 打字过程中不触发父组件渲染。
   */
  const batchDeptRef = useRef<HTMLSelectElement>(null);
  const recognizeInputRef = useRef<HTMLTextAreaElement>(null);

  /**
   * 打开弹窗 / 切换分区时把光标直接放进当前输入框，打开即可输入。
   *
   * 2026-11-05：setTimeout(0) → useLayoutEffect 同步聚焦。
   * 原实现把聚焦排到宏任务末尾，只要主线程上有排队的长任务（表格分批挂载），
   * 光标就会被推后几秒；改为 commit 阶段（paint 之前）直接 focus，窗口一出现即可打字。
   * 配合 DialogContent 的 onOpenAutoFocus preventDefault，避免 Radix 默认聚焦把光标抢走。
   * 2026-12-20：合并弹窗后，除「批量设置」分区先选部门外，其余分区都聚焦顶部共用文本框。
   */
  useLayoutEffect(() => {
    if (!smartDialogOpen) return;
    const el = smartTab === 'command' ? batchDeptRef.current : recognizeInputRef.current;
    el?.focus();
  }, [smartDialogOpen, smartTab]);

  const monthDays = useMemo(() => getMonthDays(year, month), [year, month]);

  /** 整月加班识别结果汇总（预览用） */
  const monthlyOvertimeSummary = useMemo(() => {
    const persons = monthlyOvertimeResult?.persons ?? [];
    const matched = persons.filter((p) => p.matched);
    const unmatched = persons.filter((p) => !p.matched);
    let paidDays = 0;
    let restDays = 0;
    let totalHours = 0;
    for (const p of matched) {
      for (const d of p.days) {
        if (!d.explicit) continue;
        if (d.hours > 0) {
          paidDays += 1;
          totalHours += d.hours;
        } else {
          restDays += 1;
        }
      }
    }
    return {
      matchedCount: matched.length,
      unmatchedCount: unmatched.length,
      paidDays,
      restDays,
      totalHours: Number(totalHours.toFixed(1)),
    };
  }, [monthlyOvertimeResult]);

  /** 月份日期元数据（日号/星期/周末底色等预计算一次，表头与 300 行 × 每天两格共用，避免每格 new Date） */
  const monthDayMeta = useMemo<MonthDayMeta[]>(() => monthDays.map((day) => {
    const date = new Date(day);
    const dayOfWeek = date.getDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    return {
      day,
      dayNum: Number(day.split('-')[2]),
      dayOfWeek,
      isWeekend,
      weekLabel: WEEK_LABELS[dayOfWeek] ?? '',
      weekendClass: isWeekend ? 'bg-destructive/5' : '',
    };
  }), [monthDays]);

  /** 所有部门列表（不含"全部"） */
  const departments = useMemo(() => {
    const set = new Set(employees.map((e) => e.department));
    return Array.from(set).sort();
  }, [employees]);

  /** 所有岗位列表 */
  const positions = useMemo(() => {
    const set = new Set(
      employees.map((e) => e.position).filter((p): p is string => !!p && p.trim().length > 0),
    );
    return Array.from(set).sort();
  }, [employees]);

  /** 岗位下拉搜索过滤结果（按名称模糊匹配，忽略大小写与首尾空白） */
  const filteredPositions = useMemo(() => {
    const kw = posSearch.trim().toLowerCase();
    if (!kw) return positions;
    return positions.filter((p) => p.toLowerCase().includes(kw));
  }, [positions, posSearch]);

  /** 所有直属主管/班长列表 */
  const supervisors = useMemo(() => {
    const set = new Set(
      employees.map((e) => e.supervisor).filter((s): s is string => !!s && s.trim().length > 0),
    );
    return Array.from(set).sort();
  }, [employees]);

  /** 按员工分组的考勤记录索引（单遍构建，供离职判定与 recordMap 复用，消除 O(员工×记录) 重复扫描） */
  const recordsByEmployee = useMemo(() => {
    const map = new Map<string, IAttendanceRecord[]>();
    for (const r of attendanceRecords) {
      let list = map.get(r.employeeId);
      if (!list) {
        list = [];
        map.set(r.employeeId, list);
      }
      list.push(r);
    }
    return map;
  }, [attendanceRecords]);

  /** 多部门/岗位/主管筛选 + 姓名搜索 + 离职人员过滤 + 统一排序 */
  const filteredEmployees = useMemo(() => {
    let result = employees;
    if (selectedDepartments.length > 0) {
      result = result.filter((e) => selectedDepartments.includes(e.department));
    }
    if (selectedPositions.length > 0) {
      result = result.filter((e) => selectedPositions.includes(e.position));
    }
    if (selectedSupervisors.length > 0) {
      result = result.filter((e) => selectedSupervisors.includes(e.supervisor));
    }
    const searchNames = parseNameSearch(debouncedNameSearch);
    if (searchNames.length > 0) {
      result = result.filter((e) =>
        searchNames.some((name) => e.name.includes(name))
      );
    }
    // 雇佣期与选定月份无重叠的人员不显示
    // 规则：
    //   1. 入职日期晚于选定月末 → 尚未入职，不显示
    //   2. 离职日期早于选定月初 → 已于本月前离职，不显示
    //   3. 当月离职（离职日在选定月内）且无考勤记录 → 不显示
    //   4. 其余情况正常显示
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
    const monthStart = new Date(year, month - 1, 1);
    const monthEnd = new Date(year, month, 0); // 选定月最后一天
    result = result.filter((emp) => {
      const hireDate = parseResignationDate(emp.hireDate || '');
      const resignDate = parseResignationDate(emp.resignationDate || '');
      // 入职日期晚于选定月末 → 尚未入职
      if (hireDate && hireDate > monthEnd) return false;
      // 离职日期早于选定月初 → 已于本月前离职
      if (resignDate && resignDate < monthStart) return false;
      // 当月离职且无考勤记录 → 不显示
      if (resignDate && resignDate >= monthStart && resignDate <= monthEnd) {
        const empRecords = recordsByEmployee.get(emp.id);
        const hasRecords = !!empRecords?.some(
          (r) => typeof r.date === 'string' && r.date.startsWith(monthPrefix)
        );
        return hasRecords;
      }
      return true;
    });
    // 应用与人员信息页面一致的排序逻辑
    return sortEmployees(result, sortConfig);
  }, [employees, selectedDepartments, selectedPositions, selectedSupervisors, debouncedNameSearch, year, month, recordsByEmployee, sortConfig]);

  /** 当前汇总口径的月份键：汇总依赖 monthDays，换月必须让员工级缓存整体失效 */
  const summaryMonthKey = `${year}-${String(month).padStart(2, '0')}`;

  /**
   * 员工级派生数据缓存（2026-12-17：单格编辑不再重算/重渲染整表）
   *
   * 旧实现每次 attendanceRecords 变化都把「所有员工的日期 Map + 汇总」整体重建，
   * 于是每一行的 rowMap / summary 都是新对象 → AttendanceRow 的 memo 全部失效，
   * 改一个格子要重渲染 60~300 行 × 约 290 个单元格。
   *
   * 现实现：按员工缓存 { 记录列表引用, 日期 Map, 汇总 }。用「记录对象引用序列」判定
   * 该员工是否变化（见 sameRecordRefs），未变化的员工直接复用上一次的 Map / summary，
   * 引用保持稳定 → 只有受影响的那一行重渲染。
   *  `recordMap` / `employeeSummaries` 两个外层容器也长期复用（原地更新），
   * 因此依赖它们的 useCallback/useMemo（renderRowCells、导出等）不会被无谓击穿。
   */
  const derivedCacheRef = useRef<{
    monthKey: string;
    rows: Map<string, { list: IAttendanceRecord[]; view: Map<string, AttendanceRecordView>; summary: EmployeeSummary }>;
    recordMap: Map<string, Map<string, AttendanceRecordView>>;
    summaries: Map<string, EmployeeSummary>;
  }>({
    monthKey: '',
    rows: new Map(),
    recordMap: new Map(),
    summaries: new Map(),
  });

  /** 模块级刷新令牌：点「刷新」时 +1，强制下面的员工级派生缓存整体重建（不触碰原始记录） */
  const [refreshTick, setRefreshTick] = useState(0);

  const { recordMap, employeeSummaries } = useMemo(() => {
    const cache = derivedCacheRef.current;
    if (cache.monthKey !== summaryMonthKey) {
      cache.monthKey = summaryMonthKey;
      cache.rows.clear();
      cache.recordMap.clear();
      cache.summaries.clear();
    }
    const alive = new Set<string>();
    for (const emp of filteredEmployees) {
      alive.add(emp.id);
      const list = recordsByEmployee.get(emp.id) ?? EMPTY_RECORDS;
      const prev = cache.rows.get(emp.id);
      if (prev && sameRecordRefs(prev.list, list)) {
        cache.recordMap.set(emp.id, prev.view);
        cache.summaries.set(emp.id, prev.summary);
        continue;
      }
      const view = new Map<string, AttendanceRecordView>();
      for (const r of list) {
        view.set(r.date, { status: r.status, overtimeHours: r.overtimeHours });
      }
      let presentDays = 0;
      let overtime = 0;
      for (const day of monthDays) {
        const rec = view.get(day);
        if (!rec) continue;
        if (rec.status === 'full') presentDays += 1;
        if (rec.status === 'half') presentDays += 0.5;
        overtime += rec.overtimeHours;
      }
      const summary: EmployeeSummary = { presentDays, baseHours: presentDays * 8, overtime };
      cache.rows.set(emp.id, { list, view, summary });
      cache.recordMap.set(emp.id, view);
      cache.summaries.set(emp.id, summary);
    }
    // 已不在筛选范围 / 已删除的员工：释放缓存，避免随人员变动无限增长
    if (cache.rows.size !== alive.size || Array.from(cache.rows.keys()).some((id) => !alive.has(id))) {
      for (const id of Array.from(cache.rows.keys())) {
        if (alive.has(id)) continue;
        cache.rows.delete(id);
        cache.recordMap.delete(id);
        cache.summaries.delete(id);
      }
    }
    return { recordMap: cache.recordMap, employeeSummaries: cache.summaries };
  }, [filteredEmployees, recordsByEmployee, monthDays, summaryMonthKey, refreshTick]);

  const totalSummary = useMemo(() => {
    let presentDays = 0, baseHours = 0, overtime = 0;
    employeeSummaries.forEach((s) => {
      presentDays += s.presentDays;
      baseHours += s.baseHours;
      overtime += s.overtime;
    });
    return { presentDays, baseHours, overtime };
    // attendanceRecords：employeeSummaries 是长期复用的容器（原地更新），
    // 内容变化不会换引用，必须显式依赖记录本身才能重算合计。
  }, [employeeSummaries, attendanceRecords]);

  /**
   * 所选月份在当前人员范围内是否有考勤记录
   *
   * 「下载数据」恢复的历史考勤常常只覆盖到更早的月份，而页面默认停在当前月，
   * 于是整月单元格都按「无记录 = 缺勤」渲染成 ○，看起来像"考勤数据没下载下来"。
   * 这里显式识别该情况并给出提示与跳转入口。
   */
  const hasRecordsInSelectedMonth = useMemo(() => {
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    for (const emp of filteredEmployees) {
      const empMap = recordMap.get(emp.id);
      if (!empMap) continue;
      for (const date of empMap.keys()) {
        if (date.startsWith(prefix)) return true;
      }
    }
    return false;
    // attendanceRecords：recordMap 为复用容器，内容变化不换引用，显式依赖记录本身
  }, [filteredEmployees, recordMap, year, month, attendanceRecords]);

  /** 当前人员范围内最近一个有考勤记录的月份 */
  const latestRecordMonth = useMemo(() => {
    let best = '';
    filteredEmployees.forEach((emp) => {
      const empMap = recordMap.get(emp.id);
      if (!empMap) return;
      empMap.forEach((_rec, date) => {
        const prefix = date.slice(0, 7);
        if (prefix > best) best = prefix;
      });
    });
    if (!best) return null;
    const [y, m] = best.split('-');
    const parsedYear = Number(y);
    const parsedMonth = Number(m);
    if (!Number.isFinite(parsedYear) || !Number.isFinite(parsedMonth)) return null;
    return { year: parsedYear, month: parsedMonth };
    // attendanceRecords：recordMap 为复用容器，内容变化不换引用，显式依赖记录本身
  }, [filteredEmployees, recordMap, attendanceRecords]);

  /** 切换出勤状态 */
  const handleStatusChange = useCallback(
    (employeeId: string, date: string, newStatus: AttendanceStatus) => {
      setAttendanceRecords((prev) => {
        const existing = prev.find((r) => r.employeeId === employeeId && r.date === date);
        if (existing) {
          return prev.map((r) =>
            r.employeeId === employeeId && r.date === date ? { ...r, status: newStatus } : r
          );
        }
        return [...prev, { employeeId, date, status: newStatus, overtimeHours: 0 }];
      });
    },
    [setAttendanceRecords]
  );

  /** 清空出勤状态（Backspace键） */
  const handleStatusClear = useCallback(
    (employeeId: string, date: string) => {
      setAttendanceRecords((prev) => {
        const rec = prev.find((r) => r.employeeId === employeeId && r.date === date);
        if (rec && rec.overtimeHours === 0) {
          // 如果加班也为0则完全删除记录
          return prev.filter((r) => !(r.employeeId === employeeId && r.date === date));
        }
        return prev.map((r) =>
          r.employeeId === employeeId && r.date === date
            ? { ...r, status: 'absent' as AttendanceStatus }
            : r
        );
      });
    },
    [setAttendanceRecords]
  );

  /** 更新加班小时 */
  const handleOvertimeChange = useCallback(
    (employeeId: string, date: string, value: string) => {
      const hours = parseFloat(value);
      const finalHours = isNaN(hours) ? 0 : Math.round(Math.min(24, Math.max(0, hours)) * 10) / 10;
      setAttendanceRecords((prev) => {
        const existing = prev.find((r) => r.employeeId === employeeId && r.date === date);
        if (existing) {
          return prev.map((r) =>
            r.employeeId === employeeId && r.date === date ? { ...r, overtimeHours: finalHours } : r
          );
        }
        return [...prev, { employeeId, date, status: 'absent' as AttendanceStatus, overtimeHours: finalHours }];
      });
    },
    [setAttendanceRecords]
  );

  /** 保存 */
  const handleSave = useCallback(() => {
    toast.success(`${year}年${month}月考勤数据已保存`);
  }, [year, month]);

  /** 导出Excel */
  const handleExportExcel = useCallback(() => {
    const FIXED_HEADERS = ['序号', '姓名', '阶段', '职位/岗位', '在职情况', '备注'];
    const SUMMARY_HEADERS = ['出勤(天)', '基础工时', '加班(h)'];
    const FIXED_COUNT = FIXED_HEADERS.length;
    const SUMMARY_COUNT = SUMMARY_HEADERS.length;

    // ===== 两行表头 =====
    // 第一行：固定列 + 日期（跨出勤/加班两列）+ 汇总列
    const headerRow1: string[] = [...FIXED_HEADERS];
    monthDays.forEach((day) => {
      const date = new Date(day);
      const dow = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()];
      // P1-9：导出日期列表头统一 yyyy-mm-dd（attendanceExcelFormat 已兼容识别新旧两种表头）
      headerRow1.push(`${day}(${dow})`, '');
    });
    headerRow1.push(...SUMMARY_HEADERS);

    // 第二行：固定列空 + 出勤/加班 + 汇总列空
    const headerRow2: string[] = FIXED_HEADERS.map(() => '');
    monthDays.forEach(() => {
      headerRow2.push('出勤', '加班');
    });
    SUMMARY_HEADERS.forEach(() => headerRow2.push(''));

    // ===== 合并单元格 =====
    const merges: XLSX.Range[] = [];

    // 固定列跨两行合并
    for (let i = 0; i < FIXED_COUNT; i++) {
      merges.push({ s: { r: 0, c: i }, e: { r: 1, c: i } });
    }
    // 汇总列跨两行合并
    const summaryStartCol = FIXED_COUNT + monthDays.length * 2;
    for (let i = 0; i < SUMMARY_COUNT; i++) {
      merges.push({ s: { r: 0, c: summaryStartCol + i }, e: { r: 1, c: summaryStartCol + i } });
    }
    // 每个日期跨两列合并（出勤+加班）
    for (let d = 0; d < monthDays.length; d++) {
      const col = FIXED_COUNT + d * 2;
      merges.push({ s: { r: 0, c: col }, e: { r: 0, c: col + 1 } });
    }

    // ===== 数据行 =====
    const rows = filteredEmployees.map((emp, idx) => {
      const rStr = (emp.resignationDate || '').trim();
      const empResigned = rStr.length > 0 && !isNaN(new Date(rStr).getTime());
      const row = [
        idx + 1,
        emp.name,
        emp.department,
        emp.position,
        empResigned ? '已离职' : '在职',
        emp.remarks || '',
      ];
      monthDays.forEach((day) => {
        const rec = recordMap.get(emp.id)?.get(day);
        // 无记录或缺勤时导出空值（不显示任何内容）
        const attendVal = rec && rec.status !== 'absent' ? ATTENDANCE_STATUS_CONFIG[rec.status].symbol : '';
        row.push(attendVal);
        // 无加班数据时导出空值
        row.push(rec?.overtimeHours || '');
      });
      const summary = employeeSummaries.get(emp.id);
      // 汇总列：无数据时为空
      row.push(summary?.presentDays || '');
      row.push(summary?.baseHours || '');
      row.push(summary?.overtime || '');
      return row;
    });

    // 合计行
    const totalRow = ['合计', '', '', '', '', ''];
    monthDays.forEach(() => totalRow.push('', ''));
    // 合计行汇总列：无数据时为空
    totalRow.push(
      totalSummary.presentDays ? String(totalSummary.presentDays) : '',
      totalSummary.baseHours ? String(totalSummary.baseHours) : '',
      totalSummary.overtime ? String(totalSummary.overtime) : '',
    );

    const ws = XLSX.utils.aoa_to_sheet([headerRow1, headerRow2, ...rows, totalRow]);
    ws['!merges'] = merges;

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '考勤表');
    // F4：追加隐藏元数据 sheet，使系统导出文件可直接再导入（可见 sheet 格式不变）
    appendAttendanceMetaSheet(wb, year, month);
    // 导出文件名：{鹿茸菇|双孢菇}{M}月考勤表-{D}.xlsx —— {M}=考勤月份（1-12 不带前导零），{D}=导出当天几号
    const exportDate = new Date();
    XLSX.writeFile(wb, `${deptShort}${month}月考勤表-${exportDate.getDate()}.xlsx`);
    toast.success('考勤表已导出');
  }, [year, month, filteredEmployees, monthDays, recordMap, employeeSummaries, totalSummary, deptShort]);

  /** 导出月度出勤核对表：序号、姓名、在职情况、实际出勤（日）、1日~月末（每天出勤情况）、确认签名 */
  const handleExportAttendanceCheck = useCallback(() => {
    const daysInMonth = monthDays.length;
    // 表头：固定列 + 每日列 + 确认签名
    // P1-9：每日列统一 yyyy-mm-dd（仅输出侧）
    const headers: string[] = ['序号', '姓名', '在职情况', '实际出勤(日)'];
    for (let d = 1; d <= daysInMonth; d++) {
      headers.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
    headers.push('确认签名');

    // 数据行
    const rows = filteredEmployees.map((emp, idx) => {
      const summary = employeeSummaries.get(emp.id);
      const rStr = (emp.resignationDate || '').trim();
      const empResigned = rStr.length > 0 && !isNaN(new Date(rStr).getTime());
      const row: (string | number)[] = [
        idx + 1,
        emp.name,
        empResigned ? '已离职' : '在职',
        summary?.presentDays ?? 0,
      ];
      monthDays.forEach((day) => {
        const rec = recordMap.get(emp.id)?.get(day);
        // 无记录或缺勤时导出空值
        const attendVal = rec && rec.status !== 'absent' ? ATTENDANCE_STATUS_CONFIG[rec.status].symbol : '';
        row.push(attendVal);
      });
      row.push(''); // 确认签名留空
      return row;
    });

    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    // 列宽
    ws['!cols'] = [
      { wch: 6 },   // 序号
      { wch: 12 },  // 姓名
      { wch: 10 },  // 在职情况
      { wch: 12 },  // 实际出勤(日)
      ...monthDays.map(() => ({ wch: 12 })), // 每日（yyyy-mm-dd 列宽）
      { wch: 14 },  // 确认签名
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '出勤核对表');
    const dateStr = `${year}${String(month).padStart(2, '0')}`;
    XLSX.writeFile(wb, `月度出勤核对表_${dateStr}.xlsx`);
    toast.success('月度出勤核对表已导出');
  }, [year, month, filteredEmployees, monthDays, recordMap, employeeSummaries]);

  /** 导出月度加班核对表：序号、姓名、在职情况、当月加班（小时）、1日~月末（每天加班小时）、确认签名 */
  const handleExportOvertimeCheck = useCallback(() => {
    const daysInMonth = monthDays.length;
    // 表头：固定列 + 每日列 + 确认签名
    // P1-9：每日列统一 yyyy-mm-dd（仅输出侧）
    const headers: string[] = ['序号', '姓名', '在职情况', '当月加班(小时)'];
    for (let d = 1; d <= daysInMonth; d++) {
      headers.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
    headers.push('确认签名');

    // 数据行
    const rows = filteredEmployees.map((emp, idx) => {
      const summary = employeeSummaries.get(emp.id);
      const rStr = (emp.resignationDate || '').trim();
      const empResigned = rStr.length > 0 && !isNaN(new Date(rStr).getTime());
      const row: (string | number)[] = [
        idx + 1,
        emp.name,
        empResigned ? '已离职' : '在职',
        summary?.overtime ?? 0,
      ];
      monthDays.forEach((day) => {
        const rec = recordMap.get(emp.id)?.get(day);
        // 无加班数据时导出空值
        row.push(rec?.overtimeHours || '');
      });
      row.push(''); // 确认签名留空
      return row;
    });

    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    // 列宽
    ws['!cols'] = [
      { wch: 6 },   // 序号
      { wch: 12 },  // 姓名
      { wch: 10 },  // 在职情况
      { wch: 14 },  // 当月加班(小时)
      ...monthDays.map(() => ({ wch: 12 })), // 每日（yyyy-mm-dd 列宽）
      { wch: 14 },  // 确认签名
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '加班核对表');
    const dateStr = `${year}${String(month).padStart(2, '0')}`;
    XLSX.writeFile(wb, `月度加班核对表_${dateStr}.xlsx`);
    toast.success('月度加班核对表已导出');
  }, [year, month, filteredEmployees, monthDays, recordMap, employeeSummaries]);

  /** 导出离职人员考勤记录（2026-10-07 需求 2.1 新增）：仅统计已离职人员，
   *  含离职日期、当月实际出勤(日)、加班(h) 与每日出勤符号，便于归档。 */
  const handleExportResignedAttendance = useCallback(() => {
    const daysInMonth = monthDays.length;
    const resignedEmployees = filteredEmployees.filter((e) => {
      const rStr = (e.resignationDate || '').trim();
      return rStr.length > 0 && !isNaN(new Date(rStr).getTime());
    });
    if (resignedEmployees.length === 0) {
      toast.warning('当前筛选范围内没有已离职人员，无可导出数据');
      return;
    }

    const headers: string[] = ['序号', '姓名', '部门', '职位/岗位', '离职日期', '实际出勤(日)', '加班(h)'];
    // P1-9：每日列统一 yyyy-mm-dd（仅输出侧）
    for (let d = 1; d <= daysInMonth; d++) headers.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);

    const rows = resignedEmployees.map((emp, idx) => {
      const summary = employeeSummaries.get(emp.id);
      const row: (string | number)[] = [
        idx + 1,
        emp.name,
        emp.department || '',
        emp.position || '',
        formatDateYmd(emp.resignationDate),
        summary?.presentDays ?? 0,
        summary?.overtime ?? 0,
      ];
      monthDays.forEach((day) => {
        const rec = recordMap.get(emp.id)?.get(day);
        // 无记录或缺勤时导出空值
        row.push(rec && rec.status !== 'absent' ? ATTENDANCE_STATUS_CONFIG[rec.status].symbol : '');
      });
      return row;
    });

    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
    ws['!cols'] = [
      { wch: 6 }, { wch: 12 }, { wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 10 },
      ...monthDays.map(() => ({ wch: 6 })),
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '离职人员考勤');
    const dateStr = `${year}${String(month).padStart(2, '0')}`;
    XLSX.writeFile(wb, `离职人员考勤记录_${dateStr}.xlsx`);
    toast.success(`已导出 ${resignedEmployees.length} 位离职人员的考勤记录`);
  }, [year, month, filteredEmployees, monthDays, recordMap, employeeSummaries]);

  /** 出勤状态文字反向映射 */
  const statusInputMap: Record<string, AttendanceStatus> = {
    // 文字
    '出勤': 'full',
    '半天': 'half',
    '调休': 'rest',
    '请假': 'leave',
    '缺勤': 'absent',
    '旷工': 'absent',
    // 统一符号（与 ATTENDANCE_STATUS_CONFIG 一致）
    '√': 'full',
    '◎': 'half',
    '☒': 'rest',
    '×': 'leave',
    '㉿': 'absent',
    '○': 'absent',
    // 兼容旧系统符号
    '●': 'full',
    '◐': 'half',
    '△': 'leave',
    '✕': 'absent',
    // 兼容其他常见符号
    '✓': 'full',
    '✔': 'full',
    '✗': 'absent',
    '✘': 'absent',
    'V': 'full',
    'v': 'full',
    'X': 'absent',
    'x': 'absent',
    '/': 'full',
    '休': 'rest',
    '假': 'leave',
    '半': 'half',
    // 符号+文字（兼容旧格式）
    '● 出勤': 'full',
    '◐ 半天': 'half',
    '○ 调休': 'rest',
    '△ 请假': 'leave',
    '✕ 缺勤': 'absent',
    '㉿ 旷工': 'absent',
  };

  /** 读取Excel文件并解析（F4：自动判别 系统导出格式 / 旧模板格式） */
  const handleImportFile = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (evt) => {
        try {
          const data = evt.target?.result;
          const workbook = XLSX.read(data, { type: 'array', bookVBA: true });
          const sheet = workbook.Sheets[workbook.SheetNames[0]];
          const rows: any[][] = XLSX.utils.sheet_to_json(sheet, { header: 1 });

          if (rows.length < 2) {
            toast.error('文件内容为空或无数据行');
            return;
          }

          // F4：格式自动判别（优先级：系统导出 meta sheet > 旧模板正则 > 报错）
          const detected = detectAttendanceWorkbookFormat(rows, workbook);
          if (detected.format === 'none') {
            toast.error(ATTENDANCE_FORMAT_ERROR_TEXT, { duration: 10000 });
            return;
          }
          const dateColumns = detected.dateColumns.map((dc) => ({
            colIndex: dc.attendCol,
            dateStr: dc.date,
          }));
          const nameCol = detected.nameCol;
          const deptCol = detected.deptCol;

          const parsedRecords: Array<{
            employeeId: string;
            date: string;
            status: AttendanceStatus;
            overtimeHours: number;
          }> = [];

          // 收集未匹配人员信息
          const unmatchedNames: Array<{ name: string; dept: string; row: number }> = [];

          // 系统导出格式第 1 行为表头、第 2 行为出勤/加班子表头；旧模板第 1 行为表头
          const firstDataRow = detected.format === 'system' ? 2 : 1;

          for (let r = firstDataRow; r < rows.length; r++) {
            const row = rows[r];
            if (!row || row.length < 3) continue;

            const empName = String(row[nameCol] || '').trim();
            const empDept = String(row[deptCol] || '').trim();
            if (!empName) continue;

            // 多级模糊匹配策略
            // 1. 精确匹配：姓名+部门完全一致
            let matchedEmp = employees.find(
              (e) => e.name === empName && e.department === empDept
            );

            // 2. 姓名精确+部门包含关系（部门名可能不完全一致）
            if (!matchedEmp) {
              matchedEmp = employees.find(
                (e) => e.name === empName && (
                  e.department.includes(empDept) || empDept.includes(e.department)
                )
              );
            }

            // 3. 仅姓名精确匹配（部门为空或不一致时，按姓名匹配）
            if (!matchedEmp) {
              const nameMatches = employees.filter((e) => e.name === empName);
              if (nameMatches.length === 1) {
                matchedEmp = nameMatches[0];
              } else if (nameMatches.length > 1 && empDept) {
                // 多个同名时尝试用部门模糊匹配
                matchedEmp = nameMatches.find((e) =>
                  e.department.includes(empDept) || empDept.includes(e.department)
                ) || nameMatches[0];
              }
            }

            // 4. 姓名包含匹配（Excel中姓名可能有额外字符）
            if (!matchedEmp) {
              matchedEmp = employees.find(
                (e) => e.name.includes(empName) || empName.includes(e.name)
              );
            }

            if (!matchedEmp) {
              unmatchedNames.push({ name: empName, dept: empDept, row: r + 1 });
              continue;
            }

            for (const dc of dateColumns) {
              const attendanceVal = String(row[dc.colIndex] || '缺勤').trim();
              const overtimeVal = String(row[dc.colIndex + 1] || '0').trim();

              const status = statusInputMap[attendanceVal] || ('absent' as AttendanceStatus);
              const overtimeHours = parseFloat(overtimeVal) || 0;

              parsedRecords.push({
                employeeId: matchedEmp.id,
                date: dc.dateStr,
                status,
                overtimeHours: Math.round(Math.min(24, Math.max(0, overtimeHours)) * 10) / 10,
              });
            }
          }

          if (parsedRecords.length === 0) {
            toast.error('未解析到有效的考勤记录');
            return;
          }

          // 如果有未匹配人员，提示用户
          if (unmatchedNames.length > 0) {
            const names = unmatchedNames.map((u) => u.name);
            const namesText = names.join('、');
            toast.warning(`已导入 ${parsedRecords.length} 条记录，${names.length} 人未匹配：${namesText}`, {
              duration: 6000,
            });
            console.warn('未匹配人员：', unmatchedNames);
            pushAnomalies('excel_import', names, {
              date: `${year}-${String(month).padStart(2, '0')}`,
              detail: `Excel 导入解析（${year}年${month}月）：文件姓名列未匹配到人员档案，考勤记录未写入。`,
            });
          }

          setPendingImportRecords(parsedRecords);
          setImportModeDialogOpen(true);
        } catch (err) {
          console.error('导入解析错误:', err);
          toast.error('文件解析失败，请检查格式');
        }
      };
      reader.readAsArrayBuffer(file);

      // 重置 input 以便再次选择同一文件
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
    [employees, year, month, pushAnomalies]
  );

  /** 覆盖模式导入（B2：按 日期+员工 粒度合并——仅覆盖导入文件实际包含的 日期+员工，
   *  不整月清除，消除非当日数据被覆盖的竞态） */
  const handleImportOverwrite = useCallback(() => {
    setAttendanceRecords((prev) => {
      // 导入文件涉及的 日期+员工 键集合
      const importKeys = new Set(
        pendingImportRecords.map((r) => `${r.employeeId}|${r.date}`),
      );
      // 仅移除导入文件实际包含的 日期+员工 记录，其余记录（含同员工其他日期）保持不变
      const filtered = prev.filter(
        (r) => !importKeys.has(`${r.employeeId}|${r.date}`)
      );
      // 添加导入记录
      return [...filtered, ...pendingImportRecords];
    });
    setImportModeDialogOpen(false);
    setPendingImportRecords([]);
    toast.success(`已覆盖导入 ${pendingImportRecords.length} 条考勤记录（仅覆盖文件包含的日期+员工）`);
  }, [pendingImportRecords, setAttendanceRecords]);

  /** 追加模式导入 */
  const handleImportAppend = useCallback(() => {
    setAttendanceRecords((prev) => {
      const updated = [...prev];
      for (const rec of pendingImportRecords) {
        const idx = updated.findIndex(
          (r) => r.employeeId === rec.employeeId && r.date === rec.date
        );
        if (idx >= 0) {
          // 同一天同一人已有记录则更新
          updated[idx] = rec;
        } else {
          updated.push(rec);
        }
      }
      return updated;
    });
    setImportModeDialogOpen(false);
    setPendingImportRecords([]);
    toast.success(`已追加导入 ${pendingImportRecords.length} 条考勤记录`);
  }, [pendingImportRecords, setAttendanceRecords]);

  /** 导入差异预览（F4）：解析结果相对当前考勤数据的 新增/覆盖 计数（按 日期+员工 键） */
  const importDiffStats = useMemo(() => {
    const existingKeys = new Set(
      attendanceRecords.map((r) => `${r.employeeId}|${r.date}`),
    );
    let add = 0;
    let overwrite = 0;
    for (const r of pendingImportRecords) {
      if (existingKeys.has(`${r.employeeId}|${r.date}`)) overwrite++;
      else add++;
    }
    return { total: pendingImportRecords.length, add, overwrite };
  }, [pendingImportRecords, attendanceRecords]);

  /** 文字识别处理（识别文本来自弹窗顶部共用输入框） */
  const handleTextRecognize = useCallback(() => {
    const text = (recognizeInputRef.current?.value ?? recognizeText).trim();
    if (!text) {
      toast.error('请输入考勤文本');
      return;
    }
    if (text !== recognizeText) setRecognizeText(text);

    const result = parseAttendanceText(text, employees);
    if (!result.date) {
      toast.error('无法识别日期，请检查文本格式');
      return;
    }

    // 按识别日期过滤已离职人员（排除对已离职人员的识别）
    const [ry, rm, rd] = result.date.split('-').map((n) => parseInt(n, 10));
    const activeEmployees = employees.filter((e) => isEmployeeActiveOn(e, ry, rm, rd));

    const records: Array<{ employeeId: string; name: string; status: AttendanceStatus }> = [];
    const unrecognized: string[] = [];

    for (const item of result.nameStatusList) {
      const matchedEmp = matchEmployeeByName(activeEmployees, item.name);
      if (matchedEmp) {
        // 显示档案全名（如"陈小红7700X"），而非输入的简称
        records.push({ employeeId: matchedEmp.id, name: matchedEmp.name, status: item.status });
      } else {
        unrecognized.push(item.name);
      }
    }

    setParsedRecognizeResult({ date: result.date, records, unrecognized });
    setTextRecognizeCommitted(false);
    setUnrecognizedNames(unrecognized);
    if (unrecognized.length > 0) {
      pushAnomalies('text_recognize', unrecognized, {
        date: result.date,
        detail: `文字识别（${result.date}）：系统未找到同名人员或人员已离职，考勤未写入。`,
      });
    }

    if (records.length === 0) {
      toast.error('未识别到任何有效的考勤记录');
      return;
    }

    toast.success(`识别到 ${records.length} 人，未识别 ${unrecognized.length} 人`);
  }, [recognizeText, employees, pushAnomalies]);

  /**
   * 获取钉钉出勤数据（2026-12-13）
   *
   * 流程：选日期 → 拉钉钉对应部门（含下级部门）人员 → 取当天打卡记录 →
   *      按时间窗（默认 07:00-08:00）判定出勤 → 用档案姓名匹配 → 生成可录入的出勤名单。
   * 未打卡人员只展示不写入（缺勤/请假/调休仍由现场在「批量设置考勤状态」里选择部门设置）。
   * 部门默认值跟随当前模块：鹿茸菇 / 双孢菇 各拉各的，不会互相串人。
   */
  const handleFetchDingTalkAttendance = useCallback(async () => {
    const api = (window as any).electronAPI?.dingtalk;
    if (!api?.getDeptAttendance) {
      toast.error('钉钉接口不可用：该功能仅桌面客户端支持');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dingtalkDate)) {
      toast.error('请选择有效的出勤日期');
      return;
    }
    if (!dingtalkDeptName.trim()) {
      toast.error('请选择钉钉部门');
      return;
    }
    // 时间窗校验（HH:MM 可直接按字符串比较，但仍按分钟数判断更直观）
    const toMin = (t: string) => {
      const [h, m] = String(t || '').split(':').map((n) => Number(n));
      return (h || 0) * 60 + (m || 0);
    };
    if (!dingtalkPunchStart || !dingtalkPunchEnd) {
      toast.error('请选择打卡时间段的起止时间（时/分）');
      return;
    }
    if (toMin(dingtalkPunchStart) >= toMin(dingtalkPunchEnd)) {
      toast.error('打卡时间段有误：开始时间需早于结束时间');
      return;
    }

    setDingtalkLoading(true);
    setDingtalkError('');
    setDingtalkApplyUrls([]);
    setDingtalkQuery('');
    try {
      const res = await api.getDeptAttendance({
        deptName: dingtalkDeptName.trim(),
        workDate: dingtalkDate,
        punchStart: dingtalkPunchStart,
        punchEnd: dingtalkPunchEnd,
      });
      if (!res?.success || !res.data) {
        const msg = res?.error || '获取钉钉出勤数据失败';
        setDingtalkError(msg);
        // 钉钉 60011 会带上权限申请链接（可能多个），直接给出可点击入口
        const fromResult = (res as any)?.applyUrls as string[] | undefined;
        const matched = String(msg).match(/https:\/\/open-dev\.dingtalk\.com\/[^\s，,、"']+/g) || [];
        const urls = fromResult && fromResult.length > 0 ? fromResult : matched;
        setDingtalkApplyUrls(urls);
        toast.error(msg);
        return;
      }

      const data = res.data;
      const [ry, rm, rd] = dingtalkDate.split('-').map((n) => parseInt(n, 10));
      const activeEmployees = employees.filter((e) => isEmployeeActiveOn(e, ry, rm, rd));

      const rows = data.people.map((p) => {
        const matched = matchEmployeeByName(activeEmployees, p.name);
        return {
          userid: p.userid,
          name: p.name,
          deptName: p.deptName,
          present: p.present,
          punchTimes: p.punchTimes || [],
          matchedId: matched?.id || '',
          matchedName: matched?.name || '',
        };
      });

      const records = rows
        .filter((r) => r.present && r.matchedId)
        .map((r) => ({
          employeeId: r.matchedId,
          name: r.matchedName || r.name,
          status: 'full' as AttendanceStatus,
        }));

      setDingtalkResult({
        workDate: dingtalkDate,
        deptName: data.deptName,
        subDeptNames: data.subDeptNames || [],
        totalPeople: data.totalPeople,
        presentCount: data.presentCount,
        punchStart: data.punchStart,
        punchEnd: data.punchEnd,
        warnings: data.warnings || [],
        rows,
      });
      // 默认勾选「判定出勤且命中档案」的人，供人工复核后确认录入
      setDingtalkSelected(rows.filter((r) => r.present && r.matchedId).map((r) => r.userid));
      setTextRecognizeCommitted(false);

      const noMatch = rows.filter((r) => !r.matchedId).length;
      toast.success(
        `钉钉「${data.deptName}」共 ${data.totalPeople} 人，判定出勤 ${data.presentCount} 人，`
        + `匹配到档案 ${records.length} 人${noMatch > 0 ? `，${noMatch} 人档案无匹配` : ''}`,
      );
    } catch (err: any) {
      const msg = err?.message || '获取钉钉出勤数据失败';
      setDingtalkError(msg);
      toast.error(msg);
    } finally {
      setDingtalkLoading(false);
    }
  }, [dingtalkDate, dingtalkDeptName, dingtalkPunchStart, dingtalkPunchEnd, employees]);

  /** 批量写入目标日期（yyyy-MM-dd） */
  const batchDateStr = `${batchYear}-${String(batchMonth).padStart(2, '0')}-${String(batchDay).padStart(2, '0')}`;

  /**
   * 批量写入的目标人员（2026-12-14 改版）
   *  - 部门：`department` **精确等于**所选值（不再用岗位推断 / 子串包含，避免跨阶段串人）
   *  - 日期：按所选日期判断是否在职（离职人员自动排除）
   *  - 「仅设置当日尚未考勤」开启时，跳过该日已有考勤记录的人
   */
  const batchTargets = useMemo(() => {
    const recorded = new Set(
      attendanceRecords
        .filter((r) => r.date === batchDateStr)
        .map((r) => r.employeeId),
    );
    // 已识别（文字识别 / 钉钉识别）但还没点「确认录入」的人也算「已考勤」，
    // 否则批量设置会先把他们改成调休，再确认录入又改回出勤，顺序不同结果就不同。
    if (parsedRecognizeResult) {
      parsedRecognizeResult.records.forEach((r) => recorded.add(r.employeeId));
    }
    if (dingtalkRecords) {
      dingtalkRecords.records.forEach((r) => recorded.add(r.employeeId));
    }
    return employees.filter((e) => {
      if (!isEmployeeActiveOn(e, batchYear, batchMonth, batchDay)) return false;
      if (batchDept && (e.department || '').trim() !== batchDept) return false;
      if (batchOnlyUnset && recorded.has(e.id)) return false;
      return true;
    });
  }, [employees, attendanceRecords, parsedRecognizeResult, dingtalkRecords, batchDateStr, batchYear, batchMonth, batchDay, batchDept, batchOnlyUnset]);

  /** 部门 / 状态 / 日期 一变，上一次的执行回显就作废（避免看成本次结果） */
  useEffect(() => {
    setBatchExecutedInfo(null);
  }, [batchDept, batchStatus, batchOnlyUnset, batchYear, batchMonth, batchDay]);

  /**
   * 执行批量写入：选择部门 → 日期（弹窗顶部）→ 出勤状态 → 执行
   *
   * 与旧「指令解析」的区别：范围由用户显式选择，**不做岗位推断、不做全量回退**。
   */
  const handleExecuteBatchWrite = useCallback(() => {
    const status = batchStatus;
    const statusLabel = ATTENDANCE_STATUS_CONFIG[status].label;

    if (batchTargets.length === 0) {
      toast.warning(
        batchDept
          ? `「${batchDept}」在 ${batchDateStr} 没有需要设置的人员${batchOnlyUnset ? '（可能都已考勤或已离职）' : ''}`
          : `没有需要设置的人员${batchOnlyUnset ? '（当天可能都已考勤）' : ''}`,
      );
      return;
    }

    setAttendanceRecords((prev) => {
      const updated = [...prev];
      for (const emp of batchTargets) {
        const idx = updated.findIndex((r) => r.employeeId === emp.id && r.date === batchDateStr);
        if (idx >= 0) {
          updated[idx] = { ...updated[idx], status };
        } else {
          updated.push({ employeeId: emp.id, date: batchDateStr, status, overtimeHours: 0 });
        }
      }
      return updated;
    });

    setBatchExecutedInfo({
      date: batchDateStr,
      dept: batchDept || '全部部门',
      status,
      count: batchTargets.length,
      names: batchTargets.slice(0, 12).map((e) => e.name),
    });
    toast.success(
      `已将「${batchDept || '全部部门'}」${batchTargets.length} 人设为「${statusLabel}」（${batchDateStr}）`,
    );
  }, [batchTargets, batchDateStr, batchDept, batchStatus, batchOnlyUnset, setAttendanceRecords]);

  /** 确认录入识别结果 */
  const handleRecognizeCommit = useCallback(() => {
    // 文字识别结果 + 钉钉出勤结果一起写入（2026-12-13）
    const groups: Array<{
      date: string;
      records: Array<{ employeeId: string; name: string; status: AttendanceStatus }>;
    }> = [];
    if (parsedRecognizeResult && parsedRecognizeResult.records.length > 0) {
      groups.push(parsedRecognizeResult);
    }
    if (dingtalkRecords && dingtalkRecords.records.length > 0) {
      groups.push(dingtalkRecords);
    }
    if (groups.length === 0) return;

    let written = 0;
    setAttendanceRecords(prev => {
      const updated = [...prev];
      for (const { date, records } of groups) {
        for (const rec of records) {
          const idx = updated.findIndex(r => r.employeeId === rec.employeeId && r.date === date);
          if (idx >= 0) {
            updated[idx] = { ...updated[idx], status: rec.status };
          } else {
            updated.push({ employeeId: rec.employeeId, date, status: rec.status, overtimeHours: 0 });
          }
          written += 1;
        }
      }
      return updated;
    });

    // 2026-11-06 用户口径：确认录入后**不自动关闭弹窗**、也不清空文本与识别结果，
    // 便于接着核对结果 / 修改文本后重新识别；仅置「已录入」标记避免误点重复写入。
    setTextRecognizeCommitted(true);
    toast.success(`已成功录入 ${written} 人的考勤数据（弹窗保持打开）`);
  }, [parsedRecognizeResult, dingtalkRecords, setAttendanceRecords]);

  // ============== 智能识别弹窗：批量设置考勤状态 ==============
  // 2026-12-20 合并：原「批量操作」弹窗里内嵌的「先识别出勤文本」与「文字识别」完全同一套逻辑，
  // 合并后统一由「考勤文字识别」分区识别、共用顶部文本框，本分区只负责按部门/日期/状态批量设置。

  // ============== 智能识别弹窗：加班批量识别写入 ==============

  /**
   * 从微信群获取当天加班报备文本（2026-12-20 新增）
   *
   * 只读取数：桌面端调本机脚本抓取群消息（不常驻、不发消息、不改微信数据），
   * 取回后**只填进输入框**，仍需人工点「识别加班」预览、确认才写入。
   * 原有粘贴路径保持不变。
   */
  const handleFetchWechatMessages = useCallback(async () => {
    const bridge = (window as unknown as {
      electronAPI?: { wechat?: { fetchGroupMessages?: (o?: { group?: string; count?: number }) => Promise<any> } };
    }).electronAPI;
    if (!bridge?.wechat?.fetchGroupMessages) {
      toast.error('该功能仅在桌面客户端可用');
      return;
    }

    setWechatFetching(true);
    try {
      const res = await bridge.wechat.fetchGroupMessages({
        group: '黔江菌厂早会群(生产招聘)',
        count: 10,
      });

      if (!res?.success) {
        const detail = String(res?.detail || '');
        if (res?.error === 'group_mismatch') {
          toast.error(detail || '当前打开的微信会话不是目标群，请先在微信里打开该群');
        } else if (res?.error === 'no_wechat_window') {
          toast.error('没有找到微信窗口，请先登录微信');
        } else if (res?.error === 'ocr_unavailable') {
          toast.error('本机 OCR 服务不可用，请联系管理员');
        } else if (res?.error === 'missing_dependency' || res?.error === 'python_unavailable') {
          toast.error(detail || '本机缺少运行环境（Python / uiautomation / pillow）');
        } else {
          toast.error(detail || '读取微信群消息失败');
        }
        return;
      }

      const msgs: Array<{ time: string; sender: string; text: string }> = res.messages || [];
      if (msgs.length === 0) {
        toast.error('当天该群还没有消息');
        return;
      }

      // 只填正文，不带发送人/时间，避免被当成人名解析
      const merged = msgs.map((m) => m.text).join('\n\n');
      setRecognizeText(merged);
      if (recognizeInputRef.current) recognizeInputRef.current.value = merged;
      toast.success(`已获取当天 ${msgs.length} 条消息，请核对后点「识别加班」`);
    } catch (err: any) {
      toast.error('读取微信群消息失败：' + (err?.message || err));
    } finally {
      setWechatFetching(false);
    }
  }, []);

  /** 把一段文本填入共用输入框并清掉旧的加班预览（只填文本，不识别、不写库） */
  const fillOvertimeText = useCallback((text: string) => {
    setRecognizeText(text);
    if (recognizeInputRef.current) recognizeInputRef.current.value = text;
    setParsedOvertimeResult(null);
  }, []);

  /** AI 纠错：调用当前 AI 模型给建议，只打开复核弹窗，不自动替换输入框、不写库 */
  const handleAiCorrectOvertime = useCallback(async () => {
    const text = (recognizeInputRef.current?.value ?? recognizeText).trim();
    if (!text) {
      toast.error('请先获取或粘贴加班文本，再点「AI 纠错」');
      return;
    }
    setAiCorrecting(true);
    try {
      const models = await loadAiModels();
      const activeId = loadAiActiveModelId();
      const model: AiModelConfig | undefined = models.find((m) => m.id === activeId) || models[0];
      if (!model || !model.baseUrl?.trim() || !model.modelId?.trim()) {
        toast.error('还没有配置 AI 模型，请先到「AI 助手」页面添加模型');
        return;
      }
      const result = await correctOvertimeTextWithAi(model, text, {
        employeeNames: employees.map((e) => e.name),
      });
      setAiCorrectionSource(text);
      setAiCorrection(result);
      setAiCorrectionOpen(true);
    } catch (err) {
      toast.error(humanizeAiError(err));
    } finally {
      setAiCorrecting(false);
    }
  }, [recognizeText, employees]);

  /** 人工确认采用 AI 纠正结果后，才替换输入框内容（之后仍需人工点「识别加班」预览确认） */
  const applyAiCorrection = useCallback(() => {
    if (!aiCorrection) return;
    fillOvertimeText(aiCorrection.correctedText);
    setAiCorrectionOpen(false);
    setAiCorrection(null);
    toast.success('已填入 AI 纠正后的文本，请人工核对后点「识别加班」');
  }, [aiCorrection, fillOvertimeText]);

  // AI 助手调用「填入加班批量识别输入框」工具时，考勤页在这里接收并填好
  useEffect(() => {
    const applyFill = (raw: unknown) => {
      const text = typeof raw === 'string' ? raw : '';
      if (!text.trim()) return;
      fillOvertimeText(text);
      setSmartTab('overtime');
      setSmartDialogOpen(true);
      toast.success('AI 已把加班文本填入输入框，请人工核对后点「识别加班」');
    };
    const onFill = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string }>).detail;
      try {
        localStorage.removeItem(getUserScopedKey(OVERTIME_FILL_STORAGE_KEY));
      } catch {
        // 忽略存储异常
      }
      applyFill(detail?.text);
    };
    window.addEventListener(OVERTIME_FILL_EVENT, onFill as EventListener);
    // AI 填数时考勤页还没挂载的，先暂存在本地，挂载后补填一次
    try {
      const pending = localStorage.getItem(getUserScopedKey(OVERTIME_FILL_STORAGE_KEY));
      if (pending && pending.trim()) {
        localStorage.removeItem(getUserScopedKey(OVERTIME_FILL_STORAGE_KEY));
        applyFill(pending);
      }
    } catch {
      // 忽略存储异常
    }
    return () => window.removeEventListener(OVERTIME_FILL_EVENT, onFill as EventListener);
  }, [fillOvertimeText]);

  /** 加班批量识别（识别文本来自弹窗顶部共用输入框） */
  const handleOvertimeRecognize = useCallback(() => {
    const text = (recognizeInputRef.current?.value ?? recognizeText).trim();
    if (!text) {
      toast.error('请输入加班文本');
      return;
    }
    if (text !== recognizeText) setRecognizeText(text);

    // 排除已离职人员：按批量操作弹窗中选择的日期判断（文本中无日期时的兜底）
    const activeEmployees = employees.filter(
      (e) => isEmployeeActiveOn(e, batchYear, batchMonth, batchDay),
    );

    const result = parseOvertimeText(text, activeEmployees);
    // 若文本中未识别到日期，使用批量操作弹窗中选择的日期作为默认
    if (!result.date) {
      result.date = `${batchYear}-${String(batchMonth).padStart(2, '0')}-${String(batchDay).padStart(2, '0')}`;
    }

    // 若文本中识别到日期与批量日期不同，按文本日期再次过滤已离职人员
    const [ry, rm, rd] = result.date.split('-').map((n) => parseInt(n, 10));
    const sameDate = ry === batchYear && rm === batchMonth && rd === batchDay;
    let finalResult = result;
    if (!sameDate) {
      const refiltered = employees.filter((e) => isEmployeeActiveOn(e, ry, rm, rd));
      // 重新解析一次以确保按文本日期过滤
      finalResult = parseOvertimeText(text, refiltered);
      finalResult.date = result.date;
    }

    setParsedOvertimeResult(finalResult);
    if (finalResult.unrecognized.length > 0) {
      pushAnomalies('overtime_recognize', finalResult.unrecognized, {
        date: finalResult.date,
        detail: `加班识别（${finalResult.date}）：系统未找到同名人员或人员已离职，加班时长未写入。`,
      });
    }

    if (finalResult.records.length === 0) {
      toast.error('未识别到任何有效的加班记录');
      return;
    }

    toast.success(`识别到 ${finalResult.records.length} 人加班，未识别 ${finalResult.unrecognized.length} 人`);
  }, [recognizeText, employees, batchYear, batchMonth, batchDay, pushAnomalies]);

  /** 加班批量确认录入 */
  const handleOvertimeCommit = useCallback(() => {
    if (!parsedOvertimeResult) return;

    const { date, records } = parsedOvertimeResult;

    setAttendanceRecords((prev) => {
      const updated = [...prev];
      for (const rec of records) {
        const idx = updated.findIndex((r) => r.employeeId === rec.employeeId && r.date === date);
        if (idx >= 0) {
          // 更新加班时长，保留原有状态；若无状态默认为出勤
          updated[idx] = {
            ...updated[idx],
            overtimeHours: rec.hours,
            status: updated[idx].status === 'absent' ? 'full' : updated[idx].status,
          };
        } else {
          // 无考勤记录时，新增为出勤+加班
          updated.push({ employeeId: rec.employeeId, date, status: 'full', overtimeHours: rec.hours });
        }
      }
      return updated;
    });

    setSmartDialogOpen(false);
    setParsedOvertimeResult(null);
    toast.success(`已成功录入 ${records.length} 人的加班数据`);
  }, [parsedOvertimeResult, setAttendanceRecords]);

  // ============== 智能识别弹窗：人员整月加班批量识别（2026-11-05） ==============

  /**
   * 识别整月加班文本（识别文本来自弹窗顶部共用输入框）
   *
   * 模板：姓名 / 月份 / 1号加班*小时 … 31号加班*小时
   * 其余文字（如「停产休息」）→ 无加班；未写月份的按弹窗所选年月。
   */
  const handleMonthlyOvertimeRecognize = useCallback(() => {
    const text = (recognizeInputRef.current?.value ?? recognizeText).trim();
    if (!text) {
      toast.error('请粘贴整月加班文本');
      return;
    }
    if (text !== recognizeText) setRecognizeText(text);

    const parsed = parseMonthlyOvertimeText(text, {
      defaultYear: batchYear,
      defaultMonth: batchMonth,
    });

    const unmatchedNames: string[] = [];
    const persons = parsed.persons.map((p) => {
      // 用全部人员匹配（含已离职）：整月数据可能覆盖离职当月的出勤
      const hit = matchEmployeeByName(employees, p.name);
      if (!hit) unmatchedNames.push(p.name);
      return {
        ...p,
        employeeId: hit?.id,
        employeeName: hit?.name,
        matched: !!hit,
      };
    });

    const result: IMonthlyOvertimeParseResult = { ...parsed, persons };
    setMonthlyOvertimeResult(result);

    if (unmatchedNames.length > 0) {
      pushAnomalies('overtime_recognize', unmatchedNames, {
        date: result.months.join('、') || `${batchYear}-${String(batchMonth).padStart(2, '0')}`,
        detail: `整月加班识别（${result.months.join('、') || `${batchYear}年${batchMonth}月`}）：系统未找到同名人员，加班时长未写入。`,
      });
    }

    if (persons.length === 0) {
      toast.error('未识别到任何人员，请检查文本格式（姓名 → 月份 → 1号加班X小时）');
      return;
    }

    const matched = persons.filter((p) => p.matched);
    const dayCount = matched.reduce((sum, p) => sum + p.days.filter((d) => d.hours > 0).length, 0);
    if (matched.length === 0) {
      toast.error(`识别到 ${persons.length} 个姓名，但系统中均无匹配人员`);
      return;
    }
    toast.success(`识别到 ${matched.length} 人 / ${dayCount} 个加班日，未匹配 ${unmatchedNames.length} 人`);
  }, [recognizeText, batchYear, batchMonth, employees, pushAnomalies]);

  /** 整月加班确认录入（只写有加班的天；明确「无加班」的天会清除既有加班小时） */
  const handleMonthlyOvertimeCommit = useCallback(() => {
    if (!monthlyOvertimeResult) return;

    const pad2 = (n: number) => String(n).padStart(2, '0');
    const next = [...attendanceRecords];
    const index = new Map<string, number>();
    next.forEach((r, i) => index.set(`${r.employeeId}|${r.date}`, i));

    let written = 0;
    let cleared = 0;
    let skippedInactive = 0;
    let skippedUnknown = 0;

    for (const p of monthlyOvertimeResult.persons) {
      if (!p.employeeId) continue;
      const emp = employees.find((e) => e.id === p.employeeId);
      for (const d of p.days) {
        // 文本未给出任何信息（如「5号」后面空白）→ 不动既有数据
        if (!d.explicit) {
          skippedUnknown += 1;
          continue;
        }
        const date = `${p.year}-${pad2(p.month)}-${pad2(d.day)}`;
        const key = `${p.employeeId}|${date}`;
        const idx = index.get(key);

        if (d.hours > 0) {
          // 离职后 / 入职前的日期不写入
          if (emp && !isEmployeeActiveOn(emp, p.year, p.month, d.day)) {
            skippedInactive += 1;
            continue;
          }
          if (idx !== undefined) {
            next[idx] = {
              ...next[idx],
              overtimeHours: d.hours,
              status: next[idx].status === 'absent' ? 'full' : next[idx].status,
            };
          } else {
            index.set(key, next.length);
            next.push({ employeeId: p.employeeId, date, status: 'full', overtimeHours: d.hours });
          }
          written += 1;
        } else if (idx !== undefined && (next[idx].overtimeHours || 0) > 0) {
          // 明确「停产休息 / 0小时」→ 清除该日既有加班，状态不动
          next[idx] = { ...next[idx], overtimeHours: 0 };
          cleared += 1;
        }
      }
    }

    setAttendanceRecords(next);
    setSmartDialogOpen(false);
    setMonthlyOvertimeResult(null);

    const extra: string[] = [];
    if (cleared > 0) extra.push(`清除加班 ${cleared} 天`);
    if (skippedInactive > 0) extra.push(`跳过非在职 ${skippedInactive} 天`);
    toast.success(`整月加班录入完成：写入 ${written} 天${extra.length ? `，${extra.join('，')}` : ''}`);
  }, [monthlyOvertimeResult, attendanceRecords, employees, setAttendanceRecords]);

  /** 异常处理（打开异常弹窗）：点击按钮只打开弹窗，不消除任何记录。 */
  const handleResolveExceptions = useCallback(() => {
    setAnomalyDialogOpen(true);
  }, []);

  /** Alt+滚轮水平平移 */
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handler = (e: WheelEvent) => {
      if (e.altKey) {
        e.preventDefault();
        container.scrollLeft -= e.deltaY;
      }
    };
    container.addEventListener('wheel', handler, { passive: false });
    return () => container.removeEventListener('wheel', handler);
  }, []);

  /**
   * 监听滚动，更新固定列阴影（2026-12-17：rAF 节流 + 只在跨阈值时 setState）
   *
   * 旧实现每个 scroll 事件都 `setScrollLeft(container.scrollLeft)`：横向滚动时
   * 每一帧多次 setState → 整页重渲染（表壳 + 142 个表头单元格 + 全部行容器）。
   * 现在按帧合并，并且只把「是否已偏离左边界」这个布尔量写进 state，
   * 滚动过程中最多触发 2 次渲染（进入/离开阴影区）。
   */
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let raf = 0;
    const handler = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const next = container.scrollLeft > 2;
        setShowShadow((prev) => (prev === next ? prev : next));
      });
    };
    container.addEventListener('scroll', handler, { passive: true });
    return () => {
      container.removeEventListener('scroll', handler);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  /** 点击外部关闭部门下拉面板 */
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (deptDropdownRef.current && !deptDropdownRef.current.contains(e.target as Node)) {
        setDeptDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  /**
   * 分批可见行数：首帧 30 行，空闲时逐批 +30 追加至全量（大表一次性 mount 2 万 DOM 的卡顿治理）
   *
   * 2026-11-05：任一模态弹窗打开时暂停追加。
   * 之前弹窗打开瞬间，后台 idle 回调仍在按批挂载表格行（每批 ≈2000 个 DOM 节点），
   * 主线程被长任务占满 → 弹窗虽然弹出来，但光标要等 3-5 秒才进得去、键盘输入无响应。
   */
  // 2026-11-06：Keep-Alive 之后考勤页在后台也常驻。页面被隐藏时同样要暂停追加，
  // 否则用户切到别的页面后，这里仍在后台按批挂载几千个 DOM 节点（主线程被占，
  // 别的页面按钮/弹窗就会「按下没反应」几秒）。
  const pageActive = usePageActive();
  const chunkPaused =
    !pageActive ||
    smartDialogOpen || editDialogOpen || importModeDialogOpen || anomalyDialogOpen;

  /**
   * 滚动驱动加载（2026-11-06）：常驻行数上限
   *
   * 之前是「空闲时一路追加到全量」：300 人 × 68 列 ≈ 2 万个单元格常驻，
   * 叠加 Keep-Alive 的多页缓存后 body 内约 4 万个节点 —— 打开弹窗时 Radix 要遍历
   * 全部节点做 aria-hidden、浏览器也要重排，实测点「批量操作」到能输入要 1.7s，
   * 用户端（低配机 / 更多页缓存）会到 3 秒以上。
   *
   * 现在只挂「首屏 + 一屏余量」（60 行），用户滚到距底部 240px 时再追加 60 行。
   * 常驻 DOM 从 ~2 万降到 ~4 千，弹窗与输入延迟随之下降；滚动体验与之前一致。
   */
  const [rowCap, setRowCap] = useState(60);
  useEffect(() => {
    // 换月 / 筛选 / 搜索导致行数变化 → 回到 60 行
    setRowCap(60);
  }, [filteredEmployees.length]);
  const visibleCount = useChunkedVisibleCount(filteredEmployees.length, 20, 20, chunkPaused, rowCap);

  /**
   * 模块级「刷新」：按**当前已录入的考勤记录**重算派生结果。
   *
   * 只做三件事，全部是内存内的派生缓存，不写任何数据：
   *   1. 清空员工级派生缓存（日期 Map / 出勤汇总）→ 下一帧按记录重建；
   *   2. 常驻行数回到首屏 60 行（等同于重新进入本页的表格状态）；
   *   3. tick +1 让派生缓存 useMemo 重新执行。
   * 不调用 setAttendanceRecords，不触发 markDataChanged / 自动上传 / IndexedDB 写入，
   * 因此刷新前后 attendance_records 逐字段一致。
   */
  const handleModuleRefresh = useCallback(() => {
    const cache = derivedCacheRef.current;
    cache.rows.clear();
    cache.recordMap.clear();
    cache.summaries.clear();
    setRowCap(60);
    setRefreshTick((v) => v + 1);
  }, []);

  /** 表格滚动到接近底部时追加 60 行 */
  const handleTableScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      if (el.scrollTop + el.clientHeight < el.scrollHeight - 240) return;
      setRowCap((v) => (v >= filteredEmployees.length ? v : Math.min(v + 60, filteredEmployees.length)));
    },
    [filteredEmployees.length],
  );

  /**
   * 无记录格事件委托（表级 mousedown）：
   * 行内不再为每个无记录格创建 onClick 闭包，改为 AttendanceRow 在格子上打
   * data-att-empty-cell / data-employee-id / data-date 标记，在此统一派发点击语义
   * （点击 = 置为出勤，与原行内 onClick 行为一致）。
   */
  const handleTableMouseDown = useCallback((e: React.MouseEvent<HTMLTableElement>) => {
    if (e.button !== 0) return; // 仅左键触发（与原 onClick 行为一致，排除右键/中键）
    const target = (e.target as HTMLElement).closest?.('[data-att-empty-cell]');
    if (!(target instanceof HTMLElement)) return;
    const employeeId = target.getAttribute('data-employee-id');
    const date = target.getAttribute('data-date');
    if (employeeId && date) handleStatusChange(employeeId, date, 'full');
  }, [handleStatusChange]);

  /** 无记录格键盘委托（Enter/Space = 置为出勤，与原行内 onKeyDown 行为一致） */
  const handleTableKeyDown = useCallback((e: React.KeyboardEvent<HTMLTableElement>) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const target = (e.target as HTMLElement).closest?.('[data-att-empty-cell]');
    if (!(target instanceof HTMLElement)) return;
    e.preventDefault();
    const employeeId = target.getAttribute('data-employee-id');
    const date = target.getAttribute('data-date');
    if (employeeId && date) handleStatusChange(employeeId, date, 'full');
  }, [handleStatusChange]);

  /**
   * 行渲染器：委托给 memo 化的 AttendanceRow。
   * props 均为稳定引用（emp/rowMap/summary 来自 useMemo、handlers 来自 useCallback），
   * 分批追加行或父级无关重渲染时，已挂载行由 memo 跳过。
   */
  const renderRowCells = useCallback((idx: number) => {
    const emp = filteredEmployees[idx];
    if (!emp) return null;
    return (
      <AttendanceRow
        emp={emp}
        rowIndex={idx}
        rowMap={recordMap.get(emp.id)}
        summary={employeeSummaries.get(emp.id)}
        monthDayMeta={monthDayMeta}
        isResigned={isEmployeeResigned(emp)}
        showShadow={showShadow}
        onNameClick={handleNameClick}
        onStatusChange={handleStatusChange}
        onStatusClear={handleStatusClear}
        onOvertimeCommit={handleOvertimeChange}
      />
    );
  }, [filteredEmployees, recordMap, employeeSummaries, monthDayMeta, showShadow, handleNameClick, handleStatusChange, handleStatusClear, handleOvertimeChange]);

  /**
   * 表壳 props 固化（2026-12-17）
   *
   * 这些值原先写成内联数组 / 内联 JSX，导致 ExcelStyleTable（memo）每次父渲染都失效，
   * 岗位搜索打一个字就要重建 142 个表头单元格 + 全部行容器。提到 useMemo 后，
   * 与本页交互无关的渲染（下拉开关、搜索输入、弹窗状态等）不会再碰表格。
   */
  const tableColumnWidths = useMemo(
    () => [
      ...FIXED_COLS.map((c) => c.width),
      ...monthDays.flatMap(() => [46, 34]),
      ...SUMMARY_COLS.map((c) => c.width),
    ],
    [monthDays],
  );

  const getTableRowKey = useCallback(
    (i: number) => filteredEmployees[i]?.id ?? i,
    [filteredEmployees],
  );

  const getTableRowClassName = useCallback(
    (i: number) => (isEmployeeResigned(filteredEmployees[i]) ? 'bg-destructive/5' : ''),
    [filteredEmployees],
  );

  /** 双行日期表头：只随月份（monthDayMeta）变化 */
  const tableHeaderRows = useMemo(() => (
    <>
      {/* 第一行表头：日期 + 出勤/加班标注 */}
      <tr className="bg-muted">
        {/* 行号列占位：表体每行以行号单元格开头，表头必须补一个占位单元格，
            否则 HTML 表格列网格会把所有表头左移一列（姓名列显示序号等错乱） */}
        <th
          className="border-b border-r border-border"
          rowSpan={2}
          style={{
            width: ROW_NUM_WIDTH,
            minWidth: ROW_NUM_WIDTH,
            position: 'sticky',
            left: 0,
            zIndex: 40,
            backgroundColor: 'white',
          }}
        />
        {FIXED_COLS.map((col, idx) => (
          <th
            key={`fix-${col.key}`}
            className="border-b border-r border-border px-1.5 py-1 text-left text-2xs font-medium text-muted-foreground whitespace-nowrap"
            style={{
              position: 'sticky',
              left: ROW_NUM_WIDTH + STICKY_LEFTS[idx],
              zIndex: 30,
              width: col.width,
              minWidth: col.width,
              backgroundColor: 'white',
            }}
            rowSpan={2}
          >
            {col.label}
          </th>
        ))}
        {monthDayMeta.map((meta) => (
          <th
            key={`date-${meta.day}`}
            className={`border-b border-r border-border px-0 py-0.5 text-center text-2xs font-medium w-[80px] min-w-[80px] ${
              meta.isWeekend ? 'text-destructive' : 'text-muted-foreground'
            }`}
            colSpan={2}
            title={meta.day}
          >
            <span className="block leading-none">{meta.dayNum}</span>
            <span className="block leading-none text-2xs text-muted-foreground/60">
              {meta.weekLabel}
            </span>
          </th>
        ))}
        {SUMMARY_COLS.map((col) => (
          <th
            key={`sum-${col.key}`}
            className="border-b border-r border-border px-1.5 py-1 text-center text-2xs font-medium text-muted-foreground whitespace-nowrap"
            style={{ width: col.width, minWidth: col.width }}
            rowSpan={2}
          >
            {col.label}
          </th>
        ))}
      </tr>
      {/* 第二行表头：出勤/加班子标题 */}
      <tr className="bg-muted">
        {monthDayMeta.map((meta) => (
          <React.Fragment key={`sub-${meta.day}`}>
            <th className="border-b border-r border-border px-0 py-0.5 text-center text-2xs font-medium text-muted-foreground w-[46px] min-w-[46px]">
              出勤
            </th>
            <th className="border-b border-r border-border px-0 py-0.5 text-center text-2xs font-medium text-muted-foreground w-[34px] min-w-[34px]">
              加班
            </th>
          </React.Fragment>
        ))}
      </tr>
    </>
  ), [monthDayMeta]);

  /** 合计页脚：只随合计值 / 月份 / 行数 / 阴影状态变化 */
  const tableFooter = useMemo(() => (
    <tr className="bg-muted/70 font-medium">
      {/* 行号列占位（与表体行号列对齐） */}
      <td
        className="border-b border-r border-border bg-muted/70"
        style={{ width: ROW_NUM_WIDTH, minWidth: ROW_NUM_WIDTH, position: 'sticky', left: 0, zIndex: 10 }}
      />
      <td
        className="border-b border-r-2 border-border px-1.5 py-1.5 text-2xs"
        colSpan={FIXED_COLS.length}
        style={{
          position: 'sticky',
          left: ROW_NUM_WIDTH,
          zIndex: 10,
          backgroundColor: 'white',
          boxShadow: showShadow ? '2px 0 6px rgba(0,0,0,0.12)' : undefined,
        }}
      >
        <span className="flex items-center gap-1">
          <Clock className="size-3" />
          合计
        </span>
      </td>
      {monthDays.map((day) => (
        <td key={`total-${day}`} className="border-b border-r border-border px-0 py-1 text-center" colSpan={2} style={{ minWidth: 62 }} />
      ))}
      {SUMMARY_COLS.map((col) => (
        <td key={`total-${col.key}`} className="border-b border-r border-border px-1.5 py-1.5 text-center text-2xs" style={{ width: col.width, minWidth: col.width }}>
          {(totalSummary as any)[col.key] || 0}
        </td>
      ))}
    </tr>
  ), [monthDays, totalSummary, showShadow]);


  // B2：考勤数据加载门闩——IndexedDB（SSOT）异步加载完成前进入加载态，
  // 禁止任何编辑入口，消除"先编辑 → IDB 数据到达后覆盖 state"的丢失窗口。
  if (!attendanceReady) {
    return (
      <div className="flex flex-col h-full gap-3 p-4 overflow-hidden">
        <div className="flex items-center justify-between shrink-0">
          <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <CalendarDays className="size-5 text-primary" />
            智能考勤
            <span className="text-sm font-normal text-muted-foreground">{deptLabel}</span>
          </h2>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-muted-foreground">
          <Loader2 className="size-6 animate-spin text-primary" />
          <span className="text-sm">考勤数据加载中，请稍候…</span>
          <span className="text-xs text-muted-foreground/70">加载完成前暂不可编辑，防止数据被覆盖</span>
        </div>
      </div>
    );
  }

  /**
   * 共用文本框的占位提示：随分区切换而变，但**已输入的内容不会丢**
   * （非受控 textarea 切分区时只改 placeholder 属性，DOM 里的 value 原样保留）
   */
  const smartPlaceholder = smartTab === 'overtime'
    ? `请粘贴加班文本，系统自动识别姓名和加班小时数：\n${deptShort}${deptKey === 'bsm' ? '-采收1组' : '三阶段'}出勤：加班人员，2026.8.1\n班长：赵琴2小时\n1小时人员，杨文均，张世文，粟毅.杨秀珍，朱小敏，汤花，石燕，费小林，陈昌练，陈伦平，宋远舟，陶天会，李安香。\n\n解析规则：\n· "赵琴2小时" → 赵琴加班2小时\n· "1小时人员，杨文均，张世文..." → 该行所有人加班1小时`
    : smartTab === 'monthly'
      ? `请按模板粘贴整月加班文本，系统自动识别姓名、月份和每天的加班小时：\n姓名\n2026年11月\n1号加班2小时\n2号加班0小时\n3号 停产休息\n……\n31号加班1.5小时\n\n（粘完一个人后换行，接着写下一个人的姓名 → 月份 → 每天加班）\n\n解析规则：\n· N号后面的数字+小时 → 该日加班时长（支持 2小时 / 2.5小时 / 两个半小时）\n· 停产休息 / 休息 / 无加班 / 0小时 → 该日无加班（会清除该日已录入的加班）\n· N号后面为空 → 保留原记录不动`
      : `请粘贴考勤文本，支持多种格式：\n2026年8月1日（或 2026/8/1、8月1日）\n${deptShort}${deptKey === 'bsm' ? '-采收1组' : '一阶段'}今日出勤\n配料工：庞碧生 任正红、王五\n叉车工 孙文亮.方勇\n休假 马小艳、汪海华\n应到20实到18人\n\n支持分隔符：、，,；;空格.：:\n支持职位前缀：配料工：姓名 / 配料工 姓名`;

  return (
    <div className="flex flex-col h-full gap-3 p-4 overflow-hidden">
      {/* 页头：渐变标题条 + 白底操作条（负边距让页头贴边全宽） */}
      <PageHeader
        className="-mx-4 -mt-4"
        title="智能考勤"
        deptLabel={deptLabel}
        subtitle="按月录入每日出勤与加班，支持文字识别、Excel 导入导出与出勤核对表"
        icon={<CalendarDays className="size-5" />}
        tone="brand"
        refresh={<ModuleRefreshButton moduleLabel="智能考勤" onRefresh={handleModuleRefresh} />}
        primary={(
          <>
            <button
              onClick={() => { setEditingEmployee(null); setEditDialogOpen(true); }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
              title="新增人员信息"
            >
              <UserPlus className="size-3.5" />
              新增人员
            </button>
            <button
              onClick={handleSave}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              <Save className="size-3.5" />
              保存
            </button>
          </>
        )}
        secondary={(
          <>
            <button
              onClick={() => setSmartDialogOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
              title="智能识别：文字识别（含钉钉出勤）/ 批量设置考勤状态 / 加班批量识别 / 人员整月加班批量识别，合并在一个弹窗，顶部文本共用"
            >
              <TextSelect className="size-3.5" />
              智能识别
            </button>
          </>
        )}
        more={(
          <PageHeaderMoreMenu
            items={[
              {
                key: 'export-resigned',
                label: '导出离职人员考勤',
                icon: <UserMinus className="size-3.5" />,
                onSelect: handleExportResignedAttendance,
              },
              {
                key: 'import-excel',
                label: '导入 Excel',
                icon: <Upload className="size-3.5" />,
                onSelect: () => fileInputRef.current?.click(),
              },
              {
                key: 'export-excel',
                label: '导出 Excel',
                icon: <Download className="size-3.5" />,
                onSelect: handleExportExcel,
              },
              {
                key: 'export-attendance-check',
                label: '出勤核对表',
                icon: <FileSpreadsheet className="size-3.5" />,
                onSelect: handleExportAttendanceCheck,
                dividerBefore: true,
              },
              {
                key: 'export-overtime-check',
                label: '加班核对表',
                icon: <Clock className="size-3.5" />,
                onSelect: handleExportOvertimeCheck,
              },
            ]}
          />
        )}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={handleImportFile}
      />
      <div className="flex flex-col gap-3 shrink-0">

        <div className="flex flex-wrap items-center gap-3">
          {/* 姓名搜索（统一放在左侧） */}
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
            <input
              type="text"
              value={nameSearchInput}
              onChange={(e) => setNameSearchInput(e.target.value)}
              placeholder="搜索姓名（可多人，逗号/空格分隔）"
              className="pl-7 pr-6 h-8 w-[260px] text-xs border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
            {nameSearchInput && (
              <button
                onClick={handleClearNameSearch}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs"
              >
                  ✕
                </button>
              )}
            </div>

          {/* 部门多选筛选 */}
          <div className="flex items-center gap-1.5" ref={deptDropdownRef}>
            <Building2 className="size-3.5 text-muted-foreground" />
            <div className="relative">
              {/* 触发按钮 */}
              <button
                onClick={() => setDeptDropdownOpen((v) => !v)}
                className="flex items-center gap-1.5 px-3 h-8 text-xs border rounded-md bg-background hover:bg-accent transition-colors min-w-[120px]"
              >
                <span className="text-muted-foreground">
                  {selectedDepartments.length === 0
                    ? '全部部门'
                    : `已选 ${selectedDepartments.length} 个部门`}
                </span>
                <ChevronDown className={`size-3 transition-transform ${deptDropdownOpen ? 'rotate-180' : ''}`} />
              </button>

              {/* 下拉面板 */}
              {deptDropdownOpen && (
                <div className="absolute top-full left-0 mt-1 z-50 w-48 bg-card border rounded-md shadow-lg py-2">
                  <div className="px-3 py-1.5 border-b border-border">
                    <button
                      onClick={() => setSelectedDepartments([])}
                      className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                    >
                      全部部门
                    </button>
                  </div>
                  <div className="max-h-48 overflow-y-auto py-1">
                    {departments.map((dept) => (
                      <label
                        key={dept}
                        className="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-accent transition-colors"
                      >
                        <Checkbox
                          checked={selectedDepartments.includes(dept)}
                          onCheckedChange={(checked) => {
                            setSelectedDepartments((prev) =>
                              checked
                                ? [...prev, dept]
                                : prev.filter((d) => d !== dept)
                            );
                          }}
                        />
                        <span className="text-xs">{dept}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* 已选部门标签 */}
            {selectedDepartments.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                {selectedDepartments.map((dept) => (
                  <span
                    key={dept}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-2xs font-medium bg-primary/10 text-primary border border-primary/20"
                  >
                    {dept}
                    <button
                      onClick={() => setSelectedDepartments((prev) => prev.filter((d) => d !== dept))}
                      className="hover:text-destructive transition-colors"
                      title="移除"
                    >
                      <X className="size-2.5" />
                    </button>
                  </span>
                ))}
                <button
                  onClick={() => setSelectedDepartments([])}
                  className="text-2xs text-muted-foreground hover:text-foreground transition-colors ml-1"
                >
                  清空
                </button>
              </div>
            )}
          </div>

          {/* 岗位多选筛选 */}
          <div className="flex items-center gap-1.5" ref={posDropdownRef}>
            <Briefcase className="size-3.5 text-muted-foreground" />
            <div className="relative">
              <button
                onClick={() => { setPosDropdownOpen((v) => !v); setPosSearch(''); setSupDropdownOpen(false); setDeptDropdownOpen(false); }}
                className="flex items-center gap-1.5 px-3 h-8 text-xs border rounded-md bg-background hover:bg-accent transition-colors min-w-[120px]"
              >
                <span className="text-muted-foreground">
                  {selectedPositions.length === 0
                    ? '全部岗位'
                    : `已选 ${selectedPositions.length} 个岗位`}
                </span>
                <ChevronDown className={`size-3 transition-transform ${posDropdownOpen ? 'rotate-180' : ''}`} />
              </button>
              {posDropdownOpen && (
                <div className="absolute top-full left-0 mt-1 z-50 w-56 bg-card border rounded-md shadow-lg py-2">
                  {/* 岗位名称搜索（2026-10-07 需求 2.2） */}
                  <div className="px-3 pb-1.5 border-b border-border space-y-1.5">
                    <div className="relative">
                      <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3 text-muted-foreground pointer-events-none" />
                      <input
                        type="text"
                        value={posSearch}
                        onChange={(e) => setPosSearch(e.target.value)}
                        placeholder="搜索岗位名称"
                        className="h-7 w-full pl-6 pr-6 rounded-md border border-border bg-background text-2xs placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary"
                        autoFocus
                      />
                      {posSearch && (
                        <button
                          onClick={() => setPosSearch('')}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                          title="清除"
                        >
                          <X className="size-3" />
                        </button>
                      )}
                    </div>
                    <button
                      onClick={() => setSelectedPositions([])}
                      className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                    >
                      全部岗位
                    </button>
                  </div>
                  <div className="max-h-48 overflow-y-auto py-1">
                    {filteredPositions.length === 0 ? (
                      <div className="px-3 py-2 text-2xs text-muted-foreground">未匹配到岗位</div>
                    ) : (
                      filteredPositions.map((pos) => (
                        <label
                          key={pos}
                          className="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-accent transition-colors"
                        >
                          <Checkbox
                            checked={selectedPositions.includes(pos)}
                            onCheckedChange={(checked) => {
                              setSelectedPositions((prev) =>
                                checked
                                  ? [...prev, pos]
                                  : prev.filter((p) => p !== pos)
                              );
                            }}
                          />
                          <span className="text-xs">{pos}</span>
                        </label>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
            {selectedPositions.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                {selectedPositions.map((pos) => (
                  <span
                    key={pos}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-2xs font-medium bg-success/10 text-success border border-success/25"
                  >
                    {pos}
                    <button
                      onClick={() => setSelectedPositions((prev) => prev.filter((p) => p !== pos))}
                      className="hover:text-destructive transition-colors"
                      title="移除"
                    >
                      <X className="size-2.5" />
                    </button>
                  </span>
                ))}
                <button
                  onClick={() => setSelectedPositions([])}
                  className="text-2xs text-muted-foreground hover:text-foreground transition-colors ml-1"
                >
                  清空
                </button>
              </div>
            )}
          </div>

          {/* 班长/直属主管多选筛选 */}
          <div className="flex items-center gap-1.5" ref={supDropdownRef}>
            <UserCog className="size-3.5 text-muted-foreground" />
            <div className="relative">
              <button
                onClick={() => { setSupDropdownOpen((v) => !v); setDeptDropdownOpen(false); setPosDropdownOpen(false); }}
                className="flex items-center gap-1.5 px-3 h-8 text-xs border rounded-md bg-background hover:bg-accent transition-colors min-w-[120px]"
              >
                <span className="text-muted-foreground">
                  {selectedSupervisors.length === 0
                    ? '全部班长'
                    : `已选 ${selectedSupervisors.length} 位班长`}
                </span>
                <ChevronDown className={`size-3 transition-transform ${supDropdownOpen ? 'rotate-180' : ''}`} />
              </button>
              {supDropdownOpen && (
                <div className="absolute top-full left-0 mt-1 z-50 w-52 bg-card border rounded-md shadow-lg py-2">
                  <div className="px-3 py-1.5 border-b border-border">
                    <button
                      onClick={() => setSelectedSupervisors([])}
                      className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                    >
                      全部班长
                    </button>
                  </div>
                  <div className="max-h-48 overflow-y-auto py-1">
                    {supervisors.map((sup) => (
                      <label
                        key={sup}
                        className="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-accent transition-colors"
                      >
                        <Checkbox
                          checked={selectedSupervisors.includes(sup)}
                          onCheckedChange={(checked) => {
                            setSelectedSupervisors((prev) =>
                              checked
                                ? [...prev, sup]
                                : prev.filter((s) => s !== sup)
                            );
                          }}
                        />
                        <span className="text-xs">{sup}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {selectedSupervisors.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                {selectedSupervisors.map((sup) => (
                  <span
                    key={sup}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-2xs font-medium bg-warning/10 text-warning border border-warning/25"
                  >
                    {sup}
                    <button
                      onClick={() => setSelectedSupervisors((prev) => prev.filter((s) => s !== sup))}
                      className="hover:text-destructive transition-colors"
                      title="移除"
                    >
                      <X className="size-2.5" />
                    </button>
                  </span>
                ))}
                <button
                  onClick={() => setSelectedSupervisors([])}
                  className="text-2xs text-muted-foreground hover:text-foreground transition-colors ml-1"
                >
                  清空
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
              <SelectTrigger className="w-[90px] h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {YEAR_OPTIONS.map((y) => (
                  <SelectItem key={y} value={String(y)}>{y}年</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
              <SelectTrigger className="w-[80px] h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MONTH_OPTIONS.map((m) => (
                  <SelectItem key={m} value={String(m)}>{m}月</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {unrecognizedNames.length > 0 && (
            <button
              onClick={handleResolveExceptions}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-destructive/10 text-destructive border border-destructive/25 hover:bg-destructive/15 transition-colors"
            >
              <AlertCircle className="size-3.5" />
              异常处理 ({unrecognizedNames.length})
            </button>
          )}

          <div className="flex items-center gap-1.5 ml-auto flex-wrap">
            <span className="text-2xs text-muted-foreground mr-1">图例：</span>
            {Object.entries(ATTENDANCE_STATUS_CONFIG).map(([key, config]) => (
              <Badge
                key={key}
                variant="outline"
                className="text-2xs gap-0.5 px-1 py-0 h-5"
                style={{ borderColor: config.color, color: config.color, backgroundColor: config.bgColor }}
              >
                <span className="font-bold">{config.symbol}</span>
                {config.label}
              </Badge>
            ))}
            <Badge
              variant="outline"
              className="text-2xs gap-0.5 px-1 py-0 h-5"
              style={{ borderColor: '#94a3b8', color: '#94a3b8', backgroundColor: '#f8fafc' }}
            >
              <span className="font-bold">/</span>
              空白
            </Badge>
            <span className="text-2xs text-muted-foreground ml-2">点击切换状态 · Backspace清空 · Alt+滚轮平移</span>
          </div>
        </div>
      </div>

      {/* 所选月份无记录提示：避免"整月 ○ = 看起来没数据"的误判（下载数据后常见） */}
      {!hasRecordsInSelectedMonth && latestRecordMonth && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-md border border-warning/25 bg-warning/10 text-warning text-xs shrink-0">
          <AlertCircle className="size-3.5 shrink-0" />
          <span>
            {year}年{month}月 暂无考勤记录，当前人员最近有记录的月份为{' '}
            <span className="font-semibold">{latestRecordMonth.year}年{latestRecordMonth.month}月</span>
            ，空单元格显示的 / 仅代表"无记录"。
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-6 px-2 text-2xs ml-auto shrink-0"
            onClick={() => { setYear(latestRecordMonth.year); setMonth(latestRecordMonth.month); }}
          >
            查看 {latestRecordMonth.year}年{latestRecordMonth.month}月
          </Button>
        </div>
      )}

      {/* 主体表格（F3：Excel 风格网格——列标/行号/网格线；单元格内容与交互保持原实现） */}
      <div className="flex-1 border rounded-md overflow-hidden flex flex-col">
        <div ref={containerRef} className="overflow-auto flex-1" onScroll={handleTableScroll}>
          <ExcelStyleTable
            columnCount={FIXED_COLS.length + monthDays.length * 2 + SUMMARY_COLS.length}
            columnWidths={tableColumnWidths}
            rowCount={visibleCount}
            getRowKey={getTableRowKey}
            getRowClassName={getTableRowClassName}
            onCellMouseDown={handleTableMouseDown}
            onTableKeyDown={handleTableKeyDown}
            emptyText={EMPTY_TABLE_TEXT}
            headerRows={tableHeaderRows}
            headerTheadClassName="sticky z-20"
            headerTheadStyle={HEADER_THEAD_STYLE}
            renderRowCells={renderRowCells}
            footer={filteredEmployees.length > 0 ? tableFooter : undefined}
          />
        </div>
      </div>

      {/* 导入模式选择弹窗 */}
      <Dialog open={importModeDialogOpen} onOpenChange={setImportModeDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>导入考勤数据</DialogTitle>
            <DialogDescription>
              已解析到 {pendingImportRecords.length} 条考勤记录，请选择导入方式：
            </DialogDescription>
          </DialogHeader>
          {/* F4：导入差异预览（新增/覆盖/未匹配计数），确认后再写入 */}
          <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/40 rounded-md px-3 py-2">
            <span>差异预览：</span>
            <span className="text-success">新增 {importDiffStats.add} 条</span>
            <span className="text-warning">覆盖 {importDiffStats.overwrite} 条</span>
            {unrecognizedNames.length > 0 && (
              <span className="text-destructive">未匹配 {unrecognizedNames.length} 人</span>
            )}
          </div>
          <div className="flex flex-col gap-3 py-2">
            <button
              onClick={handleImportOverwrite}
              className="flex items-center gap-3 p-4 rounded-md border-2 border-primary/30 bg-primary/5 hover:bg-primary/10 hover:border-primary/50 transition-colors text-left"
            >
              <RefreshCw className="size-5 text-primary shrink-0" />
              <div>
                <div className="text-sm font-semibold text-foreground">覆盖原有内容</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  仅覆盖导入文件包含的「日期+员工」记录（共 {importDiffStats.overwrite} 条），其余日期数据保持不变
                </div>
              </div>
            </button>
            <button
              onClick={handleImportAppend}
              className="flex items-center gap-3 p-4 rounded-md border-2 border-primary/30 bg-primary/5 hover:bg-primary/10 hover:border-primary/50 transition-colors text-left"
            >
              <UserPlus className="size-5 text-primary shrink-0" />
              <div>
                <div className="text-sm font-semibold text-foreground">直接添加人员</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  按「日期+员工」粒度合并：已有记录则更新，无则新增（{importDiffStats.total} 条）
                </div>
              </div>
            </button>
          </div>
          <DialogFooter>
            <button
              onClick={() => setImportModeDialogOpen(false)}
              className="px-4 py-1.5 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
            >
              取消
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 智能识别弹窗（2026-12-20 合并：原「文字识别」+「批量操作」两个弹窗合为一个，顶部文本框四分区共用） */}
      <Dialog
        open={smartDialogOpen}
        onOpenChange={(open) => {
          setSmartDialogOpen(open);
          // 关闭时清掉识别结果与「已录入」标记；文本保留，便于下次打开接着改
          if (!open) {
            setTextRecognizeCommitted(false);
            setParsedRecognizeResult(null);
            setParsedOvertimeResult(null);
            setMonthlyOvertimeResult(null);
            setBatchExecutedInfo(null);
            setDingtalkResult(null);
            setDingtalkSelected([]);
            setDingtalkError('');
            setDingtalkApplyUrls([]);
            // 日期回到系统当天
            const now = new Date();
            setBatchYear(now.getFullYear());
            setBatchMonth(now.getMonth() + 1);
            setBatchDay(now.getDate());
          }
        }}
      >
        <DialogContent
          className="max-w-[1000px] max-h-[88vh] overflow-y-auto"
          /**
           * 打开时把焦点交给当前分区的输入框（拿不到就交给弹窗容器本身）。
           *
           * 2026-11-06 修复 DevTools 警告：
           *   `Blocked aria-hidden on an element because its descendant retained focus`
           * 原来这里只做 preventDefault，焦点仍留在工具栏按钮上；Radix 紧接着对整个应用外壳
           * 加 aria-hidden（隐藏弹窗外内容），而该外壳里还留着焦点 → Chrome 直接拦截并报警。
           * 现在 preventDefault 的同时同步 focus 弹窗内元素，焦点先进入弹窗，
           * 既保留「打开即可输入」，也不再有 aria-hidden 冲突。
           */
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const el = smartTab === 'command' ? batchDeptRef.current : recognizeInputRef.current;
            if (el) {
              el.focus();
            } else {
              (e.target as HTMLElement | null)?.focus?.();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-lg flex items-center gap-2">
              <Zap className="size-5 text-warning" />
              智能识别与批量操作
            </DialogTitle>
            <DialogDescription className="text-sm">
              文字识别（含钉钉出勤）/ 批量设置考勤状态 / 加班批量识别 / 人员整月加班批量识别，四个分区共用一个文本框
            </DialogDescription>
          </DialogHeader>

          {/* 顶部：四个分区共用的识别文本框（切换分区不卸载，已输入内容不会丢） */}
          <div className="space-y-1.5 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-foreground">识别文本</span>
              <span className="text-2xs text-muted-foreground">
                四个分区共用这一个输入框；切换分区不会清空，各分区识别时读的都是这里的内容
              </span>
            </div>
            <textarea
              ref={recognizeInputRef}
              className="w-full h-40 px-4 py-3 text-sm border rounded-md bg-background resize-none focus:outline-none focus:ring-2 focus:ring-ring font-mono leading-relaxed"
              placeholder={smartPlaceholder}
              defaultValue={recognizeText}
            />
          </div>

          {/* 日期选择器：批量设置 / 加班 / 整月加班 三个分区共用；文字识别以文本里的日期为准 */}
          {smartTab !== 'text' && (
            <div className="flex items-center gap-2 py-2 border-b pb-3">
              <span className="text-sm font-medium text-foreground shrink-0">考勤日期：</span>
              <select
                value={batchYear}
                onChange={(e) => setBatchYear(Number(e.target.value))}
                className="h-8 px-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {[2024, 2025, 2026, 2027, 2028].map((y) => (
                  <option key={y} value={y}>{y}年</option>
                ))}
              </select>
              <select
                value={batchMonth}
                onChange={(e) => setBatchMonth(Number(e.target.value))}
                className="h-8 px-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>{m}月</option>
                ))}
              </select>
              <select
                value={batchDay}
                onChange={(e) => setBatchDay(Number(e.target.value))}
                className="h-8 px-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {Array.from({ length: new Date(batchYear, batchMonth, 0).getDate() }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>{d}日</option>
                ))}
              </select>
              <button
                onClick={() => {
                  const now = new Date();
                  setBatchYear(now.getFullYear());
                  setBatchMonth(now.getMonth() + 1);
                  setBatchDay(now.getDate());
                }}
                className="px-3 h-8 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
              >
                今天
              </button>
              <button
                onClick={() => {
                  const yesterday = new Date();
                  yesterday.setDate(yesterday.getDate() - 1);
                  setBatchYear(yesterday.getFullYear());
                  setBatchMonth(yesterday.getMonth() + 1);
                  setBatchDay(yesterday.getDate());
                }}
                className="px-3 h-8 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
              >
                昨天
              </button>
            </div>
          )}

          {/* 分区切换 */}
          <div className="flex flex-wrap gap-1 border-b">
            <button
              onClick={() => setSmartTab('text')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                smartTab === 'text'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              考勤文字识别
            </button>
            <button
              onClick={() => setSmartTab('command')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                smartTab === 'command'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
              title="按档案里的部门 + 所选日期 + 出勤状态批量设置，可只设置当日尚未考勤的人员"
            >
              批量设置考勤状态
            </button>
            <button
              onClick={() => setSmartTab('overtime')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                smartTab === 'overtime'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
              title="识别「N小时人员，姓名…」等加班文本并写入所选日期的加班"
            >
              加班批量识别
            </button>
            <button
              onClick={() => setSmartTab('monthly')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                smartTab === 'monthly'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
              title="按「姓名 / 月份 / 1号加班X小时 … 31号加班X小时」的模板，一次识别导入某人整月的加班"
            >
              人员整月加班批量识别
            </button>
          </div>

          {/* === 分区 1：考勤文字识别（原「文字识别」弹窗，含钉钉出勤数据） === */}
          {smartTab === 'text' && (
            <div className="space-y-4 py-2">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={handleTextRecognize}
                  className="px-5 py-2.5 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  识别文本
                </button>
                <button
                  onClick={() => {
                    setRecognizeText('');
                    if (recognizeInputRef.current) recognizeInputRef.current.value = '';
                    setParsedRecognizeResult(null);
                    setTextRecognizeCommitted(false);
                    setDingtalkResult(null);
                    setDingtalkSelected([]);
                    setDingtalkError('');
                    setDingtalkApplyUrls([]);
                  }}
                  className="px-5 py-2.5 text-sm font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                >
                  清空
                </button>
                <span className="text-2xs text-muted-foreground">
                  识别后点右下角「确认录入」才写入考勤表；未识别人员会记到「异常处理」
                </span>
              </div>

  {/* 2026-12-13 新增：获取钉钉出勤数据（取部门人员当天打卡，07:00-08:00 有打卡视为出勤） */}
              <div className="rounded-md border border-dashed p-3 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium flex items-center gap-1.5">
                    <CloudDownload className="size-4" /> 获取钉钉出勤数据
                  </span>
                  <input
                    type="date"
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    value={dingtalkDate}
                    onChange={(e) => setDingtalkDate(e.target.value)}
                    title="出勤日期"
                  />
                  {/* 2026-12-14 新增：打卡时间段（时/分），仅该时间段内打卡才判定出勤 */}
                  <span className="flex items-center gap-1 text-xs text-muted-foreground" title="打卡时间段（时/分）">
                    <Clock className="size-3.5" />
                    <input
                      type="time"
                      step={60}
                      className="h-8 w-[104px] rounded-md border border-input bg-background px-2 text-xs"
                      value={dingtalkPunchStart}
                      onChange={(e) => setDingtalkPunchStart(e.target.value)}
                      title="时间段开始（时:分）"
                    />
                    <span>–</span>
                    <input
                      type="time"
                      step={60}
                      className="h-8 w-[104px] rounded-md border border-input bg-background px-2 text-xs"
                      value={dingtalkPunchEnd}
                      onChange={(e) => setDingtalkPunchEnd(e.target.value)}
                      title="时间段结束（时:分）"
                    />
                  </span>
                  <input
                    className="h-8 w-44 rounded-md border border-input bg-background px-2 text-xs"
                    value={dingtalkDeptName}
                    onChange={(e) => setDingtalkDeptName(e.target.value)}
                    placeholder={`生产部-${deptLabel.replace('生产部', '')}`}
                    title="钉钉部门名称（含下级部门）"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setDingtalkDeptPickerOpen(true);
                      const api = (window as any).electronAPI?.dingtalk;
                      if (api?.listDepartments) {
                        api.listDepartments('1').then((res: any) => {
                          if (res?.success && res?.data) {
                            setDingtalkDeptTree(
                              res.data.map((d: any) => ({
                                id: String(d.id),
                                name: d.name,
                                parentId: String(d.parent_id ?? '1'),
                              })),
                            );
                          }
                        }).catch(() => {});
                      }
                    }}
                    className="gap-1.5 h-8"
                    title="从部门树中选择（含子部门）"
                  >
                    <Building2 className="size-3.5" />
                    选部门
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleFetchDingTalkAttendance}
                    disabled={dingtalkLoading}
                    className="gap-1.5 h-8"
                  >
                    {dingtalkLoading ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <CloudDownload className="size-3.5" />
                    )}
                    {dingtalkLoading ? '获取中…' : '获取出勤数据'}
                  </Button>
                  <span className="text-2xs text-muted-foreground">
                    取该部门（含下级部门）指定日期的钉钉打卡，
                    <span className="font-medium text-foreground">{dingtalkPunchStart}–{dingtalkPunchEnd}</span>
                    {' '}之间有打卡视为出勤
                  </span>
                </div>

                {dingtalkError && (
                  <div className="rounded-md bg-destructive/10 border border-destructive/25 p-2.5 text-2xs leading-relaxed text-destructive space-y-1.5">
                    <div>❌ {dingtalkError}</div>
                    {dingtalkApplyUrls.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-destructive">需在钉钉开发者后台为应用开通以下权限：</span>
                        {dingtalkApplyUrls.map((u, i) => (
                          <Button
                            key={u}
                            size="sm"
                            variant="outline"
                            className="h-7 text-2xs"
                            onClick={() => (window as any).electronAPI?.shell?.openExternal?.(u)}
                          >
                            申请权限 {i + 1}
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {dingtalkResult && (
                  <div className="space-y-2">
                    <div className="text-xs text-muted-foreground">
                      部门「{dingtalkResult.deptName}」
                      {dingtalkResult.subDeptNames.length > 0 && `（含下级部门 ${dingtalkResult.subDeptNames.length} 个）`}
                      {' '}共 {dingtalkResult.totalPeople} 人 · 判定出勤 {dingtalkResult.presentCount} 人 ·
                      匹配到本地档案 {dingtalkResult.rows.filter((r) => r.present && r.matchedId).length} 人
                      {' '}· 时间窗 {dingtalkResult.punchStart}–{dingtalkResult.punchEnd}
                      {dingtalkResult.workDate !== dingtalkDate && (
                        <span className="text-warning">（出勤日期 {dingtalkResult.workDate}）</span>
                      )}
                    </div>
                    {dingtalkResult.warnings.length > 0 && (
                      <div className="rounded-md bg-warning/10 border border-warning/25 px-2.5 py-1.5 text-2xs text-warning">
                        {dingtalkResult.warnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
                      </div>
                    )}
                    {/* 2026-12-14 新增：识别后按姓名检索，查阅某人打卡状态 */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="absolute left-2 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
                        <input
                          value={dingtalkQuery}
                          onChange={(e) => setDingtalkQuery(e.target.value)}
                          placeholder="输入姓名检索打卡状态"
                          className="h-8 w-56 pl-7 pr-7 text-xs border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
                        />
                        {dingtalkQuery && (
                          <button
                            onClick={() => setDingtalkQuery('')}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            title="清除检索"
                          >
                            <X className="size-3.5" />
                          </button>
                        )}
                      </div>
                      {dingtalkQuery.trim() && (
                        <span className="text-2xs text-muted-foreground">
                          检索到 <span className="font-medium text-foreground">{dingtalkFilteredRows.length}</span> 人
                        </span>
                      )}
                      {dingtalkQuery.trim() && dingtalkFilteredRows.length === 1 && (() => {
                        const r = dingtalkFilteredRows[0];
                        return (
                          <span className={`text-2xs ${r.present ? 'text-success' : 'text-warning'}`}>
                            {r.name}：{r.present ? '出勤' : '未打卡'} · 打卡 {r.punchTimes.join('、') || '无'}
                            {r.matchedId ? ` · 档案 ${r.matchedName}` : ' · 档案无匹配'}
                          </span>
                        );
                      })()}
                    </div>

                    <div className="border rounded-md overflow-hidden">
                      <div className="max-h-[220px] overflow-y-auto">
                        <table className="w-full text-xs border-collapse">
                          <thead className="bg-muted sticky top-0 z-10">
                            <tr className="h-8">
                              <th className="border px-2 py-1.5 text-center font-medium w-9">
                                <input
                                  type="checkbox"
                                  className="accent-primary"
                                  checked={dingtalkSelectableIds.length > 0 && dingtalkSelected.length === dingtalkSelectableIds.length}
                                  onChange={(e) => setDingtalkSelected(e.target.checked ? [...dingtalkSelectableIds] : [])}
                                  title="全选 / 取消全选（可录入的人员）"
                                />
                              </th>
                              <th className="border px-2 py-1.5 text-left font-medium">姓名</th>
                              <th className="border px-2 py-1.5 text-left font-medium">钉钉部门</th>
                              <th className="border px-2 py-1.5 text-left font-medium">打卡时间</th>
                              <th className="border px-2 py-1.5 text-left font-medium">判定</th>
                            </tr>
                          </thead>
                          <tbody>
                            {dingtalkFilteredRows.length === 0 && (
                              <tr>
                                <td colSpan={5} className="border px-3 py-6 text-center text-muted-foreground">
                                  未找到「{dingtalkQuery.trim()}」的打卡记录，可试试档案里的全名
                                </td>
                              </tr>
                            )}
                            {dingtalkFilteredRows.map((r) => {
                              const selectable = r.present && !!r.matchedId;
                              return (
                                <tr key={r.userid} className={`h-8 hover:bg-muted/50 ${selectable ? '' : 'text-muted-foreground'}`}>
                                  <td className="border px-2 py-1.5 text-center">
                                    {selectable ? (
                                      <input
                                        type="checkbox"
                                        className="accent-primary"
                                        checked={dingtalkSelected.includes(r.userid)}
                                        onChange={(e) => setDingtalkSelected((prev) => (
                                          e.target.checked
                                            ? [...new Set([...prev, r.userid])]
                                            : prev.filter((id) => id !== r.userid)
                                        ))}
                                        title="勾选后才会录入考勤表"
                                      />
                                    ) : (
                                      <span className="text-muted-foreground/60">—</span>
                                    )}
                                  </td>
                                  <td className="border px-2 py-1.5">
                                    {r.name}
                                    {r.matchedId && r.matchedName !== r.name && (
                                      <span className="text-muted-foreground">（档案：{r.matchedName}）</span>
                                    )}
                                  </td>
                                  <td className="border px-2 py-1.5 text-muted-foreground">{r.deptName}</td>
                                  <td className="border px-2 py-1.5 font-mono">{r.punchTimes.join('、') || '-'}</td>
                                  <td className="border px-2 py-1.5">
                                    {r.present ? (
                                      <span className="text-success font-medium">出勤</span>
                                    ) : (
                                      <span className="text-muted-foreground">未打卡</span>
                                    )}
                                    {!r.matchedId && (
                                      <span className="ml-1 text-warning">（档案无匹配）</span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                    <div className="text-2xs text-muted-foreground">
                      请人工复核后勾选要录入的人员（已选 <span className="font-medium text-foreground">{dingtalkSelected.length}</span> 人），
                      点下方「确认录入」才会写入考勤表；未打卡人员需到「批量设置考勤状态」分区另行设置。
                    </div>
                  </div>
                )}
              </div>

              {parsedRecognizeResult && (
                <div className="space-y-4">
                  <div className="text-base font-medium">
                    识别日期：{parsedRecognizeResult.date}
                    <span className="ml-3 text-sm text-muted-foreground">
                      共 {parsedRecognizeResult.records.length} 人，未识别 {parsedRecognizeResult.unrecognized.length} 人
                    </span>
                    {textRecognizeCommitted && (
                      <span className="ml-3 text-xs font-normal text-success">
                        ✓ 已录入，弹窗保持打开（修改文本后可重新识别继续录入）
                      </span>
                    )}
                  </div>

                  {parsedRecognizeResult.records.length > 0 && (
                    <div className="border rounded-md overflow-hidden">
                      {/* 2026-11-06：识别结果固定约 8 行高度（行高 36px + 表头 36px ≈ 334px），其余上下滚动预览（与「批量操作」列表一致），表头吸顶 */}
                      <div className="max-h-[334px] overflow-y-auto">
                        <table className="w-full text-sm border-collapse">
                          <thead className="bg-muted sticky top-0 z-10">
                            <tr className="h-9">
                              <th className="border px-3 py-2 text-left font-medium">姓名</th>
                              <th className="border px-3 py-2 text-left font-medium">状态</th>
                            </tr>
                          </thead>
                          <tbody>
                            {parsedRecognizeResult.records.map((rec) => (
                              <tr key={rec.employeeId} className="h-9 hover:bg-muted/50">
                                <td className="border px-3 py-2">{rec.name}</td>
                                <td className="border px-3 py-2">
                                  <span
                                    className="inline-flex items-center gap-1.5 font-medium"
                                    style={{ color: ATTENDANCE_STATUS_CONFIG[rec.status].color }}
                                  >
                                    {ATTENDANCE_STATUS_CONFIG[rec.status].symbol}
                                    {ATTENDANCE_STATUS_CONFIG[rec.status].label}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {parsedRecognizeResult.unrecognized.length > 0 && (
                    <div className="bg-destructive/10 border border-destructive/25 rounded-md p-4">
                      <div className="text-base font-medium text-destructive mb-1.5">
                        未识别人员（系统中无匹配）
                      </div>
                      <div className="text-sm text-destructive leading-relaxed">
                        {parsedRecognizeResult.unrecognized.join('、')}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* === 分区 2：批量设置考勤状态（原「批量操作」第 1 个页签） === */}
          {smartTab === 'command' && (
            <div className="space-y-4 py-2">
              <div className="border rounded-md p-4 bg-info/5 space-y-3">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">批量设置考勤状态</span>
                  <span className="text-xs text-muted-foreground">
                    选择部门 → 日期（上方）→ 出勤状态 → 执行指令
                  </span>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  {/* ① 部门：按档案 department 精确匹配 */}
                  <label className="flex flex-col gap-1">
                    <span className="text-2xs text-muted-foreground">① 部门</span>
                    <select
                      ref={batchDeptRef}
                      value={batchDept}
                      onChange={(e) => setBatchDept(e.target.value)}
                      className="h-9 min-w-[230px] px-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
                      title={`按档案里的部门（${deptLabel}：${deptUnit === '小组' ? '采收1组/种植/转运…' : 'X阶段'}）精确匹配，不会再串到其他${deptUnit}`}
                    >
                      <option value="">全部部门（不区分{deptUnit}）</option>
                      {departments.filter((d) => !!d && d.trim()).map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </label>

                  {/* ② 出勤状态 */}
                  <label className="flex flex-col gap-1">
                    <span className="text-2xs text-muted-foreground">② 出勤状态</span>
                    <select
                      value={batchStatus}
                      onChange={(e) => setBatchStatus(e.target.value as AttendanceStatus)}
                      className="h-9 min-w-[130px] px-2 text-sm border rounded-md bg-background focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      {BATCH_STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {ATTENDANCE_STATUS_CONFIG[st].label}（{ATTENDANCE_STATUS_CONFIG[st].symbol}）
                        </option>
                      ))}
                    </select>
                  </label>

                  {/* ③ 执行（显式标注写入口：只读查看时由 useReadonlyUiGuard 直接禁用） */}
                  <button
                    onClick={handleExecuteBatchWrite}
                    data-ro-write="1"
                    className="px-5 h-9 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                  >
                    执行指令
                  </button>

                  <label className="flex items-center gap-2 h-9 text-xs text-muted-foreground cursor-pointer">
                    <Checkbox
                      checked={batchOnlyUnset}
                      onCheckedChange={(v) => setBatchOnlyUnset(v === true)}
                    />
                    仅设置当日尚未考勤的人员
                  </label>
                </div>

                {/* 影响范围预览：执行前先核对人数与名单（执行后人数为 0 时收起，只留结果行） */}
                {(!batchExecutedInfo || batchTargets.length > 0) && (
                <div className="rounded-md bg-background/70 border border-info/25 px-3 py-2 text-xs leading-relaxed">
                  将把
                  <span className="mx-1 font-semibold text-primary">{batchTargets.length}</span>
                  人设为
                  <span
                    className="mx-1 font-semibold"
                    style={{ color: ATTENDANCE_STATUS_CONFIG[batchStatus].color }}
                  >
                    {ATTENDANCE_STATUS_CONFIG[batchStatus].label}
                  </span>
                  · 日期
                  <span className="ml-1 font-mono">{batchDateStr}</span>
                  · 范围
                  <span className="ml-1 font-medium">{batchDept || '全部部门'}</span>
                  {batchTargets.length > 0 && (
                    <div className="mt-1 text-muted-foreground">
                      名单：{batchTargets.slice(0, 12).map((e) => e.name).join('、')}
                      {batchTargets.length > 12 && ` 等 ${batchTargets.length} 人`}
                    </div>
                  )}
                </div>
                )}

                {batchExecutedInfo && (
                  <div className="text-xs text-success leading-relaxed">
                    ✓ 已执行：{batchExecutedInfo.date} · {batchExecutedInfo.dept} ·
                    {ATTENDANCE_STATUS_CONFIG[batchExecutedInfo.status].label} · 共 {batchExecutedInfo.count} 人
                    （{batchExecutedInfo.names.join('、')}
                    {batchExecutedInfo.count > batchExecutedInfo.names.length ? ' 等' : ''}）。
                    注意：还需点顶部「保存」才会写入数据库。
                  </div>
                )}

                <div className="text-xs text-muted-foreground leading-relaxed">
                  部门按档案里的「生产部：X阶段」精确匹配，不会串到其他阶段；已离职人员自动排除。
                  「仅设置当日尚未考勤的人员」默认开启，可避免覆盖已识别的出勤记录。
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground leading-relaxed">
                <span>出勤文本识别统一在「考勤文字识别」分区：</span>
                <span className="font-medium text-foreground">
                  {parsedRecognizeResult
                    ? `已识别出勤 ${parsedRecognizeResult.records.length} 人（未识别 ${parsedRecognizeResult.unrecognized.length} 人），这些人不会再被本次批量设置覆盖`
                    : '先识别出勤名单，已识别的人会自动排除，避免覆盖出勤记录'}
                </span>
                <button
                  onClick={() => setSmartTab('text')}
                  className="px-2.5 h-7 text-2xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                >
                  去识别出勤文本
                </button>
              </div>
            </div>
          )}

          {/* === 分区 3：加班批量识别（原「批量操作」第 2 个页签） === */}
          {smartTab === 'overtime' && (
            <div className="space-y-4 py-2">
              <div className="text-xs text-muted-foreground bg-warning/10 border border-warning/25 rounded-md p-2.5">
                提示：若加班文本中未包含日期，将自动使用上方选择的日期（{batchYear}年{batchMonth}月{batchDay}日）
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={handleFetchWechatMessages}
                  disabled={wechatFetching}
                  title="从本机微信「黔江菌厂早会群(生产招聘)」读取当天消息并填入上方输入框（只读，不会发送消息、不改微信数据）"
                  className="px-5 py-2.5 text-sm font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {wechatFetching ? '读取中…' : '从微信群获取'}
                </button>
                <button
                  onClick={handleAiCorrectOvertime}
                  disabled={aiCorrecting}
                  title="调用当前 AI 模型校对输入框里的加班文本，只给纠错建议；需在弹窗里人工核对并点「采用纠正结果」才会替换输入框，不会自动识别或写库"
                  className="px-5 py-2.5 text-sm font-medium rounded-md border border-primary/40 bg-primary/5 text-primary hover:bg-primary/10 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {aiCorrecting ? 'AI 纠错中…' : 'AI 纠错'}
                </button>
                <button
                  onClick={handleOvertimeRecognize}
                  className="px-5 py-2.5 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  识别加班
                </button>
                <button
                  onClick={() => {
                    setRecognizeText('');
                    if (recognizeInputRef.current) recognizeInputRef.current.value = '';
                    setParsedOvertimeResult(null);
                  }}
                  className="px-5 py-2.5 text-sm font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                >
                  清空
                </button>
                <span className="text-2xs text-muted-foreground">识别文本取自上方共用输入框</span>
              </div>

              {parsedOvertimeResult && (
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="text-base font-medium">
                      识别日期：{parsedOvertimeResult.date}
                    </div>
                    <button
                      onClick={() => {
                        const newDate = `${batchYear}-${String(batchMonth).padStart(2, '0')}-${String(batchDay).padStart(2, '0')}`;
                        setParsedOvertimeResult(prev => prev ? { ...prev, date: newDate } : prev);
                        toast.success(`日期已更新为 ${newDate}`);
                      }}
                      className="px-3 h-7 text-xs font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                    >
                      使用所选日期
                    </button>
                    <span className="text-sm text-muted-foreground">
                      共 {parsedOvertimeResult.records.length} 人加班，未识别 {parsedOvertimeResult.unrecognized.length} 人
                    </span>
                  </div>

                  {parsedOvertimeResult.records.length > 0 && (
                    <div className="border rounded-md overflow-hidden max-h-64 overflow-y-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-muted sticky top-0">
                          <tr>
                            <th className="border px-3 py-2 text-left font-medium">姓名</th>
                            <th className="border px-3 py-2 text-left font-medium">加班时长</th>
                          </tr>
                        </thead>
                        <tbody>
                          {parsedOvertimeResult.records.map((rec) => (
                            <tr key={rec.employeeId} className="hover:bg-muted/50">
                              <td className="border px-3 py-2">{rec.name}</td>
                              <td className="border px-3 py-2">
                                <span className="inline-flex items-center gap-1 font-medium text-info">
                                  <Clock className="size-3.5" />
                                  {rec.hours} 小时
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {parsedOvertimeResult.unrecognized.length > 0 && (
                    <div className="bg-destructive/10 border border-destructive/25 rounded-md p-3">
                      <div className="text-sm font-medium text-destructive mb-1">
                        未识别人员（系统中无匹配）
                      </div>
                      <div className="text-xs text-destructive leading-relaxed">
                        {parsedOvertimeResult.unrecognized.join('、')}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* === 分区 4：人员整月加班批量识别（原「批量操作」第 3 个页签） === */}
          {smartTab === 'monthly' && (
            <div className="space-y-4 py-2">
              <div className="text-xs text-muted-foreground bg-warning/10 border border-warning/25 rounded-md p-2.5 leading-relaxed space-y-1">
                <div>
                  识别模板：
                  <span className="font-mono text-foreground">姓名 → 月份 → 1号加班X小时 … 31号加班X小时</span>
                  （每人一块，块与块之间可空行）
                </div>
                <div>
                  文本未写月份时，自动使用上方所选年月（{batchYear}年{batchMonth}月）；
                  「停产休息」等非加班文字一律识别为无加班。
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  onClick={handleMonthlyOvertimeRecognize}
                  className="px-5 py-2.5 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
                >
                  识别整月加班
                </button>
                <button
                  onClick={() => {
                    setRecognizeText('');
                    if (recognizeInputRef.current) recognizeInputRef.current.value = '';
                    setMonthlyOvertimeResult(null);
                  }}
                  className="px-5 py-2.5 text-sm font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
                >
                  清空
                </button>
                <span className="text-2xs text-muted-foreground">识别文本取自上方共用输入框</span>
              </div>

              {monthlyOvertimeResult && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-success/10 border border-success/25 text-success font-medium">
                      匹配成功 {monthlyOvertimeSummary.matchedCount} 人
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-info/10 border border-info/25 text-info font-medium">
                      加班 {monthlyOvertimeSummary.paidDays} 天 · 合计 {monthlyOvertimeSummary.totalHours} 小时
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-muted border border-border text-muted-foreground font-medium">
                      无加班 {monthlyOvertimeSummary.restDays} 天
                    </span>
                    {monthlyOvertimeSummary.unmatchedCount > 0 && (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-destructive/10 border border-destructive/25 text-destructive font-medium">
                        未匹配 {monthlyOvertimeSummary.unmatchedCount} 人
                      </span>
                    )}
                    {monthlyOvertimeResult.months.length > 0 && (
                      <span className="text-muted-foreground">识别月份：{monthlyOvertimeResult.months.join('、')}</span>
                    )}
                  </div>

                  {monthlyOvertimeSummary.matchedCount > 0 && (
                    <div className="border rounded-md overflow-hidden max-h-72 overflow-y-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-muted sticky top-0 z-10">
                          <tr>
                            <th className="border px-3 py-2 text-left font-medium w-28">姓名</th>
                            <th className="border px-3 py-2 text-left font-medium w-24">月份</th>
                            <th className="border px-3 py-2 text-center font-medium w-20">加班天数</th>
                            <th className="border px-3 py-2 text-center font-medium w-24">合计小时</th>
                            <th className="border px-3 py-2 text-left font-medium">每日明细</th>
                          </tr>
                        </thead>
                        <tbody>
                          {monthlyOvertimeResult.persons.filter((p) => p.matched).map((p) => {
                            const paid = p.days.filter((d) => d.explicit && d.hours > 0);
                            const hours = Number(paid.reduce((s, d) => s + d.hours, 0).toFixed(1));
                            return (
                              <tr key={`${p.employeeId}-${p.year}-${p.month}`} className="hover:bg-muted/50">
                                <td className="border px-3 py-2">
                                  <span className="font-medium">{p.employeeName || p.name}</span>
                                  {p.employeeName && p.employeeName !== p.name && (
                                    <span className="ml-1 text-2xs text-muted-foreground">（{p.name}）</span>
                                  )}
                                </td>
                                <td className="border px-3 py-2 tabular-nums text-muted-foreground">
                                  {p.year}-{String(p.month).padStart(2, '0')}
                                </td>
                                <td className="border px-3 py-2 text-center tabular-nums">{paid.length}</td>
                                <td className="border px-3 py-2 text-center">
                                  <span className="inline-flex items-center gap-1 font-medium text-info tabular-nums">
                                    <Clock className="size-3.5" />
                                    {hours}
                                  </span>
                                </td>
                                <td className="border px-3 py-2">
                                  <div className="flex flex-wrap gap-1">
                                    {paid.map((d) => (
                                      <span
                                        key={d.day}
                                        className="inline-block px-1.5 py-0.5 rounded bg-info/10 border border-info/25 text-2xs text-info tabular-nums"
                                        title={`${d.day}号加班 ${d.hours} 小时（原文：${d.raw || '-'}）`}
                                      >
                                        {d.day}号 {d.hours}h
                                      </span>
                                    ))}
                                    {paid.length === 0 && <span className="text-xs text-muted-foreground">本月无加班</span>}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {monthlyOvertimeSummary.unmatchedCount > 0 && (
                    <div className="bg-destructive/10 border border-destructive/25 rounded-md p-3">
                      <div className="text-sm font-medium text-destructive mb-1">未匹配人员（系统中无同名档案）</div>
                      <div className="text-xs text-destructive leading-relaxed">
                        {monthlyOvertimeResult.persons.filter((p) => !p.matched).map((p) => p.name).join('、')}
                      </div>
                    </div>
                  )}

                  {monthlyOvertimeResult.unmatched.length > 0 && (
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer select-none">
                        已忽略 {monthlyOvertimeResult.unmatched.length} 行无法归属的文字（未写入）
                      </summary>
                      <div className="mt-1.5 max-h-24 overflow-y-auto font-mono leading-relaxed bg-muted/30 rounded p-2">
                        {monthlyOvertimeResult.unmatched.map((l, i) => (
                          <div key={i}>{l}</div>
                        ))}
                      </div>
                    </details>
                  )}

                  <div className="text-2xs text-muted-foreground">
                    写入规则：只写「N号加班X小时」的日期（无记录时按出勤+加班新建）；明确「停产休息/0小时」的日期会清除当日已录入的加班小时，考勤状态不变；「N号」后面为空的日期保持原样。
                  </div>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="gap-3 pt-2">
            <button
              onClick={() => setSmartDialogOpen(false)}
              className="px-5 py-2.5 text-sm font-medium rounded-md border border-border bg-background hover:bg-accent transition-colors"
            >
              {textRecognizeCommitted || parsedOvertimeResult || monthlyOvertimeResult || batchExecutedInfo ? '关闭' : '取消'}
            </button>
            {(smartTab === 'text' || smartTab === 'command')
              && ((parsedRecognizeResult?.records.length ?? 0) + (dingtalkRecords?.records.length ?? 0)) > 0 && (
              <button
                onClick={handleRecognizeCommit}
                disabled={textRecognizeCommitted}
                title={textRecognizeCommitted ? '本次识别结果已录入；如需再录一次，请修改文本后重新识别' : '录入后弹窗不会关闭，可继续识别其他文本'}
                className={cn(
                  'px-5 py-2.5 text-sm font-medium rounded-md transition-colors',
                  textRecognizeCommitted
                    ? 'bg-muted text-muted-foreground cursor-not-allowed'
                    : 'bg-primary text-primary-foreground hover:bg-primary/90',
                )}
              >
                {textRecognizeCommitted
                  ? '已录入 ✓'
                  : `确认录入（${(parsedRecognizeResult?.records.length ?? 0) + (dingtalkRecords?.records.length ?? 0)} 人）`}
              </button>
            )}
            {smartTab === 'overtime' && parsedOvertimeResult && parsedOvertimeResult.records.length > 0 && (
              <button
                onClick={handleOvertimeCommit}
                className="px-5 py-2.5 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                确认录入加班
              </button>
            )}
            {smartTab === 'monthly' && monthlyOvertimeResult && monthlyOvertimeSummary.matchedCount > 0
              && (monthlyOvertimeSummary.paidDays > 0 || monthlyOvertimeSummary.restDays > 0) && (
              <button
                onClick={handleMonthlyOvertimeCommit}
                className="px-5 py-2.5 text-sm font-medium rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                确认录入整月加班
              </button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>


      {/* 钉钉部门选择弹窗（2026-12-30 新增：从部门树选主部门+子部门） */}
      <Dialog open={dingtalkDeptPickerOpen} onOpenChange={setDingtalkDeptPickerOpen}>
        <DialogContent className="max-w-[520px] max-h-[70vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base">选择钉钉部门</DialogTitle>
            <DialogDescription className="text-xs">
              先选主部门，再勾选需要包含的子部门；确认后自动填入部门名称
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {dingtalkDeptTree.length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">正在加载部门列表…</div>
            ) : (
              dingtalkDeptTree.map((dept) => {
                const isMain = dept.parentId === '1';
                const isSelected = dingtalkSelectedDeptIds.includes(dept.id);
                const childDepts = dingtalkDeptTree.filter((d) => d.parentId === dept.id);
                return (
                  <div key={dept.id} className="rounded-md border border-border p-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <Checkbox
                        checked={isSelected}
                        onCheckedChange={(checked) => {
                          setDingtalkSelectedDeptIds((prev) =>
                            checked ? [...prev, dept.id] : prev.filter((id) => id !== dept.id),
                          );
                        }}
                      />
                      <span className="text-sm font-medium">{dept.name}</span>
                      {isMain && <span className="text-2xs text-primary bg-primary/10 px-1.5 py-0.5 rounded">主部门</span>}
                    </label>
                    {childDepts.length > 0 && (
                      <div className="ml-6 mt-1 space-y-1 border-l border-border pl-3">
                        {childDepts.map((child) => {
                          const childSelected = dingtalkSelectedDeptIds.includes(child.id);
                          return (
                            <label key={child.id} className="flex items-center gap-2 cursor-pointer">
                              <Checkbox
                                checked={childSelected}
                                onCheckedChange={(checked) => {
                                  setDingtalkSelectedDeptIds((prev) =>
                                    checked ? [...prev, child.id] : prev.filter((id) => id !== child.id),
                                  );
                                }}
                              />
                              <span className="text-xs text-muted-foreground">{child.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDingtalkDeptPickerOpen(false)}
            >
              取消
            </Button>
            <Button
              onClick={() => {
                if (dingtalkSelectedDeptIds.length === 0) {
                  toast.error('请至少选择一个部门');
                  return;
                }
                const mainDept = dingtalkDeptTree.find((d) => dingtalkSelectedDeptIds.includes(d.id) && d.parentId === '1');
                if (mainDept) {
                  setDingtalkDeptName(mainDept.name);
                  setDingtalkDeptPickerOpen(false);
                } else {
                  const first = dingtalkDeptTree.find((d) => dingtalkSelectedDeptIds.includes(d.id));
                  if (first) {
                    setDingtalkDeptName(first.name);
                    setDingtalkDeptPickerOpen(false);
                  }
                }
              }}
            >
              确认选择
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 人员信息编辑弹窗 */}
      <EmployeeEditDialog
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        employee={editingEmployee}
      />

      {/* 智能考勤：异常处理弹窗（点击退出时不清除记录；只打已处理标记） */}
      <Dialog open={anomalyDialogOpen} onOpenChange={setAnomalyDialogOpen}>
        <DialogContent className="max-w-[960px] max-h-[88vh] overflow-hidden flex flex-col">
          <DialogHeader className="pb-3">
            <DialogTitle className="flex items-center gap-2 text-lg">
              <AlertCircle className="size-5 text-destructive" />
              智能考勤 — 异常处理详情
              <Badge variant="outline" className="ml-2 text-2xs border-destructive/25 bg-destructive/10 text-destructive">
                共 {anomalies.length} 条
              </Badge>
              {anomalies.filter((a) => a.handled).length > 0 && (
                <Badge variant="outline" className="text-2xs border-success/25 bg-success/10 text-success">
                  已处理 {anomalies.filter((a) => a.handled).length}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="text-sm">
              以下为文字识别 / 加班识别 / Excel 导入等过程中产生的未匹配异常。点击右侧"已处理"复选框可标记状态；点击右上角"退出"或关闭弹窗时，<span className="text-destructive font-medium">所有异常记录将保留，不会消除</span>。
            </DialogDescription>
          </DialogHeader>

          {anomalies.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-20 text-center text-muted-foreground">
              <CheckCircle2 className="size-16 text-success/70 mb-3" />
              <div className="text-base font-medium text-foreground">暂无异常</div>
              <div className="text-sm mt-1">文字识别 / 加班识别 / Excel 导入等操作产生异常后会自动显示在此。</div>
            </div>
          ) : (
            <div className="overflow-auto min-h-0 border rounded-md">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
                  <tr>
                    <th className="w-12 text-center text-xs font-medium py-2 px-2 border-b border-border">序号</th>
                    <th className="w-24 text-center text-xs font-medium py-2 px-2 border-b border-border">来源</th>
                    <th className="w-28 text-center text-xs font-medium py-2 px-2 border-b border-border">日期</th>
                    <th className="text-left text-xs font-medium py-2 px-2 border-b border-border">异常主体</th>
                    <th className="text-left text-xs font-medium py-2 px-2 border-b border-border">详情说明</th>
                    <th className="w-28 text-center text-xs font-medium py-2 px-2 border-b border-border">状态</th>
                  </tr>
                </thead>
                <tbody>
                  {anomalies.map((a, idx) => {
                    const meta = ANOMALY_SOURCE_META[a.source];
                    return (
                      <tr
                        key={a.id}
                        className={cn(
                          'border-b border-border/40 last:border-0',
                          a.handled ? 'bg-success/5' : idx % 2 === 0 ? 'bg-card' : 'bg-muted/10',
                        )}
                      >
                        <td className="text-center text-xs text-muted-foreground py-2 px-2">{idx + 1}</td>
                        <td className="py-2 px-2">
                          <span className={cn('inline-block text-2xs px-2 py-0.5 rounded', meta.badge)}>
                            {meta.label}
                          </span>
                        </td>
                        <td className="text-center text-xs py-2 px-2 tabular-nums text-muted-foreground">
                          {a.date || '-'}
                        </td>
                        <td className="py-2 px-2">
                          <div className="font-medium text-foreground">{a.name}</div>
                        </td>
                        <td className="py-2 px-2">
                          <div className="text-xs text-muted-foreground leading-relaxed">
                            {a.detail}
                          </div>
                        </td>
                        <td className="py-2 px-2">
                          <label className="inline-flex items-center gap-2 justify-center w-full cursor-pointer select-none">
                            <Checkbox
                              checked={a.handled}
                              onCheckedChange={() => toggleAnomalyHandled(a.id)}
                              aria-label={`标记 ${a.name} 已处理`}
                            />
                            <span
                              className={cn(
                                'text-xs font-medium',
                                a.handled ? 'text-success' : 'text-muted-foreground',
                              )}
                            >
                              {a.handled ? '已处理' : '未处理'}
                            </span>
                          </label>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <DialogFooter className="pt-3 gap-2 flex-wrap justify-between">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={clearAllAnomalies}
                disabled={anomalies.length === 0}
                className="text-destructive border-destructive/25 hover:bg-destructive/10 hover:text-destructive"
              >
                清空所有异常（仅清理历史）
              </Button>
              <span className="text-xs text-muted-foreground">
                提示：关闭弹窗不清除记录。只有点击上面按钮才会清空历史异常。
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAnomalyDialogOpen(false)}
              >
                退出
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 加班文本 AI 纠错复核弹窗（只给建议，人工确认后才替换输入框；不写库） */}
      <Dialog
        open={aiCorrectionOpen}
        onOpenChange={(open) => {
          setAiCorrectionOpen(open);
          if (!open) setAiCorrection(null);
        }}
      >
        <DialogContent className="max-w-[1040px] max-h-[88vh] overflow-hidden flex flex-col">
          <DialogHeader className="pb-3">
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Sparkles className="size-5 text-primary" />
              AI 纠错建议（需人工复核）
            </DialogTitle>
            <DialogDescription className="text-sm">
              AI 只纠正明显的错字、断行和标点，不会增删人员、不会改小时数和日期。
              <span className="text-foreground font-medium">必须由你核对后点「采用纠正结果」才会替换输入框</span>，
              之后仍需人工点「识别加班」预览确认，系统不会自动写库。
            </DialogDescription>
          </DialogHeader>

          {aiCorrection && (
            <div className="flex-1 min-h-0 overflow-auto space-y-3 pr-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>模型：{aiCorrection.modelLabel || '当前模型'}</span>
                <span>·</span>
                <span>修改 {aiCorrection.changes.length} 处</span>
                {aiCorrection.uncertain.length > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-warning">不确定 {aiCorrection.uncertain.length} 处</span>
                  </>
                )}
              </div>

              {aiCorrection.changes.length > 0 && (
                <div className="border rounded-md overflow-hidden">
                  <div className="px-3 py-2 text-xs font-medium bg-muted/50 border-b border-border">
                    修改清单
                  </div>
                  <div className="max-h-36 overflow-auto divide-y divide-border/50">
                    {aiCorrection.changes.map((c, idx) => (
                      <div key={idx} className="px-3 py-1.5 text-xs flex flex-wrap items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-destructive/10 text-destructive line-through">
                          {c.from || '（空）'}
                        </span>
                        <span className="text-muted-foreground">→</span>
                        <span className="px-1.5 py-0.5 rounded bg-success/10 text-success font-medium">
                          {c.to || '（删除）'}
                        </span>
                        {c.reason && <span className="text-muted-foreground">（{c.reason}）</span>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {aiCorrection.uncertain.length > 0 && (
                <div className="border border-warning/30 bg-warning/10 rounded-md p-2.5 text-xs">
                  <div className="font-medium text-foreground mb-1">拿不准的地方（请重点核对）</div>
                  <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                    {aiCorrection.uncertain.map((u, idx) => (
                      <li key={idx}>{u}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="border rounded-md overflow-hidden flex flex-col">
                  <div className="px-3 py-2 text-xs font-medium bg-muted/50 border-b border-border">
                    原文（只读）
                  </div>
                  <textarea
                    readOnly
                    value={aiCorrectionSource}
                    className="w-full h-56 resize-none p-3 text-xs leading-relaxed bg-muted/20 font-mono focus:outline-none"
                  />
                </div>
                <div className="border border-primary/30 rounded-md overflow-hidden flex flex-col">
                  <div className="px-3 py-2 text-xs font-medium bg-primary/5 border-b border-primary/20">
                    AI 纠正后（确认后才会填入输入框）
                  </div>
                  <textarea
                    readOnly
                    value={aiCorrection.correctedText}
                    className="w-full h-56 resize-none p-3 text-xs leading-relaxed bg-background font-mono focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="pt-3 gap-2 flex-wrap justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setAiCorrectionOpen(false);
                setAiCorrection(null);
              }}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                if (!aiCorrection) return;
                void navigator.clipboard
                  .writeText(aiCorrection.correctedText)
                  .then(() => toast.success('已复制纠正后的文本'))
                  .catch(() => toast.error('复制失败，请手动选中复制'));
              }}
              disabled={!aiCorrection}
            >
              复制纠正文本
            </Button>
            <Button type="button" size="sm" onClick={applyAiCorrection} disabled={!aiCorrection}>
              采用纠正结果
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
