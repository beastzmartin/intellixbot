import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Allow,
  IsString,
  Matches,
  IsNotEmpty,
  IsDefined,
  IsOptional,
  MaxLength,
  IsIn,
  IsInt,
  IsNumber,
  IsArray,
  IsDateString,
  IsBoolean,
  Min,
  Max,
  ValidateNested,
  IsISO8601,
  IsObject,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  IsEntityId,
  NormalizeIdArray,
  NormalizeOptionalId,
} from '../../../common/dto/id-validators';
import { FILTER_OPERATORS } from '../../custom-fields/custom-field-types';

export class InlineTagInputDto {
  @ApiProperty({ description: 'Tag name', example: 'Backend' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name!: string;

  @ApiPropertyOptional({ description: 'Hex color code', example: '#4f46e5' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;
}

export class TaskLinkInputDto {
  @ApiProperty({ description: 'Link label' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  label!: string;

  @ApiProperty({ description: 'Link URL' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  url!: string;
}

export class CreateTaskChecklistItemInputDto {
  @ApiPropertyOptional({ description: 'Existing checklist item ID (when syncing inline edits)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  id?: string;

  @ApiProperty({ description: 'Checklist item title' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({ description: 'Step instructions' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string | null;

  @ApiPropertyOptional({ description: 'Mandatory vs optional flag', default: true })
  @IsOptional()
  @IsBoolean()
  isRequired?: boolean;

  @ApiPropertyOptional({ description: 'Optional assignee User ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  assignedUserId?: string | null;

  @ApiPropertyOptional({ description: 'Optional item due date (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @ApiPropertyOptional({ description: 'Sort order' })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({ description: 'Require reviewer approval for this checklist item' })
  @IsOptional()
  @IsBoolean()
  approvalRequired?: boolean | null;

  @ApiPropertyOptional({ description: 'Require completion proof for this checklist item' })
  @IsOptional()
  @IsBoolean()
  proofRequired?: boolean | null;

  @ApiPropertyOptional({
    description: 'Checklist proof type',
    enum: ['NO_PROOF', 'COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'FILE', 'VOICE_NOTE', 'MULTI', 'CUSTOM'],
  })
  @IsOptional()
  @IsIn(['NO_PROOF', 'COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'FILE', 'VOICE_NOTE', 'MULTI', 'CUSTOM'])
  proofType?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Enabled proof types for item' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  proofTypes?: string[];

  @ApiPropertyOptional({ description: 'Reference attachments for checklist item' })
  @Allow()
  @IsOptional()
  attachments?: any[];

  @ApiPropertyOptional({ description: 'Archived flag' })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  @ApiPropertyOptional({ description: 'Instructions for proof submission' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  proofPrompt?: string | null;
}

export class CreateTaskChecklistInputDto {
  @ApiPropertyOptional({ description: 'Existing checklist ID (when syncing inline edits)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  id?: string;

  @ApiProperty({ description: 'Checklist title', default: 'Checklist' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title!: string;

  @ApiPropertyOptional({ type: [CreateTaskChecklistItemInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTaskChecklistItemInputDto)
  items?: CreateTaskChecklistItemInputDto[];
}

export class CreateTaskSubtaskInlineInputDto {
  @ApiPropertyOptional({ description: 'Existing subtask ID when syncing inline edits' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  id?: string;

  @ApiProperty({ description: 'Subtask title' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({ enum: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'], default: 'MEDIUM' })
  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'])
  priority?: string;

  @ApiPropertyOptional({ description: 'Optional assignee User ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  assigneeId?: string | null;

  @ApiPropertyOptional({ description: 'Optional subtask due date (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @ApiPropertyOptional({ description: 'Optional status ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  statusId?: string;
}

export class CreateTaskRecurrenceInputDto {
  @ApiProperty({
    description: 'Recurrence pattern type',
    enum: ['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM'],
  })
  @IsIn(['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM'])
  recurrenceType!: string;

  @ApiPropertyOptional({ description: 'Interval multiplier (every N units)', default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  frequency?: number;

  @ApiPropertyOptional({ description: 'Custom interval in days' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  intervalDays?: number;

  @ApiPropertyOptional({ description: 'Comma-separated weekday codes (e.g. MON,WED,FRI)' })
  @IsOptional()
  @IsString()
  daysOfWeek?: string;

  @ApiPropertyOptional({ description: 'Day of month (1-31)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dayOfMonth?: number;

  @ApiPropertyOptional({
    description: 'Month-end edge case handling',
    enum: ['CLAMP', 'LAST_DAY', 'SKIP'],
    default: 'CLAMP',
  })
  @IsOptional()
  @IsIn(['CLAMP', 'LAST_DAY', 'SKIP'])
  monthDayPolicy?: string;

  @ApiPropertyOptional({
    description: 'Recurrence behavior',
    enum: ['SCHEDULE_BASED', 'COMPLETION_BASED'],
    default: 'SCHEDULE_BASED',
  })
  @IsOptional()
  @IsIn(['SCHEDULE_BASED', 'COMPLETION_BASED'])
  behavior?: string;

  @ApiPropertyOptional({
    description: 'End mode',
    enum: ['NEVER', 'UNTIL_DATE', 'COUNT'],
    default: 'NEVER',
  })
  @IsOptional()
  @IsIn(['NEVER', 'UNTIL_DATE', 'COUNT'])
  endMode?: string;

  @ApiPropertyOptional({ description: 'IANA timezone identifier', default: 'UTC' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({ description: 'Start date/time (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @ApiPropertyOptional({ description: 'End date/time (ISO 8601) when endMode=UNTIL_DATE' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  endsAt?: string | null;

  @ApiPropertyOptional({ description: 'Max occurrences when endMode=COUNT' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  maxOccurrences?: number | null;

  @ApiPropertyOptional({ description: 'Custom configuration JSON (e.g. { unit: "WEEK", interval: 2 })' })
  @IsOptional()
  @IsString()
  ruleConfiguration?: string;

  @ApiPropertyOptional({ description: 'Skip missed past schedule windows instead of backfilling stale instances', default: true })
  @IsOptional()
  @IsBoolean()
  skipMissedOccurrences?: boolean;
}

export class UpsertTaskRecurrenceDto {
  @ApiPropertyOptional({
    description: 'Recurrence pattern type',
    enum: ['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM'],
  })
  @IsOptional()
  @IsIn(['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM'])
  recurrenceType?: string;

  @ApiPropertyOptional({ description: 'Interval multiplier (every N units)', default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  frequency?: number;

  @ApiPropertyOptional({ description: 'Custom interval in days' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  intervalDays?: number | null;

  @ApiPropertyOptional({ description: 'Comma-separated weekday codes (e.g. MON,WED,FRI)' })
  @IsOptional()
  @IsString()
  daysOfWeek?: string | null;

  @ApiPropertyOptional({ description: 'Day of month (1-31)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(31)
  dayOfMonth?: number | null;

  @ApiPropertyOptional({
    description: 'Month-end edge case handling',
    enum: ['CLAMP', 'LAST_DAY', 'SKIP'],
  })
  @IsOptional()
  @IsIn(['CLAMP', 'LAST_DAY', 'SKIP'])
  monthDayPolicy?: string;

  @ApiPropertyOptional({
    description: 'Recurrence behavior',
    enum: ['SCHEDULE_BASED', 'COMPLETION_BASED'],
  })
  @IsOptional()
  @IsIn(['SCHEDULE_BASED', 'COMPLETION_BASED'])
  behavior?: string;

  @ApiPropertyOptional({
    description: 'End mode',
    enum: ['NEVER', 'UNTIL_DATE', 'COUNT'],
  })
  @IsOptional()
  @IsIn(['NEVER', 'UNTIL_DATE', 'COUNT'])
  endMode?: string;

  @ApiPropertyOptional({ description: 'IANA timezone identifier' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({ description: 'Start date/time (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @ApiPropertyOptional({ description: 'End date/time (ISO 8601) when endMode=UNTIL_DATE' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  endsAt?: string | null;

  @ApiPropertyOptional({ description: 'Max occurrences when endMode=COUNT' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  maxOccurrences?: number | null;

  @ApiPropertyOptional({ description: 'Custom configuration JSON or object' })
  @Allow()
  @IsOptional()
  ruleConfiguration?: string | Record<string, any> | null;

  @ApiPropertyOptional({ description: 'Recurrence lifecycle status', enum: ['ACTIVE', 'PAUSED', 'COMPLETED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'PAUSED', 'COMPLETED'])
  status?: string;

  @ApiPropertyOptional({ description: 'Skip missed past schedule windows instead of backfilling stale instances' })
  @IsOptional()
  @IsBoolean()
  skipMissedOccurrences?: boolean;

  @ApiPropertyOptional({
    description: 'Recurring edit scope',
    enum: ['THIS_TASK', 'THIS_ONLY', 'FUTURE_OCCURRENCES', 'THIS_AND_FOLLOWING', 'ENTIRE_SERIES'],
  })
  @IsOptional()
  @IsIn(['THIS_TASK', 'THIS_ONLY', 'FUTURE_OCCURRENCES', 'THIS_AND_FOLLOWING', 'ENTIRE_SERIES'])
  editScope?: string;
}

export class CreateTaskReminderInputDto {
  @ApiProperty({
    description: 'Reminder type',
    enum: ['AT_DUE_DATE', 'BEFORE_DUE_DATE', 'SPECIFIC_TIME'],
  })
  @IsIn(['AT_DUE_DATE', 'BEFORE_DUE_DATE', 'SPECIFIC_TIME'])
  reminderType!: string;

  @ApiPropertyOptional({ description: 'Minutes before due date (0, 5, 10, 15, 30, 60, 120, 1440)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(43200)
  offsetMinutes?: number;

  @ApiPropertyOptional({ description: 'Explicit scheduled timestamp (ISO 8601) when SPECIFIC_TIME' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({ description: 'IANA timezone', default: 'UTC' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({
    description: 'Delivery channels',
    example: ['IN_APP', 'WHATSAPP'],
  })
  @IsOptional()
  @IsArray()
  @IsIn(['IN_APP', 'WEB_PUSH', 'MOBILE_PUSH', 'EMAIL', 'WHATSAPP'], { each: true })
  channels?: string[];
}

export class TaskCustomFieldInputDto {
  @ApiProperty({ description: 'Custom Field ID' })
  @IsEntityId()
  customFieldId!: string;

  @ApiProperty({ description: 'Custom field value' })
  @IsString()
  @MaxLength(20000)
  value!: string;
}

export class TaskDependencyInputDto {
  @ApiProperty({ description: 'Related Task ID' })
  @IsEntityId()
  taskId!: string;

  @ApiPropertyOptional({
    description: 'Relationship direction',
    enum: ['BLOCKED_BY', 'BLOCKING', 'RELATED_TO'],
    default: 'BLOCKED_BY',
  })
  @IsOptional()
  @IsIn(['BLOCKED_BY', 'BLOCKING', 'RELATED_TO'])
  direction?: 'BLOCKED_BY' | 'BLOCKING' | 'RELATED_TO';

  @ApiPropertyOptional({ description: 'Optional dependency lag duration in hours', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(720)
  lagHours?: number;
}

export class CreateTaskAttachmentDto {
  @ApiPropertyOptional({ description: 'Existing attachment ID (preserved on task edits)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  id?: string;

  @ApiPropertyOptional({ description: 'Pre-uploaded StoredFileAsset ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  assetId?: string;

  @ApiProperty({ description: 'Original file name' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  originalFileName!: string;

  @ApiProperty({ description: 'MIME content type' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  mimeType!: string;

  @ApiPropertyOptional({ description: 'File size in bytes (verified server-side from actual uploaded bytes)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  sizeBytes?: number;

  @ApiPropertyOptional({ description: 'Pre-uploaded storage key' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  storageKey?: string;

  @ApiPropertyOptional({ enum: ['INTERNAL_ONLY', 'CLIENT_VISIBLE', 'SELECTED_CLIENTS'], default: 'INTERNAL_ONLY' })
  @IsOptional()
  @IsIn(['INTERNAL_ONLY', 'CLIENT_VISIBLE', 'SELECTED_CLIENTS'])
  visibility?: string;

  @ApiPropertyOptional({ type: [String] })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];

  @ApiPropertyOptional({ description: 'Optional Base64-encoded binary content when uploading via JSON payload' })
  @IsOptional()
  @IsString()
  contentBase64?: string;

  @ApiPropertyOptional({ description: 'Client-computed SHA-256 checksum for binary verification' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  checksumSha256?: string;
}

export class CreateTaskDto {
  @ApiProperty({ description: 'Task title', example: 'Implement auth session revocation' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({ description: 'Task description (HTML or Markdown)' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: 'Description format',
    default: 'MARKDOWN',
    enum: ['HTML', 'MARKDOWN', 'PLAIN_TEXT'],
  })
  @IsOptional()
  @IsIn(['HTML', 'MARKDOWN', 'PLAIN_TEXT'])
  descriptionFormat?: string;

  @ApiPropertyOptional({ description: 'Optional Project ID when creating via centralized endpoint' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  projectId?: string | null;

  @ApiPropertyOptional({ description: 'Optional Task List / Section ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  taskListId?: string | null;

  @ApiPropertyOptional({ description: 'Optional Project Milestone ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  milestoneId?: string | null;

  @ApiPropertyOptional({ description: 'Optional Project Task Group / Section ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  taskGroupId?: string | null;

  @ApiPropertyOptional({ description: 'Optional task weight for weighted project progress', default: 1 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(100)
  weight?: number;

  @ApiPropertyOptional({ enum: ['INTERNAL_ONLY', 'CLIENT_VISIBLE', 'SELECTED_CLIENTS'], default: 'INTERNAL_ONLY' })
  @IsOptional()
  @IsIn(['INTERNAL_ONLY', 'CLIENT_VISIBLE', 'SELECTED_CLIENTS'])
  visibility?: string;

  @ApiPropertyOptional({ type: [String] })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  requiresClientApproval?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isClientRequest?: boolean;

  @ApiPropertyOptional({ description: 'Client ID when created from client request' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  requestedByClientId?: string | null;

  @ApiPropertyOptional({ description: 'Status ID (defaults to list default or workspace default status)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  statusId?: string;

  @ApiPropertyOptional({
    description: 'Task priority',
    enum: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'],
    default: 'MEDIUM',
  })
  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'])
  priority?: string;

  @ApiPropertyOptional({
    description: 'Task type',
    enum: ['TASK', 'BUG', 'FEATURE', 'STORY', 'MILESTONE', 'REQUEST'],
    default: 'TASK',
  })
  @IsOptional()
  @IsIn(['TASK', 'BUG', 'FEATURE', 'STORY', 'MILESTONE', 'REQUEST'])
  taskType?: string;

  @ApiPropertyOptional({ description: 'Category, used for approval rules and grouping' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string | null;

  @ApiPropertyOptional({ description: 'Until Done carry-forward flag', default: false })
  @IsOptional()
  @IsBoolean()
  untilDone?: boolean;

  @ApiPropertyOptional({ description: 'Primary Department ID to assign task to' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string | null;

  @ApiPropertyOptional({ description: 'Multiple Department IDs to assign task to' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  departmentIds?: string[];

  @ApiPropertyOptional({ description: 'Owner User ID (defaults to creating user)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  ownerId?: string;

  @ApiPropertyOptional({ description: 'Array of assignee User IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({
    description: 'Multi-assignee creation behavior: COLLABORATIVE (1 shared task) or INDIVIDUAL (separate task per assignee)',
    enum: ['COLLABORATIVE', 'INDIVIDUAL'],
    default: 'COLLABORATIVE',
  })
  @IsOptional()
  @IsIn(['COLLABORATIVE', 'INDIVIDUAL'])
  assignmentMode?: 'COLLABORATIVE' | 'INDIVIDUAL';

  @ApiPropertyOptional({ description: 'Primary responsible User ID in collaborative mode' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  primaryAssigneeId?: string | null;

  @ApiPropertyOptional({ description: 'Array of follower / watcher User IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  watcherIds?: string[];

  @ApiPropertyOptional({ description: 'Task start date/time (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @ApiPropertyOptional({ description: 'Task due date/time (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @ApiPropertyOptional({ description: 'Apply configured workspace/personal default due time when date has no explicit time', default: true })
  @IsOptional()
  @IsBoolean()
  applyDefaultDueTime?: boolean;

  @ApiPropertyOptional({ description: 'All-day task flag', default: false })
  @IsOptional()
  @IsBoolean()
  isAllDay?: boolean;

  @ApiPropertyOptional({ description: 'IANA timezone for due date/time', example: 'Asia/Kolkata' })
  @IsOptional()
  @IsString()
  dueTimezone?: string;

  @ApiPropertyOptional({ description: 'Estimated time in minutes', example: 120 })
  @IsOptional()
  @IsInt()
  @Min(0)
  estimatedMinutes?: number | null;

  @ApiPropertyOptional({
    description: 'Progress calculation strategy',
    enum: ['MANUAL', 'SUBTASK_BASED', 'CHECKLIST_BASED'],
    default: 'MANUAL',
  })
  @IsOptional()
  @IsIn(['MANUAL', 'SUBTASK_BASED', 'CHECKLIST_BASED'])
  progressStrategy?: string;

  @ApiPropertyOptional({ description: 'Initial progress percentage (0-100)', example: 0 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  progress?: number;

  @ApiPropertyOptional({ description: 'Sort order float index' })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({ description: 'Existing workspace tag/label IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  labelIds?: string[];

  @ApiPropertyOptional({ type: [InlineTagInputDto], description: 'Inline tags to create/reuse and attach' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InlineTagInputDto)
  inlineTags?: InlineTagInputDto[];

  @ApiPropertyOptional({ description: 'Staged attachment IDs to link atomically' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  attachmentIds?: string[];

  @ApiPropertyOptional({ type: [CreateTaskAttachmentDto], description: 'Attachment metadata to create with task' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTaskAttachmentDto)
  attachments?: CreateTaskAttachmentDto[];

  @ApiPropertyOptional({ type: [CreateTaskChecklistInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTaskChecklistInputDto)
  checklists?: CreateTaskChecklistInputDto[];

  @ApiPropertyOptional({ type: [CreateTaskSubtaskInlineInputDto], description: 'Inline child subtasks to create with task' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTaskSubtaskInlineInputDto)
  subtasks?: CreateTaskSubtaskInlineInputDto[];

  @ApiPropertyOptional({ type: CreateTaskRecurrenceInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateTaskRecurrenceInputDto)
  recurrenceRule?: CreateTaskRecurrenceInputDto;

  @ApiPropertyOptional({ type: [CreateTaskReminderInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTaskReminderInputDto)
  reminders?: CreateTaskReminderInputDto[];

  @ApiPropertyOptional({ type: [TaskCustomFieldInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TaskCustomFieldInputDto)
  customFieldValues?: TaskCustomFieldInputDto[];

  @ApiPropertyOptional({ type: [TaskDependencyInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TaskDependencyInputDto)
  dependencies?: TaskDependencyInputDto[];

  @ApiPropertyOptional({ description: 'Require formal approval before task completion' })
  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;

  @ApiPropertyOptional({ description: 'Explicit Approval Workflow ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  approvalWorkflowId?: string | null;

  @ApiPropertyOptional({ description: 'Automatically submit task approval request upon creation' })
  @IsOptional()
  @IsBoolean()
  submitForApprovalOnCreate?: boolean;

  @ApiPropertyOptional({ description: 'Require task-level completion proof before marking DONE', default: false })
  @IsOptional()
  @IsBoolean()
  requiresCompletionProof?: boolean;

  @ApiPropertyOptional({
    description: 'Required completion proof type',
    enum: ['NO_PROOF', 'COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'FILE', 'VOICE_NOTE', 'LINK', 'MULTI', 'CUSTOM'],
  })
  @IsOptional()
  @IsIn(['NO_PROOF', 'COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'FILE', 'VOICE_NOTE', 'LINK', 'MULTI', 'CUSTOM'])
  completionProofType?: string;

  @ApiPropertyOptional({ description: 'Completion proof mode', enum: ['ANY_ONE', 'ALL_SELECTED'], default: 'ANY_ONE' })
  @IsOptional()
  @IsIn(['ANY_ONE', 'ALL_SELECTED'])
  completionProofMode?: 'ANY_ONE' | 'ALL_SELECTED';

  @ApiPropertyOptional({ description: 'Multiple accepted/required completion proof types', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  completionProofTypes?: string[];

  @ApiPropertyOptional({ description: 'Minimum number of proof attachments required', default: 1 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  completionProofMinAttachments?: number;

  @ApiPropertyOptional({ description: 'Instructions / prompt shown to assignee when submitting proof' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  completionProofPrompt?: string;

  @ApiPropertyOptional({
    description:
      'Evidence rules v2 (validated server-side): { location: { required, geofence: { latitude, longitude, radiusMeters }, maxAccuracyMeters }, photoSlots: [{ key, label, required, minCount, liveCaptureOnly, selfie }], signature: { required, label }, formFields: [{ key, label, type, required, options, min, max }], maxCaptureAgeMinutes, requireApproval, retentionDays }. null clears.',
    type: Object,
    nullable: true,
  })
  @IsOptional()
  @Allow()
  completionEvidenceRules?: Record<string, unknown> | null;

  @ApiPropertyOptional({ description: 'Client-generated idempotency key to prevent duplicate submissions' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;

  @ApiPropertyOptional({ description: 'Draft ID or contextKey to clean up upon successful task creation' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsString()
  @MaxLength(128)
  draftId?: string;

  @ApiPropertyOptional({ description: 'Context key used by persistent TaskDrafts (e.g. global, project:id)' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  contextKey?: string;

  @ApiPropertyOptional({ description: 'Source module originating the task creation' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sourceModule?: string;

  @ApiPropertyOptional({ description: 'Source record ID (project, template, idea, client request, etc.)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  sourceRecordId?: string;

  @ApiPropertyOptional({ description: 'Optional Task Template ID used to resolve hierarchical defaults' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  templateId?: string;

  @ApiPropertyOptional({ description: 'Explicit flag indicating user supplied a specific time vs date-only dueDate' })
  @IsOptional()
  @IsBoolean()
  hasExplicitTime?: boolean;

  @ApiPropertyOptional({ description: 'Explicitly disable reminders for this task', default: false })
  @IsOptional()
  @IsBoolean()
  remindersDisabled?: boolean;

  @ApiPropertyOptional({ description: 'Use smart deadline-aware reminder intervals when reminders not manually listed', default: false })
  @IsOptional()
  @IsBoolean()
  useSmartReminderDefaults?: boolean;

  @ApiPropertyOptional({ description: 'Rich instructions / steps for the task' })
  @IsOptional()
  @IsString()
  instructions?: string | null;

  @ApiPropertyOptional({ type: [TaskLinkInputDto], description: 'Helpful external or doc links' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TaskLinkInputDto)
  links?: TaskLinkInputDto[];

  @ApiPropertyOptional({ description: 'Require on-site / location verification policy on task' })
  @IsOptional()
  @IsBoolean()
  requiresLocationVerification?: boolean;

  @ApiPropertyOptional({ description: 'Location verification rules JSON/object' })
  @Allow()
  @IsOptional()
  locationVerificationConfig?: Record<string, any> | null;

  @ApiPropertyOptional({ description: 'Confirm proceeding when workload policy is CONFIRM', default: false })
  @IsOptional()
  @IsBoolean()
  overrideOverloadWarning?: boolean;
}

export class CreateUnifiedTaskDto extends CreateTaskDto {
  @ApiPropertyOptional({ description: 'Assign task to all active members of selected departments', default: false })
  @IsOptional()
  @IsBoolean()
  assignToDepartmentMembers?: boolean;
}

export class UpdateTaskDto {
  @ApiPropertyOptional({
    description:
      'Workload confirmation for assignee changes. Send false to have a CONFIRM workload policy answered with WORKLOAD_CONFIRMATION_REQUIRED, then true after the person confirms. Omitted keeps the earlier behaviour (no confirmation step) for older clients. A BLOCK policy always applies.',
  })
  @IsOptional()
  @IsBoolean()
  overrideOverloadWarning?: boolean;

  @ApiPropertyOptional({ description: 'Task title' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({ description: 'Task description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Description format', enum: ['HTML', 'MARKDOWN', 'PLAIN_TEXT'] })
  @IsOptional()
  @IsIn(['HTML', 'MARKDOWN', 'PLAIN_TEXT'])
  descriptionFormat?: string;

  @ApiPropertyOptional({ description: 'Status ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  statusId?: string;

  @ApiPropertyOptional({
    description: 'Task priority',
    enum: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'],
  })
  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'])
  priority?: string;

  @ApiPropertyOptional({
    description: 'Task type',
    enum: ['TASK', 'BUG', 'FEATURE', 'STORY', 'MILESTONE', 'REQUEST'],
  })
  @IsOptional()
  @IsIn(['TASK', 'BUG', 'FEATURE', 'STORY', 'MILESTONE', 'REQUEST'])
  taskType?: string;

  @ApiPropertyOptional({ description: 'Category, used for approval rules and grouping' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string | null;

  @ApiPropertyOptional({ description: 'Until Done carry-forward toggle' })
  @IsOptional()
  @IsBoolean()
  untilDone?: boolean;

  @ApiPropertyOptional({ description: 'Department ID (null to unassign from department)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string | null;

  @ApiPropertyOptional({ description: 'Multiple Department IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  departmentIds?: string[];

  @ApiPropertyOptional({ description: 'Milestone ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  milestoneId?: string | null;

  @ApiPropertyOptional({ description: 'Project Task Group / Section ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  taskGroupId?: string | null;

  @ApiPropertyOptional({ description: 'Task weight for weighted project progress' })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(100)
  weight?: number;

  @ApiPropertyOptional({ enum: ['INTERNAL_ONLY', 'CLIENT_VISIBLE', 'SELECTED_CLIENTS'] })
  @IsOptional()
  @IsIn(['INTERNAL_ONLY', 'CLIENT_VISIBLE', 'SELECTED_CLIENTS'])
  visibility?: string;

  @ApiPropertyOptional({ type: [String] })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresClientApproval?: boolean;

  @ApiPropertyOptional({ description: 'Owner User ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  ownerId?: string;

  @ApiPropertyOptional({ description: 'Primary assignee User ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  primaryAssigneeId?: string | null;

  @ApiPropertyOptional({ enum: ['COLLABORATIVE', 'INDIVIDUAL'] })
  @IsOptional()
  @IsIn(['COLLABORATIVE', 'INDIVIDUAL'])
  assignmentMode?: 'COLLABORATIVE' | 'INDIVIDUAL';

  @ApiPropertyOptional({ description: 'Replace assignees array cleanly' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({ description: 'Require formal approval before completion' })
  @IsOptional()
  @IsBoolean()
  requiresApproval?: boolean;

  @ApiPropertyOptional({ description: 'Approval workflow ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  approvalWorkflowId?: string | null;

  @ApiPropertyOptional({ description: 'Require task-level completion proof before DONE' })
  @IsOptional()
  @IsBoolean()
  requiresCompletionProof?: boolean;

  @ApiPropertyOptional({ enum: ['NO_PROOF', 'COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'FILE', 'VOICE_NOTE', 'LINK', 'MULTI', 'CUSTOM'] })
  @IsOptional()
  @IsIn(['NO_PROOF', 'COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'FILE', 'VOICE_NOTE', 'LINK', 'MULTI', 'CUSTOM'])
  completionProofType?: string | null;

  @ApiPropertyOptional({ enum: ['ANY_ONE', 'ALL_SELECTED'] })
  @IsOptional()
  @IsIn(['ANY_ONE', 'ALL_SELECTED'])
  completionProofMode?: 'ANY_ONE' | 'ALL_SELECTED' | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  completionProofTypes?: string[] | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  completionProofMinAttachments?: number | null;

  @ApiPropertyOptional({
    description:
      'Evidence rules v2 (validated server-side): { location: { required, geofence: { latitude, longitude, radiusMeters }, maxAccuracyMeters }, photoSlots: [{ key, label, required, minCount, liveCaptureOnly, selfie }], signature: { required, label }, formFields: [{ key, label, type, required, options, min, max }], maxCaptureAgeMinutes, requireApproval, retentionDays }. null clears.',
    type: Object,
    nullable: true,
  })
  @IsOptional()
  @Allow()
  completionEvidenceRules?: Record<string, unknown> | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  completionProofPrompt?: string | null;

  @ApiPropertyOptional({ description: 'Task start date/time (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @ApiPropertyOptional({ description: 'Task due date/time (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @ApiPropertyOptional({ description: 'All-day task flag' })
  @IsOptional()
  @IsBoolean()
  isAllDay?: boolean;

  @ApiPropertyOptional({ description: 'IANA timezone for due date/time' })
  @IsOptional()
  @IsString()
  dueTimezone?: string | null;

  @ApiPropertyOptional({ description: 'Estimated time in minutes' })
  @IsOptional()
  @IsInt()
  @Min(0)
  estimatedMinutes?: number | null;

  @ApiPropertyOptional({ description: 'Progress percentage (0-100)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  progress?: number;

  @ApiPropertyOptional({
    description: 'Progress strategy',
    enum: ['MANUAL', 'SUBTASK_BASED', 'CHECKLIST_BASED'],
  })
  @IsOptional()
  @IsIn(['MANUAL', 'SUBTASK_BASED', 'CHECKLIST_BASED'])
  progressStrategy?: string;

  @ApiPropertyOptional({ description: 'Optimistic locking token (current version)' })
  @IsOptional()
  @IsInt()
  expectedVersion?: number;

  @ApiPropertyOptional({ description: 'Priority level override or explicit time flag' })
  @IsOptional()
  @IsBoolean()
  hasExplicitTime?: boolean;

  @ApiPropertyOptional({ description: 'Disable deadline reminders on this task' })
  @IsOptional()
  @IsBoolean()
  remindersDisabled?: boolean;

  @ApiPropertyOptional({ type: [CreateTaskReminderInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTaskReminderInputDto)
  reminders?: CreateTaskReminderInputDto[];

  @ApiPropertyOptional({
    description: 'Recurring task edit scope',
    enum: ['THIS_ONLY', 'THIS_AND_FOLLOWING', 'ENTIRE_SERIES'],
  })
  @IsOptional()
  @IsIn(['THIS_ONLY', 'THIS_AND_FOLLOWING', 'ENTIRE_SERIES'])
  editScope?: 'THIS_ONLY' | 'THIS_AND_FOLLOWING' | 'ENTIRE_SERIES';

  @ApiPropertyOptional({ description: 'Task instructions / step notes' })
  @IsOptional()
  @IsString()
  instructions?: string | null;

  @ApiPropertyOptional({ type: [TaskLinkInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TaskLinkInputDto)
  links?: TaskLinkInputDto[];

  @ApiPropertyOptional({ description: 'Move / link task to a Project ID (null detaches)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  projectId?: string | null;

  @ApiPropertyOptional({ description: 'Move task to a specific Task List ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  taskListId?: string | null;

  @ApiPropertyOptional({ description: 'Sort order index' })
  @IsOptional()
  @IsNumber()
  sortOrder?: number;

  @ApiPropertyOptional({ description: 'Apply configured default due time when updating date-only dueDate' })
  @IsOptional()
  @IsBoolean()
  applyDefaultDueTime?: boolean;

  @ApiPropertyOptional({ description: 'Replace full labels list by ID' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  labelIds?: string[];

  @ApiPropertyOptional({ type: [InlineTagInputDto], description: 'Inline tags to create/reuse & attach' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InlineTagInputDto)
  inlineTags?: InlineTagInputDto[];

  @ApiPropertyOptional({ description: 'Replace full watcher User IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  watcherIds?: string[];

  @ApiPropertyOptional({ type: [TaskCustomFieldInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TaskCustomFieldInputDto)
  customFieldValues?: TaskCustomFieldInputDto[];

  @ApiPropertyOptional({ type: [CreateTaskChecklistInputDto], description: 'Sync checklists cleanly without losing existing IDs' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTaskChecklistInputDto)
  checklists?: CreateTaskChecklistInputDto[];

  @ApiPropertyOptional({ type: [CreateTaskSubtaskInlineInputDto], description: 'Append/sync subtasks' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTaskSubtaskInlineInputDto)
  subtasks?: CreateTaskSubtaskInlineInputDto[];

  @ApiPropertyOptional({ type: [TaskDependencyInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TaskDependencyInputDto)
  dependencies?: TaskDependencyInputDto[];

  @ApiPropertyOptional({ type: CreateTaskRecurrenceInputDto, description: 'Upsert or clear recurrence rule (pass null to stop repeat)' })
  @Allow()
  @IsOptional()
  recurrenceRule?: CreateTaskRecurrenceInputDto | null;

  @ApiPropertyOptional({ type: [CreateTaskAttachmentDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTaskAttachmentDto)
  attachments?: CreateTaskAttachmentDto[];

  @ApiPropertyOptional({ description: 'Archived flag' })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  @ApiPropertyOptional({ description: 'Require on-site / location verification' })
  @IsOptional()
  @IsBoolean()
  requiresLocationVerification?: boolean;

  @ApiPropertyOptional({ description: 'Location verification rules object' })
  @Allow()
  @IsOptional()
  locationVerificationConfig?: Record<string, any> | null;
}

export class CreateSubtaskDto extends CreateTaskDto {}

export class ReparentTaskDto {
  @ApiPropertyOptional({ description: 'New parent task ID (or null to promote to root)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  parentTaskId?: string | null;

  @ApiPropertyOptional({ description: 'Alias for parentTaskId' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  newParentTaskId?: string | null;
}

export class MoveTaskDto {
  @ApiPropertyOptional({ description: 'Target Task List ID (optional if targetProjectId or Inbox detach provided)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  targetTaskListId?: string | null;

  @ApiPropertyOptional({ description: 'Target Project ID (null moves task to Personal Inbox / standalone)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  targetProjectId?: string | null;

  @ApiPropertyOptional({ description: 'Target Project Task Group ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  targetTaskGroupId?: string | null;

  @ApiPropertyOptional({ description: 'Target Project Milestone ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  targetMilestoneId?: string | null;

  @ApiPropertyOptional({
    description: 'Conflict policy if existing assignees are ineligible in target project',
    enum: ['ABORT', 'ADD_TO_PROJECT', 'UNASSIGN_INELIGIBLE', 'KEEP'],
    default: 'ABORT',
  })
  @IsOptional()
  @IsIn(['ABORT', 'ADD_TO_PROJECT', 'UNASSIGN_INELIGIBLE', 'KEEP'])
  assigneeConflictResolution?: 'ABORT' | 'ADD_TO_PROJECT' | 'UNASSIGN_INELIGIBLE' | 'KEEP';

  @ApiPropertyOptional({ description: 'Detach task completely to standalone workspace Inbox', default: false })
  @IsOptional()
  @IsBoolean()
  detachFromProject?: boolean;
}

export class BulkMoveTasksProjectDto {
  @ApiProperty({ description: 'Task IDs to move' })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  taskIds!: string[];

  @ApiPropertyOptional({ description: 'Target Project ID (omit or null with detachFromProject=true for standalone Inbox)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  targetProjectId?: string | null;

  @ApiPropertyOptional({ description: 'Target Task List ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  targetTaskListId?: string | null;

  @ApiPropertyOptional({ description: 'Target Task Group ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  targetTaskGroupId?: string | null;

  @ApiPropertyOptional({ description: 'Target Milestone ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  targetMilestoneId?: string | null;

  @ApiPropertyOptional({
    enum: ['ABORT', 'ADD_TO_PROJECT', 'UNASSIGN_INELIGIBLE', 'KEEP'],
    default: 'ABORT',
  })
  @IsOptional()
  @IsIn(['ABORT', 'ADD_TO_PROJECT', 'UNASSIGN_INELIGIBLE', 'KEEP'])
  assigneeConflictResolution?: 'ABORT' | 'ADD_TO_PROJECT' | 'UNASSIGN_INELIGIBLE' | 'KEEP';

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  detachFromProject?: boolean;
}

export class ReorderTaskDto {
  @ApiProperty({ description: 'New sort order float index', example: 150.25 })
  @IsNumber()
  sortOrder!: number;
}

export class DuplicateTaskDto {
  @ApiPropertyOptional({ description: 'Title for duplicated task' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({ description: 'Optional target Task List ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  targetTaskListId?: string;

  @ApiPropertyOptional({ description: 'Copy subtasks', default: true })
  @IsOptional()
  @IsBoolean()
  includeSubtasks?: boolean;

  @ApiPropertyOptional({ description: 'Copy checklists', default: true })
  @IsOptional()
  @IsBoolean()
  includeChecklists?: boolean;

  @ApiPropertyOptional({ description: 'Copy assignees', default: true })
  @IsOptional()
  @IsBoolean()
  includeAssignees?: boolean;

  @ApiPropertyOptional({ description: 'Identifies one logical copy: repeating the request with the same key returns the copy it already made' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  idempotencyKey?: string;
}

export class AssignTaskDto {
  @ApiProperty({ description: 'Array of User IDs to assign' })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  userIds!: string[];

  @ApiPropertyOptional({
    description:
      'Confirm assigning people over the workload threshold when the workspace policy is CONFIRM (answer to WORKLOAD_CONFIRMATION_REQUIRED). A BLOCK policy is never overridden.',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  overrideOverloadWarning?: boolean;
}

export class CustomFieldFilterItemDto {
  @ApiProperty({ description: 'Custom field ID' })
  @IsEntityId()
  customFieldId!: string;

  @ApiPropertyOptional({ description: 'Filter operator', enum: FILTER_OPERATORS })
  @IsOptional()
  @IsIn(FILTER_OPERATORS as unknown as string[])
  operator?: string;

  @ApiPropertyOptional({ description: 'Filter value' })
  @IsOptional()
  @IsString()
  value?: string;
}

export class TaskQueryDto {
  @ApiPropertyOptional({ description: 'Workspace ID (required unless project or list provided)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  workspaceId?: string;

  @ApiPropertyOptional({ description: 'Project ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  projectId?: string;

  @ApiPropertyOptional({ description: 'Task List ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  taskListId?: string;

  @ApiPropertyOptional({ description: 'Project Task Group ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  taskGroupId?: string;

  @ApiPropertyOptional({ description: 'Project Milestone ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  milestoneId?: string;

  @ApiPropertyOptional({ description: 'Filter by Status IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  statusIds?: string[];

  @ApiPropertyOptional({
    description: 'Filter by Status category',
    enum: ['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'],
  })
  @IsOptional()
  @IsIn(['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'])
  statusCategory?: string;

  @ApiPropertyOptional({ description: 'Filter by Priorities' })
  @IsOptional()
  @IsArray()
  priorities?: string[];

  @ApiPropertyOptional({ description: 'Filter by Department ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Filter by multiple Tag/Label IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  labelIds?: string[];

  @ApiPropertyOptional({ description: 'Filter by Until Done flag' })
  @IsOptional()
  @IsBoolean()
  untilDone?: boolean;

  @ApiPropertyOptional({ description: 'Include incomplete Until Done tasks in date-ranged queries', default: false })
  @IsOptional()
  @IsBoolean()
  includeUntilDoneCarryForward?: boolean;

  @ApiPropertyOptional({ description: 'Filter by Assignee User ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  assigneeId?: string;

  @ApiPropertyOptional({ description: 'Filter by Owner User ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  ownerId?: string;

  @ApiPropertyOptional({ description: 'Filter by due date before (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  dueBefore?: string;

  @ApiPropertyOptional({ description: 'Filter by due date after (ISO 8601)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  dueAfter?: string;

  @ApiPropertyOptional({ description: 'Include archived tasks', default: false })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  @ApiPropertyOptional({ description: 'Search term matching title, key, description, or tags' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by preset key (DUE_TODAY, OVERDUE, MY_OPEN, PENDING_WORK, etc.)' })
  @IsOptional()
  @IsString()
  presetKey?: string;

  @ApiPropertyOptional({ description: 'Filter by custom field values: [{ customFieldId, operator, value }]' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomFieldFilterItemDto)
  customFieldFilters?: CustomFieldFilterItemDto[];

  @ApiPropertyOptional({ description: 'Sort by field', enum: ['sortOrder', 'dueDate', 'createdAt', 'updatedAt', 'completedAt', 'priority', 'title', 'overdueFirst', 'NEWEST', 'OLDEST', 'DUE_DATE', 'PRIORITY', 'RECENTLY_UPDATED', 'RECENTLY_COMPLETED', 'ALPHABETICAL', 'OVERDUE_FIRST'], default: 'NEWEST' })
  @IsOptional()
  @Matches(/^(sortOrder|dueDate|createdAt|updatedAt|completedAt|priority|title|overdueFirst|NEWEST|OLDEST|DUE_DATE|PRIORITY|RECENTLY_UPDATED|RECENTLY_COMPLETED|ALPHABETICAL|OVERDUE_FIRST|cf_[A-Za-z0-9-]{1,64})$/, {
    message: 'sortBy must be a known column, or cf_<custom field ID>.',
  })
  sortBy?: string;

  @ApiPropertyOptional({ description: 'Sort order direction', enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';

  @ApiPropertyOptional({ description: 'Task hub scope tab', enum: ['ALL', 'MINE', 'DEPT'], default: 'ALL' })
  @IsOptional()
  @IsIn(['ALL', 'MINE', 'DEPT'])
  scope?: 'ALL' | 'MINE' | 'DEPT';

  @ApiPropertyOptional({
    description:
      'Mine sub-scope filter. MY_WORK = assigned to me or owned by me, the same set the MY_WORK dashboard counts.',
    enum: ['ALL', 'MY_WORK', 'ASSIGNED_TO_ME', 'ASSIGNED_BY_ME', 'CREATED_BY_ME', 'FOLLOWING'],
  })
  @IsOptional()
  @IsIn(['ALL', 'MY_WORK', 'ASSIGNED_TO_ME', 'ASSIGNED_BY_ME', 'CREATED_BY_ME', 'FOLLOWING'])
  mineMode?: 'ALL' | 'MY_WORK' | 'ASSIGNED_TO_ME' | 'ASSIGNED_BY_ME' | 'CREATED_BY_ME' | 'FOLLOWING';

  @ApiPropertyOptional({
    description: 'Horizontal status/state chip filter',
    enum: ['ALL', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'AWAITING_APPROVAL', 'REPEATING', 'BLOCKED', 'ON_HOLD', 'CHANGES_REQUESTED', 'CANCELLED', 'ARCHIVED'],
  })
  @IsOptional()
  @IsIn(['ALL', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'AWAITING_APPROVAL', 'REPEATING', 'BLOCKED', 'ON_HOLD', 'CHANGES_REQUESTED', 'CANCELLED', 'ARCHIVED'])
  statusFilter?: string;

  @ApiPropertyOptional({ type: [String], description: 'Multi-select employee / assignee IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  assigneeIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Multi-select assigned-by / creator user IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  assignedByIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Multi-select Department IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  departmentIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Multi-select Project IDs' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  projectIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Task types filter' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  taskTypes?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Approval status filter' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  approvalStatuses?: string[];

  @ApiPropertyOptional({ enum: ['NONE', 'NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'], description: 'Checklist progress state filter' })
  @IsOptional()
  @IsIn(['NONE', 'NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'])
  checklistProgress?: 'NONE' | 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';

  @ApiPropertyOptional({ description: 'Filter by recurring tasks' })
  @IsOptional()
  @IsBoolean()
  isRecurring?: boolean;

  @ApiPropertyOptional({ description: 'Filter by completion proof requirement' })
  @IsOptional()
  @IsBoolean()
  requiresCompletionProof?: boolean;

  @ApiPropertyOptional({ description: 'Filter by proof submission state', enum: ['ANY', 'REQUIRED', 'SUBMITTED', 'MISSING'] })
  @IsOptional()
  @IsIn(['ANY', 'REQUIRED', 'SUBMITTED', 'MISSING'])
  proofStatus?: string;

  @ApiPropertyOptional({ description: 'Filter by on-site location verification requirement' })
  @IsOptional()
  @IsBoolean()
  requiresLocationVerification?: boolean;

  @ApiPropertyOptional({ description: 'Date range filters' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  startAfter?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  startBefore?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  createdAfter?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  createdBefore?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  completedAfter?: string;

  @NormalizeOptionalId()
  @IsOptional()
  @IsDateString()
  completedBefore?: string;

  @ApiPropertyOptional({ description: 'Include subtasks in results', default: false })
  @IsOptional()
  @IsBoolean()
  includeSubtasks?: boolean;

  @ApiPropertyOptional({ description: 'Group by field for server-assisted sections', enum: ['NONE', 'STATUS', 'PRIORITY', 'PROJECT', 'DEPARTMENT', 'ASSIGNEE', 'DUE_DATE'] })
  @IsOptional()
  @IsIn(['NONE', 'STATUS', 'PRIORITY', 'PROJECT', 'DEPARTMENT', 'ASSIGNEE', 'DUE_DATE'])
  groupBy?: string;

  @ApiPropertyOptional({ description: 'Return live scope & status facet counts', default: true })
  @IsOptional()
  @IsBoolean()
  includeCounts?: boolean;

  @ApiPropertyOptional({ description: 'Number of records to return', default: 50 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  @ApiPropertyOptional({ description: 'Offset for pagination', default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;
}

export class BulkTaskOperationDto {
  @ApiProperty({ description: 'Array of Task IDs to operate on' })
  @NormalizeIdArray()
  @IsArray()
  @IsEntityId({ each: true })
  taskIds!: string[];

  @ApiPropertyOptional({ description: 'Update status ID for all selected tasks' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  statusId?: string;

  @ApiPropertyOptional({
    description: 'Update priority for all selected tasks',
    enum: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'],
  })
  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'])
  priority?: string;

  @ApiPropertyOptional({ description: 'Assign or unassign department ID for all selected tasks' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string | null;

  @ApiPropertyOptional({ description: 'Add assignee User ID to all selected tasks' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  addAssigneeId?: string;

  @ApiPropertyOptional({ description: 'Remove assignee User ID from all selected tasks' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  removeAssigneeId?: string;

  @ApiPropertyOptional({ description: 'Set due date for all selected tasks (ISO 8601 or null to clear)' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsISO8601()
  dueDate?: string | null;

  @ApiPropertyOptional({ description: 'IANA timezone for bulk due date update' })
  @IsOptional()
  @IsString()
  dueTimezone?: string | null;

  @ApiPropertyOptional({ description: 'Whether bulk dueDate specifies explicit time' })
  @IsOptional()
  @IsBoolean()
  hasExplicitTime?: boolean;

  @ApiPropertyOptional({ description: 'Enable/disable Until Done across selected tasks' })
  @IsOptional()
  @IsBoolean()
  untilDone?: boolean;

  @ApiPropertyOptional({ description: 'Archive or unarchive selected tasks' })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  @ApiPropertyOptional({ description: 'Complete all selected tasks (enforces checklist/approval/proof gates unless blocked)' })
  @IsOptional()
  @IsBoolean()
  complete?: boolean;

  @ApiPropertyOptional({ description: 'Reopen all selected tasks' })
  @IsOptional()
  @IsBoolean()
  reopen?: boolean;

  @ApiPropertyOptional({ description: 'Attach label IDs across selected tasks' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  addLabelIds?: string[];

  @ApiPropertyOptional({ description: 'Remove label IDs across selected tasks' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  removeLabelIds?: string[];

  @ApiPropertyOptional({ description: 'Set multiple department IDs across selected tasks' })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  departmentIds?: string[];

  @ApiPropertyOptional({ description: 'Set watcher user ID across selected tasks' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  addWatcherId?: string;

  @ApiPropertyOptional({ description: 'Duplicate each selected task' })
  @IsOptional()
  @IsBoolean()
  duplicate?: boolean;

  @ApiPropertyOptional({ description: 'Move selected tasks to trash' })
  @IsOptional()
  @IsBoolean()
  moveToTrash?: boolean;
}

export class CreateTaskCommentDto {
  @ApiProperty({ description: 'Comment body in Markdown format. May be empty for a voice comment.' })
  @ValidateIf((o: CreateTaskCommentDto) => !o.voiceAttachmentId)
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  content!: string;

  @ApiPropertyOptional({ description: 'Audio attachment of this task (uploaded first) to post as a voice comment' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  voiceAttachmentId?: string;

  @ApiPropertyOptional({ description: 'Recording length in seconds (device-reported)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1800)
  voiceDurationSeconds?: number;

  @ApiPropertyOptional({ description: 'Transcribe the voice note with the workspace AI (metered like other AI use)' })
  @IsOptional()
  @IsBoolean()
  transcribe?: boolean;

  @ApiPropertyOptional({ description: 'Parent comment ID for threaded reply' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  parentCommentId?: string;

  @ApiPropertyOptional({ enum: ['INTERNAL_ONLY', 'CLIENT_VISIBLE', 'SELECTED_CLIENTS'], default: 'INTERNAL_ONLY' })
  @IsOptional()
  @IsIn(['INTERNAL_ONLY', 'CLIENT_VISIBLE', 'SELECTED_CLIENTS'])
  visibility?: string;

  @ApiPropertyOptional({ type: [String] })
  @NormalizeIdArray()
  @IsOptional()
  @IsArray()
  @IsEntityId({ each: true })
  visibleClientIds?: string[];
}

export class EditVoiceTranscriptDto {
  @ApiProperty({ description: 'Corrected transcript text for a voice comment' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  transcript!: string;
}

export class ToggleCommentReactionDto {
  @ApiProperty({ description: 'Reaction emoji', example: '👍' })
  @IsString()
  @IsNotEmpty()
  emoji!: string;
}

export class SaveTaskDraftDto {
  @ApiProperty({ description: 'Unique draft context key (e.g. global, project:id, dept:id)', default: 'global' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  contextKey!: string;

  @ApiPropertyOptional({ description: 'Optional draft task title preview' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @ApiProperty({ description: 'JSON string or object payload representing form draft state' })
  @IsDefined()
  @Allow()
  draftData!: string | Record<string, any>;
}

export class CreateTaskTemplateDto {
  @ApiProperty({ description: 'Template name', example: 'Sprint Backend Task' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ description: 'Template description' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: ['PERSONAL', 'WORKSPACE', 'DEPARTMENT', 'PROJECT'], default: 'WORKSPACE' })
  @IsOptional()
  @IsIn(['PERSONAL', 'WORKSPACE', 'DEPARTMENT', 'PROJECT'])
  scopeType?: string;

  @ApiPropertyOptional({ description: 'Department scope ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  departmentId?: string | null;

  @ApiPropertyOptional({ description: 'Project scope ID' })
  @NormalizeOptionalId()
  @IsOptional()
  @IsEntityId()
  projectId?: string | null;

  @ApiPropertyOptional({ default: 'GENERAL' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  icon?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(32)
  color?: string;

  @ApiProperty({ description: 'Template structure JSON / object' })
  @IsDefined()
  @Allow()
  templateData!: string | Record<string, any>;
}

export class UpdateTaskTemplateDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: ['PERSONAL', 'WORKSPACE', 'DEPARTMENT', 'PROJECT'] })
  @IsOptional()
  @IsIn(['PERSONAL', 'WORKSPACE', 'DEPARTMENT', 'PROJECT'])
  scopeType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Allow()
  templateData?: string | Record<string, any>;
}

export class ProofAttachmentItemDto {
  @ApiPropertyOptional({ description: 'Uploaded attachment record ID' })
  @IsOptional()
  @IsString()
  attachmentId?: string;

  @ApiProperty({ description: 'Original file name' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  originalFileName!: string;

  @ApiProperty({ description: 'MIME type of uploaded attachment' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  mimeType!: string;

  @ApiProperty({ description: 'File size in bytes' })
  @IsNumber()
  @Min(0)
  sizeBytes!: number;

  @ApiPropertyOptional({ description: 'Local or remote storage key' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  storageKey?: string;

  @ApiPropertyOptional({ description: 'Logical media category (IMAGE, VIDEO, AUDIO, FILE)' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  mediaType?: string;

  @ApiPropertyOptional({ description: 'Evidence photo slot key, e.g. "before", "after", "selfie"' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  slot?: string;

  @ApiPropertyOptional({ enum: ['CAMERA', 'GALLERY', 'FILE'], description: 'Where the device took the file from (device-reported)' })
  @IsOptional()
  @IsIn(['CAMERA', 'GALLERY', 'FILE'])
  captureSource?: string;

  @ApiPropertyOptional({ description: 'Device capture time, ISO 8601' })
  @IsOptional()
  @IsISO8601()
  capturedAt?: string;
}

export class SubmitTaskCompletionProofDto {
  @ApiPropertyOptional({ enum: ['NO_PROOF', 'COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'FILE', 'VOICE_NOTE', 'LINK', 'MULTI', 'CUSTOM'], default: 'COMMENT' })
  @IsOptional()
  @IsIn(['NO_PROOF', 'COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'FILE', 'VOICE_NOTE', 'LINK', 'MULTI', 'CUSTOM'])
  proofType?: string;

  @ApiPropertyOptional({ description: 'Proof notes / commentary' })
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  notes?: string;

  @ApiPropertyOptional({ description: 'External verification link / URL' })
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  externalUrl?: string;

  @ApiPropertyOptional({ description: 'Serialized proof attachments or structured links' })
  @IsOptional()
  @Allow()
  proofData?: Record<string, any>;

  @ApiPropertyOptional({
    description: 'Uploaded attachment descriptors for this proof submission',
    type: [ProofAttachmentItemDto],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProofAttachmentItemDto)
  attachments?: ProofAttachmentItemDto[];

  @ApiPropertyOptional({
    description: 'Structured evidence v2: { location: { latitude, longitude, accuracyMeters, capturedAt }, signature: { attachmentId | storageKey, signedName, capturedAt }, formValues: { key: value } }',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  evidence?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Latest proof version the client saw in the current completion cycle (0 = none). A newer one on the server answers 409 PROOF_VERSION_CONFLICT.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedProofVersion?: number;

  @ApiPropertyOptional({ description: 'Completion cycle the client saw. A different one (the task was reopened) answers 409 COMPLETION_CYCLE_CHANGED.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  completionCycle?: number;

  @ApiPropertyOptional({ description: 'Client idempotency key: a retry with the same key and payload returns the stored proof; a different payload answers 409 IDEMPOTENCY_KEY_REUSED.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  idempotencyKey?: string;
}

export class ReviewTaskCompletionProofDto {
  @ApiProperty({ enum: ['APPROVE', 'REQUEST_CHANGES', 'REJECT'] })
  @IsIn(['APPROVE', 'REQUEST_CHANGES', 'REJECT'])
  decision!: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  comment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  rejectionReason?: string;

  @ApiPropertyOptional({ description: 'Proof the reviewer looked at. When a newer proof exists the review answers 409 PROOF_VERSION_CONFLICT.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  proofId?: string;
}

export class VerifyTaskLocationDto {
  @ApiPropertyOptional({ description: 'Measured device WGS84 latitude' })
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional({ description: 'Measured device WGS84 longitude' })
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional({ description: 'GPS horizontal accuracy in meters' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  accuracyMeters?: number;

  @ApiPropertyOptional({ description: 'ISO timestamp when coordinates were captured' })
  @IsOptional()
  @IsDateString()
  capturedAt?: string;

  @ApiPropertyOptional({ enum: ['BROWSER', 'WEB', 'MOBILE'] })
  @IsOptional()
  @IsString()
  deviceSource?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  permissionDenied?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  failureReason?: string;

  @ApiPropertyOptional({ enum: ['CHECK_IN', 'CHECK_OUT', 'CHECKPOINT'], description: 'Step this reading is for. Omitted: check-in if one is required and missing, else check-out.' })
  @IsOptional()
  @IsIn(['CHECK_IN', 'CHECK_OUT', 'CHECKPOINT'])
  phase?: 'CHECK_IN' | 'CHECK_OUT' | 'CHECKPOINT';

  @ApiPropertyOptional({ description: 'Checkpoint id when phase is CHECKPOINT' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  checkpointId?: string;

  @ApiPropertyOptional({ description: 'The OS flagged this reading as mock/simulated (Android isFromMockProvider / iOS isSimulatedBySoftware). A risk signal, not proof either way.' })
  @IsOptional()
  @IsBoolean()
  isMocked?: boolean;

  @ApiPropertyOptional({ description: 'Captured while offline and sent later. Recorded as PENDING_REVIEW (never verified) if too old and the task allows it.' })
  @IsOptional()
  @IsBoolean()
  queuedOffline?: boolean;

  @ApiPropertyOptional({ description: 'Client-generated id (8–80 chars [A-Za-z0-9_-]). Re-sending the same id returns the original record.' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  clientEventId?: string;

  @ApiPropertyOptional({ description: 'Free-form device/app description for audit' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  deviceHint?: string;
}

export class RequestLocationExceptionDto {
  @ApiProperty({ description: 'Reason why on-site GPS verification could not pass normally' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1500)
  reason!: string;

  @ApiPropertyOptional({ enum: ['CHECK_IN', 'CHECK_OUT', 'CHECKPOINT'] })
  @IsOptional()
  @IsIn(['CHECK_IN', 'CHECK_OUT', 'CHECKPOINT'])
  phase?: 'CHECK_IN' | 'CHECK_OUT' | 'CHECKPOINT';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  checkpointId?: string;
}

export class SavedLocationDto {
  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ enum: ['OFFICE', 'BRANCH', 'WAREHOUSE', 'CLIENT_SITE', 'OTHER'] })
  @IsOptional()
  @IsIn(['OFFICE', 'BRANCH', 'WAREHOUSE', 'CLIENT_SITE', 'OTHER'])
  kind?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional({ minimum: 20, maximum: 5000 })
  @IsOptional()
  @IsNumber()
  @Min(20)
  @Max(5000)
  defaultRadiusMeters?: number;

  @ApiPropertyOptional({ maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class UpdateSavedLocationDto extends SavedLocationDto {
  @ApiPropertyOptional({ description: 'Archive (true) or restore (false). Archived locations cannot be assigned to new tasks; existing tasks keep their copy.' })
  @IsOptional()
  @IsBoolean()
  archived?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  expectedVersion?: number;
}

export class LocationSettingsDto {
  @ApiProperty({ minimum: 7, maximum: 3650, description: 'Days to keep captured coordinates before they are erased' })
  @IsInt()
  @Min(7)
  @Max(3650)
  retentionDays!: number;
}

export class ReviewLocationExceptionDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT', 'APPROVED', 'REJECTED'] })
  @IsIn(['APPROVE', 'REJECT', 'APPROVED', 'REJECTED'])
  decision!: 'APPROVE' | 'REJECT' | 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  comment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  note?: string;

  @ApiPropertyOptional({ description: 'Decide this specific pending record; default is the oldest pending one' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  verificationId?: string;
}
