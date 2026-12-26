/**
 * 人员信息与智能考勤 - 数据类型定义
 */

import { normalizeDateStr } from '@/utils/dateParse';

// ==================== 8.3.1 人员明细 ====================

export interface IEmployee {
  id: string;
  name: string;
  gender: '男' | '女';
  phone: string;
  idCard: string;
  age: number;
  department: string;
  position: string;
  supervisor: string;
  hireDate: string; // YYYY-MM-DD
  education: string;
  address: string;
  householdAddress: string;
  bankAccount: string;
  bankName: string;
  resignationDate?: string; // YYYY-MM-DD，空表示在职
  /**
   * 脱岗日期 YYYY-MM-DD（2026-10-22 新增）
   *
   * 与「离职日期」同口径：脱岗按离职处理（用户 2026-10-19 确认），
   * 保存时若只填了一个，另一个自动补齐为同一天，
   * 便于考勤 / 计件 / 工资等下游逻辑统一按该日期截断取数。
   */
  absenceDate?: string;
  emergencyContact: string;
  emergencyPhone: string;
  isRegularEmployee: boolean;
  regularizationDate?: string; // YYYY-MM-DD，转正时间
  resignationProcessStatus: '未办理' | '已办理' | '办理中';
  /** 考勤机录入情况：已录入/未录入 */
  attendanceMachineStatus?: '已录入' | '未录入';
  /** 打卡开始时间 HH:mm */
  clockInStart?: string;
  /** 打卡结束时间 HH:mm */
  clockInEnd?: string;
  /** 备注 */
  remarks?: string;
  /**
   * 自定义表头（表头设置里新增的列）的取值：{ 列 key: 值 }
   *
   * 2026-10-17 新增。此前「新增表头」只能加列、没有填写入口，
   * 表格里永远显示空值；现在编辑弹窗会按 `isCustom` 列动态渲染输入框，
   * 值统一存在这里（随员工记录一起落库 / 备份 / 同步，不受列的增删影响）。
   */
  customValues?: Record<string, string>;
}

/** 人员明细表 Excel 列头（用于导入/导出） */
export const EMPLOYEE_EXCEL_HEADERS = [
  '序号',
  '姓名',
  '性别',
  '联系电话',
  '身份证号码',
  '年龄',
  '主部门',
  '职位/岗位',
  '直属主管',
  '入职日期',
  '学历',
  '通讯地址',
  '户籍地址',
  '银行账号',
  '开户行名称',
  '是否转正',
  '转正时间',
  '离职日期',
  '办理手续状态',
  '紧急联系人',
  '紧急联系电话',
  '考勤机录入',
  '打卡开始时间',
  '打卡结束时间',
  '备注',
];

/** 空模板行（长度与 EMPLOYEE_EXCEL_HEADERS 保持 25 列一致） */
export const EMPLOYEE_TEMPLATE_ROW = [
  '1',                                   // 序号
  '张三',                                 // 姓名
  '男',                                   // 性别
  '13800138000',                          // 联系电话
  '110101199001011234',                   // 身份证号码
  '35',                                   // 年龄
  '生产部',                               // 主部门
  '锅炉工',                               // 职位/岗位
  '王主管',                               // 直属主管
  '2024-01-15',                           // 入职日期
  '本科',                                 // 学历
  '北京市朝阳区',                          // 通讯地址
  '北京市海淀区',                          // 户籍地址
  '6222021234567890123',                  // 银行账号
  '中国工商银行',                          // 开户行名称
  '是',                                   // 是否转正
  '2024-03-01',                           // 转正时间
  '',                                     // 离职日期
  '已办理',                               // 办理手续状态
  '李四',                                 // 紧急联系人
  '13900139000',                          // 紧急联系电话
  '未录入',                               // 考勤机录入
  '08:00',                                // 打卡开始时间
  '16:00',                                // 打卡结束时间
  '',                                     // 备注
];

/**
 * 将员工对象转换为 Excel 行数组（顺序严格对齐 EMPLOYEE_EXCEL_HEADERS 25 列）
 */
export function employeeToExcelRow(emp: IEmployee): unknown[] {
  return [
    '',                                                     // 序号（导出时留空，导入端按序号字段填）
    emp.name ?? '',
    emp.gender ?? '',
    emp.phone ?? '',
    emp.idCard ?? '',
    emp.age ?? '',
    emp.department ?? '',
    emp.position ?? '',
    emp.supervisor ?? '',
    emp.hireDate ?? '',
    emp.education ?? '',
    emp.address ?? '',
    emp.householdAddress ?? '',
    emp.bankAccount ?? '',
    emp.bankName ?? '',
    emp.isRegularEmployee ? '是' : '否',                    // 是否转正
    emp.regularizationDate ?? '',                           // 转正时间
    emp.resignationDate ?? '',                              // 离职日期
    emp.resignationProcessStatus ?? '未办理',               // 办理手续状态
    emp.emergencyContact ?? '',                             // 紧急联系人
    emp.emergencyPhone ?? '',                               // 紧急联系电话
    emp.attendanceMachineStatus ?? '未录入',                // 考勤机录入
    emp.clockInStart ?? '',                                 // 打卡开始时间
    emp.clockInEnd ?? '',                                   // 打卡结束时间
    emp.remarks ?? '',                                      // 备注
  ];
}

// ==================== 8.4 智能考勤 ====================

/** 每日出勤状态 */
export type AttendanceStatus = 'full' | 'half' | 'rest' | 'leave' | 'absent';

/** 单日考勤记录 */
export interface IAttendanceRecord {
  employeeId: string;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  overtimeHours: number; // 加班小时数
}

/** 出勤状态显示配置 */
export const ATTENDANCE_STATUS_CONFIG: Record<
  AttendanceStatus,
  { label: string; symbol: string; color: string; bgColor: string }
> = {
  full: { label: '出勤', symbol: '√', color: '#16a34a', bgColor: '#dcfce7' },
  half: { label: '半天', symbol: '◎', color: '#2563eb', bgColor: '#dbeafe' },
  rest: { label: '调休', symbol: '☒', color: '#9333ea', bgColor: '#f3e8ff' },
  leave: { label: '请假', symbol: '×', color: '#dc2626', bgColor: '#fee2e2' },
  absent: { label: '旷工', symbol: '㉿', color: '#ffffff', bgColor: '#dc2626' },
};

/** 月度考勤汇总 */
export interface IMonthlyAttendance {
  employeeId: string;
  year: number;
  month: number;
  presentDays: number; // 出勤天数（半天计 0.5）
  totalOvertimeHours: number; // 总加班小时
  missedClockIns: number; // 缺卡次数
  leaveDays: number; // 请假天数
  earlyLeaveCount: number; // 早退次数
  restHours: number; // 调休小时（1 天调休 = 8，历史字段保留兼容）
  restDays: number; // 调休天数（2026-09-29 新增：假勤统计「调休（日）」按天数展示）
}

