/**
 * 钉钉 → 系统 数据映射服务
 *
 * ⚠️ 字段映射表待 HR 二次确认
 * 当前实现为保守映射：仅将钉钉核心字段映射到 IEmployee 的明确字段，
 * 其余字段填入 remarks 或留空，避免因错误映射导致数据污染。
 */

import type { IEmployee } from '@/data/personnel';

export interface IDingTalkDept {
  id: string;
  name: string;
  parent_id: string;
  [key: string]: unknown;
}

export interface IDingTalkUser {
  userid: string;
  name: string;
  mobile?: string;
  email?: string;
  title?: string;
  dept_id_list?: number[];
  avatar?: string;
  active?: boolean;
  [key: string]: unknown;
}

export interface SyncReport {
  added: number;
  updated: number;
  skipped: number;
  failed: number;
  depts: IDingTalkDept[];
  users: IDingTalkUser[];
  errors: string[];
}

/**
 * 钉钉用户 → IEmployee 保守映射表
 *
 * ⚠️ 本表处于 HR 待确认状态：
 *   - 已确认字段（name / mobile / title / dept_id_list）直接映射到 IEmployee 明确字段；
 *   - 未确认字段（userid / email / avatar / 其他扩展字段）暂存到 `remarks` 字段，
 *     并通过 `待 HR 确认` 注释明确标记，后续 HR 二次确认后再迁移到独立字段。
 *   - 工号、入职日期等钉钉字段当前未同步，待 HR 确认需求后补充。
 */
export const DINGTALK_FIELD_MAPPING: Array<{
  dingtalkField: keyof IDingTalkUser | string;
  employeeField: keyof IEmployee | 'remarks';
  note: string;
  /** 是否需要 HR 二次确认后才能正式映射 */
  needsHrConfirm: boolean;
}> = [
  { dingtalkField: 'name', employeeField: 'name', note: '直接映射（姓名）', needsHrConfirm: false },
  { dingtalkField: 'mobile', employeeField: 'phone', note: '直接映射（手机号）', needsHrConfirm: false },
  { dingtalkField: 'title', employeeField: 'position', note: '职位头衔 → 岗位', needsHrConfirm: false },
  { dingtalkField: 'dept_id_list', employeeField: 'department', note: '部门ID → 部门名称（需通过 deptMap 解析）', needsHrConfirm: false },
  { dingtalkField: 'userid', employeeField: 'remarks', note: '钉钉 userid 存入 remarks 保留（待 HR 确认是否建独立字段）', needsHrConfirm: true },
  { dingtalkField: 'email', employeeField: 'remarks', note: '邮箱存入 remarks（待 HR 确认是否单独建字段）', needsHrConfirm: true },
  { dingtalkField: 'avatar', employeeField: 'remarks', note: '头像 URL 存入 remarks（待 HR 确认使用方式）', needsHrConfirm: true },
];

/** 从钉钉数据构造 IEmployee（保守版本） */
export function mapDingTalkUserToEmployee(
  user: IDingTalkUser,
  deptNameMap: Map<string, string>,
): IEmployee {
  // 解析部门名（取第一个部门）
  let department = '';
  if (user.dept_id_list && user.dept_id_list.length > 0) {
    const firstDeptId = String(user.dept_id_list[0]);
    department = deptNameMap.get(firstDeptId) || '';
  }

  // 拼接 remarks（存放待 HR 确认的字段）
  const remarksParts: string[] = [];
  remarksParts.push(`钉钉userid:${user.userid}`);
  if (user.email) remarksParts.push(`邮箱:${user.email}`);
  if (user.avatar) remarksParts.push(`头像:${user.avatar}`);

  // 根据钉钉性别字段推断（如果有）
  let gender: '男' | '女' = '男';
  const rawGender = (user as any).gender;
  if (rawGender === 2 || rawGender === '女') gender = '女';

  // 根据钉钉出生日期计算年龄（如果有）
  let age = 0;
  const rawBirthday = (user as any).birthday;
  if (rawBirthday) {
    try {
      const birth = new Date(String(rawBirthday));
      if (!isNaN(birth.getTime())) {
        age = new Date().getFullYear() - birth.getFullYear();
        if (age < 0 || age > 100) age = 0;
      }
    } catch {
      age = 0;
    }
  }

  return {
    id: `dt_${user.userid}`,
    name: user.name || '',
    gender,
    phone: user.mobile || '',
    idCard: '',
    age,
    department,
    position: user.title || '',
    supervisor: '',
    hireDate: '',
    education: '',
    address: '',
    householdAddress: '',
    bankAccount: '',
    bankName: '',
    emergencyContact: '',
    emergencyPhone: '',
    isRegularEmployee: false,
    resignationProcessStatus: '未办理',
    attendanceMachineStatus: '未录入',
    clockInStart: '08:00',
    clockInEnd: '16:00',
    remarks: remarksParts.join(' | '),
  };
}

