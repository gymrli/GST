import { Global, Module } from '@nestjs/common';
import { ViewSettingsService } from './view-settings.service';

/** 全局提供查阅权限设置（员工只读接口与管理端设置接口共用同一个进程内缓存） */
@Global()
@Module({
  providers: [ViewSettingsService],
  exports: [ViewSettingsService],
})
export class SettingsModule {}
