import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CallsService } from './calls.service';
import { CallEndDto } from './dto';

@Controller('v1/calls')
export class CallsController {
  constructor(private readonly calls: CallsService) {}

  @Post('end')
  @HttpCode(200)
  end(@Body() dto: CallEndDto) {
    return this.calls.end(dto);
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
