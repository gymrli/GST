import type { IEmployee } from './personnel';

export type SortMode = 'default' | 'manual';

export interface EmployeeSortConfig {
  mode: SortMode;
  /** 手动排序的姓名列表（按优先级顺序） */
  manualOrder: string[];
}

/** localStorage key for sort config */
const SORT_CONFIG_KEY = 'employee_sort_config';

/** 加载排序配置 */
export function loadSortConfig(): EmployeeSortConfig {
  try {
    const raw = localStorage.getItem(SORT_CONFIG_KEY);
    if (raw) {
      const config = JSON.parse(raw);
      if (config && (config.mode === 'default' || config.mode === 'manual')) {
        return {
          mode: config.mode,
          manualOrder: Array.isArray(config.manualOrder) ? config.manualOrder : [],
        };
      }
    }
  } catch {}
  return { mode: 'default', manualOrder: [] };
}

/** 保存排序配置 */
export function saveSortConfig(config: EmployeeSortConfig): void {
  try {
    localStorage.setItem(SORT_CONFIG_KEY, JSON.stringify(config));
  } catch {}
}

/* ============================================================
 * 默认排序（2026-12-12 按用户口径重写）
 *
 * 真实数据的组织方式是「主部门 + 子部门都写在 department 里」：
 *   鹿茸菇生产部                    ← 主部门直属（厂长 / 主管 / 生产文员）
 *   鹿茸菇生产部：一阶段 … 四阶段     ← 子部门（全角冒号）
 *
 * 因此排序必须**优先看 department 里的阶段**，不能靠岗位名猜阶段
 * （一阶段也有叉车工，按岗位猜会把一阶段的人排到四阶段去）。
 *
 * 顺序：
 *   1. 已离职排最后（离职内部按离职日期升序）
 *   2. 总经办 → 鹿茸菇生产部（直属 → 一阶段 → 二阶段 → 三阶段 → 四阶段）
 *      → 双孢菇生产部（同样按子部门） → 其它部门
 *   3. 主部门直属按岗位：厂长 → 主管 → 生产文员 → 其它
 *   4. 各子部门内按岗位：
 *      班长 → *数据* → 烘干包装工 → *叉车* → *打包* → *机器* → *操作*
 *      → *切根分选* → *菌皮* → *普工* → *接种* → *卫生* → *搅拌*
 *      → *装袋* → *挑选* → *粉碎* → *配料*
 *   5. 同岗位内按入职日期升序（新入职依次往后），再按姓名
 *
 * 人员信息 / 智能考勤 / 总工资核算 / 出勤查询浮窗都走这一个函数，
 * 三处顺序自然一致。
 * ============================================================ */

/** 部门不在上面几类时的兜底顺序（保持历史口径，数字越大越靠后） */
const DEPARTMENT_ORDER: Record<string, number> = {
  '总经办': -10,
  '仓储部': 110,
  '质检部': 120,
  '研发部': 130,
  '采购部': 140,
  '销售部': 150,
  '财务部': 160,
  '行政部': 170,
  '人事部': 180,
  '设备部': 190,
  '工程部': 200,
};

/** 阶段中文 → 数字 */
const STAGE_NUM: Record<string, 1 | 2 | 3 | 4> = { '一': 1, '二': 2, '三': 3, '四': 4 };

/**
 * 从部门名解析子部门阶段
 * @returns 1-4；部门是主部门直属（无阶段）返回 0；完全不是生产部门返回 null
 */
export function parseStageFromDepartment(department: string): 0 | 1 | 2 | 3 | 4 | null {
  const d = (department || '').trim();
  if (!d) return null;
  if (!/鹿茸菇|双孢菇|生产部/.test(d)) return null;
  const m = d.match(/([一二三四])阶段/);
  if (!m) return 0; // 主部门直属
  return STAGE_NUM[m[1]] ?? 0;
}

/** 部门排序权重（越小越靠前） */
function departmentRank(department: string): number {
  const d = (department || '').trim();
  if (!d) return 900;
  if (Object.prototype.hasOwnProperty.call(DEPARTMENT_ORDER, d)) return DEPARTMENT_ORDER[d];

  const stage = parseStageFromDepartment(d);
  if (/鹿茸菇/.test(d)) {
    // 直属 0，一阶段 1 … 四阶段 4
    return stage === null ? 40 : stage;
  }
  if (/双孢菇/.test(d)) {
    return stage === null ? 20 : 20 + stage;
  }
  if (/生产部/.test(d)) {
    return stage === null ? 40 : 40 + stage;
  }
  return 1000;
}

/** 主部门直属岗位顺序：厂长 → 主管 → 生产文员 → 其它 */
const MAIN_POSITION_ORDER: RegExp[] = [/厂长/, /主管/, /文员/];

