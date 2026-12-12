import { Module } from '@nestjs/common';
import { FollowupsModule } from '../followups/followups.module';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';

@Module({ imports: [FollowupsModule], controllers: [CallsController], providers: [CallsService] })
export class CallsModule {}
