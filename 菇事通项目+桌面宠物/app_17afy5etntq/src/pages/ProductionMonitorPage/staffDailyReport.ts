/**
 * 鹿茸菇人员日报（2026-10-14 新增，生产监测-监测看板「员工一览」复制功能）
 *
 * 口径（用户 2026-10-14 定案）：
 *  - 统计范围：仅「鹿茸菇生产部」人员（department 以「鹿茸菇生产部」开头，
 *    含「鹿茸菇生产部：一阶段 / 二阶段 / 三阶段 / 四阶段」子部门写法）；
 *  - 基准日：由调用方传入（复制前手动选日期，默认北京时间今天）；
 *  - 昨日在职：基准日的前一天「已入职且未离职」的人数；
 *  - 离职：离职日期 = 基准日的人员；
 *  - 脱岗：基准日「在职（未离职）且考勤状态 = 缺勤(absent)」的人员
 *    （人员档案无「脱岗」字段，用户指定以考勤缺勤判定；
 *     另加「当日在职」收窄：已离职人员的考勤记录常残留为「缺勤」，
 *     若不收窄会与「离职」重复扣减，导致「今日在职」公式失准 —— 2026-10-14 真实数据核验后定案）；
 *  - 新入职：入职日期 = 基准日的人员；
 *  - 今日在职 = 昨日在职 - 离职 & 异动合计（离职 + 脱岗）+ 新入职合计；
 *  - 各阶段在职人员数量：按部门后缀归口（一阶段装袋 / 二阶段接种 / 三阶段搔菌 / 四阶段），
 *    四阶段再按岗位拆分三行（2026-11-05 定案）：
 *    「切根分选工」= 采收、「烘干包装工」= 烘干包装、其余岗位 = 辅助工；
 *  - 部门合计 / 男工 / 女工：与各阶段同一在职口径（含厂长、主管、文员等不属于任何阶段的人员）。
 *
 * 纯函数模块：不依赖 React / 存储，便于交叉验证与单测。
 */

import {
  parseResignationDate,
  type IAttendanceRecord,
  type IEmployee,
} from '@/data/personnel';

/** 报表阶段分组键 */
export type StageGroupKey = 'st4_harvest' | 'st4_dry' | 'st4_aux' | 'st3' | 'st2' | 'st1';

/** 阶段分组显示名（与用户报表模板逐字一致） */
export const STAGE_GROUP_LABELS: Record<StageGroupKey, string> = {
  st4_harvest: '四阶段采收',
  st4_dry: '四阶段烘干包装',
  st4_aux: '四阶段辅助工',
  st3: '三阶段搔菌',
  st2: '二阶段接种',
  st1: '一阶段装袋',
};

/** 报表输出顺序（与用户模板一致：四阶段三类 → 三 → 二 → 一） */
export const STAGE_GROUP_ORDER: StageGroupKey[] = [
  'st4_harvest',
  'st4_dry',
  'st4_aux',
  'st3',
  'st2',
  'st1',
];

/**
 * 四阶段岗位归口（2026-11-05 用户定案，见需求图 8/9/10）：
 *  - 采收：岗位为「切根分选工」
 *  - 烘干包装：岗位为「烘干包装工」
 *  - 辅助工：四阶段中除上述两个岗位之外的全部岗位
 */
export const ST4_HARVEST_POSITION = '切根分选工';
export const ST4_DRY_POSITION = '烘干包装工';

/** 是否为鹿茸菇生产部人员（含「鹿茸菇生产部：X阶段」子部门写法） */
export function isLrProductionEmployee(emp: { department?: string }): boolean {
  return (emp.department || '').trim().startsWith('鹿茸菇生产部');
}

