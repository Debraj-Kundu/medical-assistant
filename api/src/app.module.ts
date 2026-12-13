import { Controller, Get, Module } from '@nestjs/common';
import { AnalyticsModule } from './modules/analytics/analytics.controller';
import { CallsModule } from './modules/calls/calls.module';
import { ConfigurationModule } from './modules/configuration/configuration.module';
import { EnquiriesModule } from './modules/enquiries/enquiries.module';
import { TelemetryModule } from './modules/telemetry/telemetry.module';
import { PrismaModule } from './prisma/prisma.service';

@Controller()
class HealthController {
  @Get('health')
  health() {
    return { ok: true };
  }
}

@Module({
  imports: [PrismaModule, AnalyticsModule, CallsModule, EnquiriesModule, ConfigurationModule, TelemetryModule],
  controllers: [HealthController],
})
export class AppModule {}
