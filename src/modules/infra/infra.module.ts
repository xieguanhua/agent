import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { InfraService } from './infra.service';
import { MetricsService } from './metrics.service';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [InfraService, MetricsService],
  exports: [InfraService, MetricsService],
})
export class InfraModule {}
