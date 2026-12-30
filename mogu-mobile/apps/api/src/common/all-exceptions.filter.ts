import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';

/** 统一失败响应：{ success:false, code, message } */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exception');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse() as any;

      // ApiException 已经是标准结构
      if (body && typeof body === 'object' && body.success === false) {
        return res.status(status).json(body);
      }

      const raw = Array.isArray(body?.message) ? body.message[0] : body?.message || exception.message;
      const code =
        status === HttpStatus.BAD_REQUEST
          ? 'BAD_REQUEST'
          : status === HttpStatus.UNAUTHORIZED
            ? 'UNAUTHORIZED'
            : `HTTP_${status}`;

      if (status >= 500) this.logger.error(`${status} ${raw}`);
      return res.status(status).json({ success: false, code, message: String(raw) });
    }

    const msg = exception instanceof Error ? exception.message : String(exception);
    this.logger.error(`未捕获异常：${msg}\n${exception instanceof Error ? exception.stack : ''}`);
    return res
      .status(500)
      .json({ success: false, code: 'INTERNAL', message: '服务异常，请稍后再试' });
  }
}
