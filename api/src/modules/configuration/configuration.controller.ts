import { Body, Controller, Get, Put } from '@nestjs/common';
import { ConfigurationService } from './configuration.service';

@Controller('v1/configuration')
export class ConfigurationController {
  constructor(private readonly config: ConfigurationService) {}

  @Get()
  all() {
    return this.config.all();
  }

  @Put()
  update(@Body() body: Record<string, unknown>) {
    return this.config.update(body);
  }
}
