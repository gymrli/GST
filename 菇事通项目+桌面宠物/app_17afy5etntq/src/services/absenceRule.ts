/**
 * 脱岗口径（2026-10-23 定稿）
 *
 * 规则（用户需求）：
 *   1. 备注内容自动识别：备注中含「脱岗」→ 脱岗日期 = 离职日期（自动填写）；
 *      其他人员只显示离职日期，脱岗日期留空；
 *   2. 脱岗日期有实际日期 → 工资核算所有数据为 0，在职状态显示「脱岗」。
 *
 * 本模块为唯一口径来源，人员信息编辑 / 导入 / 状态识别 / 工资核算统一调用，
 * 禁止各页面自行判断备注文案。
 */

/** 备注中出现即视为脱岗的关键词 */
export const ABSENCE_KEYWORD = '脱岗';

/** 备注是否包含「脱岗」 */
export function hasAbsenceRemark(remarks?: string | null): boolean {
  return String(remarks ?? '').includes(ABSENCE_KEYWORD);
}

/** 是否为有效的 yyyy-MM-dd 真实日期（用于判定「脱岗日期有实际日期」） */
export function isRealDate(value?: string | null): boolean {
  const s = String(value ?? '').trim();
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
}

/** 该人员是否处于「脱岗」状态（脱岗日期为真实日期，且备注含「脱岗」） */
export function isAbsentEmployee(emp?: { absenceDate?: string; remarks?: string } | null): boolean {
  // 备注为唯一识别依据：V0.3.52 曾把「离职日期」写进所有离职人员的脱岗日期，
  // 若只看日期会把普通离职人员误判为脱岗（工资被清零）。
  return isRealDate(emp?.absenceDate) && hasAbsenceRemark(emp?.remarks);
}

export interface IResignDates {
  resignationDate: string;
  absenceDate: string;
}

/**
 * 统一「离职日期 / 脱岗日期」口径。
 *
 * - 备注含「脱岗」：脱岗日期 = 手填脱岗日期 || 离职日期；离职日期缺失时用脱岗日期回填（两者同口径）；
 * - 备注不含「脱岗」：只保留离职日期，脱岗日期 **清空**（不填入）。
 */
export function resolveResignDates(args: {
  remarks?: string | null;
  resignationDate?: string | null;
  absenceDate?: string | null;
}): IResignDates {
  const resign = String(args.resignationDate ?? '').trim();
  const absence = String(args.absenceDate ?? '').trim();
  if (!hasAbsenceRemark(args.remarks)) {
    return { resignationDate: resign, absenceDate: '' };
  }
  const unified = absence || resign;
  return {
    resignationDate: resign || unified,
    absenceDate: unified,
  };
}
