import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { fail } from '../common/api-exception';

/** 账号角色：员工端 / 管理员端 */
export type Role = 'employee' | 'admin';

export interface AuthUser {
  sub: number;
  empId: string;
  name: string;
  dept: string;
  /**
   * 角色。存量 token 没有该字段时一律按 'employee' 处理（见 JwtAuthGuard），
   * 因此新增字段不会让已签发的员工 token 失效。
   */
  role: Role;
  /**
   * 是否「鹿茸菇生产部管理岗」（文员/厂长/主管）。2026-11-26 起员工登录时，
   * 后端据 isProductionAdmin 判定并签发；管理岗用员工登录即拥有查全员权限，
   * 无需再走独立的管理员登录入口。
   */
  isAdmin?: boolean;
  /**
   * 是否「鹿茸菇生产部班长」（受限查询角色）。2026-11-26 起员工登录时，
   * 后端据 isTeamLeader 判定并签发；班长只能查本部门人员名单与考勤。
   */
  isTeamLeader?: boolean;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const raw = String(req.headers?.authorization || '');
    const token = raw.startsWith('Bearer ') ? raw.slice(7).trim() : '';
    if (!token) fail('UNAUTHORIZED', 401);

    let payload: Partial<AuthUser> | null = null;
    try {
      payload = this.jwt.verify(token) as Partial<AuthUser> | null;
    } catch {
      fail('UNAUTHORIZED', 401);
    }
    if (!payload || !payload.empId) fail('UNAUTHORIZED', 401);

    // 兼容 2026-11-24 之前签发的存量 token（无 role 字段）
    req.user = { ...payload, role: payload.role === 'admin' ? 'admin' : 'employee' } as AuthUser;
    return true;
  }
}
