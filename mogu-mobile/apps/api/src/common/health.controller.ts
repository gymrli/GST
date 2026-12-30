import { Controller, Get } from '@nestjs/common';
import { BusinessDataService } from '../data/business-data.service';

@Controller('health')
export class HealthController {
  constructor(private readonly data: BusinessDataService) {}

  @Get()
  async health() {
    await this.data.ensureFresh();
    return {
      ok: true,
      service: 'mogu-mobile-api',
      time: new Date().toISOString(),
      latestProductionDate: this.data.getLatestProductionDate(),
    };
  }
}
