import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ListQueryDto } from './dto';
import { EnquiriesService } from './enquiries.service';

@Controller('v1/enquiries')
export class EnquiriesController {
  constructor(private readonly enquiries: EnquiriesService) {}

  @Get()
  list(@Query() q: ListQueryDto) {
    return this.enquiries.list(q);
  }

  // Validated in the service: the category decides which field rules apply (common/validation.ts).
  @Patch(':id')
  edit(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>) {
    return this.enquiries.edit(id, body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  submit(@Param('id', ParseUUIDPipe) id: string) {
    return this.enquiries.submit(id);
  }

  @Post(':id/dictate')
  @HttpCode(200)
  dictate(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>) {
    return this.enquiries.dictate(id, body);
  }

  @Post(':id/consultation')
  @HttpCode(202)
  consult(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>) {
    return this.enquiries.consult(id, body);
  }
}
