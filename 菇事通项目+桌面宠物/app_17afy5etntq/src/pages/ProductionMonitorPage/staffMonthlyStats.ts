/**
 * 员工一览·月度人员流动统计（2026-11-06 新增）
 *
 * 用于生产监测-监测看板「员工一览」新增的三张卡：本月入职人数 / 本月离职率 / 本月留存率。
 *
 * 口径（用户 2026-11-06 定案）：
 *  - 统计范围：仅「鹿茸菇生产部」人员（department 以「鹿茸菇生产部」开头，
 *    含「鹿茸菇生产部：一阶段 / 二阶段 / 三阶段 / 四阶段」子部门写法）；
 *  - 月初在职 = 所选月份上个月最后一天「已入职且未离职」的人数；
 *  - 月末在职 = 所选月份最后一天「已入职且未离职」的人数；
 *  - 本月入职 = 入职日期落在所选月份内的人数；
 *  - 本月离职 = 离职日期落在所选月份内的人数（离职当日视为已离职）；
 *  - 本月离职率 = 本月离职 ÷ (月初在职 + 本月入职)；
 *  - 本月留存率 = 月末在职 ÷ (月初在职 + 本月入职)；
 *    两者分母相同，理论上相加恒为 100%（月末 = 月初 + 入职 − 离职）；
 *  - 分母为 0（该月没有任何在册人员）时，离职率/留存率均返回 0，避免 NaN；
 *  - 三张卡**固定按所选月份统计**，不随看板「月/日」粒度切换（日粒度下取所选日所在月）。
 *
 * 纯函数模块：不依赖 React / 存储，便于 esbuild 冒烟断言。
 */

import { parseResignationDate, type IEmployee } from '@/data/personnel';

export interface StaffMonthlyStats {
  /** 所选月份 YYYY-MM */
  monthKey: string;
  /** 月初在职（上月末在册人数） */
  monthStartActive: number;
  /** 月末在职（本月末在册人数） */
  monthEndActive: number;
  /** 本月入职人数 */
  hiredCount: number;
  /** 本月入职人员名单（2026-12-24：卡片原位展开用，与 hiredCount 同源） */
  hiredRows: IEmployee[];
  /** 本月离职人数 */
  resignedCount: number;
  /** 离职率分母 = 月初在职 + 本月入职 */
  rateBase: number;
  /** 本月离职率（0~1，未乘 100） */
  turnoverRate: number;
  /** 本月留存率（0~1，未乘 100） */
  retentionRate: number;
}

/** 是否为鹿茸菇生产部人员（含「鹿茸菇生产部：X阶段」子部门写法） */
function isLrProductionEmployee(emp: { department?: string }): boolean {
  return (emp.department || '').trim().startsWith('鹿茸菇生产部');
}

/** 宽松解析日期（复用项目统一解析器），无法解析返回 null */
function parseLooseDate(s: string | undefined): Date | null {
  return parseResignationDate(s || '');
}

/**
 * 员工在某日是否「在册」：已入职（入职日期为空视作早已入职）且未离职（离职当日视为已离职）。
 * 仅比较日期部分，时间部分忽略。
 */
function isEmployedOn(emp: IEmployee, year: number, month: number, day: number): boolean {
  const target = new Date(year, month - 1, day);
  const hire = parseLooseDate(emp.hireDate);
  if (hire && startOfDay(hire) > target) return false;
  const resign = parseLooseDate(emp.resignationDate);
  if (resign && startOfDay(resign) <= target) return false;
  return true;
}

/** 去掉时间部分，仅保留日期（避免档案里带 12:00 之类的时刻影响比较） */
function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** 某日期是否落在指定年月内（忽略时刻） */
function inMonth(d: Date | null, year: number, month: number): boolean {
  if (!d) return false;
  return d.getFullYear() === year && d.getMonth() + 1 === month;
}

/**
 * 计算指定月份的入职人数 / 离职率 / 留存率。
 *
 * @param employees 全部员工档案（内部按「鹿茸菇生产部」前缀过滤）
 * @param year      所选年份
 * @param month     所选月份（1..12）
 */
export function calcStaffMonthlyStats(
  employees: IEmployee[],
  year: number,
  month: number,
  /**
   * 统计范围（2026-12-12）
   *
   * 默认只算鹿茸菇生产部（生产监测看板的原口径）。
   * 双孢菇看板的「员工一览」要算双孢菇人员，传 `isInScope: () => true`
   * （数据源本身已经是 bsmEmployees，再按部门过滤反而会漏掉部门为空的人）。
   */
  options?: { isInScope?: (emp: IEmployee) => boolean },
): StaffMonthlyStats {
  const inScope = options?.isInScope ?? isLrProductionEmployee;
  const scope = employees.filter(inScope);

  // 月初在职 = 上个月最后一天在册；月末在职 = 本月最后一天在册
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonthLastDay = new Date(prevYear, prevMonth, 0).getDate();
  const monthLastDay = new Date(year, month, 0).getDate();

  let monthStartActive = 0;
  let monthEndActive = 0;
  let hiredCount = 0;
  let resignedCount = 0;
  const hiredRows: IEmployee[] = [];

  for (const e of scope) {
    if (isEmployedOn(e, prevYear, prevMonth, prevMonthLastDay)) monthStartActive += 1;
    if (isEmployedOn(e, year, month, monthLastDay)) monthEndActive += 1;
    if (inMonth(parseLooseDate(e.hireDate), year, month)) {
      hiredCount += 1;
      hiredRows.push(e);
    }
    if (inMonth(parseLooseDate(e.resignationDate), year, month)) resignedCount += 1;
  }
  hiredRows.sort((a, b) => {
    const d = (a.hireDate || '').localeCompare(b.hireDate || '');
    return d !== 0 ? d : (a.name || '').localeCompare(b.name || '', 'zh-CN');
  });

  const rateBase = monthStartActive + hiredCount;
  const turnoverRate = rateBase > 0 ? resignedCount / rateBase : 0;
  const retentionRate = rateBase > 0 ? monthEndActive / rateBase : 0;

  return {
    monthKey: `${year}-${String(month).padStart(2, '0')}`,
    monthStartActive,
    monthEndActive,
    hiredCount,
    hiredRows,
    resignedCount,
    rateBase,
    turnoverRate,
    retentionRate,
  };
}

/** 比例 → 百分比文本（保留 1 位小数，如 2.3%） */
export function formatPercent(ratio: number): string {
  const v = Number.isFinite(ratio) ? ratio * 100 : 0;
  return `${v.toFixed(1)}%`;
}
