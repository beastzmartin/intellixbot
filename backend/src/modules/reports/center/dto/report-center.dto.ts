import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { INSIGHT_VIEWS } from '../report-insights.service';
import { DATE_BASES, GROUPINGS, Grouping, PERIOD_PRESETS } from '../report-config';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsISO8601,
  ValidateNested,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  FORMATS,
  MODES,
  REPORT_TYPE_KEYS,
  ReportFormat,
  ReportMode,
  ReportTypeKey,
  ReportVisibility,
  VISIBILITIES,
} from '../report-config';

/** The configuration itself is read field by field by `parseReportConfig`. */
export class ReportConfigDto {
  @ApiProperty({
    type: 'object',
    description: 'Report Builder configuration',
    additionalProperties: true,
  })
  @IsObject()
  config!: Record<string, unknown>;
}

export class CreateReportDto extends ReportConfigDto {
  @ApiPropertyOptional({
    description: 'The same key returns the same report instead of creating another one',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,80}$/)
  idempotencyKey?: string;
}

export class RegenerateReportDto {
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: 'Changed configuration; omitted = unchanged',
  })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,80}$/)
  idempotencyKey?: string;
}

export class RenameReportDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;
}

export class ShareGeneratedReportDto {
  @ApiProperty({ enum: VISIBILITIES })
  @IsIn(VISIBILITIES)
  visibility!: ReportVisibility;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  userIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  roleIds?: string[];
}

class PageDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize?: number;
}

export class AuditQueryDto extends PageDto {}

const SORTS = [
  'newest',
  'oldest',
  'name_asc',
  'name_desc',
  'generated',
  'size',
  'records',
  'opened',
] as const;
const VIEWS = ['all', 'mine', 'shared', 'personal', 'recent'] as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ListReportsDto extends PageDto {
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsIn(VIEWS) view?: (typeof VIEWS)[number];
  @IsOptional() @IsIn(SORTS) sort?: (typeof SORTS)[number];
  @IsOptional() @IsString() @MaxLength(300) types?: string;
  @IsOptional() @IsString() @MaxLength(200) status?: string;
  @IsOptional() @IsString() @MaxLength(60) format?: string;
  @IsOptional() @IsString() @MaxLength(120) visibility?: string;
  @IsOptional() @IsString() @MaxLength(2000) createdBy?: string;
  @IsOptional() @IsString() @MaxLength(300) period?: string;
  @IsOptional() @IsString() @MaxLength(64) projectId?: string;
  @IsOptional() @IsString() @MaxLength(64) departmentId?: string;
  @IsOptional() @Matches(DAY) createdFrom?: string;
  @IsOptional() @Matches(DAY) createdTo?: string;
  @IsOptional() @IsIn(['true', 'false']) favourite?: string;
  @IsOptional() @IsIn(['true', 'false']) archived?: string;
}

export class ReportDataDto extends PageDto {
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsString() @MaxLength(80) sort?: string;
  @IsOptional() @IsIn(['asc', 'desc']) direction?: 'asc' | 'desc';
}

export class ColumnsQueryDto {
  @ApiProperty({ enum: REPORT_TYPE_KEYS })
  @IsIn(REPORT_TYPE_KEYS)
  type!: ReportTypeKey;

  @IsOptional()
  @IsIn(MODES)
  mode?: ReportMode;
}

const SETTING_VISIBILITIES = ['PRIVATE', 'WORKSPACE'] as const;

