/**
 * @mogu/shared — 三端共用的常量与类型
 * 这些常量直接来自线上真实数据（client_data 快照实测），改动前请先核对数据库。
 */

/* ---------------- 注册可选部门（硬植入，对应 employees.department 的真实取值） ---------------- */
export interface DeptOption {
  /** 前端用的稳定 key */
  key: string;
  /** 展示文案 */
  label: string;
  /** employees.department 中的真实值，注册时用它精确匹配 */
  dbValue: string;
  /**
   * 子部门阶段（2026-11-26）：鹿茸菇生产部下分「一阶段~四阶段」，
   * 普通员工的阶段存在快照 `customValues`（文员在人员信息里手填的「部门」自定义列），
   * 而非 department 字段。注册时用它与员工阶段精确比对。
   */
  stage: '一阶段' | '二阶段' | '三阶段' | '四阶段';
}

export const DEPARTMENTS: DeptOption[] = [
  { key: 'lr_p1', label: '鹿茸菇生产部 · 一阶段', dbValue: '鹿茸菇生产部：一阶段', stage: '一阶段' },
  { key: 'lr_p2', label: '鹿茸菇生产部 · 二阶段', dbValue: '鹿茸菇生产部：二阶段', stage: '二阶段' },
  { key: 'lr_p3', label: '鹿茸菇生产部 · 三阶段', dbValue: '鹿茸菇生产部：三阶段', stage: '三阶段' },
  { key: 'lr_p4', label: '鹿茸菇生产部 · 四阶段', dbValue: '鹿茸菇生产部：四阶段', stage: '四阶段' },
];

export const DEPT_MAP: Record<string, DeptOption> = DEPARTMENTS.reduce(
  (acc, d) => ({ ...acc, [d.key]: d, [d.dbValue]: d }),
  {} as Record<string, DeptOption>,
);

/* ---------------- 计件阶段（stageKey → 页面展示名 / 单位 / 关联岗位） ---------------- */
export interface StageMeta {
  key: string;
  label: string;
  unit: string;
  /** 该阶段下出现的岗位（用于把「岗位」翻译成人话） */
  positions: string[];
  /** 首页概览是否展示 */
  showOnHome: boolean;
}

export const STAGE_META: Record<string, StageMeta> = {
  harvest: {
    key: 'harvest',
    label: '鲜菇采收',
    unit: 'kg',
    positions: ['鲜菇采收工', '鲜菇采收'],
    showOnHome: true,
  },
  drying: {
    key: 'drying',
    label: '烘干包装',
    unit: 'kg',
    positions: ['烘干包装工', '下架机操作员', '粉碎机器操作员', '菇根搬运', '品控数据记录'],
    showOnHome: true,
    /**
     * ⚠️ 这个 stageKey 在快照里是「混合桶」，label 只作默认值兜底。
     * 实测（2026-11-25 快照 id=2062）：下架机操作员按「袋」记 251 行（采收下架计件），
     * 烘干包装工等按「kg」记 375 行（烘干包装）。
     * 运行时由 `apps/api` 的 `metricsOfRecord()` 按记录的岗位/单位动态拆成
     * `drying:unload`（采收下架计件·袋）/ `drying:pack`（烘干包装·kg），
     * 不要把这里的 label 当成整桶的真实业务名。
     */
  },
  freshPack: {
    key: 'freshPack',
    label: '移库转运',
    unit: '架',
    positions: ['移库转运', '鲜菇包装'],
    showOnHome: true,
  },
  phase1: {
    key: 'phase1',
    label: '装袋',
    unit: '袋',
    positions: ['配料工', '装袋工', '装袋操作工', '叉车工', '叉车司机', '铲车工', '搅拌工', '搅拌加水工', '挑选工'],
    showOnHome: true,
  },
  phase2: {
    key: 'phase2',
    label: '接种',
    unit: '袋',
    positions: ['接种工', '叉车工', '叉车司机', '数据采集'],
    showOnHome: true,
  },
  phase3: {
    key: 'phase3',
    label: '搔菌',
    unit: '袋',
    positions: ['搔菌操作工', '搔菌普工', '上架机操作工', '处理老菌皮', '上架记录'],
    showOnHome: true,
  },
};

/** 不参与「本月计件产量」统计的阶段（移库转运属于调拨，不是生产产量） */
export const EXCLUDED_FROM_PIECE_QTY = ['freshPack'];

/* ---------------- 考勤状态（与电脑端 /mogu 完全一致） ---------------- */
export type AttStatus = 'full' | 'half' | 'rest' | 'leave' | 'absent';

export const ATT_STATUS: Record<AttStatus, { symbol: string; label: string; color: string; bg: string }> = {
  full: { symbol: '√', label: '全勤', color: '#16a34a', bg: '#dcfce7' },
  half: { symbol: '◎', label: '半天', color: '#2563eb', bg: '#dbeafe' },
  rest: { symbol: '☒', label: '休息', color: '#9333ea', bg: '#f3e8ff' },
  leave: { symbol: '×', label: '请假', color: '#dc2626', bg: '#fee2e2' },
  absent: { symbol: '○', label: '缺勤', color: '#6b7280', bg: '#f3f4f6' },
};