/**
 * 解析离职日期字符串，支持多种常见格式：
 *   - YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
 *   - YYYY年MM月DD日
 *   - YYYYMMDD
 *   - 其他 Date 构造器可识别的格式
 * 返回 Date 对象；无效则返回 null
 */
export function parseResignationDate(dateStr: string): Date | null {
  const s = (dateStr || '').trim();
  if (!s) return null;
  // 尝试中文格式：YYYY年MM月DD日
  const cnMatch = s.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
  if (cnMatch) {
    const d = new Date(Number(cnMatch[1]), Number(cnMatch[2]) - 1, Number(cnMatch[3]));
    if (!isNaN(d.getTime())) return d;
  }
  // 尝试纯数字 YYYYMMDD
  const numMatch = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (numMatch) {
    const d = new Date(Number(numMatch[1]), Number(numMatch[2]) - 1, Number(numMatch[3]));
    if (!isNaN(d.getTime())) return d;
  }
  // 尝试 YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
  const normalized = s.replace(/[/.]/g, '-');
  const d = new Date(normalized);
  if (!isNaN(d.getTime())) return d;
  // 兜底：原始字符串
  const d2 = new Date(s);
  if (!isNaN(d2.getTime())) return d2;
  return null;
}

/**
 * 判断员工是否已离职：resignationDate 必须能被解析为有效日期
 * 避免空串/"无"/"-"/非标准日期格式被误判为在职
 */
export function isEmployeeResigned(emp: { resignationDate?: string }): boolean {
  return parseResignationDate(emp.resignationDate || '') !== null;
}

/**
 * 判断员工在指定日期是否在职
 *
 * 规则：
 *   - 无有效 resignationDate → 在职
 *   - resignationDate 严格晚于目标日期 → 在职
 *   - resignationDate 早于或等于目标日期 → 已离职
 *
 * 用于：智能考勤的批量命令/识别、阶段计件的默认人员/模糊辅助输入，
 * 排除对已离职人员的命令及识别；已有计件/考勤记录对应日期则保留。
 *
 * @param emp 员工对象（至少含 resignationDate）
 * @param year 目标日期年份
 * @param month 目标日期月份（1-12）
 * @param day 目标日期日（1-31）
 */
export function isEmployeeActiveOn(
  emp: { resignationDate?: string },
  year: number,
  month: number,
  day: number,
): boolean {
  const resignDate = parseResignationDate(emp.resignationDate || '');
  if (!resignDate) return true;
  const targetDate = new Date(year, month - 1, day);
  // 离职日期当天视为已离职（严格大于才视为在职）
  return resignDate > targetDate;
}

/**
 * 判断员工某日是否出勤（参与计件核算）
 *
 * 考勤状态说明：
 *  - full(出勤)、half(半天) → 视为出勤，参与计件核算
 *  - rest(调休)、leave(请假)、absent(缺勤) → 视为未出勤，不计件核算
 *
 * 若无考勤记录，默认视为出勤（保留由用户自行判断）。
 *
 * @param emp 员工档案（用于取 id）
 * @param attendanceRecords 考勤记录列表
 * @param year/month/day 目标日期
 */
export function isEmployeePresentOn(
  emp: { id: string },
  attendanceRecords: IAttendanceRecord[],
  year: number,
  month: number,
  day: number,
): boolean {
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const att = attendanceRecords.find(a => a.employeeId === emp.id && a.date === dateStr);
  if (!att) return true; // 无考勤记录，默认视为出勤
  return att.status === 'full' || att.status === 'half';
}

/** 未出勤状态集合（调休/请假/缺勤）——未出勤行联动的唯一判定口径，禁止在组件内硬编码 */
export const NOT_PRESENT_STATUSES: AttendanceStatus[] = ['rest', 'leave', 'absent'];

/**
 * 查询员工某日考勤状态
 *
 * @param records 考勤记录列表
 * @param employeeId 员工ID
 * @param dateStr 目标日期（YYYY-MM-DD；空串视为无记录）
 * @returns 考勤状态；当日无考勤记录时返回 null（视为正常可编辑）
 */
export function getAttendanceStatusOn(
  records: IAttendanceRecord[],
  employeeId: string,
  dateStr: string
): AttendanceStatus | null {
  if (!dateStr) return null;
  const att = records.find((a) => a.employeeId === employeeId && a.date === dateStr);
  return att ? att.status : null;
}

// ==================== 当日出勤严格口径（2026-10-04 增量 A 线） ====================

/** 当日考勤状态（含"无记录"），生成/清理口径的唯一真源 */
export type DayPresenceStatus = 'full' | 'half' | 'rest' | 'leave' | 'absent' | 'none';

/**
 * 解析员工当日考勤状态（含"无记录"）。
 *
 * 复用 getAttendanceStatusOn 取状态，避免重复实现查询逻辑；
 * 日期字符串构造与 isEmployeePresentOn 保持同一格式（YYYY-MM-DD 补零）。
 *
 * @param emp 员工档案（用于取 id）
 * @param attendanceRecords 考勤记录列表
 * @param year/month/day 目标日期
 */
export function resolveDayPresence(
  emp: { id: string },
  attendanceRecords: IAttendanceRecord[],
  year: number,
  month: number,
  day: number,
): DayPresenceStatus {
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return getAttendanceStatusOn(attendanceRecords, emp.id, dateStr) ?? 'none';
}

/**
 * 严格出勤口径（2026-10-04 Q1）：仅 full/half 视为出勤；
 * rest/leave/absent 以及「当日无考勤记录(none)」一律视为未出勤。
 *
 * 注意：既有 isEmployeePresentOn（无记录=出勤）保持不动，供其他调用方兼容；
 * 批量生成/清理入口统一改用本函数。
 */
export function isEmployeePresentStrictOn(
  emp: { id: string },
  attendanceRecords: IAttendanceRecord[],
  year: number,
  month: number,
  day: number,
): boolean {
  const status = resolveDayPresence(emp, attendanceRecords, year, month, day);
  return status === 'full' || status === 'half';
}

// ==================== 初始演示数据 ====================
// 注意：构建期不再预填演示人员。新安装电脑首启 / localStorage 为空时，
// 也以空数组为初始状态，由用户自行录入真实数据（避免历史 INITIAL_EMPLOYEES
// 的 8 个模拟人员在所有客户端反复出现）。
// 该常量与 generateDemoAttendance 保留导出，仅供历史兼容与单元测试使用。
export const INITIAL_EMPLOYEES: IEmployee[] = [];
// 原 8 条假数据（王大伟、李小红等）已从源中删除，避免 grep 残留：
//   删前历史：emp001~emp008，对应 2026-09-13 之前的构建；之后由
//   cleanupLegacyMockEmployees (incrementalSyncService.ts) 防御性二次清理。

// ==================== 人员列表归一化 / 唯一主键（2026-12-17） ====================

