/**
 * 员工端功能开关
 * ------------------------------------------------------------------
 * 2026-11-25 需求①：员工端先只开放「考勤」，概览与计件显示
 * 「构建中，功能将逐一开放」。代码全部保留，只在这里控制是否渲染。
 * 2026-11-25 需求②（当晚）：员工端**开放概览 + 计件相关页面**，
 * 于是 overview / piecework 同时置为 true，三个 tab 全部可用。
 *
 * 注意：
 *  - 只作用于**员工端 tab**；管理员端（/admin）不受影响。
 *  - 关闭时**不会请求对应接口**，避免把计件工资等数据下发到员工端。
 */
export const EMPLOYEE_FEATURES = {
  /** 概览（产量 / 计件工资摘要） */
  overview: true,
  /** 计件明细 */
  piecework: true,
  /** 考勤 */
  attendance: true,
} as const;

export type EmployeeFeature = keyof typeof EMPLOYEE_FEATURES;

export function isEmployeeFeatureOpen(key: EmployeeFeature): boolean {
  return EMPLOYEE_FEATURES[key] === true;
}

export const COMING_SOON_TITLE = '功能构建中';
export const COMING_SOON_TEXT = '该页面正在构建中，功能将逐一开放。';
