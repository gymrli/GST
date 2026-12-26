import { ITalent, HRM_TALENT_STORAGE_KEY } from './hrm';
import { type IEmployee } from './personnel';
import { isBlankOrPlaceholder } from '@/services/personStatusParser';
import { getUserScopedKey } from '@/services/userScopedStorage';

export const HRM_EMPLOYEE_STORAGE_KEY = 'hrm_employee_data';

// ============== localStorage 持久化 ==============

export function loadTalents(): ITalent[] {
  try {
    const saved = localStorage.getItem(getUserScopedKey(HRM_TALENT_STORAGE_KEY));
    if (saved) return JSON.parse(saved) as ITalent[];
  } catch { /* ignore */ }
  // 注意：不再以 INITIAL_TALENTS 作为兜底种子。新装 HRM 客户端为空时直接返回空列表。
  return [];
}

export function saveTalents(talents: ITalent[]): void {
  try {
    localStorage.setItem(getUserScopedKey(HRM_TALENT_STORAGE_KEY), JSON.stringify(talents));
  } catch { /* ignore */ }
}

// ============== ID 生成 ==============

function generateId(): string {
  return `tal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ============== CRUD 操作 ==============

export function addTalent(data: Omit<ITalent, 'id'>): ITalent {
  const talents = loadTalents();
  const newTalent: ITalent = { ...data, id: generateId() };
  talents.push(newTalent);
  saveTalents(talents);
  return newTalent;
}

export function updateTalent(id: string, data: Partial<ITalent>): ITalent | null {
  const talents = loadTalents();
  const index = talents.findIndex((t) => t.id === id);
  if (index === -1) return null;
  talents[index] = { ...talents[index], ...data };
  saveTalents(talents);
  return talents[index];
}

export function deleteTalent(id: string): boolean {
  const talents = loadTalents();
  const index = talents.findIndex((t) => t.id === id);
  if (index === -1) return false;
  talents.splice(index, 1);
  saveTalents(talents);
  return true;
}

export function getTalentById(id: string): ITalent | null {
  const talents = loadTalents();
  return talents.find((t) => t.id === id) || null;
}

export function getTalentByIdCard(idCard: string): ITalent | null {
  const talents = loadTalents();
  return talents.find((t) => t.idCard === idCard) || null;
}

// ============== 身份证工具函数 ==============

export function calculateGenderFromIdCard(idCard: string): '男' | '女' | null {
  if (!idCard || idCard.length < 17) return null;
  const genderDigit = parseInt(idCard.charAt(16), 10);
  if (isNaN(genderDigit)) return null;
  return genderDigit % 2 === 1 ? '男' : '女';
}

/**
 * 从18位中国大陆身份证号码计算当前周岁年龄。
 * 规则（与用户要求一致）：只有填入18位身份证号才计算，其他长度一律返回 null。
 * 会比较"今天是否已过当年生日"，若未过则年龄减一。
 */
export function calculateAgeFromIdCard(idCard: string): number | null {
  if (!idCard || typeof idCard !== 'string') return null;
  const s = idCard.trim();
  // 强规则：仅接受 18 位格式（17 位数字 + 末位数字/X）
  if (s.length !== 18) return null;
  if (!/^\d{17}[\dXx]$/.test(s)) return null;
  const birthYear = parseInt(s.substring(6, 10), 10);
  const birthMonth = parseInt(s.substring(10, 12), 10);
  const birthDay = parseInt(s.substring(12, 14), 10);
  if (
    isNaN(birthYear) ||
    isNaN(birthMonth) ||
    isNaN(birthDay) ||
    birthYear < 1900 ||
    birthMonth < 1 ||
    birthMonth > 12 ||
    birthDay < 1 ||
    birthDay > 31
  ) {
    return null;
  }
  const now = new Date();
  let age = now.getFullYear() - birthYear;
  const thisMonth = now.getMonth() + 1;
  const today = now.getDate();
  if (thisMonth < birthMonth || (thisMonth === birthMonth && today < birthDay)) {
    age--;
  }
  return age >= 0 ? age : null;
}

/**
 * 根据身份证号批量修正整份人员列表的年龄字段：
 *   - 有效18位 → 重新计算覆盖
 *   - 无效 / 空 → 保留原值不变（避免过度修改历史数据）
 * 返回新数组（不原地 mutate）。
 */
export function refreshAgesFromIdCard<T extends { idCard?: string; age?: number | null }>(list: T[]): T[] {
  if (!Array.isArray(list)) return [];
  let changed = false;
  const next = list.map((item) => {
    const newAge = calculateAgeFromIdCard(item?.idCard ?? '');
    if (newAge !== null && newAge !== (item?.age ?? null)) {
      changed = true;
      return { ...item, age: newAge };
    }
    return item;
  });
  return changed ? next : list;
}

export function maskIdCard(idCard: string): string {
  if (!idCard) return idCard || '';
  // 已是脱敏/含 * 内容（外部导入的 * 号）：原样返回，避免二次处理破坏原值
  if (idCard.includes('*')) return idCard;
  if (idCard.length < 3) return idCard;
  return idCard.slice(0, 2) + '*' + idCard.slice(-1);
}

export function maskBankAccount(account: string): string {
  if (!account || account.length < 4) return account || '';
  return account.slice(0, 3) + '*' + account.slice(-1);
}

export function validateIdCard(idCard: string): boolean {
  if (!idCard || idCard.length !== 18) return false;
  if (!/^\d{17}[\dXx]$/.test(idCard)) return false;
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checkCodes = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += parseInt(idCard.charAt(i), 10) * weights[i];
  }
  const expected = checkCodes[sum % 11];
  return idCard.charAt(17).toUpperCase() === expected;
}

// ============== 筛选与分页 ==============

export interface TalentFilters {
  searchNames?: string[];
  startDate?: string;
  endDate?: string;
  resignStatus?: 'all' | '在职' | '离职';
}

export function filterTalents(
  talents: ITalent[],
  filters: TalentFilters,
): ITalent[] {
  let result = [...talents];

  if (filters.searchNames && filters.searchNames.length > 0) {
    result = result.filter((t) => filters.searchNames!.some((name) => t.name.includes(name)));
  }

  if (filters.startDate) {
    result = result.filter((t) => t.registerDate >= filters.startDate!);
  }

  if (filters.endDate) {
    result = result.filter((t) => t.registerDate <= filters.endDate!);
  }

  if (filters.resignStatus && filters.resignStatus !== 'all') {
    result = result.filter((t) => t.resignStatus === filters.resignStatus);
  }

  return result;
}

export function paginateTalents(
  talents: ITalent[],
  page: number,
  pageSize: number,
): { data: ITalent[]; total: number; totalPages: number } {
  const total = talents.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  const data = talents.slice(start, start + pageSize);
  return { data, total, totalPages };
}

// ============== 统计 ==============

export function getTalentStats(): { total: number; active: number; resigned: number } {
  const talents = loadTalents();
  const total = talents.length;
  const active = talents.filter((t) => t.resignStatus === '在职').length;
  const resigned = talents.filter((t) => t.resignStatus === '离职').length;
  return { total, active, resigned };
}

// ============== 员工库存储 ==============

/**
 * 内置默认部门（不可删除，仅作为初始候选）
 *
 * 2026-10-17：部门改为「可自定义 + 导入自动新增」，
 * 本常量只作为默认种子，实际候选由 getDepartmentList() 合并三部分：
 *   ① 本常量；② 用户自定义/新增（localStorage `hrm_departments`）；③ 现有员工档案中出现的部门
 */
export const EMPLOYEE_DEPARTMENTS = [
  '生产部',
  '仓储部',
  '质检部',
  '销售部',
  '财务部',
  '人事部',
  '行政部',
];

/** 自定义部门存储 key（user 作用域，纯配置项） */
export const HRM_DEPARTMENTS_KEY = 'hrm_departments';

/** 被隐藏的内置部门 key（用户主动删除的内置部门） */
export const HRM_DEPT_HIDDEN_KEY = 'hrm_department_hidden';

/** 读取被隐藏的内置部门列表 */
export function loadHiddenDepts(): string[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(HRM_DEPT_HIDDEN_KEY));
    if (raw) return JSON.parse(raw) as string[];
  } catch { /* ignore */ }
  return [];
}

/** 保存被隐藏的内置部门列表 */
export function saveHiddenDepts(list: string[]): void {
  try {
    localStorage.setItem(getUserScopedKey(HRM_DEPT_HIDDEN_KEY), JSON.stringify(list));
  } catch { /* ignore */ }
}

/** 部门名归一（去空格；全角/半角空格都清）—— 排序模块也复用此口径 */
export function normalizeDeptName(v: unknown): string {
  return String(v ?? '').replace(/[\s\u3000]/g, '').trim();
}

/**
 * 部门排序存储 key（user 作用域，纯配置项）
 *
 * 2026-10-17：需求「人员按照部门自动排序，默认 = 自定义部门排序」。
 * 本 key 存用户拖动后的部门展示顺序（含内置部门），
 * getDepartmentList() 会按此顺序输出，员工列表分组顺序也随之确定。
 */
export const HRM_DEPT_ORDER_KEY = 'hrm_department_order';

/** 读取用户自定义的部门顺序（归一 / 去重 / 去空） */
export function loadDeptOrder(): string[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(HRM_DEPT_ORDER_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const name = normalizeDeptName(item);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
    return out;
  } catch {
    return [];
  }
}

/** 保存部门顺序（归一 / 去重 / 去空） */
export function saveDeptOrder(order: string[]): void {
  try {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of order) {
      const name = normalizeDeptName(item);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
    localStorage.setItem(getUserScopedKey(HRM_DEPT_ORDER_KEY), JSON.stringify(out));
  } catch {
    /* 存不下不影响本页使用 */
  }
}

/**
 * 按自定义顺序排列部门列表
 *
 * 规则：
 *   - 顺序表里仍存在的部门 → 按顺序表排（含内置部门，用户可把自定义部门提到最前）
 *   - 顺序表里已失效（被删除/改名）的 → 忽略
 *   - 列表里有、顺序表里没有的（新增部门 / 新导入的部门）→ 按 list 原顺序追加到末尾
 *   - 不修改入参，返回新数组
 */
export function applyDeptOrder(list: string[], order?: string[]): string[] {
  const seq = (order ?? loadDeptOrder())
    .map((v) => normalizeDeptName(v))
    .filter(Boolean);

  const pool = new Map<string, string>();
  const baseOrder: string[] = [];
  for (const raw of list) {
    const name = normalizeDeptName(raw);
    if (!name || pool.has(name)) continue;
    pool.set(name, raw);
    baseOrder.push(name);
  }

  const out: string[] = [];
  const used = new Set<string>();
  for (const name of seq) {
    if (!pool.has(name) || used.has(name)) continue;
    used.add(name);
    out.push(pool.get(name) as string);
  }
  for (const name of baseOrder) {
    if (used.has(name)) continue;
    out.push(pool.get(name) as string);
  }
  return out;
}

/** 读取用户自定义/新增的部门（含导入自动登记的） */
export function loadCustomDepartments(): string[] {
  try {
    const raw = localStorage.getItem(getUserScopedKey(HRM_DEPARTMENTS_KEY));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const name = normalizeDeptName(item);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
    return out;
  } catch {
    return [];
  }
}

/** 保存自定义部门列表（自动去重/去空） */
export function saveCustomDepartments(list: string[]): void {
  try {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of list) {
      const name = normalizeDeptName(item);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
    localStorage.setItem(getUserScopedKey(HRM_DEPARTMENTS_KEY), JSON.stringify(out));
  } catch {
    /* 存不下不影响本页使用 */
  }
}

/**
 * 新增部门（幂等）
 * @returns 真正新增的部门名（已存在/空名不返回）
 */
export function addDepartments(names: string[]): string[] {
  const custom = loadCustomDepartments();
  const existing = new Set<string>([...EMPLOYEE_DEPARTMENTS, ...custom]);
  const added: string[] = [];
  for (const raw of names) {
    const name = normalizeDeptName(raw);
    if (!name || existing.has(name)) continue;
    existing.add(name);
    custom.push(name);
    added.push(name);
  }
  if (added.length > 0) saveCustomDepartments(custom);
  return added;
}

/** 删除自定义部门（内置默认部门不允许删除） */
export function removeCustomDepartment(name: string): boolean {
  const target = normalizeDeptName(name);
  if (!target) return false;
  // 内置部门：加入隐藏列表（不从常量删除，导入同名员工时自动恢复）
  if (EMPLOYEE_DEPARTMENTS.includes(target)) {
    const hidden = loadHiddenDepts();
    if (!hidden.includes(target)) {
      saveHiddenDepts([...hidden, target]);
    }
    return true;
  }
  const custom = loadCustomDepartments();
  const next = custom.filter((d) => d !== target);
  if (next.length === custom.length) return false;
  saveCustomDepartments(next);
  return true;
}

/** 从一组员工记录中提取去重后的部门名（按出现顺序） */
export function collectDepartmentsFromEmployees(employees: IEmployee[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const emp of employees) {
    const name = normalizeDeptName(emp?.department);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

/**
 * 部门候选项（供下拉/筛选/员工分组排序使用）
 * 顺序：用户自定义顺序（`hrm_department_order`）优先，
 *      未登记的按「内置默认 → 用户自定义 → 现有员工档案中出现」追加（去重）
 *
 * 说明：
 *   - 「导入的表单中涵盖的部门」即时可见，即使该部门尚未写入 `hrm_departments`。
 *   - 2026-10-17：部门可拖动排序后，本函数是唯一的顺序出口
 *     （筛选下拉、部门管理、员工列表分组都取自这里，避免口径分散）。
 */
export function getDepartmentList(): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const hidden = new Set(loadHiddenDepts());
  const push = (v: unknown) => {
    const name = normalizeDeptName(v);
    if (!name || seen.has(name)) return;
    seen.add(name);
    out.push(name);
  };
  // 内置部门：排除被用户隐藏的（除非有员工归属，下方 collect 会补回）
  EMPLOYEE_DEPARTMENTS.forEach((d) => {
    if (!hidden.has(d)) push(d);
  });
  loadCustomDepartments().forEach(push);
  try {
    collectDepartmentsFromEmployees(loadEmployees()).forEach(push);
  } catch { /* 读取失败不影响默认候选 */ }
  return applyDeptOrder(out);
}

function generateEmployeeId(): string {
  return `emp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function loadEmployees(): IEmployee[] {
  // 注意：不再以 INITIAL_EMPLOYEES 作为兜底种子。新装电脑/HRM 客户端为空时，
  // 直接返回空列表，由用户自行录入真实员工。
  let data: IEmployee[] = [];
  try {
    const saved = localStorage.getItem(getUserScopedKey(HRM_EMPLOYEE_STORAGE_KEY));
    if (saved) data = JSON.parse(saved) as IEmployee[];
  } catch { /* ignore */ }
  // 启动时根据 18 位身份证号码自动刷新年龄（避免历史数据年龄滞后）
  const refreshed = refreshAgesFromIdCard(data);
  if (refreshed !== data) {
    // 有年龄需要更新 → 立即写回存储，保证用户能看到最新计算结果
    try { localStorage.setItem(getUserScopedKey(HRM_EMPLOYEE_STORAGE_KEY), JSON.stringify(refreshed)); } catch { /* ignore */ }
  }
  return refreshed;
}

export function saveEmployees(employees: IEmployee[]): void {
  try {
    localStorage.setItem(getUserScopedKey(HRM_EMPLOYEE_STORAGE_KEY), JSON.stringify(employees));
  } catch { /* ignore */ }
  // 2026-10-17：任何写入员工档案的路径（新增/编辑/导入/人才转员工）都把
  // 记录中出现的部门自动登记为候选部门 —— 覆盖「导入的表单中涵盖的部门自动新增」。
  try {
    const used = collectDepartmentsFromEmployees(employees);
    if (used.length > 0) addDepartments(used);
  } catch { /* 部门登记失败不影响员工数据落库 */ }
}

export function addEmployeeFromTalent(talent: ITalent): IEmployee {
  const employees = loadEmployees();
  const newEmployee: IEmployee = {
    id: talent.id.startsWith('tal') ? `emp_${talent.id.slice(4)}` : `emp_${Date.now()}`,
    name: talent.name,
    gender: talent.gender,
    phone: talent.phone,
    idCard: talent.idCard,
    age: talent.age,
    department: talent.department,
    position: talent.position,
    supervisor: talent.supervisor,
    hireDate: talent.hireDate || new Date().toISOString().slice(0, 10),
    education: '高中',
    address: talent.address,
    householdAddress: talent.householdAddress || talent.address,
    bankAccount: talent.bankAccount,
    bankName: talent.bankName,
    emergencyContact: talent.emergencyContact,
    emergencyPhone: talent.emergencyPhone,
    isRegularEmployee: talent.isRegularEmployee || false,
    resignationProcessStatus: talent.resignationProcessStatus || '未办理',
    attendanceMachineStatus: talent.attendanceMachineStatus || '未录入',
    clockInStart: talent.clockInStart || '08:00',
    clockInEnd: talent.clockInEnd || '16:00',
    remarks: talent.remarks,
  };
  employees.push(newEmployee);
  saveEmployees(employees);
  return newEmployee;
}

export function addEmployee(data: Omit<IEmployee, 'id'>): IEmployee {
  const employees = loadEmployees();
  const newEmployee: IEmployee = { ...data, id: generateEmployeeId() };
  employees.push(newEmployee);
  saveEmployees(employees);
  return newEmployee;
}

export function updateEmployee(id: string, data: Partial<IEmployee>): IEmployee | null {
  const employees = loadEmployees();
  const index = employees.findIndex((e) => e.id === id);
  if (index === -1) return null;
  employees[index] = { ...employees[index], ...data };
  saveEmployees(employees);
  return employees[index];
}

export function deleteEmployee(id: string): boolean {
  const employees = loadEmployees();
  const index = employees.findIndex((e) => e.id === id);
  if (index === -1) return false;
  employees.splice(index, 1);
  saveEmployees(employees);
  return true;
}

export function removeEmployeeByIdCard(idCard: string): boolean {
  const employees = loadEmployees();
  const index = employees.findIndex((e) => e.idCard === idCard);
  if (index === -1) return false;
  employees.splice(index, 1);
  saveEmployees(employees);
  return true;
}

/** 由员工档案构造人才库记录（离职退回用） */
function buildTalentFromEmployee(employee: IEmployee, resignDate: string): ITalent {
  const hireDate = employee.hireDate || '';
  const department = employee.department || '原';
  const employmentRecord = hireDate
    ? `${hireDate} ~ ${resignDate} 已在${department}任职，已从公司离职。`
    : `${resignDate} 已在${department}任职，已从公司离职。`;

  return {
    id: generateId(),
    name: employee.name,
    gender: employee.gender,
    phone: employee.phone,
    idCard: employee.idCard,
    age: employee.age,
    registerDate: employee.hireDate,
    handler: '',
    hireDate: '',
    address: employee.address,
    householdAddress: employee.householdAddress,
    emergencyContact: employee.emergencyContact,
    emergencyPhone: employee.emergencyPhone,
    resignDate,
    resignStatus: '离职',
    remarks: employee.remarks,
    isHired: false,
    department: employee.department,
    position: employee.position,
    supervisor: employee.supervisor,
    bankAccount: employee.bankAccount,
    bankName: employee.bankName,
    isRegularEmployee: employee.isRegularEmployee,
    regularizationDate: employee.regularizationDate || '',
    resignationProcessStatus: employee.resignationProcessStatus,
    employmentRecord,
    attendanceMachineStatus: employee.attendanceMachineStatus,
    clockInStart: employee.clockInStart,
    clockInEnd: employee.clockInEnd,
    customValues: employee.customValues,
  };
}

/**
 * 把员工档案退回人才库（状态标记「离职」并从员工库移除）
 *
 * 2026-10-22：抽出公共逻辑，支持按 id 定位（状态识别建档的人身份证是占位星号，
 * 按 idCard 匹配会找不到、甚至误删其他同占位值的员工）。
 * 同一人重复退回时更新原人才记录，不产生重复行。
 */
function moveEmployeeToTalent(employee: IEmployee, resignDate?: string): boolean {
  const finalResignDate = resignDate || employee.resignationDate || new Date().toISOString().slice(0, 10);
  const talentData = buildTalentFromEmployee({ ...employee, resignationDate: finalResignDate }, finalResignDate);

  const employees = loadEmployees();
  const empIndex = employees.findIndex((e) => e.id === employee.id);
  if (empIndex === -1) return false;
  employees.splice(empIndex, 1);
  saveEmployees(employees);

  const talents = loadTalents();
  const realIdCard = !isBlankOrPlaceholder(employee.idCard) ? employee.idCard.trim() : '';
  const realPhone = !isBlankOrPlaceholder(employee.phone) ? employee.phone.trim() : '';
  const existing = talents.find(
    (t) =>
      (realIdCard && !isBlankOrPlaceholder(t.idCard) && t.idCard === realIdCard) ||
      (realPhone && !isBlankOrPlaceholder(t.phone) && t.phone === realPhone && t.name === employee.name)
  );

  if (existing) {
    // 已在人才库 → 覆盖为最新档案，保留原 id（避免人才库里出现两条同名记录）
    Object.assign(existing, talentData, { id: existing.id });
  } else {
    talents.push(talentData);
  }
  saveTalents(talents);
  return true;
}

/** 按身份证退回人才库（历史入口，保留兼容） */
export function transferEmployeeToTalent(idCard: string): boolean {
  const employees = loadEmployees();
  const employee = employees.find((e) => e.idCard === idCard);
  if (!employee) return false;
  return moveEmployeeToTalent(employee);
}

/**
 * 按员工 id 退回人才库（2026-10-22 新增）
 *
 * 离职 / 脱岗 状态识别后自动调用，无需再进编辑窗二次保存。
 * @param resignDate 指定离职日期（不传则取档案里的离职日期，再兜底今天）
 */
export function transferEmployeeToTalentById(id: string, resignDate?: string): boolean {
  const employees = loadEmployees();
  const employee = employees.find((e) => e.id === id);
  if (!employee) return false;
  return moveEmployeeToTalent(employee, resignDate);
}

// ============== 员工筛选与分页 ==============

/**
 * 「未分配部门」的筛选哨兵值（2026-10-17）
 *
 * 部门分布卡片里，员工 department 为空时显示为「未分配」；
 * 点击该分组筛选时用它作为 filters.department，不能与真实部门名冲突
 * （真实部门名叫「未分配」的概率极低，且 normalizeDeptName 后仍不相等时走真实分支）。
 */
export const UNASSIGNED_DEPARTMENT = '未分配';

export interface EmployeeFilters {
  department?: string;
  searchNames?: string[];
  registerStartDate?: string;
  registerEndDate?: string;
  hireStartDate?: string;
  hireEndDate?: string;
}

export function filterEmployees(
  employees: IEmployee[],
  filters: EmployeeFilters,
): IEmployee[] {
  let result = [...employees];

  if (filters.department && filters.department !== 'all') {
    if (filters.department === UNASSIGNED_DEPARTMENT) {
      // 「未分配」= 部门为空 / 只有空格（部门分布卡片点击该分组时使用）
      result = result.filter((e) => !normalizeDeptName(e.department));
    } else {
      // 归一化比较：兼容导入数据里带空格的部门名（「生产部 」也能被「生产部」筛到）
      const target = normalizeDeptName(filters.department);
      result = result.filter((e) => normalizeDeptName(e.department) === target);
    }
  }

  if (filters.searchNames && filters.searchNames.length > 0) {
    result = result.filter((e) => filters.searchNames!.some((name) => e.name.includes(name)));
  }

  if (filters.registerStartDate) {
    result = result.filter((e) => (e.hireDate || '') >= filters.registerStartDate!);
  }

  if (filters.registerEndDate) {
    result = result.filter((e) => (e.hireDate || '') <= filters.registerEndDate!);
  }

  if (filters.hireStartDate) {
    result = result.filter((e) => (e.hireDate || '') >= filters.hireStartDate!);
  }

  if (filters.hireEndDate) {
    result = result.filter((e) => (e.hireDate || '') <= filters.hireEndDate!);
  }

  return result;
}

export function paginateEmployees(
  employees: IEmployee[],
  page: number,
  pageSize: number,
): { data: IEmployee[]; total: number; totalPages: number } {
  const total = employees.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  const data = employees.slice(start, start + pageSize);
  return { data, total, totalPages };
}

// ============== 员工统计 ==============

export function getEmployeeStats(): { total: number; active: number; resigned: number } {
  const employees = loadEmployees();
  const total = employees.length;
  const active = employees.filter((e) => !e.resignationDate).length;
  const resigned = employees.filter((e) => !!e.resignationDate).length;
  return { total, active, resigned };
}

// ============== 表头配置存储 ==============

export interface ColumnConfigItem {
  key: string;
  label: string;
  required: boolean;
  visible: boolean;
  disabled?: boolean;
}

const TALENT_COLUMN_CONFIG_KEY = 'hrm_talent_column_config';
const EMPLOYEE_COLUMN_CONFIG_KEY = 'hrm_employee_column_config';

const DEFAULT_TALENT_COLUMNS: ColumnConfigItem[] = [
  { key: 'index', label: '序号', required: false, visible: true, disabled: true },
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'gender', label: '性别', required: false, visible: true },
  { key: 'phone', label: '联系电话', required: true, visible: true },
  { key: 'idCard', label: '身份证号码', required: true, visible: true },
  { key: 'age', label: '年龄', required: false, visible: true },
  { key: 'registerDate', label: '登记日期', required: false, visible: true },
  { key: 'handler', label: '经办人', required: false, visible: true },
  { key: 'hireDate', label: '入职日期', required: false, visible: true },
  { key: 'address', label: '通讯地址', required: false, visible: true },
  { key: 'householdAddress', label: '户籍地址', required: false, visible: true },
  { key: 'emergencyContact', label: '紧急联系人', required: false, visible: true },
  { key: 'emergencyPhone', label: '紧急联系电话', required: false, visible: true },
  { key: 'remarks', label: '备注', required: false, visible: true },
];

