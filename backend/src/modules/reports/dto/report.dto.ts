import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export enum ReportCategory {
  OVERVIEW = 'OVERVIEW',
  TASK = 'TASK',
  EMPLOYEE = 'EMPLOYEE',
  PROJECT = 'PROJECT',
  DEPARTMENT = 'DEPARTMENT',
  TIME_TRACKING = 'TIME_TRACKING',
  TIME_LOG = 'TIME_LOG',
  APPROVAL = 'APPROVAL',
  CUSTOM = 'CUSTOM',
}

export enum ReportExportFormat {
  CSV = 'CSV',
  XLSX = 'XLSX',
  PDF = 'PDF',
}

export const REPORT_DATE_PRESETS = [
  'ALL_TIME',
  'ALL',
  'TODAY',
  'YESTERDAY',
  'LAST_7_DAYS',
  'LAST_14_DAYS',
  'LAST_30_DAYS',
  'THIS_WEEK',
  'LAST_WEEK',
  'THIS_MONTH',
  'LAST_MONTH',
  'THIS_QUARTER',
  'LAST_QUARTER',
  'THIS_YEAR',
  'LAST_YEAR',
  'CUSTOM',
] as const;

export type ReportDatePreset = (typeof REPORT_DATE_PRESETS)[number];

export type ReportGroupBy =
  | 'none'
  | 'employee'
  | 'department'
  | 'project'
  | 'status'
  | 'priority';

export type TaskMetricDrilldown =
  | 'ALL'
  | 'COMPLETED'
  | 'PENDING'
  | 'IN_PROGRESS'
  | 'OVERDUE'
  | 'RECURRING'
  | 'AWAITING_APPROVAL'
  | 'ON_TIME'
  | 'DELAYED';

export interface CustomFieldFilterInput {
  fieldId: string;
  operator: 'EQUALS' | 'CONTAINS' | 'NOT_EMPTY' | 'GT' | 'LT';
  value?: string;
}

const toStringArray = ({ value }: { value: any }): string[] | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return undefined;
};

export class ReportFilterQueryDto {
  @IsOptional()
  @IsString()
  reportType?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() ? value.trim().toUpperCase() : undefined,
  )
  @IsIn(REPORT_DATE_PRESETS)
  datePreset?: ReportDatePreset;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  employeeIds?: string[];

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  departmentIds?: string[];

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  projectIds?: string[];

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  statusIds?: string[];

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  statusCategories?: string[];

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  priorities?: string[];

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  tagIds?: string[];

  @IsOptional()
  @Transform(toStringArray)
  @IsArray()
  approvalStatuses?: string[];

  @IsOptional()
  @Transform(({ value }) => {
    if (!value) return undefined;
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : undefined;
      } catch {
        return undefined;
      }
    }
    return undefined;
  })
  @IsArray()
  customFieldFilters?: CustomFieldFilterInput[];

  @IsOptional()
  @IsString()
  groupBy?: ReportGroupBy;

  @IsOptional()
  @IsString()
  metricFilter?: TaskMetricDrilldown;

  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  departmentId?: string;

  @IsOptional()
  @IsString()
  priority?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  billableOnly?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  exceedsEstimateOnly?: boolean;

  @IsOptional()
  @IsString()
  entryType?: string;

  @IsOptional()
  @IsString()
  module?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  sortBy?: string;

  @IsOptional()
  @IsString()
  sortOrder?: 'asc' | 'desc';

  @IsOptional()
  @Transform(({ value }) => (value !== undefined ? parseInt(String(value), 10) : 1))
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(({ value }) => (value !== undefined ? parseInt(String(value), 10) : 50))
  @IsInt()
  @Min(1)
  @Max(500)
  pageSize?: number;
}

export class CreateReportDefinitionDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsEnum(ReportCategory)
  @IsNotEmpty()
  category!: ReportCategory;

  @IsString()
  @IsOptional()
  reportType?: string;

  @IsObject()
  @IsNotEmpty()
  queryConfig!: Record<string, any>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  columnsConfig?: string[];

  @IsString()
  @IsOptional()
  visibility?: 'PRIVATE' | 'WORKSPACE' | 'SHARED' | string;

  @IsArray()
  @IsOptional()
  sharedWithUserIds?: string[];

  @IsBoolean()
  @IsOptional()
  isFavorite?: boolean;

  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;
}

