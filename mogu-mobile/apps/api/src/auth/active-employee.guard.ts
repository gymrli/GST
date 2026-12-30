import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { BusinessDataService } from '../data/business-data.service';
import { fail } from '../common/api-exception';
import { AuthUser } from './jwt-auth.guard';

/**
 * 在职校验守卫（必须挂在 JwtAuthGuard 之后）
 * ------------------------------------------------------------------
 * 解决「已签发 token 的存量离职账号」在 token 有效期内仍能访问的问题：
 * 例 emp944965 向国权（离职日期 2026-10-31）已注册并持有效 token，
 * 只靠登录时拦截挡不住，必须在每次请求上按快照实时复核。
 *
 * 规则：
 *   - role = 'admin' → 跳过（管理员资格由 AdminGuard 另行校验）
 *   - role = 'employee' → 快照里该 empId 的 resignationDate 有有效日期 → EMPLOYEE_RESIGNED
 *   - 快照里查不到此人（例如快照尚未包含新员工）→ 放行，避免误锁人
 */
@Injectable()
export class ActiveEmployeeGuard implements CanActivate {
  private readonly logger = new Logger(ActiveEmployeeGuard.name);

  constructor(private readonly data: BusinessDataService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthUser | undefined;
    if (!user || !user.empId) fail('UNAUTHORIZED', 401);

    if ((user.role || 'employee') === 'admin') return true;

    await this.data.ensureFresh();
    const emp = this.data.getEmployeeById(user.empId);
    if (!emp) {
      this.logger.warn(`token 中的 empId=${user.empId} 不在员工快照中，放行（请核对档案）`);
      return true;
    }
    if (this.data.isResigned(emp)) {
      this.logger.log(`拦截已离职账号访问：${user.name}（${user.empId}）`);
      fail('EMPLOYEE_RESIGNED');
    }
    return true;
  }
}