/** 计入出勤天数的状态 */
export const PRESENT_STATUSES: AttStatus[] = ['full', 'half'];

/* ---------------- 数据源约定 ---------------- */
/** 人员/考勤/计件的快照归属账号：李远灿（鹿茸菇生产文员） */
export const DATA_SOURCE_USER_ID = '1';

export const DATA_TYPES = {
  employees: 'employees',
  attendance: 'attendance_records',
  piecework: 'stage_piecework_records',
  /** 包月计时核算设定（含满勤天数 fullAttendDays），对象快照（非数组） */
  lingguTimed: 'linggu_timed_calc_settings',
} as const;

/* ---------------- 数据结构（client_data.payload 内 JSON 的形状） ---------------- */
export interface Employee {
  id: string;
  name: string;
  gender?: string;
  phone?: string;
  idCard?: string;
  age?: number;
  department?: string;
  position?: string;
  supervisor?: string;
  hireDate?: string;
  isRegularEmployee?: boolean | string;
  /**
   * 离职日期。**唯一离职判据**：能被解析为有效日期即「已离职」，
   * 空串 / `无` / `-` / 非法格式即「在职」。不看该日期是否已过去。
   */
  resignationDate?: string;
  /** 离职手续状态（未办理/已办理）——只是手续进度，**不是**离职判据 */
  resignationProcessStatus?: string;
  /** 脱岗日期。实测 29 人全部同时存在同日期 resignationDate，已被覆盖，无需单独处理 */
  absenceDate?: string;
  [k: string]: unknown;
}

export interface AttendanceRecord {
  employeeId: string;
  date: string; // YYYY-MM-DD
  status: AttStatus;
  overtimeHours?: number;
}

export interface PieceworkRecord {
  id: string;
  stageKey: string;
  year: number;
  month: number;
  day: number;
  seq?: number;
  name: string;
  position?: string;
  quantity: number;
  unit?: string;
  dailyWage?: number;
  isOnLeave?: boolean;
  isSubstitute?: boolean;
  /** 采收记录所属小组（仅 harvest 阶段有值） */
  groupId?: string;
  /** 采收岗位明细：yield=组级产量，qty=个人分摊产量，wage=个人工资 */
  positionDetail?: Record<string, { yield?: number; qty?: number; wage?: number }>;
}

/* ---------------- 接口响应类型 ---------------- */
export interface ApiOk<T> {
  success: true;
  data: T;
}
export interface ApiErr {
  success: false;
  code: string;
  message: string;
}

export interface OverviewMetric {
  stageKey: string;
  label: string;
  unit: string;
  value: number;
  /** 上一生产日同指标值 */
  prevValue: number;
  /** 环比（小数，0.12 = +12%），无上期数据为 null */
  delta: number | null;
  /** 该数值对应的日期 MM-DD */
  date: string;
}

export interface OverviewResponse {
  serverTime: string;
  /** 最近生产日（有计件记录的最近一天） */
  latestProductionDate: string | null;
  employee: {
    id: string;
    name: string;
    department: string;
    position: string;
  };
  metrics: OverviewMetric[];
  month: string;
  /** 本月出勤天数（full + half） */
  attendanceDays: number;
  /** 本月加班小时合计 */
  overtimeHours: number;
  /** 本月参考计件工资 */
  pieceworkWage: number;
  /** 本月计件产量（排除移库转运） */
  pieceworkQty: number;
  pieceworkUnit: string;
}

export interface AttendanceDay {
  date: string;
  status: AttStatus;
  overtimeHours: number;
  /** 数据库里是否有这一天的记录（false 时前端显示空白，而不是「缺勤」） */
  hasRecord: boolean;
  isFuture: boolean;
}

export interface AttendanceMonthResponse {
  month: string;
  days: AttendanceDay[];
  summary: {
    full: number;
    half: number;
    rest: number;
    leave: number;
    absent: number;
    presentDays: number;
    overtimeHours: number;
  };
}

export interface PieceworkDayRow {
  date: string;
  stageKey: string;
  label: string;
  unit: string;
  /** 本人当日产量（采收为个人分摊产量） */
  myQty: number;
  myWage: number;
  /** 当日小组/全组产量（采收=本人所在小组的该岗位组产量） */
  groupQty: number;
  /** 当日小组/计件人数 */
  groupPeople: number;
  /** 采收记录所属小组（仅采收有值） */
  groupId?: string;
}

export interface PieceworkMonthResponse {
  month: string;
  rows: PieceworkDayRow[];
  summary: {
    totalQty: number;
    totalWage: number;
    days: number;
    byStage: { stageKey: string; label: string; unit: string; qty: number; wage: number }[];
  };
}

export interface MeResponse {
  name: string;
  department: string;
  position: string;
  idCardMasked: string;
  phoneMasked: string;
  month: string;
  attendanceDays: number;
  overtimeHours: number;
  pieceworkQty: number;
  pieceworkUnit: string;
  pieceworkWage: number;
}
