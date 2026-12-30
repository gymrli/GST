import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { Employee } from '@mogu/shared';
import { PrismaService } from '../prisma/prisma.service';
import { BusinessDataService } from '../data/business-data.service';
import { JwtPayload } from '../auth/auth.service';
import { fail } from '../common/api-exception';
import { maskPhone } from '../common/mask';
import { AdminLoginDto } from './admin.dto';

/** 主系统 client_service.users 里的一行（只取登录需要的字段） */
interface BackendAccount {
  id: number;
  username: string;
  display_name: string | null;
  role: string;
  password_hash: string;
}

/**
 * 管理员服务
 * ------------------------------------------------------------------
 * 身份判据：**在职**（resignationDate 无法解析为有效日期）
 *          且岗位包含「文员」/「经理」/「主管」/「厂长」任一关键词 → 员工档案侧命中 3 人。
 *
 * 凭证来源：**复用主系统后台账号**（client_service.users），不另建密码。
 *   用户 2026-11-24 明确：李远灿在电脑网页端后台早就有账号（users#1，role=lr_clerk），
 *   移动端不应再让他维护第二套密码。主系统与移动端都用 bcryptjs/cost 10，
 *   因此可以直接 compare 同一个 password_hash。
 *   只有「员工档案判定为管理岗」**且**「后台已开通账号」的人才会出现在候选里。
 *
 * 可查范围：仅在职人员，离职人员既不在列表也不可查询。
 */
@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly data: BusinessDataService,
    private readonly jwt: JwtService,
  ) {}

  /* ================= 列表 ================= */

  /**
   * 管理员姓名联想：仅「在职 + 管理岗 + 后台已开通账号」的人。
   * q 为空返回全部（当前仅李远灿 1 人）。
   */
  async candidates(q?: string) {
    await this.data.ensureFresh();
    const list = this.data.searchAdminCandidates(q);

    const out: Array<{
      employeeId: string;
      name: string;
      position: string;
      phoneMasked: string;
      accountName: string;
      roleLabel: string;
    }> = [];

    // 候选基数很小（≤3），逐个查后台账号可接受；没有后台账号的人不展示，
    // 避免用户选中后才发现登不进去。
    for (const e of list) {
      const name = String(e.name || '').trim();
      if (!name) continue;
      const acc = await this.findBackendAccount(name);
      if (!acc) continue;
      out.push({
        employeeId: String(e.id),
        name,
        position: String(e.position || '').trim(),
        phoneMasked: maskPhone(e.phone as string),
        accountName: String(acc.username),
        roleLabel: String(acc.role),
      });
    }
    return out;
  }

  /**
   * 鹿茸菇生产部人员名单（管理员/班长可查范围）。
   * - status='active'（默认）：在职人员；status='resigned'：已离职人员（含离职日期）。
   * - q 非空按姓名片段过滤；
   * - visible 为查询范围过滤（2026-12-18：班长=本部门、主管=本阶段、文员/厂长=全部）。
   */
  async employees(q?: string, status?: string, visible?: (e: Employee) => boolean) {
    await this.data.ensureFresh();
    const st: 'active' | 'resigned' = status === 'resigned' ? 'resigned' : 'active';
    let list = this.data.listProductionEmployees(q, st);
    if (visible) list = list.filter((e) => visible(e));
    return list.map((e) => ({
      employeeId: String(e.id),
      name: String(e.name || '').trim(),
      department: String(e.department || '').trim(),
      position: String(e.position || '').trim(),
      // 2026-11-26 用户口径：人员查询名单电话**不脱敏**，完整显示并支持点击拨号
      phone: String(e.phone || '').trim(),
      phoneMasked: maskPhone(e.phone as string),
      /** 2026-12-15：是否已离职 + 离职日期（列表展示与默认查询月份用） */
      resigned: this.data.isResigned(e),
      resignationDate: String(e.resignationDate || '').trim(),
    }));
  }

  /* ================= 登录 ================= */

  /**
   * 管理员登录：用姓名定位主系统后台账号，校验该账号密码。
   * 不绑设备、不写 mobile_devices（管理员可能在电脑与手机同时使用）。
   */
  async login(dto: AdminLoginDto) {
    await this.data.ensureFresh();

    const emp = this.data.getEmployeeById(dto.employeeId);
    if (!emp) fail('NOT_ADMIN', 403);
    // 离职优先于一切：明确告知，不让人误以为是密码问题
    if (this.data.isResigned(emp)) fail('EMPLOYEE_RESIGNED');
    if (!this.data.isAdminPosition(emp.position)) fail('NOT_ADMIN', 403);
    // 2026-11-26：管理岗还须属于「鹿茸菇生产部」，排除双孢菇厂长/技术主管/安全主管等
    if (!this.data.isProductionDept(emp.department)) fail('NOT_ADMIN', 403);

    const name = String(emp.name || '').trim();
    const acc = await this.findBackendAccount(name);
    if (!acc) fail('ADMIN_ACCOUNT_NOT_FOUND');

    const ok = await bcrypt.compare(dto.password, acc.password_hash);
    if (!ok) fail('ADMIN_BAD_CREDENTIALS');

    const payload: JwtPayload = {
      // 注意：管理员 token 的 sub 是**主系统 users.id**，不是 mobile_users.id。
      // 员工专属接口（/me、/me/password）已显式拒绝 admin 角色，避免串号。
      sub: Number(acc.id),
      empId: String(emp.id),
      name,
      dept: String(emp.department || '').trim(),
      role: 'admin',
    };

    this.logger.log(`管理员登录成功：${name}（${emp.id} / 后台账号 ${acc.username}）`);

    return {
      token: this.jwt.sign(payload),
      user: {
        id: Number(acc.id),
        employeeId: String(emp.id),
        name,
        position: String(emp.position || '').trim(),
        department: String(emp.department || '').trim(),
        role: 'admin' as const,
        // 密码在主系统 users 表，手机端不提供改密入口
        canChangePassword: false,
      },
    };
  }

  /* ================= 内部 ================= */

  /**
   * 查主系统后台账号。
   * users 表未纳入 Prisma 模型（避免动 schema / 重新 generate 影响运行中的服务），
   * 这里用参数化 raw query 直查。
   * 匹配规则：username 或 display_name 与员工姓名完全相等。
   */
  private async findBackendAccount(name: string): Promise<BackendAccount | null> {
    if (!name) return null;
    try {
      const rows = await this.prisma.$queryRawUnsafe<BackendAccount[]>(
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
}
