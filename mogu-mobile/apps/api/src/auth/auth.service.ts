import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { DEPT_MAP, DeptOption, Employee } from '@mogu/shared';
import { PrismaService } from '../prisma/prisma.service';
import { BusinessDataService } from '../data/business-data.service';
import { ERR, fail } from '../common/api-exception';
import { maskIdCard, maskPhone } from '../common/mask';
import { ChangePasswordDto, CheckIdCardDto, LoginDto, RegisterDto } from './auth.dto';
import { Role } from './jwt-auth.guard';
import { BackendUserService } from './backend-user.service';

export interface JwtPayload {
  sub: number;
  empId: string;
  name: string;
  dept: string;
  /** 2026-11-24 新增；缺省视为 'employee'（兼容存量 token） */
  role: Role;
  /** 2026-11-26 新增；生产部管理岗（文员/厂长/主管）员工登录时签发，缺省 false */
  isAdmin?: boolean;
  /** 2026-11-26 新增；生产部班长（受限查询角色）员工登录时签发，缺省 false。
   *  班长可查「本部门」人员名单与考勤，但不能跨部门（区别于 isAdmin 查全部）。 */
  isTeamLeader?: boolean;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly data: BusinessDataService,
    private readonly jwt: JwtService,
    private readonly backendUser: BackendUserService,
  ) {}

  private resolveDept(input: string): DeptOption {
    const key = String(input || '').trim();
    const d = DEPT_MAP[key];
    if (!d) fail('DEPT_INVALID');
    return d;
  }

  /** 按身份证定位员工，找不到时给出精确原因 */
  private locate(dept: DeptOption, idCard: string): Employee {
    const emp = this.data.findEmployeeByDeptAndIdCard(dept.dbValue, idCard);
    if (emp) {
      // 2026-11-26：手机端只做「鹿茸菇生产部」，即使部门匹配上，也必须是生产部的人
      this.assertProductionEmployee(emp);
      return emp;
    }

    const anywhere = this.data.findEmployeeByIdCard(idCard);
    if (anywhere) {
      const deptOf = String(anywhere.department || '').trim();
      if (!deptOf) fail('EMPLOYEE_DEPT_EMPTY');
      fail('EMPLOYEE_DEPT_MISMATCH');
    }
    fail('EMPLOYEE_NOT_FOUND');
  }

  /** 员工必须属于「鹿茸菇生产部」，否则不允许使用手机端（2026-11-26） */
  private assertProductionEmployee(emp: Employee): void {
    if (!this.data.isProductionDept(emp.department)) fail('EMPLOYEE_NOT_IN_PRODUCTION');
  }

  /** 注册第一步：输完身份证即时校验，命中则回填姓名/电话 */
  async checkIdCard(dto: CheckIdCardDto) {
    await this.data.ensureFresh();

    // 离职优先判定：先于部门匹配，避免给离职人员「请重新选择部门」这类误导提示
    const resignedEmp = this.data.findEmployeeByIdCard(dto.idCard);
    if (resignedEmp && this.data.isResigned(resignedEmp)) {
      return {
        found: false,
        resigned: true,
        code: ERR.EMPLOYEE_RESIGNED[0],
        message: ERR.EMPLOYEE_RESIGNED[1],
      };
    }

    const dept = this.resolveDept(dto.department);

    const emp = this.data.findEmployeeByDeptAndIdCard(dept.dbValue, dto.idCard);
    if (emp) {
      // 2026-11-26：手机端只做「鹿茸菇生产部」，非生产部人员不返回可注册
      if (!this.data.isProductionDept(emp.department)) {
        return {
          found: false,
          code: ERR.EMPLOYEE_NOT_IN_PRODUCTION[0],
          message: ERR.EMPLOYEE_NOT_IN_PRODUCTION[1],
        };
      }
      const exists = await this.prisma.mobileUser.findUnique({ where: { idCard: dto.idCard } });
      return {
        found: true,
        registered: !!exists,
        employeeId: String(emp.id),
        name: String(emp.name || '').trim(),
        phone: maskPhone(emp.phone as string),
        position: String(emp.position || ''),
        department: dept.dbValue,
      };
    }

    const anywhere = this.data.findEmployeeByIdCard(dto.idCard);
    if (anywhere) {
      const deptOf = String(anywhere.department || '').trim();
      if (!deptOf) {
        return { found: false, code: ERR.EMPLOYEE_DEPT_EMPTY[0], message: ERR.EMPLOYEE_DEPT_EMPTY[1] };
      }
      return {
        found: false,
        code: ERR.EMPLOYEE_DEPT_MISMATCH[0],
        message: `该身份证属于「${deptOf}」，请重新选择部门`,
      };
    }
    return { found: false, code: ERR.EMPLOYEE_NOT_FOUND[0], message: ERR.EMPLOYEE_NOT_FOUND[1] };
  }

  async register(dto: RegisterDto) {
    await this.data.ensureFresh();

    // 离职优先判定：不给离职人员任何「密码不一致」之类的渐进式提示
    const resignedEmp = this.data.findEmployeeByIdCard(dto.idCard);
    if (resignedEmp && this.data.isResigned(resignedEmp)) fail('EMPLOYEE_RESIGNED');

    if (dto.password !== dto.confirmPassword) fail('PASSWORD_MISMATCH');

    const dept = this.resolveDept(dto.department);
    const emp = this.locate(dept, dto.idCard);
    if (this.data.isResigned(emp)) fail('EMPLOYEE_RESIGNED');

    const exists = await this.prisma.mobileUser.findUnique({ where: { idCard: dto.idCard } });
    if (exists) fail('ALREADY_REGISTERED');

    const dev = await this.prisma.mobileDevice.findUnique({ where: { deviceId: dto.deviceId } });
    if (dev) fail('DEVICE_OCCUPIED');

    const hash = await bcrypt.hash(dto.password, 10);

    let user;
    try {
      user = await this.prisma.$transaction(async (tx) => {
        const created = await tx.mobileUser.create({
          data: {
            employeeId: String(emp.id),
            department: dept.dbValue,
            name: String(emp.name || '').trim(),
            idCard: dto.idCard,
            phone: emp.phone ? String(emp.phone) : null,
            passwordHash: hash,
            lastLoginAt: new Date(),
          },
        });
        await tx.mobileDevice.create({
          data: {
            deviceId: dto.deviceId,
            userId: created.id,
            platform: dto.platform || null,
            deviceModel: dto.deviceModel || null,
            lastLoginAt: new Date(),
          },
        });
        return created;
      });
    } catch (e: any) {
      // 并发下唯一约束兜底
      if (e?.code === 'P2002') {
        const target = String(e?.meta?.target || '');
        if (target.includes('device')) fail('DEVICE_OCCUPIED');
        fail('ALREADY_REGISTERED');
      }
      throw e;
    }

    this.logger.log(`新注册：${user.name}（${dept.label} / ${user.employeeId}）`);
    // 同步登记到主系统「用户账号管理」列表，便于文员核对注册进度。
    // 内部已吞掉异常，绝不因主系统表结构变动而让注册失败。
    await this.backendUser.recordRegistration(emp, dept.label);
    return this.issue(user, emp);
  }

  async login(dto: LoginDto) {
    await this.data.ensureFresh();

    const user = await this.prisma.mobileUser.findUnique({ where: { idCard: dto.idCard } });

    // 2026-11-26：生产部管理岗（文员/厂长/主管）可直接用「身份证 + 电脑端后台密码」登录，
    // 复用主系统 users 表的密码（与旧管理员登录同源），无需先在手机端注册。
    // 这样管理岗既拥有查全员权限（isAdmin），又走员工主页面（概览/考勤/计件 + 人员查询 tab）。
    if (!user) {
      const adminToken = await this.loginAdminByBackendPassword(dto);
      if (adminToken) return adminToken;
      fail('BAD_CREDENTIALS');
    }

    // 离职判定必须早于密码校验：否则离职人员可通过对比 BAD_CREDENTIALS 试探密码
    const emp =
      this.data.getEmployeeById(user.employeeId) || this.data.findEmployeeByIdCard(dto.idCard);
    if (emp && this.data.isResigned(emp)) fail('EMPLOYEE_RESIGNED');
    // 2026-11-26：手机端只做「鹿茸菇生产部」，非生产部人员禁止登录
    if (emp) this.assertProductionEmployee(emp);

    if (user.status !== 'active') fail('ACCOUNT_DISABLED');

    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) fail('BAD_CREDENTIALS');

    const dev = await this.prisma.mobileDevice.findUnique({ where: { deviceId: dto.deviceId } });
    if (dev && dev.userId !== user.id) fail('DEVICE_OCCUPIED');

    if (!dev) {
      try {
        await this.prisma.mobileDevice.create({
          data: {
            deviceId: dto.deviceId,
            userId: user.id,
            platform: dto.platform || null,
            deviceModel: dto.deviceModel || null,
            lastLoginAt: new Date(),
          },
        });
      } catch (e: any) {
        if (e?.code === 'P2002') fail('DEVICE_OCCUPIED');
        throw e;
      }
    } else {
      await this.prisma.mobileDevice.update({
        where: { deviceId: dto.deviceId },
        data: {
          lastLoginAt: new Date(),
          platform: dto.platform || dev.platform,
          deviceModel: dto.deviceModel || dev.deviceModel,
        },
      });
    }

    await this.prisma.mobileUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

    // 2026-11-26：生产部管理岗用员工登录也签发 isAdmin，拥有查全员权限，
    // 无需再走独立管理员登录入口；role 仍固定 'employee'（走员工 tab 主页面）。
    // 班长（受限查询角色）签发 isTeamLeader，只查本部门；二者互斥。
    const isAdmin = !!emp && this.data.isProductionAdmin(emp);
    const isTeamLeader = !isAdmin && !!emp && this.data.isTeamLeader(emp);
    return this.issue(user, emp, 'employee', isAdmin, isTeamLeader);
  }

  /**
   * 管理岗「身份证 + 电脑端后台密码」登录（2026-11-26）。
   * ------------------------------------------------------------------
   * 手机端未注册（mobile_users 无此身份证）时，尝试用身份证定位员工，
   * 若该员工是「鹿茸菇生产部管理岗」（在职 + 文员/厂长/主管），
   * 则复用主系统 users 表的密码校验（与旧 POST /api/admin/login 同源）。
   * 命中则签发 isAdmin=true 的 token；否则返回 null（由调用方走 BAD_CREDENTIALS）。
   */
  private async loginAdminByBackendPassword(dto: LoginDto) {
    const emp = this.data.findEmployeeByIdCard(dto.idCard);
    if (!emp) return null;
    if (this.data.isResigned(emp)) fail('EMPLOYEE_RESIGNED');
    // 必须是生产部管理岗；普通员工或非生产部人员不适用电脑端密码登录
    if (!this.data.isProductionAdmin(emp)) return null;

    const name = String(emp.name || '').trim();
    const acc = await this.findBackendAccount(name);
    if (!acc) return null;

    const ok = await bcrypt.compare(dto.password, acc.password_hash);
    if (!ok) return null; // 密码错：交给调用方统一 BAD_CREDENTIALS，不暴露管理岗身份

    this.logger.log(`管理岗用电脑端密码登录：${name}（${emp.id} / 后台账号 ${acc.username}）`);

    // 不写 mobile_users、不绑设备（管理员可多端同时使用，同旧管理员登录口径）
    const fakeUser = {
      id: Number(acc.id),
      employeeId: String(emp.id),
      name,
      department: String(emp.department || '').trim(),
    };
    // 密码在主系统 users 表，手机端不提供改密入口
    return this.issue(fakeUser, emp, 'employee', true, false, false);
  }

  /**
   * 查主系统后台账号（复用 admin.service 的同名逻辑）。
   * users 表未纳入 Prisma 模型，用参数化 raw query 直查。
   * 匹配规则：username 或 display_name 与员工姓名完全相等。
   */
  private async findBackendAccount(name: string) {
    if (!name) return null;
    try {
      const rows = await this.prisma.$queryRawUnsafe<
        { id: number; username: string; display_name: string | null; role: string; password_hash: string }[]
      >(
        `SELECT id, username, display_name, role, password_hash
           FROM users
          WHERE username = ? OR display_name = ?
          ORDER BY (username = ?) DESC
          LIMIT 1`,
        name,
        name,
        name,
      );
      return rows?.[0] ?? null;
    } catch (e: any) {
      this.logger.error(`查询主系统账号失败：${e?.message || e}`);
      return null;
    }
  }

  /**
   * token 的主账号是否在 mobile_users（即「曾在手机端注册过」）。
   * 管理岗如果在手机端注册过，密码就在这张表里，应允许在手机端修改；
   * 直接用电脑端后台密码登录的管理岗，sub 是 users.id，不在这里。
   * 同时校验工号，避免两套自增 id 撞号时串到别人账号。
   */
  async isMobileAccount(userId: number, empId: string): Promise<boolean> {
    const user = await this.prisma.mobileUser.findUnique({ where: { id: userId } });
    return !!user && user.employeeId === String(empId || '').trim();
  }

  async changePassword(userId: number, dto: ChangePasswordDto) {
    if (dto.newPassword !== dto.confirmPassword) fail('PASSWORD_MISMATCH');

    const user = await this.prisma.mobileUser.findUnique({ where: { id: userId } });
    if (!user) fail('UNAUTHORIZED', 401);

    const ok = await bcrypt.compare(dto.oldPassword, user.passwordHash);
    if (!ok) fail('OLD_PASSWORD_WRONG');

    const hash = await bcrypt.hash(dto.newPassword, 10);
    await this.prisma.mobileUser.update({ where: { id: userId }, data: { passwordHash: hash } });
    return { changed: true };
  }

  /** 当前登录用户资料（不含敏感字段明文） */
  async profile(userId: number) {
    const user = await this.prisma.mobileUser.findUnique({ where: { id: userId } });
    if (!user) fail('UNAUTHORIZED', 401);
    await this.data.ensureFresh();
    const emp = this.data.getEmployeeById(user.employeeId);
    return {
      id: user.id,
      employeeId: user.employeeId,
      name: user.name,
      department: user.department,
      position: String(emp?.position || ''),
      idCardMasked: maskIdCard(user.idCard),
      phoneMasked: maskPhone(user.phone),
      createdAt: user.createdAt,
    };
  }

  private issue(
    user: { id: number; employeeId: string; name: string; department: string },
    emp: Employee | null,
    role: Role = 'employee',
    isAdmin = false,
    isTeamLeader = false,
    canChangePassword = true,
  ) {
    const payload: JwtPayload = {
      sub: user.id,
      empId: user.employeeId,
      name: user.name,
      dept: user.department,
      role,
      isAdmin,
      isTeamLeader,
    };
    return {
      token: this.jwt.sign(payload),
      user: {
        id: user.id,
        employeeId: user.employeeId,
        name: user.name,
        department: user.department,
        position: String(emp?.position || ''),
        role,
        isAdmin,
        isTeamLeader,
        // 手机端能否改密码：手机端注册过的账号为 true；用后台密码登录的管理岗为 false
        canChangePassword,
      },
    };
  }
}