/** 将一批钉钉用户转换为 IEmployee 列表 */
export function mapDingTalkUsersToEmployees(
  users: IDingTalkUser[],
  depts: IDingTalkDept[],
): IEmployee[] {
  const deptNameMap = new Map<string, string>();
  for (const d of depts) {
    deptNameMap.set(String(d.id), d.name);
  }
  return users.map((u) => mapDingTalkUserToEmployee(u, deptNameMap));
}

/**
 * 根据冲突策略合并钉钉员工到现有员工列表
 *
 * - overwrite: 覆盖 — 钉钉数据优先（同 userid 的旧员工被替换）
 * - merge:      合并 — 钉钉数据填充空字段，已有非空字段保留
 * - skip:       跳过 — 只新增不存在的员工，已有员工不受影响
 */
export function mergeEmployees(
  existing: IEmployee[],
  incoming: IEmployee[],
  strategy: 'overwrite' | 'merge' | 'skip',
): { result: IEmployee[]; added: number; updated: number; skipped: number } {
  const added: IEmployee[] = [];
  const updated: IEmployee[] = [];
  const skipped: IEmployee[] = [];
  const result: IEmployee[] = [];

  // 用 name + phone 做匹配（保守）
  const existingIndex = new Map<string, IEmployee>();
  for (const emp of existing) {
    if (emp.name) {
      existingIndex.set(`${emp.name}|${emp.phone || ''}`, emp);
    }
  }

  const incomingMatched = new Set<string>();

  for (const emp of incoming) {
    const key = `${emp.name}|${emp.phone || ''}`;
    const matched = existingIndex.get(key);

    if (!matched) {
      // 新员工
      added.push(emp);
      result.push(emp);
      continue;
    }

    incomingMatched.add(key);

    if (strategy === 'skip') {
      // 跳过：保留原有，钉钉数据忽略
      skipped.push(matched);
      result.push(matched);
    } else if (strategy === 'overwrite') {
      // 覆盖：钉钉数据替换原有（保留原有 id 和部分系统字段）
      const overwritten: IEmployee = {
        ...emp,
        id: matched.id,
        attendanceMachineStatus: matched.attendanceMachineStatus,
        clockInStart: matched.clockInStart || emp.clockInStart,
        clockInEnd: matched.clockInEnd || emp.clockInEnd,
      };
      updated.push(overwritten);
      result.push(overwritten);
    } else {
      // 合并：钉钉数据填充空字段，非空保留
      const merged: IEmployee = { ...matched };
      const fields: (keyof IEmployee)[] = [
        'name', 'gender', 'phone', 'age', 'department', 'position',
      ];
      for (const f of fields) {
        const incomingVal = emp[f];
        if (incomingVal !== undefined && incomingVal !== '' && incomingVal !== 0) {
          const currentVal = matched[f];
          if (currentVal === undefined || currentVal === '' || currentVal === 0) {
            (merged as any)[f] = incomingVal;
          }
        }
      }
      // remarks 追加
      if (emp.remarks) {
        merged.remarks = merged.remarks
          ? `${merged.remarks} | ${emp.remarks}`
          : emp.remarks;
      }
      updated.push(merged);
      result.push(merged);
    }
  }

  // 加入未匹配的原员工（skip/merge/overwrite 都应保留原员工）
  for (const emp of existing) {
    const key = `${emp.name}|${emp.phone || ''}`;
    if (!incomingMatched.has(key)) {
      result.push(emp);
    }
  }

  return { result, added: added.length, updated: updated.length, skipped: skipped.length };
}
