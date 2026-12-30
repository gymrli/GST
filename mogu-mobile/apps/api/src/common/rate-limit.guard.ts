import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { fail } from './api-exception';

export interface RateLimitOptions {
  /** 单身份（身份证）在窗口内的允许次数 */
  limit?: number;
  windowMs?: number;
  /** 同一 IP 在窗口内的总次数上限（兜底，默认 max(limit*20, 120)） */
  ipLimit?: number;
  /** 身份维度取哪个业务字段；'none' 表示只按 IP */
  identity?: 'idCard' | 'none';
}

/**
 * 轻量内存限流（单进程够用）：防身份证枚举 / 密码爆破。
 *
 * 2026-11-25 改造：原来 key = 路由 + IP，在车间里是致命的——
 * 几十号员工连着同一个 WiFi，出口 IP 完全相同，register 每分钟 10 次的额度
 * 会被第一个多试两次的人吃光，后面所有人直接吃 429「操作过于频繁」。
 *
 * 现在改为**双桶**：
 *   ① 身份桶：key = 路由 + 身份证 → 同一人反复试才受限，员工之间互不影响
 *   ② IP 桶：阈值放大 20 倍以上，只用于兜住真正的批量枚举
 * 只按 IP 的旧用法仍然兼容（构造参数传数字）。
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private static readonly buckets = new Map<string, { count: number; resetAt: number }>();

  private readonly limit: number;
  private readonly windowMs: number;
  private readonly ipLimit: number;
  private readonly identity: 'idCard' | 'none';

  constructor(opts: number | RateLimitOptions = 30, windowMs = 60_000) {
    if (typeof opts === 'number') {
      this.limit = opts;
      this.windowMs = windowMs;
      this.ipLimit = opts;
      this.identity = 'none';
    } else {
      this.windowMs = opts.windowMs ?? 60_000;
      this.limit = opts.limit ?? 30;
      this.ipLimit = opts.ipLimit ?? Math.max(this.limit * 20, 120);
      this.identity = opts.identity ?? 'none';
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const route = `${req.route?.path || req.url}`;
    const ip = extractIp(req);

    // ① IP 兜底桶
    this.hit(`${route}|ip|${ip}`, this.ipLimit);

    // ② 身份桶（身份证）：拿不到就只走 IP 桶
    if (this.identity === 'idCard') {
      const idCard = String(req.body?.idCard || '').trim().toUpperCase();
      if (idCard) this.hit(`${route}|id|${idCard}`, this.limit);
    }

    return true;
  }

  private hit(key: string, limit: number) {
    const now = Date.now();
    const b = RateLimitGuard.buckets.get(key);

    if (!b || b.resetAt < now) {
      RateLimitGuard.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      // 桶数量保护：超 5000 时清掉已过期的
      if (RateLimitGuard.buckets.size > 5000) {
        for (const [k, v] of RateLimitGuard.buckets) {
          if (v.resetAt < now) RateLimitGuard.buckets.delete(k);
        }
      }
      return;
    }

    b.count++;
    if (b.count > limit) fail('RATE_LIMITED', 429);
  }
}

/** 取真实客户端 IP：nginx 会把上游 IP 追加进 X-Forwarded-For */
function extractIp(req: any): string {
  const xff = String(req.headers?.['x-forwarded-for'] || '');
  const first = xff.split(',')[0].trim();
  return first || req.socket?.remoteAddress || 'unknown';
}
