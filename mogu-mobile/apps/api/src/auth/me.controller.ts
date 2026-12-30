import { Body, Controller, Get, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { JwtAuthGuard, AuthUser } from './jwt-auth.guard';
import { ActiveEmployeeGuard } from './active-employee.guard';
import { CurrentUser } from './current-user.decorator';
import { ChangePasswordDto } from './auth.dto';
import { BusinessDataService } from '../data/business-data.service';
import { normalizeMonth } from '../common/date';
import { maskIdCard, maskPhone } from '../common/mask';
import { ApiException, fail } from '../common/api-exception';

@Controller('me')
@UseGuards(JwtAuthGuard, ActiveEmployeeGuard)
export class MeController {
  constructor(
    private readonly auth: AuthService,
    private readonly data: BusinessDataService,
  ) {}

  /**
   * 员工专属接口，拒绝管理员 token。
   * 原因：管理员 token 的 sub 是**主系统 users.id**，而 mobile_users 是另一套自增 id，
   * 直接拿 sub 查 mobile_users 会命中不相关的员工（串号）。管理员有自己的 /admin 接口。
   */
  private assertEmployee(u: AuthUser) {
    if ((u.role || 'employee') === 'admin') fail('FORBIDDEN', 403);
  }

  /**
   * 管理岗（isAdmin）的「我的」资料。
   * ------------------------------------------------------------------
   * 2026-11-26 修复「文员登录后点『我的』被踢回登录页」：
   * 管理岗用电脑端密码登录时签发的是 isAdmin=true、sub=主系统 users.id 的 token，
   * 并未写入 mobile_users。若仍走 auth.profile(sub) 去查 mobile_users 会 401，
   * 前端据此 signOut 跳登录。这里改为从 token + 员工快照直接构造资料。
   */
  private adminProfile(u: AuthUser) {
    const emp = this.data.getEmployeeById(u.empId);
    return {
      id: u.sub,
      employeeId: u.empId,
      name: u.name,
      department: u.dept || String(emp?.department || ''),
      position: String(emp?.position || ''),
      idCardMasked: maskIdCard(emp?.idCard),
      phoneMasked: maskPhone(emp?.phone),
      createdAt: null as unknown,
    };
  }

  /** 「我的」页：个人资料 + 本月出勤/产量/加班 */
  @Get()
  async me(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    this.assertEmployee(u);
    await this.data.ensureFresh();
    const m = normalizeMonth(month);
    const profile = u.isAdmin === true ? this.adminProfile(u) : await this.auth.profile(u.sub);
    const stats = this.data.monthStats(u.name, u.empId, m);

    return {
      ...profile,
      month: m,
      attendanceDays: stats.attendanceDays,
      overtimeHours: stats.overtimeHours,
      pieceworkQty: stats.pieceworkQty,
      pieceworkUnit: stats.pieceworkUnit,
      pieceworkWage: stats.pieceworkWage,
      attendanceBreakdown: stats.attendanceBreakdown,
      stageBreakdown: stats.stageBreakdown,
    };
  }

  /** 个人信息设置：仅允许改密码 */
  @Patch('password')
  async changePassword(@CurrentUser() u: AuthUser, @Body() dto: ChangePasswordDto) {
    this.assertEmployee(u);
    // 管理岗有两种登录来源：
    //   1) 手机端注册过 → sub 是 mobile_users.id，密码就在手机端，允许改；
    //   2) 用电脑端后台密码登录 → sub 是主系统 users.id，密码不在手机端，引导去后台改。
    // 不能再用 isAdmin 一律拦截，否则会把「手机端注册过的管理岗」也挡掉。
    if (u.isAdmin === true && !(await this.auth.isMobileAccount(u.sub, u.empId))) {
      throw new ApiException('FORBIDDEN', '管理岗密码请在电脑端后台修改', 403);
    }
    return this.auth.changePassword(u.sub, dto);
  }

  /** wx.request 官方不支持 PATCH，小程序走此 POST 别名，逻辑与 PATCH 完全一致 */
  @Post('password/mini')
  changePasswordMini(@CurrentUser() u: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.changePassword(u, dto);
  }
}