/**
 * 将「部门 + 岗位」归口到报表阶段分组。
 *
 * - 「…：四阶段」→ 岗位「切根分选工」= 采收；「烘干包装工」= 烘干包装；其余 = 辅助工
 * - 「…：三阶段」→ 三阶段搔菌
 * - 「…：二阶段」→ 二阶段接种
 * - 「…：一阶段」→ 一阶段装袋
 * - 其余（如仅「鹿茸菇生产部」的厂长/主管/文员）返回 null，不计入任何阶段行（但计入部门合计/男工/女工）
 */
export function classifyStageGroup(
  department: string,
  position: string,
): StageGroupKey | null {
  const dept = (department || '').trim();
  const pos = (position || '').trim();
  if (dept.includes('四阶段')) {
    if (pos === ST4_HARVEST_POSITION || pos.includes('切根分选')) return 'st4_harvest';
    if (pos === ST4_DRY_POSITION || pos.includes('烘干包装')) return 'st4_dry';
    return 'st4_aux';
  }
  if (dept.includes('三阶段')) return 'st3';
  if (dept.includes('二阶段')) return 'st2';
  if (dept.includes('一阶段')) return 'st1';
  return null;
}

/** 日期 → YYYY-MM-DD（本地时区，与项目既有口径一致） */
function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 解析入职/离职日期（复用项目统一的宽松解析器），无法解析返回 null */
function parseLooseDate(s: string | undefined): Date | null {
  return parseResignationDate(s || '');
}

/**
 * 员工在某日是否「在职」：已入职（入职日期为空视作已入职）且未离职（离职当日视为已离职）。
 * 与 isEmployeeActiveOn 的差异：额外纳入「入职日期」判定，保证
 * 「昨日在职 - 异动 + 新入职 = 今日在职」自洽。
 */
function isEmployedOn(emp: IEmployee, dayKey: string): boolean {
  const hire = parseLooseDate(emp.hireDate);
  if (hire && toDateKey(hire) > dayKey) return false;
  const resign = parseLooseDate(emp.resignationDate);
  if (resign && toDateKey(resign) <= dayKey) return false;
  return true;
}

/** 员工在某日的考勤状态（无记录返回 null） */
function attendanceStatusOn(
  attendanceRecords: IAttendanceRecord[],
  employeeId: string,
  dayKey: string,
): string | null {
  const rec = attendanceRecords.find(
    (r) => r.employeeId === employeeId && r.date === dayKey,
  );
  return rec ? rec.status : null;
}

/** 姓名列表 → 「A、B、C、」；空列表返回「无」 */
function joinNames(names: string[]): string {
  const cleaned = names.map((n) => (n || '').trim()).filter(Boolean);
  if (cleaned.length === 0) return '无';
  return `${cleaned.join('、')}、`;
}

export interface StaffDailyReportInput {
  /** 鹿茸菇人员档案（内部仍会按「鹿茸菇生产部」前缀过滤） */
  employees: IEmployee[];
  /** 鹿茸菇考勤记录 */
  attendanceRecords: IAttendanceRecord[];
  /** 基准日 */
  year: number;
  month: number;
  day: number;
}

export interface StaffDailyReportResult {
  /** 可直接复制的纯文本报表 */
  text: string;
  /** 基准日 YYYY-MM-DD */
  dateKey: string;
  yesterdayActive: number;
  resignedNames: string[];
  absentNames: string[];
  newHireNames: string[];
  /** 离职 & 异动合计 = 离职 + 脱岗 */
  changeTotal: number;
  newHireTotal: number;
  todayActive: number;
  /** 各阶段在职（按岗位归口，不含厂长/主管/文员） */
  stageCounts: Record<StageGroupKey, number>;
  /** 部门合计在职（含厂长/主管/文员 + 一阶段至四阶段） */
  companyTotal: number;
  /** 男工人数（与部门合计同口径） */
  maleCount: number;
  /** 女工人数（与部门合计同口径） */
  femaleCount: number;
}

/** 按性别统计（性别为空时不计入男/女，避免虚增） */
function countByGender(emps: IEmployee[]): { male: number; female: number } {
  let male = 0;
  let female = 0;
  for (const e of emps) {
    if (e.gender === '男') male += 1;
    else if (e.gender === '女') female += 1;
  }
  return { male, female };
}

