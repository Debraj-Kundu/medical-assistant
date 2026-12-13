import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  UnauthorizedException,
} from '@nestjs/common';
import { TelemetryService } from './telemetry.service';

@Controller('v1/telemetry')
export class TelemetryController {
  constructor(private readonly telemetry: TelemetryService) {}

  @Post('events')
  ingest(@Headers('x-telemetry-secret') secret: string | undefined, @Body() body: unknown) {
    if (!this.telemetry.authorize(secret)) throw new UnauthorizedException('Invalid telemetry secret');
    return this.telemetry.ingest(body);
  }

  @Get()
  read(@Headers('x-telemetry-secret') secret: string | undefined, @Query('room') room: string | undefined, @Query('after') after: string | undefined) {
    if (!this.telemetry.authorize(secret)) throw new UnauthorizedException('Invalid telemetry secret');
    if (!room) throw new BadRequestException('room is required');
    const sequence = after === undefined ? 0 : Number(after);
    if (!Number.isSafeInteger(sequence) || sequence < 0) throw new BadRequestException('after must be a non-negative integer');
    return this.telemetry.read(room, sequence);
  }

  @Get('rooms')
  listRooms(@Headers('x-telemetry-secret') secret: string | undefined) {
    if (!this.telemetry.authorize(secret)) throw new UnauthorizedException('Invalid telemetry secret');
    return this.telemetry.listRooms().then((rooms) => ({ rooms }));
  }
}
