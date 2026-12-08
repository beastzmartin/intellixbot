import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsEntityId, NormalizeOptionalId } from '../../../common/dto/id-validators';

export const ATTENDANCE_DATE_PRESETS = [
  'TODAY',
  'YESTERDAY',
  'LAST_7_DAYS',
  'THIS_WEEK',
  'LAST_WEEK',
  'THIS_MONTH',
  'LAST_MONTH',
  'THIS_QUARTER',
  'THIS_YEAR',
  'LAST_30_DAYS',
  'LAST_90_DAYS',
  'CUSTOM',
] as const;

export type AttendanceDatePreset = (typeof ATTENDANCE_DATE_PRESETS)[number];

export const ATTENDANCE_GROUP_BY = ['DEPARTMENT', 'BRANCH', 'TEAM'] as const;
export type AttendanceGroupBy = (typeof ATTENDANCE_GROUP_BY)[number];

export const ATTENDANCE_SORT_FIELDS = [
  'date',
  'employeeName',
  'status',
  'checkInAt',
  'checkOutAt',
  'workMinutes',
  'lateMinutes',
  'overtimeMinutes',
  'verificationStatus',
  'riskScore',
] as const;
export type AttendanceSortField = (typeof ATTENDANCE_SORT_FIELDS)[number];

function NormalizeOptionalFilterValue() {
  return Transform(({ value }) => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    if (!trimmed || trimmed.toUpperCase() === 'ALL') return undefined;
    return trimmed;
  });
}

function NormalizeOptionalUpper() {
  return Transform(({ value }) => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') return value;
    const trimmed = value.trim().toUpperCase();
    if (!trimmed || trimmed === 'ALL') return undefined;
    return trimmed;
  });
}

export class AttendanceCommandCenterQueryDto {
  @ApiPropertyOptional({ enum: ATTENDANCE_DATE_PRESETS, default: 'TODAY' })
  @Transform(({ value }) => {
    if (typeof value !== 'string') return undefined;
    const up = value.trim().toUpperCase();
    if (up === '7D') return 'LAST_7_DAYS';
    if (up === '30D') return 'LAST_30_DAYS';
    if (up === '90D') return 'LAST_90_DAYS';
    return up || undefined;
  })
  @IsIn(ATTENDANCE_DATE_PRESETS)
  @IsOptional()
  period?: AttendanceDatePreset;

  @ApiPropertyOptional({ description: 'Start date YYYY-MM-DD (UTC / workspace calendar key)' })
  @NormalizeOptionalFilterValue()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be YYYY-MM-DD' })
  @IsOptional()
  startDate?: string;

  @ApiPropertyOptional({ description: 'End date YYYY-MM-DD (UTC / workspace calendar key)' })
  @NormalizeOptionalFilterValue()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate must be YYYY-MM-DD' })
  @IsOptional()
  endDate?: string;

  @ApiPropertyOptional({ description: 'Single operational date YYYY-MM-DD' })
  @NormalizeOptionalFilterValue()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  @IsOptional()
  date?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @NormalizeOptionalFilterValue()
  @IsEntityId()
  @IsOptional()
  branchId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @NormalizeOptionalFilterValue()
  @IsEntityId()
  @IsOptional()
  locationId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @NormalizeOptionalFilterValue()
  @IsEntityId()
  @IsOptional()
  departmentId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @NormalizeOptionalFilterValue()
  @IsEntityId()
  @IsOptional()
  teamId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @NormalizeOptionalFilterValue()
  @IsEntityId()
  @IsOptional()
  employeeId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @NormalizeOptionalFilterValue()
  @IsEntityId()
  @IsOptional()
  managerId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  employmentType?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @NormalizeOptionalFilterValue()
  @IsEntityId()
  @IsOptional()
  shiftId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @NormalizeOptionalFilterValue()
  @IsEntityId()
  @IsOptional()
  policyId?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(32)
  @IsOptional()
  workMode?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  status?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  liveStatus?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  verificationMethod?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  verificationStatus?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(40)
  @IsOptional()
  captureSource?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalFilterValue()
  @IsString()
  @MaxLength(100)
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ enum: ATTENDANCE_GROUP_BY, default: 'DEPARTMENT' })
  @NormalizeOptionalUpper()
  @IsIn(ATTENDANCE_GROUP_BY)
  @IsOptional()
  groupBy?: AttendanceGroupBy;

  @ApiPropertyOptional({ enum: ATTENDANCE_SORT_FIELDS, default: 'date' })
  @NormalizeOptionalFilterValue()
  @IsIn(ATTENDANCE_SORT_FIELDS)
  @IsOptional()
  sortBy?: AttendanceSortField;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim().toLowerCase() === 'asc' ? 'asc' : value ? 'desc' : undefined,
  )
  @IsIn(['asc', 'desc'])
  @IsOptional()
  sortOrder?: 'asc' | 'desc';

  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  @IsOptional()
  page?: number;

  @ApiPropertyOptional({ default: 25 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  @IsOptional()
  pageSize?: number;

  @ApiPropertyOptional({ default: 40 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  @IsOptional()
  limit?: number;

  @ApiPropertyOptional()
  @NormalizeOptionalFilterValue()
  @IsString()
  @MaxLength(160)
  @IsOptional()
  cursor?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(48)
  @IsOptional()
  category?: string;

  @ApiPropertyOptional()
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(20)
  @IsOptional()
  severity?: string;

  @ApiPropertyOptional({ default: false })
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  fresh?: boolean;

  @ApiPropertyOptional({ enum: ['json', 'csv'], default: 'json' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsIn(['json', 'csv'])
  @IsOptional()
  format?: 'json' | 'csv';
}
