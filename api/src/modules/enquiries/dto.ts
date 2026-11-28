import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { CATEGORIES } from '../../common/validation';

export class ListQueryDto {
  @IsOptional() @IsIn(['analysing', 'failed', 'ready', 'edited', 'submitted'])
  status?: string;

  @IsOptional() @IsIn(['inbox', 'submitted', 'transferred', 'disconnected'])
  section?: string;

  @IsOptional() @IsIn(CATEGORIES)
  category?: string;

  @IsOptional() @IsIn(['true', 'false'])
  urgent?: string;

  @IsOptional() @IsString() @MaxLength(100)
  search?: string;
}
