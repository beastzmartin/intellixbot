import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Allow,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsEntityId, NormalizeOptionalId } from '../../../common/dto/id-validators';

export class CreateSavedViewDto {
  @ApiProperty({ description: 'View name', example: 'High Priority Sprint Tasks' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({
    description: 'View layout type',
    enum: ['LIST', 'BOARD', 'TABLE', 'CALENDAR', 'TIMELINE', 'GANTT', 'WORKLOAD', 'APPROVALS', 'ATTENDANCE_CALENDAR'],
    default: 'TABLE',
  })
  @IsOptional()
  @IsIn(['LIST', 'BOARD', 'TABLE', 'CALENDAR', 'TIMELINE', 'GANTT', 'WORKLOAD', 'APPROVALS', 'ATTENDANCE_CALENDAR'])
  viewType?: string;

  @ApiPropertyOptional({ description: 'Project ID if view is project-scoped' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  projectId?: string;

  @ApiPropertyOptional({ description: 'Task List ID if view is list-scoped' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  taskListId?: string;

  @ApiPropertyOptional({ description: 'JSON filter configuration or structured filter object' })
  @Allow()
  @IsOptional()
  filters?: any;

  @ApiPropertyOptional({ description: 'JSON sorting configuration' })
  @Allow()
  @IsOptional()
  sorting?: any;

  @ApiPropertyOptional({ description: 'JSON grouping configuration' })
  @Allow()
  @IsOptional()
  grouping?: any;

  @ApiPropertyOptional({ description: 'JSON array or string array of visible column keys' })
  @Allow()
  @IsOptional()
  visibleColumns?: any;

  @ApiPropertyOptional({ description: 'JSON display configuration' })
  @Allow()
  @IsOptional()
  configuration?: any;

  @ApiPropertyOptional({ description: 'View visibility', enum: ['PRIVATE', 'WORKSPACE'], default: 'WORKSPACE' })
  @IsOptional()
  @IsIn(['PRIVATE', 'WORKSPACE'])
  visibility?: string;

  @ApiPropertyOptional({ description: 'Granular share scope', enum: ['PERSONAL', 'WORKSPACE', 'SPECIFIC'], default: 'PERSONAL' })
  @IsOptional()
  @IsIn(['PERSONAL', 'WORKSPACE', 'SPECIFIC'])
  shareScope?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isShared?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sharedUserIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sharedDepartmentIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isPinned?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  presetKey?: string;

  @ApiPropertyOptional({ description: 'Set as default view for this scope', default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateSavedViewDto {
  @ApiPropertyOptional({ description: 'View name' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'View layout type',
    enum: ['LIST', 'BOARD', 'TABLE', 'CALENDAR', 'TIMELINE', 'GANTT', 'WORKLOAD', 'APPROVALS', 'ATTENDANCE_CALENDAR'],
  })
  @IsOptional()
  @IsIn(['LIST', 'BOARD', 'TABLE', 'CALENDAR', 'TIMELINE', 'GANTT', 'WORKLOAD', 'APPROVALS', 'ATTENDANCE_CALENDAR'])
  viewType?: string;

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  filters?: any;

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  sorting?: any;

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  grouping?: any;

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  visibleColumns?: any;

  @ApiPropertyOptional({ description: 'JSON display configuration' })
  @Allow()
  @IsOptional()
  configuration?: any;

  @ApiPropertyOptional({ description: 'View visibility', enum: ['PRIVATE', 'WORKSPACE'] })
  @IsOptional()
  @IsIn(['PRIVATE', 'WORKSPACE'])
  visibility?: string;

  @ApiPropertyOptional({ enum: ['PERSONAL', 'WORKSPACE', 'SPECIFIC'] })
  @IsOptional()
  @IsIn(['PERSONAL', 'WORKSPACE', 'SPECIFIC'])
  shareScope?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isShared?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sharedUserIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sharedDepartmentIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPinned?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class ReorderSavedViewsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  orderedViewIds!: string[];
}

export class UpsertTaskTablePreferenceDto {
  @ApiPropertyOptional({ default: 'TASKS_HUB' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  contextKey?: string;

  @ApiPropertyOptional({ enum: ['TABLE', 'LIST', 'BOARD', 'CALENDAR'], default: 'TABLE' })
  @IsOptional()
  @IsIn(['TABLE', 'LIST', 'BOARD', 'CALENDAR'])
  viewMode?: string;

  @ApiPropertyOptional({ type: [String] })
  @Allow()
  @IsOptional()
  visibleColumns?: string[] | string;

  @ApiPropertyOptional({ type: [String] })
  @Allow()
  @IsOptional()
  columnOrder?: string[] | string;

  @ApiPropertyOptional()
  @Allow()
  @IsOptional()
  columnWidths?: Record<string, number> | string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sortBy?: string | null;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc' | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupBy?: string | null;

  @ApiPropertyOptional()
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  defaultSavedViewId?: string | null;
}
