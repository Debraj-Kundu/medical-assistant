import { Module } from '@nestjs/common';
import { ConfigurationModule } from '../configuration/configuration.module';
import { EnquiriesController } from './enquiries.controller';
import { EnquiriesService } from './enquiries.service';

@Module({ imports: [ConfigurationModule], controllers: [EnquiriesController], providers: [EnquiriesService] })
export class EnquiriesModule {}
