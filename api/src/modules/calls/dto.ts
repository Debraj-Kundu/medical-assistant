import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';

export class TranscriptLineDto {
  @IsIn(['user', 'assistant'])
  role: 'user' | 'assistant';

  @IsString() @MaxLength(10_000)
  content: string;

  @IsInt() @Min(0)
  start_ms: number;
}

export class CallEndDto {
  @IsString() @MaxLength(200)
  room_name: string;

  @IsISO8601()
  started_at: string;

  @IsISO8601()
  ended_at: string;

  @IsOptional() @IsString() @MaxLength(1000)
  recording_url?: string | null;

  @IsOptional() @IsBoolean()
  is_urgent?: boolean;

  @IsOptional() @IsString() @MaxLength(1000)
  red_flag_reason?: string | null;

  @IsOptional() @IsBoolean()
  is_transferred?: boolean;

  @IsOptional() @IsString() @MaxLength(1000)
  transfer_reason?: string | null;

  @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => TranscriptLineDto)
  transcript: TranscriptLineDto[];
}