export class UpdateReportDefinitionDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsEnum(ReportCategory)
  @IsOptional()
  category?: ReportCategory;

  @IsString()
  @IsOptional()
  reportType?: string;

  @IsObject()
  @IsOptional()
  queryConfig?: Record<string, any>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  columnsConfig?: string[];

  @IsString()
  @IsOptional()
  visibility?: 'PRIVATE' | 'WORKSPACE' | 'SHARED' | string;

  @IsArray()
  @IsOptional()
  sharedWithUserIds?: string[];

  @IsBoolean()
  @IsOptional()
  isFavorite?: boolean;

  @IsBoolean()
  @IsOptional()
  isDefault?: boolean;
}

export class RunReportDto {
  @IsObject()
  @IsOptional()
  filterOverrides?: Record<string, any>;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;

  @IsOptional()
  @IsString()
  sortBy?: string;

  @IsOptional()
  @IsString()
  sortOrder?: 'asc' | 'desc';
}

export class RunAdhocReportDto extends ReportFilterQueryDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsArray()
  @IsOptional()
  columnsConfig?: string[];
}

export class ExportReportDto {
  @IsEnum(ReportExportFormat)
  @IsNotEmpty()
  format!: ReportExportFormat;

  @IsObject()
  @IsOptional()
  filterOverrides?: Record<string, any>;

  @IsString()
  @IsOptional()
  reportName?: string;

  @IsString()
  @IsOptional()
  reportType?: string;
}

export class DuplicateReportDto {
  @IsString()
  @IsOptional()
  name?: string;
}

export class ShareReportDto {
  @IsString()
  @IsOptional()
  visibility?: 'PRIVATE' | 'WORKSPACE' | 'SHARED';

  @IsArray()
  @IsOptional()
  sharedWithUserIds?: string[];

  @IsBoolean()
  @IsOptional()
  generateShareLink?: boolean;
}

export class CreateReportScheduleDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsOptional()
  frequency?: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM_CRON';

  @IsInt()
  @Min(0)
  @Max(6)
  @IsOptional()
  dayOfWeek?: number;

  @IsInt()
  @Min(1)
  @Max(28)
  @IsOptional()
  dayOfMonth?: number;

  @IsInt()
  @Min(0)
  @Max(23)
  @IsOptional()
  hour?: number;

  @IsInt()
  @Min(0)
  @Max(59)
  @IsOptional()
  minute?: number;

  @IsString()
  @IsOptional()
  timezone?: string;

  @IsString()
  @IsOptional()
  cronExpression?: string;

  @IsEnum(ReportExportFormat)
  @IsOptional()
  format?: ReportExportFormat;

  @IsArray()
  @IsOptional()
  recipients?: string[];

  @IsArray()
  @IsOptional()
  channels?: string[];

  @IsObject()
  @IsOptional()
  filterConfig?: Record<string, any>;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}

export class UpdateReportScheduleDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  frequency?: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM_CRON';

  @IsInt()
  @Min(0)
  @Max(6)
  @IsOptional()
  dayOfWeek?: number;

  @IsInt()
  @Min(1)
  @Max(28)
  @IsOptional()
  dayOfMonth?: number;

  @IsInt()
  @Min(0)
  @Max(23)
  @IsOptional()
  hour?: number;

  @IsInt()
  @Min(0)
  @Max(59)
  @IsOptional()
  minute?: number;

  @IsString()
  @IsOptional()
  timezone?: string;

  @IsString()
  @IsOptional()
  cronExpression?: string;

  @IsEnum(ReportExportFormat)
  @IsOptional()
  format?: ReportExportFormat;

  @IsArray()
  @IsOptional()
  recipients?: string[];

  @IsArray()
  @IsOptional()
  channels?: string[];

  @IsObject()
  @IsOptional()
  filterConfig?: Record<string, any>;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
