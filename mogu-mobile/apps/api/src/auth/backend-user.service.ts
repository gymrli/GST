import { Injectable, Logger } from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { Employee } from '@mogu/shared';
import { PrismaService } from '../prisma/prisma.service';

/**
 * 移动端注册 → 后台管理「用户账号管理」留痕
 * ------------------------------------------------------------------
 * 需求（2026-11-24）：员工在手机上注册成功后，要能在
 *   /user-management.html 的用户列表里看到这条记录，方便文员核对进度。
 *
 * 实现要点（三条红线，改动前必读）：
 *
 * 1) **绝不复用移动端的密码 hash。**
 *    主系统 users 表是「电脑端后台」的登录凭据表，role='user' 可进入
 *    /mogu 的鹿茸菇生产部、双孢菇生产部、生产监测。若把员工手机密码写进去，
 *    每位注册员工都会顺带获得电脑端后台的查看权限（含工资类页面）。
 *    因此这里写入的是一个**随机 32 字节密钥的 bcrypt 值**，任何人都对不上，
 *    该账号只能用于「留痕显示」，无法登录。
 *
 * 2) **角色单独设为 mobile_employee（显示名「移动端员工」）。**
 *    不复用 user / lr_clerk，避免污染 aggResolveUser() 里
 *    「按角色取第一个用户」的数据归属逻辑（routes/data.js）。
 *    该角色权限位写死为全 deny，即便将来有人给它配上密码，也看不到任何分组。
 *
 * 3) **失败绝不影响注册。**
 *    留痕是附加能力，主系统表结构若有变动，员工注册仍必须成功，只记错误日志。
 */
export const MOBILE_EMPLOYEE_ROLE = 'mobile_employee';
const ROLE_LABEL = '移动端员工';

/** 全分组 deny：非空 permissions 会作为前端唯一判定源，从而彻底 fail-closed */
const DENY_ALL_PERMISSIONS = JSON.stringify({
  dashboard: { web: { view: false, edit: false }, desktop: { view: false, edit: false }, mobile: { view: false, edit: false } },
  personnel: { web: { view: false, edit: false }, desktop: { view: false, edit: false }, mobile: { view: false, edit: false } },
  piecework: { web: { view: false, edit: false }, desktop: { view: false, edit: false }, mobile: { view: false, edit: false } },
  analysis: { web: { view: false, edit: false }, desktop: { view: false, edit: false }, mobile: { view: false, edit: false } },
  hrm: { web: { view: false, edit: false }, desktop: { view: false, edit: false }, mobile: { view: false, edit: false } },
  monitor: { web: { view: false, edit: false }, desktop: { view: false, edit: false }, mobile: { view: false, edit: false } },
});

@Injectable()
export class BackendUserService {
  private readonly logger = new Logger(BackendUserService.name);
  private roleReady = false;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 把一次移动端注册登记进主系统 users 表（进后台用户列表）。
   * 幂等：同一个人重复注册不会产生第二行（移动端注册本身已按身份证去重）。
   */
  async recordRegistration(emp: Employee, deptLabel: string): Promise<void> {
    const name = String(emp?.name || '').trim();
    const empId = String(emp?.id || '').trim();
    if (!name || !empId) return;

    try {
      await this.ensureRole();
      const username = await this.pickUsername(name, empId);
      // 随机且无人知晓的凭据：该行只用于留痕展示，无法登录电脑端
      const unguessable = await bcrypt.hash(randomBytes(32).toString('hex'), 10);

      await this.prisma.$executeRawUnsafe(
        `INSERT INTO users (username, password_hash, display_name, role) VALUES (?, ?, ?, ?)`,
        username,
        unguessable,
        `${name}（${deptLabel} / ${empId}）`.slice(0, 100),
        MOBILE_EMPLOYEE_ROLE,
      );

      this.logger.log(`已登记到后台用户列表：${name}（${empId} / ${deptLabel}）`);
    } catch (e: any) {
      this.logger.error(`登记后台用户列表失败：${name}（${empId}）：${e?.message || e}`);
    }
  }

  /** 角色行幂等创建（role_key 有唯一索引，INSERT IGNORE 足够） */
  private async ensureRole(): Promise<void> {
    if (this.roleReady) return;
    await this.prisma.$executeRawUnsafe(
      `INSERT IGNORE INTO custom_roles (role_key, name, description, permissions, is_system)
       VALUES (?, ?, ?, CAST(? AS JSON), 0)`,
      MOBILE_EMPLOYEE_ROLE,
      ROLE_LABEL,
      '移动端 APP 自助注册自动生成，仅用于留痕，无后台访问权限',
      DENY_ALL_PERMISSIONS,
    );
    this.roleReady = true;
  }

  /**
   * 用户名取姓名（用户列表只显示 username，且搜索按 username 模糊匹配）。
   * 重名时追加工号，绝不与既有后台账号（如「李远灿」「程序运维」）合并。
   */
  private async pickUsername(name: string, empId: string): Promise<string> {
    const taken = async (u: string) => {
      const rows = await this.prisma.$queryRawUnsafe<Array<{ id: number }>>(
        'SELECT id FROM users WHERE username = ? LIMIT 1',
        u,
      );
      return rows.length > 0;
    };

    if (!(await taken(name))) return name;
    const withId = `${name}_${empId}`.slice(0, 50);
    if (!(await taken(withId))) return withId;
    return `${name}_${empId}_${Date.now().toString(36)}`.slice(0, 50);
  }
}
