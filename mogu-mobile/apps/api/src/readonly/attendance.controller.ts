import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { BusinessDataService } from '../data/business-data.service';
import { JwtAuthGuard, AuthUser } from '../auth/jwt-auth.guard';
import { ActiveEmployeeGuard } from '../auth/active-employee.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { currentMonth, normalizeMonth } from '../common/date';
import { fail } from '../common/api-exception';
import { ViewSettingsService, DEFAULT_VIEW_SETTINGS } from '../settings/view-settings.service';
import { mask } from '../settings/view-mask';
import { buildAttendanceMonth } from './views';

/** 只读接口 ②：考勤（日历式整月） */
@Controller('attendance')
@UseGuards(JwtAuthGuard, ActiveEmployeeGuard)
export class AttendanceController {
  constructor(
    private readonly data: BusinessDataService,
    private readonly settings: ViewSettingsService,
  ) {}

  @Get()
  async month(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    await this.data.ensureFresh();
    const m = normalizeMonth(month);
    const s = await this.settings.get();
    const effective = (u.role || 'employee') === 'admin' || u.isAdmin === true ? DEFAULT_VIEW_SETTINGS : s;
    // 2026-11-29：管理员关闭「历史出勤记录」后，员工只能查当月，上月及更早一律拦截
    if (!effective.attendanceHistory && m < currentMonth()) fail('ATTENDANCE_HISTORY_LOCKED', 403);
    return mask.attendance(buildAttendanceMonth(this.data, u.empId, m), effective);
  }
}