/** 统一文本口径（去首尾与内部空白），用于身份比对 */
function normalizeIdentityText(value: string | undefined): string {
  return String(value ?? '').replace(/\s+/g, '').trim();
}

/** 是否占位/无效值（空、纯星号/横线） */
function isIdentityPlaceholder(value: string): boolean {
  return !value || /^[*·•\-—_]+$/.test(value);
}

/** 有效身份证号（18 位数字/X；占位符 `***` 不算） */
function validIdCardOf(emp: { idCard?: string }): string {
  const v = normalizeIdentityText(emp.idCard).toUpperCase();
  return v && !isIdentityPlaceholder(v) && /^\d{17}[\dX]$/.test(v) ? v : '';
}

/** 有效手机号（11 位数字；占位符 `***` 不算） */
function validPhoneOf(emp: { phone?: string }): string {
  const v = normalizeIdentityText(emp.phone).replace(/\D/g, '');
  return v.length === 11 ? v : '';
}

/** 姓名 + 主部门（身份证/电话都缺失时的兜底身份键） */
function nameDeptKeyOf(emp: { name?: string; department?: string }): string {
  const name = normalizeIdentityText(emp.name);
  if (!name) return '';
  return `${name}|${normalizeIdentityText(emp.department)}`;
}

/** 身份证去重键（有效 18 位才返回；占位符/无效返回空串） */
export function employeeIdCardKey(emp: { idCard?: string }): string {
  return validIdCardOf(emp);
}

/** 电话去重键（有效 11 位手机号才返回；占位符/无效返回空串） */
export function employeePhoneKey(emp: { phone?: string }): string {
  return validPhoneOf(emp);
}

/** 姓名 + 主部门身份键（身份证/电话都缺失时的兜底） */
export function employeeNameDeptKey(emp: { name?: string; department?: string }): string {
  return nameDeptKeyOf(emp);
}

/**
 * 人员列表归一化（幂等纯函数）
 *
 * 2026-12-17 需求调整：不再自动按身份证/电话/姓名合并人员。
 * 重复人员改由「重复人员处理」与「重复进厂检测」呈现给人工决定（不自动删除），
 * 这里只清理两类确定性脏数据：
 *   1. 非对象、无姓名的记录；
 *   2. 完全相同的副本（id/姓名/电话/身份证/主部门/岗位/入职日期全等）。
 *
 * 无变化时返回同一引用（调用方可用 `next !== prev` 判断是否需要落盘）。
 */
export function normalizeEmployeeList(list: IEmployee[]): IEmployee[] {
  if (!Array.isArray(list) || list.length === 0) return list;

  const seen = new Set<string>();
  const out: IEmployee[] = [];
  let changed = false;

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') {
      changed = true;
      continue;
    }
    const emp = raw as IEmployee;
    if (!String(emp.name ?? '').trim()) {
      changed = true;
      continue;
    }
    const signature = [
      emp.id, emp.name, emp.phone, emp.idCard, emp.department, emp.position, emp.hireDate,
    ].map((v) => String(v ?? '')).join('\u0001');
    if (seen.has(signature)) {
      changed = true;
      continue;
    }
    seen.add(signature);
    out.push(emp);
  }

  return changed ? out : list;
}

/**
 * 识别人员列表内部的重复人员（2026-12-17）
 *
 * 仅按「身份证号重复」「电话号码重复」两个维度识别：
 *   - 身份证只认有效 18 位，电话只认有效 11 位手机号，占位符（***）不参与；
 *   - 同名但身份证号不同 → 不判重复；
 *   - 只返回出现 ≥2 次的分组，组内保持原列表顺序。
 */
export function findDuplicateEmployeeGroups(list: IEmployee[]): {
  byIdCard: Map<string, IEmployee[]>;
  byPhone: Map<string, IEmployee[]>;
} {
  const idCards = new Map<string, IEmployee[]>();
  const phones = new Map<string, IEmployee[]>();

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const emp = raw as IEmployee;
    const idc = validIdCardOf(emp);
    if (idc) {
      const group = idCards.get(idc) ?? [];
      group.push(emp);
      idCards.set(idc, group);
    }
    const phone = validPhoneOf(emp);
    if (phone) {
      const group = phones.get(phone) ?? [];
      group.push(emp);
      phones.set(phone, group);
    }
  }

  const keepDuplicates = (groups: Map<string, IEmployee[]>) => {
    const result = new Map<string, IEmployee[]>();
    groups.forEach((group, key) => {
      if (group.length >= 2) result.set(key, group);
    });
    return result;
  };

  return { byIdCard: keepDuplicates(idCards), byPhone: keepDuplicates(phones) };
}

/**
 * 生成不重复的员工主键
 *
 * 旧规则 `emp${String(Date.now()).slice(-6)}` 只留毫秒时间戳后 6 位，
 * 约 16.7 分钟就循环一次：两个人先后录入会拿到同一个 id，勾选态、
 * 批量删除、考勤/计件关联全部会串在一起（2026-12-17 修复）。
 */
let employeeIdSeq = 0;
export function createEmployeeId(usedIds?: Iterable<string>): string {
  const used = usedIds ? new Set(usedIds) : null;
  for (let i = 0; i < 10000; i += 1) {
    employeeIdSeq = (employeeIdSeq + 1) % 1000000;
    const id = `emp_${Date.now()}_${employeeIdSeq}`;
    if (!used || !used.has(id)) return id;
  }
  return `emp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 生成某月日期数组 */
export function getMonthDays(year: number, month: number): string[] {
  const days: string[] = [];
  const date = new Date(year, month - 1, 1);
  while (date.getMonth() === month - 1) {
    days.push(
      `${year}-${String(month).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    );
    date.setDate(date.getDate() + 1);
  }
  return days;
}

/** 生成演示考勤数据（2026年7月） */
export function generateDemoAttendance(
  employees: IEmployee[],
  year: number,
  month: number
): IAttendanceRecord[] {
  const records: IAttendanceRecord[] = [];
  const days = getMonthDays(year, month);
  const statuses: AttendanceStatus[] = ['full', 'half', 'rest', 'leave', 'absent'];
  const weights = [0.75, 0.1, 0.05, 0.05, 0.05]; // 出勤概率权重

  employees.forEach((emp) => {
    // 如果已离职且离职日期在当月之前，不生成考勤
    if (emp.resignationDate) {
      const resign = new Date(emp.resignationDate);
      const monthStart = new Date(year, month - 1, 1);
      if (resign < monthStart) return;
    }

    days.forEach((day) => {
      const date = new Date(day);
      const dayOfWeek = date.getDay();

      // 周末休息
      if (dayOfWeek === 0 || dayOfWeek === 6) {
        records.push({ employeeId: emp.id, date: day, status: 'absent', overtimeHours: 0 });
        return;
      }

      // 如果当天在入职前或离职后
      const hire = new Date(emp.hireDate);
      if (date < hire) {
        records.push({ employeeId: emp.id, date: day, status: 'absent', overtimeHours: 0 });
        return;
      }
      if (emp.resignationDate) {
        const resign = new Date(emp.resignationDate);
        if (date > resign) {
          records.push({ employeeId: emp.id, date: day, status: 'absent', overtimeHours: 0 });
          return;
        }
      }

      // 随机生成出勤状态
      const rand = Math.random();
      let cum = 0;
      let status: AttendanceStatus = 'full';
      for (let i = 0; i < statuses.length; i++) {
        cum += weights[i];
        if (rand <= cum) {
          status = statuses[i];
          break;
        }
      }

      // 随机加班（仅出勤日可能加班）
      let overtime = 0;
      if (status === 'full' && Math.random() < 0.15) {
        overtime = Math.random() < 0.5 ? 2 : 4;
      }

      records.push({ employeeId: emp.id, date: day, status, overtimeHours: overtime });
    });
  });

  return records;
}

