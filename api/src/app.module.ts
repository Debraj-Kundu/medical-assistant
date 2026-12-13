import { NotesModule } from './modules/notes/notes.module';
import { Controller, Get, Module } from '@nestjs/common';
import { CallsModule } from './modules/calls/calls.module';
import { ConfigurationModule } from './modules/configuration/configuration.module';
import { EnquiriesModule } from './modules/enquiries/enquiries.module';
import { FollowupsModule } from './modules/followups/followups.module';
import { InsightsModule } from './modules/insights/insights.module';
import { LiveModule } from './modules/live/live.module';
import { PatientsModule } from './modules/patients/patients.module';
import { TelemetryModule } from './modules/telemetry/telemetry.module';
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
  imports: [PrismaModule, CallsModule, EnquiriesModule, ConfigurationModule, LiveModule, FollowupsModule, TelephonyModule, PatientsModule, InsightsModule, NotesModule, TelemetryModule],
  controllers: [HealthController],
})
export class AppModule {}
