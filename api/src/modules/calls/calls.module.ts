import { Module } from '@nestjs/common';
import { AnalysisController, AnalysisTrigger } from './analysis.trigger';
import { CallsController } from './calls.controller';
import { CallsService } from './calls.service';

@Module({ controllers: [CallsController, AnalysisController], providers: [CallsService, AnalysisTrigger] })
export class CallsModule {}