// ==================== 9. 产能数据 ====================

/** 菇类类型 */
export interface IMushroomType {
  /** 唯一标识 */
  id: string;
  /** 菇类名称（如 A菇、B菇、香菇） */
  name: string;
  /** 单价（元/kg） */
  price: number;
  /** 色卡颜色（关联看板分析图表），HEX 格式，默认 #3b82f6 */
  color: string;
}

/** 菇类配置 */
export interface IMushroomConfig {
  /** 菇类类型列表 */
  types: IMushroomType[];
}

/** 默认菇类配置 */
export const DEFAULT_MUSHROOM_CONFIG: IMushroomConfig = {
  types: [
    { id: 'a', name: 'A菇', price: 5, color: '#3b82f6' },
    { id: 'b', name: 'B菇', price: 4, color: '#22c55e' },
    { id: 'c', name: 'C菇', price: 3, color: '#f59e0b' },
  ],
};

/** 单日计件记录 */
export interface IPieceworkRecord {
  id: string;
  employeeId: string;
  date: string; // YYYY-MM-DD
  /** 各菇类产量 { [mushroomTypeId]: kg } */
  mushrooms: Record<string, number>;
  /** 备注（如班次信息） */
  remark?: string;
  /** 生育室房间号（单房间模式，兼容旧数据） */
  roomNumber?: string;
  /** 多生育室分产量记录（一个员工可同一天在多个生育室采菇） */
  roomOutputs?: IRoomOutput[];
}

/** 单个生育室的分产量记录 */
export interface IRoomOutput {
  /** 生育室房间号 */
  roomNumber: string;
  /** 各菇类产量 { [mushroomTypeId]: kg } */
  mushrooms: Record<string, number>;
}

/** 成品入库记录 */
export interface IFinishedProductRecord {
  /** 唯一标识 */
  id: string;
  /** 入库日期 YYYY-MM-DD */
  date: string;
  /** 库房号 */
  warehouseNumber: string;
  /** 各菇类入库量 { [mushroomTypeId]: kg } */
  mushrooms: Record<string, number>;
  /** 所属部门 */
  department: string;
}

/** 生成演示成品入库数据（基于计件记录模拟） */
export function generateDemoFinishedProduct(
  pieceworkRecords: IPieceworkRecord[],
  mushroomConfig: IMushroomConfig,
  year: number,
  month: number
): IFinishedProductRecord[] {
  if (!pieceworkRecords || pieceworkRecords.length === 0) return [];

  const records: IFinishedProductRecord[] = [];
  const dateMap = new Map<string, Map<string, Record<string, number>>>();

  // 按日期 + 房间号 汇总计件数据
  for (const pr of pieceworkRecords) {
    const date = pr.date;
    if (!date.startsWith(`${year}-${String(month).padStart(2, '0')}`)) continue;

    // 获取房间号
    const rooms = pr.roomOutputs && pr.roomOutputs.length > 0
      ? pr.roomOutputs.map((ro) => ro.roomNumber)
      : pr.roomNumber ? [pr.roomNumber] : [];

    for (const room of rooms) {
      if (!dateMap.has(date)) dateMap.set(date, new Map());
      const roomMap = dateMap.get(date)!;
      if (!roomMap.has(room)) roomMap.set(room, {});
      const mushrooms = roomMap.get(room)!;

      // 获取该房间的产量数据
      let roomMushrooms = pr.mushrooms;
      if (pr.roomOutputs && pr.roomOutputs.length > 0) {
        const roomOutput = pr.roomOutputs.find((ro) => ro.roomNumber === room);
        if (roomOutput) roomMushrooms = roomOutput.mushrooms;
      }

      for (const mt of mushroomConfig.types) {
        mushrooms[mt.id] = (mushrooms[mt.id] || 0) + (roomMushrooms[mt.id] || 0);
      }
    }
  }

  // 转成成品入库记录（模拟部分数据有微小差异以展示核对功能）
  for (const [date, roomMap] of dateMap) {
    for (const [room, mushrooms] of roomMap) {
      // 保留两位小数
      const rounded: Record<string, number> = {};
      for (const [key, val] of Object.entries(mushrooms)) {
        // 部分数据模拟差异：随机偏移 ±5%
        const diff = Math.random() < 0.3 ? (Math.random() > 0.5 ? 1.05 : 0.95) : 1.0;
        rounded[key] = Number((val * diff).toFixed(2));
      }
      records.push({
        id: `fp_${date}_${room}`,
        date,
        warehouseNumber: room,
        mushrooms: rounded,
        department: '生产部',
      });
    }
  }

  return records;
}

/** 班次类型 */
export type ShiftType = '白班' | '夜班';

/** 班次选项（与 ShiftType 同源），供批量新增等 UI 动态生成下拉，禁止硬编码班次字面量 */
export const SHIFT_TYPES: ShiftType[] = ['白班', '夜班'];

/** 班次配置项：为某班长在某日设定的班次 */
export interface IShiftEntry {
  /** 唯一标识 */
  id: string;
  /** 班长员工ID */
  leaderId: string;
  /** 班长姓名（冗余存储，便于显示） */
  leaderName: string;
  /** 日期 YYYY-MM-DD */
  date: string;
  /** 班次 */
  shift: ShiftType;
}

/** 班次配置集合 */
export interface IShiftConfig {
  /** 班次配置列表 */
  entries: IShiftEntry[];
}

/** 默认班次配置 */
export const DEFAULT_SHIFT_CONFIG: IShiftConfig = {
  entries: [],
};

/** 计算当日产量 */
export function calcDailyOutput(mushrooms: Record<string, number>): number {
  return Number(Object.values(mushrooms).reduce((s, v) => s + (v || 0), 0).toFixed(2));
}

/** 计算当日工资 */
export function calcDailyWage(
  mushrooms: Record<string, number>,
  config: IMushroomConfig
): number {
  return Number(
    config.types.reduce((sum, mt) => sum + (mushrooms[mt.id] || 0) * mt.price, 0).toFixed(2)
  );
}

