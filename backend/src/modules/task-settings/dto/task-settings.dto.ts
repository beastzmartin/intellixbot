import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Allow,
  IsArray,
  IsBoolean,
  IsDateString,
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
  ValidateIf,
} from 'class-validator';
import { VALID_WORKLOAD_MODES } from '../task-settings.constants';

export class UpdateRemindersSettingsDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5)
  maxRemindersPerTask?: number;

  @ApiPropertyOptional({ enum: ['REMINDERS', 'NO_REMINDER'] })
  @IsOptional()
  @IsIn(['REMINDERS', 'NO_REMINDER'])
  defaultReminderMode?: 'REMINDERS' | 'NO_REMINDER';

  @ApiPropertyOptional({ type: [Number], description: 'Default intervals in minutes before due date' })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(43200, { each: true })
  defaultReminderIntervals?: number[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowCreatorReminderOverride?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  reminderSmartSuggestEnabled?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsIn(['WHATSAPP', 'IN_APP', 'WEB_PUSH', 'MOBILE_PUSH', 'EMAIL'], { each: true })
  reminderChannels?: string[];
}

export class UpdateApprovalPolicyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  approvalMasterEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultApprovalWorkflowId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requireCommentOnApprove?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requireCommentOnReject?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  blockCompletionOnPendingApproval?: boolean;
}

export class CreateTaskApprovalRuleDto {
  @ApiProperty({ maxLength: 120 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  priorityOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  workflowId?: string | null;

  @ApiPropertyOptional({ description: 'JSON object or structured condition map' })
  @IsOptional()
  @IsObject()
  matchConditions?: Record<string, any>;

  @ApiPropertyOptional({ enum: ['ON_COMPLETION', 'ON_STATUS_CHANGE', 'MANUAL_SUBMIT'] })
  @IsOptional()
  @IsIn(['ON_COMPLETION', 'ON_STATUS_CHANGE', 'MANUAL_SUBMIT'])
  triggerMode?: 'ON_COMPLETION' | 'ON_STATUS_CHANGE' | 'MANUAL_SUBMIT';

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  triggerStatusIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  approverConfig?: Record<string, any>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoCompleteOnApprove?: boolean;

  @ApiPropertyOptional({ enum: ['ESCALATE_TO_ADMIN', 'BLOCK_PENDING'] })
  @IsOptional()
  @IsIn(['ESCALATE_TO_ADMIN', 'BLOCK_PENDING'])
  fallbackBehavior?: 'ESCALATE_TO_ADMIN' | 'BLOCK_PENDING';
}

export class UpdateTaskApprovalRuleDto extends CreateTaskApprovalRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}

export class ReorderApprovalRulesDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  orderedRuleIds!: string[];
}

export class SimulateApprovalRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  taskId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  priority?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  taskType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  assigneeIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isRecurring?: boolean;
}

export class UpdateChecklistPolicyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  checklistShowPage?: boolean;

  @ApiPropertyOptional({ enum: ['OFF', 'RECURRING_ONLY', 'ALL_TASKS'] })
  @IsOptional()
  @IsIn(['OFF', 'RECURRING_ONLY', 'ALL_TASKS'])
  checklistAutoCompleteTask?: 'OFF' | 'RECURRING_ONLY' | 'ALL_TASKS';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  checklistBlockCompletionOpen?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  checklistRequireApprovalItem?: boolean;

  @ApiPropertyOptional({
    enum: ['TASK_CREATOR', 'ASSIGNER_OR_MANAGER', 'REPORTING_MANAGER', 'DEPARTMENT_MANAGER', 'PROJECT_OWNER', 'WORKSPACE_ADMIN', 'SPECIFIC_USER'],
  })
  @IsOptional()
  @IsString()
  checklistReviewerStrategy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  checklistDefaultReviewerUserId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  checklistAllowSelfApproval?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  checklistRequireProof?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsIn(['NO_PROOF', 'COMMENT', 'PHOTO', 'VIDEO', 'DOCUMENT', 'MULTI', 'CUSTOM'], { each: true })
  checklistAllowedProofTypes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @Allow()
  checklistProofCustomSchema?: Record<string, any> | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  checklistAllowItemOverride?: boolean;
}

export class UpdateFiltersDefaultsPolicyDto {
  @ApiPropertyOptional({ example: '19:00' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'defaultDueTime must be in HH:mm 24h format.' })
  defaultDueTime?: string;

  @ApiPropertyOptional({ enum: ['9AM', '12PM', '3PM', '5PM', '7PM', 'CUSTOM'] })
  @IsOptional()
  @IsIn(['9AM', '12PM', '3PM', '5PM', '7PM', 'CUSTOM'])
  defaultDueTimePreset?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowPersonalDueTimeOverride?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultTaskViewFilter?: string;
}

export class SetWorkspaceDueTimeDto {
  @ApiPropertyOptional({ example: '19:00', description: 'Local wall-clock time in the workspace time zone' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'time must be in HH:mm 24h format.' })
  time?: string;

  @ApiPropertyOptional({ description: 'Whether members may set their own time' })
  @IsOptional()
  @IsBoolean()
  allowPersonal?: boolean;
}

