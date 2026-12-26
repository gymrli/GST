/**
 * 员工字段标准列定义（2026-10-18 新增）
 *
 * 目的：HRM「员工管理」与各生产部「人员信息 · 人员明细」共用同一份表头口径，
 * 避免两个模块的列项、顺序、必填项不一致（需求 0.3.31 一）。
 *
 * - HRM 员工管理直接使用 STANDARD_EMPLOYEE_COLUMNS；
 * - 人员信息在此基础上追加 EXTRA_PERSONNEL_COLUMNS（原页面持有但 HRM 没有的字段），
 *   默认可见，排在标准列之后。
 *
 * 注意：`index`（序号）是 HRM 表格的常驻展示列；人员明细有自己的勾选框/序号布局，
 * 因此提供 `withoutIndex: true` 的取用方式。
 */

import type { ColumnConfig } from '@/components/hrm/ColumnConfigDialog';

/** 标准列（顺序 = HRM 员工管理默认顺序） */
export const STANDARD_EMPLOYEE_COLUMNS: ColumnConfig[] = [
  { key: 'index', label: '序号', required: false, visible: true, disabled: true },
  { key: 'name', label: '姓名', required: true, visible: true },
  { key: 'gender', label: '性别', required: false, visible: true },
  { key: 'department', label: '部门', required: true, visible: true },
  { key: 'position', label: '职位/岗位', required: true, visible: true },
  { key: 'phone', label: '联系电话', required: true, visible: true },
  { key: 'idCard', label: '身份证号码', required: true, visible: true },
  { key: 'age', label: '年龄', required: false, visible: true },
  { key: 'hireDate', label: '入职日期', required: true, visible: true },
  { key: 'supervisor', label: '直属主管', required: false, visible: true },
  { key: 'bankAccount', label: '银行账号', required: false, visible: true },
  { key: 'bankName', label: '开户行名称', required: false, visible: true },
  { key: 'isRegularEmployee', label: '是否转正', required: false, visible: true },
  { key: 'regularizationDate', label: '转正时间', required: false, visible: true },
  { key: 'resignationDate', label: '离职日期', required: false, visible: true },
  { key: 'resignationProcessStatus', label: '办理手续状态', required: false, visible: true },
  { key: 'attendanceMachineStatus', label: '考勤机录入', required: false, visible: true },
  { key: 'clockInStart', label: '打卡开始', required: false, visible: true },
  { key: 'clockInEnd', label: '打卡结束', required: false, visible: true },
];

/** 人员信息页额外列（HRM 标准列之外、原页面已有数据的字段） */
export const EXTRA_PERSONNEL_COLUMNS: ColumnConfig[] = [
  { key: 'education', label: '学历', required: false, visible: true },
  { key: 'address', label: '通讯地址', required: false, visible: true },
  { key: 'householdAddress', label: '户籍地址', required: false, visible: true },
  { key: 'emergencyContact', label: '紧急联系人', required: false, visible: true },
  { key: 'emergencyPhone', label: '紧急联系电话', required: false, visible: true },
  { key: 'remarks', label: '备注', required: false, visible: true },
];

/** 生成新对象（避免调用方改到常量） */
export function cloneColumns(cols: ColumnConfig[]): ColumnConfig[] {
  return cols.map((c) => ({ ...c }));
}
