import { Global, Module } from '@nestjs/common';
import { BusinessDataService } from './business-data.service';

@Global()
@Module({
  providers: [BusinessDataService],
  exports: [BusinessDataService],
})
export class DataModule {}
