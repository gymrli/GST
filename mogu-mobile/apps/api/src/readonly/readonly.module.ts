import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OverviewController } from './overview.controller';
import { AttendanceController } from './attendance.controller';
import { PieceworkController } from './piecework.controller';
import { RecordsController } from './records.controller';

/** 只读接口：概览 / 考勤 / 计件 / 绩效扣除 / 额外加班 */
@Module({
  imports: [AuthModule],
  controllers: [OverviewController, AttendanceController, PieceworkController, RecordsController],
})
export class ReadonlyModule {}
