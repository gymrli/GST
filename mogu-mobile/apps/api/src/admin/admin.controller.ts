import { Body, Controller, Get, Logger, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { BusinessDataService } from '../data/business-data.service';
import { JwtAuthGuard, AuthUser } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { RateLimitGuard } from '../common/rate-limit.guard';
import { fail } from '../common/api-exception';
import { normalizeMonth } from '../common/date';
import { AdminGuard } from './admin.guard';
import { AdminService } from './admin.service';
import { adminScopeOf, scopeAllowsResigned, scopeCovers, AdminScope } from './scope';
import { AdminLoginDto } from './admin.dto';
import { ViewSettingsService, ViewSettings } from '../settings/view-settings.service';
import { buildAttendanceMonth, buildDeductions, buildEmergencyInfo, buildOverview, buildOvertime, buildPieceworkMonth } from '../readonly/views';

/**
 * 管理端接口
 * ------------------------------------------------------------------
 * 公开（无需 token）：candidates / login（凭证复用主系统 users 表）
 * 需管理员 token  ：employees 及其下钻的三个只读接口（JwtAuthGuard + AdminGuard）
 * 管理员的查询范围（2026-12-15 起）：鹿茸菇生产部**在职 + 离职**人员
 *   - employees?status=resigned 查离职名单（仅管理岗：文员/经理/主管/厂长）；
 *   - 下钻接口允许查离职人员历史概览/考勤/计件；
 *   - 班长：本部门在职名单 + 概览/考勤/计件/额外加班（2026-12-18 起开放，仍限本部门在职）。
 * 2026-12-18 新增「主管按阶段限权」（见 ./scope.ts）：
 *   - 前段主管 → 一~三阶段；后段主管 → 四阶段；其余主管 → 本人所在阶段/本部；
 *   - 文员/厂长/经理 → 全部；越权一律 403。
 */
@Controller('admin')
export class AdminController {
  private readonly logger = new Logger(AdminController.name);

  constructor(
    private readonly admin: AdminService,
    private readonly data: BusinessDataService,
    private readonly settings: ViewSettingsService,
  ) {}

  /* ---------- 公开：姓名联想 / 登录 ---------- */

  /** 姓名联想：仅在「在职 + 管理岗 + 后台已开通账号」中匹配 */
  @Get('candidates')
  @UseGuards(new RateLimitGuard(60, 60_000))
  candidates(@Query('q') q?: string) {
    return this.admin.candidates(q);
  }

  /** 管理员登录：凭证复用主系统后台账号，不另设密码 */
  @Post('login')
  @UseGuards(new RateLimitGuard(15, 60_000))
  login(@Body() dto: AdminLoginDto) {
    return this.admin.login(dto);
  }

  /* ---------- 需管理员 token ---------- */

  /**
   * 员工查阅权限开关（全局）：读取
   * 仅「管理岗」（role=admin 或 isAdmin=true）可读写；班长只能看，不能改。
   */
  @Get('view-settings')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async getViewSettings(@CurrentUser() u: AuthUser) {
    this.assertRealAdmin(u);
    return this.settings.get();
  }

  /** 员工查阅权限开关（全局）：局部更新，body 只接受 5 个布尔字段 */
  @Patch('view-settings')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async updateViewSettings(@CurrentUser() u: AuthUser, @Body() body: Partial<ViewSettings>) {
    this.assertRealAdmin(u);
    const next = await this.settings.update(body || {});
    this.logger.log(
      `管理员 ${u.name}(${u.empId}) 更新查阅权限：个人产量=${next.personalOutput} 小组产量=${next.groupOutput} 人数=${next.headcount} 计件工资=${next.pieceworkWage} 历史出勤=${next.attendanceHistory}`,
    );
    return next;
  }

  /** 微信小程序 wx.request 不支持 PATCH，提供 POST 别名（与 PATCH 等价） */
  @Post('view-settings')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async updateViewSettingsByPost(@CurrentUser() u: AuthUser, @Body() body: Partial<ViewSettings>) {
    return this.updateViewSettings(u, body);
  }

  /**
   * 鹿茸菇生产部人员列表。
   * - status 缺省 / 'active'：在职人员（兼容旧客户端）；
   * - status='resigned'：已离职人员（2026-12-15 新增，**仅管理岗**可查；班长 → FORBIDDEN）；
   * - 班长只看本部门在职人员；文员/厂长/经理看全部（含离职）；
   * - 主管按阶段限权（2026-12-18）：前段一~三阶段、后段四阶段、其余本阶段。
   */
  @Get('employees')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async employees(
    @CurrentUser() u: AuthUser,
    @Query('q') q?: string,
    @Query('status') status?: string,
  ) {
    const st = status === 'resigned' ? 'resigned' : 'active';
    const scope = this.scopeOf(u);
    if (st === 'resigned' && !scopeAllowsResigned(scope)) fail('FORBIDDEN', 403);
    this.logger.log(
      `管理员/班长 ${u.name}(${u.empId}) 查询${st === 'resigned' ? '离职' : '在职'}人员列表 q=${q || ''} 范围=${scope.label}`,
    );
    return this.admin.employees(q, st, (e) => scopeCovers(scope, e));
  }

  /** 概览：结构与员工端 GET /api/overview 完全一致（班长可查本部门在职，2026-12-18 起开放） */
  @Get('employees/:empId/overview')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async overview(
    @CurrentUser() u: AuthUser,
    @Param('empId') empId: string,
    @Query('month') month?: string,
  ) {
    const emp = this.requireEmployeeInScope(u, empId);
    this.logger.log(`管理员/班长 ${u.name}(${u.empId}) 查询 ${empId} 概览`);
    return buildOverview(this.data, this.subjectOf(emp), normalizeMonth(month));
  }

  /** 考勤：结构与员工端 GET /api/attendance 完全一致 */
  @Get('employees/:empId/attendance')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async attendance(
    @CurrentUser() u: AuthUser,
    @Param('empId') empId: string,
    @Query('month') month?: string,
  ) {
    const emp = this.requireEmployeeInScope(u, empId);
    this.logger.log(`管理员/班长 ${u.name}(${u.empId}) 查询 ${empId} 考勤`);
    return buildAttendanceMonth(this.data, String(emp.id), normalizeMonth(month));
  }

  /** 计件（含产量与计件工资参考值）：结构与员工端 GET /api/piecework 一致；班长可查本部门在职（2026-12-18 起开放） */
  @Get('employees/:empId/piecework')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async piecework(
    @CurrentUser() u: AuthUser,
    @Param('empId') empId: string,
    @Query('month') month?: string,
  ) {
    const emp = this.requireEmployeeInScope(u, empId);
    this.logger.log(`管理员/班长 ${u.name}(${u.empId}) 查询 ${empId} 计件`);
    return buildPieceworkMonth(this.data, String(emp.name || '').trim(), normalizeMonth(month));
  }

  /**
   * 员工紧急信息（2026-12-15 新增）：管理岗查询/复制紧急信息用。
   * 返回字段与电脑端「一键复制紧急信息」一致：姓名 / 联系电话 / 身份证号码 / 紧急联系人 / 紧急联系电话。
   * 仅管理岗（文员/经理/主管/厂长）可查；班长 → FORBIDDEN。支持在职 + 离职人员。
   */
  @Get('employees/:empId/emergency')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async emergency(@CurrentUser() u: AuthUser, @Param('empId') empId: string) {
    this.assertRealAdmin(u);
    const emp = this.requireEmployeeInScope(u, empId);
    this.logger.log(`管理员 ${u.name}(${u.empId}) 查询 ${empId} 紧急信息`);
    return buildEmergencyInfo(emp);
  }

  /**
   * 员工绩效考核扣除（2026-12-18 新增）：金额 + 事由，按选定月查询。
   * 仅管理岗（文员/经理/主管/厂长）；班长不开放他人绩效查询 → FORBIDDEN。
   * 支持在职 + 离职人员（离职人员查历史月份）。
   */
  @Get('employees/:empId/deductions')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async deductions(
    @CurrentUser() u: AuthUser,
    @Param('empId') empId: string,
    @Query('month') month?: string,
  ) {
    this.assertRealAdmin(u);
    const emp = this.requireEmployeeInScope(u, empId);
    this.logger.log(`管理员 ${u.name}(${u.empId}) 查询 ${empId} 绩效扣除`);
    return buildDeductions(this.data, this.subjectOf(emp), normalizeMonth(month));
  }

  /**
   * 员工额外加班小时及对应日期（2026-12-18 新增）：按选定月查询。
   * 班长可查本部门在职人员（与考勤同口径）；管理岗可查全部（含离职）。
   */
  @Get('employees/:empId/overtime')
  @UseGuards(JwtAuthGuard, AdminGuard)
  async overtime(
    @CurrentUser() u: AuthUser,
    @Param('empId') empId: string,
    @Query('month') month?: string,
  ) {
    const emp = this.requireEmployeeInScope(u, empId);
    this.logger.log(`管理员/班长 ${u.name}(${u.empId}) 查询 ${empId} 加班明细`);
    return buildOvertime(this.data, this.subjectOf(emp), normalizeMonth(month));
  }

  /* ---------- 内部 ---------- */

  /** 真正的管理岗（文员/经理/主管/厂长）：role=admin 或 isAdmin=true；班长不算 */
  private isRealAdmin(u: AuthUser): boolean {
    return (u.role || 'employee') === 'admin' || u.isAdmin === true;
  }

  private assertRealAdmin(u: AuthUser) {
    if (!this.isRealAdmin(u)) fail('FORBIDDEN', 403);
  }

  /**
   * 当前账号的查询范围（2026-12-18）：
   *   1. 优先用快照里的岗位 + 部门推（前段/后段/主管/文员/厂长…），token 里不含岗位；
   *   2. 快照查不到时退回旧口径：isAdmin → 全部，班长 → 本部门，其余 → 无。
   */
  private scopeOf(u: AuthUser): AdminScope {
    const emp = this.data.getEmployeeById(String(u.empId || ''));
    if (this.isRealAdmin(u)) {
      return emp ? adminScopeOf(emp.position, emp.department) : { kind: 'all', label: '全部' };
    }
    if (u.isTeamLeader === true) {
      const dept = String(u.dept || '').trim() || String(emp?.department || '').trim();
      return { kind: 'dept', dept, label: '班长（本部门）' };
    }
    return { kind: 'none', label: '无管理范围' };
  }

  /**
   * 查询对象 + 权限范围校验（2026-12-15 起支持离职人员，2026-12-18 起主管按阶段限权）：
   *   - 文员/厂长/经理：可查鹿茸菇生产部**在职 + 离职**人员；
   *   - 主管：仅本人阶段/车间（前段一~三、后段四），可查该范围内离职人员历史；
   *   - 班长（isTeamLeader 且非管理员）：只能查本部门**在职**人员；跨部门 → FORBIDDEN，离职 → EMPLOYEE_NOT_ACTIVE。
   * 不存在 / 非鹿茸菇生产部 / 越阶段 → EMPLOYEE_NOT_ACTIVE / FORBIDDEN。
   */
  private requireEmployeeInScope(u: AuthUser, empId: string) {
    const emp = this.data.getProductionEmployeeById(empId);
    if (!emp) fail('EMPLOYEE_NOT_ACTIVE');
    const scope = this.scopeOf(u);
    if (!scopeCovers(scope, emp)) fail('FORBIDDEN', 403);
    if (this.data.isResigned(emp) && !scopeAllowsResigned(scope)) fail('EMPLOYEE_NOT_ACTIVE');
    return emp;
  }

  private subjectOf(emp: { id: unknown; name?: unknown; department?: unknown }) {
    return {
      empId: String(emp.id),
      name: String(emp.name || '').trim(),
      dept: String(emp.department || '').trim(),
    };
  }
}
