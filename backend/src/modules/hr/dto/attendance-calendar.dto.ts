import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  Allow,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsEntityId, NormalizeOptionalId } from '../../../common/dto/id-validators';
import {
  CALENDAR_DISPLAY_MODES,
  CALENDAR_VIEW_MODES,
  CalendarDisplayMode,
  CalendarViewMode,
  HEATMAP_METRICS,
  HeatmapMetric,
  MATRIX_GROUP_BY,
  MatrixGroupBy,
} from '../domain/attendance-calendar.domain';
import { AttendanceCommandCenterQueryDto } from './attendance-command-center.dto';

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

export class AttendanceCalendarQueryDto extends AttendanceCommandCenterQueryDto {
  @ApiPropertyOptional({ enum: CALENDAR_VIEW_MODES, default: 'MONTHLY' })
  @NormalizeOptionalUpper()
  @IsIn(CALENDAR_VIEW_MODES)
  @IsOptional()
  view?: CalendarViewMode;

  @ApiPropertyOptional({ enum: CALENDAR_DISPLAY_MODES, default: 'ATTENDANCE' })
  @NormalizeOptionalUpper()
  @IsIn(CALENDAR_DISPLAY_MODES)
  @IsOptional()
  displayMode?: CalendarDisplayMode;

  @ApiPropertyOptional({ description: 'Calendar year (2000-2100)' })
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  @IsOptional()
  year?: number;

  @ApiPropertyOptional({ description: 'Calendar month (1-12)' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  @IsOptional()
  month?: number;

  @ApiPropertyOptional({ enum: MATRIX_GROUP_BY, default: 'NONE' })
  @NormalizeOptionalUpper()
  @IsIn(MATRIX_GROUP_BY)
  @IsOptional()
  matrixGroupBy?: MatrixGroupBy;

  @ApiPropertyOptional({ enum: ['COMPACT', 'STANDARD', 'COMFORTABLE'], default: 'STANDARD' })
  @NormalizeOptionalUpper()
  @IsIn(['COMPACT', 'STANDARD', 'COMFORTABLE'])
  @IsOptional()
  density?: 'COMPACT' | 'STANDARD' | 'COMFORTABLE';

  @ApiPropertyOptional({ description: 'Leave overlay filter: APPROVED, PENDING, NONE' })
  @NormalizeOptionalUpper()
  @IsIn(['APPROVED', 'PENDING', 'NONE'])
  @IsOptional()
  leaveStatus?: string;

  @ApiPropertyOptional({ description: 'Payroll period filter: OPEN, DRAFT, UNDER_REVIEW, PENDING_APPROVAL, APPROVED, LOCKED, REOPENED' })
  @NormalizeOptionalUpper()
  @IsString()
  @MaxLength(32)
  @IsOptional()
  payrollPeriodStatus?: string;

  @ApiPropertyOptional({ description: 'Filter days/employees with open exceptions or pending verification/correction' })
  @Transform(({ value }) =>
    value === undefined || value === null || value === '' || String(value).toUpperCase() === 'ALL'
      ? undefined
      : value === true || value === 'true' || value === '1',
  )
  @IsBoolean()
  @IsOptional()
  hasExceptions?: boolean;

  @ApiPropertyOptional({ enum: HEATMAP_METRICS, default: 'STATUS' })
  @NormalizeOptionalUpper()
  @IsIn(HEATMAP_METRICS)
  @IsOptional()
  heatmapMetric?: HeatmapMetric;

  @ApiPropertyOptional({ description: 'Comma-separated YYYY-MM-DD dates for scoped export' })
  @NormalizeOptionalFilterValue()
  @IsString()
  @MaxLength(1500)
  @IsOptional()
  selectedDates?: string;

  @ApiPropertyOptional({ description: 'Comma-separated employee UUIDs for scoped matrix/export' })
  @NormalizeOptionalFilterValue()
  @IsString()
  @MaxLength(4000)
  @IsOptional()
  selectedEmployeeIds?: string;
}

export class AttendanceDayDetailQueryDto {
  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsEntityId()
  @IsOptional()
  employeeId?: string;

  @ApiPropertyOptional({ description: 'Operational date YYYY-MM-DD' })
  @NormalizeOptionalFilterValue()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  @IsOptional()
  date?: string;
}

export class SaveAttendanceCalendarViewDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  filters?: Record<string, unknown>;

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  grouping?: Record<string, unknown>;

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  visibleColumns?: string[];

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  configuration?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: ['PERSONAL', 'WORKSPACE', 'SPECIFIC'], default: 'PERSONAL' })
  @IsIn(['PERSONAL', 'WORKSPACE', 'SPECIFIC'])
  @IsOptional()
  shareScope?: 'PERSONAL' | 'WORKSPACE' | 'SPECIFIC';

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsBoolean()
  @IsOptional()
  isPinned?: boolean;
}

export class UpdateAttendanceCalendarPreferencesDto {
  @ApiPropertyOptional({ enum: CALENDAR_DISPLAY_MODES })
  @NormalizeOptionalUpper()
  @IsIn(CALENDAR_DISPLAY_MODES)
  @IsOptional()
  defaultDisplayMode?: CalendarDisplayMode;

  @ApiPropertyOptional({ enum: CALENDAR_VIEW_MODES })
  @NormalizeOptionalUpper()
  @IsIn(CALENDAR_VIEW_MODES)
  @IsOptional()
  defaultView?: CalendarViewMode;

  @ApiPropertyOptional({ enum: ['COMPACT', 'STANDARD', 'COMFORTABLE'] })
  @NormalizeOptionalUpper()
  @IsIn(['COMPACT', 'STANDARD', 'COMFORTABLE'])
  @IsOptional()
  density?: 'COMPACT' | 'STANDARD' | 'COMFORTABLE';

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  visibleIndicators?: string[];

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  lastFilters?: Record<string, unknown>;
}