/**
 * 子部门内岗位顺序（用户 2026-12-12 给定）：
 * 班长、*数据*、烘干包装工、*叉车*、*打包*、*机器*、*操作*、*切根分选*、
 * *菌皮*、*普工*、*接种*、*卫生*、*搅拌*、*装袋*、*挑选*、*粉碎*、*配料*
 */
const SUB_POSITION_ORDER: RegExp[] = [
  /班长/,
  /数据/,
  /烘干|包装/,
  /叉车|铲车|堆高车/,
  /打包/,
  /机器/,
  /操作/,
  /切根|分选/,
  /菌皮/,
  /普工/,
  /接种/,
  /卫生/,
  /搅拌/,
  /装袋/,
  /挑选/,
  /粉碎/,
  /配料/,
];

/** 主部门直属岗位排序号，未匹配返回 9 */
function mainPositionRank(position: string): number {
  const p = (position || '').trim();
  if (!p) return 9;
  for (let i = 0; i < MAIN_POSITION_ORDER.length; i += 1) {
    if (MAIN_POSITION_ORDER[i].test(p)) return i;
  }
  return 9;
}

/** 子部门岗位排序号，未匹配返回 99（排在已知岗位之后，但仍在同一子部门内） */
function subPositionRank(position: string): number {
  const p = (position || '').trim();
  if (!p) return 99;
  for (let i = 0; i < SUB_POSITION_ORDER.length; i += 1) {
    if (SUB_POSITION_ORDER[i].test(p)) return i;
  }
  return 99;
}

/** 判断员工是否已离职：resignationDate 必须是有效的非空日期字符串 */
function isResigned(emp: IEmployee): boolean {
  const s = (emp.resignationDate || '').trim();
  return s.length > 0 && !isNaN(new Date(s).getTime());
}

/** 按入职日期升序比较（新入职往后），入职日期相同按姓名 */
function compareByHireDate(a: IEmployee, b: IEmployee): number {
  const aHire = a.hireDate || '';
  const bHire = b.hireDate || '';
  if (aHire !== bHire) return aHire.localeCompare(bHire);
  return a.name.localeCompare(b.name, 'zh-CN');
}

/**
 * 根据员工推断子部门阶段（优先部门字段，回退岗位关键词）
 *
 * 供业务逻辑（计件、检测、监测）复用：数据里 department 已经写明「：X阶段」，
 * 用它比用岗位名猜更准（一阶段和四阶段都有叉车工）。
 */
export function inferStageFromEmployee(emp: IEmployee): number {
  const byDept = parseStageFromDepartment(emp.department || '');
  if (byDept === null) return inferStageFromPosition(emp.position || '');
  return byDept === 0 ? 99 : byDept;
}

/**
 * 智能默认排序：部门 + 子部门 + 岗位 + 入职日期
 *
 * @param employees 待排序员工列表
 * @returns 排序后的员工列表
 */
export function sortEmployeesByDepartmentAndPosition(
  employees: IEmployee[],
): IEmployee[] {
  return [...employees].sort((a, b) => {
    // 1. 已离职排最后
    const aResigned = isResigned(a);
    const bResigned = isResigned(b);
    if (aResigned !== bResigned) return aResigned ? 1 : -1;
    if (aResigned && bResigned) {
      const aDate = (a.resignationDate || '').trim();
      const bDate = (b.resignationDate || '').trim();
      if (aDate !== bDate) return aDate.localeCompare(bDate);
      return a.name.localeCompare(b.name, 'zh-CN');
    }

    // 2. 部门 / 子部门顺序
    const aDept = departmentRank(a.department);
    const bDept = departmentRank(b.department);
    if (aDept !== bDept) return aDept - bDept;

    // 3. 岗位顺序：主部门直属（厂长/主管/文员）与子部门内部各用一套
    const aStage = parseStageFromDepartment(a.department || '');
    const bStage = parseStageFromDepartment(b.department || '');
    const aIsSub = aStage !== null && aStage > 0;
    const bIsSub = bStage !== null && bStage > 0;

    if (aIsSub !== bIsSub) return aIsSub ? 1 : -1;

    if (aIsSub && bIsSub) {
      const aPos = subPositionRank(a.position || '');
      const bPos = subPositionRank(b.position || '');
      if (aPos !== bPos) return aPos - bPos;
    } else if (!aIsSub && !bIsSub) {
      // 同一主部门（或同一非生产部门）
      if (aDept < 40 && bDept < 40) {
        const aPos = mainPositionRank(a.position || '');
        const bPos = mainPositionRank(b.position || '');
        if (aPos !== bPos) return aPos - bPos;
      } else {
        const aPos = (a.position || '').trim();
        const bPos = (b.position || '').trim();
        if (aPos !== bPos) return aPos.localeCompare(bPos, 'zh-CN');
      }
    }

    // 4. 同岗位内按入职日期
    return compareByHireDate(a, b);
  });
}