/** 月度计件汇总条目 */
export interface IMonthlyPieceworkSummary {
  employeeId: string;
  name: string;
  department: string;
  /** 各菇类月产量 { [mushroomTypeId]: kg } */
  totals: Record<string, number>;
  totalOutput: number;
  totalWage: number;
  recordCount: number;
  /** 月度备注汇总（去重后的班次信息，以分号分隔） */
  remark?: string;
}

/** 计算月度计件汇总 */
export function calcMonthlyPiecework(
  records: IPieceworkRecord[],
  employees: IEmployee[],
  year: number,
  month: number,
  config: IMushroomConfig
): IMonthlyPieceworkSummary[] {
  const monthRecords = records.filter((r) => {
    const d = new Date(r.date);
    return d.getFullYear() === year && d.getMonth() + 1 === month;
  });

  return employees.map((emp) => {
    const empRecords = monthRecords.filter((r) => r.employeeId === emp.id);
    const totals: Record<string, number> = {};
    for (const mt of config.types) {
      totals[mt.id] = Number(empRecords.reduce((s, r) => {
        // 优先合并 roomOutputs，否则用 mushrooms
        if (r.roomOutputs && r.roomOutputs.length > 0) {
          return s + r.roomOutputs.reduce((rs, ro) => rs + (ro.mushrooms[mt.id] || 0), 0);
        }
        return s + (r.mushrooms[mt.id] || 0);
      }, 0).toFixed(2));
    }
    const totalOutput = calcDailyOutput(totals);
    const totalWage = calcDailyWage(totals, config);
    // 汇总备注：收集所有非空备注并去重
    const remarkSet = new Set<string>();
    empRecords.forEach((r) => {
      if (r.remark && r.remark.trim()) remarkSet.add(r.remark.trim());
    });
    const remark = remarkSet.size > 0 ? Array.from(remarkSet).join('；') : '';
    return {
      employeeId: emp.id,
      name: emp.name,
      department: emp.department,
      totals,
      totalOutput,
      totalWage,
      recordCount: empRecords.length,
      remark,
    };
  });
}

/** 旧记录 → 新记录迁移（mushroomA/B/C → mushrooms Record） */
export function migratePieceworkRecord(old: Record<string, any>): IPieceworkRecord | null {
  if (!old || !old.id) return null;
  // 已是新格式
  if (old.mushrooms && typeof old.mushrooms === 'object') {
    return old as IPieceworkRecord;
  }
  // 旧格式：mushroomA, mushroomB, mushroomC
  // date 规整为 YYYY-MM-DD（补零），否则按日查询 `r.date === dateStr` 会静默匹配失败
  return {
    id: old.id,
    employeeId: old.employeeId,
    date: normalizeDateStr(old.date),
    mushrooms: {
      a: Number(old.mushroomA || 0),
      b: Number(old.mushroomB || 0),
      c: Number(old.mushroomC || 0),
    },
  };
}

/** 旧配置 → 新配置迁移 */
export function migrateMushroomConfig(old: Record<string, any>): IMushroomConfig {
  /** 默认色卡，按索引分配 */
  const DEFAULT_COLORS = [
    '#3b82f6', '#22c55e', '#f59e0b', '#ef4444',
    '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16',
  ];
  if (old.types && Array.isArray(old.types)) {
    // 确保 color 字段存在（兼容旧数据）
    return {
      types: old.types.map((t: any, idx: number) => ({
        id: t.id || `mt${idx}`,
        name: t.name || '',
        price: t.price ?? 0,
        color: t.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length],
      })),
    };
  }
  return {
    types: [
      { id: 'a', name: old.nameA || 'A菇', price: Number(old.priceA || 5), color: DEFAULT_COLORS[0] },
      { id: 'b', name: old.nameB || 'B菇', price: Number(old.priceB || 4), color: DEFAULT_COLORS[1] },
      { id: 'c', name: old.nameC || 'C菇', price: Number(old.priceC || 3), color: DEFAULT_COLORS[2] },
    ],
  };
}

/** 班次配置迁移 */
export function migrateShiftConfig(old: Record<string, any>): IShiftConfig {
  if (old.entries && Array.isArray(old.entries)) {
    return old as IShiftConfig;
  }
  return { entries: [] };
}

// ==================== 生育室产能记录 ====================

/**
 * 生育室产能记录
 * 按 生育室号 + 采收日期 + 班次 维度记录各菇类产量
 */
export interface IRoomProductionRecord {
  /** 唯一标识 */
  id: string;
  /** 生育室号 */
  roomNumber: string;
  /** 采收日期 YYYY-MM-DD */
  date: string;
  /** 班次 */
  shift: ShiftType;
  /** 各菇类产量 { [mushroomTypeId]: kg } */
  mushrooms: Record<string, number>;
}

/** 生育室产能记录集合 */
export interface IRoomProductionConfig {
  records: IRoomProductionRecord[];
}

/** 默认生育室产能配置 */
export const DEFAULT_ROOM_PRODUCTION_CONFIG: IRoomProductionConfig = {
  records: [],
};

/** 生育室产能迁移 */
export function migrateRoomProductionConfig(old: Record<string, any>): IRoomProductionConfig {
  if (old.records && Array.isArray(old.records)) {
    return old as IRoomProductionConfig;
  }
  return { records: [] };
}

/**
 * 编号配置（库房号 + 生育室号批量设置）
 * 保存后，员工产能计件和成品入库的编号只能从下拉列表中选择
 */
/** 库房号-生育室号关联对（库房间号） */
export interface IWarehouseRoomPair {
  /** 库房号 */
  warehouseNumber: string;
  /** 生育室号 */
  roomNumber: string;
}

export interface INumberConfig {
  /** 库房号列表（含手动+批量缓存，供下拉使用） */
  warehouseNumbers: string[];
  /** 手动添加的库房号（仅列表展示用） */
  manualWarehouseNumbers: string[];
  /** 生育室号列表（缓存，供下拉使用） */
  roomNumbers: string[];
  /** 库房号-生育室号关联对（库房间号） */
  pairs: IWarehouseRoomPair[];
  /** 单独的生育室号（无对应库房号） */
  singleRooms: string[];
}

/** 默认编号配置 */
export const DEFAULT_NUMBER_CONFIG: INumberConfig = {
  warehouseNumbers: [],
  manualWarehouseNumbers: [],
  roomNumbers: [],
  pairs: [],
  singleRooms: [],
};

/** 编号配置迁移 */
export function migrateNumberConfig(old: Record<string, any>): INumberConfig {
  return {
    warehouseNumbers: Array.isArray(old.warehouseNumbers) ? old.warehouseNumbers : [],
    manualWarehouseNumbers: Array.isArray(old.manualWarehouseNumbers) ? old.manualWarehouseNumbers : [],
    roomNumbers: Array.isArray(old.roomNumbers) ? old.roomNumbers : [],
    pairs: Array.isArray(old.pairs) ? old.pairs : [],
    singleRooms: Array.isArray(old.singleRooms) ? old.singleRooms : [],
  };
}

