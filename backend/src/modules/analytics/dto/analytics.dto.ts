import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsIn } from 'class-validator';

export class AnalyticsQueryDto {
  @ApiPropertyOptional({
    description: 'Date range preset',
    enum: ['TODAY', 'THIS_WEEK', 'THIS_MONTH', 'LAST_30_DAYS', 'LAST_90_DAYS', 'ALL'],
    default: 'THIS_MONTH',
  })
  @IsOptional()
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
