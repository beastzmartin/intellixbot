import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsIn,
  IsBoolean,
  IsInt,
  IsArray,
  ValidateNested,
  ArrayMaxSize,
  MaxLength,
  Min,
  Max,
  IsObject,
} from 'class-validator';
import { IsEntityId, NormalizeOptionalId } from '../../../common/dto/id-validators';

export const DASHBOARD_DATE_RANGE_PRESETS = [
  'TODAY',
  'YESTERDAY',
  'THIS_WEEK',
  'LAST_WEEK',
  'THIS_MONTH',
  'LAST_MONTH',
  'THIS_QUARTER',
  'LAST_QUARTER',
  'THIS_YEAR',
  'LAST_YEAR',
  'ALL',
  'CUSTOM',
] as const;

export class DashboardOverviewQueryDto {
  @ApiPropertyOptional({ description: 'Explicit perspective key to load' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  perspective?: string;

  @ApiPropertyOptional({ enum: DASHBOARD_DATE_RANGE_PRESETS, default: 'THIS_MONTH' })
  @IsOptional()
  @IsIn(DASHBOARD_DATE_RANGE_PRESETS)
  period?: (typeof DASHBOARD_DATE_RANGE_PRESETS)[number];

  @ApiPropertyOptional({ description: 'ISO start date for CUSTOM range' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  startDate?: string;

  @ApiPropertyOptional({ description: 'ISO end date for CUSTOM range' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  endDate?: string;

  @ApiPropertyOptional({ description: 'Optional authorized department filter' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Optional authorized project filter' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  projectId?: string;

  @ApiPropertyOptional({ description: 'Optional authorized employee/assignee userId filter' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  employeeId?: string;

  @ApiPropertyOptional({ description: 'Optional authorized client filter' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  clientId?: string;

  @ApiPropertyOptional({ description: 'Task status ID or category filter (NOT_STARTED, ACTIVE, DONE, CANCELLED)' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  status?: string;

  @ApiPropertyOptional({ description: 'Task priority filter (URGENT, HIGH, MEDIUM, LOW, NONE)' })
  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'])
  priority?: string;

  @ApiPropertyOptional({ description: 'Approval status filter' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  approvalStatus?: string;

  @ApiPropertyOptional({ description: 'Tag / label name filter' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  tag?: string;

  @ApiPropertyOptional({ description: 'Search keyword matching task key or title' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ description: 'Bypass short-lived dashboard summary cache' })
  @IsOptional()
  @IsString()
  fresh?: string;
}

export class DashboardLayoutSlotDto {
  @ApiProperty({ description: 'Unique widget instance ID inside this layout' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  instanceId!: string;

  @ApiProperty({ description: 'Canonical widget ID from PART3_WIDGET_REGISTRY' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  widgetId!: string;

  @ApiPropertyOptional({ description: 'Optional custom widget header title' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  title?: string;

  @ApiPropertyOptional({ enum: ['COMPACT', 'STANDARD', 'WIDE', 'LARGE', 'FULL'] })
  @IsOptional()
  @IsIn(['COMPACT', 'STANDARD', 'WIDE', 'LARGE', 'FULL'])
  size?: 'COMPACT' | 'STANDARD' | 'WIDE' | 'LARGE' | 'FULL';

  @ApiProperty({ description: '12-column width span', enum: [4, 6, 8, 12] })
  @IsInt()
  @IsIn([4, 6, 8, 12])
  colSpan!: 4 | 6 | 8 | 12;

  @ApiPropertyOptional({ description: 'Vertical ordering position' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  rowOrder?: number;

  @ApiPropertyOptional({ description: 'Per-widget validated settings object' })
  @IsOptional()
  @IsObject()
  config?: Record<string, any>;
}

export class SaveDashboardLayoutDto {
  @ApiProperty({ description: 'Target dashboard perspective key' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  perspective!: string;

  @ApiProperty({ type: [DashboardLayoutSlotDto] })
  @IsArray()
  @ArrayMaxSize(24)
  @ValidateNested({ each: true })
  @Type(() => DashboardLayoutSlotDto)
  widgets!: DashboardLayoutSlotDto[];

  @ApiPropertyOptional({ description: 'Optional saved global filters for this layout' })
  @IsOptional()
  @IsObject()
  savedFilters?: Record<string, any>;

  @ApiPropertyOptional({ description: 'Expected optimistic concurrency revision' })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedRevision?: number;
}

export class ResetDashboardLayoutDto {
  @ApiProperty({ description: 'Target dashboard perspective key to reset to role preset' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  perspective!: string;
}

export class ActionCenterQueryDto {
  @ApiPropertyOptional({ description: 'Perspective key' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  perspective?: string;

  @ApiPropertyOptional({ description: 'Optional category filter (CRITICAL, HIGH_PRIORITY, DUE_TODAY, UPCOMING, AWAITING_ACTION, INFORMATIONAL)' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  category?: string;

  @ApiPropertyOptional({ description: 'Include snoozed items ("1" or "true")' })
  @IsOptional()
  @IsString()
  includeSnoozed?: string;

  @ApiPropertyOptional({ description: 'Optional authorized project filter' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  projectId?: string;

  @ApiPropertyOptional({ description: 'Optional authorized department filter' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string;
}

export class SnoozeActionItemDto {
  @ApiPropertyOptional({ description: 'Snooze duration in minutes (e.g. 60, 240, 1440)' })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(43200)
  minutes?: number;

  @ApiPropertyOptional({ description: 'Explicit ISO timestamp to snooze until' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  until?: string;
}

export class DismissActionItemDto {
  @ApiPropertyOptional({ description: 'Category hint for audit/validation' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  category?: string;
}

export class CreateDashboardDto {
  @ApiProperty({ description: 'Dashboard name' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional({ description: 'Dashboard description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Scope type', default: 'WORKSPACE' })
  @IsOptional()
  @IsIn(['PERSONAL', 'WORKSPACE', 'PROJECT', 'DEPARTMENT'])
  scopeType?: string;

  @ApiPropertyOptional({ description: 'Scope UUID if scoped to project or department' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  scopeId?: string;

  @ApiPropertyOptional({ description: 'Visibility', default: 'WORKSPACE' })
  @IsOptional()
  @IsIn(['WORKSPACE', 'PRIVATE'])
  visibility?: string;

  @ApiPropertyOptional({ description: 'Set as default dashboard', default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateDashboardDto {
  @ApiPropertyOptional({ description: 'Dashboard name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Dashboard description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Visibility' })
  @IsOptional()
  @IsIn(['WORKSPACE', 'PRIVATE'])
  visibility?: string;

  @ApiPropertyOptional({ description: 'Scope type' })
  @IsOptional()
  @IsIn(['PERSONAL', 'WORKSPACE', 'PROJECT', 'DEPARTMENT'])
  scopeType?: string;

  @ApiPropertyOptional({ description: 'Scope UUID if scoped to project or department' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  scopeId?: string | null;

  @ApiPropertyOptional({ description: 'Default status' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class CreateWidgetDto {
  @ApiProperty({
    description: 'Widget type',
    enum: [
      'KPI_CARD',
      'TASK_LIST',
      'BAR_CHART',
      'LINE_CHART',
      'DONUT_CHART',
      'WORKLOAD_SUMMARY',
      'APPROVAL_QUEUE',
      'RECENT_ACTIVITY',
    ],
  })
  @IsString()
  @IsNotEmpty()
  @IsIn([
    'KPI_CARD',
    'TASK_LIST',
    'BAR_CHART',
    'LINE_CHART',
    'DONUT_CHART',
    'WORKLOAD_SUMMARY',
    'APPROVAL_QUEUE',
    'RECENT_ACTIVITY',
  ])
  widgetType!: string;

  @ApiProperty({ description: 'Widget title' })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiPropertyOptional({ description: 'Optional standard metric key' })
  @IsOptional()
  @IsString()
  metricId?: string;

  @ApiPropertyOptional({ description: 'Query configuration JSON' })
  @IsOptional()
  @IsObject()
  queryConfig?: Record<string, any>;

  @ApiPropertyOptional({ description: 'Display configuration JSON' })
  @IsOptional()
  @IsObject()
  displayConfig?: Record<string, any>;

  @ApiPropertyOptional({ description: 'Layout coordinate config e.g. { x, y, w, h }' })
  @IsOptional()
  @IsObject()
  layoutConfig?: Record<string, any>;

  @ApiPropertyOptional({ description: 'Sort order index', default: 0 })
  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

export class UpdateWidgetDto {
  @ApiPropertyOptional({ description: 'Widget title' })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({ description: 'Query configuration' })
  @IsOptional()
  @IsObject()
  queryConfig?: Record<string, any>;

  @ApiPropertyOptional({ description: 'Display configuration' })
  @IsOptional()
  @IsObject()
  displayConfig?: Record<string, any>;

  @ApiPropertyOptional({ description: 'Layout configuration' })
  @IsOptional()
  @IsObject()
  layoutConfig?: Record<string, any>;

  @ApiPropertyOptional({ description: 'Sort order index' })
  @IsOptional()
  @IsInt()
  sortOrder?: number;
}