/**
 * 生育室产能汇总行（按 生育室号 + 采收日期 分组）
 */
export interface IRoomProductionSummary {
  /** 生育室号 */
  roomNumber: string;
  /** 采收日期 */
  date: string;
  /** 合计产量（白班+夜班所有菇类之和） */
  totalOutput: number;
  /** 白班汇总 */
  dayShift: {
    /** 白班总产量 */
    total: number;
    /** 白班采菇人数 */
    workerCount: number;
    /** 各菇类产量 */
    mushrooms: Record<string, number>;
  } | null;
  /** 夜班汇总 */
  nightShift: {
    /** 夜班总产量 */
    total: number;
    /** 夜班采菇人数 */
    workerCount: number;
    /** 各菇类产量 */
    mushrooms: Record<string, number>;
  } | null;
}

/**
 * 计算生育室产能汇总
 * 按 生育室号 + 采收日期 分组，统计白班/夜班产量及采菇人数
 */
export function calcRoomProductionSummary(
  roomRecords: IRoomProductionRecord[],
  pieceworkRecords: IPieceworkRecord[],
  attendanceRecords: IAttendanceRecord[],
  employees: IEmployee[],
  mushroomConfig: IMushroomConfig
): IRoomProductionSummary[] {
  // 按 roomNumber + date 分组
  const groupMap = new Map<string, IRoomProductionRecord[]>();
  roomRecords.forEach((r) => {
    const key = `${r.roomNumber}_${r.date}`;
    if (!groupMap.has(key)) groupMap.set(key, []);
    groupMap.get(key)!.push(r);
  });

  const summaries: IRoomProductionSummary[] = [];

  groupMap.forEach((records, key) => {
    const [roomNumber, date] = key.split('_');
    const dayRecords = records.filter((r) => r.shift === '白班');
    const nightRecords = records.filter((r) => r.shift === '夜班');

    // 计算白班采菇人数：
    // 条件1: 员工产能计件中的备注列包含"白班"
    // 条件2: 关联采收日期
    // 条件3: 当日出勤人员(status === 'full' || 'half')
    const dayWorkerIds = new Set<string>();
    const dayPiecework = pieceworkRecords.filter(
      (r) => r.date === date && r.remark && r.remark.includes('白班')
    );
    dayPiecework.forEach((r) => {
      // 检查当日是否出勤
      const attendance = attendanceRecords.find(
        (a) => a.employeeId === r.employeeId && a.date === date
      );
      if (attendance && (attendance.status === 'full' || attendance.status === 'half')) {
        dayWorkerIds.add(r.employeeId);
      }
    });

    // 计算夜班采菇人数
    const nightWorkerIds = new Set<string>();
    const nightPiecework = pieceworkRecords.filter(
      (r) => r.date === date && r.remark && r.remark.includes('夜班')
    );
    nightPiecework.forEach((r) => {
      const attendance = attendanceRecords.find(
        (a) => a.employeeId === r.employeeId && a.date === date
      );
      if (attendance && (attendance.status === 'full' || attendance.status === 'half')) {
        nightWorkerIds.add(r.employeeId);
      }
    });

    // 计算各班次各菇类产量
    const calcShiftMushrooms = (shiftRecords: IRoomProductionRecord[]) => {
      const mushrooms: Record<string, number> = {};
      mushroomConfig.types.forEach((mt) => {
        mushrooms[mt.id] = Number(
          shiftRecords.reduce((s, r) => s + (r.mushrooms[mt.id] || 0), 0).toFixed(2)
        );
      });
      return mushrooms;
    };

    const dayMushrooms = calcShiftMushrooms(dayRecords);
    const nightMushrooms = calcShiftMushrooms(nightRecords);
    const dayTotal = calcDailyOutput(dayMushrooms);
    const nightTotal = calcDailyOutput(nightMushrooms);

    summaries.push({
      roomNumber,
      date,
      totalOutput: Number((dayTotal + nightTotal).toFixed(2)),
      dayShift: dayRecords.length > 0 || dayWorkerIds.size > 0 ? {
        total: dayTotal,
        workerCount: dayWorkerIds.size,
        mushrooms: dayMushrooms,
      } : null,
      nightShift: nightRecords.length > 0 || nightWorkerIds.size > 0 ? {
        total: nightTotal,
        workerCount: nightWorkerIds.size,
        mushrooms: nightMushrooms,
      } : null,
    });
  });

  // 按生育室号、日期排序
  summaries.sort((a, b) => {
    if (a.roomNumber !== b.roomNumber) return a.roomNumber.localeCompare(b.roomNumber);
    return a.date.localeCompare(b.date);
  });

  return summaries;
}

/**
 * 从员工产能计件记录中推导生育室产能汇总
 * 数据来源：pieceworkRecords 中的 roomOutputs / roomNumber + remark(班次信息)
 *
 * @param pieceworkRecords 员工产能计件记录
 * @param attendanceRecords 考勤记录（用于计算有效采菇人数）
 * @param mushroomConfig 菇类配置
 * @param year 筛选年
 * @param month 筛选月
 * @param day 筛选日（null 表示当月汇总）
 * @returns 按 生育室号 分组的产能汇总
 */