const DEFAULT_EMPLOYEE_COLUMNS: ColumnConfigItem[] = [
  { key: 'index', label: '序号', required: false, visible: true, disabled: true },
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'gender', label: '性别', required: false, visible: true },
  { key: 'department', label: '部门', required: false, visible: true },
  { key: 'position', label: '职位/岗位', required: false, visible: true },
  { key: 'phone', label: '联系电话', required: true, visible: true },
  { key: 'idCard', label: '身份证号码', required: true, visible: true },
  { key: 'age', label: '年龄', required: false, visible: true },
  { key: 'hireDate', label: '入职日期', required: false, visible: true },
  { key: 'supervisor', label: '直属主管', required: false, visible: true },
  { key: 'bankAccount', label: '银行账号', required: false, visible: true },
  { key: 'bankName', label: '开户行名称', required: false, visible: true },
  { key: 'isRegularEmployee', label: '是否转正', required: false, visible: true },
  { key: 'resignationDate', label: '离职日期', required: false, visible: true },
  { key: 'resignationProcessStatus', label: '办理手续状态', required: false, visible: true },
];

export function getColumnConfig(type: 'talent' | 'employee'): ColumnConfigItem[] {
  try {
    const key = type === 'talent' ? TALENT_COLUMN_CONFIG_KEY : EMPLOYEE_COLUMN_CONFIG_KEY;
    const saved = localStorage.getItem(key);
    if (saved) return JSON.parse(saved);
  } catch { /* ignore */ }
  return type === 'talent' ? DEFAULT_TALENT_COLUMNS : DEFAULT_EMPLOYEE_COLUMNS;
}

export function saveColumnConfig(type: 'talent' | 'employee', config: ColumnConfigItem[]): void {
  try {
    const key = type === 'talent' ? TALENT_COLUMN_CONFIG_KEY : EMPLOYEE_COLUMN_CONFIG_KEY;
    localStorage.setItem(key, JSON.stringify(config));
  } catch { /* ignore */ }
}