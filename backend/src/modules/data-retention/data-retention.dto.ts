import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { MAX_OVERRIDE_MONTHS } from './retention-policy';

export class LegalHoldDto {
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiPropertyOptional({
    description: 'Why data must be kept (shown to admins, kept in the audit log)',
  })
  @IsOptional()
  @IsString()
  @Length(0, 500)
  reason?: string;
}

/** Keep data longer than the platform default (12 months). Shorter values are not accepted. null = default. */
export class RetentionOverridesDto {
  @ApiPropertyOptional({ nullable: true, minimum: 12, maximum: MAX_OVERRIDE_MONTHS })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(12)
  @Max(MAX_OVERRIDE_MONTHS)
  attendanceMonths?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 12, maximum: MAX_OVERRIDE_MONTHS })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(12)
  @Max(MAX_OVERRIDE_MONTHS)
  taskTrashMonths?: number | null;

  @ApiPropertyOptional({ nullable: true, minimum: 12, maximum: MAX_OVERRIDE_MONTHS })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsInt()
  @Min(12)
  @Max(MAX_OVERRIDE_MONTHS)
  activityMonths?: number | null;
}

export class RetentionModeDto {
  @ApiProperty({ enum: ['REPORT', 'APPLY'] }) @IsIn(['REPORT', 'APPLY']) mode!: 'REPORT' | 'APPLY';
  @ApiProperty({ description: 'Recorded in the audit log' })
  @IsString()
  @Length(5, 500)
  reason!: string;
}
