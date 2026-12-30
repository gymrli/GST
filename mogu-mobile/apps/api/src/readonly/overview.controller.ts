import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { BusinessDataService } from '../data/business-data.service';
import { JwtAuthGuard, AuthUser } from '../auth/jwt-auth.guard';
import { ActiveEmployeeGuard } from '../auth/active-employee.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { normalizeMonth } from '../common/date';
import { ViewSettingsService, DEFAULT_VIEW_SETTINGS } from '../settings/view-settings.service';
import { mask } from '../settings/view-mask';
import { buildOverview } from './views';

/** 只读接口 ①：首页概览 */
@Controller('overview')
@UseGuards(JwtAuthGuard, ActiveEmployeeGuard)
export class OverviewController {
  constructor(
    private readonly data: BusinessDataService,
    private readonly settings: ViewSettingsService,
  ) {}

  @Get()
  async get(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    await this.data.ensureFresh();
    const m = normalizeMonth(month);
    const s = await this.settings.get();
    // 管理岗查看自己的员工页时不脱敏（员工查阅权限只约束普通员工/班长）
    const effective = (u.role || 'employee') === 'admin' || u.isAdmin === true ? DEFAULT_VIEW_SETTINGS : s;
    return mask.overview(buildOverview(this.data, { empId: u.empId, name: u.name, dept: u.dept }, m), effective);
  }
}
