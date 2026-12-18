import {
  IsString,
  IsNotEmpty,
  IsOptional,
  Matches,
  MaxLength,
  MinLength,
  IsIn,
  IsDateString,
  IsArray,
  IsUUID,
  IsNumber,
  IsBoolean,
  Min,
  Max,
  ValidateNested,
  IsInt,
  IsObject,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEntityId,
  NormalizeIdArray,
  NormalizeOptionalId,
} from '../../../common/dto/id-validators';

export const PROJECT_PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'] as const;
export const PROJECT_STATUSES = [
  'PLANNING',
  'NOT_STARTED',
  'IN_PROGRESS',
  'ACTIVE',
  'ON_HOLD',
  'UNDER_REVIEW',
  'COMPLETED',
  'CANCELLED',
  'ARCHIVED',
] as const;
export const PROJECT_PROGRESS_STATUSES = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'ON_TRACK',
  'AT_RISK',
  'DELAYED',
  'COMPLETED',
] as const;
export const PROJECT_PROGRESS_CALCULATION_MODES = ['AUTOMATIC', 'MANUAL'] as const;
export const PROJECT_TASK_ASSIGNMENT_POLICIES = [
  'ANY_WORKSPACE_MEMBER',
  'PROJECT_MEMBERS_ONLY',
  'SELECTED_DEPARTMENTS_ONLY',
  'SELECTED_EMPLOYEES_ONLY',
] as const;
export const PROJECT_VISIBILITIES = ['PUBLIC', 'WORKSPACE', 'PRIVATE', 'RESTRICTED'] as const;
export const PROJECT_ROLES = ['OWNER', 'MANAGER', 'TEAM_LEAD', 'MEMBER', 'VIEWER'] as const;
export const PROJECT_PROGRESS_MODES = ['TASK_COUNT', 'MILESTONE_BASED', 'WEIGHTED'] as const;
export const CONTENT_VISIBILITIES = ['INTERNAL_ONLY', 'CLIENT_VISIBLE', 'SELECTED_CLIENTS'] as const;
export const MILESTONE_STATUSES = [
  'UPCOMING',
  'IN_PROGRESS',
  'COMPLETED',
  'OVERDUE',
  'ON_HOLD',
  'ACHIEVED',
  'MISSED',
  'CANCELLED',
] as const;

