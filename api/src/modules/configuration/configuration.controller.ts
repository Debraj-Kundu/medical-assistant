import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { AgentKeyGuard } from '../../common/agent-key.guard';
import { ConfigurationService } from './configuration.service';

@Controller('v1/configuration')
export class ConfigurationController {
  constructor(private readonly config: ConfigurationService) {}

  @Get()
  all() {
    return this.config.forBrowser();
  }

  /** The agent's copy, with the provider API keys in full. */
  @Get('agent')
  @UseGuards(AgentKeyGuard)
  forAgent() {
    return this.config.all();
  }

  @Put()
  update(@Body() body: Record<string, unknown>) {
    return this.config.update(body);
  }
}
