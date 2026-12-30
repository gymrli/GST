import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { BusinessDataService } from '../data/business-data.service';
import { JwtAuthGuard, AuthUser } from '../auth/jwt-auth.guard';
import { ActiveEmployeeGuard } from '../auth/active-employee.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { canQueryPieceworkMonth, normalizeMonth } from '../common/date';
import { fail } from '../common/api-exception';
import { ViewSettingsService, DEFAULT_VIEW_SETTINGS } from '../settings/view-settings.service';
import { mask } from '../settings/view-mask';
import { buildPieceworkMonth } from './views';

/** 只读接口 ③：计件（每日个人产量 / 小组产量 / 计件人数） */
@Controller('piecework')
@UseGuards(JwtAuthGuard, ActiveEmployeeGuard)
export class PieceworkController {
  constructor(
    private readonly data: BusinessDataService,
    private readonly settings: ViewSettingsService,
  ) {}

  @Get()
  async month(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    await this.data.ensureFresh();
    const m = normalizeMonth(month);
    // 2026-11-27：历史月份（上月及更早）的产量与工资，仅在每月 1~10 号查上月时放行，11 号起封禁
    if (!canQueryPieceworkMonth(m)) fail('PIECEWORK_HISTORY_LOCKED', 403);
    const s = await this.settings.get();
    const effective = (u.role || 'employee') === 'admin' || u.isAdmin === true ? DEFAULT_VIEW_SETTINGS : s;
    return mask.piecework(buildPieceworkMonth(this.data, u.name, m), effective);
  }
}
