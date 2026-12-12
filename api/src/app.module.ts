import { Controller, Get, Module } from '@nestjs/common';
import { AnalyticsModule } from './modules/analytics/analytics.controller';
import { CallsModule } from './modules/calls/calls.module';
import { ConfigurationModule } from './modules/configuration/configuration.module';
import { EnquiriesModule } from './modules/enquiries/enquiries.module';
import { FollowupsModule } from './modules/followups/followups.module';
import { InsightsModule } from './modules/insights/insights.module';
import { LiveModule } from './modules/live/live.module';
import { PatientsModule } from './modules/patients/patients.module';
import { TelephonyModule } from './modules/telephony/telephony.module';
import { PrismaModule } from './prisma/prisma.service';

@Controller()
class HealthController {
  @Get('health')
  health() {
    return { ok: true };
  }
}

@Module({
  imports: [PrismaModule, CallsModule, EnquiriesModule, ConfigurationModule, LiveModule, FollowupsModule, TelephonyModule, PatientsModule, InsightsModule],
  controllers: [HealthController],
})
export class AppModule {}
