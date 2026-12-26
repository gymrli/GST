/// <reference types="vite/client" />

/** Vite define 注入的全局常量 */
declare const __APP_VERSION__: string;

/** 图片模块声明（脚本作用域全局生效） */
declare module '*.png' {
  const src: string;
  export default src;
}
declare module '*.jpg' {
  const src: string;
  export default src;
}
declare module '*.jpeg' {
  const src: string;
  export default src;
}
declare module '*.svg' {
  const src: string;
  export default src;
}

/**
 * 注意：本文件**不得出现顶层 `export` 关键字**，否则 TS 会将其判定为 ES 模块，
 * 导致上面 declare module / declare const 不再作为全局脚本声明生效。
 * 需要对外可见的接口请内嵌在 declare global 块中。
 */
declare global {
  /** Vite 注入的 import.meta.env（仅声明用到的字段） */
  interface ImportMeta {
    readonly env: {
      readonly DEV: boolean;
      readonly PROD: boolean;
      readonly MODE: string;
      readonly [key: string]: unknown;
    };
  }

  /** 钉钉集成 API */
  interface DingTalkAPI {
    isTokenValid: () => Promise<{ success: boolean; valid: boolean; expiresAt: number | null; error?: string }>;
    getAccessToken: () => Promise<{ success: boolean; valid: boolean; expiresAt: number | null; error?: string }>;
    invalidateToken: () => Promise<{ success: boolean }>;
    getJsapiTicket: () => Promise<{ success: boolean; valid: boolean; expiresAt: number | null; error?: string }>;
    request: (path: string, method?: string, body?: Record<string, unknown> | string) => Promise<{ success: boolean; data?: unknown; error?: string }>;
    signJsapi: (url: string) => Promise<{ success: boolean; data?: { appId: string; timestamp: string; nonceStr: string; signature: string }; error?: string }>;
    getAuthCode: (authCode: string) => Promise<{ success: boolean; data?: { authCode: string }; error?: string }>;
    listDepartments: (parentId?: string) => Promise<{ success: boolean; valid: boolean; depts?: IDingTalkDept[]; error?: string }>;
    listUsers: (deptId: string, cursor?: number, size?: number) => Promise<{ success: boolean; valid: boolean; data?: { list: IDingTalkUser[]; next_cursor: number; has_more: boolean }; error?: string }>;
    syncOrganization: (strategy: 'overwrite' | 'merge' | 'skip') => Promise<{ success: boolean; report?: SyncReport; error?: string }>;
    /** 取部门（含下级部门）人员指定日期的钉钉打卡，按 07:00-08:00 时间窗判定出勤 */
    getDeptAttendance: (opts: { deptName?: string; workDate?: string; punchStart?: string; punchEnd?: string }) => Promise<{
      success: boolean;
      data?: IDingTalkDeptAttendance;
      error?: string;
    }>;
  }

  /** 钉钉部门人员在指定日期的打卡判定结果 */
  interface IDingTalkAttendancePerson {
    userid: string;
    name: string;
    deptName: string;
    /** 是否在打卡时间窗内打过卡 */
    present: boolean;
    /** 当天全部打卡时间（HH:mm:ss） */
    punchTimes: string[];
  }

  interface IDingTalkDeptAttendance {
    deptName: string;
    deptId: string;
    subDeptNames: string[];
    totalPeople: number;
    presentCount: number;
    punchStart: string;
    punchEnd: string;
    people: IDingTalkAttendancePerson[];
    warnings: string[];
  }

  interface IDingTalkDept {
    id: string;
    name: string;
    parent_id: string;
    [key: string]: unknown;
  }

  interface IDingTalkUser {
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

  interface SyncReport {
    added: number;
    updated: number;
    skipped: number;
    failed: number;
    depts: IDingTalkDept[];
    users: IDingTalkUser[];
    errors: string[];
  }
}
