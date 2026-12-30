import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { BusinessDataService } from '../data/business-data.service';
import { JwtAuthGuard, AuthUser } from '../auth/jwt-auth.guard';
import { ActiveEmployeeGuard } from '../auth/active-employee.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { normalizeMonth } from '../common/date';
import { buildDeductions, buildOvertime } from './views';

/**
 * 只读接口 ④⑤：绩效考核扣除 / 额外加班明细（2026-12-18 新增）
 * ------------------------------------------------------------------
 * 员工端只能查**自己**（主体取自 token，服务端不接受前端传入的姓名/工号）：
 *   GET /api/deductions?month=YYYY-MM   绩效扣除金额 + 事由
 *   GET /api/overtime?month=YYYY-MM     额外加班小时 + 对应日期
 * 管理员查指定员工走 /api/admin/employees/:empId/deductions|overtime，
 * 返回结构与这里完全一致。
 *
 * 说明：这两个接口**不做「历史月份仅当月」限制**——需求是「员工可查自己
 * 选定月或当月的扣除/加班」，与计件历史月份的封锁口径无关。
 */
@Controller()
@UseGuards(JwtAuthGuard, ActiveEmployeeGuard)
export class RecordsController {
  constructor(private readonly data: BusinessDataService) {}

  @Get('deductions')
  async deductions(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    await this.data.ensureFresh();
    const emp = this.data.getEmployeeById(u.empId);
    return buildDeductions(
      this.data,
      { empId: String(u.empId), name: String(emp?.name || u.name || '').trim(), dept: String(u.dept || '') },
      normalizeMonth(month),
    );
  }

  @Get('overtime')
  async overtime(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    await this.data.ensureFresh();
    const emp = this.data.getEmployeeById(u.empId);
    return buildOvertime(
      this.data,
      { empId: String(u.empId), name: String(emp?.name || u.name || '').trim(), dept: String(u.dept || '') },
      normalizeMonth(month),
    );
  }
}