/** 生成「鹿茸菇人员日报」纯文本 */
export function buildStaffDailyReport(
  input: StaffDailyReportInput,
): StaffDailyReportResult {
  const { employees, attendanceRecords, year, month, day } = input;
  const scope = employees.filter(isLrProductionEmployee);

  const dayKey = toDateKey(new Date(year, month - 1, day));
  const yesterdayKey = toDateKey(new Date(year, month - 1, day - 1));

  // 离职（离职日期 = 基准日）
  const resignedNames = scope
    .filter((e) => {
      const d = parseLooseDate(e.resignationDate);
      return !!d && toDateKey(d) === dayKey;
    })
    .map((e) => e.name);

  // 脱岗（基准日在职 且 当日考勤 = 缺勤）
  const absentNames = scope
    .filter(
      (e) =>
        isEmployedOn(e, dayKey) &&
        attendanceStatusOn(attendanceRecords, e.id, dayKey) === 'absent',
    )
    .map((e) => e.name);

  // 新入职（入职日期 = 基准日）
  const newHireNames = scope
    .filter((e) => {
      const d = parseLooseDate(e.hireDate);
      return !!d && toDateKey(d) === dayKey;
    })
    .map((e) => e.name);

  const yesterdayActive = scope.filter((e) => isEmployedOn(e, yesterdayKey)).length;
  const changeTotal = resignedNames.length + absentNames.length;
  const newHireTotal = newHireNames.length;
  const todayActive = yesterdayActive - changeTotal + newHireTotal;

  // 各阶段在职：基准日在职（已入职且未离职）且当日非缺勤，按部门归口
  const stageCounts: Record<StageGroupKey, number> = {
    st4_harvest: 0,
    st4_dry: 0,
    st4_aux: 0,
    st3: 0,
    st2: 0,
    st1: 0,
  };
  /** 当日在职人员（部门合计 = 含厂长/主管/文员 + 一阶段至四阶段） */
  const activeToday: IEmployee[] = [];
  for (const e of scope) {
    if (!isEmployedOn(e, dayKey)) continue;
    if (attendanceStatusOn(attendanceRecords, e.id, dayKey) === 'absent') continue;
    activeToday.push(e);
    const g = classifyStageGroup(e.department, e.position);
    if (g) stageCounts[g] += 1;
  }
  const companyTotal = activeToday.length;
  const { male: maleCount, female: femaleCount } = countByGender(activeToday);

  const [y, m, d] = dayKey.split('-');
  const lines: string[] = [
    `${y}/${m}/${d}｜鹿茸菇人员日报`,
    `昨日在职：${yesterdayActive} 人`,
    `📌离职 & 异动（具体人员姓名：离职：${joinNames(resignedNames)}脱岗：${joinNames(absentNames)}）`,
    `离职 & 异动：合计：${changeTotal}人`,
    `📌新入职（入职：${newHireTotal}人；新入职：${joinNames(newHireNames).replace(/、$/, '')}）`,
    `新入职合计：${newHireTotal}人；`,
    `✅今日在职 = 昨日在职 - 异动合计 + 新入职合计 = ${todayActive}人`,
    `各阶段在职人员数量：`,
    `鹿茸菇生产部（含厂长、主管、文员、一阶段至四阶段）：${companyTotal}人`,
    `男工：${maleCount}人；`,
    `女工：${femaleCount}人；`,
    ...STAGE_GROUP_ORDER.map(
      (k) => `${STAGE_GROUP_LABELS[k]}：${stageCounts[k]}人`,
    ),
  ];

  return {
    text: lines.join('\n'),
    dateKey: dayKey,
    yesterdayActive,
    resignedNames,
    absentNames,
    newHireNames,
    changeTotal,
    newHireTotal,
    todayActive,
    stageCounts,
    companyTotal,
    maleCount,
    femaleCount,
  };
}