export class UpdateReportSettingsDto {
  @IsOptional() @IsInt() @Min(1) @Max(365) retentionDays?: number;
  @IsOptional() @IsInt() @Min(0) @Max(30) expiryNoticeDays?: number;
  @IsOptional() @IsIn([0, 1, 6]) weekStartsOn?: number;
  @IsOptional() @IsIn(FORMATS) defaultFormat?: ReportFormat;
  @IsOptional() @IsIn(REPORT_TYPE_KEYS) defaultType?: ReportTypeKey;
  @IsOptional() @IsIn(PERIOD_PRESETS.filter((p) => p !== 'CUSTOM')) defaultPeriod?: string;
  @IsOptional() @IsIn(DATE_BASES) defaultBasis?: string;
  @IsOptional() @IsIn(SETTING_VISIBILITIES) defaultVisibility?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  defaultColumns?: string[];
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @IsIn(FORMATS, { each: true })
  allowedFormats?: string[];
  @IsOptional() @IsBoolean() includeArchived?: boolean;
  @IsOptional() @IsBoolean() includeCancelled?: boolean;
  @IsOptional() @IsBoolean() pdfBranding?: boolean;
}

export class ReportPreferencesDto {
  @IsOptional() @IsIn(PERIOD_PRESETS.filter((p) => p !== 'CUSTOM')) period?: string;
  @IsOptional() @IsIn(FORMATS) format?: ReportFormat;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  columns?: string[];
  @IsOptional() @IsIn(['summary', 'detailed']) reportView?: string;
  @IsOptional() @IsObject() filters?: Record<string, unknown>;
}

export class DrillDto {
  @IsOptional() @Matches(/^[A-Z0-9_]{1,40}$/) metric?: string;
  @IsOptional() @IsString() @MaxLength(64) employeeId?: string;
  @IsOptional() @IsString() @MaxLength(64) departmentId?: string;
  @IsOptional() @IsString() @MaxLength(64) projectId?: string;
  @IsOptional() @IsString() @MaxLength(64) milestoneId?: string;
  @IsOptional() @IsString() @MaxLength(64) statusId?: string;
  @IsOptional() @Matches(/^[A-Z_]{1,20}$/) priority?: string;
  @IsOptional() @Matches(/^[A-Z0-9_]{1,20}$/) bucket?: string;
  @IsOptional() @Matches(/^[A-Z_]{1,40}$/) approvalStatus?: string;
  @IsOptional() @IsIn(['ASSIGNED_TO', 'ASSIGNED_BY', 'CREATED_BY']) relation?:
    'ASSIGNED_TO' | 'ASSIGNED_BY' | 'CREATED_BY';
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
  @IsOptional() @IsIn(['created', 'completed']) dateOf?: 'created' | 'completed';
}

export class InsightDto extends PageDto {
  @IsObject() config!: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(40) sort?: string;
  @IsOptional() @IsIn(['asc', 'desc']) direction?: 'asc' | 'desc';
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsIn(GROUPINGS) groupBy?: Grouping;
  @IsOptional() @IsIn(['day', 'week', 'month']) trend?: 'day' | 'week' | 'month';
  @IsOptional() @IsIn(['occurrences', 'templates', 'until_done']) section?:
    'occurrences' | 'templates' | 'until_done';
}

export class InsightDrillDto extends InsightDto {
  @IsIn(INSIGHT_VIEWS) view!: (typeof INSIGHT_VIEWS)[number];
  @ValidateNested() @Type(() => DrillDto) drill!: DrillDto;
}

export class SaveTemplateDto extends ReportConfigDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsIn(['PERSONAL', 'WORKSPACE']) scope?: 'PERSONAL' | 'WORKSPACE';
  @IsOptional() @IsIn(['REPORT', 'COLUMNS']) kind?: 'REPORT' | 'COLUMNS';
}

export class UpdateTemplateDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsIn(['PERSONAL', 'WORKSPACE']) scope?: 'PERSONAL' | 'WORKSPACE';
  @IsOptional() @IsObject() config?: Record<string, unknown>;
}

export class ListTemplatesDto {
  @IsOptional() @IsIn(['REPORT', 'COLUMNS']) kind?: 'REPORT' | 'COLUMNS';
  @IsOptional() @IsIn(REPORT_TYPE_KEYS) type?: ReportTypeKey;
}

export class GenerateFromTemplateDto {
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,80}$/)
  idempotencyKey?: string;
}
