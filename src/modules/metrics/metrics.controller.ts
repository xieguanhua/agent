import { Controller, Get, Header } from '@nestjs/common';
import { MetricsService } from '../infra/metrics.service';

@Controller()
export class MetricsController {
  constructor(private readonly metricsService: MetricsService) {}

  @Get('metrics')
  @Header('Content-Type', 'text/plain')
  async getMetrics() {
    return this.metricsService.getMetricsText();
  }
}