export class ProjectInlineTagDto {
  @ApiProperty({ example: 'Q4-Release' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name!: string;

  @ApiPropertyOptional({ example: '#4f46e5' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;
}

export class CreateProjectDto {
  @ApiProperty({ example: 'Core Platform Engineering', description: 'Name of the project' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'core-platform', description: 'URL-friendly slug' })
  @IsString()
  @IsOptional()
  @MaxLength(120)
  slug?: string;

  @ApiPropertyOptional({ description: 'Rich-text or Markdown project description' })
  @IsString()
  @IsOptional()
  @MaxLength(20000)
  description?: string;

  @ApiPropertyOptional({ enum: ['HTML', 'MARKDOWN', 'PLAIN_TEXT'], default: 'HTML' })
  @IsOptional()
  @IsIn(['HTML', 'MARKDOWN', 'PLAIN_TEXT'])
  descriptionFormat?: string;

  @ApiPropertyOptional({ example: 'PLAT', description: '2-8 uppercase alphanumeric task key prefix' })
  @IsString()
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const clean = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return clean.length >= 2 ? clean.slice(0, 8) : undefined;
  })
  @Matches(/^[A-Z0-9]{2,8}$/, { message: 'identifierPrefix must be 2-8 uppercase alphanumeric characters' })
  identifierPrefix?: string;

  @ApiPropertyOptional({ example: '🚀' })
  @IsString()
  @IsOptional()
  @MaxLength(32)
  icon?: string;

  @ApiPropertyOptional({ example: '#4f46e5' })
  @IsString()
  @IsOptional()
  @MaxLength(32)
  color?: string;

  @ApiPropertyOptional({ description: 'Project owner User UUID (defaults to creator)' })
  @IsOptional()
  @IsString()
  ownerId?: string;

  @ApiPropertyOptional({ type: [String], description: 'Initial Project Manager User UUIDs' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  managerIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Initial Project Member User UUIDs' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  memberIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Department UUIDs assigned to the project' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  departmentIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Workspace Role UUIDs allowed for RESTRICTED visibility' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  accessRoleIds?: string[];

  @ApiPropertyOptional({ example: 'PUBLIC', enum: PROJECT_VISIBILITIES })
  @IsOptional()
  @IsIn(PROJECT_VISIBILITIES)
  visibility?: string;

  @ApiPropertyOptional({ example: 'MEDIUM', enum: PROJECT_PRIORITIES })
  @IsOptional()
  @IsIn(PROJECT_PRIORITIES)
  priority?: string;

  @ApiPropertyOptional({ example: 'PLANNING', enum: PROJECT_STATUSES })
  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: string;

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00.000Z' })
  @IsDateString()
  @IsOptional()
  startDate?: string | null;

  @ApiPropertyOptional({ example: '2027-03-31T23:59:59.000Z' })
  @IsDateString()
  @IsOptional()
  dueDate?: string | null;

  @ApiPropertyOptional({ example: '2027-03-25T23:59:59.000Z' })
  @IsDateString()
  @IsOptional()
  estimatedCompletionDate?: string | null;

  @ApiPropertyOptional({ example: 240 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedHours?: number | null;

  @ApiPropertyOptional({ example: 50000 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  budget?: number | null;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string;

  @ApiPropertyOptional({ enum: PROJECT_PROGRESS_MODES, default: 'TASK_COUNT' })
  @IsOptional()
  @IsIn(PROJECT_PROGRESS_MODES)
  progressMode?: string;

  @ApiPropertyOptional({ enum: PROJECT_PROGRESS_CALCULATION_MODES, default: 'AUTOMATIC' })
  @IsOptional()
  @IsIn(PROJECT_PROGRESS_CALCULATION_MODES)
  progressCalculationMode?: string;

  @ApiPropertyOptional({ enum: PROJECT_PROGRESS_STATUSES, default: 'NOT_STARTED' })
  @IsOptional()
  @IsIn(PROJECT_PROGRESS_STATUSES)
  progressStatus?: string;

  @ApiPropertyOptional({ enum: PROJECT_TASK_ASSIGNMENT_POLICIES, default: 'ANY_WORKSPACE_MEMBER' })
  @IsOptional()
  @IsIn(PROJECT_TASK_ASSIGNMENT_POLICIES)
  taskAssignmentPolicy?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedAssigneeUserIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedAssigneeDeptIds?: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  clientPortalEnabled?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  autoCompleteOn100?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  labelIds?: string[];

  @ApiPropertyOptional({ type: [ProjectInlineTagDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProjectInlineTagDto)
  inlineTags?: ProjectInlineTagDto[];

  @ApiPropertyOptional({ description: 'Optional Project Template UUID to initialize from' })
  @IsOptional()
  @IsString()
  templateId?: string;
}

export class UpdateProjectDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(20000)
  description?: string | null;

  @ApiPropertyOptional({ enum: ['HTML', 'MARKDOWN', 'PLAIN_TEXT'] })
  @IsOptional()
  @IsIn(['HTML', 'MARKDOWN', 'PLAIN_TEXT'])
  descriptionFormat?: string;

  @ApiPropertyOptional({ enum: PROJECT_STATUSES })
  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: string;

  @ApiPropertyOptional({ enum: PROJECT_PRIORITIES })
  @IsOptional()
  @IsIn(PROJECT_PRIORITIES)
  priority?: string;

  @ApiPropertyOptional({ enum: PROJECT_VISIBILITIES })
  @IsOptional()
  @IsIn(PROJECT_VISIBILITIES)
  visibility?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ownerId?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(32)
  icon?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  @MaxLength(32)
  color?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  startDate?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  dueDate?: string | null;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  estimatedCompletionDate?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  estimatedHours?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  budget?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string;

  @ApiPropertyOptional({ enum: PROJECT_PROGRESS_MODES })
  @IsOptional()
  @IsIn(PROJECT_PROGRESS_MODES)
  progressMode?: string;

  @ApiPropertyOptional({ enum: PROJECT_PROGRESS_CALCULATION_MODES })
  @IsOptional()
  @IsIn(PROJECT_PROGRESS_CALCULATION_MODES)
  progressCalculationMode?: string;

  @ApiPropertyOptional({ enum: PROJECT_PROGRESS_STATUSES })
  @IsOptional()
  @IsIn(PROJECT_PROGRESS_STATUSES)
  progressStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  progress?: number;

  @ApiPropertyOptional({ enum: PROJECT_TASK_ASSIGNMENT_POLICIES })
  @IsOptional()
  @IsIn(PROJECT_TASK_ASSIGNMENT_POLICIES)
  taskAssignmentPolicy?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedAssigneeUserIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedAssigneeDeptIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  clientPortalEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoCompleteOn100?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  labelIds?: string[];

  @ApiPropertyOptional({ type: [ProjectInlineTagDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProjectInlineTagDto)
  inlineTags?: ProjectInlineTagDto[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  accessRoleIds?: string[];

  @ApiPropertyOptional({ description: 'Explicit confirmation to complete project with pending tasks' })
  @IsOptional()
  @IsBoolean()
  confirmIncompleteTasks?: boolean;

  @ApiPropertyOptional({ description: 'Optional JSON settings string' })
  @IsOptional()
  @IsString()
  settings?: string;
}

export class ProjectListQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  ownerId?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  memberId?: string;

  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  forTaskCreation?: boolean;

  @IsOptional()
  @IsString()
  priority?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsIn(['PUBLIC', 'PRIVATE', 'RESTRICTED'])
  visibility?: string;

  @IsOptional()
  @IsIn(['all', 'my', 'managed', 'active', 'completed', 'overdue', 'archived', 'client_projects', 'internal_projects', 'favorites', 'recent'])
  quickFilter?: string;

  @IsOptional()
  @IsIn(['ALL', 'CLIENT', 'INTERNAL'])
  projectType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  minProgress?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  maxProgress?: number;

  @IsOptional()
  @IsDateString()
  startDateFrom?: string;

  @IsOptional()
  @IsDateString()
  dueDateTo?: string;

  @IsOptional()
  @IsBoolean()
  includeArchived?: boolean;

  @IsOptional()
  @IsIn(['name', 'createdAt', 'updatedAt', 'startDate', 'dueDate', 'priority', 'status', 'progress'])
  sortBy?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class ProjectMemberInputDto {
  @IsEntityId()
  userId!: string;

  @IsOptional()
  @IsIn(PROJECT_ROLES)
  role?: string;
}

export class AddProjectMembersDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProjectMemberInputDto)
  members!: ProjectMemberInputDto[];
}

export class UpdateProjectMemberRoleDto {
  @IsIn(PROJECT_ROLES)
  role!: string;
}

export class AssignProjectDepartmentsDto {
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  departmentIds!: string[];

  @IsOptional()
  @IsIn(['MANAGER', 'TEAM_LEAD', 'MEMBER', 'VIEWER'])
  defaultRole?: string;

  @IsOptional()
  @IsIn(['DYNAMIC', 'SELECTED_ONLY'])
  membershipMode?: 'DYNAMIC' | 'SELECTED_ONLY';

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  selectedUserIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  responsibilities?: string;
}

export class UpdateMemberCustomPermissionsDto {
  @IsOptional()
  @IsObject()
  permissions!: Record<string, boolean>;
}

export class UpdateProjectAccessDto {
  @IsOptional()
  @IsIn(['PUBLIC', 'PRIVATE', 'RESTRICTED'])
  visibility?: 'PUBLIC' | 'PRIVATE' | 'RESTRICTED';

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  accessRoleIds?: string[];

  @IsOptional()
  @IsIn(PROJECT_TASK_ASSIGNMENT_POLICIES)
  taskAssignmentPolicy?: string;

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  allowedAssigneeUserIds?: string[];

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  allowedAssigneeDeptIds?: string[];
}

export class CreateTaskGroupDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  @IsOptional()
  @IsNumber()
  sortOrder?: number;
}

export class UpdateTaskGroupDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  @IsOptional()
  @IsBoolean()
  isCollapsed?: boolean;

  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}

export class ReorderTaskGroupsDto {
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  groupIds!: string[];
}

export class DeleteTaskGroupDto {
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  moveTasksToGroupId?: string | null;
}

export class CreateMilestoneDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @IsDateString()
  targetDate!: string;

  @IsOptional()
  @IsIn(MILESTONE_STATUSES)
  status?: string;

  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW'])
  priority?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  responsibleUserId?: string | null;

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  taskIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  deliverables?: string;

  @IsOptional()
  @IsIn(CONTENT_VISIBILITIES)
  visibility?: string;

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];

  @IsOptional()
  @IsBoolean()
  requiresClientApproval?: boolean;
}

export class UpdateMilestoneDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  deliverables?: string | null;

  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @IsOptional()
  @IsDateString()
  targetDate?: string;

  @IsOptional()
  @IsDateString()
  completionDate?: string | null;

  @IsOptional()
  @IsIn(MILESTONE_STATUSES)
  status?: string;

  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW'])
  priority?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  responsibleUserId?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  progress?: number;

  @IsOptional()
  @IsBoolean()
  forceCompleteWithPendingTasks?: boolean;

  @IsOptional()
  @IsIn(CONTENT_VISIBILITIES)
  visibility?: string;

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];

  @IsOptional()
  @IsBoolean()
  requiresClientApproval?: boolean;
}

export class ReorderMilestonesDto {
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  milestoneIds!: string[];
}

export class AssignMilestoneTasksDto {
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  taskIds!: string[];
}

export class DuplicateProjectDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsBoolean()
  includeDetails?: boolean;

  @IsOptional()
  @IsBoolean()
  includeTaskGroups?: boolean;

  @IsOptional()
  @IsBoolean()
  includeTasks?: boolean;

  @IsOptional()
  @IsBoolean()
  includeMilestones?: boolean;

  @IsOptional()
  @IsBoolean()
  includeChecklists?: boolean;

  @IsOptional()
  @IsBoolean()
  includeTags?: boolean;

  @IsOptional()
  @IsBoolean()
  includeDepartments?: boolean;

  @IsOptional()
  @IsBoolean()
  includeMembers?: boolean;
}

export class SaveProjectTemplateDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;

  @IsOptional()
  @IsBoolean()
  includeTasks?: boolean;

  @IsOptional()
  @IsBoolean()
  includeMilestones?: boolean;
}

export class CreateProjectFileDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  originalFileName!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  mimeType!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(25 * 1024 * 1024)
  sizeBytes?: number;

  @IsOptional()
  @IsString()
  contentBase64?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  milestoneId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsIn(CONTENT_VISIBILITIES)
  visibility?: string;

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];