/**
 * 岗位 → 生产阶段 的映射（仅用于「没有部门信息」的老数据兜底推断）
 *
 * 2026-12-12：默认排序已改为优先读 department 里的「：X阶段」，
 * 这里保留给 inferStageFromEmployee 兜底，以及既有的计件/检测逻辑使用。
 */
const POSITION_STAGE_PATTERNS: { keywords: RegExp; stage: 1 | 2 | 3 | 4 }[] = [
  // 一阶段
  { keywords: /锅炉/, stage: 1 },
  { keywords: /料场|原料场/, stage: 1 },
  { keywords: /粉碎/, stage: 1 },
  { keywords: /配料/, stage: 1 },
  { keywords: /装袋/, stage: 1 },
  { keywords: /灭菌/, stage: 1 },
  // 二阶段
  { keywords: /冷却|降温/, stage: 2 },
  { keywords: /下架|撤架/, stage: 2 },
  { keywords: /接种/, stage: 2 },
  { keywords: /上架|放架/, stage: 2 },
  { keywords: /前培/, stage: 2 },
  { keywords: /后培/, stage: 2 },
  { keywords: /搔菌.*下架|搔菌下架/, stage: 2 },
  { keywords: /搔菌.*转运|搔菌转运/, stage: 2 },
  // 三阶段（搔菌，需在二阶段搔菌相关岗位之后匹配）
  { keywords: /搔菌/, stage: 3 },
  // 四阶段
  { keywords: /叉车|铲车|堆高车/, stage: 4 },
  { keywords: /切根|分选/, stage: 4 },
  { keywords: /切菇|数据统计/, stage: 4 },
  { keywords: /烘干|包装/, stage: 4 },
  { keywords: /破碎机|破碎/, stage: 4 },
];

/** 根据员工岗位推断其所属生产阶段（1~4），无法识别返回 99 */
export function inferStageFromPosition(position: string): number {
  if (!position) return 99;
  for (const { keywords, stage } of POSITION_STAGE_PATTERNS) {
    if (keywords.test(position)) return stage;
  }
  return 99;
}

/** 是否为班长 */
function isLeader(position: string): boolean {
  return /班长/.test(position || '');
}

/**
 * 手动批量排序
 * 用户输入的姓名按顺序排列，未包含的员工追加在末尾
 */
export function sortEmployeesByManualOrder(
  employees: IEmployee[],
  orderedNames: string[],
): IEmployee[] {
  const nameOrderMap = new Map<string, number>();
  orderedNames.forEach((name, idx) => {
    const trimmed = name.trim();
    if (trimmed && !nameOrderMap.has(trimmed)) {
      nameOrderMap.set(trimmed, idx);
    }
  });

  const compareResigned = (a: IEmployee, b: IEmployee): number => {
    const aDate = (a.resignationDate || '').trim();
    const bDate = (b.resignationDate || '').trim();
    if (aDate !== bDate) return aDate.localeCompare(bDate);
    return a.name.localeCompare(b.name, 'zh-CN');
  };

  return [...employees].sort((a, b) => {
    const aResigned = isResigned(a);
    const bResigned = isResigned(b);
    if (aResigned !== bResigned) return aResigned ? 1 : -1;
    if (aResigned && bResigned) return compareResigned(a, b);

    const aOrder = nameOrderMap.get(a.name);
    const bOrder = nameOrderMap.get(b.name);
    if (aOrder !== undefined && bOrder !== undefined) return aOrder - bOrder;
    if (aOrder !== undefined) return -1;
    if (bOrder !== undefined) return 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
}

/**
 * 综合排序入口：根据配置选择排序方式
 */
export function sortEmployees(
  employees: IEmployee[],
  config: EmployeeSortConfig,
): IEmployee[] {
  if (config.mode === 'manual' && config.manualOrder.length > 0) {
    return sortEmployeesByManualOrder(employees, config.manualOrder);
  }
  return sortEmployeesByDepartmentAndPosition(employees);
}

/**
 * 解析姓名输入文本，支持多种分隔符：
 * 换行、逗号、顿号、分号、空格等
 */
export function parseNamesInput(input: string): string[] {
  if (!input.trim()) return [];
  return input
    .split(/[\n,，、;；\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * 预览手动排序结果（返回姓名及其排序位置）
 */
export function previewManualSort(
  employees: IEmployee[],
  orderedNames: string[],
): Array<{ name: string; order: number | null; matched: boolean }> {
  const nameOrderMap = new Map<string, number>();
  orderedNames.forEach((name, idx) => {
    const trimmed = name.trim();
    if (trimmed && !nameOrderMap.has(trimmed)) {
      nameOrderMap.set(trimmed, idx);
    }
  });

  return employees.map((emp) => {
    const order = nameOrderMap.get(emp.name);
    return {
      name: emp.name,
      order: order !== undefined ? order + 1 : null,
      matched: order !== undefined,
    };
  });
}

/** 判断是否班长（供其它模块复用，语义与排序一致） */
export function isTeamLeader(position: string): boolean {
  return isLeader(position);
}
