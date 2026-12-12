import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';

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

  @IsOptional() @IsIn(['intake', 'callback', 'followup', 'interpreter'])
  kind?: string;

  @IsOptional() @IsString() @MaxLength(32)
  caller_phone?: string | null;

  @IsOptional() @IsObject()
  live_details?: Record<string, unknown> | null;

  @IsOptional() @IsUUID()
  followup_id?: string | null;

  @IsOptional() @IsObject()
  followup_result?: { outcome?: string; summary?: string; needs_attention?: boolean; answers?: Record<string, string | null> } | null;

  @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => TranscriptLineDto)
  transcript: TranscriptLineDto[];
}
