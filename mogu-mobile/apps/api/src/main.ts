import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });

  /**
   * 只读接口一律禁止缓存（2026-11-25）
   * --------------------------------------------------------------
   * 考勤/计件是「文员上传快照 → 手机立即可见」的强实时数据，
   * 一旦被浏览器或中间代理按启发式规则缓存，就会出现
   * 「数据库已经变了，页面还是昨天的」且刷新无效的假象。
   */
  app.use((_req: any, res: any, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.setGlobalPrefix('api');
  app.enableCors({ origin: true, credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
    }),
  );

  const port = Number(process.env.PORT || 3100);
  await app.listen(port, '0.0.0.0');
  Logger.log(`菇事通移动端 API 已启动：http://0.0.0.0:${port}/api`, 'Bootstrap');
}

bootstrap();
