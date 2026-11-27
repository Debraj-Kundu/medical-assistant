import { Controller, Get, Module } from '@nestjs/common';
import { CallsModule } from './modules/calls/calls.module';
import { ConfigurationModule } from './modules/configuration/configuration.module';
import { EnquiriesModule } from './modules/enquiries/enquiries.module';
import { PrismaModule } from './prisma/prisma.service';
import { SeedService } from './seed.service';

@Controller()
class HealthController {
  @Get('health')
  health() {
    return { ok: true };
  }
}

@Module({
  imports: [PrismaModule, CallsModule, EnquiriesModule, ConfigurationModule],
  controllers: [HealthController],
  providers: [SeedService],
})
export class AppModule {}
