import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { fail } from '../common/api-exception';
import { AuthUser } from '../auth/jwt-auth.guard';
import { BusinessDataService } from '../data/business-data.service';

/**
 * 管理员守卫（必须挂在 JwtAuthGuard 之后）
 * ------------------------------------------------------------------
 * 1. 放行条件（满足其一即可）：
 *    - token.role === 'admin'（旧的管理员登录通道，保留兼容）；
 *    - token.isAdmin === true（2026-11-26 起，生产部管理岗用员工登录即签发）；
 *    - token.isTeamLeader === true（2026-11-26 起，生产部班长，受限查本部门）。
 * 2. **在职校验**：管理员被标记离职后，其存量 token 立即失效（EMPLOYEE_RESIGNED）。
 *    否则「已离职人员不可登录」只挡住了重新登录，手里还没过期的 token 仍能用 30 天。
 *
 * 查的是内存快照索引，O(1)，不构成性能负担。
 */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly data: BusinessDataService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req.user as AuthUser | undefined;
    if (!user) fail('UNAUTHORIZED', 401);
    const isAdmin =
      (user.role || 'employee') === 'admin' || user.isAdmin === true || user.isTeamLeader === true;
    if (!isAdmin) fail('FORBIDDEN', 403);

    await this.data.ensureFresh();
    const emp = this.data.getEmployeeById(user.empId);
    if (this.data.isResigned(emp)) fail('EMPLOYEE_RESIGNED');

    return true;
  }
}
