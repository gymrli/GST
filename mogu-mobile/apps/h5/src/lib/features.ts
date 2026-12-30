/**
 * 员工端功能开关（与 `apps/app/src/lib/features.ts` 保持一致）
 * ------------------------------------------------------------------
 * 2026-11-25 需求：员工端只开放考勤，概览 / 计件显示「构建中，功能将逐一开放」。
 * 2026-12-30 需求：开放概览与计件，接入绩效与加班明细数据。
 * 两个前端各自维护一份（Taro 与 Expo 不能共享运行时），改动时请同步。
 */
export const EMPLOYEE_FEATURES = {
  overview: true,
  piecework: true,
  attendance: true,
} as const;

export const COMING_SOON_TITLE = '功能构建中';
export const COMING_SOON_TEXT = '该页面正在构建中，功能将逐一开放。';
