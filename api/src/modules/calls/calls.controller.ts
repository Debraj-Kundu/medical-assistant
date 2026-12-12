import { AgentKeyGuard } from '../../common/agent-key.guard';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { CallsService } from './calls.service';
import { CallEndDto } from './dto';

@Controller('v1/calls')
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @UseGuards(AgentKeyGuard)
  @Post('end')
  @HttpCode(200)
  end(@Body() dto: CallEndDto) {
    return this.calls.end(dto);
  }

  /** Agent only: has this number called in the last 7 days? (caller ID greeting) */
  @UseGuards(AgentKeyGuard)
  @Get('recent')
  recent(@Query('phone') phone: string, @Query('days') days?: string) {
    return this.calls.recent(phone ?? '', Number(days) || 7);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.calls.get(id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  retry(@Param('id', ParseUUIDPipe) id: string) {
    return this.calls.retry(id);
  }
}
