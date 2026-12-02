import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, IsIn } from 'class-validator';

const RANGE_ALIAS: Record<string, string> = {
  today: 'TODAY',
  week: 'THIS_WEEK',
  this_week: 'THIS_WEEK',
  month: 'THIS_MONTH',
  this_month: 'THIS_MONTH',
  quarter: 'LAST_90_DAYS',
  last_90_days: 'LAST_90_DAYS',
  last_30_days: 'LAST_30_DAYS',
  all: 'ALL',
};

export class AnalyticsQueryDto {
  @ApiPropertyOptional({
    description: 'Date range preset',
    enum: ['TODAY', 'THIS_WEEK', 'THIS_MONTH', 'LAST_30_DAYS', 'LAST_90_DAYS', 'ALL'],
    default: 'THIS_MONTH',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const norm = value.trim();
    return RANGE_ALIAS[norm.toLowerCase()] || norm.toUpperCase();
  })
  @IsIn(['TODAY', 'THIS_WEEK', 'THIS_MONTH', 'LAST_30_DAYS', 'LAST_90_DAYS', 'ALL'])
  range?: 'TODAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'LAST_30_DAYS' | 'LAST_90_DAYS' | 'ALL';

  @ApiPropertyOptional({ description: 'Optional workspace UUID filter' })
  @IsOptional()
  @IsString()
  workspaceId?: string;

  @ApiPropertyOptional({ description: 'Custom start date ISO' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ description: 'Custom end date ISO' })
  @IsOptional()
  @IsString()
  endDate?: string;
}