export class SetPersonalDueTimeDto {
  @ApiPropertyOptional({ example: '17:00', nullable: true, description: 'null means same as workspace' })
  @ValidateIf((o: SetPersonalDueTimeDto) => o.time !== null)
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'time must be in HH:mm 24h format.' })
  time!: string | null;
}

export class PreviewDeadlineDto {
  @ApiPropertyOptional({ example: '2026-12-15' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be in YYYY-MM-DD format.' })
  date!: string;

  @ApiPropertyOptional({ example: '16:30' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'time must be in HH:mm 24h format.' })
  time?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  templateId?: string;
}

export class UpdatePersonalTaskPreferencesDto {
  @ApiPropertyOptional({ description: 'Personal due time HH:mm (null clears override back to workspace/project default)' })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'defaultDueTimeOverride must be in HH:mm 24h format.' })
  defaultDueTimeOverride?: string | null;

  @ApiPropertyOptional({ enum: ['REMINDERS', 'NO_REMINDER'] })
  @IsOptional()
  @IsIn(['REMINDERS', 'NO_REMINDER'])
  reminderDefaultModeOverride?: 'REMINDERS' | 'NO_REMINDER' | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  defaultSavedViewId?: string | null;
}

export class UpdateWorkloadPolicyDto {
  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  workloadFreeMax?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  workloadBalancedMin?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  workloadBalancedMax?: number;

  @ApiPropertyOptional({ minimum: 2 })
  @IsOptional()
  @IsInt()
  @Min(2)
  workloadBusyMin?: number;

  @ApiPropertyOptional({ minimum: 2 })
  @IsOptional()
  @IsInt()
  @Min(2)
  workloadBusyMax?: number;

  @ApiPropertyOptional({ minimum: 3 })
  @IsOptional()
  @IsInt()
  @Min(3)
  workloadOverloadedMin?: number;

  @ApiPropertyOptional({ enum: VALID_WORKLOAD_MODES })
  @IsOptional()
  @IsIn(VALID_WORKLOAD_MODES as unknown as string[])
  workloadCalculationMode?: (typeof VALID_WORKLOAD_MODES)[number];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsIn(['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'], { each: true })
  workloadIncludedCategories?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  workloadIncludedStatusIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  workloadIncludeSubtasks?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  workloadPriorityWeights?: Record<string, number>;

  @ApiPropertyOptional({ enum: ['WARN', 'CONFIRM', 'BLOCK'] })
  @IsOptional()
  @IsIn(['WARN', 'CONFIRM', 'BLOCK'])
  workloadOverloadAction?: 'WARN' | 'CONFIRM' | 'BLOCK';
}

export class UpdateTimeTrackingPolicyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  timeTrackingEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoStartTimerOnInProgress?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowSimultaneousTimers?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoPauseRunningTimers?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requireEstimateForAutoTrack?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requireApprovalForManualEdits?: boolean;

  @ApiPropertyOptional({ minimum: 10, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(100)
  timeAlertPercent1?: number;

  @ApiPropertyOptional({ minimum: 10, maximum: 200 })
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(200)
  timeAlertPercent2?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  timeAlertOnExceeded?: boolean;

  @ApiPropertyOptional({ enum: ['SPECIFICITY', 'LATEST', 'HIGHEST_PRIORITY'] })
  @IsOptional()
  @IsIn(['SPECIFICITY', 'LATEST', 'HIGHEST_PRIORITY'])
  trackingRulePriorityStrategy?: string;
}

export class CreateTimeTrackingRuleDto {
  @ApiProperty({ maxLength: 120 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: ['WORKSPACE', 'DEPARTMENT', 'PROJECT', 'EMPLOYEE', 'TEAM', 'TASK_TYPE', 'PRIORITY'] })
  @IsIn(['WORKSPACE', 'DEPARTMENT', 'PROJECT', 'EMPLOYEE', 'TEAM', 'TASK_TYPE', 'PRIORITY'])
  applyToType!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  targetId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  targetValue?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  targetLabel?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string | null;

  @ApiPropertyOptional({ enum: ['ONGOING', 'FIXED_PERIOD'] })
  @IsOptional()
  @IsIn(['ONGOING', 'FIXED_PERIOD'])
  durationMode?: 'ONGOING' | 'FIXED_PERIOD';

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveUntil?: string | null;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'PAUSED', 'DISABLED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'PAUSED', 'DISABLED'])
  status?: 'ACTIVE' | 'PAUSED' | 'DISABLED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  autoStartOnStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  autoStopOnExit?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  priorityOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isBillableDefault?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowManualOverride?: boolean;
}

export class UpdateTimeTrackingRuleDto extends CreateTimeTrackingRuleDto {
  @ApiPropertyOptional({ enum: ['ACTIVE', 'PAUSED', 'EXPIRED', 'DISABLED'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'PAUSED', 'EXPIRED', 'DISABLED'])
  overrideStatus?: string;
}

export class UpsertScopedConfigOverrideDto {
  @ApiProperty({ enum: ['DEPARTMENT', 'PROJECT', 'TEMPLATE'] })
  @IsIn(['DEPARTMENT', 'PROJECT', 'TEMPLATE'])
  scopeType!: 'DEPARTMENT' | 'PROJECT' | 'TEMPLATE';

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  scopeId!: string;

  @ApiProperty({ description: 'Partial configuration override payload' })
  @IsObject()
  settings!: Record<string, any>;
}