export function calcRoomProductionFromPiecework(
  pieceworkRecords: IPieceworkRecord[],
  attendanceRecords: IAttendanceRecord[],
  mushroomConfig: IMushroomConfig,
  year: number,
  month: number,
  day: number | null
): IRoomProductionSummary[] {
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  const targetDate = day
    ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    : '';

  // 筛选日期范围内的计件记录
  const filteredPiecework = pieceworkRecords.filter((r) => {
    if (day) return r.date === targetDate;
    return r.date.startsWith(monthPrefix);
  });

  // 按 roomNumber 分组，每组内按 shift 分白班/夜班
  // key: roomNumber, value: { day: {mushrooms, workerIds}, night: {mushrooms, workerIds}, dates: Set }
  interface RoomAgg {
    dayMushrooms: Record<string, number>;
    nightMushrooms: Record<string, number>;
    dayWorkerIds: Set<string>;
    nightWorkerIds: Set<string>;
    dates: Set<string>;
  }
  const roomMap = new Map<string, RoomAgg>();

  const initMushrooms = (): Record<string, number> => {
    const m: Record<string, number> = {};
    mushroomConfig.types.forEach((mt) => { m[mt.id] = 0; });
    return m;
  };

  const getOrCreateRoom = (roomNumber: string): RoomAgg => {
    if (!roomMap.has(roomNumber)) {
      roomMap.set(roomNumber, {
        dayMushrooms: initMushrooms(),
        nightMushrooms: initMushrooms(),
        dayWorkerIds: new Set(),
        nightWorkerIds: new Set(),
        dates: new Set(),
      });
    }
    return roomMap.get(roomNumber)!;
  };

  // 判断班次：从 remark 中提取
  const getShift = (remark: string | undefined): ShiftType | null => {
    if (!remark) return null;
    if (remark.includes('夜班')) return '夜班';
    if (remark.includes('白班')) return '白班';
    return null;
  };

  // 检查员工当日是否出勤
  const isPresent = (employeeId: string, date: string): boolean => {
    const att = attendanceRecords.find(
      (a) => a.employeeId === employeeId && a.date === date
    );
    return !!att && (att.status === 'full' || att.status === 'half');
  };

  filteredPiecework.forEach((r) => {
    const shift = getShift(r.remark);
    if (!shift) return; // 无班次信息则跳过

    const room = getOrCreateRoom('__pending__'); // 临时占位，后面替换
    void room; // 避免未使用

    // 从 roomOutputs 提取各生育室产量
    if (r.roomOutputs && r.roomOutputs.length > 0) {
      r.roomOutputs.forEach((ro) => {
        if (!ro.roomNumber.trim()) return; // 跳过未填房间号
        const roomAgg = getOrCreateRoom(ro.roomNumber.trim());
        roomAgg.dates.add(r.date);
        const targetMushrooms = shift === '白班' ? roomAgg.dayMushrooms : roomAgg.nightMushrooms;
        const targetWorkers = shift === '白班' ? roomAgg.dayWorkerIds : roomAgg.nightWorkerIds;
        mushroomConfig.types.forEach((mt) => {
          targetMushrooms[mt.id] = Number((targetMushrooms[mt.id] + (ro.mushrooms[mt.id] || 0)).toFixed(2));
        });
        if (isPresent(r.employeeId, r.date)) {
          targetWorkers.add(r.employeeId);
        }
      });
    } else if (r.roomNumber && r.roomNumber.trim()) {
      // 兼容旧数据：单房间模式
      const roomAgg = getOrCreateRoom(r.roomNumber.trim());
      roomAgg.dates.add(r.date);
      const targetMushrooms = shift === '白班' ? roomAgg.dayMushrooms : roomAgg.nightMushrooms;
      const targetWorkers = shift === '白班' ? roomAgg.dayWorkerIds : roomAgg.nightWorkerIds;
      mushroomConfig.types.forEach((mt) => {
        targetMushrooms[mt.id] = Number((targetMushrooms[mt.id] + (r.mushrooms[mt.id] || 0)).toFixed(2));
      });
      if (isPresent(r.employeeId, r.date)) {
        targetWorkers.add(r.employeeId);
      }
    }
  });

  // 删除临时占位
  roomMap.delete('__pending__');

  // 转换为 IRoomProductionSummary[]
  const summaries: IRoomProductionSummary[] = [];
  const dateLabel = day ? targetDate : `${year}年${month}月`;

  roomMap.forEach((agg, roomNumber) => {
    const dayTotal = calcDailyOutput(agg.dayMushrooms);
    const nightTotal = calcDailyOutput(agg.nightMushrooms);
    const hasDay = agg.dayWorkerIds.size > 0 || dayTotal > 0;
    const hasNight = agg.nightWorkerIds.size > 0 || nightTotal > 0;

    summaries.push({
      roomNumber,
      date: dateLabel,
      totalOutput: Number((dayTotal + nightTotal).toFixed(2)),
      dayShift: hasDay ? {
        total: dayTotal,
        workerCount: agg.dayWorkerIds.size,
        mushrooms: agg.dayMushrooms,
      } : null,
      nightShift: hasNight ? {
        total: nightTotal,
        workerCount: agg.nightWorkerIds.size,
        mushrooms: agg.nightMushrooms,
      } : null,
    });
  });

  // 按生育室号排序
  summaries.sort((a, b) => a.roomNumber.localeCompare(b.roomNumber));

  return summaries;
}

export function calcMonthlyAttendance(
  records: IAttendanceRecord[],
  employees: IEmployee[],
  year: number,
  month: number
): IMonthlyAttendance[] {
  // 2026-09-29 修复（假勤统计与智能考勤汇总不一致）：
  // 旧实现把当月【每条】记录都累计一次——历史数据中同一天存在重复记录时
  // （文本识别/导入/数据合并产生），出勤被重复累加（9 月出现"出勤 43 天"），
  // 加班也被重复累加；且内置 Math.random() 模拟缺卡/早退，数值非确定。
  // 现改为与智能考勤页 employeeSummaries 完全同口径：
  //   1) 按（员工 + 原始日期字符串）建索引，同一天多条记录后写覆盖（去重）；
  //   2) 只遍历当月 monthDays（YYYY-MM-DD 补零），与页面单元格取数一致；
  //   3) 出勤 full=1 / half=0.5；加班累加 overtimeHours；调休/请假按天。
  const monthDays = getMonthDays(year, month);

  // 单遍构建：员工 → (日期 → 记录)，后写覆盖（与考勤页 recordMap 同规则）
  const recordsByEmployee = new Map<string, Map<string, IAttendanceRecord>>();
  for (const r of records) {
    const dateKey = String(r.date ?? '').trim();
    if (!dateKey) continue;
    let empMap = recordsByEmployee.get(r.employeeId);
    if (!empMap) {
      empMap = new Map();
      recordsByEmployee.set(r.employeeId, empMap);
    }
    empMap.set(dateKey, r);
  }

  const result: IMonthlyAttendance[] = [];

  employees.forEach((emp) => {
    const empMap = recordsByEmployee.get(emp.id);

    let presentDays = 0;
    let totalOvertimeHours = 0;
    const missedClockIns = 0;
    let leaveDays = 0;
    const earlyLeaveCount = 0;
    let restHours = 0;
    let restDays = 0;

    if (empMap) {
      // 只统计当月 monthDays 内的记录（与智能考勤汇总列同口径）
      for (const day of monthDays) {
        const rec = empMap.get(day);
        if (!rec) continue;
        if (rec.status === 'full') presentDays += 1;
        if (rec.status === 'half') presentDays += 0.5;
        if (rec.status === 'rest') {
          restHours += 8; // 兼容字段：调休按 8 小时/天折算
          restDays += 1; // 调休按「天」采集
        }
        if (rec.status === 'leave') leaveDays += 1;
        totalOvertimeHours += rec.overtimeHours || 0;
      }
    }

    result.push({
      employeeId: emp.id,
      year,
      month,
      presentDays,
      totalOvertimeHours,
      missedClockIns,
      leaveDays,
      earlyLeaveCount,
      restHours,
      restDays,
    });
  });

  return result;
}

// ==================== 假勤统计 · 假期累计（2026-12-13 新增） ====================

/**
 * 每月调休额度（天）—— 文员及以上人员每月 4 天调休额度，**请假日也占用该额度**。
 * 口径来自业务方 2026-12-13 的说明：「每月4天调休（包括请假）」。
 */
export const MONTHLY_LEAVE_QUOTA_DAYS = 4;

/**
 * 享受假期累计的岗位（文员以上人员）：文员、班长、主管。
 * 岗位字段来自员工档案「职位/岗位」，允许带前后缀（如「生产部主管」），
 * 因此用「归一化后包含」的方式匹配。
 */
