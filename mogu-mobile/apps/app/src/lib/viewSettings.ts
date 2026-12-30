/**
 * 员工查阅权限开关（与管理端 /admin/view-settings 对齐）
 * ------------------------------------------------------------------
 * 后端在 overview / attendance / piecework 三个响应里都会带 `viewSettings`，
 * 前端据此隐藏列/卡片；数据本身已由服务端置空，隐藏界面只是体验层。
 */
export interface ViewSettings {
  personalOutput: boolean;
  groupOutput: boolean;
  headcount: boolean;
  pieceworkWage: boolean;
  attendanceHistory: boolean;
}

export const DEFAULT_VIEW_SETTINGS: ViewSettings = {
  personalOutput: true,
  groupOutput: true,
  headcount: true,
  pieceworkWage: true,
  attendanceHistory: true,
};

/** 兼容旧响应（无 viewSettings 时按全开处理） */
export function readViewSettings(data: any): ViewSettings {
  const v = data?.viewSettings;
  if (!v) return DEFAULT_VIEW_SETTINGS;
  return {
    personalOutput: v.personalOutput !== false,
    groupOutput: v.groupOutput !== false,
    headcount: v.headcount !== false,
    pieceworkWage: v.pieceworkWage !== false,
    attendanceHistory: v.attendanceHistory !== false,
  };
}
