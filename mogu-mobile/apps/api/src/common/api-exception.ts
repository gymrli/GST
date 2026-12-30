import { HttpException, HttpStatus } from '@nestjs/common';

/** 统一业务异常：响应体固定为 { success:false, code, message } */
export class ApiException extends HttpException {
  constructor(code: string, message: string, status: number = HttpStatus.BAD_REQUEST) {
    super({ success: false, code, message }, status);
  }
}

export const ERR = {
  DEPT_INVALID: ['DEPT_INVALID', '所选部门无效，请重新选择'],
  IDCARD_INVALID: ['IDCARD_INVALID', '身份证号码格式不正确（18 位，尾号 X 请用大写）'],
  EMPLOYEE_NOT_FOUND: ['EMPLOYEE_NOT_FOUND', '无此员工'],
  EMPLOYEE_DEPT_MISMATCH: ['EMPLOYEE_DEPT_MISMATCH', '该身份证不在所选部门，请核对部门'],
  EMPLOYEE_DEPT_EMPTY: ['EMPLOYEE_DEPT_EMPTY', '该员工档案未填部门，请联系生产文员补录'],
  /** 2026-11-26：手机端只做「鹿茸菇生产部」，非生产部（双孢菇/综合管理部/HRM等）人员不能注册/登录 */
  EMPLOYEE_NOT_IN_PRODUCTION: ['EMPLOYEE_NOT_IN_PRODUCTION', '该员工不属于鹿茸菇生产部，无法使用本系统'],
  ALREADY_REGISTERED: ['ALREADY_REGISTERED', '该身份证已注册，请直接登录'],
  DEVICE_OCCUPIED: ['DEVICE_OCCUPIED', '此设备已绑定其他账号，一个设备只能注册/登录一个账号'],
  BAD_CREDENTIALS: ['BAD_CREDENTIALS', '身份证或密码不正确'],
  ACCOUNT_DISABLED: ['ACCOUNT_DISABLED', '账号已被停用，请联系管理员'],
  PASSWORD_MISMATCH: ['PASSWORD_MISMATCH', '两次输入的密码不一致'],
  OLD_PASSWORD_WRONG: ['OLD_PASSWORD_WRONG', '原密码不正确'],
  /* 2026-12-11 云端已有的「修改手机号」错误码（同步回本地源码，避免覆盖丢失） */
  PASSWORD_REQUIRED: ['PASSWORD_REQUIRED', '请输入当前密码'],
  PHONE_INVALID: ['PHONE_INVALID', '手机号格式不正确（11 位大陆手机号）'],
  PHONE_TAKEN: ['PHONE_TAKEN', '该手机号已被其他账号使用'],
  UNAUTHORIZED: ['UNAUTHORIZED', '登录已失效，请重新登录'],
  RATE_LIMITED: ['RATE_LIMITED', '操作过于频繁，请稍后再试'],
  INTERNAL: ['INTERNAL', '服务异常，请稍后再试'],

  /* ---------- 离职 / 管理员相关（2026-11-24 新增） ---------- */

  /** 员工档案 resignationDate 有有效日期 → 已离职，禁止注册/登录，且已签发 token 立即失效 */
  EMPLOYEE_RESIGNED: ['EMPLOYEE_RESIGNED', '该员工已离职，不能注册或登录'],
  /** 员工档案 2026-12-15 调整：管理员可查离职人员；此错误仅用于不存在 / 非鹿茸菇生产部 / 班长越权查离职 */
  EMPLOYEE_NOT_ACTIVE: ['EMPLOYEE_NOT_ACTIVE', '该员工不存在或不在可查询范围'],
  /** 目标账号不具备管理员资格（非在职 或 岗位不含 文员/经理/主管/厂长） */
  NOT_ADMIN: ['NOT_ADMIN', '该账号不是管理员'],
  /** 管理岗在员工档案里存在，但主系统 users 表没有对应账号 */
  ADMIN_ACCOUNT_NOT_FOUND: ['ADMIN_ACCOUNT_NOT_FOUND', '该管理员尚未在后台开通账号，请联系系统管理员'],
  /** 管理员后台账号密码错误（不复用 BAD_CREDENTIALS，避免文案里出现"身份证"） */
  ADMIN_BAD_CREDENTIALS: ['ADMIN_BAD_CREDENTIALS', '后台账号密码不正确'],
  /** 非管理员 token 访问管理员接口 */
  FORBIDDEN: ['FORBIDDEN', '无权访问'],
  /** 2026-11-27：计件历史月份封禁——11 号起不能查上月及更早的产量与工资 */
  PIECEWORK_HISTORY_LOCKED: ['PIECEWORK_HISTORY_LOCKED', '每月 11 号起，上月及更早的计件产量与工资暂不可查询'],
  /** 2026-11-29：管理员关闭「历史出勤记录」后，员工只能查当月考勤 */
  ATTENDANCE_HISTORY_LOCKED: ['ATTENDANCE_HISTORY_LOCKED', '历史出勤记录暂不可查询，仅可查看当月'],
} as const;

export function fail(key: keyof typeof ERR, status?: number): never {
  const [code, message] = ERR[key];
  throw new ApiException(code, message, status);
}
