import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PayslipController } from './payslip.controller';

/** 员工本人工资条（读取电脑端文员发布的工资条） */
@Module({
  imports: [AuthModule],
  controllers: [PayslipController],
})
export class PayslipModule {}
