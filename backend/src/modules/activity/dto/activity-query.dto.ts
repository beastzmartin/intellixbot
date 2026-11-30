import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export enum ActivityCategory {
  ALL = 'ALL',
  CREATED = 'CREATED',
  STATUS = 'STATUS',
  COMMENTS = 'COMMENTS',
  COMPLETED = 'COMPLETED',
  ASSIGNED = 'ASSIGNED',
  PRIORITY = 'PRIORITY',
  AUTOMATIONS = 'AUTOMATIONS',
  PROJECTS = 'PROJECTS',
  DEPARTMENTS = 'DEPARTMENTS',
  CHECKLISTS = 'CHECKLISTS',
  APPROVALS = 'APPROVALS',
  PROOF = 'PROOF',
  ATTACHMENTS = 'ATTACHMENTS',
  REMINDERS = 'REMINDERS',
  DUE_DATE = 'DUE_DATE',
  TIME_TRACKING = 'TIME_TRACKING',
  CLIENTS = 'CLIENTS',
  ARCHIVED = 'ARCHIVED',
  SETTINGS = 'SETTINGS',
}

export enum ActivitySource {
  WEB = 'WEB',
  MOBILE = 'MOBILE',
  AUTOMATION = 'AUTOMATION',
  API = 'API',
  SYSTEM = 'SYSTEM',
}

export enum ActivityDatePreset {
  ALL = 'all',
  TODAY = 'today',
  YESTERDAY = 'yesterday',
  LAST_7_DAYS = 'last7days',
  LAST_30_DAYS = 'last30days',
  CUSTOM = 'custom',
}

export class ActivityQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  quickTab?: string;

  @IsOptional()
  @IsString()
  actorId?: string;

  @IsOptional()
  @IsString()
  assignedUserId?: string;

  @IsOptional()
  @IsString()
  departmentId?: string;

  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  taskId?: string;

  @IsOptional()
  @IsString()
  clientId?: string;

  @IsOptional()
  @IsString()
  priority?: string;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  datePreset?: string;

  @IsOptional()
  @IsString()
  dateFrom?: string;

  @IsOptional()
  @IsString()
  dateTo?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 30;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}

export class ExportActivityDto extends ActivityQueryDto {
  @IsOptional()
  @IsString()
  format?: 'csv' | 'json' = 'csv';
}