  @IsOptional()
  @IsBoolean()
  downloadEnabled?: boolean;
}

export class UpdateProjectFileDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsOptional()
  @IsIn(CONTENT_VISIBILITIES)
  visibility?: string;

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];

  @IsOptional()
  @IsBoolean()
  downloadEnabled?: boolean;
}

export class ManualProgressUpdateDto {
  @IsNumber()
  @Min(0)
  @Max(100)
  progress!: number;

  @IsIn(PROJECT_PROGRESS_STATUSES)
  progressStatus!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ProjectCommentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(8000)
  content!: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  parentCommentId?: string;

  @IsOptional()
  @IsIn(CONTENT_VISIBILITIES)
  visibility?: string;

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  attachmentIds?: string[];
}

export class UpdateProjectCommentDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(8000)
  content?: string;

  @IsOptional()
  @IsIn(CONTENT_VISIBILITIES)
  visibility?: string;

  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];
}

export class ProjectNotificationPreferenceDto {
  @IsOptional()
  @IsBoolean()
  inAppEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  emailEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  whatsappEnabled?: boolean;

  @IsOptional()
  @IsIn(['INSTANT', 'DAILY_SUMMARY', 'WEEKLY_SUMMARY', 'IMPORTANT_ONLY'])
  frequency?: string;

  @IsOptional()
  @IsObject()
  events?: Record<string, boolean>;
}

export class MilestoneDependencyDto {
  @IsEntityId()
  dependsOnMilestoneId!: string;
}

export class ProjectActivityQueryDto {
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  actorId?: string;

  @IsOptional()
  @IsString()
  activityType?: string;

  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  limit?: number;
}

export class RequestProjectMembershipDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsIn(['MEMBER', 'TEAM_LEAD'])
  requestedRole?: 'MEMBER' | 'TEAM_LEAD';
}

export class ProjectReportQueryDto {
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  employeeId?: string;

  @IsOptional()
  @IsString()
  statusCategory?: string;

  @IsOptional()
  @IsString()
  priority?: string;

  @IsOptional()
  @IsIn(['json', 'csv'])
  format?: 'json' | 'csv';
}
