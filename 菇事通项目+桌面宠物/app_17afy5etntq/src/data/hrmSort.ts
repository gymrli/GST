/**
 * HRM · 员工列表排序（2026-10-17 新增）
 *
 * 需求：HRM 管理 → 员工管理 → 「人员按照部门自动排序」
 *   - 默认（也是唯一的自动口径）= 按部门分组，部门顺序取用户在「部门管理」里自定义的顺序；
 *   - 部门内人员顺序取用户自定义的人员名单顺序（「人员排序」弹窗）；
 *   - 未列入自定义名单的人员（如新导入的）按录入原顺序追加在本科室末尾；
 *   - 部门为空 / 部门已不存在的员工排在最后，不丢失。
 *
 * 存储（均为 user 作用域纯配置项，纳入备份、走服务器快照，不参与本地优先合并）：
 *   - `hrm_department_order`        部门顺序（定义在 hrmService，本模块只读）
 *   - `hrm_department_member_order` 部门内人员顺序 { 部门名: [员工 id, ...] }
 *
 * 为什么按 **员工 id** 存而不是姓名：
 *   项目铁律「绝不重建员工 id」（考勤等历史按 id 关联），id 稳定；
 *   姓名可能重复或改名，按 id 存不会因为改名丢排序。
 */

import {
  applyDeptOrder,
  getDepartmentList,
  loadDeptOrder,
  normalizeDeptName,
} from './hrmService';
import type { IEmployee } from './personnel';
import { getUserScopedKey } from '@/services/userScopedStorage';

/** 部门内人员顺序存储 key（user 作用域，纯配置项） */
export const HRM_DEPT_MEMBER_ORDER_KEY = 'hrm_department_member_order';

/** { 部门名(归一后): [员工 id...] } */
export type DeptMemberOrder = Record<string, string[]>;

/** 读取部门内人员顺序（坏数据一律回退空对象，不抛错） */
export function loadMemberOrder(): DeptMemberOrder {
  try {
    const raw = localStorage.getItem(getUserScopedKey(HRM_DEPT_MEMBER_ORDER_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: DeptMemberOrder = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const dept = normalizeDeptName(key);
      if (!dept || !Array.isArray(value)) continue;
      const ids: string[] = [];
      const seen = new Set<string>();
      for (const item of value) {
        const id = String(item ?? '').trim();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        ids.push(id);
      }
      if (ids.length > 0) out[dept] = ids;
    }
    return out;
  } catch {
    return {};
  }
}

/** 保存整份部门内人员顺序 */
export function saveMemberOrder(map: DeptMemberOrder): void {
  try {
    const out: DeptMemberOrder = {};
    for (const [key, value] of Object.entries(map || {})) {
      const dept = normalizeDeptName(key);
      if (!dept || !Array.isArray(value) || value.length === 0) continue;
      out[dept] = value.map((v) => String(v ?? '').trim()).filter(Boolean);
    }
    localStorage.setItem(getUserScopedKey(HRM_DEPT_MEMBER_ORDER_KEY), JSON.stringify(out));
  } catch {
    /* 存不下不影响页面使用 */
  }
}

/** 保存某个部门的人员顺序（不影响其他部门） */
export function saveDeptMemberOrder(dept: string, ids: string[]): void {
  const key = normalizeDeptName(dept);
  if (!key) return;
  const map = loadMemberOrder();
  const clean = ids.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (clean.length > 0) map[key] = clean;
  else delete map[key];
  saveMemberOrder(map);
}

/** 清除某个部门的人员自定义顺序（恢复默认：按录入顺序） */
export function clearDeptMemberOrder(dept: string): void {
  const key = normalizeDeptName(dept);
  if (!key) return;
  const map = loadMemberOrder();
  if (!(key in map)) return;
  delete map[key];
  saveMemberOrder(map);
}

export interface SortHrmEmployeesOptions {
  /** 部门顺序（不传则读 localStorage） */
  deptOrder?: string[];
  /** 部门内人员顺序（不传则读 localStorage） */
  memberOrder?: DeptMemberOrder;
}

/**
 * 员工列表排序入口：部门分组（自定义部门顺序）→ 部门内自定义名单顺序 → 原顺序
 *
 * 稳定性说明：
 *   - 不使用 Array.prototype.sort 之外的随机性，同一份数据 + 同一份配置结果恒定；
 *   - 未在自定义名单里的人员保持录入相对顺序（不按姓名重排），
 *     这样「导入后新来的人出现在本部门末尾」而不是打乱既有观感。
 */
export function sortHrmEmployees(
  employees: IEmployee[],
  options: SortHrmEmployeesOptions = {},
): IEmployee[] {
  if (!Array.isArray(employees) || employees.length === 0) return [];

  const deptOrder = options.deptOrder ?? loadDeptOrder();
  const memberOrder = options.memberOrder ?? loadMemberOrder();

  // 部门顺序 = 与筛选下拉 / 部门管理完全同一口径
  const deptList = applyDeptOrder(getDepartmentList(), deptOrder);
  const deptRank = new Map<string, number>();
  deptList.forEach((d, i) => deptRank.set(normalizeDeptName(d), i));
  const tailRank = deptList.length; // 未分配 / 未知部门统一排最后

  const indexed = employees.map((emp, index) => {
    const deptKey = normalizeDeptName(emp?.department);
    const dRank = deptRank.has(deptKey) ? (deptRank.get(deptKey) as number) : tailRank;
    const ids = memberOrder[deptKey] || [];
    const mIdx = ids.indexOf(emp.id);
    return {
      emp,
      index,
      dRank,
      // 不在自定义名单 → 排在该部门已排序人员之后，内部保持原顺序
      mRank: mIdx === -1 ? Number.MAX_SAFE_INTEGER : mIdx,
    };
  });

  indexed.sort((a, b) => {
    if (a.dRank !== b.dRank) return a.dRank - b.dRank;
    if (a.mRank !== b.mRank) return a.mRank - b.mRank;
    return a.index - b.index;
  });

  return indexed.map((x) => x.emp);
}

/**
 * 取某部门的员工（按当前录入顺序，未排序）
 * 供「人员排序」弹窗初始化列表使用。
 */
export function listEmployeesOfDepartment(
  employees: IEmployee[],
  dept: string,
): IEmployee[] {
  const key = normalizeDeptName(dept);
  if (!key) return [];
  return employees.filter((e) => normalizeDeptName(e.department) === key);
}
