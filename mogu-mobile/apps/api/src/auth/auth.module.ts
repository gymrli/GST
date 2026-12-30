import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './jwt-auth.guard';
import { ActiveEmployeeGuard } from './active-employee.guard';
import { MeController } from './me.controller';
import { BackendUserService } from './backend-user.service';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        secret: cfg.get<string>('JWT_SECRET') || 'mogu-mobile-dev-secret',
        signOptions: { expiresIn: (cfg.get<string>('JWT_EXPIRES_IN') || '30d') as any },
      }),
    }),
  ],
  controllers: [AuthController, MeController],
  providers: [AuthService, BackendUserService, JwtAuthGuard, ActiveEmployeeGuard],
  exports: [AuthService, JwtAuthGuard, ActiveEmployeeGuard, JwtModule],
})
export class AuthModule {}