export const LEAVE_BALANCE_POSITIONS = ['文员', '班长', '主管'];

/** 「假期累计」一行数据 */
export interface ILeaveBalanceRow {
  employeeId: string;
  name: string;
  department: string;
  position: string;
  /** 上月末剩余（天） */
  prevMonthRemaining: number;
  /** 当月剩余（天）＝ 当月额度 − 当月已用 */
  currentMonthRemaining: number;
  /** 截至当月的累计剩余未调休（天） */
  totalRemaining: number;
  /** 当月已占用额度（调休 + 请假，天） */
  usedDays: number;
  /** 累计起点（yyyy-MM），无数据时为空 */
  startMonth: string;
}

/** 岗位归一化：去空格 / 全角转半角 / 去掉常见分隔符 */
function normalizePositionText(s: string): string {
  return String(s || '')
    .replace(/[\s　]/g, '')
    .replace(/[（(].*?[)）]/g, '')
    .trim();
}

/** 判断岗位是否属于「文员以上」（文员 / 班长 / 主管） */
export function isLeaveBalancePosition(position: string): boolean {
  const p = normalizePositionText(position);
  if (!p) return false;
  return LEAVE_BALANCE_POSITIONS.some((k) => p.includes(k));
}

/** 解析 yyyy-MM / yyyy-MM-dd → { year, month }；失败返回 null */
function parseYearMonth(dateStr: string): { year: number; month: number } | null {
  const s = String(dateStr || '').trim();
  const m = s.match(/^(\d{4})\D?(\d{1,2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return null;
  return { year, month };
}

/**
 * 计算「假期累计」（文员以上人员每月 4 天调休额度，含请假）。
 *
 * 口径说明：
 *  1. 每月获得 4 天额度；**调休（rest）与请假（leave）都占用额度**；
 *  2. 余额**跨月结转**（未调休的天数可以留到以后用）：
 *       上月剩余 ＝ 上月末余额
 *       当月剩余 ＝ 当月末余额 − 上月末余额
 *       总剩余未调休 ＝ 当月末余额（可为负，表示当月透支）
 *  3. 累计起点 = max(入职月份, 最早有考勤记录的月份)：
 *     没有考勤数据的历史月份不计入，避免额度虚高；
 *  4. 离职当月仍计满月，其后不再累计；
 *  5. 半天（half）按 0.5 天计（调休 / 请假均折算）。
 */
export function calcLeaveBalance(
  records: IAttendanceRecord[],
  employees: IEmployee[],
  year: number,
  month: number,
  options?: { quotaDays?: number },
): ILeaveBalanceRow[] {
  const quota = options?.quotaDays ?? MONTHLY_LEAVE_QUOTA_DAYS;

  // 员工 → 日期 → 记录（同 calcMonthlyAttendance 的去重口径：后写覆盖）
  const recordsByEmployee = new Map<string, Map<string, IAttendanceRecord>>();
  for (const r of records) {
    const dateKey = String(r.date ?? '').trim();
    if (!dateKey) continue;
    let empMap = recordsByEmployee.get(r.employeeId);
    if (!empMap) {
      empMap = new Map();
      recordsByEmployee.set(r.employeeId, empMap);
    }
    empMap.set(dateKey, r);
  }

  const rows: ILeaveBalanceRow[] = [];

  for (const emp of employees) {
    if (!isLeaveBalancePosition(emp.position)) continue;

    const empMap = recordsByEmployee.get(emp.id);

    // 累计起点：入职月 与 最早考勤记录月 取较晚者
    const hire = parseYearMonth(emp.hireDate || '');
    let earliestRecord: { year: number; month: number } | null = null;
    if (empMap) {
      for (const dateKey of empMap.keys()) {
        const ym = parseYearMonth(dateKey);
        if (!ym) continue;
        if (
          !earliestRecord ||
          ym.year < earliestRecord.year ||
          (ym.year === earliestRecord.year && ym.month < earliestRecord.month)
        ) {
          earliestRecord = ym;
        }
      }
    }
    if (!hire && !earliestRecord) continue; // 无入职日期也无记录，无法起算

    let startYear: number;
    let startMonth: number;
    if (hire && earliestRecord) {
      if (hire.year > earliestRecord.year) {
        startYear = hire.year;
        startMonth = hire.month;
      } else if (earliestRecord.year > hire.year) {
        startYear = earliestRecord.year;
        startMonth = earliestRecord.month;
      } else {
        startYear = hire.year;
        startMonth = Math.max(hire.month, earliestRecord.month);
      }
    } else if (hire) {
      startYear = hire.year;
      startMonth = hire.month;
    } else {
      startYear = earliestRecord!.year;
      startMonth = earliestRecord!.month;
    }

    // 终点：当月 与 离职月 取较早者
    const resign = parseYearMonth(emp.resignationDate || emp.absenceDate || '');
    let endYear = year;
    let endMonth = month;
    if (resign) {
      const resignBefore =
        resign.year < year || (resign.year === year && resign.month <= month);
      if (resignBefore) {
        endYear = resign.year;
        endMonth = resign.month;
      }
    }
    if (endYear < startYear || (endYear === startYear && endMonth < startMonth)) continue;

    // 逐月滚动
    let balance = 0;
    let balanceBeforeCurrent = 0; // 当月月初余额（= 上月末余额）
    let currentMonthRemaining = 0;
    let usedDays = 0;
    let currentProcessed = false;

    let curY = startYear;
    let curM = startMonth;
    while (curY < endYear || (curY === endYear && curM <= endMonth)) {
      // 该月已用额度：调休 + 请假（半天计 0.5）
      let used = 0;
      if (empMap) {
        for (const day of getMonthDays(curY, curM)) {
          const rec = empMap.get(day);
          if (!rec) continue;
          if (rec.status === 'rest') used += 1;
          else if (rec.status === 'leave') used += 1;
          else if (rec.status === 'half') used += 0.5;
        }
      }
      if (curY === year && curM === month) {
        balanceBeforeCurrent = balance;
        usedDays = used;
        currentMonthRemaining = quota - used;
        currentProcessed = true;
      }
      balance = balance + quota - used;

      curM += 1;
      if (curM > 12) {
        curM = 1;
        curY += 1;
      }
    }

    rows.push({
      employeeId: emp.id,
      name: emp.name,
      department: emp.department,
      position: emp.position,
      // 已离职（累计区间早于当月）时：上月剩余取最后一个月末余额，当月剩余为 0
      prevMonthRemaining: currentProcessed ? balanceBeforeCurrent : balance,
      currentMonthRemaining: currentProcessed ? currentMonthRemaining : 0,
      totalRemaining: balance,
      usedDays,
      startMonth: `${startYear}-${String(startMonth).padStart(2, '0')}`,
    });
  }

  rows.sort(
    (a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name, 'zh-CN'),
  );
  return rows;
}
