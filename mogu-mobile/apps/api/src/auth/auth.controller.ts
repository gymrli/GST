import { Body, Controller, Logger, Post, Req, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { CheckIdCardDto, LoginDto, RegisterDto } from './auth.dto';
import { RateLimitGuard } from '../common/rate-limit.guard';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger('AuthEntry');

  constructor(private readonly auth: AuthService) {}

  /**
   * 注册第一步：输完身份证即时校验并回填姓名/电话。
   * 前端是 debounce 自动查询（改部门、改号码都会触发），
   * 且车间共用一个出口 IP，阈值必须放大，否则正常使用就会 429。
   */
  @Post('check-idcard')
  @UseGuards(new RateLimitGuard(200, 60_000))
  checkIdCard(@Body() dto: CheckIdCardDto) {
    return this.auth.checkIdCard(dto);
  }

  /**
   * 注册：按身份证限流（同一人 10 分钟内最多 6 次），IP 兜底 150 次。
   * 2026-11-25 前是按 IP 10 次/分钟，全员共享额度会把后来者全部挡掉。
   */
  @Post('register')
  @UseGuards(new RateLimitGuard({ limit: 6, windowMs: 10 * 60_000, ipLimit: 150, identity: 'idCard' }))
  register(@Body() dto: RegisterDto, @Req() req: any) {
    return this.auth.register(dto).catch((e: any) => {
      this.logFailure('register', e, dto, req);
      throw e;
    });
  }

  /** 登录：同一身份证 10 分钟内最多 10 次（防爆破），IP 兜底 200 次 */
  @Post('login')
  @UseGuards(new RateLimitGuard({ limit: 10, windowMs: 10 * 60_000, ipLimit: 200, identity: 'idCard' }))
  login(@Body() dto: LoginDto, @Req() req: any) {
    return this.auth.login(dto).catch((e: any) => {
      this.logFailure('login', e, dto, req);
      throw e;
    });
  }

  /**
   * 业务失败留痕：之前 fail() 是纯抛异常、一行日志都没有，
   * 员工说「注册不上」时服务端完全查不到原因（2026-11-25 实测踩到）。
   * 身份证只保留后 6 位，绝不记录密码。
   */
  private logFailure(action: string, e: any, dto: any, req: any) {
    const code = String(e?.response?.code || e?.code || e?.message || 'UNKNOWN');
    const xff = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
    const ip = xff || req?.socket?.remoteAddress || '-';
    const card = String(dto?.idCard || '');
    const cardTail = card ? `***${card.slice(-6)}` : '-';
    const dept = dto?.department ? ` dept=${dto.department}` : '';
    this.logger.warn(`${action} 失败 code=${code} card=${cardTail}${dept} ip=${ip}`);
  }
}
